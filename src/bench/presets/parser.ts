/** Experimental version-0 parsers. Negative evidence only. No raw error messages are retained. */
import type { RunClientV3 } from '../report.ts';
import type { ClientEvidence } from '../client-evidence.ts';
import { CODEX_EXEC, OPENCODE_RUN } from '../parsers.ts';

type Client = 'codex' | 'opencode';
type Fields = Record<string, unknown>;
function fields(value: unknown): Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Fields : {};
}
function object(line: string): Fields | null {
  try {
    const value: unknown = JSON.parse(line);
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? fields(value) : null;
  } catch { return null; }
}
const count = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
function classify(value: unknown): 'auth' | 'usage_limit' | 'api_error' | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const code = String(value);
  if (!/^[\w.:-]{1,64}$/.test(code)) return null;
  if (/^(?:\w+_)?usage_limit_reached$|^(?:rate_limit_reached|quota_exceeded|usage_not_included|429|RateLimitError)$/.test(code)) return 'usage_limit';
  if (/^(?:401|403|login_(?:expired|refused)|(?:\w+_)?credits_depleted|ProviderAuthError|AuthError)$/.test(code)) return 'auth';
  if (/^(?:5\d\d|server_overloaded|ECONNREFUSED|ECONNRESET|ETIMEDOUT|connection_failed|ConnectionError)$/.test(code)) return 'api_error';
  return null;
}

export function parseStream(client: Client, text: string, advertised: readonly string[], complete = true) {
  let skipped = 0, outside = false, session: string | null = null, conflicting = false;
  let failure: ClientEvidence['failure'] = null;
  let tokens: RunClientV3['tokens'] = null, turns: number | null = null;
  for (const line of text.split('\n')) {
    if (!line) continue;
    const event = object(line);
    if (!event) { skipped++; continue; }
    const id = client === 'codex' ? event.type === 'thread.started' ? event.thread_id : undefined : event.sessionID;
    if (typeof id === 'string') {
      if (session !== null && session !== id) conflicting = true;
      session = id;
    }
    if (event.type === 'turn.failed' || event.type === 'error') {
      const error = fields(event.error), data = fields(error.data);
      for (const candidate of [data.statusCode, error.statusCode, event.statusCode, error.code, event.code, error.name, error.message, event.message]) {
        const reason = classify(candidate);
        if (!reason) continue;
        failure ??= { reason, parser: client === 'codex' ? CODEX_EXEC : OPENCODE_RUN, code: String(candidate), detail: String(candidate), beforeModelWork: null };
        break;
      }
    }
    if (client === 'codex') {
      if (event.type === 'turn.completed') {
        turns = (turns ?? 0) + 1;
        const usage = fields(event.usage);
        const input = count(usage.input_tokens), output = count(usage.output_tokens);
        const cacheRead = count(usage.cached_input_tokens), cacheCreation = count(usage.cache_write_tokens);
        if (input !== undefined && output !== undefined && cacheRead !== undefined && cacheCreation !== undefined)
          tokens = { input, output, cacheRead, cacheCreation };
      }
      const item = fields(event.item);
      if (typeof item.type === 'string' && ['command_execution', 'file_change', 'web_search', 'collab_tool_call'].includes(item.type)) outside = true;
      if (item.type === 'mcp_tool_call' && (item.server !== 'practonaut' || typeof item.tool !== 'string' || !advertised.includes(item.tool))) outside = true;
    } else if (event.type === 'tool_use') {
      if (!advertised.some(name => fields(event.part).tool === 'practonaut_' + name)) outside = true;
    }
  }
  return { skipped, outside, failure, complete: complete && !skipped, session: conflicting ? null : session,
    tokens: complete && !skipped && turns === 1 ? tokens : null, turns: complete && !skipped ? turns : null };
}

/** A local file can stop a run. It cannot prove the identity of a model, provider or tool. */
export function recordMismatch(client: Client, text: string): boolean {
  const differs = (value: unknown) => typeof value === 'string' && value !== 'practonaut-loopback';
  if (client === 'codex') return text.split('\n').some(line => {
    const event = object(line);
    return event?.type === 'session_meta' && differs(fields(event.payload).model_provider);
  });
  const result = object(text);
  return !!result && (differs(fields(result.info).providerID) || (Array.isArray(result.messages)
    && result.messages.some(message => differs(fields(fields(message).info).providerID))));
}
