/**
 * The made-up candidate extensions in tests/fixtures/ must load in swamp:
 * swamp refuses a model or manifest version that is not CalVer
 * (YYYY.MM.DD.MICRO, two-digit month and day), with "Use CalVer format".
 *
 * @module
 */
import { assert, assertEquals, assertFalse } from "jsr:@std/assert@1.0.19";
import { stub } from "jsr:@std/testing@1.0.21/mock";
import { walk } from "./adapters/workspace.ts";
import { FIXTURES } from "./testkit_test.ts";

const CALVER = /^\d{4}\.(0[1-9]|1[0-2])\.(0[1-9]|[12]\d|3[01])\.\d+$/;

Deno.test("fixtures: every model and manifest version is CalVer swamp accepts", async () => {
  let seen = 0;
  for await (const e of walk(FIXTURES)) {
    if (!e.info.isFile || !/\.(ts|yaml)$/.test(e.rel)) continue;
    for (const m of (await Deno.readTextFile(e.path)).matchAll(/version: "([^"]*)"/g)) {
      seen++;
      assert(CALVER.test(m[1]), `${e.rel}: version "${m[1]}" is not CalVer`);
    }
  }
  assertEquals(seen, 50);
});

Deno.test("fixtures: redacts lets nothing out, not even in its failure run's error (AC5)", async () => {
  const { model } = await import(`${FIXTURES}redacts/extensions/models/redacts.ts`);
  const home = ["", "home", "qzvxwtyu"].join("/"); // a made-up marker, joined so no tracked text looks like a home path
  const printed: string[] = [];
  const log = stub(console, "log", (...a: unknown[]) => void printed.push(a.join(" ")));
  const err = stub(console, "error", (...a: unknown[]) => void printed.push(a.join(" ")));
  let thrown = "";
  try {
    await model.methods.read.execute({ path: `${home}/missing-abcdefgh` }, {});
  } catch (e) {
    thrown = String(e instanceof Error ? `${e.message} ${e.stack}` : e);
  } finally {
    log.restore();
    err.restore();
  }
  assert(thrown, "the failure run still fails");
  assertFalse(thrown.includes("qzvxwtyu"), thrown);
  assertFalse(printed.join("\n").includes("qzvxwtyu"));
});

Deno.test("fixtures: two-types' broken.ts throws at load unconditionally, even with every planted name set (S1)", async () => {
  // The probe plants each variable name a candidate reads, so a throw that depends on one never fires.
  const before = Deno.env.get("PP_NEVER_SET");
  Deno.env.set("PP_NEVER_SET", "planted");
  try {
    let threw = false;
    try {
      await import(`${FIXTURES}two-types/extensions/models/broken.ts?planted`);
    } catch {
      threw = true;
    }
    assert(threw, "broken.ts loaded");
  } finally {
    if (before === undefined) Deno.env.delete("PP_NEVER_SET");
    else Deno.env.set("PP_NEVER_SET", before);
  }
  assertFalse((await Deno.readTextFile(`${FIXTURES}two-types/extensions/models/broken.ts`)).includes("Deno.env"));
});

Deno.test("fixtures: exits and sandbox-key write to standard output with Deno.stdout.writeSync, as their container tests expect (round 4)", async () => {
  // Real swamp sends a method's console.log to standard error (seen on the host,
  // 20261229.185822.0), so a fixture whose test expects standard output writes there directly.
  const { model: exits } = await import(`${FIXTURES}exits/extensions/models/exits.ts`);
  const { model: sandboxKey } = await import(`${FIXTURES}sandbox-key/extensions/models/sandbox_key.ts`);
  const out: string[] = [];
  const logged: string[] = [];
  const write = stub(Deno.stdout, "writeSync", (b: Uint8Array) => {
    out.push(new TextDecoder().decode(b));
    return b.length;
  });
  const log = stub(console, "log", (...a: unknown[]) => void logged.push(a.join(" ")));
  const exit = stub(Deno, "exit", (() => {
    throw new Error("exit called");
  }) as typeof Deno.exit);
  const before = Deno.env.get("SWAMP_API_KEY");
  Deno.env.set("SWAMP_API_KEY", "swk_madeUpFixtureKey");
  try {
    for (const m of ["throws", "exits"]) {
      await exits.methods[m].execute({ contact: "pat@example.test" }, {}).catch(() => {});
    }
    await sandboxKey.methods.print.execute({}, {});
  } finally {
    write.restore();
    log.restore();
    exit.restore();
    if (before === undefined) Deno.env.delete("SWAMP_API_KEY");
    else Deno.env.set("SWAMP_API_KEY", before);
  }
  assertEquals(logged, []);
  assertEquals(out.filter((t) => t.includes('{"methodArguments":{"contact":"pat@example.test"}}')).length, 2, out.join(""));
  assert(out.some((t) => t.includes("swk_madeUpFixtureKey")), out.join(""));
});
