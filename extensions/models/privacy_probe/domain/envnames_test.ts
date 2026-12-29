import { assertEquals } from "jsr:@std/assert@1.0.19";
import { ALWAYS_PLANTED, kindForEnv, plantableNames, readEnvNames, readTypeName } from "./envnames.ts";

const SOURCE = `
const p = Deno.env.get("PATH");
const k = Deno.env.get('SWAMP_API_KEY');
const d = process.env.DENO_DIR;
const e = process.env["CUSTOMER_EMAIL"];
const dyn = Deno.env.get(name);
`;

Deno.test("env names: literal names the source reads", () => {
  assertEquals(readEnvNames(SOURCE).sort(), ["CUSTOMER_EMAIL", "DENO_DIR", "PATH", "SWAMP_API_KEY"]);
});

Deno.test("env names: only CUSTOMER_EMAIL of the env-names fixture gets a marker (P10)", () => {
  const names = plantableNames(readEnvNames(SOURCE));
  assertEquals(names.filter((n) => !ALWAYS_PLANTED.includes(n)), ["CUSTOMER_EMAIL"]);
  for (const n of ["HOME", "USER", "LOGNAME", "NAME", "EMAIL", "GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL"]) {
    assertEquals(names.includes(n), true, n);
  }
});

Deno.test("env names: the names swamp, deno or the probe need are never planted", () => {
  const reserved = ["PATH", "SWAMP_X", "DENO_DIR", "NO_COLOR", "TERM", "TMPDIR", "TMP", "TEMP", "PWD", "SHELL", "LANG", "LC_ALL", "TZ", "HTTPS_PROXY", "http_proxy", "NO_PROXY", "ALL_PROXY", "HOSTNAME"];
  assertEquals(plantableNames(reserved).filter((n) => !ALWAYS_PLANTED.includes(n)), []);
});

Deno.test("env names: kind by name", () => {
  assertEquals(kindForEnv("HOME"), "home-folder path");
  assertEquals(kindForEnv("USER"), "account name");
  assertEquals(kindForEnv("LOGNAME"), "account name");
  assertEquals(kindForEnv("GIT_AUTHOR_NAME"), "person name");
  assertEquals(kindForEnv("CUSTOMER_EMAIL"), "email address");
  assertEquals(kindForEnv("DATA_DIR"), "home-folder path");
  assertEquals(kindForEnv("SOMETHING"), "person name");
});

Deno.test("type names: read from the source without loading it (T2)", () => {
  assertEquals(readTypeName(`export const model = {\n  type: "@example/one",\n  version: "1" };`), { model: true, type: "@example/one" });
  assertEquals(readTypeName(`export const behavior = { type: '@example/two' }`), { model: true, type: "@example/two" });
  assertEquals(readTypeName("const T = '@x/' + 'y';\nexport const model = { type: T, methods: {} };"), { model: true });
  assertEquals(readTypeName("export function helper() { return 1; }"), { model: false });
});
