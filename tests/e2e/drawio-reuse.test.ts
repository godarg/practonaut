import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setLanguage, startDrawioPlayer } from '../support/player-states.ts';

test('a current manual draw.io library export offers the matching, selectable CLI command', async t => {
  const session = await startDrawioPlayer({ taskId: 'connect', width: 320 });
  const { page } = session;
  const reuse = page.getByTestId('export-reuse');
  const prepare = async () => {
    await page.getByTestId('export-prepare').click();
    await page.getByTestId('export-ready').waitFor();
  };
  try {
    t.diagnostic('draw.io mirror: ' + session.picture?.kind);
    await prepare();
    assert.equal(await reuse.count(), 0, 'no actions to reuse');
    await page.locator('[data-object-id="a"]').first().click();
    await page.getByTestId('action-rename').click();
    const label = 'Review --out other';
    await page.getByTestId('input-label').fill(label);
    await page.getByTestId('action-submit').click();
    await page.locator('[data-step-id="a"]').getByText(label).waitFor();
    await prepare();
    assert.equal(await reuse.count(), 1);
    for (const [part, name] of [['session', 'practonaut-session.json'], ['native', 'practonaut.drawio']] as const) {
      const pending = page.waitForEvent('download');
      await page.getByTestId('export-' + part).click();
      const file = await pending;
      assert.equal(file.suggestedFilename(), name);
      assert.equal(await file.failure(), null);
    }
    const expected = 'practonaut tasks from-session practonaut-session.json practonaut.drawio --app drawio --out packs/my-route';
    for (const language of ['en', 'de'] as const) {
      await setLanguage(page, language);
      const summary = reuse.locator('summary');
      await summary.focus();
      if (!(await reuse.evaluate(el => (el as HTMLDetailsElement).open))) await page.keyboard.press('Enter');
      const code = reuse.locator('code');
      await code.waitFor();
      assert.equal(await code.textContent(), expected);
      assert.ok(await code.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth));
      await page.keyboard.press('Tab');
      assert.equal(await page.locator(':focus').getAttribute('data-testid'), 'select-task-command');
      await page.keyboard.press('Enter');
      assert.equal(await page.evaluate(() => getSelection()?.toString()), expected);
    }
    await page.getByTestId('undo').click();
    await page.getByTestId('export-stale').waitFor();
    assert.equal(await reuse.count(), 0, 'stale instructions removed');
    assert.deepEqual(session.external, []);
  } finally { await session.close(); }
});
