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
After a first install, Thunderbird may not ask anything: open *Add-ons and Themes* and enable the add-on there. The
package is not signed; Thunderbird does not require signatures. Alternatively install the XPI by hand: *Add-ons and
Themes* → gear icon → *Install Add-on From File…*.

## Attach a screenshot (Windows)

1. Press <kbd>PrtSc</kbd> (full desktop, <kbd>Alt+PrtSc</kbd> for active window only)
2. Press <kbd>Ctrl+Shift+I</kbd> in compose message window in Thunderbird (the shortcut can be changed under
   Add-ons and Themes → gear icon → *Manage Extension Shortcuts*)

## License

MIT<br>
Icon composed from icons by [icomoon](https://icomoon.io/) licensed under [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/)
