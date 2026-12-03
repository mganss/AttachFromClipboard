// End-to-end test: the add-on runs in a real Thunderbird, adds its menu entries to the compose
// window, and pasting from the clipboard attaches a file to the message: text, HTML and images,
// through each entry point, with unique names, and with the image format, size limit and file
// name settings applied. It does not cover the quality setting, the migration of old settings or
// the options page. See README § Tests.

import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import os from "node:os";
import { buildXpi } from "../../scripts/lib/xpi.js";
import { startThunderbird } from "../lib/thunderbird.js";

const MENU_ENTRIES = [
  "menu_AttachPopup_clipboard", // File > Attach
  "button-attachPopup_clipboard", // Attach toolbar button
  "msgComposeAttachmentListContext_clipboard", // attachment pane context menu
];
const TEXT = "Hello from the clipboard";
const TEXT_ATTACHMENT = { added: 1, name: "clipboard-1.txt", contentType: "text/plain", size: TEXT.length };
const HTML = "<p>Hello <b>from</b> the clipboard</p>";
// A 2x2 pixel PNG.
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";

// Helpers for the functions run in Thunderbird below; sent along as source with every run().

async function waitFor(check, what, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = check();
    if (value) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for ${what}`);
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

function composeWindow() {
  const win = Services.wm.getMostRecentWindow("msgcompose");
  return win?.document.readyState == "complete" ? win : null;
}

function copyText(text) {
  Cc["@mozilla.org/widget/clipboardhelper;1"].getService(Ci.nsIClipboardHelper).copyString(text);
}

function attachViaMenu(win) {
  win.document.getElementById("menu_AttachPopup_clipboard").doCommand();
}

/**
 * Presses Ctrl+Alt+Insert in the compose window as a real (trusted) key press. Control, not Cmd:
 * the tests run on Linux (xvfb-run), where the manifest's "Ctrl" (accel) is Control.
 */
function pressCtrlAltInsert(win) {
  win.focus();
  const processor = Cc["@mozilla.org/text-input-processor;1"].createInstance(Ci.nsITextInputProcessor);
  if (!processor.beginInputTransactionForTests(win)) {
    throw new Error("Cannot send key presses to the compose window");
  }
  const keys = [
    { key: "Control", code: "ControlLeft", keyCode: 17 },
    { key: "Alt", code: "AltLeft", keyCode: 18 },
    { key: "Insert", code: "Insert", keyCode: 45 },
  ].map(init => new win.KeyboardEvent("", init));
  keys.forEach(key => processor.keydown(key));
  keys.reverse().forEach(key => processor.keyup(key));
}

function fromBase64(base64) {
  return Uint8Array.from(atob(base64), c => c.charCodeAt(0));
}

/** Puts the PNG `bytes` on the clipboard as an image, as a screenshot tool does. */
function copyImage(bytes) {
  const image = Cc["@mozilla.org/image/tools;1"].getService(Ci.imgITools).decodeImageFromArrayBuffer(bytes.buffer, "image/png");
  const transferable = Cc["@mozilla.org/widget/transferable;1"].createInstance(Ci.nsITransferable);
  transferable.init(null);
  transferable.addDataFlavor("application/x-moz-nativeimage");
  transferable.setTransferData("application/x-moz-nativeimage", image);
  Services.clipboard.setData(transferable, null, Ci.nsIClipboard.kGlobalClipboard);
}

/** Puts `html` on the clipboard with `text` as its plain text flavour, as a browser does. */
function copyHtml(html, text) {
  const transferable = Cc["@mozilla.org/widget/transferable;1"].createInstance(Ci.nsITransferable);
  transferable.init(null);
  for (const [flavor, data] of [["text/html", html], ["text/plain", text]]) {
    const string = Cc["@mozilla.org/supports-string;1"].createInstance(Ci.nsISupportsString);
    string.data = data;
    transferable.addDataFlavor(flavor);
    transferable.setTransferData(flavor, string);
  }
  Services.clipboard.setData(transferable, null, Ci.nsIClipboard.kGlobalClipboard);
}

function newCanvas(width, height) {
  const canvas = composeWindow().document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/**
 * A `width` x `height` PNG whose left half is transparent and whose right half is red, so a
 * conversion can be checked for size, transparency and colour.
 */
async function makePng(width, height) {
  const canvas = newCanvas(width, height);
  const context = canvas.getContext("2d");
  context.fillStyle = "rgb(255, 0, 0)";
  context.fillRect(width / 2, 0, width / 2, height);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
  return new Uint8Array(await blob.arrayBuffer());
}

/** The content of the message's last attachment. */
async function readLastAttachment() {
  const { url } = composeWindow().gAttachmentBucket.itemChildren.at(-1).attachment;
  return IOUtils.read(Services.io.newURI(url).QueryInterface(Ci.nsIFileURL).file.path);
}

/**
 * Decodes the message's last attachment as an image: its first bytes (the format's signature),
 * its size and the colour [r, g, b, a] in the middle of its left and of its right half.
 */
async function readLastImage() {
  const win = composeWindow();
  const bytes = await readLastAttachment();
  const bitmap = await win.createImageBitmap(new win.Blob([bytes]));
  const { width, height } = bitmap;
  const context = newCanvas(width, height).getContext("2d");
  context.drawImage(bitmap, 0, 0);
  const pixel = x => [...context.getImageData(Math.floor(x), Math.floor(height / 2), 1, 1).data];
  return {
    signature: String.fromCharCode(...bytes.slice(0, 12)),
    width,
    height,
    left: pixel(width / 4),
    right: pixel((3 * width) / 4),
  };
}

/**
 * Replaces the add-on's settings in browser.storage.local with `items`. Written to the storage's
 * database directly: the add-on runs in its own process, so its pages are out of reach here.
 */
async function setSettings(id, items) {
  const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
  const { ExtensionStorageIDB } = ChromeUtils.importESModule("resource://gre/modules/ExtensionStorageIDB.sys.mjs");
  const extension = ExtensionParent.GlobalManager.getExtension(id);
  const db = await ExtensionStorageIDB.open(ExtensionStorageIDB.getStoragePrincipal(extension));
  try {
    await db.clear();
    await db.set(items);
  } finally {
    db.close();
  }
}

/** Waits until the message has exactly `count` attachments, each with its size filled in. */
async function waitForAttachments(count) {
  const bucket = composeWindow().gAttachmentBucket;
  // Thunderbird may fill in the size after adding the item.
  await waitFor(
    () => bucket.itemCount == count && bucket.itemChildren.every(item => item.attachment.size > 0),
    `${count} attachments`
  );
  return bucket;
}

/** Waits until the message has `count` attachments and returns their names, in list order. */
async function attachmentNames(count) {
  const bucket = await waitForAttachments(count);
  return bucket.itemChildren.map(item => item.attachment.name);
}

/** Attaches the clipboard content with `attach(win)` (default: File > Attach > From clipboard) and describes the new attachment. */
async function pasteFromClipboard(attach = attachViaMenu) {
  const before = composeWindow().gAttachmentBucket.itemCount;
  attach(composeWindow());
  const bucket = await waitForAttachments(before + 1);
  const { name, contentType, size } = bucket.itemChildren.at(-1).attachment;
  return { added: bucket.itemCount - before, name, contentType, size };
}

let thunderbird;
let addonId;

before(async () => {
  // Into the temp folder: the release package in dist/ stays as `npm run build` made it.
  const { file, id } = await buildXpi({ dir: os.tmpdir() });
  addonId = id;
  thunderbird = await startThunderbird({ xpi: file, id });
  thunderbird.marionette.prelude = [
    waitFor,
    composeWindow,
    copyText,
    attachViaMenu,
    pressCtrlAltInsert,
    fromBase64,
    copyImage,
    copyHtml,
    newCanvas,
    makePng,
    readLastAttachment,
    readLastImage,
    setSettings,
    waitForAttachments,
    attachmentNames,
    pasteFromClipboard,
  ].map(String).join("\n");
  // A compose window to paste into; it needs an identity, and the fresh profile has no account.
  await thunderbird.marionette.run(async () => {
    const { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
    const account = MailServices.accounts.createAccount();
    account.incomingServer = MailServices.accounts.createIncomingServer("test", "example.invalid", "none");
    const identity = MailServices.accounts.createIdentity();
    identity.email = "test@example.invalid";
    account.addIdentity(identity);
    const params = Cc["@mozilla.org/messengercompose/composeparams;1"].createInstance(Ci.nsIMsgComposeParams);
    params.composeFields = Cc["@mozilla.org/messengercompose/composefields;1"].createInstance(Ci.nsIMsgCompFields);
    params.identity = identity;
    MailServices.compose.OpenComposeWindowWithParams(null, params);
    await waitFor(composeWindow, "the compose window");
  });
});

/** Copies `text` and pastes it with File > Attach, or with the menu entry with the ID `entry`. */
function pasteText(text = TEXT, entry = null) {
  return thunderbird.marionette.run(async (text, entry) => {
    copyText(text);
    return pasteFromClipboard(entry ? win => win.document.getElementById(entry).doCommand() : undefined);
  }, text, entry);
}

/** Replaces the add-on's settings with `items` (none: the defaults). */
function useSettings(items = {}) {
  return thunderbird.marionette.run((id, items) => setSettings(id, items), addonId, items);
}

// Each test starts with an empty attachment list and the default settings, so tests do not depend on each other.
beforeEach(async () => {
  await thunderbird.marionette.run(async () => {
    composeWindow().RemoveAllAttachments();
    await waitForAttachments(0);
  });
  await useSettings();
});

after(async () => {
  // Close the message without the "save changes?" prompt, which would hold up quitting Thunderbird.
  await thunderbird?.marionette
    .run(() => {
      const win = composeWindow();
      if (win) {
        win.gContentChanged = false;
        win.close();
      }
    })
    .catch(() => {});
  await thunderbird?.stop();
});

test("the add-on is enabled and adds its entries to the compose window's menus", async () => {
  const result = await thunderbird.marionette.run(async (id, entries) => {
    const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
    const addon = await AddonManager.getAddonByID(id);
    const doc = composeWindow().document;
    // The background script injects the entries when the window opens. On a timeout, report what is there.
    await waitFor(() => entries.every(e => doc.getElementById(e)), "the menu entries").catch(() => {});
    return {
      isActive: addon.isActive,
      appDisabled: addon.appDisabled,
      entries: entries.filter(e => doc.getElementById(e)),
    };
  }, addonId, MENU_ENTRIES);
  assert.equal(result.appDisabled, false, "Thunderbird disabled the add-on (version range?)");
  assert.equal(result.isActive, true);
  assert.deepEqual(result.entries, MENU_ENTRIES);
});

test("pasting text attaches it as a text file", async () => {
  assert.deepEqual(await pasteText(), TEXT_ATTACHMENT);
});

test("pasting an image attaches it as a PNG file", async () => {
  const { size, ...attachment } = await thunderbird.marionette.run(async base64 => {
    copyImage(fromBase64(base64));
    return pasteFromClipboard();
  }, PNG_BASE64);
  assert.deepEqual(attachment, { added: 1, name: "clipboard-1.png", contentType: "image/png" });
  assert.ok(size > 0);
});

test("the keyboard shortcut Ctrl+Alt+Insert attaches the clipboard", async () => {
  // Checked first, so that a wrong binding fails with a clear message instead of a timeout below.
  const bindings = await thunderbird.marionette.run(id => {
    const { ExtensionCommon } = ChromeUtils.importESModule("resource://gre/modules/ExtensionCommon.sys.mjs");
    // Thunderbird puts an add-on's command shortcuts into a keyset named after its widget ID.
    const keyset = composeWindow().document.getElementById(`ext-keyset-id-${ExtensionCommon.makeWidgetId(id)}`);
    // A letter key is in "key", a special key like Insert in "keycode".
    return [...(keyset?.children ?? [])].map(
      key => `${key.getAttribute("modifiers")}+${key.getAttribute("key") ?? key.getAttribute("keycode")}`
    );
  }, addonId);
  assert.ok(bindings.includes("accel,alt+VK_INSERT"), `shortcuts bound: ${JSON.stringify(bindings)}`);

  const attachment = await thunderbird.marionette.run(async text => {
    copyText(text);
    return pasteFromClipboard(pressCtrlAltInsert);
  }, TEXT);
  assert.deepEqual(attachment, TEXT_ATTACHMENT);
});

// File > Attach is used by the other tests.
for (const entry of MENU_ENTRIES.slice(1)) {
  test(`pasting from the menu entry ${entry} attaches the clipboard`, async () => {
    assert.deepEqual(await pasteText(TEXT, entry), TEXT_ATTACHMENT);
  });
}

test("pasting HTML attaches it as an HTML file", async () => {
  const { size, content, ...attachment } = await thunderbird.marionette.run(async (html, text) => {
    copyHtml(html, text);
    const attachment = await pasteFromClipboard();
    return { ...attachment, content: new TextDecoder().decode(await readLastAttachment()) };
  }, HTML, TEXT);
  assert.deepEqual(attachment, { added: 1, name: "clipboard-1.html", contentType: "text/html" });
  assert.ok(content.includes(HTML), `content: ${content}`);
});

test("names stay unique in a message, with a counter per file type", async () => {
  const names = await thunderbird.marionette.run(async base64 => {
    copyText("one");
    await pasteFromClipboard();
    copyText("two");
    await pasteFromClipboard();
    // Removing clipboard-1.txt frees its name; clipboard-2.txt is still in use.
    const win = composeWindow();
    await win.RemoveAttachments([win.gAttachmentBucket.itemChildren[0]]);
    await waitForAttachments(1);
    copyText("three");
    await pasteFromClipboard();
    copyImage(fromBase64(base64));
    await pasteFromClipboard();
    return attachmentNames(3);
  }, PNG_BASE64);
  assert.deepEqual(names, ["clipboard-2.txt", "clipboard-1.txt", "clipboard-1.png"]);
});

test("two pastes in quick succession both attach, with different names", async () => {
  const names = await thunderbird.marionette.run(async text => {
    copyText(text);
    const win = composeWindow();
    // The second starts before the first has finished; the add-on queues them.
    attachViaMenu(win);
    attachViaMenu(win);
    return attachmentNames(2);
  }, TEXT);
  assert.deepEqual(names, ["clipboard-1.txt", "clipboard-2.txt"]);
});

/** Pastes a 64x32 PNG (left half transparent, right half red) and decodes the attachment. */
function pasteTestImage() {
  return thunderbird.marionette.run(async () => {
    copyImage(await makePng(64, 32));
    const { name, contentType } = await pasteFromClipboard();
    return { name, contentType, ...(await readLastImage()) };
  });
}

test("with the image format set to JPEG, an image is converted, with a white background", async () => {
  await useSettings({ imageFormat: "image/jpeg" });
  const image = await pasteTestImage();
  assert.equal(image.name, "clipboard-1.jpg");
  assert.equal(image.contentType, "image/jpeg");
  assert.ok(image.signature.startsWith("\xff\xd8\xff"), "JPEG signature");
  assert.deepEqual([image.width, image.height], [64, 32]);
  // Lossy: near, not exactly, white and red.
  assert.ok(image.left.slice(0, 3).every(c => c >= 235), `transparent half is white: ${image.left}`);
  const [r, g, b] = image.right;
  assert.ok(r >= 220 && g <= 40 && b <= 40, `red half is red: ${image.right}`);
});

test("with the image format set to WebP, an image is converted", async () => {
  await useSettings({ imageFormat: "image/webp" });
  const image = await pasteTestImage();
  assert.equal(image.name, "clipboard-1.webp");
  assert.equal(image.contentType, "image/webp");
  assert.ok(image.signature.startsWith("RIFF") && image.signature.endsWith("WEBP"), "WebP signature");
  assert.deepEqual([image.width, image.height], [64, 32]);
});

test("with the image format set to JPEG and a size limit, an image is converted and scaled down", async () => {
  await useSettings({ imageFormat: "image/jpeg", maxDimension: 16 });
  const image = await pasteTestImage();
  assert.equal(image.name, "clipboard-1.jpg");
  assert.ok(image.signature.startsWith("\xff\xd8\xff"), "JPEG signature");
  assert.deepEqual([image.width, image.height], [16, 8]);
});

test("with a size limit, an image is scaled down to it and keeps its format", async () => {
  await useSettings({ maxDimension: 16 });
  const image = await pasteTestImage();
  assert.equal(image.name, "clipboard-1.png");
  assert.equal(image.contentType, "image/png");
  assert.ok(image.signature.startsWith("\x89PNG"), "PNG signature");
  assert.deepEqual([image.width, image.height], [16, 8]);
});

test("a custom file name prefix replaces 'clipboard'", async () => {
  await useSettings({ filename_prefix: "screenshot" });
  assert.deepEqual(await pasteText(), { ...TEXT_ATTACHMENT, name: "screenshot-1.txt" });
});

test("with date and time numbering, the name carries the time of the paste", async () => {
  await useSettings({ filename_prefix: "screenshot", filename_scheme: "timestamp" });
  // Local time, as Thunderbird runs on this machine; such stamps sort like the times they stand for.
  const pad = (...parts) => parts.map(part => String(part).padStart(2, "0")).join("");
  const format = date =>
    pad(date.getFullYear(), date.getMonth() + 1, date.getDate()) +
    "-" +
    pad(date.getHours(), date.getMinutes(), date.getSeconds());
  const start = format(new Date());
  const { name } = await pasteText();
  const end = format(new Date());
  const stamp = name.match(/^screenshot-(\d{8}-\d{6})\.txt$/)?.[1];
  assert.ok(stamp, `name: ${name}`);
  assert.ok(start <= stamp && stamp <= end, `${stamp} is between ${start} and ${end}`);
});
