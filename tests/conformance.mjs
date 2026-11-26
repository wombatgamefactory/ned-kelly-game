// conformance.mjs - replays the Python fixtures (tests/fixtures/python-conformance-<n>p.json, made by a
// generator kept OUTSIDE the repo, which drives the Python reference of the Royal Commission and Inn pile rules
// (the Python reference simulator with the Inn pile on) unchanged over fixed deals with random legal play, whole games at 2-5 players)
// through the JS engine and requires
// identical results:
//   * at every decision: the seat to act, the legal set (set equality; '*' = the whole hand, R4.6),
//     the line seen (none for the leader, R4.2; the turned card's line for every follower, R4.3) and
//     the Ned pile a follower sees (the standing pile plus the turned card, R5.7);
//   * the leader of every trick (R5.9), through the seat to act at each lead;
//   * per trick: the Inn cards the ricochet took (the middle's pile, this trick's card included; 0 when nobody
//     was over the line and the cards stayed: R5.6);
//   * per hand and seat: the score (x100), the Ned cards claimed, the Inn cards held and the censure
//     charged by the Royal Commission (R6.3: the most Inn cards, ties all, none at 0); the Inn cards left in
//     the middle at the hand end, which count for nobody (R6.12); the unclaimed Ned pile (R6.2);
//   * per game: the totals and the players on the top total (the Python has no tiebreak).
// Every game is replayed twice: learner style (every card an explicit action, all checks above) and
// with forced cards auto-played (the recorded plays must match the engine's auto events, and the
// results must be the same). Mapping: JS seat = Python seat (firstDealer 0); Python suits 0-3 =
// train, lantern, gun, fire; Ned 7 in the Night list = ned-7-night, in the Dawn list ned-7-dawn.
// There is no Inn deck to replay.
// Corner cases random play must reach are counted and each must be seen.
// `node tests/conformance.mjs --dir=<folder>` replays another fixture folder (a larger run).
// Semantics: PERMANENTLY GREEN. Exit 1 on any failure.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startGame, applyAction, getValidActions, fullDeck, cardSuit, cardValue, nedId, nedLine, viewFor } from '../src/engine/index.js';
import { suite } from './lib.mjs';

const { check, done } = suite('conformance');
const dirArg = process.argv.find((a) => a.startsWith('--dir='));
const DIR = dirArg ? dirArg.slice(6) : fileURLToPath(new URL('./fixtures/', import.meta.url));
const FILES = readdirSync(DIR).filter((f) => /^python-conformance-\dp\.json$/.test(f)).sort();
const DECK = fullDeck();
const B13 = '0123456789abc';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

let mismatches = 0;
const firstFew = [];
function bad(id, what) {
  mismatches++;
  if (firstFew.length < 12) firstFew.push(`${id}: ${what}`);
}
const cover = {
  games: 0, hands: 0, decisions: 0, tricks: 0, autoPlays: 0, standing: 0, pile3: 0, unclaimedAtEnd: 0, allUnder: 0,
  exact: 0, hitTieLedLater: 0, ricTieLedLater: 0, hitTieFirstPlayed: 0, ricTieFirstPlayed: 0, twoBothOver: 0, twoBothUnder: 0,
  negativeHand: 0, dawnCut4: 0, dawnCut5: 0, leaderHits: 0,
  soleMost: 0, tieForMost: 0, nobodyCensured: 0, censuredAlsoHit: 0, heldAtLeast5: 0,
  tookPile2: 0, tookPile3: 0, tookPile5: 0, nobodyOverTricks: 0, leftInMiddle: 0, leftAtLeast3: 0, leftAndNobodyHolds: 0,
};

function decodeHand(fx, n, alphabet) {
  const card = (c) => DECK[alphabet.indexOf(c)];
  const k = fx.plays.length / n;
  const deck = [...fx.deck].map(card);
  const hands = Array.from({ length: n }, (_, s) => deck.slice(s * k, (s + 1) * k));
  const night = [...fx.lo].map((c) => nedId(B13.indexOf(c), 'night'));
  const dawn = [...fx.hi].map((c) => nedId(B13.indexOf(c), 'dawn'));
  return {
    deal: { hands, night, dawn },
    plays: [...fx.plays].map(card),
    seats: [...fx.seats].map(Number),
    legal: fx.legal.split(',').map((x) => (x === '*' ? '*' : [...x].map(card))),
    piles: fx.piles.split(',').map((p) => [...p].map((c) => B13.indexOf(c))),
    k,
  };
}

/** Counts the corner cases of one resolved trick record. */
function coverTrick(t, n) {
  cover.tricks++;
  if (t.standing) cover.standing++;
  if (t.hit && t.pileTaken.length >= 3) cover.pile3++;
  if (!t.ricochet) cover.allUnder++;
  if (t.hit && t.hit.exact) cover.exact++;
  if (t.hit && t.hit.seat === t.leader) cover.leaderHits++;
  const tieKind = (role) => {
    const w = t.plays.findIndex((p) => p.role === role);
    if (w < 0) return;
    const r = cardValue(t.plays[w].card);
    const under = role === 'hit';
    const rivals = t.plays.map((p, i) => ({ p, i })).filter(({ p, i }) => i !== w && cardValue(p.card) === r && (cardValue(p.card) <= t.line) === under);
    for (const { i } of rivals) {
      const key = role === 'hit' ? 'hit' : 'ric';
      if (i < w && cardSuit(t.plays[w].card) === t.ledSuit) cover[`${key}TieLedLater`]++; // an earlier off-suit tie lost to a later led-suit card
      if (i > w && cardSuit(t.plays[w].card) !== t.ledSuit && cardSuit(t.plays[i].card) !== t.ledSuit) cover[`${key}TieFirstPlayed`]++; // two off-suit cards: the first played wins
    }
  };
  tieKind('hit');
  tieKind('ricochet');
  if (n === 2 && t.plays.every((p) => cardValue(p.card) > t.line)) cover.twoBothOver++;
  if (n === 2 && t.plays.every((p) => cardValue(p.card) <= t.line)) cover.twoBothUnder++;
}

function replay(game, alphabet, manual) {
  const n = game.n;
  const tag = `${game.id}${manual ? '' : ' (auto)'}`;
  const hands = game.hands.map((h) => decodeHand(h, n, alphabet));
  const { state, events: ev0 } = startGame({
    seed: `fx-${game.id}`, players: n, firstDealer: 0, deals: hands.map((h) => h.deal),
    manualSeats: manual ? Array.from({ length: n }, (_, s) => s) : [],
  });
  let events = [...ev0];
  let consumed = 0;
  for (let hi = 0; hi < hands.length; hi++) {
    const H = hands[hi];
    const fx = game.hands[hi];
    if (state.handNo !== hi || state.phase !== 'lead') { bad(tag, `hand ${hi}: JS is in hand ${state.handNo}, ${state.phase}`); return; }
    if (state.handSize !== H.k) { bad(tag, `hand ${hi}: hand size ${state.handSize} v ${H.k}`); return; }
    if (state.nedRemoved.length !== H.deal.dawn.length - (H.k - 6)) { bad(tag, `hand ${hi}: removed ${state.nedRemoved.length}`); return; }
    for (let i = 0; i < H.plays.length; i++) {
      const c = H.plays[i];
      const seat = H.seats[i];
      const trick = Math.floor(i / n);
      const lead = i % n === 0;
      const autos = events.filter((e) => (e.type === 'card-played' || e.type === 'lead-played') && e.auto);
      if (autos.length > consumed) {
        const e = autos[consumed++];
        cover.autoPlays++;
        if (e.card !== c || e.seat !== seat) { bad(tag, `hand ${hi} play ${i}: engine auto-played ${e.card} by ${e.seat}, Python ${c} by ${seat}`); return; }
        if (H.legal[i] !== '*' && H.legal[i].length !== 1) { bad(tag, `hand ${hi} play ${i}: auto-played a card the Python had a choice for`); return; }
        continue;
      }
      if (state.toAct !== seat) { bad(tag, `hand ${hi} play ${i}: JS seat ${state.toAct} to act, Python seat ${seat}`); return; }
      if (state.phase !== (lead ? 'lead' : 'follow')) { bad(tag, `hand ${hi} play ${i}: phase ${state.phase}`); return; }
      const legal = getValidActions(state).map((a) => a.card).sort();
      const want = (H.legal[i] === '*' ? [...state.hands[seat]] : H.legal[i]).sort();
      if (!same(legal, want)) { bad(tag, `hand ${hi} play ${i}: legal ${legal} v Python ${want}`); return; }
      const view = viewFor(state, seat);
      if (lead) {
        if (view.line !== null) { bad(tag, `hand ${hi} trick ${trick}: the leader sees a line`); return; }
        const pileBefore = H.piles[trick].slice(0, -1);
        if (!same(view.pile.map(nedLine), pileBefore)) { bad(tag, `hand ${hi} trick ${trick}: leader's pile ${view.pile} v ${pileBefore}`); return; }
      } else {
        const pile = H.piles[trick];
        if (view.line !== pile[pile.length - 1]) { bad(tag, `hand ${hi} play ${i}: line ${view.line} v ${pile[pile.length - 1]}`); return; }
        if (!same(view.pile.map(nedLine), pile)) { bad(tag, `hand ${hi} play ${i}: pile ${view.pile.map(nedLine)} v ${pile}`); return; }
      }
      cover.decisions++;
      events = events.concat(applyAction(state, { type: 'play', card: c }));
    }
    // The hand end (R6): the state rests in handEnd.
    if (state.phase !== 'handEnd') { bad(tag, `hand ${hi}: phase ${state.phase} after the last card`); return; }
    const rec = state.handLog[hi];
    const scores = rec.scores;
    if (!same(scores, fx.score.map((x) => x * 100))) bad(tag, `hand ${hi}: scores ${scores} v Python ${fx.score}`);
    if (!same(rec.seats.map((s) => s.nedCards.length), fx.hits)) bad(tag, `hand ${hi}: Ned cards ${rec.seats.map((s) => s.nedCards.length)} v ${fx.hits}`);
    if (!same(rec.seats.map((s) => s.innHeld), fx.held)) bad(tag, `hand ${hi}: Inn cards held ${rec.seats.map((s) => s.innHeld)} v ${fx.held}`);
    if (!same(state.innHeld, fx.held)) bad(tag, `hand ${hi}: state Inn cards held ${state.innHeld} v ${fx.held}`);
    if (state.innPile !== fx.left || rec.innLeft !== fx.left) bad(tag, `hand ${hi}: Inn cards left in the middle ${state.innPile}/${rec.innLeft} v ${fx.left}`);
    const took = rec.tricks.map((t) => t.innTaken);
    if (!same(took, [...fx.took].map((c) => B13.indexOf(c)))) bad(tag, `hand ${hi}: Inn cards taken per trick ${took} v ${[...fx.took].map((c) => B13.indexOf(c))}`);
    if (rec.tricks.some((t, i) => (t.ricochet ? t.ricochet.took !== took[i] : took[i] !== 0) || t.innPileAfter !== (t.ricochet ? 0 : (i ? rec.tricks[i - 1].innPileAfter : 0) + 1))) bad(tag, `hand ${hi}: the middle's pile does not build or empty as R5.6 says`);
    if (!same(rec.seats.map((s) => s.censure), fx.pen.map((x) => x * 100))) bad(tag, `hand ${hi}: censure ${rec.seats.map((s) => s.censure)} v Python ${fx.pen}`);
    if (!same(rec.seats.map((s) => s.rewards - s.censure), fx.score.map((x) => x * 100))) bad(tag, `hand ${hi}: rewards - censure ${rec.seats.map((s) => s.rewards - s.censure)} v ${fx.score}`);
    const unclaimed = [...fx.unclaimed].map((c) => B13.indexOf(c));
    if (!same(rec.unclaimed.map(nedLine), unclaimed)) bad(tag, `hand ${hi}: unclaimed ${rec.unclaimed} v ${unclaimed}`);
    if (manual) {
      cover.hands++;
      for (const t of rec.tricks) coverTrick(t, n);
      if (scores.some((x) => x < 0)) cover.negativeHand++;
      if (rec.unclaimed.length) cover.unclaimedAtEnd++;
      if (rec.censured.length === 1) cover.soleMost++;
      if (rec.censured.length > 1) cover.tieForMost++;
      if (rec.censured.length === 0) cover.nobodyCensured++;
      if (rec.seats.some((x) => x.censured && x.hits > 0)) cover.censuredAlsoHit++;
      if (rec.seats.some((x) => x.innHeld >= 5)) cover.heldAtLeast5++;
      for (const t of rec.tricks) {
        if (!t.ricochet) cover.nobodyOverTricks++;
        else { if (t.ricochet.took >= 2) cover.tookPile2++; if (t.ricochet.took >= 3) cover.tookPile3++; if (t.ricochet.took >= 5) cover.tookPile5++; }
      }
      if (rec.innLeft > 0) cover.leftInMiddle++;
      if (rec.innLeft >= 3) cover.leftAtLeast3++;
      if (rec.innLeft > 0 && rec.mostInn === 0) cover.leftAndNobodyHolds++;

      if (n === 4) cover.dawnCut4++;
      if (n === 5) cover.dawnCut5++;
    }
    events = applyAction(state, { type: 'continue' });
    consumed = 0;
  }
  if (state.phase !== 'over') { bad(tag, `game not over: ${state.phase}`); return; }
  if (!same(state.totals, game.totals.map((x) => x * 100))) bad(tag, `totals ${state.totals} v Python ${game.totals}`);
  if (!same(state.result.tiedOnTotal, game.winners)) bad(tag, `top total ${state.result.tiedOnTotal} v Python ${game.winners}`);
  if (manual) cover.games++;
}

let games = 0;
const byCount = {};
for (const f of FILES) {
  const fx = JSON.parse(readFileSync(join(DIR, f), 'utf8'));
  for (const g of fx.games) {
    replay(g, fx.alphabet, true);
    replay(g, fx.alphabet, false);
    games++;
    byCount[g.n] = (byCount[g.n] || 0) + 1;
  }
}
for (const f of firstFew) console.log(`  MISMATCH ${f}`);
console.log(`  fixtures: ${FILES.length} files, ${games} games (${Object.entries(byCount).map(([n, k]) => `${n}p ${k}`).join(', ')}), ${cover.hands} hands, ${cover.decisions} decisions, ${cover.tricks} tricks`);
console.log(`  corner cases: ${JSON.stringify(cover)}`);
check('fixtures: at least 100 games at each of 2, 3, 4 and 5 players', [2, 3, 4, 5].every((n) => (byCount[n] || 0) >= 100), JSON.stringify(byCount));
check('conformance: zero mismatches with the Python simulator (learner and auto-played replays)', mismatches === 0, `${mismatches} mismatches`);
const KEYS = ['standing', 'pile3', 'unclaimedAtEnd', 'allUnder', 'exact', 'hitTieLedLater', 'ricTieLedLater', 'hitTieFirstPlayed', 'ricTieFirstPlayed', 'twoBothOver', 'twoBothUnder', 'negativeHand', 'dawnCut4', 'dawnCut5', 'autoPlays', 'leaderHits', 'soleMost', 'tieForMost', 'censuredAlsoHit', 'heldAtLeast5', 'tookPile2', 'tookPile3', 'tookPile5', 'nobodyOverTricks', 'leftInMiddle', 'leftAtLeast3', 'leftAndNobodyHolds'];
KEYS.push('nobodyCensured'); // a hand in which nobody is ever over the line: only the designed game reaches it
for (const k of KEYS) {
  check(`coverage: the fixtures reach "${k}"`, cover[k] > 0, `${cover[k]}`);
}
done();
