# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev       # Start dev server (Vite HMR)
npm run build     # Type-check (tsc --noEmit) then production build (outputs to dist/)
npm run preview   # Preview production build locally
npm run lint      # ESLint (flat config, ESLint 9+ with typescript-eslint)
npm test          # Vitest, single run (picks up **/*.test.ts)
npm run test:watch # Vitest in watch mode
```

Testing on a phone: use `npm run build` then `npx vite preview --host --base /darts-minigames/`, not the dev server. The base path is only applied for `build`, so plain `npm run preview` serves a blank page (every asset 404s). And the dev server reloads the page whenever its websocket drops — which happens every time Android backgrounds Chrome to open the camera — so a photo taken through `capture="environment"` is lost on the way back.

## Architecture

**Stack:** React 19, TypeScript 6, Vite 7, Tailwind CSS 4 (via `@tailwindcss/vite` plugin)

**Deployment:** GitHub Pages via `.github/workflows/deploy.yml` on push to `main`. The Vite base path is `/darts-minigames/`.

### File structure

```
src/
  vite-env.d.ts       # /// <reference types="vite/client" /> — required for CSS imports
  autoscore/
    boardGeometry.ts  # photo → board mm homography from 4 tapped points (createBoardMapper / createImageMapper) + scoreBoardPoint
    boardGeometry.test.ts # Vitest: every sector × ring, edges, bulls, round trip through an angled camera
    useBoardPoints.ts # hook: board points, bull, wire points, darts → fit, hits, place/move/undo; boardInstruction
    BoardCanvas.tsx   # the photo with zoom, board overlay, markers, gestures, magnifier (+ BoardTools, InstructionBox)
    evaluateVisit.ts  # darts → scored / bust / checkout / finishing dart under double in/out (pure, tested)
    CameraVisitModal.tsx # dart counter's camera screen: photo → taps → confirmed visit; remembers board points
    labels.ts / dataset.ts # training-label crop + YOLO lines / writing them into a chosen folder
  utils/
    idb.ts            # tiny promise wrapper over IndexedDB (avatars + match archive), never throws
    caller.ts         # darts caller audio playback — plays static MP3s from public/audio/caller, serialised queue, mute/unlock
    callerCues.ts     # pure mapping from a visit outcome to caller clip names (clipsForThrow)
    checkouts.ts      # dart scoring utilities — THREE_DART_CHECKOUTS, THREE_DART_SCORES, minDartsToFinish, randomUniqueCheckoutNumbers
    dartCounterTypes.ts # dart counter types + stat maths (computePlayerStats, computeAggregateStats, getPlayerLegs)
    matchHistory.ts   # persistent archive of finished matches (IndexedDB) — async load/save/filter, per-player aggregates, records
    profiles.ts       # player profiles CRUD + two-tier avatar processing (thumb + IndexedDB blob) + change broadcast
    gameLogic.ts      # tic-tac-toe game state (pure functions, no React) — all types, WIN_LINES, STORAGE_KEY, LANGUAGE_STORAGE_KEY, all game state functions
    i18n.ts           # getValueByPath, interpolate
  hooks/
    useTranslation.tsx  # TranslationProvider + useTranslation hook (context-based, single language state)
  components/
    Header.tsx          # fixed top header: back button (subpages only) + language selector
    Layout.tsx          # outer bg wrapper, renders Header, pt-14 content slot
    ConfirmModal.tsx    # reusable confirm/cancel modal
    SetupModal.tsx      # tic-tac-toe game setup form
    ClaimModal.tsx      # claim/unclaim modal for shared board mode
    GameBoard.tsx       # 3×3 tile grid
    MatchScoreboard.tsx # match score header card
    RoundOutcome.tsx    # round result banner + action buttons
    BoardTabs.tsx       # player tab switcher for separate-boards mode
    HomePage.tsx        # landing page with game picker cards
    StatsTable.tsx      # shared stats table (columns × PlayerStats) — post-match screen and archive; colgroup widths + centred values keep each player over their numbers
    PlayerAvatar.tsx    # circular avatar: profile photo, else initials on an id-derived colour
    PlayerSelect.tsx    # avatar + name dropdown (button + popover; a native select cannot show images)
    ProfileModal.tsx    # profile picker (slot assignment) and manager (create/edit/delete)
    MatchStatsTabs.tsx  # match / set / leg tab strip over a StatsTable — shared by the post-match screen and the archive
    DartCounterStats.tsx # post-match stats screen (header + MatchStatsTabs + actions)
  pages/
    TicTacToePage.tsx   # full tic-tac-toe game page (all game state + handlers)
    DartCounterPage.tsx # dart counter page (301/501, 2-6 players)
    DartHistoryPage.tsx # archive of finished matches — per-player aggregates + per-match tables
    AutoScorePage.tsx   # #/autoscore photo test page + training-label export — tap board points, bull, tips, see the score
    AutoScoreSpeedPage.tsx # #/autoscore/speed — times public/models/speedtest.onnx with onnxruntime-web (WASM vs WebGPU)
    AutoScoreCapturePage.tsx # #/autoscore/capture — live camera; photo when the board changes then settles (autoscore/stillTrigger.ts), uploaded to the PC
  App.tsx               # root: TranslationProvider, Layout, page routing via currentPage state
  locales/
    en.json
    de.json
```

### TypeScript

- `tsconfig.json` at project root: `strict`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`, `resolveJsonModule`, `moduleResolution: "bundler"`
- All imports use extensionless paths (e.g. `from "../utils/gameLogic"`)
- Key exported types from `gameLogic.ts`: `PlayerSymbol`, `Claim`, `Board`, `Setup`, `SharedGame`, `SeparateGame`, `Game` (discriminated union on `mode`), `ValidationResult`, `SeparateRoundState`

### Navigation

`App.tsx` derives `currentPage` from `window.location.hash` (via `useState` + `hashchange` listener). Pages navigate by setting `window.location.hash` directly (e.g. `window.location.hash = "/tictactoe"`). Browser back/forward works natively. No `onNavigate` prop — pages are self-contained. `Header.tsx` reads `window.location.hash` directly to decide whether to show the back button.

### Game overview

Dart Checkout Tic-Tac-Toe: players race to claim tiles on a 3×3 grid. Each tile shows a valid dart checkout score. Two board modes:
- **Shared board**: both players compete for the same 9 tiles
- **Separate boards**: each player has their own 3×3 grid with different score ranges

Match tracking uses a configurable "Best Of N" system across multiple rounds.

### Key constants and state

- `WIN_LINES`: 8 winning line combinations (rows, cols, diagonals) — in `utils/gameLogic.ts`
- `STORAGE_KEY` / `LANGUAGE_STORAGE_KEY`: localStorage keys — in `utils/gameLogic.ts`
- Game state is persisted to and hydrated from localStorage on load (in `TicTacToePage`)
- Score generation uses valid 3-dart finishes (2–170, excluding non-checkout scores) — in `utils/checkouts.ts`

### Dart counter layout

Three or more players get the stacked cards: the player on throw keeps a full card, everyone else collapses to a one-line row, and the active card is scrolled into the band between the fixed header and the fixed numpad. Exactly two players get a different layout — both cards full size, side by side, filling the space above the numpad. That layout sizes itself off a measured `numpadHeight` (a callback ref on the numpad plus a resize listener) rather than a hard-coded padding class, and the page does not scroll in that mode.

### Finishing darts

After a double-out checkout the counter asks which dart landed the double, and that answer sets the leg's dart count. `minDartsToFinish(score, doubleOut)` in `utils/checkouts.ts` bounds the question: a dart can score nothing, so anything reachable in *k* darts is reachable in *k*+1 too, which makes the minimum the only bound worth storing. 40 is a one-darter (D20), 110 needs two (T20 + bull), 120 and up need all three. Options below the minimum are not offered, and a finish with only one possible answer (minimum 3) skips the modal and commits `finishingDart: 3` straight away. A score that cannot be finished at all (a bogey number typed by hand) returns `null` and falls back to offering all three rather than dead-ending.

### Bull-off

A match opens on the bull screen (`legStartPlayerIndex === null`, set by `handleStartGame` and `handlePlayAgain`; later legs just rotate). Two players get the one-tap question — who won the bull starts, card positions unchanged. Three or more get a tapped ranking instead: tapping a player appends them to `bullOrder`, tapping them again takes them out, and rows keep their setup position so nothing moves under your finger — the place is shown as a numbered badge plus a `Sam → Ben → Dean` preview. The last player is never tapped; whoever is left over is last by elimination, so the confirm button unlocks at *n*−1 picks.

Confirming reorders `game.players` itself rather than storing a separate order: the throw rotation, the leg rotation, the cards and the archive all read that array, and at bull time nobody has thrown, so there is no history to keep in step. `legStartPlayerIndex` and `currentPlayerIndex` then both go to 0.

Why it exists: only asking for the bull *winner* keeps the setup order for everyone behind them, so with three players a preconfigured Dean, Sam, Ben stays wrong even after Sam is named the winner.

### Checkout suggestions

Once the player on throw is on a finish, their card shows the way out — `Checkout  T20  T19  D12` — from `checkoutRoute(score, doubleOut)` in `utils/checkouts.ts`, one label per dart (`S`/`D`/`T` + number, plus `25` and `Bull`).

Double-out reads `DOUBLE_OUT_CHECKOUTS`, the standard pub chart hard-coded for all 162 finishable scores (2–170 minus the bogey numbers). It is the *common* way out rather than the mathematically cheapest, which is why 90 is T18 D18 and not T20 S10 D10 — a generated route cannot express that preference. Straight-out has no such chart in common use, so it is searched instead: iterative deepening for the fewest darts, biggest dart first inside each depth. The search also backs up double-out for anything the table were to miss.

The hint is rendered for the active player only, in both the stacked and the two-player layouts, and is suppressed while double-in is still pending (no listed route starts with the opening double). A score with no one-visit finish returns null, so bogey numbers and anything over 170 simply show nothing.

### Storage layout

Two backends, split by what grows:

- **localStorage** — small, synchronous, hydrated inside `useState` initializers: profiles (`darts-player-profiles`, thumbnails included), in-progress games (`darts-counter-gamestate`, tic-tac-toe's `STORAGE_KEY`), remembered setups, language, caller mute. All of it together stays in the low hundreds of KB.
- **IndexedDB** (`darts-minigames` DB, via `utils/idb.ts`) — the two things that grow without bound: full-size avatar blobs (`avatars`, keyed by profile id) and the match archive (`matches`, keyed by match id).

Why the split: localStorage is one synchronous 5 MB bucket per origin, and base64 adds 33% to every image byte. IndexedDB stores `Blob`s raw and its quota is disk-based. `idb.ts` never throws — every call resolves to null or `[]` — so a browser with IndexedDB disabled runs without an archive instead of breaking.

Every localStorage write here is wrapped in `catch {}`, so **a quota failure is silent**. That is the reason images and history are not kept there.

### Player profiles

**Both games** are profile-only — neither setup screen has free-text name entry; every seat picks a saved profile. Profiles live in localStorage under `darts-player-profiles` and carry a hidden `id` (`crypto.randomUUID`), a name and an optional avatar — so two players called Peter stay separate everywhere, and one player who renames stays merged.

`PlayerRef` (`{ id, name, avatar? }` in `utils/profiles.ts`) is the shared shape: it's what a setup slot holds, what `CounterPlayer` extends, and what tic-tac-toe's `Setup.player1`/`player2` and `Game.players.X`/`.O` hold.

**Identity is the id, never the name.** `CounterGame` holds `winnerId`/`legWinnerId`, `CounterPlayer` holds `id`, and `StoredMatchPlayer` holds `playerId`; display names are looked up from those (`playerName()` in `dartCounterTypes.ts`). Anything keyed on a name would collide between two same-named players.

A name/avatar stored on a game or archived match is only a **cache** of the profile. `upsertProfile`/`removeProfile` broadcast a `darts-profiles-changed` event; both pages re-sync their slots and live players (`syncAllToProfiles` / `syncToProfile`), and the archive re-resolves through `resolveIdentity` — so renaming a profile relabels a match in progress and the whole history. A deleted profile leaves the last-known name/avatar in place rather than blanking past matches.

Both games' saved states migrate: a player slot persisted as a bare name string (or an object with no `id`) is rehydrated with the name standing in as the id, so an in-progress match from before profiles keeps playing.

Tic-tac-toe stores no per-player statistics — profiles there only supply identity and avatars (setup slots, `MatchScoreboard`, `BoardTabs`, `ClaimModal`). The match archive is dart-counter only.

**Avatars are two-tier.** `processAvatarFile` centre-crops to a square and returns both a 192px thumbnail data URL (JPEG 0.8, ~15 KB) and a 1024px `Blob` (JPEG 0.85). The thumbnail is `Profile.avatar` and is what every avatar in the app renders, so all that code stays synchronous; the blob goes to IndexedDB under the profile id via `saveAvatarBlob`, and only the lightbox ever loads it (`loadAvatarBlob`). 192px keeps the largest rendered avatar (`h-20`, 80 CSS px) sharp on a 2–3x screen. Neither tier upscales a source smaller than its target. The smoothing hints are set *after* sizing the canvas — a resize resets the context state, and the default sampler looks poor collapsing a 12MP photo.

`removeProfile` deletes the blob too, and `ProfileModal`'s draft carries the pending `Blob` (`full`: a Blob to write, `null` to delete, `undefined` to leave alone) because a new profile has no id to key it on until save. Avatars saved before this existed have only their old 128px thumbnail — the lightbox falls back to it; re-picking the photo produces both tiers.

The picker offers both `capture="environment"` (camera on mobile) and a plain file input (gallery). Tapping the photo in the create/edit form opens it in a lightbox sized `min(85vw, 70vh, 24rem)`, so a square photo always fits whole. That overlay lives *inside* the modal's backdrop and stops click propagation, so dismissing the photo does not also dismiss the profile modal; object URLs it created are revoked on close.

In-progress game states still embed each player's thumbnail (they are copies of a `PlayerRef`), which is a few tens of KB and self-heals through `syncToProfile` on a profile change. Archived matches deliberately do not — see below.

### Remembered setup

Both setup screens come back the way the last game was started, so a rematch is one tap away: the dart counter under `darts-counter-last-setup` (seats, 301/501, best-of legs and sets, double in/out) and tic-tac-toe under `darts-tictactoe-last-setup` (`Setup` in full, including the board ranges). Written in each page's `handleStartGame`, and only there — that is what makes it "last setup *used*" rather than a draft.

Only profile **ids** are stored; `profileSlot(id)` in `utils/profiles.ts` reads the current name and avatar back out of the profile store and returns null for a profile that has since been deleted, so a remembered setup can never re-seat a ghost. The dart counter remembers the seat *count* too (an empty seat still holds its place), never dropping below the two the screen shows.

A match left in progress still wins over the remembered setup, and leaving a live game to change the setup (`goToSetup` / `performOpenNewSetup`) still loads that game's own values.

### Match archive

Every finished match is written to the IndexedDB `matches` store from `commitThrow` the moment `winnerId` is set — the stats screen has no undo, so that is the last point where the full leg history is in hand. A `StoredMatch` keeps each player's `LegHistory[]` rather than derived numbers, so every stat can be recomputed later. `saveMatch` trims to the newest `MAX_STORED_MATCHES` (2000) afterwards; the cap is about keeping the history page responsive, not about space.

`StoredMatchPlayer` stores a `playerId` and a `name` but **no avatar**. It used to embed a copy of the avatar data URL per player per match, which multiplied one photo into thousands of copies and was the single biggest thing in storage. `resolveIdentity` reads the picture from the live profile instead; a deleted profile keeps its stored name and falls back to initials.

All four archive functions (`loadMatchHistory`, `saveMatch`, `deleteMatch`, `clearMatchHistory`) are async. `migrateLegacyMatches` moves a localStorage-era archive across on first use — once per page load, and it only drops the old key after confirming a record reads back out of IndexedDB, so a browser without IndexedDB cannot lose the history. Migrated records go through `hydrateMatch`, so they shed their embedded avatars on the way. `DartHistoryPage` holds `matches` as `StoredMatch[] | null` (null = loading) and treats writes as fire-and-forget, updating the list in place rather than re-reading.

`computeAggregateStats(ScoredLeg[])` in `dartCounterTypes.ts` is the general form: it pairs each leg with the starting score it was played at, so 301 and 501 legs can be totalled together. `computePlayerStats(legs, startingScore)` is the single-match wrapper.

`#/dartcounter/history` renders the archive: a range filter (all / last 10 games / last week / month / year) above three tabs.

- **Players** — per-player aggregates (keyed on `playerId`), one player at a time. A `PlayerSelect` dropdown picks the player and `StatsTable` gets a single column; ten profiles side by side was unreadable. The selection falls back to the top of the ranking whenever the picked player has no match in the current range.
- **Records** — leaderboards from `computeRecords(matches)` in `matchHistory.ts`: fewest darts in a leg, best leg/set/match average, highest score in a visit, highest checkout. Each player contributes only their **personal best** per record, so one hot night cannot fill every place. `fewestDarts` ranks ascending (`lowerIsBetter`), the rest descending; ties keep the more recent occurrence because matches arrive newest-first. Averages are per visit, the same convention as every other average in the app (`legAverage` / `legScored` in `dartCounterTypes.ts`). Darts and checkout records only come from won legs — an unfinished leg has no dart count or finish. Cards show five places and expand.
- **Matches** — each match with its own expandable stats, scopeable to a set or a single leg.

`MatchStatsTabs` owns the match / set / leg scoping used by both the post-match screen and the archive's match cards. It takes each player's `LegHistory[]` and derives the tabs from the data: whole match first, then each set with its legs nested after it, and set tabs only once a match actually spans more than one set. A single-leg match gets no tab strip at all — the leg tab would only repeat the match tab.

Players and Matches render through `StatsTable`, which shows each column's avatar above the name.

`StatsTable` sets explicit `<colgroup>` percentages — `66 / n` per player — and leaves the label column the remainder. Without them the label column swallows every spare pixel and the players huddle against the right edge. Values are centred with `tabular-nums` so each number sits under its own avatar rather than against the far edge; `min-w-max` still lets a crowded field scroll instead of squashing.

`hideHeader` drops the avatar/name row entirely, which the Players tab uses: the dropdown above already names the player, so a lone heading only repeats it. With no heading to sit under, that mode right-aligns its values against a 30% column — a plain label/value list.

Chip rows that scroll horizontally (`overflow-x-auto`) need `-mx-1 px-1 py-1` rather than a bare `pb-1`: the active chip's `ring-1` sits outside its box and an `overflow-x-auto` box clips on both axes, so without that padding the ring is shaved off at the top, bottom and ends.

### Caller audio

The dart counter announces each visit with a pre-generated English voice pack in `public/audio/caller/` (~350 MP3s: `000.mp3`–`180.mp3`, named specials like `bust`, `game-shot`, `nine-darter`, and `require-1`–`require-170`). It is generated by the sibling `caller-generation` repo with the premade ElevenLabs voice **Daniel** (`onwK4e9ZLuTAKqWW03F9`) — any regeneration has to use that same voice or the pack stops sounding like one caller.

`callerCues.ts` decides what plays; not every clip in the pack is used. A leg win inside an unfinished match gets the plain `game-shot`, a set win `game-shot-set`, and the shot that ends the match `game-shot-match` — including when the format is best-of-legs with a single set, where the deciding leg is the match. `game-shot-leg`, `great-darts`, `checkout`, `double-trouble`, `unlucky`, `next-player` and `your-throw` are deliberately unused.

The winning visit plays the game shot **alone** — no score clip in front of it, since a caller does not read out the score of the dart that ended the leg. A nine-darter keeps its `nine-darter` clip ahead of the game shot.

- `utils/caller.ts` owns playback: one `HTMLAudioElement` per clip, a serialised queue so calls never overlap, and a `manifest.json` gate. The gate matters — impossible scores (e.g. `163`) have no file, and the dev/SPA server answers those with fallback HTML rather than a 404, so playing unguarded would feed HTML to a decoder.
- `caller.require(n)` announces what the player on throw needs: `you-require` + the number, and the number comes from the flat `require-1`…`require-170` takes, never the score clip of the same value. A score clip is a *reaction* to a visit and is performed as one ("[excited] One hundred and forty!"), so after "You require" it sounds like the caller is thrilled about the checkout; a requirement is information and is read level. The single digits differ in wording too — `001`–`009` say "Five scored." The choice is resolved inside the playback queue after `loadManifest()`, so a pack that predates the flat readings (only `require-1`…`require-9`) falls back to the score clip instead of going silent.
- `require-165`, `require-168` and `require-170` are not in the pack yet — that run hit the ElevenLabs monthly quota with three files to go. They fall back to the score clip (see `require()` above) until regenerated with `--require-scores 165,168,170`, and only 170 is reachable with a double out.
- `isFinishRange` in `callerCues.ts` decides when that fires. Double-out uses `THREE_DART_CHECKOUTS`; straight-out uses the wider `THREE_DART_SCORES` (both in `utils/checkouts.ts`), which also adds 1, 159, 162, 165 and 168. Both sets exclude 163/166/169 — unreachable with three darts and the only numbers ≤170 with no clip — so the predicate doubles as the guard against a dangling "you require".
- Autoplay is blocked until a user gesture, so `caller.unlock()` runs from every entry point into a live game (start / resume / play again).
- Mute state is persisted separately from game state under `darts-counter-caller-muted`.
- `vite.config.js` deliberately keeps MP3s out of the PWA precache (they would be a ~3 MB first-load cost) and caches them on use via `runtimeCaching` instead.

The voice lines are English only; they are not part of the i18n system.

### Auto-scoring (in progress, `autoscore` branch)

Camera scoring as a second way to enter a visit. The plan lives in a separate build guide; steps 2–3 (photo test page, camera key in the dart counter) and the training tooling are in. The board is calibrated from four points on the **outer edge of the double ring**, on the wires 5|20, 13|6, 17|3, 8|11, in that order (`REFERENCE_POINTS`). Board coordinates are mm from the bull centre with y pointing **down**, like the image. `BOARD_RADII` are scoring boundaries at the **centre of each wire**: regulation 170 / 107 mm are to the outside of the wire, while the 8 mm ring widths and bull diameters are inside the wires, so the inner ring edges sit a wire thickness (`WIRE_MM`) further in than 162 / 99 — drawing them at 162 / 99 was visibly off on a real board. `AutoScorePage` keeps every point in the photo's natural pixel coordinates so they stay valid at any zoom and can be exported as training labels later. Its instructions sit *below* the photo on purpose: anything above it that changes height moves the photo under the finger between taps.

The fit (`fitBoard`) is a Hartley-normalised least-squares homography over the four base taps, the bull centre and any extra wire crossings (`crossingPoint(k)`, matched by `nearestCrossing`), so single tap errors average out. Saved labels use the *fitted* board points, never the raw taps. Training images are the photo's **centre square** (`centreSquare` in `labels.ts`), not a crop around the board: once the model finds the board points itself, the app cannot know them before running it, so the crop must be one it can make blind.

Training lives in `training/` (Python, own venv at `training/.venv`, see its README): `prepare_dataset.py` checks the labels and splits by session, `train.py` trains on the RTX 3060 with **flipping and mosaic off** (a mirrored board swaps which crossing is 5|20), `export_onnx.py` writes ONNX into `public/models/` with `nms=False` (YOLO26's NMS-free head; the default export is the raw grid). Photos, labels and runs stay in `train_data/`, which git ignores, as are `*.pt` and `public/models/speedtest.onnx`. `onnxruntime-web` is only ever loaded by dynamic `import()`, so it stays out of the main bundle; its `.wasm` is outside the PWA precache globs.

The dart counter's 📷 key (bottom row of the numpad) opens `CameraVisitModal`. A confirmed visit goes through `handleSubmitVisit` → `commitThrow`, not `handleSubmitScore`: `evaluateVisit` has already applied double in/out and bust dart by dart and knows the finishing dart, so the "which dart?" modal is skipped. A photo cannot show throw order, so `evaluateVisit` takes any order that checks out (an order that checks out *before* its last dart is impossible and never chosen); otherwise the tapped order. The visit's labels are stored as `HistoryEntry.darts` — optional, read back by `hydrateDarts` in **both** `hydrateEntry` functions (DartCounterPage and matchHistory), so older games load unchanged. Board points persist under `darts-autoscore-board` and are reused for photos of the same size.

Photo collection: `#/autoscore/capture` runs on the phone. It compares 160 px greyscale thumbnails of the centre square every 150 ms (`stillTrigger.ts`, pure and tested): movement resets a stillness timer, and after ~1 s of stillness a photo is taken if the scene differs from the last photo. Photos go by `POST <base>__autoscore/upload` to `vite.autoscoreUpload.js`, a plugin on the **dev and preview servers only**, which writes `train_photos/capture_<date>_<time>.jpg` (JPEG only, cleaned name, never overwrites). Without that server (GitHub Pages) the page downloads each photo instead. Changing the plugin needs a server restart. Continuous autofocus changed the framing by up to ~2 % between shots (focusing on the flights, then the board), so the page focuses once on Start and then holds focus and zoom (`cameraFocus.ts`: manual focusDistance, else single-shot); 🎯 Refocus redoes it, and no photo is taken meanwhile. For photos taken before that, the labelling page lines each photo up with the previous one (`align.ts`: zoom + shift search on 160 / 480 px greyscale thumbnails) and moves the carried-over board points to match. The Pixel speed check settled on **WASM** (~290 ms per photo at 800 px; WebGPU ~710 ms).

Gestures: a tap places a point on release, **also on top of an existing point** (a bullseye lands right on the bull marker); a slide on empty photo scrolls natively; a slide on a point drags it with a magnifier. With a mouse, Ctrl + wheel zooms around the cursor (a native non-passive listener, so the page itself does not zoom) and the middle button drags the photo. The labelling page keys `BoardCanvas` on the photo **size**, not its URL, so zoom and scroll survive Save & next; a batch is sorted by capture time (`photoOrder.ts`: EXIF, then file name, then lastModified). A batch opens at its first unlabelled photo; ← / → (and the Back / Skip buttons) step through every photo, and one that has a label file opens with its saved points (`parseYoloLabels`) so it can be corrected and saved over. The label file holds no bull: four saved board points are the fit's own, so `createImageMapper` rebuilds the same fit and its bull exactly. Grab areas are HTML divs over the SVG, not SVG shapes — Chrome ignores `touch-action` on elements inside an `<svg>`, so an SVG grab area lets the browser turn a drag into a scroll (`pointercancel`) a few moves in.

### Localization

Translation files at `src/locales/en.json` and `src/locales/de.json`. Translations support template interpolation with single curly braces (e.g. `{playerName}`). Language state lives in `TranslationProvider` (context). All components call `useTranslation()` to get the `t()` function.
