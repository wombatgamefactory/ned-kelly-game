// sim-report.mjs - summarises one or more sim.mjs JSON files (several = side-by-side columns).
//
//   node tests/sim-report.mjs tests/tmp/a.json [tests/tmp/b.json ...] [--detail] [--measures]
//   node tests/sim-report.mjs --concept a.json b.json ...     (cross-check against the Python reference, per number)
//   node tests/sim-report.mjs tests/tmp/js.json --vs=path/to/reference.json   (generic cross-check, z-tests of differences)
//
// Per file: win rate by bot and by seat (Wilson 95% CI; a shared win counts 1/winners), score mean/sd,
// margin 1st-2nd, tie and tiebreak rates. With --measures (or --detail) also the hand measures: hits, standing
// tricks, ricochets and censures per hand, how often two or more seats tie for the most ricochets, the
// Royal Commission's penalty per player-hand, the leader's hit rate, exact-line hits, the 10-12 cards at Night
// and at Dawn, the link between hand strength and score, and must-follow.
// Definitions:
//   "tie for 1st"  = two or more players on the top total BEFORE any tiebreak.
//   "shared"       = still tied after the tiebreak (level on the game's censures too).
//   win % (tiebreak) is the game's rule: a tied total is split by the fewest censures over the game, then shared 1/winners.
//   win % (no tiebreak) shares every tie on the top total (what the Python simulator counts).
//   Intervals: win rates use Wilson 95%; means and ratios use 1.96 standard errors over the hands (or games).
// Everything is recomputed from the records (see sim.mjs for the fields).

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function wilson(k, n, z = 1.96) {
  if (n <= 0) return [0, 0];
  const p = k / n; const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}
export const pct = (x, d = 1) => (x * 100).toFixed(d);
export const ci = (k, n) => { const [lo, hi] = wilson(k, n); return `${pct(k / n)} [${pct(lo)}, ${pct(hi)}]`; };
const sum = (xs) => xs.reduce((s, x) => s + x, 0);
const mean = (xs) => (xs.length ? sum(xs) / xs.length : NaN);
const sd = (xs) => { const m = mean(xs); return Math.sqrt(sum(xs.map((x) => (x - m) ** 2)) / Math.max(1, xs.length - 1)); };
const se = (xs) => sd(xs) / Math.sqrt(xs.length);
const mci = (xs) => 1.96 * se(xs);
export const pm = (xs, d = 2) => `${mean(xs).toFixed(d)} ±${mci(xs).toFixed(d)}`;
/** Two-sample z of the difference of means of two arrays (0/1 arrays give a difference of proportions). */
export function diffZ(xs, ys) {
  const s = Math.sqrt(sd(xs) ** 2 / xs.length + sd(ys) ** 2 / ys.length);
  return s === 0 ? 0 : (mean(xs) - mean(ys)) / s;
}

/** Ratio of sums (sum num / sum den) with its 95% interval (delta method over the units, e.g. hands). */
export function ratio(num, den) {
  const N = num.length; const r = sum(num) / sum(den);
  const md = sum(den) / N;
  const s = Math.sqrt(sum(num.map((x, i) => (x - r * den[i]) ** 2)) / Math.max(1, N - 1)) / (Math.sqrt(N) * md);
  return { est: r, se: s, lo: r - 1.96 * s, hi: r + 1.96 * s };
}
const rci = (num, den, d = 1, scale = 100) => { const r = ratio(num, den); return `${(r.est * scale).toFixed(d)} [${(r.lo * scale).toFixed(d)}, ${(r.hi * scale).toFixed(d)}]`; };

/** Pearson r with a Fisher-z 95% interval. */
export function pearson(xs, ys) {
  const n = xs.length; const mx = mean(xs); const my = mean(ys);
  let sxy = 0; let sxx = 0; let syy = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
  const r = sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
  const z = Math.atanh(Math.max(-0.999999, Math.min(0.999999, r))); const h = 1.96 / Math.sqrt(Math.max(1, n - 3));
  return { r, se: 1 / Math.sqrt(Math.max(1, n - 3)), lo: Math.tanh(z - h), hi: Math.tanh(z + h), n };
}
const rfmt = (p, d = 3) => `${p.r.toFixed(d)} [${p.lo.toFixed(d)}, ${p.hi.toFixed(d)}]`;

/** Upper-tail chi-square probability for 1 to 4 degrees of freedom (closed forms). */
export function chiP(x, df) {
  const erfc = (t) => { const z = Math.abs(t); const u = 1 / (1 + 0.5 * z); const r = u * Math.exp(-z * z - 1.26551223 + u * (1.00002368 + u * (0.37409196 + u * (0.09678418 + u * (-0.18628806 + u * (0.27886807 + u * (-1.13520398 + u * (1.48851587 + u * (-0.82215223 + u * 0.17087277))))))))); return t >= 0 ? r : 2 - r; };
  if (df === 1) return erfc(Math.sqrt(x / 2));
  if (df === 2) return Math.exp(-x / 2);
  if (df === 3) return erfc(Math.sqrt(x / 2)) + Math.sqrt(2 * x / Math.PI) * Math.exp(-x / 2);
  if (df === 4) return Math.exp(-x / 2) * (1 + x / 2);
  return NaN;
}

// ---------- tiebreak: recomputed from the totals and the game's censures ----------
/** Winners of one game under the standard tiebreak (fewest censures over the game) and with none. */
export function winnersOf(g) {
  const top = Math.max(...g.tot);
  const tied = g.tot.map((t, s) => (t === top ? s : -1)).filter((s) => s >= 0);
  const fewest = Math.min(...tied.map((s) => g.cen[s]));
  return { tied, noTb: tied, withTb: tied.filter((s) => g.cen[s] === fewest) };
}

// ---------- summary ----------
export function summarise(data) {
  const gs = data.games; const N = gs.length;
  const n = data.meta.players;
  const cost = data.meta.censureCost ?? 500;
  const W = gs.map(winnersOf);
  const credit = (list, s) => (list.includes(s) ? 1 / list.length : 0);
  const levels = [...new Set(gs.flatMap((g) => g.lv))].sort();

  const bySeat = Array.from({ length: n }, (_, s) => ({ seat: s, k: sum(gs.map((g, i) => credit(W[i].withTb, s))), n: N }));
  const byOffset = Array.from({ length: n }, (_, o) => ({ off: o, k: sum(gs.map((g, i) => credit(W[i].withTb, (g.fd + o) % n))), n: N }));
  const byLevel = levels.map((lv) => {
    const cred = []; const cred0 = []; const scores = []; const perHand = [];
    gs.forEach((g, i) => {
      for (let s = 0; s < n; s++) {
        if (g.lv[s] !== lv) continue;
        cred.push(credit(W[i].withTb, s)); cred0.push(credit(W[i].noTb, s)); scores.push(g.tot[s]);
        for (const h of g.h) perHand.push(h.s[s]);
      }
    });
    return { lv, cred, cred0, k: sum(cred), k0: sum(cred0), n: cred.length, base: 1 / n, mean: mean(scores), perHand: mean(perHand) };
  });
  const exp = N / n;
  const chi = sum(bySeat.map((b) => ((b.k - exp) ** 2) / exp));

  const hands = gs.flatMap((g) => g.h);
  const totals = gs.flatMap((g) => g.tot);
  const finals = gs.map((g) => Math.max(...g.tot));
  const margins = gs.map((g) => { const t = [...g.tot].sort((a, b) => b - a); return t[0] - t[1]; });
  const trickCount = sum(hands.map((h) => h.tp));

  // hand strength v hand score, pooled over seat-hands
  const strX = []; const strY = [];
  for (const h of hands) for (let s = 0; s < n; s++) { strX.push(h.str[s]); strY.push(h.s[s]); }

  // The Royal Commission's penalty per player-hand (pounds): what each seat paid in each hand, and how much of the
  // hand-score spread it is. There is no draw in it: it is set by the cards played (the rules of record).
  const pen = []; const penScore = [];
  for (const h of hands) for (let s = 0; s < n; s++) { pen.push(h.cs[s] * cost); penScore.push(h.s[s]); }

  const fo = (i) => hands.map((h) => h.fo[i]);
  return {
    N, n, H: hands.length, W, bySeat, byOffset, byLevel, chi, levels, cost,
    handScores: hands.flatMap((h) => h.s), totals, finals, margins,
    tricksPerHand: hands.map((h) => h.tp),
    trumpShare: trickCount ? sum(hands.map((h) => h.st)) / trickCount : NaN, // standing tricks (field name kept for the report layout)
    trumpTrickArr: hands.map((h) => (h.tp ? h.st / h.tp : 0)),
    tiedArr: W.map((w) => (w.tied.length > 1 ? 1 : 0)),
    tbArr: W.map((w) => (w.withTb.length < w.tied.length ? 1 : 0)),
    sharedArr: W.map((w) => (w.withTb.length > 1 ? 1 : 0)),
    // hand measures (one value per hand)
    hits: hands.map((h) => h.tp - h.st),
    standing: hands.map((h) => h.st),
    ricochets: hands.map((h) => h.rc),
    innHeldSeat: hands.flatMap((h) => h.ih), // Inn cards held by seat at a hand end, one value per player-hand
    innTaken: hands.map((h) => sum(h.ih)), // Inn cards taken by ricochets in a hand
    innPerRicochet: hands.filter((h) => h.rc > 0).map((h) => sum(h.ih) / h.rc),
    ricochetTakes: hands.map((h) => h.rc),
    multiTake: hands.map((h) => h.mt),
    biggestTake: hands.map((h) => h.bt),
    innLeft: hands.map((h) => h.il),
    lateDead: hands.map((h) => h.ld),
    lateTaken: hands.map((h) => h.lk),
    lateChanged: hands.map((h) => h.lc),
    mostRicochets: hands.map((h) => h.mr), // the most Inn cards one seat holds
    censures: hands.map((h) => sum(h.cs)), // seats censured in a hand
    noneCensured: hands.map((h) => (h.mr === 0 ? 1 : 0)),
    tieMost: hands.map((h) => h.tm),
    tieMostOfRicocheted: hands.filter((h) => h.mr > 0).map((h) => h.tm),
    penalty: pen,
    unclaimed: hands.map((h) => h.un),
    unclaimedValue: hands.map((h) => h.uv),
    tricks: hands.map((h) => h.tp),
    leaderHits: hands.map((h) => h.lh),
    exact: hands.map((h) => h.ex),
    pileHits: hands.map((h) => h.pp),
    biggestPile: hands.reduce((m, h) => Math.max(m, h.mp), 0),
    tieRule: hands.map((h) => h.ti),
    pool: hands.map((h) => h.rp),
    noTop: hands.map((h) => (h.ml < 12 ? 1 : 0)),
    maxLeads: hands.map((h) => h.xl),
    hiNight: { plays: hands.map((h) => h.hi[0]), hits: hands.map((h) => h.hi[1]), rico: hands.map((h) => h.hi[2]) },
    hiDawn: { plays: hands.map((h) => h.hi[3]), hits: hands.map((h) => h.hi[4]), rico: hands.map((h) => h.hi[5]) },
    follow: { n: fo(0), void: fo(1), voidHits: fo(2), suitHits: fo(3), narrowed: fo(4), forced: fo(5), legal: fo(6), hand: fo(7), offHits: fo(8) },
    strength: pearson(strX, strY),
    commission: { penMean: mean(pen), penSd: sd(pen), penMax: pen.reduce((m, x) => Math.max(m, x), 0), share: pearson(pen, penScore).r ** 2, handScoreSd: sd(penScore) },
  };
}

// ---------- output ----------
export function table(headers, rows) {
  const widths = headers.map((h, i) => Math.max(String(h).length, ...rows.map((r) => String(r[i]).length)));
  const fmt = (r) => '| ' + r.map((c, i) => String(c).padEnd(widths[i])).join(' | ') + ' |';
  return [fmt(headers), '| ' + widths.map((w) => '-'.repeat(w)).join(' | ') + ' |', ...rows.map(fmt)].join('\n');
}

export function labelOf(data) {
  const m = data.meta;
  const c = Object.entries(m.consts || {}).map(([k, x]) => `${k}=${typeof x === 'object' ? JSON.stringify(x) : x}`).join(' ');
  return `${m.players}p ${m.seats.join(',')}${m.rotate ? '' : ' (fixed seats)'}${m.jitter ? ` j${m.jitter}` : ''}${c ? ` ${c}` : ''}`;
}

const asProp = (arr) => ci(sum(arr), arr.length);

/** The hand-measure rows of one summary, as [name, text] pairs. */
export function measureRows(s) {
  const f = s.follow; const hits = sum(s.hits);
  const hiShare = sum(s.hiNight.plays) / (sum(s.hiNight.plays) + sum(s.hiDawn.plays));
  return [
    ['hands', String(s.H)],
    ['Ned hit, tricks per hand', pm(s.hits)],
    ['Ned still standing, tricks per hand', pm(s.standing, 3)],
    ['hands with at least one standing trick %', asProp(s.standing.map((x) => (x > 0 ? 1 : 0)))],
    ['hits that took a pile of 2+ cards, per hand', pm(s.pileHits, 3)],
    ['Ned cards unclaimed at hand end, per hand', pm(s.unclaimed, 3)],
    ['tricks with a ricochet, per hand', pm(s.ricochets)],
    ['Inn cards taken per hand', pm(s.innTaken)],
    ['Inn cards taken per ricochet', pm(s.innPerRicochet, 2)],
    ['ricochets that took 2 or more Inn cards, % of ricochets', rci(s.multiTake, s.ricochetTakes)],
    ['biggest take in a hand (Inn cards), mean ±95%', pm(s.biggestTake)],
    ['biggest take in any hand', String(s.biggestTake.reduce((m, x) => Math.max(m, x), 0))],
    ['Inn cards left in the middle at the hand end (count for nobody)', pm(s.innLeft)],
    ['Inn cards held per player-hand (Royal Commission count)', pm(s.innHeldSeat)],
    ['last 3 tricks with nobody over the line, % of those tricks', rci(s.lateDead, s.lateDead.map(() => 3))],
    ['Inn cards taken in the last 3 tricks, per hand', pm(s.lateTaken)],
    ['hands where the last 3 tricks changed who is censured %', asProp(s.lateChanged)],
    ['most Inn cards held by one seat in a hand', pm(s.mostRicochets)],
    ['censures per hand (seats censured by the Royal Commission)', pm(s.censures)],
    ['hands with nobody censured (no ricochet at all) %', asProp(s.noneCensured)],
    ['hands with a tie for the most (two or more censured) %', asProp(s.tieMost)],
    ['... of hands with at least one ricochet %', asProp(s.tieMostOfRicocheted)],
    ['censure per player-hand (pounds): mean, sd, max', `${s.commission.penMean.toFixed(0)}, ${s.commission.penSd.toFixed(0)}, ${s.commission.penMax}`],
    ['share of hand-score variance explained by the censure (r^2) %', pct(s.commission.share)],
    ['leader hit rate % (base = 1/players)', `${rci(s.leaderHits, s.tricks)}  (base ${(100 / s.n).toFixed(1)})`],
    ['exact-line hits per hand', pm(s.exact)],
    ['exact-line share of hits %', rci(s.exact, s.hits)],
    ['tricks decided by the tie rule, per hand', pm(s.tieRule, 3)],
    ['most tricks led by one seat in a hand (even split = ' + Math.ceil(s.tricks[0] / s.n) + ')', pm(s.maxLeads)],
    ['reward pool of a hand (pounds on the Ned cards turned): mean, sd', `${mean(s.pool).toFixed(0)}, ${sd(s.pool).toFixed(0)}`],
    ['hands in which the 12 line never turns up %', asProp(s.noTop)],
    ['10-12 cards played at Night, per hand', pm(s.hiNight.plays)],
    ['10-12 cards played at Dawn, per hand', pm(s.hiDawn.plays)],
    ['share of 10-12 cards fired at Night %', `${pct(hiShare)}`],
    ['10-12 card at Night: hit rate %', rci(s.hiNight.hits, s.hiNight.plays)],
    ['10-12 card at Dawn: hit rate %', rci(s.hiDawn.hits, s.hiDawn.plays)],
    ['10-12 card at Night: ricochet rate %', rci(s.hiNight.rico, s.hiNight.plays)],
    ['10-12 card at Dawn: ricochet rate %', rci(s.hiDawn.rico, s.hiDawn.plays)],
    ['hand score, mean ±95% (pounds)', pm(s.handScores, 1)],
    ['hand strength v hand score, Pearson r [95%]', rfmt(s.strength)],
    ['follower plays that were void %', rci(f.void, f.n)],
    ['hit rate of a void follower %', rci(f.voidHits, f.void)],
    ['hit rate of a follower holding the led suit %', rci(f.suitHits, f.n.map((x, i) => x - f.void[i]))],
    ['follower plays where must-follow cut the choice %', rci(f.narrowed, f.n)],
    ['follower plays with exactly one legal card (hand > 1) %', rci(f.forced, f.n)],
    ['legal cards as a share of the hand, followers %', rci(f.legal, f.hand)],
    ['hits made by an off-suit card %', rci(f.offHits, s.hits)],
  ];
}

export function report(files, { detail = false, measures = false } = {}) {
  const loaded = files.map((f) => ({ f, data: JSON.parse(readFileSync(f, 'utf8')) }));
  const S = loaded.map((x) => ({ x, s: summarise(x.data) }));
  const out = [];
  const cols = ['', ...S.map(({ x }, i) => `[${i + 1}] ${labelOf(x.data)}`)];
  const row = (name, f) => [name, ...S.map(({ s }) => f(s))];
  out.push('== Summary ==');
  out.push(table(cols, [
    row('games', (s) => String(s.N)),
    row('tricks per hand', (s) => pm(s.tricksPerHand, 1)),
    row('tricks with Ned still standing %, pooled', (s) => (Number.isNaN(s.trumpShare) ? '-' : pct(s.trumpShare, 1))),
    row('score per hand, mean ±95% (pounds)', (s) => pm(s.handScores, 0)),
    row('final total (mean, sd)', (s) => `${mean(s.totals).toFixed(0)} (${sd(s.totals).toFixed(0)})`),
    row('winner total, mean', (s) => mean(s.finals).toFixed(0)),
    row('margin 1st-2nd, mean ±95%', (s) => pm(s.margins, 0)),
    row('tie for 1st on total %  [CI]', (s) => asProp(s.tiedArr)),
    row('tiebreak decided %  [CI]', (s) => asProp(s.tbArr)),
    row('still shared after tiebreak %  [CI]', (s) => asProp(s.sharedArr)),
    row('seat chi-square (df n-1) , p', (s) => `${s.chi.toFixed(1)}, p ${chiP(s.chi, s.n - 1).toFixed(3)}`),
  ]));
  if (measures || detail) {
    out.push('', '== Hand measures ==');
    const rows = S.map(({ s }) => measureRows(s));
    out.push(table(cols, rows[0].map((r, i) => [r[0], ...rows.map((x) => x[i][1])])));
  }

  for (const { x, s } of S) {
    out.push('', `== [${S.findIndex((q) => q.x === x) + 1}] ${labelOf(x.data)} ==`);
    out.push('Win % by bot (base rate = 1/n; "tiebreak" = the game rule; "no tiebreak" shares every tie; z = (win - base)/se, tiebreak column):');
    out.push(table(['bot', 'seat-games', 'win % tiebreak [95% CI]', 'win % no tiebreak [95% CI]', 'base %', 'z v base', 'score/hand', 'final total'],
      s.byLevel.map((b) => [b.lv, b.n, ci(b.k, b.n), ci(b.k0, b.n), pct(b.base), ((b.k / b.n - b.base) / Math.sqrt(b.base * (1 - b.base) / b.n)).toFixed(1), b.perHand.toFixed(0), b.mean.toFixed(0)])));
    if (detail || s.byLevel.length === 1 || !x.data.meta.rotate) {
      out.push('', 'Win % by seat number:');
      out.push(table(['seat', 'win % [95% CI]'], s.bySeat.map((b) => [b.seat, ci(b.k, b.n)])));
      out.push('', 'Win % by position after the first dealer (0 = dealer of hand 1, 1 = first leader):');
      out.push(table(['offset', 'win % [95% CI]'], s.byOffset.map((b) => [b.off, ci(b.k, b.n)])));
    }
  }
  return out.join('\n');
}

// ---------- cross-check against the Python reference of the rules of record (the Royal Commission with the Inn pile) ----------
/**
 * sim/out-inn-pile-v1-fixed.txt, the "v3 + Inn pile" line at each player count (2,000 games a line; sim-notes-inn-pile-v1.md): the
 * Python reference's own bots. Printed to the precision the file has: Inn cards to one decimal, percentages to the whole per cent,
 * the rest to two decimals. `lateDead` is the share of the last 3 tricks with nobody over the line.
 */
export const PYTHON_GAMES = 2000; // the Python run's games per line
export const CONCEPT_V4 = {
  2: { taken: 11.1, ricochets: 6.4, multi: 0.39, left: 0.9, lateDead: 0.58, lateTaken: 3.9, lateChanged: 0.35, tieMost: 0.09, censured: 1.09, ties: 0.04, vsGreedy: 0.70 },
  3: { taken: 11.0, ricochets: 7.1, multi: 0.30, left: 1.0, lateDead: 0.60, lateTaken: 3.5, lateChanged: 0.45, tieMost: 0.09, censured: 1.10, ties: 0.05, vsGreedy: 0.51 },
  4: { taken: 10.1, ricochets: 7.5, multi: 0.21, left: 0.9, lateDead: 0.58, lateTaken: 3.1, lateChanged: 0.55, tieMost: 0.13, censured: 1.15, ties: 0.07, vsGreedy: 0.43 },
  5: { taken: 8.3, ricochets: 7.1, multi: 0.13, left: 0.7, lateDead: 0.53, lateTaken: 2.3, lateChanged: 0.59, tieMost: 0.25, censured: 1.32, ties: 0.08, vsGreedy: 0.37 },
};

/** What a file is, for the cross-check: 'smart' (all leaky Medium), 'v-greedy', 'v-random', 'greedy' (all greedy), or null. */
export function tableKind(meta) {
  const [first, ...rest] = meta.seats;
  const same = (x) => rest.every((r) => r === x);
  if (meta.seats.every((x) => x === 'medium-leaky')) return 'smart';
  if (meta.seats.every((x) => x === 'greedy')) return 'greedy';
  if (first === 'medium-leaky' && same('greedy')) return 'v-greedy';
  if (first === 'medium-leaky' && same('random')) return 'v-random';
  return null;
}

/**
 * One row per Python number the reference notes give: the JS estimate with its 95% interval, the Python value, whether it
 * falls inside the JS interval ("in CI"), and the z of the difference when the Python run's own noise (2,000 games,
 * estimated by scaling the JS standard error) and the rounding of the printed figure are added ("combined z";
 * |z| < 1.96 = inside the noise band). Only the all-smart table and smart v greedy have numbers in the Python notes; there is no
 * Python smart-v-random or all-greedy figure, so those files give no row. The leaky Medium is the
 * Python's own information (the left-out cards and the lines still in the deck), as the reference.
 */
export function conceptCheck(files) {
  const rows = [];
  for (const f of files) {
    const data = JSON.parse(readFileSync(f, 'utf8'));
    const kind = tableKind(data.meta);
    if (!kind) continue;
    const n = data.meta.players; const ref = CONCEPT_V4[n];
    const s = summarise(data);
    const scale = Math.sqrt(s.N / PYTHON_GAMES); // the same estimator on 2,000 games instead of N: the standard error grows by sqrt(N / 2000)
    const add = (name, est, seJs, py, d = 2, round = 0.005) => {
      const pySe = seJs * scale;
      const lo = est - 1.96 * seJs; const hi = est + 1.96 * seJs;
      const z = (est - py) / Math.sqrt(seJs ** 2 + pySe ** 2 + round ** 2 / 3); // + the uniform rounding error of the printed figure
      rows.push({ n, name, est, lo, hi, py, inCI: py >= lo - 1e-9 && py <= hi + 1e-9, inCIr: py >= lo - round - 1e-9 && py <= hi + round + 1e-9, z, d, round, games: s.N, kind });
    };
    const mm = (xs) => [mean(xs), se(xs)];
    if (kind === 'smart') {
      add('Inn cards taken per hand', ...mm(s.innTaken), ref.taken, 2, 0.05);
      add('tricks with a ricochet per hand', ...mm(s.ricochets), ref.ricochets, 2, 0.05);
      const mr = ratio(s.multiTake, s.ricochetTakes); add('ricochets taking 2+ Inn cards', mr.est, mr.se, ref.multi, 3, 0.005);
      add('Inn cards left in the middle', ...mm(s.innLeft), ref.left, 2, 0.05);
      const ld = ratio(s.lateDead, s.lateDead.map(() => 3)); add('last 3 tricks with nobody over', ld.est, ld.se, ref.lateDead, 3, 0.005);
      add('Inn cards taken in the last 3 tricks', ...mm(s.lateTaken), ref.lateTaken, 2, 0.05);
      add('last 3 tricks changed who is censured', ...mm(s.lateChanged), ref.lateChanged, 3, 0.005);
      add('tie for the most (all pay)', ...mm(s.tieMost), ref.tieMost, 3, 0.005);
      add('censured per hand', ...mm(s.censures), ref.censured, 2, 0.005);
      add('tied games (tie for 1st on total)', ...mm(s.tiedArr), ref.ties, 3, 0.005);
    } else if (kind === 'v-greedy') {
      const b = s.byLevel.find((l) => l.lv === 'medium-leaky'); add('smart v greedy: smart seat wins', ...mm(b.cred0), ref.vsGreedy, 3, 0.005);
    }
  }
  const order = ['smart', 'v-greedy'];
  rows.sort((a, b) => a.n - b.n || order.indexOf(a.kind) - order.indexOf(b.kind));
  return rows;
}

export function conceptTable(files) {
  const rows = conceptCheck(files);
  const f = (r, x) => x.toFixed(r.d);
  const head = ['players', 'measure', 'games', 'this engine [95% CI]', 'Python (pile)', 'inside the CI?', 'inside, allowing the Python rounding', 'combined z (incl. rounding)'];
  const body = rows.map((r) => [`${r.n}p`, r.name, String(r.games), `${f(r, r.est)} [${f(r, r.lo)}, ${f(r, r.hi)}]`, f(r, r.py), r.inCI ? 'IN' : 'OUT', r.inCIr ? 'IN' : 'OUT', r.z.toFixed(2)]);
  const inN = rows.filter((r) => r.inCI).length;
  return `${table(head, body)}\n\n${inN} of ${rows.length} numbers inside the JS 95% interval (${rows.filter((r) => r.inCIr).length} once the Python figure's own rounding is allowed); ${rows.filter((r) => Math.abs(r.z) < 1.96).length} of ${rows.length} inside the noise band once the Python run's own noise (${PYTHON_GAMES} games) is added.`;
}

// ---------- generic cross-check against a second file (a reference simulator writing this format) ----------
/**
 * Side-by-side table of the reference measures, with the z of the difference.
 * |z| < 1.96 = "within CI" (the difference is not distinguishable from noise at 95%).
 */
export function crossCheck(jsFile, refFile) {
  const a = summarise(JSON.parse(readFileSync(jsFile, 'utf8')));
  const b = summarise(JSON.parse(readFileSync(refFile, 'utf8')));
  const rows = [];
  const add = (name, xs, ys, kind) => {
    const z = diffZ(xs, ys);
    const f = kind === 'pct' ? (arr) => `${pct(mean(arr), 1)}%` : (arr) => mean(arr).toFixed(2);
    rows.push([name, f(xs), f(ys), z.toFixed(2), Math.abs(z) < 1.96 ? 'within CI' : 'DIFFERS']);
  };
  add('tricks per hand', a.tricksPerHand, b.tricksPerHand, 'num');
  add('tricks with Ned still standing (per-hand mean of the share)', a.trumpTrickArr, b.trumpTrickArr, 'pct');
  add('tied games (tie for 1st on total)', a.tiedArr, b.tiedArr, 'pct');
  for (const lv of a.levels) {
    const bl = b.byLevel.find((l) => l.lv === lv);
    const al = a.byLevel.find((l) => l.lv === lv);
    if (bl && al) add(`win % per seat: ${lv}`, al.cred0, bl.cred0, 'pct');
  }
  const head = ['measure', `This engine (${a.N} games)`, `Reference (${b.N} games)`, 'z of difference', 'verdict'];
  return table(head, rows);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const files = args.filter((a) => !a.startsWith('--'));
  const vs = args.find((a) => a.startsWith('--vs='));
  if (!files.length) { console.error('usage: node tests/sim-report.mjs file.json [file2.json ...] [--detail] [--measures] | --concept files... | --vs=reference.json'); process.exit(2); }
  if (args.includes('--concept')) console.log(conceptTable(files));
  else console.log(vs ? crossCheck(files[0], vs.slice(5)) : report(files, { detail: args.includes('--detail'), measures: args.includes('--measures') }));
}
