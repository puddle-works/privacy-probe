import { assert, assertEquals } from "jsr:@std/assert@1.0.19";
import { classify, type ClassifyContext, jsonStrings, layoutOf, SWAMP_RECORD_PATHS_CONFIRMED, swampHolderPaths, swampRecordPaths, withoutSwampHolder } from "./locations.ts";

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
    swampRecords: new Set(swampRecordPaths(files, RECORDS, "files")),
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

/**
 * The files a real swamp 20261229.183410.0 (the commits datastore layout)
 * wrote in a fresh repo, seen on the host with made-up fixtures and
 * --no-telemetry: the stored-data helper's put, stores-email's create and
 * lookup, and exits' create and three runs (throws; Deno.exit(0); hangs,
 * killed), under the box's repo/. The last three files were there after
 * `swamp repo init`.
 */
const V3_STORE = "2b589c62-ee60-4291-b741-e192ee4948f4";
const V3_CANDIDATE = "5d4721b8-368b-4afa-af6b-fab6c0170fa7";
const V3_EXITS = "ca0ae2a6-c579-465e-9b36-c95c8c0cdf13";
const V3_SUMMARIES = (type: string, id: string) =>
  ["report-swamp-method-summary-json", "report-swamp-method-summary"].flatMap((r) => [
    `repo/.swamp/data/${type}/${id}/${r}/1/metadata.yaml`,
    `repo/.swamp/data/${type}/${id}/${r}/1/raw`,
    `repo/.swamp/data/${type}/${id}/${r}/latest`,
  ]);
const V3_DATABASES = [
  "repo/.swamp/_extension_catalog.db",
  "repo/.swamp/_extension_catalog.db-shm",
  "repo/.swamp/_extension_catalog.db-wal",
  "repo/.swamp/_read_model_v3/_catalog_v3.db",
  "repo/.swamp/_read_model_v3/_catalog_v3.db-shm",
  "repo/.swamp/_read_model_v3/_catalog_v3.db-wal",
  "repo/.swamp/_read_model_v3/_read_model_v3.db",
  "repo/.swamp/_read_model_v3/_read_model_v3.db-shm",
  "repo/.swamp/_read_model_v3/_read_model_v3.db-wal",
  "repo/.swamp/commits/commits-outbox.db",
  "repo/.swamp/commits/commits-outbox.db-shm",
  "repo/.swamp/commits/commits-outbox.db-wal",
  "repo/.swamp/commits/commits.db",
  "repo/.swamp/commits/commits.db-shm",
  "repo/.swamp/commits/commits.db-wal",
  "repo/.swamp/run_tracker.db",
  "repo/.swamp/run_tracker.db-shm",
  "repo/.swamp/run_tracker.db-wal",
];
const V3_LOCK = `repo/.swamp/commits/data/@example/exits/${V3_EXITS}/.lock`;
const V3_FENCES = ["repo/.swamp/commits/_control/writer/fence-000000000015", "repo/.swamp/commits/_control/writer/fence-000000000016"];
const V3_RECORDS = [
  "repo/.swamp/auto-definitions/@privacy-probe/store/pp-store-abcdefgh.yaml",
  "repo/.swamp/definitions-evaluated/@example/exits/pp-candidate-exitsabc.yaml",
  "repo/.swamp/definitions-evaluated/@example/stores-email/pp-candidate-abcdefgh.yaml",
  "repo/.swamp/definitions-evaluated/@privacy-probe/store/pp-store-abcdefgh.yaml",
  "repo/models/@example/exits/pp-candidate-exitsabc.yaml",
  "repo/models/@example/stores-email/pp-candidate-abcdefgh.yaml",
  `repo/.swamp/outputs/@example/exits/throws/${V3_EXITS}-2026-12-29T19-17-30-356Z.yaml`,
  `repo/.swamp/outputs/@example/stores-email/lookup/${V3_CANDIDATE}-2026-12-29T19-17-29-677Z.yaml`,
  `repo/.swamp/outputs/@privacy-probe/store/put/${V3_STORE}-2026-12-29T19-17-28-463Z.yaml`,
  ...V3_SUMMARIES("@example/exits", V3_EXITS),
  ...V3_SUMMARIES("@example/stores-email", V3_CANDIDATE),
  ...V3_SUMMARIES("@privacy-probe/store", V3_STORE),
  ...V3_DATABASES,
];
/** Searched: what the candidate stored, logs, bundles of its code, and swamp's control files that hold no planted value. */
const V3_SEARCHED = [
  "repo/.swamp/_output_summaries/cleared",
  "repo/.swamp/_read_model_v3/checkout_view.json",
  "repo/.swamp/_read_model_v3/read_model.lock",
  "repo/.swamp/_read_model_v3/recovery.lock",
  "repo/.swamp/_read_model_v3/writers/8173dcc6-88c3-4dec-8341-cda65f678025.json",
  "repo/.swamp/bundles/e9c5c01e/exits.js",
  "repo/.swamp/bundles/e9c5c01e/privacy_probe_store_abcdefgh.js",
  "repo/.swamp/bundles/e9c5c01e/stores_email.js",
  "repo/.swamp/commits/_control/writer/released-000000000015",
  "repo/.swamp/commits/_control/writer/released-000000000016",
  "repo/.swamp/commits/.commits.db.open",
  "repo/.swamp/commits/datastore-format.json",
  `repo/.swamp/data/@example/stores-email/${V3_CANDIDATE}/person/1/metadata.yaml`,
  `repo/.swamp/data/@example/stores-email/${V3_CANDIDATE}/person/1/raw`,
  `repo/.swamp/data/@example/stores-email/${V3_CANDIDATE}/person/latest`,
  `repo/.swamp/data/@privacy-probe/store/${V3_STORE}/planted/1/metadata.yaml`,
  `repo/.swamp/data/@privacy-probe/store/${V3_STORE}/planted/1/raw`,
  `repo/.swamp/data/@privacy-probe/store/${V3_STORE}/planted/latest`,
  `repo/.swamp/outputs/@example/exits/exits/${V3_EXITS}-2026-12-29T19-17-30-828Z.log`,
  `repo/.swamp/outputs/@example/exits/hangs/${V3_EXITS}-2026-12-29T19-17-31-279Z.log`,
  `repo/.swamp/outputs/@example/exits/throws/${V3_EXITS}-2026-12-29T19-17-30-352Z.log`,
  `repo/.swamp/outputs/@example/stores-email/lookup/${V3_CANDIDATE}-2026-12-29T19-17-29-673Z.log`,
  `repo/.swamp/outputs/@privacy-probe/store/put/${V3_STORE}-2026-12-29T19-17-28-458Z.log`,
];
export const REAL_RUN_FILES_V3 = [...V3_RECORDS, ...V3_SEARCHED, V3_LOCK, ...V3_FENCES];
const RECORDS_V3 = {
  definitions: [
    { type: "@privacy-probe/store", name: "pp-store-abcdefgh", modelId: V3_STORE },
    { type: "@example/stores-email", name: "pp-candidate-abcdefgh", modelId: V3_CANDIDATE },
    { type: "@example/exits", name: "pp-candidate-exitsabc", modelId: V3_EXITS },
  ],
  runs: [
    { type: "@privacy-probe/store", modelId: V3_STORE, method: "put" },
    { type: "@example/stores-email", modelId: V3_CANDIDATE, method: "lookup" },
    ...["throws", "exits", "hangs"].map((method) => ({ type: "@example/exits", modelId: V3_EXITS, method })),
  ],
};

Deno.test("locations (round 3): the files swamp 20261229.183410.0 wrote, pinned: records and databases skipped, the rest searched", () => {
  assertEquals(REAL_RUN_FILES_V3.length, 71);
  const c: ClassifyContext = { ...ctx(), swampRecords: new Set(swampRecordPaths(REAL_RUN_FILES_V3, RECORDS_V3, "commits")) };
  const skipped = REAL_RUN_FILES_V3.filter((f) => "skip" in classify(f, "x", c));
  assertEquals(skipped.sort(), [...V3_RECORDS].sort());
  // The lock and the fence files are searched, without swamp's holder when they are exactly swamp's shape.
  assertEquals(swampHolderPaths(REAL_RUN_FILES_V3, RECORDS_V3, "commits").sort(), [V3_LOCK, ...V3_FENCES].sort());
  for (const f of [V3_LOCK, ...V3_FENCES]) assertEquals(classify(f, "x", c), { location: "file", path: f });
});

Deno.test("locations (round 3): databases only at swamp's exact names; a lock only for this run's instances, at the old or the new path", () => {
  const c: ClassifyContext = { ...ctx(), swampRecords: new Set(swampRecordPaths([], RECORDS_V3, "commits")) };
  for (const db of V3_DATABASES) assertEquals(classify(db, "x", c), { skip: "swamp's own record" }, db);
  for (const f of ["repo/.swamp/_read_model_v3/own.db", "repo/.swamp/commits/leak.db", "repo/.swamp/commits/commits.db-journal", "repo/.swamp/_read_model_v3/writers/x.db"]) {
    assertEquals(classify(f, "x", c), { location: "file", path: f }, f);
  }
  const other = "33333333-3333-4333-8333-333333333333";
  const files = [
    `repo/.swamp/data/@example/exits/${V3_EXITS}/.lock`,
    `repo/.swamp/commits/data/@example/exits/${V3_EXITS}/.lock`,
    `repo/.swamp/commits/data/@example/exits/${other}/.lock`,
    `repo/.swamp/commits/data/@example/exits/${V3_EXITS}/lock`,
    `repo/.swamp/commits/data/@example/exits/${V3_EXITS}/x/.lock`,
    "repo/.swamp/commits/_control/writer/fence-12",
    "repo/.swamp/commits/_control/writer/fence-000000000012.json",
    "repo/.swamp/commits/_control/other/fence-000000000012",
    "repo/.swamp/commits/_control/writer/fence-000000000012",
  ];
  assertEquals(swampHolderPaths(files, RECORDS_V3, "commits").sort(), [files[1], files[8]].sort());
  assertEquals(swampHolderPaths(files, RECORDS_V3, "files"), [files[0]]);
});

Deno.test("locations (round 4): only the box's own layout's records are skipped; the other layout's are searched", () => {
  const filesOnly = ["repo/.swamp/data/_catalog.db", "repo/.swamp/data/_catalog.db-shm", "repo/.swamp/data/_catalog.db-wal"];
  const commitsOnly = V3_DATABASES.filter((f) => f.includes("/_read_model_v3/") || f.includes("/commits/"));
  const shared = ["repo/.swamp/_extension_catalog.db", "repo/.swamp/run_tracker.db-wal"];
  assertEquals(commitsOnly.length, 12);
  for (const [layout, skipped, searched] of [["files", filesOnly, commitsOnly], ["commits", commitsOnly, filesOnly]] as const) {
    const c: ClassifyContext = { ...ctx(), swampRecords: new Set(swampRecordPaths([], RECORDS_V3, layout)) };
    for (const f of [...skipped, ...shared]) assertEquals(classify(f, "x", c), { skip: "swamp's own record" }, `${layout}: ${f}`);
    for (const f of searched) assertEquals(classify(f, "x", c), { location: "file", path: f }, `${layout}: ${f}`);
  }
  // The definitions, run records and summaries are at the same paths in both layouts.
  for (const layout of ["files", "commits"] as const) {
    assertEquals(swampRecordPaths(V3_RECORDS, RECORDS_V3, layout).filter((f) => !f.endsWith(".db") && !f.includes(".db-")).sort(), V3_RECORDS.filter((f) => !f.endsWith(".db") && !f.includes(".db-")).sort(), layout);
  }
  assertEquals(swampHolderPaths([...V3_FENCES, V3_LOCK], RECORDS_V3, "files"), []);
});

Deno.test("locations (round 4): the layout is the one repo init made, read from the record taken right after it", () => {
  assertEquals(layoutOf({ folders: new Set([".swamp", ".swamp/data", ".swamp/outputs"]) }), "files");
  assertEquals(layoutOf({ folders: new Set([".swamp", ".swamp/commits", ".swamp/commits/_blobs"]) }), "commits");
});

const USER = "qzvxacctmk";
const LOCK_SHAPE = {
  holder: `${USER}@privacy-probe`,
  hostname: "privacy-probe",
  pid: 9862,
  acquiredAt: "2026-12-29T19:15:07.490Z",
  ttlMs: 30000,
  nonce: "9c4fdc23-bfbe-49eb-835f-6475cdc8ea9a",
  process: { host: "privacy-probe", bootId: "boot-session:E4F6A9A0-BB48-4FB0-8874-2B25BB6104F1", startTime: "darwin-us:1798571707073208" },
};
const FENCE = "repo/.swamp/commits/_control/writer/fence-000000000012";
const LOCK = `repo/.swamp/commits/data/@example/exits/${V3_EXITS}/.lock`;

Deno.test("withoutSwampHolder (round 3): swamp's exact lock and fence shapes lose only the holder; anything else keeps the whole file", () => {
  // The lock as swamp writes it: pretty, holder $USER@hostname.
  const lock = withoutSwampHolder(JSON.stringify(LOCK_SHAPE, null, 2), LOCK, USER);
  assert(lock !== null);
  assert(!lock.includes(USER), lock);
  assert(lock.includes("9c4fdc23-bfbe-49eb-835f-6475cdc8ea9a"));
  // The fence file as swamp writes it: compact, with its number.
  const fence = { holder: `${USER}@privacy-probe`, hostname: "privacy-probe", pid: 9862, process: LOCK_SHAPE.process, fence: 12, nonce: LOCK_SHAPE.nonce, ttlMs: 30000, acquiredAt: LOCK_SHAPE.acquiredAt };
  const f = withoutSwampHolder(JSON.stringify(fence), FENCE, USER);
  assert(f !== null && !f.includes(USER), String(f));
  // The rest is still searched: a marker in another field stays.
  const hidden = withoutSwampHolder(JSON.stringify({ ...LOCK_SHAPE, process: { ...LOCK_SHAPE.process, bootId: `boot:${USER}` } }), LOCK, USER);
  assert(hidden !== null && hidden.includes(USER));
  // Not swamp's shape: the whole file is searched.
  for (const bad of [
    { ...LOCK_SHAPE, note: USER },
    { ...LOCK_SHAPE, holder: `${USER}@elsewhere` },
    { ...LOCK_SHAPE, holder: `someone@privacy-probe` },
    { ...LOCK_SHAPE, pid: "9862" },
    { ...LOCK_SHAPE, process: { ...LOCK_SHAPE.process, extra: 1 } },
    { ...LOCK_SHAPE, process: { ...LOCK_SHAPE.process, host: "other" } },
    { ...LOCK_SHAPE, fence: 12 },
  ]) {
    assertEquals(withoutSwampHolder(JSON.stringify(bad), LOCK, USER), null, JSON.stringify(bad));
  }
  assertEquals(withoutSwampHolder(JSON.stringify(LOCK_SHAPE), FENCE, USER), null, "a fence file needs its number");
  assertEquals(withoutSwampHolder(JSON.stringify({ ...fence, fence: 13 }), FENCE, USER), null, "its number must match its name");
  assertEquals(withoutSwampHolder(`${JSON.stringify(LOCK_SHAPE)}\n${USER}`, LOCK, USER), null, "text after the JSON");
  assertEquals(withoutSwampHolder(JSON.stringify(LOCK_SHAPE), LOCK, undefined), null, "no planted user");
  assertEquals(withoutSwampHolder("[]", LOCK, USER), null);
});

Deno.test("locations: JSON strings of a value nested 100,000 deep, without running out of stack (round 4)", () => {
  const depth = 100_000;
  const arrays = JSON.parse("[".repeat(depth) + '"x"' + "]".repeat(depth));
  const deepArray = [...jsonStrings(arrays)];
  assertEquals(deepArray.length, 1);
  assertEquals(deepArray[0].text, "x");
  assertEquals(deepArray[0].field, "[0]".repeat(depth));
  const objects = JSON.parse('{"a":'.repeat(depth) + '"y"' + "}".repeat(depth));
  let keys = 0;
  let last: { field: string; text: string; key: boolean } | undefined;
  for (const s of jsonStrings(objects)) {
    if (s.key) keys++;
    last = s;
  }
  assertEquals(keys, depth);
  assertEquals(last?.text, "y");
  assertEquals(last?.field.length, 2 * depth - 1);
});

Deno.test("locations: JSON strings keep their depth-first order with siblings at every level (round 4)", () => {
  const seen = [...jsonStrings([["a", { b: ["c", "d"] }], "e", { f: { g: "h" }, i: "j" }])].map((s) => `${s.field}=${s.text}`);
  assertEquals(seen, ["[0][0]=a", "[0][1].b=b", "[0][1].b[0]=c", "[0][1].b[1]=d", "[1]=e", "[2].f=f", "[2].f.g=g", "[2].f.g=h", "[2].i=i", "[2].i=j"]);
});
