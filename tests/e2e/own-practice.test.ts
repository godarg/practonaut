import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Page } from 'playwright';
import { createDrawioAdapter } from '../../src/adapters/drawio/index.ts';
import { ADAPTER_REGISTRY, type AdapterRegistry } from '../../src/adapters/registry.ts';
import { runOracle } from '../../src/authoring/from-scenes.ts';
import { ownBenchWorld, readOracleFile } from '../../src/bench/world.ts';
import { checkInProcess } from '../../src/cli/runtime.ts';
import { resolvePracticeSource } from '../../src/cli/serve.ts';
import { createProductionMirror, type MirrorFactory } from '../../src/host/mirror.ts';
import { loadLibraryOf, taskWorld } from '../../src/library/index.ts';
import { packWorld } from '../../src/package/index.ts';
import { drawioAvailability } from '../support/drawio.ts';
import { setLanguage, startPlayer } from '../support/player-states.ts';

const cli = fileURLToPath(new URL('../../src/cli/main.ts', import.meta.url));

async function rename(page: Page, label: string) {
  await page.locator('[data-object-id="a"]').first().click();
  await page.getByTestId('action-rename').click();
  await page.getByTestId('input-label').fill(label);
  await page.getByTestId('action-submit').click();
  await page.locator('[data-step-id="a"]').getByText(label, { exact: true }).waitFor();
}

async function prepare(page: Page) {
  await page.getByTestId('export-prepare').click();
  await page.getByTestId('export-ready').waitFor();
  assert.equal(await page.getByTestId('export-reuse').count(), 0, 'no bundled-library command');
}

async function verifyPack(dir: string, app: string, command: (...args: string[]) => SpawnSyncReturns<string>, expected: string[]) {
  // Execute known arguments only. Never pass text supplied by an exercise to a shell.
  const made = command(...expected.slice(1), '--json');
  assert.equal(made.status, 0, made.stderr);
  assert.equal(JSON.parse(made.stdout).summary.oracleActions, 2);
  const root = join(dir, 'packs', 'my-route');
  const built = await ownBenchWorld(join(root, 'world'));
  assert.equal(built.world.app.adapterId, app);
  assert.doesNotMatch(JSON.stringify(built.world) + made.stdout, /Private detour/);
  const oracle = await readOracleFile(join(root, 'oracle.json'));
  assert.deepEqual(oracle.steps, ['Private detour', 'Reviewed'].map(label => ({ name: 'rename_step', params: { id: 'a', label } })));
  assert.ok(oracle.nearMisses.length > 0);
  for (const route of [oracle, ...oracle.nearMisses]) {
    const replay = runOracle(built.world, 5, 'my-route', route.steps);
    assert.ok(replay.ok);
    const verdict = await checkInProcess(built.world, JSON.stringify(replay.session.serialize()));
    assert.equal(verdict.passed, route === oracle);
  }
  await rm(root, { recursive: true });
}

for (const app of ['excalidraw', 'drawio'] as const) {
  test(`own ${app} practice: both source forms preserve the private route after reload`, async t => {
    let mirrorFactory: MirrorFactory | undefined;
    if (app === 'drawio') {
      const found = await drawioAvailability();
      if (!found.ok) return t.skip(found.skip);
      const { runtimePath } = found.runtime;
      const registry: AdapterRegistry = { ...ADAPTER_REGISTRY, drawio: {
        ...ADAPTER_REGISTRY.drawio,
        create: (initial, options, probe) => createDrawioAdapter(initial, options, probe, { runtimePath }),
      } };
      mirrorFactory = (state, world, start) => createProductionMirror(state, undefined, world, registry, start?.signal);
    }
    const dir = await mkdtemp(join(process.env.PRACTONAUT_HOME!, 'own-source-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const command = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8' });
    const world = taskWorld(loadLibraryOf(app).world, 'connect');
    world.id = 'own-' + app;
    world.tasks[0]!.prompt.en = 'Try --out another-place';
    const folder = join(dir, 'source'), archive = join(dir, 'source.pnworld');
    await mkdir(folder);
    await writeFile(join(folder, 'world.json'), JSON.stringify(world));
    await writeFile(archive, await packWorld(folder));
    const source = await resolvePracticeSource(app === 'drawio' ? archive : folder);
    assert.equal(source.library, false);
    const s = await startPlayer({ world: source.world, taskId: source.taskId, width: 320, phase3: false,
      ...(mirrorFactory ? { mirrorFactory } : {}) });
    const { page } = s, reuse = page.getByTestId('export-reuse-own');
    try {
      await prepare(page);
      assert.equal(await reuse.count(), 0);
      await rename(page, 'Private detour');
      await prepare(page);
      assert.equal(await reuse.count(), 1);
      await page.reload();
      await page.locator('[data-step-id="a"]').getByText('Private detour').waitFor();
      assert.equal(await reuse.count(), 0, 'prepare the files again after reload');
      await rename(page, 'Reviewed');
      await prepare(page);
      assert.equal(await reuse.count(), 1);
      const drawing = 'practonaut.' + app;
      for (const [part, name] of [['session', 'practonaut-session.json'], ['native', drawing]] as const) {
        const pending = page.waitForEvent('download');
        await page.getByTestId('export-' + part).click();
        const download = await pending;
        assert.equal(download.suggestedFilename(), name);
        await download.saveAs(join(dir, name));
      }
      const args = ['tasks', 'from-session', 'practonaut-session.json', drawing];
      const wrong = command(...args, '--app', app, '--out', 'packs/bad', '--json');
      assert.equal(wrong.status, 2, wrong.stderr);
      assert.equal(JSON.parse(wrong.stderr).error.code, 'session_pair_invalid');
      assert.equal(existsSync(join(dir, 'packs', 'bad')), false);
      await reuse.locator('summary').press('Enter');
      const picker = reuse.getByRole('combobox');
      for (const language of ['en', 'de'] as const) {
        await setLanguage(page, language);
        await picker.focus();
        // Use the native select's type-ahead. Home/End do not select options on macOS.
        if (language === 'de') await picker.press('o');
        for (const file of [false, true]) {
          if (file) await picker.press('.');
          assert.equal(await picker.inputValue(), file ? 'file' : 'folder');
          const path = file ? './source.pnworld' : './source';
          const expected = ['practonaut', ...args, '--world', path, '--out', 'packs/my-route'];
          assert.equal(await reuse.locator('code').textContent(), expected.join(' '));
          assert.ok(await reuse.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth));
          assert.equal(await page.locator(':focus').getAttribute('data-testid'), 'reuse-source');
          await page.keyboard.press('Tab');
          assert.equal(await page.locator(':focus').getAttribute('data-testid'), 'select-task-command');
          await page.keyboard.press('Enter');
          assert.equal(await page.evaluate(() => getSelection()?.toString()), expected.join(' '));
          if (language === 'de') continue;
          await verifyPack(dir, app, command, expected);
        }
      }
      await page.getByTestId('undo').click();
      await page.getByTestId('export-stale').waitFor();
      assert.equal(await reuse.count(), 0);
      assert.deepEqual(s.external, []);
    } finally { await s.close(); }
  });
}

test('a modified library needs its own source and a private copy offers no reuse command', async () => {
  for (const restricted of [false, true]) {
    const world = loadLibraryOf('excalidraw').world;
    world.tasks.find(t => t.id === 'connect')!.prompt.en = 'Modified local task';
    if (restricted) {
      world.rights.license = 'LicenseRef-Private';
      world.provenance.privateSource = {
        owner: 'Example owner', reconstructionAuthor: world.provenance.authors[0]!,
        authorization: { reference: 'test grant', sha256: '9'.repeat(64), scope: 'test' },
        sources: [{ reference: 'test source', sha256: '8'.repeat(64) }],
      };
    }
    const s = await startPlayer({ world, taskId: 'connect', phase3: false });
    try {
      await rename(s.page, 'Ready');
      await prepare(s.page);
      const reuse = s.page.getByTestId('export-reuse-own');
      assert.equal(await reuse.count(), restricted ? 0 : 1);
      if (!restricted) assert.match(await reuse.locator('code').textContent() ?? '', / --world /);
    } finally { await s.close(); }
  }
});

test('the world/1 example can still be exported without offering conversion', async () => {
  const s = await startPlayer({ phase3: false });
  try {
    await rename(s.page, 'Ready');
    await prepare(s.page);
    assert.equal(await s.page.getByTestId('export-reuse-own').count(), 0);
    assert.ok(await s.page.getByTestId('export-native').isEnabled());
  } finally { await s.close(); }
});

test('after reload the export guide respects the source limit and requires an explicit offer', async () => {
  const world = taskWorld(loadLibraryOf('excalidraw').world, 'connect');
  world.id = 'limited-source';
  const s = await startPlayer({ world, taskId: 'connect', phase3: false });
  const { page } = s;
  try {
    await rename(page, 'One');
    const reuse = page.getByTestId('export-reuse-own');
    // Keep the real host, log and export. Simulate an older reply, then a smaller limit
    // at the HTTP boundary so a single additional action crosses it.
    for (const limit of [undefined, 1]) {
      await page.route('**/api/resume', async route => {
        const response = await route.fetch();
        const json = await response.json();
        if (limit === undefined) delete json.value.sourceActionLimit;
        else json.value.sourceActionLimit = limit;
        await route.fulfill({ response, json });
      }, { times: 1 });
      await page.reload();
      await page.locator('[data-step-id="a"]').getByText('One', { exact: true }).waitFor();
      await prepare(page);
      assert.equal(await reuse.count(), limit === undefined ? 0 : 1);
    }
    await rename(page, 'Two');
    await prepare(page);
    assert.equal(await reuse.count(), 0);
    assert.ok(await page.getByTestId('export-native').isEnabled());
    assert.deepEqual(s.external, []);
  } finally { await s.close(); }
});
