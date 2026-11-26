// actions.js - applyAction (returns events).
//
// applyAction(state, action) mutates `state` and RETURNS the events it produced; nothing is logged into
// the state. It throws, before changing anything, if getActionBlockReason refuses.
//
// After the action, every card decision that has exactly ONE legal option is applied at once and its
// events carry `auto: true` (R4.9): the only card of the led suit, the last trick of a hand. The rest of
// a trick happens inside the same call (R9.1, R9.2): the lead lands ('lead-played', stage 'lead'), the
// Ned card is turned ('ned-revealed', stage 'reveal'), each follower plays ('card-played', stage
// 'follow'), then the trick resolves (stage 'resolve': 'trick-resolved', 'ned-hit' or 'ned-standing',
// 'ricochet' (the shooter takes every Inn card in the middle) or 'inn-stays' (nobody over the line: the Inn
// cards stay), 'next-lead'). 'reveal' and 'resolve' are never resting phases.
// After the last trick the Royal Commission sits ('royal-commission', who is censured), the hand is
// reckoned ('hand-end') and the state RESTS in 'handEnd' until a
// { type: 'continue' } action (R9.4), which is never auto-applied: it deals the next hand
// ('hand-start', 'next-lead') or ends the game ('game-end').
//
// A completed trick (state.tricks, and handLog[h].tricks) is:
//   { n, leader, seats, ledSuit, line, ned, deck, reward,
//     plays: [{ seat, card, role }],                  role: 'hit' | 'under' | 'ricochet' | 'flew-high'
//     hit: null | { seat, card, exact },              exact: rank === line (R5.12)
//     ricochet: null | { seat, card, took, count },   took: the Inn cards it took (the middle's, this trick's card included);
//                                                     count: the Inn cards it holds after taking them
//     innTaken: Inn cards taken this trick (0 when nobody was over the line), innPileAfter: Inn cards left in the middle
//     pileTaken: [ned ids] (the hitter's, oldest first; [] when standing), pileValue,
//     standing: bool, pileAfter: [ned ids], tie: { hit, ricochet },
//     nextLeader, nextReason: 'hit' | 'ricochet', final: bool }

import { cardSuit, nedLine, nedDeckOf } from './cards.js';
import { rewardFor } from './rules.js';
import { getActionBlockReason, getValidActions, trickOutcome } from './legality.js';
import { dealHand } from './state.js';
import { reckonHand, gameResult, commissionOf } from './scoring.js';

/**
 * Applies one action by state.toAct, then any forced (single-option) card decisions.
 * @param {object} state
 * @param {object} action
 * @param {{silent?: boolean}} [opts]  silent: skip building events (search / simulator speed)
 * @returns {object[]} events (empty array when silent)
 */
export function applyAction(state, action, opts = {}) {
  const reason = getActionBlockReason(state, action);
  if (reason !== null) throw new Error(reason);
  const events = opts.silent ? null : [];
  doAction(state, action, events, false);
  runForced(state, events);
  return events || [];
}

/**
 * Applies single-option card decisions until a real choice, the hand end or the end. A card play by one
 * of state.manualSeats is left for that seat to make, even when it is the only legal card. 'continue'
 * is never forced (R16.2).
 */
function runForced(state, events) {
  const manual = state.manualSeats || [];
  while (state.toAct !== null && (state.phase === 'lead' || state.phase === 'follow')) {
    if (manual.includes(state.toAct)) return;
    const acts = getValidActions(state);
    if (acts.length !== 1) return;
    doAction(state, acts[0], events, true);
  }
}

function doAction(state, action, events, auto) {
  if (action.type === 'play') playCard(state, action.card, events, auto);
  else if (action.type === 'continue') continueGame(state, events);
}

function playCard(state, card, events, auto) {
  const seat = state.toAct;
  const n = state.n;
  const h = state.handNo;
  state.hands[seat] = state.hands[seat].filter((c) => c !== card);
  if (state.phase === 'lead') {
    // R4.1, R4.2: the lead is played blind, then the top Ned card is turned (R4.3).
    const trickN = state.trickNo + 1;
    state.trick = { n: trickN, leader: seat, seats: Array.from({ length: n }, (_, k) => (seat + k) % n), ledSuit: cardSuit(card), line: null, ned: null, plays: [{ seat, card }] };
    state.measures.leadsBy[seat]++;
    if (events) events.push({ type: 'lead-played', stage: 'lead', handNo: h, trickNo: trickN, seat, card, ledSuit: state.trick.ledSuit, auto });
    const ned = state.nedDeck.shift();
    state.pile.push(ned);
    state.line = nedLine(ned);
    state.trick.line = state.line;
    state.trick.ned = ned;
    if (events) {
      events.push({
        type: 'ned-revealed', stage: 'reveal', handNo: h, trickNo: trickN, ned, line: state.line, reward: rewardFor(state.line, state.params),
        deck: nedDeckOf(ned), pile: [...state.pile], pileValue: pileValue(state.pile, state.params),
        nightLeft: state.nedDeck.filter((c) => nedDeckOf(c) === 'night').length, dawnLeft: state.nedDeck.filter((c) => nedDeckOf(c) === 'dawn').length,
      });
    }
    state.phase = 'follow';
    state.toAct = state.trick.seats[1];
    return;
  }
  const t = state.trick;
  t.plays.push({ seat, card });
  if (events) events.push({ type: 'card-played', stage: 'follow', handNo: h, trickNo: t.n, seat, card, ledSuit: t.ledSuit, followed: cardSuit(card) === t.ledSuit, auto });
  const i = t.seats.indexOf(seat);
  if (i < t.seats.length - 1) {
    state.toAct = t.seats[i + 1];
    return;
  }
  resolveTrick(state, events);
}

function pileValue(pile, params) {
  return pile.reduce((a, id) => a + rewardFor(nedLine(id), params), 0);
}

/** R5: the hit, the ricochet, still standing, the next leader (R9.1 steps 4-7). */
function resolveTrick(state, events) {
  const t = state.trick;
  const m = state.measures;
  const h = state.handNo;
  const p = state.params;
  const out = trickOutcome(t.plays, t.line);
  const record = {
    n: t.n, leader: t.leader, seats: [...t.seats], ledSuit: t.ledSuit, line: t.line, ned: t.ned, deck: nedDeckOf(t.ned), reward: rewardFor(t.line, p),
    plays: t.plays.map((x, i) => ({ seat: x.seat, card: x.card, role: out.roles[i] })),
    hit: out.hit ? { seat: out.hit.seat, card: out.hit.card, exact: out.hit.exact } : null,
    ricochet: null, innTaken: 0, innPileAfter: 0, pileTaken: [], pileValue: 0, standing: !out.hit, pileAfter: [], tie: { ...out.tie },
    nextLeader: null, nextReason: null, final: false,
  };
  m.tricks++;
  if (out.tie.hit || out.tie.ricochet) m.ties++;
  if (events) {
    events.push({
      type: 'trick-resolved', stage: 'resolve', handNo: h, trickNo: t.n, line: t.line, ledSuit: t.ledSuit,
      plays: t.plays.map((x, i) => ({ seat: x.seat, card: x.card, role: out.roles[i], exact: out.roles[i] === 'hit' && out.hit.exact })),
      hit: out.hit ? out.hit.seat : null, ricochet: out.ricochet ? out.ricochet.seat : null, tie: { ...out.tie },
    });
  }
  // The hit takes the whole pile (R5.8); otherwise Ned is still standing (R5.7).
  if (out.hit) {
    const s = out.hit.seat;
    const taken = state.pile;
    const value = pileValue(taken, p);
    state.claimed[s].push(...taken);
    state.pile = [];
    record.pileTaken = [...taken];
    record.pileValue = value;
    m.hits++;
    m.hitsBy[s]++;
    m.nedCards[s] += taken.length;
    if (out.hit.exact) { m.exactHits++; m.exactHitsBy[s]++; }
    if (s === t.leader) m.leaderHits++;
    if (taken.length > m.biggestPile) m.biggestPile = taken.length;
    if (events) events.push({ type: 'ned-hit', stage: 'resolve', handNo: h, trickNo: t.n, seat: s, card: out.hit.card, exact: out.hit.exact, line: t.line, pile: [...taken], count: taken.length, reward: value });
  } else {
    m.standing++;
    if (events) events.push({ type: 'ned-standing', stage: 'resolve', handNo: h, trickNo: t.n, line: t.line, pile: [...state.pile], count: state.pile.length, pileValue: pileValue(state.pile, p) });
  }
  // Every trick puts one Inn card face down in the middle, before the ricochet resolves (R5.6). The ricochet shooter
  // takes every Inn card there; with nobody over the line they stay for the next ricochet.
  state.innPile++;
  if (out.ricochet) {
    const s = out.ricochet.seat;
    const took = state.innPile;
    state.innPile = 0;
    state.innHeld[s] += took;
    m.ricochets++;
    m.ricochetsBy[s]++;
    m.innTaken += took;
    if (took > m.biggestInn) m.biggestInn = took;
    record.ricochet = { seat: s, card: out.ricochet.card, took, count: state.innHeld[s] };
    record.innTaken = took;
    if (events) {
      const com = commissionOf(state.innHeld);
      events.push({
        type: 'ricochet', stage: 'resolve', handNo: h, trickNo: t.n, seat: s, card: out.ricochet.card, took, count: state.innHeld[s],
        counts: [...state.innHeld], most: com.most, mostSeats: com.censured, // who would be censured if the hand ended now
        innPile: 0,
      });
    }
  } else if (events) {
    events.push({ type: 'inn-stays', stage: 'resolve', handNo: h, trickNo: t.n, innPile: state.innPile, counts: [...state.innHeld] });
  }
  record.innPileAfter = state.innPile;
  // R5.9: the hitter leads; with no hit, the ricochet shooter (a standing trick always has one, R5.7).
  const next = out.hit ? out.hit.seat : out.ricochet.seat;
  const final = state.hands.every((x) => x.length === 0); // R6.1
  record.pileAfter = [...state.pile];
  record.nextLeader = next;
  record.nextReason = out.hit ? 'hit' : 'ricochet';
  record.final = final;
  state.setAside.push(...t.plays.map((x) => x.card)); // R4.12
  state.tricks.push(record);
  state.trick = null;
  state.line = null;
  state.trickNo++;
  if (events) events.push({ type: 'next-lead', stage: 'resolve', handNo: h, trickNo: t.n, seat: next, reason: record.nextReason, final });
  if (final) { endHand(state, events); return; }
  state.leader = next;
  state.toAct = next;
  state.phase = 'lead';
}

/** R9.4 (1)-(5): the Royal Commission sits, the hand is reckoned and the state rests in 'handEnd'. */
function endHand(state, events) {
  const n = state.n;
  const m = state.measures;
  const rk = reckonHand(state);
  const seats = Array.from({ length: n }, (_, s) => ({
    nedCards: [...state.claimed[s]],
    rewards: rk.rows[s].rewards,
    score: rk.rows[s].score,
    innHeld: rk.rows[s].innHeld,
    ricochets: rk.rows[s].ricochets,
    censured: rk.rows[s].censured,
    censure: rk.rows[s].censure,
    hits: state.tricks.filter((t) => t.hit && t.hit.seat === s).length,
    exactHits: state.tricks.filter((t) => t.hit && t.hit.seat === s && t.hit.exact).length,
    leads: state.tricks.filter((t) => t.leader === s).length,
  }));
  for (let s = 0; s < n; s++) {
    state.totals[s] += rk.rows[s].score;
    if (rk.rows[s].censured) { state.gameCensures[s]++; m.censuresBy[s]++; m.censures++; }
  }
  const rec = {
    handNo: state.handNo,
    dealer: state.dealer,
    firstLeader: (state.dealer + 1) % n,
    handSize: state.handSize,
    seats,
    scores: rk.rows.map((r) => r.score),
    totals: [...state.totals],
    unclaimed: [...state.pile], // R6.2: scores for nobody
    unclaimedValue: rk.unclaimedValue,
    standingTricks: state.tricks.filter((t) => t.standing).length,
    ricochetTricks: state.tricks.filter((t) => t.ricochet).length,
    mostInn: rk.most, // the Commission's count: the most Inn cards one seat holds (0: nobody holds any)
    innLeft: state.innPile, // Inn cards left in the middle: they count for nobody (R6.12)
    censured: [...rk.censured], // the seats censured (all of them when tied for the most; none at 0)
    tieForMost: rk.tie,
    ties: state.tricks.filter((t) => t.tie.hit || t.tie.ricochet).length,
    tricks: state.tricks,
  };
  m.hands++;
  if (rk.censured.length) m.commissionHands++;
  if (rk.tie) m.commissionTies++;
  m.innLeft += state.innPile;
  m.unclaimed += state.pile.length;
  state.handLog.push(rec);
  const last = state.handNo + 1 >= state.params.handsPerGame;
  state.phase = 'handEnd';
  state.leader = null;
  state.toAct = (state.firstDealer + state.handNo + 1) % n; // the next dealer gathers and deals
  if (events) {
    events.push({
      type: 'royal-commission', stage: 'resolve', handNo: state.handNo, counts: [...state.innHeld], most: rk.most,
      censured: [...rk.censured], tie: rk.tie, cost: state.params.censureCost, innLeft: state.innPile,
    });
    events.push({
      type: 'hand-end', handNo: state.handNo, handsPerGame: state.params.handsPerGame, dealer: state.dealer, last,
      rows: rk.rows.map((r, s) => ({ seat: s, nedCards: [...state.claimed[s]], rewards: r.rewards, innHeld: r.innHeld, ricochets: r.ricochets, censured: r.censured, censure: r.censure, score: r.score, total: state.totals[s] })),
      most: rk.most, censured: [...rk.censured], tie: rk.tie, innLeft: state.innPile, scores: [...rec.scores], totals: [...state.totals], unclaimed: [...rec.unclaimed], unclaimedValue: rec.unclaimedValue,
    });
  }
}

/** The 'continue' action: the next hand (R2.6, R3), or the end of the game (R7). */
function continueGame(state, events) {
  if (state.handNo + 1 >= state.params.handsPerGame) {
    state.phase = 'over';
    state.toAct = null;
    state.result = gameResult(state);
    if (events) events.push({ type: 'game-end', ...JSON.parse(JSON.stringify(state.result)) });
    return;
  }
  state.handNo++;
  dealHand(state, events); // everything gathered and reshuffled (R11.6)
}
