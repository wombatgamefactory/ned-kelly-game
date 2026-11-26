// bots.mjs - the bots: registry, determinism, no view mutation, only-the-view access, legality of every move
// at every player count, Medium decision-matched against the original simulator's own bot (recorded
// decisions: tests/bots-match.mjs), the HONEST_INFO flag, Medium's habits on hand-built positions, the
// archetypes, Hard (search, the world copy, timing, the Web Worker path) and strength checks with game counts,
// win rates and z-scores (Medium v Easy, Hard v Medium, honest v leaky Medium).
// Semantics: PERMANENTLY GREEN. Exit 1 on any failure. `--full` runs the long strength budgets.
// Run the long part under a CPU cap:
//   node tests/bots.mjs --full

import { readFileSync, readdirSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import {
  createGame, applyAction, viewFor, legalActionsFromView, getValidActions, determinise, shownVoids, nedUnseen,
  makeRng, deriveSeed, rngPick, trickOutcome,
} from '../src/engine/index.js';
import { getBot, botLevels, registerBot, getFallbackBot } from '../src/bots/index.js';
import {
  searchAction, samplesFor, cloneWorld, mediumPolicy, samplingView,
  HARD_SAMPLES, HARD_MIN_SAMPLES, HARD_MAX_ROLLOUTS, HARD_TIME_BUDGET_MS, HARD_MIN_WORLDS_ON_TIMEOUT,
  HARD_TARGET_P50_MS, HARD_TARGET_P95_MS,
} from '../src/bots/hard.js';
import {
  HONEST_INFO, ctxFromView, ctxFromState, honestPool, chooseMediumFromView, mediumActionFromState, mediumScores, ricochetEv,
} from '../src/bots/medium.js';
import { suite, position, same } from './lib.mjs';
import { botOf, sameAction, playGame, strengthRun } from './bots-lib.mjs';
import { matchAll, matchFixture, loadFixture, FIXTURE_COUNTS } from './bots-match.mjs';

const { check, done } = suite('bots');
const FULL = process.argv.includes('--full');
const COUNTS = [2, 3, 4, 5];
const ARCHETYPES = ['greedy', 'always-exact', 'never-over', 'dawn-saver', 'random'];
const LEVELS_UNDER_TEST = ['easy', 'medium', 'hard-fast', ...ARCHETYPES, 'high', 'low'];

const pct = (x) => `${(x * 100).toFixed(1)}%`;
const strengthLine = (label, n, r) => `${label} ${n}p: ${r.credit % 1 === 0 ? r.credit : r.credit.toFixed(1)} wins in ${r.games} games = ${pct(r.win)} (95% ${pct(r.lo)}-${pct(r.hi)}; fair ${pct(1 / n)}), z = ${r.z.toFixed(1)}, mean margin ${r.margin.toFixed(0)} pounds`;
const threadsForTests = FULL ? 8 : 4;

// ---------- 1. registry ----------
{
  const levels = botLevels();
  check('registry: easy, medium and hard are offered', ['easy', 'medium', 'hard'].every((id) => levels.some((l) => l.id === id && l.offered)));
  check('registry: the five simulator archetypes are registered and none is offered (nor the starter kit high and low stubs)', ARCHETYPES.every((id) => levels.some((l) => l.id === id && !l.offered)) && levels.filter((l) => !['easy', 'medium', 'hard'].includes(l.id)).every((l) => !l.offered));
  check('registry: an unknown level is refused with the known list', (() => { try { getBot('genius'); return false; } catch (e) { return /Known:/.test(e.message); } })());
  check('registry: a bot needs an id and a chooseAction', (() => { try { registerBot({ id: 'x' }); return false; } catch { return true; } })());
  check('registry: Hard names Medium as its fallback; Medium and Easy have none', getFallbackBot('hard') === getBot('medium') && getFallbackBot('medium') === null && getFallbackBot('easy') === null);
}

// ---------- 2. determinism and no mutation ----------
{
  const g = createGame({ seed: 77, players: 4 });
  const seat = g.toAct;
  const view = viewFor(g, seat);
  let ok = true;
  for (const id of LEVELS_UNDER_TEST) {
    const a = botOf(id).chooseAction(view, { s: 5 });
    const b = botOf(id).chooseAction(view, { s: 5 });
    if (!sameAction(a, b)) ok = false;
  }
  check('determinism: the same view and the same rng give the same action, for every bot', ok);
  const r1 = { s: 9 }; const r2 = { s: 9 };
  getBot('easy').chooseAction(view, r1);
  check('determinism: a bot advances only the rng it is given', r1.s !== r2.s);
  const rng = makeRng('pick');
  check('determinism: rngPick returns an element', legalActionsFromView(view).some((a) => sameAction(a, rngPick(rng, legalActionsFromView(view)))));

  // Whole games from the same seed are identical, bot by bot.
  let gamesSame = true;
  for (const id of ['medium', 'hard-fast', 'greedy', 'dawn-saver']) {
    const a = playGame({ levels: Array(3).fill(id), seed: 'det-game', checkView: false }).state;
    const b = playGame({ levels: Array(3).fill(id), seed: 'det-game', checkView: false }).state;
    if (!same(a.result, b.result) || !same(a.totals, b.totals)) gamesSame = false;
  }
  check('determinism: a whole game replays identically from its seed, for each bot kind', gamesSame);
}

// ---------- 3. legality at every player count ----------
{
  let games = 0; let refusals = 0; let illegal = 0; let mutated = 0; let unfinished = 0;
  for (const level of LEVELS_UNDER_TEST) {
    for (const n of COUNTS) {
      for (let i = 0; i < (level === 'hard-fast' ? 3 : 12); i++) {
        const r = playGame({ levels: Array(n).fill(level), seed: deriveSeed('leg', level, n, i) });
        games++; refusals += r.refusals; illegal += r.illegal; mutated += r.mutated;
        if (!r.over) unfinished++;
      }
    }
  }
  // Mixed tables too (every kind in one game).
  for (const n of COUNTS) {
    for (let i = 0; i < 6; i++) {
      const levels = Array.from({ length: n }, (_, s) => LEVELS_UNDER_TEST[(s + i) % LEVELS_UNDER_TEST.length]);
      const r = playGame({ levels, seed: deriveSeed('leg-mixed', n, i) });
      games++; refusals += r.refusals; illegal += r.illegal; mutated += r.mutated;
      if (!r.over) unfinished++;
    }
  }
  check(`legality: ${games} bot-v-bot games finish`, unfinished === 0, `${unfinished}`);
  check('legality: no bot ever proposes an action the view does not list, or one the engine refuses', illegal === 0 && refusals === 0, `${illegal} illegal, ${refusals} refused`);
  check('legality: no bot mutates its view', mutated === 0, `${mutated}`);
}

// ---------- 4. Medium against the original simulator's bots ----------
const matchResult = matchAll();
{
  const m = matchResult;
  check(`decision match: ${m.decisions} recorded decisions (${m.smart} smart, ${m.greedy} greedy) of the original, 0 mismatches`, m.decisions >= 9000 && m.mismatches.length === 0, m.mismatches.slice(0, 3).map((x) => `${x.n}p #${x.index} ${x.what}`).join('; '));
  check('decision match: every kind of position is in the fixtures (blind leads, last seats, standing piles, Inn cards already held, Inn cards in the middle, a middle of 3 or more, all four player counts)', m.blindLeads > 1500 && m.lastSeats > 1500 && m.standingPiles > 1000 && m.withHeld > 4000 && m.withPile > 1000 && m.bigPile > 150 && m.runs.every((r) => r.smart > 1000 && r.greedy > 200));
  check('decision match: candidate values agree to 1e-8', m.maxValueError < 1e-8, `${m.maxValueError}`);
  // The test has teeth: counting the left-out cards as unseen (what HONEST_INFO does) must change some decisions.
  const doc = loadFixture(4);
  let differs = 0;
  const probe = matchFixture(4, { ...doc, decisions: doc.decisions.map((d) => (d[0] === 's' ? d.map((x, i) => (i === 12 ? '000000000000' : x)) : d)) }); // out = nothing dealt out
  differs = probe.mismatches.length;
  check('decision match: the recorded decisions are sensitive (dropping the left-out cards from the input changes decisions)', differs > 10, `${differs}`);
  // ... and so are the Royal Commission count heuristic and its pile term.
  const RIC = 9; // index of the Inn cards held in a recorded decision
  const IPILE = 10; // index of the Inn cards in the middle
  const without = (idx, f) => matchFixture(3, { ...loadFixture(3), decisions: loadFixture(3).decisions.map((d) => (d[0] === 's' ? d.map((x, i) => (i === idx ? f(x) : x)) : d)) });
  const noCounts = without(RIC, (x) => x.map(() => 0));
  check('decision match: the count heuristic is exercised (hiding the Inn cards held from the input changes decisions)', noCounts.mismatches.length > 10, `${noCounts.mismatches.length}`);
  const noPile = without(IPILE, () => 0);
  check('decision match: the pile term is exercised (hiding the Inn cards in the middle from the input changes decisions)', noPile.mismatches.length > 10, `${noPile.mismatches.length}`);
  check('decision match: every ricochet-cost share is reached (post = 0 or 1, 2, below 0, above 2)', (() => {
    const seen = new Set();
    for (const n of FIXTURE_COUNTS) for (const d of loadFixture(n).decisions) if (d[0] === 's') { const r = d[RIC]; const me = r[d[1]]; const other = Math.max(...r.filter((_, s) => s !== d[1])); const post = me + d[IPILE] + 1 - other; seen.add(post < 0 ? 'below' : post > 2 ? 'above' : String(post)); }
    return ['below', '0', '1', '2', 'above'].every((k) => seen.has(k));
  })());
  const sizes = FIXTURE_COUNTS.map((n) => readFileSync(new URL(`./fixtures/bots-python-${n}p.json`, import.meta.url)).length);
  check('decision match: each fixture file is under 500 KB', sizes.every((s) => s < 500000), sizes.join(', '));
  const texts = FIXTURE_COUNTS.map((n) => readFileSync(new URL(`./fixtures/bots-python-${n}p.json`, import.meta.url), 'utf8'));
  const internal = new RegExp(['\\.md\\b', 'rules-' + 'spec', 'web-game-' + 'docs', 'led' + 'ger', 'hand' + 'off', '\\.p' + 'y\\b'].join('|'), 'i');
  check('decision match: the fixtures name no Windows path and no internal document', texts.every((t) => !/[A-Za-z]:[\\/]/.test(t) && !internal.test(t)));
  console.log(`  info: decision match ${m.decisions} decisions (${m.smart} smart incl. ${m.blindLeads} blind leads, ${m.lastSeats} last seats, ${m.standingPiles} follows with a standing pile, ${m.withHeld} with Inn cards held, ${m.withPile} with Inn cards in the middle; ${m.greedy} greedy), ${m.mismatches.length} mismatches, max value error ${m.maxValueError.toExponential(1)}`);
}

// ---------- 5. HONEST_INFO ----------
{
  check('honest: the shipped flag is on', HONEST_INFO === true);
  const g = createGame({ seed: 5, players: 3 });
  check('honest: a view cannot serve HONEST_INFO = false (it cannot carry the left-out or removed cards)', (() => { try { ctxFromView(viewFor(g, g.toAct), { honest: false }); return false; } catch (e) { return /full state/.test(e.message); } })());

  // Over whole games: the honest input read from a view equals the one read from the state; the leaky input
  // differs in exactly the two facts (the left-out cards, the removed Dawn lines).
  let positions = 0; let viewStateDiffer = 0; let outWrong = 0; let poolWrong = 0; let choiceDiffer = 0; let removedSeen = 0;
  for (const n of COUNTS) {
    for (let i = 0; i < (FULL ? 12 : 5); i++) {
      const st = createGame({ seed: deriveSeed('honest', n, i), players: n });
      const rng = makeRng(deriveSeed('honest-bot', n, i));
      while (st.toAct !== null) {
        const seat = st.toAct;
        const view = viewFor(st, seat);
        const legal = legalActionsFromView(view);
        if (legal.length > 1 && st.phase !== 'handEnd') {
          positions++;
          const a = ctxFromView(view);
          const b = ctxFromState(st, { honest: true });
          if (!same(a, b)) viewStateDiffer++;
          const leaky = ctxFromState(st, { honest: false });
          const outCnt = new Array(13).fill(0);
          for (const c of st.out) outCnt[Number(c.slice(c.indexOf('-') + 1))]++;
          if (leaky.unseenByRank.some((v, r) => v + outCnt[r] !== b.unseenByRank[r])) outWrong++;
          const removed = st.nedRemoved.map((id) => Number(id.split('-')[1])).sort((x, y) => x - y);
          const diff = [...b.pool];
          for (const l of leaky.pool) diff.splice(diff.indexOf(l), 1);
          if (!same(diff.sort((x, y) => x - y), removed)) poolWrong++;
          removedSeen += removed.length ? 1 : 0;
          const r1 = { s: positions }; const r2 = { s: positions };
          if (!sameAction(chooseMediumFromView(view, r1), mediumActionFromState(st, { rng: r2 }))) choiceDiffer++;
        }
        applyAction(st, getBot('medium').chooseAction(view, rng), { silent: true });
      }
    }
  }
  check(`honest: ${positions} positions: the view input equals the state input (honest)`, viewStateDiffer === 0, `${viewStateDiffer}`);
  check('honest: the leaky input differs by exactly the left-out cards (cards dealt out of the game)', outWrong === 0, `${outWrong}`);
  check(`honest: the honest line pool is the leaky pool plus exactly the removed Dawn lines (blind-leader line pool; ${removedSeen} positions at 4-5 players)`, poolWrong === 0 && removedSeen > 0, `${poolWrong}`);
  check('honest: the view bot and the state bot choose alike from the same noise', choiceDiffer === 0, `${choiceDiffer}`);

  // A fresh 4-player hand: 12 lines still to come (the removed Dawn card included), not the 11 in the deck.
  const fresh = createGame({ seed: 1, players: 4 });
  const v = viewFor(fresh, fresh.toAct);
  check('honest: at a fresh 4-player lead the pool is all 12 lines, though only 11 Ned cards are in the deck', honestPool(v.params, v.pile, v.claimed.flat()).length === 12 && v.nightLeft + v.dawnLeft === 11 && nedUnseen(v).length === 12);
}

// ---------- 6. Medium on hand-built positions ----------
{
  // The Royal Commission count heuristic (the Python's cost-of-a-ricochet function): a ricochet now takes k = pile + 1 Inn cards; post = mine + k -
  // the next-most seat's cards; the censure (5) times 0.6 at post 0 or 1 (it would tie for the most or take the lead), 0.3 at 2, 0.15 below 0, 0.1 above 2.
  const P5 = { censureCost: 500 };
  check('medium: the cost of a ricochet follows the cards it would hold: 3.0 at post 0 or 1, 1.5 at 2, 0.75 below 0, 0.5 above 2 (an empty middle: the v2 table)',
    ricochetEv(P5, [0, 0, 0], 0, 0) === 3 && ricochetEv(P5, [2, 1, 1, 3], 0, 0) === 3 && ricochetEv(P5, [2, 1, 1, 3], 3, 0) === 1.5 && ricochetEv(P5, [2, 1, 1, 3], 1, 0) === 0.75 && ricochetEv(P5, [5, 0, 0, 0], 0, 0) === 0.5 && ricochetEv(P5, [4, 0], 1, 0) === 0.75
    && Math.abs(ricochetEv({ censureCost: 300 }, [1, 1], 0, 0) - 1.8) < 1e-12);
  check('medium: the pile term: a middle of 3 turns a cheap ricochet into a costly one (held [0,0,0], pile 0: 3.0 at post 1; pile 1: 1.5 at post 2; pile 3: 0.5 at post 4)',
    ricochetEv(P5, [0, 0, 0], 0, 1) === 1.5 && ricochetEv(P5, [0, 0, 0], 0, 3) === 0.5 && ricochetEv(P5, [0, 4, 0], 0, 3) === 3 && ricochetEv(P5, [0, 4, 0], 0, 0) === 0.75 && ricochetEv(P5, [3, 3, 0], 2, 0) === 0.75);
  const g = position({ hands: [['train-8', 'gun-1', 'fire-1', 'fire-2'], ['train-9', 'gun-2', 'fire-3', 'fire-4'], ['train-10', 'gun-3', 'fire-5', 'fire-6'], ['train-6', 'train-11', 'gun-4', 'fire-7']], leader: 0, ned: ['ned-3', 'ned-2', 'ned-4', 'ned-5'], innHeld: [2, 1, 1, 3], innPile: 1 });
  applyAction(g, { type: 'play', card: 'train-8' });
  check('medium: the view carries what the heuristic reads; for seat 3 (3 held v 2) with 1 in the middle a ricochet takes 2: post 3 + 2 - 2 = 3 above 2, cost 0.5', g.toAct === 3 && same(viewFor(g, 3).innHeld, [2, 1, 1, 3]) && viewFor(g, 3).innPile === 1 && ctxFromView(viewFor(g, 3)).ricochetEv === 0.5 && ctxFromState(g).ricochetEv === 0.5);
}
{
  const med = (g, seat) => getBot('medium').chooseAction(viewFor(g, seat), { s: 1 }).card;
  // Last to play, line 6, a Train led: it holds Train 2 and Train 5, both at or under the line. Playing the 2 still
  // takes the hit when the others are over (the highest at or under), and keeps the middle card; greedy plays the 5.
  const keep = position({ hands: [['train-8', 'gun-1', 'fire-1', 'fire-2'], ['train-9', 'gun-2', 'fire-3', 'fire-4'], ['train-10', 'gun-3', 'fire-5', 'fire-6'], ['train-2', 'train-5', 'gun-4', 'fire-7']], leader: 0, ned: ['ned-6', 'ned-3', 'ned-4', 'ned-5'] });
  applyAction(keep, { type: 'play', card: 'train-8' }); // seats 1 and 2 hold one Train each: the engine plays them
  check('medium: last to play with a sure hit either way, it keeps the middle card (Train 2, not Train 5)', keep.toAct === 3 && med(keep, 3) === 'train-2' && getBot('greedy').chooseAction(viewFor(keep, 3), { s: 1 }).card === 'train-5');
  // Last to play, line 3, Train 8 already over: playing Train 6 (lower) would take the ricochet, Train 11 would not.
  const dodge = position({ hands: [['train-8', 'gun-1', 'fire-1', 'fire-2'], ['train-9', 'gun-2', 'fire-3', 'fire-4'], ['train-10', 'gun-3', 'fire-5', 'fire-6'], ['train-6', 'train-11', 'gun-4', 'fire-7']], leader: 0, ned: ['ned-3', 'ned-2', 'ned-4', 'ned-5'] });
  applyAction(dodge, { type: 'play', card: 'train-8' });
  check('medium: last to play, nothing at or under the line, it dodges the ricochet (Train 11, not Train 6)', dodge.toAct === 3 && med(dodge, 3) === 'train-11' && getBot('greedy').chooseAction(viewFor(dodge, 3), { s: 1 }).card === 'train-6');
  // Following with a chance to hit: the value of the cards is exposed and the choice is the best of them.
  const v = viewFor(dodge, 3);
  const legal = legalActionsFromView(v);
  const scores = mediumScores(ctxFromView(v), legal);
  check('medium: the scores it ranks by are one per legal card, the chosen card has the best', scores.length === legal.length && legal[scores.indexOf(Math.max(...scores))].card === med(dodge, 3));
  // The blind lead is a pure function of the view (its tie-break noise is the only randomness).
  const lead = position({ hands: [['train-3', 'train-9', 'gun-7', 'gun-2'], ['train-1', 'lantern-1', 'gun-1', 'fire-1'], ['train-2', 'lantern-2', 'gun-3', 'fire-2'], ['train-4', 'lantern-3', 'gun-4', 'fire-3']], leader: 0, ned: ['ned-4', 'ned-2', 'ned-3', 'ned-5'] });
  const picks = new Set();
  for (let s = 1; s <= 30; s++) picks.add(getBot('medium').chooseAction(viewFor(lead, 0), { s }).card);
  check('medium: leading blind it never reads the line (the same view gives a card from its own hand, whatever the noise)', [...picks].every((c) => lead.hands[0].includes(c)));
  const end = position({ players: 2, hands: [['train-1'], ['train-2']], leader: 0, ned: ['ned-2'] });
  applyAction(end, { type: 'play', card: 'train-1' });
  check('every bot: at a hand end the only action is continue, and every bot returns it', end.phase === 'handEnd' && ['easy', 'medium', 'hard', ...ARCHETYPES].every((id) => getBot(id).chooseAction(viewFor(end, end.toAct), { s: 1 }).type === 'continue'));
}

// ---------- 7. Archetypes on hand-built positions ----------
{
  const pick = (id, g, seat) => getBot(id).chooseAction(viewFor(g, seat), { s: 1 }).card;
  const lead = position({ hands: [['train-3', 'train-9', 'gun-7', 'gun-2'], ['train-1', 'lantern-1', 'gun-1', 'fire-1'], ['train-2', 'lantern-2', 'gun-3', 'fire-2'], ['train-4', 'lantern-3', 'gun-4', 'fire-3']], leader: 0, ned: ['ned-4', 'ned-2', 'ned-3', 'ned-5'] });
  check('greedy: leading blind it aims at a line of 7 (the highest card at or under 7)', pick('greedy', lead, 0) === 'gun-7');
  const nedFor = (line) => {
    const first = line === 7 ? 'ned-7-night' : `ned-${line}`;
    return [first, ...['ned-2', 'ned-3', 'ned-4', 'ned-5'].filter((x) => x !== first).slice(0, 3)];
  };
  const follow = (line, handOf1) => {
    const g = position({ hands: [['train-3', 'gun-5', 'fire-2', 'fire-4'], handOf1, ['train-1', 'lantern-2', 'gun-2', 'fire-5'], ['train-2', 'lantern-3', 'gun-3', 'fire-3']], leader: 0, ned: nedFor(line) });
    applyAction(g, { type: 'play', card: 'train-3' });
    return g;
  };
  const f6 = follow(6, ['train-4', 'train-8', 'train-6', 'gun-1']);
  check('greedy: following, it plays the highest legal card at or under the line', pick('greedy', f6, 1) === 'train-6');
  const f2 = follow(2, ['train-4', 'train-8', 'train-6', 'gun-1']);
  check('greedy: with nothing at or under the line it plays its lowest legal card', pick('greedy', f2, 1) === 'train-4');
  check('always-exact: it plays the card that lands exactly on the line (Train 6 on line 6), else it plays greedy (Train 4 on line 2)', pick('always-exact', f6, 1) === 'train-6' && pick('always-exact', f2, 1) === 'train-4');
  const f7 = follow(7, ['train-4', 'train-8', 'train-5', 'gun-1']);
  check('always-exact: with no exact card it plays the highest at or under the line (Train 5 on line 7)', pick('always-exact', f7, 1) === 'train-5');
  const exactLead = position({ hands: [['train-3', 'train-6', 'gun-12', 'gun-1'], ['train-1', 'lantern-1', 'gun-2', 'fire-1'], ['train-2', 'lantern-2', 'gun-3', 'fire-2'], ['train-4', 'lantern-3', 'gun-4', 'fire-3']], leader: 0 });
  check('always-exact: leading blind it aims at the average of the lines still to come (7 for the full deck) and plays the nearest card (Train 6)', pick('always-exact', exactLead, 0) === 'train-6');
  check('never-over: leading blind it plays its lowest card', pick('never-over', lead, 0) === 'gun-2');
  check('never-over: when it can hit, it plays the highest card that takes the hit (Train 6 on line 6)', pick('never-over', f6, 1) === 'train-6');
  check('never-over: when it cannot hit, it dumps its lowest legal card (Train 4 on line 2)', pick('never-over', f2, 1) === 'train-4');
  // A card at or under the line that would not take the hit (a higher one is already down) is a dump, not a hit.
  const beaten = position({ hands: [['train-5', 'gun-5', 'fire-2', 'fire-4'], ['train-1', 'train-4', 'train-3', 'gun-1'], ['lantern-1', 'lantern-2', 'gun-2', 'fire-5'], ['train-2', 'lantern-3', 'gun-3', 'fire-3']], leader: 0, ned: ['ned-6', 'ned-2', 'ned-3', 'ned-4'] });
  applyAction(beaten, { type: 'play', card: 'train-5' });
  check('never-over: with Train 5 already the best card at or under the line, nothing below it can hit, so it dumps its lowest card (Train 1)', beaten.toAct === 1 && pick('never-over', beaten, 1) === 'train-1' && pick('greedy', beaten, 1) === 'train-4');
  // Dawn-saver: Night -> lowest card; Dawn -> greedy.
  const night = follow(6, ['train-4', 'train-8', 'train-6', 'gun-1']);
  check('dawn-saver: while Night cards are turned it plays its lowest legal card', pick('dawn-saver', night, 1) === 'train-4');
  const dawnPos = position({ hands: [['train-3', 'gun-5', 'fire-2', 'fire-4'], ['train-4', 'train-8', 'train-10', 'gun-1'], ['train-1', 'lantern-2', 'gun-2', 'fire-5'], ['train-2', 'lantern-3', 'gun-3', 'fire-3']], leader: 0, ned: ['ned-10', 'ned-2', 'ned-3', 'ned-4'] });
  applyAction(dawnPos, { type: 'play', card: 'train-3' });
  check('dawn-saver: once a Dawn card is turned it plays like greedy (Train 10 on line 10)', pick('dawn-saver', dawnPos, 1) === 'train-10');
  const allNightGone = position({ hands: [['train-3', 'train-9', 'gun-7', 'gun-2'], ['train-1', 'lantern-1', 'gun-1', 'fire-1'], ['train-2', 'lantern-2', 'gun-3', 'fire-2'], ['train-4', 'lantern-3', 'gun-4', 'fire-3']], leader: 0, ned: ['ned-8', 'ned-9', 'ned-10', 'ned-11'], claimed: [['ned-2', 'ned-3', 'ned-4', 'ned-5'], ['ned-6'], ['ned-7-night'], []] });
  check('dawn-saver: leading with no Night card left, it plays greedy (the highest card at or under 7)', pick('dawn-saver', allNightGone, 0) === 'gun-7');
  check('archetypes: every one is offered: false', botLevels().filter((l) => ARCHETYPES.includes(l.id)).every((l) => l.offered === false));
}

// ---------- 8. only the view ----------
{
  const probeGame = createGame({ seed: 3, players: 4 });
  const FIELDS = new Set(Object.keys(viewFor(probeGame, 0)));
  const deepFreeze = (x) => { if (x && typeof x === 'object' && !Object.isFrozen(x)) { Object.freeze(x); for (const k of Object.keys(x)) deepFreeze(x[k]); } return x; };
  let violations = 0; let decisions = 0;
  const strict = (view) => new Proxy(deepFreeze(view), {
    get(target, key) {
      if (typeof key === 'string' && !FIELDS.has(key)) violations++;
      return target[key];
    },
  });
  for (const level of ['easy', 'medium', 'hard-fast', ...ARCHETYPES]) {
    for (const n of [3, 5]) {
      const st = createGame({ seed: deriveSeed('strict', level, n), players: n });
      const rngs = Array.from({ length: n }, (_, s) => makeRng(deriveSeed('strict-bot', s)));
      while (st.toAct !== null) {
        const seat = st.toAct;
        const act = botOf(level).chooseAction(strict(viewFor(st, seat)), rngs[seat]);
        decisions++;
        applyAction(st, act, { silent: true });
      }
    }
  }
  check(`view only: ${decisions} decisions by every bot on a frozen view that rejects any field outside the documented view`, violations === 0, `${violations} reads outside the view`);
  // Static: nothing but the state-reading paths of medium.js and hard.js (their own rollouts, on sampled worlds) may name hidden state.
  const src = (f) => readFileSync(new URL(`../src/bots/${f}`, import.meta.url), 'utf8');
  const HIDDEN = /\.(out|nedDeck|nedRemoved|deals|hands)\b/;
  const clean = ['archetypes.js', 'smart-core.js', 'random.js', 'index.js'].filter((f) => HIDDEN.test(src(f).replace(/\/\/.*$/gm, '')));
  check('view only: the archetypes, the core and Easy never name a hidden state field', clean.length === 0, clean.join(', '));
  const imports = readdirSync(new URL('../src/bots/', import.meta.url)).filter((f) => f.endsWith('.js')).filter((f) => /createGame|startGame|dealHand|from '\.\.\/engine\/state\.js'/.test(src(f)));
  check('view only: no bot starts or deals a game', imports.length === 0, imports.join(', '));
  // Voids and the unseen Ned cards come from the view alone.
  const g = createGame({ seed: 8, players: 3 });
  check('view only: the engine helpers Hard samples from read the view alone', same(shownVoids(viewFor(g, 0)), [[], [], []]) && nedUnseen(viewFor(g, 0)).length === 12);
}

// ---------- 9. Hard ----------
{
  check('hard: sample counts shrink as candidates grow, within the bounds', samplesFor(1) === HARD_SAMPLES && samplesFor(10) >= HARD_MIN_SAMPLES && samplesFor(10) <= HARD_SAMPLES && samplesFor(1000) === HARD_MIN_SAMPLES && HARD_MAX_ROLLOUTS >= HARD_MIN_SAMPLES * 12);
  const g = createGame({ seed: 31, players: 3 });
  const v = viewFor(g, g.toAct);
  const a = searchAction(v, { s: 3 }, { samples: 8 });
  const b = searchAction(v, { s: 3 }, { samples: 8 });
  check('hard: a search is reproducible from its rng, and scores one entry per legal action', sameAction(a.action, b.action) && a.scores.length === legalActionsFromView(v).length && same(a.scores, b.scores) && a.worlds === 8);
  const single = position({ players: 3, hands: [['train-5', 'gun-3'], ['train-3', 'gun-1'], ['train-2', 'gun-2']], leader: 0 });
  single.manualSeats = [1];
  applyAction(single, { type: 'play', card: 'train-5' }); // seat 1 must follow with its only Train
  check('hard: a single legal action is returned at once', single.toAct === 1 && searchAction(viewFor(single, 1), { s: 1 }).scores.length === 1 && searchAction(viewFor(single, 1), { s: 1 }).worlds === 0);

  // The sampled worlds are consistent with the view; the world copy leaves the original untouched.
  let consistent = true; let untouched = true; let worlds = 0; let voidsHeld = true;
  for (const n of COUNTS) {
    const st = createGame({ seed: deriveSeed('worlds', n), players: n });
    const rng = makeRng(deriveSeed('worlds-rng', n));
    const bot = getBot('medium');
    let count = 0;
    while (st.toAct !== null) {
      const seat = st.toAct;
      const view = viewFor(st, seat);
      if (st.phase !== 'handEnd' && legalActionsFromView(view).length > 1 && count++ % 3 === 0) {
        const w = determinise(samplingView(view), rng);
        worlds++;
        const plain = (x) => ({ ...x, handLog: 0 }); // the sampler drops earlier hands' trick detail
        if (!same(plain(viewFor(w, seat)), plain(view))) consistent = false;
        // every other seat's sampled hand honours the voids the view shows
        const voids = shownVoids(view);
        for (let s = 0; s < n; s++) if (s !== seat) for (const c of w.hands[s]) if (voids[s].includes(c.slice(0, c.indexOf('-')))) voidsHeld = false;
        // Hard's deck sampling respects the public counts
        if (w.nedDeck.length !== view.nightLeft + view.dawnLeft || !same(w.innHeld, view.innHeld) || w.innPile !== view.innPile || !same(w.gameCensures, view.gameCensures)) consistent = false;
        const before = JSON.stringify(w);
        const copy = cloneWorld(w);
        for (const act of getValidActions(copy).slice(0, 2)) {
          const c2 = cloneWorld(w);
          applyAction(c2, act, { silent: true });
          while (c2.toAct !== null) applyAction(c2, mediumPolicy(c2), { silent: true });
        }
        if (JSON.stringify(w) !== before || !copy) untouched = false;
      }
      applyAction(st, bot.chooseAction(view, rng), { silent: true });
    }
  }
  check(`hard: ${worlds} sampled worlds show the same view as the real game, with the public deck counts`, consistent);
  check('hard: no sampled hand holds a suit its seat has shown it lacks', voidsHeld);
  check('hard: playing a copy of a world out to the end of the hand leaves the original world unchanged', untouched);

  // The caller's clock.
  const early = searchAction(v, { s: 3 }, { samples: 8, expired: () => true });
  const medChoice = chooseMediumFromView(v);
  check('hard: a clock that has already run out gives Medium\'s choice with no worlds searched', sameAction(early.action, medChoice) && early.worlds === 0);
  let ticks = 0;
  const partial = searchAction(v, { s: 3 }, { samples: 20, expired: () => ++ticks > HARD_MIN_WORLDS_ON_TIMEOUT });
  check('hard: a clock that runs out mid-search uses the worlds done so far', partial.worlds === HARD_MIN_WORLDS_ON_TIMEOUT);
  check('hard: the time budget and fallback are named constants', HARD_TIME_BUDGET_MS > 500 && HARD_TARGET_P95_MS > HARD_TARGET_P50_MS && getBot('hard').fallback === 'medium');

  // The Web Worker path: the registry loads and answers in a worker thread, and answers as the main thread does.
  const viaWorker = (task) => new Promise((resolve, reject) => {
    const code = 'const { parentPort, workerData } = require("node:worker_threads");'
      + 'import(workerData.url).then((m) => { const bot = m.getBot(workerData.task.level); const r = { s: workerData.task.rng.s };'
      + 'let n = 0; const act = bot.chooseAction(workerData.task.view, r, { expired: () => ++n > 100000 }); parentPort.postMessage({ action: act, rng: r }); })'
      + '.catch((e) => parentPort.postMessage({ error: String(e) }));';
    const w = new Worker(code, { eval: true, workerData: { url: new URL('../src/bots/index.js', import.meta.url).href, task } });
    w.once('message', (m) => { w.terminate(); resolve(m); });
    w.once('error', reject);
  });
  {
    let agree = true; let asked = 0;
    const st = createGame({ seed: 'worker', players: 4 });
    const rng = makeRng('worker-bot');
    while (st.toAct !== null && asked < 6) {
      const seat = st.toAct;
      const view = viewFor(st, seat);
      if (st.phase !== 'handEnd' && legalActionsFromView(view).length > 1) {
        for (const level of ['hard', 'medium']) {
          const here = { s: 4242 + asked };
          const main = getBot(level).chooseAction(view, here, { expired: () => false });
          const got = await viaWorker({ level, view, rng: { s: 4242 + asked } });
          if (got.error || !sameAction(got.action, main) || got.rng.s !== here.s) agree = false;
        }
        asked++;
      }
      applyAction(st, getBot('medium').chooseAction(view, rng), { silent: true });
    }
    check('hard: in a worker thread the registry loads without a browser and Hard and Medium answer as on the main thread', asked >= 3 && agree);
  }

  // Time per decision at the real budget, at every count: percentiles over several games.
  const times = {};
  for (const n of COUNTS) {
    const ms = [];
    for (let game = 0; game < (FULL ? 4 : 1); game++) {
      const st = createGame({ seed: deriveSeed('time', n, game), players: n });
      const rngs = Array.from({ length: n }, (_, s) => makeRng(deriveSeed('time-bot', n, game, s)));
      while (st.toAct !== null) {
        const seat = st.toAct;
        const view = viewFor(st, seat);
        const many = legalActionsFromView(view).length > 1;
        const t0 = process.hrtime.bigint();
        const act = getBot('hard').chooseAction(view, rngs[seat]);
        const took = Number(process.hrtime.bigint() - t0) / 1e6;
        if (many) ms.push(took);
        applyAction(st, act, { silent: true });
      }
    }
    ms.sort((x, y) => x - y);
    const q = (p) => ms[Math.min(ms.length - 1, Math.floor(p * ms.length))];
    times[n] = { n: ms.length, p50: q(0.5), p95: q(0.95), max: ms[ms.length - 1] };
  }
  for (const n of COUNTS) console.log(`  info: Hard decision time at ${n}p over ${times[n].n} decisions: p50 ${times[n].p50.toFixed(1)} ms, p95 ${times[n].p95.toFixed(1)} ms, max ${times[n].max.toFixed(1)} ms (targets p50 ${HARD_TARGET_P50_MS}, p95 ${HARD_TARGET_P95_MS})`);
  check('hard: p50 and p95 decision times are inside the named targets at every player count', COUNTS.every((n) => times[n].p50 <= HARD_TARGET_P50_MS && times[n].p95 <= HARD_TARGET_P95_MS), COUNTS.map((n) => `${n}p ${times[n].p50.toFixed(0)}/${times[n].p95.toFixed(0)}`).join(' '));
  check('hard: no decision passes the browser time budget', COUNTS.every((n) => times[n].max < HARD_TIME_BUDGET_MS), COUNTS.map((n) => times[n].max.toFixed(0)).join(' '));
}

// ---------- 10. strength ----------
{
  const MV = FULL ? { 2: 2000, 3: 2000, 4: 2000, 5: 2000 } : { 2: 400, 3: 400, 4: 400, 5: 400 };
  const mediumRuns = {};
  for (const n of COUNTS) {
    const r = await strengthRun({ strong: 'medium', opp: 'easy', n, games: MV[n], tag: 'm-v-e', threads: threadsForTests });
    mediumRuns[n] = r;
    console.log(`  ${strengthLine('Medium v Easy', n, r)}`);
    check(`strength: one Medium against Easy wins clearly more than a fair share at ${n} players (z > 4)`, r.z > 4, `${r.win.toFixed(3)} z ${r.z.toFixed(1)}`);
  }
  const HV = FULL ? { 2: 600, 3: 600, 4: 500, 5: 400 } : { 2: 60, 3: 90, 4: 90, 5: 150 }; // 5p has the thinnest edge (about 37% v 20%), so it gets the most games
  const hardRuns = {};
  for (const n of COUNTS) {
    const r = await strengthRun({ strong: 'hard', opp: 'medium', n, games: HV[n], tag: 'h-v-m', threads: threadsForTests });
    hardRuns[n] = r;
    console.log(`  ${strengthLine('Hard v Medium', n, r)}`);
    check(`strength: one Hard against Medium wins more than a fair share at ${n} players (z > ${FULL ? 3 : 1.5})`, r.z > (FULL ? 3 : 1.5), `${r.win.toFixed(3)} z ${r.z.toFixed(1)}`);
  }
  check('strength: Easy < Medium < Hard at every player count (each stronger level beats the one below, above 1/n)', COUNTS.every((n) => mediumRuns[n].win > 1 / n && hardRuns[n].win > 1 / n));
  // Honest v leaky Medium (reported, not asserted: the design asks for the numbers, not a winner).
  const HL = FULL ? 20000 : 1500;
  for (const n of COUNTS) {
    const honest = await strengthRun({ strong: 'medium', opp: 'medium-leaky', n, games: HL, tag: 'h-v-l', threads: threadsForTests });
    const leaky = await strengthRun({ strong: 'medium-leaky', opp: 'medium', n, games: HL, tag: 'l-v-h', threads: threadsForTests });
    console.log(`  ${strengthLine('honest Medium v leaky Medium', n, honest)}`);
    console.log(`  ${strengthLine('leaky Medium v honest Medium', n, leaky)}`);
    check(`strength: honest Medium is not hopeless against the original's leaky bot at ${n} players (a seat of its own wins at least 80% of a fair share)`, honest.win >= 0.8 / n, `${honest.win.toFixed(3)}`);
  }
}

done();
