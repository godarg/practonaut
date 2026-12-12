import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { DRAWIO_PHONE_WINDOW, openingSide } from '../../src/bench/details.ts';
import { readEngineSvg } from '../../src/bench/svg.ts';
import { validateBenchReportV3 } from '../../src/bench/report.ts';
import type { SessionData } from '../../src/world/types.ts';
import { pictureDefects } from '../support/report-layout.ts';
import { reportPage } from '../support/report-states.ts';

// Use the committed sessions, independently of the SVG and its renderer, to distinguish a step
// from a frame title. A step has to be legible at the opening position, not merely in the DOM.
test('draw.io report: a complete step label in view on every board, at its native size', async () => {
  const directory = 'docs/benchmarks/drawio/drawio-oracle';
  const report = validateBenchReportV3(JSON.parse(await readFile(join(directory, 'report.json'), 'utf8')));
  const expected = new Map<string, string[]>();
  for (const run of report.runs) {
    const { state } = JSON.parse(await readFile(join(directory, run.id, 'session.json'), 'utf8')) as SessionData;
    expected.set('run-' + run.id, Object.values(state.objects).flatMap(o => o.type === 'step' && !o.deleted ? [o.label] : []).sort());
  }
  assert.equal(expected.size, 48);
  const html = await reportPage({ report, directory }, 'en');
  const browser = await chromium.launch();
  try {
    for (const width of [320, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: 'dark' });
      await page.setContent(html);
      await page.evaluate(() => { for (const details of document.querySelectorAll('details')) details.open = true; });
      const pictures = await page.evaluate(() => [...document.querySelectorAll('.engine-board--drawio')].map(svg => {
        const frame = svg.closest('.board-scroll')!.getBoundingClientRect();
        const labels = [...svg.querySelectorAll<SVGTextElement>('.engine-content text')].map(text => {
          const box = text.getBoundingClientRect(), matrix = text.getScreenCTM()!;
          const style = getComputedStyle(text);
          return {
            name: text.textContent, step: text.classList.contains('sch-label'),
            visible: box.width > 0 && box.left >= frame.left && box.right <= frame.right && box.top >= frame.top && box.bottom <= frame.bottom,
            size: parseFloat(style.fontSize) * Math.hypot(matrix.a, matrix.b), ink: style.fill, font: style.fontFamily,
          };
        });
        return { id: svg.closest('details.run')!.id, frameWidth: frame.width, labels };
      }));
      assert.deepEqual(pictures.map(p => p.id).sort(), [...expected.keys()].sort());
      for (const { id, frameWidth, labels } of pictures) {
        if (width === 320) assert.equal(frameWidth, DRAWIO_PHONE_WINDOW, id);
        const steps = expected.get(id)!;
        assert.ok(labels.some(label => label.visible && steps.includes(label.name)), `${id} at ${width}px`);
        for (const label of labels) {
          assert.equal(label.size, 12, id);
          assert.equal(label.font, 'Helvetica', id);
          assert.equal(label.ink, 'rgb(0, 0, 0)', id);
        }
      }
      const defects = await page.evaluate(pictureDefects);
      assert.equal(defects.length, 0, defects[0]);
      for (const { id, labels } of pictures) assert.deepEqual(labels.filter(label => label.step).map(label => label.name).sort(), expected.get(id), id);
      await page.close();
    }
  } finally { await browser.close(); }
});

// In board units the right window starts at 1062. A thin slice of B is visible, but
// its centre at 980, and hence its name, is not. The frame name is no substitute.
test('a step edge and a frame title cannot stand in for the name of the step', () => {
  const view = { x: 0, y: 0, width: 1300, height: 100 };
  const steps = [{ x: 20, y: 0, width: 160, height: 80 }, { x: 880, y: 0, width: 200, height: 80 }];
  const svg = '<svg viewBox="0 0 1300 100"><g data-cell-id="frame"><g font-size="12px"><text x="1200" y="12" class="sch-label">B</text></g>'
    + '<g data-cell-id="a"><g font-size="12px"><text x="100" y="40">A</text></g></g>'
    + '<g data-cell-id="b"><g font-size="12px"><text x="980" y="40">B</text></g>'
    + '<g font-size="12px"><text x="1200" y="40">Wrong name</text></g></g></g></svg>';
  const read = readEngineSvg(svg, 'board', new Map([['a', 'A'], ['b', 'B']]));
  const labels = read.texts.flatMap(text => text.stepLabel ? [text.box] : []);
  assert.equal(labels.length, 2);
  assert.doesNotMatch(read.content, /data-cell-id/);
  assert.deepEqual([...read.content.matchAll(/class="sch-label">([^<]+)/g)].map(match => match[1]), ['A', 'B']);
  assert.equal(openingSide(view, 1300, steps, 980, 1, DRAWIO_PHONE_WINDOW, labels), 'start');
  assert.equal(openingSide(view, 1300, steps, 980, 1, DRAWIO_PHONE_WINDOW, []), 'end', 'without label positions fall back to the difference');
});
