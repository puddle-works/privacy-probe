/**
 * Tests for @puddleworks/privacy-probe.
 *
 * Run with the "Test it" command in README.md.
 *
 * @module
 */
import { assertEquals, assertRejects } from "jsr:@std/assert@1.0.19";
import { stub } from "jsr:@std/testing@1.0.21/mock";
import { exampleResult } from "./privacy_probe/domain/result_test.ts";
import {
  behaviour,
  type GlobalArgs,
  GlobalArgsSchema,
  model,
  ResultSchema,
  RunArgsSchema,
} from "./privacy_probe.ts";

/** Values for the required inputs. */
const REQUIRED = {};

/**
 * Placeholders that only need to pass the schema: these tests stub `run`.
 * Tests of the real behaviour call `run` with working settings of their own.
 */
const SETTINGS: GlobalArgs = { sandboxApiKey: "example" };

Deno.test("model type matches the app spec", () => {
  assertEquals(model.type, "@puddleworks/privacy-probe");
});

Deno.test("run arguments are exactly the specification inputs", () => {
  assertEquals(Object.keys(RunArgsSchema.shape).sort(), [
    "checkout",
    "commit",
    "expected",
    "fixtures",
    "timeoutSeconds",
  ]);
});

Deno.test("run arguments apply the specification defaults", () => {
  assertEquals(RunArgsSchema.parse(REQUIRED), {
    checkout: "",
    commit: "",
    fixtures: "",
    expected: "",
    timeoutSeconds: 120,
  });
});

Deno.test("run arguments reject values of the wrong type", () => {
  const wrong: Array<[string, unknown]> = [
    ["checkout", 1],
    ["commit", 1],
    ["fixtures", 1],
    ["expected", 1],
    ["timeoutSeconds", 1.5],
  ];
  for (const [name, value] of wrong) {
    assertEquals(
      RunArgsSchema.safeParse({ ...REQUIRED, [name]: value }).success,
      false,
      name,
    );
  }
});

Deno.test("every setting must be set", () => {
  assertEquals(GlobalArgsSchema.safeParse({}).success, false);
  assertEquals(GlobalArgsSchema.safeParse(SETTINGS).success, true);
});

Deno.test("sandboxApiKey is marked sensitive", () => {
  assertEquals(GlobalArgsSchema.shape.sandboxApiKey.meta()?.sensitive, true);
});

Deno.test("probe writes one result resource for the run", async () => {
  const stored = exampleResult();
  using runStub = stub(behaviour, "run", () => Promise.resolve(stored));
  const args = RunArgsSchema.parse(REQUIRED);
  const writes: Array<{ specName: string; data: Record<string, unknown> }> = [];
  const out = await model.methods.probe.execute(args, {
    globalArgs: SETTINGS,
    writeResource: (specName, name, data) => {
      writes.push({ specName, data });
      return Promise.resolve({ name });
    },
    extensionFile: (path) => path,
  });
  assertEquals(out.dataHandles.length, 1);
  assertEquals(runStub.calls[0].args[0], args);
  assertEquals(runStub.calls[0].args[1], SETTINGS);
  assertEquals(writes.length, 1);
  assertEquals(writes[0].specName, "result");
  assertEquals(writes[0].data, stored);
  assertEquals(ResultSchema.safeParse(writes[0].data).success, true);
});

Deno.test("the model has exactly the two methods of the plan, probe and latest", () => {
  assertEquals(Object.keys(model.methods).sort(), ["latest", "probe"]);
  assertEquals(Object.keys(model.resources).sort(), ["answer", "result"]);
});

function latestContext(stored: Record<string, unknown> | null) {
  const writes: Array<{ specName: string; name: string; data: Record<string, unknown> }> = [];
  const reads: string[] = [];
  return {
    writes,
    reads,
    context: {
      globalArgs: SETTINGS,
      readResource: (name: string) => {
        reads.push(name);
        return Promise.resolve(stored);
      },
      writeResource: (specName: string, name: string, data: Record<string, unknown>) => {
        writes.push({ specName, name, data });
        return Promise.resolve({ name });
      },
    },
  };
}

Deno.test("latest: with nothing stored, both texts are the empty answer", async () => {
  const c = latestContext(null);
  using runStub = stub(behaviour, "run", () => Promise.reject(new Error("latest must not probe")));
  const out = await model.methods.latest.execute({}, c.context);
  assertEquals(out.dataHandles.length, 1);
  assertEquals(c.reads, ["result"]);
  assertEquals(c.writes, [{
    specName: "answer",
    name: "answer",
    data: { found: "No privacy probe has been run yet.", missed: "No privacy probe has been run yet." },
  }]);
  assertEquals(runStub.calls.length, 0);
});

Deno.test("latest: answers from the latest stored result alone (AC12)", async () => {
  const c = latestContext(exampleResult());
  await model.methods.latest.execute({}, c.context);
  assertEquals(c.writes[0].data.found, "Last privacy probe: example-extension at 1a2b3c4, 2026-12-29 10:00 UTC. Leaks found: 1. Methods probed: 4 of 5.\n- lookup: email address in the stored result, field contact\nNot probed: sync (needs the network)");
  assertEquals(c.writes[0].data.missed, "Not probed at example-extension 1a2b3c4: 1 of 5.\n- sync: needs the network");
});

Deno.test("latest: a stored result that is not a result is refused, not answered as empty", async () => {
  const c = latestContext({ args: {}, items: [], ranAt: "2026-12-29T10:00:00.000Z" });
  await assertRejects(() => model.methods.latest.execute({}, c.context));
  assertEquals(c.writes.length, 0);
});
