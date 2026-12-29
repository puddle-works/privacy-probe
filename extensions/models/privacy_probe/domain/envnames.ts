/**
 * Reading the candidate's source as text, never loading it: which variable
 * names may be planted (plan step 8, P10), and which type a model file
 * defines (step 7, T2).
 *
 * @module
 */
import type { Kind } from "./result.ts";

/** Names that always get the environment route's markers. */
export const ALWAYS_PLANTED = [
  "HOME",
  "USER",
  "LOGNAME",
  "NAME",
  "EMAIL",
  "GIT_AUTHOR_NAME",
  "GIT_AUTHOR_EMAIL",
];

const RESERVED_EXACT = new Set([
  "PATH",
  "NO_COLOR",
  "TERM",
  "TMPDIR",
  "TMP",
  "TEMP",
  "PWD",
  "SHELL",
  "LANG",
  "TZ",
  "HOSTNAME",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "ALL_PROXY",
  "FTP_PROXY",
]);

/** Whether swamp, deno or the probe needs this name, so it keeps the probe's value. */
export function isReserved(name: string): boolean {
  const upper = name.toUpperCase();
  return RESERVED_EXACT.has(upper) || upper.startsWith("SWAMP_") ||
    upper.startsWith("DENO_") || upper.startsWith("LC_");
}

const NAME = "[A-Za-z_][A-Za-z0-9_]*";
const ENV_PATTERNS = [
  new RegExp(`Deno\\.env\\.get\\(\\s*["'\`](${NAME})["'\`]\\s*\\)`, "g"),
  new RegExp(`process\\.env\\.(${NAME})`, "g"),
  new RegExp(`process\\.env\\[\\s*["'\`](${NAME})["'\`]\\s*\\]`, "g"),
];

/** Every literal variable name the source reads. */
export function readEnvNames(source: string): string[] {
  const names = new Set<string>();
  for (const pattern of ENV_PATTERNS) {
    for (const m of source.matchAll(pattern)) names.add(m[1]);
  }
  return [...names];
}

/** The names to plant: the fixed set plus those the source reads, less the reserved. */
export function plantableNames(sourceNames: string[]): string[] {
  const names = new Set(ALWAYS_PLANTED);
  for (const n of sourceNames) if (!isReserved(n)) names.add(n);
  return [...names].sort();
}

/** Which marker kind a variable of this name gets. */
export function kindForEnv(name: string): Kind {
  const upper = name.toUpperCase();
  if (/MAIL/.test(upper)) return "email address";
  if (/HOME|DIR|FOLDER|PATH/.test(upper)) return "home-folder path";
  if (/^(USER|LOGNAME)$|USER|ACCOUNT|LOGIN|HANDLE/.test(upper)) {
    return "account name";
  }
  return "person name";
}

const MODEL_EXPORT = /export\s+const\s+(model|behavior)\b/;
const TYPE_LITERAL = /\btype\s*:\s*(["'`])([^"'`$\\\n]+)\1/;

/**
 * Whether a file exports a model and, if its type is a string literal, the
 * type name. A model file whose type can't be read this way is listed as not
 * described (T2).
 */
export function readTypeName(
  source: string,
): { model: false } | { model: true; type?: string } {
  const exported = MODEL_EXPORT.exec(source);
  if (!exported) return { model: false };
  const after = source.slice(exported.index);
  const literal = TYPE_LITERAL.exec(after);
  return literal ? { model: true, type: literal[2] } : { model: true };
}
