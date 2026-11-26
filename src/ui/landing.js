// landing.js - the landing page, which is also the setup screen (a sell sheet with a form in it),
// plus the How to play text that the in-game Rules dialog reuses. Pure string builders and two small
// form helpers; main.js owns the wiring.
// Ned Kelly has no Playtest switches (R14.1), so the Playtest rules panel is not drawn.
// Theme wording (R1.10): "hits Ned", "takes every Inn card", "censured by the Royal Commission"; no casualties, nobody named.
// The words follow rule book v4.

import { VARIANTS, DEFAULT_RULES, SUITS, SUIT_NAMES, cardName, rulesCode, resolveVariants } from '../engine/index.js';
import { GAME_NAME, GAME_TAGLINE, RULEBOOK_URL, FOOTER_VERSION, MAX_SEATS, PLAYER_COUNTS, AT_A_GLANCE } from '../game-config.js';
import { assetUrl, img, badgeImg, cardImg, nedImg, innBackImg, esc } from './assets.js';

export { RULEBOOK_URL, MAX_SEATS, PLAYER_COUNTS };

/** The bot levels offered, in menu order. A level that is not registered is shown but disabled. */
export const LEVELS = [
  { id: 'easy', label: 'Easy' },
  { id: 'medium', label: 'Medium' },
  { id: 'hard', label: 'Hard' },
];

export const DEFAULT_SETUP = {
  players: 4,
  seats: [
    { type: 'human', name: '' }, { type: 'easy', name: '' }, { type: 'easy', name: '' }, { type: 'easy', name: '' }, { type: 'easy', name: '' },
  ],
  rules: { ...DEFAULT_RULES },
  autoPlayForced: false, // off by default so new players see, and click, the only card they may play
};

const ICON_PLAYERS = '<svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="13" cy="12" r="6" fill="#d9a21b"/><path d="M3 34c0-7 4.5-12 10-12s10 5 10 12z" fill="#d9a21b"/><circle cx="28" cy="12" r="6" fill="#b4532a"/><path d="M18 34c0-7 4.5-12 10-12s10 5 10 12z" fill="#b4532a"/></svg>';
const ICON_TIME = '<svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="15" fill="none" stroke="#d9a21b" stroke-width="3"/><path d="M20 10v10l7 4" stroke="#b4532a" stroke-width="3.2" stroke-linecap="round" fill="none"/></svg>';
const ICON_AGE = '<svg viewBox="0 0 40 40" aria-hidden="true"><rect x="7" y="5" width="20" height="28" rx="3" fill="#d9a21b" transform="rotate(-10 17 19)"/><rect x="14" y="8" width="20" height="28" rx="3" fill="#b4532a" stroke="#2b2118" stroke-width="1.5" transform="rotate(8 24 22)"/></svg>';

// ---------- How to play ----------

/** One trick as cards: a row of plays and the Ned card, each with its mark. play(who, card, tag, kind). */
function playHtml(who, card, tag, kind) {
  const cls = kind === 'hit' ? ' is-winner' : kind === 'ricochet' ? ' is-ricochet' : kind === 'flew-high' || kind === 'under' ? ' is-lost' : '';
  return `<li class="tplay${cls}"><span class="tplay__card">${cardImg(card, { alt: cardName(card) })}</span><span class="tplay__who">${esc(who)}</span><span class="tplay__tags"><i class="mark mark--${kind}">${esc(tag)}</i></span></li>`;
}
const nedPlayHtml = (id, tag) => `<li class="tplay"><span class="tplay__card">${nedImg(id)}</span><span class="tplay__who">Ned card</span><span class="tplay__tags"><i class="mark mark--led">${tag}</i></span></li>`;

/** The rule book's two worked examples: the first trick, and a pile of two Inn cards taken by one ricochet. */
function exampleHtml() {
  return `<figure class="how__example" aria-label="Example: the first trick">
      <ol class="tplays">
        ${playHtml('Ann', 'train-9', 'fired blind, flew high', 'flew-high')}
        ${nedPlayHtml('ned-6', 'line 6, &pound;200')}
        ${playHtml('Ben', 'train-5', 'under, no hit', 'under')}
        ${playHtml('Cat', 'gun-6', 'hits Ned, +\u2060£200', 'hit')}
        ${playHtml('Dan', 'train-7', 'ricochet: takes 1 Inn card', 'ricochet')}
      </ol>
      <figcaption>Ann leads Train 9 blind. The Ned card turned is a 6: that is the line. An Inn card goes face down in the middle. Ben must follow Train, and his 5 is under the line. Cat has no Train, so she plays a Gun 6, exactly on the line: the highest at or under it, so she hits Ned and takes &pound;200. Dan's Train 7 is the lowest card over the line: a ricochet, so he takes the Inn card from the middle and keeps it face down. Ann's 9 flew high. Cat leads next.</figcaption>
    </figure>
    <figure class="how__example how__example--pile" aria-label="Example: a pile of two Inn cards">
      <ol class="tplays">
        ${nedPlayHtml('ned-7-dawn', 'line 7, &pound;200')}
        ${playHtml('Ann', 'lantern-2', 'fired blind, under', 'under')}
        ${playHtml('Ben', 'lantern-7', 'hits Ned, +\u2060£200', 'hit')}
        ${playHtml('Cat', 'lantern-1', 'under', 'under')}
        ${playHtml('Dan', 'lantern-5', 'under', 'under')}
      </ol>
      <p class="how__pilenote">Nobody is over the line, so the Inn card <b>stays in the middle</b>.</p>
      <ol class="tplays">
        ${nedPlayHtml('ned-10', 'line 10, &pound;300')}
        ${playHtml('Ben', 'train-4', 'fired blind, under', 'under')}
        ${playHtml('Cat', 'train-10', 'hits Ned, +\u2060£300', 'hit')}
        ${playHtml('Dan', 'train-1', 'under', 'under')}
        ${playHtml('Ann', 'train-12', 'ricochet: takes 2 Inn cards', 'ricochet')}
      </ol>
      <figcaption>The next trick another Inn card goes in the middle. Ann's 12 is the only card over the line: she takes <b>both</b> Inn cards.</figcaption>
    </figure>`;
}

/** The rules in plain steps, as a new player needs them (R1 - R7; the six steps are rule book v4's). */
export function howToPlayHtml() {
  const suits = SUITS.map((k) => `<li>${badgeImg(k, 'how__badge')}<span>${esc(SUIT_NAMES[k])}</span></li>`).join('');
  return `<div class="how">
    <p class="how__lead">Glenrowan, Victoria, 1880. You are a trooper in the police cordon, firing at a figure in home-made iron. Every trick a Ned card shows <b>the line</b>: how high you can aim before you hit his armour. Fire just under it. Fire just over it, and the shot goes into the inn. And the Royal Commission is counting.</p>
    <h3 class="how__h">A trick, in six steps</h3>
    <ol class="how__steps">
      <li><h3>The first shot is blind</h3><p>The leader plays any card face up <b>before</b> anyone knows the line.</p></li>
      <li><h3>Turn up the top Ned card</h3><p>Its number is <b>the line</b>. The Night cards come first (lines 2 to 7), then Dawn (lines 7 to 12). The two 7s look alike, so every Ned card here carries a Night or Dawn chip.</p></li>
      <li><h3>Everyone else fires</h3><p>Clockwise, each other player plays one card, knowing the line. You <b>must follow suit</b> if you can; if you can't, play any card.</p></li>
      <li><h3>The hit</h3><p>The <b>highest card at or under the line</b>, whatever its suit, hits Ned. Its player takes the Ned card: lines 2 to 5 pay &pound;100, 6 to 9 pay &pound;200, 10 to 12 pay &pound;300.</p></li>
      <li><h3>The ricochet</h3><p>One Inn card goes face down in the middle, on any already there. The <b>lowest card over the line</b> clipped the iron: its player <b>takes every Inn card in the middle</b> and keeps them face down in front of them, where everyone can count them. Any other cards over the line flew high and hit nothing. <b>Nobody over the line?</b> The Inn cards stay in the middle.</p></li>
      <li><h3>The next trick</h3><p>Whoever hit Ned leads next, and fires blind. If nobody hit, the player who ricocheted leads.</p></li>
    </ol>
    ${exampleHtml()}
    <h3 class="how__h">Good to know</h3>
    <ul class="how__more">
      <li><b>The Royal Commission.</b> At the end of each hand, count the Inn cards each trooper holds. The trooper with the <b>most</b> is <b>censured by the Royal Commission</b>: &minus;&pound;500. If two or more tie for the most, every one of them is censured. Nobody holds any? Nobody is. Inn cards still in the middle count for nobody.</li>
      <li><b>Any suit can hit.</b> Following suit only limits which card you may play. Two cards of the same number: the led suit wins, otherwise the card played first.</li>
      <li><b>Ned still standing.</b> If no card is at or under the line, the Ned card stays and the next one is turned on top of it. The next player to hit takes the whole pile. Ned cards still standing when the hand ends score for nobody.</li>
      <li><b>Inn cards pile up too.</b> Just as Ned cards pile up when nobody hits, Inn cards pile up when nobody ricochets. If every card is at or under the line, the Inn cards stay in the middle, and the next ricochet takes them all.</li>
      <li><b>Save high cards for the dawn.</b> A 12 fired at night flies high and is wasted.</li>
      <li><b>The cards.</b> 48 trooper cards in four suits (<ul class="how__suits" aria-label="The suits">${suits}</ul>) numbered 1 to 12, 12 Ned cards and 12 Inn cards, used face down. The deal is 12, 12, 11 or 9 cards each at 2, 3, 4 or 5 players; the rest are left out unseen.</li>
      <li><b>Winning.</b> Your score for a hand is the rewards on your Ned cards, less &pound;500 if you were censured, and it can go below zero. Play one hand per player (3 hands with 2 players). The biggest total wins; a tie goes to the fewest censures, then the win is shared.</li>
    </ul>
    <p class="how__link"><a href="${RULEBOOK_URL}" target="_blank" rel="noopener" data-action="rulebook">Read the full rule book (PDF)</a></p>
  </div>`;
}

/** A small gallery of card faces for the landing page. */
export function galleryHtml() {
  const group = (cards, caption) => `<figure class="gallery__group"><div class="gallery__cards">${cards}</div><figcaption>${caption}</figcaption></figure>`;
  return `<section class="panel gallery" id="gallery" aria-labelledby="gallery-title">
      <h2 id="gallery-title">The cards</h2>
      <div class="gallery__groups">
        ${group(['train-9', 'lantern-4', 'gun-6', 'fire-11'].map((c) => cardImg(c, { cls: 'gallery__img', alt: cardName(c) })).join(''), '<b>Your shots.</b> Four suits, Train, Lantern, Gun and Fire, numbered 1 to 12.')}
        ${group(['ned-6', 'ned-11'].map((c) => nedImg(c, { cls: 'gallery__img' })).join(''), '<b>The line.</b> A Night card and a Dawn card: the number is the line, the pounds are the reward.')}
        ${group(innBackImg('gallery__img'), '<b>The inn.</b> One Inn card goes face down in the middle every trick. Shoot just over the line and you take them all. Hold the most when the hand ends and the Royal Commission censures you: &minus;&pound;500.')}
      </div>
    </section>`;
}

// ---------- the page ----------

/** Hero art: the wide picture from 700 px, the tall one below it; a text hero if the manifest has neither. */
function heroHtml() {
  const wide = assetUrl('hero-wide');
  const tall = assetUrl('hero');
  if (!wide && !tall) {
    const glyphs = SUITS.map((s) => badgeImg(s, 'hero__suit')).join('');
    return `<div class="hero__art hero__art--plain"><p class="hero__title">${esc(GAME_NAME)}</p><p class="hero__suits" aria-hidden="true">${glyphs}</p></div>`;
  }
  const source = wide ? `<source media="(min-width: 700px)" srcset="${wide}">` : '';
  const fallback = img(tall ? 'hero' : 'hero-wide', { alt: `${GAME_NAME}: a figure in home-made armour walks out of the dawn mist between gum trees`, cls: 'hero__img', label: GAME_NAME, w: 1600, h: 1195 });
  return `<div class="hero__art"><picture>${source}${fallback}</picture></div>`;
}

/** Options for a seat's type select. `levels` is botLevels() (what the registry offers). */
export function seatTypeOptions(levels, selected) {
  const offered = levels.filter((l) => l.offered !== false);
  const have = new Set(offered.map((l) => l.id));
  const known = new Set(LEVELS.map((l) => l.id));
  const extra = offered.filter((l) => !known.has(l.id)).map((l) => ({ id: l.id, label: l.label }));
  const opts = [{ id: 'human', label: 'Human', ok: true }, ...[...LEVELS, ...extra].map((l) => ({ id: l.id, label: `${l.label} bot`, ok: have.has(l.id) }))];
  return opts.map((o) => `<option value="${o.id}"${o.id === selected ? ' selected' : ''}${o.ok ? '' : ' disabled'}>${esc(o.label)}${o.ok ? '' : ' (not available yet)'}</option>`).join('');
}

function have(levels, id) {
  return id === 'human' || levels.some((l) => l.id === id && l.offered !== false);
}

function seatFieldset(i, levels, setup) {
  const seat = setup.seats[i];
  const type = have(levels, seat.type) ? seat.type : 'easy';
  return `<fieldset class="seatform" data-seat="${i}"${i >= setup.players ? ' hidden' : ''}>
      <legend>Seat ${i + 1}</legend>
      <label class="field"><span>Player</span><select name="type${i}">${seatTypeOptions(levels, type)}</select></label>
      <label class="field"><span>Name <small>(optional)</small></span><input name="name${i}" type="text" maxlength="16" autocomplete="off" value="${esc(seat.name)}" placeholder="${i === 0 ? 'You' : `Seat ${i + 1}`}"></label>
    </fieldset>`;
}

/** The "Playtest rules" panel, generated from the engine's VARIANTS table (none: R14.1, so nothing is drawn). */
export function rulesPanelHtml(setup) {
  if (!VARIANTS.length) return '';
  const rows = VARIANTS.map((v) => {
    const opts = v.values.map((x) => `<option value="${esc(x)}"${setup.rules[v.name] === x ? ' selected' : ''}>${esc(v.valueLabels[x])}${x === v.default ? ' (standard)' : ''}</option>`).join('');
    return `<div class="rule" data-rule="${v.name}"${v.onlyFor ? ` data-only-for="${v.onlyFor.join(',')}"` : ''}>
        <label for="rule-${v.name}"><span class="rule__id">${v.id}</span> ${esc(v.label)}</label>
        <select name="rule-${v.name}" id="rule-${v.name}">${opts}</select>
        <p class="rule__desc">${esc(v.description)}</p>
      </div>`;
  }).join('');
  return `<details class="rules" id="rules-panel">
      <summary><span>Playtest rules</span> <small id="rules-summary">standard</small></summary>
      <p class="rules__intro">Open design questions, as switches. Each game records which rules it used.</p>
      ${rows}
      <button type="button" class="btn btn--quiet" data-action="reset-rules">Standard rules</button>
    </details>
    <p class="rules-note" id="rules-note" role="status" hidden></p>`;
}

/** The whole landing / setup page. `levels` is botLevels(); `setup` the form defaults; `message` an error. */
export function landingHtml(levels, setup = DEFAULT_SETUP, message = '') {
  const seats = Array.from({ length: MAX_SEATS }, (_, i) => seatFieldset(i, levels, setup)).join('');
  const radios = PLAYER_COUNTS.map((n) => `<label class="seg"><input type="radio" name="players" value="${n}"${setup.players === n ? ' checked' : ''}><span>${n} players</span></label>`).join('');
  return `<div class="landing">
    <nav class="topnav" aria-label="Site">
      <span class="topnav__brand">${esc(GAME_NAME)}</span>
      <span class="topnav__links" id="topnav-links">
        <button type="button" class="linkbtn" data-action="open-rules">How to play</button>
        <a class="linkbtn" href="${RULEBOOK_URL}" target="_blank" rel="noopener" data-action="rulebook">Rule book</a>
        <button type="button" class="linkbtn" data-action="open-stats">Stats</button>
      </span>
    </nav>
    <header class="hero">
      ${heroHtml()}
      <h1 class="sr-only">${esc(GAME_NAME)}</h1>
      <div class="hero__text">
        <p class="hero__hook">${esc(GAME_TAGLINE)}</p>
        <p class="hero__sub">A trick-taking game for ${esc(AT_A_GLANCE.players)} players. Every trooper fires blind, then a Ned card shows how high you can aim before you hit his armour. Shoot just over the line and the shot goes into the inn, and the Royal Commission is counting. Play against bots, or pass the device to friends.</p>
      </div>
    </header>
    <ul class="stats" aria-label="At a glance">
      <li>${ICON_PLAYERS}<div><b>${esc(AT_A_GLANCE.players)}</b><span>Players</span></div></li>
      <li>${ICON_TIME}<div><b>${esc(AT_A_GLANCE.minutes)}</b><span>Minutes</span></div></li>
      <li>${ICON_AGE}<div><b>${esc(AT_A_GLANCE.age)}</b><span>Ages</span></div></li>
    </ul>
    <section class="panel setup-panel" aria-labelledby="setup-title">
      <h2 id="setup-title">Set up a game</h2>
      <form id="setup-form" novalidate>
        <fieldset class="players"><legend>Players</legend><div class="segs">${radios}</div></fieldset>
        <div class="setup__seats">${seats}</div>
        <p class="hint">Set every seat to a bot to watch a game. With two or more humans you pass the device, and a cover hides each hand between turns.</p>
        <label class="check"><input type="checkbox" name="autoPlayForced" id="autoPlayForced"${setup.autoPlayForced ? ' checked' : ''}><span><b>Play forced cards for me</b><small>When you have only one card you are allowed to play, play it automatically. Leave this off while you learn which cards are legal.</small></span></label>
        ${rulesPanelHtml(setup)}
        <p class="form-msg" role="alert">${esc(message)}</p>
        <button type="submit" class="btn btn--primary btn--big" id="start">Start game</button>
      </form>
    </section>
    <section class="panel" id="how" aria-labelledby="how-title">
      <h2 id="how-title">How to play</h2>
      ${howToPlayHtml()}
    </section>
    ${galleryHtml()}
    <footer class="footer">
      <span><b>Game design: Dean Morris</b> &middot; Wombat Game Factory &middot; London, UK</span>
      <span>${esc(FOOTER_VERSION)}</span>
    </footer>
  </div>`;
}

// ---------- form helpers ----------

/** Reads the form into a setup object (never throws). */
export function readSetup(form) {
  const v = (n) => (form.elements[n] ? form.elements[n].value : '');
  const checked = form.querySelector('input[name="players"]:checked');
  const players = checked ? Number(checked.value) : 4;
  const seats = Array.from({ length: MAX_SEATS }, (_, i) => ({ type: v(`type${i}`) || (i === 0 ? 'human' : 'easy'), name: v(`name${i}`).trim() }));
  const rules = {};
  for (const def of VARIANTS) rules[def.name] = v(`rule-${def.name}`) || def.default;
  const auto = form.elements.autoPlayForced;
  return { players, seats, rules, autoPlayForced: !!(auto && auto.checked) };
}

/** Shows only the seats and rule rows that apply, and keeps the "non-standard rules" note honest. */
export function syncSetupForm(form) {
  const setup = readSetup(form);
  form.querySelectorAll('fieldset.seatform').forEach((fs) => { fs.hidden = Number(fs.dataset.seat) >= setup.players; });
  form.querySelectorAll('.rule[data-only-for]').forEach((row) => {
    row.hidden = !row.dataset.onlyFor.split(',').map(Number).includes(setup.players);
  });
  const code = safeCode(setup);
  const summary = form.querySelector('#rules-summary');
  const note = form.querySelector('#rules-note');
  if (summary) summary.textContent = code === 'std' ? 'standard' : `non-standard: ${code}`;
  if (note) {
    note.hidden = code === 'std';
    note.textContent = code === 'std' ? '' : `Non-standard rules are on (${code}). This is a playtest game, not the standard rules, and the result is recorded with these rules.`;
  }
}

/** The rules code for a setup, 'std' when standard. Never throws. */
export function safeCode(setup) {
  try { return rulesCode(resolveVariants(setup.rules), setup.players); } catch { return 'std'; }
}

/** Typed names made unique (case-insensitive): two "Sam"s become "Sam" and "Sam 2". */
export function uniqueNames(names) {
  const seen = new Map();
  return names.map((n) => {
    if (!n) return n;
    const key = n.toLowerCase();
    const k = (seen.get(key) || 0) + 1;
    seen.set(key, k);
    return k === 1 ? n : `${n} ${k}`;
  });
}

/** Whether a setup has two or more humans (pass-and-play). */
export function humanCount(setup) {
  return setup.seats.slice(0, setup.players).filter((s) => s.type === 'human').length;
}
