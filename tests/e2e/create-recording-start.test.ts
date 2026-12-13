// R5-01: starting a recording docks the recording bar above the guide. The step the author is in
// stays where it was (no jump to the top for the focused Stop, no shift by the bar's height), at
// 1280, 1366 and 390 px.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chromium, type Browser, type Page } from "playwright";
import { CREATE_PROGRESS_STATES, setLanguage, settle, startPlayer } from "../support/player-states.ts";

let browser: Browser;
after(async () => { await browser?.close(); });

// Entrances (an opening step's body, the recording bar) start 8 px higher. Under reduced motion
// they last 0.01 ms, but under load the browser can start them frames later; until then the
// element is measured, and Playwright's stability check sees it, at the entrance offset, and a
// click retries with its own scroll. Wait for them before measuring or clicking.
async function entered(page: Page, selector: string): Promise<void> {
  await page.waitForFunction(target => [...document.querySelectorAll(target)]
    .every(node => node.getAnimations().every(animation => animation.playState === "finished")), selector);
}

// A step opened by hand plays its entrance from its toggle event on, a task after the click.
async function openStep(page: Page, stage: string): Promise<void> {
  const summary = page.locator(`[data-stage=${stage}] > summary`);
  const toggle = await summary.evaluateHandle(node => {
    const seen = { open: false };
    node.parentElement!.addEventListener("toggle", () => { seen.open = true; }, { once: true });
    return seen;
  });
  await summary.click();
  await page.waitForFunction(seen => seen.open, toggle);
  await toggle.dispose();
  await entered(page, `[data-stage=${stage}] > .pn-step__body`);
}

// A start is complete when its action has ended (Stop is enabled: the host refresh has rendered and
// the busy state is over) and the recording bar has entered. Stop is visible before both.
async function startComplete(page: Page): Promise<void> {
  await page.locator('[data-testid="recovery-stop-visible"]:enabled').waitFor();
  await entered(page, ".create-recording-bar");
  await settle(page);
}

test("create: starting a recording keeps the record step in place", { timeout: 300_000 }, async () => {
  browser = await chromium.launch({ headless: true });
  for (const desktop of [1280, 1366]) {
    const s = await startPlayer({ legacyRepair: true, browser, width: desktop, height: 900 });
    try {
      await setLanguage(s.page, "de");
      const prepared = CREATE_PROGRESS_STATES.find(state => state.id === "create-plan-prepared");
      assert.ok(prepared, "create-plan-prepared state missing");
      await prepared.enter(s);
      const header = (): Promise<number> => s.page.evaluate(() => document.querySelector('[data-stage="record"] > summary')!.getBoundingClientRect().top);
      // Also start again after a resize with a saved recording in the same project.
      for (const width of [desktop, 390]) {
        await s.page.setViewportSize({ width, height: width < 600 ? 844 : 900 }); await settle(s.page);
        await s.page.waitForFunction(() => !/Working locally|Lokale Verarbeitung/.test(document.querySelector('[data-testid="recovery-status"]')?.textContent ?? ""));
        if (!await s.page.locator("[data-stage=record]").evaluate(e => (e as HTMLDetailsElement).open)) await s.page.locator("[data-stage=record] > summary").click();
        await s.page.getByTestId("recovery-source").waitFor({ state: "visible" });
        await s.page.getByTestId("recovery-consent").check();
        await s.page.getByTestId("recovery-source").selectOption("scripted");
        await s.page.getByTestId("recovery-start").scrollIntoViewIfNeeded(); await settle(s.page);
        const before = await header();
        // Measure the first frame with the dock, before a later scroll correction can mask a jump.
        const firstFrame = await s.page.evaluateHandle(() => {
          const sample = { top: NaN };
          const observer = new MutationObserver(() => {
            if (!document.body.hasAttribute("data-recording")) return;
            observer.disconnect();
            requestAnimationFrame(() => { sample.top = document.querySelector('[data-stage="record"] > summary')!.getBoundingClientRect().top; });
          });
          observer.observe(document.body, { attributes: true, attributeFilter: ["data-recording"] });
          return sample;
        });
        await s.page.getByTestId("recovery-start").click();
        await s.page.getByTestId("recovery-stop-visible").waitFor();
        await settle(s.page); await s.page.waitForTimeout(300);
        const docked = await firstFrame.evaluate(sample => sample.top);
        await firstFrame.dispose();
        assert.ok(Math.abs(docked - before) <= 2, `${width}: docking moved the record step from ${before.toFixed(0)} to ${docked.toFixed(0)} px`);
        const afterStart = await header();
        assert.ok(Math.abs(afterStart - before) <= 2, `${width}: the record step moved from ${before.toFixed(0)} to ${afterStart.toFixed(0)} px`);
        const summary = await s.page.locator('[data-stage=review] .pn-step__summary-line').innerText();
        assert.equal(summary, "Nach der Aufnahme", "a previous recording does not make the running one ready for review");
        if (width < 1280) {
          assert.ok(await s.page.evaluate(() => document.querySelector('.create-progress')!.getBoundingClientRect().top
            >= document.querySelector('.create-recording-bar')!.getBoundingClientRect().bottom), "Stop covers progress");
        }
        if (width >= 1280) {
          const visible = await s.page.evaluate(() => {
            const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
            return {
              editor: box(".engine-panel iframe").top >= box(".shell-bar").bottom,
              instructions: box("[data-stage=record] .create-progress").top >= box(".create-recording-bar").bottom
                && box("[data-stage=record] .create-tasks").bottom <= innerHeight,
            };
          });
          assert.deepEqual(visible, { editor: true, instructions: true }, `${width}: toolbar and recording instructions must stay in view`);
        }
        await s.page.getByTestId("recovery-stop-visible").click();
        await s.page.getByTestId("recovery-stop-visible").waitFor({ state: "detached" });
        await s.page.waitForFunction(() => !/Working locally|Lokale Verarbeitung/.test(document.querySelector('[data-testid="recovery-status"]')?.textContent ?? ""));
        await settle(s.page);
      }
      assert.deepEqual(s.external, [], "the player made external requests");
    } finally { await s.close(); }
  }
});

test("create: a refused start keeps the guide in view and retry anchors before the error disappears", async () => {
  const s = await startPlayer({ legacyRepair: true, width: 1366, height: 900 });
  const { page } = s;
  try {
    await setLanguage(page, "en");
    const prepared = CREATE_PROGRESS_STATES.find(state => state.id === "create-plan-prepared");
    assert.ok(prepared);
    await prepared.enter(s);
    await page.getByTestId("recovery-consent").check();
    await page.getByTestId("recovery-source").selectOption("scripted");
    const start = page.getByTestId("recovery-start");
    const stop = page.getByTestId("recovery-stop-visible");
    const header = page.locator("[data-stage=record] > summary");
    const position = () => header.evaluate(node => node.getBoundingClientRect().top);
    await start.scrollIntoViewIfNeeded();
    await settle(page);
    const before = await position();
    const editorTop = await page.evaluate(() => document.querySelector(".engine-panel")!.getBoundingClientRect().top
      - document.querySelector(".shell-bar")!.getBoundingClientRect().bottom);
    // Hold the real editor's start at the host boundary, including across a real re-render.
    let resume!: () => void;
    const gate = new Promise<void>(resolve => { resume = resolve; });
    await page.route("**/api/record/start", async route => {
      await gate;
      await route.fulfill({ json: { ok: false, error: { code: "session_busy", message: "session_busy" } } });
    }, { times: 1 });
    const requested = page.waitForRequest("**/api/record/start");
    let pending: number;
    try {
      await start.click();
      await requested;
      const previous = await header.elementHandle();
      assert.ok(previous);
      await page.getByTestId("theme-select").selectOption("dark");
      await page.waitForFunction(node => !node.isConnected, previous);
      await settle(page);
      pending = await position();
    } finally { resume(); }
    await page.getByTestId("recovery-status").locator("details").waitFor();
    await settle(page);
    assert.equal(await stop.count(), 0);
    assert.equal(await page.getByTestId("recovery-consent").isChecked(), true);
    assert.equal(await page.getByTestId("recovery-source").inputValue(), "scripted");
    const refused = await position();
    // The error makes the form taller. At the end of the page, removing it can clamp scrollY.
    await start.focus();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await settle(page);
    const retry = await position();
    await page.keyboard.press("Enter");
    await startComplete(page);
    const after = await position();
    assert.ok(Math.abs(after - retry) <= 2, `retry moved the step from ${retry} to ${after}`);
    assert.ok(Math.abs(pending - before) <= 2, `pending start moved the step from ${before} to ${pending}`);
    assert.ok(Math.abs(refused - before) <= 2, `refused start moved the step from ${before} to ${refused}`);
    assert.ok(editorTop >= 0, "the prepared editor heading must clear the app bar");
    assert.ok(await stop.evaluate(button => button === document.activeElement));
    await stop.click();
    await stop.waitFor({ state: "detached" });
    await page.locator("[data-stage=review][open]").waitFor();
    await page.getByTestId("recovery-status").filter({ hasNotText: /Working locally/ }).waitFor();
    assert.match(await page.getByTestId("recovery-status").innerText(), /no changes/i);
    await openStep(page, "record");
    // With the header just under the app bar, a dock at the top of the guide would cover
    // Record. It must have a row of its own without moving Record or covering Plan.
    await header.evaluate(node => node.scrollIntoView({ block: "start" }));
    await settle(page);
    const top = await position();
    await start.click();
    await startComplete(page);
    const visible = await page.evaluate(() => {
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const bar = box(".create-recording-bar");
      return {
        heading: box("[data-stage=record] > summary").bottom <= bar.top,
        plan: box("[data-stage=plan] > summary").bottom <= bar.top,
        instructions: box(".create-progress").top >= bar.bottom,
        stop: bar.top >= box(".shell-bar").bottom && bar.bottom <= innerHeight,
      };
    });
    assert.ok(Math.abs(await position() - top) <= 2, "repeat moved the heading");
    assert.deepEqual(visible, { heading: true, plan: true, instructions: true, stop: true });
    // The host refresh follows the open Review step. Hold it to observe both states.
    let complete!: () => void;
    const refreshing = new Promise<void>(resolve => { complete = resolve; });
    await page.route("**/api/author", async route => { await refreshing; await route.continue(); }, { times: 1 });
    const refresh = page.waitForRequest("**/api/author");
    try {
      await stop.click();
      await stop.waitFor({ state: "detached" });
      await page.locator("[data-stage=review][open]").waitFor();
      await refresh;
      assert.match(await page.getByTestId("recovery-status").innerText(), /Working locally/);
    } finally { complete(); }
    await page.getByTestId("recovery-status").filter({ hasNotText: /Working locally/ }).waitFor();
    assert.equal(await page.getByTestId("recovery-analyze").isDisabled(), true);
    assert.match(await page.getByTestId("recovery-status").innerText(), /no changes/i);
    assert.deepEqual(s.external, []);
  } finally { await s.close(); }
});

test("create: a late transition cannot pull the guide past the recording bar", async () => {
  const s = await startPlayer({ legacyRepair: true, width: 1366, height: 900 });
  const { page } = s;
  try {
    await setLanguage(page, "de");
    const prepared = CREATE_PROGRESS_STATES.find(state => state.id === "create-plan-prepared");
    assert.ok(prepared);
    await prepared.enter(s);
    const start = page.getByTestId("recovery-start"), stop = page.getByTestId("recovery-stop-visible");
    const header = page.locator("[data-stage=record] > summary");
    const position = () => header.evaluate(node => node.getBoundingClientRect().top);
    await page.getByTestId("recovery-consent").check();
    await page.getByTestId("recovery-source").selectOption("scripted");
    await start.click();
    await stop.click();
    await stop.waitFor({ state: "detached" });
    await page.getByTestId("recovery-status").filter({ hasNotText: /Lokale Verarbeitung/ }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await header.click();
    await start.waitFor();
    await settle(page);
    // Reproduce a reader scrolled past the heading, irrespective of how much the
    // platform and font scrolled when revealing the step.
    await header.evaluate(node => window.scrollBy(0, node.getBoundingClientRect().bottom));
    await settle(page);
    const before = await position();
    assert.ok(before < 0 && await start.evaluate(node => {
      const box = node.getBoundingClientRect();
      return box.top >= document.querySelector(".shell-bar")!.getBoundingClientRect().bottom && box.bottom <= innerHeight;
    }), "start is visible with its heading above the viewport");
    // An unusually late layout transition followed by the real host refresh. Let the
    // browser do its own scroll anchoring. Only the order of the two events is controlled.
    let resume!: () => void;
    const gate = new Promise<void>(resolve => { resume = resolve; });
    await page.route("**/api/author", async route => { await gate; await route.continue(); }, { times: 1 });
    const requested = page.waitForRequest("**/api/author");
    const transitions = await page.evaluateHandle(() => {
      const held: Animation[] = [];
      const observer = new MutationObserver(() => {
        if (!document.body.hasAttribute("data-recording")) return;
        observer.disconnect();
        for (const animation of document.getAnimations()) {
          if (animation instanceof CSSTransition && animation.transitionProperty === "height") {
            animation.pause();
            held.push(animation);
          }
        }
      });
      observer.observe(document.body, { attributes: true, attributeFilter: ["data-recording"] });
      return held;
    });
    try {
      await start.click();
      await requested;
      await stop.waitFor();
      await settle(page);
      const visible = await page.evaluate(() => document.querySelector(".create-progress")!.getBoundingClientRect().top
        >= document.querySelector(".create-recording-bar")!.getBoundingClientRect().bottom);
      await transitions.evaluate(held => held.forEach(animation => animation.finish()));
      await settle(page);
      const late = await position();
      assert.ok(Math.abs(late - before) <= 2, `390: late transition moved the record step from ${before} to ${late}`);
      assert.ok(visible, "instructions must clear Stop even before delayed transitions finish");
    } finally { resume(); await transitions.dispose(); }
    await page.locator('[data-testid="recovery-stop-visible"]:enabled').waitFor();
    await settle(page);
    assert.ok(Math.abs(await position() - before) <= 2, "the host refresh moved the record step");
    await stop.click();
    await stop.waitFor({ state: "detached" });
    assert.deepEqual(s.external, []);
  } finally { await s.close(); }
});
