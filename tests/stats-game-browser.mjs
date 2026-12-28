// stats-game-browser.mjs - Ned Kelly's own stats checks in the real page: the fields of its stored record (hand breakdown,
// ricochets, Inn cards taken, censures, standing tricks, exact hits), its CSV columns, its pounds on the stats screen, its
// three analytics parameters and the kinds of its bug-report action log. The kit's stats, analytics and bug-report checks
// are tests/kit/stats-browser.mjs, which runs this file when it has finished (tests/game-support.mjs GAME_BROWSER_SUITES).
// It reuses the kit's page helpers (tests/kit/page-kit.mjs) and the stored names in support.STORED_NAMES (literals).
// Needs Playwright (see tests/kit/browser-lib.mjs); prints SKIPPED without it, or exits 1 with --require.
// Run: node tests/stats-game-browser.mjs [--require]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { suite } from './lib.mjs';
import { requireChromium, serveRepo } from './kit/browser-lib.mjs';
import { pageKit } from './kit/page-kit.mjs';
import { STORED_NAMES } from './game-support.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { check, done } = suite('stats-game-browser');

const chromium = await requireChromium('stats-game-browser');
const { base: BASE, close } = await serveRepo(ROOT);
const browser = await chromium.launch();
const pageErrors = [];
const K = pageKit({ browser, base: BASE, problems: [] });
const { setup, finishBots, humanStep, newStats, events, storedGames, tryClick } = K;

async function newPage() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  await ctx.route(/cdn-cookieyes\.com|googletagmanager\.com|google-analytics\.com/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) pageErrors.push(`console: ${m.text()}`); });
  return page;
}

// ---------- two all-bot games: the stored records, the CSV, the pounds, the analytics counts ----------
{
  const page = await newPage();
  await setup(page, { players: 4, types: ['easy', 'easy', 'easy', 'easy'], q: 'seed=31', delay: 0 });
  await finishBots(page);
  await page.click('.end [data-action=new]');
  await page.waitForSelector('#setup-form');
  await setup(page, { players: 3, types: ['easy', 'easy', 'easy'], reload: false });
  await finishBots(page);
  const stored = await storedGames(page, STORED_NAMES.storeKey);
  check('store: two standard records, a hand breakdown per hand and the own counts as whole numbers', stored.length === 2 && stored.every((g) => g.rules_code === 'std' && g.hand_log.length === g.players && Number.isInteger(g.tricks) && Number.isInteger(g.standing) && Number.isInteger(g.ricochets) && Number.isInteger(g.inn_taken) && Number.isInteger(g.censures) && Number.isInteger(g.exact_hits)), JSON.stringify(stored.map((g) => g.players)));
  await page.click('.end [data-action=open-stats]');
  await page.waitForSelector('.dialog .st');
  const codes = await page.$$eval('.st__table tbody th', (ths) => ths.map((t) => t.textContent.trim()));
  check('stats: no by-rules table and no talk of variants, as this game has only the standard rules (kit 2.3.0)', codes.length > 5 && !codes.includes('Standard rules') && !/variants|By rules/i.test(await page.textContent('.dialog .st')), codes.join(' | '));
  const [csvDl] = await Promise.all([page.waitForEvent('download'), page.click('[data-action=export-csv]')]);
  const csv = fs.readFileSync(await csvDl.path(), 'utf8').trim().split('\n');
  const head = csv[0].split(',');
  check('export: csv and json carry the own counts, equal to the store', head.includes('exact_hits') && stored.every((g, i) => csv[i + 1].split(',')[head.indexOf('exact_hits')] === String(g.exact_hits) && csv[i + 1].split(',')[head.indexOf('ricochets')] === String(g.ricochets) && csv[i + 1].split(',')[head.indexOf('inn_cards_taken')] === String(g.inn_taken) && csv[i + 1].split(',')[head.indexOf('censures')] === String(g.censures)));
  const [jsonDl] = await Promise.all([page.waitForEvent('download'), page.click('[data-action=export-json]')]);
  const json = JSON.parse(fs.readFileSync(await jsonDl.path(), 'utf8'));
  check('export: the json records carry exact_hits, equal to the store', json.games.length === 2 && json.games.every((g, i) => g.exact_hits === stored[i].exact_hits));
  const dlg = await page.textContent('.dialog .st');
  check('stats screen: pounds and the own-counts section show in the page', /£/.test(dlg) && /Exact hits/.test(dlg) && /Hits, ricochets and the Royal Commission/.test(dlg));
  await page.keyboard.press('Escape');
  const ge = (await events(page)).filter((c) => c[1] === 'game_end').map((c) => c[2]);
  check('analytics: game_end carries ricochets, standing and exact_hits, equal to the store', ge.length === 2 && ge.every((g, i) => g.ricochets === stored[i].ricochets && g.standing === stored[i].standing && g.exact_hits === stored[i].exact_hits), JSON.stringify(ge));
  check('analytics: game_end has the trick count of the record', ge[0].tricks === stored[0].tricks && ge[1].tricks === stored[1].tricks);
  await page.close();
}

// ---------- a human game: the action log's kinds ----------
{
  const page = await newPage();
  await setup(page, { players: 4, types: ['human', 'easy', 'easy', 'easy'], q: 'seed=41', delay: 0 });
  const s = newStats();
  for (let guard = 0; guard < 900 && s.plays < 5; guard++) await humanStep(page, s);
  await page.keyboard.press('Control+Shift+B');
  await page.waitForSelector('#bug-form');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#bug-form button[type=submit]')]);
  const rep = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
  check('bug: the report holds the game players and seats, 4 of each', rep.game && rep.game.n === 4 && rep.controller.seats.length === 4, JSON.stringify([rep.game && rep.game.n, rep.controller && rep.controller.seats.length]));
  check('bug: the action log has leads, plays and resolved tricks', rep.actionLog.some((a) => a.kind === 'lead' || a.kind === 'play') && rep.actionLog.some((a) => a.kind === 'resolved') && rep.actionLog.some((a) => a.kind === 'line'), JSON.stringify([...new Set(rep.actionLog.map((a) => a.kind))]));
  await tryClick(page.locator('.bug .btn--primary'));
  await page.close();
}

check('no uncaught page errors', pageErrors.length === 0, pageErrors.join(' | '));
await browser.close();
close();
done();
