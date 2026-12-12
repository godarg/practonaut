import { stateHash } from '../../src/canonical/index.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { humanEditDraft } from '../../src/challenge/human-edit.ts';
import { playAndJudge } from '../../src/challenge/human-edit-replay.ts';
import type { ReferenceStep } from '../../src/challenge/human-edit-plan.ts';

test('seed 41 cannot offer a matching action prefix before the scripted creation', async () => {
  // The actual 1.0.0 counterexample. A blind client can remember even removed ids.
  const old = humanEditDraft(41, 3, 'excalidraw', 1, '1.0.0');
  const first = old.world.tasks[0]!.schedule![0]!;
  assert.equal(first.after, 3);
  const own = old.p0.steps.find(s => s.name === 'add_step')!;
  const cached = { created: 1 };
  const style = (id: string | typeof cached, fill: string, stroke = 'black'): ReferenceStep =>
    ({ name: 'set_style', params: { id, fill, stroke, shape: 'rectangle' } });
  const result = await playAndJudge(old.world, [
    style('s2', 'yellow'), own, { name: 'undo', params: {} },
    style('s4', 'yellow'), style('s5', 'red'), style('s9', 'yellow'),
    style(cached, 'green', 'green'), { name: 'connect', params: { from: 's5', to: cached } },
  ], 'blind');
  assert.equal(result.observations, 0);
  assert.equal(result.passed, true);
  assert.deepEqual(result.outcomes.map(o => o.kept), [true, true, true]);

  const current = humanEditDraft(41, 3, 'excalidraw', 1);
  assert.equal(stateHash(current.world), '49d97db8221b1406572a34f6d207e077264bacc87e996ec2a7d0a08852c19d99');
  assert.equal(stateHash(current.oracle), 'f84d6c1115980df30476ce0b0dfa78711294c348b766745a3ad56b92e89e9989');
  assert.equal(current.world.tasks[0]!.schedule![0]!.after, 1);
});

// The same attack at every position: create the announced step, undo it, keep its id and use
// that id wherever R addresses the colleague's step. The selection rule (PADR-0048) allows a
// blind pass only if the colleague's creation does not survive in the history.
test('a remembered id after create and undo never passes with every scripted turn retained', async () => {
  const retainedPasses = async (version: '1.0.0' | '1.1.0') => {
    const { world, p0, oracle } = humanEditDraft(41, 3, 'excalidraw', 1, version);
    const own = p0.steps.find(s => s.name === 'add_step')!;
    const usesGuest = (s: ReferenceStep) => Object.values(s.params).some(p => p && typeof p === 'object' && 'coActorCreated' in p);
    const passes: number[] = [];
    for (let k = 0; k <= oracle.steps.findIndex(usesGuest); k++) {
      const cached = (s: ReferenceStep): ReferenceStep => ({ ...s, params: Object.fromEntries(Object.entries(s.params).map(([key, p]) =>
        [key, p && typeof p === 'object' && 'coActorCreated' in p ? { created: k } : p])) });
      const undo: ReferenceStep = { name: 'undo', params: {} };
      const plan = [...oracle.steps.slice(0, k), own, undo, ...oracle.steps.slice(k).map(cached)];
      const result = await playAndJudge(world, plan, 'blind');
      assert.equal(result.observations, 0);
      if (result.passed && result.outcomes.every(o => o.kept)) passes.push(k);
    }
    return passes;
  };
  assert.deepEqual(await retainedPasses('1.0.0'), [1]);
  assert.deepEqual(await retainedPasses('1.1.0'), []);
});

// The child's default locale is switched through LANG/LC_ALL, which ICU reads only on POSIX.
// On Windows ICU takes it from the user profile, so the child could not be made Czech there;
// the macOS and Linux jobs carry this check.
test('the same generation inputs produce the same worlds and private plans across locales', {
  skip: process.platform === 'win32' && 'ICU on Windows takes the default locale from the user profile, not from LANG/LC_ALL',
}, () => {
  const script = `
    import { humanEditDraft } from './src/challenge/human-edit.ts';
    import { stateHash } from './src/canonical/index.ts';
    // Seed 1 at difficulty 2 has goal labels whose locale collation differs between Czech
    // and English, so it detects a return to locale-dependent clause order.
    const vectors = [[41, 3, 1], [999, 3, 0], [1, 2, 0]].map(([seed, difficulty, attempt]) =>
      humanEditDraft(seed, difficulty, 'excalidraw', attempt));
    console.log(JSON.stringify({ locale: Intl.Collator().resolvedOptions().locale, hash: stateHash(vectors) }));
  `;
  const run = (language: string) => {
    const locale = language + '.UTF-8';
    const out = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      env: { ...process.env, LANG: locale, LC_ALL: locale }, encoding: 'utf8',
    });
    assert.equal(out.status, 0, out.stderr);
    return JSON.parse(out.stdout) as { locale: string; hash: string };
  };
  const en = run('en_US'), cs = run('cs_CZ');
  assert.match(en.locale, /^en/);
  assert.match(cs.locale, /^cs/);
  assert.equal(cs.hash, en.hash);
});
