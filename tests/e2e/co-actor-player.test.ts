import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright';
import { setLanguage, startSchedulePlayer } from '../support/player-states.ts';

/** The status shape of a schedule entry (design-language §7.3): the outcome never rests on colour or wording alone. */
async function shape(page: Page, status: string): Promise<string | null> {
  const icon = page.getByTestId('schedule').getByRole('listitem').filter({ has: page.getByTestId('schedule-' + status) }).locator('.pn-status').first();
  return (await icon.getAttribute('class'))?.match(/pn-status--(\w+)/)?.[1] ?? null;
}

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
    const card = await page.getByTestId('schedule').innerText();
    assert.match(card, en ? /After your change 1: Rename step “Ship” to “Sent”\./ : /Nach deiner Änderung 1: Schritt „Ship“ in „Sent“ umbenennen\./);
    // The card names the actor once, with the label History and the head use; entries do not repeat it.
    assert.equal(card.split(actor).length - 1, 1);
    assert.doesNotMatch(card, /Scripted colleague|planned change|Skriptgesteuerter Kollege|geplante Änderung/);
    assert.equal(await shape(page, 'pending'), 'pending');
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
    // At 320 px and 200 % text the actor's label wraps inside the card or head that holds it.
    if (!en) {
      await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
      const spill = await page.evaluate(() => [...document.querySelectorAll('[data-testid=schedule] .pn-chip, [data-testid=history-actor], [data-testid=head-actor] .pn-chip')]
        .filter(chip => chip.getBoundingClientRect().right > Math.min(innerWidth, chip.closest('.pn-card, .practice-head')!.getBoundingClientRect().right) + 0.5)
        .map(chip => `${chip.closest('[data-testid]')?.getAttribute('data-testid')}: ${chip.textContent}`));
      await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
      assert.deepEqual(spill, []);
    }
    assert.match(await count.innerText(), /1$/);
    assert.match(await page.getByTestId('schedule-done').innerText(), /2/);
    assert.equal(await shape(page, 'done'), 'met');
    assert.equal(await page.getByTestId('undo').getAttribute('aria-label'), en ? 'Undo the colleague’s last change' : 'Rückgängig: letzte Änderung des Kollegen zurücknehmen');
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
      assert.doesNotMatch(await page.getByTestId('schedule').innerText(), /precondition_failed/);
      assert.equal(await page.getByTestId('schedule-code').textContent(), 'precondition_failed');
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
  assert.match(await items.nth(0).innerText(), /^Applied earlier as action 2\s+After your change 1: Rename step “Ship” to “Sent”\.\s+No longer in History\./);
  assert.match(await items.nth(1).innerText(), /^Applied as action 2\s+After your change 2: Rename step “Check” to “Inspect”\./);
  // Two outcomes with the same number differ at a glance by their shape, not by colour alone.
  assert.equal(await shape(page, 'past'), 'stale');
  assert.equal(await shape(page, 'done'), 'met');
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
    assert.match(await item.innerText(), en ? /^Pending\s+After your change 1: / : /^Ausstehend\s+Nach deiner Änderung 1: /);
    assert.match(await item.innerText(), plan);
    assert.doesNotMatch(await item.innerText(), done);
    await page.locator('[data-object-id="c"]').first().focus();
    await page.keyboard.press('Delete');
    await page.getByTestId('schedule-refused').waitFor();
    const spoken = page.getByTestId('schedule-live');
    const outcome = en ? /^Colleague \(scripted\)\. Not applied\. / : /^Kollege \(skriptgesteuert\)\. Nicht ausgeführt\. /;
    await spoken.filter({ hasText: outcome }).waitFor({ state: 'attached' });
    // Said in everyday words: what happened, what it means and what the person can do. The host's
    // code is a technical identifier (design-language §4): never spoken, only behind Technical details.
    const announcement = await spoken.textContent() ?? '';
    const means = en ? /Nothing on the board changed and the colleague will not try again\. If the goal still needs this change, make it yourself\./
      : /An der Arbeitsfläche hat sich nichts geändert, und der Kollege versucht es nicht erneut\. Braucht das Ziel diese Änderung noch, nimm sie selbst vor\./;
    assert.match(announcement, outcome);
    assert.match(announcement, plan);
    assert.match(announcement, means);
    assert.doesNotMatch(announcement, /precondition_failed|host|Host/);
    assert.doesNotMatch(announcement, done);
    assert.match(await item.innerText(), en ? /^Not applied\s+After your change 1: / : /^Nicht ausgeführt\s+Nach deiner Änderung 1: /);
    assert.match(await item.innerText(), plan);
    assert.match(await item.innerText(), means);
    assert.doesNotMatch(await item.innerText(), /precondition_failed/);
    assert.doesNotMatch(await item.innerText(), done);
    assert.equal(await shape(page, 'refused'), 'unmet');
    // The code sits one disclosure deeper, titled like every other technical detail, in the mono voice.
    const details = item.locator('details');
    assert.equal(await details.locator('summary').innerText(), en ? 'Technical details' : 'Technische Details');
    await details.locator('summary').focus();
    await page.keyboard.press('Enter');
    assert.equal(await item.getByTestId('schedule-code').innerText(), 'precondition_failed');
    assert.match(await item.getByTestId('schedule-code').evaluate(node => getComputedStyle(node).fontFamily), /mono/i);
    // The outcome leads: never smaller or lighter than the plan below it.
    const [lead, body] = await Promise.all([page.getByTestId('schedule-refused'), item.getByTestId('schedule-plan')].map(node => node.evaluate(el => {
      const style = getComputedStyle(el);
      return { size: parseFloat(style.fontSize), weight: Number(style.fontWeight), color: style.color };
    })));
    assert.ok(lead!.size >= body!.size && lead!.weight > body!.weight, JSON.stringify({ lead, body }));
    assert.equal(await page.getByTestId('rejection').count(), 0);
    const view = await s.observe();
    assert.equal(view.schedule?.entries[0]?.status, 'refused');
    assert.deepEqual(s.external, []);
  });
}
