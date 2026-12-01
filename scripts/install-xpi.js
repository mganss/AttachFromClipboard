// npm run install-xpi -- <profile name or folder>: builds the XPI and installs it into a
// Thunderbird profile, which must be closed: copied to <profile>/extensions/<add-on id>.xpi,
// where Thunderbird finds it on the next start (a first install starts disabled: enable it in
// Add-ons and Themes; an update replaces the installed version). Without a profile: lists the profiles.
// Adapted from WebFlock's scripts/install-xpi.js.

import path from "node:path";
import { findProfile, isProfileFolder, profileInUse, readProfiles, thunderbirdHomes } from "./lib/profiles.js";
import { buildXpi, installXpi, ROOT } from "./lib/xpi.js";

/** The profile folder to install into: a profile's name or a folder; null after listing the profiles (no argument). */
async function profileFolder(target) {
  const profiles = await readProfiles().catch(() => []);
  if (!target) {
    if (!profiles.length) {
      throw new Error(`No Thunderbird profiles found in ${thunderbirdHomes().join(", ")}`);
    }
    console.log("Thunderbird profiles (npm run install-xpi -- <name>):");
    for (const p of profiles) {
      console.log(`  ${p.name}${p.isDefault ? " (default)" : ""}  ${p.path}`);
    }
    return null;
  }
  // npm runs scripts in the repo; a relative folder is meant from where the command was typed.
  const folder = path.resolve(process.env.INIT_CWD ?? process.cwd(), target);
  const profile = findProfile(profiles, target) ?? findProfile(profiles, folder);
  if (profile) {
    return profile.path;
  }
  if (await isProfileFolder(folder)) {
    return folder; // a profile folder not in profiles.ini
  }
  throw new Error(`"${target}" is neither a Thunderbird profile name nor a profile folder; run without arguments to list them`);
}

try {
  const profileDir = await profileFolder(process.argv[2]);
  if (profileDir) {
    const inUse = await profileInUse(profileDir);
    if (inUse) {
      throw new Error("Thunderbird is running with this profile: quit it first, then run this again");
    }
    if (inUse === null) {
      console.warn("Cannot tell on this system whether Thunderbird is running: make sure it is closed.");
    }
    const { file, name, id, version } = await buildXpi();
    await installXpi(profileDir, file, id);
    console.log(`Installed ${name} ${version} (${path.relative(ROOT, file)}) into ${profileDir}`);
    console.log(`Start Thunderbird with this profile; after a first install, enable ${name} in Add-ons and Themes.`);
  }
} catch (e) {
  console.error(`install-xpi: ${e.message}`);
  process.exitCode = 1;
}
