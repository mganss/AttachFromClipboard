import * as clipboard from "./clipboard.mjs"

// Legacy: Inject menu into all already open compose windows, and into any new
//         compose window being opened.
// Note:   Can be removed once a proper context for the composer's attach menu
//         has been implemented (compose_attachment_area and compose_menu_attach).
let windows = await browser.windows.getAll({ windowTypes: ["messageCompose"] })
for (let window of windows) {
    await browser.AttachMenu.inject(window.id);
}
browser.windows.onCreated.addListener(async window => {
    if (window.type == "messageCompose") {
        await browser.AttachMenu.inject(window.id);
    }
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
            iconUrl: "assets/icon.svg"
        });
    }
}

messenger.commands.onCommand.addListener((name, tab) => {
    if (name == "insert_from_clipboard") {
        attachFromClipboard(tab);
    }
})
messenger.AttachMenu.onClicked.addListener(tab => {
    attachFromClipboard(tab);
});
