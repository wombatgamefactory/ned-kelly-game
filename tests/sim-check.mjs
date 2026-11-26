// sim-check.mjs - the simulator is deterministic and its records are consistent (a few seconds).
// Same seed twice gives identical JSON (also across worker threads); every game plays the right number of
// hands and the records agree with the engine's own totals and winners; the new per-hand measures obey the
// conservation rules (the Royal Commission censures exactly the seats on the most ricochets); bad arguments are
// refused (there are no --variant flags); --const is restored after a run and its short forms parse; a few sanity
// reference numbers from the Python reference with the Inn pile (the rules of record); the report, the measures and the
// cross-check against it run.
// Semantics: PERMANENTLY GREEN. Exit 1 on any failure.

import { writeFileSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs, runSim, runSimThreaded } from './sim.mjs';
import { report, conceptTable, conceptCheck, tableKind, winnersOf, summarise, ratio, pearson, chiP } from './sim-report.mjs';
import { CONSTANTS, rewardFor } from '../src/engine/index.js';
import { suite } from './lib.mjs';

const { check, done } = suite('sim-check');
const run = (argv) => runSim(parseArgs(argv));
const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
const sum = (xs) => xs.reduce((s, x) => s + x, 0);

// ---- determinism, termination, consistency ----
for (const argv of [
  ['--players=2', '--seats=easy', '--games=60', '--seed=7'],
  ['--players=3', '--seats=medium,greedy,easy', '--games=60', '--seed=7', '--jitter=10'],
  ['--players=4', '--seats=medium-leaky,always-exact,never-over,dawn-saver', '--games=60', '--seed=9'],
  ['--players=5', '--seats=medium', '--games=40', '--seed=3'],
  ['--players=3', '--seats=hard:2,medium,random', '--games=6', '--seed=4'],
  ['--players=4', '--seats=medium-leaky,greedy*3', '--games=40', '--seed=11'],
]) {
  const a = JSON.stringify(run(argv));
  const b = JSON.stringify(run(argv));
  const tag = argv.slice(0, 3).join(' ');
  check(`same seed, same JSON (${tag})`, a === b);
  const games = JSON.parse(a);
  const p = parseArgs(argv);
  const n = p.players;
  check(`${tag}: one hand per player (3 at 2 players)`, games.every((g) => g.h.length === (n === 2 ? 3 : n)));
  check(`${tag}: hand scores add up to the totals`, games.every((g) => g.tot.every((t, s) => g.h.reduce((x, h) => x + h.s[s], 0) === t)));
  check(`${tag}: Ned cards claimed + unclaimed = the tricks of the hand`, games.every((g) => g.h.every((h) => h.nc.reduce((x, y) => x + y, 0) + h.un === h.tp)));
  check(`${tag}: the winners are the top total, then the fewest censures, and the report agrees`, games.every((g) => {
    const w = winnersOf(g);
    return JSON.stringify(w.withTb) === JSON.stringify(g.win) && JSON.stringify(w.tied) === JSON.stringify(g.tied) && g.tb === (g.win.length < g.tied.length);
  }));
  // the new measures
  const hands = games.flatMap((g) => g.h);
  check(`${tag}: one Inn card a trick: Inn cards held + left in the middle = the tricks; ricochets (events) at most the tricks; the most is the biggest held`, hands.every((h) => sum(h.ih) + h.il === h.tp && sum(h.rs) === h.rc && h.rc <= h.tp && h.tp <= 12 && h.mr === Math.max(...h.ih) && h.il >= 0));
  check(`${tag}: a ricochet takes at least 1 and at most all the tricks' cards; takes of 2+ are ricochets; the biggest take is at most the tricks`, hands.every((h) => h.bt <= h.tp && h.mt <= h.rc && (h.rc === 0 ? h.bt === 0 : h.bt >= 1) && h.bt <= sum(h.ih) && (h.mt > 0) === (h.bt >= 2)));
  check(`${tag}: the Royal Commission censures exactly the seats holding the most Inn cards (ties all, nobody at 0), and a tie is two or more censured`, hands.every((h) => h.cs.every((c, s) => c === (h.mr > 0 && h.ih[s] === h.mr ? 1 : 0)) && h.tm === (sum(h.cs) > 1 ? 1 : 0) && (h.mr > 0 || sum(h.cs) === 0)));
  check(`${tag}: the last 3 tricks: dead tricks + ricochet tricks = 3; the cards taken in them are at most the hand's; a change needs a take in them`, hands.every((h) => h.ld >= 0 && h.ld <= 3 && h.lk <= sum(h.ih) && (h.lc === 0 || h.lk > 0) && (h.ld === 3 ? h.lk === 0 : h.lk >= 1)));
  check(`${tag}: a game's censures by seat are the sum over its hands, and the scores are the rewards less 500 for a censure`, games.every((g) => g.cen.every((c, s) => c === g.h.reduce((x, h) => x + h.cs[s], 0))) && hands.every((h) => h.s.every((sc, s) => sc + 500 * h.cs[s] >= 0 && (sc + 500 * h.cs[s]) % 100 === 0)));
  check(`${tag}: hits + standing = tricks; leader hits and exact hits are hits; pile hits are hits`, hands.every((h) => h.lh <= h.tp - h.st && h.ex <= h.tp - h.st && h.pp <= h.tp - h.st && h.mp <= h.tp));
  check(`${tag}: hand strength is the sum of the numbers dealt (each seat has handSize cards, 1-12)`, hands.every((h) => h.str.every((x) => x >= h.tp && x <= 12 * h.tp)));
  check(`${tag}: 10-12 plays split Night/Dawn; hits and ricochets of them are bounded by plays; none hits at Night`, hands.every((h) => h.hi[1] === 0 && h.hi[1] <= h.hi[0] && h.hi[2] <= h.hi[0] && h.hi[4] <= h.hi[3] && h.hi[5] <= h.hi[3]));
  check(`${tag}: follower counts: (players - 1) per trick; void and forced are subsets; legal <= hand`, hands.every((h) => h.fo[0] === (n - 1) * h.tp && h.fo[1] <= h.fo[0] && h.fo[2] <= h.fo[1] && h.fo[5] <= h.fo[0] && h.fo[4] <= h.fo[0] && h.fo[6] <= h.fo[7]));
}
check('different seeds differ', JSON.stringify(run(['--games=30', '--seed=1', '--seats=easy'])) !== JSON.stringify(run(['--games=30', '--seed=2', '--seats=easy'])));
{
  const a = parseArgs(['--players=4', '--seats=medium,easy,easy,easy', '--games=24', '--seed=5']);
  const serial = JSON.stringify(runSim(a));
  const threaded = JSON.stringify((await runSimThreaded({ ...a, threads: 3 })).games);
  check('worker threads give the same games as one thread', serial === threaded);
  const rot = runSim(a);
  check('seat rotation moves the bot list', rot[0].lv[0] === 'medium' && rot[1].lv[3] === 'medium' && rot[1].lv[0] === 'easy');
  const fixed = runSim({ ...a, rotate: false });
  check('--rotate=0 keeps the seats as listed', fixed.every((g) => g.lv[0] === 'medium' && g.lv[1] === 'easy'));
  const star = parseArgs(['--players=5', '--seats=hard,easy*4']);
  check('name*k repeats a seat', JSON.stringify(star.seats) === JSON.stringify(['hard', 'easy', 'easy', 'easy', 'easy']));
}

// ---- --const ----
{
  const before = JSON.stringify(CONSTANTS);
  const a = parseArgs(['--players=4', '--seats=medium', '--games=10', '--seed=1', '--const.CENSURE_COST=1000']);
  const g = run(['--players=4', '--seats=medium', '--games=10', '--seed=1', '--const.CENSURE_COST=1000']);
  check('--const changes the rules for the run (a censure costs 1000)', a.consts.CENSURE_COST === 1000 && g.some((x) => x.h.some((h) => h.cs.some((k) => k > 0))) && g.every((x) => x.h.every((h) => h.s.every((sc, s) => sc + 1000 * h.cs[s] >= 0 && (sc + 1000 * h.cs[s]) % 100 === 0 /* score = rewards - 1000 per censure */))));
  check('--const is restored after the run', JSON.stringify(CONSTANTS) === before);
  const t = parseArgs(['--const.REWARD_TIERS=5:100,9:200,12:600']);
  check('--const.REWARD_TIERS short form parses', JSON.stringify(t.consts.REWARD_TIERS) === JSON.stringify([{ upTo: 5, reward: 100 }, { upTo: 9, reward: 200 }, { upTo: 12, reward: 600 }]));
  const big = run(['--players=3', '--seats=medium', '--games=20', '--seed=2', '--const.REWARD_TIERS=5:100,9:200,12:600']);
  const small = run(['--players=3', '--seats=medium', '--games=20', '--seed=2']);
  check('a richer top tier pays more per hand', mean(big.flatMap((x) => x.h.flatMap((h) => h.s))) > mean(small.flatMap((x) => x.h.flatMap((h) => h.s))));
  check('--const.REWARD_TIERS is restored', JSON.stringify(CONSTANTS) === before && rewardFor(12, { rewardTiers: CONSTANTS.REWARD_TIERS }) === 300);
  const dear = run(['--players=3', '--seats=medium', '--games=20', '--seed=2', '--const.CENSURE_COST=900']);
  const cheap = run(['--players=3', '--seats=medium', '--games=20', '--seed=2', '--const.CENSURE_COST=100']);
  check('a dearer censure costs more per hand (the cost is read from the run\'s constants)', mean(dear.flatMap((x) => x.h.flatMap((h) => h.s))) < mean(cheap.flatMap((x) => x.h.flatMap((h) => h.s))));
}

// ---- refusals ----
{
  let threw = 0;
  const bad = [['--variant.TRUMP=red'], ['--variant.NOPE=1'], ['--seats=genius'], ['--players=6'], ['--players=1'], ['--players=4', '--seats=easy,easy'], ['--const.NOPE=1'], ['--const.HOSTAGE_COST=300'], ['--const.INN_HOSTAGES=4'], ['--const.CENSURE_COST=lots'], ['--const.REWARD_TIERS=5-100'], ['--bogus=1'], ['--threads=9'], ['--threads=0']];
  for (const b of bad) {
    try { parseArgs(b); } catch { threw++; }
  }
  check('variants (none exist), bad bots, counts, constants (the old hostage ones included), options and more than 8 threads are refused', threw === bad.length, `${threw}/${bad.length}`);
}

// ---- sanity numbers (the Python reference with the Inn pile; wide ranges, a few hundred games) ----
{
  const games = run(['--players=4', '--seats=medium', '--games=200', '--seed=1']);
  const hands = games.flatMap((g) => g.h);
  check('4p medium: 11 tricks a hand, scores in whole hundreds, at most 11 Inn cards in a hand', hands.every((h) => h.tp === 11) && hands.flatMap((h) => h.s).every((x) => x % 100 === 0) && hands.every((h) => sum(h.ih) <= 11));
  const hits = mean(hands.map((h) => h.tp - h.st)); const rico = mean(hands.map((h) => h.rc));
  check('4p medium: about 10.8 hits and 7.5 ricochets a hand (Python, Inn pile: 7.5 ricochets)', hits > 10.3 && hits < 11 && rico > 6.9 && rico < 8.1, `${hits.toFixed(2)}, ${rico.toFixed(2)}`);
  const taken = mean(hands.map((h) => sum(h.ih)));
  check('4p medium: about 10 Inn cards taken a hand and 0.9 left in the middle (Python, Inn pile: 10.1 and 0.9)', taken > 9.3 && taken < 11 && mean(hands.map((h) => h.il)) > 0.6 && mean(hands.map((h) => h.il)) < 1.2, `${taken.toFixed(2)}`);
  const pen = mean(hands.flatMap((h) => h.cs.map((c) => c * 500)));
  check('4p medium: the Commission takes about £144 a player-hand (1.15 censured a hand of 4) and censures somebody in nearly every hand', pen > 110 && pen < 190 && mean(hands.map((h) => (h.mr > 0 ? 1 : 0))) > 0.9, `${pen.toFixed(0)}`);
  const leaky = run(['--players=3', '--seats=medium-leaky', '--games=300', '--seed=1']);
  const lh = mean(leaky.flatMap((g) => g.h.map((h) => h.lh / h.tp)));
  check('3p leaky Medium: the leader hits under a third of the tricks (Python: 29%, base 33%; the pile does not touch the hit)', lh > 0.24 && lh < 0.34, lh.toFixed(3));
  const vs = run(['--players=3', '--seats=medium-leaky,greedy,greedy', '--games=300', '--seed=1']);
  const smart = mean(vs.map((g) => (g.lv.map((l, s) => (l === 'medium-leaky' && g.tied.includes(s) ? 1 / g.tied.length : 0)).reduce((a, b) => a + b, 0))));
  check('3p leaky Medium v two Greedy beats the 1/3 base (Python, Inn pile: 51%)', smart > 0.42 && smart < 0.62, smart.toFixed(3));
}

// ---- the report, the measures, the concept cross-check, the statistics helpers ----
{
  const dir = mkdtempSync(join(tmpdir(), 'sim-check-'));
  try {
    const mk = (name, argv) => {
      const a = parseArgs(argv);
      const f = join(dir, name);
      writeFileSync(f, JSON.stringify({ meta: { players: a.players, seats: a.seats, rotate: true, jitter: 0, consts: {}, censureCost: 500 }, games: runSim(a) }));
      return f;
    };
    const f = mk('a.json', ['--players=3', '--seats=medium,greedy,easy', '--games=40', '--seed=1']);
    const text = report([f], { measures: true });
    check('report prints the summary, the hand measures and the bot table', /tie for 1st/.test(text) && /Hand measures/.test(text) && /Win % by bot/.test(text) && /still shared/.test(text) && /censures per hand/.test(text) && /tie for the most/.test(text) && /10-12 card/.test(text) && !/Hostage|Inn luck/.test(text));
    const s = summarise(JSON.parse(JSON.stringify({ meta: { players: 3, censureCost: 500 }, games: run(['--players=3', '--seats=medium', '--games=30', '--seed=1']) })));
    check('summarise: the censure share of score variance is a fraction, the penalty mean is below the cost, the strength r is a correlation', s.commission.share >= 0 && s.commission.share <= 1 && s.commission.penMean >= 0 && s.commission.penMean <= 500 && s.commission.penMax <= 500 && Math.abs(s.strength.r) <= 1);
    check('summarise: censures per hand, ties for the most and nobody-censured hands are consistent', s.censures.every((c, i) => c >= (s.mostRicochets[i] > 0 ? 1 : 0) && (c > 1) === (s.tieMost[i] === 1) && (s.noneCensured[i] === 1) === (c === 0)));
    const g1 = mk('b.json', ['--players=3', '--seats=medium-leaky', '--games=30', '--seed=1']);
    const g2 = mk('c.json', ['--players=3', '--seats=medium-leaky,greedy,greedy', '--games=30', '--seed=1']);
    const g3 = mk('d.json', ['--players=3', '--seats=medium-leaky,random,random', '--games=30', '--seed=1']);
    const g4 = mk('e.json', ['--players=3', '--seats=greedy', '--games=30', '--seed=1']);
    const kinds = [g1, g2, g3, g4].map((x) => tableKind(JSON.parse(readFileSync(x, 'utf8')).meta));
    check('concept cross-check recognises the four table kinds', JSON.stringify(kinds) === JSON.stringify(['smart', 'v-greedy', 'v-random', 'greedy']), kinds.join(','));
    const rows = conceptCheck([g1, g2, g3, g4]);
    check('concept cross-check gives a row per Python reference number (10 for the all-smart table + 1 for smart v greedy, at one count)', rows.length === 11 && rows.every((r) => Number.isFinite(r.est) && Number.isFinite(r.z)), String(rows.length));
    check('concept cross-check prints IN/OUT for each number', /IN|OUT/.test(conceptTable([g1, g2, g3, g4])));
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const r = ratio([1, 2, 3], [2, 4, 6]);
  check('ratio of sums: 0.5 with no spread', Math.abs(r.est - 0.5) < 1e-9 && r.se < 1e-9);
  check('pearson: a straight line is 1', Math.abs(pearson([1, 2, 3, 4], [2, 4, 6, 8]).r - 1) < 1e-9);
  check('chi-square tail: p(3.84, 1 df) about 0.05 and p(5.99, 2 df) about 0.05', Math.abs(chiP(3.84, 1) - 0.05) < 0.003 && Math.abs(chiP(5.99, 2) - 0.05) < 0.003);
}

done();
