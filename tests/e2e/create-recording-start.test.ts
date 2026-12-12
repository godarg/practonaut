// R5-01: starting a recording docks the recording bar above the guide. The step the author is in
// stays where it was (no jump to the top for the focused Stop, no shift by the bar's height), at
// 1280, 1366 and 390 px.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chromium, type Browser } from "playwright";
import { CREATE_PROGRESS_STATES, setLanguage, settle, startPlayer } from "../support/player-states.ts";

let browser: Browser;
after(async () => { await browser?.close(); });

test("create: starting a recording keeps the record step in place", { timeout: 300_000 }, async () => {
  browser = await chromium.launch({ headless: true });
  for (const desktop of [1280, 1366]) {
    const s = await startPlayer({ browser, width: desktop, height: 900 });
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
