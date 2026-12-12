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
      assert.ok((await session.post('reset', { confirmed: true })).ok);
      await page.waitForFunction(() => document.querySelectorAll('[data-testid=history-entry]').length === 0);
      assert.equal(await notice.count(), 0, 'a successful external reset must clear the old remedy');
      assert.equal(await page.getByTestId('live-announcer').textContent(), '');
    }
    assert.deepEqual(session.external, []);
  } finally { await session.close(); }
});

test('late refusals cannot replace a newer board, even when undo restored its hash', async () => {
  const session = await startDrawioPlayer({ width: 1366, height: 900 });
  const { page } = session;
  try {
    await setLanguage(page, 'en');
    const before = await session.observe();
    assert.ok((await session.post('act', { action: { name: 'set_frame', params: { id: 'b', frameId: null } } })).ok);
    const intermediate = await session.observe();
    assert.ok((await session.post('undo', {})).ok);
    const current = await session.observe();
    assert.equal(before.hash, current.hash);
    assert.notEqual(intermediate.hash, current.hash);
    assert.ok(current.revision > before.revision);
    // Control the event order. Resume and the board still come from the real host.
    await page.addInitScript(() => {
      const original = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        if (String(input) !== '/api/events') return original(input, init);
        return new Response(new ReadableStream({ start(controller) {
          Object.assign(window, { injectRefusal(revision: number, hash: string) {
            const error = { code: 'constraint_refused', message: 'refused', details: { constraint: 'group-within-one-frame' } };
            const data = JSON.stringify({ type: 'rejected', revision, hash, error });
            controller.enqueue(new TextEncoder().encode('data: ' + data + '\n\n'));
          } });
        } }), { headers: { 'Content-Type': 'text/event-stream' } });
      };
    });
    await page.reload();
    await page.getByTestId('board').waitFor();
    await page.waitForFunction(() => 'injectRefusal' in window);
    const inject = (revision: number, hash: string) => page.evaluate(async ({ revision, hash }) => {
      (window as unknown as { injectRefusal(r: number, h: string): void }).injectRefusal(revision, hash);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, { revision, hash });
    const notice = page.locator('.notice.error');
    await inject(before.revision, before.hash);
    assert.equal(await notice.count(), 0, 'stale revision');
    await inject(current.revision, intermediate.hash);
    assert.equal(await notice.count(), 0, 'different state');
    await inject(current.revision, current.hash);
    assert.match(await notice.innerText(), /Put the steps into one frame first/);
  } finally { await session.close(); }
});

test('a late HTTP response cannot revive a refusal after another client reset the board', async () => {
  const session = await startDrawioPlayer({ width: 390, height: 900 });
  const { page } = session;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  try {
    await DRAWIO_STATES.find(state => state.id === 'drawio-practice')!.enter(session);
    const b = (await session.observe()).state.objects.b as { x: number; y: number };
    for (const action of [{ name: 'set_frame', params: { id: 'b', frameId: null } },
      { name: 'move_step', params: { id: 'b', x: b.x, y: b.y + 260 } }]) {
      assert.ok((await session.post('act', { action })).ok);
    }
    await page.waitForFunction(() => document.querySelectorAll('[data-testid=history-entry]').length === 2);
    let received!: (code: string) => void;
    const arrived = new Promise<string>(resolve => { received = resolve; });
    await page.route('**/api/act', async route => {
      const response = await route.fetch();
      const reply = await response.json();
      received(reply.error?.code);
      await held;
      await route.fulfill({ response });
    });
    await page.locator('[data-object-id="a"]').first().click();
    await page.getByTestId('action-group').click();
    await page.getByTestId('cancel-preview').waitFor();
    await page.locator('[data-object-id="b"]').first().click();
    assert.equal(await arrived, 'constraint_refused');
    assert.ok((await session.post('reset', { confirmed: true })).ok);
    release();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid=history-entry]').length === 0);
    assert.equal(await page.locator('.notice.error').count(), 0, 'old HTTP refusal');
  } finally { release(); await session.close(); }
});
