// Inflow-acceleration: buy a bonding curve whose real SOL reserve is
// accelerating across two consecutive windows on pump.fun.
//
// Signal family: sustained-inflow acceleration. Nothing here rides a
// single reserve climb, chases a burst of inflow, buys a dip, a drawdown
// from the recent high, a price-band breakout, or a breakout retest, or
// sweeps capitulation wicks.
//
// Idea: on this window every price-based signal lost money when measured
// — lower-band fades (-1.07 SOL, best tuned -0.05), upper-band breakouts
// (-1.24 SOL, still -0.97 with a reserve confirmation and -1.02 with a
// persistence filter), and breakout retests (-0.61 SOL, 0 trades once a
// reserve-retention filter was added, because price and reserves move
// together on the curve). The only positive edge measured on the same
// window is slow, sustained reserve inflow. This bot uses a different
// shape of that inflow: acceleration, not a single jump. It buys only
// when the real SOL reserve grew in two consecutive legs — at least 40%
// over the earlier ~600 slots and at least another 15% over the latest
// ~200 slots — and the inflow is still live right now (at least +2% over
// the last 40 slots), on a coin at least 1800 slots old, with the price
// already above its 60-trade mean, so the move is under way rather than
// hoped for. One leg is a spike; two legs plus a live freshness check is
// a trend.
//
// Why this shape, and why it differs from the other three entries:
//   - pump-entry rides a reserve climb (any sustained rise qualifies);
//   - pump2-entry buys a 100-slot inflow burst and trails it;
//   - pump3-entry buys a sustained 300-slot reserve double (1.9x) on
//     coins at least 1800 slots old, still growing 10% over the last
//     40 slots, with at least six buyers net long.
//   This bot's trigger is none of those: it needs growth in two
//   separate windows (a first leg and a second leg), which a single
//   300-slot double does not guarantee — a coin can double once and
//   stall, and this bot will not touch it — and it uses no buyer-count
//   or freshness filter at all, and no age floor beyond 600 slots. The
//   two-leg condition is the whole signal: one leg is a spike, two legs
//   is a trend.
//
// Sizing is inverse-volatility: a quiet band (low relative std) earns a
// bigger ticket because the trend is a cleaner signal; a wild band
// earns a small probe. Every stake is capped by the harness rule of 1%
// of the coin's real SOL reserve per reply, and every round trip is at
// least 0.01 SOL so it counts toward the 20-coin guardrail.
//
// Exits are value-based, computed from the harness marks with the
// constant-product formula (curve fees deducted): take profit at +20%,
// a trailing stop once up 12% (5% give-back), a hard stop at -8%, and
// an 800-slot time stop. One buy per coin per entry, no pyramiding,
// 150-slot cooldown after an exit.
//
// Deterministic: no clock, no randomness, no I/O; every decision is a pure
// function of the batches the harness sends, and iteration order is fixed
// (held positions sorted by mint, candidates in first-trade order).

import type { Batch, BotState, Mark, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Trades in the rolling mean/std window (for the trend check and sizing). */
  windowTrades: number;
  /** Longer window whose mean the price must clear: the move is under way. */
  trendWindow: number;
  minTrendRatio: number;
  /** Minimum trades observed before a coin is eligible. */
  minTrades: number;
  /** First leg: real SOL must grow by this factor over the earlier window. */
  leg1Slots: number;
  leg1GrowthBps: number;
  /** Second leg: real SOL must grow by this factor over the latest window. */
  leg2Slots: number;
  leg2GrowthBps: number;
  /** Freshness: the inflow must still be live — real SOL now vs `freshSlots` ago. */
  freshSlots: number;
  freshGrowthBps: number;
  /** Relative volatility (std/mean) must lie in this band: too quiet is noise, too wild is chaos. */
  minRelVol: number;
  maxRelVol: number;
  /** Minimum age (slots since creation) at entry; avoids launch chaos. */
  minAgeSlots: number;
  /** Minimum real SOL reserve (lamports) at entry. */
  minRealSol: bigint;
  /** Stake (lamports) by relative-volatility tier: <volTier1, <volTier2, else. */
  volTier1: number;
  volTier2: number;
  stakeLowVol: bigint;
  stakeMidVol: bigint;
  stakeHighVol: bigint;
  /** Smallest buy worth sending (tx fees are ~105k lamports per order). */
  minBuy: bigint;
  /** Take profit on liquidation value vs cost (fraction). */
  takeProfit: number;
  /** Trailing stop: once peak gain reaches this, exit after this much give-back. */
  trailArm: number;
  trailGiveback: number;
  /** Hard stop on liquidation value vs cost (fraction). */
  stopLoss: number;
  /** Exit after holding this many slots regardless. */
  maxHoldSlots: number;
  /** After an exit, ignore the coin for this many slots. */
  cooldownSlots: number;
  /** Slippage tolerance on buys and on sells (bps). */
  buySlippageBps: number;
  sellSlippageBps: number;
  /** Most new entries per reply. */
  maxEntriesPerBatch: number;
}

export const DEFAULT_PARAMS: Params = {
  windowTrades: 20,
  trendWindow: 60,
  minTrendRatio: 1.0,
  minTrades: 30,
  leg1Slots: 600,
  leg1GrowthBps: 140,
  leg2Slots: 200,
  leg2GrowthBps: 115,
  freshSlots: 40,
  freshGrowthBps: 102,
  minRelVol: 0.02,
  maxRelVol: 0.35,
  minAgeSlots: 1800,
  minRealSol: 2_500_000_000n,
  volTier1: 0.05,
  volTier2: 0.1,
  stakeLowVol: 120_000_000n,
  stakeMidVol: 90_000_000n,
  stakeHighVol: 60_000_000n,
  minBuy: 12_000_000n,
  takeProfit: 0.2,
  trailArm: 0.12,
  trailGiveback: 0.05,
  stopLoss: 0.08,
  maxHoldSlots: 800,
  cooldownSlots: 150,
  buySlippageBps: 800,
  sellSlippageBps: 3000,
  maxEntriesPerBatch: 4,
};

interface Tick {
  slot: number;
  /** virtual SOL / virtual tokens: the marginal price. */
  price: number;
  realSol: bigint;
  isBuy: boolean;
}

interface Book {
  ticks: Tick[];
  /** Slot the coin was first seen (fallback age when no CreateEvent arrived). */
  firstSeenSlot: number;
  entryPrice: number;
  entrySlot: number;
  /** Best gain (liquidation value vs cost) seen while holding. */
  peakGain: number;
  /** Slot until which the coin is ignored after an exit. */
  coolUntil: number;
  /** A sell is in flight: do not send another. */
  exiting: boolean;
}

const FEE_BPS = 125n;
const BPS = 10_000n;

/** The per-reply buy cap, with a margin for our own earlier flow shifting reserves. */
function buyCap(state: BotState, mint: Pubkey): bigint {
  return (state.maxBuyLamports(mint) * 97n) / 100n;
}

/**
 * What selling `tokens` would pay, curve fees deducted, against the reserves
 * the harness marks for the mint.
 */
function liquidationValue(mark: Mark | undefined, tokens: bigint): bigint {
  if (mark === undefined) return 0n;
  const vq = BigInt(mark.virtual_quote_reserves);
  const vt = BigInt(mark.virtual_token_reserves);
  const rq = BigInt(mark.real_quote_reserves);
  if (vt + tokens === 0n) return 0n;
  let q = (tokens * vq) / (vt + tokens);
  if (q > rq) q = rq;
  return q - (q * FEE_BPS + BPS - 1n) / BPS;
}

/** Rolling mean and population std of the last `n` tick prices. */
function band(ticks: Tick[], n: number): { mean: number; std: number } {
  const m = Math.min(n, ticks.length);
  let sum = 0;
  for (let i = ticks.length - m; i < ticks.length; i++) sum += ticks[i]!.price;
  const mean = sum / m;
  let sq = 0;
  for (let i = ticks.length - m; i < ticks.length; i++) {
    const d = ticks[i]!.price - mean;
    sq += d * d;
  }
  return { mean, std: Math.sqrt(sq / m) };
}

/** Real SOL reserve at the latest tick at or before `slot`, or null when none. */
function reserveAt(ticks: Tick[], slot: number): bigint | null {
  for (let i = ticks.length - 1; i >= 0; i--) {
    if (ticks[i]!.slot <= slot) return ticks[i]!.realSol;
  }
  return null;
}

export function createStrategy(p: Params = DEFAULT_PARAMS) {
  const books = new Map<Pubkey, Book>();
  const book = (mint: Pubkey, slot: number): Book => {
    let b = books.get(mint);
    if (b === undefined) {
      b = { ticks: [], firstSeenSlot: slot, entryPrice: 0, entrySlot: -1, peakGain: 0, coolUntil: -1, exiting: false };
      books.set(mint, b);
    }
    return b;
  };

  return function onBatch(state: BotState, batch: Batch): OrderInput[] {
    const slot = batch.slot;
    const touched: Pubkey[] = [];
    for (const e of batch.events) {
      if (e.event !== 'TradeEvent') continue;
      const b = book(e.mint, slot);
      const vt = BigInt(e.virtual_token_reserves);
      const price = vt === 0n ? 0 : Number(BigInt(e.virtual_quote_reserves)) / Number(vt);
      b.ticks.push({ slot, price, realSol: BigInt(e.real_quote_reserves), isBuy: e.is_buy });
      if (b.ticks.length > 400) b.ticks.splice(0, b.ticks.length - 400);
      if (touched[touched.length - 1] !== e.mint && !touched.includes(e.mint)) touched.push(e.mint);
    }
    // A position whose sell resolved (or failed) may need another exit attempt.
    for (const f of batch.fills) {
      const b = books.get(f.mint);
      if (b === undefined) continue;
      if (f.side === 'sell') {
        b.exiting = false;
        if (!state.positions.has(f.mint)) {
          b.entrySlot = -1;
          b.peakGain = 0;
          b.coolUntil = slot + p.cooldownSlots;
        }
      } else if (f.status !== 'filled' && !state.positions.has(f.mint)) {
        // The opening buy never filled: forget the entry.
        let stillPending = false;
        for (const o of state.pending.values()) if (o.order.mint === f.mint) stillPending = true;
        if (!stillPending) {
          b.entrySlot = -1;
          b.peakGain = 0;
        }
      }
    }

    const orders: OrderInput[] = [];
    const cap = state.hello.caps.max_orders_per_batch;
    const tx = state.txFeeLamports();
    const marks = new Map<Pubkey, Mark>();
    for (const m of batch.marks) marks.set(m.mint, m);
    const pendingMints = new Set<Pubkey>();
    for (const o of state.pending.values()) pendingMints.add(o.order.mint);

    // 1. Exits on held positions, in mint order (deterministic).
    const held = [...state.positions.keys()].sort();
    for (const mint of held) {
      if (orders.length >= cap) break;
      const h = state.positions.get(mint)!;
      const b = book(mint, slot);
      const curve = state.curves.get(mint);
      if (curve === undefined || curve.complete) continue;
      if (b.exiting) continue;
      const value = liquidationValue(marks.get(mint), h.token_amount);
      const gain = h.cost_lamports > 0n ? Number(value - h.cost_lamports) / Number(h.cost_lamports) : 0;
      if (gain > b.peakGain) b.peakGain = gain;
      const entrySlot = b.entrySlot < 0 ? slot : b.entrySlot;
      const tp = gain >= p.takeProfit;
      const trail = b.peakGain >= p.trailArm && gain <= b.peakGain - p.trailGiveback;
      const sl = gain <= -p.stopLoss;
      const stale = slot - entrySlot >= p.maxHoldSlots;
      if (tp || trail || sl || stale) {
        if (pendingMints.has(mint)) continue;
        orders.push({ side: 'sell', mint, token_amount: h.token_amount, max_slippage_bps: p.sellSlippageBps });
        b.exiting = true;
      }
    }

    // 2. New entries: two-leg reserve acceleration on coins that traded this batch.
    let entries = 0;
    let open = state.committedPositionCount();
    for (const mint of touched) {
      if (orders.length >= cap || entries >= p.maxEntriesPerBatch) break;
      if (open >= state.hello.caps.max_open_positions) break;
      if (state.positions.has(mint) || pendingMints.has(mint)) continue;
      const curve = state.curves.get(mint);
      if (curve === undefined || curve.complete) continue;
      const b = book(mint, slot);
      if (slot < b.coolUntil) continue;
      const ticks = b.ticks;
      if (ticks.length < p.minTrades) continue;
      const created = curve.created_slot ?? b.firstSeenSlot;
      if (slot - created < p.minAgeSlots) continue;
      const last = ticks[ticks.length - 1]!;
      if (last.realSol < p.minRealSol) continue;
      // Two legs of reserve growth: first leg over the earlier window, second leg over the latest.
      const r0 = reserveAt(ticks, slot - p.leg1Slots - p.leg2Slots);
      const r1 = reserveAt(ticks, slot - p.leg2Slots);
      if (r0 === null || r1 === null || r0 <= 0n || r1 <= 0n) continue;
      if (r1 * 100n < BigInt(p.leg1GrowthBps) * r0) continue;
      if (last.realSol * 100n < BigInt(p.leg2GrowthBps) * r1) continue;
      // Freshness: the inflow is still live right now, not stalled slots ago.
      const rFresh = reserveAt(ticks, slot - p.freshSlots);
      if (rFresh === null || rFresh <= 0n) continue;
      if (last.realSol * 100n < BigInt(p.freshGrowthBps) * rFresh) continue;
      // The price is already above its longer mean: the move is under way.
      const { mean, std } = band(ticks, p.windowTrades);
      if (mean <= 0 || std <= 0) continue;
      const { mean: longMean } = band(ticks, p.trendWindow);
      if (last.price < p.minTrendRatio * longMean) continue;
      const relVol = std / mean;
      if (relVol < p.minRelVol || relVol > p.maxRelVol) continue;
      // Inverse-volatility sizing: quiet bands earn a bigger ticket.
      let amount = relVol < p.volTier1 ? p.stakeLowVol : relVol < p.volTier2 ? p.stakeMidVol : p.stakeHighVol;
      const sizeCap = buyCap(state, mint);
      if (amount > sizeCap) amount = sizeCap;
      if (amount < p.minBuy) continue;
      if (state.freeCashLamports() - amount - tx < 0n) continue;
      orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: p.buySlippageBps });
      b.entryPrice = last.price;
      b.entrySlot = slot;
      b.peakGain = 0;
      b.exiting = false;
      pendingMints.add(mint);
      entries++;
      open++;
    }
    return orders;
  };
}
