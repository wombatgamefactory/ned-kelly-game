// ui-game-browser.mjs - Ned Kelly's own browser checks: the parts of the screen that are the game's (its table, its seats
// with their Ned cards and Inn cards, the line guide in the hand, the Royal Commission in the reckoning, the staged trick,
// its landing words and gallery, its exact counts). The shell checks (landing, levels, bots, pass-and-play, phase mode,
// responsive, keyboard ...) are the kit's: tests/kit/ui-browser.mjs, which runs this file when it has finished
// (tests/game-support.mjs GAME_BROWSER_SUITES). It reuses the kit's page helpers (tests/kit/page-kit.mjs).
// Needs Playwright (see tests/kit/browser-lib.mjs); prints SKIPPED without it, or exits 1 with --require.
// Run: node tests/ui-game-browser.mjs [--require]

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { suite } from './lib.mjs';
import { requireChromium, serveRepo } from './kit/browser-lib.mjs';
import { pageKit } from './kit/page-kit.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = fs.mkdtempSync(path.join(os.tmpdir(), 'ned-kelly-ui-game-shots-'));
const { check, done } = suite('ui-game-browser');

const chromium = await requireChromium('ui-game-browser');
const { base: BASE, close } = await serveRepo(ROOT);
const browser = await chromium.launch();
const problems = [];
const K = pageKit({ browser, base: BASE, problems, shots: SHOTS });
const { newPage, shot, tryClick, overflow, setup, humanStep, playHuman, newStats } = K;

// ---------- landing: this game's words, its hero, its gallery and its rule book ----------
{
  const page = await newPage(1280, 900);
  await page.goto(`${BASE}?seed=1`);
  await page.waitForSelector('#setup-form');
  await page.waitForFunction(() => [...document.querySelectorAll('.hero__art img')].every((i) => i.complete && i.naturalWidth > 0));
  check('landing: the hero art loads (the wide picture at 1280 px)', await page.evaluate(() => /hero-wide-web/.test(document.querySelector('.hero__art img').currentSrc)));
  check('landing: the gallery shows card faces with their Night / Dawn chips and the Inn back only', (await page.locator('.gallery img').count()) >= 7 && (await page.locator('.gallery .nedchip').count()) === 2 && (await page.locator('.gallery img[data-asset="inn-back"]').count()) === 1 && (await page.locator('img[data-asset="inn-hostage"], img[data-asset="inn-miss"]').count()) === 0);
  check('landing: How to play has the six trick steps and the first-trick example', (await page.locator('#how .how__steps > li').count()) === 6 && (await page.locator('#how .how__example .tplay').count()) === 15);
  const text = await page.textContent('body');
  check("landing: no other game's words on the page, no Hostage or Inn flip", !/sheep|swagman|island|serpent|summit|climb|chase|brumby|daruma|trump|sinbad|snowy|matilda|\bkill|hostage|\bmiss(es)?\b/i.test(text));
  check('landing: the rule book link is v5 and answers 200', (await page.getAttribute('a[data-action=rulebook]', 'href')) === 'rules/ned-kelly-rule-book-v5.pdf' && (await page.request.get(`${BASE}rules/ned-kelly-rule-book-v5.pdf`)).status() === 200);
  check('landing: the rule book link is in the nav, exactly once', (await page.locator('.topnav a[data-action=rulebook]').count()) === 1);
  await page.click('[data-action=open-rules]');
  check('landing: the How to play dialog says the first shot is blind', (await page.locator('.dialog').count()) === 1 && /first shot is blind/.test(await page.textContent('.dialog')));
  await page.keyboard.press('Escape');
  await page.close();
}

// ---------- human v Easy, 4 players: the seats, the line guide, the chips, the reckoning ----------
{
  const page = await newPage();
  await setup(page, { players: 4, names: ['Mia'] });
  await page.waitForSelector('.hand .card.is-legal');
  check('4p: four seats round the table with their Ned cards and Inn cards held, and the middle Inn pile', (await page.locator('.seat').count()) === 4 && (await page.locator('.seat .schip--ned').count()) === 4 && (await page.locator('.seat .schip--inn').count()) === 4 && (await page.locator('#innmiddle').count()) === 1 && (await page.locator('.slot--inn img[data-asset="inn-back"]').count()) + (await page.locator('.slot--inn .slot__empty').count()) >= 1);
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

  const own = {
    onSummary: async (p, st) => {
      if ((await overflow(p)) > 0) st.summaryOverflow = (st.summaryOverflow || 0) + 1;
      if (await p.locator('.end--hand #commission-verdict').count()) st.commissions = (st.commissions || 0) + 1;
    },
    beforePlay: async (p, st) => {
      // a dimmed card is clicked (the first few times): its tooltip must say "must follow" and equal the note under the hand, every time
      const blocked = p.locator('.hand .card.is-blocked');
      if ((st.ownTried || 0) < 6 && await blocked.count()) {
        const title = (await blocked.first().getAttribute('title')) || '';
        if (await tryClick(blocked.first(), { force: true })) {
          st.ownTried = (st.ownTried || 0) + 1;
          const note = (await p.textContent('#note')) || '';
          if (/must follow/.test(title) && title === note) st.ownMatches = (st.ownMatches || 0) + 1;
        }
      }
      if (await p.locator('.hand .card__hint').count()) st.hints = (st.hints || 0) + 1;
      const c = await p.evaluate(() => ({
        ned: document.querySelectorAll('.area-centre .ned').length,
        chips: document.querySelectorAll('.area-centre .ned .nedchip').length,
        hint: document.querySelectorAll('.hand .card__hint').length,
        lead: /lead blind/.test(((document.querySelector('.handbox .legend') || {}).textContent) || ''),
        innMid: /^\d+ Inn cards? (in the middle|taken)$/.test(((document.getElementById('innmiddle') || {}).textContent) || ''),
        badges: document.querySelectorAll('.table .seat .schip--inn .innbadge b').length,
        seats: document.querySelectorAll('.table .seat').length,
      })).catch(() => null);
      if (c) {
        st.nedSeen = (st.nedSeen || 0) + c.ned; if (c.ned !== c.chips) st.nedNoChip = (st.nedNoChip || 0) + 1;
        if (c.lead && c.hint) st.guideAtLead = (st.guideAtLead || 0) + 1;
        if (!c.lead && !c.hint) st.guideAtFollow = (st.guideAtFollow || 0) + 1;
        if (c.innMid) st.innCounter = (st.innCounter || 0) + 1;
        if (c.badges === c.seats) st.innBadges = (st.innBadges || 0) + 1;
      }
      return null;
    },
  };
  const s = await playHuman(page, 170000, own);
  check('4p: every hand end showed the reckoning and its Continue (4)', s.summaries === 4, `${s.summaries}`);
  check('4p: every dimmed card tried explains itself: its tooltip says "must follow" and equals the note, and the matches equal the tries', (s.ownTried || 0) > 0 && s.ownMatches === s.ownTried && s.tooltipMatches === s.illegalTried, `${s.ownMatches}/${s.ownTried}; ${s.tooltipMatches}/${s.illegalTried}`);
  check('4p: following, the cards carry the line guide', (s.hints || 0) > 3, JSON.stringify(s));
  check('4p: the line guide never shows at a blind lead, and always shows when the line is known', !s.guideAtLead && !s.guideAtFollow, JSON.stringify(s));
  check('4p: every Ned card on the table carries its Night / Dawn chip, and the middle Inn pile and the seats\' Inn badges are always there', s.nedSeen > 20 && !s.nedNoChip && s.innCounter === s.plays && s.innBadges === s.plays, JSON.stringify(s));
  check('4p: every hand end shows the Royal Commission in the reckoning', s.commissions === s.summaries && s.summaries === 4, JSON.stringify(s));
  check('4p: the reckoning fits without sideways scroll', !s.summaryOverflow);
  check('4p: the log has trick lines (the panel shows the newest 60 entries)', (await page.locator('.log__item--trick').count()) > 8, `${await page.locator('.log__item--trick').count()}`);
  await shot(page, 'end-1280');
  await page.click('.end--game [data-action=again]');
  await page.waitForSelector('.hand .card.is-legal');
  check('play again: four seats and an empty trick log', (await page.locator('.seat').count()) === 4 && (await page.locator('.log__item--trick').count()) === 0);
  await page.close();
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

// ---------- the reckoning on a phone: the "Censured" tag stays on one line, long names included ----------
{
  const page = await newPage(390, 844, { hasTouch: true, isMobile: true });
  await setup(page, { players: 5, names: ['Bartholomew'], q: 'seed=9' });
  const cens = { seen: 0, wrapped: 0, out: 0 };
  await playHuman(page, 170000, {
    onSummary: async (p) => {
      const r = await p.$$eval('.end--hand .tag--cens', (els) => els.map((e) => {
        const range = document.createRange(); range.selectNodeContents(e);
        const tops = new Set([...range.getClientRects()].map((x) => Math.round(x.top)));
        const a = e.getBoundingClientRect(); const b = e.closest('.reck__row').getBoundingClientRect();
        return { lines: tops.size, inside: a.left >= b.left && a.right <= b.right };
      }));
      if (r.length && !cens.seen) await shot(p, 'reckoning-5p-390');
      cens.seen += r.length; cens.wrapped += r.filter((x) => x.lines !== 1).length; cens.out += r.filter((x) => !x.inside).length;
    },
  });
  check('reckoning 390px 5p: every "Censured" tag is on one line and inside its row', cens.seen >= 3 && !cens.wrapped && !cens.out, JSON.stringify(cens));
  await page.close();
}

// ---------- the table fits, with gutters ----------
for (const [w, h] of [[1440, 900], [1024, 800], [390, 844]]) {
  for (const n of [2, 3, 4, 5]) {
    const page = await newPage(w, h, w < 700 ? { hasTouch: true, isMobile: true } : {});
    await setup(page, { players: n, types: ['human', 'medium', 'easy', 'easy', 'easy'], q: 'seed=9' });
    await page.waitForSelector('.hand .card.is-legal');
    const stats = newStats();
    for (let i = 0; i < 30 && stats.plays < 6; i++) await humanStep(page, stats);
    const box = await page.$eval('.table', (e) => { const r = e.getBoundingClientRect(); return [r.left, r.right]; });
    check(`responsive ${w}px ${n}p: mid-game the table fits with gutters, and the page does not scroll sideways`, (await overflow(page)) <= 0 && box[0] >= 0 && box[1] <= w, JSON.stringify(box));
    if (n === 4) await shot(page, `play-${n}p-${w}`);
    if (w === 1024 && n === 5) {
      const s = await playHuman(page);
      check(`responsive ${w}px ${n}p: the whole game plays and ends without sideways scroll`, (await page.locator('.end--game').count()) === 1 && (await overflow(page)) <= 0, JSON.stringify(s));
    }
    await page.close();
  }
}

check('console is clean (no errors, warnings, failed requests)', problems.length === 0, problems.slice(0, 5).join(' || '));
await browser.close();
close();
console.log(`screenshots: ${SHOTS}`);
done();
