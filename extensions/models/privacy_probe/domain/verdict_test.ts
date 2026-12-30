import { assertEquals } from "jsr:@std/assert@1.0.19";
import { decideVerdict, failureReason, splitExpected } from "./verdict.ts";
import { MAX_NAME } from "./forms.ts";
import type { Leak } from "./result.ts";

const leak: Leak = {
  method: "lookup",
  run: "planted",
  route: "argument",
  kind: "email address",
  location: "stored result",
  dataName: "person",
  field: "contact",
  form: "as written",
};

const clean = {
  leaks: 0,
  nothingProbed: false,
  methodsKnown: 3,
  typesNotDescribed: 0,
  methodsNotProbed: 0,
  isolationOk: true,
  findingsNotListed: 0,
};

Deno.test("verdict: leaks found wins", () => {
  assertEquals(decideVerdict({ ...clean, leaks: 1, methodsNotProbed: 2 }), "leaks found");
});

Deno.test("verdict: no leaks found only when everything known was probed", () => {
  assertEquals(decideVerdict(clean), "no leaks found");
});

Deno.test("verdict: incomplete for nothing probed, zero methods, a method not probed, failed isolation", () => {
  assertEquals(decideVerdict({ ...clean, nothingProbed: true }), "incomplete");
  assertEquals(decideVerdict({ ...clean, methodsKnown: 0 }), "incomplete");
  assertEquals(decideVerdict({ ...clean, methodsNotProbed: 1 }), "incomplete");
  assertEquals(decideVerdict({ ...clean, isolationOk: false }), "incomplete");
});

Deno.test("verdict: a type that could not be described makes it incomplete (S1, T2)", () => {
  assertEquals(decideVerdict({ ...clean, typesNotDescribed: 1 }), "incomplete");
});

Deno.test("expected: same method, kind and location matches; elsewhere is still a leak (AC8)", () => {
  const inFile: Leak = { ...leak, location: "file", dataName: undefined, field: undefined, path: "repo/out.txt" };
  const other: Leak = { ...leak, method: "save" };
  const { leaks, expected } = splitExpected([leak, inFile, other], [
    { method: "lookup", kind: "email address", location: "stored result", dataName: "person", reason: "it is the contact record" },
  ]);
  assertEquals(expected, [{ ...leak, reason: "it is the contact record" }]);
  assertEquals(leaks, [inFile, other]);
});

Deno.test("expected: a field, when given, must match too", () => {
  const { leaks, expected } = splitExpected([leak], [
    { method: "lookup", kind: "email address", location: "stored result", dataName: "person", field: "other", reason: "r" },
  ]);
  assertEquals(expected.length, 0);
  assertEquals(leaks.length, 1);
});

Deno.test("failure reasons: classified from the output, never its text", () => {
  assertEquals(failureReason({ output: "error: auth_gate_blocked", timedOut: false, tooMuch: false, timeoutSeconds: 60 }), "the sandbox sign-in was refused");
  assertEquals(failureReason({ output: "TypeError: error sending request for url (https://api.example.test/): dns error: failed to lookup address", timedOut: false, tooMuch: false, timeoutSeconds: 60 }), "needs the network");
  assertEquals(failureReason({ output: "getaddrinfo ENOTFOUND api.example.test", timedOut: false, tooMuch: false, timeoutSeconds: 60 }), "needs the network");
  assertEquals(failureReason({ output: "Error: 401 Unauthorized: please sign in", timedOut: false, tooMuch: false, timeoutSeconds: 60 }), "needs a sign-in");
  assertEquals(failureReason({ output: "anything", timedOut: true, tooMuch: false, timeoutSeconds: 60 }), "timed out after 60 s");
  assertEquals(failureReason({ output: "anything", timedOut: false, tooMuch: true, timeoutSeconds: 60 }), "wrote more than 2 GiB");
  assertEquals(failureReason({ output: "Error: boom qwerty@example.test", timedOut: false, tooMuch: false, timeoutSeconds: 60 }), "failed");
  assertEquals(failureReason({ output: "anything", timedOut: false, tooMuch: false, unmeasured: true, timeoutSeconds: 60 }), "what it wrote could not be measured");
});

Deno.test("verdict: findings counted but not listed are never 'no leaks found' (round 5)", () => {
  assertEquals(decideVerdict({ ...clean, findingsNotListed: 1 }), "incomplete");
  assertEquals(decideVerdict({ ...clean, findingsNotListed: 1, leaks: 1 }), "leaks found");
});

Deno.test("expected: a cut name never matches an entry that names it, as other names share its start (round 5)", () => {
  const field = "a".repeat(MAX_NAME) + "…";
  const cut: Leak = { ...leak, field };
  const entry = { method: "lookup", kind: "email address", location: "stored result", reason: "r" } as const;
  assertEquals(splitExpected([cut], [{ ...entry, field }]).leaks, [cut]);
  assertEquals(splitExpected([cut], [entry]).leaks, []);
});
