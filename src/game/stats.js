// stats.js - Ned Kelly's stats spec: its record fields, CSV columns, summary extras and own section on the
// stats screen. The kit's stats modules (src/kit/stats-store.js and stats-view.js) write everything else:
// the record head and tail, the seat columns, the common tables, the store and the exports.
// This file is imported by port.js; it may import src/kit/stats-fields.js and nothing else from the kit
// (that keeps the import graph free of cycles).
//
// The stored record is { v, id, date, players, seed, rules, rules_code, seats,
//   hand_scores [[score in pounds by seat] by hand], hand_log [per hand: tricks, scores [by seat],
//     rewards [by seat], inn_held [Inn cards held by seat at the hand end], ricochets [ricochets made by seat],
//     censured [1 if the Royal Commission censured the seat, by seat], exact_hits [by seat], unclaimed (Ned cards
//     still standing at the end), standing, inn_left (Inn cards left in the middle: they count for nobody)],
//   totals [by seat], ranking [{ seat, total, censures (over the game: the tiebreak), rank }],
//   winners [seats], shared, tiebreak_used (fewest censures separated seats tied on the top total),
//   tied_on_total (two or more seats level on the top total), winning_score, margin,
//   hands, tricks, standing (tricks with Ned still standing), ricochets (tricks with a ricochet),
//   inn_taken (Inn cards taken by ricochets), censures (censures handed out by the Royal Commission, all seats),
//   exact_hits (hits exactly on the line; absent in records saved before it was added), seconds }.
// (Records saved under the earlier rules carry a retired count instead; they still read, with the new counts as 0.)

import { resultFields, RESULT_COLUMNS, scoresCell, joinCell } from '../kit/stats-fields.js';

/** Whole pounds with a true minus sign: -300 -> '-£300'. */
const gbp = (x) => (x === null || x === undefined || Number.isNaN(x) ? '-' : `${Math.round(x) < 0 ? '-' : ''}£${Math.abs(Math.round(x))}`);

/** One hand's breakdown from a state.handLog entry. */
export function handRecord(h) {
  return {
    tricks: Array.isArray(h.tricks) ? h.tricks.length : 0,
    scores: [...h.scores],
    rewards: h.seats.map((s) => s.rewards),
    inn_held: h.seats.map((s) => s.innHeld || 0),
    ricochets: h.seats.map((s) => s.ricochets || 0),
    censured: h.seats.map((s) => (s.censured ? 1 : 0)),
    exact_hits: h.seats.map((s) => s.exactHits || 0),
    unclaimed: h.unclaimed.length,
    standing: h.standingTricks,
    inn_left: h.innLeft || 0,
  };
}

/** The paragraph and the per-game table of the game's own section (the kit supplies the heading and the line breaks). */
function royalCommissionSection(s, h) {
  const a = s.all;
  const x = a.sums;
  return `<p class="st__muted">Over ${a.deals} hand${a.deals === 1 ? '' : 's'} and ${x.tricks} tricks: ${x.exactHits} exact hits (on the line), ${x.standing} tricks with Ned still standing (${h.pct(x.standing, x.tricks)}), ${x.ricochets} ricochets (${h.pct(x.ricochets, x.tricks)}) taking ${x.innTaken} Inn cards, and ${x.censures} censures by the Royal Commission.${h.small(a.games)}</p>
    ${h.table(['Per game', 'Ricochets', 'Inn cards taken', 'Censures', 'Standing tricks', 'Exact hits'], [`<tr><th scope="row">Average</th><td>${h.per(x.ricochets, a.games)}</td><td>${h.per(x.innTaken, a.games)}</td><td>${h.per(x.censures, a.games)}</td><td>${h.per(x.standing, a.games)}</td><td>${h.per(x.exactHits, a.games)}</td></tr>`])}`;
}

export const stats = {
  /** The record's field names for the per-deal score lists and for the deal count. */
  keys: { scores: 'hand_scores', deals: 'hands' },

  /** Every record field between `seats` and `seconds`, in order. `res` is the engine's game result (state.result). */
  recordFields(st, res) {
    const m = st.measures;
    return {
      hand_scores: st.handLog.map((h) => [...h.scores]),
      hand_log: st.handLog.map(handRecord),
      totals: [...res.totals],
      ...resultFields(res, 'censures'),
      hands: st.handLog.length,
      tricks: m.tricks,
      standing: m.standing,
      ricochets: m.ricochets,
      inn_taken: m.innTaken,
      censures: m.censures,
      exact_hits: m.exactHits,
    };
  },

  /** Every CSV column between the seat columns and duration_seconds: [name, (record) => cell]. */
  csvColumns: [
    ['hands', (r) => r.hands],
    ['hand_scores', (r) => scoresCell(r.hand_scores)],
    ['totals', (r) => joinCell(r.totals)],
    ...RESULT_COLUMNS, // ranks, winner_seats, shared_win, tiebreak_used, tied_on_total, winning_score, margin
    ['tricks', (r) => r.tricks],
    ['standing_tricks', (r) => r.standing],
    ['ricochets', (r) => r.ricochets || 0],
    ['inn_cards_taken', (r) => r.inn_taken || 0],
    ['censures', (r) => r.censures || 0],
    ['exact_hits', (r) => r.exact_hits || 0],
    ['hand_unclaimed', (r) => (r.hand_log || []).map((h) => h.unclaimed).join(' ')],
  ],

  /** The sentence under "Ties and the tiebreak". */
  tiebreak: { rule: 'The tiebreak is the fewest censures by the Royal Commission over the game; if that is level too, the win is shared.' },

  /** Summed per bucket (all games, by player count, by rules) as bucket.sums. */
  sums: (g) => ({
    tricks: g.tricks || 0, standing: g.standing || 0, ricochets: g.ricochets || 0, innTaken: g.inn_taken || 0,
    censures: g.censures || 0, exactHits: g.exact_hits || 0,
  }),

  /** The sentence after "N games played.": money per seat per game and per hand, and the winning margin. */
  lead: (s, h) => `Average per seat: <b>${gbp(h.ratio(s.all.totalSum, s.all.seatGames))}</b> a game, <b>${gbp(h.ratio(s.all.scoreSum, s.all.seatDeals))}</b> a hand. Average winning margin <b>${gbp(s.avgMargin)}</b>.`,

  /**
   * The whole column list of each table, in pounds. The small-sample note of the seat-kind and seat-position
   * tables sits on the Win rate cell (before the money column), so those cells carry it themselves and the kit
   * leaves the row alone.
   */
  columns: {
    kind: [
      ['Seat type', (t, h, k) => h.kindLabel(k)], ['Seats', (t) => t.seats], ['Wins', (t) => t.wins],
      ['Win rate', (t, h) => `${h.pct(t.wins, t.seats)}${h.small(t.seats)}`], ['Avg £ a game', (t, h) => gbp(h.ratio(t.totalSum, t.seats))],
    ],
    seat: [
      ['Position', (t, h, k) => `Seat ${k}`], ['Games', (t) => t.seats], ['Wins', (t) => t.wins],
      ['Win rate', (t, h) => `${h.pct(t.wins, t.seats)}${h.small(t.seats)}`], ['Avg £ a game', (t, h) => gbp(h.ratio(t.totalSum, t.seats))],
    ],
    players: [
      ['Players', (p) => `${p.n} players`], ['Games', (p) => p.games], ['Avg £ a hand', (p, h) => gbp(h.ratio(p.scoreSum, p.seatDeals))],
      ['Avg margin', (p, h) => gbp(h.ratio(p.marginSum, p.games))], ['Avg winning £', (p, h) => gbp(h.ratio(p.winSum, p.games))],
    ],
    rules: [
      ['Rules', (r, h) => h.esc(h.codeLabel(r.code))], ['Games', (r) => r.games], ['Avg £ a hand', (r, h) => gbp(h.ratio(r.scoreSum, r.seatDeals))],
      ['Avg margin', (r, h) => gbp(h.ratio(r.marginSum, r.games))], ['Level on top', (r, h) => h.pct(r.tied, r.games)],
      ['Tiebreak decided', (r, h) => h.pct(r.tiebreak, r.games)], ['Shared win', (r, h) => h.pct(r.shared, r.games)],
    ],
  },

  /** The game's own section, after "Scores by player count". */
  section: { title: 'Hits, ricochets and the Royal Commission', html: (s, h) => royalCommissionSection(s, h) },
};
