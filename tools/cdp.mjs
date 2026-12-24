// Small test helper: talks to the app's two web pages through the WebView2
// debugging port. The port is only open when a test starts the app with it.
export const PORT = Number(process.env.YTM_TEST_PORT ?? 9333);

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function connect(urlPart, timeoutMs = 20000) {
  const end = Date.now() + timeoutMs;
  let page;
  while (!page) {
    const pages = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json()).catch(() => []);
    page = pages.find((p) => p.type === "page" && p.url.includes(urlPart));
    if (!page) {
      if (Date.now() > end) throw new Error(`No page matching "${urlPart}"`);
      await sleep(250);
    }
  }
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error("Could not connect to the page"));
  });

  let nextId = 0;
  const waiting = new Map();
  const logs = [];
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id) {
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
    } else if (message.method === "Runtime.exceptionThrown") {
      logs.push(`exception: ${message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text}`);
    } else if (message.method === "Log.entryAdded" && message.params.entry.level === "error") {
      logs.push(`log: ${message.params.entry.text}`);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      waiting.set(id, resolve);
      setTimeout(() => reject(new Error(`No answer to ${method} in 20 seconds`)), 20000).unref();
      socket.send(JSON.stringify({ id, method, params }));
    });
  await send("Runtime.enable");
  await send("Log.enable");

  return {
    url: page.url,
    logs,
    send,
    async eval(expression) {
      const reply = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
      const failure = reply.result?.exceptionDetails;
      if (reply.error || failure) throw new Error(failure?.exception?.description ?? failure?.text ?? JSON.stringify(reply.error));
      return reply.result.result.value;
    },
    async screenshot() {
      const reply = await send("Page.captureScreenshot", { format: "png" });
      return Buffer.from(reply.result.data, "base64");
    },
    close: () => socket.close(),
  };
}

/** Prints one line per check and ends the test run with the right exit code. */
export function makeChecker() {
  let failed = 0;
  return {
    check(name, ok, details) {
      if (!ok) failed++;
      console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  ${JSON.stringify(details)}`}`);
    },
    finish() {
      console.log(failed === 0 ? "All checks passed" : `${failed} failed`);
      process.exit(failed === 0 ? 0 : 1);
    },
  };
}
