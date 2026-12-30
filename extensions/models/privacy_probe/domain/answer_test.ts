import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1.0.19";
import { answerTexts, EMPTY_ANSWER } from "./answer.ts";
import { exampleResult } from "./result_test.ts";
import type { Result } from "./result.ts";

Deno.test("answer: both agreed answers from the example's data, character for character", () => {
  const { found, missed } = answerTexts(exampleResult());
  assertEquals(
    found,
    "Last privacy probe: example-extension at 1a2b3c4, 2026-12-29 10:00 UTC. Leaks found: 1. Methods probed: 4 of 5.\n" +
      "- lookup: email address in the stored result, field contact\n" +
      "Not probed: sync (needs the network)",
  );
  assertEquals(missed, "Not probed at example-extension 1a2b3c4: 1 of 5.\n- sync: needs the network");
});

Deno.test("answer: nothing stored gives the empty answer for both", () => {
  assertEquals(answerTexts(null), { found: EMPTY_ANSWER, missed: EMPTY_ANSWER });
  assertEquals(EMPTY_ANSWER, "No privacy probe has been run yet.");
});

Deno.test("answer: a run that missed nothing says 0 of N, not the empty text", () => {
  const r: Result = {
    ...exampleResult(),
    verdict: "no leaks found",
    leaks: [],
    probed: ["a", "b", "c"],
    notProbed: [],
    methodsProbed: 3,
    methodsNotProbed: 0,
  };
  const { found, missed } = answerTexts(r);
  assertEquals(found, "Last privacy probe: example-extension at 1a2b3c4, 2026-12-29 10:00 UTC. No leaks found. Methods probed: 3 of 3.");
  assertEquals(missed, "Not probed at example-extension 1a2b3c4: 0 of 3.");
});

Deno.test("answer: nothing probed says so and why, never 0 of 0", () => {
  for (const reason of ["podman is not installed", "the commit could not be copied safely: a path has a .git component"]) {
    const r: Result = {
      ...exampleResult(),
      verdict: "incomplete",
      leaks: [],
      probed: [],
      notProbed: [],
      methodsProbed: 0,
      methodsNotProbed: 0,
      nothingProbed: { reason },
      isolation: { ok: false, reason },
    };
    const { found, missed } = answerTexts(r);
    assertEquals(found, `Last privacy probe: example-extension at 1a2b3c4, 2026-12-29 10:00 UTC. Incomplete: nothing was probed (${reason}).`);
    assertEquals(missed, `Not probed at example-extension 1a2b3c4: nothing was probed (${reason}).`);
  }
});

Deno.test("answer: a type that could not be described is listed in both texts (S1, T2)", () => {
  const r: Result = {
    ...exampleResult(),
    verdict: "incomplete",
    leaks: [],
    probed: ["a", "b"],
    notProbed: [],
    methodsProbed: 2,
    methodsNotProbed: 0,
    notProbedOther: [
      { kind: "type", name: "@example/broken", reason: "could not be described" },
      { kind: "type", name: "extensions/models/untyped.ts", reason: "could not be described" },
      { kind: "workflow", name: "nightly" },
    ],
  };
  const { found, missed } = answerTexts(r);
  assertEquals(
    found,
    "Last privacy probe: example-extension at 1a2b3c4, 2026-12-29 10:00 UTC. Incomplete. Methods probed: 2 of 2.\n" +
      "Not probed: @example/broken (could not be described), extensions/models/untyped.ts (could not be described)",
  );
  assertEquals(
    missed,
    "Not probed at example-extension 1a2b3c4: 0 of 2.\n" +
      "- @example/broken: could not be described\n" +
      "- extensions/models/untyped.ts: could not be described",
  );
});

Deno.test("answer: location wording for each place a leak comes out", () => {
  const base = exampleResult().leaks[0];
  const r: Result = {
    ...exampleResult(),
    leaks: [
      { ...base, location: "standard output", dataName: undefined, field: undefined },
      { ...base, location: "standard error", dataName: undefined, field: undefined, kind: "home-folder path" },
      { ...base, location: "log", dataName: undefined, field: undefined },
      { ...base, location: "report", dataName: "summary", field: undefined },
      { ...base, location: "file", dataName: undefined, field: undefined, path: "repo/out/[email address].txt" },
      { ...base, location: "file name", dataName: undefined, field: undefined, path: "repo/out/[email address].txt" },
      { ...base, location: "stored result", field: undefined },
      { ...base, location: "field name", field: "[account name]" },
      { ...base, location: "data name", dataName: "[account name]", field: undefined },
      { ...base, location: "method name", dataName: undefined, field: undefined },
    ],
  };
  const lines = answerTexts(r).found.split("\n").slice(1, 11);
  assertEquals(lines, [
    "- lookup: email address in standard output",
    "- lookup: home-folder path in standard error",
    "- lookup: email address in a log",
    "- lookup: email address in the report summary",
    "- lookup: email address in the file repo/out/[email address].txt",
    "- lookup: email address in the file name repo/out/[email address].txt",
    "- lookup: email address in the stored result person",
    "- lookup: email address in a field name of the stored result person",
    "- lookup: email address in a data name",
    "- lookup: email address in the method name",
  ]);
});

Deno.test("answer: at most 20 lines of each kind, then … and N more", () => {
  const base = exampleResult().leaks[0];
  const leaks = Array.from({ length: 25 }, (_, i) => ({ ...base, method: `m${i}` }));
  const notProbed = Array.from({ length: 23 }, (_, i) => ({ method: `n${i}`, reason: "failed" }));
  const r: Result = { ...exampleResult(), leaks, notProbed, methodsNotProbed: 23 };
  const { found, missed } = answerTexts(r);
  const f = found.split("\n");
  assertEquals(f.filter((l) => l.startsWith("- ")).length, 20);
  assertStringIncludes(found, "… and 5 more");
  const m = missed.split("\n");
  assertEquals(m.filter((l) => l.startsWith("- ")).length, 20);
  assertEquals(m.at(-1), "… and 3 more");
});

Deno.test("answer: findings the result counts but doesn't list are said, by method (round 5)", () => {
  const r: Result = {
    ...exampleResult(),
    findingsNotListed: [
      { method: "lookup", findings: 8990, keyPlaces: 0 },
      { method: "list", findings: 1, keyPlaces: 1 },
      { method: "create", findings: 0, keyPlaces: 2 },
    ],
  };
  const { found, missed } = answerTexts(r);
  assertEquals(
    found.split("\n").at(-2),
    "Not listed: lookup (8990 more findings), list (1 more finding, 1 more place the sandbox key was seen), create (2 more places the sandbox key was seen)",
  );
  assertEquals(missed, answerTexts(exampleResult()).missed);
});
