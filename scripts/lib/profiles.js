// Thunderbird profiles of the current user (profiles.ini) and whether one is in use.
// Copied unchanged from WebFlock's scripts/lib/profiles.js (2026-12-01).

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/** The folders that may hold profiles.ini on this platform (Linux: also snap and flatpak). */
export function thunderbirdHomes(platform = process.platform, env = process.env, home = os.homedir()) {
  if (platform == "win32") {
    return [path.join(env.APPDATA ?? path.join(home, "AppData", "Roaming"), "Thunderbird")];
  }
  if (platform == "darwin") {
    return [path.join(home, "Library", "Thunderbird")];
  }
  return [
    path.join(home, ".thunderbird"),
    path.join(home, "snap", "thunderbird", "common", ".thunderbird"),
    // Newer Ubuntu snaps keep profiles in the revision's folder; "current" links to the active revision.
    path.join(home, "snap", "thunderbird", "current", ".config", "thunderbird"),
    path.join(home, ".var", "app", "org.mozilla.Thunderbird", ".thunderbird"),
  ];
}

/** The profiles in profiles.ini (text), as [{name, path, isDefault}] with absolute paths. */
export function parseProfilesIni(text, home) {
  const sections = [];
  for (const line of text.split(/\r?\n/)) {
    const header = /^\[(.+)\]\s*$/.exec(line);
    if (header) {
      sections.push({ section: header[1], values: {} });
    } else if (sections.length && line.includes("=")) {
      const [key, ...rest] = line.split("=");
      sections.at(-1).values[key.trim()] = rest.join("=").trim();
    }
  }
  // The install's default profile (Thunderbird 68+) wins over the legacy Default=1.
  const installDefault = sections.find(s => s.section.startsWith("Install") && s.values.Default)?.values.Default;
  return sections
    .filter(s => s.section.startsWith("Profile") && s.values.Path)
    .map(({ values }) => ({
      name: values.Name ?? values.Path,
      path: values.IsRelative == "1" ? path.join(home, values.Path) : values.Path,
      isDefault: installDefault ? values.Path == installDefault : values.Default == "1",
    }));
}

/** The profiles of all Thunderbird installations found (see thunderbirdHomes()). */
export async function readProfiles(homes = thunderbirdHomes()) {
  const found = await Promise.all(
    homes.map(home =>
      fs.readFile(path.join(home, "profiles.ini"), "utf8").then(
        text => parseProfilesIni(text, home),
        () => []
      )
    )
  );
  return found.flat();
}

/** Whether a folder looks like a Thunderbird profile (Thunderbird has started with it). */
export async function isProfileFolder(dir) {
  const markers = await Promise.all(["prefs.js", "times.json"].map(name => fs.stat(path.join(dir, name)).catch(() => null)));
  return markers.some(Boolean);
}

/** The profile with this name (or folder path), or null. */
export function findProfile(profiles, nameOrPath) {
  return (
    profiles.find(p => p.name == nameOrPath) ??
    profiles.find(p => path.resolve(p.path) == path.resolve(nameOrPath)) ??
    null
  );
}

/** The addresses Thunderbird may write as the host of a lock made on this computer. */
function localAddresses() {
  const addresses = Object.values(os.networkInterfaces())
    .flat()
    .map(entry => entry?.address);
  return new Set([...addresses, "127.0.0.1", "127.0.1.1", os.hostname()]);
}

/**
 * Whether a Thunderbird process uses the profile, from its `lock` symlink ("host:+pid", Linux
 * only): true if it names a running process here or comes from another computer (e.g. a home
 * folder shared over NFS), false if there is none or it was left behind. null where this
 * cannot be told (macOS and Windows lock a file instead).
 */
export async function profileInUse(profileDir, platform = process.platform) {
  if (platform != "linux") {
    return null;
  }
  let target;
  try {
    target = await fs.readlink(path.join(profileDir, "lock"));
  } catch {
    return false;
  }
  const [, host, pid] = /^(.*):\+(\d+)$/.exec(target) ?? [];
  if (!pid || !localAddresses().has(host)) {
    return true; // unreadable, or held by another computer: better assume it is in use
  }
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch (e) {
    return e.code == "EPERM"; // exists, but belongs to someone else
  }
}
