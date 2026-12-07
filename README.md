# Attach from clipboard in Thunderbird

Allows you to create file attachments directly from the system clipboard, making
it easy to attach screenshots without a detour into a graphics program. Works for HTML and plain text messages.

The following media types are supported:

* Images (png, jpg, gif, webp, avif): kept in the clipboard's format by default; a target format, quality and
  size limit can be set in the [options](#options)
* HTML (e.g. by copying from a browser)
* Text
* URLs

The extension can be accessed through the following paths in the compose window:

* *Clipboard* button in the toolbar (it can be moved or removed like other toolbar buttons: right-click the
  toolbar → Customize…)
* Context menu of the message text → Attach from clipboard
* Context menu of an attachment → Attach from clipboard
* Keyboard shortcut <kbd>Ctrl+Alt+Insert</kbd>

Up to version 2.4 the add-on added entries to File → Attach and the Attach button's menu instead. Thunderbird's
standard add-on APIs cannot do that, so version 2.5 uses the toolbar button and the context menus; after updating,
a notification points this out once.

If attaching from the clipboard fails, a notification says so, with the reason.

## Options

### Images

* **Attach images as:** keep the clipboard's format (default), or convert to JPEG, WebP, AVIF or PNG. Only formats
  your Thunderbird can encode are offered; a note lists the others (e.g. AVIF on Thunderbird 153).
* **Quality:** encoder quality for JPEG, WebP and AVIF (default 82 %).
* **Scale down to at most:** limits the longest edge of the image in pixels (0 = original size).
* **Convert GIF images too:** off by default, so GIFs stay GIFs and keep their animation. When on, GIFs are
  converted like other images (only their first frame).
* Transparent areas become white in JPEG.
* The "Preferred image format" setting of version 2.3 and earlier is taken over automatically.

### File names

* **File name prefix:** defaults to `document`.
* **Numbering:** consecutive numbers (`document-1.png`) or date and time (`document-20260827-143045.png`). The
  options page shows an example.
* Names are always unique within a message. The counter is per file type, so an image and a text snippet can both
  be `-1`.

## Compatibility

Runs on Thunderbird 128 ESR up to Thunderbird 161. Since version 2.5 the add-on uses only standard WebExtension
APIs, no Experiment APIs, so Thunderbird builds that disable add-ons with "legacy APIs"
([#32](https://github.com/mganss/AttachFromClipboard/issues/32)) run it too.

## Installation

In Thunderbird, go to Tools → Add-ons → Extensions and search for "Clipboard" in the search box in the upper right-hand corner. In the result list, click Install on the right side.

You can also download the add-on from its [detail page at Mozilla](https://addons.mozilla.org/thunderbird/addon/attach-from-clipboard/) and then install using the [instructions here](http://kb.mozillazine.org/Extensions_(Thunderbird)).

### Local installation from source

Needs Node.js (no npm dependencies):

```sh
npm run build                  # dist/attach-from-clipboard-<version>.xpi
npm run install-xpi            # list your Thunderbird profiles
npm run install-xpi -- default # build and install into that profile (Thunderbird must be closed)
```

`install-xpi` copies the package to `<profile>/extensions/clipboard@ganss.org.xpi`, replacing an installed version.
It finds profiles in the usual places, including the Ubuntu snap's `~/snap/thunderbird/current/.config/thunderbird`.
After a first install, Thunderbird may not ask anything: open *Add-ons and Themes* and enable the add-on there. The
package is not signed; Thunderbird does not require signatures. Alternatively install the XPI by hand: *Add-ons and
Themes* → gear icon → *Install Add-on From File…*.

### Tests

An end-to-end test starts Thunderbird with a fresh profile, installs the built add-on and pastes text, HTML and
images from the clipboard into a new message, through the toolbar button, both context menus and the shortcut,
and checks that the icons are light in dark menus and toolbars. It checks the attachments'
names and types, and that the image format, size limit and file name settings apply. It does not test the quality
setting, AVIF, GIF handling, the takeover of the old "Preferred image format" setting or the options page. It needs Node.js,
`xvfb-run` (package `xvfb`; Thunderbird runs on a virtual display, so your own display and clipboard stay
untouched) and a Thunderbird from [Mozilla's archive](https://archive.mozilla.org/pub/thunderbird/releases/)
(the Ubuntu snap cannot use the test's temporary profile):

```sh
THUNDERBIRD_BIN=/path/to/thunderbird/thunderbird npm test   # TB_LOG=1 shows Thunderbird's output
```

The GitHub Actions workflow `.github/workflows/test.yml` runs this test on every push and pull request that
changes more than Markdown files, in each Thunderbird version listed in its matrix.

The test also saves screenshots to `test-output/screenshots/<Thunderbird version>/` (or `$SCREENSHOT_DIR`): the
attachment pane after pasting text, HTML and two images, the options page, and the compose window of each failed
test (`failed-<test name>.png`). The workflow keeps them for 30 days as the artifact `screenshots-<version>` of
each run, also when tests fail.

### Releases

The GitHub Actions workflow `.github/workflows/release.yml` (*Build*) builds the XPI on every push and pull request
and keeps it as a workflow artifact. To release, bump `version` in `clipboard@ganss.org/manifest.json`, push, then
run *Build* by hand (Actions → Build → Run workflow): it tags the commit `v<version>` and creates a draft release
with the XPI attached, to review and publish on GitHub.

## Attach a screenshot (Windows)

1. Press <kbd>PrtSc</kbd> (full desktop, <kbd>Alt+PrtSc</kbd> for active window only)
2. Press <kbd>Ctrl+Alt+Insert</kbd> in compose message window in Thunderbird (the shortcut can be changed under
   Add-ons and Themes → gear icon → *Manage Extension Shortcuts*)

## License

MIT<br>
Icon composed from icons by [icomoon](https://icomoon.io/) licensed under [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/)
