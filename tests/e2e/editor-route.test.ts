import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import type { Page, Response } from 'playwright';
import { fromSessionBounded } from '../../src/cli/from-session-runner.ts';
import type { HostReply, MutationReply } from '../../src/host/protocol.ts';
import { loadLibrary } from '../../src/library/index.ts';
import { editorFrame, mode, startPlayer } from '../support/player-states.ts';

type NativeWindow = { __pnEditor: {
  read(): Array<{ id: string; x: number; y: number; isDeleted: boolean }>;
  appState(): { scrollX: number; scrollY: number; zoom: { value: number }; offsetLeft: number; offsetTop: number };
} };

// Read the native camera solely to aim the pointer. The gesture itself must cross /api/editor.
async function selectSecondStep(page: Page) {
  const frame = await editorFrame(page);
  const surface = page.getByTestId('real-editor');
  await surface.scrollIntoViewIfNeeded();
  await frame.waitForFunction(() => (window as unknown as NativeWindow).__pnEditor.read().some(e => e.id === 'b' && !e.isDeleted));
  const point = await frame.evaluate(async () => {
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const editor = (window as unknown as NativeWindow).__pnEditor;
    const step = editor.read().find(e => e.id === 'b' && !e.isDeleted)!;
    const camera = editor.appState();
    return {
      x: (step.x + 20 + camera.scrollX) * camera.zoom.value + camera.offsetLeft,
      y: (step.y + 20 + camera.scrollY) * camera.zoom.value + camera.offsetTop,
    };
  });
  const box = await surface.boundingBox();
  assert.ok(box);
  await page.mouse.click(box.x + point.x, box.y + point.y);
  return frame.locator('.excalidraw');
}

async function confirmed(request: Promise<Response>) {
  const reply = await (await request).json() as HostReply<MutationReply>;
  assert.ok(reply.ok, reply.ok ? undefined : reply.error.code);
  assert.equal(reply.value.mirrorConfirmed, true);
}

async function download(page: Page, id: string) {
  const pending = page.waitForEvent('download');
  await page.getByTestId(id).click();
  return readFile(await (await pending).path());
}

test('the private route keeps the native editor gesture in order across reload, reset and undo', async () => {
  const { world } = loadLibrary();
  const session = await startPlayer({ world, taskId: 'connect' });
  const { page } = session;
  const rename = async (label: string) => {
    await page.locator('[data-object-id="a"]').first().click();
    await page.getByTestId('action-rename').click();
    await page.getByTestId('input-label').fill(label);
    const changed = page.waitForResponse('**/api/act');
    await page.getByTestId('action-submit').click();
    await confirmed(changed);
    await page.locator('[data-step-id="a"]').getByText(label, { exact: true }).waitFor();
  };
  const detour = { name: 'rename_step', params: { id: 'a', label: 'Private detour' } };
  const remove = { name: 'delete_step', params: { id: 'b' } };
  const finish = { name: 'rename_step', params: { id: 'a', label: 'Reviewed' } };
  try {
    const goals = [];
    let previousDrawing: Buffer | undefined;
    for (const editorFirst of [true, false]) {
      if (!editorFirst) {
        await page.getByTestId('reset').click();
        await page.getByTestId('reset-confirm').click();
        await page.locator('[data-object-id="b"]').first().waitFor();
        await rename(detour.params.label);
      }
      await mode(page, 'editor');
      if (editorFirst) {
        // Deleting both steps in a single gesture is outside the single-action contract.
        const before = await session.observe();
        const editor = await selectSecondStep(page);
        await editor.press('ControlOrMeta+a');
        const rejected = page.waitForResponse('**/api/editor');
        await editor.press('Delete');
        const refusal = await (await rejected).json() as HostReply<MutationReply>;
        assert.ok(!refusal.ok);
        assert.equal(refusal.error.code, 'unmodeled');
        await page.locator('[data-testid="phase3-status"].unmodeled').waitFor();
        const after = await session.observe();
        assert.equal(after.hash, before.hash);
        assert.equal(after.step, before.step);
      }
      const editor = await selectSecondStep(page);
      const committed = page.waitForResponse('**/api/editor');
      await editor.press('Delete');
      await confirmed(committed);

      const resumed = page.waitForResponse('**/api/resume');
      await page.reload();
      assert.equal((await (await resumed).json()).ok, true);
      // A restored workspace name appears before the native canvas is hydrated.
      const restored = await editorFrame(page);
      await restored.waitForFunction(() => {
        const ids = (window as unknown as NativeWindow).__pnEditor.read().filter(e => !e.isDeleted).map(e => e.id);
        return ids.includes('a') && !ids.includes('b');
      });
      await page.locator('[data-testid="mode-editor"][aria-pressed="true"]').waitFor();
      await mode(page, 'board');
      if (editorFirst) await rename(detour.params.label);
      await rename(finish.params.label);
      await rename('Discarded');
      await page.getByTestId('undo').click();
      await page.locator('[data-step-id="a"]').getByText(finish.params.label).waitFor();

      const current = await session.observe();
      await page.getByTestId('export-prepare').click();
      await page.getByTestId('export-ready').waitFor();
      const manifest = await download(page, 'export-session');
      const drawing = await download(page, 'export-native');
      const result = await fromSessionBounded(world, manifest, drawing);
      assert.deepEqual(result.oracle.steps, editorFirst ? [remove, detour, finish] : [detour, remove, finish]);
      const exported = JSON.parse(manifest.toString('utf8')) as { revision: number; hash: string };
      assert.equal(exported.revision, current.revision);
      assert.equal(exported.hash, current.hash);
      if (previousDrawing) {
        // The binding is to bytes. If two renders ever become byte-identical, keep the same
        // diagram but add legal trailing JSON whitespace to produce a genuinely different file.
        const other = previousDrawing.equals(drawing) ? Buffer.concat([previousDrawing, Buffer.from('\n')]) : previousDrawing;
        await assert.rejects(fromSessionBounded(world, manifest, other), { code: 'session_pair_invalid' });
      }
      previousDrawing = drawing;
      assert.ok(result.oracle.nearMisses.length > 0);
      assert.doesNotMatch(JSON.stringify(result.world), /Private detour|Discarded|nearMisses/);
      goals.push(result.goal);
    }
    assert.deepEqual(goals[0], goals[1]);
    assert.deepEqual(session.external, []);
  } finally { await session.close(); }
});
