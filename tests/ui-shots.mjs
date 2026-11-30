// ui-shots.mjs - takes the review screenshots of the real table in headless Chromium: the landing page, a
// mid-trick follow with the line guide, a ricochet that takes two or more Inn cards, a trick where the Inn
// card stays in the middle, a Ned still standing, the hand-end Royal Commission (a tie if one turns up), and the
// game end. Evidence for a human, never a pass/fail test, so it is not part of `npm test`.
// Needs Playwright (see tests/kit/browser-lib.mjs).
// Run: node tests/ui-shots.mjs --out=<folder> [--tag=v3] [--widths=1440,390] [--seeds=21,5,8]

import fs from 'node:fs';
import path from 'node:path';
import { requireChromium, serveRepo } from './kit/browser-lib.mjs';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const OUT = arg('out', path.join(ROOT, 'ui-shots'));
const TAG = arg('tag', 'v3');
const WIDTHS = arg('widths', '1440,390').split(',').map(Number);
const SEEDS = arg('seeds', '21,5,8,13,2,34,55,89,144,233').split(',').map(Number);
fs.mkdirSync(OUT, { recursive: true });

const chromium = await requireChromium('ui-shots');
const { base, close } = await serveRepo(ROOT);
const browser = await chromium.launch();
const log = [];

for (const w of WIDTHS) {
  const mobile = w < 700;
  const ctx = await browser.newContext({ viewport: { width: w, height: mobile ? 844 : 900 }, ...(mobile ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}) });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  const shot = async (name, full = false) => {
    const file = path.join(OUT, `${name}-${w}-${TAG}.png`);
    await page.screenshot({ path: file, fullPage: full });
    log.push(file);
  };

  await page.goto(`${base}?seed=1`);
  await page.waitForSelector('#setup-form');
  await page.waitForTimeout(400);
  await shot('landing', true);

  const have = { follow: false, takes2: false, stays: false, standing: false, reckoning: false, tie: false, end: false };
  const done = () => Object.values(have).every(Boolean);
  for (const seed of SEEDS) {
    if (done()) break;
    await page.goto(`${base}?botdelay=${mobile ? 500 : 450}&seed=${seed}`);
    await page.waitForSelector('#setup-form');
    await page.check('input[name=players][value="4"]');
    await page.selectOption('select[name=type0]', 'human');
    await page.fill('input[name=name0]', 'Mia');
    for (const i of [1, 2, 3]) await page.selectOption(`select[name=type${i}]`, 'easy');
    await page.click('#start');
    await page.waitForSelector('.hand .card');
    const deadline = Date.now() + 300000;
    while (Date.now() < deadline) {
      if (await page.locator('.end--game').count()) {
        if (!have.end) { await page.waitForTimeout(300); await shot('game-end'); have.end = true; }
        break;
      }
      const stage = await page.getAttribute('.area-centre', 'data-stage').catch(() => null);
      if (stage === 'ricochet' && !have.takes2) {
        const cap = (await page.textContent('#inncap').catch(() => '')) || '';
        if (/: ([2-9]|1\d) cards/.test(cap)) { await page.waitForTimeout(150); await shot('ricochet-takes-2plus', true); have.takes2 = true; }
      }
      if (stage === 'stays' && !have.stays) { await page.waitForTimeout(150); await shot('inn-card-stays', true); have.stays = true; }
      if (stage === 'standing' && !have.standing) { await page.waitForTimeout(150); await shot('ned-standing', true); have.standing = true; }
      if (await page.locator('#continue').count()) {
        const verdict = (await page.textContent('#commission-verdict').catch(() => '')) || '';
        const tie = /tied for the most/.test(verdict);
        if (!have.reckoning && !tie) { await page.waitForTimeout(300); await shot('reckoning'); have.reckoning = true; }
        if (tie && !have.tie) { await page.waitForTimeout(300); await shot('reckoning-tie'); have.tie = true; console.log(`tie at width ${w}: ${verdict}`); }
        await page.locator('#continue').click({ timeout: 4000 }).catch(() => {});
        continue;
      }
      const legal = page.locator('.hand .card.is-legal');
      if (await legal.count()) {
        if (!have.follow && (await page.locator('.hand .card__hint').count()) > 0) {
          await shot('follow-line-guide', true); have.follow = true;
        }
        await legal.first().click({ timeout: 3000 }).catch(() => {});
        if (mobile) await page.locator('.hand .card.is-selected').click({ timeout: 1000 }).catch(() => {});
      } else await page.waitForTimeout(30);
    }
    console.log(`width ${w} seed ${seed}:`, JSON.stringify(have));
  }
  if (errors.length) console.log(`width ${w} console problems:`, errors.slice(0, 5).join(' || '));
  await ctx.close();
}
await browser.close();
close();
console.log(log.join('\n'));
