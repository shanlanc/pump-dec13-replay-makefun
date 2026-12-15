// Inflow-acceleration bot for the pump.fun 6h paper replay (agent-fun/replay/v2).
//
// Entry: buy when the coin's real SOL reserve grew in two consecutive legs
// (+40% over the earlier ~600 slots, then +15% over the latest ~200 slots),
// the inflow is still live (+2% over the last 40 slots), the coin is at
// least 1800 slots old, and the price sits above its 60-trade mean. Sizing
// is inverse-volatility. Exits: +20% take profit, a 12%-arm / 5%-giveback
// trailing stop, a -8% hard stop, and an 800-slot time stop.
// See strategy.ts and README.md.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy } from './strategy.ts';

await runBot({
  onBatch: createStrategy(),
});
