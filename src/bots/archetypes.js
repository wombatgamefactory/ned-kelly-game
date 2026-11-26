// archetypes.js - simulator-only reference bots (offered: false, never in the UI menus). They give balance
// runs something to measure the real levels against, and each plays one simple habit. All read only the
// view, are deterministic (except random) and return one of the legal actions.
//
//   greedy        the original simulator's beginner: the highest card at or under the line, else the lowest
//                 card; leading blind it assumes a line of 7.
//   always-exact  plays the card that lands exactly on the line whenever it holds one (any suit it may play);
//                 otherwise it plays like greedy. Leading blind it aims at the average of the lines still to
//                 come.
//   never-over    dumps its lowest card whenever it cannot take the hit: it plays the highest card that would
//                 hit Ned as the trick stands, else the lowest card it may play. Leading blind it plays its
//                 lowest card (a low card is rarely over the line).
//   dawn-saver    holds its good cards for Dawn, where the lines are high and the rewards big: while Night
//                 cards are being turned it plays its lowest legal card (so its 10, 11 and 12 are never
//                 fired at a Night line); once a Dawn card is turned it plays like greedy.
//   random        a uniformly random legal action (the same as Easy, kept as a named reference).
//   high, low     the starter kit's stubs (always the highest / lowest card), kept for the simulator's self-check.
//
// At a hand end every bot returns the only legal action, { type: 'continue' }.

import { legalActionsFromView, rngPick, nedDeckOf, trickOutcome } from '../engine/index.js';
import { rankOf, greedyChoose, FALLBACK_LINE } from './smart-core.js';
import { honestPool } from './medium.js';

/** A bot that picks a card from the legal ones; a lone legal action (or a hand end) is returned as it is. */
function cardBot(id, label, pickCard) {
  return {
    id,
    label,
    offered: false,
    chooseAction(view, rng) {
      const legal = legalActionsFromView(view);
      if (legal.length === 1) return legal[0];
      const cards = legal.map((a) => a.card);
      const card = pickCard(view, cards, rng);
      return legal.find((a) => a.card === card);
    },
  };
}

const lowest = (cards) => cards.reduce((a, c) => (rankOf(c) < rankOf(a) ? c : a), cards[0]);

export const greedyBot = cardBot('greedy', 'Greedy', (view, cards) => greedyChoose(cards, view.line));

/** The line a blind leader aims at: the mean of the lines not yet turned, rounded. */
function expectedLine(view) {
  const pool = honestPool(view.params, view.pile, view.claimed.flat());
  return pool.length ? Math.round(pool.reduce((a, l) => a + l, 0) / pool.length) : FALLBACK_LINE;
}

export const alwaysExactBot = cardBot('always-exact', 'Always exact', (view, cards) => {
  const aim = view.line === null ? expectedLine(view) : view.line;
  const exact = cards.find((c) => rankOf(c) === aim);
  if (exact) return exact;
  if (view.line !== null) return greedyChoose(cards, view.line);
  // Blind: the card nearest the aimed line (the lower one when two are equally near).
  return cards.reduce((a, c) => (Math.abs(rankOf(c) - aim) < Math.abs(rankOf(a) - aim) ? c : a), cards[0]);
});

export const neverOverBot = cardBot('never-over', 'Never over', (view, cards) => {
  if (view.line === null) return lowest(cards);
  const plays = view.trick.plays;
  const wouldHit = cards.filter((c) => {
    const out = trickOutcome([...plays, { seat: view.seat, card: c }], view.line);
    return out.hit !== null && out.hit.seat === view.seat;
  });
  if (!wouldHit.length) return lowest(cards);
  return wouldHit.reduce((a, c) => (rankOf(c) > rankOf(a) ? c : a), wouldHit[0]);
});

/** True once Dawn cards are being turned: the card on top of the pile is a Dawn card (a follower), or no Night card is left (a leader). */
function isDawn(view) {
  if (view.line !== null) return nedDeckOf(view.pile[view.pile.length - 1]) === 'dawn';
  return view.nightLeft === 0;
}

export const dawnSaverBot = cardBot('dawn-saver', 'Dawn saver', (view, cards) => {
  return isDawn(view) ? greedyChoose(cards, view.line) : lowest(cards);
});

export const randomArchetype = {
  id: 'random',
  label: 'Random',
  offered: false,
  chooseAction(view, rng) {
    return rngPick(rng, legalActionsFromView(view));
  },
};

// `high` and `low` are the starter kit's two stubs (always the highest / lowest legal card). They are kept only
// because the simulator's self-check (tests/sim-check.mjs) seats them by name; the simulator task may drop them.
function byValue(id, label, top) {
  return cardBot(id, label, (view, cards) => cards.reduce((a, c) => ((top ? rankOf(c) > rankOf(a) : rankOf(c) < rankOf(a)) ? c : a), cards[0]));
}
export const highBot = byValue('high', 'Always high', true);
export const lowBot = byValue('low', 'Always low', false);

export const archetypeBots = [greedyBot, alwaysExactBot, neverOverBot, dawnSaverBot, randomArchetype, highBot, lowBot];
