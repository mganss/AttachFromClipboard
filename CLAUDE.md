# Attach from Clipboard – Thunderbird add-on

Creates compose-window attachments from the system clipboard (images, HTML, text). Entry points: File → Attach →
From clipboard, the Attach toolbar button menu, the attachment pane's context menu, and the `insert_from_clipboard`
command (manifest: `Ctrl+Alt+Insert`, see Versioning history). User documentation: README.

## Repository and upstream
<!-- Source: own rule, added 2026-12-01. -->
- This is the user's fork `nuest/AttachFromClipboard` (remote `origin`) of `mganss/AttachFromClipboard` (remote
  `upstream`, maintainer Michael Ganss). Most changes are meant to be offered upstream, so match upstream's code
  style and keep each change one reviewable feature.
- Global rules G1.2/G1.3 apply to upstream: never open PRs, issues or comments there; draft the text for the user.
- Open upstream PRs are merged locally by fetching `pull/<n>/head` into a local branch `pr-<n>` and merging with
  `--no-ff` on a feature branch, never directly on `master`. On 2026-12-01, PRs #34 and #35 (both by `nowrap`) were
  merged on `merge-upstream-prs`. The conflict resolution is described in the commit message of that merge.
- README § "Changes in this fork" lists every feature the fork has beyond upstream, with a link to its upstream PR.
  Update it when a feature is merged into the fork, and remove an entry once upstream has it.
- This file belongs to the fork only. Keep it out of branches meant for upstream PRs, unless the user decides
  otherwise.

## Stack and layout
<!-- Source: own analysis of the code, added 2026-12-01, updated 2026-12-02 (161). -->
- MV2 MailExtension. Add-on ID `clipboard@ganss.org`: never change it, because AMO updates and stored settings
  depend on it. Version range is `strict_min_version` 128.0 to `strict_max_version` 161.* (fork; upstream 156.*).
  Only use APIs that exist in the minimum version.
- `manifest.json` is the only place for the add-on version. The `version` in `package.json` is unrelated; do not
  sync or bump it.
- Everything the add-on ships lives in `clipboard@ganss.org/`. Plain ES modules, no bundler:
  - `background.js`: module background script. It injects the menu into compose windows and routes the command and
    menu clicks to `insertFromClipboard()`.
  - `clipboard.mjs`: reads the clipboard (`navigator.clipboard.read({ unsanitized })`, with a plain-read fallback),
    picks a flavour per item, converts images, names and attaches them. It returns the number of attachments.
  - `images.mjs`: canvas transcoding (`canvas.toBlob()`, quality, longest-edge scaling, white background for JPEG).
    `canEncode()` probes encoders at runtime, because Gecko silently returns PNG for types it cannot encode. Runs
    only in a document context (background page or options page).
  - `settings.mjs`: image settings, their defaults and clamping. It also migrates the legacy key
    `preferred_image_format` (≤ 2.2) on read.
  - `filenames.mjs`: unique attachment names. `<prefix>-<n>.<ext>` or `<prefix>-<yyyymmdd-hhmmss>.<ext>`, checked
    case-insensitively against the names already in the message. Media type → extension mapping lives here only.
  - `options/`: the options page (sections "Images" and "File names"), auto-saved on change.
  - `api/AttachMenu/`: own Experiment, see below.
- Storage keys (`browser.storage.local`): `imageFormat`, `imageQuality`, `maxDimension` (via `settings.mjs`),
  `filename_prefix`, `filename_scheme` (via `filenames.mjs`). The two styles come from two different upstream PRs.
  Do not rename stored keys without a migration in `getSettings()` or `getFileNameSettings()`.
- Build: upstream's `npx gulp` zips `clipboard@ganss.org/**` to `clipboard.xpi` in the repo root (gitignored). The
  fork adds `npm run build` (`dist/attach-from-clipboard-<version>.xpi`, reproducible, only git-known files) and
  `npm run install-xpi -- <profile>` (copies it into a closed profile). Both are dependency-free and adapted from
  WebFlock (`scripts/`; `scripts/lib/profiles.js` is an unchanged copy). Keep gulp for upstream. Every file in
  the add-on folder ships, so never put dev files, tests or notes there. Node is available via nvm only: prefix
  each call with `. ~/.nvm/nvm.sh && nvm use 24 >/dev/null &&` (shell state does not persist).

## Experiment `AttachMenu`
<!-- Source: concepts from ../webflock/CLAUDE.md (Experiments, raising versions), adapted 2026-12-01; tested
     versions updated 2026-12-03 (153.8.0esr, 162.0b4). -->
- The add-on's only privileged code. It injects three `menuitem`s via XUL strings into every compose window and
  emits `onClicked` with the active tab. It is a stop-gap until the `menus` API offers contexts for the composer's
  attach menu. Keep it minimal and prefer WebExtension APIs for anything new.
- Thunderbird internals it relies on (check these first when a new version breaks the menu): `#button-attachPopup`,
  `#button-attachPopup_attachPageItem`, `#menu_AttachPopup` and its entry with `command="cmd_attachPage"`,
  `#msgComposeAttachmentListContext`, `#attachmentListContext_attachPageItem`, `window.MozXULElement`,
  `Services.wm.getEnumerator("msgcompose")`.
- `npm test` checks that the menu entries are injected (see Checks). Tested versions, 2026-12-03: the final versions
  in the CI matrix (see Checks), and by hand 153.7.0esr, 159.0 and 160.0. The beta there is an early warning only.
- Thunderbird 153 and later have no `Node.ownerGlobal`: use `ownerDocument.defaultView` (the current code uses
  neither).
- Experiment schemas get no defaults: set every key the code needs explicitly.
- Restart Thunderbird after changing `api/**/implementation.js`. Reloading a temporary add-on is not enough.

## Raising the supported Thunderbird versions
<!-- Source: adapted from ../webflock/CLAUDE.md, added 2026-12-01, updated 2026-12-03 (tests for the settings). -->
- Raise `strict_max_version` only for a released final version, never for a beta. Test on that version first, with
  Mozilla's archive (checked against `SHA256SUMS`), not the Ubuntu snap. The archives are shared with WebFlock in
  `../webflock/.cache/thunderbird/` (`thunderbird-<v>.tar.*`, `SHA256SUMS-<v>`, unpacked in `tb-<v>/`). Keep
  testing the minimum (128) too.
- Run `npm test` on the new version and on the minimum (see Checks). Check by hand what it does not cover: a
  shortcut set under Manage Extension Shortcuts survives an update; AVIF and the quality setting; WebP with a size
  limit; the fallback when a chosen format cannot be encoded; the options page loads, shows only encodable formats
  and saves.
- Upstream sets the version and `strict_max_version` itself (see `git log`). For changes meant for upstream, propose
  a raise rather than doing it, unless the user asks.

## Texts
<!-- Source: adapted from ../webflock/CLAUDE.md, added 2026-12-01. -->
- Every user-facing text is in `_locales/<locale>/messages.json`. `en-US` and `de-DE` must have the same keys and
  placeholders; add new texts to both. `cs` is partial (error texts only) and falls back to `en-US`. Do not
  machine-translate into `cs` without asking.
- The options page localises `data-l10n-content` (text), `data-l10n-title` and `data-l10n-label` (for `<option>`)
  in `localize()` in `options/options.js`.
- `errorTitle` and `errorMessage` are used by the error notification in `background.js` (`errorTitle` also as the
  command's description).

## Security
<!-- Source: concept from ../webflock/CLAUDE.md (untrusted data), adapted 2026-12-01. -->
- Clipboard content is untrusted. It is only ever attached as a file, never rendered. Keep it that way: never insert
  clipboard HTML into the options page or a compose body, and use `textContent` instead of `innerHTML` for any text
  that does not come from the add-on's own locale files.
- Keep permissions minimal (`clipboardRead`, `compose`, `menus`, `notifications`, `storage`; `notifications`
  added by the fork for error messages). A new permission needs the user's
  approval and a README note, because AMO shows permissions to users.

## Checks
<!-- Source: own rule and concepts from ../webflock/CLAUDE.md (tests, reviews), added 2026-12-01, updated
     2026-12-03 (CI on GitHub Actions, fixed versions from product-details; tests for menus, HTML, names and
     settings; screenshots). -->
- `npm test` (`tests/e2e/paste.test.js`, Node's `node:test`, Marionette client copied from WebFlock) builds the
  XPI, starts `$THUNDERBIRD_BIN` from a Mozilla archive under `xvfb-run` (the headless clipboard of 128 and 153
  holds no images; Xvfb also keeps the user's clipboard untouched) with a fresh profile, and checks: add-on active,
  the three menu entries; pasting text, HTML and a PNG each adds one attachment with the expected name and type;
  each menu entry and the shortcut (bound to Ctrl+Alt+Insert, real key press) attach; names stay unique (counter
  per type, freed names reused) and two quick pastes are queued; the settings `imageFormat` (JPEG with white
  background, WebP), `maxDimension` (alone and with JPEG), `filename_prefix` and `filename_scheme` apply.
  Settings are written to the add-on's storage database directly (`setSettings()`), because the add-on runs in its
  own process. It does not cover `imageQuality`, AVIF, the migration of `preferred_image_format` or the options
  page. It saves screenshots (`tests/lib/screenshots.js`, `snapshot()` adapted from WebFlock) to
  `test-output/screenshots/<version>/` (gitignored): `attachments.png`, `options.png` (opened in a tab, taken
  once the picture is stable, because its state cannot be read across processes) and `failed-<test>.png` for each
  failed test. Screenshots are for people to look at; do not compare them with reference images. Run it
  for every change to the add-on, on the newest tested version (see Experiment) at least, and on all tested
  versions for manifest or Experiment changes. Example:
  `. ~/.nvm/nvm.sh && nvm use 24 >/dev/null && THUNDERBIRD_BIN=../webflock/.cache/thunderbird/tb-161.0/thunderbird/thunderbird npm test`.
- CI: `.github/workflows/test.yml` (GitHub Actions) runs `npm test` on fixed versions, each with its archive's
  SHA-256 from the release's `SHA256SUMS`, plus `node --check` and the JSON check. The matrix holds
  the last ESR of `strict_min_version` and, from Mozilla's product-details
  (https://product-details.mozilla.org/1.0/thunderbird_versions.json):
  `THUNDERBIRD_ESR` (and `THUNDERBIRD_ESR_NEXT` while set), `LATEST_THUNDERBIRD_VERSION` and
  `LATEST_THUNDERBIRD_DEVEL_VERSION`. Update the matrix by hand when that file changes: replace entries, do not
  add superseded versions. The beta job lifts `strict_max_version` (Thunderbird disables the add-on above it)
  and may fail without failing the run; it warns early, it is no reason to raise `strict_max_version` (see
  Raising the supported Thunderbird versions). Each e2e job uploads the screenshots as artifact
  `screenshots-<version>` (30 days), also when tests fail.
- In addition, check every change like this, and mark anything else "unverified":
  - `node --check` every changed JS file (`.mjs` too);
  - `python3 -m json.tool` on each changed `messages.json` and on `manifest.json`;
  - check that every `data-l10n-*` key in `options/options.html` exists in `en-US` and `de-DE`;
  - `grep` for leftover conflict markers after merges.
- Suggested, not yet set up: unit tests for the pure modules (`filenames.mjs`, `settings.mjs` clamping and
  migration); a test that the locales agree; screenshots of the three menus opened (approved 2026-12-03 as the
  next step: `drawSnapshot` leaves out popups, so it needs a capture of Xvfb's whole display, e.g. `xwd` or
  ImageMagick `import`, a new system package, plus the display number from `xvfb-run`).

## Reviews
<!-- Source: own rule, added 2026-12-01 (simplify always, code review by lines changed). -->
When a task is done, and before proposing a commit, review its changes in this order:
1. **Always** run `/simplify` and apply its fixes, also for small changes.
2. Run `/code-review` at a level set by the lines the task changed. Count added plus deleted lines with
   `git diff --numstat HEAD` (plus new untracked files, e.g. via `git add -N`), leaving out `package-lock.json`.
   Docs-only changes (`*.md`) count half.

   | Lines changed | `/code-review` level |
   |---------------|----------------------|
   | < 50          | none                 |
   | 50–199        | low                  |
   | 200–499       | medium               |
   | 500–1499      | high                 |
   | ≥ 1500        | xhigh                |

   Use at least medium if `api/AttachMenu/` (the privileged Experiment) or `manifest.json` changed.
3. Run `/security-review` if clipboard handling, permissions, the Experiment, or scripts that write outside the
   repo (e.g. `install-xpi`) changed.
4. Fix the findings, run the checks again, then report the line count, the levels used and what was fixed or
   skipped.

## Versioning
<!-- Source: own rule, added 2026-12-01 (2.3 → 2.4 for upstream PRs #34 and #35); bump in the changed commit and
     tags: user's decision, 2026-12-01; 2.8 added 2026-12-02. -->
- Versions follow [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html) in spirit. Upstream uses two
  parts (`MAJOR.MINOR`, e.g. `2.4`); keep that format unless the user decides otherwise. The only place for the
  version is `manifest.json` (see Stack and layout).
- With every commit you propose or make, check whether the version fits and suggest a bump:
  - **major** for breaking changes, e.g. a removed feature or setting, a setting key renamed without migration,
    behaviour users rely on changed incompatibly, or a raised `strict_min_version`;
  - **minor** for new features or new options that keep existing behaviour or migrate it;
  - none for changes without user-facing effect: docs, dev scripts, refactoring. A user-facing bug fix also gets a
    minor bump while the version has two parts.
- Bump at most once per release: if the current version has not been released yet (no tag, not on AMO), and the
  pending bump already covers the change, do not bump again.
- The bump goes into the commit with the change that needs it (user's decision, 2026-12-01; until 2.5 it was a
  commit of its own). End that commit's summary with the version, e.g. `Support Thunderbird up to 159 (2.6)`.
- Tag that commit with an annotated tag `vX.Y` (`git tag -a vX.Y -m "Version X.Y: …"`) once its checks pass. Push
  tags only on the user's instruction (`git push origin vX.Y`), and never move a pushed tag.
- History (tags `vX.Y` on the fork): 2.3 = upstream's last version. 2.4 (2026-12-01) is the fork's first own
  version, for upstream PRs #34 and #35. 2.5 (2026-12-01) adds the fixes found by code review (no needless
  re-encoding, queued pastes, error notification, README corrections). 2.6 (2026-12-01) supports Thunderbird up to
  159. 2.7 (2026-12-01) restores upstream's default shortcut Ctrl+Alt+Insert (issue #22); minor by the user's
  decision, although it changes the default for users of Ctrl+Shift+I. 2.8 (2026-12-02) supports Thunderbird up
  to 161. Upstream may release different 2.4–2.8 versions; check `upstream/master` before releasing.
- Shortcut history: Alt+Shift+V; Ctrl+Alt+V (2020, #6); Ctrl+Alt+Insert, with Ctrl+Alt+V kept (Jan 2025, #19:
  Ctrl+Alt+V types `@` on Czech layouts, AltGr = Ctrl+Alt); Ctrl+Shift+I (Mar 2025 rewrite, not intended). Do not
  go back to Ctrl+Alt+V.

## Known issues
<!-- Sources: own analysis of the code and of Thunderbird 128–161.0 (omni.ja), added 2026-12-01, updated
     2026-12-02; suppression: https://bugzilla.mozilla.org/show_bug.cgi?id=2018246, upstream issue #32, Topicbox
     addons group "Disabling Experiment APIs on the Release Channel: Plan for Thunderbird 153" (via
     thunderbird-mail.de forum thread 98311),
     https://blog.thunderbird.net/2026/06/thunderbird-monthly-development-digest-june-2026/ (2026-12-01). -->
- Experiment suppression ([Bug 2018246](https://bugzilla.mozilla.org/show_bug.cgi?id=2018246)): Thunderbird can
  block add-ons with `experiment_apis` (pref `extensions.experiments.suppressed`, off by default in 128–161.0;
  workaround `extensions.experiments.allowed`, in the README). Thunderbird's plan (Topicbox "Disabling Experiment
  APIs on the Release Channel: Plan for Thunderbird 153", postponed by a year in the June 2026 development digest):
  Release refuses Experiments from about 2027, ESR keeps them. The `menus` API has no context for the compose
  Attach menu yet (checked up to 161.0). Decision 2026-12-01: keep the Experiment; revisit when suppression
  reaches Release or such a context exists (then a WebExtension-only build or replacing the Experiment).

## Working agreement (for Claude)
<!-- Source: own rule, adapted from ../webflock/CLAUDE.md, added 2026-12-01. -->
- Commit or push only on the user's explicit instruction, never on `master` directly. When asked to commit, end
  the message with the `Co-Authored-By:` trailer (G6.4).
- Ask before non-trivial decisions, with options and a recommendation, especially for choices that affect
  upstream (setting keys, UI layout, new permissions).
- Keep this file up to date when layout, commands or rules change.

## Global rules
<!-- Source: own rule, copied from ../webflock/CLAUDE.md 2026-12-01; see ~/.claude/CLAUDE.md, rule G0.2. -->
This applies only if a user-level `~/.claude/CLAUDE.md` exists; otherwise ignore this section. That file holds rules
for all projects, with IDs such as G1.1. Whenever one of them changes what you do, say so in your reply and name the
rule, e.g. "I found X. I did not do Y but suggest Z, following global rule G1.1."
