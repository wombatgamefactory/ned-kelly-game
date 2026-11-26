// board.js - the presentation model: what the table looks like, and how it changes event by event.
//
// One call of applyAction plays a lead, turns the Ned card, plays any forced follows, resolves the trick
// (hit, ricochet or the Inn card staying, the Royal Commission), and can play a whole forced last trick and end the hand. So the screen
// cannot simply draw `state` after each action: it would skip the reveal and every resolution. The UI
// keeps a small "board" (everything that is drawn) and walks the returned events over it, one frame per
// beat, in the staging order of the rules (R9.2): the lead lands "fired blind", THEN the Ned card flips
// ("The line is N"), then the follows, then the resolution (the hit ringed, the ricochet marked and the Inn
// cards in the middle taken, or left there when nobody is over the line, the cards over the line dimmed "flew high").
//
//   boardFromState(state, humanSeats)    the board for a live (resting) state
//   reduceBoard(board, event, ctx)       the board after one engine event (a fresh copy)
//   buildFrames(board, events, ctx)      the frames to show, in order, for one action's events
//
// No rules live here: every number comes from an event. tests/ui-node.mjs replays thousands of actions
// and requires that walking the events over the board before an action gives exactly
// boardFromState(state after the action). Pure and DOM-free: runs in Node.

import { nedDeckOf } from '../engine/index.js';

const copy = (x) => JSON.parse(JSON.stringify(x));

/** Fields that only exist while a frame is on screen (excluded from the live-board equality test). */
export const TRANSIENT = ['fx', 'last', 'banner', 'innMid'];

/** The reckoning shown at a hand end, from a hand-end event or a handLog record (the same shape both ways). */
function reckoningFrom(handNo, last, rows, unclaimed, unclaimedValue, com) {
  return {
    handNo, last, rows: copy(rows), unclaimed: [...unclaimed], unclaimedValue,
    most: com.most, censured: [...com.censured], tie: !!com.tie, innLeft: com.innLeft, // the Royal Commission (R6.9 - R6.12)
  };
}

/**
 * @param {object} state        the live engine state
 * @param {number[]} humanSeats seats whose hand the UI may need to show (others get null)
 */
export function boardFromState(state, humanSeats = []) {
  const n = state.n;
  let trick = null;
  if (state.trick) {
    const t = state.trick;
    trick = { n: t.n, leader: t.leader, seats: [...t.seats], ledSuit: t.ledSuit, line: t.line, ned: t.ned, plays: t.plays.map((p) => ({ seat: p.seat, card: p.card, role: null })), resolved: false };
  }
  let reckoning = null;
  if (state.phase === 'handEnd') {
    const rec = state.handLog[state.handLog.length - 1];
    const rows = rec.seats.map((x, s) => ({ seat: s, nedCards: [...x.nedCards], rewards: x.rewards, innHeld: x.innHeld, ricochets: x.ricochets, censured: x.censured, censure: x.censure, score: x.score, total: rec.totals[s] }));
    reckoning = reckoningFrom(rec.handNo, rec.handNo + 1 >= state.params.handsPerGame, rows, rec.unclaimed, rec.unclaimedValue, { most: rec.mostInn, censured: rec.censured, tie: rec.tieForMost, innLeft: rec.innLeft });
  }
  return {
    n,
    handsPerGame: state.params.handsPerGame,
    censureCost: state.params.censureCost,
    handNo: state.handNo,
    handSize: state.handSize,
    phase: state.phase,
    dealer: state.dealer,
    leader: state.leader,
    toAct: state.toAct,
    trickNo: state.trickNo, // completed tricks this hand
    handCounts: state.hands.map((h) => h.length),
    totals: [...state.totals],
    gameCensures: [...state.gameCensures],
    line: state.line,
    pile: [...state.pile],
    nightLeft: state.nedDeck.filter((c) => nedDeckOf(c) === 'night').length,
    dawnLeft: state.nedDeck.filter((c) => nedDeckOf(c) === 'dawn').length,
    innHeld: [...state.innHeld], // the Inn cards each seat holds, face down: the Royal Commission's count
    innPile: state.innPile, // the Inn cards in the middle (before the trick in play adds its own)
    // every ricochet of this hand, in order: who took how many Inn cards, in which trick (the public Inn history)
    takes: (state.tricks || []).filter((t) => t.ricochet).map((t) => ({ seat: t.ricochet.seat, took: t.ricochet.took, trick: t.n })),
    claimed: state.claimed.map((r) => [...r]),
    trick,
    reckoning,
    hands: state.hands.map((h, s) => (humanSeats.includes(s) ? [...h] : null)),
    fx: null,
    last: null,
    banner: null,
    innMid: null, // the middle pile as the trick on screen shows it: { count, kind: 'added' | 'taken' | 'stays', seat? }
  };
}

/**
 * The board after one engine event. `ctx`:
 *   liveHands(seat)   the live state's hand for a human seat (used when a hand is dealt)
 */
export function reduceBoard(board, ev, ctx = {}) {
  const b = copy(board);
  b.fx = null;
  b.banner = null;
  const n = b.n;
  switch (ev.type) {
    case 'game-start':
      return b;
    case 'hand-start':
      Object.assign(b, {
        handNo: ev.handNo, dealer: ev.dealer, handSize: ev.handSize, phase: 'lead', toAct: ev.firstLeader, leader: ev.firstLeader, trickNo: 0,
        handCounts: Array.from({ length: n }, () => ev.handSize), line: null, pile: [], nightLeft: ev.nightCount, dawnLeft: ev.dawnCount,
        innHeld: Array.from({ length: n }, () => 0), innPile: 0, takes: [], innMid: null,
        claimed: Array.from({ length: n }, () => []), trick: null, reckoning: null, last: null,
      });
      b.hands = b.hands.map((h, s) => (h === null ? null : (ctx.liveHands ? [...ctx.liveHands(s)] : [])));
      b.fx = { dealt: true };
      return b;
    case 'lead-played':
      b.trick = { n: ev.trickNo, leader: ev.seat, seats: Array.from({ length: n }, (_, k) => (ev.seat + k) % n), ledSuit: ev.ledSuit, line: null, ned: null, plays: [{ seat: ev.seat, card: ev.card, role: null }], resolved: false };
      b.handCounts[ev.seat]--;
      if (b.hands[ev.seat]) b.hands[ev.seat] = b.hands[ev.seat].filter((c) => c !== ev.card);
      b.leader = ev.seat;
      b.toAct = null; // the Ned card is turned before anyone else plays
      b.last = null;
      b.innMid = null;
      b.fx = { lead: ev.seat };
      return b;
    case 'ned-revealed':
      b.line = ev.line;
      b.pile = [...ev.pile];
      b.nightLeft = ev.nightLeft;
      b.dawnLeft = ev.dawnLeft;
      b.trick.line = ev.line;
      b.trick.ned = ev.ned;
      b.phase = 'follow';
      b.toAct = b.trick.seats[1];
      b.fx = { reveal: ev.ned };
      return b;
    case 'card-played': {
      const t = b.trick;
      t.plays.push({ seat: ev.seat, card: ev.card, role: null });
      b.handCounts[ev.seat]--;
      if (b.hands[ev.seat]) b.hands[ev.seat] = b.hands[ev.seat].filter((c) => c !== ev.card);
      const i = t.seats.indexOf(ev.seat);
      b.toAct = i < t.seats.length - 1 ? t.seats[i + 1] : null;
      return b;
    }
    case 'trick-resolved':
      b.trick.plays = b.trick.plays.map((p, i) => ({ ...p, role: ev.plays[i].role }));
      b.trick.resolved = true;
      b.innMid = { count: b.innPile + 1, kind: 'added' }; // this trick's Inn card goes into the middle
      b.fx = { resolved: true };
      return b;
    case 'ned-hit':
      b.claimed[ev.seat].push(...ev.pile);
      b.pile = [];
      b.trick.reward = ev.reward;
      b.trick.taken = ev.count;
      b.fx = { hit: ev.seat };
      return b;
    case 'ned-standing':
      b.trick.standing = true;
      b.fx = { standing: true };
      return b;
    case 'ricochet':
      b.innHeld = [...ev.counts];
      b.innPile = 0;
      b.takes.push({ seat: ev.seat, took: ev.took, trick: b.trick ? b.trick.n : ev.trickNo });
      b.innMid = { count: ev.took, kind: 'taken', seat: ev.seat };
      if (b.trick) b.trick.inn = { took: ev.took, count: ev.count };
      b.fx = { ricochet: ev.seat, took: ev.took };
      return b;
    case 'inn-stays':
      b.innHeld = [...ev.counts];
      b.innPile = ev.innPile;
      b.innMid = { count: ev.innPile, kind: 'stays' };
      if (b.trick) b.trick.innStays = true;
      b.fx = { innStays: true };
      return b;
    case 'royal-commission':
      for (const s of ev.censured) b.gameCensures[s]++;
      b.fx = { commission: true };
      return b;
    case 'next-lead':
      if (ev.reason === 'first') return b;
      b.last = b.trick ? copy(b.trick) : null;
      b.trick = null;
      b.line = null;
      b.trickNo = ev.trickNo;
      if (ev.final) { b.toAct = null; return b; }
      b.leader = ev.seat;
      b.toAct = ev.seat;
      b.phase = 'lead';
      return b;
    case 'hand-end':
      b.phase = 'handEnd';
      b.leader = null;
      b.toAct = (ev.dealer + 1) % n; // the next dealer continues
      b.totals = [...ev.totals];
      b.reckoning = reckoningFrom(ev.handNo, ev.last, ev.rows, ev.unclaimed, ev.unclaimedValue, { most: ev.most, censured: ev.censured, tie: ev.tie, innLeft: ev.innLeft });
      b.fx = { handEnded: true };
      return b;
    case 'game-end':
      b.phase = 'over';
      b.toAct = null;
      b.reckoning = null;
      return b;
    default:
      return b;
  }
}

/** Compares two boards ignoring transient display fields. */
export function sameBoard(a, b) {
  const strip = (x) => { const c = copy(x); for (const k of TRANSIENT) delete c[k]; return JSON.stringify(c); };
  return strip(a) === strip(b);
}

/**
 * Frames for the events of ONE action, starting from `board` (what is on screen now).
 * A frame: { board, hold, kind, log?, logKind? }
 *   hold   ms to stay on the frame before the next one, BEFORE pacing scale (the UI multiplies). 0 = go on.
 *   kind   'deal' | 'lead' | 'reveal' | 'card' | 'resolve' | 'hit' | 'standing' | 'inn' (the ricochet or the Inn cards staying) | 'clear' |
 *          'hand-end' | 'over' | 'plain'
 * ctx adds `names` (seat labels), `describe(ev, names)` for log lines, `trickText(trick, names)` for the
 * one-line trick summary logged when a trick is cleared, and `humans` (the number of human seats: an
 * all-bot table holds the reckoning on screen for a moment, a human presses Continue instead).
 */
export function buildFrames(board, events, ctx) {
  const frames = [];
  let b = board;
  const push = (board2, extra) => { frames.push({ board: board2, hold: 0, kind: 'plain', ...extra }); b = board2; };
  const line = (ev) => (ctx.describe ? ctx.describe(ev, ctx.names) : null);
  for (const ev of events) {
    switch (ev.type) {
      case 'hand-start':
        push(reduceBoard(b, ev, ctx), { kind: 'deal', hold: 450, log: line(ev), logKind: 'hand' });
        break;
      case 'lead-played': { // stage 1: the lead lands, "fired blind", before the line is known
        const nb = reduceBoard(b, ev, ctx);
        nb.banner = { kind: 'blind', seat: ev.seat, card: ev.card };
        push(nb, { kind: 'lead', hold: 700, log: line(ev) });
        break;
      }
      case 'ned-revealed': { // stage 2: the Ned card flips
        const nb = reduceBoard(b, ev, ctx);
        nb.banner = { kind: 'line', line: ev.line, reward: ev.reward, deck: ev.deck, pileValue: ev.pileValue, count: ev.pile.length };
        push(nb, { kind: 'reveal', hold: 1000, log: line(ev) });
        break;
      }
      case 'card-played': // stage 3: the follows
        push(reduceBoard(b, ev, ctx), { kind: 'card', hold: ev.auto ? 450 : 250 });
        break;
      case 'trick-resolved': // stage 4: every card marked
        push(reduceBoard(b, ev, ctx), { kind: 'resolve', hold: 900 });
        break;
      case 'ned-hit': {
        const nb = reduceBoard(b, ev, ctx);
        nb.banner = { kind: 'hit', seat: ev.seat, card: ev.card, exact: ev.exact, reward: ev.reward, count: ev.count };
        push(nb, { kind: 'hit', hold: 1000, log: line(ev) });
        break;
      }
      case 'ned-standing': {
        const nb = reduceBoard(b, ev, ctx);
        nb.banner = { kind: 'standing', line: ev.line, count: ev.count, pileValue: ev.pileValue };
        push(nb, { kind: 'standing', hold: 1000, log: line(ev) });
        break;
      }
      case 'ricochet': { // the lowest card over the line takes every Inn card in the middle
        const nb = reduceBoard(b, ev, ctx);
        nb.banner = { kind: 'ricochet', seat: ev.seat, card: ev.card, took: ev.took, count: ev.count, most: ev.most, mostSeats: [...ev.mostSeats] };
        push(nb, { kind: 'inn', hold: 1100, log: line(ev) });
        break;
      }
      case 'inn-stays': { // nobody over the line: the Inn cards stay in the middle
        const nb = reduceBoard(b, ev, ctx);
        nb.banner = { kind: 'stays', innPile: ev.innPile };
        push(nb, { kind: 'inn', hold: 900, log: line(ev) });
        break;
      }
      case 'royal-commission':
        push(reduceBoard(b, ev, ctx), { kind: 'plain', hold: 0, log: line(ev), logKind: 'hand' });
        break;
      case 'next-lead': {
        if (ev.reason === 'first') { push(reduceBoard(b, ev, ctx), { kind: 'plain', hold: 0 }); break; }
        const nb = reduceBoard(b, ev, ctx);
        const text = ctx.trickText && nb.last ? ctx.trickText(nb.last, ctx.names, ev) : null;
        push(nb, { kind: 'clear', hold: 400, log: text, logKind: 'trick' });
        break;
      }
      case 'hand-end':
        push(reduceBoard(b, ev, ctx), { kind: 'hand-end', hold: ctx.humans ? 0 : 3500, log: line(ev), logKind: 'hand' });
        break;
      case 'game-end':
        push(reduceBoard(b, ev, ctx), { kind: 'over', hold: 0, log: line(ev), logKind: 'hand' });
        break;
      default:
        push(reduceBoard(b, ev, ctx), { kind: 'plain', hold: 0 });
        break;
    }
  }
  return frames;
}
