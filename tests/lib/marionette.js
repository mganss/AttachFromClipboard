// Minimal Marionette client: Thunderbird has the Marionette server built in. The
// protocol is length-prefixed JSON ("<bytes>:<json>") over TCP; commands are
// [0, id, name, params], responses [1, id, error, result].
// Copied unchanged from WebFlock's scripts/lib/marionette.js (2026-12-01).

import { once } from "node:events";
import net from "node:net";

export async function connectMarionette(port) {
  const socket = net.connect(port, "127.0.0.1");
  await once(socket, "connect");

  let buffer = Buffer.alloc(0);
  const waiting = [];
  socket.on("data", data => {
    buffer = Buffer.concat([buffer, data]);
    for (;;) {
      const colon = buffer.indexOf(":");
      if (colon == -1) {
        return;
      }
      const end = colon + 1 + Number(buffer.subarray(0, colon).toString());
      if (buffer.length < end) {
        return;
      }
      const message = JSON.parse(buffer.subarray(colon + 1, end).toString());
      buffer = buffer.subarray(end);
      waiting.shift()?.resolve(message);
    }
  });
  // On a dropped connection (e.g. Thunderbird quit or crashed) fail pending commands.
  socket.on("error", () => {});
  socket.on("close", () => {
    for (const { reject } of waiting.splice(0)) {
      reject(new Error("Marionette connection closed"));
    }
  });
  const nextMessage = () => new Promise((resolve, reject) => waiting.push({ resolve, reject }));

  await nextMessage(); // server hello

  let lastId = 0;
  async function send(name, params = {}) {
    const response = nextMessage();
    const json = JSON.stringify([0, ++lastId, name, params]);
    socket.write(`${Buffer.byteLength(json)}:${json}`);
    const [, , error, result] = await response;
    if (error) {
      throw new Error(`${name}: ${error.error}: ${error.message}`);
    }
    return result;
  }

  await send("WebDriver:NewSession", { capabilities: {} });
  await send("Marionette:SetContext", { value: "chrome" });
  await send("WebDriver:SetTimeouts", { script: 30000 });

  return {
    send,

    /** Script source run before every run() function, e.g. shared helpers. */
    prelude: "",

    /**
     * Runs a (sync or async) function in Thunderbird's privileged (chrome) scope and returns
     * its JSON-serializable result. The function is serialized, so it cannot use
     * closures; pass values as arguments and shared code via `prelude`.
     */
    async run(fn, ...args) {
      const script = `
        const resolve = arguments[arguments.length - 1];
        ${this.prelude}
        Promise.resolve().then(() => (${fn})(...arguments[0])).then(
          value => resolve({ value }),
          error => resolve({ error: String(error) + "\\n" + error.stack })
        );`;
      const { value } = await send("WebDriver:ExecuteAsyncScript", {
        script,
        args: [args],
        newSandbox: true,
      });
      if (value.error) {
        throw new Error(value.error);
      }
      return value.value;
    },

    /** Ends the session, so that another client can connect. */
    async release() {
      await send("WebDriver:DeleteSession");
      socket.destroy();
    },

    close() {
      socket.destroy();
    },
  };
}
