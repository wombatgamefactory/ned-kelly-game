// components.js - HTML string builders for the game screen: seats, the centre (phase banner, the Ned deck,
// the Ned card in play and the standing pile, the Inn deck, the trick), the hand with its line guide, the
// score pad and the log, and the overlays (pass-and-play cover, the reckoning at the end of a hand, the end
// of the game). Pure string functions of a view-model `vm` built in main.js; no DOM access, no game logic.
//
// vm = { board, names, types, humanSeats, me, shown, hand, reasons, hints, myTurn, view,
//        ui, log, state (read-only: handLog, result, params), frame (the playback frame or null) }
//
// The table in short:
//   * every seat shows its cards in hand, the Ned cards it has taken (a pill per card: its line, a moon for
//     Night or a sun for Dawn), the Inn cards it holds (the Royal Commission's count; the seat or seats on the
//     most carry a subtle "Commission's eye" mark) and its £ total;
//   * the centre opens with the NIGHT / DAWN banner and "Cards run 1 to 12", then the Ned deck (Night and Dawn
//     left), the Ned card in play (large, always with its Night / Dawn chip) or the standing pile, and the Inn
//     middle Inn pile (the Inn back and a count, there every trick); below them the lines still to
//     come, the browsable Inn history and the trick;
//   * the trick is staged by board.js frames: the lead lands "fired blind", the line is turned, the follows,
//     then every card is marked (hits Ned, ricochet, under, flew high) and the Inn card is flipped;
//   * the line guide in the hand exists only once the line is known, never for the blind lead (R10.10).
// Theme wording (R1.10): "hits Ned", "takes every Inn card", "censured by the Royal Commission"; nobody is named, no casualties.

import { SUIT_NAMES, cardSuit, cardName, cardValue, money, nedName, rewardFor, nedLine, nedDeckOf, nightCards, dawnCards, commissionOf } from '../engine/index.js';
import { esc, img, cardImg, cardBackImg, badgeImg, avatarId, nedImg, nedBackImg, innBackImg } from './assets.js';
import { turnPrompt, waitingText, bannerText, tiebreakText, pounds, innCaption } from './text.js';

export { esc };

const youName = (n) => n === 'You';
const plural = (k, one, many) => `${k} ${k === 1 ? one : many}`;

export function typeLabel(type) {
  if (type === 'human') return 'Human';
  return `${type.charAt(0).toUpperCase()}${type.slice(1)} bot`;
}

// Night (a moon) and Dawn (a sun) as small inline drawings, so the two decks never rely on colour alone.
export const MOON = '<svg class="gl" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M15.5 3.2A9 9 0 1 0 20.8 15 7.4 7.4 0 0 1 15.5 3.2z" fill="currentColor"/></svg>';
export const SUN = '<svg class="gl" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="4.6" fill="currentColor"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"/></svg>';
const deckGlyph = (deck) => (deck === 'night' ? MOON : SUN);

function badge(vm, s) {
  const t = vm.types[s];
  return `<span class="badge badge--${t === 'human' ? 'human' : 'bot'}">${esc(typeLabel(t))}</span>`;
}

function avatar(s, cls = 'seat__avatar') {
  return img(avatarId(s), { cls, alt: '', label: '', w: 96, h: 96, fallback: `<span class="${esc(cls)} avatar-chip avatar-chip--${(s % 5) + 1}" aria-hidden="true">${s + 1}</span>` });
}

/** The reward on a pile of Ned cards, in pounds. */
const pileValue = (ids, params) => ids.reduce((a, id) => a + rewardFor(nedLine(id), params), 0);

/** One Ned card taken: its line, with a moon (Night) or a sun (Dawn). */
function nedPill(id) {
  const deck = nedDeckOf(id);
  return `<i class="npill npill--${deck}" title="${esc(nedName(id))}" role="img" aria-label="${esc(nedName(id))}">${deckGlyph(deck)}<b>${nedLine(id)}</b></i>`;
}

/** The Inn back with the number of Inn cards held, as one small badge. */
const innBadge = (k) => `<span class="innbadge" role="img" aria-label="${plural(k, 'Inn card', 'Inn cards')}">${innBackImg('innbadge__img')}<b>${k}</b></span>`;

// ---------- seats ----------

export function seatHtml(vm, s, area) {
  const b = vm.board;
  const name = vm.names[s];
  const toAct = b.toAct === s && (b.phase === 'lead' || b.phase === 'follow');
  const tags = [];
  if (b.phase !== 'over' && b.dealer === s) tags.push('<span class="tag tag--dealer" title="Dealer this hand">Dealer</span>');
  if (toAct) tags.push(`<span class="tag tag--turn">${vm.types[s] === 'human' && vm.humanSeats.length === 1 ? 'Your turn' : 'To play'}</span>`);
  const cards = b.handCounts[s];
  const hitting = b.trick && b.trick.resolved && b.trick.plays.some((p) => p.seat === s && p.role === 'hit');
  const claimed = b.claimed[s];
  const taken = pileValue(claimed, vm.state.params);
  const held = b.innHeld[s];
  const eye = commissionOf(b.innHeld).censured.includes(s); // the Commission would censure this seat if the hand ended now
  const handPts = taken; // the Commission counts at the end of the hand, so this hand so far is the Ned rewards
  const showPts = claimed.length && b.phase !== 'over' && b.phase !== 'handEnd';
  return `<article class="seat area-${area}${toAct ? ' is-turn' : ''}${hitting ? ' is-winning' : ''}${eye ? ' is-eye' : ''}" data-seat="${s}" aria-label="${esc(name)}">
    <header class="seat__head">
      ${avatar(s)}
      <div class="seat__id"><b class="seat__name">${esc(name)}</b>${badge(vm, s)}</div>
      <div class="seat__tags">${tags.join('')}</div>
      <div class="seat__cards" title="Cards in hand" aria-label="${plural(cards, 'card', 'cards')} in hand"><b class="seat__cardsnum" data-cards="${s}">${cards}</b><small>cards in hand</small></div>
    </header>
    <div class="seat__chips">
      <div class="schip schip--ned${b.fx && b.fx.hit === s ? ' fx-bump' : ''}" title="Ned cards taken this hand: ${esc(claimed.map(nedName).join(', ') || 'none')}">
        <span class="schip__top"><b>${claimed.length}</b><i>Ned card${claimed.length === 1 ? '' : 's'}</i>${claimed.length ? `<em>${esc(money(taken))}</em>` : ''}</span>
        ${claimed.length ? `<span class="pills">${claimed.map(nedPill).join('')}</span>` : ''}
      </div>
      <div class="schip schip--inn${eye ? ' is-eye' : ''}${b.fx && b.fx.ricochet === s ? ' fx-bump' : ''}" title="Inn cards held this hand: ${held}.${eye ? ` The Royal Commission would censure this trooper if the hand ended now (${pounds(-b.censureCost)}).` : ''}">
        <span class="schip__top">${innBadge(held)}<i>Inn card${held === 1 ? '' : 's'}</i>${eye ? '<em class="eye" title="The Royal Commission would censure this trooper if the hand ended now">Commission\'s eye</em>' : ''}</span>
      </div>
    </div>
    <footer class="seat__score">
      <span class="total" title="Total over finished hands. Ned rewards this hand so far: ${esc(pounds(handPts))}. The Royal Commission counts at the end of the hand.">Total <b>${esc(pounds(b.totals[s]))}</b>${showPts ? `<small class="plus"> ${handPts >= 0 ? '+' : ''}${esc(pounds(handPts))} this hand</small>` : ''}</span>
    </footer>
  </article>`;
}

// ---------- the table: seats round the centre ----------

export function tableHtml(vm) {
  const n = vm.board.n;
  const seats = [];
  for (let k = 0; k < n; k++) {
    const s = (vm.me + k) % n;
    seats.push(seatHtml(vm, s, k === 0 ? 'me' : `r${k}`));
  }
  return `<div class="table" data-n="${n}">
    ${seats.slice(1).join('')}
    <div class="area-centre" data-stage="${esc(stageOf(vm.board))}">${centreHtml(vm)}</div>
    ${seats[0]}
  </div>`;
}

/** Which beat of the trick the board is on: idle, blind (lead down, line not turned), line, follow, resolve, hit, standing, inn. */
export function stageOf(b) {
  if (b.banner && b.banner.kind) return b.banner.kind;
  if (b.trick) return b.trick.resolved ? 'resolve' : (b.trick.line === null ? 'blind' : 'follow');
  return 'idle';
}

// ---------- the phase banner ----------

/** 'night' while the next or current line comes from the Night cards, 'dawn' once it comes from Dawn. */
export function phaseOf(b) {
  if (b.trick && b.trick.ned) return nedDeckOf(b.trick.ned);
  return b.nightLeft > 0 ? 'night' : 'dawn';
}

export function phaseHtml(vm) {
  const b = vm.board;
  if (b.phase === 'over' || b.phase === 'handEnd') return '';
  const night = phaseOf(b) === 'night';
  const lines = night ? [2, 7] : [7, 12];
  const p = vm.state.params;
  const pay = `${money(rewardFor(lines[0], p))} to ${money(rewardFor(lines[1], p))}`;
  return `<div class="phase phase--${night ? 'night' : 'dawn'}" id="phase" role="status" aria-label="${night ? 'Night' : 'Dawn'}: lines ${lines[0]} to ${lines[1]}, cards run 1 to 12">
    <span class="phase__icon">${night ? MOON : SUN}</span>
    <b class="phase__name">${night ? 'NIGHT' : 'DAWN'}</b>
    <span class="phase__text"><span>Lines ${lines[0]} to ${lines[1]}, pays ${esc(pay)}</span><strong class="phase__range">Cards run 1 to 12</strong></span>
  </div>`;
}

// ---------- status ----------

export function statusHtml(vm) {
  const b = vm.board;
  const names = vm.names;
  let line1;
  if (b.phase === 'over') line1 = 'Game over';
  else {
    const hand = `Hand ${Math.min(b.handNo + 1, b.handsPerGame)} of ${b.handsPerGame}`;
    const trick = b.phase === 'handEnd' ? 'Hand over' : `Trick ${Math.min(b.trickNo + 1, b.handSize)} of ${b.handSize}`;
    line1 = `${hand} &middot; ${trick} &middot; Dealer: ${esc(names[b.dealer])}`;
  }
  let prompt = '';
  if (vm.myTurn && vm.view && !vm.frame) prompt = turnPrompt(vm.view);
  else prompt = waitingText(b, names, vm.types);
  return `<div class="status" role="status"><p class="status__line">${line1}</p><p class="status__prompt" id="prompt">${esc(prompt)}</p></div>`;
}

// ---------- the Ned deck, the Ned card in play, the Inn deck ----------

/** The 12 Ned lines as little tiles: turned ones dim, the rest still to come. Removed Dawn cards are never told apart (R10.3). */
function linesHtml(vm) {
  const b = vm.board;
  const turned = new Set([...b.pile, ...b.claimed.flat()]);
  const row = (ids, deck) => ids.map((id) => `<li class="ltile ltile--${deck}${turned.has(id) ? ' is-turned' : ''}" title="${esc(nedName(id))}${turned.has(id) ? ' (turned)' : ' (still to come)'}"><span class="sr-only">${esc(nedName(id))}${turned.has(id) ? ' turned' : ' still to come'}</span><b aria-hidden="true">${nedLine(id)}</b></li>`).join('');
  const dawnTotal = dawnCards().length;
  return `<div class="lines" id="lines">
    <p class="lines__head"><b>Lines still to come</b> <small id="dawnleft">${b.dawnLeft} of ${dawnTotal} Dawn in the deck</small></p>
    <div class="lines__rows">
      <ul class="lrow lrow--night" aria-label="Night lines">${MOON}${row(nightCards(), 'night')}</ul>
      <ul class="lrow lrow--dawn" aria-label="Dawn lines">${SUN}${row(dawnCards(), 'dawn')}</ul>
    </div>
  </div>`;
}

function deckSlotHtml(vm) {
  const b = vm.board;
  const left = b.nightLeft + b.dawnLeft;
  const card = left
    ? `${nedBackImg(b.nightLeft ? 'night' : 'dawn', 'slot__img')}<span class="count" aria-hidden="true">${left}</span>`
    : '<span class="slot__empty">Empty</span>';
  return `<figure class="slot slot--deck"><div class="slot__card">${card}</div>
    <figcaption><b>Ned deck</b><span id="deckcount">${b.nightLeft} Night, ${b.dawnLeft} Dawn left</span></figcaption></figure>`;
}

function playSlotHtml(vm) {
  const b = vm.board;
  const names = vm.names;
  const params = vm.state.params;
  const t = b.trick || b.last || null;
  const turned = t && t.ned ? t.ned : null;
  const older = b.pile.filter((id) => id !== turned);
  let card;
  let cap;
  if (turned) {
    const flip = b.fx && b.fx.reveal ? ' fx-flip' : '';
    const shown = older.slice(-3);
    const stack = older.length ? `<span class="nedolder" aria-label="Still standing under it: ${esc(older.map(nedName).join(', '))}">${shown.map((id, i) => `<span class="nedolder__item" style="--i:${shown.length - 1 - i}">${nedImg(id, { cls: 'nedolder__img' })}</span>`).join('')}</span>` : '';
    card = `${stack}<span class="nedturn${flip}">${nedImg(turned, { cls: 'slot__img' })}</span>`;
    const hitter = t.plays ? t.plays.find((p) => p.role === 'hit') : null;
    const value = t.reward !== undefined ? t.reward : pileValue(b.pile, params);
    if (t.reward !== undefined && hitter) cap = `<b id="line">Taken by ${esc(names[hitter.seat])}</b><span>${esc(money(t.reward))}${t.taken > 1 ? ` (${plural(t.taken, 'Ned card', 'Ned cards')})` : ''}</span>`;
    else if (t.standing) cap = `<b id="line">Ned is still standing</b><span>${esc(plural(b.pile.length, 'Ned card', 'Ned cards'))}, ${esc(money(value))}</span>`;
    else cap = `<b id="line">The line is <em class="linenum">${t.line}</em></b><span>${nedDeckOf(turned) === 'night' ? 'Night' : 'Dawn'} card, ${esc(money(value))}${older.length > 0 ? ' with the pile' : ''}</span>${older.length ? `<span class="standing">Still standing: ${esc(older.map(nedName).join(', '))}</span>` : ''}`;
  } else if (b.pile.length) {
    const shown = b.pile.slice(-5);
    card = `<span class="nedolder nedolder--only">${shown.map((id, i) => `<span class="nedolder__item" style="--i:${i}">${nedImg(id, { cls: 'nedolder__img' })}</span>`).join('')}</span>`;
    cap = `<b id="line">Ned is still standing</b><span>${esc(plural(b.pile.length, 'Ned card', 'Ned cards'))}, ${esc(money(pileValue(b.pile, params)))}: the next hit takes them all</span><span class="standing">${esc(b.pile.map(nedName).join(', '))}</span>`;
  } else {
    card = '<span class="slot__empty">No line yet</span>';
    cap = `<b id="line">${b.phase === 'lead' ? 'The line is not turned yet' : 'No Ned card in play'}</b><span>${b.phase === 'lead' ? 'The lead is blind' : ''}</span>`;
  }
  return `<figure class="slot slot--play"><div class="slot__card slot__card--play">${card}</div><figcaption>${cap}</figcaption></figure>`;
}

function innSlotHtml(vm) {
  const b = vm.board;
  const mid = b.innMid;
  const count = mid ? mid.count : b.innPile;
  const com = commissionOf(b.innHeld);
  const eye = com.censured.length ? `<span class="eyeline" id="eye">Commission's eye: ${esc(com.censured.map((x) => vm.names[x]).join(', '))} (${plural(com.most, 'Inn card', 'Inn cards')})</span>` : '';
  const layers = Math.min(count, 3);
  const stack = count
    ? `${Array.from({ length: layers }, (_, i) => `<span class="innlayer" style="--i:${layers - 1 - i}">${innBackImg('slot__img')}</span>`).join('')}<span class="count" aria-hidden="true">${count}</span>`
    : '<span class="slot__empty">Empty</span>';
  const cap = innCaption(mid, vm.names);
  return `<figure class="slot slot--inn"><div class="slot__card slot__card--inn${mid ? ` slot__card--${mid.kind}` : ''}">${stack}</div>
    <figcaption><b id="innmiddle">${plural(count, 'Inn card', 'Inn cards')} ${mid && mid.kind === 'taken' ? 'taken' : 'in the middle'}</b><span>Every trick adds one; a ricochet takes them all</span>${cap ? `<em class="inncap inncap--${mid.kind}" id="inncap">${esc(cap)}</em>` : ''}${eye}</figcaption></figure>`;
}

/** The ricochets of this hand, newest first: who took how many Inn cards, in which trick (the public Inn history). */
function innLogHtml(vm) {
  const b = vm.board;
  const total = b.takes.reduce((a, x) => a + x.took, 0);
  const open = vm.ui.panels.takes ? ' open' : '';
  const items = [...b.takes].reverse().map((x) => `<li class="innlog__item">${innBadge(x.took)}<span>Trick ${x.trick}: ${esc(vm.names[x.seat])} ${vm.names[x.seat] === 'You' ? 'take' : 'takes'} ${plural(x.took, 'Inn card', 'Inn cards')}</span></li>`).join('');
  return `<details class="innlog" data-panel="takes" id="innlog"${open}><summary>Ricochets this hand: ${b.takes.length} (${plural(total, 'Inn card', 'Inn cards')} taken)</summary>
    <ul class="innlog__list">${items || '<li class="innlog__item">None yet.</li>'}</ul></details>`;
}

// ---------- trick ----------

const ROLE_MARK = { hit: 'hits Ned', under: 'under, no hit', ricochet: 'ricochet', 'flew-high': 'flew high' };

export function trickHtml(vm) {
  const b = vm.board;
  const names = vm.names;
  const params = vm.state.params;
  const t = b.trick || (vm.frame && b.last ? b.last : null);
  const startSeat = t ? t.leader : (b.toAct !== null ? b.toAct : 0);
  const order = t ? t.seats : Array.from({ length: b.n }, (_, k) => (startSeat + k) % b.n);
  const slots = order.map((s) => {
    const idx = t ? t.plays.findIndex((x) => x.seat === s) : -1;
    const p = idx >= 0 ? t.plays[idx] : null;
    if (!p) return `<li class="tplay tplay--empty"><span class="tplay__slot"></span><span class="tplay__who">${esc(names[s])}</span></li>`;
    const tags = [];
    if (idx === 0) tags.push(['led', 'fired blind']);
    if (p.role === 'hit') {
      const reward = t.reward !== undefined ? t.reward : pileValue(b.pile, params);
      tags.push(['hit', `hits Ned, +⁠${money(reward)}${cardValue(p.card) === t.line ? ', exact' : ''}`]);
    } else if (p.role === 'ricochet') {
      tags.push(['ricochet', t.inn ? `ricochet: takes ${plural(t.inn.took, 'Inn card', 'Inn cards')}` : 'ricochet']);
    } else if (p.role) tags.push([p.role, ROLE_MARK[p.role]]);
    const cls = p.role === 'hit' ? ' is-winner' : (p.role === 'flew-high' || p.role === 'under' ? ' is-lost' : (p.role === 'ricochet' ? ' is-ricochet' : ''));
    return `<li class="tplay${cls}" data-role="${p.role || ''}"><span class="tplay__card">${cardImg(p.card, { alt: cardName(p.card) })}</span><span class="tplay__who">${esc(names[s])}</span><span class="tplay__tags">${tags.map(([k, x]) => `<i class="mark mark--${k}">${esc(x)}</i>`).join('')}</span></li>`;
  }).join('');
  let title;
  if (!t) title = b.phase === 'handEnd' || b.phase === 'over' ? 'No trick' : `Trick ${b.trickNo + 1}`;
  else title = `Trick ${t.n} &middot; <span class="led led--${t.ledSuit}">${badgeImg(t.ledSuit, 'led__badge')}${esc(`${SUIT_NAMES[t.ledSuit]} led`)}</span>`;
  let msg = bannerText(b.banner, names);
  if (!msg && !t && b.phase === 'lead' && b.toAct !== null) msg = `${names[b.toAct]} ${youName(names[b.toAct]) ? 'lead' : 'leads'} the next trick, blind.`;
  return `<div class="trick"><p class="trick__title">${title}</p><ol class="tplays">${slots}</ol><p class="trick__msg${b.banner ? ' is-banner' : ''}" id="trick-msg">${esc(msg)}</p></div>`;
}

/** The Ned deck, the Ned card in play (or the standing pile) and the Inn deck, side by side. */
export function nedHtml(vm) {
  return `<div class="nedrow">${deckSlotHtml(vm)}${playSlotHtml(vm)}${innSlotHtml(vm)}</div>`;
}

function centreHtml(vm) {
  const b = vm.board;
  if (b.phase === 'over') return `${statusHtml(vm)}<div class="trick"><p class="trick__title">Game over</p></div>`;
  return `${phaseHtml(vm)}${statusHtml(vm)}${nedHtml(vm)}${trickHtml(vm)}<div class="extras">${linesHtml(vm)}${innLogHtml(vm)}</div>`;
}

// ---------- the hand ----------

export function handHtml(vm) {
  const hand = vm.hand;
  if (!hand) return '';
  const line = vm.myTurn && vm.view && vm.view.phase === 'follow' ? vm.view.line : null; // never at the blind lead (R10.10)
  const items = hand.map((card, i) => {
    const reason = vm.reasons.get(card) || null;
    const hint = vm.hints.get(card) || null;
    const legal = vm.myTurn && !reason;
    const suit = cardSuit(card);
    const cls = ['card', `card--${suit}`];
    if (!vm.myTurn) cls.push('is-wait');
    else if (legal) cls.push('is-legal'); else cls.push('is-blocked');
    if (i === 0 || cardSuit(hand[i - 1]) !== suit) cls.push('is-first');
    if (vm.ui.selected === card) cls.push('is-selected');
    let mark = '';
    if (line !== null) mark = `<span class="card__hint ${cardValue(card) <= line ? 'is-under' : 'is-over'}" aria-hidden="true">${cardValue(card) <= line ? 'under' : 'over'}</span>`;
    const title = !vm.myTurn ? `${cardName(card)}: wait for your turn` : (reason || `Play ${cardName(card)}`);
    const sr = line !== null ? (cardValue(card) <= line ? ' (at or under the line)' : ' (over the line)') : '';
    return `<button type="button" class="${cls.join(' ')}" data-action="play" data-card="${card}"${hint ? ` data-role="${hint.role || 'lead'}"` : ''} title="${esc(title)}" aria-label="${esc(cardName(card) + sr)}"${legal ? '' : ' aria-disabled="true"'}>${cardImg(card)}${mark}</button>`;
  }).join('');
  return `<div class="hand${line !== null ? ' has-guide' : ''}" role="group" aria-label="Your hand, sorted by suit">${items}</div>`;
}

/** No decision here is anything but a card; the hand end's Continue is on the reckoning panel. */
export function decisionHtml() {
  return '';
}

/** The line guide's one-line summary: how many playable cards are at or under the line and over it. */
function guideText(vm) {
  const line = vm.view.line;
  const legal = vm.hand.filter((c) => !vm.reasons.get(c));
  const under = legal.filter((c) => cardValue(c) <= line).sort((a, b) => cardValue(b) - cardValue(a));
  const over = legal.filter((c) => cardValue(c) > line).sort((a, b) => cardValue(a) - cardValue(b));
  const u = `${under.length} at or under the line${under.length ? ` (highest: ${cardName(under[0])})` : ''}`;
  const o = `${over.length} over${over.length ? ` (lowest: ${cardName(over[0])})` : ''}`;
  return `You can play ${u} and ${o}.`;
}

export function handBoxHtml(vm) {
  const who = vm.humanSeats.length > 1 ? `${esc(vm.names[vm.shown])}'s hand` : 'Your hand';
  if (vm.hand === null) {
    // Pass-and-play and it is not this human's decision (or nobody is human): never show a hand.
    if (vm.humanSeats.length === 0) return '';
    return `<div class="handbox handbox--hidden"><p class="handbox__title">Hands are hidden</p>${cardBackImg('handbox__back')}</div>`;
  }
  const playing = vm.myTurn;
  const legend = playing && vm.view.phase === 'follow'
    ? `<p class="legend guide" id="guide"><b>The line is ${vm.view.line}.</b> <span class="hint-dot is-under">&le;</span> at or under it <span class="hint-dot is-over">&gt;</span> over it. ${esc(guideText(vm))} Dimmed cards cannot be played: hover or tap one to see why.</p>`
    : (playing ? '<p class="legend">You lead blind: play any card. The Ned card is turned after it lands.</p>' : '');
  const title = `${who} <span>sorted by suit, numbers run 1 to 12</span>`;
  return `<div class="handbox${vm.myTurn ? ' is-turn' : ''}">
    ${vm.myTurn ? decisionHtml(vm) : ''}
    <p class="handbox__title">${title}</p>
    <div class="hand-wrap">${handHtml(vm)}</div>
    ${legend}
    <p class="preview" id="preview" aria-live="polite"></p>
    <p class="note" id="note" role="status">${esc(vm.ui.note || '')}</p>
  </div>`;
}

// ---------- score pad and log ----------

export function padHtml(vm) {
  const b = vm.board;
  const log = vm.state.handLog;
  const names = vm.names;
  const rows = [];
  for (let h = 0; h < b.handsPerGame; h++) {
    if (h < log.length && (h < b.handNo || b.phase === 'over' || b.phase === 'handEnd')) {
      const rec = log[h];
      rows.push(`<tr><th scope="row">Hand ${h + 1}</th>${rec.scores.map((x, s) => { const sd = rec.seats[s]; return `<td${sd.censured ? ' class="is-censured"' : ''} title="${esc(`Ned ${money(sd.rewards)}, ${plural(sd.innHeld, 'Inn card', 'Inn cards')}${sd.censured ? `, censured by the Royal Commission ${pounds(-sd.censure)}` : ''}`)}">${esc(pounds(x))}${sd.censured ? `<small class="cens">${esc(pounds(-sd.censure))}</small>` : ''}</td>`; }).join('')}</tr>`);
    } else if (h === b.handNo && b.phase !== 'over') {
      rows.push(`<tr class="is-now"><th scope="row">Hand ${h + 1} <small>so far</small></th>${names.map((_, s) => `<td title="${esc(`This hand so far: ${plural(b.claimed[s].length, 'Ned card', 'Ned cards')}, ${plural(b.innHeld[s], 'Inn card', 'Inn cards')} held. The Royal Commission counts at the end of the hand.`)}">${esc(pounds(pileValue(b.claimed[s], vm.state.params)))}</td>`).join('')}</tr>`);
    } else {
      rows.push(`<tr class="is-todo"><th scope="row">Hand ${h + 1}</th>${names.map(() => '<td>&middot;</td>').join('')}</tr>`);
    }
  }
  return `<table class="pad"><caption class="sr-only">Score pad</caption>
    <thead><tr><th scope="col"></th>${names.map((n, s) => `<th scope="col" title="${esc(n)}">${avatar(s, 'pad__avatar')}<span class="pad__name">${esc(n)}</span></th>`).join('')}</tr></thead>
    <tbody>${rows.join('')}</tbody>
    <tfoot><tr><th scope="row">Total</th>${b.totals.map((t) => `<td>${esc(pounds(t))}</td>`).join('')}</tr>
    <tr class="pad__cens"><th scope="row" title="Times the Royal Commission has censured each trooper this game (the tiebreak)">Censures</th>${b.gameCensures.map((c) => `<td>${c}</td>`).join('')}</tr></tfoot></table>`;
}

/** The public Ned cards and Inn cards of this hand, seat by seat (R10.7). */
export function innHistoryHtml(vm) {
  const b = vm.board;
  const rows = vm.names.map((n, s) => `<li><b>${esc(n)}</b>: ${b.claimed[s].length ? `<span class="pills">${b.claimed[s].map(nedPill).join('')}</span>` : 'no Ned cards'}; ${plural(b.innHeld[s], 'Inn card', 'Inn cards')}</li>`).join('');
  return `<div class="innhist"><ul class="innhist__rows">${rows}</ul></div>`;
}

export function logHtml(vm) {
  const items = vm.log.slice().reverse().slice(0, 60).map((l) => `<li class="log__item log__item--${l.kind || 'info'}">${esc(l.text)}</li>`).join('');
  return `<ol class="log__list" id="log" aria-label="What has happened, newest first">${items || '<li class="log__item">Nothing yet.</li>'}</ol>`;
}

export function sideHtml(vm) {
  const open = (k, d = true) => (vm.ui.panels[k] === undefined ? d : vm.ui.panels[k]) ? ' open' : '';
  return `<aside class="side">
    <details class="panel" data-panel="pad"${open('pad')}><summary>Score pad</summary>${padHtml(vm)}</details>
    <details class="panel" data-panel="ned"${open('ned', false)}><summary>Ned cards and Inn cards</summary>${innHistoryHtml(vm)}</details>
    <details class="panel" data-panel="log"${open('log')}><summary>Trick log</summary>${logHtml(vm)}</details>
  </aside>`;
}

// ---------- overlays ----------

/** Pass-and-play cover: nothing from the game is in the DOM while it is up. */
export function coverHtml(vm, seat) {
  const name = vm.names[seat];
  return `<div class="cover" id="cover" role="dialog" aria-modal="true" aria-labelledby="cover-title">
    <div class="cover__card">
      ${avatar(seat, 'cover__avatar')}
      <p class="cover__kicker">Pass the device</p>
      <h2 id="cover-title">Pass to ${esc(name)}</h2>
      <p class="cover__msg">It is your turn to play. Everyone else look away.</p>
      <button type="button" class="btn btn--primary btn--big" data-action="reveal" data-seat="${seat}">I am ${esc(name)}: show my hand</button>
    </div>
  </div>`;
}

/**
 * The reckoning at a hand end (R6.7, R6.9 - R6.12): the Royal Commission first (the Inn cards each trooper holds, who is
 * censured and the cost, the Inn cards left in the middle, which count for nobody), then per player the Ned rewards, the
 * censure and the score as arithmetic, and the running total; the Ned cards still standing "score for nobody" (R6.2).
 * A Continue button when a human is at the table (R9.4); an all-bot table moves on by itself.
 */
export function handSummaryHtml(vm) {
  const r = vm.board.reckoning;
  if (!r) return '';
  const names = vm.names;
  const cost = vm.board.censureCost;
  const list = (seats) => (seats.length === 1 ? names[seats[0]] : `${seats.slice(0, -1).map((x) => names[x]).join(', ')} and ${names[seats[seats.length - 1]]}`);
  let verdict;
  if (!r.censured.length) verdict = 'Nobody holds an Inn card, so nobody is censured.';
  else if (r.censured.length === 1) verdict = `${list(r.censured)} ${names[r.censured[0]] === 'You' ? 'hold' : 'holds'} the most, ${plural(r.most, 'Inn card', 'Inn cards')}: censured, ${pounds(-cost)}.`;
  else verdict = `${list(r.censured)} are tied for the most, ${plural(r.most, 'Inn card', 'Inn cards')} each: every one of them is censured, ${pounds(-cost)} each.`;
  const commission = `<div class="commission${r.censured.length ? '' : ' commission--clear'}" id="commission">
      <p class="commission__head"><b>The Royal Commission</b> counts the Inn cards each trooper holds.</p>
      <p class="commission__verdict" id="commission-verdict">${esc(verdict)}</p>
      ${r.innLeft ? `<p class="commission__left" id="inn-left">${esc(plural(r.innLeft, 'Inn card', 'Inn cards'))} left in the middle count for nobody.</p>` : ''}
    </div>`;
  const rows = r.rows.map((x) => `<li class="reck__row${x.censured ? ' is-censured' : ''}">
      <div class="reck__who">${avatar(x.seat, 'pad__avatar')}<b>${esc(names[x.seat])}</b>${x.censured ? `<em class="tag tag--cens">Censured ${esc(pounds(-x.censure))}</em>` : ''}</div>
      <div class="reck__cards" title="${esc(x.nedCards.map(nedName).join(', ') || 'no Ned cards')}">${x.nedCards.length ? `<span class="pills">${x.nedCards.map(nedPill).join('')}</span>` : '<small>no Ned cards</small>'}<span class="reck__inn">${innBadge(x.innHeld)}<small>${plural(x.innHeld, 'Inn card', 'Inn cards')}</small></span></div>
      <div class="reck__sum"><span class="term"><b>${esc(money(x.rewards))}</b><small>${plural(x.nedCards.length, 'Ned card', 'Ned cards')}</small></span><span class="op" aria-hidden="true">&minus;</span><span class="term"><b>${esc(money(x.censure))}</b><small>${x.censured ? 'Royal Commission' : 'not censured'}</small></span><span class="op" aria-hidden="true">=</span><span class="term term--score"><b>${esc(pounds(x.score))}</b><small>Score</small></span><span class="sr-only">${esc(`${money(x.rewards)} minus ${money(x.censure)} equals ${pounds(x.score)}`)}</span></div>
      <div class="reck__total">Total <b>${esc(pounds(x.total))}</b></div>
    </li>`).join('');
  const title = `Hand ${r.handNo + 1} of ${vm.board.handsPerGame} is over`;
  const lost = r.unclaimed.length ? `<p class="end__note reck__lost" id="unclaimed">Ned still standing: ${esc(r.unclaimed.map(nedName).join(', '))} (${esc(money(r.unclaimedValue))}). It scores for nobody.</p>` : '';
  const button = vm.canContinue
    ? `<button type="button" class="btn btn--primary btn--big" data-action="decide" data-decision='{"type":"continue"}' id="continue">${r.last ? 'See the final result' : 'Deal the next hand'}</button>`
    : '<p class="end__note">The next hand is dealt in a moment.</p>';
  return `<div class="overlay" data-overlay="hand"><div class="end end--hand" role="dialog" aria-modal="true" aria-labelledby="hand-title">
    <p class="end__kicker">The reckoning</p>
    <h2 id="hand-title">${esc(title)}</h2>
    ${commission}
    <ol class="reck" aria-label="Scores this hand">${rows}</ol>
    ${lost}
    <p class="end__note">Score = the rewards on your Ned cards, minus ${esc(money(cost))} if the Royal Commission censures you. It can go below zero.</p>
    <div class="end__buttons">${button}</div>
  </div></div>`;
}

export function gameEndHtml(vm) {
  const result = vm.state.result;
  const names = vm.names;
  const winners = result.winners;
  const wName = winners.map((s) => names[s]);
  let headline;
  if (result.shared) headline = `Shared win: ${wName.slice(0, -1).join(', ')}${wName.length > 1 ? ' and ' : ''}${wName[wName.length - 1]}`;
  else headline = `${wName[0]} ${youName(wName[0]) ? 'win' : 'wins'}!`;
  const rows = result.ranking.map((r) => {
    const win = winners.includes(r.seat);
    const eq = result.ranking.filter((x) => x.rank === r.rank).length > 1 ? '=' : '';
    return `<li class="rank${win ? ' is-winner' : ''}"><span class="rank__pos">${eq}${r.rank}</span>${avatar(r.seat, 'rank__avatar')}<span class="rank__who"><b>${esc(names[r.seat])}</b>${badge(vm, r.seat)}${win ? `<i class="crown">${result.shared ? 'Shared win' : 'Winner'}</i>` : ''}</span><span class="rank__total"><b>${esc(pounds(r.total))}</b> <small>${plural(r.censures, 'censure', 'censures')}</small></span></li>`;
  }).join('');
  const tb = tiebreakText(result, names);
  const code = vm.state.rulesCode;
  const padRows = vm.state.handLog.map((h, i) => `<tr><th scope="row">Hand ${i + 1}</th>${h.scores.map((x, s2) => `<td${h.seats[s2].censured ? ' class="is-censured"' : ''}>${esc(pounds(x))}${h.seats[s2].censured ? ` <small class="cens">${esc(pounds(-h.seats[s2].censure))}</small>` : ''}</td>`).join('')}</tr>`).join('');
  return `<div class="overlay" data-overlay="end"><div class="end end--game" role="dialog" aria-modal="true" aria-labelledby="end-title">
    <p class="end__kicker">Game over</p>
    <h2 id="end-title">${esc(headline)}</h2>
    ${tb ? `<p class="end__tiebreak" id="tiebreak">${esc(tb)}</p>` : ''}
    <ol class="ranking" aria-label="Final ranking">${rows}</ol>
    <details class="panel"><summary>Score pad</summary><table class="pad pad--end"><thead><tr><th></th>${names.map((n) => `<th>${esc(n)}</th>`).join('')}</tr></thead><tbody>${padRows}</tbody><tfoot><tr><th>Total</th>${result.totals.map((t) => `<td>${esc(pounds(t))}</td>`).join('')}</tr><tr class="pad__cens"><th>Censures</th>${result.censures.map((c) => `<td>${c}</td>`).join('')}</tr></tfoot></table></details>
    <p class="end__rules">${code === 'std' ? 'Standard rules.' : `Non-standard rules were on: ${esc(code)}.`}</p>
    <div class="end__buttons" id="end-buttons">
      <button type="button" class="btn btn--primary btn--big" data-action="again">Play again</button>
      <button type="button" class="btn" data-action="new">Change setup</button>
      <button type="button" class="btn btn--quiet" data-action="review">Look at the table</button>
      <button type="button" class="btn btn--quiet" data-action="open-stats">Stats</button>
    </div>
  </div></div>`;
}

export function endBarHtml(vm) {
  const result = vm.state.result;
  const w = result.winners.map((s) => vm.names[s]).join(' and ');
  return `<div class="endbar" role="status"><span><b>Game over.</b> ${esc(result.shared ? `Shared win: ${w}.` : `${w} ${youName(w) ? 'win' : 'wins'}.`)}</span><button type="button" class="btn btn--primary" data-action="again">Play again</button><button type="button" class="btn" data-action="show-end">Show result</button><button type="button" class="btn btn--quiet" data-action="open-stats">Stats</button></div>`;
}
