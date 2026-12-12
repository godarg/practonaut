import { test } from 'node:test';
import { nativeBench, rejectNative } from '../support/bench-scheduled-native.ts';

test('required native evidence survives scheduled Excalidraw recovery and gate input', () => nativeBench('excalidraw'));
test('missing or altered Excalidraw evidence never attests a scheduled result', () => rejectNative('excalidraw'));
