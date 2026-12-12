import {test} from 'node:test';
import assert from 'node:assert/strict';
import {startPlayer,CREATE_PROGRESS_STATES} from '../support/player-states.ts';
import {TAB_SESSION_KEY} from '../../src/player/tab-session.ts';
import {TOKEN_HEADER} from '../../src/host/protocol.ts';

test('practice-only cached resume retains practice and editor but never author access',{timeout:60_000},async()=>{
 const s=await startPlayer();
 try{
  const held=await s.page.evaluate(key=>JSON.parse(sessionStorage.getItem(key)!) as {token:string;authorToken?:string;sessionId:string;workspace:string},TAB_SESSION_KEY);
  assert.ok(held.authorToken);assert.equal(held.token!==held.authorToken,true,'the capabilities must be distinct');assert.equal(held.sessionId,(await s.observe()).sessionId);
  const reply=await(await fetch(s.host.origin+'/api/resume',{headers:{[TOKEN_HEADER]:s.host.token}})).json();
  assert.equal(reply.ok,true);assert.equal(reply.value.authorEnabled,false);assert.equal(Object.hasOwn(reply.value,'authorToken'),false);assert.equal(Object.hasOwn(reply.value,'token'),false);
  await s.page.evaluate(key=>{const value=JSON.parse(sessionStorage.getItem(key)!);delete value.authorToken;value.workspace='author';sessionStorage.setItem(key,JSON.stringify(value));},TAB_SESSION_KEY);
  let authorReads=0;s.page.on('request',r=>{if(new URL(r.url()).pathname==='/api/author')authorReads++;});
  await s.page.reload();await s.page.getByTestId('board').waitFor();assert.equal(await s.page.getByTestId('mode-author').isDisabled(),true,'Create is shown on every route but never opens without author access');
  await s.page.getByTestId('mode-editor').click();await s.page.waitForFunction(()=>document.body.dataset.workspace==='editor');assert.equal(authorReads,0);
  await s.page.getByTestId('mode-board').click();const hinted=s.page.waitForResponse(response=>response.url().endsWith('/api/hint'));await s.page.getByTestId('hint').click();assert.equal((await hinted).status(),200);assert.equal((await s.observe()).hintsOpened,1);
  assert.equal(await s.page.getByTestId('create-exercise').count(), 0, 'practice-only tabs must not invite users to Create');
  assert.equal(await s.page.evaluate(key=>Object.hasOwn(JSON.parse(sessionStorage.getItem(key)!),'authorToken'),TAB_SESSION_KEY),false);
 }finally{await s.close();}
});

test('mismatched author resume host instance clears both credentials fail closed',{timeout:30_000},async()=>{
 const s=await startPlayer();
 try{
  const heldAuthor=await s.page.evaluate(key=>JSON.parse(sessionStorage.getItem(key)!).authorToken as string,TAB_SESSION_KEY);
  await s.page.route('**/api/resume',async route=>{const response=await route.fetch(),reply=await response.json();if(route.request().headers()['x-practonaut-token']===heldAuthor){reply.value.view.sessionId='22222222-2222-4222-8222-222222222222';}await route.fulfill({response,json:reply});});
  await s.page.reload();await s.page.locator('.shell-message--danger').waitFor();assert.equal(await s.page.getByTestId('board').count(),0);
  assert.equal(await s.page.evaluate(key=>sessionStorage.getItem(key),TAB_SESSION_KEY),null);
 }finally{await s.close();}
});

test('actual author_required refusal preserves the legitimate held cache and practice',{timeout:60_000},async()=>{
 const s=await startPlayer({ legacyRepair: true });
 try{
  const before=await s.page.evaluate(key=>JSON.parse(sessionStorage.getItem(key)!) as {token:string;authorToken:string;sessionId:string},TAB_SESSION_KEY);
  await CREATE_PROGRESS_STATES.find(state=>state.id==='create-author-required')!.enter(s);
  const after=await s.page.evaluate(key=>JSON.parse(sessionStorage.getItem(key)!) as {token:string;authorToken:string;sessionId:string},TAB_SESSION_KEY);
  assert.equal(after.token===before.token&&after.authorToken===before.authorToken&&after.sessionId===before.sessionId,true,'held credentials and host binding are unchanged');
  assert.match(await s.page.getByTestId('recovery-status').innerText(),/author access|Autorenzugriff/);
  await s.page.getByTestId('mode-board').click();const hinted=s.page.waitForResponse(response=>response.url().endsWith('/api/hint'));await s.page.getByTestId('hint').click();assert.equal((await hinted).status(),200);assert.equal((await s.observe()).hintsOpened,1);
  assert.equal(await s.page.evaluate(key=>JSON.parse(sessionStorage.getItem(key)!).schema,TAB_SESSION_KEY),'practonaut.tab-session/2');
 }finally{await s.close();}
});

test('opening an authored exercise creates a noopener practice-only child without author cache',{timeout:120_000},async()=>{
 const s=await startPlayer({ legacyRepair: true });
 try{
  await CREATE_PROGRESS_STATES.find(state=>state.id==='create-finish')!.enter(s);
  const opened=s.context.waitForEvent('page');await s.page.getByTestId('recovery-launch').click();const child=await opened;
  await child.getByTestId('board').waitFor();assert.equal(await child.evaluate(()=>opener===null),true);
  const cache=await child.evaluate(key=>JSON.parse(sessionStorage.getItem(key)!) as Record<string,unknown>,TAB_SESSION_KEY);
  assert.equal(cache.schema,'practonaut.tab-session/2');assert.equal(Object.hasOwn(cache,'authorToken'),false);assert.equal(await child.getByTestId('mode-author').isDisabled(),true);
  const frame=await(await s.page.getByTestId('real-editor').elementHandle())!.contentFrame();assert.ok(frame);
  assert.equal(await frame.evaluate(key=>sessionStorage.getItem(key),TAB_SESSION_KEY),null);
  await child.close();
 }finally{await s.close();}
});

test('Create opens on two drawings without repair controls, including on resume', { timeout: 60_000 }, async () => {
  const s = await startPlayer();
  try {
    const { page } = s;
    await page.getByTestId('language-en').click();
    await page.getByTestId('mode-author').click();
    for (const language of ['en', 'de']) {
      if (language === 'de') {
        await page.reload();
        await page.getByTestId('language-de').click();
      }
      await page.waitForFunction(() => document.body.dataset.workspace === 'author');
      assert.equal(await page.getByTestId('create-way-record').count(), 0);
      assert.equal(await page.getByTestId('recovery-start').count(), 0);
      assert.equal(await page.getByTestId('author-advanced').isVisible(), false);
      await page.getByTestId('two-scenes-blank').waitFor();
      const intro = await page.getByTestId('create-ways').innerText();
      assert.match(intro, language === 'en' ? /Practice/ : /Üben/);
      assert.match(intro, /Excalidraw/);
      assert.match(intro, /draw\.io/);
      assert.match(intro, /--legacy-repair/);
    }
    assert.deepEqual(s.external, []);
  } finally { await s.close(); }
});

test('resuming a running repair can always stop and review, even without the presentation hint', { timeout: 90_000 }, async () => {
  const s = await startPlayer({ legacyRepair: true });
  const { page } = s;
  try {
    await CREATE_PROGRESS_STATES.find(state => state.id === 'create-recording')!.enter(s);
    // Simulate older resume metadata only. The real host still holds the recorded gestures.
    await page.route('**/api/resume', async route => {
      const response = await route.fetch();
      const json = await response.json();
      delete json.value.legacyRepair;
      await route.fulfill({ response, json });
    });
    await page.reload();
    // Hold the final refresh after loading the saved gestures. Review is already visible
    // but submitting a second mutation must stay disabled while the host is busy.
    const stop = page.getByTestId('recovery-stop-visible');
    await stop.waitFor();
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/author', async route => {
      const response = await route.fetch();
      await pending;
      await route.fulfill({ response });
    }, { times: 1 });
    const refresh = page.waitForRequest(request => request.url().endsWith('/api/author'));
    const analyze = page.getByTestId('recovery-analyze');
    try {
      await Promise.all([refresh, stop.click()]);
      await analyze.waitFor();
      assert.equal(await analyze.isDisabled(), true);
      assert.match(await page.getByTestId('recovery-status').innerText(), /Working locally|Lokale Verarbeitung/);
    } finally { release(); }
    await page.getByTestId('recovery-status').filter({ hasNotText: /Working locally|Lokale Verarbeitung/ }).waitFor();
    assert.equal(await analyze.isEnabled(), true);
    assert.deepEqual(s.external, []);
  } finally { await s.close(); }
});

test('opening Create on a phone shows the guide instead of the empty editor below it', { timeout: 60_000 }, async () => {
  for (const legacyRepair of [false, true]) {
    const s = await startPlayer({ legacyRepair, width: 320, height: 844 });
    const { page } = s;
    try {
      for (const [width, language] of [[320, 'en'], [390, 'de']] as const) {
        await page.setViewportSize({ width, height: 844 });
        await page.getByTestId('language-' + language).click();
        await page.getByTestId('mode-author').click();
        await page.getByTestId(legacyRepair ? 'recovery-title' : 'two-scenes-blank').waitFor();
        const entrance = await page.evaluate(() => {
          const ways = document.querySelector('[data-testid=create-ways]')!.getBoundingClientRect();
          const bar = document.querySelector('.shell-bar')!.getBoundingClientRect();
          const start = document.querySelector('[data-testid=two-scenes-blank]')?.getBoundingClientRect();
          return { guide: ways.top >= bar.bottom && ways.bottom <= innerHeight,
            start: !!start && start.top >= bar.bottom && start.bottom <= innerHeight };
        });
        assert.equal(entrance.guide, true, 'the guide must start below the app bar');
        if (!legacyRepair) assert.equal(entrance.start, true, 'the first drawing action must be in view');
        await page.getByTestId('mode-board').click();
        await page.waitForFunction(() => document.body.dataset.workspace === 'board');
      }
    } finally { await s.close(); }
  }
});

for (const legacyRepair of [false, true]) {
  test(`the practice invitation describes the actual Create destination (repair enabled: ${legacyRepair})`, async () => {
    const s = await startPlayer({ legacyRepair });
    const { page } = s;
    try {
      for (const language of ['en', 'de']) {
        await page.getByTestId('language-' + language).click();
        const open = async (repair: boolean) => {
          const invitation = page.locator('.invite');
          const drawText = language === 'en' ? /Draw the start and goal/ : /Zeichne den Start und das Ziel/;
          const repairText = language === 'en' ? /how the diagram is repaired/ : /wie das Diagramm repariert wird/;
          assert.match(await invitation.innerText(), repair ? repairText : drawText);
          assert.doesNotMatch(await invitation.innerText(), repair ? drawText : repairText);
          await invitation.getByTestId('create-exercise').click();
          await page.getByTestId(repair ? 'recovery-title' : 'two-scenes-blank').waitFor();
          assert.equal(await page.getByTestId(repair ? 'two-scenes-blank' : 'recovery-title').isVisible(), false);
        };
        await open(legacyRepair);
        if (legacyRepair) {
          await page.getByTestId('create-way-draw').click();
          await page.getByTestId('two-scenes-blank').waitFor();
          await page.getByTestId('mode-board').click();
          await page.getByTestId('board').waitFor();
          await open(false);
          await page.getByTestId('create-way-record').click();
          await page.getByTestId('recovery-title').waitFor();
        }
        await page.getByTestId('mode-board').click();
        await page.getByTestId('board').waitFor();
      }
      assert.deepEqual(s.external, []);
    } finally { await s.close(); }
  });
}

test('the practice invitation follows editor readiness through a failed font load and retry', async () => {
  const s = await startPlayer();
  const { page } = s;
  try {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    const font = '**/fonts/Excalifont/Excalifont-Regular-623ccf21b21ef6b3a0d87738f77eb071.woff2';
    let faults = 0;
    await page.route(font, route => { faults++; return route.abort('failed'); });
    await page.reload();
    const retry = page.getByTestId('engine-retry');
    await retry.waitFor();
    assert.ok(faults > 0);
    const invite = page.getByTestId('create-exercise');
    assert.equal(await page.getByTestId('mode-author').isDisabled(), true);
    assert.equal(await invite.isVisible(), true);
    assert.equal(await invite.isDisabled(), true);
    await page.unroute(font);
    await retry.click();
    await invite.click();
    await page.getByTestId('two-scenes-blank').waitFor();
    assert.deepEqual(errors, []);
    assert.deepEqual(s.external, []);
  } finally { await s.close(); }
});
