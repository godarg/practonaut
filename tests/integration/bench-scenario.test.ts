import { test } from 'node:test';
import { exerciseCapture } from '../support/co-actor.ts';

test('Excalidraw captures original package, session and full mutation log for independent replay', t =>
  exerciseCapture(t, 'excalidraw'));
