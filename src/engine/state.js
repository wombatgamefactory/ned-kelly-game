// state.js - createGame / startGame, dealing a hand (R3), and cloneState.
//
// SERIALISABILITY IS LOAD-BEARING: every state survives JSON.parse(JSON.stringify(state)) unchanged.
// Plain JSON only, null never undefined, no functions or class instances.
//
// Seats are 0..n-1 clockwise; "left of X" is (X + 1) mod n. Who is human or bot is a UI concern and is
// NOT in the engine state. Everything "per player" is an array indexed by seat.
//
// The state, field by field (HIDDEN = never in viewFor; see view.js):
//   kind 'game', schema, seed, n, rules ({}), params (deriveParams), rulesCode ('std'), rng (HIDDEN),
//   deals (fixed deals for replays, HIDDEN), manualSeats (seats whose forced cards are not auto-played)
//   firstDealer, dealer, handNo (0-based), handSize
//   phase      'lead' | 'follow' | 'handEnd' | 'over'  (the resting phases, R9.6)
//   toAct      seat to act; in 'handEnd' the next dealer (the only action is 'continue'); null when over
//   leader     the leader of the current (or next) trick
//   hands      [seat][cards], kept sorted (HIDDEN except the viewer's own)
//   out        the left-out trooper cards, sorted (HIDDEN, count only: R3.2, R10.5)
//   setAside   the trooper cards of this hand's finished tricks, face down (R4.12; public as the trick log)
//   nedDeck    the face-down Ned deck, index 0 = the next card to turn (HIDDEN order, R10.6)
//   nedRemoved the Dawn cards put back unseen at 4-5 players (HIDDEN for ever, R3.5, R10.3)
//   pile       the Ned cards in the centre not yet claimed, oldest first; while a trick is in play its
//              last card is the one turned for that trick (R5.7, R11.2)
//   line       this trick's line, null until the lead card is down and the Ned card turned (R10.1)
//   innHeld    [seat] the Inn cards each seat holds this hand, face down (public, R5.6, R10.2): the Royal Commission's count
//   innPile    the Inn cards in the middle: one is added by every trick when it resolves, a ricochet takes them all, and
//              what is left at the hand end counts for nobody (public, R5.6, R6.12). Between tricks it is the pile
//              the NEXT trick will add its card to
//   claimed    [seat][ned ids] Ned cards each seat has taken this hand, in claim order (public)
//   trickNo    tricks completed this hand
//   trick      null in 'lead'; else { n, leader, seats, ledSuit, line, ned, plays: [{ seat, card }] }
//   tricks     this hand's completed trick records (actions.js), public history
//   handLog    one record per finished hand (actions.js endHand)
//   totals     running £ by seat over finished hands
//   gameCensures censures by seat over the whole game (the tiebreak, R7.3)
//   measures   per-game counters (emptyMeasures)
//   result     the game result once over (scoring.js gameResult), else null

import { resolveVariants, rulesCode, deriveParams } from './rules.js';
import { makeRng, rngInt, shuffle } from './rng.js';
import { fullDeck, sortCards, isCard, nightCards, dawnCards } from './cards.js';

const filled = (n, f) => Array.from({ length: n }, f);

/** Counters kept for stats, analytics and balance work (R6.6, R16.4). */
export function emptyMeasures(n) {
  return {
    hands: 0, // completed hands
    tricks: 0, // completed tricks
    hits: 0, // tricks in which Ned was hit
    exactHits: 0, // hits exactly on the line (R5.12)
    standing: 0, // tricks with no hit: Ned still standing (R5.7)
    ricochets: 0, // tricks with a ricochet
    innTaken: 0, // Inn cards taken by ricochets (one per trick, a pile at a time)
    biggestInn: 0, // most Inn cards taken by one ricochet
    innLeft: 0, // Inn cards left in the middle at hand ends (count for nobody)
    censures: 0, // seat-hands censured by the Royal Commission (R6.3)
    commissionHands: 0, // hands in which somebody was censured (somebody ricocheted)
    commissionTies: 0, // hands in which two or more seats tied for the most ricochets (all censured)
    ties: 0, // tricks in which the R5.4 tie rule decided the hit or the ricochet
    leaderHits: 0, // tricks whose leader hit Ned
    unclaimed: 0, // Ned cards still standing at hand ends (score for nobody, R6.2)
    biggestPile: 0, // most Ned cards taken by one hit
    nedCards: filled(n, () => 0), // by seat, over the game
    hitsBy: filled(n, () => 0),
    exactHitsBy: filled(n, () => 0),
    ricochetsBy: filled(n, () => 0),
    censuresBy: filled(n, () => 0),
    leadsBy: filled(n, () => 0),
  };
}

function checkDeal(deal, state) {
  const { n, params } = state;
  const k = params.handSize;
  if (!deal || !Array.isArray(deal.hands) || deal.hands.length !== n || deal.hands.some((h) => !Array.isArray(h) || h.length !== k)) {
    throw new Error(`A fixed deal needs ${n} hands of ${k} cards`);
  }
  const all = deal.hands.flat();
  if (all.some((c) => !isCard(c))) throw new Error('A fixed deal holds a card that is not in the deck');
  if (new Set(all).size !== all.length) throw new Error('A fixed deal contains a card twice');
  const perm = (name, list, of) => {
    if (list === undefined || list === null) return;
    if (!Array.isArray(list) || list.length !== of.length || new Set(list).size !== of.length || list.some((x) => !of.includes(x))) {
      throw new Error(`A fixed deal's ${name} order must hold each of ${of.join(', ')} once`);
    }
  };
  perm('night', deal.night, nightCards());
  perm('dawn', deal.dawn, dawnCards());
}

/**
 * Deals hand `state.handNo` (R3, R9.5): sets the dealer and first leader, gathers everything (R2.6),
 * shuffles and deals the trooper cards and builds the Ned deck (Night over Dawn, Dawn cards removed at
 * 4-5 players); every seat holds 0 Inn cards and the middle is empty. Every order is fixed here (R3.6). Pushes events
 * when `events` is an array. RNG draws per hand, in order: trooper deck, Night, Dawn (fixed parts draw
 * nothing). There is no Inn deck to shuffle (R3.7).
 * A fixed deal (state.deals[handNo]) is { hands: [seat][cards], night?, dawn? } where night and dawn are
 * orders of turning (first = turned first); dawn's last DAWN_REMOVED cards are the removed ones.
 */
export function dealHand(state, events) {
  const { n, params } = state;
  const h = state.handNo;
  const k = params.handSize;
  state.dealer = (state.firstDealer + h) % n; // R2.4
  state.leader = (state.dealer + 1) % n; // R3.8

  const fixed = state.deals && state.deals[h] ? state.deals[h] : null;
  if (fixed) checkDeal(fixed, state);
  let packets;
  if (fixed) {
    packets = fixed.hands.map((x) => [...x]);
    const dealt = new Set(packets.flat());
    state.out = fullDeck().filter((c) => !dealt.has(c));
  } else {
    // R3.3: shuffle all 48; seat s takes cards s*k .. (s+1)*k - 1; the rest are left out unseen.
    const deck = shuffle(state.rng, fullDeck());
    packets = filled(n, (_, s) => deck.slice(s * k, (s + 1) * k));
    state.out = deck.slice(n * k);
  }
  state.out = sortCards(state.out);
  state.hands = packets.map((p) => sortCards(p));

  // R3.4: Night and Dawn shuffled separately; 1 or 3 Dawn cards removed at 4-5 players; Night on top.
  const night = fixed && fixed.night ? [...fixed.night] : shuffle(state.rng, nightCards());
  const dawn = fixed && fixed.dawn ? [...fixed.dawn] : shuffle(state.rng, dawnCards());
  const keep = dawn.length - params.dawnRemoved;
  state.nedDeck = [...night, ...dawn.slice(0, keep)];
  state.nedRemoved = dawn.slice(keep);

  state.setAside = [];
  state.pile = [];
  state.line = null;
  state.innHeld = filled(n, () => 0);
  state.innPile = 0;
  state.claimed = filled(n, () => []);
  state.trick = null;
  state.tricks = [];
  state.trickNo = 0;
  state.handSize = k;
  state.phase = 'lead';
  state.toAct = state.leader;
  if (events) {
    events.push({
      type: 'hand-start', handNo: h, handsPerGame: params.handsPerGame, dealer: state.dealer, firstLeader: state.leader,
      handSize: k, outCount: state.out.length, nightCount: night.length, dawnCount: keep,
    });
    events.push({ type: 'next-lead', handNo: h, trickNo: 0, seat: state.leader, reason: 'first', final: false });
  }
}

/**
 * A new game, dealt and ready for the first lead, plus the events of the start.
 * @param {object} opts
 * @param {number|string} opts.seed        drives the first dealer (if random) and every shuffle
 * @param {number} opts.players            2 to 5
 * @param {object} [opts.rules]            variant overrides (none exist: any key throws)
 * @param {number|null} [opts.firstDealer] seat of the first dealer; default drawn from the seed (R2.3)
 * @param {object[]|null} [opts.deals]     fixed deals by hand index (see dealHand); hands without an
 *        entry are shuffled from the seed
 * @param {number[]} [opts.manualSeats]    seats whose single-option card plays are NOT auto-applied
 *        (learners click even a forced card). Not a rule: never in `rules` or the rules code.
 * @returns {{ state: object, events: object[] }}
 */
export function startGame(opts = {}) {
  const { seed, players: n, firstDealer = null, deals = null } = opts;
  if (seed === undefined || seed === null) throw new Error('startGame needs a seed');
  const rules = resolveVariants(opts.rules || {});
  const params = deriveParams(rules, n);
  const rng = makeRng(seed);
  let dealer0;
  if (firstDealer === null || firstDealer === undefined) dealer0 = rngInt(rng, n);
  else if (Number.isInteger(firstDealer) && firstDealer >= 0 && firstDealer < n) dealer0 = firstDealer;
  else throw new Error(`firstDealer must be a seat 0..${n - 1} or null, got ${firstDealer}`);
  const manualSeats = Array.isArray(opts.manualSeats) ? [...new Set(opts.manualSeats)].sort((a, b) => a - b) : [];
  if (manualSeats.some((s) => !Number.isInteger(s) || s < 0 || s >= n)) throw new Error(`manualSeats must be seats 0..${n - 1}`);

  const state = {
    kind: 'game',
    schema: 1,
    seed: String(seed),
    n,
    rules,
    params,
    rulesCode: rulesCode(rules, n),
    rng,
    deals: deals ? JSON.parse(JSON.stringify(deals)) : null,
    manualSeats,
    firstDealer: dealer0,
    dealer: dealer0,
    handNo: 0,
    handSize: 0,
    phase: 'lead',
    toAct: null,
    leader: null,
    hands: filled(n, () => []),
    out: [],
    setAside: [],
    nedDeck: [],
    nedRemoved: [],
    pile: [],
    line: null,
    innHeld: filled(n, () => 0),
    innPile: 0,
    claimed: filled(n, () => []),
    trickNo: 0,
    trick: null,
    tricks: [],
    handLog: [],
    totals: filled(n, () => 0),
    gameCensures: filled(n, () => 0),
    measures: emptyMeasures(n),
    result: null,
  };
  const events = [{ type: 'game-start', players: n, firstDealer: dealer0, rulesCode: state.rulesCode, handsPerGame: params.handsPerGame, handSize: params.handSize }];
  dealHand(state, events);
  return { state, events };
}

/** startGame without the events. */
export function createGame(opts = {}) {
  return startGame(opts).state;
}

/**
 * A deep copy of a state (or of a determinised world) that applyAction can mutate without touching the
 * original. Plain JSON copied by recursion: faster than a JSON round trip.
 */
export function cloneState(x) {
  if (Array.isArray(x)) {
    const out = new Array(x.length);
    for (let i = 0; i < x.length; i++) out[i] = cloneState(x[i]);
    return out;
  }
  if (x && typeof x === 'object') {
    const out = {};
    for (const k of Object.keys(x)) out[k] = cloneState(x[k]);
    return out;
  }
  return x;
}
