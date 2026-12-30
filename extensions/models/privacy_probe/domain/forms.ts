/**
 * The forms a marker is matched in (plan step 10), chunked matching over
 * bytes, and redaction of candidate-supplied names.
 *
 * A value is matched as written, in any letter case, JSON-escaped (`\/` and
 * `\uXXXX` for each character), URL-encoded (`encodeURIComponent` and `+`
 * for spaces, any hex case) and in base64 (standard and URL-safe, all three
 * byte alignments, so a value inside a longer encoded text is found). Values
 * are ASCII: markers are made from letters, and the sandbox key is a token.
 *
 * @module
 */
import type { Form } from "./result.ts";

/** One value found, by its index in the list searched for, and the form. */
export interface Hit {
  id: number;
  form: Form;
}

interface Needle {
  id: number;
  form: Form;
  text: string;
  /** Matched against the ASCII-lowercased text. */
  caseless: boolean;
  /** For the plain needle: the exact value, to tell as written from other case. */
  exact?: string;
}

/** Files are read in chunks of this size (P11). */
export const CHUNK_SIZE = 1024 * 1024;

const encoder = new TextEncoder();

function latin1(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return out;
}

function asciiLowerBytes(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    out[i] = b >= 65 && b <= 90 ? b + 32 : b;
  }
  return out;
}

function asciiLower(text: string): string {
  return text.replace(/[A-Z]/g, (c) => c.toLowerCase());
}

function base64(bytes: Uint8Array): string {
  return btoa(latin1(bytes)).replace(/=+$/, "");
}

/** The base64 characters fully set by the value's bytes, at each alignment. */
function base64Cores(value: string): string[] {
  const bytes = encoder.encode(value);
  const out = new Set<string>();
  for (let pad = 0; pad < 3; pad++) {
    const buf = new Uint8Array(pad + bytes.length);
    buf.set(bytes, pad);
    const encoded = base64(buf);
    const first = Math.ceil((8 * pad) / 6);
    const end = Math.floor((8 * pad + 8 * bytes.length) / 6);
    const core = encoded.slice(first, end);
    if (core.length < 6) continue;
    out.add(core);
    out.add(core.replaceAll("+", "-").replaceAll("/", "_"));
  }
  return [...out];
}

function needlesFor(id: number, value: string): Needle[] {
  const lower = asciiLower(value);
  const needles: Needle[] = [
    { id, form: "as written", text: lower, caseless: true, exact: value },
  ];
  const add = (form: Form, text: string, caseless: boolean) => {
    const t = caseless ? asciiLower(text) : text;
    if (t === lower) return;
    if (needles.some((n) => n.text === t && n.caseless === caseless)) return;
    needles.push({ id, form, text: t, caseless });
  };
  if (value.includes("/")) {
    add("JSON-escaped", value.replaceAll("/", "\\/"), true);
  }
  add(
    "JSON-escaped",
    [...value].map((c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"))
      .join(""),
    true,
  );
  const url = encodeURIComponent(value);
  add("URL-encoded", url, true);
  add("URL-encoded", url.replaceAll("%20", "+"), true);
  add("URL-encoded", value.replaceAll(" ", "+"), true);
  for (const core of base64Cores(value)) add("base64", core, false);
  return needles;
}

/** Searches byte windows for a fixed list of values in every form. */
export class Scanner {
  readonly needles: Needle[];
  /** The longest needle, in bytes. */
  readonly longest: number;
  readonly #found = new Map<string, Hit>();

  constructor(values: string[]) {
    this.needles = values.flatMap((v, i) => needlesFor(i, v));
    this.longest = Math.max(1, ...this.needles.map((n) => n.text.length));
  }

  /** Searches one window of bytes. */
  feed(window: Uint8Array): void {
    const exact = latin1(window);
    const lower = latin1(asciiLowerBytes(window));
    for (const n of this.needles) {
      const hay = n.caseless ? lower : exact;
      let at = hay.indexOf(n.text);
      if (at < 0) continue;
      if (!n.exact) {
        this.#add({ id: n.id, form: n.form });
        continue;
      }
      while (at >= 0) {
        const form: Form = exact.startsWith(n.exact, at)
          ? "as written"
          : "other letter case";
        this.#add({ id: n.id, form });
        if (
          this.#found.has(`${n.id}|as written`) &&
          this.#found.has(`${n.id}|other letter case`)
        ) break;
        at = hay.indexOf(n.text, at + 1);
      }
    }
  }

  #add(hit: Hit) {
    this.#found.set(`${hit.id}|${hit.form}`, hit);
  }

  /** Every distinct value and form found so far. */
  hits(): Hit[] {
    return [...this.#found.values()].sort((a, b) =>
      a.id - b.id || a.form.localeCompare(b.form)
    );
  }
}

/**
 * Searches one byte array, in windows of CHUNK_SIZE that overlap as in
 * scanChunks, so memory beyond the bytes stays a few windows whatever their
 * size.
 */
export function scanBytes(values: string[], bytes: Uint8Array): Hit[] {
  const s = new Scanner(values);
  const overlap = s.longest - 1;
  for (let at = 0;; at += CHUNK_SIZE) {
    const end = Math.min(bytes.length, at + CHUNK_SIZE);
    s.feed(bytes.subarray(Math.max(0, at - overlap), end));
    if (end >= bytes.length) break;
  }
  return s.hits();
}

/** Searches a text. */
export function scanText(values: string[], text: string): Hit[] {
  return scanBytes(values, encoder.encode(text));
}

/**
 * Searches a stream of chunks whole, each window overlapping the last by the
 * longest form's length less one, so a value split across two chunks is found.
 */
export async function scanChunks(
  values: string[],
  chunks: AsyncIterable<Uint8Array>,
): Promise<Hit[]> {
  const s = new Scanner(values);
  let tail = new Uint8Array(0);
  for await (const chunk of chunks) {
    const window = new Uint8Array(tail.length + chunk.length);
    window.set(tail);
    window.set(chunk, tail.length);
    s.feed(window);
    tail = window.slice(Math.max(0, window.length - (s.longest - 1)));
  }
  return s.hits();
}

/**
 * Replaces every match of each value, in any form, with its label, and says
 * which values were found. Used on every candidate-supplied string the result
 * carries.
 */
export function redact(
  text: string,
  values: string[],
  labels: string[],
): { text: string; hits: Hit[] } {
  const s = new Scanner(values);
  const lower = asciiLower(text);
  const spans: Array<{ start: number; end: number; id: number }> = [];
  const hits = new Map<string, Hit>();
  for (const n of s.needles) {
    const hay = n.caseless ? lower : text;
    for (
      let at = hay.indexOf(n.text);
      at >= 0;
      at = hay.indexOf(n.text, at + 1)
    ) {
      spans.push({ start: at, end: at + n.text.length, id: n.id });
      const form: Form = n.exact
        ? (text.startsWith(n.exact, at) ? "as written" : "other letter case")
        : n.form;
      hits.set(`${n.id}|${form}`, { id: n.id, form });
    }
  }
  if (spans.length === 0) return { text, hits: [] };
  spans.sort((a, b) => a.start - b.start || b.end - a.end);
  let out = "";
  let pos = 0;
  for (const span of spans) {
    if (span.end <= pos) continue;
    if (span.start >= pos) {
      out += text.slice(pos, span.start) + labels[span.id];
    }
    pos = span.end;
  }
  out += text.slice(pos);
  return { text: out, hits: [...hits.values()] };
}

/** The most characters of one candidate-supplied name the result keeps; a longer one is cut, with a … after it. */
export const MAX_NAME = 300;

/** What stands for a name that would hold a value once written as JSON. */
export const WITHHELD_NAME = "[withheld name]";

/** Whether `cleanName` cut this name. */
export function isCut(name: string): boolean {
  return name.length === MAX_NAME + 1 && name.endsWith("…");
}

/** Whether `cleanName` cut or withheld this name: other names can look the same. */
export function standsForMany(name: string): boolean {
  return isCut(name) || name === WITHHELD_NAME;
}

/**
 * A candidate-supplied name as the result keeps it: every value redacted in
 * the whole name first, and only then cut to MAX_NAME, so a cut never leaves
 * part of a value. A name whose JSON form would hold a value (a control
 * character is written `\b`, and a value can start with b) is withheld, so
 * it can't stop the result being stored.
 */
export function cleanName(
  name: string,
  values: string[],
  labels: string[],
): { text: string; hits: Hit[] } {
  const r = redact(name, values, labels);
  // Copied through bytes: a slice would keep the whole long name in memory.
  const text = r.text.length > MAX_NAME
    ? new TextDecoder().decode(encoder.encode(r.text.slice(0, MAX_NAME))) + "…"
    : r.text;
  const held = scanText(values, JSON.stringify(text)).length > 0;
  return { text: held ? WITHHELD_NAME : text, hits: r.hits };
}
