// qa-game.mjs - Ned Kelly's own browser QA scenarios on the sub-path site: its exact counts (cards played, reckonings seen,
// hands recorded), the score pad's negative amounts, its How to play steps and its seats under reduced motion. The shell
// QA (paths, landing, consent, widths, every level, pass-and-play, stats, the report button, dialogs, keyboard, the
// checklist, accessibility, console) is the kit's: tests/kit/qa/qa-run.mjs, which runs this file when it has finished
// (tests/game-support.mjs GAME_BROWSER_SUITES). It builds on the kit's tests/kit/qa/qa-lib.mjs.
// Run: node tests/qa/qa-game.mjs [--only=<scenario substring>] [--widths=a,b]

import { createQa } from '../kit/qa/qa-lib.mjs';
import { STORED_NAMES } from '../game-support.mjs';

const qa = await createQa('game');
const { check, scenario, newPage, begin, playHuman, finish, storedGames } = qa;
const STORE = STORED_NAMES.storeKey;
const HANDS = { 2: 3, 3: 3, 4: 4, 5: 5 }; // hands in a game (one a player, three at 2 players)
const HAND_SIZE = { 2: 12, 3: 12, 4: 11, 5: 9 }; // cards each, which is also the tricks in a hand

await scenario('Human v bots: the exact counts of cards played and reckonings seen', async () => {
  for (const [level, counts] of [['easy', [2, 3, 4, 5]], ['medium', [2, 4]], ['hard', [3, 5]]]) {
    for (const n of counts) {
      const page = await newPage(1280, 900);
      await begin(page, { players: n, types: ['human', level, level, level, level], names: ['Mia'] }, `seed=${n}&botdelay=0`);
      await page.waitForSelector('.hand .card.is-legal', { timeout: 30000 });
      const s = await playHuman(page);
      check(`${level} ${n}p: the human played exactly ${HAND_SIZE[n] * HANDS[n]} cards and saw ${HANDS[n]} reckonings`, s.plays === HAND_SIZE[n] * HANDS[n] && s.summaries === HANDS[n], JSON.stringify(s));
      await page.close();
    }
  }
});

await scenario('All-bot games record their hands', async () => {
  const mixes = { 2: ['easy', 'medium'], 3: ['medium', 'hard', 'easy'], 4: ['hard', 'medium', 'easy', 'easy'], 5: ['easy', 'easy', 'medium', 'medium', 'hard'] };
  for (const n of [2, 3, 4, 5]) {
    const page = await newPage();
    await begin(page, { players: n, types: mixes[n] }, `seed=${n + 20}&botdelay=0`);
    await finish(page);
    const stored = (await storedGames(page, STORE))[0];
    check(`${n} bots: recorded with ${HANDS[n]} hands and no human seat`, stored.hands === HANDS[n] && stored.seats.every((s) => s.type === 'bot'));
    await page.close();
  }
});

await scenario('Rules dialog: the steps', async () => {
  for (const w of [1280, 390, 360]) {
    const page = await newPage(w, 800, w < 700 ? { hasTouch: true, isMobile: true } : {});
    await page.goto(`${qa.BASE}?seed=1`);
    await page.waitForSelector('#setup-form');
    await page.click('.landing [data-action=open-rules]');
    check(`${w}px: the dialog has the numbered steps`, (await page.locator('.dialog .how__steps > li').count()) >= 5);
    await page.close();
  }
});

await scenario('Score pad: a negative amount never breaks after its minus sign (5 players, narrow side column)', async () => {
  for (const w of [1024, 390]) {
    const page = await newPage(w, 800, w < 700 ? { hasTouch: true, isMobile: true } : {});
    await page.goto(`${qa.BASE}?seed=1&botdelay=0`);
    await page.waitForSelector('#setup-form');
    const tall = await page.evaluate(async (width) => {
      const { padHtml } = await import(new URL('src/ui/components.js', location.href).href);
      const names = ['Mia', 'Easy bot 2', 'Medium bot 3', 'Easy bot 4', 'Easy bot 5'];
      const rec = (scores, cens) => ({ scores, seats: scores.map((x, s) => ({ rewards: Math.max(0, x), innHeld: 1, censured: cens.includes(s), censure: 500 })) });
      const handLog = [rec([-100, 400, -300, 500, 100], [0, 2]), rec([1200, -500, 300, 200, -1200], [1, 4])];
      const board = { handsPerGame: 5, handNo: 2, phase: 'lead', claimed: names.map(() => []), totals: [1100, -100, 0, 700, -1100], gameCensures: [1, 1, 1, 0, 1], innHeld: names.map(() => 0), n: 5 };
      const host = document.createElement('div');
      host.style.cssText = `width:${width >= 1024 ? 320 : width - 32}px`;
      host.innerHTML = `<div class="side"><div class="panel">${padHtml({ board, state: { handLog, params: {} }, names })}</div></div>`;
      document.body.appendChild(host);
      const cells = [...host.querySelectorAll('.pad td')].filter((td) => /^[−£\d]+$/.test(td.firstChild ? td.firstChild.textContent.trim() : ''));
      const wrapped = cells.filter((td) => { const r = document.createRange(); r.selectNodeContents(td.firstChild); return r.getClientRects().length > 1; }).map((td) => td.firstChild.textContent);
      host.remove();
      return { n: cells.length, wrapped };
    }, w);
    check(`${w}px: ${tall.n} amounts on the pad, none wrapped (${tall.wrapped.join(' ')})`, tall.n >= 20 && tall.wrapped.length === 0, JSON.stringify(tall));
    await page.close();
  }
});

await scenario('Reduced motion: the seats do not animate', async () => {
  const rm = await newPage(1280, 900, { reducedMotion: 'reduce' });
  await begin(rm, { players: 3 }, 'seed=11&botdelay=800');
  await rm.waitForSelector('.hand .card.is-legal');
  check('with reduced motion a seat has no animation', (await rm.$eval('.seat', (e) => getComputedStyle(e).animationName)) === 'none');
  await rm.close();
});

await scenario('Console and server log', async () => {
  check('no console errors or warnings, no failed requests, no HTTP 4xx across the whole run', qa.problems.length === 0, qa.problems.slice(0, 4).join(' || '));
});

await qa.report('qa-game');
