// End-to-end test: the add-on runs in a real Thunderbird, adds its entry to the compose window's
// context menus (message text and attachments), and pasting from the clipboard attaches a file to
// the message: text, HTML and images, through each entry point, with unique names, and with the
// image format, size limit and file name settings applied. The message text's menu is opened the
// way Thunderbird does after a right-click, not with one (see openBodyContextMenu). It does not
// cover the quality setting, the migration of old settings, the notice after an update or the
// options page's behaviour. It saves screenshots of the attachment pane, of the options page and
// of the compose window when a test fails (tests/lib/screenshots.js). See README § Tests.

import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, test } from "node:test";
import os from "node:os";
import { buildXpi } from "../../scripts/lib/xpi.js";
import { saveScreenshot, screenshotFolder } from "../lib/screenshots.js";
import { startThunderbird } from "../lib/thunderbird.js";

// The ID background.js gives its menus entry; Thunderbird's menu item ID ends with it.
const MENU_ID = "attach-from-clipboard";
const MENU_LABEL = "Attach from clipboard"; // en-US, without the access key marker
const TEXT = "Hello from the clipboard";
const TEXT_ATTACHMENT = { added: 1, name: "document-1.txt", contentType: "text/plain", size: TEXT.length };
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

/**
 * Sends a trusted mouse event of `type` with the mouse button `button` (0 left, 2 right) at `x`, `y`
 * (CSS pixels) of the window `win`. Window.synthesizeMouseEvent replaced
 * nsIDOMWindowUtils.sendMouseEvent in newer Thunderbirds; the arguments follow Mozilla's
 * EventUtils.synthesizeMouseAtPoint.
 */
function mouseEvent(win, type, x, y, button) {
  if (typeof win.synthesizeMouseEvent == "function") {
    win.synthesizeMouseEvent(type, x, y, { button, clickCount: 1 }, { isDOMEventSynthesized: true });
  } else {
    win.windowUtils.sendMouseEvent(type, x, y, button, 1, 0);
  }
}

/** Presses and releases the left mouse button over the middle of `element`. */
function leftClick(element) {
  const win = element.ownerDocument.defaultView;
  const rect = element.getBoundingClientRect();
  const [x, y] = [rect.left + rect.width / 2, rect.top + rect.height / 2];
  mouseEvent(win, "mousedown", x, y, 0);
  mouseEvent(win, "mouseup", x, y, 0);
}

/**
 * Opens the context menu of the attachment pane by right-clicking the first attachment.
 */
async function rightClickAttachment(win) {
  const bucket = win.gAttachmentBucket;
  const element = await waitFor(() => bucket.itemChildren[0], "an attachment to right-click");
  bucket.selectItem(element);
  win.focus();
  const rect = element.getBoundingClientRect();
  const [x, y] = [rect.left + rect.width / 2, rect.top + rect.height / 2];
  mouseEvent(win, "mousedown", x, y, 2);
  mouseEvent(win, "contextmenu", x, y, 2);
}

/**
 * Opens the context menu of the message text as Thunderbird does once a right-click in the editor
 * has reached it: opens #msgComposeContext and, on its popupshowing, sends add-ons the menu with
 * the context data of msgComposeContextOnShowing() (MsgComposeCommands.js), onComposeBody among
 * them. A synthesized right-click does not get this far under xvfb: Thunderbird opens the menu
 * through the editor's ContextMenu actor, and the menu closes again before the add-on entries are
 * built. This skips Thunderbird's own right-click handling, not the add-on's menu entry.
 */
function openBodyContextMenu(win) {
  const menu = win.document.getElementById("msgComposeContext");
  const editor = win.GetCurrentEditorElement();
  menu.addEventListener(
    "popupshowing",
    event => {
      if (event.target != menu) {
        return;
      }
      const subject = {
        menu,
        tab: win,
        isContentSelected: false,
        isTextSelected: false,
        onTextInput: false,
        onLink: false,
        onImage: false,
        onEditable: true,
        pageUrl: editor.contentDocument.location.href,
        onComposeBody: true,
      };
      subject.context = subject;
      subject.wrappedJSObject = subject;
      Services.obs.notifyObservers(subject, "on-prepare-contextmenu");
      Services.obs.notifyObservers(subject, "on-build-contextmenu");
    },
    { once: true }
  );
  const rect = editor.getBoundingClientRect();
  menu.openPopupAtScreen(win.mozInnerScreenX + rect.left + 50, win.mozInnerScreenY + rect.top + 20, true);
}

/**
 * Opens the context menu of the message text ("body") or of the first attachment ("attachment").
 * Returns the add-on's entry in the open menu and the menu, or throws if the entry does not show
 * up, naming the menus that are open.
 */
async function openContextMenu(win, where, menuId) {
  if (where == "body") {
    openBodyContextMenu(win);
  } else {
    await rightClickAttachment(win);
  }
  const item = await waitFor(
    () =>
      [...win.document.querySelectorAll(`menuitem[id$="-menuitem-_${menuId}"]`)].find(
        item => item.parentNode.state == "open"
      ),
    `the add-on's entry in the ${where} context menu`
  ).catch(e => {
    const open = [...win.document.querySelectorAll("menupopup")].filter(menu => menu.state != "closed");
    const described = open.map(menu => `${menu.id || "(no id)"} [${[...menu.children].map(c => c.id).join(", ")}]`);
    throw new Error(`${e.message}; open menus: ${described.join("; ") || "none"}`);
  });
  return { item, menu: item.parentNode };
}

/** Closes the open `menu` (a context menu) and waits until it is gone. */
async function closeMenu(menu) {
  if (menu.state != "closed") {
    const hidden = new Promise(resolve => menu.addEventListener("popuphidden", resolve, { once: true }));
    menu.hidePopup();
    await hidden;
  }
}

/** Attaches with the add-on's entry in the context menu of the message text or the first attachment. */
async function attachViaContextMenu(win, where, menuId) {
  const { item, menu } = await openContextMenu(win, where, menuId);
  menu.activateItem(item);
  await closeMenu(menu);
}

/**
 * Draws the add-on's image at `path` 128 pixels large into the compose window, in an element with
 * the colour scheme `scheme` ("light" or "dark"), as a menu of that scheme draws its icons, and
 * returns the [r, g, b] colour of a point on the icon's outline (the clipboard's bottom edge).
 */
async function iconColour(id, path, scheme) {
  const win = composeWindow();
  const img = win.document.createElementNS("http://www.w3.org/1999/xhtml", "img");
  img.style.cssText = `position: fixed; left: 0; top: 0; width: 128px; height: 128px; z-index: 2147483647; color-scheme: ${scheme}`;
  win.document.documentElement.append(img);
  try {
    img.src = extension(id).baseURI.resolve(path);
    await img.decode();
    const canvas = await drawWindow(win);
    return [...canvas.getContext("2d").getImageData(64, 122, 1, 1).data.slice(0, 3)];
  } finally {
    img.remove();
  }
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

/** The add-on's Extension object in Thunderbird. */
function extension(id) {
  const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
  return ExtensionParent.GlobalManager.getExtension(id);
}

/**
 * Replaces the add-on's settings in browser.storage.local with `items`. Written to the storage's
 * database directly: the add-on runs in its own process, so its pages are out of reach here.
 */
async function setSettings(id, items) {
  const { ExtensionStorageIDB } = ChromeUtils.importESModule("resource://gre/modules/ExtensionStorageIDB.sys.mjs");
  const db = await ExtensionStorageIDB.open(ExtensionStorageIDB.getStoragePrincipal(extension(id)));
  try {
    await db.clear();
    await db.set(items);
  } finally {
    db.close();
  }
}

/** Resizes `win` to `width` x `height`, so pictures of different runs compare. */
async function resizeWindow(win, { width, height }) {
  win.resizeTo(width, height);
  await waitFor(() => win.outerWidth == width && win.outerHeight == height, "the window to resize");
}

/**
 * A canvas with `win` as it is drawn. Popups (open menus) are not part of it.
 * Adapted from WebFlock's snapshot() in tests/e2e/helpers.js.
 */
async function drawWindow(win) {
  // Let layout and painting settle: two frames.
  await new Promise(resolve => win.requestAnimationFrame(() => win.requestAnimationFrame(resolve)));
  const bitmap = await win.browsingContext.currentWindowGlobal.drawSnapshot(
    new win.DOMRect(0, 0, win.innerWidth, win.innerHeight),
    1,
    "white"
  );
  const canvas = newCanvas(bitmap.width, bitmap.height);
  canvas.getContext("2d").drawImage(bitmap, 0, 0);
  return canvas;
}

/** A PNG (data: URL) of `win` as it is drawn. */
async function snapshot(win) {
  return (await drawWindow(win)).toDataURL("image/png");
}

/**
 * A snapshot() once the window no longer changes: two pictures in a row have the same pixels. For
 * pages in the add-on's own process, whose state cannot be read from here.
 */
async function stableSnapshot(win) {
  const pixels = canvas => canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
  let previous = await drawWindow(win);
  for (let tries = 0; tries < 20; tries++) {
    await new Promise(resolve => setTimeout(resolve, 250));
    const current = await drawWindow(win);
    const [a, b] = [pixels(previous), pixels(current)];
    if (a.length == b.length && a.every((value, i) => value == b[i])) {
      return current.toDataURL("image/png");
    }
    previous = current;
  }
  throw new Error("The window kept changing");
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

/** Attaches the clipboard content with `attach(win)` (default: the shortcut Ctrl+Alt+Insert) and describes the new attachment. */
async function pasteFromClipboard(attach = pressCtrlAltInsert) {
  const before = composeWindow().gAttachmentBucket.itemCount;
  await attach(composeWindow());
  const bucket = await waitForAttachments(before + 1);
  const { name, contentType, size } = bucket.itemChildren.at(-1).attachment;
  return { added: bucket.itemCount - before, name, contentType, size };
}

// Large enough for the attachment pane and the options page.
const WINDOW_SIZE = { width: 1000, height: 700 };

let thunderbird;
let addonId;
let screenshots;

before(async () => {
  // Into the temp folder: the release package in dist/ stays as `npm run build` made it.
  const { file, id } = await buildXpi({ dir: os.tmpdir() });
  addonId = id;
  thunderbird = await startThunderbird({ xpi: file, id });
  thunderbird.marionette.prelude = [
    waitFor,
    composeWindow,
    copyText,
    pressCtrlAltInsert,
    mouseEvent,
    leftClick,
    rightClickAttachment,
    openBodyContextMenu,
    openContextMenu,
    closeMenu,
    attachViaContextMenu,
    iconColour,
    fromBase64,
    copyImage,
    copyHtml,
    newCanvas,
    makePng,
    readLastAttachment,
    readLastImage,
    extension,
    setSettings,
    resizeWindow,
    drawWindow,
    snapshot,
    stableSnapshot,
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
  await thunderbird.marionette.run(size => resizeWindow(composeWindow(), size), WINDOW_SIZE);
  screenshots = await screenshotFolder(await thunderbird.marionette.run(() => Services.appinfo.version));
});

/** Copies `text` and pastes it with the shortcut. */
function pasteText(text = TEXT) {
  return thunderbird.marionette.run(async text => {
    copyText(text);
    return pasteFromClipboard();
  }, text);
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

// A picture of the compose window when a test fails, to see in CI what went wrong.
afterEach(async t => {
  if (t.passed) {
    return;
  }
  try {
    const picture = await thunderbird.marionette.run(() => snapshot(composeWindow()));
    await saveScreenshot(screenshots, `failed-${t.name}`, picture);
  } catch (e) {
    // The test's own error matters; a missing picture must not hide it.
    t.diagnostic(`No screenshot: ${e.message}`);
  }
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

test("the add-on is enabled and has no Experiment APIs", async () => {
  const result = await thunderbird.marionette.run(async id => {
    const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
    const addon = await AddonManager.getAddonByID(id);
    return {
      isActive: addon.isActive,
      appDisabled: addon.appDisabled,
      experiments: Object.keys(extension(id)?.manifest.experiment_apis ?? {}),
    };
  }, addonId);
  assert.equal(result.appDisabled, false, "Thunderbird disabled the add-on (version range?)");
  assert.equal(result.isActive, true);
  assert.deepEqual(result.experiments, []);
});

for (const where of ["body", "attachment"]) {
  test(`the ${where} context menu has the entry, and it attaches the clipboard`, async () => {
    const label = await thunderbird.marionette.run(async (where, menuId) => {
      if (where == "attachment") {
        // Something to right-click.
        copyText("first");
        await pasteFromClipboard();
      }
      const { item, menu } = await openContextMenu(composeWindow(), where, menuId);
      const label = item.label;
      await closeMenu(menu);
      return label;
    }, where, MENU_ID);
    assert.equal(label, MENU_LABEL);

    const attachment = await thunderbird.marionette.run(async (text, where, menuId) => {
      copyText(text);
      return pasteFromClipboard(win => attachViaContextMenu(win, where, menuId));
    }, TEXT, where, MENU_ID);
    // For the attachment menu, "first" is already document-1.txt.
    const name = where == "attachment" ? "document-2.txt" : TEXT_ATTACHMENT.name;
    assert.deepEqual(attachment, { ...TEXT_ATTACHMENT, name }, `pasted with the ${where} context menu`);
  });
}

test("the add-on icon is light on dark backgrounds and dark on light ones", async () => {
  const colours = await thunderbird.marionette.run(async id => {
    return { dark: await iconColour(id, "assets/icon-themed.svg", "dark"), light: await iconColour(id, "assets/icon-themed.svg", "light") };
  }, addonId);
  assert.ok(colours.dark.every(c => c >= 200), `light outline on a dark background: ${colours.dark}`);
  assert.ok(colours.light.every(c => c <= 60), `dark outline on a light background: ${colours.light}`);
});

test("the menu entry shows the self-adapting add-on icon", async () => {
  const image = await thunderbird.marionette.run(async menuId => {
    // Something to right-click.
    copyText("first");
    await pasteFromClipboard();
    const { item, menu } = await openContextMenu(composeWindow(), "attachment", menuId);
    // Thunderbird puts the manifest icon on an add-on's top-level entry, not the entry's own icons.
    const image = item.querySelector(".menu-icon")?.currentSrc || item.getAttribute("image");
    await closeMenu(menu);
    return image;
  }, MENU_ID);
  assert.match(image, /\/assets\/icon-themed\.svg$/, `menu entry icon: ${image}`);
});

test("the toolbar button attaches the clipboard and has the self-adapting icon", async () => {
  const button = await thunderbird.marionette.run(async text => {
    const win = composeWindow();
    const button = await waitFor(
      () => win.document.querySelector('[id$="-composeAction-toolbarbutton"]'),
      "the add-on's toolbar button"
    );
    copyText(text);
    const attachment = await pasteFromClipboard(() => leftClick(button));
    return {
      toolbar: button.closest("toolbar")?.id,
      label: button.getAttribute("label"),
      // Thunderbird picks one of these by theme; all of them are the same icon.
      icons: ["", "-light", "-dark"].map(theme => button.style.getPropertyValue(`--webextension-toolbar-image${theme}`)),
      attachment,
    };
  }, TEXT);
  assert.equal(button.toolbar, "composeToolbar2");
  assert.equal(button.label, "Clipboard");
  for (const icon of button.icons) {
    assert.match(icon, /\/assets\/icon-themed\.svg/, `toolbar icon: ${icon}`);
  }
  assert.deepEqual(button.attachment, TEXT_ATTACHMENT);
});

test("pasting text attaches it as a text file", async () => {
  assert.deepEqual(await pasteText(), TEXT_ATTACHMENT);
});

test("pasting an image attaches it as a PNG file", async () => {
  const { size, ...attachment } = await thunderbird.marionette.run(async base64 => {
    copyImage(fromBase64(base64));
    return pasteFromClipboard();
  }, PNG_BASE64);
  assert.deepEqual(attachment, { added: 1, name: "document-1.png", contentType: "image/png" });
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

test("pasting HTML attaches it as an HTML file", async () => {
  const { size, content, ...attachment } = await thunderbird.marionette.run(async (html, text) => {
    copyHtml(html, text);
    const attachment = await pasteFromClipboard();
    return { ...attachment, content: new TextDecoder().decode(await readLastAttachment()) };
  }, HTML, TEXT);
  assert.deepEqual(attachment, { added: 1, name: "document-1.html", contentType: "text/html" });
  assert.ok(content.includes(HTML), `content: ${content}`);
});

test("names stay unique in a message, with a counter per file type", async () => {
  const names = await thunderbird.marionette.run(async base64 => {
    copyText("one");
    await pasteFromClipboard();
    copyText("two");
    await pasteFromClipboard();
    // Removing document-1.txt frees its name; document-2.txt is still in use.
    const win = composeWindow();
    await win.RemoveAttachments([win.gAttachmentBucket.itemChildren[0]]);
    await waitForAttachments(1);
    copyText("three");
    await pasteFromClipboard();
    copyImage(fromBase64(base64));
    await pasteFromClipboard();
    return attachmentNames(3);
  }, PNG_BASE64);
  assert.deepEqual(names, ["document-2.txt", "document-1.txt", "document-1.png"]);
});

test("two pastes in quick succession both attach, with different names", async () => {
  const names = await thunderbird.marionette.run(async text => {
    copyText(text);
    const win = composeWindow();
    // The second starts before the first has finished; the add-on queues them.
    pressCtrlAltInsert(win);
    pressCtrlAltInsert(win);
    return attachmentNames(2);
  }, TEXT);
  assert.deepEqual(names, ["document-1.txt", "document-2.txt"]);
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
  assert.equal(image.name, "document-1.jpg");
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
  assert.equal(image.name, "document-1.webp");
  assert.equal(image.contentType, "image/webp");
  assert.ok(image.signature.startsWith("RIFF") && image.signature.endsWith("WEBP"), "WebP signature");
  assert.deepEqual([image.width, image.height], [64, 32]);
});

test("with the image format set to JPEG and a size limit, an image is converted and scaled down", async () => {
  await useSettings({ imageFormat: "image/jpeg", maxDimension: 16 });
  const image = await pasteTestImage();
  assert.equal(image.name, "document-1.jpg");
  assert.ok(image.signature.startsWith("\xff\xd8\xff"), "JPEG signature");
  assert.deepEqual([image.width, image.height], [16, 8]);
});

test("with a size limit, an image is scaled down to it and keeps its format", async () => {
  await useSettings({ maxDimension: 16 });
  const image = await pasteTestImage();
  assert.equal(image.name, "document-1.png");
  assert.equal(image.contentType, "image/png");
  assert.ok(image.signature.startsWith("\x89PNG"), "PNG signature");
  assert.deepEqual([image.width, image.height], [16, 8]);
});

test("a custom file name prefix replaces 'document'", async () => {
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

test("screenshot: the attachment pane after pasting text, HTML, a PNG and a JPEG", async () => {
  await thunderbird.marionette.run(async (text, html) => {
    copyText(text);
    await pasteFromClipboard();
    copyHtml(html, text);
    await pasteFromClipboard();
    copyImage(await makePng(64, 32));
    await pasteFromClipboard();
  }, TEXT, HTML);
  await useSettings({ imageFormat: "image/jpeg" });
  const { names, picture } = await thunderbird.marionette.run(async () => {
    copyImage(await makePng(64, 32));
    await pasteFromClipboard();
    return { names: await attachmentNames(4), picture: await snapshot(composeWindow()) };
  });
  assert.deepEqual(names, ["document-1.txt", "document-1.html", "document-1.png", "document-1.jpg"]);
  await saveScreenshot(screenshots, "attachments", picture);
});

test("screenshot: the options page", async () => {
  const picture = await thunderbird.marionette.run(async (id, size) => {
    const url = extension(id).baseURI.resolve("options/options.html");
    const win = Services.wm.getMostRecentWindow("mail:3pane");
    await resizeWindow(win, size);
    const tabmail = win.document.getElementById("tabmail");
    // In a tab of the main window, as the page is shown when opened from the Add-ons Manager.
    const tab = tabmail.openTab("contentTab", { url });
    try {
      await waitFor(
        () => tab.browser.currentURI?.spec == url && !tab.browser.webProgress?.isLoadingDocument,
        "the options page"
      );
      return await stableSnapshot(win);
    } finally {
      tabmail.closeTab(tab);
    }
  }, addonId, WINDOW_SIZE);
  await saveScreenshot(screenshots, "options", picture);
});
