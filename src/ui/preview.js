// preview.js - "what would this card do?", by clone-and-apply (R10.12).
//
// The UI never re-derives a rule. To hint at a follower's card it copies the state, applies the action
// with the engine and reads what happened: if that card completes the trick, the trick-resolved event
// gives its final role; otherwise the engine's trickOutcome() names its role as the trick stands.
// Two things keep a hint from leaking hidden information:
//   * the copy plays NO forced cards for the other seats (every seat is made manual), so a hint never
//     reveals what another player would be forced to play;
//   * a LEAD is never applied at all: applying it would turn the Ned card, and the line is unknown to
//     the leader (R4.2, R10.1). A lead hint only says the card is fired blind.
// The real state is never touched.

import { applyAction, getActionBlockReason, trickOutcome, cloneState, cardValue, rewardFor, nedLine } from '../engine/index.js';

/**
 * @param {object} state  the live state; the seat to act is state.toAct
 * @param {string} card
 * @returns {null | object}  null if the card may not be played now. Otherwise
 *   { kind: 'lead', seat, card } or
 *   { kind: 'follow', seat, card, line, under, role ('hit'|'under'|'ricochet'|'flew-high'), final,
 *     remaining, hitSeat, hitCard, pileValue, took (the Inn cards a ricochet would take: the middle plus this trick's), held (the Inn cards the seat would then hold) }
 */
export function previewCard(state, card) {
  const seat = state.toAct;
  if (seat === null || (state.phase !== 'lead' && state.phase !== 'follow')) return null;
  const action = { type: 'play', card };
  if (getActionBlockReason(state, action) !== null) return null;
  if (state.phase === 'lead') return { kind: 'lead', seat, card };
  const sim = cloneState(state);
  sim.manualSeats = Array.from({ length: sim.n }, (_, s) => s);
  const events = applyAction(sim, action);
  const line = state.line;
  const pileValue = state.pile.reduce((a, id) => a + rewardFor(nedLine(id), state.params), 0);
  const base = {
    kind: 'follow', seat, card, line, under: cardValue(card) <= line, pileValue,
    took: state.innPile + 1, held: state.innHeld[seat] + state.innPile + 1,
  };
  const resolved = events.find((e) => e.type === 'trick-resolved');
  if (resolved) {
    const mine = resolved.plays.find((p) => p.seat === seat);
    const hit = resolved.plays.find((p) => p.role === 'hit');
    return { ...base, role: mine.role, final: true, remaining: 0, hitSeat: hit ? hit.seat : null, hitCard: hit ? hit.card : null };
  }
  const out = trickOutcome(sim.trick.plays, sim.line);
  const i = sim.trick.plays.findIndex((p) => p.seat === seat);
  return {
    ...base, role: out.roles[i], final: false, remaining: sim.trick.seats.length - sim.trick.plays.length,
    hitSeat: out.hit ? out.hit.seat : null, hitCard: out.hit ? out.hit.card : null,
  };
}
