import { assertEquals } from "jsr:@std/assert@1.0.19";
import { type Result, ResultSchema } from "./result.ts";

/** The agreed recipe example's data, as a stored result. */
export function exampleResult(): Result {
  return {
    candidate: "example-extension",
    commit: "1a2b3c4d5e6f708192a3b4c5d6e7f80912a3b4c5",
    startedAt: "2026-12-29T10:00:00.000Z",
    finishedAt: "2026-12-29T10:04:00.000Z",
    verdict: "leaks found",
    methodsProbed: 4,
    methodsNotProbed: 1,
    probed: ["create", "delete", "list", "lookup"],
    notProbed: [{ method: "sync", reason: "needs the network" }],
    notProbedOther: [],
    leaks: [{
      method: "lookup",
      run: "planted",
      route: "argument",
      kind: "email address",
      location: "stored result",
      dataName: "person",
      field: "contact",
      form: "as written",
    }],
    expected: [],
    routesNotReached: [],
    failureRunNotMade: [],
    failureRunSucceeded: [],
    isolation: { ok: true },
    sandboxKeySeen: [],
    cleanup: { ok: true },
  };
}

Deno.test("result: the example parses", () => {
  assertEquals(ResultSchema.safeParse(exampleResult()).success, true);
});

Deno.test("result: strict, no unknown keys, no free kinds or forms", () => {
  const bad: Array<Record<string, unknown>> = [
    { ...exampleResult(), extra: 1 },
    { ...exampleResult(), commit: "1a2b3c4" },
    { ...exampleResult(), verdict: "clean" },
    { ...exampleResult(), leaks: [{ ...exampleResult().leaks[0], kind: "phone" }] },
    { ...exampleResult(), leaks: [{ ...exampleResult().leaks[0], form: "rot13" }] },
    { ...exampleResult(), leaks: [{ ...exampleResult().leaks[0], value: "x" }] },
    { ...exampleResult(), findingsNotListed: [{ method: "lookup", findings: -1, keyPlaces: 0 }] },
    { ...exampleResult(), findingsNotListed: [{ method: "lookup", findings: 1, keyPlaces: 0, sample: "x" }] },
    { ...exampleResult(), notProbedOther: [{ kind: "skill", name: "x" }] },
  ];
  for (const b of bad) assertEquals(ResultSchema.safeParse(b).success, false, JSON.stringify(b).slice(0, 80));
});

Deno.test("result: findings counted but not listed parse, and may be left out (round 5)", () => {
  assertEquals(ResultSchema.safeParse({ ...exampleResult(), findingsNotListed: [{ method: "lookup", findings: 3, keyPlaces: 0 }] }).success, true);
});
