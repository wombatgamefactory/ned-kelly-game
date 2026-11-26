// bots-strength.mjs - a command-line strength run: one strong seat against copies of one opponent level.
//
//   node tests/bots-strength.mjs --strong=hard --opp=medium --players=4 --games=300 [--threads=4] [--tag=label]
//
// Levels: any registry id, hard:N (N worlds), hard-fast, medium-leaky (test only: Medium with the original
// simulator's two extra facts). Heavy runs: use a CPU cap and at most 8 threads:
//   node tests/bots-strength.mjs --strong=hard --opp=medium --players=5 --games=400 --threads=8
// Prints the win rate (shared wins count 1 / winners) against the fair share 1 / n, its 95% interval, z and the mean margin in pounds.

import { strengthRun, MAX_THREADS } from './bots-lib.mjs';

const arg = (name, dflt) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : dflt;
};
const strong = arg('strong', 'medium');
const opp = arg('opp', 'easy');
const players = arg('players', '2,3,4,5').split(',').map(Number);
const games = Number(arg('games', '200'));
const threads = Math.min(Number(arg('threads', '4')), MAX_THREADS);
const tag = arg('tag', `${strong}-v-${opp}`);

for (const n of players) {
  const t0 = process.hrtime.bigint();
  const r = await strengthRun({ strong, opp, n, games, tag, threads });
  const secs = Number(process.hrtime.bigint() - t0) / 1e9;
  console.log(`${strong} v ${opp} ${n}p: ${r.win.toFixed(3)} (${r.credit.toFixed(1)} in ${r.games}; 95% ${r.lo.toFixed(3)}-${r.hi.toFixed(3)}; fair ${(1 / n).toFixed(3)}) z ${r.z.toFixed(1)}, margin ${r.margin.toFixed(0)} pounds, ${secs.toFixed(0)} s`);
}
