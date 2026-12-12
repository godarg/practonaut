// Output helpers for the CLI: terminal-safe text and shareable paths.
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import path, { basename, dirname, isAbsolute, normalize, relative, resolve } from "node:path";

// Everything outside printable ASCII is escaped: controls, bidi and format characters, tag
// characters (U+E0000 block), soft hyphens, look-alikes. Output that may reach a terminal, a log
// or an LLM shows exactly which code points a hostile name contains.
const NOT_PRINTABLE_ASCII = /[^\x20-\x7e]/gu;

/** Terminal-safe text: every code point outside U+0020..U+007E becomes \u{XXXX}. */
export function safeText(s: string): string {
  return s.replace(NOT_PRINTABLE_ASCII, (c) => `\\u{${(c.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}}`);
}

/** Readable text for content the package ships (library titles, prompts): letters and punctuation of
 * any script stay; controls, format, separator, private-use and unassigned code points are escaped. */
export function readableText(s: string): string {
  return s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cn}]/gu, (c) => `\\u{${(c.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}}`);
}

/** JSON text that is pure printable ASCII plus layout newlines; other characters become \uXXXX escapes (still valid JSON). */
export function safeJson(value: unknown): string {
  // Applied per UTF-16 code unit, so astral characters become escaped surrogate pairs.
  return JSON.stringify(value, null, 2).replace(/[^\n\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

function real(p: string): string {
  try {
    return realpathSync.native(p);
  } catch {
    try {
      return resolve(realpathSync.native(dirname(p)), basename(p)); // e.g. an --out file that does not exist yet
    } catch {
      return resolve(p);
    }
  }
}

/**
 * Path relative to the current working directory, so shared output carries no home path.
 * Relative input is shown as given (normalised); absolute input is made relative after
 * resolving symlinks on both sides (macOS: /var -> /private/var).
 */
export function displayPath(p: string): string {
  // Keep the literal directory named "~" distinct from a home alias when copied back.
  const literal = (name: string): string => name.startsWith("~/") ? "./" + name : name;
  if (!isAbsolute(p)) return literal(normalize(p).split("\\").join("/"));
  const target = real(p);
  const rel = relative(real(process.cwd()), target);
  if (rel === "") return ".";
  // Walking up out of the cwd into the home directory, or (Windows) onto another drive's home,
  // would spell out the account name.
  if (rel.startsWith("..") || isAbsolute(rel)) {
    const home = real(homedir());
    const alias = profilePath(home, target, path);
    if (alias !== undefined) return alias;
  }
  return isAbsolute(rel) ? rel : literal(rel.split("\\").join("/"));
}

/** Both arguments are absolute, resolved paths. Native resolution expands Windows short
 * names. Use platform-relative components for containment, including case and drive rules. */
export function profilePath(home: string, target: string, paths: typeof path): string | undefined {
  const part = paths.relative(home, target);
  if (paths.isAbsolute(part) || part === ".." || part.startsWith(".." + paths.sep)) return undefined;
  return "~/" + part.split(paths.sep).join("/");
}

/** Accept the CLI's printed home alias in report inputs, including quoted arguments.
 * Output destinations, named users and arbitrary shell expressions are never expanded. */
export function reportInput(value: string): string {
  if (!value.startsWith("~/")) return value;
  const parts = value.slice(2).split("/");
  if (parts.length > 1 && parts.at(-1) === "") parts.pop();
  if (parts.some(part => !part || part === "." || part === ".." || part.includes("\\") || /^[a-z]:/i.test(part))) return value;
  return path.join(homedir(), ...parts);
}
