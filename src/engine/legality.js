// legality.js - legal actions, block reasons and the trick outcome rule (R4.4 - R4.6, R5.1 - R5.4).
//
// ONE implementation of "which cards may this seat play": playableCards(). It reads only the actor's
// own hand and the current trick's led suit, so getValidActions (full state) and legalActionsFromView
// (a bot's view, view.js) both call it and cannot disagree. The line never matters to legality (R4.6).
// applyAction refuses through getActionBlockReason, which asks the same function.
//
// ONE implementation of "who hits, who ricochets": trickOutcome(). The engine resolves every trick with
// it, and previews and bots call it on partial tricks, so nobody re-derives the rule.
//
// Actions (the acting seat is always state.toAct; actions carry no seat):
//   { type: 'play', card }   phases 'lead' and 'follow': a card to the trick
//   { type: 'continue' }     phase 'handEnd': gather and deal the next hand, or end the game (R9.4)

import { SUIT_NAMES } from './rules.js';
import { cardSuit, cardValue, cardName, listCardNames } from './cards.js';

/**
 * Every card of `hand` that may be played now (R4.1, R4.4).
 * @param {string[]} hand
 * @param {string|null} ledSuit   the led suit, or null when leading (anything may be led)
 */
export function playableCards(hand, ledSuit) {
  if (ledSuit === null) return [...hand];
  const follow = hand.filter((c) => cardSuit(c) === ledSuit);
  return follow.length ? follow : [...hand]; // must follow suit if able
}

/** playableCards as the engine offers them (no card here is interchangeable with another). */
export function legalCards(hand, ledSuit) {
  return playableCards(hand, ledSuit);
}

/**
 * The outcome of a (possibly partial) trick against a line (R5.1 - R5.4, R5.11, R5.12).
 * Every card is exactly one of: 'hit' (the highest at or under the line), 'under' (at or under, not the
 * hit), 'ricochet' (the lowest over the line), 'flew-high' (over, not the ricochet). Equal ranks: the
 * led-suit card first, then the card played first, for the hit and the ricochet alike (R5.4).
 * @param {{seat:number, card:string}[]} plays  in play order; plays[0] is the lead
 * @param {number} line
 * @returns {{ hit: null|{index:number, seat:number, card:string, exact:boolean},
 *   ricochet: null|{index:number, seat:number, card:string}, roles: string[],
 *   tie: { hit: boolean, ricochet: boolean } }}
 *   tie.hit / tie.ricochet: another candidate had the same rank, so R5.4 decided it.
 */
export function trickOutcome(plays, line) {
  const led = plays.length ? cardSuit(plays[0].card) : null;
  let hit = -1;
  let ric = -1;
  const better = (i, j, sign) => { // is play i a better candidate than play j?
    if (j < 0) return true;
    const ri = sign * cardValue(plays[i].card);
    const rj = sign * cardValue(plays[j].card);
    if (ri !== rj) return ri > rj;
    const li = cardSuit(plays[i].card) === led;
    const lj = cardSuit(plays[j].card) === led;
    if (li !== lj) return li;
    return i < j; // played first
  };
  plays.forEach((p, i) => {
    if (cardValue(p.card) <= line) { if (better(i, hit, 1)) hit = i; } else if (better(i, ric, -1)) ric = i;
  });
  const roles = plays.map((p, i) => {
    if (i === hit) return 'hit';
    if (i === ric) return 'ricochet';
    return cardValue(p.card) <= line ? 'under' : 'flew-high';
  });
  const tieAt = (k, under) => k >= 0 && plays.some((p, i) => i !== k && (cardValue(p.card) <= line) === under && cardValue(p.card) === cardValue(plays[k].card));
  return {
    hit: hit < 0 ? null : { index: hit, seat: plays[hit].seat, card: plays[hit].card, exact: cardValue(plays[hit].card) === line },
    ricochet: ric < 0 ? null : { index: ric, seat: plays[ric].seat, card: plays[ric].card },
    roles,
    tie: { hit: tieAt(hit, true), ricochet: tieAt(ric, false) },
  };
}

/**
 * The legal actions of the seat to act in a state-like object (state or view) (R16.1).
 * @param {string} phase 'lead' | 'follow' | 'handEnd' | 'over'
 * @param {string[]} hand  the actor's hand
 * @param {object|null} trick
 */
function actionsFor(phase, hand, trick) {
  if (phase === 'lead') return legalCards(hand, null).map((card) => ({ type: 'play', card }));
  if (phase === 'follow') return legalCards(hand, trick ? trick.ledSuit : null).map((card) => ({ type: 'play', card }));
  if (phase === 'handEnd') return [{ type: 'continue' }];
  return [];
}

/** Every legal action for state.toAct; empty when nobody may act. Complete and sound. */
export function getValidActions(state) {
  if (state.toAct === null || state.phase === 'over') return [];
  return actionsFor(state.phase, state.hands[state.toAct], state.trick);
}

/** Internal: shared with view.js. */
export { actionsFor as legalActionsFor };

/**
 * Why `seat` may not play `card` now, as a sentence addressed to that player, or null if it is legal.
 * For UI tooltips; checks in rule-book order.
 */
export function getPlayBlockReason(state, seat, card) {
  if (state.phase === 'over') return 'The game is over.';
  if (state.phase === 'handEnd') return 'The hand is over: continue to the next hand.';
  if (seat !== state.toAct) return 'It is not your turn.';
  const hand = state.hands[seat];
  if (!hand.includes(card)) return `You do not hold ${typeof card === 'string' && card.includes('-') ? cardName(card) : JSON.stringify(card)}.`;
  const led = state.trick ? state.trick.ledSuit : null;
  if (state.phase === 'lead') return null;
  const ok = playableCards(hand, led);
  if (ok.includes(card)) return null;
  const follow = hand.filter((c) => cardSuit(c) === led);
  return `You must follow suit: ${SUIT_NAMES[led]} was led, and you hold ${listCardNames(follow)}.`;
}

/** Why an action object is refused, or null. */
export function getActionBlockReason(state, action) {
  const ok = action && ((action.type === 'play' && typeof action.card === 'string') || action.type === 'continue');
  if (!ok) return `Unknown action ${JSON.stringify(action)}; actions are { type: 'play', card } and { type: 'continue' }.`;
  if (state.phase === 'over' || state.toAct === null) return 'The game is over.';
  if (state.phase === 'handEnd') return action.type === 'continue' ? null : 'The hand is over: continue to the next hand.';
  if (action.type !== 'play') return 'Play a card to the trick.';
  return getPlayBlockReason(state, state.toAct, action.card);
}
