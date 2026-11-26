// view.js - what one seat may know (R10), and the helpers a search bot builds worlds from.
//
// viewFor(state, seat) is the ONLY thing a bot receives and the only thing the screen shows for a seat.
// It holds the seat's own hand and everything public (R10.2): every seat's card count, the line once
// it is turned (never at the lead: R10.1), the pile, every claimed Ned card, every seat's Inn cards
// held this hand, the Inn cards in the middle, every seat's censure count this game, the Night / Dawn counts, this hand's tricks (the public trick
// log, R10.8), the pad.
// Never: another seat's cards (R10.4), the left-out trooper cards (count only, R10.5), the order of
// the Ned deck (counts only, R10.6), the removed Dawn cards (not even their count as a field:
// R10.3; what a player knows is that the Dawn deck started with dawnCount = 6 - dawnRemoved).
//
// Voids are not announced (R10.9): shownVoids() derives them from the trick history, and determinise()
// honours them when it guesses the other hands.
//
//   viewFor(state, seat)        the view
//   legalActionsFromView(view)  the seat's legal actions, from the view alone
//   nedUnseen(view)             Ned cards not turned this hand (the lines still to come, removed ones
//                               included and never told apart: R10.3)
//   shownVoids(view)            suits each seat has shown it lacks
//   unknownCards(view)          trooper cards the viewer cannot place
//   dealRespectingVoids(...)    GENERIC: deals a pool of unknown cards to seats, honouring voids
//   determinise(view, rng)      a complete state consistent with the view, for search bots

import { SUIT_ORDER } from './rules.js';
import { cardSuit, fullDeck, sortCards, nedCards, nedDeckOf, sortNed } from './cards.js';
import { legalActionsFor } from './legality.js';
import { forkRng, shuffle } from './rng.js';
import { cloneState } from './state.js';

const clone = cloneState; // plain JSON in, plain JSON out (faster than a JSON round trip)

const copyTrick = (t) => ({ ...t, seats: [...t.seats], plays: t.plays.map((p) => ({ ...p })) });
const copyRecord = (t) => clone(t);

function copyMeasures(m) {
  const out = { ...m };
  for (const k of Object.keys(m)) if (Array.isArray(m[k])) out[k] = [...m[k]];
  return out;
}

/** The view of `seat` (0..n-1). Plain JSON; a fresh copy each call. */
export function viewFor(state, seat) {
  if (!Number.isInteger(seat) || seat < 0 || seat >= state.n) throw new Error(`viewFor needs a seat 0..${state.n - 1}, got ${seat}`);
  return {
    kind: 'view',
    seat,
    n: state.n,
    rules: { ...state.rules },
    params: clone(state.params),
    rulesCode: state.rulesCode,
    phase: state.phase, // 'lead' | 'follow' | 'handEnd' | 'over'
    toAct: state.toAct,
    leader: state.leader,
    firstDealer: state.firstDealer,
    dealer: state.dealer,
    handNo: state.handNo,
    handSize: state.handSize,
    trickNo: state.trickNo,
    hand: [...state.hands[seat]],
    handCounts: state.hands.map((h) => h.length),
    outCount: state.out.length,
    setAsideCount: state.setAside.length,
    line: state.line, // null at the lead (R10.1)
    pile: [...state.pile],
    nightLeft: state.nedDeck.filter((c) => nedDeckOf(c) === 'night').length,
    dawnLeft: state.nedDeck.filter((c) => nedDeckOf(c) === 'dawn').length,
    innHeld: [...state.innHeld], // by seat: the Inn cards each holds this hand, face down (public, R10.2)
    innPile: state.innPile, // the Inn cards in the middle (public, R10.2)
    claimed: state.claimed.map((r) => [...r]),
    trick: state.trick ? copyTrick(state.trick) : null,
    tricks: state.tricks.map(copyRecord),
    handLog: clone(state.handLog),
    totals: [...state.totals],
    gameCensures: [...state.gameCensures],
    measures: copyMeasures(state.measures),
    result: state.result ? clone(state.result) : null,
  };
}

/** The legal actions for the viewing seat, computed from the view alone (empty if not its turn). */
export function legalActionsFromView(view) {
  if (view.toAct !== view.seat) return [];
  return legalActionsFor(view.phase, view.hand, view.trick);
}

/**
 * The Ned cards not turned this hand: every one of the 12 not in the pile and not claimed, sorted by
 * line. At 4-5 players the removed Dawn cards are among them and are never told apart (R10.3); the
 * view's dawnLeft says how many Dawn cards are really still in the deck.
 */
export function nedUnseen(view) {
  const seen = new Set([...view.pile, ...view.claimed.flat()]);
  return sortNed(nedCards().filter((c) => !seen.has(c)));
}

/**
 * Suits each seat has SHOWN it lacks this hand: a card off the led suit shows a void in the led suit.
 * Voids last the hand (cards are never drawn).
 * @returns {string[][]} by seat, in suit order
 */
export function shownVoids(view) {
  const out = Array.from({ length: view.n }, () => new Set());
  const scan = (t) => {
    const led = t.plays.length ? cardSuit(t.plays[0].card) : null;
    for (let i = 1; i < t.plays.length; i++) {
      const p = t.plays[i];
      if (cardSuit(p.card) !== led) out[p.seat].add(led);
    }
  };
  for (const t of view.tricks) scan(t);
  if (view.trick) scan(view.trick);
  return out.map((set) => SUIT_ORDER.filter((s) => set.has(s)));
}

/** Every trooper card the viewer can place this hand: own hand and every card played this hand. */
function knownCards(view) {
  const known = new Set(view.hand);
  for (const t of view.tricks) for (const p of t.plays) known.add(p.card);
  if (view.trick) for (const p of view.trick.plays) known.add(p.card);
  return known;
}

/** Trooper cards the viewer cannot place: other seats' hands plus the left-out cards. Sorted. */
export function unknownCards(view) {
  const known = knownCards(view);
  return sortCards(fullDeck().filter((c) => !known.has(c)));
}

/**
 * GENERIC. Deals `pool` (cards nobody can place) to `seats`, `need[s]` cards each, giving no seat a card
 * of a suit it has shown it lacks. Retries with fresh shuffles (the most constrained seat first on the
 * later attempts); if no deal honours every void it ignores them (should not happen for a consistent
 * view). Returns { hands, leftover }: hands by seat and the cards nobody got.
 */
export function dealRespectingVoids(pool, need, voids, rng, seats, suitOf = cardSuit) {
  const n = need.length;
  for (let attempt = 0; attempt < 40; attempt++) {
    const cards = shuffle(rng, [...pool]);
    const hands = Array.from({ length: n }, () => []);
    const order = attempt < 20 ? seats : [...seats].sort((a, b) => voids[b].size - voids[a].size);
    let ok = true;
    for (const s of order) {
      for (let i = 0; i < cards.length && hands[s].length < need[s];) {
        if (voids[s].has(suitOf(cards[i]))) { i++; continue; }
        hands[s].push(cards[i]);
        cards.splice(i, 1);
      }
      if (hands[s].length < need[s]) { ok = false; break; }
    }
    if (ok) return { hands, leftover: cards };
  }
  const cards = shuffle(rng, [...pool]);
  const hands = Array.from({ length: n }, () => []);
  for (const s of seats) hands[s].push(...cards.splice(0, need[s]));
  return { hands, leftover: cards };
}

/**
 * A complete game state consistent with the view, for search bots (clone it and play on with
 * applyAction). Sampled: the other hands (from the unknown trooper cards, honouring shown voids; the
 * rest are the left-out cards) and the Ned deck (the unseen Night cards in a random order, then a random
 * `dawnLeft` of the unseen Dawn cards; the other unseen Dawn cards are the removed ones). Everything
 * else is public and copied, the Inn counts included.
 */
export function determinise(view, rng) {
  const n = view.n;
  const me = view.seat;
  const unknown = unknownCards(view);
  const voids = shownVoids(view).map((v) => new Set(v));
  const others = Array.from({ length: n }, (_, s) => s).filter((s) => s !== me);
  const need = Array.from({ length: n }, (_, s) => (s === me ? 0 : view.handCounts[s]));
  const dealt = dealRespectingVoids(unknown, need, voids, rng, others);
  const hands = dealt.hands;
  hands[me] = [...view.hand];

  const unseen = nedUnseen(view);
  const night = shuffle(rng, unseen.filter((c) => nedDeckOf(c) === 'night'));
  const dawn = shuffle(rng, unseen.filter((c) => nedDeckOf(c) === 'dawn'));
  const tricks = clone(view.tricks);
  const setAside = [];
  for (const t of tricks) for (const p of t.plays) setAside.push(p.card);

  return {
    kind: 'game',
    schema: 1,
    seed: 'determinised',
    n,
    rules: { ...view.rules },
    params: clone(view.params),
    rulesCode: view.rulesCode,
    rng: forkRng(rng),
    deals: null,
    manualSeats: [],
    firstDealer: view.firstDealer,
    dealer: view.dealer,
    handNo: view.handNo,
    handSize: view.handSize,
    phase: view.phase,
    toAct: view.toAct,
    leader: view.leader,
    hands: hands.map((h) => sortCards(h)),
    out: sortCards(dealt.leftover),
    setAside,
    nedDeck: [...night, ...dawn.slice(0, view.dawnLeft)],
    nedRemoved: dawn.slice(view.dawnLeft),
    pile: [...view.pile],
    line: view.line,
    innHeld: [...view.innHeld],
    innPile: view.innPile,
    claimed: view.claimed.map((r) => [...r]),
    trickNo: view.trickNo,
    trick: view.trick ? clone(view.trick) : null,
    tricks,
    handLog: clone(view.handLog),
    totals: [...view.totals],
    gameCensures: [...view.gameCensures],
    measures: clone(view.measures),
    result: view.result ? clone(view.result) : null,
  };
}
