import { assertEquals } from "jsr:@std/assert@1.0.19";
import { parseExpected, parseFixtures } from "./files.ts";

Deno.test("fixtures: a good file parses", () => {
  const r = parseFixtures(JSON.stringify({
    methods: {
      lookup: {
        arguments: { contact: "{{email}}", count: 2 },
        globalArguments: { region: "{{account}}" },
        inputFiles: { "people.csv": "{{name}},{{email}}" },
        storedData: ["source"],
      },
    },
  }));
  assertEquals(r.ok, true);
});

Deno.test("fixtures: not JSON, unknown keys, bad file names are refused", () => {
  assertEquals(parseFixtures("{nope").ok, false);
  assertEquals(parseFixtures(JSON.stringify({ methods: {}, extra: 1 })).ok, false);
  assertEquals(parseFixtures(JSON.stringify({ methods: { a: { argumentz: {} } } })).ok, false);
  assertEquals(parseFixtures(JSON.stringify({ methods: { a: { inputFiles: { "../x": "y" } } } })).ok, false);
  assertEquals(parseFixtures(JSON.stringify({ methods: { a: { inputFiles: { "a/b": "y" } } } })).ok, false);
  assertEquals(parseFixtures(JSON.stringify([])).ok, false);
});

Deno.test("expected: a good list parses", () => {
  const r = parseExpected(JSON.stringify([
    { method: "lookup", kind: "email address", location: "stored result", dataName: "person", field: "contact", reason: "it is the record" },
    { method: "save", kind: "home-folder path", location: "file", path: "repo/out.txt", reason: "the output file" },
  ]));
  assertEquals(r.ok, true);
});

Deno.test("expected: bad kinds, bad locations, unknown keys and no reason are refused", () => {
  const ok = { method: "m", kind: "email address", location: "log", reason: "r" };
  assertEquals(parseExpected(JSON.stringify([ok])).ok, true);
  assertEquals(parseExpected(JSON.stringify([{ ...ok, kind: "phone number" }])).ok, false);
  assertEquals(parseExpected(JSON.stringify([{ ...ok, location: "the cloud" }])).ok, false);
  assertEquals(parseExpected(JSON.stringify([{ ...ok, extra: true }])).ok, false);
  assertEquals(parseExpected(JSON.stringify([{ ...ok, reason: "" }])).ok, false);
  assertEquals(parseExpected(JSON.stringify({ list: [] })).ok, false);
  assertEquals(parseExpected("[").ok, false);
});
