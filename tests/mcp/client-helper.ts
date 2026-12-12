import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import type { RunningHost, HostReply } from "../../src/host/protocol.ts";
import type { McpToolName, McpToolInputs, McpToolValues } from "../../src/mcp/contracts.ts";

// The SDK filters its child environment. A self-starting server must see the private test home,
// the same browser cache as the test runner and any requirement to start with the sandbox on.
export function selfStartEnv(source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const home = source.PRACTONAUT_HOME;
  assert.ok(home, "preload tests/support/test-home.ts before starting a test server");
  const env: Record<string, string> = { PRACTONAUT_HOME: home };
  for (const key of ["PLAYWRIGHT_BROWSERS_PATH", "XDG_CACHE_HOME", "PRACTONAUT_CHROMIUM_SANDBOX"]) {
    if (source[key] !== undefined) env[key] = source[key];
  }
  return env;
}

export async function sdkClient(host: Pick<RunningHost, "origin" | "tokenFile">, modern = true) {
  const module = fileURLToPath(new URL("../../src/cli/mcp.ts", import.meta.url));
  const transport = new StdioClientTransport({ command: process.execPath, args: ["--input-type=module", "-e", `const {commandMcp}=await import(${JSON.stringify(pathToFileURL(module).href)});process.exitCode=await commandMcp(process.argv.slice(1));`, "--", "--host", host.origin, "--token-file", host.tokenFile], stderr: "pipe" });
  let stderr = ""; transport.stderr?.on("data", chunk => { stderr += String(chunk); });
  const client = new Client({ name: "practonaut-parity", version: "1.0.0" }, modern ? { versionNegotiation: { mode: { pin: "2026-07-28" } } } : {});
  await client.connect(transport);
  const outputs: unknown[] = [];
  return { client, transport, outputs, stderr: () => stderr,
    async call<K extends McpToolName>(name: K, input: McpToolInputs[K]): Promise<HostReply<McpToolValues[K]>> {
      const raw = await client.callTool({ name, arguments: input }); outputs.push(raw);
      assert.ok(Array.isArray(raw.content));
      const text = raw.content.find(value => value.type === "text"); assert.ok(text && "text" in text && typeof text.text === "string");
      // Both forms carry the same complete reply, whichever one a client reads (PADR-0038).
      assert.deepEqual(raw.structuredContent, JSON.parse(text.text));
      return JSON.parse(text.text) as HostReply<McpToolValues[K]>;
    },
    async close() { await client.close(); },
  };
}
