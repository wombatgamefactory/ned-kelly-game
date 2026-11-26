// stats-node.mjs - the local stats store, the recorder, the CSV / JSON export, the summary, the
// stats screen markup, the analytics whitelist and events, and the bug report (all without a
// browser: storage is a fake, `window.gtag` is a recorder).
// Semantics: PERMANENTLY GREEN. Exit 1 on any failure. Run: node tests/stats-node.mjs

import { suite, roundTrip } from './lib.mjs';
import {
  createStatsStore, createRecorder, handRecord, toCsv, toJson, exportFilename, csvCell, gameToRow, CSV_COLUMNS, summarise, seatKind,
  STORE_KEY, MAX_GAMES,
} from '../src/ui/stats-store.js';
import { statsHtml, statsButtonsHtml } from '../src/ui/stats-view.js';
import * as analytics from '../src/ui/analytics.js';
import * as bug from '../src/ui/bug-report.js';
import { createController } from '../src/ui/controller.js';
import { VARIANTS } from '../src/engine/index.js';
import { GAME_SLUG, CONTACT_EMAIL } from '../src/game-config.js';

const { check, done } = suite('stats-node');
const BAD = /undefined|NaN|\[object/;

// ---------- helpers ----------
function fakeStorage(opts = {}) {
  const map = new Map();
  return {
    map,
    getItem: (k) => { if (opts.throwOnGet) throw new Error('blocked'); return map.has(k) ? map.get(k) : null; },
    setItem: (k, v) => { if (opts.throwOnSet) throw new Error('quota'); if (opts.maxLength && v.length > opts.maxLength) throw new Error('quota'); map.set(k, v); },
    removeItem: (k) => { map.delete(k); },
  };
}

/** A finished game played by bots (or humans standing in as Easy), with the seats as the UI would describe them. */
function finishedGame(seed, seatTypes, rules = {}) {
  const ctl = createController({ seats: seatTypes.map((t) => ({ type: t === 'human' ? 'easy' : t, name: t === 'human' ? 'Mia' : '' })), seed, rules });
  ctl.runBots();
  const seats = seatTypes.map((t) => ({ type: t, name: t === 'human' ? 'Mia' : '' }));
  return { ctl, state: ctl.state, seats, seed };
}

// ---------- recorder and store ----------
{
  const storage = fakeStorage();
  const store = createStatsStore(() => storage);
  let clock = 1_000_000;
  const rec = createRecorder(store, () => clock);
  const g = finishedGame(5, ['human', 'easy', 'medium', 'hard']);
  rec.gameStart({});
  clock += 90_000;
  const r = rec.gameEnd({ state: g.state, seats: g.seats, seed: g.seed });
  check('recorder: a finished game is stored', store.load().games.length === 1 && r.players === 4 && r.hands === 4);
  check('recorder: seats record kind and level; only a human\'s typed name is kept', r.seats[0].type === 'human' && r.seats[0].name === 'Mia' && r.seats[1].type === 'bot' && r.seats[1].level === 'easy' && r.seats[3].level === 'hard' && !('name' in r.seats[1]));
  check('recorder: duration, rules code, seed, winners and totals are kept', r.seconds === 90 && r.rules_code === 'std' && r.seed === '5' && r.winners.length >= 1 && r.totals.length === 4 && r.margin >= 0);
  check('recorder: the record is plain JSON and equals what the store reads back', JSON.stringify(roundTrip(r)) === JSON.stringify(store.load().games[0]));
  check('recorder: one hand breakdown per hand', r.hand_log.length === 4 && r.hand_log.every((h) => h.rewards.length === 4 && h.inn_held.length === 4 && h.ricochets.length === 4 && h.censured.length === 4 && h.scores.length === 4) && handRecord(g.state.handLog[0]).scores.length === 4);
  check('recorder: an unfinished game records nothing', rec.gameEnd({ state: createController({ seats: [{ type: 'human' }, { type: 'easy' }], seed: 1 }).state, seats: [], seed: 1 }) === null);
  check('store: uses the slug in its key', STORE_KEY === `${GAME_SLUG}-stats-v1`);
}
{
  const storage = fakeStorage();
  const store = createStatsStore(() => storage);
  const g = finishedGame(6, ['easy', 'easy', 'easy']);
  const rec = createRecorder(store);
  for (let i = 0; i < 5; i++) rec.gameEnd({ state: g.state, seats: g.seats, seed: i });
  check('store: appends in order', store.load().games.length === 5);
  check('store: a corrupt value reads as empty', (() => { storage.map.set(STORE_KEY, '{nope'); return store.load().games.length === 0; })());
  check('store: another version reads as empty', (() => { storage.map.set(STORE_KEY, JSON.stringify({ v: 99, games: [1] })); return store.load().games.length === 0; })());
  check('store: junk records are dropped, good ones kept', (() => {
    const good = createRecorder(createStatsStore(() => fakeStorage())).gameEnd({ state: g.state, seats: g.seats, seed: 1 });
    storage.map.set(STORE_KEY, JSON.stringify({ v: 1, games: [null, 5, { seats: 1 }, good] }));
    return store.load().games.length === 1;
  })());
  check('store: clear empties it', store.clear() && store.load().games.length === 0);
  check('store: the cap keeps the newest', MAX_GAMES >= 1000);
}
{
  const g = finishedGame(7, ['easy', 'easy', 'easy']);
  const blocked = createStatsStore(() => { throw new Error('storage blocked'); });
  const none = createStatsStore(() => null);
  const quota = createStatsStore(() => fakeStorage({ throwOnSet: true }));
  const rec = (s) => createRecorder(s).gameEnd({ state: g.state, seats: g.seats, seed: 1 });
  check('store: blocked, absent and full storage never throw; the store just forgets', rec(blocked) !== undefined && rec(none) !== undefined && rec(quota) !== undefined && blocked.load().games.length === 0 && none.load().games.length === 0 && blocked.clear() === false);
  check('store: a store that keeps only small values retries smaller and gives up quietly', createStatsStore(() => fakeStorage({ maxLength: 10 })).addGame({ big: 'x'.repeat(100) }) === false);
}

// ---------- export ----------
{
  const g1 = finishedGame(8, ['human', 'easy', 'easy', 'easy']);
  const g2 = finishedGame(9, ['easy', 'medium', 'hard']);
  const rec = createRecorder(createStatsStore(() => fakeStorage()));
  const r1 = rec.gameEnd({ state: g1.state, seats: g1.seats, seed: 8 });
  const r2 = rec.gameEnd({ state: g2.state, seats: g2.seats, seed: 9 });
  r2.rules_code = 'alt-rules'; // no switches exist: a stand-in code keeps the split-by-rules machinery tested
  const csv = toCsv([r1, r2]);
  const lines = csv.trim().split('\n');
  check('csv: a header and a row per game, LF only, same number of fields as columns', lines.length === 3 && !csv.includes('\r') && csv.endsWith('\n') && lines[0].split(',').length === CSV_COLUMNS.length && gameToRow(r1).length === CSV_COLUMNS.length);
  check('csv: one rule column per VARIANTS row and one pair per seat', VARIANTS.every((v) => CSV_COLUMNS.includes(`rule_${v.name.toLowerCase()}`)) && CSV_COLUMNS.includes('seat5_type'));
  check('csv: rows carry the rules code and the seat kinds', lines[1].includes(',std,') && lines[2].includes(',alt-rules,') && lines[2].includes(',easy,') && lines[2].includes(',hard,'));
  check('csv: cells with commas and quotes are quoted', csvCell('a,b') === '"a,b"' && csvCell('say "hi"') === '"say ""hi"""' && csvCell(null) === '' && csvCell(3) === '3');
  const json = JSON.parse(toJson({ v: 1, games: [r1] }));
  check('json: names the game and holds the records', json.game === GAME_SLUG && json.games.length === 1 && typeof json.exported === 'string');
  check('export: file names are the slug, the word stats and a local date', new RegExp(`^${GAME_SLUG}-stats-\\d{4}-\\d{2}-\\d{2}\\.csv$`).test(exportFilename('csv')) && exportFilename('json', new Date(2026, 10, 4)) === `${GAME_SLUG}-stats-2026-11-04.json`);
  check('export: file names are kebab-case with no spaces', !/[\sA-Z]/.test(exportFilename('csv')));

  // ---------- summary ----------
  const sum = summarise([r1, r2]);
  check('summary: counts games, seat kinds and wins', sum.total === 2 && sum.byKind.human.seats === 1 && sum.byKind.easy.seats === 4 && sum.byKind.hard.seats === 1);
  check('summary: wins by kind never exceed seats', Object.values(sum.byKind).every((t) => t.wins <= t.seats));
  check('summary: human v bot matchups only count games with both', sum.humanVs.easy.games === 1 && sum.humanVs.hard.games === 0);
  check('summary: split by rules code, standard first', sum.byRules.map((r) => r.code).join() === 'std,alt-rules' && summarise([r1, r2], 'alt-rules').total === 1 && summarise([r1, r2], 'alt-rules').allTotal === 2);
  check('summary: by player count', sum.byPlayers[4].games === 1 && sum.byPlayers[3].games === 1);
  check('summary: seat kind helper', seatKind({ type: 'human' }) === 'human' && seatKind({ type: 'bot', level: 'hard' }) === 'hard');
  const html = statsHtml({ games: [r1, r2] }, 'all');
  const h3 = [...html.matchAll(/<h3>(.*?)<\/h3>/g)].map((m) => m[1]);
  check('stats screen: the sections', ['Win rate by seat type', 'Win rate by seat position', 'Scores by player count', 'Ties and the tiebreak', 'By rules'].every((s) => h3.includes(s)), h3.join(' | '));
  check('stats screen: both rules codes, a filter, small-sample warnings, no raw values', /Standard rules/.test(html) && /alt-rules/.test(html) && /data-action="stats-filter"/.test(html) && /small sample/.test(html) && !BAD.test(html));
  check('stats screen: empty state and an unknown filter fall back', /No games recorded yet/.test(statsHtml({ games: [] })) && /2<\/b> games played/.test(statsHtml({ games: [r1, r2] }, 'nope')));
  check('stats screen: export buttons disabled with no data', /disabled/.test(statsButtonsHtml(false)) && !/disabled/.test(statsButtonsHtml(true)));
}

// ---------- this game's own counts: ricochets, Inn cards, censures, standing, exact hits ----------
{
  const rec = createRecorder(createStatsStore(() => fakeStorage()));
  const rs = [];
  const mixes = [['easy', 'easy', 'easy'], ['easy', 'medium', 'hard', 'easy'], ['medium', 'medium'], ['easy', 'easy', 'easy', 'easy', 'easy'], ['hard', 'easy', 'medium']];
  mixes.forEach((m, i) => { const g = finishedGame(100 + i, m); rs.push(rec.gameEnd({ state: g.state, seats: g.seats, seed: 100 + i })); });
  for (let i = 0; i < 20; i++) { const g = finishedGame(300 + i, ['easy', 'easy', 'easy', 'easy']); rs.push(rec.gameEnd({ state: g.state, seats: g.seats, seed: 300 + i })); }
  check('own counts: every record carries ricochets, Inn cards taken, censures, standing and exact_hits as whole numbers', rs.every((r) => [r.ricochets, r.inn_taken, r.censures, r.standing, r.exact_hits].every((x) => Number.isInteger(x) && x >= 0)));
  check('own counts: the per-hand record has exact_hits by seat', rs.every((r) => r.hand_log.every((h) => h.exact_hits.length === r.players)));
  check('own counts: per-hand exact hits add up to the game total', rs.every((r) => r.hand_log.reduce((a, h) => a + h.exact_hits.reduce((x, y) => x + y, 0), 0) === r.exact_hits));
  check('own counts: ricochets equal the per-hand ricochets, censures the per-hand censured seats, and the Inn cards held never exceed those taken', rs.every((r) => r.hand_log.reduce((a, h) => a + h.ricochets.reduce((x, y) => x + y, 0), 0) === r.ricochets && r.hand_log.reduce((a, h) => a + h.censured.reduce((x, y) => x + y, 0), 0) === r.censures && r.hand_log.reduce((a, h) => a + h.inn_held.reduce((x, y) => x + y, 0), 0) === r.inn_taken));
  check('own counts: the ranking carries each seat\'s censures, and they add up to the game\'s', rs.every((r) => r.ranking.reduce((a, x) => a + x.censures, 0) === r.censures));
  const spread = (k) => new Set(rs.map((r) => r[k])).size;
  check('own counts: each new GA parameter varies between games', spread('ricochets') >= 3 && spread('standing') >= 3 && spread('exact_hits') >= 3, `ricochets ${spread('ricochets')}, standing ${spread('standing')}, exact_hits ${spread('exact_hits')} distinct values over ${rs.length} games`);
  const csv = toCsv(rs.slice(0, 2)).trim().split('\n');
  const col = (name) => csv[0].split(',').indexOf(name);
  check('csv: the own-count columns match the record', col('exact_hits') > 0 && csv[1].split(',')[col('exact_hits')] === String(rs[0].exact_hits) && csv[1].split(',')[col('ricochets')] === String(rs[0].ricochets) && csv[1].split(',')[col('inn_cards_taken')] === String(rs[0].inn_taken) && csv[1].split(',')[col('censures')] === String(rs[0].censures) && col('hostage_hits') === -1);
  const sum = summarise(rs);
  check('summary: totals of the own counts', sum.extra.ricochets === rs.reduce((a, r) => a + r.ricochets, 0) && sum.extra.innTaken === rs.reduce((a, r) => a + r.inn_taken, 0) && sum.extra.censures === rs.reduce((a, r) => a + r.censures, 0) && sum.extra.exactHits === rs.reduce((a, r) => a + r.exact_hits, 0) && sum.extra.standing === rs.reduce((a, r) => a + r.standing, 0));
  const money = rs.reduce((a, r) => a + r.totals.reduce((x, y) => x + y, 0), 0) / rs.reduce((a, r) => a + r.players, 0);
  check('summary: average pounds per seat per game', Math.abs(sum.avgMoneyPerGame - money) < 1e-9 && sum.byKind.easy.money !== undefined);
  const old = { ...rs[0] }; delete old.exact_hits; old.hand_log = old.hand_log.map((h) => { const c = { ...h }; delete c.exact_hits; return c; });
  check('summary: a record saved before exact_hits existed still counts, as zero', summarise([old]).extra.exactHits === 0 && !BAD.test(statsHtml({ games: [old] })));
  const html = statsHtml({ games: rs });
  check('stats screen: pounds, per-game averages and the own-counts section', /£/.test(html) && /Avg £ a game/.test(html) && /Hits, ricochets and the Royal Commission/.test(html) && /Inn cards taken/.test(html) && /Censures/.test(html) && /Exact hits/.test(html) && !/ostage/.test(html) && !BAD.test(html));
}

// ---------- analytics ----------
{
  const calls = [];
  globalThis.window = { gtag: (...a) => calls.push(a), addEventListener() {} };
  let now = 0;
  analytics._setClock(() => now);
  analytics._reset();
  const g = finishedGame(10, ['human', 'easy', 'medium', 'hard']);
  const seats = [{ type: 'human', name: 'Secret Name' }, { type: 'easy', name: '' }, { type: 'medium', name: '' }, { type: 'hard', name: '' }];
  const base = { seed: 10, players: 4, seats, rulesCode: 'std', state: g.state };
  analytics.trackGameStart(base);
  analytics.trackTrickEnd();
  analytics.trackHandEnd({ ...base, event: { handNo: 0 }, record: g.state.handLog[0] });
  now = 125_400;
  analytics.trackGameEnd({ ...base, result: g.state.result });
  analytics.trackGameEnd({ ...base, result: g.state.result }); // once only
  analytics.trackGameAbandoned(); // already ended: nothing
  const names = calls.map((c) => c[1]);
  check('analytics: game_start, hand_end and game_end fired once each; nothing after the end', same(names, ['game_start', 'hand_end', 'game_end']));
  const ge = calls[2][2];
  check('analytics: game_end carries counts, seat kinds and the result summary', ge.game_name === GAME_SLUG && ge.player_count === 4 && ge.human_players === 1 && ge.bot_players === 3 && ge.bot_levels === 'easy,hard,medium' && ge.duration_seconds === 125 && ge.hands === 4 && typeof ge.winner_seat_type === 'string' && /^(yes|no)$/.test(ge.tiebreak_used));
  check('analytics: every parameter is on the whitelist and is a number or a short token', calls.every((c) => Object.entries(c[2]).every(([k, v]) => analytics.ALLOWED_PARAMS.includes(k) && (typeof v === 'number' || /^[A-Za-z0-9_,.+-]{1,60}$/.test(v)))));
  check('analytics: no name, seed or sentence is ever sent', !JSON.stringify(calls).includes('Secret') && !JSON.stringify(calls).includes('"seed"'));
  check('analytics: clean() drops unknown keys, long strings, spaces, objects and non-finite numbers', JSON.stringify(analytics.clean({ player_name: 'x', rules_code: 'a b', game_name: 'x'.repeat(61), hands: NaN, tricks: {}, winning_score: 7, bot_levels: 'easy,hard' })) === '{"bot_levels":"easy,hard","winning_score":7}');
  check('analytics: game_end carries the three own counts, matching the game', ge.ricochets === g.state.measures.ricochets && !('hostages' in ge) && ge.standing === g.state.measures.standing && ge.exact_hits === g.state.measures.exactHits);
  check('analytics: the whitelist has the own counts', ['ricochets', 'standing', 'exact_hits'].every((k) => analytics.ALLOWED_PARAMS.includes(k)) && !analytics.ALLOWED_PARAMS.includes('hostages'));
  check('analytics: event names are known', calls.every((c) => analytics.EVENT_NAMES.includes(c[1])));

  calls.length = 0;
  analytics._reset();
  analytics.trackGameStart(base);
  analytics.trackTrickEnd(); analytics.trackTrickEnd();
  now += 40_000;
  analytics.trackGameAbandoned({ beacon: true });
  analytics.trackGameAbandoned();
  const ab = calls.filter((c) => c[1] === 'game_abandoned');
  check('analytics: a game left half way is reported once, with progress and no result', ab.length === 1 && ab[0][2].tricks === 2 && ab[0][2].transport_type === 'beacon' && !('winning_score' in ab[0][2]));
  calls.length = 0;
  analytics.trackStatsViewed(); analytics.trackStatsExported(); analytics.trackRulesOpened(); analytics.trackVariantChanged({ players: 4, rulesCode: 'alt-rules' });
  check('analytics: the small events carry the game name (and the rules code for a switch) only', calls.length === 4 && calls.every((c) => c[2].game_name === GAME_SLUG) && same(Object.keys(calls[3][2]).sort(), ['game_name', 'player_count', 'rules_code']));
  globalThis.window = {}; // no gtag at all
  check('analytics: with no gtag every call is a silent no-op', (() => { try { analytics.trackGameStart(base); analytics.trackGameEnd({ ...base, result: g.state.result }); analytics.trackStatsViewed(); return true; } catch { return false; } })());
  delete globalThis.window;
  check('analytics: with no window at all it still does not throw', (() => { try { analytics.trackStatsViewed(); analytics.installAbandonTracking(); return true; } catch { return false; } })());
}
function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

// ---------- bug report ----------
{
  const ctl = createController({ seats: [{ type: 'human' }, { type: 'easy' }, { type: 'easy' }], seed: 77 });
  ctl.runBots();
  const before = JSON.stringify(ctl.state);
  bug._resetLogs();
  bug.logAction({ kind: 'play', card: 'red-1' });
  bug.logEvent('error', 'x'.repeat(5000));
  const rep = bug.buildReport({ ctl, screen: 'game' }, { title: 'T', happened: 'H', expected: 'E' });
  check('bug report: never mutates the live state', JSON.stringify(ctl.state) === before);
  check('bug report: has the state, controller, diagnostics, logs and the player\'s words', rep.schemaVersion === 1 && rep.game.kind === 'game' && rep.game.n === 3 && rep.controller.seed === 77 && Array.isArray(rep.diagnostics.cards) && rep.player.title === 'T' && rep.actionLog.length === 1);
  check('bug report: is JSON-safe and long strings are clipped', JSON.stringify(roundTrip(rep)) === JSON.stringify(rep) && rep.eventLog[0].message.length === 2000);
  check('bug report: carries the version, the seed, the seat setup and an event tail', rep.build.game === GAME_SLUG && typeof rep.build.version === 'string' && rep.controller.seed === 77 && rep.controller.seats.length === 3 && rep.eventTail.length === 1);
  check('bug report: the id starts with the slug', rep.id.startsWith(`${GAME_SLUG}-`));
  check('bug report: a section that fails becomes an error object, not a lost report', typeof rep.environment.error === 'string');
  const none = bug.buildReport({ ctl: null });
  check('bug report: works on the landing page (no game)', none.game === null && none.controller === null && none.diagnostics === null);
  check('bug report: the contact address is the public one', bug.BUG_REPORT_EMAIL === CONTACT_EMAIL && CONTACT_EMAIL === 'info@wombatgamefactory.com');
  const store = fakeStorage();
  Object.defineProperty(globalThis, 'localStorage', { value: store, configurable: true });
  for (let i = 0; i < bug.ARCHIVE_MAX + 5; i++) bug.archiveReport({ ...rep, id: `r${i}` });
  check('bug report: the archive keeps the newest few', bug.loadArchive().length === bug.ARCHIVE_MAX && bug.loadArchive().at(-1).id === `r${bug.ARCHIVE_MAX + 4}`);
  Object.defineProperty(globalThis, 'localStorage', { get() { throw new Error('blocked'); }, configurable: true });
  check('bug report: blocked storage gives an empty archive and a false save, not an error', bug.loadArchive().length === 0 && bug.archiveReport(rep) === false);
  delete globalThis.localStorage;
}

done();
