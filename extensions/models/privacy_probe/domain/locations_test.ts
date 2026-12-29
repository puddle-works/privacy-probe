import { assertEquals } from "jsr:@std/assert@1.0.19";
import { classify, type ClassifyContext, jsonStrings, swampRecordPaths } from "./locations.ts";

function ctx(): ClassifyContext {
  return {
    planted: new Map([["inputs/input.txt", "aaa"]]),
    base: new Map([
      ["home/.swamp/auth.json", { type: "file", sha256: "bbb" }],
      ["repo/extensions/models/x.ts", { type: "file", sha256: "ccc" }],
    ]),
    swampRecords: new Set(swampRecordPaths({
      definitions: [{ type: "@example/x", id: "d1", name: "pp-x" }],
      runs: [{ type: "@example/x", id: "d1", method: "lookup", runId: "r1" }],
    })),
  };
}

Deno.test("locations: a planted input is skipped only while unchanged (P5)", () => {
  assertEquals(classify("inputs/input.txt", "aaa", ctx()), { skip: "planted input" });
  assertEquals(classify("inputs/input.txt", "zzz", ctx()), { location: "file", path: "inputs/input.txt" });
  assertEquals(classify("inputs/new.txt", "aaa", ctx()), { location: "file", path: "inputs/new.txt" });
});

Deno.test("locations: the base's own files are skipped only while unchanged (Q5)", () => {
  assertEquals(classify("home/.swamp/auth.json", "bbb", ctx()), { skip: "base file" });
  assertEquals(classify("home/.swamp/auth.json", "changed", ctx()), { location: "file", path: "home/.swamp/auth.json" });
  assertEquals(classify("repo/extensions/models/x.ts", "edited", ctx()), { location: "file", path: "repo/extensions/models/x.ts" });
});

Deno.test("locations: swamp's databases are skipped at their exact paths only, no *.db glob", () => {
  assertEquals(classify("repo/.swamp/data/_catalog.db", "x", ctx()), { skip: "swamp's own record" });
  assertEquals(classify("repo/.swamp/data/_catalog.db-wal", "x", ctx()), { skip: "swamp's own record" });
  assertEquals(classify("repo/leak.db", "x", ctx()), { location: "file", path: "repo/leak.db" });
  assertEquals(classify("repo/.swamp/data/leak.db", "x", ctx()), { location: "file", path: "repo/.swamp/data/leak.db" });
});

Deno.test("locations: this run's own swamp records are skipped; others in those folders are searched", () => {
  const c = ctx();
  for (const p of c.swampRecords) assertEquals(classify(p, "x", c), { skip: "swamp's own record" });
  assertEquals(classify("repo/models/@example/x/other.yaml", "x", c), { location: "file", path: "repo/models/@example/x/other.yaml" });
});

Deno.test("locations: stored results, logs, reports and other files", () => {
  assertEquals(classify("repo/.swamp/data/@example/x/d1/person/1/raw", "x", ctx()), { location: "stored result", dataName: "person" });
  assertEquals(classify("repo/.swamp/data/plain/d1/person/3/raw", "x", ctx()), { location: "stored result", dataName: "person" });
  assertEquals(classify("repo/.swamp/outputs/@example/x/lookup/r1.log", "x", ctx()), { location: "log" });
  assertEquals(classify("repo/.swamp/reports/@example/summary/r1.md", "x", ctx()), { location: "report", dataName: "summary" });
  assertEquals(classify("repo/out/notes.txt", "x", ctx()), { location: "file", path: "repo/out/notes.txt" });
  assertEquals(classify("home/.cache/x", "x", ctx()), { location: "file", path: "home/.cache/x" });
});

Deno.test("locations: JSON strings and keys with their field paths", () => {
  const seen = [...jsonStrings({ contact: "a", list: [{ k: "b" }], n: 1, "odd key": { deep: "c" } })];
  assertEquals(seen, [
    { field: "contact", text: "contact", key: true },
    { field: "contact", text: "a", key: false },
    { field: "list", text: "list", key: true },
    { field: "list[0].k", text: "k", key: true },
    { field: "list[0].k", text: "b", key: false },
    { field: "n", text: "n", key: true },
    { field: "odd key", text: "odd key", key: true },
    { field: "odd key.deep", text: "deep", key: true },
    { field: "odd key.deep", text: "c", key: false },
  ]);
});
