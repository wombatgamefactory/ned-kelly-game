// ui-node.mjs - Node-level checks of the UI's pure parts: the table model and its frames (the event
// reducer must land exactly on the live state after every action, and stage the lead before the line:
// R9.2), the sentences, the clone-and-apply hints (no leak of the line at a blind lead, no leak of
// other seats' forced cards), the landing/setup builders, the art ids against the manifest, the
// pass-and-play hand-hiding rules and the screens of a whole game, the reckoning's Continue included.
// Semantics: PERMANENTLY GREEN. Exit 1 on any failure. Run: node tests/ui-node.mjs

import fs from 'node:fs';
import { suite, position, play } from './lib.mjs';
import { createController } from '../src/ui/controller.js';
import { boardFromState, reduceBoard, buildFrames, sameBoard } from '../src/ui/board.js';
import { trickSentence, tiebreakText, turnPrompt, previewText, bannerText, waitingText, handEndText } from '../src/ui/text.js';
import { previewCard } from '../src/ui/preview.js';
import { makeVm } from '../src/ui/viewmodel.js';
import { tableHtml, handBoxHtml, sideHtml, coverHtml, handSummaryHtml, gameEndHtml, statusHtml, endBarHtml } from '../src/ui/components.js';
import { landingHtml, howToPlayHtml, rulesPanelHtml, seatTypeOptions, uniqueNames, DEFAULT_SETUP, RULEBOOK_URL, safeCode, PLAYER_COUNTS, humanCount } from '../src/ui/landing.js';
import { useManifest, assetUrl, builtInIds, img, cardImg, cardBackImg, badgeImg, nedImg, innBackImg } from '../src/ui/assets.js';
import { GAME_NAME, GAME_SLUG, PUBLISH_URL } from '../src/game-config.js';
import { botLevels } from '../src/bots/index.js';
import {
  startGame, applyAction, getValidActions, describeEvent, makeRng, rngPick, rewardFor, fullDeck, cardFace, nedCards, nedFace, commissionOf, cloneState,
} from '../src/engine/index.js';

const { check, done } = suite('ui-node');
const BAD = /undefined|NaN|\[object/;

// ---------- config and the page ----------
{
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  check('config: name, slug and address are set', GAME_NAME === 'Ned Kelly' && GAME_SLUG === 'ned-kelly' && /^https:\/\/.+\/$/.test(PUBLISH_URL));
  const tokens = [...new Set(html.match(/\{\{[A-Z_]+\}\}/g) || [])];
  check('index.html: no unfilled token', tokens.length === 0, tokens.join(' '));
  check('index.html: one app root, one module script, the consent loader before gtag, nothing loads on localhost', /id="app"/.test(html) && /type="module" src="src\/ui\/main\.js"/.test(html)
    && html.indexOf('cdn-cookieyes.com') < html.indexOf('googletagmanager.com/gtag/js') && /localhost/.test(html));
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  check('package.json: the scripts the workflow relies on', ['dev', 'test', 'test:browser', 'sim', 'qa', 'sweep'].every((k) => pkg.scripts[k]) && pkg.type === 'module');
}

// ---------- art ids against the manifest ----------
{
  const manifest = JSON.parse(fs.readFileSync(new URL('../assets/manifest.json', import.meta.url), 'utf8'));
  const ids = new Set(manifest.assets.map((a) => a.id));
  check('assets: every built-in art id is in the manifest', builtInIds().every((id) => ids.has(id)), builtInIds().filter((id) => !ids.has(id)).join(','));
  check('assets: all 48 trooper cards, 12 Ned cards resolve to a manifest face, and the Inn back is the only Inn art (no hostage or miss face ships)', fullDeck().every((c) => ids.has(cardFace(c))) && nedCards().every((c) => ids.has(nedFace(c))) && ids.has('inn-back') && !ids.has('inn-hostage') && !ids.has('inn-miss') && !builtInIds().some((id) => /^inn-(hostage|miss)$/.test(id)) && !fs.existsSync(new URL('../assets/cards/inn-hostage.webp', import.meta.url)) && !fs.existsSync(new URL('../assets/cards/inn-miss.webp', import.meta.url)));
  check('assets: the backs, badges, icons, avatars, table tile and favicon are built in', ['card-back', 'ned-back-night', 'ned-back-dawn', 'inn-back', 'favicon', 'table-texture', 'avatar-1', 'avatar-5', 'badge-train', 'badge-fire', 'icon-gun'].every((id) => builtInIds().includes(id)));
  check('assets: every file the manifest calls real or placeholder exists', manifest.assets.filter((a) => a.status !== 'missing').every((a) => fs.existsSync(new URL(`../assets/${a.file}`, import.meta.url))));
  check('assets: no absolute or Windows path in the manifest', manifest.assets.every((a) => !/^([A-Za-z]:|[\\/])/.test(a.file) && !/\\/.test(a.file)));
  useManifest(manifest);
  check('assets: assetUrl resolves by id and refuses an unknown one', assetUrl('badge-gun') === 'assets/badge-gun.webp' && assetUrl('card-train-7') === 'assets/cards/card-train-7.webp' && assetUrl('card-red-7') === null);
  check('assets: a card with art is an <img> by manifest id', /<img/.test(cardImg('train-7')) && /cards\/card-train-7\.webp/.test(cardImg('train-7')));
  check('assets: every Ned card carries its Night / Dawn chip (the two 7s look alike)', /nedchip--night">Night/.test(nedImg('ned-7-night')) && /nedchip--dawn">Dawn/.test(nedImg('ned-7-dawn')) && /ned-7-dawn\.webp/.test(nedImg('ned-7-dawn')));
  check('assets: the Inn card is its back, drawn from inn-back', /inn-back\.webp/.test(innBackImg('x')) && /alt=""/.test(innBackImg('x')));
  check('assets: an unknown id gives a text chip, not a broken image', /asset-chip/.test(img('nope', { label: 'Nope' })) && !/<img/.test(img('nope')));
  useManifest({ assets: [] });
  check('assets: with no art a card is drawn as a face with its number, suit shape and a label', /cardchip--train/.test(cardImg('train-7')) && />7</.test(cardImg('train-7')) && /aria-label="Train 7"/.test(cardImg('train-7'))
    && !BAD.test(cardBackImg()) && !BAD.test(badgeImg('gun')) && /cardchip--ned/.test(nedImg('ned-11')));
  useManifest(manifest);
}

// ---------- sentences ----------
{
  const names = ['Ann', 'Ben', 'Cat', 'Dan'];
  const g = position({ hands: [['train-9', 'gun-1', 'fire-1'], ['train-5', 'gun-2', 'fire-2'], ['gun-6', 'gun-3', 'fire-3'], ['train-7', 'gun-4', 'fire-4']], leader: 0, ned: ['ned-6', 'ned-2', 'ned-3'] });
  let board = boardFromState(g, []);
  const ev = play(g, 'train-9', 'train-5', 'gun-6', 'train-7');
  const frames = buildFrames(board, ev, { names, describe: describeEvent, trickText: trickSentence, humans: 1 });
  const clear = frames.find((f) => f.kind === 'clear');
  check('sentence: the trick log line names the blind lead, the line, the hit (exact) and the ricochet', clear && clear.log === 'Trick 1, line 6: Ann fired Train 9 blind; Ben Train 5; Cat Gun 6 hits Ned (exact); Dan Train 7 ricochets. Cat leads.', clear && clear.log);
  const banners = frames.filter((f) => f.board.banner).map((f) => bannerText(f.board.banner, names));
  check('banners: fired blind, the line, the hit, the Inn card', banners[0] === 'Ann fired blind: Train 9' && banners[1] === 'The line is 6 (Night, £200)' && /^Cat hits Ned, \+£200, exactly on the line$/.test(banners[2]) && /^Ricochet into the inn: Dan takes every Inn card in the middle \(1 card; 1 held, the most\)$/.test(banners[3]), banners.join(' | '));
  check('banners: second person for You', bannerText({ kind: 'hit', seat: 0, card: 'gun-6', exact: false, reward: 300, count: 2 }, ['You']) === 'You hit Ned, +£300 (2 Ned cards)');
  board = frames[frames.length - 1].board;
  check('board: after the trick Cat leads and holds the Ned card', board.toAct === 2 && board.claimed[2].join() === 'ned-6' && board.phase === 'lead');
}
{
  const names = ['Ann', 'Bo', 'Cy'];
  const mk = (tied, winners, shared, used, censures) => ({ tiedOnTotal: tied, winners, shared, tiebreakUsed: used, winningScore: 1400, censures, ranking: [] });
  const t1 = tiebreakText(mk([0, 1], [1], false, true, [3, 1, 0]), names);
  check('tiebreak text: fewest censures decides, tied players only', t1 === 'Ann and Bo tied on £1400. Tiebreak: fewest censures. Censures over the game: Ann 3, Bo 1. Bo wins.', t1);
  const t2 = tiebreakText(mk([0, 1], [0, 1], true, false, [2, 2, 0]), names);
  check('tiebreak text: a shared win says shared', /Still level, so the win is shared\.$/.test(t2), t2);
  const t3 = tiebreakText(mk([0, 1, 2], [0, 1], true, true, [1, 1, 2]), names);
  check('tiebreak text: a three-way tie with two level shares between those two', /Ann and Bo share the win\.$/.test(t3), t3);
  check('tiebreak text: no tie at the top says nothing', tiebreakText(mk([0], [0], false, false, [3, 2, 1]), names) === '');
  check('hand end text: names every score in pounds, the sign shown', handEndText({ handNo: 0, scores: [300, -300, 0] }, names) === 'Hand 1 scores: Ann £300, Bo -£300, Cy £0.');
  check('waiting text: bot, human, You, the hand end and the end', waitingText({ phase: 'follow', toAct: 1 }, names, ['human', 'easy', 'human']) === 'Bo is thinking.'
    && waitingText({ phase: 'lead', toAct: 0 }, ['You', 'x'], ['human', 'easy']) === 'You are to play.' && waitingText({ phase: 'over', toAct: null }, names, []) === 'Game over.' && waitingText({ phase: 'handEnd', toAct: 1 }, names, []) === 'The hand is over.');
}

// ---------- clone-and-apply hints ----------
{
  const g = position({ hands: [['train-8', 'train-1', 'gun-1'], ['train-2', 'train-9', 'gun-2'], ['train-3', 'train-5', 'gun-3'], ['train-4', 'train-10', 'gun-4']], leader: 0, ned: ['ned-6', 'ned-2', 'ned-3'] });
  const before = JSON.stringify(g);
  const lead = previewCard(g, 'train-8');
  check('preview: a lead hint is blind: it never turns the Ned card or touches the state (R4.2, R10.1)', lead.kind === 'lead' && !('line' in lead) && !('role' in lead) && JSON.stringify(g) === before && !/line is \d/.test(previewText(lead, ['A'])));
  play(g, 'train-8');
  const under = previewCard(g, 'train-2');
  const over = previewCard(g, 'train-9');
  check('preview: a follower sees its card under / over the line and its role as it stands', under.kind === 'follow' && under.under && under.role === 'hit' && !under.final && under.remaining === 2 && !over.under && over.role === 'flew-high');
  check('preview: a card that may not be played has no hint', previewCard(g, 'gun-2') === null && previewCard(g, 'nope') === null);
  play(g, 'train-2', 'train-5');
  const last = previewCard(g, 'train-4');
  const lastHigh = previewCard(g, 'train-10');
  check('preview: the last card of a trick knows the final result', last.final && last.role === 'under' && last.hitSeat === 2 && lastHigh.final && lastHigh.role === 'flew-high');
  check('preview text: reads as English with no raw values', [lead, under, over, last, lastHigh].every((p) => !BAD.test(previewText(p, ['A', 'B', 'C', 'D'])) && previewText(p, ['A', 'B', 'C', 'D']).length > 10));
  check('cloneState: a deep, independent copy', (() => { const c = cloneState(g); c.hands[0].pop(); c.totals[0] = 99; return g.totals[0] !== 99 && JSON.stringify(cloneState(g)) === JSON.stringify(g); })());
}
{
  // A hint never plays the next seats' forced cards: what they hold stays hidden.
  const g = position({ hands: [['train-8', 'gun-5'], ['train-2', 'gun-1'], ['train-12', 'gun-2'], ['train-3', 'gun-3']], leader: 0, ned: ['ned-6', 'ned-2'] });
  g.manualSeats = [1];
  play(g, 'train-8');
  const pv = previewCard(g, 'train-2');
  check('preview: the forced cards of later seats are not played in the copy (no leak)', pv && !pv.final && pv.remaining === 2);
}

// ---------- the table model: events land exactly on the live state ----------
{
  let actions = 0; let drift = 0; let firstDrift = ''; let framesBad = 0; let handEnds = 0; let handEndFrames = 0; let reveals = 0; let tricks = 0; let games = 0; let staging = 0;
  for (let seed = 1; seed <= 10; seed++) {
    for (const players of [2, 3, 4, 5]) {
      for (const humans of [[0], [0, 2], []]) {
        if (humans.some((h) => h >= players)) continue;
        if (!(seed <= 3 || humans.length === 1)) continue;
        const { state } = startGame({ seed: seed * 7 + players, players });
        games++;
        const names = Array.from({ length: players }, (_, i) => `P${i + 1}`);
        let board = boardFromState(state, humans);
        const rng = makeRng(`b${seed}${players}`);
        while (state.phase !== 'over') {
          const events = applyAction(state, rngPick(rng, getValidActions(state)));
          const ctx = { names, describe: describeEvent, trickText: trickSentence, liveHands: (s) => state.hands[s], humans: humans.length };
          const frames = buildFrames(board, events, ctx);
          actions++;
          if (frames.length) board = frames[frames.length - 1].board;
          const live = boardFromState(state, humans);
          if (!sameBoard(board, live)) { drift++; if (!firstDrift) firstDrift = `seed ${seed} p${players}: ${diffKeys(board, live)}`; board = live; }
          for (let i = 0; i < frames.length; i++) {
            const f = frames[i];
            if (!(f.hold >= 0 && Number.isFinite(f.hold))) framesBad++;
            if (f.kind === 'lead') { if (f.board.line !== null || !frames[i + 1] || frames[i + 1].kind !== 'reveal') staging++; }
            if (f.kind === 'reveal') { reveals++; if (f.board.line === null) staging++; }
            if (f.kind === 'clear') { tricks++; if (!f.log || !/\.$/.test(f.log)) framesBad++; }
            if (f.kind === 'hand-end') { handEndFrames++; if (!f.board.reckoning || f.board.phase !== 'handEnd') framesBad++; }
          }
          handEnds += events.filter((e) => e.type === 'hand-end').length;
        }
      }
    }
  }
  check('board: walking the events lands exactly on the live state, every action', drift === 0, `${actions} actions in ${games} games, ${drift} drifts, first: ${firstDrift}`);
  check('board R9.2: every lead frame shows no line and is followed at once by the reveal frame', staging === 0 && reveals === tricks && tricks > 1000, `${staging} bad, ${reveals} reveals, ${tricks} tricks`);
  check('board: frames are well formed (a cleared trick per trick, one reckoning per hand end)', framesBad === 0 && handEndFrames === handEnds && handEnds > 100, `bad ${framesBad}, hand ends ${handEnds}, frames ${handEndFrames}`);
}
function diffKeys(a, b) {
  const keys = Object.keys(a).filter((k) => !['fx', 'last', 'banner', 'innCard'].includes(k) && JSON.stringify(a[k]) !== JSON.stringify(b[k]));
  return keys.map((k) => `${k}: ${JSON.stringify(a[k])} vs ${JSON.stringify(b[k])}`).join(' | ');
}
{
  const b0 = boardFromState(startGame({ seed: 1, players: 3 }).state, [0]);
  check('board: reduceBoard returns a fresh copy and ignores unknown events', reduceBoard(b0, { type: 'nope' }) !== b0 && sameBoard(reduceBoard(b0, { type: 'nope' }), b0));
  check('board: at the lead the board holds no line and no Ned card in play', b0.line === null && b0.trick === null && b0.pile.length === 0 && b0.nightLeft === 6 && b0.dawnLeft === 6);
}

// ---------- landing and setup ----------
{
  const levels = botLevels();
  const html = landingHtml(levels, DEFAULT_SETUP, '');
  check('landing: a radio per player count and five seat forms', PLAYER_COUNTS.every((n) => html.includes(`name="players" value="${n}"`)) && (html.match(/class="seatform"/g) || []).length === 5);
  check('landing: no Playtest rules panel (no switches, R14.1)', rulesPanelHtml(DEFAULT_SETUP) === '' && !/Playtest rules/.test(html));
  check('landing: the stat strip says 2-5 players, 20-30 minutes, 12+', />2-5</.test(html) && />20-30</.test(html) && />12\+</.test(html));
  check('landing: Play forced cards for me is off by default', /Play forced cards for me/.test(html) && !/id="autoPlayForced" checked/.test(html));
  check('landing: How to play and the rule book link are on the page', /How to play/.test(html) && html.includes(RULEBOOK_URL) && howToPlayHtml().includes(RULEBOOK_URL) && /The first shot is blind/.test(howToPlayHtml()) && (howToPlayHtml().match(/<ol class="how__steps">[\s\S]*?<\/ol>/)[0].match(/<li>/g) || []).length === 6);
  check('landing: no raw values, no "kill", no raw email address', !BAD.test(html) && !/kill/i.test(html) && !/@/.test(html));
  check('seat menu: human and the three levels, a missing level disabled', /value="human"/.test(seatTypeOptions(levels, 'human')) && /value="hard"/.test(seatTypeOptions(levels, 'easy'))
    && /disabled/.test(seatTypeOptions(levels.filter((l) => l.id !== 'hard'), 'easy')));
  check('seat menu: simulator-only bots are not offered', !/value="high"/.test(seatTypeOptions(levels, 'easy')) && !/value="low"/.test(seatTypeOptions(levels, 'easy')));
  check('setup: names made unique, case-insensitive', JSON.stringify(uniqueNames(['Sam', 'sam', '', 'Ann', 'SAM'])) === '["Sam","sam 2","","Ann","SAM 3"]');
  check('setup: the rules code of a setup is always std', safeCode(DEFAULT_SETUP) === 'std' && safeCode({ players: 4, rules: { TRUMP: 'red' } }) === 'std');
  check('setup: humans counted over the seats in play only', humanCount({ players: 3, seats: [{ type: 'human' }, { type: 'easy' }, { type: 'human' }, { type: 'human' }] }) === 2);
}

// ---------- pass-and-play: hands stay hidden ----------
{
  const ui = { selected: null, note: '', panels: {}, frame: null, modal: null };
  const mk = (seats) => createController({ seats, seed: 21 });
  const lone = mk([{ type: 'human' }, { type: 'easy' }, { type: 'easy' }]);
  const vmLone = makeVm({ ctl: lone, ui, board: boardFromState(lone.state, lone.humanSeats), log: [] });
  check('viewmodel: a lone human always has their hand on show, with a reason or a hint on every card when it is their turn', vmLone.hand !== null && vmLone.hand.length === 12 && (!vmLone.myTurn || vmLone.hand.every((c) => vmLone.reasons.has(c))));
  const duo = mk([{ type: 'human', name: 'A' }, { type: 'human', name: 'B' }, { type: 'easy' }]);
  duo.runBots();
  const vmCover = makeVm({ ctl: duo, ui, board: boardFromState(duo.state, duo.humanSeats), log: [] });
  check('viewmodel: with two humans no hand is shown until the next human confirms', duo.needsHandoff() ? vmCover.hand === null : true);
  if (duo.isHumanTurn()) duo.reveal(duo.toAct());
  const vmShown = makeVm({ ctl: duo, ui, board: boardFromState(duo.state, duo.humanSeats), log: [] });
  check('viewmodel: after the cover is confirmed the hand of that human is shown', !duo.isHumanTurn() || (vmShown.hand !== null && vmShown.shown === duo.toAct()));
  const cover = coverHtml({ names: duo.names }, 1);
  check('cover: names the player and shows no card, trick or score', /Pass to B/.test(cover) && !/class="hand"|cardimg|cardchip|tplay|Total/.test(cover));
  const replay = makeVm({ ctl: duo, ui: { ...ui, frame: { board: boardFromState(duo.state, duo.humanSeats) } }, board: boardFromState(duo.state, duo.humanSeats), log: [] });
  check('viewmodel: while a replay frame is on screen with two humans, no hand is shown', replay.hand === null || replay.shown === null);
}

// ---------- screens: a whole game with a human ----------
{
  const ui = { selected: null, note: '', panels: {}, frame: null, modal: null };
  const ctl = createController({ seats: [{ type: 'human' }, { type: 'easy' }, { type: 'easy' }, { type: 'easy' }], seed: 31 });
  let guard = 0; let screens = 0; let bad = ''; let leadGuide = 0; let continues = 0;
  const rng = makeRng('scr');
  let sawSummary = false; let sawEnd = false; let sawLead = false; let sawFollow = false;
  while (guard++ < 600) {
    ctl.runBots();
    const board = boardFromState(ctl.state, ctl.humanSeats);
    const vm = makeVm({ ctl, ui, board, log: ctl.log.map((l) => ({ text: l.text, kind: 'info' })) });
    const html = [tableHtml(vm), handBoxHtml(vm), sideHtml(vm), statusHtml(vm)].join('');
    screens++;
    if (BAD.test(html) && !bad) bad = (html.match(/.{40}(undefined|NaN|\[object).{20}/) || ['?'])[0];
    if (/kill/i.test(html) && !bad) bad = 'kill';
    if (ctl.isFinished()) {
      const end = gameEndHtml(vm) + endBarHtml(vm);
      if (BAD.test(end) && !bad) bad = 'end';
      sawEnd = true;
      check('end screen: ranks everyone in pounds, names a winner, offers Play again and Stats', (end.match(/class="rank/g) || []).length >= 4 && /£/.test(end) && /Play again/.test(end) && /data-action="open-stats"/.test(end));
      break;
    }
    if (ctl.isHandEnd()) {
      const sum = handSummaryHtml(vm);
      if (!sawSummary) check('reckoning: the Royal Commission, a row per player with Ned, censure, score and total, and a Continue button', /id="commission"/.test(sum) && /Royal Commission/.test(sum) && /id="commission-verdict"/.test(sum) && (sum.match(/class="reck__row/g) || []).length >= 4 && /data-decision='\{"type":"continue"\}'/.test(sum) && /Deal the next hand|See the final result/.test(sum) && !BAD.test(sum));
      sawSummary = true;
      ctl.play({ type: 'continue' });
      continues++;
      continue;
    }
    if (ctl.isHumanTurn()) {
      const legal = ctl.legalActions();
      const myHtml = handBoxHtml(vm);
      if (ctl.state.phase === 'lead') { sawLead = true; if (/is-under|is-over/.test(myHtml.replace(/hint-dot[^"]*/g, ''))) leadGuide++; }
      if (ctl.state.phase === 'follow' && !sawFollow) { sawFollow = true; check('hand: following, each card is marked at or under / over the line', /card__hint is-(under|over)/.test(myHtml)); }
      if (screens < 3) check('hand: every playable card is a button, every other dimmed with its reason', (myHtml.match(/is-legal/g) || []).length === legal.length && (myHtml.match(/is-blocked/g) || []).length === vm.hand.length - legal.length);
      ctl.play(rngPick(rng, legal));
    }
  }
  check('screens: the table, hand, side and status render for the whole game with no raw values', screens > 20 && !bad, bad);
  check('screens R10.10: the line guide is never shown at a blind lead', sawLead && leadGuide === 0, `${leadGuide}`);
  check('screens: the reckoning, every Continue and the end screen were reached', sawSummary && sawEnd && continues === 4, `${continues}`);
}

// ---------- the real table: staged trick, chips, counters, phase banner, theme words ----------
{
  const names = ['Ann', 'Ben', 'Cat', 'Dan'];
  const vmFor = (board, state) => ({ board, names, types: ['easy', 'easy', 'easy', 'easy'], humanSeats: [], me: 0, shown: null, hand: null, reasons: new Map(), hints: new Map(), myTurn: false, view: null, ui: { panels: {}, note: '' }, log: [], state, frame: {}, canContinue: false });
  const g = position({ hands: [['train-9', 'gun-1', 'fire-1'], ['train-5', 'train-8', 'fire-2'], ['gun-6', 'gun-3', 'fire-3'], ['train-7', 'gun-4', 'fire-4']], leader: 0, ned: ['ned-6', 'ned-2', 'ned-3'] });
  const board0 = boardFromState(g, []);
  const ev = play(g, 'train-9', 'train-5', 'gun-6', 'train-7');
  const frames = buildFrames(board0, ev, { names, describe: describeEvent, trickText: trickSentence, humans: 0 });
  const html = Object.fromEntries(frames.map((f) => [f.kind, tableHtml(vmFor(f.board, g))]));
  const lead = html.lead;
  check('table: the lead lands "fired blind" and no line is shown yet (stage blind)', /data-stage="blind"/.test(lead) && /fired blind/.test(lead) && !/class="linenum"/.test(lead) && /The line is not turned yet/.test(lead) && !/ned--night/.test(lead.replace(/class="ltile ltile--night/g, '')));
  check('table: the Ned card flips with "The line is 6", its Night chip and £200 (stage line)', /data-stage="line"/.test(html.reveal) && /class="linenum">6</.test(html.reveal) && /nedchip--night">Night</.test(html.reveal) && /fx-flip/.test(html.reveal) && /The line is 6 \(Night, £200\)/.test(html.reveal));
  check('table: resolve marks the hit, the ricochet, under and flew high, and the trick adds an Inn card to the middle', /mark--hit">hits Ned, \+.?£200, exact</.test(html.resolve) && /mark--ricochet">ricochet</.test(html.resolve) && /mark--under">under, no hit</.test(html.resolve) && /mark--flew-high">flew high</.test(html.resolve) && /is-lost/.test(html.resolve) && /1 Inn card in the middle/.test(html.resolve) && /This trick adds an Inn card/.test(html.resolve));
  check('table: the hit frame says who took the Ned card and for how much', /Taken by Cat/.test(html.hit) && /hits Ned, \+.?£200/.test(html.hit) && /data-stage="hit"/.test(html.hit));
  check('table: the ricochet takes every Inn card in the middle (stage ricochet), marked on the card, the seat and the history', /data-stage="ricochet"/.test(html.inn) && /Dan takes every Inn card in the middle: 1 card/.test(html.inn) && /mark--ricochet">ricochet: takes 1 Inn card</.test(html.inn) && /Trick 1: Dan takes 1 Inn card/.test(html.inn) && /id="innlog"/.test(html.inn) && /Ricochets this hand: 1 \(1 Inn card taken\)/.test(html.inn));
  {
    const st = startGame({ seed: 9, players: 4 }).state; const h0 = tableHtml(vmFor(boardFromState(st, []), st));
    check('table: at the start the middle is empty, no seat holds an Inn card, and the Ned deck says 5 of 6 Dawn (4 players)', /Empty/.test(h0) && /0 Inn cards in the middle/.test(h0) && !/is-eye/.test(h0) && /5 of 6 Dawn in the deck/.test(h0) && /6 Night, 5 Dawn left/.test(h0));
  }
  {
    // a pile of two in the middle, then a ricochet takes all three; Dan then holds the most
    const g3 = position({ hands: [['train-9'], ['train-5'], ['gun-6'], ['train-7']], leader: 0, ned: ['ned-6'], innPile: 2, innHeld: [1, 0, 0, 0] });
    const b3 = boardFromState(g3, []);
    const fr3 = buildFrames(b3, play(g3, 'train-9', 'train-5', 'gun-6', 'train-7'), { names, describe: describeEvent, trickText: trickSentence, humans: 0 });
    const h3 = Object.fromEntries(fr3.map((f) => [f.kind, tableHtml(vmFor(f.board, g3))]));
    check('table: a pile of two plus this trick: the ricochet takes 3, the pile shows 3 and the card is marked', /3 Inn cards in the middle/.test(h3.resolve) && /Dan takes every Inn card in the middle: 3 cards/.test(h3.inn) && /ricochet: takes 3 Inn cards/.test(h3.inn) && /Dan takes every Inn card in the middle \(3 cards; 3 held, the most\)/.test(h3.inn));
    check('table: after the take Dan holds 3 and carries the Commission\'s eye, the others do not', /Commission's eye: Dan \(3 Inn cards\)/.test(h3.inn) && (h3.inn.match(/<article class="seat[^"]*is-eye/g) || []).length === 1 && /data-seat="3"[^>]*>/.test(h3.inn));
    const bt = boardFromState(position({ hands: [['train-9'], ['train-5'], ['gun-6'], ['train-7']], innHeld: [3, 3, 1, 2] }), []);
    const ht = tableHtml(vmFor(bt, g3));
    check('table: a tie for the most marks every seat on it', (ht.match(/<article class="seat[^"]*is-eye/g) || []).length === 2 && /Commission's eye: Ann, Ben \(3 Inn cards\)/.test(ht) && (ht.match(/class="eye"/g) || []).length === 2);
  }
  {
    // nobody over the line: the Inn card stays
    const g4 = position({ hands: [['train-3'], ['train-2'], ['train-4'], ['train-1']], leader: 0, ned: ['ned-6'], innPile: 1 });
    const b4 = boardFromState(g4, []);
    const fr4 = buildFrames(b4, play(g4, 'train-3', 'train-2', 'train-4', 'train-1'), { names, describe: describeEvent, trickText: trickSentence, humans: 0 });
    const h4 = Object.fromEntries(fr4.map((f) => [f.kind, tableHtml(vmFor(f.board, g4))]));
    const stays = fr4.find((f) => f.kind === 'inn');
    check('table: nobody over the line: "the Inn card stays", the pile grows to 2, no ricochet mark', /data-stage="stays"/.test(h4.inn) && /Nobody over the line: the Inn card stays/.test(h4.inn) && /2 Inn cards in the middle/.test(h4.inn) && !/mark--ricochet/.test(h4.inn) && bannerText(stays.board.banner, names) === 'Nobody over the line: the Inn card stays in the middle (2 Inn cards there)' && stays.board.innPile === 2);
  }
  {
    // the hand ends: the Commission censures a tie, and Inn cards left in the middle count for nobody
    const g5 = position({ hands: [['train-9'], ['train-5'], ['gun-6'], ['train-7']], leader: 0, ned: ['ned-6'], innHeld: [3, 3, 1, 0] });
    const b5 = boardFromState(g5, []);
    const ev5 = applyAction(g5, { type: 'play', card: 'train-9' });
    const fr5 = buildFrames(b5, ev5, { names, describe: describeEvent, trickText: trickSentence, humans: 1 });
    const end = fr5.find((f) => f.kind === 'hand-end');
    const rk = handSummaryHtml({ ...vmFor(end.board, g5), canContinue: true });
    check('reckoning (tie): the Commission names both, 3 Inn cards each, -£500 each; Dan, with 1, and Cat are not censured; the arithmetic is shown', end && /Ann and Ben are tied for the most, 3 Inn cards each: every one of them is censured, −£500 each\./.test(rk) && (rk.match(/class="reck__row is-censured"/g) || []).length === 2 && /<b>£0<\/b><small>0 Ned cards<\/small><\/span><span class="op" aria-hidden="true">&minus;<\/span><span class="term"><b>£500<\/b><small>Royal Commission<\/small><\/span><span class="op" aria-hidden="true">=<\/span><span class="term term--score"><b>−£500<\/b>/.test(rk) && /Cat/.test(rk) && !/Hostage|hostage/.test(rk) && /Deal the next hand|See the final result/.test(rk));
    check('reckoning (tie): the hand record carries the tie and totals', end.board.reckoning.tie === true && end.board.reckoning.censured.join() === '0,1' && end.board.reckoning.most === 3 && end.board.totals[0] === -500 && end.board.totals[1] === -500 && end.board.gameCensures.join() === '1,1,0,0');
    const g6 = position({ hands: [['train-3'], ['train-2'], ['train-4'], ['train-1']], leader: 0, ned: ['ned-6'], innPile: 2 });
    const b6 = boardFromState(g6, []);
    const fr6 = buildFrames(b6, applyAction(g6, { type: 'play', card: 'train-3' }), { names, describe: describeEvent, trickText: trickSentence, humans: 1 });
    const end6 = fr6.find((f) => f.kind === 'hand-end');
    const rk6 = handSummaryHtml({ ...vmFor(end6.board, g6), canContinue: true });
    check('reckoning (clear): nobody holds an Inn card, so nobody is censured, and the 3 Inn cards left in the middle count for nobody', /Nobody holds an Inn card, so nobody is censured\./.test(rk6) && /3 Inn cards left in the middle count for nobody\./.test(rk6) && !/is-censured/.test(rk6) && end6.board.reckoning.innLeft === 3);
  }
  // every Ned card drawn carries its chip, in every frame of whole games; the banner follows the Ned deck; theme and other games' words
  let chipsBad = 0; let neds = 0; let phaseBad = 0; let bannerSeen = { night: 0, dawn: 0 }; let words = ''; let leadLine = 0; let tables = 0; let padBad = 0; let padChecked = 0; let banned = ''; let eyeBad = 0;
  const OTHER = /sheep|swagman|island|serpent|summit|climb|chase|brumby|daruma|trump|sinbad|snowy|matilda|\bkill/i;
  const BANNED = /hostage|\bmiss(es)?\b|killed|[\u2212-]\s?£300|bar mirror/i; // the old Inn flip's words and its penalty
  for (const seed of [3, 4, 5, 6]) {
    for (const players of [2, 3, 4, 5]) {
      const { state } = startGame({ seed: seed * 11 + players, players });
      const nm = Array.from({ length: players }, (_, i) => `P${i + 1}`);
      let board = boardFromState(state, []);
      const rng = makeRng(`t${seed}${players}`);
      const vm0 = (b) => ({ ...vmFor(b, state), names: nm, types: nm.map(() => 'easy'), board: b });
      while (state.phase !== 'over') {
        const events = applyAction(state, rngPick(rng, getValidActions(state)));
        const fr = buildFrames(board, events, { names: nm, describe: describeEvent, trickText: trickSentence, liveHands: (s) => state.hands[s], humans: 0 });
        if (fr.length) board = fr[fr.length - 1].board;
        for (const f of [...fr, { board: boardFromState(state, []), kind: 'live' }]) {
          const h = tableHtml(vm0(f.board));
          tables++;
          const nNed = (h.match(/class="ned ned--/g) || []).length;
          const nChip = (h.match(/class="nedchip nedchip--(night|dawn)">(Night|Dawn)</g) || []).length;
          neds += nNed;
          if (nNed !== nChip) chipsBad++;
          if (f.kind === 'lead' && /class="linenum"/.test(h)) leadLine++;
          const ph = (h.match(/class="phase phase--(night|dawn)"/) || [])[1];
          if (ph) {
            bannerSeen[ph]++;
            const expect = f.board.trick && f.board.trick.ned ? (/night|^ned-[2-6]$|^ned-7-night/.test(f.board.trick.ned) ? 'night' : 'dawn') : (f.board.nightLeft > 0 ? 'night' : 'dawn');
            if (ph !== expect) phaseBad++;
            if (!/Cards run 1 to 12/.test(h)) phaseBad++;
          }
          if (OTHER.test(h) && !words) words = (h.match(OTHER) || [])[0];
          if (BANNED.test(h) && !banned) banned = (h.match(BANNED) || [])[0];
          // the Commission's eye is on exactly the seats on the most Inn cards held
          const eyes = commissionOf(f.board.innHeld).censured;
          if ((h.match(/<article class="seat[^"]*is-eye/g) || []).length !== eyes.length) eyeBad++;
          if (f.board.innMid === undefined) eyeBad++;
          if (f.board.phase === 'lead' || f.board.phase === 'follow') {
            // the score pad's "so far" row must equal each seat's this-hand pounds (the Ned rewards: the Commission counts at the hand end)
            const side = sideHtml(vm0(f.board));
            const cells = [...((side.match(/<tr class="is-now">[\s\S]*?<\/tr>/) || [''])[0].matchAll(/<td[^>]*>([^<]*)<\/td>/g))].map((m) => m[1]);
            f.board.claimed.forEach((cl, s) => {
              const pts = cl.reduce((a, id) => a + rewardFor(Number(id.split('-')[1]), state.params), 0);
              const want = pts < 0 ? `−£${-pts}` : `£${pts}`;
              padChecked++;
              if (cells[s] !== want) padBad++;
              const seatHtmlText = (h.match(new RegExp(`data-seat="${s}"[\\s\\S]*?</article>`)) || [''])[0];
              const plus = (seatHtmlText.match(/<small class="plus[^"]*"> ([^<]*) this hand<\/small>/) || [])[1];
              if (plus !== undefined && plus !== (pts >= 0 ? '+' : '') + want) padBad++;
            });
          }
        }
      }
    }
  }
  check('table: every Ned card drawn in every frame carries a Night / Dawn chip', neds > 500 && chipsBad === 0, `${neds} Ned cards, ${chipsBad} frames without a chip`);
  check('table: the NIGHT / DAWN banner follows the Ned deck and always says "Cards run 1 to 12"', bannerSeen.night > 100 && bannerSeen.dawn > 50 && phaseBad === 0, JSON.stringify(bannerSeen) + ` bad ${phaseBad}`);
  check('table: no lead frame ever shows the line (R9.2)', leadLine === 0 && tables > 1000, `${leadLine} of ${tables}`);
  check('table: no word from the other games, no "kill", in any table drawn', words === '', words);
  check('score pad: the "so far" row shows each seat pounds for this hand, equal to its seat panel, in every mid-hand frame', padChecked > 3000 && padBad === 0, `${padBad} of ${padChecked} cells differ`);
  check('table: the Commission\'s eye marks exactly the seats on the most Inn cards, in every frame', eyeBad === 0, `${eyeBad} frames`);
  check('table: no Hostage, no "miss", no "killed", no -£300 anywhere in any table drawn', banned === '', banned);
  // the landing, how to play and every static string
  const levels = botLevels();
  const page = [landingHtml(levels, DEFAULT_SETUP, ''), howToPlayHtml()].join('');
  check('landing: no word from the other games', !OTHER.test(page), (page.match(OTHER) || [])[0]);
  check('landing: the six steps and the examples teach v4: takes every Inn card in the middle, the stay, the Commission, no Inn flip', !BANNED.test(page) && /takes every Inn card in the middle/.test(page) && /Inn cards stay in the middle|Inn card <b>stays in the middle<\/b>/.test(page) && /censured by the Royal Commission/.test(page) && /how__example--pile/.test(page) && /ricochet: takes 2 Inn cards/.test(page) && /fewest censures/.test(page));
  check('landing: the gallery shows the Inn back only, and the rule book link is v4', /inn-back\.webp/.test(page) && !/inn-hostage|inn-miss/.test(page) && page.includes('rules/ned-kelly-rule-book-v4.pdf') && RULEBOOK_URL === 'rules/ned-kelly-rule-book-v4.pdf');
  const glen = [...page.matchAll(/.{12}Glenrowan.{20}/g)].map((m) => m[0]);
  check('landing: "Glenrowan" is only the place, never the game\'s name', glen.length > 0 && glen.every((x) => /Glenrowan, Victoria, 1880/.test(x)), glen.join(' | '));
  check('landing: the tagline, the three pills, the hero and the gallery are on the page', /Aim just under the iron\./.test(page) && />2-5</.test(page) && />20-30</.test(page) && />12\+</.test(page) && /hero-wide-web\.webp/.test(page) && /id="gallery"/.test(page) && /nedchip--night/.test(page) && /nedchip--dawn/.test(page));
  const manifest2 = JSON.parse(fs.readFileSync(new URL('../assets/manifest.json', import.meta.url), 'utf8'));
  check('assets: the hero entries are in the manifest and the built-in table', ['hero', 'hero-wide'].every((id) => manifest2.assets.some((a) => a.id === id) && builtInIds().includes(id)));
}

done();
