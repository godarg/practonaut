import { fakePreset } from './fake-preset.ts';
export const fakeOpencode = (bin: string, mode = 'observe') => fakePreset(bin, 'opencode', mode);
