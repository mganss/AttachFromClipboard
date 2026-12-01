# Attach from Clipboard – Thunderbird add-on

Creates compose-window attachments from the system clipboard (images, HTML, text). Entry points: File → Attach →
From clipboard, the Attach toolbar button menu, the attachment pane's context menu, and the `insert_from_clipboard`
command (manifest: `Ctrl+Shift+I`). User documentation: README.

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
<!-- Source: own analysis of the code, added 2026-12-01. -->
- MV2 MailExtension. Add-on ID `clipboard@ganss.org`: never change it, because AMO updates and stored settings
  depend on it. Version range is `strict_min_version` 128.0 to `strict_max_version` 156.*. Only use APIs that exist
  in the minimum version.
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
  the add-on folder ships, so never put dev files, tests or notes there. Node is not installed on this machine
  (checked 2026-12-01); ask before installing anything (G4.1).

## Experiment `AttachMenu`
<!-- Source: concepts from ../webflock/CLAUDE.md (Experiments, raising versions), adapted 2026-12-01. -->
- The add-on's only privileged code. It injects three `menuitem`s via XUL strings into every compose window and
  emits `onClicked` with the active tab. It is a stop-gap until the `menus` API offers contexts for the composer's
  attach menu. Keep it minimal and prefer WebExtension APIs for anything new.
- Thunderbird internals it relies on (check these first when a new version breaks the menu): `#button-attachPopup`,
  `#button-attachPopup_attachPageItem`, `#menu_AttachPopup` and its entry with `command="cmd_attachPage"`,
  `#msgComposeAttachmentListContext`, `#attachmentListContext_attachPageItem`, `window.MozXULElement`,
  `Services.wm.getEnumerator("msgcompose")`.
- Thunderbird 153 and later have no `Node.ownerGlobal`: use `ownerDocument.defaultView` (the current code uses
  neither).
- Experiment schemas get no defaults: set every key the code needs explicitly.
- Restart Thunderbird after changing `api/**/implementation.js`. Reloading a temporary add-on is not enough.

## Raising the supported Thunderbird versions
<!-- Source: adapted from ../webflock/CLAUDE.md, added 2026-12-01. -->
- Raise `strict_max_version` only for a released final version, never for a beta. Test on that version first, with
  Mozilla's archive (checked against `SHA256SUMS`), not the Ubuntu snap.
- Check by hand on the new version, because there are no automated tests yet: all three menu entries appear and
  attach; the keyboard command works; pasting a screenshot works with each offered format, with quality and size
  limit set; text and HTML items work; the options page loads, shows only encodable formats and saves.
- Upstream sets the version and `strict_max_version` itself (see `git log`). For changes meant for upstream, propose
  a raise rather than doing it, unless the user asks.

## Texts
<!-- Source: adapted from ../webflock/CLAUDE.md, added 2026-12-01. -->
- Every user-facing text is in `_locales/<locale>/messages.json`. `en-US` and `de-DE` must have the same keys and
  placeholders; add new texts to both. `cs` is partial (error texts only) and falls back to `en-US`. Do not
  machine-translate into `cs` without asking.
- The options page localises `data-l10n-content` (text), `data-l10n-title` and `data-l10n-label` (for `<option>`)
  in `localize()` in `options/options.js`.
- Unused keys: `errorMessage` and `errorTitle` (only as the command's description) date from before the error
  display was removed. Leave them until there is an error display again.

## Security
<!-- Source: concept from ../webflock/CLAUDE.md (untrusted data), adapted 2026-12-01. -->
- Clipboard content is untrusted. It is only ever attached as a file, never rendered. Keep it that way: never insert
  clipboard HTML into the options page or a compose body, and use `textContent` instead of `innerHTML` for any text
  that does not come from the add-on's own locale files.
- Keep permissions minimal (`clipboardRead`, `compose`, `menus`, `storage`). A new permission needs the user's
  approval and a README note, because AMO shows permissions to users.

## Checks
<!-- Source: own rule and concepts from ../webflock/CLAUDE.md (tests, reviews), added 2026-12-01. -->
- The project has no tests and no CI. `npm test` only prints "no test specified", so say so when reporting (G2.1).
  Until there are tests, check every change at least like this, and mark anything else "unverified":
  - parse every changed JS file. Without node, use `gjs` with a parse-only wrapper that strips `import`/`export`
    and compiles the file as the body of an `AsyncFunction`;
  - `python3 -m json.tool` on each changed `messages.json` and on `manifest.json`;
  - check that every `data-l10n-*` key in `options/options.html` exists in `en-US` and `de-DE`;
  - `grep` for leftover conflict markers after merges.
- Suggested, not yet set up, and needing approval (G4.1): unit tests for the pure modules (`filenames.mjs`,
  `settings.mjs` clamping and migration) with `node --test`; a test that the locales agree; possibly
  Marionette-driven end-to-end tests as in WebFlock.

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
<!-- Source: own rule, added 2026-12-01 (2.3 → 2.4 for upstream PRs #34 and #35). -->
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
  pending bump already covers the change, do not bump again. Commit the bump on its own, with a message saying
  why (e.g. `Bump version to 2.4 for …`), before any further code is committed.
- History: 2.4 (2026-12-01) is the fork's first own version, for upstream PRs #34 and #35. Upstream may release
  a different 2.4; check `upstream/master` before releasing.

## Known issues
<!-- Source: own analysis of the code, added 2026-12-01. -->
- `background.js` calls `insertFromClipboard()` without handling errors. A failure (e.g. clipboard read rejected)
  is an unhandled rejection, and the user gets no feedback.
- README is out of date. It says the shortcut is `Ctrl+Alt+Insert` (manifest: `Ctrl+Shift+I`), that images
  default to PNG (now: keep the clipboard's format), and it describes none of the quality, size limit or file name
  options.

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
