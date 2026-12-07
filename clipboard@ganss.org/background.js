import * as clipboard from "./clipboard.mjs"

const MENU_ID = "attach-from-clipboard";

// The first version whose entry points are the compose window's context menus (message text and
// attachments) instead of entries injected into File > Attach and the Attach button.
const CONTEXT_MENU_VERSION = "2.5";

browser.menus.create({
    id: MENU_ID,
    title: browser.i18n.getMessage("contextMenuLabel"),
    contexts: ["compose_body", "compose_attachments"],
    // No icons: Thunderbird shows the manifest icon on an add-on's top-level context menu entry
    // and ignores these. The manifest icon (icon-themed.svg) turns light in dark menus.
});

/**
 * Attaches the clipboard content to the tab and tells the user if that fails,
 * instead of leaving an unhandled rejection in the background page.
 */
async function attachFromClipboard(tab) {
    try {
        await clipboard.insertFromClipboard(tab);
    } catch (e) {
        console.error("Attach from Clipboard: attaching failed", e);
        let message = browser.i18n.getMessage("errorMessage");
        await browser.notifications.create({
            type: "basic",
            title: browser.i18n.getMessage("errorTitle"),
            message: e?.message ? `${message}: ${e.message}` : message,
            iconUrl: "assets/icon-themed.svg"
        });
    }
}

/** Compares dotted version strings numerically: negative if a < b, 0 if equal, positive if a > b. */
function compareVersions(a, b) {
    let [x, y] = [a, b].map(v => v.split(".").map(part => parseInt(part, 10) || 0));
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
        let diff = (x[i] ?? 0) - (y[i] ?? 0);
        if (diff) {
            return diff;
        }
    }
    return 0;
}

// Users updating from a version with the old menu entries would look for them in vain.
browser.runtime.onInstalled.addListener(async ({ reason, previousVersion }) => {
    if (reason == "update" && previousVersion && compareVersions(previousVersion, CONTEXT_MENU_VERSION) < 0) {
        await browser.notifications.create({
            type: "basic",
            title: browser.i18n.getMessage("errorTitle"),
            message: browser.i18n.getMessage("menusMovedMessage"),
            iconUrl: "assets/icon-themed.svg"
        });
    }
});

browser.menus.onClicked.addListener((info, tab) => {
    if (info.menuItemId == MENU_ID) {
        attachFromClipboard(tab);
    }
});

browser.composeAction.onClicked.addListener(tab => {
    attachFromClipboard(tab);
});

browser.commands.onCommand.addListener((name, tab) => {
    if (name == "insert_from_clipboard") {
        attachFromClipboard(tab);
    }
});
