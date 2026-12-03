// Builds the add-on package (XPI = zip) from everything git knows in the add-on folder,
// without dependencies. Entries are sorted and carry a fixed date, so the same sources give
// the same file. Adapted from WebFlock's scripts/lib/xpi.js; the zip writer (CRC_TABLE to
// zip()) is copied unchanged apart from zip() not being exported; keep it in sync.

import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { deflateRawSync } from "node:zlib";
import { fileURLToPath } from "node:url";

/** The repository root. */
export const ROOT = fileURLToPath(new URL("../../", import.meta.url));
/** The add-on's source folder, the root of the XPI: the only project-specific value in these scripts. */
const ADDON_DIR = path.join(ROOT, "clipboard@ganss.org");
const run = promisify(execFile);

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// 1980-01-01 00:00, the earliest zip (DOS) date.
const DOS_TIME = 0;
const DOS_DATE = (0 << 9) | (1 << 5) | 1;

/** A zip archive of `entries` ({name, data}), deflated where that is smaller. */
function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, "utf8");
    const deflated = deflateRawSync(data, { level: 9 });
    const [method, stored] = deflated.length < data.length ? [8, deflated] : [0, data];
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(stored.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // version made by
    local.copy(central, 6, 4, 30); // the same fields as in the local header
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, stored);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + stored.length;
  }
  const centralSize = centrals.reduce((size, part) => size + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

/**
 * The files in the add-on folder that git knows (committed or new, not ignored: no editor
 * backups or local leftovers), as zip names relative to that folder. Without git (e.g. an
 * unpacked source archive): all files except hidden ones.
 */
async function addonFiles() {
  try {
    const { stdout } = await run("git", ["ls-files", "-co", "--exclude-standard", "-z", "--", "."], { cwd: ADDON_DIR });
    return stdout.split("\0").filter(Boolean);
  } catch {
    return walk(".");
  }
}

async function walk(relative) {
  const names = [];
  for (const entry of await fs.readdir(path.join(ADDON_DIR, relative), { withFileTypes: true })) {
    const name = path.posix.join(relative, entry.name);
    if (!entry.name.startsWith(".")) {
      names.push(...(entry.isDirectory() ? await walk(name) : [name]));
    }
  }
  return names;
}

async function addonManifest() {
  return JSON.parse(await fs.readFile(path.join(ADDON_DIR, "manifest.json"), "utf8"));
}

/**
 * Builds <dir>/<add-on name as slug>-<version>.xpi (default dir: dist/) and returns {file, name, id, version, names}.
 * The add-on ID is read from "applications" (this manifest) or "browser_specific_settings" (newer manifests).
 */
export async function buildXpi({ dir = path.join(ROOT, "dist") } = {}) {
  const [manifest, names] = await Promise.all([addonManifest(), addonFiles()]);
  const { name, version } = manifest;
  const id = (manifest.browser_specific_settings ?? manifest.applications).gecko.id;
  names.sort();
  const entries = await Promise.all(names.map(async name => ({ name, data: await fs.readFile(path.join(ADDON_DIR, name)) })));
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const file = path.join(dir, `${slug}-${version}.xpi`);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(file, zip(entries));
  return { file, name, id, version, names };
}

/** Copies an XPI into a (closed) profile, where Thunderbird installs it on the next start; returns the copy's path. */
export async function installXpi(profileDir, file, id) {
  const installed = path.join(profileDir, "extensions", `${id}.xpi`);
  await fs.mkdir(path.dirname(installed), { recursive: true });
  await fs.copyFile(file, installed);
  return installed;
}
