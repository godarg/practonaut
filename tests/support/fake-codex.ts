import { fakePreset } from './fake-preset.ts';
export const fakeCodex = (bin: string, mode = 'observe') => fakePreset(bin, 'codex', mode);
