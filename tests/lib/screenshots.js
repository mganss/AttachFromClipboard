// Saves the screenshots the end-to-end tests take (PNG data: URLs from snapshot() in
// tests/e2e/paste.test.js) to test-output/screenshots/<Thunderbird version>/, or to
// $SCREENSHOT_DIR/<Thunderbird version>/. CI keeps them as a job artifact.
// Adapted from WebFlock's tests/e2e/screenshots.js.

import fs from "node:fs/promises";
import path from "node:path";
import { ROOT } from "../../scripts/lib/xpi.js";

const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR ?? path.join(ROOT, "test-output", "screenshots");

/** The folder for the screenshots of Thunderbird `version`, emptied (only this run's pictures). */
export async function screenshotFolder(version) {
  const folder = path.join(SCREENSHOT_DIR, version);
  await fs.rm(folder, { recursive: true, force: true });
  await fs.mkdir(folder, { recursive: true });
  return folder;
}

/** Writes a screenshot as <folder>/<name>.png (`name` made file name safe). */
export async function saveScreenshot(folder, name, dataUrl) {
  const [header, data] = dataUrl.split(",");
  if (header != "data:image/png;base64" || !data) {
    throw new Error(`Not a PNG screenshot: ${header}`);
  }
  const file = path.join(folder, `${name.replace(/[^\w.-]+/g, "-")}.png`);
  await fs.writeFile(file, Buffer.from(data, "base64"));
}
