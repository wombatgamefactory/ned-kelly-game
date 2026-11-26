// rules.js - constants and the (empty) VARIANTS table. Data only, plus resolveVariants(), rulesCode(),
// deriveParams() and rewardFor().
//
// Ned Kelly: every player is a trooper at the siege. 48 trooper cards (Train, Lantern, Gun, Fire x 1-12)
// and 12 Ned cards (6 Night with lines 2-7, 6 Dawn with lines 7-12). The leader fires blind, then a Ned
// card is turned: its number is the line. The highest card at or under the line hits Ned and takes the
// pile; the lowest card over it ricochets into the inn (R4, R5). Every trick puts one Inn card face down in
// the middle and a ricochet takes every Inn card there, so each seat's Inn cards are public (R5.6). At the end
// of each hand the Royal Commission censures the seat or seats holding the most Inn cards (R6.3); Inn cards
// left in the middle count for nobody (R6.12). The rule numbers in the comments are the numbered rules the tests check. There is no Inn
// deck: the 12 physical Inn cards are only ever face down, so the engine keeps counts.
//
// There are no Playtest switches (R14.1): VARIANTS is empty and rules_code is always 'std'. The
// table, resolveVariants() and rulesCode() keep the shape every Wombat browser game shares, so a
// switch can be added later without touching the callers.
//
// CONSTANTS is an exported OBJECT (not bare numbers) so a simulator probe can change a value at runtime
// (`--const.CENSURE_COST=300`) and every NEW game picks it up through deriveParams (R14.2). Logic
// reads `state.params`, never this table.

/** The suits in code order, which is also the sort order of a hand and the TTS sheet order (R1.2, R1.8). */
export const SUITS = ['train', 'lantern', 'gun', 'fire'];

/** Every card kind in display / sort order. */
export const SUIT_ORDER = [...SUITS];

export const SUIT_NAMES = { train: 'Train', lantern: 'Lantern', gun: 'Gun', fire: 'Fire' };

/** A shape per suit, for colour-blind play and the text-chip card faces. */
export const SUIT_ICONS = { train: 'square', lantern: 'circle', gun: 'triangle', fire: 'diamond' };

/** Suit colours (R1.2). */
export const SUIT_COLOURS = { train: '#8AAACA', lantern: '#E2B04A', gun: '#7A8977', fire: '#D2633E' };

/** Tunable numbers (R15). Mutable on purpose: see header. */
export const CONSTANTS = {
  RANK_MIN: 1,
  RANK_MAX: 12,
  MIN_PLAYERS: 2,
  MAX_PLAYERS: 5,
  HAND_SIZE_BY_COUNT: { 2: 12, 3: 12, 4: 11, 5: 9 }, // R3.1
  HANDS_BY_COUNT: { 2: 3, 3: 3, 4: 4, 5: 5 }, // R2.1
  DAWN_REMOVED_BY_COUNT: { 2: 0, 3: 0, 4: 1, 5: 3 }, // R3.4
  NED_LINES_NIGHT: [2, 3, 4, 5, 6, 7], // R1.3
  NED_LINES_DAWN: [7, 8, 9, 10, 11, 12],
  /** Reward by line (R1.4): the first tier whose `upTo` is at or above the line. Whole pounds (R6.8). */
  REWARD_TIERS: [{ upTo: 5, reward: 100 }, { upTo: 9, reward: 200 }, { upTo: 12, reward: 300 }],
  CENSURE_COST: 500, // R6.3: what the Royal Commission takes from each seat holding the most Inn cards
  INN_CARDS: 12, // R1.5: the face-down Inn cards: a hand has at most 12 tricks, so they never run out
};

/**
 * @typedef {object} VariantDef
 * @property {string} id            V1 ... Vn
 * @property {string} name          constant name, used as the key in a rules object
 * @property {string} code          short code for rules_code
 * @property {string[]} values      every allowed value (strings)
 * @property {string[]} implemented values this engine plays; others throw
 * @property {string} default       the standard-rules value
 * @property {string} rule          rule numbers it touches
 * @property {string} label         short label for a settings panel
 * @property {object} valueLabels   value -> short label for a settings panel
 * @property {string} description   one-sentence rule text
 * @property {number[]} [onlyFor]   player counts at which the switch has any effect
 */

/**
 * The Playtest rules: none are approved (R14.1). Kept as an empty table so every consumer (stats
 * filter, CSV columns, rules_code) keeps working unchanged.
 * @type {VariantDef[]}
 */
export const VARIANTS = [];

/** Standard-rules values by name (empty). */
export const DEFAULT_RULES = Object.fromEntries(VARIANTS.map((v) => [v.name, v.default]));

/** The one rules code (R14.1). */
export const RULES_CODE = 'std';

/**
 * Merges overrides onto DEFAULT_RULES and validates the result. Throws on an unknown name, a value
 * that is not allowed, or a value that is not implemented. With no switches, any key throws.
 * @param {object} [overrides]
 * @param {VariantDef[]} [table] for tests only
 * @returns {object} plain JSON rules object, every name present
 */
export function resolveVariants(overrides = {}, table = VARIANTS) {
  const byName = new Map(table.map((v) => [v.name, v]));
  for (const key of Object.keys(overrides || {})) {
    if (!byName.has(key)) {
      throw new Error(`Unknown rule "${key}". Known rules: ${table.length ? table.map((v) => v.name).join(', ') : 'none (this game has no Playtest switches)'}`);
    }
  }
  const defaults = table === VARIANTS ? DEFAULT_RULES : Object.fromEntries(table.map((v) => [v.name, v.default]));
  const rules = {};
  for (const def of table) {
    let value = overrides && Object.prototype.hasOwnProperty.call(overrides, def.name) ? overrides[def.name] : defaults[def.name];
    if (typeof value === 'number') value = String(value);
    if (!def.values.includes(value)) throw new Error(`${def.name} must be one of ${def.values.join(', ')}, got ${JSON.stringify(value)}`);
    if (!def.implemented.includes(value)) throw new Error(`${def.name} = ${JSON.stringify(value)} is not implemented in the web engine`);
    rules[def.name] = value;
  }
  return rules;
}

/**
 * The short rules code for stats and analytics: 'std' when every switch is at its default (always,
 * here: R14.1); otherwise `code-value` pairs joined with '+'.
 * @param {object} rules  a resolved rules object
 * @param {number} [n]    player count
 */
export function rulesCode(rules, n) {
  const parts = [];
  for (const def of VARIANTS) {
    if (n !== undefined && def.onlyFor && !def.onlyFor.includes(n)) continue;
    if (rules[def.name] !== def.default) parts.push(`${def.code}-${rules[def.name]}`);
  }
  return parts.length ? parts.join('+') : RULES_CODE;
}

/**
 * The numbers a game at player count n needs, read from CONSTANTS now (stored at state.params by
 * createGame, so a later change to CONSTANTS never alters a game in progress).
 * @returns {{ n:number, handSize:number, handsPerGame:number, deckSize:number, dealt:number, out:number,
 *   nightCount:number, dawnCount:number, dawnRemoved:number, nedInDeck:number, nightLines:number[],
 *   dawnLines:number[], rewardTiers:{upTo:number, reward:number}[], censureCost:number, innCards:number }}
 */
export function deriveParams(rules, n) {
  if (!Number.isInteger(n) || n < CONSTANTS.MIN_PLAYERS || n > CONSTANTS.MAX_PLAYERS) {
    throw new Error(`This game needs ${CONSTANTS.MIN_PLAYERS} to ${CONSTANTS.MAX_PLAYERS} players, got ${n}`);
  }
  const handSize = CONSTANTS.HAND_SIZE_BY_COUNT[n];
  const deckSize = SUITS.length * (CONSTANTS.RANK_MAX - CONSTANTS.RANK_MIN + 1);
  const dealt = n * handSize;
  if (dealt > deckSize || dealt < 0) throw new Error(`Hand size ${handSize} x ${n} players does not fit the deck`);
  const nightLines = [...CONSTANTS.NED_LINES_NIGHT];
  const dawnLines = [...CONSTANTS.NED_LINES_DAWN];
  const dawnRemoved = CONSTANTS.DAWN_REMOVED_BY_COUNT[n];
  const nedInDeck = nightLines.length + dawnLines.length - dawnRemoved;
  if (nedInDeck !== handSize) throw new Error(`The Ned deck (${nedInDeck}) must equal the tricks (${handSize}) (R3.4)`);
  if (CONSTANTS.INN_CARDS < handSize) throw new Error('The Inn cards must not run short (R3.7)');
  return {
    n,
    handSize,
    handsPerGame: CONSTANTS.HANDS_BY_COUNT[n],
    deckSize,
    dealt,
    out: deckSize - dealt,
    nightCount: nightLines.length,
    dawnCount: dawnLines.length,
    dawnRemoved,
    nedInDeck,
    nightLines,
    dawnLines,
    rewardTiers: CONSTANTS.REWARD_TIERS.map((t) => ({ upTo: t.upTo, reward: t.reward })),
    censureCost: CONSTANTS.CENSURE_COST,
    innCards: CONSTANTS.INN_CARDS,
  };
}

/** The printed reward of a Ned card with this line (R1.4), from a game's params. */
export function rewardFor(line, params) {
  for (const t of params.rewardTiers) if (line <= t.upTo) return t.reward;
  return params.rewardTiers[params.rewardTiers.length - 1].reward;
}
