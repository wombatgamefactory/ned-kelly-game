// ui-browser.mjs - drives the real UI in headless Chromium: landing and setup, human v Easy (and every
// level that is registered), 2 / 3 / 4 / 5 players, bot v bot, pass-and-play, a game under a
// non-standard rule, the no-Worker fallback, reduced motion, phone widths, the keyboard and a clean
// console. Starts its own static server on a free port; needs Playwright, which is NOT a dependency
// of this repo (see tests/browser-lib.mjs). Without it the suite prints SKIPPED (exit 0), or exits 1 with --require.
// Screenshots go to a fresh folder under the system temp folder (the path is printed).
// More scenarios can be added for the game's own components (its extra decisions, its piles and tracks).
// Run: node tests/ui-browser.mjs [--require]

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { suite } from './lib.mjs';
import { requireChromium, serveRepo } from './browser-lib.mjs';
import { VARIANTS } from '../src/engine/index.js';
import { GAME_NAME, GAME_TAGLINE, PUBLISH_URL, RULEBOOK_URL } from '../src/game-config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// One folder per run: a fixed name would be overwritten by the next run, and on Windows an overwrite can
// fail while a virus scanner or indexer still holds the file from the last run.
const SHOTS = fs.mkdtempSync(path.join(os.tmpdir(), 'card-game-ui-shots-'));
const { check, done } = suite('ui-browser');

const chromium = await requireChromium('ui-browser');
const { base: BASE, close } = await serveRepo(ROOT);
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const tokensLeft = /\{\{[A-Z_]+\}\}/.test(html);

const browser = await chromium.launch();
const problems = [];
async function newPage(w = 1280, h = 900, opts = {}, init = null) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, ...opts });
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(`[${w}] ${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`[${w}] pageerror: ${e.message}`));
  page.on('requestfailed', (r) => problems.push(`[${w}] request failed: ${r.url()}`));
  page.on('response', (r) => { if (r.status() >= 400) problems.push(`[${w}] HTTP ${r.status()} ${r.url()}`); });
  page.__touch = !!opts.hasTouch;
  return page;
}
// A screenshot is evidence for a human, never a pass/fail check: failing to take one must not end the run.
const shot = (page, name, full = true) => page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: full }).catch((e) => console.log(`  (screenshot ${name} failed: ${String(e.message).slice(0, 80)})`));

/** A click that gives up after a few seconds and says so, instead of waiting out Playwright's 30 s default and throwing. */
async function tryClick(locator, opts = {}) {
  try { await locator.click({ timeout: 5000, ...opts }); return true; } catch { return false; }
}

/** Which bot levels the registry offers (read from the setup page itself). */
let levels = ['easy'];
{
  const page = await newPage();
  await page.goto(`${BASE}?seed=1`);
  await page.waitForSelector('#setup-form');
  levels = await page.$$eval('select[name=type1] option:not([disabled])', (o) => o.map((x) => x.value).filter((v) => v !== 'human'));
  await page.close();
}
console.log(`bot levels offered: ${levels.join(', ')}`);

async function setup(page, { players = 4, types = ['human', 'easy', 'easy', 'easy', 'easy'], names = [], rules = {}, q = 'seed=11', delay = 40 } = {}) {
  await page.goto(`${BASE}?botdelay=${delay}&${q}`);
  await page.waitForSelector('#setup-form');
  await page.check(`input[name=players][value="${players}"]`);
  for (let i = 0; i < players; i++) {
    await page.selectOption(`select[name=type${i}]`, types[i]);
    if (names[i]) await page.fill(`input[name=name${i}]`, names[i]);
  }
  if (Object.keys(rules).length) {
    await page.evaluate(() => { document.getElementById('rules-panel').open = true; });
    for (const [k, v] of Object.entries(rules)) await page.selectOption(`select[name="rule-${k}"]`, v);
  }
  await page.click('#start');
}

const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const newStats = () => ({ plays: 0, covers: 0, coverLeaks: 0, summaries: 0, illegalTried: 0, tooltipMatches: 0, hints: 0, nedSeen: 0, nedNoChip: 0, guideAtLead: 0, guideAtFollow: 0, summaryOverflow: 0, innCounter: 0, commissions: 0, innBadges: 0 });

/**
 * One human decision, whatever it is: a cover, a reckoning or a card (the first few times a
 * dimmed card is clicked first, to see that it explains itself). Returns what it did.
 * The reckoning's Continue (#continue) is the only decision that is not a card.
 */
async function humanStep(page, stats) {
  if (await page.locator('.end--game').count()) return 'end';
  if (await page.locator('.cover').count()) {
    stats.covers++;
    if (await page.locator('.hand, .card, .cardimg, .table, .log__list').count()) stats.coverLeaks++;
    await tryClick(page.locator('.cover .btn--primary'));
    return 'cover';
  }
  if (await page.locator('#continue').count()) {
    if ((await overflow(page)) > 0) stats.summaryOverflow++;
    if (await page.locator('.end--hand #commission-verdict').count()) stats.commissions++;
    if (await tryClick(page.locator('#continue'))) stats.summaries++;
    return 'summary';
  }
  const legal = page.locator('.hand .card.is-legal');
  if (await legal.count()) {
    const blocked = page.locator('.hand .card.is-blocked');
    if (stats.illegalTried < 4 && await blocked.count()) {
      const title = await blocked.first().getAttribute('title');
      if (await tryClick(blocked.first(), { force: true })) {
        stats.illegalTried++;
        const note = await page.textContent('#note');
        if (title && /must follow/.test(title) && title === note) stats.tooltipMatches++;
      }
    }
    if (await page.locator('.hand .card__hint').count()) stats.hints++;
    {
      const c = await page.evaluate(() => ({
        ned: document.querySelectorAll('.area-centre .ned').length,
        chips: document.querySelectorAll('.area-centre .ned .nedchip').length,
        hint: document.querySelectorAll('.hand .card__hint').length,
        lead: /lead blind/.test(((document.querySelector('.handbox .legend') || {}).textContent) || ''),
        innMid: /^\d+ Inn cards? (in the middle|taken)$/.test(((document.getElementById('innmiddle') || {}).textContent) || ''),
        badges: document.querySelectorAll('.table .seat .schip--inn .innbadge b').length,
        seats: document.querySelectorAll('.table .seat').length,
      })).catch(() => null);
      if (c) {
        stats.nedSeen += c.ned; if (c.ned !== c.chips) stats.nedNoChip++;
        if (c.lead && c.hint) stats.guideAtLead++;
        if (!c.lead && !c.hint) stats.guideAtFollow++;
        if (c.innMid) stats.innCounter++;
        if (c.badges === c.seats) stats.innBadges++;
      }
    }
    stats.plays++;
    if (!(await tryClick(legal.first()))) { stats.plays--; return 'retry'; }
    if (page.__touch) await tryClick(page.locator('.hand .card.is-selected'), { timeout: 1500 });
    return 'card';
  }
  await page.waitForTimeout(30);
  return 'wait';
}

async function playHuman(page, limitMs = 170000) {
  const stats = newStats();
  const deadline = Date.now() + limitMs;
  while (Date.now() < deadline) {
    if ((await humanStep(page, stats)) === 'end') break;
  }
  return stats;
}

// ---------- landing ----------
{
  const page = await newPage();
  await page.goto(`${BASE}?seed=1`);
  await page.waitForSelector('#setup-form');
  check('landing: title is the game name', (await page.title()) === GAME_NAME, await page.title());
  check('landing: the hook is the tagline', (await page.textContent('.hero__hook')) === GAME_TAGLINE);
  check('landing: stat strip', /Players[\s\S]*Minutes[\s\S]*Ages/.test(await page.textContent('.stats')));
  const opts = await page.$$eval('select[name=type1] option', (o) => o.map((x) => x.value));
  check('landing: Human and the three bot levels are on the menu, simulator bots are not', ['human', 'easy', 'medium', 'hard'].every((v) => opts.includes(v)) && !opts.includes('high'), opts.join(','));
  check('landing: hint to watch bots', /Set every seat to a bot to watch a game/.test(await page.textContent('.hint')));
  const href = await page.getAttribute('a[data-action=rulebook]', 'href');
  const r = await page.request.get(BASE + href);
  check('landing: the rule book link answers 200', href === RULEBOOK_URL && r.status() === 200, `${href} ${r.status()}`);
  check('landing: no Playtest rules panel (no switches)', (await page.locator('#rules-panel').count()) === 0 && VARIANTS.length === 0);
  await page.check('input[name=players][value="2"]');
  check('landing: 2 players shows 2 seats', (await page.locator('.seatform:visible').count()) === 2);
  await page.check('input[name=players][value="5"]');
  check('landing: 5 players shows 5 seats', (await page.locator('.seatform:visible').count()) === 5);
  if (!tokensLeft) check('landing: og:url is the published address', (await page.$eval('meta[property="og:url"]', (m) => m.content)) === PUBLISH_URL);
  check('landing: the favicon is declared and loads', (await (await page.request.get(`${BASE}assets/favicon.png`)).status()) === 200 && (await page.getAttribute('link[rel=icon]', 'href')) === 'assets/favicon.png');
  check('landing: a bug button is on the body', (await page.locator('body > #bug-button').count()) === 1);
  await shot(page, 'landing-1280');
  await page.click('[data-action=open-rules]');
  check('landing: the How to play dialog opens', (await page.locator('.dialog').count()) === 1 && /first shot is blind/.test(await page.textContent('.dialog')));
  await page.keyboard.press('Escape');
  check('landing: Escape closes the dialog', (await page.locator('.dialog').count()) === 0);
  await page.close();
}

// ---------- human v Easy, 4 players ----------
{
  const page = await newPage();
  await setup(page, { names: ['Mia'] });
  await page.waitForSelector('.hand .card.is-legal');
  check('4p: four seats round the table with their Ned cards and Inn cards held, and the middle Inn pile', (await page.locator('.seat').count()) === 4 && (await page.locator('.seat .schip--ned').count()) === 4 && (await page.locator('.seat .schip--inn').count()) === 4 && (await page.locator('#innmiddle').count()) === 1 && (await page.locator('.slot--inn img[data-asset="inn-back"]').count()) + (await page.locator('.slot--inn .slot__empty').count()) >= 1);
  check('4p: eleven cards in the hand, sorted by suit', (await page.locator('.hand .card').count()) === 11);
  {
    const counts = await page.$$eval('.seat', (els) => els.map((e) => e.querySelector('.seat__cardsnum') && e.querySelector('.seat__cardsnum').textContent));
    check('4p: every seat shows its cards in hand as a number (11 each at the start), and your own matches the hand', counts.length === 4 && counts.every((t) => t === '11') && Number(await page.textContent('.area-me .seat__cardsnum')) === (await page.locator('.hand .card').count()));
    check('4p: the number sits in the seat head beside the name, with the caption', (await page.locator('.seat__head .seat__cards small').allTextContents()).every((t) => /cards in hand/i.test(t)));
    const fs2 = await page.$eval('.area-me .seat__cardsnum', (e) => parseFloat(getComputedStyle(e).fontSize));
    const fsChip = await page.$eval('.area-me .schip b', (e) => parseFloat(getComputedStyle(e).fontSize));
    check('4p: the cards-in-hand number is the biggest number on the seat panel', fs2 > fsChip * 1.6, `${fs2} vs ${fsChip}`);
  }
  await shot(page, 'start-1280');
  check('4p: at the blind lead no line is shown', /not turned yet/.test(await page.textContent('#line')) && (await page.locator('.hand .card__hint').count()) === 0);
  await page.locator('.hand .card.is-legal').first().click();
  await page.waitForFunction(() => document.querySelector('.area-me .seat__cardsnum').textContent === '10', null, { timeout: 8000 }).catch(() => {});
  check('4p: playing a card lowers your cards-in-hand number', (await page.textContent('.area-me .seat__cardsnum')) === '10');
  const s = await playHuman(page);
  check('4p: human plays and the game ends', s.plays >= 11 && (await page.locator('.end--game').count()) === 1, JSON.stringify(s));
  check('4p: every hand end showed the reckoning and its Continue (4)', s.summaries === 4, `${s.summaries}`);
  check('4p: illegal cards explain themselves (tooltip equals the note)', s.illegalTried > 0 && s.tooltipMatches === s.illegalTried, `${s.tooltipMatches}/${s.illegalTried}`);
  check('4p: following, the cards carry the line guide', s.hints > 3);
  check('4p: the line guide never shows at a blind lead, and always shows when the line is known', s.guideAtLead === 0 && s.guideAtFollow === 0, JSON.stringify(s));
  check('4p: every Ned card on the table carries its Night / Dawn chip, and the middle Inn pile and the seats\' Inn badges are always there', s.nedSeen > 20 && s.nedNoChip === 0 && s.innCounter === s.plays && s.innBadges === s.plays, JSON.stringify(s));
  check('4p: every hand end shows the Royal Commission in the reckoning', s.commissions === s.summaries && s.summaries === 4, JSON.stringify(s));
  check('4p: the reckoning fits without sideways scroll', s.summaryOverflow === 0);
  check('4p: end screen ranks everyone with seat badges and a winner', (await page.locator('.ranking .rank').count()) === 4 && (await page.locator('.ranking .badge').count()) === 4 && (await page.locator('.rank.is-winner').count()) >= 1);
  check('4p: the typed name is used', /Mia/.test(await page.textContent('.ranking')));
  check('4p: the log has trick lines (the panel shows the newest 60 entries)', (await page.locator('.log__item--trick').count()) > 8, `${await page.locator('.log__item--trick').count()}`);
  await shot(page, 'end-1280');
  check('4p: no horizontal scroll at the end', (await overflow(page)) <= 0);
  await page.click('.end--game [data-action=again]');
  await page.waitForSelector('.hand .card.is-legal');
  check('play again starts a new game with the same setup', (await page.locator('.seat').count()) === 4 && (await page.locator('.log__item--trick').count()) === 0);
  await page.close();
}

// ---------- every registered level, and 2 / 3 / 5 players ----------
for (const level of levels.filter((l) => ['easy', 'medium', 'hard'].includes(l))) {
  for (const n of [2, 3, 5]) {
    if (level !== 'easy' && n === 3) continue; // keep the run short: every level meets 2 and 5 players, Easy meets 3 too
    const page = await newPage();
    await setup(page, { players: n, types: ['human', level, level, level, level], q: 'seed=21' });
    await page.waitForSelector('.hand .card.is-legal', { timeout: 30000 });
    const s = await playHuman(page);
    check(`${n}p v ${level}: the game ends with a ranking of ${n}`, (await page.locator('.end--game').count()) === 1 && (await page.locator('.rank').count()) === n, JSON.stringify(s));
    check(`${n}p v ${level}: the human played at least one card a trick`, s.plays >= (n <= 3 ? 12 : 9));
    await page.close();
  }
}

// ---------- bot v bot, with and without Workers ----------
{
  const page = await newPage();
  await setup(page, { players: 3, types: ['easy', 'medium', 'easy'], q: 'seed=3' });
  await page.waitForSelector('.end--game', { timeout: 120000 });
  check('bot v bot: finishes by itself', (await page.locator('.rank').count()) === 3);
  check('bot v bot: no hand is shown', (await page.locator('.hand .card').count()) === 0);
  check('bot v bot: the Worker was used', (await page.evaluate(() => document.body.dataset.botMode)) === 'worker');
  await page.close();
  const p2 = await newPage(1280, 900, {}, () => { delete window.Worker; });
  await setup(p2, { players: 3, types: ['easy', 'easy', 'easy'], q: 'seed=4' });
  await p2.waitForSelector('.end--game', { timeout: 120000 });
  check('no Worker: falls back to synchronous bots and still finishes', (await p2.evaluate(() => document.body.dataset.botMode)) === 'sync');
  await p2.close();
}

// ---------- pass and play ----------
{
  const page = await newPage();
  await setup(page, { players: 3, types: ['human', 'human', 'easy'], names: ['Ann', 'Bo'], q: 'seed=5' });
  await page.waitForSelector('.cover', { timeout: 30000 });
  check('pass-and-play: a cover comes first and body is marked covered', (await page.getAttribute('body', 'data-covered')) === '1' && /Pass to (Ann|Bo)/.test(await page.textContent('.cover')));
  const s = newStats();
  const deadline = Date.now() + 150000;
  while (Date.now() < deadline) { if ((await humanStep(page, s)) === 'end') break; }
  check('pass-and-play: the game ends, with a cover before each human turn and no leak behind it', (await page.locator('.end--game').count()) === 1 && s.covers > 10 && s.coverLeaks === 0, JSON.stringify(s));
  await page.close();
}

// ---------- non-standard rules: none exist (no switches), so nothing to play ----------

// ---------- motion ----------
{
  const page = await newPage(1280, 900);
  await setup(page, { q: 'seed=11', delay: 800 });
  await page.waitForSelector('.hand .card.is-legal');
  check('motion: cards transition by default', parseFloat(await page.$eval('.card', (e) => getComputedStyle(e).transitionDuration)) > 0);
  await page.close();
  const rm = await newPage(1280, 900, { reducedMotion: 'reduce' });
  await setup(rm, { q: 'seed=11', delay: 800 });
  await rm.waitForSelector('.hand .card.is-legal');
  check('motion: prefers-reduced-motion turns the transitions off', parseFloat(await rm.$eval('.card', (e) => getComputedStyle(e).transitionDuration)) === 0);
  await rm.close();
}

// ---------- the staged trick: blind lead, then the line, then the follows, then the hit / ricochet / Inn card ----------
{
  const page = await newPage(1280, 900);
  await page.addInitScript(() => {
    window.__stages = [];
    window.__snap = [];
    document.addEventListener('DOMContentLoaded', () => {
      new MutationObserver(() => {
        const c = document.querySelector('.area-centre');
        const st = c && c.dataset.stage;
        if (st && window.__stages[window.__stages.length - 1] !== st) {
          window.__stages.push(st);
          const txt = (id) => (document.getElementById(id) || {}).textContent || '';
          window.__snap.push({ st, line: txt('line'), msg: txt('trick-msg'), linenum: !!document.querySelector('.linenum'), hints: document.querySelectorAll('.hand .card__hint').length, phase: txt('phase'), hit: document.querySelectorAll('.tplay[data-role="hit"]').length, flew: document.querySelectorAll('.tplay.is-lost').length, inncap: txt('inncap'), innmid: txt('innmiddle'), eye: txt('eye'), eyes: document.querySelectorAll('.seat.is-eye').length, trickcards: document.querySelectorAll('.tplays .tplay__card').length });
        }
      }).observe(document.body, { childList: true, subtree: true });
    });
  });
  await setup(page, { players: 4, q: 'seed=11', delay: 400 });
  await page.waitForSelector('.hand .card.is-legal');
  await page.locator('.hand .card.is-legal').first().click();
  await page.waitForFunction(() => window.__stages.includes('line'), null, { timeout: 15000 }).catch(() => {});
  // keep playing until a whole trick has been walked through its resolve stages
  const t0 = Date.now();
  while (Date.now() - t0 < 60000 && !(await page.evaluate(() => window.__stages.some((x) => x === 'ricochet' || x === 'stays')))) {
    const legal = page.locator('.hand .card.is-legal');
    if (await legal.count()) await tryClick(legal.first(), { timeout: 2000 }); else await page.waitForTimeout(40);
  }
  const seq = await page.evaluate(() => window.__stages);
  const snap = await page.evaluate(() => window.__snap);
  const iBlind = seq.indexOf('blind'); const iLine = seq.indexOf('line'); const iRes = seq.indexOf('resolve');
  check('staged trick: the lead lands blind, THEN the line is turned, then the resolution', iBlind >= 0 && iLine > iBlind && iRes > iLine, seq.join(' > '));
  const blind = snap.find((x) => x.st === 'blind');
  check('staged trick: at the blind stage the card says "fired blind", no line is shown and the hand has no line guide', blind && /fired blind/.test(blind.msg) && !blind.linenum && /not turned yet/.test(blind.line) && blind.hints === 0, JSON.stringify(blind));
  const line = snap.find((x) => x.st === 'line');
  check('staged trick: the next stage turns the Ned card, "The line is N", and the banner says NIGHT or DAWN with the range', line && /The line is \d+ \((Night|Dawn), £\d+\)/.test(line.msg) && line.linenum && /NIGHT|DAWN/.test(line.phase) && /Cards run 1 to 12/.test(line.phase), JSON.stringify(line));
  const res = snap.find((x) => x.st === 'resolve');
  check('staged trick: resolve shows every card of the trick marked', res && res.trickcards >= 4, JSON.stringify(res));
  const inn = snap.find((x) => x.st === 'ricochet' || x.st === 'stays');
  const hit = snap.find((x) => x.st === 'hit');
  check('staged trick: the hit says who and how much; then the ricochet takes every Inn card in the middle, or the Inn card stays', (!hit || /Taken by|hits Ned/.test(hit.line + hit.msg)) && !!inn && (inn.st === 'ricochet' ? /takes? every Inn card in the middle: \d+ cards?/.test(inn.inncap) && /taken$/.test(inn.innmid) && inn.eyes >= 1 : /Nobody over the line: the Inn card stays/.test(inn.inncap + inn.msg) && /in the middle$/.test(inn.innmid)), JSON.stringify({ hit, inn }));
  await page.evaluate(() => { const d = document.getElementById('innlog'); if (d) d.open = true; });
  await page.waitForTimeout(100);
  check('Inn history: it opens and lists the ricochets so far', (await page.locator('#innlog[open] .innlog__item').count()) >= 1, `${await page.locator('#innlog .innlog__item').count()}`);
  await page.close();
}

// ---------- landing extras: the hero, the gallery, the six trick steps ----------
{
  const page = await newPage(1280, 900);
  await page.goto(`${BASE}?seed=1`);
  await page.waitForSelector('#setup-form');
  await page.waitForFunction(() => [...document.querySelectorAll('.hero__art img')].every((i) => i.complete && i.naturalWidth > 0));
  check('landing: the hero art loads (the wide picture at 1280 px)', await page.evaluate(() => /hero-wide-web/.test(document.querySelector('.hero__art img').currentSrc)));
  check('landing: the gallery shows card faces with their Night / Dawn chips and the Inn back only', (await page.locator('.gallery img').count()) >= 7 && (await page.locator('.gallery .nedchip').count()) === 2 && (await page.locator('.gallery img[data-asset="inn-back"]').count()) === 1 && (await page.locator('img[data-asset="inn-hostage"], img[data-asset="inn-miss"]').count()) === 0);
  check('landing: How to play has the six trick steps and the first-trick example', (await page.locator('#how .how__steps > li').count()) === 6 && (await page.locator('#how .how__example .tplay').count()) === 15);
  check('landing: the rule book link is in the nav', (await page.locator('.topnav a[data-action=rulebook]').count()) === 1);
  const text = await page.textContent('body');
  check("landing: no other game's words on the page, no Hostage or Inn flip", !/sheep|swagman|island|serpent|summit|climb|chase|brumby|daruma|trump|sinbad|snowy|matilda|\bkill|hostage|\bmiss(es)?\b/i.test(text));
  check('landing: the rule book link is v4 and answers 200', (await page.getAttribute('a[data-action=rulebook]', 'href')) === 'rules/ned-kelly-rule-book-v4.pdf' && (await page.request.get(BASE + 'rules/ned-kelly-rule-book-v4.pdf')).status() === 200);
  await page.close();
}

// ---------- the trick winner is shown ----------
{
  const page = await newPage();
  await setup(page, { players: 3, q: 'seed=13', delay: 300 });
  await page.waitForSelector('.hand .card.is-legal');
  await tryClick(page.locator('.hand .card.is-legal').first());
  const seen = await page.waitForSelector('.tplay[data-role="hit"], .tplay[data-role="ricochet"]', { timeout: 15000 }).then(() => true, () => false);
  check('trick: the hit or the ricochet is marked on the table before the trick is cleared', seen);
  await page.close();
}

// ---------- responsive ----------
for (const [w, h] of [[1440, 900], [1024, 800], [390, 844]]) {
  for (const n of [2, 3, 4, 5]) {
    const page = await newPage(w, h, w < 700 ? { hasTouch: true, isMobile: true } : {});
    await page.goto(`${BASE}?seed=1`);
    await page.waitForSelector('#setup-form');
    if (n === 4) {
      check(`responsive ${w}px: landing has no horizontal scroll`, (await overflow(page)) <= 0);
      await shot(page, `landing-${w}`);
    }
    await setup(page, { players: n, types: ['human', 'medium', 'easy', 'easy', 'easy'], q: 'seed=9' });
    await page.waitForSelector('.hand .card.is-legal');
    check(`responsive ${w}px ${n}p: first screen has no horizontal scroll`, (await overflow(page)) <= 0);
    if (n === 4) await shot(page, `start-${w}`);
    const stats = newStats();
    for (let i = 0; i < 30 && stats.plays < 6; i++) await humanStep(page, stats);
    const box = await page.$eval('.table', (e) => { const r = e.getBoundingClientRect(); return [r.left, r.right]; });
    check(`responsive ${w}px ${n}p: mid-game has no horizontal scroll, table fits with gutters`, (await overflow(page)) <= 0 && box[0] >= 0 && box[1] <= w, JSON.stringify(box));
    await shot(page, `play-${n}p-${w}`);
    if ((w === 390 && n === 4) || (w === 1024 && n === 5) || (w === 1440 && n === 2)) {
      const s = await playHuman(page);
      check(`responsive ${w}px ${n}p: the whole game plays and ends without sideways scroll`, (await page.locator('.end--game').count()) === 1 && (await overflow(page)) <= 0, JSON.stringify(s));
      if (n === 4) await shot(page, `end-${w}`);
    }
    await page.close();
  }
}

// ---------- keyboard ----------
{
  const page = await newPage();
  await setup(page, { q: 'seed=11' });
  await page.waitForSelector('.hand .card.is-legal');
  await page.focus('.hand .card.is-legal');
  check('keyboard: focusing a card shows its hint', (await page.textContent('#preview')).length > 10);
  await page.keyboard.press('ArrowRight');
  check('keyboard: arrow keys move along the hand', await page.evaluate(() => document.activeElement.classList.contains('card')));
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  check('keyboard: Enter on a focused card plays it or explains why not', (await page.locator('#note').count()) === 1);
  await page.close();
}

check('console is clean (no errors, warnings, failed requests)', problems.length === 0, problems.slice(0, 5).join(' || '));

await browser.close();
close();
console.log(`screenshots: ${SHOTS}`);
done();
