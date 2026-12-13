import { test } from 'node:test';
import { exerciseCompletion } from '../support/schedule-completion.ts';

test('Excalidraw host owner closes on one revision', t => exerciseCompletion(t, 'excalidraw'));
