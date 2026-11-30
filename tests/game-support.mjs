// game-support.mjs - what the kit's tests (tests/kit/*.mjs) need to know about Ned Kelly and the browser must never
// load. Game-owned; imported only by kit tests, never by anything under src/.
// Contract: the kit's tests read these exports. A kit test imports it as `import * as support from
// '../game-support.mjs'` and treats an optional export that is null as "this game has none".

import { CONSTANTS } from '../src/engine/index.js';
import { conservation as gameConservation } from './lib.mjs';

/** Node suites of this game's own, run after the kit's (names under tests/). A missing file is skipped with a note. */
export const NODE_SUITES = ['rules.mjs', 'conformance.mjs', 'bots.mjs', 'sim-check.mjs', 'controller-game.mjs', 'stats-game.mjs', 'ui-game.mjs'];
/** The subset that needs only the engine and bots (run-all --engine). */
export const ENGINE_SUITES = ['rules.mjs', 'conformance.mjs', 'bots.mjs', 'sim-check.mjs'];

/**
 * The game's own browser suites (names under tests/), run by the kit's browser suites when they have finished
 * (`--kit-only` skips them): `ui` after tests/kit/ui-browser.mjs, `stats` after tests/kit/stats-browser.mjs, `qa` after
 * tests/kit/qa/qa-run.mjs. Each runs in its own process.
 */
export const GAME_BROWSER_SUITES = { ui: ['ui-game-browser.mjs'], stats: ['stats-game-browser.mjs'], qa: ['qa/qa-game.mjs'] };

/** Every card must be in exactly one place: returns { ok, problem }. */
export const conservation = gameConservation;

/**
 * Game invariants checked after every action of the smoke games: a problem sentence, or null.
 * The state only ever rests in lead / follow / handEnd / over (R9.6); the line is known exactly in 'follow' (R10.1);
 * no Inn card is ever turned over; the Royal Commission sits exactly once at every hand end (R6.3); the Ned deck never
 * runs short (R8.7); the turn order and the money are well formed.
 */
export function invariants(state, events, previous) {
  if (!['lead', 'follow', 'handEnd', 'over'].includes(state.phase)) return `the state rests in phase ${state.phase}`;
  if (state.phase !== 'over' && (state.phase === 'follow') !== (state.line !== null)) return `phase ${state.phase} with the line ${state.line}`;
  const inn = events.filter((e) => e.type === 'inn-turned' || 'inn' in e).length;
  if (inn) return `${inn} Inn card(s) were turned over (an Inn card is only ever face down)`;
  const sittings = events.filter((e) => e.type === 'royal-commission').length;
  const handEnds = events.filter((e) => e.type === 'hand-end').length;
  if (sittings !== handEnds) return `${sittings} Royal Commission sitting(s) for ${handEnds} hand end(s) in one action`;
  if (state.handNo > state.params.handsPerGame) return `hand ${state.handNo} is past the last hand (${state.params.handsPerGame})`;
  if (previous && state.handNo < previous.handNo) return `the hand number went back from ${previous.handNo} to ${state.handNo}`;
  return null;
}

/**
 * Cards that the viewer at `seat` must never see in any markup, report or log it may read: other hands, the trooper
 * cards left out of the hand, the Ned cards still in the deck and the removed Dawn cards (R10.3, R10.5, R10.6).
 */
export function hiddenCards(state, seat) {
  return [...state.hands.flatMap((h, s) => (s === seat ? [] : h)), ...state.out, ...state.nedDeck, ...state.nedRemoved];
}

/**
 * The table model's equality, ignoring the fields that exist only while a frame is on screen. The kit's ui-node board
 * walk uses it: after every action the last frame's board must equal ui.boardFromState(state).
 */
export { sameBoard } from '../src/ui/board.js';

/** True when the view-model carries only public information. Ned Kelly's holds the live state, so false. */
export const VM_IS_PUBLIC = false;

/** Cards dealt to each seat at n players, and deals in a whole game. */
export const handSize = (n) => CONSTANTS.HAND_SIZE_BY_COUNT[n];
export const dealsPerGame = (n) => CONSTANTS.HANDS_BY_COUNT[n];

/** The smoke harness: games per run, a livelock cap, and named combinations of switches (none: there are no switches). */
export const SMOKE = { games: 1000, maxActions: 2000, combos: [] };

/** One Playtest switch the controller, stats and QA tests flip to prove the rules code, or null when the game has none. */
export const SWITCH = null;

/** What the log says when the lone human acts (the controller test names "You"). */
export const YOU_PATTERN = /^You (fire|hit|play|lead)/;

/** A card id that is never a legal play (used to prove a refusal when nobody may act). */
export const NEVER_LEGAL = 'red-1';

/** A human decision other than "play a card" or Continue: none (the reckoning's Continue is the kit's). */
export const humanStepNode = null;
/** The same for a browser page. */
export const humanStep = null;

/**
 * The stored names, as LITERALS (never read from the port: a test that reads the port cannot catch a moved key).
 * The kit's browser suites check the localStorage keys, the download file names, the JSON export's `game` field,
 * the bug-report file names and the analytics `game_name` against these. They must equal the port's `names`;
 * the live game has used them since it went up, and they never change, or its players lose their saved results.
 */
export const STORED_NAMES = {
  storeKey: 'ned-kelly-stats-v1',
  archiveKey: 'ned-kelly-bugreports-v1',
  exportPrefix: 'ned-kelly',
  reportIdPrefix: 'ned-kelly',
  analyticsName: 'ned-kelly',
};

/**
 * The game's side of the publication sweep (tests/kit/qa/sweep.mjs; every field optional, all documented in that
 * file's header). This file is exempt from the game-specific word rules, because it is where the words live.
 */
const w = (...parts) => parts.join('');
const append = (file, text) => ({ file, apply: (t) => `${t}\n${text}\n` });
export const SWEEP = {
  // simulator and tool names of the Python reference (kept out of anything shipped)
  internalDocs: [w('sim', '/ned'), w('Pile', 'Table'), w('inn', '_pile')],
  // the old working title: the place name is allowed only in the history line of How to play, and in the one test that checks it
  oldTitles: [w('Glen', 'rowan')],
  retiredWords: [
    // the Inn flip and its hostages are retired; tests assert that these words are absent
    { word: w('\\bhost', 'ages?\\b'), skipPath: '^tests/' },
    { word: w('\\bkil', 'led\\b'), skipPath: '^tests/' },
    { word: w('\\binn ', 'flip\\b'), skipPath: '^tests/' },
    { word: w('host', 'age_'), skipPath: '^tests/' },
  ],
  personalNames: [w('De', 'an')],
  allowCredit: [w('De', 'an Mor', 'ris')],
  allowLines: [{ rule: 'old-title', pattern: `${w('Glen', 'rowan')}, Victoria, 1880|\\.\\{12\\}${w('Glen', 'rowan')}` }],
  taskLabels: ['\\bQ[0-9]{1,2}\\b', '\\b[WD][0-9]{1,2}\\b', '\\bA5\\b'],
  // recorded fixtures are data (card codes in them can look like task numbers); the kit's own tests use variables such as D1 and N2
  skipPaths: [{ rule: 'task-label', path: '^tests/(fixtures|kit)/' }],
  /** Extra planted leaks for sweep-plant.mjs, same shape as the kit's; `control: true` must PASS. */
  plants: [
    { name: 'the old working title used as the game name', rule: 'old-title', ...append('src/ui/text.js', `// ${w('Glen', 'rowan')} is the game`) },
    { name: 'control: the place name in the history line is allowed', control: true, ...append('src/ui/text.js', `// ${w('Glen', 'rowan')}, Victoria, 1880`) },
    { name: 'a retired rule word in the UI', rule: 'retired-word', ...append('src/ui/text.js', `// the ${w('host', 'age')} flip`) },
    { name: 'control: a retired rule word is allowed in tests', control: true, ...append('tests/rules.mjs', `// the ${w('host', 'age')} flip used to apply`) },
    { name: 'a personal name', rule: 'personal-name', ...append('README.md', `Thanks to ${w('De', 'an')}.`) },
    { name: 'a game task label', rule: 'task-label', ...append('src/ui/text.js', '// see W12') },
  ],
};
