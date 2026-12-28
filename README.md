# Ned Kelly

A trick-taking card game for 2 to 5 players, played in the browser. Glenrowan, Victoria, 1880: you are a trooper in the police cordon, firing at a figure in home-made iron.

*Aim just under the iron.*

**Play it online: <https://www.wombatgamefactory.com/ned-kelly-game/>**

## How a game goes

- The deck is 48 trooper cards in four suits (Train, Lantern, Gun and Fire), numbered 1 to 12, plus 12 **Ned** cards and 12 **Inn** cards that are only ever used face down. The Ned deck is the **Night** cards (lines 2 to 7) on top of the **Dawn** cards (lines 7 to 12).
- Each trick starts with a **blind shot**: the leader plays any card face up before anyone knows the line. Then the top Ned card is turned. Its number is **the line**.
- Everyone else fires one card, knowing the line. You must follow suit if you can.
- The **highest card at or under the line**, whatever its suit, **hits Ned** and takes the Ned card (lines 2 to 5 pay £100, 6 to 9 pay £200, 10 to 12 pay £300). If nobody is at or under the line, Ned is still standing: the card stays and the next one is turned on top of it, and the next hit takes the whole pile.
- One Inn card goes face down in the middle every trick. The **lowest card over the line** ricochets into the inn: its player takes **every Inn card in the middle** and keeps them face down, where everyone can count them. If nobody is over the line, the Inn cards stay in the middle.
- Whoever hit Ned leads next. If nobody hit, the player who ricocheted leads.
- **The Royal Commission.** At the end of each hand the trooper holding the most Inn cards is censured: minus £500. Ties for the most are all censured. Inn cards still in the middle count for nobody.
- A hand scores the rewards on your Ned cards, less £500 if you were censured, and can go below zero. A game is one hand per player (three hands with two players). The biggest total wins; a tie goes to the fewest censures, then the win is shared.

The printed rule book is in [`rules/`](rules/ned-kelly-rule-book-v5.pdf), and the page has a short how-to-play with a worked example.

## What is in the game

- 2 to 5 seats. Each seat can be a human or an Easy, Medium or Hard bot. Press "Watch the bots" (or set every seat to a bot) to watch a game.
- Pass and play: with two or more humans on one device, a cover hides each hand between turns.
- For learners, you play every card yourself, even when only one is legal. Tick "Play forced cards for me" on the setup screen to have those played automatically.
- A local stats screen with CSV and JSON export. Results stay in your browser.
- A built-in "report a problem" button (also Ctrl+Shift+B) that saves a JSON snapshot of the game as it stands. Nothing is sent automatically; it prepares an email to info@wombatgamefactory.com.
- The live site uses Google Analytics behind a cookie-consent banner. It counts games started, hands and games finished and games left unfinished, and for each finished game sends a short anonymous summary: number of players, the kinds of seat (human or bot level), the kind of seat that won, the winning score and margin, whether the tiebreak was used, a few counts such as ricochets and exact hits, and the game's length in seconds. No names or free text are sent. Neither the banner nor Analytics loads on localhost.

## Run it locally

There is no build step and nothing to install. The game is plain JavaScript modules, HTML and CSS.

```sh
npm run dev
```

This serves the folder on <http://localhost:8080> (it uses `npx http-server`, so it needs Node.js and an internet connection the first time). Any other static file server works too: serve the repository root and open `index.html` through it. Opening the file directly from disk will not work in most browsers, because modules need a server.

Two URL options are handy while testing: `?seed=7` makes the deals repeatable, and `?botdelay=50` sets the pause (in milliseconds) before each bot move.

## Tests

```sh
npm test
```

Runs every Node test suite: first the shared kit's (the port contract, who may import whom, a smoke test that plays thousands of bot games, the game controller, the stats store, the analytics whitelist and the bug report, and the interface contract), then the game's own: the rules (one check per numbered rule), a replay of games recorded from a reference simulator, the bots, the simulator, the game flow, Ned Kelly's own stats and its interface sentences, tables and screens. It needs only Node.js. `npm run test:engine` runs just the engine, the bots and the simulator checks.

```sh
npm run test:browser
```

Drives the real page in headless Chromium: the kit's interface and stats suites, each followed by the game's own browser file. This one needs [Playwright](https://playwright.dev) (`npm install -g playwright`, then `npx playwright install chromium`); the tests look for it in the global npm folder, or in the folder named by the `PLAYWRIGHT_PATH` environment variable. It takes several minutes. `npm run test:ui` runs the interface suite alone.

Three more scripts are for people preparing a release:

```sh
npm run qa           # a longer browser run from a sub-path, with screenshots in your temp folder
npm run sweep        # checks that nothing private or oversized is in the files that would be published
npm run sweep:plant  # proves the sweep catches a planted leak
```

## The bots

- **Easy** plays a random legal card.
- **Medium** follows a heuristic that weighs the pile it could take against the cost of one more ricochet, using only what a seated player can see.
- **Hard** samples the cards it cannot see, plays each candidate move out over those samples, and picks the best. It runs in a Web Worker so the page never freezes.

## Project layout

```text
index.html, style.css      the page and the game's own styles (it loads kit.css first)
kit.css                    the shared page shell's styles (never edited here)
src/engine/                the rules: pure functions on a plain-JSON game state (no DOM, no clock)
src/bots/                  Easy, Medium and Hard bots (and fixed-policy players for the simulator)
src/game/                  the port (port.js: what the shared kit needs from this game) and the stats spec (stats.js)
src/ui/                    the game's own content for the page: the table, hand, score pad, sentences, hints, How to play, art
src/kit/                   the shared browser game kit: the page's entry (app.js), controller, bot driver and Worker, stats store, analytics, bug reporter, dialogs
assets/                    runtime art, and manifest.json listing every image
rules/                     the printed rule book (PDF)
kit-lock.json              the fingerprints of the shared kit files
tests/                     the game's Node suites, its Playwright files (ui-game-browser, stats-game-browser, qa/qa-game), the simulator and game-support.mjs
tests/kit/                 the shared kit's suites (never edited here)
```

The files under `src/kit/`, `tests/kit/` and `kit.css` are shared by several games and are never edited in this repository: `tests/kit/kit-intact.mjs` fails if one differs from `kit-lock.json`. The page's entry is `src/kit/app.js`.

The engine never touches the page, so the same code runs in the browser, in the Node tests and in the simulator.

## Credits

Game design: Dean Morris · Wombat Game Factory.

## Contact

info@wombatgamefactory.com

## Copyright

© 2026 Dean Morris. All rights reserved. See [LICENSE](LICENSE.md).
