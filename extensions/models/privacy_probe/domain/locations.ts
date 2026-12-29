/**
 * Classifying each file in a box after a run (plan step 10): a planted input,
 * one of the base's own files, swamp's own record of what it was given (AC7),
 * a stored result, a log, a report, or any other file. Paths are relative to
 * the box: `repo/`, `home/`, `deno/`, `inputs/`, `tools/`.
 *
 * Which files swamp writes as its own records, and their paths, were seen on
 * the host: a real swamp (20261229.170131.0, files datastore) in a fresh repo,
 * running the stored-data helper and a made-up fixture's create and method run
 * (pinned in locations_test.ts). Inside the container the same swamp release
 * writes the same repo; a run with the sandbox key confirms that (AC7
 * container test).
 *
 * @module
 */

/** Whether a real swamp run has confirmed the record paths below (on the host; the container run needs the key). */
export const SWAMP_RECORD_PATHS_CONFIRMED = true;

/** swamp's database files, at the exact paths swamp uses: no `*.db*` glob (P5). */
export const SWAMP_DATABASES = [
  "repo/.swamp/data/_catalog.db",
  "repo/.swamp/data/_catalog.db-shm",
  "repo/.swamp/data/_catalog.db-wal",
  "repo/.swamp/_extension_catalog.db",
  "repo/.swamp/_extension_catalog.db-shm",
  "repo/.swamp/_extension_catalog.db-wal",
  "repo/.swamp/run_tracker.db",
  "repo/.swamp/run_tracker.db-shm",
  "repo/.swamp/run_tracker.db-wal",
];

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
): string[] {
  const exact = new Set<string>(SWAMP_DATABASES);
  for (const d of r.definitions) {
    exact.add(`repo/models/${d.type}/${d.name}.yaml`);
    exact.add(`repo/.swamp/definitions-evaluated/${d.type}/${d.name}.yaml`);
    exact.add(`repo/.swamp/auto-definitions/${d.type}/${d.name}.yaml`);
  }
  const out: string[] = [...SWAMP_DATABASES];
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
  field: string;
  text: string;
  key: boolean;
}

/** Every key and string value in a JSON value, depth first, with field paths. */
export function* jsonStrings(value: unknown, path = ""): Generator<JsonString> {
  if (typeof value === "string") {
    yield { field: path, text: value, key: false };
  } else if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      yield* jsonStrings(value[i], `${path}[${i}]`);
    }
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      const field = path ? `${path}.${k}` : k;
      yield { field, text: k, key: true };
      yield* jsonStrings(v, field);
    }
  }
}
