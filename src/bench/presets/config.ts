/** Input and configuration boundaries for PADR-0046. Never echo a rejected URL or credential. */
import type { AgentSpec } from '../agents.ts';
import { withheldFromPreset } from '../agents.ts';
import { PRESET_MODEL_ID } from '../report.ts';
import { definitionOf, codexWithheld } from './registry.ts';
import { cliText, type CLI_CATALOG } from '../../cli/messages.ts';
import { RuntimeError } from '../../cli/runtime.ts';

export function refuse(code: Extract<keyof typeof CLI_CATALOG, `bench_${string}`>, detail = ''): never {
  throw new RuntimeError(code, cliText(code, { detail }));
}

export function loopback(input: string): string {
  let parsed: URL;
  try { parsed = new URL(input); } catch { return refuse('bench_endpoint_not_loopback'); }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || /[?#]/.test(parsed.href)
    || !(parsed.hostname === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(parsed.hostname))) refuse('bench_endpoint_not_loopback');
  return parsed.href;
}
export function configurePreset(spec: AgentSpec, model: string | undefined, endpoint: string | undefined, keep: readonly string[]): AgentSpec {
  const def = definitionOf(spec);
  if (spec.kind === 'preset' && !def) refuse('bench_client_unavailable');
  if (def?.environment === 'local') {
    if (keep.length) refuse('bench_keep_env_forbidden');
    if (!endpoint) refuse('bench_endpoint_required');
    if (!model) refuse('bench_model_required');
  } else if (endpoint !== undefined) refuse('bench_endpoint_not_applicable');
  if (def?.environment === 'codex' && keep.some(key => codexWithheld(key) || withheldFromPreset(key))) refuse('bench_keep_env_forbidden');
  if (model !== undefined) {
    if (!def || def.client === 'claude-code') refuse('bench_model_not_applicable');
    if (!PRESET_MODEL_ID.test(model)) refuse('bench_model_invalid');
  }
  if (!def || spec.kind !== 'preset') return spec;
  return { kind: 'preset', name: spec.name, command: [...def.command], ...(model ? { model } : {}), ...(endpoint ? { endpoint: loopback(endpoint) } : {}) };
}

const escapes: Record<string, string> = { '"': '\\"', '\\': '\\\\', '\b': '\\b', '\f': '\\f', '\n': '\\n', '\r': '\\r', '\t': '\\t' };
function quoted(value: string): string {
  if (/[\uD800-\uDFFF]/u.test(value)) refuse('bench_client_config_unencodable');
  return '"' + value.replace(/[\u0000-\u001F\u007F"\\]/g, c => escapes[c] ?? '\\u' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')) + '"';
}
function scalar(value: unknown): string {
  if (typeof value === 'string') return quoted(value);
  if (typeof value === 'boolean' || (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)) return String(value);
  return refuse('bench_client_config_unencodable');
}
export function tomlValue(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(scalar).join(',') + ']';
  if (value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype)
    return '{' + Object.entries(value).map(([key, v]) => (/^[A-Za-z0-9_-]+$/.test(key) ? key : quoted(key)) + '=' + scalar(v)).join(',') + '}';
  return scalar(value);
}
export function opencodeJson(value: object): string {
  return JSON.stringify(value, (key, entry: unknown) => {
    if (/[{}]/.test(key) || (typeof entry === 'string' && /[{}]/.test(entry))) refuse('bench_client_config_unencodable');
    return entry;
  });
}
