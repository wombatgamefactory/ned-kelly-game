// assets.js - the one place that turns an art id into an <img>.
//
// Every image in the UI is asked for by manifest id (assets/manifest.json): `img('card-back')`,
// `cardImg('red-7')`. Missing art never leaves a broken image: an unknown id, a failed manifest
// load or a 404 on the file all end in a small text chip carrying the id's label (a card face
// falls back to a plain face with its number and suit shape). The page is built to look finished
// with the chips and to improve by itself when the art is there.
// Keep BUILT_IN in step with assets/manifest.json (tests/kit/ui-node.mjs checks it). Ids are the file stems.

import {
  SUITS, SUIT_ICONS, cardFace, cardSuit, cardValue, cardName, fullDeck, nedCards, nedFace, nedLine, nedDeckOf, nedName,
} from '../engine/index.js';
import { esc, img } from '../kit/assets.js';

// The generic half (the id table's loader, img, chip, the image fallback) is the kit's: src/kit/assets.js.
export { esc, loadManifest, useManifest, assetUrl, builtInIds, chip, img, installImageFallback, resetAssets } from '../kit/assets.js';

// Built-in id -> file table, used until (and if) assets/manifest.json loads. It mirrors the
// manifest, so the page works even if the manifest fetch fails (offline, file://, 404).
// The port's art.builtIn() returns a copy of it (builtInTable).
const BUILT_IN = {
  'card-back': 'cards/card-back.webp', // the trooper (suit) card back
  'ned-back-night': 'cards/ned-back-night.webp',
  'ned-back-dawn': 'cards/ned-back-dawn.webp',
  'inn-back': 'cards/inn-back.webp',
  'table-texture': 'table-texture.webp',
  hero: 'hero-web.webp', // landing hero, tall crop (below 700 px)
  'hero-wide': 'hero-wide-web.webp', // landing hero, wide crop (700 px and up)
  favicon: 'favicon.png',
};
for (const s of SUITS) { BUILT_IN[`badge-${s}`] = `badge-${s}.webp`; BUILT_IN[`icon-${s}`] = `icon-${s}.webp`; }
for (let s = 1; s <= 5; s++) BUILT_IN[`avatar-${s}`] = `avatar-${s}.webp`;
for (const c of fullDeck()) BUILT_IN[cardFace(c)] = `cards/${cardFace(c)}.webp`;
for (const c of nedCards()) BUILT_IN[nedFace(c)] = `cards/${nedFace(c)}.webp`;

/** A copy of the built-in id -> file table (the port's art.builtIn()). */
export const builtInTable = () => ({ ...BUILT_IN });

/** Glyph for each suit icon (a shape, so suits never rely on colour alone). */
const GLYPHS = { circle: '●', triangle: '▲', square: '■', diamond: '◆' };
export const suitGlyph = (suit) => GLYPHS[SUIT_ICONS[suit]] || '?';

/** A card face drawn in HTML: the number and the suit shape, in the suit's colour. */
export function cardChip(card, cls = '') {
  const suit = cardSuit(card);
  return `<span class="asset-chip cardimg cardchip cardchip--${suit} ${esc(cls)}" role="img" aria-label="${esc(cardName(card))}"><b>${cardValue(card)}</b><i aria-hidden="true">${suitGlyph(suit)}</i></span>`;
}

/** A card face as an <img> (the aspect ratio is fixed by CSS), or the drawn face when there is no art. */
export function cardImg(card, { cls = '', alt = '' } = {}) {
  return img(cardFace(card), { cls: `cardimg ${cls}`.trim(), alt, label: cardName(card), w: 300, h: 428, fallback: cardChip(card, cls) });
}

/**
 * A Ned card face. The two 7s share one picture, so every Ned card also carries a Night / Dawn chip
 * (R1.3, R10.2); the drawn fallback shows the line and the chip.
 */
export function nedImg(id, { cls = '' } = {}) {
  const deck = nedDeckOf(id);
  const chipHtml = `<span class="nedchip nedchip--${deck}">${deck === 'night' ? 'Night' : 'Dawn'}</span>`;
  const face = img(nedFace(id), { cls: `cardimg ${cls}`.trim(), alt: `Ned card, ${nedName(id)}`, label: nedName(id), w: 300, h: 428,
    fallback: `<span class="asset-chip cardimg cardchip cardchip--ned ${esc(cls)}" role="img" aria-label="Ned card, ${esc(nedName(id))}"><b>${nedLine(id)}</b></span>` });
  return `<span class="ned ned--${deck}" data-ned="${esc(id)}">${face}${chipHtml}</span>`;
}

/** A Ned card back ('night' | 'dawn'). */
export function nedBackImg(deck, cls = '') {
  return img(`ned-back-${deck}`, { cls: `cardimg ${cls}`.trim(), alt: '', label: `${deck === 'night' ? 'Night' : 'Dawn'} back`, w: 300, h: 428 });
}

/** The Inn card back: the only Inn image, because Inn cards are only ever used face down. */
export function innBackImg(cls = '') {
  return img('inn-back', { cls: `cardimg ${cls}`.trim(), alt: '', label: 'Inn card', w: 300, h: 428 });
}

export function cardBackImg(cls = '') {
  return img('card-back', { cls: `cardimg ${cls}`.trim(), alt: '', label: 'Card back', w: 300, h: 428, fallback: `<span class="asset-chip cardimg cardchip cardchip--back ${esc(cls)}" role="img" aria-label="Card back"></span>` });
}

/** The suit badge (a coloured disc, the colour-blind cue). */
export function badgeImg(kind, cls = '') {
  return img(`badge-${kind}`, { cls: `badge-suit ${cls}`.trim(), alt: '', label: kind, w: 64, h: 64, fallback: `<span class="badge-suit badge-suit--${esc(kind)} ${esc(cls)}" aria-hidden="true">${suitGlyph(kind)}</span>` });
}

/** Seat avatar: seat k uses avatar-(k+1), wrapping after five. */
export function avatarId(seat) {
  return `avatar-${(seat % 5) + 1}`;
}
