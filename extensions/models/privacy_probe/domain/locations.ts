/**
 * Classifying each file in a box after a run (plan step 10): a planted input,
 * one of the base's own files, swamp's own record of what it was given (AC7),
 * a stored result, a log, a report, or any other file. Paths are relative to
 * the box: `repo/`, `home/`, `deno/`, `inputs/`, `tools/`.
 *
 * Which files swamp writes as its own records, and their exact paths, can only
 * be learned from a real run with the sandbox key. The templates below are
 * read from swamp's files datastore (format 2) on this machine and are
 * confirmed, or corrected, by the AC7 container test. Until then
 * `SWAMP_RECORD_PATHS_CONFIRMED` is false.
 *
 * @module
 */

/** Whether a real run with the key has confirmed the record paths below. */
export const SWAMP_RECORD_PATHS_CONFIRMED = false;

/** swamp's database files, at the exact paths swamp uses: no `*.db*` glob (P5). */
export const SWAMP_DATABASES = [
  "repo/.swamp/data/_catalog.db",
  "repo/.swamp/data/_catalog.db-shm",
  "repo/.swamp/data/_catalog.db-wal",
  "repo/.swamp/_extension_catalog.db",
  "repo/.swamp/_extension_catalog.db-shm",
  "repo/.swamp/_extension_catalog.db-wal",
];

/** One model instance this run created, from swamp's JSON output. */
export interface DefinitionRecord {
  type: string;
  id: string;
  name: string;
}

/** One method run this run made, from swamp's JSON output. */
export interface RunRecord {
  type: string;
  id: string;
  method: string;
  runId: string;
}

/**
 * The exact paths of swamp's own records for this run's instances and method
 * runs: model definitions, evaluated definitions, run records and swamp's
 * method-summary reports, then swamp's databases. Anything else in those
 * folders is searched.
 */
export function swampRecordPaths(r: {
  definitions: DefinitionRecord[];
  runs: RunRecord[];
}): string[] {
  const out: string[] = [...SWAMP_DATABASES];
  for (const d of r.definitions) {
    out.push(`repo/models/${d.type}/${d.id}.yaml`);
    out.push(`repo/.swamp/definitions-evaluated/${d.type}/${d.id}.yaml`);
  }
  for (const run of r.runs) {
    out.push(`repo/.swamp/outputs/${run.type}/${run.method}/${run.runId}.yaml`);
    out.push(
      `repo/.swamp/reports/@swamp/method-summary/${run.runId}.json`,
      `repo/.swamp/reports/@swamp/method-summary/${run.runId}.md`,
    );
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
  if (stored) return { location: "stored result", dataName: stored[1] };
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
