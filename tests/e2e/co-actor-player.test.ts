import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright';
import { setLanguage, startSchedulePlayer } from '../support/player-states.ts';

async function activate(page: Page, id: string): Promise<void> {
  const button = page.getByTestId(id);
  await button.focus();
  assert.equal(await page.locator(':focus').getAttribute('data-testid'), id);
  await page.keyboard.press('Enter');
}

for (const language of ['en', 'de'] as const) {
  test(`scheduled colleague: separate history, linear undo, reset and variant by keyboard (${language})`, async t => {
    const s = await startSchedulePlayer({ width: language === 'de' ? 320 : 1366 });
    t.after(() => s.close());
    const { page } = s;
    await setLanguage(page, language);
    const en = language === 'en';
    const actor = en ? 'Colleague (scripted)' : 'Kollege (skriptgesteuert)';
    const count = page.getByTestId('schedule-count');
    assert.equal(await page.getByTestId('schedule-pending').count(), 1);
    assert.match(await page.getByTestId('schedule').innerText(), en ? /after your change 1.*Ship.*Sent/ : /nach deiner Änderung 1.*Ship.*Sent/);
    assert.match(await count.innerText(), /0$/);
    assert.equal(await page.getByTestId('export-prepare').count(), 0);
    await page.locator('[data-object-id="a"]').first().focus();
    await activate(page, 'action-rename');
    await page.getByTestId('input-label').fill('Review');
    await activate(page, 'action-submit');
    const actors = page.getByTestId('history-actor');
    await actors.nth(1).waitFor();
    assert.deepEqual(await actors.allTextContents(), [en ? 'You' : 'Du', actor]);
    assert.ok(await page.getByTestId('head-actor').isVisible());
    assert.match(await page.getByTestId('head-actor').innerText(), en ? /Colleague/ : /Kollege/);
    assert.match(await count.innerText(), /1$/);
    assert.match(await page.getByTestId('schedule-done').innerText(), /2/);
    assert.match(await page.getByTestId('undo').getAttribute('aria-label') ?? '', en ? /^Undo.*colleague/i : /^Rückgängig.*Kolleg/);
    await page.getByTestId('undo').focus();
    await page.keyboard.press('Tab');
    assert.equal(await page.locator(':focus').getAttribute('data-testid'), 'reset');
    await page.keyboard.press('Enter');
    assert.match(await page.getByTestId('reset-dialog').innerText(), en ? /colleague.*again/is : /Kolleg.*erneut/s);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator(':focus').getAttribute('data-testid'), 'reset');
    await activate(page, 'new-variant');
    assert.match(await page.getByTestId('change-dialog').innerText(), en ? /colleague.*again/is : /Kolleg.*erneut/s);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator(':focus').getAttribute('data-testid'), 'new-variant');
    await activate(page, 'undo');
    await page.getByTestId('schedule-past').waitFor();
    assert.match(await count.innerText(), /2$/);
    assert.equal(await page.getByTestId('schedule-live').textContent(), '');
    assert.deepEqual(await actors.allTextContents(), [en ? 'You' : 'Du']);
    assert.equal(await page.getByTestId('head-actor').count(), 0);
    await activate(page, 'reset');
    await activate(page, 'reset-confirm');
    await count.filter({ hasText: /3$/ }).waitFor();
    assert.equal(await actors.count(), 0);
    assert.match(await page.getByTestId('schedule-past').innerText(), /2/);
    await activate(page, 'new-variant');
    await count.filter({ hasText: /4$/ }).waitFor();
    assert.match(await page.getByTestId('schedule-past').innerText(), /2/);
    assert.equal((await s.observe()).step, 0);
    await activate(page, 'task-picker');
    await activate(page, 'task-picker-option-T2');
    await page.getByTestId('schedule').waitFor({ state: 'detached' });
    assert.equal(await page.getByTestId('schedule-live').count(), 0);
    await activate(page, 'task-picker');
    await activate(page, 'task-picker-option-T1');
    await page.getByTestId('schedule-pending').waitFor();
    assert.match(await count.innerText(), /0$/);
    assert.deepEqual(s.external, []);
  });
}

test('SSE before the HTTP reply keeps the two announcements and selects only the owner’s creation', async t => {
  const s = await startSchedulePlayer({}, [{ after: 1, action: { name: 'add_step', params: {
    frameId: null, label: 'Archive', x: 900, y: 300, width: 160, height: 80, shape: 'ellipse',
  } } }]);
  t.after(() => s.close());
  const { page } = s;
  await setLanguage(page, 'en');
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/act', async route => {
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  }, { times: 1 });
  try {
    await activate(page, 'action-add');
    await page.getByTestId('input-label').fill('Mine');
    await activate(page, 'action-submit');
    await page.getByTestId('history-actor').nth(1).waitFor({ timeout: 10_000 });
    assert.match(await page.getByTestId('schedule-live').textContent() ?? '', /Colleague.*Archive/);
  } finally { release(); }
  await page.getByTestId('live-announcer').filter({ hasText: 'Mine' }).waitFor({ state: 'attached' });
  assert.doesNotMatch(await page.getByTestId('live-announcer').textContent() ?? '', /Archive/);
  const view = await s.observe();
  assert.deepEqual(view.history.map(row => row.actor.kind), ['human', 'co-actor']);
  const chosen = await page.locator(':focus').getAttribute('data-object-id');
  assert.ok(chosen);
  const step = view.state.objects[chosen];
  assert.ok(step?.type === 'step' && step.label === 'Mine');
  assert.equal(await page.getByTestId('schedule-done').count(), 1);
});

test('a refused entry is never blamed on the person or rewound by an equal-revision pending event', async t => {
  const s = await startSchedulePlayer();
  t.after(() => s.close());
  const { page } = s;
  // Hold the real stream at the network boundary. Deliver the owner's pending event only after
  // the terminal status has arrived via HTTP. A reconnect then reads the actual host again.
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let connected!: () => void;
  const ready = new Promise<void>(resolve => { connected = resolve; });
  await page.route('**/api/events', async route => {
    const controller = new AbortController();
    try {
      const response = await fetch(route.request().url(), { headers: route.request().headers(), signal: controller.signal });
      const stream = response.body!.pipeThrough(new TextDecoderStream()).getReader();
      let bytes = '';
      connected();
      while (!bytes.split('\n\n').slice(0, -1).some(event => event.startsWith('event: changed'))) {
        const part = await stream.read();
        if (part.done) throw new Error('missing owner event');
        bytes += part.value;
      }
      const pending = bytes.split('\n\n').find(event => event.startsWith('event: changed'))!;
      const event = JSON.parse(pending.split('data: ')[1]!);
      assert.equal(event.view.schedule.entries[0].status, 'pending');
      assert.equal(event.view.revision, 1);
      await held;
      await route.fulfill({ contentType: 'text/event-stream', body: pending + '\n\n' });
    } finally { controller.abort(); }
  }, { times: 1 });
  try {
    await page.reload();
    await page.getByTestId('board').waitFor();
    await ready;
    await page.locator('[data-object-id="c"]').first().focus();
    await page.keyboard.press('Delete');
    await page.getByTestId('history-actor').waitFor();
    assert.equal(await page.getByTestId('schedule-refused').count(), 1);
    await page.evaluate(() => {
      new MutationObserver(records => {
        if (records.some(record => [...record.addedNodes].some(node => node instanceof Element && node.querySelector('[data-testid=schedule-pending]')))) {
          document.body.dataset.sawPending = 'true';
        }
      }).observe(document.body, { childList: true, subtree: true });
    });
    const recovered = page.waitForResponse(r => r.url().endsWith('/api/observe'));
    release();
    await recovered;
    assert.equal(await page.locator('body').getAttribute('data-saw-pending'), null);
    for (const language of ['en', 'de'] as const) {
      await setLanguage(page, language);
      assert.match(await page.getByTestId('schedule-refused').innerText(), /precondition_failed/);
      assert.equal(await page.getByTestId('rejection').count(), 0);
    }
    const view = await s.observe();
    assert.equal(view.revision, 1);
    assert.deepEqual(view.history.map(row => row.actor.kind), ['human']);
    assert.equal(view.schedule?.entries[0]?.status, 'refused');
  } finally { release(); }
});

test('HTTP before the colleague event reads the committed board instead of showing an undone edit', async t => {
  const s = await startSchedulePlayer();
  t.after(() => s.close());
  const { page } = s;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/events', async route => { await held; await route.continue(); }, { times: 1 });
  try {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByTestId('schedule-pending').waitFor();
    await page.locator('[data-object-id="a"]').first().focus();
    await activate(page, 'action-rename');
    await page.getByTestId('input-label').fill('Review');
    await activate(page, 'action-submit');
    await page.getByTestId('live-announcer').filter({ hasText: 'Review' }).waitFor({ state: 'attached' });
    assert.equal(await page.getByTestId('history-actor').count(), 2);
    assert.equal(await page.getByTestId('schedule-past').count(), 0);
    assert.equal(await page.getByTestId('schedule-done').count(), 1);
    assert.match(await page.getByTestId('schedule-live').textContent() ?? '', /Ship.*Sent/);
    assert.equal((await s.observe()).revision, 2, 'the read must never repeat the owner mutation');
  } finally { release(); }
});

test('two scheduled edits at the same history number are distinguished by entry, including an agent edit', async t => {
  const s = await startSchedulePlayer({}, [
    { after: 1, action: { name: 'rename_step', params: { id: { step: 'Ship' }, label: 'Sent' } } },
    { after: 2, action: { name: 'rename_step', params: { id: { step: 'Check' }, label: 'Inspect' } } },
  ]);
  t.after(() => s.close());
  const { page } = s;
  await setLanguage(page, 'en');
  const reply = await s.post('act', { actor: { kind: 'agent', client: 'Lynx' }, action: { name: 'rename_step', params: { id: 'a', label: 'Review' } } });
  assert.equal(reply.ok, true);
  await page.getByTestId('history-actor').nth(1).waitFor();
  assert.deepEqual(await page.getByTestId('history-actor').allTextContents(), ['Agent · Lynx', 'Colleague (scripted)']);
  await activate(page, 'undo');
  await page.getByTestId('schedule-count').filter({ hasText: /2$/ }).waitFor();
  await page.getByTestId('history-entry').filter({ hasText: 'Inspect' }).waitFor();
  assert.match(await page.getByTestId('schedule-past').innerText(), /2/);
  assert.match(await page.getByTestId('schedule-done').innerText(), /2/);
  const items = page.getByTestId('schedule').getByRole('listitem');
  assert.match(await items.nth(0).innerText(), /^Applied earlier as action 2\..*Rename step “Ship” to “Sent”/s);
  assert.match(await items.nth(1).innerText(), /^Applied as action 2\..*Rename step “Check” to “Inspect”/s);
  assert.equal((await s.observe()).step, 2);
});

// A plan is not yet a history entry. While an entry is pending or refused, neither the card nor the
// spoken status may describe the colleague's change as done; the outcome comes before the plan.
for (const language of ['en', 'de'] as const) {
  test(`a pending or refused entry reads as a plan, with its outcome first (${language})`, async t => {
    const s = await startSchedulePlayer({ width: 390 });
    t.after(() => s.close());
    const { page } = s;
    await setLanguage(page, language);
    const en = language === 'en';
    const plan = en ? /Rename step “Ship” to “Sent”\./ : /Schritt „Ship“ in „Sent“ umbenennen\./;
    const done = en ? /Renamed/ : /umbenannt/;
    const item = page.getByTestId('schedule').getByRole('listitem').first();
    assert.match(await item.innerText(), en ? /^Pending\s+Scripted colleague, planned change 1/ : /^Ausstehend\s+Skriptgesteuerter Kollege, geplante Änderung 1/);
    assert.match(await item.innerText(), plan);
    assert.doesNotMatch(await item.innerText(), done);
    await page.locator('[data-object-id="c"]').first().focus();
    await page.keyboard.press('Delete');
    await page.getByTestId('schedule-refused').waitFor();
    const spoken = page.getByTestId('schedule-live');
    await spoken.filter({ hasText: /precondition_failed/ }).waitFor({ state: 'attached' });
    const announcement = await spoken.textContent() ?? '';
    assert.match(announcement, en ? /^Not applied\. The host refused this change\. precondition_failed\. / : /^Nicht ausgeführt\. Der Host hat diese Änderung abgelehnt\. precondition_failed\. /);
    assert.match(announcement, plan);
    assert.doesNotMatch(announcement, done);
    assert.match(await item.innerText(), en ? /^Not applied.*precondition_failed\.\s+Scripted colleague/s : /^Nicht ausgeführt.*precondition_failed\.\s+Skriptgesteuerter Kollege/s);
    assert.match(await item.innerText(), plan);
    assert.doesNotMatch(await item.innerText(), done);
    assert.equal(await page.getByTestId('rejection').count(), 0);
    const view = await s.observe();
    assert.equal(view.schedule?.entries[0]?.status, 'refused');
    assert.deepEqual(s.external, []);
  });
}
