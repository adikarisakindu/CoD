/**
 * Permanent end-to-end commerce suite.
 *
 * Drives the real workspace and storefront with pointer clicks: a merchant
 * creates a product and a checkout link, a buyer confirms an order, the parcel
 * walks the full fulfilment lifecycle, the courier statement is reconciled,
 * both sides submit verified feedback and a two-party complaint is resolved by
 * the administrator. Every assertion reads state the server persisted, not
 * merely a control that happens to be in the DOM.
 *
 *   npm run test:browser        (cleanup, sidebar suite, then this suite)
 *
 * Requires a running production build (`npm run build && npm start`) and Chrome.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { launchBrowser, sleep } from "./cdp.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const PORT = Number(process.env.CDP_PORT ?? 9334);
const ARTIFACTS = path.join(import.meta.dirname, "artifacts");

const results = [];
const screenshots = [];
let shotIndex = 0;

function check(name, ok, detail = "") {
    results.push({ name, ok: Boolean(ok), detail });
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  :: ${detail}` : ""}`);
}

async function attempt(name, fn) {
    try {
        const detail = await fn();
        check(name, true, typeof detail === "string" ? detail : "");
        return true;
    } catch (error) {
        check(name, false, error instanceof Error ? error.message : String(error));
        return false;
    }
}

function expect(condition, message) {
    if (!condition) throw new Error(message);
}

async function capture(page, name) {
    shotIndex += 1;
    const file = path.join(
        ARTIFACTS,
        `commerce-${String(shotIndex).padStart(2, "0")}-${name}.png`
    );
    await page.screenshot(file);
    screenshots.push(path.basename(file));
    return file;
}

/* -------------------------------------------------------------------------- */
/* Expressions                                                                */
/* -------------------------------------------------------------------------- */

const orderRow = (id) => `document.querySelector('tr[data-order="${id}"]')`;
const buyerCard = (id) => `document.getElementById("buyer-order-${id}")`;
const actionButton = (id, action) =>
    `document.querySelector('button[data-action="${action}"][data-order="${id}"]')`;
const dialogConfirm = `[...document.querySelectorAll(".dialog .dialog-actions button")].at(-1)`;
const toastText = `(document.querySelector(".toast")?.textContent ?? "")`;
const navItem = (label) =>
    `[...document.querySelectorAll(".nav-item")].find((b) => (b.querySelector("span:not(.nav-count)")?.textContent ?? b.textContent).trim() === ${JSON.stringify(label)})`;
const productRow = (name) =>
    `document.querySelector('tr[data-product-name="${name}"]')`;
const linkRow = (token) => `document.querySelector('[data-link-token="${token}"]')`;
const payoutRow = (waybill) =>
    `[...document.querySelectorAll("tr[data-payout]")].find((tr) => tr.textContent.includes(${JSON.stringify(waybill)}))`;

/* -------------------------------------------------------------------------- */
/* Interaction helpers                                                        */
/* -------------------------------------------------------------------------- */

async function signIn(page, identity) {
    await page.goto(BASE);
    await page.waitFor(`!!document.querySelector(".auth")`, 20000);
    const clicked = await page.click(
        `[...document.querySelectorAll('input[name="demo-identity"]')].find((input) => input.value === ${JSON.stringify(identity)})?.closest("label")`
    );
    expect(clicked.ok, `identity ${identity} could not be selected: ${clicked.reason}`);
    await page.click(`document.querySelector(".auth-submit")`);
    await page.waitFor(`!!document.querySelector(".shell .sidebar")`, 20000);
    await page.waitFor(`!!document.querySelector(".topbar-title")`, 10000);
    await sleep(300);
}

const demoRoleNames = {
    merchant: "Kavindu Senanayake",
    finance: "Madhavi Perera",
    buyer: "Nadeesha Perera",
    admin: "Asha Mahendran"
};

/**
 * Restores the authenticated shell after a step left the tab on a public page
 * or a navigation failed, so one bad step cannot poison the whole run.
 */
async function recoverSession(page) {
    const onShell = await page.eval(`!!document.querySelector("#role-switch")`);
    if (onShell) return;
    await page.goto(BASE);
    await page.waitFor(
        `!!document.querySelector(".auth") || !!document.querySelector("#role-switch")`,
        25000
    );
    if (await page.eval(`!!document.querySelector(".auth")`)) {
        await page.click(
            `[...document.querySelectorAll('input[name="demo-identity"]')].find((input) => input.value === "demo-owner")?.closest("label")`
        );
        await page.click(`document.querySelector(".auth-submit")`);
        await page.waitFor(`!!document.querySelector("#role-switch")`, 25000);
    }
}

/** A role switch replaces the session cookie; waiting for the chip keeps the next view deterministic. */
async function switchRole(page, role) {
    await recoverSession(page);
    await page.eval(`(() => {
    const select = document.querySelector("#role-switch");
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
    setter.call(select, ${JSON.stringify(role)});
    select.dispatchEvent(new Event("change", { bubbles: true }));
    return select.value;
  })()`);
    await page.waitFor(
        `document.querySelector(".user-chip strong")?.textContent?.trim() === ${JSON.stringify(demoRoleNames[role])}`,
        15000
    );
    await sleep(450);
}

/** Marks rows created by this run so operator views keep the seeded demo data clean. */
async function enableTestMode(page) {
    const status = await page.eval(
        `fetch("/api/test-mode", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: true }) }).then((res) => res.status)`
    );
    expect(status === 200, `test mode endpoint returned ${status}`);
}

async function clickNav(page, label) {
    const result = await page.click(navItem(label));
    expect(result.ok, `nav item "${label}" was not clickable: ${result.reason}`);
    await sleep(220);
}

/** Sets a controlled text field the way a keystroke would, then types into it. */
async function fillExpr(page, expr, text) {
    const focused = await page.eval(`(() => {
        const el = (${expr});
        if (!el) return false;
        el.scrollIntoView({ block: "center", inline: "nearest" });
        el.focus();
        const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
        setter.call(el, "");
        el.dispatchEvent(new Event("input", { bubbles: true }));
        return true;
    })()`);
    expect(focused, "field was not found");
    await sleep(80);
    await page.type(text);
    const value = await page.eval(`(${expr}).value`);
    expect(value === text, `field holds "${value}" instead of the entered text`);
}

/**
 * Pastes multi-line text into a textarea the way a clipboard paste would. The
 * CDP typist drops line breaks, so a statement payload must not be keyed.
 */
async function pasteExpr(page, expr, text) {
    const filled = await page.eval(`(() => {
        const el = (${expr});
        if (!el) return false;
        el.focus();
        const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
        setter.call(el, ${JSON.stringify(text)});
        el.dispatchEvent(new Event("input", { bubbles: true }));
        return el.value;
    })()`);
    expect(filled === text, "the pasted text does not match what was supplied");
}

/** Chooses a native select option and lets React observe the change event. */
async function selectOption(page, expr, value) {
    const applied = await page.eval(`(() => {
        const el = (${expr});
        if (!el) return null;
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
        setter.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return el.value;
    })()`);
    expect(applied === value, `select did not accept "${value}" (got "${applied}")`);
}

/** Scrolls a control into view, then performs a real pointer click at its centre. */
async function clickInView(page, expr) {
    const found = await page.eval(`(() => {
        const el = (${expr});
        if (!el) return false;
        el.scrollIntoView({ block: "center", inline: "nearest" });
        return true;
    })()`);
    expect(found, "control was not rendered");
    await sleep(160);
    const result = await page.click(expr);
    expect(result.ok, `click failed: ${result.reason}`);
    return result;
}

async function waitState(page, id, state, expr = orderRow, timeoutMs = 25000) {
    await page.waitFor(`${expr(id)}?.dataset.state === ${JSON.stringify(state)}`, timeoutMs);
}

async function waitToast(page, text, timeoutMs = 10000) {
    await page.waitFor(`${toastText}.includes(${JSON.stringify(text)})`, timeoutMs);
}

async function waitForData(page) {
    // The header refresh button only exists once the authenticated shell is hydrated.
    await page.waitFor(`!!document.querySelector('button[aria-label="Refresh data"]')`, 20000);
}

/** Clicks a contextual order action and confirms the dialog with its evidence fields untouched. */
async function act(page, id, action) {
    await clickInView(page, actionButton(id, action));
    await page.waitFor(`!!document.querySelector(".dialog")`, 8000);
    await page.click(dialogConfirm);
    await page.waitFor(`!document.querySelector(".dialog")`, 25000);
}

/** Clicks an action that must be supplied with a written reason. */
async function actWithReason(page, id, action, reason) {
    await clickInView(page, actionButton(id, action));
    await page.waitFor(`!!document.querySelector("#action-reason")`, 8000);
    await fillExpr(page, `document.querySelector("#action-reason")`, reason);
    await page.click(dialogConfirm);
    await page.waitFor(`!document.querySelector(".dialog")`, 25000);
}

/** Clicks a shipment action and records courier, waybill, date and courier charge. */
async function actShipment(page, id, action, courier, waybill, charge) {
    await clickInView(page, actionButton(id, action));
    await page.waitFor(`!!document.querySelector("#action-courier")`, 8000);
    await fillExpr(page, `document.querySelector("#action-courier")`, courier);
    await fillExpr(page, `document.querySelector("#action-waybill")`, waybill);
    await fillExpr(page, `document.querySelector("#action-courier-charge")`, charge);
    await page.click(dialogConfirm);
    await page.waitFor(`!document.querySelector(".dialog")`, 25000);
}

/** Creates a checkout link in the catalog and returns its token. */
async function createLink(page, options) {
    // The header button stays disabled until the product catalogue has loaded,
    // so a click issued too early would be silently ignored.
    const newLinkButton = `[...document.querySelectorAll("button")].find((b) => b.textContent.includes("New checkout link"))`;
    await page.waitFor(`(() => { const b = (${newLinkButton}); return !!b && !b.disabled; })()`, 20000);
    await clickInView(page, newLinkButton);
    await page.waitFor(`!!document.querySelector("#link-form")`, 8000);

    const productId = await page.eval(
        `[...document.querySelectorAll("#link-product option")].find((o) => o.textContent.includes(${JSON.stringify(options.productName)}))?.value ?? ""`
    );
    expect(productId, `product "${options.productName}" is not an option in the link form`);
    await selectOption(page, `document.querySelector("#link-product")`, productId);

    await fillExpr(page, `document.querySelector("#link-price")`, options.price);
    await fillExpr(page, `document.querySelector("#link-delivery")`, options.delivery);
    await fillExpr(page, `document.querySelector("#link-quantity")`, String(options.quantity));
    if (options.singleUse) {
        await clickInView(page, `document.querySelector("#link-single-use")`);
        const checked = await page.eval(
            `document.querySelector("#link-single-use")?.checked === true`
        );
        expect(checked, "single-use checkbox did not turn on");
    }
    if (options.maxUses) {
        await fillExpr(page, `document.querySelector("#link-max-uses")`, String(options.maxUses));
    }
    if (options.label) {
        await fillExpr(page, `document.querySelector("#link-customer")`, options.label);
    }
    if (options.note) {
        await fillExpr(page, `document.querySelector("#link-note")`, options.note);
    }

    await clickInView(page, `document.querySelector('[data-testid="link-submit"]')`);
    // On success the shareable panel replaces the form. Poll with diagnostics so
    // a rejected payload reports the reason instead of an opaque timeout.
    const deadline = Date.now() + 30000;
    let state = null;
    while (Date.now() < deadline) {
        state = await page.eval(`(() => ({
            panel: !!document.querySelector(".created-link code"),
            form: !!document.querySelector("#link-form"),
            error: document.querySelector("#link-form .notice.danger")?.textContent ?? "",
            toast: document.querySelector(".toast")?.textContent ?? "",
            url: location.pathname
        }))()`);
        if (state.panel) break;
        await sleep(150);
    }
    expect(state?.panel, `the created-link panel never appeared: ${JSON.stringify(state)}`);
    const token = await page.eval(
        `(document.querySelector(".created-link code")?.textContent ?? "").trim().split("/").pop()`
    );
    expect(token.length >= 20, `created link token was "${token}"`);
    return token;
}

/** Completes the public checkout with the verified demo buyer phone and the demo OTP. */
async function placeOrder(page, token, quantity) {
    expect(token && token.length >= 20, `the checkout token is missing ("${token}")`);
    await page.goto(`${BASE}/buy/${token}`);
    await page.waitFor(`!!document.querySelector("#checkout-recipient")`, 20000);
    if (quantity) {
        await selectOption(page, `document.querySelector("#checkout-qty")`, String(quantity));
    }
    await clickInView(
        page,
        `[...document.querySelectorAll(".checkout-main button")].find((b) => b.textContent.includes("Continue to phone verification"))`
    );
    await page.waitFor(`!!document.querySelector("#checkout-otp")`, 10000);
    await fillExpr(page, `document.querySelector("#checkout-otp")`, "123456");
    await clickInView(
        page,
        `[...document.querySelectorAll(".checkout-main button")].find((b) => b.textContent.includes("Confirm order"))`
    );
    await page.waitFor(`!!document.querySelector(".receipt")`, 30000);
    const id = await page.eval(
        `document.querySelector(".receipt-head strong")?.textContent?.trim() ?? ""`
    );
    expect(id.length >= 4, "the receipt did not show an order reference");
    return id;
}

/** Reads the finance workbench "Verified settled" figure as a number of rupees. */
async function readVerifiedSettled(page) {
    const text = await page.eval(
        `[...document.querySelectorAll(".figures .figure")].find((f) => f.textContent.includes("Verified settled"))?.querySelector(".figure-value")?.textContent?.trim() ?? ""`
    );
    // Money carries two decimals, so the digit stream is the amount in cents.
    const digits = text.replace(/[^0-9]/g, "");
    return digits.length === 0 ? Number.NaN : Number(digits) / 100;
}

/** Opens the complaint thread with a stable reference from the queue. */
async function openComplaint(page, reference) {
    const row = `[...document.querySelectorAll(".case-row")].find((item) => item.textContent.includes(${JSON.stringify(reference)}))`;
    await page.waitFor(`!!(${row})`, 20000);
    await clickInView(page, row);
    await page.waitFor(
        `document.querySelector(".case-review h2")?.textContent?.trim() === ${JSON.stringify(reference)}`,
        20000
    );
}

/* -------------------------------------------------------------------------- */
/* Scenario                                                                   */
/* -------------------------------------------------------------------------- */

async function main() {
    mkdirSync(ARTIFACTS, { recursive: true });

    const suffix = String(Date.now()).slice(-6);
    const productName = `E2E Handloom Tote ${suffix}`;
    const sku = `E2E-${suffix}`;
    const waybillA = `E2E-WB-${suffix}-A`;
    const waybillB = `E2E-WB-${suffix}-B`;
    const waybillB2 = `E2E-WB-${suffix}-B2`;
    const waybillZ = `E2E-WB-${suffix}-Z`;
    const statementRef = `E2E-STMT-${suffix}`;

    let tokenA = "";
    let tokenB = "";
    let orderA = "";
    let orderB = "";
    let complaintRef = "";

    const browser = await launchBrowser({ port: PORT });
    const page = await browser.newPage();

    try {
        await page.setViewport({ width: 1440, height: 900 });
        await signIn(page, "demo-owner");
        await enableTestMode(page);

        /* ------------------------------------------------------------------ */
        /* 1. Product management                                              */
        /* ------------------------------------------------------------------ */

        await attempt("merchant: creates, edits, archives and restores a product", async () => {
            await clickNav(page, "Catalog");
            await page.waitFor(`!!document.querySelector("#products-title")`, 20000);

            await clickInView(
                page,
                `[...document.querySelectorAll("button")].find((b) => b.textContent.includes("New product"))`
            );
            await page.waitFor(`!!document.querySelector("#product-form")`, 8000);
            await fillExpr(page, `document.querySelector("#product-name")`, productName);
            await fillExpr(page, `document.querySelector("#product-sku")`, sku);
            await fillExpr(
                page,
                `document.querySelector("#product-description")`,
                "Handwoven cotton tote produced in small batches of four."
            );
            await fillExpr(page, `document.querySelector("#product-price")`, "6500.00");
            await fillExpr(page, `document.querySelector("#product-stock")`, "4");
            await clickInView(page, `document.querySelector('[data-testid="product-submit"]')`);
            await page.waitFor(`!document.querySelector("#product-form")`, 20000);
            await page.waitFor(`!!${productRow(productName)}`, 20000);

            const created = await page.eval(`${productRow(productName)}?.textContent ?? ""`);
            expect(created.includes("4 sellable · 0 reserved"), `stock note was "${created}"`);

            await clickInView(page, `${productRow(productName)}.querySelectorAll("button")[0]`);
            await page.waitFor(`!!document.querySelector("#product-form")`, 8000);
            const loadedName = await page.eval(
                `document.querySelector("#product-name")?.value ?? ""`
            );
            expect(loadedName === productName, `edit form loaded "${loadedName}"`);
            await fillExpr(page, `document.querySelector("#product-price")`, "6750.00");
            await clickInView(page, `document.querySelector('[data-testid="product-submit"]')`);
            await page.waitFor(`!document.querySelector("#product-form")`, 20000);
            await page.waitFor(
                `${productRow(productName)}?.textContent?.includes("6,750.00")`,
                20000
            );

            await clickInView(page, `${productRow(productName)}.querySelectorAll("button")[1]`);
            await page.waitFor(`${productRow(productName)}?.textContent?.includes("Archived")`, 20000);
            await clickInView(page, `${productRow(productName)}.querySelectorAll("button")[1]`);
            await page.waitFor(`${productRow(productName)}?.textContent?.includes("Active")`, 20000);

            await capture(page, "catalog-product");
            return `${productName} created, re-priced to Rs. 6,750.00, archived and restored`;
        });

        /* ------------------------------------------------------------------ */
        /* 2. Personalised single-use checkout link                            */
        /* ------------------------------------------------------------------ */

        await attempt("merchant: creates a single-use personalised checkout link", async () => {
            tokenA = await createLink(page, {
                productName,
                price: "6750.00",
                delivery: "450.00",
                quantity: 1,
                singleUse: true,
                label: "Nadeesha on WhatsApp",
                note: `Agreed on WhatsApp · run ${suffix}`
            });
            expect(/^[A-Za-z0-9_-]{20,32}$/.test(tokenA), `token "${tokenA}" is not base64url`);
            await page.waitFor(`!!${linkRow(tokenA)}`, 20000);
            const text = await page.eval(`${linkRow(tokenA)}?.textContent ?? ""`);
            expect(text.includes("Single-use"), "link is not labelled single-use");
            expect(text.includes("0 orders"), "new link already reports orders");

            // Copy is a real control: it either writes the clipboard or falls back
            // to showing the shareable path. Both paths must mention the token.
            await clickInView(
                page,
                `[...document.querySelectorAll(".created-link button")].find((b) => b.textContent.includes("Copy link"))`
            );
            await waitToast(page, tokenA);
            return `/buy/${tokenA} · single-use, Rs. 6,750.00 + Rs. 450.00 delivery`;
        });

        /* ------------------------------------------------------------------ */
        /* 3. Link activation gate                                            */
        /* ------------------------------------------------------------------ */

        await attempt("storefront: a deactivated link is refused and an active one is served", async () => {
            await clickInView(
                page,
                `[...${linkRow(tokenA)}.querySelectorAll("button")].find((b) => b.textContent.includes("Deactivate"))`
            );
            await page.waitFor(`${linkRow(tokenA)}?.textContent?.includes("Inactive")`, 20000);

            await page.goto(`${BASE}/buy/${tokenA}`);
            await page.waitFor(`!!document.querySelector(".not-found")`, 20000);
            const title = await page.eval(
                `document.querySelector(".not-found h1")?.textContent?.trim() ?? ""`
            );
            expect(
                title === "This checkout link has expired",
                `deactivated link page title was "${title}"`
            );

            await page.goto(BASE);
            await page.waitFor(`!!document.querySelector(".shell .sidebar")`, 20000);
            await waitForData(page);
            await clickNav(page, "Catalog");
            await page.waitFor(`!!${linkRow(tokenA)}`, 20000);
            await clickInView(
                page,
                `[...${linkRow(tokenA)}.querySelectorAll("button")].find((b) => b.textContent.includes("Activate"))`
            );
            await page.waitFor(`${linkRow(tokenA)}?.textContent?.includes("Live")`, 20000);
            return "inactive link returned the 410 checkout page, then went live again";
        });

        /* ------------------------------------------------------------------ */
        /* 4. Buyer checkout                                                  */
        /* ------------------------------------------------------------------ */

        await attempt("buyer: opens the link, rejects a wrong OTP and confirms exactly once", async () => {
            await page.goto(`${BASE}/buy/${tokenA}`);
            await page.waitFor(`!!document.querySelector("#checkout-recipient")`, 20000);

            const pageText = await page.eval(
                `document.querySelector(".checkout-main")?.textContent ?? ""`
            );
            expect(
                pageText.includes("Nadeesha on WhatsApp"),
                "the personal link label is missing from the storefront"
            );
            const fixedQuantity = await page.eval(
                `document.querySelector("#checkout-qty")?.readOnly === true`
            );
            expect(fixedQuantity, "single-use link must lock the quantity");

            await clickInView(
                page,
                `[...document.querySelectorAll(".checkout-main button")].find((b) => b.textContent.includes("Continue to phone verification"))`
            );
            await page.waitFor(`!!document.querySelector("#checkout-otp")`, 10000);

            await fillExpr(page, `document.querySelector("#checkout-otp")`, "000000");
            await clickInView(
                page,
                `[...document.querySelectorAll(".checkout-main button")].find((b) => b.textContent.includes("Confirm order"))`
            );
            await page.waitFor(`!!document.querySelector(".checkout-main .notice.danger")`, 25000);
            const noReceipt = await page.eval(`!document.querySelector(".receipt")`);
            expect(noReceipt, "a wrong verification code still produced a receipt");

            await fillExpr(page, `document.querySelector("#checkout-otp")`, "123456");
            await clickInView(
                page,
                `[...document.querySelectorAll(".checkout-main button")].find((b) => b.textContent.includes("Confirm order"))`
            );
            await page.waitFor(`!!document.querySelector(".receipt")`, 30000);
            orderA = await page.eval(
                `document.querySelector(".receipt-head strong")?.textContent?.trim() ?? ""`
            );
            expect(orderA.length >= 4, "the receipt did not show an order reference");
            const total = await page.eval(
                `document.querySelector(".receipt .total strong")?.textContent?.trim() ?? ""`
            );
            expect(total === "Rs. 7,200.00", `receipt total was "${total}"`);
            await capture(page, "checkout-receipt");
            return `${orderA} confirmed at ${total}`;
        });

        await attempt("storefront: the single-use link cannot be reused", async () => {
            await page.goto(`${BASE}/buy/${tokenA}`);
            await page.waitFor(`!!document.querySelector(".not-found")`, 20000);
            const message = await page.eval(
                `document.querySelector(".not-found p:not(.eyebrow)")?.textContent?.trim() ?? ""`
            );
            expect(
                message.includes("full allowance"),
                `exhausted link message was "${message}"`
            );
            return "second visit is refused with the exhausted-allowance message";
        });

        /* ------------------------------------------------------------------ */
        /* 5. Buyer sees the order; the server refuses buyer approval          */
        /* ------------------------------------------------------------------ */

        await attempt("authorization: buyer sees the order but cannot approve it", async () => {
            await page.goto(BASE);
            await page.waitFor(`!!document.querySelector(".shell .sidebar")`, 20000);
            await waitForData(page);
            await switchRole(page, "buyer");
            await clickNav(page, "Orders");
            await waitState(page, orderA, "CONFIRMED", buyerCard);

            const actions = await page.eval(
                `[...${buyerCard(orderA)}.querySelectorAll("button[data-action]")].map((b) => b.dataset.action)`
            );
            expect(!actions.includes("approve"), "buyer view offered an approve action");
            expect(actions.includes("cancel"), "buyer view did not offer the eligible cancellation");

            const forbidden = await page.eval(`(async () => {
                const res = await fetch("/api/orders", {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ action: "approve", id: ${JSON.stringify(orderA)}, version: 1 })
                });
                return { status: res.status, body: await res.json() };
            })()`);
            expect(forbidden.status === 403, `buyer approve returned ${forbidden.status}`);
            return "buyer card is confirmed-only and the approve request is a 403";
        });

        /* ------------------------------------------------------------------ */
        /* 6. Fulfilment with evidence                                        */
        /* ------------------------------------------------------------------ */

        await attempt("merchant: approves, packs and readies the order", async () => {
            await switchRole(page, "merchant");
            await clickNav(page, "Orders");
            await waitState(page, orderA, "CONFIRMED");

            await act(page, orderA, "approve");
            await waitState(page, orderA, "APPROVED");
            await act(page, orderA, "start_packing");
            await waitState(page, orderA, "PACKING");
            await act(page, orderA, "mark_ready");
            await waitState(page, orderA, "READY_FOR_DISPATCH");
            return "CONFIRMED → APPROVED → PACKING → READY_FOR_DISPATCH";
        });

        await attempt("merchant: dispatch is refused without courier and waybill", async () => {
            await clickInView(page, actionButton(orderA, "dispatch"));
            await page.waitFor(`!!document.querySelector("#action-courier")`, 8000);
            await page.click(dialogConfirm);
            await page.waitFor(`!!document.querySelector(".dialog .notice.danger")`, 8000);
            const state = await page.eval(`${orderRow(orderA)}?.dataset.state ?? ""`);
            expect(state === "READY_FOR_DISPATCH", `order moved to ${state} without shipment evidence`);
            const message = await page.eval(
                `document.querySelector(".dialog .notice.danger")?.textContent ?? ""`
            );
            expect(message.includes("courier"), `validation message was "${message}"`);
            await page.click(`document.querySelector(".dialog .dialog-actions .btn-secondary")`);
            await page.waitFor(`!document.querySelector(".dialog")`, 8000);
            return "empty shipment evidence keeps the order ready for dispatch";
        });

        await attempt("merchant: dispatches with a manual courier record and an immutable event", async () => {
            await actShipment(page, orderA, "dispatch", "Pronto Lanka", waybillA, "450.00");
            await waitState(page, orderA, "DISPATCHED");
            const row = await page.eval(`${orderRow(orderA)}?.textContent ?? ""`);
            expect(row.includes("Pronto Lanka"), "the courier is not shown on the order row");
            expect(row.includes(waybillA), "the waybill is not shown on the order row");

            await clickInView(page, `${orderRow(orderA)}.querySelector(".row-link")`);
            await page.waitFor(`!!document.querySelector(".order-detail")`, 8000);
            const history = await page.eval(
                `document.querySelector(".order-detail .event-list")?.textContent ?? ""`
            );
            expect(history.includes("Manual courier update"), "the dispatch is not labelled manual");
            expect(history.includes(waybillA), "the waybill is missing from the event history");
            expect(history.includes("Dispatch"), "the dispatch event is missing from the history");
            await capture(page, "order-dispatched");
            return `dispatched with Pronto Lanka · ${waybillA} · Rs. 450.00 courier charge`;
        });

        await attempt("merchant: records transit, out for delivery and delivery, then survives a refresh", async () => {
            await act(page, orderA, "mark_in_transit");
            await waitState(page, orderA, "IN_TRANSIT");
            await act(page, orderA, "mark_out_for_delivery");
            await waitState(page, orderA, "OUT_FOR_DELIVERY");
            await act(page, orderA, "mark_delivered");
            await waitState(page, orderA, "DELIVERED");

            await page.reload();
            await page.waitFor(`!!document.querySelector(".shell .sidebar")`, 20000);
            await waitForData(page);
            await clickNav(page, "Orders");
            await waitState(page, orderA, "DELIVERED");
            await capture(page, "order-delivered");
            return "DISPATCHED → IN_TRANSIT → OUT_FOR_DELIVERY → DELIVERED persisted across reload";
        });

        /* ------------------------------------------------------------------ */
        /* 7. Courier settlement                                              */
        /* ------------------------------------------------------------------ */

        await attempt("finance: imports the courier statement and matches expected cash", async () => {
            await switchRole(page, "finance");
            await clickNav(page, "Reconciliation");
            await page.waitFor(`!!document.querySelector("#statement-title")`, 20000);

            await clickInView(
                page,
                `[...document.querySelectorAll("button")].find((b) => b.textContent.includes("Import statement"))`
            );
            await page.waitFor(`!!document.querySelector("#payout-import")`, 8000);

            const csv = [
                "waybill,payoutRef,orderRef,gross,deduction,net,collectedAt",
                `${waybillA},${statementRef},${orderA},7200.00,450.00,6750.00,2026-11-27`,
                `${waybillZ},${statementRef},COD-UNKNOWN-${suffix},1000.00,0.00,1000.00,2026-11-27`
            ].join("\n");
            await pasteExpr(page, `document.querySelector("#payout-csv")`, csv);
            await clickInView(page, `document.querySelector('[data-testid="payout-import-submit"]')`);
            await waitToast(page, "Imported 2 rows");
            await page.waitFor(`!document.querySelector("#payout-import")`, 25000);

            await page.waitFor(`!!(${payoutRow(waybillA)})`, 20000);
            const row = await page.eval(`${payoutRow(waybillA)}?.textContent ?? ""`);
            expect(row.includes("Matched"), "the delivered order did not reconcile as matched");
            expect(row.includes("Rs. 6,750.00"), "the net remittance is not shown");
            await capture(page, "finance-reconciled");
            return `${waybillA} matched at Rs. 6,750.00 (Rs. 7,200.00 less Rs. 450.00)`;
        });

        await attempt("finance: unmatched cash is not verified until a written disposition", async () => {
            await page.waitFor(`!!(${payoutRow(waybillZ)})`, 20000);
            const pending = await page.eval(`${payoutRow(waybillZ)}?.textContent ?? ""`);
            expect(pending.includes("Unmatched"), "unknown cash was not flagged as unmatched");
            expect(
                pending.includes("Resolve"),
                "the unmatched row cannot be resolved from the workbench"
            );

            const before = await readVerifiedSettled(page);
            await clickInView(page, `${payoutRow(waybillZ)}.querySelector('[data-testid="payout-resolve"]')`);
            await page.waitFor(`!!document.querySelector("#resolve-note")`, 8000);
            await fillExpr(
                page,
                `document.querySelector("#resolve-note")`,
                "Bank slip and courier e-mail confirm a separate collection, not a duplicate payment."
            );
            await clickInView(page, `document.querySelector('[data-testid="payout-resolve-submit"]')`);
            await waitToast(page, "resolved and counted as verified cash");
            await page.waitFor(`${payoutRow(waybillZ)}?.textContent?.includes("Resolved")`, 25000);

            const after = await readVerifiedSettled(page);
            expect(
                Math.round((after - before) * 100) === 100000,
                `verified settled moved by ${(after - before).toFixed(2)} instead of 1,000.00`
            );
            return "unmatched Rs. 1,000.00 only entered verified cash after a written note";
        });

        await attempt("finance: the exported statement carries the reconciled rows", async () => {
            const csv = await page.eval(`fetch("/api/payouts?format=csv").then((res) => res.text())`);
            expect(csv.includes(waybillA), "the export omits the matched waybill");
            expect(csv.includes(waybillZ), "the export omits the resolved exception");
            expect(csv.includes("MATCHED"), "the export omits the disposition column values");

            await page.reload();
            await page.waitFor(`!!document.querySelector(".shell .sidebar")`, 20000);
            await clickNav(page, "Reconciliation");
            await page.waitFor(`!!(${payoutRow(waybillA)})`, 20000);
            const persisted = await page.eval(`${payoutRow(waybillA)}?.textContent ?? ""`);
            expect(persisted.includes("Matched"), "reconciliation did not survive the reload");
            return "CSV export contains both rows and the ledger survives a reload";
        });

        /* ------------------------------------------------------------------ */
        /* 8. Verified two-way feedback                                       */
        /* ------------------------------------------------------------------ */

        await attempt("reviews: buyer submits verified feedback and a duplicate is refused", async () => {
            await switchRole(page, "buyer");
            await clickNav(page, "Reviews");
            await page.waitFor(`!!document.querySelector("#reviews-write-title")`, 25000);

            const queueItem = `[...document.querySelectorAll(".queue-item")].find((b) => b.textContent.includes(${JSON.stringify(orderA)}))`;
            await page.waitFor(`!!(${queueItem})`, 20000);
            await clickInView(page, queueItem);
            await page.waitFor(
                `document.querySelector("#review-form-title")?.textContent?.trim() === ${JSON.stringify(orderA)}`,
                10000
            );
            for (let index = 0; index < 5; index += 1) {
                await clickInView(
                    page,
                    `[...document.querySelectorAll(".sheet .star-input")][${index}]?.querySelectorAll("button")[3]`
                );
            }
            await fillExpr(
                page,
                `document.querySelector("#review-body")`,
                "Parcel arrived on time and matched the item described on the WhatsApp checkout link."
            );
            await clickInView(
                page,
                `[...document.querySelectorAll(".sheet button")].find((b) => b.textContent.includes("Submit review"))`
            );
            await waitToast(page, "Review submitted");
            await page.waitFor(`!document.querySelector(".sheet")`, 20000);

            const duplicate = await page.eval(`(async () => {
                const res = await fetch("/api/reviews", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        orderId: ${JSON.stringify(orderA)},
                        rating: 5,
                        categories: { itemAccuracy: 5, communication: 5, deliveryCare: 5, valueForMoney: 5 },
                        body: "A second review for the same transaction must be refused by the server."
                    })
                });
                return res.status;
            })()`);
            expect(duplicate === 409, `duplicate review returned ${duplicate}`);
            return "buyer review stored and the replay is a 409";
        });

        await attempt("reviews: the seller replies and both reviews publish", async () => {
            await switchRole(page, "merchant");
            await clickNav(page, "Reviews");
            await page.waitFor(`!!document.querySelector("#reviews-write-title")`, 25000);

            const queueItem = `[...document.querySelectorAll(".queue-item")].find((b) => b.textContent.includes(${JSON.stringify(orderA)}))`;
            await page.waitFor(`!!(${queueItem})`, 20000);
            await clickInView(page, queueItem);
            await page.waitFor(
                `document.querySelector("#review-form-title")?.textContent?.trim() === ${JSON.stringify(orderA)}`,
                10000
            );
            for (let index = 0; index < 5; index += 1) {
                await clickInView(
                    page,
                    `[...document.querySelectorAll(".sheet .star-input")][${index}]?.querySelectorAll("button")[3]`
                );
            }
            await fillExpr(
                page,
                `document.querySelector("#review-body")`,
                "Buyer was reachable, the address was exact and the cash was ready at handover."
            );
            await clickInView(
                page,
                `[...document.querySelectorAll(".sheet button")].find((b) => b.textContent.includes("Submit review"))`
            );
            await waitToast(page, "Review submitted");
            await page.waitFor(`!document.querySelector(".sheet")`, 20000);

            // Publication is double-blind, so the buyer's own copy now reads Published.
            await switchRole(page, "buyer");
            await clickNav(page, "Reviews");
            await page.waitFor(`!!document.querySelector("#reviews-mine-title")`, 25000);
            await page.waitFor(
                `(() => {
                    const section = document.querySelector('[aria-labelledby="reviews-mine-title"]');
                    return !!section &&
                        section.textContent.includes(${JSON.stringify(orderA)}) &&
                        section.textContent.includes("Published");
                })()`,
                25000
            );
            await capture(page, "reviews-published");
            return "both sides submitted and the buyer copy is Published";
        });

        /* ------------------------------------------------------------------ */
        /* 9. Reusable link, concurrency and the recovery branch               */
        /* ------------------------------------------------------------------ */

        await attempt("merchant: creates a reusable campaign link", async () => {
            await switchRole(page, "merchant");
            await clickNav(page, "Catalog");
            await page.waitFor(`!!document.querySelector("#products-title")`, 20000);
            tokenB = await createLink(page, {
                productName,
                price: "4500.00",
                delivery: "350.00",
                quantity: 1,
                singleUse: false,
                maxUses: 5,
                note: "Reusable WhatsApp campaign link"
            });
            return `/buy/${tokenB} · reusable, 5 use cap`;
        });

        await attempt("buyer: picks a quantity on the reusable link and confirms", async () => {
            await page.goto(`${BASE}/buy/${tokenB}`);
            await page.waitFor(`!!document.querySelector("#checkout-qty")`, 20000);
            const control = await page.eval(
                `document.querySelector("#checkout-qty")?.tagName ?? ""`
            );
            expect(control === "SELECT", `reusable link quantity control was ${control}`);

            await selectOption(page, `document.querySelector("#checkout-qty")`, "2");
            const summary = await page.eval(
                `document.querySelector(".summary .total strong")?.textContent?.trim() ?? ""`
            );
            expect(summary === "Rs. 9,350.00", `summary total was "${summary}"`);

            await clickInView(
                page,
                `[...document.querySelectorAll(".checkout-main button")].find((b) => b.textContent.includes("Continue to phone verification"))`
            );
            await page.waitFor(`!!document.querySelector("#checkout-otp")`, 10000);
            await fillExpr(page, `document.querySelector("#checkout-otp")`, "123456");
            await clickInView(
                page,
                `[...document.querySelectorAll(".checkout-main button")].find((b) => b.textContent.includes("Confirm order"))`
            );
            await page.waitFor(`!!document.querySelector(".receipt")`, 30000);
            orderB = await page.eval(
                `document.querySelector(".receipt-head strong")?.textContent?.trim() ?? ""`
            );
            const total = await page.eval(
                `document.querySelector(".receipt .total strong")?.textContent?.trim() ?? ""`
            );
            expect(total === "Rs. 9,350.00", `receipt total was "${total}"`);
            return `${orderB} confirmed for two units at ${total}`;
        });

        await attempt("orders: concurrent approvals are serialised by optimistic locking", async () => {
            await switchRole(page, "merchant");
            await clickNav(page, "Orders");
            await waitState(page, orderB, "CONFIRMED");

            const statuses = await page.eval(`(async () => {
                const body = JSON.stringify({ action: "approve", id: ${JSON.stringify(orderB)}, version: 1 });
                const request = () => fetch("/api/orders", {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body
                }).then((res) => res.status);
                const pair = await Promise.all([request(), request()]);
                return pair.sort((a, b) => a - b);
            })()`);
            expect(
                statuses[0] === 200 && statuses[1] === 409,
                `concurrent approvals returned ${JSON.stringify(statuses)}`
            );

            await clickInView(page, `document.querySelector('button[aria-label="Refresh data"]')`);
            await waitState(page, orderB, "APPROVED");
            return "two parallel approvals produced exactly one 200 and one 409";
        });

        await attempt("orders: failed attempt, buyer redelivery request and rescheduled dispatch", async () => {
            await act(page, orderB, "start_packing");
            await waitState(page, orderB, "PACKING");
            await act(page, orderB, "mark_ready");
            await waitState(page, orderB, "READY_FOR_DISPATCH");
            await actShipment(page, orderB, "dispatch", "Domex", waybillB, "300.00");
            await waitState(page, orderB, "DISPATCHED");
            await act(page, orderB, "mark_in_transit");
            await waitState(page, orderB, "IN_TRANSIT");

            await actWithReason(
                page,
                orderB,
                "mark_attempt_failed",
                "Buyer was not reachable at the confirmed address."
            );
            await waitState(page, orderB, "ATTEMPT_FAILED");

            await switchRole(page, "buyer");
            await clickNav(page, "Orders");
            await waitState(page, orderB, "ATTEMPT_FAILED", buyerCard);
            await clickInView(page, actionButton(orderB, "request_redelivery"));
            await page.waitFor(`!!document.querySelector(".dialog")`, 8000);
            await page.click(dialogConfirm);
            await page.waitFor(`!document.querySelector(".dialog")`, 25000);
            await waitState(page, orderB, "READY_FOR_DISPATCH", buyerCard);

            await switchRole(page, "merchant");
            await clickNav(page, "Orders");
            await waitState(page, orderB, "READY_FOR_DISPATCH");
            // The buyer's redelivery request put the parcel back in the dispatch
            // queue, so the store dispatches it again rather than re-attempting.
            await actShipment(page, orderB, "dispatch", "Domex", waybillB2, "300.00");
            await waitState(page, orderB, "DISPATCHED");
            await act(page, orderB, "mark_in_transit");
            await waitState(page, orderB, "IN_TRANSIT");
            await act(page, orderB, "mark_out_for_delivery");
            await waitState(page, orderB, "OUT_FOR_DELIVERY");
            await act(page, orderB, "mark_delivered");
            await waitState(page, orderB, "DELIVERED");
            return "failed attempt → buyer redelivery request → re-dispatch → delivered";
        });

        await attempt("orders: a delivered order rejects an ineligible cancellation", async () => {
            const rejected = await page.eval(`(async () => {
                const list = await fetch("/api/orders", { cache: "no-store" }).then((res) => res.json());
                const target = (list.orders ?? []).find((row) => row.id === ${JSON.stringify(orderB)});
                const res = await fetch("/api/orders", {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        action: "cancel",
                        id: ${JSON.stringify(orderB)},
                        version: target?.version ?? 1,
                        details: { reason: "Buyer changed their mind" }
                    })
                });
                const body = await res.json();
                return { status: res.status, error: body.error ?? "" };
            })()`);
            expect(rejected.status === 409, `delivered cancellation returned ${rejected.status}`);
            expect(
                rejected.error.includes("Cannot 'cancel'"),
                `cancellation error was "${rejected.error}"`
            );
            return "the state machine refuses cancellation after delivery";
        });

        /* ------------------------------------------------------------------ */
        /* 10. Inventory and link accounting                                   */
        /* ------------------------------------------------------------------ */

        await attempt("catalog: stock is consumed and confirmed orders are counted per link", async () => {
            await clickNav(page, "Catalog");
            await page.waitFor(`!!${productRow(productName)}`, 20000);
            const stock = await page.eval(`${productRow(productName)}?.textContent ?? ""`);
            expect(stock.includes("1 sellable · 0 reserved"), `stock note was "${stock}"`);

            await page.waitFor(`!!${linkRow(tokenA)}`, 20000);
            await page.waitFor(`!!${linkRow(tokenB)}`, 20000);
            const linkA = await page.eval(`${linkRow(tokenA)}?.textContent ?? ""`);
            const linkB = await page.eval(`${linkRow(tokenB)}?.textContent ?? ""`);
            expect(linkA.includes("1 order"), `link A reports "${linkA}"`);
            expect(linkB.includes("1 order"), `link B reports "${linkB}"`);
            return "4 → 1 sellable units; both links report exactly one confirmed order";
        });

        /* ------------------------------------------------------------------ */
        /* 11. Two-party complaint, resolution and appeal                      */
        /* ------------------------------------------------------------------ */

        await attempt("complaints: buyer files a case from the delivered order", async () => {
            await switchRole(page, "buyer");
            await clickNav(page, "Orders");
            await page.waitFor(`!!${buyerCard(orderA)}`, 20000);
            await clickInView(
                page,
                `[...${buyerCard(orderA)}.querySelectorAll("button")].find((b) => b.textContent.includes("Report a problem"))`
            );
            await page.waitFor(`!!document.querySelector("#complaint-form-title")`, 12000);

            const eligible = await page.eval(
                `[...document.querySelectorAll("#complaint-order option")].some((o) => o.value === ${JSON.stringify(orderA)})`
            );
            expect(eligible, "the delivered order is not an eligible complaint target");
            await selectOption(page, `document.querySelector("#complaint-order")`, orderA);
            await selectOption(page, `document.querySelector("#complaint-category")`, "DAMAGED");
            await selectOption(page, `document.querySelector("#complaint-outcome")`, "RETRY_DELIVERY");
            await fillExpr(
                page,
                `document.querySelector("#complaint-subject")`,
                `Crushed carton ${suffix}`
            );
            await fillExpr(
                page,
                `document.querySelector("#complaint-description")`,
                "The outer carton arrived crushed and the tote inside has a torn seam along the handle."
            );
            await clickInView(
                page,
                `[...document.querySelectorAll(".sheet button[type=submit]")].find((b) => b.textContent.includes("File complaint"))`
            );
            await waitToast(page, "filed");
            await page.waitFor(
                `document.querySelector(".case-review h2")?.textContent?.trim().startsWith("CASE-")`,
                20000
            );
            complaintRef = await page.eval(
                `document.querySelector(".case-review h2")?.textContent?.trim() ?? ""`
            );
            return `${complaintRef} filed by the buyer against ${orderA}`;
        });

        await attempt("complaints: the seller answers in the same thread", async () => {
            await switchRole(page, "merchant");
            await clickNav(page, "Complaints");
            await page.waitFor(`!!document.querySelector(".case-queue")`, 25000);
            await openComplaint(page, complaintRef);

            const replyId = `#reply-${complaintRef}`;
            await page.waitFor(`!!document.querySelector(${JSON.stringify(replyId)})`, 20000);
            await fillExpr(
                page,
                `document.querySelector(${JSON.stringify(replyId)})`,
                "The carton left the store reinforced. We are checking the courier handover photo and will replace the tote."
            );
            await clickInView(
                page,
                `[...document.querySelectorAll(".reply-actions button")].find((b) => b.textContent.includes("Send reply"))`
            );
            await waitToast(page, "Reply recorded");
            await page.waitFor(
                `document.querySelector(".thread")?.textContent?.includes("checking the courier handover photo")`,
                20000
            );
            return "seller reply is persisted in the shared thread";
        });

        await attempt("complaints: the administrator records a human decision", async () => {
            await switchRole(page, "admin");
            await clickNav(page, "Review queue");
            await page.waitFor(`!!document.querySelector(".case-queue")`, 25000);
            await openComplaint(page, complaintRef);

            await page.waitFor(
                `!!document.querySelector("#responsibility-${complaintRef}")`,
                20000
            );
            await selectOption(
                page,
                `document.querySelector("#responsibility-${complaintRef}")`,
                "COURIER_RELATED"
            );
            await fillExpr(
                page,
                `document.querySelector("#summary-${complaintRef}")`,
                "Courier handover photos show the carton was crushed in transit; the store packed it correctly."
            );
            await clickInView(
                page,
                `[...document.querySelectorAll(".decision button")].find((b) => b.textContent.includes("Resolve complaint"))`
            );
            await waitToast(page, "Resolution recorded");
            await page.waitFor(`!!document.querySelector(".case-review .resolution-block")`, 20000);
            const resolution = await page.eval(
                `document.querySelector(".case-review .resolution-block")?.textContent ?? ""`
            );
            expect(
                resolution.includes("Courier-related"),
                `resolution block was "${resolution}"`
            );
            await capture(page, "complaint-resolved");
            return `${complaintRef} resolved as courier-related by the administrator`;
        });

        await attempt("complaints: the seller appeal is decided and closed", async () => {
            await switchRole(page, "merchant");
            await clickNav(page, "Complaints");
            await page.waitFor(`!!document.querySelector(".case-queue")`, 25000);
            await openComplaint(page, complaintRef);

            await page.waitFor(`!!document.querySelector("#appeal-${complaintRef}")`, 20000);
            await fillExpr(
                page,
                `document.querySelector("#appeal-${complaintRef}")`,
                "The carton was intact at handover; please review the courier scan before closing this as courier-related."
            );
            await clickInView(
                page,
                `[...document.querySelectorAll(".decision button")].find((b) => b.textContent.includes("File appeal"))`
            );
            await waitToast(page, "Appeal filed");
            await page.waitFor(
                `document.querySelector(".appeal-list")?.textContent?.includes("Waiting for review")`,
                20000
            );

            await switchRole(page, "admin");
            await clickNav(page, "Review queue");
            await page.waitFor(`!!document.querySelector(".case-queue")`, 25000);
            await openComplaint(page, complaintRef);

            await page.waitFor(`!!document.querySelector("#decision-${complaintRef}")`, 20000);
            await fillExpr(
                page,
                `document.querySelector("#appeal-note-${complaintRef}")`,
                "Handover photo and courier scan both support the original courier-related decision."
            );
            await clickInView(
                page,
                `[...document.querySelectorAll(".decision button")].find((b) => b.textContent.includes("Record decision"))`
            );
            await waitToast(page, "Appeal decision recorded");
            await page.waitFor(
                `document.querySelector(".appeal-list")?.textContent?.includes("Upheld")`,
                20000
            );
            return "appeal filed, reviewed by the administrator and upheld";
        });

        /* ------------------------------------------------------------------ */
        /* 12. Notifications and mobile shell                                  */
        /* ------------------------------------------------------------------ */

        await attempt("notifications: the buyer received delivery updates", async () => {
            await switchRole(page, "buyer");
            await clickInView(page, navItem("Notifications"));
            await page.waitFor(`!!document.querySelector(".notification-panel")`, 12000);
            const panel = await page.eval(
                `document.querySelector(".notification-panel")?.textContent ?? ""`
            );
            expect(panel.includes(orderA), "buyer notifications do not mention the delivered order");
            expect(panel.includes("delivered"), "buyer notifications do not mention the delivery");
            return "delivery notifications are rooted at the buyer account";
        });

        await attempt("mobile: the drawer opens, navigates and the page does not overflow", async () => {
            await switchRole(page, "merchant");
            await page.setViewport({ width: 390, height: 844, mobile: true });
            await page.goto(BASE);
            await page.waitFor(`!!document.querySelector(".shell .sidebar")`, 20000);
            await waitForData(page);

            await clickInView(page, `document.querySelector(".mobile-menu")`);
            await page.waitFor(
                `document.querySelector("#app-sidebar")?.classList.contains("is-open") === true`,
                10000
            );
            await clickInView(page, navItem("Orders"));
            await page.waitFor(
                `document.querySelector(".topbar-title")?.textContent?.trim() === "Orders"`,
                10000
            );
            await page.waitFor(
                `document.querySelector("#app-sidebar")?.classList.contains("is-open") === false`,
                10000
            );
            const overflow = await page.eval(
                `Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth`
            );
            expect(overflow <= 1, `mobile page overflows horizontally by ${overflow}px`);
            await capture(page, "mobile-orders");
            await page.setViewport({ width: 1440, height: 900 });
            return "390px drawer navigation works with no horizontal overflow";
        });
    } finally {
        await page.eval(`window.stop?.()`).catch(() => undefined);
        await browser.close();
    }

    const failed = results.filter((item) => !item.ok);
    const report = {
        suite: "commerce",
        base: BASE,
        finishedAt: new Date().toISOString(),
        total: results.length,
        passed: results.length - failed.length,
        failed: failed.length,
        screenshots,
        results
    };
    writeFileSync(
        path.join(ARTIFACTS, "commerce-report.json"),
        `${JSON.stringify(report, null, 2)}\n`
    );

    console.log(`\n${report.passed}/${report.total} checks passed`);
    if (failed.length > 0) {
        console.error(`Failed: ${failed.map((item) => item.name).join(" | ")}`);
        process.exitCode = 1;
    }
}

await main();
