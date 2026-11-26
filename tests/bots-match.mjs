// bots-match.mjs - Medium and the greedy archetype against the decisions recorded from the original
// simulator's own bots (tests/fixtures/bots-python-<n>p.json), recorded from the Python reference of the Royal
// Commission and Inn pile rules (the Python reference simulator, Inn pile on). Imported by tests/bots.mjs (part of `npm test`); `node tests/bots-match.mjs`
// runs it alone and prints the counts.
//
// Each recorded decision is the full input of the original bot (hand, legal cards in its order, the trick,
// the line, the pile, the cards played and dealt out, the lines still in the Ned deck, the Inn cards every seat holds and the Inn cards in the middle),
// the value of every candidate, the tie-break random numbers and the card it played. With the information
// leaks ON (the original's), the port must give the same value for every candidate (to 1e-8) and the same card.
// The greedy archetype must give the same card.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { fullDeck, deriveParams } from '../src/engine/index.js';
import { ctxFromFacts } from '../src/bots/medium.js';
import { smartScores, smartChoose, greedyChoose, rankOf } from '../src/bots/smart-core.js';

const DIR = new URL('./fixtures/', import.meta.url);
export const FIXTURE_COUNTS = [2, 3, 4, 5];
const TOLERANCE = 1e-8;
const B13 = '0123456789abc';
const DECK = fullDeck(); // suit order train, lantern, gun, fire = the original's suits 0-3, ranks 1-12

export function loadFixture(n) {
  return JSON.parse(readFileSync(new URL(`bots-python-${n}p.json`, DIR), 'utf8'));
}

const cardOf = (alphabet, ch) => DECK[alphabet.indexOf(ch)];
const maskCards = (hex) => {
  let m = BigInt(`0x${hex}`);
  const out = [];
  for (let i = 0; i < 48; i++) if ((m >> BigInt(i)) & 1n) out.push(DECK[i]);
  return out;
};

/**
 * Replays one fixture file. Returns { n, decisions, smart, greedy, mismatches: [{ index, what }], maxValueError }.
 * `leak` = true is the original's information (the left-out cards and the lines still in the deck).
 */
export function matchFixture(n, doc = loadFixture(n)) {
  const params = deriveParams({}, n);
  const { alphabet } = doc;
  const decode = (s) => [...s].map((ch) => cardOf(alphabet, ch));
  const res = { n, decisions: 0, smart: 0, greedy: 0, mismatches: [], maxValueError: 0, blindLeads: 0, lastSeats: 0, standingPiles: 0, withHeld: 0, withPile: 0, bigPile: 0 };
  doc.decisions.forEach((d, index) => {
    const [bot, seat, handS, legalS, trickS, line0, laterHands, pileS, poolS, ric, ipile, playedHex, outHex, rands, vals, pickCh] = d;
    const hand = decode(handS);
    const legal = decode(legalS);
    const pick = cardOf(alphabet, pickCh);
    const line = line0 === -1 ? null : line0;
    res.decisions++;
    if (bot === 'g') {
      res.greedy++;
      const got = greedyChoose(legal, line);
      if (got !== pick) res.mismatches.push({ index, what: `greedy played ${got}, the original ${pick}` });
      return;
    }
    res.smart++;
    if (line === null) res.blindLeads++;
    if (!laterHands.length) res.lastSeats++;
    if (line !== null && pileS.length > 1) res.standingPiles++;
    if (Math.max(...ric) > 0) res.withHeld++;
    if (ipile > 0) res.withPile++;
    if (ipile >= 3) res.bigPile++;
    const trick = [];
    for (let i = 0; i < trickS.length; i += 2) trick.push({ seat: Number(trickS[i]), card: cardOf(alphabet, trickS[i + 1]) });
    const unseen = new Set(DECK);
    for (const c of [...hand, ...maskCards(playedHex), ...maskCards(outHex)]) unseen.delete(c);
    const cnt = new Array(13).fill(0);
    for (const c of unseen) cnt[rankOf(c)]++;
    const ctx = ctxFromFacts({
      trick, line, laterCount: laterHands.length, kLater: laterHands.reduce((a, b) => a + b, 0), cnt,
      pileLines: [...pileS].map((ch) => B13.indexOf(ch)), pool: [...poolS].map((ch) => B13.indexOf(ch)),
      params, held: ric, innPile: ipile, seat,
    });
    const got = smartScores(ctx, legal);
    let err = 0;
    got.forEach((v, i) => { err = Math.max(err, Math.abs(v - vals[i])); });
    res.maxValueError = Math.max(res.maxValueError, err);
    if (err > TOLERANCE) res.mismatches.push({ index, what: `value differs by ${err} (seat ${seat})` });
    const card = smartChoose(ctx, legal, rands);
    if (card !== pick) res.mismatches.push({ index, what: `smart played ${card}, the original ${pick}` });
  });
  return res;
}

export function matchAll() {
  const runs = FIXTURE_COUNTS.map((n) => matchFixture(n));
  const sum = (k) => runs.reduce((a, r) => a + r[k], 0);
  return {
    runs,
    decisions: sum('decisions'), smart: sum('smart'), greedy: sum('greedy'), blindLeads: sum('blindLeads'),
    lastSeats: sum('lastSeats'), standingPiles: sum('standingPiles'), withHeld: sum('withHeld'), withPile: sum('withPile'), bigPile: sum('bigPile'),
    mismatches: runs.flatMap((r) => r.mismatches.map((m) => ({ n: r.n, ...m }))),
    maxValueError: Math.max(...runs.map((r) => r.maxValueError)),
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const r = matchAll();
  for (const x of r.runs) console.log(`${x.n}p: ${x.decisions} decisions (${x.smart} smart, ${x.greedy} greedy), ${x.mismatches.length} mismatches, max value error ${x.maxValueError.toExponential(2)}`);
  console.log(`total: ${r.decisions} decisions (${r.smart} smart incl. ${r.blindLeads} blind leads, ${r.lastSeats} last seats, ${r.standingPiles} follows with a standing pile; ${r.greedy} greedy), ${r.mismatches.length} mismatches`);
  for (const m of r.mismatches.slice(0, 10)) console.log(`  MISMATCH ${m.n}p #${m.index}: ${m.what}`);
  process.exitCode = r.mismatches.length ? 1 : 0;
}
