// cards.js - card ids, the three decks, sorting and display names (R1.8).
//
// Trooper cards (the 48 shot cards): `<suit>-<rank>`, 'train-1' ... 'fire-12'.
// Ned cards: `ned-<line>`, except the two 7s, which are 'ned-7-night' and 'ned-7-dawn'. A Ned card's
//   deck (night | dawn) and line come from its id; its reward from the game's params (rewardFor).
// Inn cards: 12 in the box, used face down only (R1.5). They have no ids and no faces in
//   the engine: a seat's Inn cards are a count (state.innHeld) and the middle is a count (state.innPile).
// Face assets (assets/manifest.json ids): cardFace('train-9') = 'card-train-9'; nedFace(id) = id;
// INN_BACK_FACE = 'inn-back'. Backs: 'card-back', 'ned-back-night', 'ned-back-dawn', 'inn-back'.

import { SUITS, SUIT_ORDER, SUIT_NAMES, CONSTANTS } from './rules.js';

// ---------- trooper cards ----------

export function cardSuit(card) {
  return card.slice(0, card.indexOf('-'));
}

/** The card's number (its rank). */
export function cardValue(card) {
  return Number(card.slice(card.indexOf('-') + 1));
}

export function makeCard(suit, number) {
  return `${suit}-${number}`;
}

/** True if `card` is a well-formed trooper card id. */
export function isCard(card) {
  if (typeof card !== 'string' || !/^[a-z]+-\d{1,2}$/.test(card)) return false;
  const s = cardSuit(card);
  const k = cardValue(card);
  return SUITS.includes(s) && k >= CONSTANTS.RANK_MIN && k <= CONSTANTS.RANK_MAX && String(k) === card.slice(card.indexOf('-') + 1);
}

/** The 48 trooper cards in suit order then rank (R1.1). */
export function fullDeck() {
  const deck = [];
  for (const s of SUITS) for (let r = CONSTANTS.RANK_MIN; r <= CONSTANTS.RANK_MAX; r++) deck.push(makeCard(s, r));
  return deck;
}

/** Sort key: suit order, then ascending rank (R1.8). */
export function compareCards(a, b) {
  const ds = SUIT_ORDER.indexOf(cardSuit(a)) - SUIT_ORDER.indexOf(cardSuit(b));
  if (ds !== 0) return ds;
  return cardValue(a) - cardValue(b);
}

export function sortCards(cards) {
  return [...cards].sort(compareCards);
}

/** 'train-9' -> 'Train 9'. */
export function cardName(card) {
  return `${SUIT_NAMES[cardSuit(card)]} ${cardValue(card)}`;
}

/** ['train-3', 'gun-7'] -> 'Train 3 and Gun 7'; three or more use commas. */
export function listCardNames(cards) {
  const names = cards.map(cardName);
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The face asset id of a trooper card: 'card-train-9'. */
export function cardFace(card) {
  return `card-${card}`;
}

// ---------- Ned cards ----------

/** The id of the Ned card with this line in this deck ('night' | 'dawn'). */
export function nedId(line, deck) {
  const inBoth = CONSTANTS.NED_LINES_NIGHT.includes(line) && CONSTANTS.NED_LINES_DAWN.includes(line);
  return inBoth ? `ned-${line}-${deck}` : `ned-${line}`;
}

/** The 6 Night Ned cards, lines ascending. */
export function nightCards() {
  return CONSTANTS.NED_LINES_NIGHT.map((l) => nedId(l, 'night'));
}

/** The 6 Dawn Ned cards, lines ascending. */
export function dawnCards() {
  return CONSTANTS.NED_LINES_DAWN.map((l) => nedId(l, 'dawn'));
}

/** All 12 Ned cards: Night then Dawn, lines ascending. */
export function nedCards() {
  return [...nightCards(), ...dawnCards()];
}

export function isNedCard(id) {
  return typeof id === 'string' && nedCards().includes(id);
}

/** A Ned card's line: 'ned-7-dawn' -> 7. */
export function nedLine(id) {
  return Number(id.split('-')[1]);
}

/** A Ned card's deck: 'night' | 'dawn'. */
export function nedDeckOf(id) {
  if (id.endsWith('-night')) return 'night';
  if (id.endsWith('-dawn')) return 'dawn';
  return CONSTANTS.NED_LINES_NIGHT.includes(nedLine(id)) ? 'night' : 'dawn';
}

/** 'ned-7-dawn' -> 'Dawn 7'; 'ned-3' -> 'Night 3'. */
export function nedName(id) {
  return `${nedDeckOf(id) === 'night' ? 'Night' : 'Dawn'} ${nedLine(id)}`;
}

/** Ned cards sorted by line, Night before Dawn on equal lines. */
export function sortNed(ids) {
  return [...ids].sort((a, b) => nedLine(a) - nedLine(b) || (nedDeckOf(a) === 'night' ? -1 : 1) - (nedDeckOf(b) === 'night' ? -1 : 1));
}

/** The face asset id of a Ned card (the id itself). */
export function nedFace(id) {
  return id;
}

// ---------- Inn cards ----------

/**
 * The face asset id of an Inn card. Inn cards are only ever used face down (a ricochet takes one, R5.6),
 * so there is one image: the back, 'inn-back'. They have no ids: the engine counts them per seat.
 */
export const INN_BACK_FACE = 'inn-back';
