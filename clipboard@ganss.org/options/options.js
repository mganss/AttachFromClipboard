import {
  KEEP_ORIGINAL,
  LOSSY_IMAGE_FORMATS,
  TARGET_IMAGE_FORMATS,
  clampMaxDimension,
  clampQuality,
  getSettings
} from "../settings.mjs";
import { canEncode } from "../images.mjs";
import { buildUniqueName, getExtension, getFileNameSettings, sanitizePrefix } from "../filenames.mjs";

const FORMAT_LABELS = {
  "image/jpeg": "JPEG (.jpg)",
  "image/webp": "WebP (.webp)",
  "image/avif": "AVIF / AV1 (.avif)",
  "image/png": "PNG (.png)"
};

const elements = {};
for (let id of [
  "imageFormat", "imageQuality", "imageQualityValue", "qualityRow", "qualityHint",
  "maxDimension", "convertGifs", "unsupportedHint"
]) {
  elements[id] = document.getElementById(id);
}

function localize() {
  for (let element of document.querySelectorAll("[data-l10n-content]")) {
    element.textContent = browser.i18n.getMessage(element.getAttribute("data-l10n-content"));
  }
  for (let element of document.querySelectorAll("[data-l10n-title]")) {
    element.title = browser.i18n.getMessage(element.getAttribute("data-l10n-title"));
  }
  for (let element of document.querySelectorAll("[data-l10n-label]")) {
    element.label = browser.i18n.getMessage(element.getAttribute("data-l10n-label"));
  }
}

/**
 * Fills the format dropdown, leaving out formats this Thunderbird build has no
 * encoder for instead of silently producing a PNG in disguise.
 */
function buildFormatOptions() {
  let unsupported = [];

  let keepOriginal = new Option(browser.i18n.getMessage("keepOriginalFormat"), KEEP_ORIGINAL);
  elements.imageFormat.add(keepOriginal);

  for (let type of TARGET_IMAGE_FORMATS) {
    if (canEncode(type)) {
      elements.imageFormat.add(new Option(FORMAT_LABELS[type] ?? type, type));
    } else {
      unsupported.push(FORMAT_LABELS[type] ?? type);
    }
  }

  if (unsupported.length) {
    elements.unsupportedHint.textContent =
      browser.i18n.getMessage("unsupportedFormats", unsupported.join(", "));
    elements.unsupportedHint.hidden = false;
  }

  return unsupported;
}

function updateQualityVisibility() {
  let lossy = LOSSY_IMAGE_FORMATS.has(elements.imageFormat.value);
  elements.qualityRow.hidden = !lossy;
  elements.qualityHint.hidden = !lossy;
}

function updateQualityLabel() {
  elements.imageQualityValue.textContent = `${elements.imageQuality.value} %`;
}

async function save(values) {
  await browser.storage.local.set(values);
}

let settings = await getSettings();
localize();
buildFormatOptions();

// If the stored format has no encoder here, show "keep original", which is what
// the background script does with it, but keep the stored choice: it applies
// again on a Thunderbird that can encode it.
elements.imageFormat.value = settings.imageFormat;
if (!elements.imageFormat.value) {
  elements.imageFormat.value = KEEP_ORIGINAL;
}
elements.imageQuality.value = Math.round(settings.imageQuality * 100);
elements.maxDimension.value = settings.maxDimension || 0;
elements.convertGifs.checked = settings.convertGifs;

elements.convertGifs.addEventListener("change", async event => {
  await save({ convertGifs: event.target.checked });
});

updateQualityLabel();
updateQualityVisibility();

elements.imageFormat.addEventListener("change", async event => {
  await save({ imageFormat: event.target.value });
  updateQualityVisibility();
  updatePreview();
});

elements.imageQuality.addEventListener("input", () => {
  updateQualityLabel();
});
elements.imageQuality.addEventListener("change", async event => {
  await save({ imageQuality: clampQuality(Number(event.target.value) / 100) });
});

elements.maxDimension.addEventListener("change", async event => {
  let value = clampMaxDimension(event.target.value);
  event.target.value = value;
  await save({ maxDimension: value });
});

// File names.
const filenamePrefix = document.getElementById("filename_prefix");
const filenameScheme = document.getElementById("filename_scheme");

let fileNameSettings = await getFileNameSettings();
filenamePrefix.value = fileNameSettings.prefix;
filenameScheme.value = fileNameSettings.scheme;

// Show what the next attachment would be called.
function updatePreview() {
  let format = elements.imageFormat.value;
  let extension = format == KEEP_ORIGINAL ? "png" : getExtension(format);
  document.getElementById("filename_preview").textContent = buildUniqueName({
    prefix: sanitizePrefix(filenamePrefix.value),
    scheme: filenameScheme.value,
    extension,
    takenNames: new Set()
  });
}
updatePreview();

filenamePrefix.addEventListener("input", updatePreview);
filenamePrefix.addEventListener("change", async event => {
  let value = sanitizePrefix(event.target.value);
  event.target.value = value;
  await save({ filename_prefix: value });
  updatePreview();
});

filenameScheme.addEventListener("change", async event => {
  await save({ filename_scheme: event.target.value });
  updatePreview();
});
