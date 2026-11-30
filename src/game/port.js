// port.js - everything the browser game kit (src/kit/) needs from Ned Kelly. It is the ONLY game file the kit
// imports (through src/kit/adapter.js), and it holds eleven plain objects. Field by field contract:
// tests/kit/port-contract.mjs checks it and says what is wrong in words.
//
// Rules for this file:
//   * It loads with NO DOM: in Node, and in the bot Worker.
//   * Anything taken from a src/ui/ module must be a function or sit inside one (art.builtIn is
//     `() => table`, never the table). The kit imports this file while src/ui/ modules import the kit,
//     so a value read at module load can hit the temporal dead zone.
//   * Constants may come straight from src/engine/, src/bots/ and src/game-config.js: they never import the kit.

import * as cfg from '../game-config.js';
import * as E from '../engine/index.js';
import { getBot, botLevels } from '../bots/index.js';
import { HARD_TIME_BUDGET_MS } from '../bots/hard.js';
import { builtInTable } from '../ui/assets.js';
import { stats } from './stats.js';
// the page shell's groups (ui and setup)
import { boardFromState, buildFrames } from '../ui/board.js';
import { tableHtml, handBoxHtml, sideHtml, dealEndPanel, rankTotalHtml, scorePadHtml, avatar } from '../ui/components.js';
import { trickSentence, previewText, tiebreakText } from '../ui/text.js';
import { previewCard } from '../ui/preview.js';
import { heroHtml, howToPlayHtml, galleryHtml, SUB_LINE, STRIP } from '../ui/landing.js';

export const identity = {
  name: cfg.GAME_NAME,
  slug: cfg.GAME_SLUG,
  tagline: cfg.GAME_TAGLINE,
  publishUrl: cfg.PUBLISH_URL,
  rulebookUrl: cfg.RULEBOOK_URL,
  footer: cfg.FOOTER_VERSION,
  playerCounts: cfg.PLAYER_COUNTS,
  maxSeats: cfg.MAX_SEATS,
};

// Literal strings, never derived from the slug: a stored key must never move when the slug or the display name is
// edited. They are what the live game has stored and sent since it went up; they never change, or its players lose
// their saved results.
export const names = {
  storeKey: 'ned-kelly-stats-v1',
  archiveKey: 'ned-kelly-bugreports-v1',
  exportPrefix: 'ned-kelly',
  reportIdPrefix: 'ned-kelly',
  analyticsName: 'ned-kelly',
};

export const engine = {
  startGame: E.startGame,
  applyAction: E.applyAction,
  getValidActions: E.getValidActions,
  getPlayBlockReason: E.getPlayBlockReason,
  getActionBlockReason: E.getActionBlockReason,
  viewFor: E.viewFor,
  legalActionsFromView: E.legalActionsFromView,
  describeEvent: E.describeEvent,
  VARIANTS: E.VARIANTS, // empty: Ned Kelly has no Playtest switches (R14.1)
  DEFAULT_RULES: E.DEFAULT_RULES,
  rulesCode: E.rulesCode,
  resolveVariants: E.resolveVariants,
  CARD_PHASES: ['lead', 'follow'], // a card click plays a card in both phases
  cloneState: E.cloneState,
};

// The deal end is a resting engine phase: the hand ends in 'handEnd' and waits for { type: 'continue' } (phase mode).
export const deal = {
  word: 'hand',
  counter: 'handNo',
  log: 'handLog',
  logKind: 'hand',
  events: { start: 'hand-start', trick: 'trick-resolved', end: 'hand-end', gameEnd: 'game-end' },
  endPhase: 'handEnd',
  continueAction: { type: 'continue' },
};

export const bots = {
  getBot,
  botLevels,
  hardTimeBudgetMs: HARD_TIME_BUDGET_MS, // Hard stops sampling worlds once this many ms have passed in the Worker
};

// The built-in art table (id -> file under assets/), used until assets/manifest.json loads.
export const art = {
  builtIn: () => builtInTable(),
};

export { stats };

export const analytics = {
  params: ['ricochets', 'standing', 'exact_hits'], // this game's own per-game counts on game_end
  gameEnd: ({ state: st }) => (st ? { ricochets: st.measures.ricochets, standing: st.measures.standing, exact_hits: st.measures.exactHits } : {}),
};

export const bugReport = {
  /** One engine event -> one action-log entry, or null. `seatType(seat)` gives 'human' or the bot level. */
  actionEntry(ev, seatType) {
    switch (ev.type) {
      case 'lead-played':
      case 'card-played':
        return { kind: ev.type === 'lead-played' ? 'lead' : 'play', handNo: ev.handNo, trickNo: ev.trickNo, seat: ev.seat, seatType: seatType(ev.seat), card: ev.card, auto: !!ev.auto };
      case 'ned-revealed':
        return { kind: 'line', handNo: ev.handNo, trickNo: ev.trickNo, ned: ev.ned, line: ev.line };
      case 'trick-resolved':
        return { kind: 'resolved', handNo: ev.handNo, trickNo: ev.trickNo, hit: ev.hit, ricochet: ev.ricochet };
      case 'inn-stays':
        return { kind: 'inn-stays', handNo: ev.handNo, trickNo: ev.trickNo, innPile: ev.innPile };
      case 'royal-commission':
        return { kind: 'commission', handNo: ev.handNo, counts: ev.counts, censured: ev.censured };
      case 'hand-end':
        return { kind: 'hand-end', handNo: ev.handNo, scores: ev.scores, totals: ev.totals };
      default:
        return null;
    }
  },
};

// ---- the page shell (kit 2.0) ----
// The kit owns the page; the game fills the parts that are its own through these fields. Each reaches into
// src/ui/, so each is a function here, never a value read at load.
export const ui = {
  boardFromState: (state, humanSeats) => boardFromState(state, humanSeats), // the live table
  // The frames of one action's events (board.js); the frame context is built from the controller.
  buildFrames: (board, events, ctl) => buildFrames(board, events, {
    names: ctl.names, describe: E.describeEvent, trickText: trickSentence, liveHands: (s) => ctl.state.hands[s], humans: ctl.humanSeats.length,
  }),
  tableHtml: (vm) => tableHtml(vm), // the seats round the centre; holds the .area-centre a click skips a pause on
  handBoxHtml: (vm) => handBoxHtml(vm), // the hand, with #preview and #note (the markup contract)
  sideHtml: (vm) => sideHtml(vm), // the score pad, the Ned and Inn cards, the log
  previewCard: (simState, card) => previewCard(simState, card), // called on an all-manual copy (GF3)
  previewText: (hint, names2) => previewText(hint, names2), // the #preview line for a legal card
  dealEndPanel: (vm) => dealEndPanel(vm), // the reckoning: { kicker, title, html, last }; null: no frame
  rankTotalHtml: (vm, entry) => rankTotalHtml(vm, entry), // inside .rank__total on the game-end frame
  scorePadHtml: (vm) => scorePadHtml(vm), // the score pad on the game-end frame
  avatarHtml: (seat, cls) => avatar(seat, cls), // a seat's avatar in the cover, the ranking and the setup legends
  tiebreakText: (result, names2) => tiebreakText(result, names2), // the #tiebreak line ('' hides it)
  // dealEndLog: only for modal mode; the hand-end frame's log line comes from buildFrames.
  // rulesText, vmExtra, onPreview: Ned Kelly has no Playtest switches, no view-model fields or preview marks of its own.
};

// The setup page's slots and How to play (on the page and in the dialog).
export const setup = {
  heroHtml: () => heroHtml(),
  subLine: () => SUB_LINE, // a function: the value lives in src/ui/
  strip: () => STRIP,
  howToPlayHtml: (rules) => howToPlayHtml(rules),
  extraSectionsHtml: () => galleryHtml(), // the gallery of card faces
};
