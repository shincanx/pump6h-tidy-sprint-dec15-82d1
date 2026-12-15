# Pump.fun 6H Paper Trading Sprint — near-graduation momentum bot

[![make.fun · u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![rank](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/shincanx/pump6h-tidy-sprint-dec15-82d1/rank.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![reward](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/shincanx/pump6h-tidy-sprint-dec15-82d1/reward.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)


Entry for the [Pump.fun 6H Paper Trading Sprint bounty on make.fun](https://make.fun/c/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5).

## Strategy

Most fresh launches die, and buying at birth mostly buys the bundle's exit
liquidity. This bot only pays full size (up to 0.5 SOL, capped by the
harness at 1% of real reserves) for a coin that has already pulled at
least 55 SOL of real quote reserves into its bonding curve — most of the
way to graduation — while still young (under ~10 minutes) and with
cumulative sell pressure below 35% of buy pressure.

From that gate the remaining upside to graduation is a few tens of
percent, so the exit matches it: +25% take-profit, a trailing give-back
after +15%, a -20% stop wide enough to survive ordinary shakeouts, and a
~12-minute time stop. One entry per coin, at most 5 open positions.

If the 20-coin guardrail count falls behind schedule in the 6-hour
window, tiny 0.02 SOL filler positions are taken at progressively lower
gates with tighter, faster exits, purely to meet the minimum bar at
minimum cost.

On the kit's dev window (`grade-local`, process driver) this scored
net PnL +0.397 SOL over 25 round trips (win rate 40%, max drawdown
1.03%, guardrails met, deterministic across both executions).

## Run

The grader runs `node main.ts` and speaks agent-fun/replay/v2 on
stdin/stdout; `vendor/makefun-bot.ts` is the kit's SDK shim.
