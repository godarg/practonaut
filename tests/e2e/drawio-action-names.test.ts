import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DRAWIO_STATES, setLanguage, startDrawioPlayer } from '../support/player-states.ts';

test('after draw.io refuses a group, style and grouping buttons have accessible names starting with their visible labels', async () => {
  const refused = DRAWIO_STATES.find(state => state.id === 'drawio-constraint-refused');
  assert.ok(refused);
  const session = await startDrawioPlayer({ width: 1280, height: 900 });
  const { page } = session;
  const missing: string[] = [];
  try {
    const labels = {
      en: { style: 'Style', group: 'Group', ungroup: 'Ungroup' },
      de: { style: 'Stil', group: 'Gruppe', ungroup: 'Lösen' },
    };
    for (const language of ['en', 'de'] as const) {
      await setLanguage(page, language);
      await refused.enter(session);
      for (const [action, label] of Object.entries(labels[language])) {
        const button = page.getByTestId(`action-${action}`);
        assert.equal(await button.innerText(), label);
        // A substring such as "lösen" in "auflösen" is not a whole spoken word.
        const name = new RegExp(`^${label}(?![\\p{L}\\p{N}])`, 'iu');
        if (!await button.and(page.getByRole('button', { name })).isVisible()) {
          missing.push(`${language} ${label}: ${await button.ariaSnapshot()}`);
        }
      }
    }
    assert.deepEqual(missing, []);
    assert.deepEqual(session.external, []);
  } finally { await session.close(); }
});

test('a passive Player receives the precise remedy for a cross-frame group over the event stream', async () => {
  const session = await startDrawioPlayer({ width: 390, height: 900 });
  const practice = DRAWIO_STATES.find(state => state.id === 'drawio-practice')!;
  const { page } = session;
  try {
    for (const [language, phrase] of [['en', 'Put the steps into one frame first'], ['de', 'Lege die Schritte zuerst in denselben Rahmen']] as const) {
      await setLanguage(page, language);
      await practice.enter(session);
      const b = (await session.observe()).state.objects.b as { x: number; y: number };
      for (const action of [{ name: 'set_frame', params: { id: 'b', frameId: null } },
        { name: 'move_step', params: { id: 'b', x: b.x, y: b.y + 260 } }]) {
        assert.ok((await session.post('act', { action })).ok);
      }
      await page.waitForFunction(() => document.querySelectorAll('[data-testid=history-entry]').length === 2);
      const before = await session.observe();
      // This action happens outside the page, so an HTTP reply cannot mask a lossy event.
      const refused = await session.post('act', { action: { name: 'group_steps', params: { id: 'a', with: 'b' } } });
      assert.equal(refused.ok, false);
      if (!refused.ok) assert.equal(refused.error.code, 'constraint_refused');
      const notice = page.locator('.notice.error');
      await notice.waitFor();
      assert.ok((await notice.innerText()).includes(phrase), await notice.innerText());
      assert.equal((await session.observe()).hash, before.hash);
    }
    assert.deepEqual(session.external, []);
  } finally { await session.close(); }
});
