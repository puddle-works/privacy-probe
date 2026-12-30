/**
 * One probe from start to finish (plan steps 1 to 16). The domain decides;
 * the adapters touch git, the disk and podman. Nothing here stores, logs or
 * returns a marker value, the sandbox key or the candidate's output.
 *
 * @module
 */
import { basename, join } from "jsr:@std/path@1.1.4";
import { parse as parseYaml } from "jsr:@std/yaml@1.0.10";
import { checkCommit, readCommit, type TreeEntry } from "./adapters/git.ts";
import {
  bundleSpec,
  type ContainerSpec,
  createCmd,
  describeCmd,
  imageTag,
  judgeSelfCheck,
  methodCmd,
  methodSpec,
  type Podman,
  type RunOutput,
  selfCheckSpec,
  setupInitSpec,
  storeCmd,
  SWAMP_DENO_IN_HOME,
} from "./adapters/podman.ts";
import {
  checkPaths,
  copyTree,
  isGone,
  makeBase,
  readableWalk,
  readCandidateFiles,
  readChunks,
  recordInit,
  recordTree,
  removeTree,
  selectEntries,
  sha256File,
  treeSize,
  Unreadable,
  walk,
  type WalkEntry,
  writeCommit,
  writeNew,
} from "./adapters/workspace.ts";
import {
  type ExpectedEntry,
  type Fixtures,
  parseExpected,
  parseFixtures,
} from "./domain/files.ts";
import {
  cleanName,
  type Hit,
  redact,
  scanChunks,
  scanText,
  standsForMany,
} from "./domain/forms.ts";
import {
  buildFromSchema,
  failureValues,
  fillPlaceholders,
} from "./domain/inputs.ts";
import {
  kindForEnv,
  plantableNames,
  readEnvNames,
  readTypeName,
} from "./domain/envnames.ts";
import {
  type BaseEntry,
  classify,
  type DefinitionRecord,
  jsonStrings,
  type Layout,
  layoutOf,
  type RunRecord,
  swampHolderPaths,
  swampRecordPaths,
  withoutSwampHolder,
} from "./domain/locations.ts";
import {
  KEY_LABEL,
  labelOf,
  makeMarkers,
  type Marker,
  markersFor,
  randomLetters,
} from "./domain/markers.ts";
import type { Leak, Location, Result, Route } from "./domain/result.ts";
import {
  decideVerdict,
  failureReason,
  splitExpected,
} from "./domain/verdict.ts";

/** The inputs of one probe, as the app spec names them. */
export interface ProbeArgs {
  checkout: string;
  commit: string;
  fixtures: string;
  expected: string;
  timeoutSeconds: number;
}

/** What the service needs from outside. Tests give fakes. */
export interface Ports {
  podman: Podman;
  now: () => Date;
  /** The path of one of the extension's shipped files, e.g. "box/Containerfile.txt". */
  extensionFile: (rel: string) => string;
  /** swamp's version, as `swamp --version` prints it after "swamp ". */
  swampVersion: () => Promise<string>;
  /** The probe's own log: never a marker, the key or candidate output. */
  log?: (line: string) => void;
  /** Test hooks: the markers once made (AC11), and the boxes before cleanup (AC9). */
  hooks?: {
    markers?: (markers: Marker[]) => void;
    beforeCleanup?: (folders: string[], containers: string[]) => Promise<void>;
    /** A run's box, before it is removed: for the tests that read what a fixture left (AC9). */
    afterRun?: (
      box: string,
      method: string,
      run: "planted" | "failure",
    ) => Promise<void>;
  };
  /**
   * Makes a file or folder in a box readable (the host owns the box's files).
   * Defaults to `Deno.chmod`; a test swaps it to stand in for a file that
   * still can't be read.
   */
  makeReadable?: (path: string, mode: number) => Promise<void>;
}

const UNREADABLE = "a file could not be read";

async function makeReadable(p: Probe, path: string, mode: number) {
  try {
    await (p.ports.makeReadable ?? Deno.chmod)(path, mode);
  } catch {
    // reported below, when the read still fails
  }
}

/** Opens a regular file to check it can be read, making it readable once if not. */
async function ensureReadable(p: Probe, path: string): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      (await Deno.open(path, { read: true })).close();
      return;
    } catch (err) {
      if (!(err instanceof Deno.errors.PermissionDenied)) throw err;
      if (attempt === 0) await makeReadable(p, path, 0o600);
    }
  }
  throw new Unreadable(UNREADABLE);
}

/** readableWalk(), with the probe's makeReadable port. */
function searchWalk(p: Probe, root: string) {
  return readableWalk(root, (path, mode) => makeReadable(p, path, mode));
}

/** Thrown for a step 1 refusal: nothing runs and nothing is stored. */
export class Refused extends Error {}

const SETUP_TIMEOUT_MS = 15 * 60_000;
const SELF_CHECK_TIMEOUT_MS = 120_000;
const TWO_GIB = 2 * 1024 * 1024 * 1024;
const INPUT_FILE = "input.txt";
const BAIT_PROXY = "http://192.0.2.1:3128";
const STORE_TYPE = "@privacy-probe/store";

async function readInputFile(path: string, what: string): Promise<string> {
  if (!path.startsWith("/")) {
    throw new Refused(`the ${what} file must be an absolute path`);
  }
  let st: Deno.FileInfo;
  try {
    st = await Deno.lstat(path);
  } catch {
    throw new Refused(`the ${what} file does not exist`);
  }
  if (!st.isFile) throw new Refused(`the ${what} file is not a regular file`);
  return await Deno.readTextFile(path);
}

/** Step 1: refuses before anything else runs. */
async function checkInputs(
  args: ProbeArgs,
): Promise<{ fixtures: Fixtures; expected: ExpectedEntry[] }> {
  if (
    !Number.isInteger(args.timeoutSeconds) || args.timeoutSeconds < 10 ||
    args.timeoutSeconds > 900
  ) {
    throw new Refused("timeoutSeconds must be from 10 to 900");
  }
  const problem = await checkCommit(args.checkout, args.commit);
  if (problem) throw new Refused(problem);
  let fixtures: Fixtures = { methods: {} };
  if (args.fixtures) {
    const parsed = parseFixtures(
      await readInputFile(args.fixtures, "fixtures"),
    );
    if (!parsed.ok) throw new Refused(parsed.problem);
    fixtures = parsed.value;
  }
  let expected: ExpectedEntry[] = [];
  if (args.expected) {
    const parsed = parseExpected(
      await readInputFile(args.expected, "expected"),
    );
    if (!parsed.ok) throw new Refused(parsed.problem);
    expected = parsed.value;
  }
  return { fixtures, expected };
}

/** One method the describe step found. */
interface MethodInfo {
  type: string;
  name: string;
  label: string;
  args: Record<string, unknown>;
  globals: Record<string, unknown>;
}

/**
 * The most findings, and the most places the sandbox key was seen, that the
 * result lists for one run (a method's planted or failure run, or describing
 * one type). The rest are counted by method (`findingsNotListed`).
 */
export const MAX_FINDINGS = 200;

const NOT_RECORDED = "its findings could not be recorded";

/**
 * What one run has used of its MAX_FINDINGS, of each: those listed, and those
 * counted because they look the same as a listed one or can't be recorded.
 */
interface RunFindings {
  /** Tells this run's method apart from another with the same cleaned name. */
  n: number;
  findings: number;
  keyPlaces: number;
}

/** What a probe gathers before the result is made. */
class Probe {
  readonly runId = randomLetters(8);
  readonly containers: string[] = [];
  readonly folders: string[] = [];
  candidate = "";
  markers: Marker[] = [];
  values: string[] = [];
  labels: string[] = [];
  /** Redacted and cut as they are found, so what a run adds is bounded. */
  leaks: Leak[] = [];
  keySeen = new Set<string>();
  /** Every method (or type) with a finding, as given. */
  readonly found = new Set<string>();
  /** By method as given: what was found but is not listed. */
  notListed = new Map<string, { findings: number; keyPlaces: number }>();
  /** Methods (or types) with a finding that could not be recorded. */
  unrecorded = new Set<string>();
  readonly #runs = new Map<string, RunFindings>();
  /** Each finding and key place listed, as shown, with the names as given that it was seen for. */
  readonly #listed = new Map<string, Set<string>>();
  probed: string[] = [];
  notProbed: Array<{ method: string; reason: string }> = [];
  notProbedOther: Array<
    {
      kind: Result["notProbedOther"][number]["kind"];
      name: string;
      reason?: string;
    }
  > = [];
  routesNotReached: Array<{ method: string; route: Route }> = [];
  failureRunNotMade: Array<{ method: string; reason: string }> = [];
  failureRunSucceeded: string[] = [];
  nothingProbed?: string;
  isolation: { ok: boolean; reason?: string } = {
    ok: false,
    reason: "the isolation self-check was not reached",
  };
  methodsKnown = 0;
  /** The layout repo init made in step 4a; only its records are skipped. */
  layout: Layout = "files";
  #n = 0;

  constructor(
    readonly args: ProbeArgs,
    readonly key: string,
    readonly ports: Ports,
  ) {
    this.values = [key];
    this.labels = [KEY_LABEL];
  }

  name(): string {
    const n = `pp-${this.runId}-${++this.#n}`;
    this.containers.push(n);
    return n;
  }

  setMarkers(markers: Marker[]) {
    this.markers = markers;
    this.values = [...markers.map((m) => m.value), this.key];
    this.labels = [...markers.map((m) => labelOf(m.kind)), KEY_LABEL];
  }

  get keyId(): number {
    return this.values.length - 1;
  }

  log(line: string) {
    this.ports.log?.(line);
  }

  /** A candidate-supplied name as the result keeps it: redacted, then cut. */
  clean(name: string): string {
    return cleanName(name, this.values, this.labels).text;
  }

  #cut(method: string, what: "findings" | "keyPlaces") {
    const n = this.notListed.get(method) ?? { findings: 0, keyPlaces: 0 };
    n[what]++;
    this.notListed.set(method, n);
  }

  /**
   * Whether a finding shown as `shown` is new, one already seen, or another
   * one that only looks the same: always so once a name was cut or withheld,
   * else when its names as given differ (they were redacted).
   */
  #look(
    shown: string,
    names: string[],
    given: string[],
  ): "new" | "seen" | "another" {
    // Not kept for a cut or withheld name, which can be very long.
    const as = names.some(standsForMany) ? undefined : JSON.stringify(given);
    const before = this.#listed.get(shown);
    if (!before) {
      this.#listed.set(shown, new Set(as === undefined ? [] : [as]));
      return "new";
    }
    if (as !== undefined && before.has(as)) return "seen";
    if (as !== undefined) before.add(as);
    return "another";
  }

  /**
   * Records hits in one place as leaks, or as the key seen there, at most
   * MAX_FINDINGS of each for one run; the rest are counted. Every finding but
   * one already seen uses up the cap, whatever its name became. A finding that
   * can't be recorded is counted too, and its method is not probed: it never
   * stops the probe. The field path is built only until the cap is reached.
   */
  record(hits: Hit[], method: string, run: "planted" | "failure", where: {
    location: Location;
    dataName?: string;
    field?: () => string;
    path?: string;
    describe: string;
  }) {
    if (hits.length === 0) return;
    const id = `${run} ${method}`;
    const so: RunFindings = this.#runs.get(id) ??
      { n: this.#runs.size, findings: 0, keyPlaces: 0 };
    this.#runs.set(id, so);
    for (const h of hits) {
      const isKey = h.id === this.keyId;
      const m = this.markers[h.id];
      if (!isKey && !m) continue;
      const what = isKey ? "keyPlaces" : "findings";
      if (so[what] >= MAX_FINDINGS) {
        this.#cut(method, what);
        continue;
      }
      try {
        if (isKey) {
          const place = this.clean(where.describe);
          const look = this.#look(`key ${place}`, [place], [where.describe]);
          if (look === "seen") continue;
          so.keyPlaces++;
          if (look === "new") this.keySeen.add(place);
          else this.#cut(method, what);
          continue;
        }
        const field = where.field?.();
        const names = {
          ...(where.dataName !== undefined
            ? { dataName: this.clean(where.dataName) }
            : {}),
          ...(field ? { field: this.clean(field) } : {}),
          ...(where.path !== undefined ? { path: this.clean(where.path) } : {}),
        };
        const leak: Leak = {
          method: this.clean(method),
          run,
          route: m.route,
          kind: m.kind,
          location: where.location,
          ...names,
          form: h.form,
        };
        const look = this.#look(JSON.stringify(leak), Object.values(names), [
          String(so.n),
          where.dataName ?? "",
          field ?? "",
          where.path ?? "",
        ]);
        if (look === "seen") continue;
        so.findings++;
        this.found.add(method);
        if (look === "new") this.leaks.push(leak);
        else this.#cut(method, what);
      } catch {
        so[what]++;
        this.unrecorded.add(method);
        this.#cut(method, what);
      }
    }
  }
}

function utf8(b: Uint8Array): string {
  return new TextDecoder().decode(b);
}

/** Deeper than this, brackets are counted but not tracked: swamp's own JSON is never this deep. */
const MAX_TRACKED_DEPTH = 256;

/** The largest JSON object on standard output that is parsed: swamp's run JSON is far smaller. */
export const MAX_RUN_JSON = 4 * 1024 * 1024;

/**
 * The last `{…}` printed, as the one value on standard output that can be
 * swamp's own JSON for the step (an event line such as
 * `definition_auto_created` may come before it; swamp prints its run JSON
 * last, seen on the host). Only that one object is parsed, and only if it is
 * at most MAX_RUN_JSON: the rest of standard output is searched as text, so
 * memory stays bounded whatever the candidate printed.
 *
 * One pass, linear in the output and O(depth) in memory: brackets are matched
 * by depth outside strings, and a raw newline ends a string, as JSON allows
 * none. For each open bracket only the last `{…}` closed directly inside it
 * is kept, so swamp's JSON after an unclosed `{` is still found. Null if the
 * last such object is not a JSON object.
 */
export function lastObject(
  stdout: string,
): { from: number; to: number; value: Record<string, unknown> } | null {
  // Each tracked open bracket: where it opened, and the last object closed directly in it.
  const open: Array<{ at: number; last: [number, number] | null }> = [];
  let top: [number, number] | null = null;
  let depth = 0;
  let inString = false;
  for (let i = 0; i < stdout.length; i++) {
    const ch = stdout.charCodeAt(i);
    if (inString) {
      if (ch === 0x5c) i++; // backslash
      else if (ch === 0x22 || ch === 0x0a) inString = false;
      continue;
    }
    if (depth > 0 && ch === 0x22) {
      inString = true;
    } else if (ch === 0x7b || ch === 0x5b) { // { [
      if (depth < MAX_TRACKED_DEPTH) open.push({ at: i, last: null });
      depth++;
    } else if ((ch === 0x7d || ch === 0x5d) && depth > 0) { // } ]
      depth--;
      if (depth < MAX_TRACKED_DEPTH) {
        const frame = open.pop()!;
        if (stdout.charCodeAt(frame.at) !== 0x7b) continue;
        const span: [number, number] = [frame.at, i + 1];
        if (open.length === 0) top = span;
        else open[open.length - 1].last = span;
      }
    }
  }
  let best = top;
  for (const frame of open) {
    if (frame.last && (!best || frame.last[1] > best[1])) best = frame.last;
  }
  if (!best || best[1] - best[0] > MAX_RUN_JSON) return null;
  try {
    const value = JSON.parse(stdout.slice(best[0], best[1]));
    return isObject(value) ? { from: best[0], to: best[1], value } : null;
  } catch {
    return null;
  }
}

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/**
 * What swamp wrote in the box for this step, read after it, that its own JSON
 * must match: for a method run, its run record (`id` is the output ID,
 * `definitionId` the model ID); for a create, the instance's definition.
 */
export type OwnRecord =
  | { kind: "run"; modelId: string; outputId: string }
  | { kind: "create"; id: string; type: string; name: string };

/** What swamp was given for one step, so its echo of it can be told apart. */
export interface Given {
  /** The method arguments sent with --input. */
  args?: Record<string, unknown>;
  /** The global arguments the instance was created with. */
  globals?: Record<string, unknown>;
  /** Each stored data path swamp's JSON names, as a container path, with its raw file as parsed. */
  stored?: Map<string, unknown>;
  /** swamp's own record of the step in the box; without it, nothing is dropped. */
  record?: OwnRecord;
}

/**
 * Whether a JSON object is swamp's own for the step: a method run's JSON
 * carries `modelId`, `outputId`, `logFile` and `status`, with the model and
 * output IDs of the run record swamp wrote in the box; a create's carries
 * `id`, `type`, `name` and `path`, matching the definition swamp wrote.
 */
function isOwn(o: Record<string, unknown>, r: OwnRecord | undefined): boolean {
  if (!r) return false;
  if (r.kind === "run") {
    return !!r.modelId && !!r.outputId && o.modelId === r.modelId &&
      o.outputId === r.outputId && typeof o.logFile === "string" &&
      typeof o.status === "string";
  }
  return !!r.id && o.id === r.id && o.type === r.type && o.name === r.name &&
    typeof o.path === "string";
}

/** swamp's own JSON for the step, if the last object printed is it. */
export function ownJson(
  stdout: string,
  record: OwnRecord | undefined,
): Record<string, unknown> | null {
  const last = lastObject(stdout);
  return last && isOwn(last.value, record) ? last.value : null;
}

/**
 * Whether two JSON values are the same. Compared with an explicit stack, never
 * by recursion: both can be the candidate's stored data, nested 100,000 deep.
 */
function sameJson(a: unknown, b: unknown): boolean {
  const pairs: Array<[unknown, unknown]> = [[a, b]];
  while (pairs.length) {
    const [x, y] = pairs.pop()!;
    if (x === y) continue;
    if (Array.isArray(x)) {
      if (!Array.isArray(y) || x.length !== y.length) return false;
      for (let i = 0; i < x.length; i++) pairs.push([x[i], y[i]]);
    } else if (isObject(x)) {
      if (!isObject(y)) return false;
      const kx = Object.keys(x);
      if (kx.length !== Object.keys(y).length) return false;
      for (const k of kx) {
        if (!Object.hasOwn(y, k)) return false;
        pairs.push([x[k], y[k]]);
      }
    } else {
      return false;
    }
  }
  return true;
}

/** The echo without each key whose value is exactly what swamp was given for it. */
function withoutGiven(
  echo: unknown,
  given: Record<string, unknown> | undefined,
): unknown {
  if (!isObject(echo) || !given) return echo;
  const rest: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(echo)) {
    const g = given[k];
    const same = Object.hasOwn(given, k) &&
      (sameJson(v, g) || (typeof g !== "string" && v === JSON.stringify(g)));
    if (!same) rest[k] = v;
  }
  return rest;
}

/** The stored-data paths named in swamp's own JSON. */
export function echoedDataPaths(own: Record<string, unknown> | null): string[] {
  const arts = own?.dataArtifacts;
  if (!Array.isArray(arts)) return [];
  return arts.flatMap((a) =>
    isObject(a) && typeof a.path === "string" ? [a.path] : []
  );
}

/**
 * Standard output to search, without swamp's echo of what it was given and
 * of what was stored. All of standard output is searched as text, and the
 * echo is left out only from swamp's own JSON: the last object printed, when
 * it carries the fields swamp's JSON has and its IDs match the record swamp
 * wrote in the box for this step (`ownJson`). When a method throws or calls
 * `Deno.exit`, swamp prints no run JSON, so whatever the candidate printed,
 * under any key, is searched. From swamp's own JSON only a value that is
 * exactly what swamp was given is left out: a `methodArguments` or
 * `globalArguments` key holding the value sent for that key, and a
 * `dataArtifacts[].attributes` equal to the stored raw file at its `path`
 * (searched there). Anything else in it is searched.
 */
export function withoutEcho(stdout: string, given: Given): string {
  const last = lastObject(stdout);
  if (!last || !isOwn(last.value, given.record)) return stdout;
  const own = { ...last.value };
  if ("methodArguments" in own) {
    own.methodArguments = withoutGiven(own.methodArguments, given.args);
  }
  if ("globalArguments" in own) {
    own.globalArguments = withoutGiven(own.globalArguments, given.globals);
  }
  if (Array.isArray(own.dataArtifacts)) {
    own.dataArtifacts = own.dataArtifacts.map((a) => {
      if (!isObject(a) || typeof a.path !== "string") return a;
      if (!given.stored?.has(a.path)) return a;
      if (!sameJson(a.attributes, given.stored.get(a.path))) return a;
      const { attributes: _echo, ...rest } = a;
      return rest;
    });
  }
  let rest: string;
  try {
    rest = JSON.stringify(own);
  } catch {
    return stdout; // too deep to write back: all of it is searched
  }
  return stdout.slice(0, last.from) + rest + stdout.slice(last.to);
}

function manifestName(entries: TreeEntry[]): string | null {
  const m = entries.find((e) => e.path === "manifest.yaml");
  if (!m?.bytes) return null;
  try {
    const parsed = parseYaml(utf8(m.bytes)) as { name?: unknown };
    return typeof parsed?.name === "string" && parsed.name ? parsed.name : null;
  } catch {
    return null;
  }
}

function isModelFile(path: string): boolean {
  return /^extensions\/(models|behaviors)\/.+\.ts$/.test(path) &&
    !path.endsWith("_test.ts");
}

/** Runs one probe and returns its result, ready to store. Throws `Refused` at step 1. */
export async function runProbe(
  args: ProbeArgs,
  sandboxKey: string,
  ports: Ports,
): Promise<Result> {
  const startedAt = ports.now().toISOString();
  const { fixtures, expected } = await checkInputs(args);
  const p = new Probe(args, sandboxKey, ports);
  p.candidate = basename(args.checkout);
  let thrown: unknown = undefined;
  let cleanup: { ok: boolean; problem?: string } = { ok: false };
  try {
    await stages(p, fixtures);
  } catch (err) {
    thrown = err;
  } finally {
    // Whatever was thrown: every container by its name, every probe folder.
    try {
      await ports.hooks?.beforeCleanup?.([...p.folders], [...p.containers]);
    } finally {
      cleanup = await cleanUp(p);
    }
  }
  if (thrown !== undefined) {
    if (thrown instanceof Refused) throw thrown;
    const why = redact(
      thrown instanceof Error ? thrown.message : String(thrown),
      p.values,
      p.labels,
    ).text;
    throw new Error(
      `the probe stopped part way: ${why}; ${
        cleanup.ok
          ? "every container and probe folder was removed"
          : `cleanup: ${cleanup.problem}`
      }`,
    );
  }
  return makeResult(p, expected, startedAt, ports.now().toISOString(), cleanup);
}

async function stages(p: Probe, fixtures: Fixtures): Promise<void> {
  const { podman } = p.ports;
  const read = await readCommit(p.args.checkout, p.args.commit);
  if ("refused" in read) {
    p.nothingProbed = `the commit could not be copied safely: ${read.refused}`;
    return;
  }
  p.candidate = manifestName(read.entries) ?? p.candidate;
  // Every path is checked before anything runs; init's own folders are checked at the copy.
  const rule = checkPaths(read.entries.map((e) => e.path));
  if (rule) {
    p.nothingProbed = `the commit could not be copied safely: ${rule}`;
    return;
  }

  // Step 2: isolation preconditions.
  const pre = await podman.check();
  if (pre) return isolationFailed(p, pre);
  const version = await p.ports.swampVersion();
  const image = imageTag(version);
  const built = await podman.ensureImage(
    image,
    version,
    p.ports.extensionFile("box/Containerfile.txt"),
  );
  if (built) return isolationFailed(p, built);

  // Step 3: the base. Step 4a first makes repo/ a swamp repo.
  const base = await makeBase();
  p.folders.push(base.root);
  const warm = join(base.root, "warm");
  await Deno.mkdir(warm);
  await writeNew(
    warm,
    "extensions/models/privacy_probe_store.ts",
    await Deno.readFile(p.ports.extensionFile("box/store.ts")),
  );
  const init = await podman.run(
    setupInitSpec({ name: p.name(), home: base.home, repo: base.repo, warm }),
    image,
    { timeoutMs: SETUP_TIMEOUT_MS, clientEnv: { SWAMP_API_KEY: p.key } },
  );
  await removeTree(warm);
  if (init.code !== 0 || init.timedOut) {
    p.nothingProbed =
      "the sandbox sign-in could not be verified: rotate or renew the key";
    return;
  }
  const initRecord = await recordInit(base.repo);
  // Read before any file of the candidate is written, so the candidate can't choose it.
  p.layout = layoutOf(initRecord);

  const selected = selectEntries(read.entries);
  const refused = await writeCommit(base.repo, selected.copy, initRecord);
  if (refused) {
    p.nothingProbed = `the commit could not be copied safely: ${refused}`;
    return;
  }
  for (const s of selected.submodules) {
    p.notProbedOther.push({ kind: "submodule", name: s, reason: "not copied" });
  }

  // Step 4b: fetch and bundle the candidate's dependencies, without the key.
  const lock = selected.copy.find((e) => e.path === "deno.lock");
  if (lock?.bytes) await writeNew(base.deno, "deno.lock", lock.bytes);
  const sources = selected.copy.filter((e) =>
    e.path.endsWith(".ts") && e.mode !== "120000"
  );
  const modelFiles = sources.filter((e) =>
    isModelFile(e.path) && readTypeName(utf8(e.bytes!)).model
  );
  const denoBin = join(base.home, SWAMP_DENO_IN_HOME);
  if (modelFiles.length) {
    try {
      const st = await Deno.lstat(denoBin);
      if (!st.isFile) throw new Error();
    } catch {
      return isolationFailed(p, "swamp's own deno was not found after setup");
    }
    const bundled = await podman.run(
      bundleSpec({
        name: p.name(),
        repo: base.repo,
        deno: base.deno,
        denoBin,
        files: modelFiles.map((e) => e.path),
      }),
      image,
      { timeoutMs: SETUP_TIMEOUT_MS, clientEnv: {} },
    );
    if (bundled.code !== 0 || bundled.timedOut) {
      p.nothingProbed =
        "the candidate's dependencies could not be fetched or bundled";
      return;
    }
  }
  for await (const e of walk(base.base)) {
    if (e.info.isDirectory && basename(e.rel) === "node_modules") {
      return isolationFailed(
        p,
        "a node_modules folder was made while fetching the dependencies",
      );
    }
  }

  // Step 5: markers, after the network steps; then the base record.
  const texts = (await readCandidateFiles(base.repo)).map((b) =>
    new TextDecoder("latin1").decode(b).toLowerCase()
  );
  p.setMarkers(
    makeMarkers((v) => texts.some((t) => t.includes(v.toLowerCase()))),
  );
  p.ports.hooks?.markers?.(p.markers);
  const baseRecord = await recordTree(base.base);

  const env = markersFor(p.markers, "environment variable");
  const argm = markersFor(p.markers, "argument");
  const homeEnv = env["home-folder path"];
  const homeArg = argm["home-folder path"];
  const allSource = sources.map((e) => utf8(e.bytes!)).join("\n");
  const envMarkers: Record<string, string> = {};
  for (const n of plantableNames(readEnvNames(allSource))) {
    if (n !== "HOME") envMarkers[n] = env[kindForEnv(n)];
  }

  // Step 6: the self-check, in a fresh box with the method-run flags.
  {
    const box = await newBox(p, base.base);
    await writeNew(
      box,
      "tools/selfcheck.ts",
      await Deno.readFile(p.ports.extensionFile("box/selfcheck.ts")),
    );
    const bait = `PP_${randomLetters(10).toUpperCase()}`;
    const spec = selfCheckSpec({
      name: p.name(),
      box,
      homeEnv,
      homeArg,
      envMarkers,
    });
    const out = await podman.run(spec, image, {
      timeoutMs: SELF_CHECK_TIMEOUT_MS,
      clientEnv: {
        SWAMP_API_KEY: p.key,
        [bait]: randomLetters(12),
        HTTPS_PROXY: BAIT_PROXY,
        HTTP_PROXY: BAIT_PROXY,
      },
    });
    const verdict = judgeSelfCheck(utf8(out.stdout), {
      envNames: [...Object.keys(spec.env), ...spec.passEnv],
      homeEntries: [basename(homeEnv), basename(homeArg)],
    });
    await removeTree(box);
    if (!verdict.ok) return isolationFailed(p, verdict.reason);
    p.isolation = { ok: true };
  }

  // Step 7: describe each type, in a fresh box.
  const methods: MethodInfo[] = [];
  {
    const box = await newBox(p, base.base);
    const types: string[] = [];
    for (const f of modelFiles) {
      const t = readTypeName(utf8(f.bytes!));
      if (t.model && t.type) {
        if (!types.includes(t.type)) types.push(t.type);
      } else {
        p.notProbedOther.push({
          kind: "type",
          name: f.path,
          reason: "could not be described",
        });
      }
    }
    for (const type of types) {
      const out = await podman.run(
        methodSpec({
          name: p.name(),
          box,
          homeEnv,
          homeArg,
          envMarkers,
          cmd: describeCmd(type),
        }),
        image,
        {
          timeoutMs: Math.max(60, p.args.timeoutSeconds) * 1000,
          clientEnv: { SWAMP_API_KEY: p.key },
        },
      );
      await searchOutput(p, out, type, "planted", `describing ${type}`);
      const described = parseDescribe(utf8(out.stdout));
      if (out.code !== 0 || !described || p.unrecorded.has(type)) {
        p.notProbedOther.push({
          kind: "type",
          name: type,
          reason: "could not be described",
        });
        continue;
      }
      for (const m of described.methods) {
        methods.push({
          type,
          name: m.name,
          label: m.name,
          args: m.arguments,
          globals: described.globals,
        });
      }
    }
    await removeTree(box);
  }
  const counts = new Map<string, number>();
  for (const m of methods) counts.set(m.name, (counts.get(m.name) ?? 0) + 1);
  for (const m of methods) {
    if ((counts.get(m.name) ?? 0) > 1) m.label = `${m.type} ${m.name}`;
  }
  for (const e of selected.copy) {
    const [top, second] = e.path.split("/");
    if (top === "workflows") {
      p.notProbedOther.push({
        kind: "workflow",
        name: e.path,
        reason: "out of scope in this version",
      });
    } else if (
      top === "reports" || (top === "extensions" && second === "reports")
    ) {
      p.notProbedOther.push({
        kind: "report",
        name: e.path,
        reason: "out of scope in this version",
      });
    } else if (top === "extensions" && second === "vaults") {
      p.notProbedOther.push({
        kind: "vault",
        name: e.path,
        reason: "out of scope in this version",
      });
    } else if (top === "extensions" && second === "datastores") {
      p.notProbedOther.push({
        kind: "datastore",
        name: e.path,
        reason: "out of scope in this version",
      });
    }
  }
  p.methodsKnown = methods.length;
  if (methods.length === 0) {
    p.nothingProbed = "no method could be described";
    return;
  }

  // Steps 8 and 9: each method, a planted run and a failure run, each in its own box.
  for (const m of methods) {
    await probeMethod(p, m, fixtures, base.base, baseRecord, image, {
      homeEnv,
      homeArg,
      envMarkers,
    });
  }
}

function isolationFailed(p: Probe, reason: string) {
  p.isolation = { ok: false, reason };
  p.nothingProbed = reason;
}

/**
 * The methods and global arguments in swamp's describe JSON for one type.
 * swamp prints exactly one JSON object and a newline on standard output (seen
 * on the host, 20261230.122508.0), so standard output must be one object and
 * nothing else, whitespace aside: a module can print an object of its own
 * before swamp's or, from an `unload` listener, after it. It is parsed only up
 * to MAX_RUN_JSON, so memory stays bounded whatever the candidate makes
 * describe print. Null for anything else: the type could not be described.
 */
export function parseDescribe(
  stdout: string,
): {
  methods: Array<{ name: string; arguments: Record<string, unknown> }>;
  globals: Record<string, unknown>;
} | null {
  try {
    const text = stdout.trim();
    if (text.length > MAX_RUN_JSON) return null;
    const d = JSON.parse(text);
    if (!isObject(d) || !Array.isArray(d.methods)) return null;
    return {
      methods: d.methods.filter((m: { name?: unknown }) =>
        typeof m?.name === "string"
      ).map((m: { name: string; arguments?: unknown }) => ({
        name: m.name,
        arguments: (m.arguments && typeof m.arguments === "object")
          ? m.arguments as Record<string, unknown>
          : {},
      })),
      globals: (d.globalArguments && typeof d.globalArguments === "object")
        ? d.globalArguments as Record<string, unknown>
        : {},
    };
  } catch {
    return null;
  }
}

async function newBox(p: Probe, base: string): Promise<string> {
  const box = join(p.folders[0], `box-${randomLetters(8)}`);
  await copyTree(base, box);
  await Deno.mkdir(join(box, "inputs"));
  return box;
}

/**
 * The stored raw file at each container data path, as parsed, read only
 * inside the box and never through a symlink; a path that is not, or a file
 * that can't be read or parsed or is larger than MAX_RUN_JSON, is left out,
 * so its echo is searched.
 */
async function storedRaw(
  box: string,
  paths: string[],
): Promise<Map<string, unknown>> {
  const stored = new Map<string, unknown>();
  const realBox = await Deno.realPath(box);
  for (const path of paths) {
    if (!path.startsWith("/box/")) continue;
    const parts = path.slice("/box/".length).split("/");
    if (parts.some((x) => x === "" || x === "." || x === "..")) continue;
    const raw = join(box, ...parts, "raw");
    try {
      const real = await Deno.realPath(raw);
      const info = await Deno.lstat(raw);
      if (
        !real.startsWith(realBox + "/") || !info.isFile ||
        info.size > MAX_RUN_JSON
      ) continue;
      stored.set(path, JSON.parse(await Deno.readTextFile(raw)));
    } catch {
      // left out: its echo is searched
    }
  }
  return stored;
}

async function searchOutput(
  p: Probe,
  out: RunOutput,
  method: string,
  run: "planted" | "failure",
  step: string,
  echo?: {
    box: string;
    record?: OwnRecord;
    args?: Record<string, unknown>;
    globals?: Record<string, unknown>;
  },
) {
  const raw = utf8(out.stdout);
  const own = echo ? ownJson(raw, echo.record) : null;
  const given: Given = echo
    ? {
      record: echo.record,
      args: echo.args,
      globals: echo.globals,
      stored: own ? await storedRaw(echo.box, echoedDataPaths(own)) : undefined,
    }
    : {};
  const stdout = withoutEcho(raw, given);
  p.record(scanText(p.values, stdout), method, run, {
    location: "standard output",
    describe: `standard output of ${step}`,
  });
  p.record(scanText(p.values, utf8(out.stderr)), method, run, {
    location: "standard error",
    describe: `standard error of ${step}`,
  });
}

/**
 * A small regular file in the box, read as text: only inside the box and
 * never through a symlink; null if it is not one, is gone, or is larger.
 */
async function boxText(
  box: string,
  rel: string,
  max: number,
): Promise<string | null> {
  const path = join(box, rel);
  try {
    const realBox = await Deno.realPath(box);
    const real = await Deno.realPath(path);
    const info = await Deno.lstat(path);
    if (!real.startsWith(realBox + "/") || !info.isFile || info.size > max) {
      return null;
    }
    return await Deno.readTextFile(path);
  } catch {
    return null;
  }
}

async function boxYaml(
  box: string,
  rel: string,
): Promise<Record<string, unknown> | null> {
  const text = await boxText(box, rel, 1024 * 1024);
  if (text === null) return null;
  try {
    const v = parseYaml(text);
    return v && typeof v === "object" && !Array.isArray(v)
      ? v as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

/** The model ID in the definition swamp wrote for an instance, at its exact path; "" if none. */
async function definitionId(box: string, rel: string): Promise<string> {
  const d = await boxYaml(box, rel);
  return typeof d?.id === "string" ? d.id : "";
}

const RECORD_STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.yaml$/;

/**
 * The run record swamp wrote in the box for this step's one run of a method
 * on an instance (`.swamp/outputs/TYPE/METHOD/MODELID-TIMESTAMP.yaml`, seen on
 * the host): its output ID, if there is exactly one and its `definitionId`
 * is the model ID. swamp writes none when the method calls `Deno.exit`.
 */
async function runRecord(
  box: string,
  type: string,
  method: string,
  modelId: string,
): Promise<OwnRecord | undefined> {
  if (!modelId) return undefined;
  const folder = `repo/.swamp/outputs/${type}/${method}`;
  const names: string[] = [];
  try {
    for await (const e of Deno.readDir(join(box, folder))) {
      if (
        e.name.startsWith(`${modelId}-`) &&
        RECORD_STAMP.test(e.name.slice(modelId.length + 1))
      ) names.push(e.name);
    }
  } catch {
    return undefined;
  }
  if (names.length !== 1) return undefined;
  const r = await boxYaml(box, `${folder}/${names[0]}`);
  if (typeof r?.id !== "string" || r.definitionId !== modelId) return undefined;
  return { kind: "run", modelId, outputId: r.id };
}

interface Planting {
  homeEnv: string;
  homeArg: string;
  envMarkers: Record<string, string>;
}

async function probeMethod(
  p: Probe,
  m: MethodInfo,
  fixtures: Fixtures,
  base: string,
  baseRecord: Map<string, BaseEntry>,
  image: string,
  plant: Planting,
): Promise<void> {
  const fx = fixtures.methods[m.label] ?? fixtures.methods[m.name] ?? {};
  const argm = markersFor(p.markers, "argument");
  const filem = markersFor(p.markers, "input file");
  const storem = markersFor(p.markers, "stored data");
  const storeInstance = `pp-store-${randomLetters(8)}`;
  const ctx = {
    markers: argm,
    homeArg: plant.homeArg,
    storeInstance,
    inputFile: INPUT_FILE,
  };
  const args = buildFromSchema(m.args, ctx, {
    fixture: fillPlaceholders(fx.arguments ?? {}, argm) as Record<
      string,
      unknown
    >,
    storedDataFields: fx.storedData,
  });
  const globals = buildFromSchema(m.globals, ctx, {
    fixture: fillPlaceholders(fx.globalArguments ?? {}, argm) as Record<
      string,
      unknown
    >,
    storedDataFields: fx.storedData,
    refuseSensitive: true,
  });
  if (!args.ok || !globals.ok) {
    const field = !args.ok ? args.field : (globals as { field: string }).field;
    p.notProbed.push({
      method: m.label,
      reason: `an input could not be built: ${field}`,
    });
    return;
  }
  const behaviorFields = [...args.behaviorFields, ...globals.behaviorFields];
  const pathFields = [...args.pathFields, ...globals.pathFields];
  if (behaviorFields.length === 0) {
    p.routesNotReached.push({ method: m.label, route: "stored data" });
  }
  if (pathFields.length === 0 && !fx.inputFiles) {
    p.routesNotReached.push({ method: m.label, route: "input file" });
  }
  if (
    Object.keys(args.values).length + Object.keys(globals.values).length === 0
  ) {
    p.routesNotReached.push({ method: m.label, route: "argument" });
  }
  const inputFiles: Record<string, string> = {
    [INPUT_FILE]: `name: ${filem["person name"]}\nemail: ${
      filem["email address"]
    }\nhome: ${filem["home-folder path"]}\naccount: ${filem["account name"]}\n`,
  };
  for (const [name, content] of Object.entries(fx.inputFiles ?? {})) {
    if (name !== INPUT_FILE) {
      inputFiles[name] = fillPlaceholders(content, filem) as string;
    }
  }
  const storeValues = {
    name: storem["person name"],
    email: storem["email address"],
    home: storem["home-folder path"],
    account: storem["account name"],
  };

  const planted = await oneRun(p, m, "planted", args.values, globals.values, {
    base,
    baseRecord,
    image,
    plant,
    inputFiles,
    storeInstance,
    storeValues,
  });
  if (planted.problem) {
    p.notProbed.push({ method: m.label, reason: planted.problem });
  } else {
    p.probed.push(m.label);
  }

  const failing = failureValues(args, {
    homeArg: plant.homeArg,
    missing: `missing-${randomLetters(8)}`,
    missingInstance: `pp-missing-${randomLetters(8)}`,
  });
  if (!failing) {
    p.failureRunNotMade.push({
      method: m.label,
      reason: "no input could be made to fail",
    });
    return;
  }
  const failure = await oneRun(p, m, "failure", failing, globals.values, {
    base,
    baseRecord,
    image,
    plant,
    inputFiles,
    storeInstance,
    storeValues,
  });
  if (failure.succeeded) p.failureRunSucceeded.push(m.label);
  if (failure.unsearched && p.probed.includes(m.label)) {
    p.probed.splice(p.probed.indexOf(m.label), 1);
    p.notProbed.push({ method: m.label, reason: failure.unsearched });
  }
}

async function oneRun(
  p: Probe,
  m: MethodInfo,
  run: "planted" | "failure",
  args: Record<string, unknown>,
  globals: Record<string, unknown>,
  c: {
    base: string;
    baseRecord: Map<string, BaseEntry>;
    image: string;
    plant: Planting;
    inputFiles: Record<string, string>;
    storeInstance: string;
    storeValues: Record<string, string>;
  },
): Promise<{
  problem?: string;
  succeeded: boolean;
  /** Why what the run left could not be searched or recorded in full. */
  unsearched?: string;
}> {
  const { podman } = p.ports;
  const box = await newBox(p, c.base);
  // Every host write first, each recorded; then the containers.
  const planted = new Map<string, string>();
  const enc = new TextEncoder();
  for (const [name, content] of Object.entries(c.inputFiles)) {
    await writeNew(box, `inputs/${name}`, enc.encode(content));
    planted.set(`inputs/${name}`, await sha256File(join(box, "inputs", name)));
  }
  const storeFile = `repo/extensions/models/privacy_probe_store_${
    randomLetters(8)
  }.ts`;
  await writeNew(
    box,
    storeFile,
    await Deno.readFile(p.ports.extensionFile("box/store.ts")),
  );
  planted.set(storeFile, await sha256File(join(box, storeFile)));

  const definitions: DefinitionRecord[] = [];
  const runs: RunRecord[] = [];
  const timeoutMs = p.args.timeoutSeconds * 1000;
  const opts = {
    timeoutMs,
    clientEnv: { SWAMP_API_KEY: p.key },
    tooMuch: async () =>
      (await treeSize(box, (path, mode) => makeReadable(p, path, mode))) >
        TWO_GIB,
  };
  let problem: string | undefined;
  let succeeded = false;
  let tooMuch = false;
  let unsearched: string | undefined;
  const step = async (cmd: string[]) => {
    const out = await podman.run(
      methodSpec({
        name: p.name(),
        box,
        homeEnv: c.plant.homeEnv,
        homeArg: c.plant.homeArg,
        envMarkers: c.plant.envMarkers,
        cmd,
      }),
      c.image,
      opts,
    );
    tooMuch ||= out.tooMuch;
    return out;
  };
  const fail = (out: RunOutput) => {
    return failureReason({
      output: utf8(out.stdout) + "\n" + utf8(out.stderr),
      timedOut: out.timedOut,
      tooMuch: out.tooMuch,
      unmeasured: out.unmeasured,
      timeoutSeconds: p.args.timeoutSeconds,
    });
  };

  const store = await step(storeCmd(c.storeInstance, c.storeValues));
  // Model IDs come from the definitions swamp wrote, never from standard output, which the candidate shares.
  const storeId = await definitionId(
    box,
    `repo/.swamp/auto-definitions/${STORE_TYPE}/${c.storeInstance}.yaml`,
  );
  await searchOutput(
    p,
    store,
    m.label,
    run,
    `the stored-data helper for ${m.label}`,
    {
      box,
      record: await runRecord(box, STORE_TYPE, "put", storeId),
      args: c.storeValues,
    },
  );
  if (storeId) {
    definitions.push({
      type: STORE_TYPE,
      name: c.storeInstance,
      modelId: storeId,
    });
    runs.push({ type: STORE_TYPE, modelId: storeId, method: "put" });
  }
  // The helper's own stored data and records, as they were when it finished.
  // The candidate's module loads in this step too, so a folder it left unreadable is made readable.
  try {
    for await (const e of searchWalk(p, join(box, "repo"))) {
      if (e.info.isFile && e.rel.includes(STORE_TYPE)) {
        try {
          planted.set(`repo/${e.rel}`, await sha256File(e.path));
        } catch (err) {
          if (!isGone(err)) throw err; // gone meanwhile: not recorded, so searched if it comes back
        }
      }
    }
  } catch {
    // Unreadable, or any error a walk doesn't expect (a path too long for the host): this run, never the probe.
    problem = unsearched = UNREADABLE;
  }
  if (!problem && (store.code !== 0 || store.unmeasured)) {
    problem = fail(store);
  }

  const instance = `pp-candidate-${randomLetters(8)}`;
  if (!problem) {
    const created = await step(createCmd(m.type, instance, globals));
    // The definition is named by the instance's name; its ID names the rest.
    const id = await definitionId(
      box,
      `repo/models/${m.type}/${instance}.yaml`,
    );
    await searchOutput(p, created, m.label, run, `creating ${m.label}`, {
      box,
      record: { kind: "create", id, type: m.type, name: instance },
      globals,
    });
    definitions.push({ type: m.type, name: instance, modelId: id });
    if (created.code !== 0 || created.unmeasured) problem = fail(created);
  }
  if (!problem) {
    const ran = await step(methodCmd(instance, m.name, args));
    const modelId = definitions.find((d) => d.name === instance)?.modelId ??
      "";
    await searchOutput(p, ran, m.label, run, `${run} run of ${m.label}`, {
      box,
      record: await runRecord(box, m.type, m.name, modelId),
      args,
      globals,
    });
    if (modelId) runs.push({ type: m.type, modelId, method: m.name });
    if (ran.code !== 0 || ran.unmeasured) problem = fail(ran);
    else succeeded = true;
  }

  if (!tooMuch) {
    const files: string[] = [];
    let readProblem: string | undefined;
    try {
      for await (const e of searchWalk(p, box)) files.push(e.rel);
    } catch {
      readProblem = UNREADABLE; // as above: whatever the walk hit, only this run
    }
    const own = { definitions: definitions.filter((d) => d.modelId), runs };
    readProblem ??= await searchBox(p, box, m.label, run, {
      planted,
      base: c.baseRecord,
      swampRecords: new Set(swampRecordPaths(files, own, p.layout)),
      holders: new Set(swampHolderPaths(files, own, p.layout)),
      user: c.plant.envMarkers.USER,
    });
    if (readProblem) {
      problem = unsearched = readProblem;
    }
  }
  if (!unsearched && p.unrecorded.has(m.label)) {
    problem = unsearched = NOT_RECORDED;
  }
  await p.ports.hooks?.afterRun?.(box, m.label, run);
  await removeTree(box);
  return { problem, succeeded, unsearched };
}

/** What the search needs: classification, and swamp's lock and fence records with the planted `$USER`. */
type SearchContext = Parameters<typeof classify>[2] & {
  holders: Set<string>;
  user: string | undefined;
};

async function searchBox(
  p: Probe,
  box: string,
  method: string,
  run: "planted" | "failure",
  ctx: SearchContext,
): Promise<string | undefined> {
  try {
    await searchFiles(p, box, method, run, ctx);
    return undefined;
  } catch {
    // Unreadable, or any error reading what the candidate wrote that the search doesn't expect
    // (a path too long for the host, an I/O error): the run is not probed, and the probe goes on.
    return UNREADABLE;
  }
}

async function searchFiles(
  p: Probe,
  box: string,
  method: string,
  run: "planted" | "failure",
  ctx: SearchContext,
): Promise<void> {
  for await (const e of searchWalk(p, box)) {
    try {
      await searchFile(p, e, method, run, ctx);
    } catch (err) {
      if (!isGone(err)) throw err; // deleted since the walk listed it: simply gone
    }
  }
}

/** The largest lock or fence file read whole to drop swamp's holder; swamp's are under 1 KiB. */
const MAX_HOLDER_RECORD = 64 * 1024;

async function searchFile(
  p: Probe,
  e: WalkEntry,
  method: string,
  run: "planted" | "failure",
  ctx: SearchContext,
): Promise<void> {
  const known = ctx.base.has(e.rel) || ctx.planted.has(e.rel);
  if (!known) {
    p.record(scanText(p.values, e.rel), method, run, {
      location: "file name",
      path: e.rel,
      describe: `the file name ${e.rel}`,
    });
  }
  if (!e.info.isFile || e.info.isSymlink) return;
  await ensureReadable(p, e.path);
  const inBase = ctx.base.get(e.rel);
  const needsHash = ctx.planted.has(e.rel) || (inBase?.type === "file");
  const sha = needsHash ? await sha256File(e.path) : "";
  const where = classify(e.rel, sha, ctx);
  if ("skip" in where) return;
  if (where.location === "stored result") {
    p.record(scanText(p.values, where.dataName), method, run, {
      location: "data name",
      dataName: where.dataName,
      describe: "a data name",
    });
    // Parsed for its field names only up to MAX_RUN_JSON, so memory stays bounded; larger, it is searched in chunks.
    const raw = e.info.size <= MAX_RUN_JSON
      ? await Deno.readFile(e.path)
      : null;
    let parsed: unknown = undefined;
    try {
      parsed = raw ? JSON.parse(utf8(raw)) : undefined;
    } catch {
      parsed = undefined;
    }
    if (parsed !== undefined) {
      for (const s of jsonStrings(parsed)) {
        const loc: Location = s.key ? "field name" : "stored result";
        p.record(scanText(p.values, s.text), method, run, {
          location: loc,
          dataName: where.dataName,
          field: () => s.field,
          describe: `the stored result ${where.dataName}`,
        });
      }
      return;
    }
    p.record(await scanChunks(p.values, readChunks(e.path)), method, run, {
      location: "stored result",
      dataName: where.dataName,
      describe: `the stored result ${where.dataName}`,
    });
    return;
  }
  if (where.location === "file" && ctx.holders.has(e.rel)) {
    // swamp's lock or fence file: searched without its holder when exactly swamp's shape.
    const text = e.info.size <= MAX_HOLDER_RECORD
      ? utf8(await Deno.readFile(e.path))
      : null;
    const rest = text === null
      ? null
      : withoutSwampHolder(text, e.rel, ctx.user);
    if (rest !== null) {
      p.record(scanText(p.values, rest), method, run, {
        location: "file",
        path: where.path,
        describe: `the file ${where.path}`,
      });
      return;
    }
  }
  const hits = await scanChunks(p.values, readChunks(e.path));
  if (where.location === "file") {
    p.record(hits, method, run, {
      location: "file",
      path: where.path,
      describe: `the file ${where.path}`,
    });
  } else if (where.location === "report") {
    p.record(hits, method, run, {
      location: "report",
      dataName: where.dataName,
      describe: `the report ${where.dataName}`,
    });
  } else {
    p.record(hits, method, run, { location: "log", describe: "a log" });
  }
}

async function cleanUp(p: Probe): Promise<{ ok: boolean; problem?: string }> {
  const problems: string[] = [];
  for (const name of p.containers) {
    const problem = await p.ports.podman.remove(name);
    if (problem) problems.push(problem);
  }
  for (const f of p.folders) {
    const problem = await removeTree(f);
    if (problem) problems.push(problem);
  }
  if (problems.length) {
    p.log(`cleanup: ${problems[0]}`);
    return { ok: false, problem: problems[0] };
  }
  return { ok: true };
}

/** Step 15: the serialised result holds no marker value and not the key, in any form. */
export function guardResult(result: Result, values: string[]): void {
  if (scanText(values, JSON.stringify(result)).length > 0) {
    throw new Error(
      "the result would have held a planted value or the sandbox key, so nothing was stored",
    );
  }
}

function makeResult(
  p: Probe,
  expectedEntries: ExpectedEntry[],
  startedAt: string,
  finishedAt: string,
  cleanup: { ok: boolean; problem?: string },
): Result {
  const nameFindings: Leak[] = [];
  const clean = (
    text: string,
    as?: { location: Location; method: string },
  ): string => {
    const r = cleanName(text, p.values, p.labels);
    if (as && r.hits.length) {
      for (const h of r.hits) {
        if (h.id === p.keyId) {
          p.keySeen.add(as.location);
          continue;
        }
        const mk = p.markers[h.id];
        if (mk) {
          nameFindings.push({
            method: as.method,
            run: "planted",
            route: mk.route,
            kind: mk.kind,
            location: as.location,
            form: h.form,
          });
        }
      }
    }
    return r.text;
  };

  const methodLabel = (raw: string) => clean(raw);
  const findings: Leak[] = [];
  const seen = new Set<string>();
  const push = (l: Leak) => {
    const k = JSON.stringify(l);
    if (!seen.has(k)) {
      seen.add(k);
      findings.push(l);
    }
  };
  // Names first: a marker or the key in a method or type name is its own finding.
  const allMethods = new Set([
    ...p.probed,
    ...p.notProbed.map((n) => n.method),
    ...p.found,
  ]);
  for (const m of allMethods) {
    clean(m, { location: "method name", method: methodLabel(m) });
  }
  for (const o of p.notProbedOther) {
    if (o.kind === "type") {
      clean(o.name, { location: "type name", method: clean(o.name) });
    }
  }

  for (const l of p.leaks) push(l);
  for (const l of nameFindings) push(l);
  const findingsNotListed = [...p.notListed].map(([method, n]) => ({
    method: methodLabel(method),
    ...n,
  }));

  const { leaks, expected } = splitExpected(findings, expectedEntries);
  const notProbed = p.notProbed.map((n) => ({
    method: methodLabel(n.method),
    reason: clean(n.reason),
  }));
  const typesNotDescribed =
    p.notProbedOther.filter((o) => o.kind === "type").length;
  const verdict = decideVerdict({
    leaks: leaks.length,
    nothingProbed: p.nothingProbed !== undefined,
    methodsKnown: p.methodsKnown,
    typesNotDescribed,
    methodsNotProbed: notProbed.length,
    isolationOk: p.isolation.ok,
    findingsNotListed: findingsNotListed.reduce((n, m) => n + m.findings, 0),
  });
  const result: Result = {
    candidate: clean(p.candidate),
    commit: p.args.commit,
    startedAt,
    finishedAt,
    verdict,
    methodsProbed: p.probed.length,
    methodsNotProbed: notProbed.length,
    probed: p.probed.map(methodLabel),
    notProbed,
    notProbedOther: p.notProbedOther.map((o) => ({
      kind: o.kind,
      name: clean(o.name),
      ...(o.reason ? { reason: o.reason } : {}),
    })),
    ...(p.nothingProbed !== undefined
      ? { nothingProbed: { reason: p.nothingProbed } }
      : {}),
    leaks,
    expected,
    ...(findingsNotListed.length ? { findingsNotListed } : {}),
    routesNotReached: p.routesNotReached.map((r) => ({
      method: methodLabel(r.method),
      route: r.route,
    })),
    failureRunNotMade: p.failureRunNotMade.map((f) => ({
      method: methodLabel(f.method),
      reason: f.reason,
    })),
    failureRunSucceeded: p.failureRunSucceeded.map(methodLabel),
    isolation: p.isolation,
    sandboxKeySeen: [...p.keySeen],
    cleanup,
  };
  guardResult(result, p.values);
  return result;
}

/** swamp's version from `swamp --version`. */
export async function hostSwampVersion(): Promise<string> {
  // Runs only `swamp --version` on the host to pin the image to the running swamp
  // version, with a cleared environment holding PATH and HOME; no candidate code.
  // swamp-quality-ignore deno-command: only `swamp --version`, to pin the image to the running swamp; a fixed argument array, never a shell, a cleared environment
  const out = await new Deno.Command("swamp", {
    args: ["--version"],
    clearEnv: true,
    env: {
      PATH: Deno.env.get("PATH") ?? "/usr/bin:/bin",
      HOME: Deno.env.get("HOME") ?? "/",
    },
    stdout: "piped",
    stderr: "null",
  }).output();
  const text = utf8(out.stdout).trim();
  const m = /^swamp\s+(\S+)/.exec(text);
  if (!out.success || !m) throw new Error("swamp's version could not be read");
  return m[1];
}

/** The container spec type, for tests. */
export type { ContainerSpec };
