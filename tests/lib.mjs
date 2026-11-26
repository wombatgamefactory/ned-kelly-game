// lib.mjs - a tiny check harness shared by the suites (no framework), plus game helpers.

import { createGame, applyAction, fullDeck, sortCards, nedCards, nightCards, dawnCards } from '../src/engine/index.js';

export function suite(name) {
  let pass = 0;
  const failures = [];
  function check(label, cond, detail = '') {
    if (cond) pass++;
    else failures.push(`${label}${detail ? ` -- ${detail}` : ''}`);
  }
  function done() {
    for (const f of failures) console.log(`  FAIL ${f}`);
    console.log(`${name}: ${pass} passed, ${failures.length} failed`);
    if (failures.length) process.exitCode = 1;
    return failures.length === 0;
  }
  return { check, done };
}

export const roundTrip = (x) => JSON.parse(JSON.stringify(x));
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re ? re.test(e.message) : true; } };

/**
 * A hand-built position at the start of a trick (phase 'lead', no trick started).
 * Trooper cards not placed anywhere go to `out`; Ned cards not in `ned` (the deck, top first), `pile`
 * or `claimed` go to the removed pile ... so card conservation holds. hand size = the longest hand.
 * @param {object} o
 * @param {number} [o.players]        default 4
 * @param {string[][]} o.hands        cards in hand by seat
 * @param {number} [o.leader]         seat to lead (default 0); the dealer is the seat on its right
 * @param {string[]} [o.ned]          the Ned deck, next card first (default: Night then Dawn in line order)
 * @param {string[]} [o.pile]         Ned cards already standing in the centre
 * @param {string[][]} [o.claimed]    Ned cards in front of each seat
 * @param {number[]} [o.innHeld]      the Inn cards each seat already holds this hand (default 0)
 * @param {number} [o.innPile]        the Inn cards already in the middle (default 0)
 * @param {number[]} [o.censures]      the censures each seat has had already this game (default 0)
 * @param {number} [o.handNo]         default 0
 */
export function position({ players = 4, hands, leader = 0, ned = null, pile = [], claimed = null, innHeld = null, innPile = 0, censures = null, handNo = 0 }) {
  const g = createGame({ seed: 1, players, firstDealer: (leader - 1 - handNo + 2 * players * (handNo + 1)) % players });
  g.handNo = handNo;
  g.dealer = (g.firstDealer + handNo) % players;
  g.hands = hands.map((h) => sortCards(h));
  const placed = new Set(g.hands.flat());
  g.out = fullDeck().filter((c) => !placed.has(c));
  g.setAside = [];
  g.handSize = Math.max(...hands.map((h) => h.length));
  g.claimed = claimed ? claimed.map((x) => [...x]) : hands.map(() => []);
  g.pile = [...pile];
  g.nedDeck = ned ? [...ned] : [...nightCards(), ...dawnCards()].filter((c) => !pile.includes(c) && !g.claimed.flat().includes(c));
  const nedUsed = new Set([...g.nedDeck, ...g.pile, ...g.claimed.flat()]);
  g.nedRemoved = nedCards().filter((c) => !nedUsed.has(c));
  g.innHeld = innHeld ? [...innHeld] : hands.map(() => 0);
  g.innPile = innPile;
  g._innBase = g.innHeld.reduce((a, b) => a + b, 0) + innPile; // Inn cards already out before trick 1 (test states only)
  g.gameCensures = censures ? [...censures] : hands.map(() => 0);
  g.line = null;
  g.phase = 'lead';
  g.leader = leader;
  g.toAct = leader;
  g.trick = null;
  g.tricks = [];
  g.trickNo = 0;
  return g;
}

/**
 * Plays actions in order, each by whoever is to act. A string is a card ('train-7'); objects are passed
 * as they are. A card that the engine already auto-played (single legal option) is skipped. Returns all
 * events.
 */
export function play(state, ...moves) {
  let events = [];
  for (const m of moves) {
    if (typeof m === 'string') {
      const auto = events.find((e) => (e.type === 'card-played' || e.type === 'lead-played') && e.auto && !e._used && e.card === m);
      if (auto) { auto._used = true; continue; }
      events = events.concat(applyAction(state, { type: 'play', card: m }));
    } else {
      events = events.concat(applyAction(state, m));
    }
  }
  return events;
}

const DECK = new Set(fullDeck());
const NED = new Set(nedCards());

function places(list, deck, label) {
  const seen = new Map();
  for (const [c, w] of list) {
    if (seen.has(c)) return `${label}: ${c} in ${seen.get(c)} and ${w}`;
    seen.set(c, w);
  }
  if (seen.size !== deck.size) {
    const missing = [...deck].filter((c) => !seen.has(c));
    return `${label}: ${seen.size} placed, the deck has ${deck.size}; missing ${missing.slice(0, 5).join(' ')}`;
  }
  for (const c of seen.keys()) if (!deck.has(c)) return `${label}: ${c} is not in the deck`;
  return '';
}

/**
 * Every card in exactly one place (R11.1 - R11.3) and the turn count (R11.5): returns { ok, problem }.
 *   trooper cards: hands, the current trick, the set-aside pile, the left-out cards (48)
 *   Ned cards: the Ned deck, the pile (the turned card is its top), claimed, removed (12)
 *   Inn cards: held by seats + in the middle = the tricks played (one added a trick); held = what each seat's ricochets took
 *   each seat: tricks played + cards in hand + (1 if it has played to the current trick) = hand size
 */
export function conservation(state) {
  const t = [];
  state.hands.forEach((h, s) => h.forEach((c) => t.push([c, `hand ${s}`])));
  if (state.trick) state.trick.plays.forEach((p) => t.push([p.card, 'trick']));
  state.setAside.forEach((c) => t.push([c, 'set aside']));
  state.out.forEach((c) => t.push([c, 'out']));
  let p = places(t, DECK, 'trooper');
  if (p) return { ok: false, problem: p };
  const ned = [];
  state.nedDeck.forEach((c) => ned.push([c, 'Ned deck']));
  state.pile.forEach((c) => ned.push([c, 'pile']));
  state.claimed.forEach((r, s) => r.forEach((c) => ned.push([c, `claimed ${s}`])));
  state.nedRemoved.forEach((c) => ned.push([c, 'removed']));
  p = places(ned, NED, 'Ned');
  if (p) return { ok: false, problem: p };
  if (state.trick && state.trick.ned && state.pile[state.pile.length - 1] !== state.trick.ned) return { ok: false, problem: 'the turned card is not the top of the pile' };
  // Inn cards (R11.3): every trick puts one in the middle; a ricochet takes all of them. So the cards held plus the middle
  // are exactly the tricks resolved (plus any a hand-built state started with), and the held counts are the ricochets' takes.
  if (state.hands.length !== state.innHeld.length || state.innHeld.some((c) => !Number.isInteger(c) || c < 0) || !Number.isInteger(state.innPile) || state.innPile < 0) return { ok: false, problem: 'Inn counts malformed' };
  const held = state.innHeld.reduce((a, b) => a + b, 0);
  if (held + state.innPile !== state.trickNo + (state._innBase || 0)) return { ok: false, problem: `Inn cards held ${held} + middle ${state.innPile} != tricks ${state.trickNo}` };
  const taken = state.hands.map((_, s) => state.tricks.filter((t) => t.ricochet && t.ricochet.seat === s).reduce((a, t) => a + t.ricochet.took, 0));
  if (state.tricks.length && !state._innBase && taken.some((c, s) => c !== state.innHeld[s])) return { ok: false, problem: `Inn cards held ${state.innHeld} v taken in tricks ${taken}` };
  if (held + state.innPile > state.params.innCards + (state._innBase || 0)) return { ok: false, problem: 'more Inn cards than the box holds' };
  if (state.phase === 'lead' || state.phase === 'follow' || state.phase === 'handEnd') {
    for (let s = 0; s < state.n; s++) {
      const inTrick = state.trick && state.trick.plays.some((x) => x.seat === s) ? 1 : 0;
      if (state.trickNo + state.hands[s].length + inTrick !== state.handSize) return { ok: false, problem: `turn count of seat ${s}` };
    }
  }
  return { ok: true, problem: '' };
}
