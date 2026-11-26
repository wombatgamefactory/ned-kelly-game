// scoring.js - the Royal Commission, hand scores and the game result: totals, ranking, tiebreak, shared wins.
//
// The Royal Commission (R6.3): at the end of a hand the seat or seats holding the MOST Inn cards are censured,
// and each loses CENSURE_COST (£500). Seats tied for the most are all censured; if nobody holds any, nobody is.
// Inn cards still in the middle at the end of the hand count for nobody (R6.12).
// Hand score (R6.4) = the rewards on your claimed Ned cards - the censure if you were censured; it may be
// negative (R6.5). Ned cards still standing at the end score for nobody (R6.2).
// The game (R7): the biggest total wins; among the players tied for it, the fewest censures over the
// whole game wins (R7.2, R7.3); still tied = a shared win (R7.4).

import { rewardFor } from './rules.js';
import { nedLine } from './cards.js';

/**
 * Who the Royal Commission censures, from the Inn cards each seat holds (R6.3).
 * @param {number[]} ricochets  Inn cards held by seat (the name is v2's: the count was ricochets then)
 * @returns {{ most: number, censured: number[], tie: boolean }}
 *   most: the highest count; censured: every seat on it (none when the count is 0); tie: two or more seats
 *   are censured together. Also usable mid-hand: `censured` is then who would be censured now.
 */
export function commissionOf(ricochets) {
  const most = Math.max(0, ...ricochets);
  const censured = most > 0 ? ricochets.map((c, s) => (c === most ? s : -1)).filter((s) => s >= 0) : [];
  return { most, censured, tie: censured.length > 1 };
}

/**
 * The reckoning of the hand in progress or just ended (R6.4, R6.8): per seat the rewards, ricochets, whether
 * it is censured and the cost, and the score; plus who the Commission censures and the value of the
 * unclaimed pile.
 * @param {object} state
 * @returns {{ rows: {rewards:number, innHeld:number, ricochets:number, censured:boolean, censure:number, score:number}[],
 *   most:number, censured:number[], tie:boolean, innLeft:number, unclaimedValue:number }}
 *   innHeld: the Inn cards the seat holds; ricochets: the ricochets it made (events, not cards); innLeft: Inn cards
 *   left in the middle, which count for nobody.
 */
export function reckonHand(state) {
  const p = state.params;
  const value = (ids) => ids.reduce((a, id) => a + rewardFor(nedLine(id), p), 0);
  const com = commissionOf(state.innHeld);
  const rows = state.claimed.map((ids, s) => {
    const rewards = value(ids);
    const censured = com.censured.includes(s);
    const censure = censured ? p.censureCost : 0;
    const ricochets = state.tricks.filter((t) => t.ricochet && t.ricochet.seat === s).length;
    return { rewards, innHeld: state.innHeld[s], ricochets, censured, censure, score: rewards - censure };
  });
  return { rows, most: com.most, censured: com.censured, tie: com.tie, innLeft: state.innPile, unclaimedValue: value(state.pile) };
}

/**
 * The result of a finished game (also usable mid-game as a provisional standing).
 * @returns {{ totals:number[], handScores:number[][], censures:number[], winners:number[], shared:boolean,
 *   tiebreakUsed:boolean, tiedOnTotal:number[], ranking:{seat:number,total:number,censures:number,rank:number}[],
 *   winningScore:number, margin:number, hands:number, tricks:number }}
 *   censures: each seat's censures over the whole game (the tiebreak value, R7.3).
 *   winners: seats that win (more than one = shared win, R7.4).
 *   tiebreakUsed: fewest censures separated players tied on the top total (R7.5).
 *   margin: top total minus the next-best total (0 on a tie).
 *   ranking: by total (biggest first), then censures (fewest first); equal on both = equal rank (R7.5).
 */
export function gameResult(state) {
  const n = state.n;
  const totals = [...state.totals];
  const censures = [...state.gameCensures];
  const top = Math.max(...totals);
  const tied = totals.map((t, s) => (t === top ? s : -1)).filter((s) => s >= 0);
  let winners = tied;
  if (tied.length > 1) {
    const fewest = Math.min(...tied.map((s) => censures[s]));
    winners = tied.filter((s) => censures[s] === fewest); // still tied -> shared
  }
  const better = (a, b) => totals[a] > totals[b] || (totals[a] === totals[b] && censures[a] < censures[b]);
  const seats = Array.from({ length: n }, (_, s) => s);
  const ranking = [...seats]
    .sort((a, b) => totals[b] - totals[a] || censures[a] - censures[b] || a - b)
    .map((s) => ({ seat: s, total: totals[s], censures: censures[s], rank: 1 + seats.filter((o) => better(o, s)).length }));
  const sorted = [...totals].sort((a, b) => b - a);
  return {
    totals,
    handScores: state.handLog.map((h) => [...h.scores]),
    censures,
    winners,
    shared: winners.length > 1,
    tiebreakUsed: winners.length < tied.length,
    tiedOnTotal: tied,
    ranking,
    winningScore: top,
    margin: n > 1 ? sorted[0] - sorted[1] : 0,
    hands: state.handLog.length,
    tricks: state.measures.tricks,
  };
}
