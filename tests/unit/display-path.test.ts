// Shared output never spells out the account name: a path in the home directory outside the cwd is
// shown from ~, on every platform (Windows: backslashes, and the cwd may sit on another drive).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { join, posix, win32 } from 'node:path';
import { displayPath, profilePath } from '../../src/cli/output.ts';

test('a path in the home directory outside the cwd is shown from ~ with /', () => {
  const target = join(homedir(), 'pn-display-path-absent', 'nested', 'f.json');
  assert.equal(process.cwd().startsWith(join(homedir(), 'pn-display-path-absent')), false, 'precondition: the cwd is elsewhere');
  assert.equal(displayPath(target), '~/pn-display-path-absent/nested/f.json');
  assert.equal(displayPath(join('rel', 'm.pnworld')), 'rel/m.pnworld');
});

test('a profile path uses the platform rules even when Windows resolves the runs folder with different case', () => {
  const home = win32.resolve('C:/profiles/synthetic/TEMP/pack-fixture');
  const runs = win32.resolve('c:/profiles/synthetic/Temp/pack-fixture/data/bench/id');
  assert.equal(profilePath(home, runs, win32), '~/data/bench/id');
  assert.equal(profilePath(home, home, win32), '~/');
  assert.equal(profilePath(home, home + '-other', win32), undefined);
  assert.equal(profilePath(home, win32.resolve('D:/other/run'), win32), undefined);
  assert.equal(profilePath('/profiles/Example', '/profiles/example/file', posix), undefined);
  assert.equal(profilePath('/profiles/Example', '/profiles/Example/..data/f', posix), '~/..data/f');
});
