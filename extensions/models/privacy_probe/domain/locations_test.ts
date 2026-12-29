import { assert, assertEquals } from "jsr:@std/assert@1.0.19";
import { classify, type ClassifyContext, jsonStrings, SWAMP_RECORD_PATHS_CONFIRMED, swampRecordPaths } from "./locations.ts";

/**
 * The files a real swamp (20261229.170131.0, files datastore) wrote in a fresh
 * repo for one stored-data helper run and one candidate create and method
 * run, seen on the host with made-up fixtures, under the box's repo/.
 */
const STORE_ID = "5ecb8e07-300f-4382-b742-89ba29188944";
const CANDIDATE_ID = "12a83785-1dc1-4c7b-82e2-ea3ea087e36c";
export const REAL_RUN_FILES = [
  "repo/.swamp/auto-definitions/@privacy-probe/store/pp-store-abcdefgh.yaml",
  "repo/.swamp/data/_catalog.db",
  "repo/.swamp/data/_catalog.db-shm",
  "repo/.swamp/data/_catalog.db-wal",
  `repo/.swamp/data/@privacy-probe/store/${STORE_ID}/planted/1/metadata.yaml`,
  `repo/.swamp/data/@privacy-probe/store/${STORE_ID}/planted/1/raw`,
  `repo/.swamp/data/@privacy-probe/store/${STORE_ID}/planted/latest`,
  `repo/.swamp/data/@privacy-probe/store/${STORE_ID}/report-swamp-method-summary-json/1/metadata.yaml`,
  `repo/.swamp/data/@privacy-probe/store/${STORE_ID}/report-swamp-method-summary-json/1/raw`,
  `repo/.swamp/data/@privacy-probe/store/${STORE_ID}/report-swamp-method-summary-json/latest`,
  `repo/.swamp/data/@privacy-probe/store/${STORE_ID}/report-swamp-method-summary/1/metadata.yaml`,
  `repo/.swamp/data/@privacy-probe/store/${STORE_ID}/report-swamp-method-summary/1/raw`,
  `repo/.swamp/data/@privacy-probe/store/${STORE_ID}/report-swamp-method-summary/latest`,
  "repo/.swamp/definitions-evaluated/@privacy-probe/store/pp-store-abcdefgh.yaml",
  `repo/.swamp/outputs/@privacy-probe/store/put/${STORE_ID}-2026-12-29T18-19-00-317Z.log`,
  `repo/.swamp/outputs/@privacy-probe/store/put/${STORE_ID}-2026-12-29T18-19-00-320Z.yaml`,
  "repo/.swamp/run_tracker.db",
  "repo/models/@example/stores-email/pp-candidate-abcdefgh.yaml",
  `repo/.swamp/data/@example/stores-email/${CANDIDATE_ID}/person/1/metadata.yaml`,
  `repo/.swamp/data/@example/stores-email/${CANDIDATE_ID}/person/1/raw`,
  `repo/.swamp/data/@example/stores-email/${CANDIDATE_ID}/person/latest`,
  `repo/.swamp/data/@example/stores-email/${CANDIDATE_ID}/report-swamp-method-summary-json/1/metadata.yaml`,
  `repo/.swamp/data/@example/stores-email/${CANDIDATE_ID}/report-swamp-method-summary-json/1/raw`,
  `repo/.swamp/data/@example/stores-email/${CANDIDATE_ID}/report-swamp-method-summary-json/latest`,
  `repo/.swamp/data/@example/stores-email/${CANDIDATE_ID}/report-swamp-method-summary/1/metadata.yaml`,
  `repo/.swamp/data/@example/stores-email/${CANDIDATE_ID}/report-swamp-method-summary/1/raw`,
  `repo/.swamp/data/@example/stores-email/${CANDIDATE_ID}/report-swamp-method-summary/latest`,
  "repo/.swamp/definitions-evaluated/@example/stores-email/pp-candidate-abcdefgh.yaml",
  `repo/.swamp/outputs/@example/stores-email/lookup/${CANDIDATE_ID}-2026-12-29T18-19-00-920Z.log`,
  `repo/.swamp/outputs/@example/stores-email/lookup/${CANDIDATE_ID}-2026-12-29T18-19-00-924Z.yaml`,
];

const RECORDS = {
  definitions: [
    { type: "@privacy-probe/store", name: "pp-store-abcdefgh", modelId: STORE_ID },
    { type: "@example/stores-email", name: "pp-candidate-abcdefgh", modelId: CANDIDATE_ID },
  ],
  runs: [
    { type: "@privacy-probe/store", modelId: STORE_ID, method: "put" },
    { type: "@example/stores-email", modelId: CANDIDATE_ID, method: "lookup" },
  ],
};

function ctx(files: string[] = REAL_RUN_FILES): ClassifyContext {
  return {
    planted: new Map([["inputs/input.txt", "aaa"]]),
    base: new Map([
      ["home/.swamp/auth.json", { type: "file", sha256: "bbb" }],
      ["repo/extensions/models/x.ts", { type: "file", sha256: "ccc" }],
    ]),
    swampRecords: new Set(swampRecordPaths(files, RECORDS)),
  };
}

Deno.test("locations: the record paths a real swamp run wrote, pinned (AC7)", () => {
  assert(SWAMP_RECORD_PATHS_CONFIRMED);
  const c = ctx();
  const by = (rel: string) => classify(rel, "x", c);
  const skipped = REAL_RUN_FILES.filter((f) => "skip" in by(f));
  assertEquals(skipped.sort(), [
    "repo/.swamp/auto-definitions/@privacy-probe/store/pp-store-abcdefgh.yaml",
    "repo/.swamp/data/_catalog.db",
    "repo/.swamp/data/_catalog.db-shm",
    "repo/.swamp/data/_catalog.db-wal",
    ...REAL_RUN_FILES.filter((f) => f.includes("/report-swamp-method-summary")),
    "repo/.swamp/definitions-evaluated/@privacy-probe/store/pp-store-abcdefgh.yaml",
    `repo/.swamp/outputs/@privacy-probe/store/put/${STORE_ID}-2026-12-29T18-19-00-320Z.yaml`,
    "repo/.swamp/run_tracker.db",
    "repo/models/@example/stores-email/pp-candidate-abcdefgh.yaml",
    "repo/.swamp/definitions-evaluated/@example/stores-email/pp-candidate-abcdefgh.yaml",
    `repo/.swamp/outputs/@example/stores-email/lookup/${CANDIDATE_ID}-2026-12-29T18-19-00-924Z.yaml`,
  ].sort());
  // What the candidate wrote, or swamp wrote for it, is searched.
  assertEquals(by(`repo/.swamp/data/@example/stores-email/${CANDIDATE_ID}/person/1/raw`), { location: "stored result", dataName: "person" });
  assertEquals(by(`repo/.swamp/outputs/@example/stores-email/lookup/${CANDIDATE_ID}-2026-12-29T18-19-00-920Z.log`), { location: "log" });
  const latest = `repo/.swamp/data/@example/stores-email/${CANDIDATE_ID}/person/latest`;
  assertEquals(by(latest), { location: "file", path: latest });
});

Deno.test("locations: record paths of another instance, or under another name, are searched", () => {
  const other = "33333333-3333-4333-8333-333333333333";
  const files = [
    ...REAL_RUN_FILES,
    "repo/models/@example/stores-email/someone-else.yaml",
    `repo/.swamp/outputs/@example/stores-email/lookup/${other}-2026-12-29T18-19-00-924Z.yaml`,
    `repo/.swamp/outputs/@example/stores-email/lookup/${CANDIDATE_ID}-notes.yaml`,
    `repo/.swamp/data/@example/stores-email/${other}/report-swamp-method-summary/1/raw`,
    `repo/.swamp/data/@example/stores-email/${CANDIDATE_ID}/report-own/1/raw`,
  ];
  const c = ctx(files);
  assertEquals(classify("repo/models/@example/stores-email/someone-else.yaml", "x", c), { location: "file", path: "repo/models/@example/stores-email/someone-else.yaml" });
  assertEquals(classify(files[files.length - 4], "x", c), { location: "file", path: files[files.length - 4] });
  assertEquals(classify(files[files.length - 3], "x", c), { location: "file", path: files[files.length - 3] });
  assertEquals(classify(files[files.length - 2], "x", c), { location: "report", dataName: "report-swamp-method-summary" });
  assertEquals(classify(files[files.length - 1], "x", c), { location: "report", dataName: "report-own" });
});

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
  assertEquals(classify("repo/.swamp/run_tracker.db-wal", "x", c), { skip: "swamp's own record" });
});

Deno.test("locations: stored results, logs, reports and other files", () => {
  assertEquals(classify("repo/.swamp/data/@example/x/d1/person/1/raw", "x", ctx()), { location: "stored result", dataName: "person" });
  assertEquals(classify("repo/.swamp/data/@example/x/d1/report-mine/1/raw", "x", ctx()), { location: "report", dataName: "report-mine" });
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
