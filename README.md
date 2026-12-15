# Pump.fun 6h Paper Replay — Inflow-Acceleration Bot

[![make.fun · u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750](https://make.fun/badge/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750/shanlanc/pump-dec13-replay-makefun/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750/shanlanc/pump-dec13-replay-makefun/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750)

Entry for **Pump.fun 6h Free Paper Replay: Top 10 Bots Share $2 (Dec 13)**
(`u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750`), built on the
house `pumpfun-replay/v2` template. Paper money only; deterministic, no
network, no clock, no randomness.

## Strategy: two-leg inflow acceleration

**One sentence:** buy a bonding curve only when its real SOL reserve grew in
two consecutive legs and the inflow is still live right now — a demand curve
that is steepening, not a single spike.

### Entry (all conditions must hold)

1. **Two legs of reserve growth.** Let `r0` = real SOL reserve ~800 slots
   ago, `r1` = real SOL ~200 slots ago, `r2` = real SOL now. Require
   `r1 >= 1.40 * r0` (first leg, +40% over ~600 slots) **and**
   `r2 >= 1.15 * r1` (second leg, +15% over ~200 slots).
2. **Freshness.** The inflow is still live: `r2 >= 1.02 * real SOL 40 slots
   ago`. A coin whose growth stalled slots ago is not touched.
3. **Established coin.** Age >= 1800 slots since creation; real SOL reserve
   >= 2.5 SOL; at least 30 trades observed.
4. **Trend confirmation.** Last trade price >= 60-trade rolling mean.
5. **Volatility band.** Relative volatility (std/mean of the last 20 trade
   prices) between 2% and 35%.

### Sizing (inverse volatility)

| Relative volatility | Stake per buy |
|---|---|
| < 5% | 0.12 SOL |
| 5–10% | 0.09 SOL |
| > 10% | 0.06 SOL |

Every buy is capped at 1% of the coin's real SOL reserve per reply (harness
rule, with a 3% safety margin) and is at least 0.012 SOL, so every round
trip counts toward the 20-coin guardrail. At most 4 new entries per batch,
at most 5 open positions. One buy per coin per entry, no pyramiding.

### Exits (value-based, from harness marks via the constant-product formula, curve fees deducted)

- Take profit at **+20%** of cost.
- Trailing stop: once peak gain reaches **+12%**, exit after **5%** give-back.
- Hard stop at **-8%**.
- Time stop after **800 slots** held.
- 150-slot cooldown after an exit before the coin can be re-entered.

## How this differs from the other three entries

- **pump-entry (reserve-climb rider):** buys any sustained reserve climb.
  This bot requires growth in *two separate windows* — a coin can climb
  once and stall, and this bot will not touch it — plus a live freshness
  check and an 1800-slot age floor.
- **pump2-entry (burst-and-trail):** buys a 100-slot inflow burst. This bot
  uses 600/200-slot legs; a 100-slot burst alone never triggers it.
- **pump3-entry (slow-burst scalper):** buys a single 300-slot reserve
  double (1.9x) on coins >= 1800 slots old, still growing 10% over the last
  40 slots, with >= 6 distinct buyers net long, plus a pace-gated
  capitulation sweeper lane. This bot uses a different parameter
  combination and trigger shape: two legs (1.40x over ~600 slots, then
  1.15x over ~200 slots), a weaker freshness bar (+2% over 40 slots), no
  buyer-count filter, a 60-trade price-trend confirmation instead, and no
  sweeper lane — the 20-coin guardrail is met by the main lane alone
  (21 coins on dev).

## Local validation (dev window, `grade-local --driver process`)

- **Net PnL: +0.0509 SOL** (return +0.51%; 90% interval -0.064 … +0.182 SOL)
- **Round trips: 35 over 21 distinct coins** — guardrail met (>= 20 coins
  at >= 0.01 SOL per round trip)
- **Win rate: 40.0%**; **max drawdown: 0.49%** (limit 50%)
- Fees: 0.0703 SOL curve + 0.0075 SOL tx; at 2x fees net PnL is -0.0267 SOL
- Top 3 coins made 58% of the gains; without them net PnL is -0.04 SOL
- **Determinism:** two separate `grade-local` runs produced byte-identical
  action logs (`action_log_sha256
  e627086bd5e5abadcb18bbe0e24e5fdd9cdeff4149c2169bbac519bddecbb109`,
  L1 regrade "reproduced byte for byte")
- **Stress test (`grade-local --stress`, 20 block surrogates): median -0.13
  SOL, p10 -0.25, p90 -0.04 SOL; 19 of 20 copies lost money; the dev score
  sits above 19 of 20.** The dev profit is real on this window but leans
  on a few coins — see "Honest caveats" below.

## Honest caveats

- The edge is thin and concentrated: 58% of the gains come from 3 coins,
  and the stress test says the dev score is mostly a property of this
  window's particular coins, not a broad-based edge. On the unseen 6-hour
  final window the same bot can lose money. It is a lottery ticket with a
  tight leash (max drawdown 0.49% on dev), not a reliable earner.
- For calibration, the slow-burst scalper (pump3-entry) scores +0.119 SOL
  on the same dev window (61 trips, 41 coins) and the equal-weight baseline
  scores -0.019 SOL.

## Rejected ideas (measured on the same dev window)

1. **Band-fade** (buy a lower Bollinger-band touch, z <= -1.2/-1.5, bounce
   confirmation): -1.07 SOL at first, best tuned -0.05 SOL on 17 trips
   (fails the 20-coin guardrail), and 0 trades once a flow filter was
   added. Dips on this window usually keep falling, and the ~2.5%
   round-trip curve fees eat the small reversion gains.
2. **Band-breakout** (buy an upper-band break, z >= 1.5/2.0): -1.24 SOL;
   still -0.97 SOL with a reserve-growth confirmation and -1.02 SOL with a
   persistence filter. Entries systematically buy the top of the leg.
3. **Breakout-retest** (buy the pullback to 65–90% of a breakout price):
   -0.61 SOL; 0 trades once a reserve-retention filter was added, because
   price and reserves move together on the bonding curve.
4. **Looser acceleration** (legs 1.35x/1.12x, age 1500): 23 coins but only
   +0.025 SOL — the marginal coins lose ~0.02 SOL each. A stricter variant
   (legs 1.40x/1.15x, age 1800, freshness +3%) scored +0.131 SOL but only
   18 coins, failing the guardrail; the submitted parameters are the best
   qualifying compromise found (+0.051 SOL, 21 coins).

## Files

- `main.ts` — entrypoint (`node main.ts`), wires the strategy into the SDK shim.
- `strategy.ts` — the strategy (pure function of harness batches).
- `vendor/makefun-bot.ts` — byte-identical copy of the kit's
  `sdk/ts/makefun-bot.ts` (sha256
  `4e243d4a0adce99b66b6124dd5a9c06867a92f7a0dd03dc6d65195f2f9ebbf08`).
- `LICENSE` — MIT.

## License

MIT. See `LICENSE`.
