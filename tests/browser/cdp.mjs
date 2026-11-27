import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const CHROME_CANDIDATES = [
    process.env.CHROME_PATH,
    `${process.env.ProgramFiles}\\Google\\Chrome\\Application\\chrome.exe`,
    `${process.env["ProgramFiles(x86)"]}\\Google\\Chrome\\Application\\chrome.exe`,
    `${process.env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`,
    "/usr/bin/google-chrome",
    "/usr/bin/chromium"
].filter(Boolean);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function chromePath() {
    const found = CHROME_CANDIDATES.find((candidate) => {
        try {
            return existsSync(candidate);
        } catch {
            return false;
        }
    });
    if (!found) throw new Error("Chrome was not found. Set CHROME_PATH to a Chrome executable.");
    return found;
}

async function waitForJson(url, timeoutMs = 20000) {
    const deadline = Date.now() + timeoutMs;
    let lastError = null;
    while (Date.now() < deadline) {
        try {
            const res = await fetch(url);
            if (res.ok) return res.json();
            lastError = new Error(`HTTP ${res.status}`);
        } catch (error) {
            lastError = error;
        }
        await sleep(150);
    }
    throw new Error(`Chrome DevTools endpoint ${url} did not become ready: ${lastError?.message}`);
}

/**
 * Starts an isolated headless Chrome. The profile is a throwaway directory so a
 * developer's own browser session is never touched, and the debugging port is
 * deliberately not 9222 (which a normal desktop Chrome session may occupy).
 */
export async function launchBrowser({ port = 9333 } = {}) {
    // A crashed run can leave its headless Chrome holding the debugging port. A
    // new Chrome would then fail to bind while waitForJson happily attached to
    // the stale browser, so two suites would drive one tab. Refuse instead.
    try {
        const occupied = await fetch(`http://127.0.0.1:${port}/json/version`, {
            signal: AbortSignal.timeout(1000)
        });
        if (occupied.ok) {
            throw new Error(
                `The CDP port ${port} is already in use by a leftover Chrome. Close it or set CDP_PORT to a free port.`
            );
        }
    } catch (error) {
        if (error instanceof Error && error.message.includes("already in use")) throw error;
    }

    const exe = chromePath();
    const profile = mkdtempSync(path.join(tmpdir(), "cod-chrome-"));
    const child = spawn(
        exe,
        [
            "--headless=new",
            "--disable-gpu",
            "--disable-dev-shm-usage",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-background-timer-throttling",
            "--disable-renderer-backgrounding",
            "--hide-crash-restore-bubble",
            "--remote-allow-origins=*",
            `--remote-debugging-port=${port}`,
            `--user-data-dir=${profile}`,
            "--window-size=1440,900",
            "about:blank"
        ],
        { stdio: "ignore" }
    );

    try {
        await waitForJson(`http://127.0.0.1:${port}/json/version`);
    } catch (error) {
        child.kill();
        throw error;
    }

    return {
        port,
        async newPage() {
            const res = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" });
            if (!res.ok) throw new Error(`Could not open a browser tab: HTTP ${res.status}`);
            const target = await res.json();
            const page = new Page(target.webSocketDebuggerUrl);
            await page.connect();
            return page;
        },
        async close() {
            child.kill();
            await sleep(300);
            try {
                rmSync(profile, { recursive: true, force: true });
            } catch {
                // Chrome may still hold the profile briefly; it lives in the temp dir.
            }
        }
    };
}

class Page {
    constructor(wsUrl) {
        this.wsUrl = wsUrl;
        this.nextId = 1;
        this.pending = new Map();
        this.listeners = new Map();
        this.consoleErrors = [];
        this.networkFailures = [];
        this.httpErrors = [];
        this.apiRequests = [];
        this.closed = false;
    }

    async connect() {
        this.ws = new WebSocket(this.wsUrl);
        await new Promise((resolve, reject) => {
            this.ws.addEventListener("open", resolve, { once: true });
            this.ws.addEventListener("error", () => reject(new Error("CDP socket failed")), { once: true });
        });
        this.ws.addEventListener("message", (event) => {
            let message;
            try {
                message = JSON.parse(event.data);
            } catch {
                return;
            }
            if (message.id) {
                const entry = this.pending.get(message.id);
                if (!entry) return;
                this.pending.delete(message.id);
                if (message.error) entry.reject(new Error(`${message.error.message} (${message.error.code})`));
                else entry.resolve(message.result);
                return;
            }
            for (const listener of this.listeners.get(message.method) ?? []) listener(message.params);
        });

        this.on("Runtime.exceptionThrown", (params) => {
            this.consoleErrors.push(
                params.exceptionDetails?.exception?.description ??
                params.exceptionDetails?.text ??
                "Uncaught exception"
            );
        });
        this.on("Runtime.consoleAPICalled", (params) => {
            if (params.type === "error") {
                this.consoleErrors.push(
                    params.args.map((arg) => arg.value ?? arg.description ?? arg.type).join(" ")
                );
            }
        });
        this.on("Log.entryAdded", (params) => {
            if (params.entry?.level === "error") this.consoleErrors.push(params.entry.text);
        });
        this.on("Network.loadingFailed", (params) => {
            if (params.canceled || params.errorText === "net::ERR_ABORTED") return;
            this.networkFailures.push(`${params.errorText} ${params.type}`);
        });
        this.on("Network.responseReceived", (params) => {
            const { url, status } = params.response;
            if (url.startsWith("data:")) return;
            if (status >= 400) this.httpErrors.push(`${status} ${url.replace(/^https?:\/\/[^/]+/, "")}`);
        });
        this.on("Network.requestWillBeSent", (params) => {
            const { url, method } = params.request;
            if (url.includes("/api/")) {
                this.apiRequests.push({ method, path: url.replace(/^https?:\/\/[^/]+/, "") });
            }
        });

        await this.send("Page.enable");
        await this.send("Runtime.enable");
        await this.send("Log.enable");
        await this.send("Network.enable");
        await this.send("DOM.enable");
    }

    send(method, params = {}, timeoutMs = 20000) {
        if (this.closed) return Promise.reject(new Error("Page is closed"));
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new Error(`CDP timeout: ${method}`));
            }, timeoutMs);
            this.pending.set(id, {
                resolve: (value) => {
                    clearTimeout(timer);
                    resolve(value);
                },
                reject: (error) => {
                    clearTimeout(timer);
                    reject(error);
                }
            });
            this.ws.send(JSON.stringify({ id, method, params }));
        });
    }

    on(method, listener) {
        const list = this.listeners.get(method) ?? [];
        list.push(listener);
        this.listeners.set(method, list);
    }

    async eval(expression, { awaitPromise = true } = {}) {
        const result = await this.send("Runtime.evaluate", {
            expression,
            returnByValue: true,
            awaitPromise,
            userGesture: true
        });
        if (result.exceptionDetails) {
            throw new Error(
                result.exceptionDetails.exception?.description ?? result.exceptionDetails.text
            );
        }
        return result.result?.value;
    }

    async goto(url) {
        await this.send("Page.navigate", { url });
        await this.waitFor("document.readyState === 'complete' && !!document.body", 20000);
    }

    async waitFor(expression, timeoutMs = 10000) {
        const deadline = Date.now() + timeoutMs;
        let lastError = null;
        while (Date.now() < deadline) {
            try {
                if (await this.eval(`Boolean(${expression})`)) return true;
            } catch (error) {
                lastError = error;
            }
            await sleep(60);
        }
        throw new Error(`Timed out waiting for: ${expression}${lastError ? ` (${lastError.message})` : ""}`);
    }

    async setViewport({ width, height, mobile = false }) {
        await this.send("Emulation.setDeviceMetricsOverride", {
            width,
            height,
            deviceScaleFactor: 1,
            mobile
        });
        await sleep(120);
    }

    /** Returns geometry plus the topmost element at the centre of the target. */
    async rect(expr) {
        return this.eval(`(() => {
      const el = (${expr});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const x = Math.round(r.left + r.width / 2);
      const y = Math.round(r.top + r.height / 2);
      const hit = document.elementFromPoint(x, y);
      const describe = (node) => node ? (node.className && typeof node.className === "string" ? node.tagName + "." + node.className : node.tagName) : null;
      return {
        x, y,
        width: Math.round(r.width * 10) / 10,
        height: Math.round(r.height * 10) / 10,
        visible: r.width > 0 && r.height > 0,
        hit: describe(hit),
        hitSelf: Boolean(hit) && (el === hit || el.contains(hit) || hit.contains(el))
      };
    })()`);
    }

    async hover(expr) {
        const rect = await this.rect(expr);
        if (!rect?.visible) return { ok: false, reason: "not visible" };
        await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: rect.x, y: rect.y });
        await sleep(120);
        return { ok: true };
    }

    /**
     * Performs a real pointer click at the element's centre. Because the click is
     * dispatched through the browser input pipeline it goes through hit testing:
     * an invisible overlay sitting on top of the control fails the click.
     */
    async click(expr) {
        const rect = await this.rect(expr);
        if (!rect) return { ok: false, reason: "not found" };
        if (!rect.visible) return { ok: false, reason: `not visible (${rect.width}x${rect.height})` };
        if (!rect.hitSelf) return { ok: false, reason: `covered by ${rect.hit}`, rect };
        await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: rect.x, y: rect.y });
        await this.send("Input.dispatchMouseEvent", {
            type: "mousePressed",
            x: rect.x,
            y: rect.y,
            button: "left",
            clickCount: 1
        });
        await this.send("Input.dispatchMouseEvent", {
            type: "mouseReleased",
            x: rect.x,
            y: rect.y,
            button: "left",
            clickCount: 1
        });
        await sleep(80);
        return { ok: true, rect };
    }

    async press(key) {
        const code = key === "Escape" ? 27 : key === "Enter" ? 13 : key === "Tab" ? 9 : key === " " ? 32 : 0;
        const text = key === "Enter" ? "\r" : key === " " ? " " : undefined;
        await this.send("Input.dispatchKeyEvent", {
            type: "keyDown",
            key,
            code: key === "Escape" ? "Escape" : key === "Enter" ? "Enter" : key,
            windowsVirtualKeyCode: code,
            nativeVirtualKeyCode: code,
            text
        });
        await this.send("Input.dispatchKeyEvent", {
            type: "keyUp",
            key,
            code: key === "Escape" ? "Escape" : key === "Enter" ? "Enter" : key,
            windowsVirtualKeyCode: code,
            nativeVirtualKeyCode: code
        });
        await sleep(80);
    }

    async type(text) {
        for (const char of text) {
            await this.send("Input.dispatchKeyEvent", { type: "char", text: char });
        }
        await sleep(80);
    }

    /**
     * Puts real files into a file input through the browser's DOM domain, so
     * the input's change handler runs exactly as it would for a picked file.
     */
    async setFiles(expr, files) {
        const result = await this.send("Runtime.evaluate", {
            expression: `(${expr})`,
            returnByValue: false,
            userGesture: true
        });
        if (result.exceptionDetails) {
            throw new Error(
                result.exceptionDetails.exception?.description ?? result.exceptionDetails.text
            );
        }
        const objectId = result.result?.objectId;
        if (!objectId) throw new Error("File input was not found");
        await this.send("DOM.setFileInputFiles", { files, objectId });
        await sleep(120);
    }

    async reload() {
        await this.send("Page.reload", { ignoreCache: false });
        await sleep(300);
        await this.waitFor("document.readyState === 'complete' && !!document.body", 20000);
    }

    async screenshot(filePath) {
        mkdirSync(path.dirname(filePath), { recursive: true });
        const { data } = await this.send("Page.captureScreenshot", { format: "png" }, 45000);
        writeFileSync(filePath, Buffer.from(data, "base64"));
    }

    close() {
        this.closed = true;
        try {
            this.ws.close();
        } catch {
            // already closed
        }
    }
}

export { sleep };
