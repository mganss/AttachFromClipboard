import { getSettings, KEEP_ORIGINAL } from "./settings.mjs";
import { canEncode, normalizeImageType, transcodeImage } from "./images.mjs";
import { buildUniqueName, getExtension, getFileNameSettings } from "./filenames.mjs";

/**
 * Clipboard flavours we know how to turn into an attachment, in decreasing
 * order of preference. The preferred image format configured by the user is
 * moved to the front of this list at runtime.
 */
const TYPES = [
    "image/jpeg",
    "image/jpg",
    "image/webp",
    "image/avif",
    "image/png",
    "image/gif", // not supported by canvas encoders, converting yields a still image
    "text/html",
    "text/unicode",
    "text/plain"
];

function isImage(type) {
    return type.startsWith("image/");
}

/**
 * The flavours this platform can read, most preferred first.
 *
 * @param {string} imageFormat - Configured target format or KEEP_ORIGINAL.
 * @returns {string[]}
 */
function getSupportedTypes(imageFormat) {
    // Putting the target format first means we do not have to re-encode at all
    // if the clipboard already offers the image in the desired format.
    let ordered = imageFormat == KEEP_ORIGINAL
        ? TYPES
        : [imageFormat, ...TYPES.filter(type => type != imageFormat)];

    return ordered.filter(type => {
        try {
            return ClipboardItem.supports(type);
        } catch (e) {
            return false;
        }
    });
}

/**
 * Picks the flavour to use for a clipboard item.
 *
 * @param {string[]} available - Flavours offered by the clipboard item.
 * @param {string[]} preference - Flavours we support, most preferred first.
 * @returns {string} the flavour to read.
 */
function getPreferredSupportedType(available, preference) {
    return preference.find(type => available.includes(type)) ?? available[0];
}

/**
 * Reads the clipboard, asking for unsanitized content where the platform
 * supports it. Older/newer platforms that reject the options object still get
 * a plain read.
 */
async function readClipboard(supportedTypes) {
    try {
        return await navigator.clipboard.read({ unsanitized: supportedTypes });
    } catch (e) {
        if (e?.name == "TypeError" || e?.name == "NotSupportedError") {
            return await navigator.clipboard.read();
        }
        throw e;
    }
}

/** Settles when the last queued paste has finished; never rejects. */
let pasteQueue = Promise.resolve();

/**
 * Creates attachments in the given compose tab from the current clipboard
 * content. Pastes run one after another, so each one sees the attachments
 * (and names) the previous one added.
 *
 * @param {object} tab - The compose tab.
 * @returns {Promise<number>} the number of attachments created.
 */
export function insertFromClipboard(tab) {
    let current = pasteQueue.then(() => pasteIntoTab(tab));
    // A failed paste must not block the next one; its caller handles the error.
    pasteQueue = current.catch(() => { });
    return current;
}

async function pasteIntoTab(tab) {
    if (tab.type != "messageCompose") {
        return 0;
    }

    let settings = await getSettings();
    let supportedTypes = getSupportedTypes(settings.imageFormat);

    let clipboardItems = await readClipboard(supportedTypes);
    if (clipboardItems.length == 0) {
        return 0;
    }

    // Names of the attachments already in the message, so a generated name
    // never collides with one that is still in use.
    let existingAttachments = await browser.compose.listAttachments(tab.id);
    let takenNames = new Set(
        existingAttachments.map(a => a.name).filter(Boolean).map(name => name.toLowerCase())
    );
    let { prefix, scheme } = await getFileNameSettings();
    // One point in time for the whole batch keeps a multi item paste together.
    let date = new Date();
    let created = 0;

    for (let clipboardItem of clipboardItems) {
        let sourceType = getPreferredSupportedType(clipboardItem.types, supportedTypes);
        if (!sourceType) {
            continue;
        }

        let blob = await clipboardItem.getType(sourceType);
        if (blob.size == 0) {
            continue; // Skip empty items instead of aborting the whole batch.
        }

        let type = sourceType;
        if (isImage(sourceType)) {
            let converted = await convertIfNeeded(blob, sourceType, settings);
            blob = converted.blob;
            type = converted.type;
        }

        // Named only once the final type is known, so the name always matches
        // the content and is only handed out after the conversion succeeded.
        let name = buildUniqueName({
            prefix,
            scheme,
            extension: getExtension(type),
            takenNames,
            date
        });
        await browser.compose.addAttachment(tab.id, {
            file: new File([blob], name, { type })
        });
        created++;
    }

    return created;
}

/**
 * Applies the configured target format and size limit to an image blob.
 * Returns the untouched blob if no conversion is necessary or possible.
 */
async function convertIfNeeded(blob, sourceType, settings) {
    let normalizedSource = normalizeImageType(sourceType);
    // Converting a GIF keeps only its first frame, so GIFs stay as they are
    // unless the user asked for them to be converted too.
    if (normalizedSource == "image/gif" && !settings.convertGifs) {
        return { blob, type: normalizedSource };
    }
    let targetType = settings.imageFormat == KEEP_ORIGINAL
        ? normalizedSource
        : normalizeImageType(settings.imageFormat);

    let needsFormatChange = targetType != normalizedSource;
    let needsScaling = settings.maxDimension > 0;

    // Fast path that skips decoding. Whether an image already fits the size
    // limit is only known after decoding, so transcodeImage() checks that.
    if (!needsFormatChange && !needsScaling) {
        return { blob, type: normalizedSource };
    }

    // Keeping the original is better than silently attaching a PNG that claims
    // to be something else, which is what Gecko would hand us back.
    if (!canEncode(targetType)) {
        console.warn(`Attach from Clipboard: cannot encode ${targetType}, keeping ${normalizedSource}`);
        if (!needsScaling || !canEncode(normalizedSource)) {
            return { blob, type: normalizedSource };
        }
        targetType = normalizedSource;
    }

    try {
        let converted = await transcodeImage(blob, {
            sourceType: normalizedSource,
            type: targetType,
            quality: settings.imageQuality,
            maxDimension: settings.maxDimension
        });
        return { blob: converted, type: targetType };
    } catch (e) {
        console.warn("Attach from Clipboard: conversion failed, attaching the original", e);
        return { blob, type: normalizedSource };
    }
}
