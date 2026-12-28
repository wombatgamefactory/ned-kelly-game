// game-config.js - the one place a game's name, slug and public address live in code.
//
// The double-brace tokens below are replaced by `npm run init -- --name="My Game" --slug=my-game ...`
// (tools/init-game.mjs). Until then the demo values after each token are used, so the starter
// kit runs as it stands. Tests read these constants instead of hard-coding the name.
//
// Filled for Ned Kelly by the init tool.

const fill = (value, fallback) => (String(value).startsWith('{{') ? fallback : value);

/** Display name, e.g. 'My Game'. */
export const GAME_NAME = fill('Ned Kelly', 'Demo Tricks');
/** kebab-case: repo name, storage keys, export file names, the analytics game_name. */
export const GAME_SLUG = fill('ned-kelly', 'demo-tricks');
/** One short strap line for the landing page hero. */
export const GAME_TAGLINE = fill('Aim just under the iron.', 'A plain must-follow trick-taker to prove the kit.');
/** Where the finished game is published (trailing slash). */
export const PUBLISH_URL = fill('https://www.wombatgamefactory.com/ned-kelly-game/', 'https://www.wombatgamefactory.com/demo-tricks-game/');
/** The rule book the landing page and the How to play dialog link to (a file under rules/). */
export const RULEBOOK_URL = fill('rules/ned-kelly-rule-book-v5.pdf', 'rules/placeholder.md');
/** Footer line under the setup form. */
export const FOOTER_VERSION = '© 2026 Dean Morris. All rights reserved. · Prototype';

/** The public contact address for bug reports (never a personal address). */
export const CONTACT_EMAIL = 'info@wombatgamefactory.com';

// The seat counts the game supports (match CONSTANTS.MIN_PLAYERS / MAX_PLAYERS in src/engine/rules.js).
export const PLAYER_COUNTS = [2, 3, 4, 5];
export const MAX_SEATS = 5;

/** Short blurb of the At-a-glance strip. */
export const AT_A_GLANCE = { players: '2-5', minutes: '20-30', age: '12+' };

/** Prefix for localStorage keys and export file names. */
export const STORE_PREFIX = GAME_SLUG;
