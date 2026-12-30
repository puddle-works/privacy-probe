/**
 * Classifying each file in a box after a run (plan step 10): a planted input,
 * one of the base's own files, swamp's own record of what it was given (AC7),
 * a stored result, a log, a report, or any other file. Paths are relative to
 * the box: `repo/`, `home/`, `deno/`, `inputs/`, `tools/`.
 *
 * Which files swamp writes as its own records, and their paths, were seen on
 * the host: a real swamp in a fresh repo, running the stored-data helper and a
 * made-up fixture's create and method runs (pinned in locations_test.ts), in
 * two layouts: the files datastore (20261229.170131.0), which the probe's
 * `repo init --format 2` gives on 20261229.185822.0, and the commits datastore
 * (`_read_model_v3/`, `commits/`; 20261229.183410.0), which swamp's default
 * format 3 gives. The box's image follows the host's swamp, so both are
 * known, but only the layout init made in the box (`layoutOf`) is skipped; the
 * other layout's paths are searched like any file (ADR 0004). Inside the container the same swamp
 * release writes the same repo; a run with the sandbox key confirms that (AC7
 * container test).
 *
 * @module
 */

/** Whether a real swamp run has confirmed the record paths below (on the host; the container run needs the key). */
export const SWAMP_RECORD_PATHS_CONFIRMED = true;

/**
 * The datastore layout of a box's repo: `files` (what the probe's
 * `repo init --format 2` gives) or `commits` (swamp's format 3). Only the
 * records of the box's own layout are skipped.
 */
export type Layout = "files" | "commits";

/**
 * The layout `swamp repo init` made, from the record of `repo/` taken right
 * after step 4a, before any file of the candidate is written: `commits` when
 * init made `.swamp/commits/`, else `files`.
 */
export function layoutOf(init: { folders: Set<string> }): Layout {
  return init.folders.has(".swamp/commits") ? "commits" : "files";
}

const withJournals = (db: string) => [db, `${db}-shm`, `${db}-wal`];

/** swamp's database files in each layout, at the exact paths swamp uses: no `*.db*` glob (P5). */
export const SWAMP_DATABASES: Record<Layout, string[]> = {
  files: [
    "repo/.swamp/data/_catalog.db",
    "repo/.swamp/_extension_catalog.db",
    "repo/.swamp/run_tracker.db",
  ].flatMap(withJournals),
  // The commits datastore (seen on 20261229.183410.0 and 20261229.185822.0).
  commits: [
    "repo/.swamp/_extension_catalog.db",
    "repo/.swamp/run_tracker.db",
    "repo/.swamp/_read_model_v3/_catalog_v3.db",
    "repo/.swamp/_read_model_v3/_read_model_v3.db",
    "repo/.swamp/commits/commits.db",
    "repo/.swamp/commits/commits-outbox.db",
  ].flatMap(withJournals),
};

/** One model instance this run created: its type, the name the probe gave it and swamp's model ID. */
export interface DefinitionRecord {
  type: string;
  name: string;
  modelId: string;
}

/** One method run this run made, on an instance of `modelId`. */
export interface RunRecord {
  type: string;
  modelId: string;
  method: string;
}

const SUMMARIES = [
  "report-swamp-method-summary",
  "report-swamp-method-summary-json",
];
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.yaml$/;

/**
 * Of the files in a box, those that are swamp's own records for this run's
 * instances and method runs, as swamp names them: each definition by the
 * instance's name (`models/TYPE/NAME.yaml`, the evaluated copy, the
 * auto-created one), each run record as `MODELID-TIMESTAMP.yaml` in its
 * method's folder, swamp's method summaries in the instance's data folder,
 * and swamp's databases. Anything else in those folders is searched, the
 * run's `.log` too.
 */
export function swampRecordPaths(
  files: Iterable<string>,
  r: { definitions: DefinitionRecord[]; runs: RunRecord[] },
  layout: Layout,
): string[] {
  const databases = SWAMP_DATABASES[layout];
  const exact = new Set<string>(databases);
  for (const d of r.definitions) {
    exact.add(`repo/models/${d.type}/${d.name}.yaml`);
    exact.add(`repo/.swamp/definitions-evaluated/${d.type}/${d.name}.yaml`);
    exact.add(`repo/.swamp/auto-definitions/${d.type}/${d.name}.yaml`);
  }
  const out: string[] = [...databases];
  for (const f of files) {
    if (exact.has(f)) {
      if (!out.includes(f)) out.push(f);
      continue;
    }
    for (const run of r.runs) {
      const folder =
        `repo/.swamp/outputs/${run.type}/${run.method}/${run.modelId}-`;
      if (f.startsWith(folder) && STAMP.test(f.slice(folder.length))) {
        out.push(f);
        break;
      }
    }
    for (const d of r.definitions) {
      const data = `repo/.swamp/data/${d.type}/${d.modelId}/`;
      if (!f.startsWith(data)) continue;
      const rest = f.slice(data.length).split("/");
      if (
        SUMMARIES.includes(rest[0]) &&
        ((rest.length === 2 && rest[1] === "latest") ||
          (rest.length === 3 && /^\d+$/.test(rest[1]) &&
            (rest[2] === "raw" || rest[2] === "metadata.yaml")))
      ) {
        out.push(f);
        break;
      }
    }
  }
  return out;
}

const FENCE = /^repo\/\.swamp\/commits\/_control\/writer\/fence-(\d{12})$/;

/**
 * Of the files in a box, swamp's own lock and fence records, which hold
 * `$USER@hostname` (a planted value) as their holder: each of this run's
 * instances' lock at its exact path in the box's layout
 * (`.swamp/data/TYPE/MODELID/.lock` in the files layout,
 * `.swamp/commits/data/TYPE/MODELID/.lock` in the commits layout), which a
 * stopped run or `Deno.exit` leaves behind, and, in the commits layout only,
 * the writer's `fence-NNNNNNNNNNNN` files, which every run leaves. They are searched
 * without the holder only when their content is exactly swamp's shape
 * (withoutSwampHolder).
 */
export function swampHolderPaths(
  files: Iterable<string>,
  r: { definitions: DefinitionRecord[] },
  layout: Layout,
): string[] {
  const locks = new Set<string>();
  for (const d of r.definitions) {
    if (!d.modelId) continue;
    locks.add(
      layout === "files"
        ? `repo/.swamp/data/${d.type}/${d.modelId}/.lock`
        : `repo/.swamp/commits/data/${d.type}/${d.modelId}/.lock`,
    );
  }
  const out: string[] = [];
  for (const f of files) {
    if (locks.has(f) || (layout === "commits" && FENCE.test(f))) out.push(f);
  }
  return out;
}

const LOCK_KEYS = [
  "acquiredAt",
  "holder",
  "hostname",
  "nonce",
  "pid",
  "process",
  "ttlMs",
];
const FENCE_KEYS = [...LOCK_KEYS, "fence"].sort();
const PROCESS_KEYS = ["bootId", "host", "startTime"];

function keysAre(o: Record<string, unknown>, keys: string[]): boolean {
  const k = Object.keys(o).sort();
  return k.length === keys.length && k.every((x, i) => x === keys[i]);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

const isCount = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;

/**
 * A lock or fence file's text without swamp's holder, when it is exactly
 * swamp's shape (seen on the host, swamp 20261229.183410.0): one JSON object
 * with only swamp's keys and types, `holder` equal to the planted `$USER`, an
 * `@` and the record's own `hostname`, `process.host` the same host, and for a
 * fence file its `fence` number equal to the number in its name. The rest is
 * returned to be searched. Anything else returns null: the whole file is
 * searched.
 */
export function withoutSwampHolder(
  text: string,
  rel: string,
  user: string | undefined,
): string | null {
  if (!user) return null;
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(o)) return null;
  const fence = FENCE.exec(rel);
  if (fence) {
    if (!keysAre(o, FENCE_KEYS) || o.fence !== Number(fence[1])) return null;
  } else if (!keysAre(o, LOCK_KEYS)) return null;
  const pr = o.process;
  if (
    typeof o.hostname !== "string" || typeof o.acquiredAt !== "string" ||
    typeof o.nonce !== "string" || !isCount(o.pid) || !isCount(o.ttlMs) ||
    !isRecord(pr) || !keysAre(pr, PROCESS_KEYS) ||
    pr.host !== o.hostname || typeof pr.bootId !== "string" ||
    typeof pr.startTime !== "string" ||
    o.holder !== `${user}@${o.hostname}`
  ) return null;
  const { holder: _holder, ...rest } = o;
  return JSON.stringify(rest);
}

/** A file of the base, as the base record has it. */
export interface BaseEntry {
  type: "file" | "dir" | "symlink";
  sha256?: string;
  target?: string;
}

/** What classification needs. */
export interface ClassifyContext {
  /** Each planted file's path and hash, recorded before the box's first container. */
  planted: Map<string, string>;
  /** The base's record from step 5. */
  base: Map<string, BaseEntry>;
  /** This run's swamp record paths. */
  swampRecords: Set<string>;
}

/** Where a file's findings are reported, or why it is not searched. */
export type Classified =
  | { skip: "planted input" | "base file" | "swamp's own record" }
  | { location: "stored result"; dataName: string }
  | { location: "log" }
  | { location: "report"; dataName: string }
  | { location: "file"; path: string };

const STORED = /^repo\/\.swamp\/data\/.+\/[^/]+\/([^/]+)\/\d+\/raw$/;
const LOG = /^repo\/\.swamp\/outputs\/.+\.log$/;
const REPORT = /^repo\/\.swamp\/reports\/(?:@[^/]+\/)?([^/]+)\/[^/]+$/;

/** Classifies one regular file in the box by its path and hash. */
export function classify(
  rel: string,
  sha256: string,
  ctx: ClassifyContext,
): Classified {
  const planted = ctx.planted.get(rel);
  if (planted !== undefined) {
    return planted === sha256
      ? { skip: "planted input" }
      : { location: "file", path: rel };
  }
  if (rel.startsWith("inputs/")) return { location: "file", path: rel };
  const base = ctx.base.get(rel);
  if (base?.type === "file" && base.sha256 === sha256) {
    return { skip: "base file" };
  }
  if (ctx.swampRecords.has(rel)) return { skip: "swamp's own record" };
  const stored = STORED.exec(rel);
  if (stored) {
    return stored[1].startsWith("report-")
      ? { location: "report", dataName: stored[1] }
      : { location: "stored result", dataName: stored[1] };
  }
  if (LOG.test(rel)) return { location: "log" };
  const report = REPORT.exec(rel);
  if (report) return { location: "report", dataName: report[1] };
  return { location: "file", path: rel };
}

/** One string in a JSON value: a key or a string value, with its field path. */
export interface JsonString {
  /** Built when read: at every one of 40,000 nested levels, the paths together are gigabytes. */
  readonly field: string;
  text: string;
  key: boolean;
}

/** One step of a field path, linked to the steps above it, so an open level holds only its own. */
interface Step {
  up: Step | null;
  text: string;
}

function fieldPath(step: Step | null): string {
  const parts: string[] = [];
  for (let s = step; s; s = s.up) parts.push(s.text);
  return parts.reverse().join("");
}

function jsonString(step: Step | null, text: string, key: boolean): JsonString {
  return {
    get field() {
      return fieldPath(step);
    },
    text,
    key,
  };
}

/**
 * Every key and string value in a JSON value, depth first, with field paths.
 * Walked with an explicit stack of open arrays and objects, never by
 * recursion, so a value the candidate nested 100,000 deep can't run the probe
 * out of stack; memory grows with the depth, not the width.
 */
export function* jsonStrings(value: unknown): Generator<JsonString> {
  // Each open array or object, with the last step of its field path and the next child to visit.
  const open: Array<
    {
      path: Step | null;
      children: Array<[string, unknown]> | unknown[];
      keyed: boolean;
      next: number;
    }
  > = [];
  let pending: { value: unknown; path: Step | null } | null = {
    value,
    path: null,
  };
  while (pending || open.length) {
    if (pending) {
      const { value: v, path: at } = pending;
      pending = null;
      if (typeof v === "string") {
        yield jsonString(at, v, false);
      } else if (Array.isArray(v)) {
        open.push({ path: at, children: v, keyed: false, next: 0 });
      } else if (v && typeof v === "object") {
        open.push({
          path: at,
          children: Object.entries(v),
          keyed: true,
          next: 0,
        });
      }
      continue;
    }
    const top = open[open.length - 1];
    if (top.next >= top.children.length) {
      open.pop();
      continue;
    }
    const i = top.next++;
    if (top.keyed) {
      const [k, child] = top.children[i] as [string, unknown];
      const field = { up: top.path, text: top.path ? `.${k}` : k };
      yield jsonString(field, k, true);
      pending = { value: child, path: field };
    } else {
      pending = {
        value: top.children[i],
        path: { up: top.path, text: `[${i}]` },
      };
    }
  }
}
