// controller-game.mjs - what is Ned Kelly's own in the game flow: the events its log holds. Everything else the old
// controller suite checked (the human and bot turns, refusals, the learner option, pass-and-play, the worker path, the
// failure cap, the resting hand end and its Continue) is the kit's: tests/kit/controller.mjs.
// Semantics: PERMANENTLY GREEN. Exit 1 on any failure. Run: node tests/controller-game.mjs

import { createController } from '../src/kit/controller.js';
import { makeRng, rngPick } from '../src/engine/index.js';
import { suite } from './lib.mjs';

const { check, done } = suite('controller-game');

// One human against three Easy bots, played to the end: a legal action each turn, Continue at every reckoning.
const ctl = createController({ seats: [{ type: 'human' }, { type: 'easy' }, { type: 'easy' }, { type: 'easy' }], seed: 11 });
const rng = makeRng('cg');
let guard = 0;
let refusals = 0; let cardAccepted = 0;
while (!ctl.isFinished() && guard++ < 1000) {
  ctl.runBots();
  if (ctl.isHumanTurn()) {
    if (ctl.isDealEnd()) {
      // at the reckoning a real card of the deck is refused, with a message, and nothing moves
      const before = JSON.stringify(ctl.state);
      const refused = ctl.play({ type: 'play', card: 'train-1' });
      if (!(refused.ok === false && typeof refused.error === 'string' && refused.error.length > 5 && JSON.stringify(ctl.state) === before)) cardAccepted++;
      refusals++;
      ctl.play({ type: 'continue' });
    } else ctl.play(rngPick(rng, ctl.legalActions()));
  }
}
const types = ctl.log.map((l) => l.event.type);
check('the log has the start, the lines turned, the hits, the Royal Commission sittings, the hand ends and the result', ctl.isFinished() && types[0] === 'game-start' && types.includes('ned-revealed') && types.includes('ned-hit')
  && types.filter((t) => t === 'royal-commission').length === 4 && types.filter((t) => t === 'hand-end').length === 4 && types[types.length - 1] === 'game-end');
check('a real card (train-1) is refused at every reckoning, with a message, and the state is unchanged (4 hand ends)', refusals === 4 && cardAccepted === 0, `${refusals} reckonings, ${cardAccepted} wrongly accepted`);
check('the log has a hand start for every hand, and the human is "You" in the lines of their own plays', types.filter((t) => t === 'hand-start').length === 4 && ctl.log.some((l) => /^You (fire|hit|play|lead)/.test(l.text)));

// ---------- the learner option: the human seat is manual, every other seat is not ----------
{
  const learner = createController({ seats: [{ type: 'human' }, { type: 'easy' }, { type: 'easy' }], seed: 12, autoPlayForced: false });
  check('autoPlayForced false: the human seat is the only manual seat', learner.autoPlayForced === false && learner.state.manualSeats.join() === '0');
  const def = createController({ seats: [{ type: 'human' }, { type: 'easy' }], seed: 3 });
  check('autoPlayForced defaults to true with no manual seats; two seats are accepted', def.autoPlayForced === true && def.state.manualSeats.length === 0 && def.state.n === 2);
}

// ---------- pass-and-play: three humans at four seats ----------
{
  const pp = createController({ seats: [{ type: 'human', name: 'Ann' }, { type: 'human', name: 'Bo' }, { type: 'easy' }, { type: 'human', name: 'Cy' }], seed: 'pp' });
  const rng2 = makeRng('pp');
  let handoffs = 0; let leak = false; let g2 = 0;
  while (!pp.isFinished() && g2++ < 2000) {
    pp.runBots();
    if (!pp.isHumanTurn()) continue;
    if (pp.isDealEnd()) { if (pp.needsHandoff()) leak = true; pp.play({ type: 'continue' }); continue; }
    const seat = pp.toAct();
    if (pp.needsHandoff()) { handoffs++; if (pp.shownSeat() === seat) leak = true; pp.reveal(seat); }
    if (pp.needsHandoff() || pp.shownSeat() !== seat) leak = true;
    pp.play(rngPick(rng2, pp.legalActions()));
  }
  check('pass-and-play, 3 humans at 4 seats: more than 20 hand-offs over the game, and a hand is never shown before its owner confirms', pp.isFinished() && handoffs > 20 && !leak, `${handoffs} hand-offs`);
}

done();
