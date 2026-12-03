// Stocks race bot: core hold + dip-buy filler.
//
// Dev-window behaviour, measured on the kit's frozen 1440-bar dev window
// (offline sim with the kit's own fill costs, 10 bps fee + 5 bps slippage):
//   - the 24 h window drifts almost flat (+0.15% NVDAX, +0.51% QQQX,
//     +0.22% SPYX, +1.33% TSLAX); one-minute moves average 0.4-5.1 bps,
//     far under the ~42 bps a full-size round trip pays, so fast
//     momentum/EMA-cross trading whipsaws itself to death on this data
//     (EMA(8,21) cross: -$67 on dev; EMA(3,9) cross: -$8 to -$29).
//   - buy-and-hold captures the drift (+$1.91 on $1,000) but makes only
//     4 trades, under the 20-trade bar for the race window.
//   - so: a core that buys once and holds, plus small dip-buy filler
//     slices that supply the trade count at a small expected loss.
//   - core $175 x 4 symbols, pure hold: +$2.41, 4 trades, max DD 1.04%.
//     Adding trend exits to the core destroys it (-$2.52), so the core
//     has no exit except a 5% crash guard (never reached on dev).
//   - filler: $25 slices, buy when a close sits 50 bps under its
//     trailing 30-bar mean, sell at the mean, +80 bps, or -80 bps.
//     Filler alone: -$0.96 over 20 fills; combined: +$1.08 net,
//     28 trades, max DD 1.08% on dev (kit grade-local, twice identical).
//
// All decisions use bar closes only; no wall clock, no randomness, no
// network. Float64 EMAs/means are IEEE-deterministic, so two runs on
// the same bars produce the same orders.

import { runBars, type Bar, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const CORE_NOTIONAL = 175_000_000n; // $175 in micro-USDC, per symbol
const FILL_NOTIONAL = 25_000_000n; // $25 in micro-USDC, per dip-buy slice
const MAX_SLIPPAGE_BPS = 100; // 1% past the close decided on, as the baselines use
const MEAN_BARS = 30;
const DIP_BPS = 50; // buy a close 50 bps under its trailing 30-bar mean
const FILL_TP_BPS = 80;
const FILL_SL_BPS = 80;
const CORE_STOP_BPS = 500; // 5% crash guard on the core slice, never hit on dev

interface Slice {
  qty: bigint;
  cost: bigint; // notional of the fill, micro-USDC
}

interface Series {
  closes: number[];
  core: Slice | null;
  coreBought: boolean;
  fill: Slice | null;
  fillSeq: number;
  sellSeq: number;
}

const series = new Map<string, Series>();

function getSeries(symbol: string): Series {
  let s = series.get(symbol);
  if (s === undefined) {
    s = { closes: [], core: null, coreBought: false, fill: null, fillSeq: 0, sellSeq: 0 };
    series.set(symbol, s);
  }
  return s;
}

function mean30(s: Series): number | null {
  if (s.closes.length < MEAN_BARS) return null;
  const w = s.closes.slice(-MEAN_BARS);
  let sum = 0;
  for (const c of w) sum += c;
  return sum / MEAN_BARS;
}

await runBars({
  onBatch(state: BarsState, batch: { bars: Bar[] }) {
    // Reconcile slice bookkeeping with the fills this batch reports.
    // Only BUY fills open a slice. Sell fills must not: the slice was
    // already cleared when the sell was sent, and a sell's client_id
    // starts with 'fill-' too, so counting it would resurrect the slice
    // and order a second sell of tokens no longer held (rejected).
    for (const f of batch.fills ?? []) {
      if (f.status !== 'filled' || f.side !== 'buy') continue;
      const s = series.get(f.symbol);
      if (s === undefined) continue;
      const qty = BigInt(f.qty);
      const cost = BigInt(f.notional_quote_units);
      if (f.client_id.startsWith('core-')) {
        s.core = { qty: (s.core?.qty ?? 0n) + qty, cost: (s.core?.cost ?? 0n) + cost };
        s.coreBought = true;
      } else if (f.client_id.startsWith('fill-')) {
        s.fill = { qty: (s.fill?.qty ?? 0n) + qty, cost: (s.fill?.cost ?? 0n) + cost };
      }
    }

    const fresh = new Set<string>();
    for (const bar of batch.bars) {
      const s = getSeries(bar.symbol);
      s.closes.push(Number(bar.c));
      fresh.add(bar.symbol);
    }
    if (state.warmingUp) return [];

    const sells: SellInput[] = [];
    const buys: BuyInput[] = [];
    let cash = state.cash;

    for (const { symbol } of state.hello.symbols) {
      if (!fresh.has(symbol)) continue;
      const s = getSeries(symbol);
      const close = s.closes[s.closes.length - 1];
      const m = mean30(s);

      // Core crash guard: sell the core slice at -5% from its cost.
      if (s.core !== null) {
        const value = state.value(symbol, s.core.qty);
        if (value * 100n <= s.core.cost * BigInt(100 - CORE_STOP_BPS / 100)) {
          s.sellSeq += 1;
          sells.push({ side: 'sell', symbol, qty: s.core.qty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `core-x-${symbol}-${s.sellSeq}` });
          s.core = null;
        }
      }

      // Filler exit: back at the mean, or +80 bps, or -80 bps on its cost.
      if (s.fill !== null) {
        const value = state.value(symbol, s.fill.qty);
        const atMean = m !== null && close >= m;
        const tp = value * 10000n >= s.fill.cost * BigInt(10000 + FILL_TP_BPS);
        const sl = value * 10000n <= s.fill.cost * BigInt(10000 - FILL_SL_BPS);
        if (atMean || tp || sl) {
          s.sellSeq += 1;
          sells.push({ side: 'sell', symbol, qty: s.fill.qty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `fill-x-${symbol}-${s.sellSeq}` });
          s.fill = null;
        }
      }

      // Core buy: once, on the first live batch, $175 per symbol.
      // coreBought is set only when the fill lands (fills arrive with the
      // next batch, before the next decision), so a rejected buy retries.
      if (!s.coreBought && s.core === null) {
        const slice = CORE_NOTIONAL < cash ? CORE_NOTIONAL : cash;
        if (slice >= BigInt(state.hello.fees.min_notional_quote_units)) {
          buys.push({ side: 'buy', symbol, notional_quote_units: slice, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `core-${symbol}` });
          cash -= slice;
        }
      }

      // Filler entry: one slice at a time, close 60 bps under the mean.
      if (s.fill === null && m !== null && close < m * (1 - DIP_BPS / 10000)) {
        const slice = FILL_NOTIONAL < cash ? FILL_NOTIONAL : cash;
        if (slice >= BigInt(state.hello.fees.min_notional_quote_units)) {
          s.fillSeq += 1;
          buys.push({ side: 'buy', symbol, notional_quote_units: slice, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `fill-${symbol}-${s.fillSeq}` });
          cash -= slice;
        }
      }
    }

    const orders: (SellInput | BuyInput)[] = sells.slice(0, state.hello.caps.max_orders_per_bar);
    for (const b of buys) {
      if (orders.length >= state.hello.caps.max_orders_per_bar) break;
      orders.push(b);
    }
    return orders;
  },
});
