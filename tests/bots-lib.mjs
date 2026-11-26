// bots-lib.mjs - helpers shared by tests/bots.mjs and its strength workers (tests/bots-worker.mjs):
// bot lookup (including the reduced-budget Hard names and the test-only leaky Medium), a bot-v-bot game with
// legality accounting, and a block of strength games (one strong seat against copies of one opponent level).

import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import {
  createGame, applyAction, viewFor, legalActionsFromView, getActionBlockReason, makeRng, deriveSeed,
} from '../src/engine/index.js';
import { getBot } from '../src/bots/index.js';
import { searchAction } from '../src/bots/hard.js';
import { mediumActionFromState } from '../src/bots/medium.js';

/**
 * A bot by level name. `hard-fast` = Hard with 2 worlds; `hard:N` = Hard with N worlds; anything else = the registry.
 * `medium-leaky` is TEST ONLY: Medium with the original simulator's two extra facts (the left-out cards and the
 * lines still in the Ned deck). It needs the full state, so playGame calls it through `stateBots`.
 */
export const botOf = (level) => {
  if (level === 'hard-fast') return { id: level, chooseAction: (view, rng) => searchAction(view, rng, { samples: 2 }).action };
  if (/^hard:\d+$/.test(level)) return { id: level, chooseAction: (view, rng) => searchAction(view, rng, { samples: Number(level.slice(5)) }).action };
  if (level === 'medium-leaky') return { id: level, chooseAction: null };
  return getBot(level);
};
export const sameAction = (a, b) => a.type === b.type && a.card === b.card;

/** Bots that decide from the full state instead of a view (test only; the shipped bots never do). */
const STATE_BOTS = {
  'medium-leaky': (state, rng) => mediumActionFromState(state, { honest: false, rng }),
};

/** Plays one game; `levels[seat]` names each seat's bot. */
export function playGame({ levels, seed, rules = {}, checkView = true }) {
  const players = levels.length;
  const state = createGame({ seed, players, rules });
  const rngs = Array.from({ length: players }, (_, s) => makeRng(deriveSeed(seed, 'bot', s)));
  const bots = levels.map(botOf);
  let refusals = 0; let illegal = 0; let mutated = 0; let actions = 0;
  while (state.toAct !== null && actions < 3000) {
    const seat = state.toAct;
    const view = viewFor(state, seat);
    const before = checkView ? JSON.stringify(view) : null;
    const act = STATE_BOTS[levels[seat]] ? STATE_BOTS[levels[seat]](state, rngs[seat]) : bots[seat].chooseAction(view, rngs[seat]);
    if (checkView && JSON.stringify(view) !== before) mutated++;
    if (!legalActionsFromView(view).some((a) => sameAction(a, act))) illegal++;
    if (getActionBlockReason(state, act) !== null) { refusals++; break; }
    applyAction(state, act, { silent: true });
    actions++;
  }
  return { state, refusals, illegal, mutated, actions, over: state.phase === 'over' && state.result !== null };
}

/**
 * Games `from` .. `to - 1` of a strength run: the strong level sits in seat i mod n of game i, everyone
 * else plays `opp`. Shared wins count 1 / winners. Returns the sums (so blocks can be added up).
 */
export function strengthBlock({ strong, opp, n, from, to, tag }) {
  let credit = 0; let marginSum = 0;
  for (let i = from; i < to; i++) {
    const strongSeat = i % n;
    const r = playGame({ levels: Array.from({ length: n }, (_, s) => (s === strongSeat ? strong : opp)), seed: deriveSeed(tag, n, i), checkView: false });
    const res = r.state.result;
    if (res.winners.includes(strongSeat)) credit += 1 / res.winners.length;
    marginSum += res.totals[strongSeat] - Math.max(...res.totals.filter((_, s) => s !== strongSeat));
  }
  return { credit, marginSum, games: to - from };
}

/** Sums of blocks -> win rate, mean margin (pounds), the z-score of the win rate against the fair share 1 / n and a 95% interval. */
export function strengthResult(n, blocks) {
  const games = blocks.reduce((a, b) => a + b.games, 0);
  const credit = blocks.reduce((a, b) => a + b.credit, 0);
  const marginSum = blocks.reduce((a, b) => a + b.marginSum, 0);
  const win = credit / games;
  const z = (win - 1 / n) / Math.sqrt((1 / n) * (1 - 1 / n) / games);
  const half = 1.96 * Math.sqrt(win * (1 - win) / games);
  return { win, margin: marginSum / games, z, credit, games, lo: win - half, hi: win + half };
}

/** The most worker threads a strength run may use (the machine rule: at most 8 per run). */
export const MAX_THREADS = 8;

/**
 * A strength run split over worker threads (games are independent and seeded by index, so the answer does
 * not depend on the thread count).
 * @returns {Promise<ReturnType<typeof strengthResult>>}
 */
export async function strengthRun({ strong, opp, n, games, tag, threads = 4 }) {
  const count = Math.max(1, Math.min(threads, MAX_THREADS, availableParallelism(), games));
  const per = Math.ceil(games / count);
  const jobs = [];
  for (let from = 0; from < games; from += per) jobs.push({ strong, opp, n, from, to: Math.min(games, from + per), tag });
  let blocks;
  try {
    blocks = await Promise.all(jobs.map((job) => new Promise((resolve, reject) => {
      const w = new Worker(new URL('./bots-worker.mjs', import.meta.url), { workerData: job });
      w.once('message', resolve);
      w.once('error', reject);
    })));
  } catch {
    blocks = jobs.map((job) => strengthBlock(job)); // no workers here: run in this thread
  }
  return strengthResult(n, blocks);
}
