// medium.js - Medium bot. Level id 'medium'. The Python simulator's `smart` bot, ported decision for decision
// (the arithmetic is in smart-core.js). In words: it plays the card with the best value, where
//
//   value = P(this card keeps the hit) x the Ned cards on the table
//         - P(this card stays the closest over the line) x the cost of the Inn cards a ricochet would take
//         - a little for a middle card (5 to 9: they hit most lines)
//
// and a blind leader averages that over every line it thinks is still to come.
//
// HONEST_INFO. The Python bot knew two things a seated player cannot:
//   (1) its "cards I cannot place" list left out the cards dealt out of the game (it knew the others'
//       hands exactly);
//   (2) a blind leader averaged over the lines still in the Ned deck, which at 4 and 5 players leaves out
//       the Dawn cards put back unseen.
// With HONEST_INFO true (the shipped setting, a decision of the design) the left-out cards count as
// unplaceable and the blind leader averages over EVERY line not yet turned, the removed Dawn cards
// included, using only what viewFor shows. With it false the bot reads those two facts as the Python did;
// that needs the full state, so it works only through mediumActionFromState(state, { honest: false })
// and the recorded-decision tests. A view cannot carry the left-out or removed cards, so a view call with
// honest = false throws.
//
// The decision is a pure function of plain data (smartChoose), so the SAME code serves the real bot (from a
// view) and Hard's rollouts (from a full state, no viewFor per step). It returns one of the legal actions it
// was given; at a hand end that is { type: 'continue' }.

import { legalActionsFromView } from '../engine/index.js';
import { getValidActions } from '../engine/legality.js';
import { nedLine } from '../engine/cards.js';
import { rewardFor } from '../engine/rules.js';
import { rngNext } from '../engine/rng.js';
import { rankOf, smartChoose, smartScores } from './smart-core.js';

/** The shipped setting (see the header): no peeking at the left-out cards or the removed Dawn cards. */
export const HONEST_INFO = true;

/** Cards of each rank in the deck (four suits). */
const SUITS_PER_RANK = 4;

/** The reward table [0..12] in the Python's unit (pounds / 100) for these game params. */
export function rewardUnits(params) {
  const out = new Array(13).fill(0);
  for (let l = 1; l <= 12; l++) out[l] = rewardFor(l, params) / 100;
  return out;
}

/**
 * The cost of one more ricochet for `seat`, in the Python's unit (pounds / 100): the Python's
 * cost-of-a-ricochet function (the Python reference simulator, Inn pile on). A ricochet now would take k = innPile + 1
 * Inn cards (the middle's, and this trick's own). The censure times a share set by `post`, the seat's lead over the
 * next-most seat once it holds them: post = mine + k - other, other = the most Inn cards any other seat holds.
 * 0.6 at post = 0 or 1, 0.3 at 2, 0.15 below 0, 0.1 above 2. (With an empty middle this is the v2 heuristic.)
 * @param {object} params     game params (censureCost)
 * @param {number[]} held     the Inn cards every seat holds this hand
 * @param {number} seat
 * @param {number} innPile    the Inn cards in the middle before this trick
 */
export function ricochetEv(params, held, seat, innPile) {
  let other = -Infinity;
  for (let s = 0; s < held.length; s++) if (s !== seat && held[s] > other) other = held[s];
  const post = held[seat] + innPile + 1 - other;
  const share = post === 0 || post === 1 ? 0.6 : post === 2 ? 0.3 : post < 0 ? 0.15 : 0.1;
  return (params.censureCost / 100) * share;
}

/** Counts of each rank 1-12 in a card list, added into `cnt`. */
function addRanks(cnt, cards, sign = 1) {
  for (const c of cards) cnt[rankOf(c)] += sign;
}

/**
 * The lines still to come as a blind leader sees them (honest): every line of the 12 Ned cards not yet turned
 * this hand (not in the centre, not claimed), the removed Dawn cards included.
 * @param {object} params   game params (nightLines, dawnLines)
 * @param {string[]} pile   Ned ids standing in the centre
 * @param {string[]} claimedFlat  every Ned id claimed this hand
 */
export function honestPool(params, pile, claimedFlat) {
  const left = new Array(13).fill(0);
  for (const l of params.nightLines) left[l]++;
  for (const l of params.dawnLines) left[l]++;
  for (const id of pile) left[nedLine(id)]--;
  for (const id of claimedFlat) left[nedLine(id)]--;
  const pool = [];
  for (let l = 1; l <= 12; l++) for (let k = 0; k < left[l]; k++) pool.push(l);
  return pool;
}

/**
 * Builds the decision input from plain facts. Both real sources (view, state) and the recorded Python
 * decisions go through here.
 * @param {object} f  { trick, line, laterCount, kLater, cnt (unseen cards by rank), pileLines, pool, params,
 *   held (the Inn cards every seat holds this hand), innPile (the Inn cards in the middle), seat }
 */
export function ctxFromFacts(f) {
  let total = 0;
  for (let r = 1; r <= 12; r++) total += f.cnt[r];
  return {
    trick: f.trick, line: f.line, laterCount: f.laterCount, kLater: f.kLater, unseenByRank: f.cnt, unseenTotal: total,
    pile: f.pileLines, pool: f.pool, reward: rewardUnits(f.params), ricochetEv: ricochetEv(f.params, f.held, f.seat, f.innPile),
  };
}

/**
 * The decision input from a view (what the real bot sees). Always honest.
 * @param {object} view
 * @param {{ honest?: boolean }} [opts]
 */
export function ctxFromView(view, opts = {}) {
  const honest = opts.honest === undefined ? HONEST_INFO : opts.honest;
  if (!honest) throw new Error('HONEST_INFO = false needs the full state: a view cannot carry the left-out or the removed cards');
  const trick = view.trick ? view.trick.plays : [];
  let laterCount;
  let kLater = 0;
  if (view.trick) {
    const later = view.trick.seats.slice(trick.length + 1);
    laterCount = later.length;
    for (const s of later) kLater += view.handCounts[s];
  } else {
    laterCount = view.n - 1;
    for (let s = 0; s < view.n; s++) if (s !== view.seat) kLater += view.handCounts[s];
  }
  const cnt = new Array(13).fill(SUITS_PER_RANK);
  cnt[0] = 0;
  addRanks(cnt, view.hand, -1);
  for (const t of view.tricks) for (const p of t.plays) cnt[rankOf(p.card)]--;
  for (const p of trick) cnt[rankOf(p.card)]--;
  return ctxFromFacts({
    trick, line: view.line, laterCount, kLater, cnt, pileLines: view.pile.map(nedLine),
    pool: honestPool(view.params, view.pile, view.claimed.flat()), params: view.params,
    held: view.innHeld, innPile: view.innPile, seat: view.seat,
  });
}

/**
 * The decision input for the seat to act in a full state (Hard's rollouts, the simulator, the tests).
 * honest = true reads exactly what ctxFromView would; honest = false reads the Python's two extra facts.
 * @param {object} st
 * @param {{ honest?: boolean }} [opts]
 */
export function ctxFromState(st, opts = {}) {
  const honest = opts.honest === undefined ? HONEST_INFO : opts.honest;
  const seat = st.toAct;
  const trick = st.trick ? st.trick.plays : [];
  let laterCount;
  let kLater = 0;
  if (st.trick) {
    const later = st.trick.seats.slice(trick.length + 1);
    laterCount = later.length;
    for (const s of later) kLater += st.hands[s].length;
  } else {
    laterCount = st.n - 1;
    for (let s = 0; s < st.n; s++) if (s !== seat) kLater += st.hands[s].length;
  }
  const cnt = new Array(13).fill(0);
  for (let s = 0; s < st.n; s++) if (s !== seat) addRanks(cnt, st.hands[s]);
  if (honest) addRanks(cnt, st.out);
  let pool;
  if (honest) pool = honestPool(st.params, st.pile, st.claimed.flat());
  else pool = st.nedDeck.map(nedLine);
  return ctxFromFacts({
    trick, line: st.line, laterCount, kLater, cnt, pileLines: st.pile.map(nedLine), pool, params: st.params,
    held: st.innHeld, innPile: st.innPile, seat,
  });
}

/**
 * The noise draws for a decision: one r per candidate from the bot's own stream (none for a single option).
 * @param {{s:number}|null|undefined} rng
 * @param {number} count
 */
function draws(rng, count) {
  if (!rng || count < 2) return null;
  const r = new Array(count);
  for (let i = 0; i < count; i++) r[i] = rngNext(rng);
  return r;
}

/**
 * @param {object} ctx   ctxFromView() / ctxFromState()
 * @param {{type:string, card?:string}[]} legal  the legal actions
 * @param {{s:number}|null} [rng]  tie-break stream (none: ties go to the first legal card)
 */
export function mediumChoose(ctx, legal, rng = null) {
  if (legal.length === 1) return legal[0];
  const card = smartChoose(ctx, legal.map((a) => a.card), draws(rng, legal.length));
  return legal.find((a) => a.card === card);
}

/** The value of every legal card, before the noise (for tests and tuning). */
export function mediumScores(ctx, legal) {
  return smartScores(ctx, legal.map((a) => a.card));
}

/** The Medium choice from a view (what the real bot sees). */
export function chooseMediumFromView(view, rng = null) {
  const legal = legalActionsFromView(view);
  if (legal.length === 1) return legal[0];
  return mediumChoose(ctxFromView(view), legal, rng);
}

/**
 * The Medium choice for the seat to act in a full state (Hard's rollouts: no view is built).
 * @param {object} st
 * @param {{ honest?: boolean, rng?: {s:number}|null }} [opts]  rng: the tie-break stream, advanced in place
 *   (none: ties go to the first legal card). A rollout passes the world's own stream (st.rng), so it is
 *   reproducible and every candidate action sees the same noise.
 */
export function mediumActionFromState(st, opts = {}) {
  const legal = getValidActions(st);
  if (legal.length === 1) return legal[0];
  return mediumChoose(ctxFromState(st, opts), legal, opts.rng || null);
}

export const mediumBot = {
  id: 'medium',
  label: 'Medium',
  chooseAction(view, rng) {
    return chooseMediumFromView(view, rng);
  },
};
