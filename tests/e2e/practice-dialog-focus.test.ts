import assert from 'node:assert/strict';
import { test } from 'node:test';
import { settle, startDrawioPlayer } from '../support/player-states.ts';

test('cancelling a practice form returns to its tool after a redraw, or Add after deletion', async () => {
  const session = await startDrawioPlayer({ width: 320, height: 900 });
  const { page } = session;
  const results: string[] = [];
  try {
    const step = page.locator('[data-object-id="a"]').first();
    await step.focus();
    for (const change of ['none', 'rename', 'delete'] as const) {
      await page.getByTestId('action-style').focus();
      await page.keyboard.press('Enter');
      await page.getByTestId('input-shape').waitFor();
      assert.equal(await page.locator(':focus').getAttribute('data-testid'), 'input-shape');
      if (change !== 'none') {
        // A second client can change the board while the native dialog is open.
        const action = change === 'rename'
          ? { name: 'rename_step', params: { id: 'a', label: 'Updated' } }
          : { name: 'delete_step', params: { id: 'a' } };
        assert.ok((await session.post('act', { action })).ok);
        if (change === 'rename') await page.locator('[data-step-id="a"]').getByText('Updated').waitFor();
        else await step.waitFor({ state: 'detached' });
      }
      if (change === 'none') await page.keyboard.press('Escape');
      else {
        await page.getByTestId('action-submit').focus();
        await page.keyboard.press('Tab');
        assert.equal(await page.locator(':focus').getAttribute('data-testid'), 'action-cancel');
        await page.keyboard.press('Enter');
      }
      await page.getByTestId('input-shape').waitFor({ state: 'detached' });
      await settle(page);
      results.push(await page.evaluate(() => {
        const active = document.activeElement;
        if (!active || active === document.body) return 'no focus';
        const rect = active.getBoundingClientRect();
        if (rect.top < document.querySelector('.shell-bar')!.getBoundingClientRect().bottom || rect.bottom > innerHeight) return 'obscured';
        return active.getAttribute('data-testid') ?? active.tagName;
      }));
      assert.equal((await session.observe()).step, results.length - 1);
    }
    assert.deepEqual(results, ['action-style', 'action-style', 'action-add']);
    assert.deepEqual(session.external, []);
  } finally { await session.close(); }
});
