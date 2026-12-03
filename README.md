# Attach from clipboard in Thunderbird

Allows you to create file attachments directly from the system clipboard, making
it easy to attach screenshots without a detour into a graphics program. Works for HTML and plain text messages.

The following media types are supported:

* Images (png, jpg, gif, webp, avif): kept in the clipboard's format by default; a target format, quality and
  size limit can be set in the options (see [Changes in this fork](#changes-in-this-fork))
* HTML (e.g. by copying from a browser)
* Text
* URLs

The extension can be accessed through the following paths:

* File → Attach → From clipboard
* Attach toolbar button menu → From clipboard
* Context menu of attachments panel → Attach from clipboard
* Keyboard shortcut <kbd>Ctrl+Alt+Insert</kbd> in the compose window

## Changes in this fork

This fork ([nuest/AttachFromClipboard](https://github.com/nuest/AttachFromClipboard)) adds the following features
to the upstream add-on [mganss/AttachFromClipboard](https://github.com/mganss/AttachFromClipboard). They come from
pull requests that are still open upstream.

### Image format, quality and size ([upstream PR #34](https://github.com/mganss/AttachFromClipboard/pull/34))

The options have a new "Images" section:

* **Attach images as:** keep the clipboard's format (default), or convert to JPEG, WebP, AVIF or PNG. Only formats
  your Thunderbird can actually encode are offered; a note lists the others (e.g. AVIF on Thunderbird 153).
  Previously, picking a format Thunderbird cannot encode produced a PNG with the wrong file extension.
* **Quality:** encoder quality for JPEG, WebP and AVIF (default 82 %). Previously JPEG was always encoded at 92 %,
  which made screenshots larger than the original PNG.
* **Scale down to at most:** limits the longest edge of the image in pixels (0 = original size).
* Transparent areas become white in JPEG instead of black.
* The previous "Preferred image format" setting is taken over automatically.

### Attachment file names ([upstream PR #35](https://github.com/mganss/AttachFromClipboard/pull/35))

The options have a new "File names" section:

* **File name prefix:** defaults to `clipboard` (previously fixed to `document`). Set it to `document` to keep the
  old names.
* **Numbering:** consecutive numbers (`clipboard-1.png`) or date and time (`clipboard-20260827-143045.png`). The
  options page shows an example.
* Names are always unique within a message. Previously, removing an attachment and pasting again could reuse a name
  that was still in use. The counter is per file type, so an image and a text snippet can both be `-1`.

### Error messages

If attaching from the clipboard fails, a system notification says so, with the reason. This needs the additional
permission "Display notifications to you", which Thunderbird asks for when installing or updating.

### Keyboard shortcut Ctrl+Alt+Insert again (upstream issue [#22](https://github.com/mganss/AttachFromClipboard/issues/22), no PR yet)

The default shortcut is <kbd>Ctrl+Alt+Insert</kbd> again, as upstream chose in January 2025: the earlier
<kbd>Ctrl+Alt+V</kbd> types `@` on Czech and similar keyboard layouts (issue
[#19](https://github.com/mganss/AttachFromClipboard/issues/19)). The WebExtension rewrite in March 2025 changed it
to <kbd>Ctrl+Shift+I</kbd> unintentionally; in the main window, that also opens the Developer Tools. Keyboards
without an Insert key: set your own shortcut (see [Attach a screenshot](#attach-a-screenshot-windows)).

### Thunderbird 128 to 161

Runs on Thunderbird 128 ESR up to Thunderbird 161 (upstream: up to 156). Tested with 128.14.0esr, 153.7.0esr,
159.0, 160.0 and 161.0.

If *Add-ons and Themes* says the add-on "was disabled because it uses legacy APIs", your Thunderbird suppresses
add-ons with Experiment APIs (the menu entries of this add-on are one;
[Bug 2018246](https://bugzilla.mozilla.org/show_bug.cgi?id=2018246), upstream issue
[#32](https://github.com/mganss/AttachFromClipboard/issues/32)). Allow this add-on: Settings → General → Config
Editor…, set `extensions.experiments.allowed` to
`tbpro-add-on@thunderbird.net,owl@beonex.com,clipboard@ganss.org` (the value replaces the default list, so keep its
two entries) and restart Thunderbird.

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
images from the clipboard into a new message, through each menu entry and the shortcut. It checks the attachments'
names and types, and that the image format, size limit and file name settings apply. It does not test the quality
setting, AVIF, the takeover of the old "Preferred image format" setting or the options page. It needs Node.js,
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

## Attach a screenshot (Windows)

1. Press <kbd>PrtSc</kbd> (full desktop, <kbd>Alt+PrtSc</kbd> for active window only)
2. Press <kbd>Ctrl+Alt+Insert</kbd> in compose message window in Thunderbird (the shortcut can be changed under
   Add-ons and Themes → gear icon → *Manage Extension Shortcuts*)

## License

MIT<br>
Icon composed from icons by [icomoon](https://icomoon.io/) licensed under [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/)
