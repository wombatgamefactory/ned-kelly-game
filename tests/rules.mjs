// rules.mjs - the executable form of the rules: one check (or a few) per rule, named by its number,
// on hand-built positions and seeded games. Includes the rule book's worked example (three tricks of one
// 4-player hand and that hand's scores), the tie rule for the hit and the ricochet, the standing pile,
// the player view (no leaks), conservation, the Inn pile (it builds, a ricochet takes it all, leftovers count for
// nobody), the Royal Commission (it counts Inn cards, not ricochets; a tie for the most; nobody holding any; a
// 2-player hand), the tiebreak on fewest censures, and that no Inn card is ever turned over.
// Semantics: PERMANENTLY GREEN. Exit 1 on any failure.

import {
  startGame, createGame, applyAction, getValidActions, getPlayBlockReason, getActionBlockReason, trickOutcome, gameResult, reckonHand,
  viewFor, legalActionsFromView, shownVoids, unknownCards, determinise, dealRespectingVoids, nedUnseen,
  makeRng, rngNext, rngInt, rngPick, shuffle, deriveSeed, forkRng, hashSeed,
  fullDeck, sortCards, cardName, listCardNames, isCard, cardFace, nedCards, nightCards, dawnCards, nedLine, nedDeckOf, nedName, nedFace,
  isNedCard, INN_BACK_FACE, commissionOf,
  VARIANTS, DEFAULT_RULES, CONSTANTS, SUITS, SUIT_NAMES, resolveVariants, rulesCode, deriveParams, rewardFor, describeEvent, money,
} from '../src/engine/index.js';
import * as ENGINE from '../src/engine/index.js';
import { suite, position, play, conservation, roundTrip, same, throws } from './lib.mjs';

const { check, done } = suite('rules');
const types = (ev) => ev.map((e) => e.type);
const P = deriveParams(resolveVariants({}), 4);

// ---------- rng (the seeded stream, used everywhere) ----------
{
  const a = makeRng(7); const b = makeRng(7); const c = makeRng('7');
  const xs = Array.from({ length: 5 }, () => rngNext(a));
  const ys = Array.from({ length: 5 }, () => rngNext(b));
  check('rng: same seed, same stream', same(xs, ys));
  check('rng: a number seed and a string seed differ', rngNext(makeRng(7)) !== rngNext(c));
  check('rng: floats in [0, 1), ints in range', xs.every((x) => x >= 0 && x < 1) && Array.from({ length: 200 }, () => rngInt(a, 6)).every((x) => x >= 0 && x < 6));
  check('rng: a missing seed is refused', throws(() => makeRng(null)) && throws(() => makeRng(NaN)));
  const deck = shuffle(makeRng(1), fullDeck());
  check('rng: shuffle is a permutation', same([...deck].sort(), [...fullDeck()].sort()) && !same(deck, fullDeck()));
  check('rng: deriveSeed is a plain label; a fork is its own stream', deriveSeed(4, 'bot', 2) === '4:bot:2' && hashSeed('x') === hashSeed('x') && forkRng(makeRng(3)).s !== makeRng(3).s);
}

// ---------- R1 components ----------
{
  const deck = fullDeck();
  check('R1.1: 48 trooper cards, four suits x 1-12', deck.length === 48 && new Set(deck).size === 48 && deck.every(isCard) && !isCard('train-13') && !isCard('train-0') && !isCard('red-1') && !isCard('train-01'));
  check('R1.2: the suits in order Train, Lantern, Gun, Fire', same(SUITS, ['train', 'lantern', 'gun', 'fire']) && SUIT_NAMES.gun === 'Gun');
  check('R1.3: 12 Ned cards, Night 2-7 and Dawn 7-12, two 7s', nedCards().length === 12 && same(nightCards().map(nedLine), [2, 3, 4, 5, 6, 7]) && same(dawnCards().map(nedLine), [7, 8, 9, 10, 11, 12])
    && nedCards().includes('ned-7-night') && nedCards().includes('ned-7-dawn') && nedDeckOf('ned-7-dawn') === 'dawn' && nedDeckOf('ned-3') === 'night' && nedDeckOf('ned-9') === 'dawn' && nedName('ned-7-night') === 'Night 7');
  check('R1.4: lines 2-5 pay £100, 6-9 £200, 10-12 £300; the full deck is £2,300 (Night £800, Dawn £1,500)', [2, 5, 6, 9, 10, 12].map((l) => rewardFor(l, P)).join() === '100,100,200,200,300,300'
    && nightCards().reduce((x, c) => x + rewardFor(nedLine(c), P), 0) === 800 && dawnCards().reduce((x, c) => x + rewardFor(nedLine(c), P), 0) === 1500);
  check('R1.5: 12 Inn cards, used face down only: one back image, and no Inn-card ids, kinds or faces in the API', CONSTANTS.INN_CARDS === 12 && INN_BACK_FACE === 'inn-back'
    && ['innCards', 'innKind', 'innFace', 'innName', 'isInnCard'].every((k) => !(k in ENGINE)) && P.innCards === 12 && !('hostageCost' in P) && P.censureCost === 500);
  check('R1.8: ids and face assets', cardFace('train-9') === 'card-train-9' && nedFace('ned-7-dawn') === 'ned-7-dawn' && isNedCard('ned-12') && !isNedCard('ned-7'));
  check('R1.8: hands sorted by suit then rank; names read well', same(sortCards(['fire-2', 'train-10', 'train-2']), ['train-2', 'train-10', 'fire-2']) && cardName('lantern-7') === 'Lantern 7' && listCardNames(['gun-3', 'fire-4', 'train-1']) === 'Gun 3, Fire 4 and Train 1');
  check('R1.10: money in whole pounds, the sign shown', money(200) === '£200' && money(-300) === '-£300' && money(0) === '£0');
}

// ---------- R14 no variants; R15 constants ----------
{
  check('R14.1: no Playtest switches; rules_code is always std', VARIANTS.length === 0 && same(resolveVariants({}), DEFAULT_RULES) && rulesCode(resolveVariants({}), 4) === 'std' && createGame({ seed: 1, players: 3 }).rulesCode === 'std');
  check('R14.1: any rule override is refused', throws(() => resolveVariants({ TRUMP: 'red' }), /Unknown rule/) && throws(() => createGame({ seed: 1, players: 4, rules: { X: '1' } })));
  const table = [{ id: 'V9', name: 'X', code: 'x', values: ['a', 'b'], implemented: ['a'], default: 'a' }];
  check('variants machinery: a declared but unimplemented value is refused', throws(() => resolveVariants({ X: 'b' }, table), /not implemented/) && throws(() => resolveVariants({ X: 'z' }, table), /must be one of/));
  check('R15: hand sizes 12/12/11/9, out 24/12/4/3, hands 3/3/4/5, Dawn removed 0/0/1/3', [2, 3, 4, 5].map((n) => { const p = deriveParams({}, n); return [p.handSize, p.out, p.handsPerGame, p.dawnRemoved, p.nedInDeck].join(':'); }).join(' ') === '12:24:3:0:12 12:12:3:0:12 11:4:4:1:11 9:3:5:3:9');
  check('R1.7: 1 and 6 players are refused', throws(() => deriveParams({}, 1)) && throws(() => deriveParams({}, 6)));
  const saved = CONSTANTS.CENSURE_COST;
  CONSTANTS.CENSURE_COST = 300;
  const g = createGame({ seed: 1, players: 4 });
  CONSTANTS.CENSURE_COST = saved;
  check('R14.2: CONSTANTS is live for new games (a simulator --const reaches them) and fixed in params', g.params.censureCost === 300 && createGame({ seed: 1, players: 4 }).params.censureCost === 500 && !('HOSTAGE_COST' in CONSTANTS));
}

// ---------- R2 game structure, R3 the deal ----------
for (const n of [2, 3, 4, 5]) {
  const g = createGame({ seed: 100 + n, players: n });
  const k = g.params.handSize;
  check(`R3.1 ${n}p: ${k} cards each, all different, ${48 - n * k} left out`, g.hands.every((h) => h.length === k) && new Set(g.hands.flat()).size === n * k && g.out.length === 48 - n * k);
  check(`R3.4 ${n}p: the Ned deck has one card per trick: 6 Night on top of ${k - 6} Dawn, ${g.params.dawnRemoved} Dawn removed`, g.nedDeck.length === k && g.nedDeck.slice(0, 6).every((c) => nedDeckOf(c) === 'night') && g.nedDeck.slice(6).every((c) => nedDeckOf(c) === 'dawn')
    && g.nedRemoved.length === g.params.dawnRemoved && g.nedRemoved.every((c) => nedDeckOf(c) === 'dawn'));
  check(`R3.7 ${n}p: no Inn deck to turn: every seat starts the hand holding 0 Inn cards, the middle is empty and there are 0 censures`, !('innDeck' in g) && !('missDiscard' in g) && !('hostageRows' in g) && !('ricochets' in g) && g.innHeld.length === n && g.innHeld.every((c) => c === 0) && g.innPile === 0 && g.gameCensures.every((c) => c === 0));
  check(`R3.8 ${n}p: the player left of the dealer leads first, phase lead`, g.leader === (g.dealer + 1) % n && g.toAct === g.leader && g.phase === 'lead' && g.line === null && g.trick === null);
  check(`R11 ${n}p: every card in exactly one place at the deal`, conservation(g).ok, conservation(g).problem);
  check(`R1.8 ${n}p: hands are kept sorted`, g.hands.every((h) => same(h, sortCards(h))));
}
{
  check('R2.3: the first dealer comes from the seed, or the argument', createGame({ seed: 5, players: 4, firstDealer: 2 }).firstDealer === 2 && same(createGame({ seed: 5, players: 4 }), createGame({ seed: 5, players: 4 })) && throws(() => createGame({ seed: 1, players: 4, firstDealer: 9 })));
  const dealersSeen = new Set();
  for (let s = 0; s < 40; s++) dealersSeen.add(createGame({ seed: s, players: 5 }).firstDealer);
  check('R2.3: the drawn first dealer varies with the seed', dealersSeen.size === 5);
  check('R3: a game needs a seed; another seed deals differently', throws(() => startGame({ players: 4 }), /seed/) && !same(createGame({ seed: 5, players: 4 }).hands, createGame({ seed: 6, players: 4 }).hands));
  const hands = Array.from({ length: 4 }, (_, i) => fullDeck().slice(i * 11, i * 11 + 11));
  const fixed = startGame({ seed: 1, players: 4, deals: [{ hands, night: ['ned-6', 'ned-2', 'ned-5', 'ned-3', 'ned-4', 'ned-7-night'], dawn: ['ned-8', 'ned-7-dawn', 'ned-9', 'ned-10', 'ned-12', 'ned-11'] }] }).state;
  check('R3.3, R3.4: a fixed deal is used as given; the Dawn tail is the removed set ', same(fixed.hands[0], sortCards(hands[0])) && same(fixed.nedRemoved, ['ned-11']) && fixed.nedDeck[0] === 'ned-6' && fixed.nedDeck[10] === 'ned-12');
  check('R3.3: a fixed deal with the wrong shape, a repeat or a bad order is refused', throws(() => createGame({ seed: 1, players: 4, deals: [{ hands: hands.map((h) => h.slice(1)) }] }), /11 cards/)
    && throws(() => createGame({ seed: 1, players: 2, deals: [{ hands: [fullDeck().slice(0, 12), fullDeck().slice(0, 12)] }] }), /twice/)
    && throws(() => createGame({ seed: 1, players: 4, deals: [{ hands, night: ['ned-2'] }] }), /night/));
}
// R2.1, R2.4, R2.5: hands per game and the dealer rotation, through 'continue'.
for (const n of [2, 3, 4, 5]) {
  const g = createGame({ seed: 7, players: n, firstDealer: 1 });
  const dealers = []; const leaders = [];
  let guard = 0;
  while (g.phase !== 'over' && guard++ < 2000) {
    if (g.phase === 'lead' && g.trickNo === 0 && g.trick === null) { dealers.push(g.dealer); leaders.push(g.toAct); }
    applyAction(g, getValidActions(g)[0]);
  }
  const want = Array.from({ length: g.params.handsPerGame }, (_, h) => (1 + h) % n);
  check(`R2.1, R2.4 ${n}p: ${g.params.handsPerGame} hands; the deal passes left; the dealer's left leads first`, same(dealers, want) && same(leaders, want.map((d) => (d + 1) % n)) && g.handLog.length === g.params.handsPerGame);
}
check('R2.5: at 2 players the first dealer deals twice', (() => { const g = createGame({ seed: 3, players: 2, firstDealer: 0 }); const ds = []; while (g.phase !== 'over') { if (g.trickNo === 0 && g.phase === 'lead') ds.push(g.dealer); applyAction(g, getValidActions(g)[0]); } return same(ds, [0, 1, 0]); })());

// ---------- R4 playing a trick: the blind lead, the reveal, must-follow ----------
{
  const g = position({ hands: [['train-5', 'gun-2', 'gun-3'], ['train-3', 'train-4', 'fire-1'], ['gun-9', 'lantern-4', 'lantern-5'], ['fire-7', 'fire-8', 'fire-9']], leader: 0, ned: ['ned-6', 'ned-2', 'ned-3'] });
  check('R4.1: the leader may play any card', getValidActions(g).length === 3 && getPlayBlockReason(g, 0, 'gun-2') === null && conservation(g).ok);
  const v0 = viewFor(g, 0);
  check('R4.2, R10.1: at the lead nobody knows the line: no line, no turned card, no deck order in the view', v0.line === null && v0.trick === null && !('nedDeck' in v0) && v0.pile.length === 0 && !JSON.stringify(v0).includes('"ned-6"'));
  const ev = applyAction(g, { type: 'play', card: 'train-5' });
  check('R4.3, R9.1: the lead lands first, then the Ned card is turned (lead-played, ned-revealed)', same(types(ev), ['lead-played', 'ned-revealed']) && ev[0].card === 'train-5' && ev[1].line === 6 && ev[1].reward === 200 && ev[1].deck === 'night' && same(ev[1].pile, ['ned-6']));
  check('R4.3, R4.8: the line is public once turned and stays face up on the pile', g.line === 6 && g.phase === 'follow' && same(g.pile, ['ned-6']) && viewFor(g, 2).line === 6 && viewFor(g, 3).trick.line === 6);
  check('R4.4: a follower holding the led suit must follow', g.toAct === 1 && same(getValidActions(g).map((a) => a.card), ['train-3', 'train-4']));
  check('R4.4: the reason names the suit and the cards held', /must follow suit: Train was led, and you hold Train 3 and Train 4\./.test(getPlayBlockReason(g, 1, 'fire-1')), getPlayBlockReason(g, 1, 'fire-1'));
  check('R4.6: out of turn and not held are explained; the line never enters legality', /not your turn/.test(getPlayBlockReason(g, 2, 'gun-9')) && /do not hold/.test(getPlayBlockReason(g, 1, 'gun-9')));
}
{
  const g = position({ hands: [['train-5', 'gun-2', 'gun-3'], ['train-3', 'train-4', 'fire-1'], ['gun-9', 'lantern-4', 'fire-2'], ['fire-7', 'fire-8', 'fire-9']], leader: 0 });
  play(g, 'train-5');
  check('R4.6: following is required when able', same(getValidActions(g).map((a) => a.card), ['train-3', 'train-4']));
  const before = JSON.stringify(g);
  check('R4.6: applyAction throws on an illegal card and changes nothing', throws(() => applyAction(g, { type: 'play', card: 'fire-1' })) && JSON.stringify(g) === before);
  check('R16.1: unknown actions and continue mid-hand are refused', /Unknown action/.test(getActionBlockReason(g, { type: 'dance' })) && /Unknown action/.test(getActionBlockReason(g, null)) && getActionBlockReason(g, { type: 'continue' }) !== null);
  play(g, 'train-4');
  check('R4.4: with no card of the led suit, anything goes', same(getValidActions(g).map((a) => a.card), ['lantern-4', 'gun-9', 'fire-2']));
}
{
  // R4.9: a single legal card plays itself (auto), the lead included on the last trick; a lead with several is never auto.
  const g = position({ players: 3, hands: [['train-9', 'train-8'], ['train-2', 'gun-1'], ['gun-3', 'fire-4']], leader: 0, ned: ['ned-6', 'ned-7-night'] });
  const ev = play(g, 'train-9');
  const autos = ev.filter((e) => e.auto);
  check('R4.9: a follower with one card of the led suit plays it at once, marked auto', autos.length >= 1 && autos[0].seat === 1 && autos[0].card === 'train-2');
  check('R4.9: a void follower with a choice is asked', g.toAct === 2 && g.phase === 'follow');
  const ev2 = play(g, 'gun-3');
  const lastLead = ev2.find((e) => e.type === 'lead-played');
  check('R4.9: the last trick plays itself, the lead too, every event still emitted', lastLead && lastLead.auto && ev2.filter((e) => e.type === 'card-played' && e.auto).length === 2 && ev2.some((e) => e.type === 'hand-end'));
  const m = position({ players: 3, hands: [['train-9', 'train-8'], ['train-2', 'gun-1'], ['gun-3', 'fire-4']], leader: 0, ned: ['ned-6', 'ned-7-night'] });
  m.manualSeats = [1];
  const ev3 = play(m, 'train-9');
  check('R4.9: a manual (learner) seat is left to click even a forced card', ev3.filter((e) => e.auto).length === 0 && m.toAct === 1);
  check('R4.9: manualSeats must be real seats', throws(() => startGame({ seed: 1, players: 3, manualSeats: [7] })));
}

// ---------- R5 resolving: the hit, the ricochet, the tie rule ----------
{
  const pl = (...cards) => cards.map((c, i) => ({ seat: i, card: c }));
  const o1 = trickOutcome(pl('train-9', 'train-5', 'gun-6', 'train-7'), 6);
  check('R5.1, R5.2, R5.11: highest at or under hits (any suit), lowest over ricochets; every card has one role', o1.hit.seat === 2 && o1.hit.exact && o1.ricochet.seat === 3 && same(o1.roles, ['flew-high', 'under', 'hit', 'ricochet']));
  check('R5.12: exact only when rank = line', !trickOutcome(pl('train-9', 'train-5'), 6).hit.exact && trickOutcome(pl('train-6'), 6).hit.exact);
  check('R8.1: a card exactly on the line counts as under', trickOutcome(pl('fire-6', 'fire-7'), 6).hit.seat === 0);
  // R5.4 on the hit: two off-suit 6s, then a led-suit 6 played later.
  const t1 = trickOutcome(pl('train-3', 'gun-6', 'fire-6', 'train-6'), 6);
  check('R5.4 hit: a led-suit card beats off-suit cards of the same rank, even played later', t1.hit.seat === 3 && t1.tie.hit && same(t1.roles, ['under', 'under', 'under', 'hit']));
  const t2 = trickOutcome(pl('train-3', 'gun-6', 'fire-6'), 6);
  check('R5.4 hit: between off-suit cards of the same rank, the first played wins', t2.hit.seat === 1 && t2.tie.hit);
  // R5.4 on the ricochet: two off-suit 8s over the line; then a led-suit 8 played later.
  const t3 = trickOutcome(pl('train-12', 'gun-8', 'fire-8', 'train-1'), 6);
  check('R5.4 ricochet: between off-suit cards of the same rank, the first played ricochets', t3.ricochet.seat === 1 && t3.tie.ricochet && t3.hit.seat === 3 && !t3.tie.hit);
  const t4 = trickOutcome(pl('train-12', 'gun-8', 'train-8'), 6);
  check('R5.4 ricochet: the led-suit card of the same rank ricochets, even played later', t4.ricochet.seat === 2 && t4.tie.ricochet && t4.hit === null);
  check('R5.4: no tie flag when no candidate shares the rank', !trickOutcome(pl('train-3', 'gun-6', 'fire-9'), 6).tie.hit && !trickOutcome(pl('train-3', 'gun-6', 'fire-9'), 6).tie.ricochet);
  check('R5.5: a trick may have a hit and no ricochet, a ricochet and no hit, or both', trickOutcome(pl('train-3', 'gun-6'), 12).ricochet === null && trickOutcome(pl('train-3', 'gun-6'), 2).hit === null && trickOutcome(pl('train-3', 'gun-6'), 4).hit && trickOutcome(pl('train-3', 'gun-6'), 4).ricochet);
}

// ---------- the rule book's worked example (Ben holds Train 5 and Train 8) ----------
{
  const ANN = 0; const BEN = 1; const CAT = 2; const DAN = 3;
  const hands = [
    ['train-9', 'fire-11', 'gun-5', 'train-1', 'train-2', 'train-3', 'train-4', 'lantern-1', 'lantern-2', 'fire-1', 'fire-2'], // Ann
    ['train-5', 'train-8', 'lantern-3', 'gun-4', 'train-6', 'train-10', 'lantern-4', 'lantern-5', 'lantern-6', 'gun-2', 'gun-3'], // Ben: no Fire
    ['gun-6', 'fire-8', 'gun-10', 'lantern-7', 'lantern-8', 'lantern-9', 'gun-7', 'gun-8', 'fire-3', 'fire-5', 'fire-6'], // Cat: no Train
    ['train-7', 'fire-4', 'gun-1', 'train-11', 'train-12', 'lantern-10', 'lantern-11', 'gun-9', 'gun-11', 'fire-7', 'fire-9'], // Dan
  ];
  const night = ['ned-6', 'ned-2', 'ned-5', 'ned-3', 'ned-4', 'ned-7-night'];
  const dawn = ['ned-7-dawn', 'ned-8', 'ned-9', 'ned-10', 'ned-12', 'ned-11']; // the 11 is removed
  const { state: g } = startGame({ seed: 'rule-book', players: 4, firstDealer: DAN, deals: [{ hands, night, dawn }] });
  const all = [];
  check('example: Dan deals, Ann leads, the 11 is the removed Dawn card', g.dealer === DAN && g.toAct === ANN && same(g.nedRemoved, ['ned-11']) && g.out.join() === 'lantern-12,gun-12,fire-10,fire-12');
  // Trick 1.
  const e1a = applyAction(g, { type: 'play', card: 'train-9' });
  all.push(...e1a);
  check('example trick 1: Ann fires Train 9 blind; the line is 6, £200', e1a[0].type === 'lead-played' && e1a[1].line === 6 && e1a[1].reward === 200);
  check('example trick 1: Ben holds Train and must follow (Train 5, 6, 8, 10)', same(getValidActions(g).map((a) => a.card), ['train-5', 'train-6', 'train-8', 'train-10']));
  all.push(...play(g, 'train-5'));
  check('example trick 1: Cat is void in Train: free play', getValidActions(g).length === 11);
  all.push(...play(g, 'gun-6'));
  const e1 = play(g, 'train-7');
  all.push(...e1);
  const r1 = e1.find((e) => e.type === 'trick-resolved');
  const h1 = e1.find((e) => e.type === 'ned-hit');
  const c1 = e1.find((e) => e.type === 'ricochet');
  check('example trick 1: Cat\'s Gun 6 hits exactly and takes the 6 (£200); Dan\'s 7 ricochets and takes the Inn card in the middle (1 held, the most); the 9 flew high; Cat leads',
    h1.seat === CAT && h1.exact && same(h1.pile, ['ned-6']) && h1.reward === 200 && c1.seat === DAN && c1.took === 1 && c1.count === 1 && c1.innPile === 0 && same(c1.counts, [0, 0, 0, 1]) && c1.most === 1 && same(c1.mostSeats, [DAN])
    && same(r1.plays.map((p) => p.role), ['flew-high', 'under', 'hit', 'ricochet']) && g.toAct === CAT && g.phase === 'lead' && g.pile.length === 0);
  // Trick 2.
  const e2a = play(g, 'fire-8');
  all.push(...e2a);
  check('example trick 2: Cat fires Fire 8 blind; the line is 2', e2a.find((e) => e.type === 'ned-revealed').line === 2);
  all.push(...play(g, 'fire-4', 'fire-11'));
  check('example trick 2: Ben has no Fire: free play', getValidActions(g).length === 10);
  const e2 = play(g, 'lantern-3');
  all.push(...e2);
  const c2 = e2.find((e) => e.type === 'ricochet');
  check('example trick 2: nobody at or under 2: Ned still standing, the 2 stays; Ben\'s 3 ricochets (his 1st; level with Dan for the most); Ben leads',
    e2.some((e) => e.type === 'ned-standing') && !e2.some((e) => e.type === 'ned-hit') && same(g.pile, ['ned-2']) && c2.seat === BEN && c2.took === 1 && c2.count === 1 && same(c2.mostSeats, [BEN, DAN]) && g.toAct === BEN && same(g.innHeld, [0, 1, 0, 1]));
  // Trick 3.
  const e3a = play(g, 'gun-4');
  all.push(...e3a);
  const rev3 = e3a.find((e) => e.type === 'ned-revealed');
  check('example trick 3: Ben fires Gun 4 blind; the 5 is turned on top of the 2', rev3.line === 5 && same(rev3.pile, ['ned-2', 'ned-5']) && rev3.pileValue === 200);
  const e3 = play(g, 'gun-10', 'gun-1', 'gun-5'); // Ann's Gun 5 is her only Gun: played for her (auto)
  all.push(...e3);
  const h3 = e3.find((e) => e.type === 'ned-hit');
  const c3 = e3.find((e) => e.type === 'ricochet');
  check('example trick 3: Ann\'s 5 hits and takes both Ned cards, £100 + £100 = £200; Cat\'s 10 ricochets (her 1st); Ann leads',
    h3.seat === ANN && same(h3.pile, ['ned-2', 'ned-5']) && h3.count === 2 && h3.reward === 200 && c3.seat === CAT && c3.took === 1 && c3.count === 1 && g.toAct === ANN && same(g.claimed[ANN], ['ned-2', 'ned-5']));
  check('example trick 3: Ann\'s forced Gun 5 was auto-played', e3.some((e) => e.type === 'card-played' && e.seat === ANN && e.auto));
  check('example: three tricks recorded; Ben, Cat and Dan have one Inn card each and Ann none', g.tricks.length === 3 && same(g.innHeld, [0, 1, 1, 1]) && g.innPile === 0 && conservation(g).ok);
  check('example: no Inn card was turned over in three tricks (no inn-turned event, no hostage or miss anywhere)', !all.some((e) => e.type === 'inn-turned' || 'inn' in e || 'kind' in e) && !/inn-[hm]\d|hostage|\"miss|inn-turned/i.test(JSON.stringify(g)));
  // The hand's scores (R6.3): the example's end-of-hand Inn cards are Ann 3, Ben 3, Cat 1, Dan 2 (9 of the 11 tricks' cards; the other 2 are
  // still in the middle and count for nobody): Ann and Ben tie for the most.
  const end = position({ hands: [[], [], [], []], leader: 0,
    claimed: [['ned-2', 'ned-5', 'ned-9', 'ned-12'], ['ned-3', 'ned-7-night'], ['ned-6', 'ned-7-dawn', 'ned-10'], ['ned-4', 'ned-8']],
    innHeld: [3, 3, 1, 2], innPile: 2, ned: [] });
  const rk = reckonHand(end);
  check('example scores: Ann £700 - £500 = £200, Ben £300 - £500 = -£200, Cat £700, Dan £300 (Ann and Ben tie for the most and are both censured)',
    same(rk.rows.map((r) => r.score), [200, -200, 700, 300]) && same(rk.rows.map((r) => r.rewards), [700, 300, 700, 300]) && same(rk.rows.map((r) => r.censure), [500, 500, 0, 0]) && same(rk.censured, [0, 1]) && rk.tie && rk.most === 3 && rk.innLeft === 2);
  check('example scores: £2,000 claimed + the removed Dawn 11 (£300) = the full deck\'s £2,300', rk.rows.reduce((a, r) => a + r.rewards, 0) + rewardFor(nedLine(end.nedRemoved[0]), P) === 2300 && same(end.nedRemoved, ['ned-11']));
}

// ---------- R5.7, R5.8, R8.6: still standing, a pile of three, the hit takes the pile ----------
{
  const g = position({ players: 3, hands: [['train-10', 'train-11', 'train-12', 'train-1'], ['lantern-10', 'lantern-11', 'lantern-12', 'lantern-2'], ['gun-10', 'gun-11', 'gun-12', 'gun-3']],
    leader: 0, ned: ['ned-2', 'ned-3', 'ned-4', 'ned-12'] });
  const e1 = play(g, 'train-10', 'lantern-10', 'gun-10');
  check('R5.7, R5.4: all over: Ned still standing; the led-suit 10 ricochets (ties: led suit first); its player leads', e1.some((e) => e.type === 'ned-standing') && e1.find((e) => e.type === 'ricochet').seat === 0 && g.toAct === 0 && same(g.pile, ['ned-2']));
  play(g, 'train-11', 'lantern-11', 'gun-11');
  play(g, 'train-12', 'lantern-12');
  check('R5.7: the pile grows trick by trick, the newest on top', same(g.pile, ['ned-2', 'ned-3', 'ned-4']) && g.trick.line === 4);
  const e4 = play(g, 'gun-12');
  const hit = e4.find((e) => e.type === 'ned-hit');
  check('R5.8: the next hit takes the whole pile (a pile of three plus the turned card)', hit && hit.seat === 2 && same(hit.pile, ['ned-2', 'ned-3', 'ned-4', 'ned-12']) && hit.count === 4 && hit.reward === 600 && same(g.claimed[2], ['ned-2', 'ned-3', 'ned-4', 'ned-12']));
  check('R5.9: no hit -> the ricochet shooter led each standing trick', g.handLog[0].tricks.slice(0, 3).every((t) => t.standing && t.nextReason === 'ricochet' && t.nextLeader === t.ricochet.seat));
  check('R8.13: only a run of standing tricks makes a pile; the hand ends with an empty pile', g.handLog[0].unclaimed.length === 0 && g.handLog[0].standingTricks === 3);
  check('R5.6: the standing tricks each took the one Inn card in the middle: seat 0 holds 3 and is censured alone; the last trick (all under 12) left 1 in the middle',
    same(g.handLog[0].seats.map((s) => s.innHeld), [3, 0, 0]) && same(g.handLog[0].seats.map((s) => s.ricochets), [3, 0, 0]) && same(g.handLog[0].censured, [0]) && !g.handLog[0].tieForMost && g.handLog[0].innLeft === 1 && g.innPile === 1);
}
{
  // R6.2: a pile still standing after the last trick scores for nobody. (2 players: both cards over the line both times.)
  const g = position({ players: 2, hands: [['train-10', 'train-11'], ['gun-10', 'gun-11']], leader: 0, ned: ['ned-2', 'ned-3'] });
  const ev = play(g, 'train-10', 'gun-11');
  const end = ev.find((e) => e.type === 'hand-end');
  check('R6.2, R8.6: Ned still standing at the end: the pile scores for nobody, and the reckoning shows it', end && same(end.unclaimed, ['ned-2', 'ned-3']) && end.unclaimedValue === 200 && same(g.handLog[0].unclaimed, ['ned-2', 'ned-3']));
  check('R8.10: 2 players: both cards over the line in both tricks', g.handLog[0].tricks.every((t) => t.standing && t.ricochet));
  check('R6.3, 2 players: each seat ricocheted once: a tie for the most, so both are censured, -£500 each; the standing pile scores for nobody', same(g.innHeld, [1, 1]) && same(end.censured, [0, 1]) && same(end.scores, [-500, -500]) && end.tie);
  check('R11: conservation holds in handEnd with a standing pile', conservation(g).ok, conservation(g).problem);
}
{
  // R8.2: all cards at or under: a hit, no ricochet, no Inn card, the hitter leads.
  const g = position({ hands: [['train-3', 'gun-1', 'fire-1'], ['train-12', 'gun-2', 'fire-2'], ['train-4', 'gun-3', 'fire-3'], ['lantern-9', 'gun-4', 'fire-4']], leader: 0, ned: ['ned-12', 'ned-2', 'ned-3'] });
  const ev = play(g, 'train-3', 'train-12', 'train-4', 'lantern-9');
  check('R8.2: all at or under: the highest hits, no ricochet, the Inn card stays in the middle (inn-stays), the hitter leads', ev.find((e) => e.type === 'ned-hit').seat === 1 && !ev.some((e) => e.type === 'ricochet') && ev.some((e) => e.type === 'inn-stays' && e.innPile === 1) && same(g.innHeld, [0, 0, 0, 0]) && g.innPile === 1 && g.toAct === 1);
}
{
  // R5.9.1, R8.5: a hit with a ricochet: the hitter leads; the leader's own card may hit and leads again, blind.
  const g = position({ players: 3, hands: [['train-5', 'gun-1'], ['train-9', 'gun-2'], ['train-2', 'gun-3']], leader: 0, ned: ['ned-6', 'ned-2'] });
  const ev = play(g, 'train-5', 'train-9', 'train-2');
  check('R5.9, R8.5: the leader hits (with a ricochet in the trick) and leads again', ev.find((e) => e.type === 'ned-hit').seat === 0 && ev.find((e) => e.type === 'ricochet').seat === 1 && ev.find((e) => e.type === 'next-lead' && e.reason === 'hit').seat === 0);
  check('R8.12: the Inn card goes to the ricochet shooter, not to the leader or the hitter', g.tricks[0].ricochet.seat === 1 && g.tricks[0].hit.seat === 0 && g.tricks[0].leader === 0 && g.tricks[0].ricochet.count === 1 && g.tricks[0].ricochet.took === 1);
}

// ---------- R9 the order of events ----------
{
  const g = position({ hands: [['train-9', 'gun-1', 'fire-1'], ['train-5', 'gun-2', 'fire-2'], ['gun-6', 'gun-3', 'fire-3'], ['train-7', 'gun-4', 'fire-4']], leader: 0, ned: ['ned-6', 'ned-2', 'ned-3'] });
  const ev = play(g, 'train-9', 'train-5', 'gun-6', 'train-7');
  check('R9.1: lead-played, ned-revealed, card-played x3, trick-resolved, ned-hit, ricochet, next-lead (no Inn card is ever turned over)',
    same(types(ev), ['lead-played', 'ned-revealed', 'card-played', 'card-played', 'card-played', 'trick-resolved', 'ned-hit', 'ricochet', 'next-lead']), types(ev).join(' '));
  check('R9.6: reveal and resolve are event stages, never resting phases', same(ev.map((e) => e.stage), ['lead', 'reveal', 'follow', 'follow', 'follow', 'resolve', 'resolve', 'resolve', 'resolve']) && g.phase === 'lead');
  const ric = ev.find((e) => e.type === 'ricochet');
  check('R5.6, R10.2: the ricochet event carries the seat, the card, its count, every seat\'s count and who is level for the most', ric.seat === 3 && ric.card === 'train-7' && ric.took === 1 && ric.count === 1 && same(ric.counts, [0, 0, 0, 1]) && ric.innPile === 0 && ric.most === 1 && same(ric.mostSeats, [3]));
  const rs = ev.find((e) => e.type === 'trick-resolved');
  check('R5.11, R5.12: trick-resolved gives every card its role and the exact flag', same(rs.plays.map((p) => p.role), ['flew-high', 'under', 'hit', 'ricochet']) && rs.plays[2].exact && !rs.plays[1].exact && rs.hit === 2 && rs.ricochet === 3);
  check('R5.6: the trick record names the ricochet, the Inn cards it took and holds, and the cards taken and left', g.tricks[0].ricochet.seat === 3 && g.tricks[0].ricochet.took === 1 && g.tricks[0].ricochet.count === 1 && g.tricks[0].innTaken === 1 && g.tricks[0].innPileAfter === 0 && !('inn' in g.tricks[0].ricochet) && !('kind' in g.tricks[0].ricochet));
}
{
  // R9.4, R9.5: the Royal Commission, then the hand end rests until 'continue'; the next hand; the game end.
  const g = createGame({ seed: 77, players: 3, firstDealer: 0 });
  let ev = [];
  while (g.phase !== 'handEnd') ev = applyAction(g, getValidActions(g)[0]);
  const he = ev.find((e) => e.type === 'hand-end');
  const rc = ev.find((e) => e.type === 'royal-commission');
  check('R9.4: the last trick resolves (next-lead final), then royal-commission, then hand-end, and the state rests in handEnd',
    ev.some((e) => e.type === 'next-lead' && e.final) && rc && he && types(ev).indexOf('royal-commission') > types(ev).lastIndexOf('next-lead') && types(ev).indexOf('hand-end') === types(ev).indexOf('royal-commission') + 1 && g.phase === 'handEnd');
  check('R9.4, R16.1: in handEnd the only action is continue, by the next dealer', same(getValidActions(g), [{ type: 'continue' }]) && g.toAct === 1 && /continue/.test(getPlayBlockReason(g, g.toAct, 'train-1')));
  const com = commissionOf(g.innHeld);
  check('R6.3, R6.8: the royal-commission event is the Commission\'s count: every seat\'s Inn cards, the most, who is censured, the cost, the cards left in the middle', same(rc.counts, g.innHeld) && rc.innLeft === g.innPile && he.innLeft === g.innPile && rc.most === com.most && same(rc.censured, com.censured) && rc.tie === com.tie && rc.cost === 500);
  check('R6.8: hand-end carries the arithmetic: rewards - censure = score, censure £500 only for a seat censured, and the totals',
    he.rows.every((r) => r.score === r.rewards - r.censure && r.censure === (r.censured ? 500 : 0) && r.censured === com.censured.includes(he.rows.indexOf(r))) && same(he.totals, g.totals) && same(he.scores, g.handLog[0].scores) && same(he.censured, com.censured));
  check('R6.7: the hand record has the per-seat and per-hand fields', ['nedCards', 'rewards', 'score', 'hits', 'exactHits', 'innHeld', 'ricochets', 'censured', 'censure', 'leads'].every((k) => k in g.handLog[0].seats[0])
    && ['dealer', 'firstLeader', 'unclaimed', 'standingTricks', 'ricochetTricks', 'mostInn', 'innLeft', 'censured', 'tieForMost', 'ties', 'tricks'].every((k) => k in g.handLog[0]) && !('mostRicochets' in g.handLog[0]) && !('innTurned' in g.handLog[0]) && !('hostagesTurned' in g.handLog[0]) && !('hostages' in g.handLog[0].seats[0]));
  const ev2 = applyAction(g, { type: 'continue' });
  check('R9.5: continue deals the next hand: hand-start (no removed-card field, no Inn field), then the first lead', same(types(ev2), ['hand-start', 'next-lead']) && ev2[0].handNo === 1 && ev2[0].dealer === 1 && ev2[0].firstLeader === 2
    && !Object.keys(ev2[0]).some((k) => /remov|inn/i.test(k)) && g.phase === 'lead' && g.toAct === 2);
  check('R2.6, R3.7: everything gathered: empty claims, 0 Inn cards held and none in the middle and an empty Ned pile; the game censures carry over', g.claimed.every((r) => r.length === 0) && g.innHeld.every((c) => c === 0) && g.innPile === 0 && g.pile.length === 0 && g.setAside.length === 0 && conservation(g).ok);
  while (g.phase !== 'over') ev = applyAction(g, getValidActions(g)[0]);
  const ge = ev.find((e) => e.type === 'game-end');
  check('R7.1, R9.4: after the last hand, continue ends the game with game-end and the result', ge && same(ge.winners, g.result.winners) && g.toAct === null && getValidActions(g).length === 0 && throws(() => applyAction(g, { type: 'continue' })));
  check('R11: the game-over state keeps the last hand in place', g.handLog.length === 3 && conservation(g).ok);
}
{
  // R16.2: continue is never applied automatically, even with manual seats off.
  const g = position({ players: 2, hands: [['train-1'], ['train-2']], leader: 0, ned: ['ned-2'] });
  play(g, 'train-1');
  check('R16.2: a forced last trick still stops at handEnd (continue is never auto)', g.phase === 'handEnd' && g.handLog.length === 1);
}

// ---------- R5.6 the Inn pile: it builds, a ricochet takes it all; R6.12 leftovers count for nobody ----------
{
  // 3 players, 3 cards each. Trick 1 (line 12) and trick 2 (line 11): every card at or under the line, so the Inn cards stay and build.
  // Trick 3 (line 3): all over; Fire 9 is the lowest and ricochets, taking all 3 Inn cards. Seat 1 already holds 2 from earlier ricochets (preset).
  const g = position({ players: 3, hands: [['train-5', 'gun-4', 'fire-9'], ['train-6', 'gun-3', 'fire-10'], ['train-7', 'gun-2', 'fire-11']], leader: 0, ned: ['ned-12', 'ned-11', 'ned-3'], innHeld: [0, 2, 0] });
  const e1 = play(g, 'train-5'); // seats 1 and 2 hold one Train each: played for them
  check('R5.6: nobody over the line (trick 1): no ricochet, the Inn card stays in the middle (inn-stays, 1 there), the hitter (seat 2) leads',
    e1.some((e) => e.type === 'inn-stays' && e.trickNo === 1 && e.innPile === 1) && !e1.some((e) => e.type === 'ricochet') && g.tricks[0].innTaken === 0 && g.tricks[0].innPileAfter === 1 && g.innPile === 1 && g.tricks[0].nextLeader === 2 && g.toAct === 2);
  check('R10.2: the view shows the Inn cards in the middle and every seat\'s Inn cards', viewFor(g, 0).innPile === 1 && same(viewFor(g, 0).innHeld, [0, 2, 0]) && viewFor(g, 1).innPile === 1);
  const e2 = play(g, 'gun-2'); // trick 2 (Gun led; seats 0 and 1 hold one Gun each), then the last trick is forced
  const inn2 = e2.filter((e) => e.type === 'inn-stays');
  const rico = e2.find((e) => e.type === 'ricochet');
  check('R5.6: trick 2 also leaves nobody over: the middle holds 2', inn2.length === 1 && inn2[0].trickNo === 2 && inn2[0].innPile === 2 && g.tricks[1].innPileAfter === 2 && g.tricks[1].innTaken === 0);
  check('R5.6: trick 3 (all over the line): the lowest card (Fire 9, seat 0) ricochets and takes EVERY Inn card in the middle: 3, the trick\'s own included', rico && rico.seat === 0 && rico.card === 'fire-9' && rico.took === 3 && rico.count === 3 && same(rico.counts, [3, 2, 0]) && rico.innPile === 0
    && g.tricks[2].ricochet.took === 3 && g.tricks[2].innTaken === 3 && g.tricks[2].innPileAfter === 0 && same(g.innHeld, [3, 2, 0]) && g.innPile === 0);
  check('R5.6: the take is counted in the measures: 3 Inn cards, one ricochet, the biggest take 3, none left in the middle', g.measures.innTaken === 3 && g.measures.ricochets === 1 && g.measures.biggestInn === 3 && g.measures.innLeft === 0 && g.handLog[0].innLeft === 0);
  const rc = e2.find((e) => e.type === 'royal-commission');
  check('R6.3: the Commission counts Inn cards, not ricochets: seat 0 made ONE ricochet (3 Inn cards) and seat 1 made two earlier (2 Inn cards): seat 0 is censured alone',
    same(rc.counts, [3, 2, 0]) && same(rc.censured, [0]) && !rc.tie && rc.most === 3 && rc.innLeft === 0 && same(g.handLog[0].seats.map((x) => x.censure), [500, 0, 0]) && same(g.handLog[0].seats.map((x) => x.ricochets), [1, 0, 0]));
  check('R11.3: Inn cards held + in the middle = the tricks played (plus the 2 the position started with)', conservation(g).ok, conservation(g).problem);
  check('R5.9: with a hit in the same trick the hitter leads; with no hit the ricochet shooter leads (trick 3 had no hit, hand over)', g.tricks[2].standing && g.tricks[2].nextLeader === 0 && g.tricks[2].nextReason === 'ricochet');
}
{
  // Leftovers count for nobody: 3 players, 1 card each, every card at or under the line: the one Inn card stays in the middle at the hand end.
  const g = position({ players: 3, hands: [['train-3'], ['gun-5'], ['fire-1']], leader: 0, ned: ['ned-12'], innHeld: [0, 1, 0] });
  const ev = play(g, 'train-3');
  const rc = ev.find((e) => e.type === 'royal-commission');
  check('R6.12: an Inn card left in the middle at the hand end counts for nobody: seat 1 holds 1 and is censured, though 1 more lies in the middle; the leftover is reported',
    g.innPile === 1 && rc.innLeft === 1 && same(rc.censured, [1]) && rc.most === 1 && g.handLog[0].innLeft === 1 && g.measures.innLeft === 1 && same(g.handLog[0].seats.map((x) => x.censure), [0, 500, 0]));
}
{
  // Only leftovers: nobody holds an Inn card, so nobody is censured, however many lie in the middle (the designed no-ricochet hand).
  const g = position({ players: 2, hands: [['train-3', 'train-2'], ['gun-4', 'gun-1']], leader: 0, ned: ['ned-12', 'ned-11'] });
  const ev = play(g, 'train-3', 'gun-4');
  const rc = ev.find((e) => e.type === 'royal-commission');
  check('R6.10, R6.12: two tricks with nobody over: 2 Inn cards in the middle, nobody holds any: nobody is censured and no score is cut',
    g.innPile === 2 && same(g.innHeld, [0, 0]) && same(rc.censured, []) && rc.most === 0 && rc.innLeft === 2 && same(g.handLog[0].scores, [300, 300]));
}
{
  // A pile that lands on a tie. 2 players, 4 tricks. Trick 1 (line 12): both under, the Inn card stays. Trick 2 (line 2): both over; Gun 3 is the lower, so
  // seat 1 takes 2. Trick 3 (line 11): both under, the card stays. Trick 4 (line 3, forced): both over; Train 6 is the lower, so seat 0 takes 2. Level 2 v 2.
  const g = position({ players: 2, hands: [['train-4', 'train-5', 'train-2', 'train-6'], ['gun-9', 'gun-3', 'gun-1', 'gun-7']], leader: 0, ned: ['ned-12', 'ned-2', 'ned-11', 'ned-3'] });
  play(g, 'train-4', 'gun-9');
  check('R5.6: trick 1 (line 12, both under) leaves the Inn card in the middle and the hitter (seat 1) leads', g.innPile === 1 && g.toAct === 1 && same(g.innHeld, [0, 0]));
  play(g, 'gun-3', 'train-5');
  check('R5.6: trick 2 (both over): the lowest (Gun 3) takes the 2 Inn cards in the middle (the earlier one and its own); no hit, so the shooter leads', same(g.innHeld, [0, 2]) && g.innPile === 0 && g.tricks[1].ricochet.took === 2 && g.tricks[1].nextLeader === 1 && g.toAct === 1);
  const ev = play(g, 'gun-1', 'train-2');
  const rc = ev.find((e) => e.type === 'royal-commission');
  check('R6.3, R6.11: 2 v 2 Inn cards, each from a pile of two: both are censured, whoever hit; scores 400 - 500 and 300 - 500',
    same(g.innHeld, [2, 2]) && same(rc.censured, [0, 1]) && rc.tie && rc.most === 2 && rc.innLeft === 0 && same(g.handLog[0].scores, [-100, -200]) && same(g.handLog[0].seats.map((x) => x.ricochets), [1, 1]));
}

// ---------- R6 the Royal Commission, scoring; R7 the result ----------
{
  const c = (xs) => commissionOf(xs);
  check('R6.3: the seat holding the most Inn cards is censured', same(c([3, 1, 0]).censured, [0]) && c([3, 1, 0]).most === 3 && !c([3, 1, 0]).tie);
  check('R6.3: a tie for the most: every seat on it is censured', same(c([2, 1, 2]).censured, [0, 2]) && c([2, 1, 2]).tie && same(c([1, 1, 1, 1]).censured, [0, 1, 2, 3]) && same(c([0, 4, 4, 4, 1]).censured, [1, 2, 3]));
  check('R6.3: nobody ricocheted: nobody is censured', same(c([0, 0, 0]).censured, []) && c([0, 0, 0]).most === 0 && !c([0, 0, 0]).tie && same(c([0, 0]).censured, []));
  check('R6.3: a seat one behind the most is not censured', same(c([4, 3, 3]).censured, [0]));
}
{
  // A tie for the most, played through the engine: seat 0 ricochets in the last trick (1 Inn card, from the middle) and draws level with seat 1.
  const g = position({ players: 3, hands: [['train-12'], ['gun-12'], ['fire-1']], leader: 0, ned: ['ned-2'], innHeld: [1, 2, 0], censures: [0, 1, 0] });
  const ev = play(g, 'train-12', 'gun-12', 'fire-1');
  const rc = ev.find((e) => e.type === 'royal-commission');
  check('R6.3: tied for the most (2 each): both are censured and both pay £500; the hitter keeps £100',
    same(g.innHeld, [2, 2, 0]) && same(rc.censured, [0, 1]) && rc.tie && rc.most === 2 && same(g.handLog[0].scores, [-500, -500, 100]) && same(g.totals, [-500, -500, 100]) && g.handLog[0].tieForMost && same(g.handLog[0].censured, [0, 1]));
  check('R7.3: each censure goes on the game tally (the tie adds one to each of the two seats)', same(g.gameCensures, [1, 2, 0]) && g.measures.censures === 2 && g.measures.commissionTies === 1 && g.measures.commissionHands === 1 && same(g.measures.censuresBy, [1, 1, 0]));
  check('R6.3, describe: a tie reads "censures ... level on 2 Inn cards, the most: -£500 each"', /censures .* and .*level on 2 Inn cards, the most: -£500 each/.test(describeEvent(rc, ['Ann', 'Ben', 'Cy'])), describeEvent(rc, ['Ann', 'Ben', 'Cy']));
}
{
  // Nobody ricocheted: nobody pays.
  const g = position({ players: 3, hands: [['train-3'], ['gun-5'], ['fire-1']], leader: 0, ned: ['ned-12'] });
  const ev = play(g, 'train-3', 'gun-5', 'fire-1');
  const rc = ev.find((e) => e.type === 'royal-commission');
  check('R6.3, R6.12: nobody ricocheted: the Inn card stays in the middle and counts for nobody; the Commission censures nobody and no score is cut', g.innPile === 1 && rc.innLeft === 1 && same(g.innHeld, [0, 0, 0]) && same(rc.censured, []) && rc.most === 0 && !rc.tie && same(g.handLog[0].scores, [0, 300, 0]) && same(g.gameCensures, [0, 0, 0]) && g.measures.censures === 0 && g.measures.commissionHands === 0);
  check('R6.3, describe: "nobody is censured" and the cards left in the middle count for nobody', /nobody is censured/.test(describeEvent(rc, ['A', 'B', 'C'])) && /1 Inn card left in the middle count for nobody/.test(describeEvent(rc, ['A', 'B', 'C'])), describeEvent(rc, ['A', 'B', 'C']));
}
{
  // A 2-player hand with a tie: each seat ricochets once, so both are censured.
  const g = position({ players: 2, hands: [['train-10', 'train-2', 'train-1'], ['gun-11', 'gun-9', 'gun-8']], leader: 0, ned: ['ned-2', 'ned-3', 'ned-12'] });
  play(g, 'train-10', 'gun-11');
  check('R6.3, 2 players: trick 1 all over, Ned stands, the lower card (Train 10) ricochets and its player leads', same(g.innHeld, [1, 0]) && same(g.pile, ['ned-2']) && g.toAct === 0 && g.phase === 'lead');
  const ev = play(g, 'train-2', 'gun-9'); // trick 2: Train 2 hits the pile of two (£200), Gun 9 ricochets; trick 3 is forced
  const he = ev.find((e) => e.type === 'hand-end');
  check('R6.3, 2 players: a 1 v 1 tie for the most: both seats censured, whoever hit (£200 and £300 earned, -£500 each)', same(g.innHeld, [1, 1]) && same(he.censured, [0, 1]) && he.tie && same(he.scores, [-300, -200]));
  check('R6.3, 2 players: both are on the game tally', same(g.gameCensures, [1, 1]));
}
{
  const g = position({ players: 2, hands: [['train-12', 'train-11'], ['gun-12', 'gun-11']], leader: 0, ned: ['ned-2', 'ned-3'] });
  play(g, 'train-12', 'gun-12');
  check('R6.3, R6.5, R8.9: 2 players, a sole most (2 v 0): seat 0 alone is censured, and a censure can drive a hand score and a total below zero',
    same(g.innHeld, [2, 0]) && same(g.handLog[0].censured, [0]) && !g.handLog[0].tieForMost && same(g.handLog[0].scores, [-500, 0]) && g.totals.some((x) => x < 0));
}
{
  const mk = (totals, censures) => ({ n: totals.length, totals, gameCensures: censures, handLog: [{ scores: totals }], measures: { tricks: 9 } });
  const r1 = gameResult(mk([900, 700, 400], [1, 0, 0]));
  check('R7.1: the biggest total wins; margin to the next', same(r1.winners, [0]) && !r1.shared && !r1.tiebreakUsed && r1.margin === 200 && r1.winningScore === 900);
  const r2 = gameResult(mk([900, 900, 400], [2, 1, 0]));
  check('R7.2: tied on the top total: the fewest censures wins', same(r2.winners, [1]) && r2.tiebreakUsed && same(r2.tiedOnTotal, [0, 1]) && r2.margin === 0 && same(r2.censures, [2, 1, 0]));
  const r3 = gameResult(mk([900, 900, 400], [1, 1, 0]));
  check('R7.2: still tied: a shared win', same(r3.winners, [0, 1]) && r3.shared && !r3.tiebreakUsed);
  const r4 = gameResult(mk([800, 800, 800], [1, 1, 2]));
  check('R7.4: three-way tie with 1, 1, 2 censures: the two with 1 share the win', same(r4.winners, [0, 1]) && r4.shared && r4.tiebreakUsed);
  const r5 = gameResult(mk([500, 900, 500, -300], [0, 3, 2, 4]));
  check('R7.5: the ranking by total then censures, equal rank when equal on both; negative totals rank last', same(r5.ranking.map((r) => r.seat), [1, 0, 2, 3]) && same(r5.ranking.map((r) => r.rank), [1, 2, 3, 4])
    && same(gameResult(mk([600, 600], [1, 1])).ranking.map((r) => r.rank), [1, 1]) && 'censures' in r5.ranking[0] && !('hostages' in r5) && !('hostages' in r5.ranking[0]));
  check('R7.2: a game with a tied top total is won by the cleaner record, in words', /by the tiebreak: fewest censures \(1 against 2\)/.test(describeEvent({ type: 'game-end', ...r2 }, ['A', 'B', 'C'])) && /level on censures too/.test(describeEvent({ type: 'game-end', ...r3 }, ['A', 'B', 'C'])));
  // R7.3: the tiebreak counts the whole game, not the last hand.
  const g = createGame({ seed: 11, players: 3 });
  while (g.phase !== 'over') applyAction(g, getValidActions(g)[0]);
  const sumRows = [0, 1, 2].map((s) => g.handLog.reduce((a, h) => a + (h.seats[s].censured ? 1 : 0), 0));
  check('R7.3: game censures are the sum over every hand', same(g.gameCensures, sumRows) && same(g.result.censures, sumRows) && g.measures.censures === sumRows.reduce((a, b) => a + b, 0));
}

// ---------- whole games: conservation (R11), rewards (R6.5), measures ----------
for (const n of [2, 3, 4, 5]) {
  const g = createGame({ seed: 40 + n, players: n });
  const rng = makeRng(`rules-${n}`);
  let steps = 0; let consOk = true; let consProblem = ''; let rewardsOk = true; let leakOk = true;
  while (g.toAct !== null && steps < 2000) {
    if (g.phase === 'handEnd') {
      const rec = g.handLog[g.handLog.length - 1];
      const claimedValue = rec.seats.reduce((a, s) => a + s.rewards, 0);
      const deckValue = [...g.claimed.flat(), ...g.pile].reduce((a, c) => a + rewardFor(nedLine(c), g.params), 0);
      if (claimedValue + rec.unclaimedValue !== deckValue || g.claimed.flat().length + g.pile.length !== g.handSize) rewardsOk = false;
      const com = commissionOf(g.innHeld);
      const heldSum = g.innHeld.reduce((a, b) => a + b, 0);
      const tookBy = g.innHeld.map((_, s) => rec.tricks.filter((t) => t.ricochet && t.ricochet.seat === s).reduce((a, t) => a + t.ricochet.took, 0));
      if (heldSum + rec.innLeft !== g.handSize || rec.innLeft !== g.innPile || heldSum > g.params.innCards || !same(tookBy, g.innHeld) || !same(rec.seats.map((x) => x.innHeld), g.innHeld)) rewardsOk = false;
      if (rec.ricochetTricks !== rec.tricks.filter((t) => t.ricochet).length || !same(rec.censured, com.censured) || rec.mostInn !== com.most || rec.tieForMost !== com.tie) rewardsOk = false;
      if (rec.tricks.some((t, i) => t.innPileAfter !== (t.ricochet ? 0 : (i ? rec.tricks[i - 1].innPileAfter : 0) + 1))) rewardsOk = false;
      if (!same(rec.scores, rec.seats.map((x) => x.rewards - x.censure)) || rec.seats.some((x, s) => x.censured !== com.censured.includes(s) || x.censure !== (x.censured ? g.params.censureCost : 0))) rewardsOk = false;
      if (JSON.stringify(rec).includes(`"${g.nedRemoved[0]}"`) && g.nedRemoved.length) leakOk = false;
    }
    applyAction(g, rngPick(rng, getValidActions(g)));
    const c = conservation(g);
    if (!c.ok) { consOk = false; consProblem = consProblem || c.problem; }
    steps++;
  }
  check(`R11.1-R11.5 ${n}p: every card in exactly one place after every action; the turn count holds`, consOk, consProblem);
  check(`R6.5 ${n}p: rewards claimed + the unclaimed pile = the rewards turned; Inn cards held + left in the middle = the tricks, each seat's Inn cards = what its ricochets took, the middle grows by one a trick and empties at a ricochet; the censure is exactly the most Inn cards (ties all, none at 0)`, rewardsOk);
  check(`R10.3 ${n}p: the hand record never names a removed Dawn card`, leakOk);
  check(`R2.1 ${n}p: the game ends after ${g.params.handsPerGame} hands; nobody may act after the end`, g.phase === 'over' && g.handLog.length === g.params.handsPerGame && getValidActions(g).length === 0 && throws(() => applyAction(g, { type: 'play', card: 'train-1' })));
  check(`measures ${n}p: tricks, hits and standing add up`, g.measures.tricks === g.params.handsPerGame * g.handSize && g.measures.hits + g.measures.standing === g.measures.tricks && g.measures.hands === g.handLog.length);
}

// ---------- R10 the player view: never a leak ----------
{
  let views = 0; let leaks = 0; let firstLeak = ''; let leadLine = 0; let legalBad = 0;
  for (const n of [2, 3, 4, 5]) {
    for (let seed = 0; seed < 6; seed++) {
      const g = createGame({ seed: `view-${n}-${seed}`, players: n });
      const rng = makeRng(`v${n}${seed}`);
      while (g.toAct !== null) {
        for (let s = 0; s < n; s++) {
          const v = viewFor(g, s);
          const text = JSON.stringify({ ...v, handLog: null }); // earlier hands' cards are public history
          views++;
          const hidden = [
            ...g.hands.filter((_, o) => o !== s).flat(), ...g.out, ...g.nedDeck, ...g.nedRemoved,
          ];
          const hit = hidden.find((c) => text.includes(`"${c}"`));
          if (hit) { leaks++; if (!firstLeak) firstLeak = `${n}p ${g.phase} seat ${s}: ${hit}`; }
          if (['hands', 'out', 'nedDeck', 'nedRemoved', 'rng', 'deals', 'innDeck', 'missDiscard', 'hostageRows', 'innLeft', 'hostagesLeft', 'gameHostages'].some((k) => k in v)) { leaks++; if (!firstLeak) firstLeak = 'a hidden field'; }
          if (g.phase === 'lead' && (v.line !== null || v.trick !== null)) leadLine++;
          if (s === g.toAct && !same(legalActionsFromView(v), getValidActions(g))) legalBad++;
          if (s !== g.toAct && legalActionsFromView(v).length) legalBad++;
        }
        applyAction(g, rngPick(rng, getValidActions(g)));
      }
    }
  }
  check('R10.4-R10.6, R10.3: no view ever holds another hand, a left-out card, a deck order or a removed Dawn card, and no Inn-deck or hostage field exists', leaks === 0, `${leaks} in ${views} views; first ${firstLeak}`);
  check('R10.1: in every lead position the view has no line and no turned card', leadLine === 0, `${leadLine}`);
  check('R16.1: legalActionsFromView equals getValidActions for the actor, empty for others', legalBad === 0, `${legalBad}`);
}
{
  const g = createGame({ seed: 9, players: 4 });
  play(g, getValidActions(g)[0].card);
  const v = viewFor(g, g.toAct);
  check('R10.2: the view shows the public counts: Night / Dawn left, every seat\'s Inn cards, the Inn cards in the middle, censures, out count', v.nightLeft === 5 && v.dawnLeft === 5 && same(v.innHeld, [0, 0, 0, 0]) && v.innPile === 0 && !('ricochets' in v) && same(v.gameCensures, [0, 0, 0, 0]) && v.outCount === 4 && v.line !== null);
  check('R10.3: lines still to come: every unturned Ned card, removed ones not told apart', nedUnseen(v).length === 11 && v.dawnLeft === 5 && !('removed' in v));
  check('view: plain JSON, a fresh copy', same(roundTrip(v), v) && (() => { v.hand.pop(); v.totals[0] = 99; return g.hands[v.seat].length === 11 && g.totals[0] !== 99; })());
  check('view: a bad seat is refused', throws(() => viewFor(g, 9)));
}
{
  const g = position({ players: 3, hands: [['train-5', 'gun-2', 'gun-3'], ['gun-4', 'lantern-1', 'lantern-2'], ['fire-9', 'fire-8', 'train-1']], leader: 0 });
  play(g, 'train-5', 'gun-4'); // seat 1 had no Train: void in train
  const v = viewFor(g, 2);
  check('R10.9: playing off the led suit shows a void', same(shownVoids(v)[1], ['train']) && shownVoids(v)[0].length === 0);
  check('unknownCards: the viewer cannot place other hands or the cards out', unknownCards(v).length === 48 - (3 + 2));
}
{
  // determinise: a full state consistent with the view, playable to the end.
  let ok = true; let voidOk = true; let worlds = 0; let problem = '';
  for (const n of [2, 4, 5]) {
    const g = createGame({ seed: 21 + n, players: n });
    const rng = makeRng('det');
    let steps = 0;
    while (g.toAct !== null && steps < 120) {
      const seat = g.toAct;
      const v = viewFor(g, seat);
      const w = determinise(v, rng);
      worlds++;
      const c = conservation(w);
      if (!c.ok) { ok = false; problem = problem || c.problem; }
      if (!same(w.hands[seat], g.hands[seat]) || !w.hands.every((h, s) => h.length === g.hands[s].length) || w.nedDeck.length !== g.nedDeck.length) ok = false;
      if (w.nedDeck.filter((x) => nedDeckOf(x) === 'night').length !== v.nightLeft || !same(w.innHeld, g.innHeld) || w.innPile !== g.innPile || !same(w.gameCensures, g.gameCensures)) ok = false;
      const sv = shownVoids(v);
      for (let s = 0; s < n; s++) if (s !== seat && w.hands[s].some((x) => sv[s].includes(x.slice(0, x.indexOf('-'))))) voidOk = false;
      if (!same(roundTrip(w), w)) ok = false;
      const copy = roundTrip(w);
      let guard = 0;
      while (copy.toAct !== null && guard++ < 2000) applyAction(copy, getValidActions(copy)[0], { silent: true });
      if (copy.phase !== 'over') ok = false;
      applyAction(g, getValidActions(g)[0], { silent: true });
      steps++;
    }
  }
  check('determinise: every world conserves every card, keeps the viewer\'s hand, the counts, the ricochet and censure tallies and the Ned deck\'s public make-up, and plays out', ok, `${worlds} worlds ${problem}`);
  check('determinise: no hand holds a suit its owner has shown it lacks', voidOk);
  const dealt = dealRespectingVoids(['train-1', 'train-2', 'gun-1', 'gun-2', 'fire-1', 'fire-2'], [0, 2, 2], [new Set(), new Set(['train']), new Set(['gun'])], makeRng(1), [1, 2]);
  check('dealRespectingVoids: honours voids and returns the rest as leftover', dealt.hands[1].every((c) => !c.startsWith('train')) && dealt.hands[2].every((c) => !c.startsWith('gun')) && dealt.leftover.length === 2);
}

// ---------- R1.10 describe: the theme wording ----------
{
  const lines = [];
  for (const n of [2, 4, 5]) {
    const { state: g, events } = startGame({ seed: `words-${n}`, players: n });
    const names = ['You', 'Sam', 'Ann', 'Bo', 'Cy'].slice(0, n);
    for (const e of events) lines.push(describeEvent(e, names));
    while (g.toAct !== null) for (const e of applyAction(g, getValidActions(g)[0])) lines.push(describeEvent(e, names));
  }
  const text = lines.filter(Boolean);
  check('R1.10: Ned is hit, never killed; a ricochet goes "into the inn"; the penalty is "censured"; never a hostage', !text.some((l) => /kill|dead|\bdie|hostage|\bmiss(es)?\b/i.test(l)) && text.some((l) => /hits? Ned/.test(l))
    && text.some((l) => /ricochets into the inn: .* takes? \d+ Inn cards? from the middle \(\d+ held/.test(l)) && text.some((l) => /^Nobody is over the line: the Inn card stays in the middle/.test(l)) && text.some((l) => /^The Royal Commission censures /.test(l)));
  check('describe: lines read as English, second person for You, no raw values', text.some((l) => /^You fire blind: /.test(l)) && text.every((l) => !/undefined|NaN|\[object/.test(l)), text.find((l) => /undefined|NaN|\[object/.test(l)));
}

done();
