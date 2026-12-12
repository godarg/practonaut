import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {loadLibrary} from '../../src/library/index.ts';
import {fixture,changed} from './harness.ts';
import {PLAYER_STATES,startPlayer,setLanguage,setTheme} from '../support/player-states.ts';
import type {CurrentSessionExport} from '../../src/host/export-pair.ts';

test('current-session UI downloads both opaque files from one revision-bound envelope',{timeout:60_000},async()=>{
 const f=await fixture();
 try{
  assert.equal(await f.page.getByTestId('export-prepare').count(),1,'the actual player must expose current-session export');
  await f.page.locator('[data-object-id="a"]').first().click();await f.page.getByTestId('action-rename').click();await f.page.getByTestId('input-label').fill('Gruß 🚀');
  const renamed=f.page.waitForResponse(r=>r.url().endsWith('/api/act'));await f.page.getByTestId('action-submit').click();assert.equal((await(await renamed).json()).ok,true);
  await f.page.evaluate(()=>{
   const original=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL),counts={created:0,revoked:0,types:[] as string[]};Object.assign(window,{practonautDownloads:counts});
   URL.createObjectURL=value=>{counts.created++;if(value instanceof Blob)counts.types.push(value.type);return original(value);};URL.revokeObjectURL=url=>{counts.revoked++;revoke(url);};
  });
  const response=f.page.waitForResponse(r=>r.url().endsWith('/api/export'));let envelopes=0;f.page.on('request',r=>{if(r.url().endsWith('/api/export'))envelopes++;});
  await f.page.getByTestId('export-prepare').click();const reply=await(await response).json();assert.equal(reply.ok,true,JSON.stringify(reply));const envelope=reply.value as CurrentSessionExport;
  await f.page.getByTestId('export-ready').waitFor();
  assert.equal(await f.page.getByTestId('export-reuse').count(),0,'the example world is not the task library');
  for(const [id,artifact]of [['export-session',envelope.session],['export-native',envelope.native]] as const){
   const downloading=f.page.waitForEvent('download');await f.page.getByTestId(id).click();const download=await downloading;
   assert.equal(download.suggestedFilename(),artifact.file);const path=await download.path();assert.ok(path);const bytes=await readFile(path);
   assert.equal(bytes.toString('utf8'),artifact.utf8);assert.equal(createHash('sha256').update(bytes).digest('hex'),artifact.sha256);
   assert.equal(bytes.includes(Buffer.from(f.host.token)),false);
   assert.equal(artifact.utf8.includes('Gruß 🚀'),true,'opaque UTF-8 retains non-ASCII and astral labels');
  }
  await f.page.waitForFunction(()=>(window as unknown as {practonautDownloads:{created:number;revoked:number}}).practonautDownloads.revoked===2);
  assert.deepEqual(await f.page.evaluate(()=>(window as unknown as {practonautDownloads:{created:number;types:string[]}}).practonautDownloads),{created:2,revoked:2,types:['application/json','application/vnd.excalidraw+json']});
  assert.equal(envelopes,1,'two explicit downloads must use one cached envelope');const manifest=JSON.parse(envelope.session.utf8);
  assert.equal(manifest.revision,envelope.revision);assert.equal(manifest.hash,envelope.hash);assert.equal(manifest.nativeSha256,envelope.native.sha256);
  assert.deepEqual(manifest.world,manifest.session.world);assert.equal(manifest.seed,manifest.session.seed);assert.equal(manifest.taskId,manifest.session.taskId);
  const before=await f.observe();await f.page.getByTestId('hint').click();await f.page.getByTestId('export-stale').waitFor();
  assert.equal(await f.page.getByTestId('export-session').isDisabled(),true);assert.equal(await f.page.getByTestId('export-native').isDisabled(),true);assert.equal(envelopes,1);
  assert.equal((await f.observe()).revision,before.revision+1);
 }finally{await f.close();}
});

test('a changed native byte string with its unchanged digest cannot become a download',{timeout:30_000},async()=>{
 const f=await fixture();
 try{
  await f.page.route('**/api/export',async route=>{const response=await route.fetch(),reply=await response.json();assert.equal(reply.ok,true);reply.value.native.utf8+=' ';await route.fulfill({response,json:reply});});
  await f.page.getByTestId('export-prepare').click();await f.page.getByTestId('export-error').waitFor();
  assert.match(await f.page.getByTestId('export-error').innerText(),/confirmed bytes|bestätigten Bytes/);assert.equal(await f.page.getByTestId('export-native').count(),0);assert.equal(await f.page.getByTestId('export-session').count(),0);
 }finally{await f.close();}
});

test('model-only session clearly refuses the native/session export pair',{timeout:30_000},async()=>{
 const f=await fixture({mirror:'off'});
 try{assert.equal(await f.page.getByTestId('export-prepare').isDisabled(),true);assert.equal(await f.page.getByTestId('export-model-only').count(),1);assert.equal(await f.page.getByTestId('export-native').count(),0);}
 finally{await f.close();}
});


test('held export capture response finishes before the next real state is entered',{timeout:60_000},async()=>{
 const s=await startPlayer();
 try{for(const theme of ['light','dark'] as const)for(const language of ['en','de'] as const){
  await setTheme(s.page,theme);await setLanguage(s.page,language);
  await PLAYER_STATES.find(state=>state.id==='practice-export-loading')!.enter(s);assert.equal(await s.page.getByTestId('export-loading').count(),1);
  await PLAYER_STATES.find(state=>state.id==='practice-export-ready')!.enter(s);assert.equal(await s.page.getByTestId('export-ready').count(),1);assert.equal(await s.page.getByTestId('export-loading').count(),0);
 }}finally{await s.close();}
});

test('only a current pair from an edited library exercise offers the local task command', async () => {
  const f = await fixture({ world: loadLibrary().world, taskId: 'recolor', width: 320, mirror: 'required' });
  const page = f.page, reuse = page.getByTestId('export-reuse');
  const prepare = async () => {
    await page.getByTestId('export-prepare').click();
    await page.getByTestId('export-ready').waitFor();
  };
  try {
    await page.getByTestId('language-en').click();
    await prepare();
    assert.equal(await reuse.count(), 0, 'no actions to reuse');
    await page.locator('[data-object-id][aria-label*="failed"]').first().click();
    await page.getByTestId('action-rename').click();
    await page.getByTestId('input-label').fill('Never part of the command');
    await changed(f, () => page.getByTestId('action-submit').click());
    await prepare();
    assert.equal(await reuse.count(), 1);
    const expected = 'practonaut tasks from-session practonaut-session.json practonaut.excalidraw --out packs/my-route';
    const trigger = reuse.locator('summary');
    for (const language of ['en', 'de']) {
      if (language === 'de') await page.getByTestId('language-de').click();
      if (!(await reuse.evaluate(el => (el as HTMLDetailsElement).open))) {
        await trigger.focus();
        await page.keyboard.press('Enter');
      }
      const code = reuse.locator('code');
      await code.waitFor();
      assert.equal(await code.textContent(), expected);
      for (const width of [320, 390, 1280, 1366]) {
        await page.setViewportSize({ width, height: 900 });
        const layout = await code.evaluate(async el => {
          await document.fonts.ready;
          const split: string[] = [];
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          while (walker.nextNode()) {
            const node = walker.currentNode;
            for (const match of node.textContent!.matchAll(/\S+/g)) {
              const range = document.createRange();
              range.setStart(node, match.index);
              range.setEnd(node, match.index + match[0].length);
              if (range.getClientRects().length > 1) split.push(match[0]);
            }
          }
          return { split, fits: el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth };
        });
        assert.deepEqual(layout, { split: [], fits: true }, language + ' ' + width + ' ' + layout.split);
      }
      await trigger.focus();
      assert.equal(await reuse.evaluate(el => (el as HTMLDetailsElement).open), true, 'the instructions stay open');
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'select-task-command');
      await page.keyboard.press('Enter');
      assert.equal(await page.evaluate(() => getSelection()?.toString()), expected);
    }
    await page.getByTestId('hint').click();
    await page.getByTestId('export-stale').waitFor();
    assert.equal(await reuse.count(), 0, 'no guidance for stale files');
  } finally { await f.close(); }
});

test('an intact pair from another revision cannot pass as current, even on the same board', { timeout: 60_000 }, async () => {
  const f = await fixture();
  const { page } = f;
  try {
    const prepare = page.getByTestId('export-prepare');
    const capture = page.waitForResponse(response => response.url().endsWith('/api/export'));
    await prepare.click();
    const previous = (await (await capture).json()).value as CurrentSessionExport;
    await page.getByTestId('export-ready').waitFor();
    await page.locator('[data-object-id="a"]').first().click();
    await page.getByTestId('action-rename').click();
    await page.getByTestId('input-label').fill('Route A');
    await changed(f, () => page.getByTestId('action-submit').click());
    await page.getByTestId('board').focus();
    const same = await changed(f, () => page.keyboard.press('Control+z'));
    assert.equal(same.hash, previous.hash);
    assert.ok(same.revision > previous.revision);
    let hostRevision: number | undefined;
    await page.route('**/api/export', async route => {
      const response = await route.fetch();
      const reply = await response.json();
      hostRevision = reply.value.revision;
      reply.value.session = previous.session;
      reply.value.native = previous.native;
      await route.fulfill({ response, json: reply });
    }, { times: 1 });
    await prepare.click();
    await page.getByTestId('export-error').or(page.getByTestId('export-ready')).waitFor();
    assert.equal(hostRevision, same.revision);
    assert.equal(await page.getByTestId('export-error').count(), 1);
    for (const id of ['export-native', 'export-session', 'export-reuse'])
      assert.equal(await page.getByTestId(id).count(), 0);
    await prepare.click();
    await page.getByTestId('export-ready').waitFor();
    for (const id of ['export-native', 'export-session'])
      assert.equal(await page.getByTestId(id).isEnabled(), true);
  } finally { await f.close(); }
});

test('a current manifest cannot substitute another route to the same drawing', { timeout: 60_000 }, async () => {
  const f = await fixture({ world: loadLibrary().world, taskId: 'recolor', mirror: 'required' });
  const { page } = f;
  const prepare = page.getByTestId('export-prepare');
  const rename = async (label: string, next: string) => {
    await page.locator('[data-object-id][aria-label*="' + label + '"]').first().click();
    await page.getByTestId('action-rename').click();
    await page.getByTestId('input-label').fill(next);
    return changed(f, () => page.getByTestId('action-submit').click());
  };
  try {
    await page.getByTestId('language-en').click();
    await rename('failed', 'First route');
    const first = await rename('First route', 'Final label');
    const capture = page.waitForResponse(response => response.url().endsWith('/api/export'));
    await prepare.click();
    const previous = (await (await capture).json()).value as CurrentSessionExport;
    await page.getByTestId('export-ready').waitFor();
    for (let i = 0; i < 2; i++) {
      await page.getByTestId('board').focus();
      await changed(f, () => page.keyboard.press('Control+z'));
    }
    await rename('failed', 'Second route');
    const current = await rename('Second route', 'Final label');
    assert.equal(first.hash, current.hash);
    assert.equal(first.log.length, current.log.length);
    assert.notDeepEqual(first.log, current.log);
    const manifest = JSON.parse(previous.session.utf8);
    manifest.revision = current.revision;
    const utf8 = JSON.stringify(manifest);
    await page.route('**/api/export', async route => {
      const response = await route.fetch();
      const reply = await response.json();
      reply.value.session = { ...previous.session, utf8, sha256: createHash('sha256').update(utf8).digest('hex') };
      reply.value.native = previous.native;
      await route.fulfill({ response, json: reply });
    }, { times: 1 });
    await prepare.click();
    await page.getByTestId('export-error').or(page.getByTestId('export-ready')).waitFor();
    assert.equal(await page.getByTestId('export-error').count(), 1);
    for (const id of ['export-native', 'export-session', 'export-reuse'])
      assert.equal(await page.getByTestId(id).count(), 0);
    await prepare.click();
    await page.getByTestId('export-ready').waitFor();
    assert.equal(await page.getByTestId('export-reuse').count(), 1);
  } finally { await f.close(); }
});

for (const modified of [false, true]) {
  test(`reordered parameters keep the download valid and only the original library gets a command (modified=${modified})`, { timeout: 60_000 }, async () => {
    const world = structuredClone(loadLibrary().world);
    if (modified) world.tasks.find(task => task.id === 'recolor')!.prompt.en = 'A different exercise with the same identifiers';
    const f = await fixture({ world, taskId: 'recolor', mirror: 'required' });
    const { page } = f;
    try {
      await page.getByTestId('language-en').click();
      await page.locator('[data-object-id][aria-label*="failed"]').first().click();
      await page.getByTestId('action-rename').click();
      await page.getByTestId('input-label').fill('Review again');
      await changed(f, () => page.getByTestId('action-submit').click());
      let reordered = false;
      await page.route('**/api/export', async route => {
        const response = await route.fetch();
        const reply = await response.json();
        const file = reply.value.session;
        const manifest = JSON.parse(file.utf8);
        const first = manifest.session.log[0].action;
        const keys = Object.keys(first.params);
        first.params = Object.fromEntries(Object.entries(first.params).reverse());
        reordered = keys.length > 1 && Object.keys(first.params)[0] !== keys[0];
        file.utf8 = JSON.stringify(manifest);
        file.sha256 = createHash('sha256').update(file.utf8).digest('hex');
        await route.fulfill({ response, json: reply });
      }, { times: 1 });
      await page.getByTestId('export-prepare').click();
      await page.getByTestId('export-ready').or(page.getByTestId('export-error')).waitFor();
      assert.ok(reordered, 'the same action reached the Player with a different key order');
      assert.equal(await page.getByTestId('export-ready').count(), 1);
      assert.ok(await page.getByTestId('export-native').isEnabled());
      assert.equal(await page.getByTestId('export-reuse').count(), modified ? 0 : 1);
    } finally { await f.close(); }
  });
}
