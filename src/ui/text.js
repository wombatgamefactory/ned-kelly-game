// text.js - the sentences the UI shows: trick log lines, turn prompts, hover hints, banners, the
// tiebreak explanation. Pure functions of data (no DOM), so they run in Node tests.
//
// `names` is the per-seat label array from the controller ('You', 'Mia', 'Easy bot 2' ...). A seat
// called "You" gets second-person verbs ("You hit Ned", "your hand").
// Theme wording (R1.10): Ned is "hit", never a word for taking a life; the penalty is the Royal Commission's censure (no Inn card is ever turned over).

import { SUIT_NAMES, cardSuit, cardName, cardValue, nedName, money, legalActionsFromView } from '../engine/index.js';

const isYou = (name) => name === 'You';

/** 'Sam' -> "Sam's", 'You' -> 'your'. */
export function poss(name) {
  return isYou(name) ? 'your' : `${name}'s`;
}

/** Third-person verb to the form that agrees with the name ('hits' -> 'hit' for You). */
function v(name, third, second) {
  return isYou(name) ? (second || third.replace(/s$/, '')) : third;
}

const suitName = (s) => SUIT_NAMES[s];

/** Money for display with a true minus sign: 200 -> '£200', -300 -> '−£300'. (engine money() uses a hyphen.) */
export const pounds = (x) => money(x).replace(/^-/, '−');

/** Caption under the middle Inn pile while a trick resolves (board.innMid), or '' when it is just resting. */
export function innCaption(innMid, names) {
  if (!innMid) return '';
  if (innMid.kind === 'added') return 'This trick adds an Inn card';
  if (innMid.kind === 'taken') return `${names[innMid.seat]} ${v(names[innMid.seat], 'takes')} every Inn card in the middle: ${plural(innMid.count, 'card', 'cards')}`;
  return 'Nobody over the line: the Inn card stays';
}
const plural = (k, one, many) => `${k} ${k === 1 ? one : many}`;

/** "Train was led". */
export function ledText(suit) {
  return `${suitName(suit)} was led`;
}

/**
 * One plain-English line for a resolved trick (the public trick log, R10.8), e.g.
 * "Trick 1, line 6: Ann fired Train 9 blind; Ben Train 5; Cat Gun 6 hits Ned (exact); Dan Train 7
 * ricochets. Cat leads."
 * @param {{n:number, line:number, plays:{seat:number, card:string, role:string|null}[]}} trick  board.last
 * @param {string[]} names
 * @param {{seat:number, final:boolean}} [next]  the next-lead event
 */
export function trickSentence(trick, names, next) {
  const parts = trick.plays.map((p, i) => {
    const who = names[p.seat];
    let clause = i === 0 ? `${who} fired ${cardName(p.card)} blind` : `${who} ${cardName(p.card)}`;
    if (p.role === 'hit') clause += ` ${v(who, 'hits')} Ned${cardValue(p.card) === trick.line ? ' (exact)' : ''}`;
    else if (p.role === 'ricochet') clause += ' ricochets';
    return clause;
  });
  const tail = next && !next.final ? ` ${names[next.seat]} ${v(names[next.seat], 'leads')}.` : '';
  return `Trick ${trick.n}, line ${trick.line}: ${parts.join('; ')}.${tail}`;
}

/** The short banner over the centre for a staged moment (board.banner). */
export function bannerText(banner, names) {
  if (!banner) return '';
  const who = (s) => names[s];
  switch (banner.kind) {
    case 'blind': return `${who(banner.seat)} fired blind: ${cardName(banner.card)}`;
    case 'line': return `The line is ${banner.line} (${banner.deck === 'night' ? 'Night' : 'Dawn'}, ${money(banner.reward)})${banner.count > 1 ? `: the pile is worth ${money(banner.pileValue)}` : ''}`;
    case 'hit': return `${who(banner.seat)} ${v(who(banner.seat), 'hits')} Ned, +${money(banner.reward)}${banner.count > 1 ? ` (${plural(banner.count, 'Ned card', 'Ned cards')})` : ''}${banner.exact ? ', exactly on the line' : ''}`;
    case 'standing': return `Nothing at or under ${banner.line}: Ned is still standing (${money(banner.pileValue)} in the pile)`;
    case 'ricochet': return `Ricochet into the inn: ${who(banner.seat)} ${v(who(banner.seat), 'takes')} every Inn card in the middle (${plural(banner.took, 'card', 'cards')}; ${banner.count} held${banner.mostSeats.includes(banner.seat) ? (banner.mostSeats.length === 1 ? ', the most' : ', level for the most') : ''})`;
    case 'stays': return `Nobody over the line: the Inn card stays in the middle (${plural(banner.innPile, 'Inn card', 'Inn cards')} there)`;
    default: return '';
  }
}

/** What the human should do now, as a sentence. `view` = the seat's view. */
export function turnPrompt(view) {
  if (view.phase === 'handEnd') return 'The hand is over. Read the reckoning, then continue.';
  const acts = legalActionsFromView(view);
  if (view.phase === 'lead') {
    if (acts.length === 1) return `You lead your last card, ${cardName(acts[0].card)}, blind.`;
    return 'You lead, blind: nobody knows the line yet. Play any card; a Ned card is turned as soon as it lands.';
  }
  const led = view.trick.ledSuit;
  const follow = view.hand.filter((c) => cardSuit(c) === led);
  const lineNote = ` The line is ${view.line}.`;
  if (follow.length) {
    if (acts.length === 1) return `${ledText(led)}. ${cardName(acts[0].card)} is the only card you can play.${lineNote}`;
    return `${ledText(led)}. You hold ${suitName(led)}, so you must follow suit.${lineNote}`;
  }
  if (acts.length === 1) return `${ledText(led)} and you have none. ${cardName(acts[0].card)} is your last card.${lineNote}`;
  return `${ledText(led)} and you have none: play any card. Any suit can hit Ned or ricochet.${lineNote}`;
}

/** The sentence for the status line when a bot or another human is to act. */
export function waitingText(board, names, seatTypes) {
  if (board.phase === 'over') return 'Game over.';
  if (board.phase === 'handEnd') return 'The hand is over.';
  if (board.toAct === null) return '';
  const who = names[board.toAct];
  const bot = seatTypes && seatTypes[board.toAct] !== 'human';
  return `${who} ${isYou(who) ? 'are' : 'is'} ${bot ? 'thinking' : 'to play'}.`;
}

/** Hover / tap hint for a card the human may play, from previewCard(). */
export function previewText(pv, names) {
  if (!pv) return '';
  const name = cardName(pv.card);
  if (pv.kind === 'lead') return `${name}: you would lead ${suitName(cardSuit(pv.card))}, blind. The line is turned after your card lands.`;
  const where = pv.under ? `at or under the line (${pv.line})` : `over the line (${pv.line})`;
  if (pv.final) {
    if (pv.role === 'hit') return `${name} is ${where}: it hits Ned and takes ${money(pv.pileValue)}.`;
    if (pv.role === 'ricochet') return `${name} is ${where}: it ricochets into the inn, and you take every Inn card in the middle (${plural(pv.took, 'card', 'cards')}; you hold ${pv.held} now).`;
    if (pv.role === 'under') return `${name} is ${where} but lower than ${cardName(pv.hitCard)}: it hits nothing.`;
    return `${name} flies high: another card is closer over the line, so it hits nothing.`;
  }
  const rest = `${plural(pv.remaining, 'card', 'cards')} still to come`;
  if (pv.role === 'hit') return `${name} is ${where} and would hit Ned as it stands (${money(pv.pileValue)}); ${rest}.`;
  if (pv.role === 'ricochet') return `${name} is ${where} and would ricochet as it stands; ${rest}.`;
  if (pv.role === 'under') return `${name} is ${where} but would not hit as it stands (${names[pv.hitSeat]} ${isYou(names[pv.hitSeat]) ? 'are' : 'is'} higher); ${rest}.`;
  return `${name} is ${where} and flies high as it stands; ${rest}.`;
}

/**
 * The tiebreak explanation for the end screen (R7.2 - R7.4). It names only players tied on the top
 * total, or returns '' when nobody was tied at the top.
 */
export function tiebreakText(result, names) {
  const tied = result.tiedOnTotal;
  if (tied.length < 2) return '';
  const label = (s) => names[s];
  const join = (seats) => (seats.length === 1 ? label(seats[0]) : seats.length === 2 ? `${label(seats[0])} and ${label(seats[1])}` : `${seats.slice(0, -1).map(label).join(', ')} and ${label(seats[seats.length - 1])}`);
  const head = `${join(tied)} tied on ${money(result.winningScore)}.`;
  const counts = `Censures over the game: ${tied.map((s) => `${label(s)} ${result.censures[s]}`).join(', ')}.`;
  if (result.shared && !result.tiebreakUsed) return `${head} ${counts} Still level, so the win is shared.`;
  if (result.tiebreakUsed) {
    const w = result.winners;
    return `${head} Tiebreak: fewest censures. ${counts} ${join(w)} ${w.length > 1 ? 'share the win' : (isYou(label(w[0])) ? 'win' : 'wins')}.`;
  }
  return head;
}

/** One-line summary of the hand for the log. */
export function handEndText(ev, names) {
  return `Hand ${ev.handNo + 1} scores: ${ev.scores.map((x, s) => `${names[s]} ${money(x)}`).join(', ')}.`;
}

/** A Ned card's label, 'Night 6'. */
export { nedName };

