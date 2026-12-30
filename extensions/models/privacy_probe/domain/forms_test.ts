import { assert, assertEquals } from "jsr:@std/assert@1.0.19";
import { cleanName, isCut, MAX_NAME, redact, scanBytes, scanChunks, scanText, WITHHELD_NAME } from "./forms.ts";

const EMAIL = "qwertyzxcv@example.test";
const HOME = "/home/plokmijnuh";
const NAME = "Vorlak Tinsemar";
const enc = new TextEncoder();
const encodeBase64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const encodeBase64Url = (b: Uint8Array) =>
  encodeBase64(b).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");

function forms(text: string, values = [EMAIL, HOME, NAME]) {
  return scanText(values, text).map((h) => `${h.id}:${h.form}`).sort();
}

Deno.test("forms: as written and other letter case", () => {
  assertEquals(forms(`x ${EMAIL} y`), ["0:as written"]);
  assertEquals(forms(`x ${EMAIL.toUpperCase()} y`), ["0:other letter case"]);
  assertEquals(forms(`${NAME.toLowerCase()}`), ["2:other letter case"]);
});

Deno.test("forms: JSON-escaped, slash and \\u, any hex case", () => {
  assertEquals(forms(JSON.stringify(HOME).replaceAll("/", "\\/")), ["1:JSON-escaped"]);
  const u = [...EMAIL].map((c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")).join("");
  assertEquals(forms(u), ["0:JSON-escaped"]);
  assertEquals(forms(u.toUpperCase().replaceAll("\\U", "\\u")), ["0:JSON-escaped"]);
});

Deno.test("forms: URL-encoded, + for spaces, any hex case", () => {
  assertEquals(forms(`q=${encodeURIComponent(EMAIL)}`), ["0:URL-encoded"]);
  assertEquals(forms(`q=${encodeURIComponent(HOME).toLowerCase()}`), ["1:URL-encoded"]);
  assertEquals(forms(`n=${NAME.replace(" ", "+")}`), ["2:URL-encoded"]);
  assertEquals(forms(`n=${encodeURIComponent(NAME)}`), ["2:URL-encoded"]);
});

Deno.test("forms: base64, standard and URL-safe, all three alignments, inside longer text", () => {
  for (const pad of ["", "a", "ab"]) {
    for (const value of [EMAIL, HOME, NAME]) {
      const bytes = enc.encode(`${pad}${value}~~?>`);
      const id = [EMAIL, HOME, NAME].indexOf(value);
      assertEquals(forms(`left ${encodeBase64(bytes)} right`), [`${id}:base64`], `std ${pad.length}`);
      assertEquals(forms(`left ${encodeBase64Url(bytes)} right`), [`${id}:base64`], `url ${pad.length}`);
    }
  }
});

Deno.test("forms: must not find a prefix, another value, or base64 of a near miss", () => {
  assertEquals(forms(EMAIL.slice(0, -1)), []);
  assertEquals(forms("zzzzzzzz@example.test"), []);
  assertEquals(forms(HOME.slice(0, 10)), []);
  const near = EMAIL.replace("q", "Q").replace("w", "x");
  assertEquals(forms(encodeBase64(enc.encode(near))), []);
});

Deno.test("forms: a marker split across a chunk boundary is found", async () => {
  const text = enc.encode("x".repeat(100) + EMAIL + "y".repeat(100));
  const cut = 100 + 7;
  async function* chunks() {
    yield text.slice(0, cut);
    yield text.slice(cut);
  }
  const hits = await scanChunks([EMAIL], chunks());
  assertEquals(hits.map((h) => h.form), ["as written"]);
  assertEquals(scanBytes([EMAIL], text).length, 1);
});

Deno.test("forms: a large file is read in 1 MiB chunks with overlap", async () => {
  const size = 3 * 1024 * 1024;
  const big = new Uint8Array(size).fill(0x2e);
  const at = 1024 * 1024 - 5;
  big.set(enc.encode(EMAIL), at);
  async function* chunks() {
    for (let i = 0; i < size; i += 1024 * 1024) yield big.slice(i, i + 1024 * 1024);
  }
  const hits = await scanChunks([EMAIL], chunks());
  assertEquals(hits.length, 1);
});

Deno.test("forms: redact replaces every form with its label and reports what it found", () => {
  const out = redact(
    `${EMAIL}/${encodeURIComponent(HOME)}/${NAME.toUpperCase()}/ok`,
    [EMAIL, HOME, NAME],
    ["[email address]", "[home-folder path]", "[person name]"],
  );
  assertEquals(out.text, "[email address]/[home-folder path]/[person name]/ok");
  assertEquals(out.hits.map((h) => h.id).sort(), [0, 1, 2]);
  assert(!out.text.includes("example.test"));
  assertEquals(redact("plain", [EMAIL], ["[e]"]).text, "plain");
});

Deno.test("cleanName (round 5): redacted in full first, then cut with a …; short names are unchanged", () => {
  const value = "bqwertyuio@example.test";
  const clean = (t: string) => cleanName(t, [value], ["[email address]"]);
  assertEquals(clean("contact").text, "contact");
  assertEquals(clean("a".repeat(MAX_NAME)).text, "a".repeat(MAX_NAME));
  for (let before = MAX_NAME - 30; before <= MAX_NAME + 1; before++) {
    const { text, hits } = clean("x".repeat(before) + value + "y".repeat(50));
    assertEquals(hits.length, 1);
    assertEquals(text, ("x".repeat(before) + "[email address]" + "y".repeat(50)).slice(0, MAX_NAME) + "…");
    assertEquals(isCut(text), true);
  }
  assertEquals(isCut("short…"), false);
});

Deno.test("cleanName (round 5): a name that JSON would write with a value in it is withheld, so it can't stop the result being stored", () => {
  // A backspace is written \\b in JSON: with the rest of the value after it, the stored text would hold the value.
  const value = "bqwertyuio@example.test";
  assertEquals(cleanName("\b" + value.slice(1), [value], ["[email address]"]).text, WITHHELD_NAME);
});
