/**
 * Browser regression suite for the application shell (sidebar, navigation and
 * interactive controls). Every click is dispatched through the browser input
 * pipeline, so a control hidden under an overlay fails instead of passing.
 *
 *   npm run test:browser
 *
 * Requires a running production build (`npm run build && npm start`), Chrome,
 * and demo mode enabled (DEMO_MODE=true).
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { launchBrowser, sleep } from "./cdp.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const PORT = Number(process.env.CDP_PORT ?? 9333);
const EXPANDED = 232;
const COLLAPSED = 64;
const ARTIFACTS = path.join(import.meta.dirname, "artifacts");

const results = [];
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

const sel = {
    sidebar: `document.querySelector(".sidebar")`,
    shell: `document.querySelector(".shell")`,
    collapse: `document.querySelector(".collapse-btn")`,
    menu: `document.querySelector(".mobile-menu")`,
    closeBtn: `document.querySelector(".nav-close")`,
    scrim: `document.querySelector(".scrim:not(.sheet-scrim)")`,
    tooltip: `document.querySelector(".nav-tooltip")`,
    navLabels: `[...document.querySelectorAll(".sidebar-scroll > .nav-group:first-child .nav-item > span:not(.nav-count)")]`,
    navItems: `[...document.querySelectorAll(".nav-item")]`
};

const navItem = (label) =>
    `[...document.querySelectorAll(".nav-item")].find((b) => (b.querySelector("span:not(.nav-count)")?.textContent ?? b.textContent).trim() === ${JSON.stringify(label)})`;

const navLabels = (page) =>
    page.eval(`${sel.navLabels}.map((span) => span.textContent.trim())`);

const sidebarWidth = (page) =>
    page.eval(`Math.round(${sel.sidebar}.getBoundingClientRect().width)`);

const labelsRendered = (page) =>
    page.eval(`${sel.navLabels}.filter((span) => span.offsetParent !== null).length`);

const labelsTotal = (page) => page.eval(`${sel.navLabels}.length`);

const topbarTitle = (page) =>
    page.eval(`document.querySelector(".topbar-title")?.textContent?.trim() ?? ""`);

const ariaExpanded = (page, expr) => page.eval(`(${expr})?.getAttribute("aria-expanded")`);

const isDark = (page) => page.eval(`document.documentElement.dataset.theme === "dark"`);

async function waitForWidth(page, expected) {
    await page.waitFor(
        `Math.round(${sel.sidebar}.getBoundingClientRect().width) === ${expected}`,
        6000
    );
    // Let the 170ms grid transition finish, then confirm the width is stable.
    await sleep(240);
    const stable = await sidebarWidth(page);
    expect(stable === expected, `sidebar settled at ${stable}px instead of ${expected}px`);
    return `${stable}px`;
}

async function noHorizontalOverflow(page) {
    const overflow = await page.eval(
        `Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth`
    );
    expect(overflow <= 1, `page overflows horizontally by ${overflow}px`);
    return `overflow=${overflow}px`;
}

async function capture(page, name) {
    shotIndex += 1;
    const file = path.join(ARTIFACTS, `${String(shotIndex).padStart(2, "0")}-${name}.png`);
    await page.screenshot(file);
    return file;
}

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

/**
 * A demo role switch replaces the session cookie asynchronously. Waiting for
 * the user chip to show the new identity keeps every later view deterministic.
 */
const demoRoleNames = {
    merchant: "Kavindu Senanayake",
    finance: "Madhavi Perera",
    buyer: "Nadeesha Perera",
    admin: "Asha Mahendran"
};

async function switchRole(page, role) {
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

async function setTheme(page, theme) {
    await page.eval(`localStorage.setItem("cod-theme", ${JSON.stringify(theme)})`);
    await page.reload();
    await page.waitFor(`!!document.querySelector(".shell .sidebar")`, 20000);
    await page.waitFor(`document.documentElement.dataset.theme === ${JSON.stringify(theme)}`, 5000);
}

async function clickNav(page, label) {
    const result = await page.click(navItem(label));
    expect(result.ok, `nav item "${label}" was not clickable: ${result.reason}`);
    await sleep(200);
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

/** Marks rows created by this run so the operator views keep the seeded demo. */
async function enableTestMode(page) {
    const status = await page.eval(
        `fetch("/api/test-mode", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: true }) }).then((res) => res.status)`
    );
    expect(status === 200, `test mode endpoint returned ${status}`);
}

const queueRow = (text) =>
    `[...document.querySelectorAll(".case-row")].find((row) => row.textContent.includes(${JSON.stringify(text)}))`;

async function openComplaint(page, text) {
    const row = queueRow(text);
    await page.waitFor(`Boolean(${row})`, 12000);
    await clickInView(page, row);
    await page.waitFor(`!!document.querySelector(".case-review h2")`, 8000);
}

/* -------------------------------------------------------------------------- */
/* Desktop rail                                                               */
/* -------------------------------------------------------------------------- */

async function desktopRail(page) {
    await page.setViewport({ width: 1440, height: 900 });
    await page.waitFor(`window.innerWidth === 1440`, 5000);

    await attempt("regression: buyer on Orders can collapse and expand again", async () => {
        await clickNav(page, "Orders");
        const collapse = await page.click(sel.collapse);
        expect(collapse.ok, `collapse click failed: ${collapse.reason}`);
        await waitForWidth(page, COLLAPSED);
        const expand = await page.click(sel.collapse);
        expect(expand.ok, `expand click failed: ${expand.reason}`);
        await waitForWidth(page, EXPANDED);
        const visible = await labelsRendered(page);
        expect(visible === (await labelsTotal(page)), `${visible} labels returned`);
        return "232px -> 64px -> 232px with every label restored";
    });

    await attempt("desktop: expanded sidebar is 232px wide", async () => {
        const width = await waitForWidth(page, EXPANDED);
        return `${width}, labels=${await labelsRendered(page)}/${await labelsTotal(page)}`;
    });

    await attempt("desktop: collapse toggle is visible and expanded", async () => {
        const rect = await page.rect(sel.collapse);
        expect(rect?.visible, "collapse toggle is not visible");
        expect(rect.hitSelf, `collapse toggle is covered by ${rect.hit}`);
        expect(await ariaExpanded(page, sel.collapse) === "true", "aria-expanded is not true");
        return `${rect.width}x${rect.height} at ${rect.x},${rect.y}`;
    });

    await attempt("desktop: X close button is absent outside the mobile drawer", async () => {
        const exists = await page.eval(`Boolean(${sel.closeBtn})`);
        expect(!exists, "nav-close is rendered on desktop");
        return "absent";
    });

    let collapsedOk = false;
    await attempt("desktop: collapse click produces a 64px rail", async () => {
        const click = await page.click(sel.collapse);
        expect(click.ok, `collapse click failed: ${click.reason}`);
        const width = await waitForWidth(page, COLLAPSED);
        collapsedOk = true;
        return width;
    });

    await attempt("desktop: collapsed rail hides the navigation labels", async () => {
        const visible = await labelsRendered(page);
        expect(visible === 0, `${visible} navigation labels are still visible`);
        return `0 of ${await labelsTotal(page)} labels visible`;
    });

    await attempt("desktop: collapsed rail keeps a visible, hit-testable expand toggle", async () => {
        const rect = await page.rect(sel.collapse);
        expect(rect?.visible, "expand toggle is not visible");
        expect(rect.hitSelf, `expand toggle is covered by ${rect.hit}`);
        expect(await ariaExpanded(page, sel.collapse) === "false", "aria-expanded is not false");
        return `${rect.width}x${rect.height} at ${rect.x},${rect.y}`;
    });

    await attempt("desktop: collapsed icons expose an accessible name", async () => {
        const names = await page.eval(
            `${sel.navItems}.map((b) => b.getAttribute("aria-label") ?? b.textContent.trim())`
        );
        const missing = names.filter((name) => !name);
        expect(missing.length === 0, `${missing.length} icons have no name`);
        expect(names.every((name) => name.length > 0), "empty aria-label");
        return names.join(", ");
    });

    await capture(page, "desktop-rail-collapsed");

    await attempt("desktop: hovering a collapsed icon shows a tooltip", async () => {
        const hover = await page.hover(navItem("Orders"));
        expect(hover.ok, "could not hover the Orders icon");
        await page.waitFor(`!!${sel.tooltip}`, 4000);
        const text = await page.eval(`${sel.tooltip}.textContent.trim()`);
        expect(text === "Orders", `tooltip says "${text}"`);
        await capture(page, "desktop-rail-tooltip");
        return text;
    });

    await attempt("desktop: moving away hides the tooltip", async () => {
        await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 700, y: 400 });
        await page.waitFor(`!${sel.tooltip}`, 4000);
        return "hidden";
    });

    await attempt("desktop: focusing a collapsed icon shows the tooltip", async () => {
        await page.eval(`(${navItem("Orders")}).focus()`);
        await page.waitFor(`!!${sel.tooltip}`, 4000);
        const focused = await page.eval(`document.activeElement?.textContent?.trim()`);
        expect(focused === "Orders", `focus landed on "${focused}"`);
        return `tooltip for ${focused}`;
    });

    await attempt("desktop: keyboard Enter on the toggle expands the rail", async () => {
        await page.eval(`(${sel.collapse}).focus()`);
        await page.press("Enter");
        const width = await waitForWidth(page, EXPANDED);
        expect((await labelsRendered(page)) > 0, "labels are still hidden");
        return width;
    });

    await attempt("desktop: workspace fills the remaining width", async () => {
        // Measure against the layout viewport: a vertical scrollbar narrows it.
        const [side, work, viewport] = await page.eval(`[${sel.sidebar}.getBoundingClientRect().width, document.querySelector(".workspace").getBoundingClientRect().width, document.documentElement.clientWidth]`);
        expect(Math.abs(work - (viewport - side)) <= 2, `workspace is ${work}px next to a ${side}px rail inside a ${viewport}px viewport`);
        return `rail=${side}, workspace=${work}`;
    });

    await attempt("desktop: repeated toggling stays in sync", async () => {
        for (let round = 0; round < 6; round += 1) {
            const expected = round % 2 === 0 ? COLLAPSED : EXPANDED;
            const click = await page.click(sel.collapse);
            expect(click.ok, `toggle click failed on round ${round + 1}: ${click.reason}`);
            await waitForWidth(page, expected);
            const visible = await labelsRendered(page);
            if (expected === COLLAPSED) expect(visible === 0, `labels visible while collapsed (round ${round + 1})`);
            else expect(visible > 0, `labels hidden while expanded (round ${round + 1})`);
            const expanded = await ariaExpanded(page, sel.collapse);
            expect(expanded === String(expected === EXPANDED), `aria-expanded=${expanded} on round ${round + 1}`);
        }
        return "6 toggles, widths and labels matched every time";
    });

    await attempt("desktop: navigation works while expanded", async () => {
        await clickNav(page, "Orders");
        const title = await topbarTitle(page);
        expect(title === "Orders", `topbar title is "${title}"`);
        expect(await page.eval(`!!document.querySelector("main h1")`), "no page heading rendered");
        return title;
    });

    await attempt("desktop: collapse survives a page refresh", async () => {
        await page.click(sel.collapse);
        await waitForWidth(page, COLLAPSED);
        await page.reload();
        await page.waitFor(`!!document.querySelector(".shell .sidebar")`, 20000);
        const width = await waitForWidth(page, COLLAPSED);
        const rect = await page.rect(sel.collapse);
        expect(rect?.visible && rect.hitSelf, "toggle is not usable after refresh");
        return `${width} restored from preference`;
    });

    await attempt("desktop: navigation works while collapsed and keeps the rail", async () => {
        await clickNav(page, "Orders");
        const title = await topbarTitle(page);
        expect(title === "Orders", `topbar title is "${title}"`);
        expect((await sidebarWidth(page)) === COLLAPSED, "rail width changed after navigation");
        return `${title} at ${COLLAPSED}px`;
    });

    await attempt("desktop: expanding restores labels after navigation", async () => {
        await page.click(sel.collapse);
        await waitForWidth(page, EXPANDED);
        expect((await labelsRendered(page)) === (await labelsTotal(page)), "labels not fully restored");
        return "all labels visible";
    });

    await attempt("desktop: no horizontal overflow at 1440x900", () => noHorizontalOverflow(page));
    await capture(page, "desktop-expanded");
}

/* -------------------------------------------------------------------------- */
/* Roles                                                                      */
/* -------------------------------------------------------------------------- */

const navExpectations = {
    merchant: ["Overview", "Orders", "Complaints", "Reviews", "Catalog", "Finance"],
    finance: ["Overview", "Reconciliation", "Delivered orders"],
    buyer: ["Account", "Orders", "Complaints", "Reviews"],
    admin: ["Operations", "Review queue", "Moderation"]
};

async function roles(page) {
    for (const [role, expected] of Object.entries(navExpectations)) {
        await attempt(`${role}: navigation matches the role`, async () => {
            await switchRole(page, role);
            await page.waitFor(
                `${sel.navLabels}.map((span) => span.textContent.trim()).join("|") === ${JSON.stringify(expected.join("|"))}`,
                8000
            );
            const labels = await navLabels(page);
            expect(
                JSON.stringify(labels) === JSON.stringify(expected),
                `nav is ${JSON.stringify(labels)}`
            );
            return labels.join(" / ");
        });

        for (const label of expected) {
            await attempt(`${role}: "${label}" opens a view`, async () => {
                await clickNav(page, label);
                const title = await topbarTitle(page);
                expect(title === label, `topbar title is "${title}"`);
                const current = await page.eval(
                    `(${navItem(label)})?.getAttribute("aria-current")`
                );
                expect(current === "page", "aria-current is not set on the active item");
                expect(await page.eval(`!!document.querySelector("main h1")`), "no h1 rendered");
                return `${label} rendered`;
            });
        }
    }

    await attempt("buyer: sidebar preference is independent of the role", async () => {
        await switchRole(page, "buyer");
        const expanded = (await sidebarWidth(page)) === EXPANDED;
        expect(expanded, "sidebar collapsed after a role change");
        await page.click(sel.collapse);
        await waitForWidth(page, COLLAPSED);
        await switchRole(page, "merchant");
        expect((await sidebarWidth(page)) === COLLAPSED, "collapse preference was lost on role switch");
        await page.click(sel.collapse);
        await waitForWidth(page, EXPANDED);
        return "collapsed state survived a role switch";
    });
}

/* -------------------------------------------------------------------------- */
/* Tablet                                                                     */
/* -------------------------------------------------------------------------- */

async function tablet(page) {
    await page.setViewport({ width: 1024, height: 768 });
    await page.waitFor(`window.innerWidth === 1024`, 5000);

    await attempt("tablet: rail is expanded and labelled", async () => {
        const width = await waitForWidth(page, EXPANDED);
        expect((await labelsRendered(page)) > 0, "labels are hidden");
        return width;
    });

    await attempt("tablet: toggle collapses and expands with real clicks", async () => {
        await page.click(sel.collapse);
        await waitForWidth(page, COLLAPSED);
        await page.click(sel.collapse);
        await waitForWidth(page, EXPANDED);
        return "64px then 232px";
    });

    await attempt("tablet: no horizontal overflow at 1024x768", () => noHorizontalOverflow(page));
}

/* -------------------------------------------------------------------------- */
/* Mobile drawer                                                              */
/* -------------------------------------------------------------------------- */

async function mobile(page) {
    await page.setViewport({ width: 390, height: 844, mobile: true });
    await page.waitFor(`window.innerWidth === 390`, 5000);
    await sleep(250);

    await attempt("mobile: sidebar starts off-canvas", async () => {
        const right = await page.eval(`${sel.sidebar}.getBoundingClientRect().right`);
        expect(right <= 1, `sidebar still occupies ${right}px on screen`);
        const menu = await page.rect(sel.menu);
        expect(menu?.visible && menu.hitSelf, "menu button is not usable");
        return `offscreen right=${Math.round(right)}px, menu ${menu.width}x${menu.height}`;
    });

    await attempt("mobile: X is only rendered while the drawer is open", async () => {
        expect(!(await page.eval(`Boolean(${sel.closeBtn})`)), "close button exists while closed");
        const open = await page.click(sel.menu);
        expect(open.ok, `menu click failed: ${open.reason}`);
        await page.waitFor(`!!${sel.sidebar}.classList.contains("is-open")`, 5000);
        await page.waitFor(`!!${sel.closeBtn}`, 5000);
        return "absent while closed, present while open";
    });

    await attempt("mobile: drawer shows full labels regardless of desktop rail state", async () => {
        expect((await labelsRendered(page)) > 0, "labels are hidden inside the drawer");
        const width = await sidebarWidth(page);
        expect(width === 264, `drawer width is ${width}px`);
        return `${width}px drawer, ${await labelsRendered(page)} labels`;
    });

    await attempt("mobile: drawer is not covered by the scrim", async () => {
        const rect = await page.rect(navItem("Orders"));
        expect(rect, "Orders nav item not found");
        expect(rect.hitSelf, `nav item is covered by ${rect.hit}`);
        const scrimRect = await page.rect(sel.scrim);
        expect(scrimRect?.visible, "scrim is missing");
        return `nav hit-test=${rect.hit}, scrim ${scrimRect.width}x${scrimRect.height}`;
    });

    await attempt("mobile: tapping a nav item navigates and closes the drawer", async () => {
        const click = await page.click(navItem("Orders"));
        expect(click.ok, `nav click failed: ${click.reason}`);
        await page.waitFor(`!${sel.sidebar}.classList.contains("is-open")`, 5000);
        const title = await topbarTitle(page);
        expect(title === "Orders", `topbar title is "${title}"`);
        expect(!(await page.eval(`Boolean(${sel.scrim})`)), "scrim remained after navigation");
        return "Orders opened, drawer and scrim closed";
    });

    await attempt("mobile: Escape closes the drawer and restores focus", async () => {
        await page.click(sel.menu);
        await page.waitFor(`!!${sel.sidebar}.classList.contains("is-open")`, 5000);
        const focused = await page.eval(`document.activeElement?.getAttribute("aria-label")`);
        expect(focused === "Close navigation", `focus moved to "${focused}"`);
        await page.press("Escape");
        await page.waitFor(`!${sel.sidebar}.classList.contains("is-open")`, 5000);
        const after = await page.eval(`document.activeElement?.getAttribute("aria-label")`);
        expect(after === "Open navigation", `focus returned to "${after}"`);
        return "closed via Escape, focus back on the menu button";
    });

    await attempt("mobile: X closes the drawer with a real pointer click", async () => {
        await page.click(sel.menu);
        await page.waitFor(`!!${sel.sidebar}.classList.contains("is-open")`, 5000);
        // Let the 170ms slide-in finish so hit testing targets the settled X.
        await sleep(320);
        const click = await page.click(sel.closeBtn);
        expect(click.ok, `close click failed: ${click.reason}`);
        await page.waitFor(`!${sel.sidebar}.classList.contains("is-open")`, 5000);
        expect(!(await page.eval(`Boolean(${sel.closeBtn})`)), "X remained after closing");
        return "clicked at " + `${Math.round(click.rect.x)},${Math.round(click.rect.y)}`;
    });

    await attempt("mobile: no horizontal overflow at 390x844", () => noHorizontalOverflow(page));
    await capture(page, "mobile-drawer-closed");
}

/* -------------------------------------------------------------------------- */
/* Resize and theme                                                           */
/* -------------------------------------------------------------------------- */

async function resizing(page) {
    await attempt("resize: collapsed desktop rail reappears after mobile round-trip", async () => {
        await page.setViewport({ width: 1440, height: 900 });
        await page.waitFor(`window.innerWidth === 1440`, 5000);
        await waitForWidth(page, EXPANDED);
        await page.click(sel.collapse);
        await waitForWidth(page, COLLAPSED);
        await page.setViewport({ width: 390, height: 844, mobile: true });
        await sleep(250);
        await page.click(sel.menu);
        await page.waitFor(`!!${sel.sidebar}.classList.contains("is-open")`, 5000);
        expect((await labelsRendered(page)) > 0, "collapsed desktop rail leaked into the mobile drawer");
        await page.click(sel.closeBtn);
        await page.setViewport({ width: 1440, height: 900 });
        await page.waitFor(`window.innerWidth === 1440`, 5000);
        await waitForWidth(page, COLLAPSED);
        const rect = await page.rect(sel.collapse);
        expect(rect?.visible && rect.hitSelf, "toggle is not usable after resizing back");
        await page.click(sel.collapse);
        await waitForWidth(page, EXPANDED);
        return "64px rail restored and expandable";
    });

    await attempt("resize: an open drawer closes when the viewport grows to desktop", async () => {
        await page.setViewport({ width: 390, height: 844, mobile: true });
        await sleep(250);
        const open = await page.click(sel.menu);
        expect(open.ok, `menu click failed: ${open.reason}`);
        await page.waitFor(`!!${sel.sidebar}.classList.contains("is-open")`, 5000);
        await page.setViewport({ width: 1440, height: 900 });
        await page.waitFor(`window.innerWidth === 1440`, 5000);
        await sleep(350);
        expect(!(await page.eval(`Boolean(${sel.scrim})`)), "scrim remained on the desktop layout");
        expect(!(await page.eval(`Boolean(${sel.closeBtn})`)), "X remained on the desktop layout");
        const rect = await page.rect(sel.collapse);
        expect(rect?.visible && rect.hitSelf, "toggle is blocked after resizing back");
        return "drawer closed, no scrim, toggle reachable";
    });
}

async function themes(page) {
    await attempt("theme: light is the starting state for a deterministic run", async () => {
        await setTheme(page, "light");
        const label = await page.eval(
            `document.querySelector('.icon-btn[aria-label^="Switch to"]')?.getAttribute("aria-label")`
        );
        expect(label === "Switch to dark theme", `toggle offers "${label}"`);
        return "light theme restored from the stored preference";
    });

    await attempt("theme: toggle switches to dark and survives collapse", async () => {
        const toDark = await page.click(
            `document.querySelector('.icon-btn[aria-label="Switch to dark theme"]')`
        );
        expect(toDark.ok, `dark toggle click failed: ${toDark.reason}`);
        await page.waitFor(`document.documentElement.dataset.theme === "dark"`, 5000);
        const toLight = await page.rect(`document.querySelector('.icon-btn[aria-label="Switch to light theme"]')`);
        expect(toLight?.visible, "toggle label did not flip to light");
        await page.click(sel.collapse);
        await waitForWidth(page, COLLAPSED);
        const rect = await page.rect(sel.collapse);
        expect(rect?.visible && rect.hitSelf, "dark theme hides the expand toggle");
        await page.click(sel.collapse);
        await waitForWidth(page, EXPANDED);
        return "dark theme rail toggles both ways";
    });

    await attempt("theme: dark preference survives a refresh with the rail intact", async () => {
        await page.reload();
        await page.waitFor(`!!document.querySelector(".shell .sidebar")`, 20000);
        await page.waitFor(`document.documentElement.dataset.theme === "dark"`, 5000);
        expect((await sidebarWidth(page)) === EXPANDED, "rail was not expanded after refresh");
        return "dark theme and expanded rail restored";
    });

    await capture(page, "desktop-dark");

    await attempt("theme: switching back to light keeps the rail usable", async () => {
        const toLight = await page.click(
            `document.querySelector('.icon-btn[aria-label="Switch to light theme"]')`
        );
        expect(toLight.ok, `light toggle click failed: ${toLight.reason}`);
        await page.waitFor(`document.documentElement.dataset.theme === "light"`, 5000);
        await page.click(sel.collapse);
        await waitForWidth(page, COLLAPSED);
        await page.click(sel.collapse);
        await waitForWidth(page, EXPANDED);
        return "light theme rail toggles both ways";
    });

    await attempt("theme: mobile drawer works in dark theme", async () => {
        const toDark = await page.click(
            `document.querySelector('.icon-btn[aria-label="Switch to dark theme"]')`
        );
        expect(toDark.ok, `dark toggle click failed: ${toDark.reason}`);
        await page.waitFor(`document.documentElement.dataset.theme === "dark"`, 5000);
        await page.setViewport({ width: 390, height: 844, mobile: true });
        await sleep(250);
        const open = await page.click(sel.menu);
        expect(open.ok, `menu click failed: ${open.reason}`);
        await page.waitFor(`!!${sel.sidebar}.classList.contains("is-open")`, 5000);
        const rect = await page.rect(navItem("Orders"));
        expect(rect?.hitSelf, `dark drawer nav is covered by ${rect?.hit}`);
        await page.click(navItem("Orders"));
        await page.waitFor(`!${sel.sidebar}.classList.contains("is-open")`, 5000);
        await page.setViewport({ width: 1440, height: 900 });
        await page.waitFor(`window.innerWidth === 1440`, 5000);
        await page.click(`document.querySelector('.icon-btn[aria-label="Switch to light theme"]')`);
        await page.waitFor(`document.documentElement.dataset.theme === "light"`, 5000);
        return "dark drawer navigated and closed";
    });
}

/* -------------------------------------------------------------------------- */
/* Complaints and reviews                                                     */
/* -------------------------------------------------------------------------- */

const evidencePng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64"
);

async function complaintsAndReviews(page) {
    await page.setViewport({ width: 1440, height: 900 });
    await page.waitFor(`window.innerWidth === 1440`, 5000);
    await switchRole(page, "merchant");
    await enableTestMode(page);

    const evidenceFile = path.join(ARTIFACTS, "handover-count.png");
    writeFileSync(evidenceFile, evidencePng);

    let sellerComplaint = "";
    let buyerComplaint = "";
    // A per-run subject keeps the buyer thread unambiguous: earlier runs' threads
    // stay listed in a reused demo database.
    const buyerSubject = `Seal arrived cut ${String(Date.now()).slice(-6)}`;

    await attempt("complaints: an order page opens the report form for that order", async () => {
        await clickNav(page, "Orders");
        const row = `[...document.querySelectorAll("table.orders tbody tr")].find((tr) => tr.textContent.includes("COD-1042"))`;
        await page.waitFor(`Boolean(${row})`, 8000);
        await clickInView(page, `(${row})?.querySelector(".row-link")`);
        await page.waitFor(
            `(${row})?.querySelector(".row-link")?.getAttribute("aria-expanded") === "true"`,
            5000
        );
        await clickInView(
            page,
            `[...((${row})?.querySelectorAll("button") ?? [])].find((b) => b.textContent.includes("Report issue"))`
        );
        await page.waitFor(`!!document.querySelector("#complaint-form-title")`, 5000);
        const preset = await page.eval(`document.querySelector("#complaint-order").value`);
        expect(preset === "COD-1042", `the form preselected ${preset}`);
        await capture(page, "complaints-report-form");
        return `form opened for ${preset}`;
    });

    await attempt("complaints: the seller files a complaint with category and outcome", async () => {
        await selectOption(page, `document.querySelector("#complaint-category")`, "PAYMENT_ISSUE");
        await selectOption(page, `document.querySelector("#complaint-outcome")`, "APOLOGY");
        await selectOption(page, `document.querySelector("#complaint-severity")`, "MEDIUM");
        await fillExpr(page, `document.querySelector("#complaint-subject")`, "Short cash handover");
        await fillExpr(
            page,
            `document.querySelector("#complaint-description")`,
            "The courier remitted less than the printed order total and the buyer has not settled the difference after two follow-up calls."
        );
        await clickInView(
            page,
            `[...document.querySelectorAll(".sheet button")].find((b) => b.textContent.includes("File complaint"))`
        );
        await page.waitFor(`!document.querySelector("#complaint-form-title")`, 8000);
        await page.waitFor(`!!document.querySelector(".case-review h2")`, 10000);
        sellerComplaint = await page.eval(`document.querySelector(".case-review h2").textContent.trim()`);
        expect(/^CASE-\d+$/.test(sellerComplaint), `the new reference is "${sellerComplaint}"`);
        const listed = await page.eval(`document.body.innerText.includes("Short cash handover")`);
        expect(listed, "the new complaint is missing from the seller queue");
        return sellerComplaint;
    });

    await attempt("notifications: the buyer is notified and the inbox opens the thread", async () => {
        await switchRole(page, "buyer");
        await clickInView(page, `document.querySelector(".notif-btn")`);
        await page.waitFor(`!!document.querySelector(".notification-panel")`, 5000);
        const target = `[...document.querySelectorAll(".notif-item")].find((item) => item.textContent.includes(${JSON.stringify(sellerComplaint)}))`;
        await page.waitFor(`Boolean(${target})`, 8000);
        const click = await page.click(target);
        expect(click.ok, `notification click failed: ${click.reason}`);
        await page.waitFor(
            `document.querySelector(".case-review h2")?.textContent?.trim() === ${JSON.stringify(sellerComplaint)}`,
            10000
        );
        return `inbox opened ${sellerComplaint}`;
    });

    await attempt("complaints: the buyer replies and attaches counter-evidence", async () => {
        await page.waitFor(`!!document.querySelector("#reply-${sellerComplaint}")`, 10000);
        await fillExpr(
            page,
            `document.querySelector("#reply-${sellerComplaint}")`,
            "The cash handed to the courier matched the printed total. I can share the receipt and the gate camera timestamp."
        );
        await clickInView(
            page,
            `[...document.querySelectorAll(".reply-actions button")].find((b) => b.textContent.includes("Send reply"))`
        );
        await page.waitFor(`document.querySelectorAll(".case-review .thread-item").length === 1`, 10000);
        await page.setFiles(`document.querySelector('.case-review input[type="file"]')`, [evidenceFile]);
        await page.waitFor(`document.querySelectorAll(".case-review .evidence-card").length === 1`, 12000);
        const state = await page.eval(
            `document.querySelector(".case-review .review-head-actions .pill")?.textContent?.trim()`
        );
        expect(state === "In review", `the complaint state is "${state}"`);
        const thumb = await page.eval(
            `document.querySelector(".case-review .evidence-thumb img")?.getAttribute("src") ?? ""`
        );
        expect(thumb.includes("/evidence/"), `the preview points at "${thumb}"`);
        await capture(page, "complaint-thread-evidence");
        return "reply recorded, 1 evidence file previewed, state In review";
    });

    await attempt("complaints: the buyer files their own complaint and picks the order", async () => {
        await clickInView(
            page,
            `[...document.querySelectorAll(".page-head-actions button")].find((b) => b.textContent.includes("Report an issue"))`
        );
        await page.waitFor(`!!document.querySelector("#complaint-form-title")`, 5000);
        await selectOption(page, `document.querySelector("#complaint-order")`, "COD-1042");
        await selectOption(page, `document.querySelector("#complaint-category")`, "DAMAGED");
        await selectOption(page, `document.querySelector("#complaint-outcome")`, "REFUND");
        await fillExpr(page, `document.querySelector("#complaint-subject")`, buyerSubject);
        await fillExpr(
            page,
            `document.querySelector("#complaint-description")`,
            "The outer seal was already cut when the parcel arrived and the inner sleeve was torn along one edge."
        );
        await clickInView(
            page,
            `[...document.querySelectorAll(".sheet button")].find((b) => b.textContent.includes("File complaint"))`
        );
        await page.waitFor(`!document.querySelector("#complaint-form-title")`, 8000);
        // The queue refreshes after filing, so open the new thread by its unique
        // subject instead of racing the panel's re-render.
        await openComplaint(page, buyerSubject);
        buyerComplaint = await page.eval(
            `document.querySelector(".case-review h2")?.textContent.trim() ?? null`
        );
        expect(/^CASE-\d+$/.test(buyerComplaint), `the buyer reference is "${buyerComplaint}"`);
        const listed = await page.eval(
            `document.body.innerText.includes(${JSON.stringify(buyerSubject)})`
        );
        expect(listed, "the buyer complaint is missing from the queue");
        return buyerComplaint;
    });

    await attempt("complaints: an administrator resolves with responsibility and summary", async () => {
        await switchRole(page, "admin");
        await clickNav(page, "Review queue");
        await openComplaint(page, buyerSubject);
        await page.waitFor(
            `document.querySelector(".case-review h2")?.textContent?.trim() === ${JSON.stringify(buyerComplaint)}`,
            8000
        );
        const assist = await page.eval(`document.querySelector(".ai-block")?.innerText ?? ""`);
        expect(/never assigns responsibility/i.test(assist), "the reviewer assistance disclaimer is missing");
        await selectOption(
            page,
            `document.querySelector("#responsibility-${buyerComplaint}")`,
            "COURIER_RELATED"
        );
        await fillExpr(
            page,
            `document.querySelector("#summary-${buyerComplaint}")`,
            "The courier scan shows the seal was cut after collection, so the replacement cost sits with the courier."
        );
        await clickInView(
            page,
            `[...document.querySelectorAll(".case-review .decision-actions button")].find((b) => b.textContent.includes("Resolve complaint"))`
        );
        await page.waitFor(
            `document.querySelector(".case-review .review-head-actions .pill")?.textContent?.trim() === "Resolved"`,
            12000
        );
        const resolution = await page.eval(`document.querySelector(".case-review .resolution-block")?.innerText ?? ""`);
        expect(/Courier-related/.test(resolution), `the resolution block says "${resolution}"`);
        await capture(page, "complaint-resolved");
        return "resolved as courier-related with a written summary";
    });

    await attempt("complaints: the buyer appeals and a human decides the appeal", async () => {
        await switchRole(page, "buyer");
        await clickNav(page, "Complaints");
        await openComplaint(page, buyerSubject);
        await page.waitFor(`!!document.querySelector("#appeal-${buyerComplaint}")`, 10000);
        await fillExpr(
            page,
            `document.querySelector("#appeal-${buyerComplaint}")`,
            "The delivery photo shows the cut seal before the parcel reached the buyer, so the courier scan should not settle it alone."
        );
        await clickInView(
            page,
            `[...document.querySelectorAll(".case-review .decision-actions button")].find((b) => b.textContent.includes("File appeal"))`
        );
        await page.waitFor(
            `document.querySelector(".case-review .review-head-actions .pill")?.textContent?.trim() === "Appealed"`,
            12000
        );

        await switchRole(page, "admin");
        await clickNav(page, "Review queue");
        await openComplaint(page, buyerSubject);
        await page.waitFor(`!!document.querySelector("#decision-${buyerComplaint}")`, 10000);
        await selectOption(page, `document.querySelector("#decision-${buyerComplaint}")`, "OVERTURNED");
        await page.waitFor(`!!document.querySelector("#appeal-responsibility-${buyerComplaint}")`, 5000);
        await selectOption(
            page,
            `document.querySelector("#appeal-responsibility-${buyerComplaint}")`,
            "SELLER_RELATED"
        );
        await fillExpr(
            page,
            `document.querySelector("#appeal-summary-${buyerComplaint}")`,
            "The store dispatch photo shows the sleeve already torn before handover, so the seller bears the replacement cost."
        );
        await fillExpr(
            page,
            `document.querySelector("#appeal-note-${buyerComplaint}")`,
            "Appeal granted: the dispatch evidence predates the courier scan relied on by the first decision."
        );
        await clickInView(
            page,
            `[...document.querySelectorAll(".case-review .decision-actions button")].find((b) => b.textContent.includes("Record decision"))`
        );
        await page.waitFor(
            `document.querySelector(".case-review .review-head-actions .pill")?.textContent?.trim() === "Resolved"`,
            12000
        );
        const appeals = await page.eval(`document.querySelector(".case-review .appeal-list")?.innerText ?? ""`);
        expect(/Overturned/.test(appeals), `the appeal list says "${appeals}"`);
        const resolution = await page.eval(`document.querySelector(".case-review .resolution-block")?.innerText ?? ""`);
        expect(/Seller-related/.test(resolution), `the resolution block says "${resolution}"`);
        await capture(page, "complaint-appeal-overturned");
        return "appealed, overturned with a new seller-related resolution";
    });

    await attempt("reviews: the seller rates a verified transaction and it publishes", async () => {
        await switchRole(page, "merchant");
        await clickNav(page, "Reviews");
        await page.waitFor(`!!document.querySelector("#reviews-write-title")`, 12000);
        const meta = await page.eval(`document.querySelector(".page-meta")?.innerText ?? ""`);
        expect(meta.includes("4.7/5"), `the published rating shows "${meta}"`);
        expect(await page.eval(`Boolean(document.querySelector("#reliability-title"))`), "buyer reliability is missing for the store");
        await clickInView(
            page,
            `[...document.querySelectorAll(".page-head-actions button")].find((b) => b.textContent.includes("Write a review"))`
        );
        await page.waitFor(`document.querySelector("#review-form-title")?.textContent?.trim() === "COD-1047"`, 5000);
        for (const label of ["Overall rating", "Communication", "Address clarity", "Availability", "Payment readiness"]) {
            await clickInView(
                page,
                `document.querySelector('.sheet [aria-label=${JSON.stringify(`${label}: 5 of 5`)}]')`
            );
        }
        await fillExpr(
            page,
            `document.querySelector("#review-body")`,
            "Buyer confirmed the delivery address early, answered the courier and had the exact cash ready at handover."
        );
        await clickInView(
            page,
            `[...document.querySelectorAll(".sheet-actions button")].find((b) => b.textContent.includes("Submit review"))`
        );
        await page.waitFor(`!document.querySelector("#review-form-title")`, 10000);
        await page.waitFor(
            `[...document.querySelectorAll(".review-card")].some((card) => card.textContent.includes("COD-1047"))`,
            10000
        );
        const card = await page.eval(
            `[...document.querySelectorAll(".review-card")].find((item) => item.textContent.includes("COD-1047"))?.innerText ?? ""`
        );
        expect(/Published/.test(card), `the new review card says "${card}"`);
        expect(/5\/5/.test(card), `the new review card has no rating: "${card}"`);
        expect(!(await page.eval(`document.body.innerText.includes("+94")`)), "a phone number is exposed on the reviews view");
        await capture(page, "reviews-merchant");
        return "COD-1047 seller feedback published, no private contact data";
    });

    await attempt("reviews: the store reports a buyer review into moderation", async () => {
        const buyerCard = `[...document.querySelectorAll(".review-card")].find((card) => card.textContent.includes("COD-1042") && (card.querySelector(".review-card-head .cell-sub")?.textContent ?? "").trim().startsWith("Buyer"))`;
        await page.waitFor(`Boolean(${buyerCard})`, 8000);
        await clickInView(
            page,
            `[...((${buyerCard})?.querySelectorAll(".review-actions button") ?? [])].find((b) => b.textContent.includes("Report"))`
        );
        await page.waitFor(`!!document.querySelector("#report-form-title")`, 5000);
        await selectOption(page, `document.querySelector("#report-reason")`, "FALSE_CLAIM");
        await fillExpr(
            page,
            `document.querySelector("#report-detail")`,
            "The attempt count in this feedback conflicts with the courier scan history for this waybill."
        );
        await clickInView(
            page,
            `[...document.querySelectorAll(".sheet-actions button")].find((b) => b.textContent.includes("Send report"))`
        );
        await page.waitFor(`!document.querySelector("#report-form-title")`, 8000);
        return "report queued for a human decision";
    });

    await attempt("reviews: moderation dismisses the report without hiding the review", async () => {
        await switchRole(page, "admin");
        await clickNav(page, "Moderation");
        const marker = "courier scan history for this waybill";
        const reportCard = `[...document.querySelectorAll(".moderation-card")].find((card) => card.textContent.includes(${JSON.stringify(marker)}))`;
        await page.waitFor(`Boolean(${reportCard})`, 12000);
        await fillExpr(
            page,
            `(${reportCard})?.querySelector("textarea")`,
            "Verified against the courier scan; the review stays published and contains no private data."
        );
        await clickInView(
            page,
            `[...((${reportCard})?.querySelectorAll(".decision-actions button") ?? [])].find((b) => b.textContent.includes("Dismiss report"))`
        );
        await page.waitFor(`!(${reportCard})`, 12000);
        await page.waitFor(
            `[...document.querySelectorAll(".decided-list li")].some((item) => item.textContent.includes("COD-1042") && item.textContent.includes("dismissed"))`,
            8000
        );
        expect(
            !(await page.eval(
                `[...document.querySelectorAll(".moderation-card")].some((card) => card.querySelector(".decision-actions") && card.textContent.includes(${JSON.stringify(marker)}))`
            )),
            "the dismissed report still offers decision buttons"
        );
        const published = await page.eval(
            `[...document.querySelectorAll(".review-card")].some((card) => card.textContent.includes("COD-1042"))`
        );
        expect(published, "the dismissal hid the published review");
        await capture(page, "reviews-moderation");
        return "report dismissed and recorded, review still published";
    });

    await attempt("reviews: buyers see private feedback but never the reliability panel", async () => {
        await switchRole(page, "buyer");
        await clickNav(page, "Reviews");
        await page.waitFor(`!!document.querySelector("#reviews-received-title")`, 12000);
        expect(
            !(await page.eval(`Boolean(document.querySelector("#reliability-title"))`)),
            "the buyer can see the store's buyer reliability panel"
        );
        const text = await page.eval(`document.querySelector("main")?.innerText ?? ""`);
        expect(
            /visible only to you and this store/i.test(text),
            "the private feedback notice is missing for the buyer"
        );
        expect(!text.includes("+94"), "a phone number is exposed to the buyer");
        await capture(page, "reviews-buyer");
        return "private feedback only, no reliability panel, no phone data";
    });
}

/* -------------------------------------------------------------------------- */
/* Interactive control audit                                                  */
/* -------------------------------------------------------------------------- */

async function auditControls(page, viewName) {
    return page.eval(`(() => {
    const candidates = [...document.querySelectorAll('.shell button, .shell a[href], .shell select, .shell input:not([type="hidden"])')];
    const nameOf = (el) => {
      const byLabel = el.getAttribute("aria-label");
      if (byLabel) return byLabel.trim();
      const labelledBy = el.getAttribute("aria-labelledby");
      if (labelledBy) {
        const node = document.getElementById(labelledBy);
        if (node?.textContent?.trim()) return node.textContent.trim();
      }
      if (el.tagName === "INPUT" || el.tagName === "SELECT") {
        const label = el.id ? document.querySelector('label[for="' + el.id + '"]') : null;
        if (label?.textContent?.trim()) return label.textContent.trim();
        if (el.labels && el.labels.length > 0) {
          const wrapped = [...el.labels].map((node) => node.textContent || "").join(" ").trim();
          if (wrapped) return wrapped;
        }
        if (el.getAttribute("placeholder")) return el.getAttribute("placeholder").trim();
      }
      if (el.tagName === "A") {
        const alt = el.querySelector("img[alt]")?.getAttribute("alt");
        if (alt?.trim()) return alt.trim();
      }
      return (el.innerText || el.textContent || "").trim();
    };
    const problems = [];
    const seen = [];
    for (const el of candidates) {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      const visible = rect.width > 0 && rect.height > 0 && style.visibility !== "hidden";
      if (!visible) continue;
      const label = nameOf(el);
      if (!label) problems.push((el.id || el.className || el.tagName) + ": missing accessible name");
      const x = Math.round(rect.left + rect.width / 2);
      const y = Math.round(rect.top + rect.height / 2);
      if (x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight) {
        const hit = document.elementFromPoint(x, y);
        const reachable = Boolean(hit) && (el === hit || el.contains(hit) || hit.contains(el));
        if (!reachable && !el.disabled) {
          const blocker = hit ? hit.tagName + "." + (typeof hit.className === "string" ? hit.className : "") : "nothing";
          problems.push((label || el.className) + ": covered by " + blocker);
        }
      }
      seen.push(label || "(unnamed)");
    }
    return { view: ${JSON.stringify(viewName)}, count: seen.length, problems };
  })()`);
}

async function controls(page) {
    await page.setViewport({ width: 1440, height: 900 });
    await page.waitFor(`window.innerWidth === 1440`, 5000);
    await switchRole(page, "merchant");
    await clickNav(page, "Overview");

    for (const view of ["Overview", "Orders", "Complaints", "Reviews", "Catalog", "Finance"]) {
        await attempt(`controls: ${view} has no unnamed or blocked control`, async () => {
            await clickNav(page, view);
            const audit = await auditControls(page, view);
            expect(audit.count > 0, "no controls found");
            expect(audit.problems.length === 0, audit.problems.join("; "));
            return `${audit.count} controls reachable`;
        });
    }

    await attempt("controls: refresh button reloads data from the server", async () => {
        await clickNav(page, "Overview");
        const before = page.apiRequests.length;
        const click = await page.click(`document.querySelector('.icon-btn[aria-label="Refresh data"]')`);
        expect(click.ok, `refresh click failed: ${click.reason}`);
        await sleep(700);
        expect(page.apiRequests.length > before, "no API request was issued");
        return `${page.apiRequests.length - before} API call(s)`;
    });

    await attempt("controls: notifications panel lists the inbox and closes", async () => {
        await clickNav(page, "Overview");
        const toggle = await page.click(`document.querySelector(".notif-btn")`);
        expect(toggle.ok, `notification toggle failed: ${toggle.reason}`);
        await page.waitFor(`!!document.querySelector(".notification-panel")`, 5000);
        await page.waitFor(`document.querySelectorAll(".notif-item").length > 0`, 8000);
        const items = await page.eval(`document.querySelectorAll(".notif-item").length`);
        expect(items > 0, "the merchant inbox is empty in the seeded demo");
        const close = await page.click(
            `document.querySelector('.notification-panel [aria-label="Close notifications"]')`
        );
        expect(close.ok, `close click failed: ${close.reason}`);
        await page.waitFor(`!document.querySelector(".notification-panel")`, 5000);
        return `${items} inbox items`;
    });

    await attempt("controls: order filters and search change the result set", async () => {
        await clickNav(page, "Orders");
        const before = await page.eval(`document.querySelectorAll("table.orders tbody tr").length`);
        const filter = await page.click(
            `[...document.querySelectorAll('.segmented button')].find((b) => b.textContent.includes("Delivered"))`
        );
        expect(filter.ok, `filter click failed: ${filter.reason}`);
        await sleep(200);
        const after = await page.eval(`document.querySelectorAll("table.orders tbody tr").length`);
        expect(after !== before || before === 0, "filter did not change the table");
        await page.eval(`document.querySelector("#orders-search").focus()`);
        await page.type("COD-104");
        await sleep(250);
        const searched = await page.eval(`document.querySelectorAll("table.orders tbody tr").length`);
        expect(searched < after, `search returned ${searched} of ${after} rows`);
        await page.eval(`(() => { const input = document.querySelector("#orders-search"); input.value = ""; input.dispatchEvent(new Event("input", { bubbles: true })); })()`);
        return `${before} -> ${after} filtered -> ${searched} searched`;
    });

    await attempt("controls: order row expands its detail", async () => {
        await page.click(`[...document.querySelectorAll('.segmented button')].find((b) => b.textContent.includes("All"))`);
        await sleep(200);
        const first = `document.querySelector("table.orders tbody .row-link")`;
        const click = await page.click(first);
        expect(click.ok, `row click failed: ${click.reason}`);
        await page.waitFor(`document.querySelector("table.orders tbody .row-link").getAttribute("aria-expanded") === "true"`, 4000);
        return "aria-expanded=true";
    });

    await attempt("controls: share checkout link opens the catalog", async () => {
        const click = await page.click(
            `[...document.querySelectorAll("button")].find((b) => b.textContent.includes("Share checkout link"))`
        );
        expect(click.ok, `share click failed: ${click.reason}`);
        await sleep(250);
        expect((await topbarTitle(page)) === "Catalog", "catalog did not open");
        return "Catalog opened";
    });

    await attempt("controls: copy checkout link reports a result", async () => {
        const click = await page.click(
            `[...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label")?.startsWith("Copy checkout link"))`
        );
        expect(click.ok, `copy click failed: ${click.reason}`);
        await page.waitFor(`!!document.querySelector(".toast")`, 5000);
        const text = await page.eval(`document.querySelector(".toast").innerText`);
        expect(/copied|shareable checkout path/i.test(text), `toast says "${text}"`);
        return text.replace(/\\s+/g, " ");
    });

    await attempt("controls: complaint filters and the open thread respond", async () => {
        await clickNav(page, "Complaints");
        await page.waitFor(`document.querySelectorAll(".case-row").length > 0`, 12000);
        const all = await page.eval(`document.querySelectorAll(".case-row").length`);
        await page.click(
            `[...document.querySelectorAll('.segmented button')].find((b) => b.textContent.includes("Resolved"))`
        );
        await sleep(250);
        const filtered = await page.eval(`document.querySelectorAll(".case-row").length`);
        expect(filtered > 0 && filtered < all, `resolved filter shows ${filtered} of ${all} threads`);
        const pills = await page.eval(
            `[...document.querySelectorAll(".case-row > .pill")].map((pill) => pill.textContent.trim())`
        );
        expect(pills.every((text) => text === "Resolved"), `filter left ${pills.join(", ")}`);
        await page.click(
            `[...document.querySelectorAll('.segmented button')].find((b) => b.textContent.includes("All"))`
        );
        await sleep(250);
        await page.waitFor(`!!document.querySelector(".case-review h2")`, 8000);
        // Section labels are uppercased by CSS, so innerText is case-insensitive here.
        await page.waitFor(`/conversation/i.test(document.querySelector(".case-review")?.innerText ?? "")`, 12000);
        const heading = await page.eval(`document.querySelector(".case-review h2")?.textContent?.trim() ?? ""`);
        expect(/^CASE-\d+$/.test(heading), `panel heading is "${heading}"`);
        const sections = await page.eval(`document.querySelector(".case-review")?.innerText ?? ""`);
        expect(/conversation/i.test(sections), "the thread has no conversation section");
        expect(/audit history/i.test(sections), "the thread has no audit history");
        const panelAudit = await auditControls(page, "Complaint panel");
        expect(panelAudit.problems.length === 0, panelAudit.problems.join("; "));
        return `${all} threads, ${filtered} resolved, ${heading}, ${panelAudit.count} panel controls reachable`;
    });

    await attempt("controls: buyer account actions are enabled", async () => {
        await switchRole(page, "buyer");
        await clickNav(page, "Account");
        const actions = await page.eval(
            `[...document.querySelectorAll("main button, main a[href]")].filter((el) => el.offsetParent !== null).map((el) => (el.textContent || el.getAttribute("aria-label") || "").trim())`
        );
        expect(actions.length > 0, "no buyer actions rendered");
        return actions.join(" / ");
    });

    await attempt("controls: sign out returns to the sign-in screen", async () => {
        const click = await page.click(`document.querySelector('.icon-btn[aria-label="Sign out"]')`);
        expect(click.ok, `sign-out click failed: ${click.reason}`);
        await page.waitFor(`!!document.querySelector(".auth")`, 10000);
        return "sign-in screen restored";
    });
}

/* -------------------------------------------------------------------------- */

async function main() {
    rmSync(ARTIFACTS, { recursive: true, force: true });
    mkdirSync(ARTIFACTS, { recursive: true });
    const browser = await launchBrowser({ port: PORT });
    const page = await browser.newPage();
    const started = Date.now();

    try {
        await signIn(page, "demo-buyer");
        await attempt("sign-in: buyer session renders the shell", async () => {
            const chips = await page.eval(`document.querySelector(".user-chip strong")?.textContent?.trim()`);
            expect(chips?.length > 0, "user chip is empty");
            return chips;
        });

        await attempt("theme: light preference is applied on first render", async () => {
            await setTheme(page, "light");
            const theme = await page.eval(`document.documentElement.dataset.theme`);
            expect(theme === "light", `document theme is "${theme}"`);
            return theme;
        });

        await desktopRail(page);
        await roles(page);
        await tablet(page);
        await mobile(page);
        await resizing(page);
        await themes(page);
        await complaintsAndReviews(page);
        await controls(page);

        await attempt("shell: no unexpected console errors", async () => {
            expect(page.consoleErrors.length === 0, page.consoleErrors.join(" | "));
            return "none";
        });
        await attempt("shell: no failed network requests", async () => {
            expect(page.networkFailures.length === 0, page.networkFailures.join(" | "));
            return "none";
        });
        await attempt("shell: no unexpected HTTP error responses", async () => {
            expect(page.httpErrors.length === 0, page.httpErrors.join(" | "));
            return "none";
        });
    } catch (error) {
        check("suite completed without crashing", false, error instanceof Error ? error.message : String(error));
    } finally {
        const failed = results.filter((result) => !result.ok);
        const seconds = ((Date.now() - started) / 1000).toFixed(1);
        mkdirSync(ARTIFACTS, { recursive: true });
        writeFileSync(
            path.join(ARTIFACTS, "report.json"),
            JSON.stringify({ base: BASE, viewport: "multiple", seconds, results }, null, 2)
        );
        console.log(`\n${results.length - failed.length}/${results.length} checks passed in ${seconds}s`);
        if (failed.length > 0) {
            console.log("\nFailures:");
            for (const failure of failed) console.log(`- ${failure.name} :: ${failure.detail}`);
        }
        page.close();
        await browser.close();
    }

    process.exit(results.some((result) => !result.ok) ? 1 : 0);
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
