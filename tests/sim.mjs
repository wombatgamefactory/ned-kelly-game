// sim.mjs - headless bot-v-bot simulator for Ned Kelly balance work.
//
//   node tests/sim.mjs --players=4 --seats=medium,hard,easy,medium --games=2000 --seed=1
//        [--rotate=1] [--jitter=5] [--threads=8] [--const.CENSURE_COST=300] [--out=path]
//
//  --players=2..5       table size. Default: the number of --seats entries (or 4).
//  --seats=a,b,c,d      bot per seat. One entry fills every seat. Default: medium for every seat.
//                       Ids from the bot registry: easy | medium | hard, the archetypes
//                       (greedy | always-exact | never-over | dawn-saver | random), plus
//                         medium-leaky  Medium with the original Python simulator's two extra facts (the left-out
//                                       cards and the lines still in the Ned deck): the setting of the original simulator.
//                                       It reads the full state, so it is a simulator-only seat, never a UI level.
//                         hard:N        Hard at N sampled worlds per decision (plain "hard" = the real budget)
//   Seat positions are listed from seat 0; with --rotate=1 the list is rotated one place every game.
//   `name*k` repeats a seat k times: --seats=medium-leaky,greedy*3 is one Medium against three Greedy at 4 players.
//  --games=N            games to play.
//  --seed=S             run seed; game i uses deriveSeed(S, 'game', i); bot and jitter streams are separate
//                       from the game's deal RNG, so a bot's choices never change the deals.
//  --rotate=1|0         1 (default): in game i seat s plays the bot listed at (s + i) mod n, so a bot's strength
//                       is spread over every seat and seat effects cancel out of bot results. 0: list used as given.
//  --jitter=N           N percent chance per decision of playing a random legal action instead of the bot's choice.
//  --const.NAME=VALUE   a probe of the engine's CONSTANTS object, for THIS RUN ONLY (never in the UI). Numbers and
//                       JSON are parsed, e.g. --const.CENSURE_COST=300 (what the Royal Commission takes from each seat with the
//                       most ricochets; the rules of record are 500).
//                       The reward tiers also take a short form: --const.REWARD_TIERS=5:100,9:200,12:300
//                       (line at or under 5 pays 100, ... in whole pounds). There are NO --variant flags: the game has
//                       no Playtest switches (rules code is always 'std').
//  --threads=N          worker threads (default 1, at most 8). Results are identical for any N: games are independent.
//  --out=path           JSON output (default tests/tmp/sim-<auto-name>.json).
//
// Heavy runs: use a CPU cap and at most 8 threads, e.g.
//   node tests/sim.mjs --players=4 --seats=medium-leaky,greedy --games=10000 --threads=8
//
// Deterministic for a fixed argument list: the JSON holds no clock values (timing goes to stderr).
//
// Record per game (compact; explained in sim-report.mjs):
//   n, lv (bot by seat), fd (first dealer), tot (final totals, pounds), cen (censures by seat over the
//   game: the tiebreak), win (winners after the tiebreak), tied (seats on the top total), tb (the tiebreak
//   separated them),
//   h: one entry per hand { s scores, nc Ned cards claimed by seat, ih Inn cards held by seat at the hand end,
//     rs ricochets (events) by seat, cs 1 for each seat the Royal Commission censured (0 otherwise), mr the most Inn
//     cards any seat holds, tm 1 when two or more seats tied for the most (all censured), il Inn cards left in the
//     middle (they count for nobody), bt the biggest take by one ricochet, mt ricochets that took 2 or more Inn cards,
//     ld of the last 3 tricks how many had nobody over the line, lk Inn cards taken in the last 3 tricks, lc 1 when the
//     last 3 tricks changed who is censured, tp tricks played,
//     st standing tricks, un Ned cards unclaimed at the end, str hand strength by seat (sum of the numbers dealt),
//     rc tricks with a ricochet, lh tricks hit by the trick's leader, ex exact-line hits, pp hits that took a pile of 2+,
//     mp biggest pile taken, uv unclaimed value, ti tricks where the tie rule decided,
//     hi [Night plays, hits, ricochets, Dawn plays, hits, ricochets] of the 10-12 cards,
//     fo follower counts [followers, void, void hits, non-void hits, must-follow narrowed the choice,
//        only one legal card (hand > 1), legal cards summed, hand size summed, hits by an off-suit card],
//     rp the reward pool (pounds on the Ned cards turned), ml the highest line turned, xl the most tricks led by one seat }.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import {
  createGame, applyAction, viewFor, legalActionsFromView, makeRng, deriveSeed, rngInt, rngNext,
  CONSTANTS, cardSuit, cardValue, rewardFor,
} from '../src/engine/index.js';
import { getBot, botLevels } from '../src/bots/index.js';
import { searchAction } from '../src/bots/hard.js';
import { mediumActionFromState } from '../src/bots/medium.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const SELF = fileURLToPath(import.meta.url);

export const MAX_THREADS = 8;

// ---------- bots ----------
const isHardN = (id) => /^hard:\d+$/.test(id);
const LEAKY = 'medium-leaky';

/** The view-based bot object for a --seats name (not for medium-leaky, which reads the full state). */
export function simBot(id) {
  if (isHardN(id)) { const samples = Number(id.slice(5)); return { id, chooseAction: (view, rng) => searchAction(view, rng, { samples }).action }; }
  return getBot(id);
}

// ---------- arguments ----------
/** --const.REWARD_TIERS=5:100,9:200,12:300  ->  [{ upTo: 5, reward: 100 }, ...] */
function parseTiers(val) {
  return val.split(',').map((p) => {
    const m = /^(\d+):(\d+)$/.exec(p.trim());
    if (!m) throw new Error(`REWARD_TIERS short form is upTo:reward,upTo:reward (got "${val}")`);
    return { upTo: Number(m[1]), reward: Number(m[2]) };
  });
}

export function parseArgs(argv) {
  const a = { players: null, seats: null, games: 1000, seed: 1, jitter: 0, rotate: true, threads: 1, out: null, consts: {} };
  for (const raw of argv) {
    const m = /^--([^=]+)=(.*)$/.exec(raw);
    if (!m) throw new Error(`Bad argument "${raw}" (use --name=value)`);
    const [, key, val] = m;
    if (key.startsWith('const.')) {
      const name = key.slice(6);
      if (!(name in CONSTANTS)) throw new Error(`Unknown constant "${name}". Known: ${Object.keys(CONSTANTS).join(', ')}`);
      if (name === 'REWARD_TIERS' && /^\d+:\d+/.test(val)) a.consts[name] = parseTiers(val);
      else { try { a.consts[name] = JSON.parse(val); } catch { throw new Error(`--const.${name} must be a number or JSON (got "${val}")`); } }
    } else if (key === 'seats') a.seats = val.split(',').map((s) => s.trim()).filter(Boolean).flatMap((s) => { const r = /^(.+)\*(\d+)$/.exec(s); return r ? Array(Number(r[2])).fill(r[1]) : [s]; });
    else if (key === 'out') a.out = val;
    else if (key === 'rotate') a.rotate = !['0', 'false', 'no'].includes(val);
    else if (['players', 'games', 'jitter', 'threads'].includes(key)) {
      a[key] = Number(val);
      if (!Number.isFinite(a[key])) throw new Error(`--${key} must be a number`);
    } else if (key === 'seed') a.seed = /^\d+$/.test(val) ? Number(val) : val;
    else throw new Error(`Unknown option --${key} (this game has no --variant flags)`);
  }
  if (!a.seats) a.seats = ['medium'];
  if (a.players === null) a.players = a.seats.length > 1 ? a.seats.length : 4;
  if (![2, 3, 4, 5].includes(a.players)) throw new Error('--players must be 2, 3, 4 or 5');
  if (a.seats.length === 1) a.seats = Array(a.players).fill(a.seats[0]);
  if (a.seats.length !== a.players) throw new Error(`--seats lists ${a.seats.length} bots for ${a.players} players`);
  const known = botLevels().map((l) => l.id);
  for (const s of a.seats) if (!known.includes(s) && !isHardN(s) && s !== LEAKY) throw new Error(`--seats: unknown bot "${s}" (${[...known, LEAKY].join(', ')}, hard:N)`);
  if (a.jitter < 0 || a.jitter > 100) throw new Error('--jitter is a percentage 0..100');
  if (!Number.isInteger(a.games) || a.games < 1) throw new Error('--games must be a positive integer');
  if (!Number.isInteger(a.threads) || a.threads < 1 || a.threads > MAX_THREADS) throw new Error(`--threads must be 1..${MAX_THREADS} (machine rule: at most 8 per run)`);
  return a;
}

function defaultOut(a) {
  const tag = (o) => Object.entries(o).map(([k, v]) => `${k.toLowerCase().replace(/_/g, '-')}-${typeof v === 'object' ? v.map((t) => `${t.upTo}x${t.reward}`).join('_') : v}`).join('-');
  const consts = tag(a.consts);
  const who = [...new Set(a.seats)].length === 1 ? `all-${a.seats[0]}` : a.seats.join('-');
  const name = `sim-${a.players}p-${who.replace(/:/g, '')}-n${a.games}-s${a.seed}${a.rotate ? '' : '-fixed'}${a.jitter ? `-j${a.jitter}` : ''}${consts ? `-${consts}` : ''}.json`;
  return resolve(HERE, 'tmp', name.toLowerCase());
}

// ---------- recording ----------
const sum = (xs) => xs.reduce((s, x) => s + x, 0);

/** The per-hand measures, rebuilt from the hand's finished trick records (a hand is played out completely). */
export function recordHand(h, params) {
  const n = h.seats.length;
  const tricks = h.tricks;
  // Each seat plays exactly one card per trick, so its hand at trick i is the cards it plays from i on.
  const cardsBy = Array.from({ length: n }, () => []);
  for (const t of tricks) for (const p of t.plays) cardsBy[p.seat].push(p.card);
  const str = cardsBy.map((cs) => sum(cs.map(cardValue)));

  let rc = 0; let lh = 0; let ex = 0; let pp = 0; let mp = 0; let ti = 0;
  const hi = [0, 0, 0, 0, 0, 0];
  const fo = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  let rp = 0; let ml = 0;
  let bt = 0; let mt = 0; let ld = 0; let lk = 0; let lc = 0;
  const held = new Array(n).fill(0);
  const mostSet = () => { const top = Math.max(...held); return top > 0 ? held.map((c, s) => (c === top ? s : -1)).filter((s) => s >= 0).join() : ''; };
  let before = '';
  const leads = new Array(n).fill(0);
  tricks.forEach((t, i) => {
    rp += rewardFor(t.line, params); ml = Math.max(ml, t.line); leads[t.leader]++;
    if (t.hit) {
      if (t.hit.seat === t.leader) lh++;
      if (t.hit.exact) ex++;
      if (t.pileTaken.length >= 2) pp++;
      mp = Math.max(mp, t.pileTaken.length);
      if (cardSuit(t.hit.card) !== t.ledSuit) fo[8]++;
    }
    if (t.tie.hit || t.tie.ricochet) ti++;
    if (i === tricks.length - 3) before = mostSet(); // the Commission's picture before the last 3 tricks
    if (t.ricochet) {
      rc++;
      held[t.ricochet.seat] += t.ricochet.took;
      bt = Math.max(bt, t.ricochet.took);
      if (t.ricochet.took >= 2) mt++;
    }
    if (i >= tricks.length - 3) { if (t.ricochet) lk += t.ricochet.took; else ld++; }
    const base = t.deck === 'night' ? 0 : 3;
    t.plays.forEach((p, k) => {
      const isHit = t.hit !== null && t.hit.seat === p.seat && t.hit.card === p.card;
      const isRico = t.ricochet !== null && t.ricochet.seat === p.seat && t.ricochet.card === p.card;
      if (cardValue(p.card) >= 10) { hi[base]++; if (isHit) hi[base + 1]++; if (isRico) hi[base + 2]++; }
      if (k === 0) return; // the leader's card is blind and always of the led suit
      const hand = cardsBy[p.seat].slice(i);
      const suited = hand.filter((c) => cardSuit(c) === t.ledSuit).length;
      const legal = suited > 0 ? suited : hand.length;
      fo[0]++;
      if (suited === 0) { fo[1]++; if (isHit) fo[2]++; } else if (isHit) fo[3]++;
      if (hand.length > 1 && suited > 0 && suited < hand.length) fo[4]++;
      if (hand.length > 1 && legal === 1) fo[5]++;
      fo[6] += legal; fo[7] += hand.length;
    });
  });
  lc = tricks.length >= 3 && mostSet() !== before ? 1 : 0;
  return {
    s: h.scores, nc: h.seats.map((x) => x.nedCards.length), ih: h.seats.map((x) => x.innHeld), rs: h.seats.map((x) => x.ricochets),
    cs: h.seats.map((x) => (x.censured ? 1 : 0)), mr: h.mostInn, tm: h.tieForMost ? 1 : 0, il: h.innLeft, bt, mt, ld, lk, lc, tp: tricks.length,
    st: h.standingTricks, un: h.unclaimed.length, str, rc, lh, ex, pp, mp, uv: h.unclaimedValue, ti, hi, fo, rp, ml, xl: Math.max(...leads),
  };
}

/** One compact record from a finished game state. */
export function recordGame(g, levels) {
  const r = g.result;
  return {
    n: g.n,
    lv: [...levels],
    fd: g.firstDealer,
    tot: r.totals,
    cen: r.censures,
    win: r.winners,
    tied: r.tiedOnTotal,
    tb: r.tiebreakUsed,
    h: g.handLog.map((h) => recordHand(h, g.params)),
  };
}

// ---------- playing ----------
/** (state, seat) -> action. Bots decide from the view; the leaky Medium from the full state. */
function makeChooser(id, jitter, rngBot, rngJit) {
  const bot = id === LEAKY ? null : simBot(id);
  return (state, seat) => {
    const view = jitter > 0 || bot ? viewFor(state, seat) : null;
    if (jitter > 0 && rngNext(rngJit) * 100 < jitter) {
      const legal = legalActionsFromView(view);
      return legal[rngInt(rngJit, legal.length)];
    }
    return bot ? bot.chooseAction(view, rngBot) : mediumActionFromState(state, { honest: false, rng: rngBot });
  };
}

function playToEnd(state, choosers) {
  let guard = 0;
  while (state.toAct !== null) {
    const seat = state.toAct;
    applyAction(state, choosers[seat](state, seat), { silent: true });
    if (++guard > 5000) throw new Error('livelock');
  }
}

/** Plays games [from, to) of the run. Pure function of the arguments (CONSTANTS are set for the run, then restored). */
export function runRange(a, from, to) {
  const saved = {};
  for (const [k, v] of Object.entries(a.consts)) { saved[k] = CONSTANTS[k]; CONSTANTS[k] = v; }
  try {
    const n = a.players;
    const games = [];
    for (let i = from; i < to; i++) {
      const seed = deriveSeed(a.seed, 'game', i);
      const levels = Array.from({ length: n }, (_, s) => a.seats[a.rotate ? (s + i) % n : s]);
      const choosers = levels.map((lv, s) => makeChooser(lv, a.jitter, makeRng(deriveSeed(seed, 'bot', s)), makeRng(deriveSeed(seed, 'jitter', s))));
      const g = createGame({ seed, players: n });
      playToEnd(g, choosers);
      games.push(recordGame(g, levels));
    }
    return games;
  } finally {
    for (const [k, v] of Object.entries(saved)) CONSTANTS[k] = v;
  }
}

export function runSim(a) {
  return runRange(a, 0, a.games);
}

/** Splits the run across worker threads; output order and content are the same as runSim. */
export async function runSimThreaded(a) {
  const t0 = Date.now();
  if (a.threads <= 1 || a.games < 2 * a.threads) return { games: runSim(a), ms: Date.now() - t0 };
  const size = Math.ceil(a.games / a.threads);
  const jobs = [];
  for (let from = 0; from < a.games; from += size) {
    const to = Math.min(a.games, from + size);
    jobs.push(new Promise((res, rej) => {
      const w = new Worker(SELF, { workerData: { a, from, to } });
      w.once('message', res);
      w.once('error', rej);
    }));
  }
  const parts = await Promise.all(jobs);
  return { games: parts.flat(), ms: Date.now() - t0 };
}

// ---------- worker entry ----------
if (!isMainThread && workerData && workerData.a) {
  parentPort.postMessage(runRange(workerData.a, workerData.from, workerData.to));
}

// ---------- main ----------
if (isMainThread && process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const a = parseArgs(process.argv.slice(2));
    const { games, ms } = await runSimThreaded(a);
    const out = a.out ? resolve(a.out) : defaultOut(a);
    const saved = {};
    for (const [k, v] of Object.entries(a.consts)) { saved[k] = CONSTANTS[k]; CONSTANTS[k] = v; }
    const params = createGame({ seed: 1, players: a.players }).params;
    for (const [k, v] of Object.entries(saved)) CONSTANTS[k] = v;
    const meta = {
      tool: 'ned-kelly-sim', version: 2, players: a.players, seats: a.seats, rotate: a.rotate, games: a.games, seed: a.seed,
      jitter: a.jitter, consts: a.consts, censureCost: params.censureCost,
      handSize: params.handSize, handsPerGame: params.handsPerGame,
    };
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify({ meta, games }) + '\n');
    console.error(`${a.games} games in ${(ms / 1000).toFixed(1)}s`);
    console.log(out);
  } catch (e) {
    console.error(`sim: ${e.message}`);
    process.exit(2);
  }
}
