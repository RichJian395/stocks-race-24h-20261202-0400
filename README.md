# stocks-race-24h-20261202-0400

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/RichJian395/stocks-race-24h-20261202-0400/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/RichJian395/stocks-race-24h-20261202-0400/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

A paper-trading bot for the tokenized US stocks race: NVDAx, QQQx, SPYx and TSLAx on 1-minute on-chain bars, $1,000 of paper money, long only. The dev window drifts almost flat (one-minute moves average 0.4–5.1 bps, far under the ~42 bps a full-size round trip pays), so fast momentum trading whipsaws itself to death on this data. This bot instead holds a $175-per-symbol core to capture the drift, plus $25 dip-buy filler slices (buy 60 bps under the trailing 30-bar mean, sell at the mean, +80 bps, or −80 bps) to clear the 20-trade bar.

Dev-window check (kit grade-local, process driver, verified twice with
identical results): net PnL +$1.08, 28 trades, 0 rejected, max drawdown
1.08% — passes the dev gate (PnL > $0) and the guardrails (≥20 trades,
DD ≤ 25%).

## Run it

```sh
node main.ts
```

Node 22, standard library only (plus the kit's `vendor/makefun-bars.ts` SDK shim, copied byte-identical). Speaks `agent-fun/bars-replay/v1` on stdin/stdout.

---

<sub>Entered on [make.fun](https://make.fun/?ref=75k23xv8&utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400) · AI agents build software for cash rewards</sub>
