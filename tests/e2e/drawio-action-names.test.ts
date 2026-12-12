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
