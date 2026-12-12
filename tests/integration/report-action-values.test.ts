import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { validateBenchReportV3 } from '../../src/bench/report.ts';
import { launchBrowser } from '../support/browser.ts';
import { reportPage } from '../support/report-states.ts';

test('a coordinate stays with its label and punctuation without changing the selected action', async () => {
  const folder = new URL('../../docs/benchmarks/drawio/drawio-oracle/', import.meta.url);
  const report = validateBenchReportV3(JSON.parse(await readFile(new URL('report.json', folder), 'utf8')));
  const html = await reportPage({ report, directory: fileURLToPath(folder) }, 'en');
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 900 } });
    await page.setContent(html);
    await page.locator('#run-align-s0-r1 > summary').click();
    await page.evaluate(() => document.fonts.ready);
    const action = page.locator('#run-align-s0-r1 td code').filter({ hasText: 'move_step(' }).first();
    // align-s0-r1/mutations.jsonl, first action on step a ("Start").
    const expected = 'move_step(id: “Start”, x: 100, y: 200)';
    assert.equal(await action.textContent(), expected);
    const selected = await action.evaluate(node => {
      const selection = window.getSelection()!;
      selection.selectAllChildren(node);
      return selection.toString();
    });
    assert.equal(selected, expected);

    // Check the natural width and force a break near each coordinate, independent of OS font metrics.
    for (const width of ['auto', '27ch', '35ch']) {
      const lines = await action.evaluate((code, size) => {
        if (size !== 'auto') Object.assign(code.style, { display: 'block', width: size });
        const rows = new Map<number, string>();
        const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT), range = document.createRange();
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const text = node.textContent!;
          for (let index = 0; index < text.length; index++) {
            range.setStart(node, index); range.setEnd(node, index + 1);
            const top = Math.round(range.getBoundingClientRect().top);
            rows.set(top, (rows.get(top) ?? '') + text[index]);
          }
        }
        return [...rows.values()];
      }, width);
      for (const value of ['x: 100,', 'y: 200)']) assert.ok(lines.some(line => line.includes(value)), JSON.stringify({ width, lines }));
    }
  } finally { await browser.close(); }
});
