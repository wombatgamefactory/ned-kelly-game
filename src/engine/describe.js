// describe.js - plain-English text for actions and events (log lines, button labels).
//
// Pure: takes data, returns strings. `names` is an optional per-seat label array supplied by the UI
// (e.g. ['You', 'Mia', 'Easy bot 2']); without it seats are 'Seat 1', 'Seat 2', ... A seat called "You"
// gets second-person verbs. Every line is safe to show to the whole table: it names only public cards.
// Theme wording (R1.10): Ned is "hit", never a word for taking a life; a ricochet goes "into the inn"; the penalty is being
// "censured by the Royal Commission". No Inn card is ever turned over.

import { cardName, nedName } from './cards.js';
import { SUIT_NAMES } from './rules.js';

export function seatName(seat, names) {
  return names && names[seat] ? names[seat] : `Seat ${seat + 1}`;
}

/** 200 -> '£200'; -300 -> '-£300' (R6.8). */
export function money(x) {
  return x < 0 ? `-£${-x}` : `£${x}`;
}

/** 'hits' -> 'hit' when the subject is "You". */
function verb(subject, v) {
  if (!/^You\b/.test(subject)) return v;
  if (v === 'has') return 'have';
  if (v === 'is') return 'are';
  return v.replace(/s$/, ''); // every other verb used here takes a plain -s
}

function plural(k, one, many) {
  return `${k} ${k === 1 ? one : many}`;
}

export function describeAction(action) {
  if (!action) return '';
  switch (action.type) {
    case 'play': return `Play ${cardName(action.card)}`;
    case 'continue': return 'Continue';
    default: return JSON.stringify(action);
  }
}

/**
 * One log line per event, or null for events not worth a line.
 * @param {object} ev
 * @param {string[]} [names]
 */
export function describeEvent(ev, names) {
  const who = (s) => seatName(s, names);
  switch (ev.type) {
    case 'game-start':
      return `New game for ${ev.players} players, ${plural(ev.handsPerGame, 'hand', 'hands')}.`;
    case 'hand-start': {
      const d = who(ev.dealer);
      const l = who(ev.firstLeader);
      return `Hand ${ev.handNo + 1} of ${ev.handsPerGame}: ${d} ${verb(d, 'deals')} ${ev.handSize} cards each; ${l} ${verb(l, 'leads')} first.`;
    }
    case 'lead-played': {
      const s = who(ev.seat);
      return `${s} ${verb(s, 'fires')} blind: ${cardName(ev.card)}.`;
    }
    case 'ned-revealed':
      return `The line is ${ev.line} (${nedName(ev.ned)}, ${money(ev.reward)}).${ev.pile.length > 1 ? ` The pile is worth ${money(ev.pileValue)}.` : ''}`;
    case 'card-played': {
      const s = who(ev.seat);
      if (ev.followed) return `${s} ${verb(s, 'plays')} ${cardName(ev.card)}.`;
      return `${s} ${verb(s, 'has')} no ${SUIT_NAMES[ev.ledSuit]} and ${verb(s, 'plays')} ${cardName(ev.card)}.`;
    }
    case 'ned-hit': {
      const s = who(ev.seat);
      const what = ev.count > 1 ? `${plural(ev.count, 'Ned card', 'Ned cards')}, ${money(ev.reward)}` : money(ev.reward);
      return `${s} ${verb(s, 'hits')} Ned with ${cardName(ev.card)}${ev.exact ? ', exactly on the line,' : ''} and ${verb(s, 'takes')} ${what}.`;
    }
    case 'ned-standing':
      return `Nothing is at or under ${ev.line}: Ned is still standing (${plural(ev.count, 'Ned card', 'Ned cards')}, ${money(ev.pileValue)} in the pile).`;
    case 'ricochet': {
      const s = who(ev.seat);
      const pos = s === 'You' ? 'Your' : `${s}'s`;
      const status = ev.mostSeats.includes(ev.seat) ? (ev.mostSeats.length === 1 ? ', the most' : ', level for the most') : '';
      return `${pos} ${cardName(ev.card)} ricochets into the inn: ${s} ${verb(s, 'takes')} ${plural(ev.took, 'Inn card', 'Inn cards')} from the middle (${ev.count} held${status}).`;
    }
    case 'inn-stays':
      return `Nobody is over the line: the Inn card stays in the middle (${plural(ev.innPile, 'Inn card', 'Inn cards')} there).`;
    case 'royal-commission': {
      const left = ev.innLeft ? ` ${plural(ev.innLeft, 'Inn card', 'Inn cards')} left in the middle count for nobody.` : '';
      if (!ev.censured.length) return `The Royal Commission sits: nobody holds an Inn card, so nobody is censured.${left}`;
      const list = ev.censured.map((x) => (who(x) === 'You' ? 'you' : who(x)));
      const names2 = list.length === 1 ? list[0] : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
      const each = list.length > 1 ? ' each' : '';
      return `The Royal Commission censures ${names2}${list.length > 1 ? ', level' : ''} on ${plural(ev.most, 'Inn card', 'Inn cards')}, the most: ${money(-ev.cost)}${each}.${left}`;
    }
    case 'next-lead': {
      if (ev.final || ev.reason === 'first') return null;
      const s = who(ev.seat);
      return `${s} ${verb(s, 'leads')} next.`;
    }
    case 'hand-end': {
      const scores = ev.scores.map((x, s) => `${who(s)} ${money(x)}`).join(', ');
      const lost = ev.unclaimed.length ? ` Still standing, scoring for nobody: ${plural(ev.unclaimed.length, 'Ned card', 'Ned cards')}.` : '';
      return `Hand ${ev.handNo + 1} is over. Scores: ${scores}.${lost}`;
    }
    case 'game-end': {
      const names2 = ev.winners.map(who);
      if (ev.shared) return `Shared win: ${names2.join(' and ')} on ${money(ev.winningScore)}${ev.tiedOnTotal.length > 1 ? `, level on censures too (${ev.censures[ev.winners[0]]} each)` : ''}.`;
      const w = names2[0];
      if (ev.tiebreakUsed) {
        const others = ev.tiedOnTotal.filter((s) => s !== ev.winners[0]).map((s) => ev.censures[s]);
        return `${w} ${verb(w, 'wins')} on ${money(ev.winningScore)}, by the tiebreak: fewest censures (${ev.censures[ev.winners[0]]} against ${others.join(', ')}).`;
      }
      return `${w} ${verb(w, 'wins')} with ${money(ev.winningScore)}, ${money(ev.margin)} ahead.`;
    }
    default:
      return null;
  }
}
