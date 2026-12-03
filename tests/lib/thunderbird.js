// Starts Thunderbird ($THUNDERBIRD_BIN) with a fresh temporary profile and the add-on installed
// into it from the built XPI, as `npm run install-xpi` does for users, and connects Marionette.
// Use a Thunderbird from Mozilla's archive: the Ubuntu snap cannot see profiles in /tmp.
// Runs on a virtual X display (xvfb-run), never on the desktop: Thunderbird 128 and 153 have no
// image support in their headless clipboard, and the tests must not touch the user's clipboard.
// Adapted from WebFlock's scripts/lib/thunderbird.js; PREFS, freePort(), connectWithRetry() and
// the stop logic follow it, keep them in sync.

import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { installXpi } from "../../scripts/lib/xpi.js";
import { connectMarionette } from "./marionette.js";

const PREFS = {
  "mail.provider.suppress_dialog_on_startup": true,
  "mail.shell.checkDefaultClient": false,
  "mailnews.start_page.enabled": false,
  "datareporting.policy.dataSubmissionEnabled": false,
  "app.update.disabledForTesting": true,
  "intl.locale.requested": "en-US",
  // Enable an add-on placed into the profile without asking (for users, a first install starts disabled).
  "extensions.autoDisableScopes": 0,
};

async function freePort() {
  const server = net.createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  return port;
}

/** Retries until Marionette answers, the timeout passes or isRunning() turns false. */
async function connectWithRetry(port, isRunning, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      return await connectMarionette(port);
    } catch (e) {
      if (!isRunning() || Date.now() > deadline) {
        throw new Error(`Marionette did not start on port ${port}: ${e.message}`);
      }
      await sleep(250);
    }
  }
}

/**
 * @param {object} options
 * @param {string} options.xpi - The add-on package to install.
 * @param {string} options.id - The add-on ID.
 * @returns {Promise<{marionette, stop: () => Promise<void>}>}
 */
export async function startThunderbird({ xpi, id }) {
  const binary = process.env.THUNDERBIRD_BIN;
  if (!binary) {
    throw new Error("Set THUNDERBIRD_BIN to a Thunderbird from Mozilla's archive (see README § Tests)");
  }
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "attach-from-clipboard-test-"));
  const port = await freePort();
  const prefs = { ...PREFS, "marionette.port": port };
  await fs.writeFile(
    path.join(profile, "user.js"),
    Object.entries(prefs)
      .map(([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});`)
      .join("\n")
  );
  await installXpi(profile, xpi, id);

  // MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: chrome access for Marionette, read by Thunderbird 153 and newer.
  // No Wayland: Thunderbird must use xvfb-run's X display, not the desktop's Wayland session.
  const env = { ...process.env, MOZ_NO_REMOTE: "1", MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1", MOZ_ENABLE_WAYLAND: "0" };
  delete env.WAYLAND_DISPLAY;
  const thunderbird = spawn("xvfb-run", ["-a", binary, "--marionette", "--no-remote", "--profile", profile], {
    env,
    stdio: process.env.TB_LOG ? "inherit" : "ignore",
    // Own process group, so that stopping also ends Xvfb and Thunderbird started by xvfb-run.
    detached: true,
  });
  // Fails startup at once instead of after the Marionette timeout (raced below, so never unhandled).
  const startupFailed = new Promise((_, reject) => {
    thunderbird.once("error", e =>
      reject(new Error(`Cannot start xvfb-run (${e.message}): install the package xvfb, see README § Tests`))
    );
    thunderbird.once("exit", code =>
      reject(new Error(`Thunderbird exited during startup (code ${code}): check THUNDERBIRD_BIN, rerun with TB_LOG=1`))
    );
  });

  async function stopProcess() {
    // No pid: spawning failed, there is nothing to stop.
    if (thunderbird.pid && thunderbird.exitCode === null && thunderbird.signalCode === null) {
      const killGroup = signal => {
        try {
          process.kill(-thunderbird.pid, signal);
        } catch {
          // Already gone.
        }
      };
      const exited = once(thunderbird, "exit");
      // After Thunderbird quits, xvfb-run removes its Xvfb and temp folder itself; signals only if that hangs.
      const term = setTimeout(() => killGroup("SIGTERM"), 5000);
      const kill = setTimeout(() => killGroup("SIGKILL"), 10000);
      await exited;
      clearTimeout(term);
      clearTimeout(kill);
    }
    await fs.rm(profile, { recursive: true, force: true });
  }

  const running = () => thunderbird.exitCode === null && thunderbird.signalCode === null;
  const marionette = await Promise.race([connectWithRetry(port, running), startupFailed]).catch(async e => {
    await stopProcess();
    throw e;
  });

  return {
    marionette,
    async stop() {
      try {
        // Quit can block, e.g. on a "save changes?" prompt; then fall back to killing the process.
        await Promise.race([
          marionette.send("Marionette:Quit", { flags: ["eForceQuit"] }),
          sleep(5000, undefined, { ref: false }),
        ]);
      } catch {
        // Thunderbird closes the connection while quitting.
      }
      marionette.close();
      await stopProcess();
    },
  };
}
