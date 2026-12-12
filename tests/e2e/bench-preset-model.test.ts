// A 128-character requested model is valid input, even on a narrow phone.
import test from 'node:test';
import type { Page } from 'playwright';
import assert from 'node:assert/strict';
import { launchBrowser } from '../support/browser.ts';
import { sessionReport } from '../support/bench-v3.ts';
import { v3States } from '../support/bench-v3-states.ts';
import { validateBenchReportV3 } from '../../src/bench/report.ts';
import { readTokensCss, renderHtml } from '../../src/bench/render.ts';
import { renderCard } from '../../src/bench/card.ts';

// The reader's system font, and a wide one forced over it: Verdana where installed (macOS, Windows),
// else DejaVu Sans (the default sans on Ubuntu). A run's disclosure must hold in both at large text sizes.
const FONTS = { system: '', wide: 'Verdana, "DejaVu Sans", sans-serif' } as const;
const useFont = (page: Page, font: keyof typeof FONTS) => page.evaluate(family => {
  if (family) document.documentElement.style.setProperty('--pn-font-sans', family);
  else document.documentElement.style.removeProperty('--pn-font-sans');
}, FONTS[font]);

test('a long requested model stays readable and keeps the experimental status on reports and cards', async () => {
  const name = 'M'.repeat(128);
  const report = validateBenchReportV3(sessionReport({ connect: { 1: [false] } }, { change: value => {
    value.agent = { ...value.agent, kind: 'preset', name: 'opencode-local', command: ['opencode', 'run'],
      model: null, modelSource: 'none', requestedModel: { value: name, source: 'preset-requested' },
      billing: { class: 'unknown', source: 'preset-requested' } };
    for (const run of value.runs) {
      if (run.verdictLevel !== 'session') assert.fail('expected a session fixture');
      run.isolation = { level: 'template-unrestricted', evidence: 'no-evidence' };
      run.client = { source: 'client-attested', model: null, turns: null, costUsd: null, tokens: null, parser: 'opencode-run-json/0' };
    }
  } }));
  // The source stays visible before an identifier of the maximum legal length.
  const reportedName = 'M'.repeat(112) + '[' + 'M'.repeat(14) + ']';
  const reported = validateBenchReportV3(sessionReport({ connect: { 1: [false] } }, { change: value => {
    value.agent.model = reportedName;
    for (const run of value.runs) {
      if (run.verdictLevel !== 'session' || !run.client) assert.fail('expected a client report');
      run.client.model = reportedName;
    }
  } }));
  const different = structuredClone(report);
  different.agent.model = reportedName;
  different.agent.modelSource = 'client-attested';
  for (const run of different.runs) {
    if (!run.client) assert.fail('expected a client report');
    run.client.model = reportedName;
  }
  validateBenchReportV3(different);
  const tokens = await readTokensCss();
  const browser = await launchBrowser({ headless: true });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    await page.route('**/*', route => route.abort());
    for (const language of ['en', 'de'] as const) for (const theme of ['light', 'dark'] as const) {
      await page.goto('about:blank');
      await page.emulateMedia({ colorScheme: theme });
      await page.setContent(renderHtml(report, tokens, language));
      const status = language === 'en' ? 'Requested model (unverified)' : 'Angefordertes Modell (unbestätigt)';
      const chip = page.locator('.chip').filter({ hasText: status });
      assert.equal(await chip.count(), 1);
      assert.equal(await page.locator('header').getByText(name, { exact: false }).count(), 0);
      const identifier = page.locator('.settings dt').filter({ hasText: status }).locator('+ dd code');
      assert.equal(await identifier.textContent(), name);
      const card = renderCard(report, tokens, theme, language);
      assert.ok(card.indexOf(status) >= 0 && card.indexOf(status) < card.indexOf(name));
      for (const label of language === 'en'
        ? ['Experimental parser', 'Consistency checked only', 'No check in the real app', 'Tool isolation unverified']
        : ['Experimenteller Parser', 'Nur auf Stimmigkeit geprüft', 'Keine Prüfung in der echten App', 'Werkzeugisolation unbestätigt']) {
        assert.ok(card.includes(label), label);
      }
      for (const width of [320, 390, 1280, 1366]) {
        await page.setViewportSize({ width, height: 900 });
        const measured = await chip.evaluate(element => {
          const headline = document.querySelector('.headline')!.firstChild!;
          const text = headline.textContent!, first = text.indexOf('95');
          const range = document.createRange();
          range.setStart(headline, first);
          range.setEnd(headline, text.indexOf('%', text.indexOf('%', first) + 1) + 1);
          return {
            overflow: document.documentElement.scrollWidth > innerWidth,
            clipped: element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight,
            lines: range.getClientRects().length,
          };
        });
        assert.deepEqual(measured, { overflow: false, clipped: false, lines: 1 }, [language, theme, width].join(' '));
        assert.ok(await identifier.evaluate(n => n.getBoundingClientRect().right <= innerWidth));
      }
      await page.setViewportSize({ width: 320, height: 810 });
      const link = page.locator('.jump a').first();
      const href = await link.getAttribute('href');
      assert.ok(href && href.startsWith('#run-'));
      await link.press('Enter');
      await page.waitForURL(url => url.hash === href);
      const target = page.locator(href);
      assert.ok(await target.evaluate(n => n.hasAttribute('open')
        && n.getBoundingClientRect().top < innerHeight && n.getBoundingClientRect().bottom > 0));
      await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), language);
      // Jump at the larger text size too. No line in the failed run should contain
      // only a separator, and the task must have room to wrap apart from the status.
      const heading = target.locator('summary').first();
      for (const font of ['system', 'wide'] as const) {
        await useFont(page, font);
        await link.press('Enter');
        const titleLines = await heading.evaluate(summary => {
          const rows = new Map<number, string>();
          const texts = document.createTreeWalker(summary, NodeFilter.SHOW_TEXT);
          const range = document.createRange();
          for (let node = texts.nextNode(); node; node = texts.nextNode()) {
            const value = node.textContent!;
            for (let i = 0; i < value.length; i++) {
              range.setStart(node, i);
              range.setEnd(node, i + 1);
              const rect = range.getBoundingClientRect();
              if (!rect.width || !rect.height) continue;
              const key = Math.round(rect.top);
              rows.set(key, (rows.get(key) ?? '') + value[i]);
            }
          }
          return [...rows.values()].map(row => row.trim()).filter(Boolean);
        });
        const context = font + ' ' + JSON.stringify(titleLines);
        assert.ok(!titleLines.includes('·'), context);
        assert.ok(titleLines.some(line => line.includes('connect')), context);
        assert.ok(titleLines.some(line => line.includes(language === 'de' ? 'bestanden' : 'fail')), context);
        // The seed and the repeat each stay whole on one line, never broken inside a word.
        for (const word of language === 'de' ? ['Seed 1', 'Wiederholung 1'] : ['seed 1', 'repeat 1']) {
          assert.ok(titleLines.some(line => line.replaceAll('\u00a0', ' ').includes(word)), word + ' ' + context);
        }
      }
      await useFont(page, 'system');
      await heading.press('Enter');
      assert.equal(await target.getAttribute('open'), null);
      await heading.press('Enter');
      assert.ok(await target.evaluate(node => node.hasAttribute('open')));
      for (const [fixture, source] of [
        [reported, language === 'en' ? 'Model from command output' : 'Modell laut Befehlsausgabe'],
        [different, language === 'en' ? 'Model reported by client' : 'Modell laut Client'],
      ] as const) {
        await page.goto('about:blank');
        await page.setContent(renderHtml(fixture, tokens, language));
        const header = page.locator('header');
        const origin = header.locator('.chip').filter({ hasText: language === 'en' ? 'Self-reported model' : 'Modell laut Selbstauskunft' });
        assert.equal(await origin.count(), 1);
        assert.equal(await header.locator('.chip').filter({ hasText: reportedName }).count(), 0);
        const shown = header.locator('dt').filter({ hasText: source }).locator('+ dd code');
        assert.equal(await shown.textContent(), reportedName);
        if (fixture === different) {
          assert.equal(await identifier.textContent(), name);
          assert.equal(await page.locator('.settings dt').filter({ hasText: source }).locator('+ dd code').textContent(), reportedName);
        }
        for (const width of [320, 390, 1280, 1366]) {
          await page.setViewportSize({ width, height: 900 });
          assert.ok(await origin.evaluate(n => n.scrollWidth <= n.clientWidth && n.scrollHeight <= n.clientHeight
            && parseFloat(getComputedStyle(n).borderRadius) >= n.clientHeight / 2));
          assert.ok(await shown.evaluate(n => {
            const box = n.getBoundingClientRect(), parent = n.closest('header')!.getBoundingClientRect();
            const claim = n.closest('dd')!.previousElementSibling!.getBoundingClientRect();
            return claim.bottom <= box.top && box.left >= parent.left && box.right <= parent.right
              && document.documentElement.scrollWidth <= innerWidth;
          }));
        }
      }
      await page.setViewportSize({ width: 1280, height: 640 });
      await page.goto(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(card)}`);
      // The title carries the full accessible string. Check the visible lines independently.
      const lines = await page.locator('svg text').evaluateAll(nodes => nodes.map(n => {
        const { left, right, top, bottom } = n.getBoundingClientRect();
        return { text: n.textContent, fits: left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight };
      }));
      assert.deepEqual(lines.filter(n => !n.fits), []);
      const visible = lines.map(n => n.text).join('').replace(/\s/gu, '');
      const prefix = status.replace(/\s/gu, '');
      assert.ok(visible.includes(prefix) && visible.indexOf(prefix) < visible.indexOf(name));
    }
  } finally { await browser.close(); }
});

test('a run disclosure separates the task, seed, repeat, count and status in the accessibility tree', async () => {
  const tokens = await readTokensCss();
  const session = sessionReport({ connect: { 1: [false] } });
  const { artifact } = v3States();
  const browser = await launchBrowser({ headless: true });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    await page.route('**/*', route => route.abort());
    for (const language of ['en', 'de'] as const) for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const [report, id, label] of [
        [session, 'connect-s1-r1', language === 'en'
          ? 'connect seed 1 repeat 1 1 action completed'
          : 'connect Seed 1 Wiederholung 1 1 Aktion beendet'],
        [artifact, 'flow-s2-r1', language === 'en'
          ? 'flow seed 2 repeat 1 3 forwarded tool calls completed'
          : 'flow Seed 2 Wiederholung 1 3 weitergeleitete Werkzeugaufrufe beendet'],
      ] as const) {
        await page.goto('about:blank');
        await page.setContent(renderHtml(report, tokens, language));
        const heading = page.locator('#run-' + id + ' > summary');
        const jump = page.locator('.jump a[href="#run-' + id + '"]');
        for (const font of ['system', 'wide'] as const) for (const width of [320, 390, 1280, 1366]) for (const size of [100, 200]) {
          await useFont(page, font);
          await page.setViewportSize({ width, height: 810 });
          await page.evaluate(percent => { document.documentElement.style.fontSize = percent + '%'; }, size);
          await jump.press('Enter');
          await page.waitForURL(url => url.hash === '#run-' + id);
          const snapshot = await heading.ariaSnapshot();
          const context = [language, theme, font, id, width, size, snapshot].join(' ');
          assert.ok(snapshot.includes(label), context);
          const codes = page.locator('#run-' + id + ' .run-body .reasons .id');
          assert.ok(await codes.count() > 0, context);
          const overhangs = await codes.evaluateAll(nodes => nodes.flatMap(node => {
            const card = node.closest('.run')!.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(node);
            return [...range.getClientRects()].filter(rect => rect.left < card.left || rect.right > card.right)
              .map(rect => ({ code: node.textContent, left: rect.left, right: rect.right, card: [card.left, card.right] }));
          }));
          assert.deepEqual(overhangs, [], context);
          // Keep the entire code, including its own hyphen, on a single line (design review R2).
          assert.ok(await codes.evaluateAll(nodes => nodes.every(node => {
            const range = document.createRange();
            range.selectNodeContents(node);
            return range.getClientRects().length === 1;
          })), context);
          assert.ok(await heading.evaluate(n => {
            const rect = n.getBoundingClientRect();
            return rect.top < innerHeight && rect.bottom > 0 && n.scrollWidth <= n.clientWidth
              && document.documentElement.scrollWidth <= innerWidth;
          }), context);
        }
      }
    }
  } finally { await browser.close(); }
});
