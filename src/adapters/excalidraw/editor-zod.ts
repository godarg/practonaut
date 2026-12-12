import { z } from 'zod';

// The editor's script-src policy forbids dynamic code. Zod probes for it when the first
// object schema is created, so configure this frame before importing the recorder.
z.config({ jitless: true });
