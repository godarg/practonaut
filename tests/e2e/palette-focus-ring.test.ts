import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DRAWIO_STATES, settle, startDrawioPlayer } from '../support/player-states.ts';

test('returning to a palette tool reveals its whole focus ring and leaves a visible ring in place', async () => {
  const session = await startDrawioPlayer({ width: 1366, height: 900 });
  const { page } = session;
  try {
    const refused = DRAWIO_STATES.find(state => state.id === 'drawio-constraint-refused');
    assert.ok(refused);
    await refused.enter(session);
    const tool = page.getByTestId('action-frame');
    for (const gap of [48, 5, 0]) {
      await tool.focus();
      await page.keyboard.press('Enter');
      await page.getByTestId('input-frameId').waitFor();
      // Put the tool at the lower edge while its dialog is open, independently of any scroll margin.
      const before = await tool.evaluate((button, space) => {
        window.scrollBy({ top: Math.ceil(button.getBoundingClientRect().bottom + space - innerHeight), behavior: 'instant' });
        return { y: scrollY, gap: innerHeight - button.getBoundingClientRect().bottom };
      }, gap);
      assert.ok(before.gap >= gap && before.gap < gap + 1, JSON.stringify(before));
      await page.keyboard.press('Escape');
      await page.getByTestId('input-frameId').waitFor({ state: 'detached' });
      await settle(page);
      const after = await tool.evaluate(button => {
        const rect = button.getBoundingClientRect(), css = getComputedStyle(button);
        const ring = parseFloat(css.outlineWidth) + parseFloat(css.outlineOffset);
        return { y: scrollY, visible: button.matches(':focus-visible'), ring,
          below: innerHeight - rect.bottom - ring,
          above: rect.top - ring - document.querySelector('.shell-bar')!.getBoundingClientRect().bottom };
      });
      assert.ok(after.visible && after.ring > 0 && after.below >= 0 && after.above >= 0, JSON.stringify(after));
      if (before.gap >= after.ring) assert.equal(after.y, before.y);
    }
    assert.deepEqual(session.external, []);
  } finally { await session.close(); }
});
