// Minimal end-to-end test: the add-on runs in a real Thunderbird, adds its menu entries to the
// compose window, and pasting from the clipboard attaches a file to the message.
// It does not cover the settings (formats, quality, size limit, file names). See README § Tests.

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

/** Attaches the clipboard content via File > Attach > From clipboard and describes the new attachment. */
async function pasteFromClipboard() {
  const win = composeWindow();
  const bucket = win.gAttachmentBucket;
  const before = bucket.itemCount;
  win.document.getElementById("menu_AttachPopup_clipboard").doCommand();
  // Thunderbird may fill in the size after adding the item.
  await waitFor(() => bucket.itemCount > before && bucket.itemChildren.at(-1).attachment.size > 0, "a new attachment");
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
  thunderbird.marionette.prelude = [waitFor, composeWindow, pasteFromClipboard].map(String).join("\n");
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

// Each test starts with an empty attachment list, so tests do not depend on each other.
beforeEach(async () => {
  await thunderbird.marionette.run(() => composeWindow().RemoveAllAttachments());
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
  const attachment = await thunderbird.marionette.run(async text => {
    Cc["@mozilla.org/widget/clipboardhelper;1"].getService(Ci.nsIClipboardHelper).copyString(text);
    return pasteFromClipboard();
  }, TEXT);
  assert.deepEqual(attachment, { added: 1, name: "clipboard-1.txt", contentType: "text/plain", size: TEXT.length });
});

test("pasting an image attaches it as a PNG file", async () => {
  const { size, ...attachment } = await thunderbird.marionette.run(async base64 => {
    const png = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    const image = Cc["@mozilla.org/image/tools;1"].getService(Ci.imgITools).decodeImageFromArrayBuffer(png.buffer, "image/png");
    const transferable = Cc["@mozilla.org/widget/transferable;1"].createInstance(Ci.nsITransferable);
    transferable.init(null);
    transferable.addDataFlavor("application/x-moz-nativeimage");
    transferable.setTransferData("application/x-moz-nativeimage", image);
    Services.clipboard.setData(transferable, null, Ci.nsIClipboard.kGlobalClipboard);
    return pasteFromClipboard();
  }, PNG_BASE64);
  assert.deepEqual(attachment, { added: 1, name: "clipboard-1.png", contentType: "image/png" });
  assert.ok(size > 0);
});
