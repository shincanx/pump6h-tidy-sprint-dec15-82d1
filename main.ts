// Near-graduation momentum paper trader for the pump.fun replay harness.
//
// Most fresh launches die, and buying at birth mostly buys the bundle's
// exit liquidity. This bot only pays full size for a coin that has already
// pulled serious SOL into its bonding curve (real quote reserves past a
// high gate, most of the way to graduation) while still young and with
// sell pressure still a minority of buy pressure. From there the remaining
// upside to graduation is a few tens of percent, so the exit matches it:
// a +25% take-profit, a trailing give-back once well in profit, a -20%
// stop (wide enough to survive ordinary shakeouts on the way up), and a
// short time stop so a stalled position frees its slot.
//
// The guardrail needs round trips on at least 20 coins in a 6-hour final
// window, and full-size candidates alone may not reach that. So if the
// count is behind schedule, small filler positions (0.02 SOL) are taken at
// progressively lower gates with tighter exits: they exist to meet the
// minimum bar at minimum cost, never to carry the PnL.
//
// Deterministic: no clock, no randomness, iteration only over
// insertion-ordered maps and the batch's own events.

import { runBot, LAMPORTS_PER_SOL } from './vendor/makefun-bot.ts';
import type { BotState, Batch, OrderInput } from './vendor/makefun-bot.ts';

const SOL = LAMPORTS_PER_SOL;

// Primary gate: real quote reserves (SOL actually in the curve) a young
// coin must reach before it earns a full-size position.
const GATE_SOL = 55n;
// A coin must cross the gate while still young (slots, ~0.4s each).
const MAX_AGE_SLOTS = 1500;
// Cumulative sells must stay below this share of cumulative buys at entry.
const MAX_SELL_SHARE = 0.35;
// Full stake: the harness size cap (1% of real reserves), at most this.
const MAX_STAKE = SOL / 2n;
const MIN_STAKE = SOL / 100n; // 0.01 SOL, the guardrail round-trip floor

// Primary exits, on net return versus cost (fees in the estimate).
const TAKE_PROFIT = 0.25;
const STOP_LOSS = -0.2;
const TRAIL_ARM = 0.15; // trailing stop arms once net return reaches +15%
const TRAIL_GIVEBACK = 0.08; // ...and fires after giving back 8 points
const MAX_HOLD_SLOTS = 1800; // ~12 minutes, then the slot is recycled

const BUY_SLIPPAGE_BPS = 2000;
const SELL_SLIPPAGE_BPS = 10000; // exits must fill, even into a dump

// Filler tier for the 20-coin guardrail: behind schedule, take tiny
// positions at lower gates with tighter, faster exits.
const FILLER_STAKE = SOL / 50n; // 0.02 SOL
const FILLER_TAKE_PROFIT = 0.15;
const FILLER_STOP_LOSS = -0.1;
const FILLER_MAX_HOLD_SLOTS = 600;
const TARGET_COINS = 20;
// [elapsed slots, filler gate in SOL] steps, checked in order.
const FILLER_STEPS: Array<[number, bigint]> = [
  [45000, 3n],
  [30000, 8n],
  [15000, 25n],
];

interface Coin {
  bornSlot: number;
  buySol: bigint;
  sellSol: bigint;
  traded: boolean;
}

const coins = new Map<string, Coin>();
const entrySlot = new Map<string, number>();
const peakRet = new Map<string, number>();
const fillerMints = new Set<string>();
let firstSlot: number | null = null;
let tradedCount = 0;

// Estimated net return if the whole position were sold right now.
function netReturn(state: BotState, mint: string): number | null {
  const curve = state.curves.get(mint);
  const holding = state.positions.get(mint);
  if (!curve || !holding || holding.cost_lamports <= 0n) return null;
  const vt = curve.virtual_token_reserves;
  const vq = curve.virtual_quote_reserves;
  const tokens = holding.token_amount;
  if (vt <= 0n || vq <= 0n || tokens <= 0n) return null;
  // Constant-product sell proceeds before fees: vq - k / (vt + tokens).
  const gross = (vq * tokens) / (vt + tokens);
  const feeBps = BigInt(
    state.hello.fees.protocol_bps_fallback + state.hello.fees.creator_bps_fallback,
  );
  const net = (gross * (10000n - feeBps)) / 10000n;
  return Number(net) / Number(holding.cost_lamports) - 1;
}

// The filler gate in force now, or null when fillers are not needed yet.
function fillerGate(state: BotState): bigint | null {
  if (tradedCount >= TARGET_COINS || firstSlot === null) return null;
  const elapsed = state.slot - firstSlot;
  for (const [after, gate] of FILLER_STEPS) {
    if (elapsed >= after) return gate;
  }
  return null;
}

function onBatch(state: BotState, batch: Batch): OrderInput[] {
  if (firstSlot === null) firstSlot = state.slot;

  // Fold this batch's flow into per-coin tallies.
  const touched: string[] = [];
  for (const e of batch.events) {
    let coin = coins.get(e.mint);
    if (!coin) {
      coin = { bornSlot: e.slot, buySol: 0n, sellSol: 0n, traded: false };
      coins.set(e.mint, coin);
    }
    if (e.event === 'CreateEvent') {
      coin.bornSlot = e.slot;
    } else if (e.event === 'TradeEvent') {
      const amount = BigInt(e.sol_amount || '0');
      if (e.is_buy) coin.buySol += amount;
      else coin.sellSol += amount;
      touched.push(e.mint);
    }
  }

  const caps = state.hello.caps;
  const orders: OrderInput[] = [];
  const pendingSells = new Set<string>();
  const pendingBuys = new Set<string>();
  for (const p of state.pending.values()) {
    if (p.order.side === 'sell') pendingSells.add(p.order.mint);
    else pendingBuys.add(p.order.mint);
  }

  // Exits first: selling promptly matters more than buying promptly.
  for (const [mint, holding] of state.positions) {
    if (pendingSells.has(mint)) continue;
    const ret = netReturn(state, mint);
    if (ret === null) continue;
    const peak = Math.max(peakRet.get(mint) ?? ret, ret);
    peakRet.set(mint, peak);
    const held = state.slot - (entrySlot.get(mint) ?? state.slot);
    const filler = fillerMints.has(mint);
    const exit = filler
      ? ret >= FILLER_TAKE_PROFIT || ret <= FILLER_STOP_LOSS || held >= FILLER_MAX_HOLD_SLOTS
      : ret >= TAKE_PROFIT ||
        ret <= STOP_LOSS ||
        (peak >= TRAIL_ARM && ret <= peak - TRAIL_GIVEBACK) ||
        held >= MAX_HOLD_SLOTS;
    if (exit && orders.length < caps.max_orders_per_batch) {
      orders.push({
        side: 'sell',
        mint,
        token_amount: holding.token_amount,
        max_slippage_bps: SELL_SLIPPAGE_BPS,
      });
    }
  }

  // Entries: only coins that traded in this batch can newly cross a gate.
  const gate = GATE_SOL * SOL;
  const fGate = fillerGate(state);
  let slotsFree = caps.max_open_positions - state.committedPositionCount();
  let freeCash = state.freeCashLamports();
  const tx = state.txFeeLamports();
  const seenNow = new Set<string>();
  for (const mint of touched) {
    if (slotsFree <= 0 || orders.length >= caps.max_orders_per_batch) break;
    if (seenNow.has(mint) || pendingBuys.has(mint) || state.positions.has(mint)) continue;
    seenNow.add(mint);
    const coin = coins.get(mint);
    if (!coin || coin.traded) continue;
    if (state.slot - coin.bornSlot > MAX_AGE_SLOTS) continue;
    const curve = state.curves.get(mint);
    if (!curve || curve.complete) continue;
    if (coin.buySol > 0n && Number(coin.sellSol) > MAX_SELL_SHARE * Number(coin.buySol)) continue;
    const cap = state.maxBuyLamports(mint);
    let stake: bigint;
    let filler = false;
    if (curve.real_quote_reserves >= gate) {
      stake = cap < MAX_STAKE ? cap : MAX_STAKE;
    } else if (fGate !== null && curve.real_quote_reserves >= fGate * SOL) {
      stake = cap < FILLER_STAKE ? cap : FILLER_STAKE;
      filler = true;
    } else {
      continue;
    }
    if (stake < MIN_STAKE || freeCash < stake + tx) continue;
    orders.push({
      side: 'buy',
      mint,
      quote_lamports: stake,
      max_slippage_bps: BUY_SLIPPAGE_BPS,
    });
    coin.traded = true;
    tradedCount += 1;
    if (filler) fillerMints.add(mint);
    entrySlot.set(mint, state.slot);
    peakRet.set(mint, -1);
    freeCash -= stake + tx;
    slotsFree -= 1;
  }

  return orders;
}

await runBot({ onBatch });
