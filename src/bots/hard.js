// hard.js - Hard bot: determinised Monte Carlo search with Medium rollouts. Level id 'hard'.
//
// At each real decision (a card to play):
//   1. Sample worlds consistent with what this seat can see (engine determinise()): the trooper cards it
//      cannot place (the other hands and the cards dealt out) are dealt to the other hands honouring every
//      suit a seat has SHOWN it lacks (a card off the led suit shows a void); the Ned deck is the unturned
//      Night cards in a random order, then a random `dawnLeft` of the unturned Dawn cards (the rest are the
//      removed ones, which the seat cannot tell apart). The Inn counts (held and in the middle) are public and copied.
//   2. In EACH world, play every candidate card, then finish the hand with the Medium policy for EVERY seat
//      (this one included), using the real engine (applyAction): the line, the hit, the standing pile, the
//      ricochet and the Royal Commission at the end of the hand are all played out.
//   3. Score a rollout by the margin at the end of the hand: my running total minus the best rival's. An
//      action's score is the mean over worlds. The same worlds serve every candidate (common random numbers,
//      and Medium's tie-break noise comes from each world's own stream), so the comparison is paired and
//      much less noisy.
//   4. On the last hand of the game the end-of-game result (totals, then fewest censures, then shared
//      wins, taken from the engine's gameResult) is a minor term: HARD_WIN_BONUS for a sole win, half of it
//      for a shared win, minus it for a loss.
//
// It reads only its view. It draws from the rng it is given (so a game is reproducible from a seed) and
// never reads a clock: the cost of a decision is bounded by a fixed budget of rollouts. A CALLER that wants
// a wall-clock limit passes `ctx.expired` (a function returning true once the time is up): the search then
// stops between worlds and uses the worlds done so far or, with fewer than HARD_MIN_WORLDS_ON_TIMEOUT done,
// Medium's choice. The UI's Web Worker supplies it (HARD_TIME_BUDGET_MS); on an error or a worker that
// never answers, the UI switches to the bot named by `fallback` (Medium).

import { applyAction, determinise, legalActionsFromView } from '../engine/index.js';
import { mediumActionFromState, chooseMediumFromView } from './medium.js';

// ---- tuning constants ------------------------------------------------------------------------------------
/** Worlds sampled per decision when there are few candidates (the nominal sample count). */
export const HARD_SAMPLES = 32;
/** Fewest worlds per decision, however many candidates there are. */
export const HARD_MIN_SAMPLES = 8;
/** Cap on rollouts per decision (worlds x candidates). */
export const HARD_MAX_ROLLOUTS = 288;
/** Margin points (pounds / 100) added to the score of the action Medium would choose (a prior that damps sampling noise). */
export const HARD_MEDIUM_PRIOR = 0.15;
/** Margin points (pounds / 100) for winning the whole game outright (half if shared, negative if lost); last hand only. */
export const HARD_WIN_BONUS = 0.25;
/**
 * Wall-clock budget for one decision in the browser worker, in milliseconds. The worker builds `ctx.expired`
 * from it; this file never reads a clock. The normal budget of rollouts finishes far inside it on a laptop;
 * it is the guard for a slow phone.
 */
export const HARD_TIME_BUDGET_MS = 1500;
/** If the budget runs out with fewer worlds than this done, Hard returns Medium's choice instead. */
export const HARD_MIN_WORLDS_ON_TIMEOUT = 3;
/** Timing targets in Node at the largest table (5 players), in milliseconds per decision; tests/bots.mjs checks them. */
export const HARD_TARGET_P50_MS = 60;
export const HARD_TARGET_P95_MS = 250;

/** Margins are in the engine's money (pounds); the constants above are in pounds / 100, as Medium's values are. */
const UNIT = 100;

/**
 * A copy of a determinised world that applyAction can mutate without touching the original, much cheaper
 * than a deep copy. The copy's game is cut to end with the current hand (params.handsPerGame = handNo + 1),
 * so the engine scores the hand and stops instead of dealing the next one. Every array or object the engine
 * changes in place is copied; everything it only reads is shared. tests/bots.mjs proves a rollout leaves the
 * original world byte for byte unchanged.
 */
export function cloneWorld(s) {
  const measures = { ...s.measures };
  for (const k of Object.keys(measures)) if (Array.isArray(measures[k])) measures[k] = measures[k].slice();
  return {
    ...s,
    params: { ...s.params, handsPerGame: s.handNo + 1 },
    rng: { s: s.rng.s },
    hands: s.hands.slice(),
    setAside: s.setAside.slice(),
    nedDeck: s.nedDeck.slice(),
    pile: s.pile.slice(),
    innHeld: s.innHeld.slice(),
    claimed: s.claimed.map((r) => r.slice()),
    trick: s.trick ? { ...s.trick, plays: s.trick.plays.slice() } : null,
    tricks: s.tricks.slice(),
    handLog: s.handLog.slice(),
    totals: s.totals.slice(),
    gameCensures: s.gameCensures.slice(),
    measures,
  };
}

/** The rollout policy: Medium for every seat, tie-breaks from the world's own stream. */
export const mediumPolicy = (st) => mediumActionFromState(st, { rng: st.rng });

/**
 * Plays the rest of the hand with the rollout policy for every seat; returns the margin of seat `me`
 * (in pounds / 100).
 * `lastHand`: this is the real game's last hand, so the game result (the tiebreak) counts a little.
 */
function rollout(st, me, lastHand, policy) {
  while (st.toAct !== null) applyAction(st, policy(st), { silent: true });
  let best = -Infinity;
  for (let s = 0; s < st.n; s++) if (s !== me && st.totals[s] > best) best = st.totals[s];
  let value = (st.totals[me] - best) / UNIT;
  if (lastHand && st.result) {
    const r = st.result;
    if (r.winners.includes(me)) value += r.winners.length === 1 ? HARD_WIN_BONUS : HARD_WIN_BONUS / 2;
    else value -= HARD_WIN_BONUS;
  }
  return value;
}

/** How many worlds to sample for this many candidate actions. */
export function samplesFor(candidates, maxRollouts = HARD_MAX_ROLLOUTS) {
  return Math.max(HARD_MIN_SAMPLES, Math.min(HARD_SAMPLES, Math.floor(maxRollouts / candidates)));
}

/** The view as the sampler needs it: the earlier hands' trick detail is dropped (the sampler copies it every world; the scores are all a rollout needs). */
export function samplingView(view) {
  return { ...view, handLog: view.handLog.map((h) => ({ ...h, tricks: [] })) };
}

const sameAction = (a, b) => a.type === b.type && a.card === b.card;

/**
 * The best action by mean margin; exposes the scores for tests and tuning.
 * @param {object} view
 * @param {{s:number}} rng
 * @param {{ samples?:number|null, prior?:number, policy?:(state:object)=>object, priorAction?:(view:object)=>object,
 *   expired?:(()=>boolean)|null }} [opts]
 *   policy: the rollout policy (state -> action), default Medium; priorAction: the choice that gets the prior;
 *   expired: the caller's clock (see the file header).
 * @returns {{ action:object, scores:number[], worlds:number }}
 */
export function searchAction(view, rng, { samples = null, prior = HARD_MEDIUM_PRIOR, policy = mediumPolicy, priorAction = chooseMediumFromView, expired = null } = {}) {
  const legal = legalActionsFromView(view);
  if (legal.length === 1) return { action: legal[0], scores: [0], worlds: 0 };
  const me = view.seat;
  const nWorlds = samples === null ? samplesFor(legal.length) : samples;
  const sums = legal.map(() => 0);
  const light = samplingView(view);
  const lastHand = view.handNo + 1 >= view.params.handsPerGame;
  let done = 0;
  for (let w = 0; w < nWorlds; w++) {
    if (expired && expired()) break;
    const world = determinise(light, rng);
    for (let i = 0; i < legal.length; i++) {
      const st = cloneWorld(world);
      applyAction(st, legal[i], { silent: true });
      sums[i] += rollout(st, me, lastHand, policy);
    }
    done++;
  }
  const priorChoice = priorAction(view);
  if (done < (expired ? HARD_MIN_WORLDS_ON_TIMEOUT : 1)) {
    return { action: legal.find((a) => sameAction(a, priorChoice)) || legal[0], scores: sums.map(() => 0), worlds: done };
  }
  let bestIndex = 0;
  let bestScore = -Infinity;
  const scores = sums.map((sum, i) => sum / done + (sameAction(legal[i], priorChoice) ? prior : 0));
  for (let i = 0; i < legal.length; i++) {
    if (scores[i] > bestScore) { bestScore = scores[i]; bestIndex = i; }
  }
  return { action: legal[bestIndex], scores, worlds: done };
}

export const hardBot = {
  id: 'hard',
  label: 'Hard',
  /** When Hard runs out of time or fails, the UI falls back to this level (index.js getFallbackBot). */
  fallback: 'medium',
  /**
   * @param {object} view
   * @param {{s:number}} rng
   * @param {{ expired?: () => boolean }} [ctx] the caller's clock (the worker supplies one)
   */
  chooseAction(view, rng, ctx) {
    return searchAction(view, rng, { expired: (ctx && ctx.expired) || null }).action;
  },
};
