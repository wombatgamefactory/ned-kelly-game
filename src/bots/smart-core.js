// smart-core.js - the Python simulator's `smart` bot, ported line for line (Table.choose / Table.value of the
// original, in the rules of record: closest-over ricochet, rewards 1/2/3, flip after the lead, and the
// Royal Commission penalty with the Inn pile, the Python reference simulator). Pure
// arithmetic on plain data; it knows nothing of views or states. medium.js builds its input.
//
// The Python decision, in words:
//   value of playing card c = P(c keeps the hit) x (the pile worth taking)
//                           - P(c stays the closest card over the line) x (the cost of one more ricochet)
//                           - 0.15 for a middle card (5 to 9: they hit most lines, so keep them)
//   * A follower knows the line. The last card of the trick (nobody left to play) is certain: P = 1.
//     Otherwise P(keep) = (1 - m / U) ^ max(1, k // 2), where U is the number of cards the seat cannot
//     place, m the number of them that would beat this card for the hit (ranks above c, at or under the
//     line), and k the cards still to be played by the seats after it; P(top) is the same for the
//     ricochet (m = ranks over the line and under c).
//   * A blind leader does not know the line: it averages the value over every line it thinks is still to
//     come, with the pile worth that much more (the Ned card is turned after the lead).
//   * Ties between equal values are broken by a small random number (1e-3 x r), r in [0, 1).
//
// The cost of one more ricochet (medium.js ricochetEv, the Python's cost-of-a-ricochet function) is the censure (5) times
// a share that depends on the Inn cards the seat would hold after taking the middle's (pile + 1) against the most
// any other seat holds, post = mine + pile + 1 - other: 0.6 at post = 0 or 1 (it would tie for the most or take
// the lead), 0.3 at 2, 0.15 below 0, 0.1 above 2.
//
// All money is in the Python's unit, pounds / 100 (a reward is 1, 2 or 3; a censure costs 5), because
// the 0.15 penalty is in that unit.

import { fullDeck, cardSuit, cardValue } from '../engine/index.js';

const RANK = new Map();
const SUIT = new Map();
for (const c of fullDeck()) {
  RANK.set(c, cardValue(c));
  SUIT.set(c, cardSuit(c));
}

/** The number on a trooper card id (1-12). */
export const rankOf = (card) => RANK.get(card);
/** The suit of a trooper card id. */
export const suitOf = (card) => SUIT.get(card);

/** The Python's "keep the middle cards" penalty, for ranks 5 to 9 (in pounds / 100). */
export const MIDDLE_PENALTY = 0.15;
/** The size of the tie-breaking noise (the Python's 1e-3 x random()). */
export const NOISE = 1e-3;
/** The line a blind leader assumes when it thinks no line is left (the Python's `or [7]`). */
export const FALLBACK_LINE = 7;

/**
 * The best card at or under the line and the best card over it among the plays already made (the
 * Python's outcome_now on the trick as it stands): the hit is the highest at or under, the ricochet the
 * lowest over; equal ranks go to a led-suit card, then to the card played first.
 * @param {{seat:number, card:string}[]} plays
 * @param {number} line
 */
export function bestSoFar(plays, line) {
  const led = plays.length ? SUIT.get(plays[0].card) : null;
  let uRank = -1; let uLed = false;
  let oRank = 99; let oLed = false;
  for (const p of plays) {
    const r = RANK.get(p.card);
    const isLed = SUIT.get(p.card) === led;
    if (r <= line) {
      if (r > uRank || (r === uRank && isLed && !uLed)) { uRank = r; uLed = isLed; }
    } else if (r < oRank || (r === oRank && isLed && !oLed)) { oRank = r; oLed = isLed; }
  }
  return { uRank, uLed, oRank, oLed };
}

/**
 * Does a card played now (after every card in `plays`) take the hit / the ricochet?
 * @returns {{ under: boolean, over: boolean }}
 */
export function standing(best, rank, isLed, line) {
  if (rank <= line) return { under: rank > best.uRank || (rank === best.uRank && isLed && !best.uLed), over: false };
  return { under: false, over: rank < best.oRank || (rank === best.oRank && isLed && !best.oLed) };
}

/**
 * What one decision needs (everything else the Python read is derived from these).
 * @typedef {object} SmartCtx
 * @property {{seat:number, card:string}[]} trick  the cards already played to this trick, in order ([] when leading)
 * @property {number|null} line        the line, or null when leading blind
 * @property {number} laterCount       seats still to play after this one
 * @property {number} kLater           cards left in those seats' hands
 * @property {number[]} unseenByRank   [0..12]: how many cards of each rank this seat cannot place
 * @property {number} unseenTotal      the sum of unseenByRank
 * @property {number[]} pile           the lines of the Ned cards standing in the centre (the turned one included)
 * @property {number[]} pool           the lines a blind leader averages over
 * @property {number[]} reward         [0..12]: pounds / 100 for a Ned card of that line
 * @property {number} ricochetEv        the cost of one more ricochet for the deciding seat, in pounds / 100
 */

/**
 * The Python's value() for every candidate card (a blind leader's is the mean over the pool), before the noise.
 * @param {SmartCtx} ctx
 * @param {string[]} cands  the legal cards, in the order the caller wants them tried
 * @returns {number[]}
 */
export function smartScores(ctx, cands) {
  const { trick, line, laterCount, kLater, unseenByRank, ricochetEv } = ctx;
  const U = Math.max(1, ctx.unseenTotal);
  const pw = Math.max(1, kLater >> 1); // k_later // 2
  const pre = new Array(13).fill(0); // pre[r] = unseen cards of rank 1..r
  for (let r = 1; r <= 12; r++) pre[r] = pre[r - 1] + unseenByRank[r];
  const ledSuit = trick.length ? SUIT.get(trick[0].card) : null;
  const pileNow = ctx.pile.reduce((a, l) => a + ctx.reward[l], 0);

  const one = (card, l, stake, best) => {
    const rank = RANK.get(card);
    const isLed = ledSuit === null ? true : SUIT.get(card) === ledSuit;
    const st = standing(best, rank, isLed, l);
    let v = 0;
    if (laterCount > 0) {
      if (st.under) {
        const m = pre[l] - pre[rank]; // unseen ranks above this card and at or under the line
        v += (1 - m / U) ** pw * stake;
      }
      if (st.over) {
        const m = pre[rank - 1] - pre[l]; // unseen ranks over the line and under this card
        v -= (1 - m / U) ** pw * ricochetEv;
      }
    } else {
      if (st.under) v += stake;
      if (st.over) v -= ricochetEv;
    }
    if (rank >= 5 && rank <= 9) v -= MIDDLE_PENALTY;
    return v;
  };

  if (line !== null) {
    const best = bestSoFar(trick, line);
    return cands.map((c) => one(c, line, pileNow, best));
  }
  const pool = ctx.pool.length ? ctx.pool : [FALLBACK_LINE];
  const bests = pool.map((l) => bestSoFar(trick, l)); // empty for a lead, but kept general
  return cands.map((c) => {
    let sum = 0;
    for (let i = 0; i < pool.length; i++) sum += one(c, pool[i], pileNow + ctx.reward[pool[i]], bests[i]);
    return sum / pool.length;
  });
}

/**
 * The card the Python's smart bot plays: the highest value plus noise, the first card winning a tie.
 * @param {SmartCtx} ctx
 * @param {string[]} cands
 * @param {number[]|null} rand  one r in [0, 1) per candidate, in order (null: no noise)
 */
export function smartChoose(ctx, cands, rand = null) {
  if (cands.length === 1) return cands[0];
  const vals = smartScores(ctx, cands);
  let best = 0;
  let bestV = -1e9;
  for (let i = 0; i < cands.length; i++) {
    const v = vals[i] + (rand ? rand[i] * NOISE : 0);
    if (v > bestV) { bestV = v; best = i; }
  }
  return cands[best];
}

/**
 * The Python's `greedy` beginner: the highest card at or under the line, else the lowest card; leading
 * blind it assumes a line of 7. The first of equal cards in `cands` wins.
 */
export function greedyChoose(cands, line) {
  const l = line === null ? FALLBACK_LINE : line;
  let top = null;
  for (const c of cands) if (RANK.get(c) <= l && (top === null || RANK.get(c) > RANK.get(top))) top = c;
  if (top !== null) return top;
  let low = cands[0];
  for (const c of cands) if (RANK.get(c) < RANK.get(low)) low = c;
  return low;
}
