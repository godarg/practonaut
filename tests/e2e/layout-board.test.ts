// A layout task in the Player (PADR-0047 decision 7): board mode draws the judged geometry from the
// public conditions and the public board — the judged segments, a self-loop's centre ring under a
// label that keeps a halo, the boxes of ellipses and diamonds, the layout area with its corners, each
// lane as its own frame — in thin solid lines, before and after moves, and says in words what it
// draws; judged lines never cross a label, also where two labels overlap. The Goal card states the
// arrow rule once. The real editor is never drawn over: the top of the Goal card names the layout
// area and a button leads to the board. A task without layout conditions draws none of it. Counts are
// written out by hand from the fixture (tests/support/layout-world.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mode, setLanguage, settle, startPlayer } from '../support/player-states.ts';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { mirroredLayoutBench, reportPage } from '../support/report-states.ts';
import { publicConditions } from '../../src/host/session.ts';
import { judgedOverlay, schematicHalo, schematicSvg, schematicText } from '../../src/bench/schematic.ts';
import { LAYOUT_START_STATE, layoutWorld } from '../support/layout-world.ts';

/** In the page: points of every judged line (segments, boxes, layout areas) that lie in the box of a
 * text on the board (step labels, lane names, the layout area's label) and still show through their
 * clip (evenodd: a point inside an even number of the clip's rectangles is cut out). */
function linesOverLabels(): string[] {
  const board = document.querySelector('[data-testid=board]')!;
  const labels = [...board.querySelectorAll('.step-label, .board-frame-label, .judged-canvas-label')].map(label => (label as SVGGraphicsElement).getBBox());
  const found: string[] = [];
  for (const element of board.querySelectorAll('[data-testid=judged-segments] line, .judged-box, .judged-canvas')) {
    const owner = element.closest('[clip-path]');
    const d = owner ? board.querySelector(`${(owner.getAttribute('clip-path') ?? '').replace(/^url\((#[^)]*)\)$/, '$1')} path`)?.getAttribute('d') ?? '' : '';
    // A strict interior test on separate rectangles misclassifies their shared seams. Test the
    // actual evenodd path in Chromium (including seams between two overlapping label areas).
    if (owner && !d) throw new Error('missing clip path');
    const clip = new Path2D(d), ctx = document.createElement('canvas').getContext('2d')!;
    const shows = (x: number, y: number): boolean => !owner || ctx.isPointInPath(clip, x, y, 'evenodd');
    const n = (name: string): number => Number(element.getAttribute(name));
    const edges: Array<[number, number, number, number]> = element.tagName === 'line' ? [[n('x1'), n('y1'), n('x2'), n('y2')]]
      : [[n('x'), n('y'), n('x') + n('width'), n('y')], [n('x'), n('y') + n('height'), n('x') + n('width'), n('y') + n('height')], [n('x'), n('y'), n('x'), n('y') + n('height')], [n('x') + n('width'), n('y'), n('x') + n('width'), n('y') + n('height')]];
    for (const [x1, y1, x2, y2] of edges) for (let i = 0; i <= 400; i++) {
      const x = x1 + (x2 - x1) * i / 400, y = y1 + (y2 - y1) * i / 400;
      if (labels.some(box => x > box.x + 1 && x < box.x + box.width - 1 && y > box.y + 1 && y < box.y + box.height - 1) && shows(x, y)) { found.push(`${element.getAttribute('class')} ${x.toFixed(0)},${y.toFixed(0)}`); break; }
    }
  }
  return found;
}

test('board mode draws what a layout task judges, the editor gets a note and the way back', { timeout: 240_000 }, async () => {
  const s = await startPlayer({ world: layoutWorld(), taskId: 'tidy', mirror: 'off' });
  try {
    await setLanguage(s.page, 'en');
    const board = s.page.getByTestId('board');
    await board.getByTestId('judged-canvas').waitFor();
    // Five arrows between two different steps, one self-loop (Ship), two ellipses and a diamond.
    assert.equal(await board.locator('[data-testid=judged-segments] line').count(), 5);
    assert.equal(await board.getByTestId('judged-point').count(), 1);
    assert.equal(await board.getByTestId('judged-box').count(), 3);
    assert.equal(await board.locator('.judged-canvas-label').textContent(), 'Layout area (40, 40)–(760, 440)');
    // Thin solid lines: never dashed (dashes mean uncertainty, design language §7.4; review L1-F3).
    assert.deepEqual(await board.locator('.judged-segment, .judged-box, .judged-canvas, .judged-point').evaluateAll(nodes => [...new Set(nodes.map(node => getComputedStyle(node).strokeDasharray))]), ['none']);
    // The ring sits at Ship's centre: b2 at (320, 200), 160 × 80 in the start; Ship's label, drawn over
    // it, keeps a halo in its card's fill so the ring never runs through its letters (L1-F2).
    const ring = board.getByTestId('judged-point');
    assert.deepEqual(await ring.evaluate(node => [node.getAttribute('cx'), node.getAttribute('cy')]), ['400', '240']);
    assert.deepEqual(await ring.evaluate(node => { const label = node.parentElement!.querySelector('.step-label')!; return [label.textContent, label.classList.contains('step-label--halo'), getComputedStyle(label).paintOrder, Boolean(node.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING)]; }), ['Ship', true, 'stroke', true]);
    // Each lane is its own frame with its name (L1-F15); the layout area's label is set like a frame's
    // name (15 units), so it does not set the board's scale (L1-F9).
    assert.deepEqual(await board.getByTestId('board-lane').evaluateAll(lanes => lanes.map(lane => lane.textContent)), ['Lane A', 'Lane B']);
    assert.equal(await board.evaluate(svg => (svg as SVGSVGElement).style.getPropertyValue('--_board-text-unit')), '15');
    // At 1280 px "Done", past the layout area and the subject of condition 2, is in view whole: the board
    // is set at 12/15 px per unit (784 px for its 980 units), only its empty margin is past the edge.
    assert.equal(await s.page.locator('.canvas__scroll').evaluate(scroll => {
      const done = scroll.querySelector('[data-object-id=b3] .step-box')!.getBoundingClientRect(), view = scroll.getBoundingClientRect();
      return done.left >= view.left && done.right <= view.right;
    }), true);
    // The line under the board names every part it draws (L1-F2).
    assert.equal(await s.page.getByTestId('judged-note').textContent(), 'Drawn as the layout conditions judge it: thin lines for the arrows, from step centre to step centre, a box around each ellipse and diamond, a ring at a step’s centre for an arrow from the step to itself and the layout area.');
    // The Goal card states the arrow rule once, under the first arrow condition (L1-F14).
    const goal = await s.page.locator('.goal-item__body').evaluateAll(items => items.map(item => item.textContent ?? ''));
    assert.equal(goal.filter(text => text.includes('An arrow counts as the straight line')).length, 1);
    assert.ok(goal[2]!.includes('An arrow counts as the straight line') && goal[3]!.includes('None of the 6 arrows touches the box'));
    assert.deepEqual(await s.page.evaluate(linesOverLabels), [], 'no judged line shows over a label');
    // A move redraws the judged segment from the step's new centre.
    assert.equal((await s.post('act', { action: { name: 'move_step', params: { id: 'a2', x: 320, y: 100 } } })).ok, true);
    await s.page.waitForFunction(() => [...document.querySelectorAll('[data-testid=judged-segments] line')].some(line => line.getAttribute('x2') === '400' && line.getAttribute('y2') === '140'));
    // Decide onto Check: their label areas overlap; the arrow Decide → Pack leaves through both. The clip
    // cuts out their union, so no part of the line shows over either label (Codex review).
    assert.equal((await s.post('act', { action: { name: 'move_step', params: { id: 'a3', x: 330, y: 104 } } })).ok, true);
    await s.page.waitForFunction(() => [...document.querySelectorAll('[data-testid=judged-segments] line')].some(line => line.getAttribute('x1') === '410' && line.getAttribute('y1') === '144'));
    assert.deepEqual(await s.page.evaluate(linesOverLabels), [], 'no judged line shows over two overlapping labels');
    // The Excalidraw workspace is never drawn over: the top of the Goal card, in view, holds a note with
    // the layout area and a button to the board (L1-F8, L1-F13).
    await mode(s.page, 'editor');
    assert.equal(await s.page.getByTestId('judged-editor-note').textContent(), 'The layout conditions judge each step by its box and each arrow as the straight line between the centres of its steps, not the arrows as drawn here. The layout area runs from (40, 40) to (760, 440).');
    assert.equal(await s.page.getByTestId('judged-show-board').textContent(), 'Show on board');
    assert.equal(await s.page.locator('[data-testid=check-result] .goal-judged + .goal-list').count(), 1, 'the note comes before the conditions');
    const inView = await s.page.getByTestId('judged-show-board').evaluate(button => { const box = button.getBoundingClientRect(), side = button.closest('.practice-inspector')?.getBoundingClientRect(); return box.bottom <= window.innerHeight && (!side || (box.top >= side.top && box.bottom <= side.bottom)); });
    assert.equal(inView, true, 'the button is in view at 1280 × 900 without scrolling');
    await s.page.getByTestId('judged-show-board').focus();
    await s.page.keyboard.press('Enter');
    await s.page.waitForFunction(() => document.body.dataset.workspace === 'board');
    await setLanguage(s.page, 'de');
    assert.equal(await board.locator('.judged-canvas-label').textContent(), 'Layoutbereich (40, 40)–(760, 440)');
    assert.deepEqual(s.external, []);
  } finally { await s.close(); }
  // The bundled example has no layout condition: nothing judged is drawn, and the board is one frame.
  const plain = await startPlayer({ mirror: 'off', phase3: false });
  try {
    assert.equal(await plain.page.locator('[data-testid=board] .judged, [data-testid=judged-note], [data-testid=board-lane]').count(), 0);
  } finally { await plain.close(); }
});

// L2-F1. Inspect the browser's actual glyph boxes independently of the placement estimates. The
// lower lane starts halfway through the upper lane's Start ellipse in both of these states.
function laneCollisions(): string[] {
  const titles = [...document.querySelectorAll<SVGGraphicsElement>('.board-lane text, .sch-frame-label')];
  const found: string[] = [];
  if (titles.map(title => title.textContent).join(',') !== 'Lane A,Lane B') found.push('missing lane');
  for (const title of titles) {
    const area = title.getBBox();
    const frame = (title.previousElementSibling as SVGGraphicsElement).getBBox();
    if (!area.width || !area.height) found.push('empty title');
    if (area.x < frame.x || area.x + area.width > frame.x + frame.width || area.y < frame.y || area.y + area.height > frame.y + frame.height) {
      found.push(`${title.textContent} outside its frame despite available room`);
    }
    for (const node of document.querySelectorAll<SVGGraphicsElement>('.step-box, .step-label, .board-frame-label, .judged-canvas-label, .sch-step, .sch-label, .sch-frame-label, .sch-group-label, .sch-mark, .sch-judged-label')) {
      if (node === title) continue;
      const box = node.getBBox();
      if (area.x < box.x + box.width && area.x + area.width > box.x && area.y < box.y + box.height && area.y + area.height > box.y) {
        found.push(`${title.textContent} overlaps ${node.tagName} ${node.textContent}`);
      }
    }
  }
  return found;
}

test('lane titles stay clear of all step boxes and other labels on phones and in the schematic', async () => {
  const found: string[] = [];
  for (const width of [320, 390]) {
    const s = await startPlayer({ width, height: 844, world: layoutWorld(), taskId: 'tidy', mirror: 'off' });
    try {
      await setLanguage(s.page, width === 320 ? 'de' : 'en');
      found.push(...(await s.page.evaluate(laneCollisions)).map(error => `${width}: ${error}`));
      found.push(...(await s.page.evaluate(linesOverLabels)).map(error => `${width}: ${error}`));
      if (width === 390) {
        // The report fixture after tidying just lane A.
        const state = structuredClone(LAYOUT_START_STATE);
        Object.assign(state.objects.a2!, { x: 320, y: 100 });
        const conditions = publicConditions(layoutWorld().tasks[0]!);
        const context = schematicText(state, { frames: true, groups: true, groupWord: 'Group' });
        const marks = [{ label: '7.1', steps: ['b1', 'b2', 'b3'], arrows: [] }, { label: '3.1', steps: [], arrows: ['e3', 'e4'] }];
        const overlay = judgedOverlay(state, conditions.flatMap(c => c.layout ? [c.layout] : []), marks,
          { canvas: 'Layout area' }, 'half', { ...context, halo: schematicHalo(state, true) });
        const page = await s.context.newPage();
        const styles = await Promise.all(['design/tokens.css', 'src/bench/report.css'].map(path => readFile(path, 'utf8')));
        await page.setContent(`<style>${styles.join('\n')}</style>${schematicSvg(state, { prefix: 'half', overlay, label: 'Final', words: { group: 'Group', loose: 'Loose' } })}`);
        found.push(...(await page.evaluate(laneCollisions)).map(error => `schematic: ${error}`));
      }
      assert.deepEqual(s.external, []);
    } finally { await s.close(); }
  }
  assert.deepEqual(found, []);
});

// L3-F1. Inspect the browser's own paths from the actual Excalidraw export. In the half-solved
// fixture, Start → Check is the first horizontal arrow, between their two labels. Excalidraw
// draws its two wings separately. Measure these in screen coordinates, including when scrolled.
test('layout marks leave both wings of the native Start to Check arrowhead visible', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pn-layout-head-'));
  try {
    const html = await reportPage(await mirroredLayoutBench(dir), 'en');
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      await page.setContent(html);
      await page.evaluate(() => { for (const section of document.querySelectorAll('details')) section.open = true; });
      const result = await page.locator('.engine-board').first().evaluate(svg => {
        const labels = [...svg.querySelectorAll('.engine-content text')];
        const centre = (name: string) => {
          const box = labels.find(node => node.textContent === name)!.getBoundingClientRect();
          return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        };
        const start = centre('Start'), check = centre('Check'), scale = (check.x - start.x) / 220;
        const wings = [...svg.querySelectorAll('.engine-content path')].map(path => path.getBoundingClientRect())
          .filter(b => b.left > start.x && b.right < check.x && Math.abs(b.top - start.y) < 15 * scale
            && b.width > 20 * scale && b.width < 26 * scale && b.height > 6 * scale && b.height < 10 * scale);
        const marks = [...svg.querySelectorAll('.sch-mark')];
        const covered = marks.filter(mark => {
          const b = mark.getBoundingClientRect();
          return wings.some(w => w.left < b.right && w.right > b.left && w.top < b.bottom && w.bottom > b.top);
        });
        return { wings: wings.length, count: marks.length, gaps: marks.filter(mark => mark.nextElementSibling?.textContent === '8.1').length, covered: covered.map(mark => mark.nextElementSibling?.textContent) };
      });
      // Fourteen marks for the half-tidied fixture, three for 8.1 (Pack, Ship and Done).
      assert.deepEqual(result, { wings: 2, count: 14, gaps: 3, covered: [] });
    } finally { await browser.close(); }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('judged segments clear changing font metrics without moving their endpoints', async () => {
  const collisions: string[] = [];
  for (const width of [320, 390]) {
    const s = await startPlayer({ width, height: 844, world: layoutWorld(), taskId: 'tidy', mirror: 'off' });
    try {
      const page = s.page;
      const label = page.locator('.step[data-object-id="b3"] .step-label');
      await label.waitFor();
      await settle(page);
      const bounds = () => label.evaluate(node => (node as SVGGraphicsElement).getBBox().width);
      const original = await bounds();
      // The system font varies by platform. Exercise a wider setting after the initial paint.
      for (const spacing of ['0.06em', '0.15em']) {
        await label.locator('tspan').evaluate((node, value) => { (node as SVGGraphicsElement).style.letterSpacing = value; }, spacing);
        await settle(page);
        assert.ok(await bounds() > original);
        const segment = page.locator('.judged-segment[x2="860"][y2="340"]');
        assert.equal(await segment.count(), 1);
        assert.equal(await segment.getAttribute('x1'), '400');
        assert.equal(await segment.getAttribute('y1'), '240');
        collisions.push(...(await page.evaluate(linesOverLabels)).map(error => `${width} ${spacing}: ${error}`));
      }
    } finally { await s.close(); }
  }
  assert.deepEqual(collisions, [], 'no line may show through Done');
});
