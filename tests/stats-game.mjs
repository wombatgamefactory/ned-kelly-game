// stats-game.mjs - what is Ned Kelly's own in the stats, analytics and bug report: its record fields (ricochets, Inn
// cards taken, censures, standing tricks, exact hits), its CSV cells, its summary sums, its own section of the stats
// screen (money in pounds), its extra analytics parameters, its bug-report action entries, and the stored names the
// live game has used since it went up. The store, the recorder frame, the CSV and JSON frames, the common tables, the
// whitelist and the report frame are the kit's: tests/kit/stats-node.mjs.
// Semantics: PERMANENTLY GREEN. Exit 1 on any failure. Run: node tests/stats-game.mjs

import { suite, roundTrip, same } from './lib.mjs';
import { game } from '../src/kit/adapter.js';
import { createController } from '../src/kit/controller.js';
import { createStatsStore, createRecorder, toCsv, toJson, csvColumnNames, gameToRow, summarise, exportFilename, storeKey } from '../src/kit/stats-store.js';
import { statsHtml } from '../src/kit/stats-view.js';
import * as analytics from '../src/kit/analytics.js';
import { logActionEvent, _resetLogs, buildReport, archiveKey, BUG_REPORT_EMAIL } from '../src/kit/bug-report.js';
import { handRecord } from '../src/game/stats.js';
import { GAME_SLUG } from '../src/game-config.js';

const { check, done } = suite('stats-game');
const { stats, bugReport, names } = game();
const BAD = /undefined|NaN|\[object/;

const memory = () => {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => { map.set(k, v); }, removeItem: (k) => { map.delete(k); } };
};

/** A finished game played by bots (a 'human' stands in as Easy, with a typed name), recorded the way the page records it. */
function finished(seed, seatTypes) {
  const ctl = createController({ seats: seatTypes.map((t) => ({ type: t === 'human' ? 'easy' : t, name: t === 'human' ? 'Mia' : '' })), seed });
  const events = [...ctl.startEvents];
  ctl.subscribe(() => events.push(...ctl.lastEvents));
  ctl.runBots();
  const seats = seatTypes.map((t) => ({ type: t, name: t === 'human' ? 'Mia' : '' }));
  const rec = createRecorder(createStatsStore(memory)).gameEnd({ state: ctl.state, seats, seed });
  return { ctl, state: ctl.state, seats, seed, rec, events };
}

// ---------- the stored names: literals, as the live game has always used them ----------
{
  check('stored names: the five names are the live game\'s, character for character', same(names, {
    storeKey: 'ned-kelly-stats-v1', archiveKey: 'ned-kelly-bugreports-v1', exportPrefix: 'ned-kelly', reportIdPrefix: 'ned-kelly', analyticsName: 'ned-kelly',
  }) && GAME_SLUG === 'ned-kelly');
  check('stored names: the stats key, the archive key and the export file names carry them', storeKey() === 'ned-kelly-stats-v1' && archiveKey() === 'ned-kelly-bugreports-v1'
    && /^ned-kelly-stats-\d{4}-\d{2}-\d{2}\.csv$/.test(exportFilename('csv')) && exportFilename('json', new Date(2026, 10, 4)) === 'ned-kelly-stats-2026-11-04.json'
    && JSON.parse(toJson({ v: 1, games: [] })).game === 'ned-kelly');
  check('stored names: the bug report id starts with the slug, and the contact address is the public one', buildReport({ ctl: null }).id.startsWith('ned-kelly-') && BUG_REPORT_EMAIL === 'info@wombatgamefactory.com');
}

// ---------- the record's own fields ----------
const g4 = finished(5, ['human', 'easy', 'medium', 'hard']);
{
  const r = g4.rec;
  check('record: one score list and one breakdown per hand', r.hands === 4 && r.hand_scores.length === 4 && r.hand_log.length === 4 && r.hand_scores.every((h) => h.length === 4));
  check('record: winners, totals and margin are kept', r.winners.length >= 1 && r.totals.length === 4 && r.margin >= 0 && r.winning_score === Math.max(...r.totals));
  check('record: one hand breakdown per hand, each with a figure per seat', r.hand_log.every((h) => h.rewards.length === 4 && h.inn_held.length === 4 && h.ricochets.length === 4 && h.censured.length === 4 && h.scores.length === 4) && handRecord(g4.state.handLog[0]).scores.length === 4);
  check('record: the hand breakdown is a pure function of the log entry', same(handRecord(g4.state.handLog[0]), r.hand_log[0]));
  check('record: the ranking keeps each seat\'s censures (the tiebreak), and they add up to the game\'s', r.ranking.every((x) => Number.isInteger(x.censures)) && r.ranking.reduce((a, x) => a + x.censures, 0) === r.censures);
  check('record: is plain JSON', same(roundTrip(r), r));
}
{
  const rec = createRecorder(createStatsStore(memory));
  const rs = [];
  const mixes = [['easy', 'easy', 'easy'], ['easy', 'medium', 'hard', 'easy'], ['medium', 'medium'], ['easy', 'easy', 'easy', 'easy', 'easy'], ['hard', 'easy', 'medium']];
  mixes.forEach((m, i) => { const g = finished(100 + i, m); rs.push(rec.gameEnd({ state: g.state, seats: g.seats, seed: 100 + i })); });
  for (let i = 0; i < 20; i++) { const g = finished(300 + i, ['easy', 'easy', 'easy', 'easy']); rs.push(rec.gameEnd({ state: g.state, seats: g.seats, seed: 300 + i })); }
  check('own counts: every record carries ricochets, Inn cards taken, censures, standing and exact_hits as whole numbers', rs.every((r) => [r.ricochets, r.inn_taken, r.censures, r.standing, r.exact_hits].every((x) => Number.isInteger(x) && x >= 0)));
  check('own counts: the per-hand record has exact_hits by seat', rs.every((r) => r.hand_log.every((h) => h.exact_hits.length === r.players)));
  check('own counts: per-hand exact hits add up to the game total', rs.every((r) => r.hand_log.reduce((a, h) => a + h.exact_hits.reduce((x, y) => x + y, 0), 0) === r.exact_hits));
  check('own counts: ricochets equal the per-hand ricochets, censures the per-hand censured seats, and the Inn cards held never exceed those taken',
    rs.every((r) => r.hand_log.reduce((a, h) => a + h.ricochets.reduce((x, y) => x + y, 0), 0) === r.ricochets && r.hand_log.reduce((a, h) => a + h.censured.reduce((x, y) => x + y, 0), 0) === r.censures && r.hand_log.reduce((a, h) => a + h.inn_held.reduce((x, y) => x + y, 0), 0) === r.inn_taken));
  check('own counts: the ranking carries each seat\'s censures, and they add up to the game\'s', rs.every((r) => r.ranking.reduce((a, x) => a + x.censures, 0) === r.censures));
  const spread = (k) => new Set(rs.map((r) => r[k])).size;
  check('own counts: each new GA parameter varies between games', spread('ricochets') >= 3 && spread('standing') >= 3 && spread('exact_hits') >= 3, `ricochets ${spread('ricochets')}, standing ${spread('standing')}, exact_hits ${spread('exact_hits')} distinct values over ${rs.length} games`);

  // ---------- the CSV cells ----------
  const header = csvColumnNames();
  check('csv: the game\'s columns sit between the seat columns and duration_seconds', header.indexOf('hands') === header.indexOf('seat5_name') + 1 && header.at(-1) === 'duration_seconds'
    && same(header.slice(header.indexOf('hands'), -1), ['hands', 'hand_scores', 'totals', 'ranks', 'winner_seats', 'shared_win', 'tiebreak_used', 'tied_on_total', 'winning_score', 'margin', 'tricks', 'standing_tricks', 'ricochets', 'inn_cards_taken', 'censures', 'exact_hits', 'hand_unclaimed']));
  const csv = toCsv(rs.slice(0, 2)).trim().split('\n');
  const col = (name) => csv[0].split(',').indexOf(name);
  check('csv: the own-count columns match the record, and there is no hostage column', col('exact_hits') > 0 && csv[1].split(',')[col('exact_hits')] === String(rs[0].exact_hits) && csv[1].split(',')[col('ricochets')] === String(rs[0].ricochets)
    && csv[1].split(',')[col('inn_cards_taken')] === String(rs[0].inn_taken) && csv[1].split(',')[col('censures')] === String(rs[0].censures) && csv[1].split(',')[col('standing_tricks')] === String(rs[0].standing) && col('hostage_hits') === -1);
  check('csv: the unclaimed Ned cards are one figure per hand, joined by a space', (() => { const cells = gameToRow(rs[0]); return cells[header.indexOf('hand_unclaimed')] === rs[0].hand_log.map((h) => h.unclaimed).join(' '); })());

  // ---------- the summary sums and the game's own section ----------
  const sum = summarise(rs);
  const all = (k) => rs.reduce((a, r) => a + r[k], 0);
  check('summary: totals of the own counts', sum.all.sums.ricochets === all('ricochets') && sum.all.sums.innTaken === all('inn_taken') && sum.all.sums.censures === all('censures') && sum.all.sums.exactHits === all('exact_hits') && sum.all.sums.standing === all('standing') && sum.all.sums.tricks === all('tricks'));
  const money = rs.reduce((a, r) => a + r.totals.reduce((x, y) => x + y, 0), 0) / rs.reduce((a, r) => a + r.players, 0);
  check('summary: average pounds per seat per game, and per seat kind', Math.abs(sum.all.totalSum / sum.all.seatGames - money) < 1e-9 && sum.byKind.easy.totalSum !== undefined);
  const old = { ...rs[0] }; delete old.exact_hits; old.hand_log = old.hand_log.map((h) => { const c = { ...h }; delete c.exact_hits; return c; });
  check('summary: a record saved before exact_hits existed still counts, as zero', summarise([old]).all.sums.exactHits === 0 && !BAD.test(statsHtml({ games: [old] })));
  const html = statsHtml({ games: rs });
  check('stats screen: pounds, per-game averages and the own-counts section', /£/.test(html) && /Avg £ a game/.test(html) && /Hits, ricochets and the Royal Commission/.test(html) && /Inn cards taken/.test(html) && /Censures/.test(html) && /Exact hits/.test(html) && !/ostage/.test(html) && !BAD.test(html));
  check('stats screen: the game\'s own section follows "Scores by player count" and the tiebreak sentence is the game\'s', html.indexOf(`<h3>${stats.section.title}</h3>`) > html.indexOf('<h3>Scores by player count</h3>')
    && html.indexOf(`<h3>${stats.section.title}</h3>`) < html.indexOf('<h3>Ties and the tiebreak</h3>') && html.includes(stats.tiebreak.rule));
  check('stats screen: the section reads the sums (hands, tricks, exact hits, standing and ricochet shares)', html.includes(`Over ${sum.all.deals} hands and ${sum.all.sums.tricks} tricks: ${sum.all.sums.exactHits} exact hits (on the line)`));
}

// ---------- the extra analytics parameters ----------
{
  const calls = [];
  globalThis.window = { gtag: (...a) => calls.push(a), addEventListener() {} };
  try {
    analytics._reset();
    const info = { seed: 5, players: 4, seats: g4.seats, rulesCode: g4.state.rulesCode, state: g4.state };
    analytics.trackGameStart(info);
    analytics.trackGameEnd({ ...info, result: g4.state.result });
    const end = calls.find((c) => c[1] === 'game_end');
    const ge = end && end[2];
    const m = g4.state.measures;
    check('analytics: game_end carries the three own counts, matching the game', !!ge && ge.ricochets === m.ricochets && ge.standing === m.standing && ge.exact_hits === m.exactHits && !('hostages' in ge), JSON.stringify(ge));
    check('analytics: the whitelist has the own counts', ['ricochets', 'standing', 'exact_hits'].every((k) => analytics.allowedParams().includes(k)) && !analytics.allowedParams().includes('hostages') && same(game().analytics.params, ['ricochets', 'standing', 'exact_hits']));
    check('analytics: the game_name is the live game\'s, and every parameter sent is on the whitelist', !!ge && ge.game_name === 'ned-kelly' && calls.every((c) => Object.keys(c[2]).every((k) => analytics.allowedParams().includes(k))));
  } finally {
    delete globalThis.window;
    analytics._reset();
  }
}

// ---------- the bug report's action entries ----------
{
  const seatType = (s) => (g4.ctl.seats[s] ? g4.ctl.seats[s].type : null);
  const kinds = { 'lead-played': 'lead', 'card-played': 'play', 'ned-revealed': 'line', 'trick-resolved': 'resolved', 'inn-stays': 'inn-stays', 'royal-commission': 'commission', 'hand-end': 'hand-end' };
  const entries = g4.events.map((ev) => ({ ev, entry: bugReport.actionEntry(ev, seatType) }));
  check('bug report: a lead, a play, the line, the resolved trick, an Inn card staying, the Commission and a hand end are logged under their own kinds',
    Object.entries(kinds).every(([type, kind]) => entries.some((e) => e.ev.type === type && e.entry && e.entry.kind === kind)));
  check('bug report: other events map to null', entries.filter((e) => !(e.ev.type in kinds)).every((e) => e.entry === null));
  check('bug report: an entry is plain JSON with the seat\'s type, never a name', entries.filter((e) => e.entry).every((e) => same(roundTrip(e.entry), e.entry) && !('name' in e.entry)));
  check('bug report: a played card carries its seat\'s type and whether the engine played it', entries.filter((e) => e.entry && (e.entry.kind === 'play' || e.entry.kind === 'lead')).every((e) => e.entry.seatType === seatType(e.ev.seat) && typeof e.entry.auto === 'boolean'));
  _resetLogs();
  for (const ev of g4.events) logActionEvent(ev, seatType);
  const rep = buildReport({ ctl: g4.ctl, screen: 'game' }, {});
  const ctl3 = createController({ seats: [{ type: 'human' }, { type: 'easy' }, { type: 'easy' }], seed: 77 });
  ctl3.runBots();
  const rep3 = buildReport({ ctl: ctl3, screen: 'game' }, {});
  check('bug report: the controller section holds the 3 seats, each with its type and name, and the seed', rep3.controller.seats.length === 3 && rep3.controller.seats.every((x) => typeof x.type === 'string' && typeof x.name === 'string') && rep3.controller.seats[0].type === 'human' && rep3.controller.seats[1].type === 'easy' && rep3.game.n === 3 && rep3.controller.seed === 77);
  check('bug report: the 4-seat report holds the 4 seats', buildReport({ ctl: g4.ctl, screen: 'game' }, {}).controller.seats.length === 4);
  check('bug report: the report\'s action log holds the game\'s entries', rep.actionLog.length > 0 && rep.actionLog.every((a) => typeof a.kind === 'string'));
  _resetLogs();
}

done();
