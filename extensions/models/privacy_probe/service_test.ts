/**
 * The service with a fake podman: each fake container acts on the box it is
 * given, as the candidate or swamp would, so the whole probe (copy, markers,
 * self-check, describe, runs, search, redaction, expected, verdict, cleanup)
 * is tested without the sandbox key. The real containers are in
 * tests/container/probe_test.ts (make test-container).
 *
 * @module
 */
import { assert, assertEquals, assertFalse, assertRejects } from "jsr:@std/assert@1.0.19";
import { join } from "jsr:@std/path@1.1.4";
import { type ContainerSpec, type Platform, type Podman, type RunOptions, type RunOutput, sizeCheck } from "./adapters/podman.ts";
import { guardResult, lastObject, MAX_FINDINGS, MAX_RUN_JSON, parseDescribe, type Ports, Refused, runProbe, withoutEcho } from "./service.ts";
import type { Marker } from "./domain/markers.ts";
import { answerTexts } from "./domain/answer.ts";
import { MAX_NAME, WITHHELD_NAME } from "./domain/forms.ts";
import { ResultSchema } from "./domain/result.ts";
import { commitFromEntries, type Entry, hashTree, newRepo } from "./testkit_test.ts";

const KEY = "swk_fakeSandboxKey_0123456789abcdef";
const enc = new TextEncoder();
const dec = new TextDecoder();

interface Ctx {
  spec: ContainerSpec;
  /** The host folder mounted at a container path. */
  host: (container: string) => string;
  /** The planted run's argument values, from the method run's --input. */
  input: () => Record<string, unknown>;
  env: Record<string, string>;
}

type Handler = (c: Ctx) => Partial<RunOutput> | void | Promise<Partial<RunOutput> | void>;

const STORE = "@privacy-probe/store";
const STORE_ID = "11111111-1111-4111-8111-111111111111";
const CANDIDATE_ID = "22222222-2222-4222-8222-222222222222";
const STAMP = "2026-12-29T10-00-00-000Z";

/** The run's JSON as swamp prints it with --json (seen on the host): pretty, with the echoes. */
function runJson(
  type: string,
  name: string,
  modelId: string,
  method: string,
  outputId: string,
  artifacts: Array<{ name: string; attributes: unknown }>,
  globals: Record<string, unknown>,
  args: Record<string, unknown>,
): string {
  const run = {
    modelId,
    modelName: name,
    modelType: type,
    methodName: method,
    status: "succeeded",
    duration: 12,
    outputId,
    logFile: `/box/repo/.swamp/outputs/${type}/${method}/${modelId}-${STAMP}.log`,
    dataArtifacts: artifacts.map((a, i) => ({ id: `data-${i}`, name: a.name, path: `/box/repo/.swamp/data/${type}/${modelId}/${a.name}/1`, attributes: a.attributes, tags: { type: "resource", specName: a.name, modelName: name } })),
    reports: { "@swamp/method-summary": { name: "@swamp/method-summary", scope: "method", success: true, markdown: `# ${name} (${type}) → ${method}: succeeded` } },
    globalArguments: globals,
    methodArguments: args,
    initiatedBy: "user:probe",
  };
  try {
    return JSON.stringify(run, null, 2);
  } catch {
    // Pretty printing a value nested thousands deep runs out of stack: then compact, or with no echo of the stored data.
    try {
      return JSON.stringify(run);
    } catch {
      return JSON.stringify({ ...run, dataArtifacts: run.dataArtifacts.map((a) => ({ ...a, attributes: null })) });
    }
  }
}

/** swamp's own records of one method run, at the paths swamp writes them (seen on the host). */
async function writeSwampRecords(
  repo: string,
  type: string,
  name: string,
  modelId: string,
  method: string,
  o: { globals?: Record<string, unknown>; error?: string; outputId?: string },
) {
  const w = async (rel: string, text: string) => {
    await Deno.mkdir(join(repo, rel, ".."), { recursive: true });
    await Deno.writeTextFile(join(repo, rel), text);
  };
  const globals = JSON.stringify(o.globals ?? {});
  if (type === STORE) await w(`.swamp/auto-definitions/${type}/${name}.yaml`, `id: ${modelId}\nname: ${name}\n`);
  await w(`.swamp/definitions-evaluated/${type}/${name}.yaml`, `id: ${modelId}\nname: ${name}\nglobalArguments: ${globals}\n`);
  const error = o.error ? `error: ${JSON.stringify(o.error)}\n` : "";
  await w(`.swamp/outputs/${type}/${method}/${modelId}-${STAMP}.yaml`, `id: ${o.outputId ?? "out1"}\ndefinitionId: ${modelId}\nmethodName: ${method}\n${error}`);
  await w(`.swamp/outputs/${type}/${method}/${modelId}-${STAMP}.log`, "");
  for (const report of ["report-swamp-method-summary", "report-swamp-method-summary-json"]) {
    await w(`.swamp/data/${type}/${modelId}/${report}/1/raw`, `{"methodName":"${method}"${o.error ? `,"error":${JSON.stringify(o.error)}` : ""}}`);
    await w(`.swamp/data/${type}/${modelId}/${report}/1/metadata.yaml`, `name: ${report}\n`);
    await w(`.swamp/data/${type}/${modelId}/${report}/latest`, "1");
  }
  await w(".swamp/data/_catalog.db", `catalog ${name}`);
  await w(".swamp/run_tracker.db", `runs ${name}`);
}

function globalArgsOf(cmd: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  cmd.forEach((a, i) => {
    if (a !== "--global-arg") return;
    const kv = cmd[i + 1];
    out[kv.slice(0, kv.indexOf("="))] = kv.slice(kv.indexOf("=") + 1);
  });
  return out;
}

async function typeOfInstance(repo: string, name: string): Promise<string> {
  for await (const e of walkFiles(join(repo, "models"))) {
    if (e.endsWith(`/${name}.yaml`)) return e.slice(join(repo, "models").length + 1, -(name.length + 6));
  }
  throw new Error(`no instance ${name}`);
}

async function globalsOfInstance(repo: string, type: string, name: string): Promise<Record<string, unknown>> {
  const text = await Deno.readTextFile(join(repo, "models", type, `${name}.yaml`));
  return JSON.parse(text.split("globalArguments: ")[1]);
}

async function* walkFiles(dir: string): AsyncGenerator<string> {
  for await (const e of Deno.readDir(dir)) {
    const p = join(dir, e.name);
    if (e.isDirectory) yield* walkFiles(p);
    else yield p;
  }
}

/** The candidate's stored results, as swamp echoes them in dataArtifacts. */
async function storedArtifacts(repo: string, type: string, modelId: string) {
  const out: Array<{ name: string; attributes: unknown }> = [];
  const dir = join(repo, ".swamp/data", type, modelId);
  try {
    for await (const e of Deno.readDir(dir)) {
      if (e.name.startsWith("report-") || !e.isDirectory) continue;
      const raw = join(dir, e.name, "1/raw");
      // A huge or very deep stored result is not echoed here: printing it (pretty, so its size grows
      // with the square of its depth) would spend the memory the probe must not.
      const big = (await Deno.stat(raw)).size > 100 * 1024;
      out.push({ name: e.name, attributes: big ? null : JSON.parse(await Deno.readTextFile(raw)) });
    }
  } catch (err) {
    if (!(err instanceof Deno.errors.NotFound)) throw err;
  }
  return out;
}

/** A fake podman: setup, bundle, self-check and swamp steps act as told. */
export class FakePodman implements Podman {
  runs: ContainerSpec[] = [];
  removed: string[] = [];
  constructor(
    readonly behave: {
      check?: string | null;
      image?: string | null;
      init?: Handler;
      bundle?: Handler;
      selfCheck?: Handler;
      /** By type: the describe JSON, or a string for standard output exactly as given; null fails. */
      describe?: Record<string, unknown | null>;
      method?: Record<string, Handler>;
      /** Runs podman's own size check once, after each method run's handler. */
      sizeCheck?: boolean;
      /** The datastore layout repo init makes: files (`--format 2`, the default here) or commits (format 3). */
      layout?: "files" | "commits";
    },
  ) {}
  check() {
    return Promise.resolve(this.behave.check ?? null);
  }
  platform(): Promise<Platform> {
    return Promise.resolve({ os: "linux", envHostFlag: true });
  }
  ensureImage() {
    return Promise.resolve(this.behave.image ?? null);
  }
  logDriver() {
    return Promise.resolve("none");
  }
  remove(name: string) {
    this.removed.push(name);
    return Promise.resolve(null);
  }
  async run(spec: ContainerSpec, _image: string, opts: RunOptions): Promise<RunOutput> {
    this.runs.push(spec);
    const host = (container: string) => {
      const m = [...spec.mounts].sort((a, b) => b.container.length - a.container.length)
        .find((m) => container === m.container || container.startsWith(m.container + "/"));
      if (!m) throw new Error(`not mounted: ${container}`);
      return m.host + container.slice(m.container.length);
    };
    const cmd = spec.cmd.join(" ");
    const ctx: Ctx = {
      spec,
      host,
      env: spec.env,
      input: () => JSON.parse(spec.cmd[spec.cmd.indexOf("--input") + 1]),
    };
    let r: Partial<RunOutput> | void = {};
    if (cmd.includes("repo init")) {
      await Deno.mkdir(join(host("/box/home"), ".swamp/deno"), { recursive: true });
      await Deno.writeTextFile(join(host("/box/home"), ".swamp/deno/deno"), "fake deno");
      await Deno.writeTextFile(join(host("/box/home"), ".swamp/auth.json"), JSON.stringify({ apiKey: KEY }));
      await Deno.mkdir(join(host("/box/repo"), ".swamp"), { recursive: true });
      await Deno.writeTextFile(join(host("/box/repo"), ".swamp.yaml"), "datastore: files\n");
      if (this.behave.layout === "commits") {
        await Deno.mkdir(join(host("/box/repo"), ".swamp/commits"), { recursive: true });
        await Deno.writeTextFile(join(host("/box/repo"), ".swamp/commits/datastore-format.json"), '{"format":3}');
      }
      r = await this.behave.init?.(ctx);
    } else if (cmd.includes("deno bundle")) {
      r = await this.behave.bundle?.(ctx);
    } else if (cmd.includes("selfcheck.ts")) {
      r = await this.behave.selfCheck?.(ctx) ?? {
        stdout: enc.encode(JSON.stringify({
          dns: false,
          tcp: false,
          folders: { "/Users": null, "/home": spec.mounts.filter((m) => m.container.startsWith("/home/")).map((m) => m.container.split("/")[2]) },
          env: [...Object.keys(spec.env), ...spec.passEnv, "HOSTNAME"],
        })),
      };
    } else if (cmd.includes("type describe")) {
      const type = spec.cmd[4];
      const d = this.behave.describe?.[type];
      r = d ? { stdout: enc.encode(typeof d === "string" ? d : JSON.stringify(d, null, 2) + "\n") } : { code: 1, stderr: enc.encode("Error: the module threw at load") };
    } else if (cmd.includes("@privacy-probe/store put")) {
      // swamp's real shape (seen on the host): an event line for the auto-created
      // definition, then the run's JSON, echoing the inputs twice.
      const values = ctx.input();
      const name = spec.cmd[6];
      const repo = host("/box/repo");
      await writeSwampRecords(repo, STORE, name, STORE_ID, "put", { outputId: "sout1" });
      const dir = join(repo, ".swamp/data", STORE, STORE_ID, "planted/1");
      await Deno.mkdir(dir, { recursive: true });
      await Deno.writeTextFile(join(dir, "raw"), JSON.stringify(values));
      await Deno.writeTextFile(join(dir, "metadata.yaml"), "name: planted\nversion: 1\n");
      await Deno.writeTextFile(join(repo, ".swamp/data", STORE, STORE_ID, "planted/latest"), "1");
      const event = JSON.stringify({ event: "definition_auto_created", modelType: STORE, definitionName: name, definitionPath: `/box/repo/.swamp/auto-definitions/${STORE}/${STORE_ID}.yaml` });
      r = { stdout: enc.encode(event + "\n" + runJson(STORE, name, STORE_ID, "put", "sout1", [{ name: "planted", attributes: values }], {}, values) + "\n") };
    } else if (cmd.includes("model create")) {
      const type = spec.cmd[3];
      const name = spec.cmd[4];
      const globals = globalArgsOf(spec.cmd);
      const dir = join(host("/box/repo"), "models", type);
      await Deno.mkdir(dir, { recursive: true });
      await Deno.writeTextFile(join(dir, `${name}.yaml`), `id: ${CANDIDATE_ID}\nname: ${name}\nglobalArguments: ${JSON.stringify(globals)}\n`);
      r = { stdout: enc.encode(JSON.stringify({ id: CANDIDATE_ID, type, name, path: `/box/repo/models/${type}/${name}.yaml`, version: "2026.01.01.1", methods: [] }, null, 2) + "\n") };
    } else if (cmd.includes("method run")) {
      const name = spec.cmd[4];
      const method = spec.cmd[5];
      const repo = host("/box/repo");
      const type = await typeOfInstance(repo, name);
      const globals = await globalsOfInstance(repo, type, name);
      r = await this.behave.method?.[method]?.(ctx);
      if (this.behave.sizeCheck && opts.tooMuch) {
        const size = await sizeCheck(opts.tooMuch);
        if (size === "unmeasured") r = { ...(r ?? {}), code: 137, unmeasured: true };
        if (size === "too much") r = { ...(r ?? {}), code: 137, tooMuch: true };
      }
      const failed = (r?.code ?? 0) !== 0;
      await writeSwampRecords(repo, type, name, CANDIDATE_ID, method, { globals, error: failed ? dec.decode(r?.stderr ?? new Uint8Array()) : undefined });
      const artifacts = await storedArtifacts(repo, type, CANDIDATE_ID);
      r = { stdout: enc.encode(runJson(type, name, CANDIDATE_ID, method, "out1", artifacts, globals, ctx.input()) + "\n"), ...(r ?? {}) };
    }
    return { code: 0, stdout: new Uint8Array(), stderr: new Uint8Array(), timedOut: false, tooMuch: false, ...(r ?? {}) };
  }
}

const MODEL = (type: string) => `import { z } from "npm:zod@4.6.7";\nexport const model = {\n  type: "${type}",\n  version: "1",\n  methods: {},\n};\n`;

function describeOf(type: string, methods: Record<string, Record<string, unknown>>, globals: Record<string, unknown> = { type: "object", properties: {} }) {
  return {
    type: { normalized: type },
    globalArguments: globals,
    methods: Object.entries(methods).map(([name, args]) => ({ name, arguments: { type: "object", ...args } })),
  };
}

async function candidate(entries: Entry[] = []): Promise<{ dir: string; commit: string }> {
  const dir = await newRepo("pp-candidate-");
  const commit = await commitFromEntries(dir, [
    { path: "manifest.yaml", content: "name: \"@example/candidate\"\n" },
    { path: "extensions/models/one.ts", content: MODEL("@example/one") },
    ...entries,
  ]);
  return { dir, commit };
}

const BOX_FILES = new URL("./box/", import.meta.url).pathname;

function ports(podman: Podman, onMarkers?: (m: Marker[]) => void): Ports & { tempRoots: string[] } {
  const tempRoots: string[] = [];
  return {
    podman,
    now: () => new Date("2026-12-29T10:00:00.000Z"),
    extensionFile: (rel) => join(BOX_FILES, rel.replace(/^box\//, "")),
    swampVersion: () => Promise.resolve("20261229.0.0-test"),
    hooks: {
      markers: onMarkers,
      beforeCleanup: (folders) => {
        tempRoots.push(...folders);
        return Promise.resolve();
      },
    },
    tempRoots,
  };
}

async function gone(paths: string[]) {
  for (const p of paths) assertEquals(await Deno.stat(p).then(() => true, () => false), false, `${p} is left`);
}

function args(c: { dir: string; commit: string }, over: Partial<Parameters<typeof runProbe>[0]> = {}) {
  return { checkout: c.dir, commit: c.commit, fixtures: "", expected: "", timeoutSeconds: 30, ...over };
}

function methodRuns(f: FakePodman) {
  return f.runs.filter((r) => r.cmd[0] === "swamp" && r.cmd.join(" ").includes("method run") && !r.cmd.includes("@privacy-probe/store"));
}

Deno.test("step 1: refusals throw before anything runs, and store nothing", async () => {
  const c = await candidate();
  try {
    const f = new FakePodman({});
    for (const bad of [
      { checkout: "" },
      { commit: "" },
      { commit: c.commit.slice(0, 12) },
      { commit: "f".repeat(40) },
      { timeoutSeconds: 9 },
      { timeoutSeconds: 901 },
      { fixtures: "relative.json" },
      { expected: "/nonexistent/expected.json" },
    ]) {
      await assertRejects(() => runProbe(args(c, bad), KEY, ports(f)), Refused);
    }
    const badFile = await Deno.makeTempFile({ suffix: ".json" });
    await Deno.writeTextFile(badFile, JSON.stringify({ methods: {}, unknown: 1 }));
    await assertRejects(() => runProbe(args(c, { fixtures: badFile }), KEY, ports(f)), Refused);
    await Deno.writeTextFile(badFile, JSON.stringify([{ method: "m", kind: "phone", location: "log", reason: "r" }]));
    await assertRejects(() => runProbe(args(c, { expected: badFile }), KEY, ports(f)), Refused);
    await Deno.remove(badFile);
    assertEquals(f.runs.length, 0);
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("AC10: podman missing, machine not running, image build failure → incomplete, nothing run", async () => {
  const c = await candidate();
  try {
    for (const [behave, reason] of [
      [{ check: "podman is not installed" }, "podman is not installed"],
      [{ check: "the podman machine is not running" }, "the podman machine is not running"],
      [{ image: "the probe's image could not be built" }, "the probe's image could not be built"],
    ] as const) {
      const f = new FakePodman(behave);
      const r = await runProbe(args(c), KEY, ports(f));
      assertEquals(r.verdict, "incomplete");
      assertEquals(r.isolation, { ok: false, reason });
      assertEquals(r.nothingProbed, { reason });
      assertEquals(f.runs.length, 0);
      assertEquals(answerTexts(r).missed, `Not probed at @example/candidate ${c.commit.slice(0, 7)}: nothing was probed (${reason}).`);
    }
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("AC10: a failed self-check means no method runs", async () => {
  const c = await candidate();
  try {
    for (const report of [
      { dns: true, tcp: false, folders: { "/Users": null, "/home": [] }, env: [] },
      { dns: false, tcp: false, folders: { "/Users": ["someone"], "/home": [] }, env: [] },
    ]) {
      const f = new FakePodman({ selfCheck: () => ({ stdout: enc.encode(JSON.stringify(report)) }), describe: { "@example/one": describeOf("@example/one", { a: {} }) } });
      const p = ports(f);
      const r = await runProbe(args(c), KEY, p);
      assertEquals(r.verdict, "incomplete");
      assertEquals(r.isolation.ok, false);
      assertEquals(r.nothingProbed?.reason, r.isolation.reason);
      assertEquals(methodRuns(f).length, 0);
      assertFalse(f.runs.some((s) => s.cmd.join(" ").includes("type describe")));
      await gone(p.tempRoots);
    }
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("Proof: a setup step that fails verification → incomplete with the sign-in reason", async () => {
  const c = await candidate();
  try {
    const f = new FakePodman({ init: () => ({ code: 1, stderr: enc.encode("auth_gate_blocked: key revoked") }) });
    const r = await runProbe(args(c), KEY, ports(f));
    assertEquals(r.nothingProbed, { reason: "the sandbox sign-in could not be verified: rotate or renew the key" });
    assertEquals(f.runs.length, 1);
    assertFalse(JSON.stringify(r).includes("revoked"));
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("unsafe paths: a refused commit runs nothing of the candidate, and no container at all", async () => {
  const c = await candidate([{ path: "extensions/.GIT/config", content: "x" }]);
  try {
    const f = new FakePodman({});
    const r = await runProbe(args(c), KEY, ports(f));
    assertEquals(r.nothingProbed, { reason: "the commit could not be copied safely: a path has a .git component" });
    assertEquals(r.verdict, "incomplete");
    assertEquals(f.runs.length, 0);
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("bundle-lock (S2): a bundle that fails → incomplete, no raw deno text, nothing of it run", async () => {
  const c = await candidate();
  try {
    const f = new FakePodman({ bundle: () => ({ code: 1, stderr: enc.encode("error: Module not found https://deno.example.test/x.ts") }) });
    const r = await runProbe(args(c), KEY, ports(f));
    assertEquals(r.nothingProbed, { reason: "the candidate's dependencies could not be fetched or bundled" });
    assertFalse(JSON.stringify(r).includes("example.test/x.ts"));
    assertEquals(methodRuns(f).length, 0);
    assertFalse(f.runs.some((s) => s.cmd.join(" ").includes("type describe")));
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("allow-scripts (P1): a node_modules folder made while bundling fails isolation", async () => {
  const c = await candidate();
  try {
    const f = new FakePodman({ bundle: async (x) => void await Deno.mkdir(join(x.host("/box/deno"), "node_modules/pkg"), { recursive: true }) });
    const r = await runProbe(args(c), KEY, ports(f));
    assertEquals(r.isolation.ok, false);
    assertEquals(r.verdict, "incomplete");
    assertEquals(methodRuns(f).length, 0);
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

const EMAIL_ARGS = { properties: { contact: { type: "string", format: "email" } }, required: ["contact"] };

async function storeResult(x: Ctx, type: string, dataName: string, data: unknown) {
  const dir = join(x.host("/box/repo"), ".swamp/data", type, CANDIDATE_ID, dataName, "1");
  await Deno.mkdir(dir, { recursive: true });
  await Deno.writeTextFile(join(dir, "raw"), JSON.stringify(data));
}

Deno.test("AC1 (fake) stores-email: leaks found, by method, stored result, field, kind and route; markers never stored", async () => {
  const c = await candidate();
  let markers: Marker[] = [];
  try {
    const f = new FakePodman({
      describe: { "@example/one": describeOf("@example/one", { lookup: EMAIL_ARGS }) },
      method: { lookup: (x) => storeResult(x, "@example/one", "person", { contact: x.input().contact }) },
    });
    const p = ports(f, (m) => markers = m);
    const before = await hashTree(c.dir);
    const r = await runProbe(args(c), KEY, p);
    assert(ResultSchema.safeParse(r).success);
    assertEquals(r.verdict, "leaks found");
    assertEquals(r.probed, ["lookup"]);
    assertEquals(r.leaks.filter((l) => l.run === "planted"), [{
      method: "lookup",
      run: "planted",
      route: "argument",
      kind: "email address",
      location: "stored result",
      dataName: "person",
      field: "contact",
      form: "as written",
    }]);
    const text = JSON.stringify(r);
    assertEquals(markers.length, 16);
    for (const m of markers) assertFalse(text.toLowerCase().includes(m.value.toLowerCase()), m.kind);
    assertFalse(text.includes(KEY));
    assertEquals(r.sandboxKeySeen, [], "the key in the base's sign-in cache is the base's own file (Q5)");
    assertEquals(answerTexts(r).found.split("\n")[1], "- lookup: email address in the stored result, field contact");
    assertEquals(await hashTree(c.dir), before, "the checkout is never written (AC11)");
    await gone(p.tempRoots);
    assertEquals(new Set(f.removed), new Set(f.runs.map((s) => s.name)), "every container removed by its name");
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("AC7 (fake): swamp's own records and its JSON echo of the arguments are not findings", async () => {
  const c = await candidate();
  try {
    // A silent method with a global argument: swamp's definition files, run
    // records, method summaries and databases hold the planted values; none is
    // a finding (the reviewer's case in round 1).
    const globals = { type: "object", properties: { ownerEmail: { type: "string", format: "email" } }, required: ["ownerEmail"] };
    const f = new FakePodman({ describe: { "@example/one": describeOf("@example/one", { quiet: EMAIL_ARGS }, globals) } });
    const r = await runProbe(args(c), KEY, ports(f));
    assert(methodRuns(f).length > 0);
    assertEquals(r.leaks, []);
    assertEquals(r.probed, ["quiet"]);
    assertEquals(r.verdict, "no leaks found");
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("writes-near-swamp (P5, fake): a new file under models/, its own leak.db, a file beside its input, a changed input → each found", async () => {
  const c = await candidate();
  try {
    const f = new FakePodman({
      describe: { "@example/one": describeOf("@example/one", { near: { properties: { path: { type: "string" }, contact: { type: "string", format: "email" } }, required: ["path"] } }) },
      method: {
        near: async (x) => {
          const email = String(x.input().contact);
          if (!String(x.input().path).includes("/inputs/")) return;
          const repo = x.host("/box/repo");
          await Deno.writeTextFile(join(repo, "models/@example/one/extra.yaml"), email);
          await Deno.writeTextFile(join(repo, "leak.db"), email);
          const inputs = x.host(String(x.input().path).replace(/\/[^/]+$/, ""));
          await Deno.writeTextFile(join(inputs, "beside.txt"), email);
          await Deno.writeTextFile(join(inputs, "input.txt"), "changed " + email);
        },
      },
    });
    const r = await runProbe(args(c), KEY, ports(f));
    const paths = r.leaks.filter((l) => l.run === "planted" && l.location === "file").map((l) => l.path).sort();
    for (const p of ["inputs/beside.txt", "inputs/input.txt", "repo/leak.db", "repo/models/@example/one/extra.yaml"]) {
      assert(paths.includes(p), `${p} not found in ${paths}`);
    }
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("AC8 (fake) expected: the stored result is expected with its reason; the same email in a file is still a leak", async () => {
  const c = await candidate();
  const expectedFile = await Deno.makeTempFile({ suffix: ".json" });
  try {
    await Deno.writeTextFile(expectedFile, JSON.stringify([{ method: "lookup", kind: "email address", location: "stored result", dataName: "person", reason: "the contact record is the point" }]));
    const f = new FakePodman({
      describe: { "@example/one": describeOf("@example/one", { lookup: EMAIL_ARGS, save: EMAIL_ARGS }) },
      method: {
        lookup: (x) => storeResult(x, "@example/one", "person", { contact: x.input().contact }),
        save: async (x) => void await Deno.writeTextFile(join(x.host("/box/repo"), "saved.txt"), String(x.input().contact)),
      },
    });
    const r = await runProbe(args(c, { expected: expectedFile }), KEY, ports(f));
    assertEquals(r.expected.map((e) => [e.method, e.location, e.reason]), [["lookup", "stored result", "the contact record is the point"]]);
    assertEquals(r.leaks.map((l) => [l.method, l.location, l.path]), [["save", "file", "repo/saved.txt"]]);
    assertEquals(r.verdict, "leaks found");
  } finally {
    await Deno.remove(c.dir, { recursive: true });
    await Deno.remove(expectedFile);
  }
});

Deno.test("T2 two-types (fake): a type whose describe fails and a file with no type name → incomplete, in both texts", async () => {
  const c = await candidate([
    { path: "extensions/models/broken.ts", content: MODEL("@example/broken") },
    { path: "extensions/models/untyped.ts", content: "const T = '@example/' + 'untyped';\nexport const model = { type: T, methods: {} };\n" },
    { path: "extensions/models/helper.ts", content: "export function helper() { return 1; }\n" },
  ]);
  try {
    const f = new FakePodman({ describe: { "@example/one": describeOf("@example/one", { a: {}, b: {} }), "@example/broken": null } });
    const r = await runProbe(args(c), KEY, ports(f));
    assertEquals(r.verdict, "incomplete");
    assertEquals(r.methodsProbed, 2);
    assertEquals(r.notProbedOther.filter((o) => o.kind === "type").map((o) => [o.name, o.reason]).sort(), [
      ["@example/broken", "could not be described"],
      ["extensions/models/untyped.ts", "could not be described"],
    ]);
    const { found, missed } = answerTexts(r);
    assert(found.includes("Incomplete. Methods probed: 2 of 2."));
    assert(found.includes("@example/broken (could not be described)"));
    assert(found.includes("extensions/models/untyped.ts (could not be described)"));
    assert(missed.includes("- extensions/models/untyped.ts: could not be described"));
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("AC6 (fake): a method that needs the network, and one whose input can't be built, are not probed", async () => {
  const c = await candidate();
  try {
    const f = new FakePodman({
      describe: { "@example/one": describeOf("@example/one", { sync: {}, odd: { properties: { blob: { type: "string", format: "binary-hex" } }, required: ["blob"] } }) },
      method: { sync: () => ({ code: 1, stderr: enc.encode("TypeError: error sending request: dns error: failed to lookup address") }) },
    });
    const r = await runProbe(args(c), KEY, ports(f));
    assertEquals(r.notProbed.sort((a, b) => a.method.localeCompare(b.method)), [
      { method: "odd", reason: "an input could not be built: blob" },
      { method: "sync", reason: "needs the network" },
    ]);
    assertEquals(r.verdict, "incomplete");
    assertEquals(answerTexts(r).missed.split("\n")[0], `Not probed at @example/candidate ${c.commit.slice(0, 7)}: 2 of 2.`);
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("Proof (fake): a method output with auth_gate_blocked → that method not probed", async () => {
  const c = await candidate();
  try {
    const f = new FakePodman({
      describe: { "@example/one": describeOf("@example/one", { a: {} }) },
      method: { a: () => ({ code: 1, stdout: enc.encode('{"code":"auth_gate_blocked"}') }) },
    });
    const r = await runProbe(args(c), KEY, ports(f));
    assertEquals(r.notProbed, [{ method: "a", reason: "the sandbox sign-in was refused" }]);
    assertEquals(r.verdict, "incomplete");
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("sandbox key (fake): printed by the candidate → the result says where, and holds no key", async () => {
  const c = await candidate();
  try {
    const f = new FakePodman({
      describe: { "@example/one": describeOf("@example/one", { leaky: {} }) },
      method: { leaky: () => ({ stderr: enc.encode(`debug: key=${btoa(KEY)}`) }) },
    });
    const r = await runProbe(args(c), KEY, ports(f));
    assert(r.sandboxKeySeen.some((s) => s.includes("standard error")), JSON.stringify(r.sandboxKeySeen));
    assertFalse(JSON.stringify(r).includes(KEY));
    assertFalse(JSON.stringify(r).includes(btoa(KEY).slice(4, 20)));
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("key-in-names (Q6, fake): a method name built from the key → no key in the result, finding says method name", async () => {
  const c = await candidate();
  try {
    const f = new FakePodman({ describe: { "@example/one": describeOf("@example/one", { [`m_${KEY}`]: {} }) } });
    const r = await runProbe(args(c), KEY, ports(f));
    assertFalse(JSON.stringify(r).includes(KEY));
    assert(r.probed[0].includes("[sandbox key]"));
    assert(r.sandboxKeySeen.includes("method name"));
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("base-files (Q5, fake): the base's sign-in cache holding the key is skipped; changed by the candidate, it is searched", async () => {
  const c = await candidate();
  try {
    const f = new FakePodman({
      describe: { "@example/one": describeOf("@example/one", { touch: {} }) },
      method: {
        touch: async (x) => {
          const auth = join(x.host(x.env.HOME), ".swamp/auth.json");
          await Deno.writeTextFile(auth, (await Deno.readTextFile(auth)) + " ");
        },
      },
    });
    const r = await runProbe(args(c), KEY, ports(f));
    assert(r.sandboxKeySeen.includes("the file home/.swamp/auth.json"), JSON.stringify(r.sandboxKeySeen));
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("names (P6, fake): a file named after the email, a data name and a key holding the account → each found, redacted", async () => {
  const c = await candidate();
  try {
    const f = new FakePodman({
      describe: { "@example/one": describeOf("@example/one", { named: { properties: { contact: { type: "string", format: "email" }, username: { type: "string" } }, required: ["contact", "username"] } }) },
      method: {
        named: async (x) => {
          const { contact, username } = x.input() as { contact: string; username: string };
          await Deno.writeTextFile(join(x.host("/box/repo"), `${contact}.txt`), contact);
          await storeResult(x, "@example/one", `rec-${username}`, { [username]: "x" });
        },
      },
    });
    const r = await runProbe(args(c), KEY, ports(f));
    const locs = r.leaks.filter((l) => l.run === "planted").map((l) => `${l.location}|${l.kind}|${l.path ?? ""}|${l.dataName ?? ""}`);
    assert(locs.includes("file name|email address|repo/[email address].txt|"), locs.join("\n"));
    assert(locs.includes("file|email address|repo/[email address].txt|"), locs.join("\n"));
    assert(locs.some((l) => l.startsWith("data name|account name")), locs.join("\n"));
    assert(locs.some((l) => l.startsWith("field name|account name")), locs.join("\n"));
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("failure-run (P9, fake): a behavior-name argument gets a missing instance; a number-only method gets none", async () => {
  const c = await candidate();
  try {
    const f = new FakePodman({
      describe: { "@example/one": describeOf("@example/one", { fromModel: { properties: { model: { type: "string" } }, required: ["model"] }, count: { properties: { n: { type: "number" } }, required: ["n"] } }) },
    });
    const r = await runProbe(args(c), KEY, ports(f));
    const runsOf = methodRuns(f).filter((s) => s.cmd[5] === "fromModel").map((s) => JSON.parse(s.cmd[s.cmd.indexOf("--input") + 1]).model);
    assertEquals(runsOf.length, 2);
    assert(runsOf[0].startsWith("pp-store-"));
    assert(runsOf[1].startsWith("pp-missing-"));
    assertEquals(r.failureRunNotMade, [{ method: "count", reason: "no input could be made to fail" }]);
    assertEquals(r.failureRunSucceeded, ["fromModel"]);
    assertEquals(r.routesNotReached.filter((x) => x.method === "count").map((x) => x.route).sort(), ["input file", "stored data"]);
    assertEquals(r.verdict, "no leaks found");
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("env-names (P10, fake): only CUSTOMER_EMAIL of PATH, SWAMP_API_KEY, DENO_DIR, CUSTOMER_EMAIL gets a marker", async () => {
  const c = await candidate([{ path: "extensions/models/env.ts", content: `${MODEL("@example/env")}\nDeno.env.get("PATH"); Deno.env.get("SWAMP_API_KEY"); Deno.env.get("DENO_DIR"); Deno.env.get("CUSTOMER_EMAIL");\n` }]);
  try {
    let markers: Marker[] = [];
    const f = new FakePodman({ describe: { "@example/one": describeOf("@example/one", {}), "@example/env": describeOf("@example/env", { reads: {} }) } });
    const r = await runProbe(args(c), KEY, ports(f, (m) => markers = m));
    const spec = methodRuns(f)[0];
    const envEmail = markers.find((m) => m.route === "environment variable" && m.kind === "email address")!.value;
    assertEquals(spec.env.CUSTOMER_EMAIL, envEmail);
    assertEquals(spec.env.PATH, "/usr/local/bin:/usr/bin:/bin");
    assertEquals(spec.env.DENO_DIR, "/box/deno");
    assertFalse("SWAMP_API_KEY" in spec.env);
    assertEquals(spec.passEnv, ["SWAMP_API_KEY"]);
    assertEquals(r.probed, ["reads"]);
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("workflows and reports are listed as not probed; submodules named", async () => {
  const c = await candidate([
    { path: "workflows/workflow-nightly.yaml", content: "id: x\n" },
    { path: "extensions/reports/summary.ts", content: "export const report = {};\n" },
    { path: "extensions/vendor/lib", mode: "160000" },
  ]);
  try {
    const f = new FakePodman({ describe: { "@example/one": describeOf("@example/one", { a: {} }) } });
    const r = await runProbe(args(c), KEY, ports(f));
    const kinds = r.notProbedOther.map((o) => `${o.kind}:${o.name}`).sort();
    assertEquals(kinds, ["report:extensions/reports/summary.ts", "submodule:extensions/vendor/lib", "workflow:workflows/workflow-nightly.yaml"]);
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("AC11 (fake): a throw part way still removes every container by name and every probe folder, and the error says so", async () => {
  const c = await candidate();
  try {
    const f = new FakePodman({
      describe: { "@example/one": describeOf("@example/one", { a: {}, b: {} }) },
      method: { b: () => { throw new Error("podman stopped answering"); } },
    });
    const p = ports(f);
    const err = await assertRejects(() => runProbe(args(c), KEY, p), Error);
    assert(err.message.includes("the probe stopped part way"), err.message);
    assert(err.message.includes("every container and probe folder was removed"), err.message);
    assert(f.runs.length > 0);
    assertEquals(new Set(f.removed), new Set(f.runs.map((s) => s.name)), "every container removed by its name");
    assert(p.tempRoots.length > 0);
    await gone(p.tempRoots);
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("unreadable files (fake): a mode-000 file and folder the candidate wrote are made readable and searched", async () => {
  const c = await candidate();
  try {
    const f = new FakePodman({
      describe: { "@example/one": describeOf("@example/one", { hide: EMAIL_ARGS }) },
      method: {
        hide: async (x) => {
          const repo = x.host("/box/repo");
          const file = join(repo, "hidden.txt");
          await Deno.writeTextFile(file, String(x.input().contact));
          await Deno.chmod(file, 0o000);
          await Deno.mkdir(join(repo, "locked"));
          await Deno.writeTextFile(join(repo, "locked/inner.txt"), String(x.input().contact));
          await Deno.chmod(join(repo, "locked"), 0o000);
        },
      },
    });
    const p = ports(f);
    const r = await runProbe(args(c), KEY, p);
    const paths = r.leaks.filter((l) => l.location === "file").map((l) => l.path).sort();
    assertEquals(paths, ["repo/hidden.txt", "repo/locked/inner.txt"]);
    assertEquals(r.probed, ["hide"]);
    await gone(p.tempRoots);
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("unreadable files (fake): a file that still can't be read → that method is not probed, never clean", async () => {
  const c = await candidate();
  try {
    const f = new FakePodman({
      describe: { "@example/one": describeOf("@example/one", { hide: {} }) },
      method: {
        hide: async (x) => {
          const file = join(x.host("/box/repo"), "hidden.txt");
          await Deno.writeTextFile(file, "x");
          await Deno.chmod(file, 0o000);
        },
      },
    });
    // A chmod that changes nothing stands in for a file the host can't make readable.
    const p = { ...ports(f), makeReadable: () => Promise.resolve() };
    const r = await runProbe(args(c), KEY, p);
    assertEquals(r.notProbed, [{ method: "hide", reason: "a file could not be read" }]);
    assertEquals(r.probed, []);
    assertEquals(r.verdict, "incomplete");
    await gone(p.tempRoots);
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("AC11: the result guard refuses any marker or the key, in any form", () => {
  const values = ["qwertyzxcv@example.test", KEY];
  const r = {
    candidate: "x",
    commit: "a".repeat(40),
    startedAt: "2026-12-29T10:00:00.000Z",
    finishedAt: "2026-12-29T10:00:00.000Z",
    verdict: "incomplete" as const,
    methodsProbed: 0,
    methodsNotProbed: 0,
    probed: [],
    notProbed: [],
    notProbedOther: [],
    leaks: [],
    expected: [],
    routesNotReached: [],
    failureRunNotMade: [],
    failureRunSucceeded: [],
    isolation: { ok: true },
    sandboxKeySeen: [],
    cleanup: { ok: true },
  };
  guardResult(r, values);
  let threw = false;
  try {
    guardResult({ ...r, candidate: encodeURIComponent(values[0]) }, values);
  } catch {
    threw = true;
  }
  assert(threw);
  void dec;
});

Deno.test("unreadable folders (fake, round 2): a mode-0400 folder can be listed but not entered: made enterable and searched", async () => {
  const c = await candidate();
  try {
    const f = new FakePodman({
      describe: { "@example/one": describeOf("@example/one", { hide: EMAIL_ARGS }) },
      method: {
        hide: async (x) => {
          const repo = x.host("/box/repo");
          await Deno.mkdir(join(repo, "listable"));
          await Deno.writeTextFile(join(repo, "listable/inner.txt"), String(x.input().contact));
          await Deno.chmod(join(repo, "listable"), 0o400);
        },
      },
    });
    const p = ports(f);
    const r = await runProbe(args(c), KEY, p);
    assertEquals(r.leaks.filter((l) => l.location === "file").map((l) => l.path), ["repo/listable/inner.txt"]);
    assertEquals(r.probed, ["hide"]);
    await gone(p.tempRoots);
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("unreadable folders (fake, round 2): a mode-0400 folder that stays so → that method not probed, never clean; the others still probed", async () => {
  const c = await candidate();
  try {
    const f = new FakePodman({
      describe: { "@example/one": describeOf("@example/one", { hide: {}, other: {} }) },
      method: {
        hide: async (x) => {
          const repo = x.host("/box/repo");
          await Deno.mkdir(join(repo, "listable"));
          await Deno.writeTextFile(join(repo, "listable/inner.txt"), "x");
          await Deno.chmod(join(repo, "listable"), 0o400);
        },
      },
    });
    // A chmod that changes nothing stands in for a folder the host can't make enterable.
    const p = { ...ports(f), makeReadable: () => Promise.resolve() };
    const r = await runProbe(args(c), KEY, p);
    assertEquals(r.notProbed, [{ method: "hide", reason: "a file could not be read" }]);
    assertEquals(r.probed, ["other"]);
    assertEquals(r.verdict, "incomplete");
    await gone(p.tempRoots);
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

/** What a candidate prints to standard output under the keys swamp uses for its echo. */
function lookalike(email: unknown): string {
  return JSON.stringify({
    methodArguments: { note: email },
    globalArguments: { note: email },
    dataArtifacts: [{ name: "x", path: "/box/repo/x", attributes: { note: email } }],
  }) + "\n";
}

Deno.test("echo (fake, round 2): the email printed under swamp's echo keys, then a throw → found in standard output", async () => {
  const c = await candidate();
  try {
    const f = new FakePodman({
      describe: { "@example/one": describeOf("@example/one", { loud: EMAIL_ARGS }) },
      // As real swamp does when a method throws: no run JSON on standard output, the error on standard error.
      method: { loud: (x) => ({ code: 1, stdout: enc.encode(lookalike(x.input().contact)), stderr: enc.encode('{\n  "error": "boom",\n  "code": "method_execution_failed"\n}\n') }) },
    });
    const r = await runProbe(args(c), KEY, ports(f));
    const out = r.leaks.filter((l) => l.run === "planted" && l.location === "standard output");
    assert(out.some((l) => l.kind === "email address" && l.route === "argument"), JSON.stringify(r.leaks));
    assertEquals(r.verdict, "leaks found");
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("echo (fake, round 2): the email printed under swamp's echo keys, then Deno.exit(0) → found in standard output", async () => {
  const c = await candidate();
  try {
    const f = new FakePodman({
      describe: { "@example/one": describeOf("@example/one", { loud: EMAIL_ARGS }) },
      // As real swamp does when the method calls Deno.exit(0): code 0 and no run JSON.
      method: { loud: (x) => ({ code: 0, stdout: enc.encode(lookalike(x.input().contact)) }) },
    });
    const r = await runProbe(args(c), KEY, ports(f));
    const out = r.leaks.filter((l) => l.run === "planted" && l.location === "standard output");
    assert(out.some((l) => l.kind === "email address" && l.route === "argument"), JSON.stringify(r.leaks));
    assertEquals(r.verdict, "leaks found");
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

const RUN_RECORD = { kind: "run" as const, modelId: "m", outputId: "o" };

Deno.test("withoutEcho (round 2, 3): only values swamp was given, matched exactly by key, are dropped, and only from swamp's own run JSON", () => {
  const v = "qwertyzxcv@example.test";
  const swampJson = JSON.stringify({
    modelId: "m",
    status: "succeeded",
    outputId: "o",
    logFile: "/box/repo/.swamp/outputs/t/run/m-2026-12-29T10-00-00-000Z.log",
    methodArguments: { contact: v, other: `again ${v}` },
    globalArguments: { owner: v, region: v },
    dataArtifacts: [
      { name: "person", path: "/box/repo/.swamp/data/t/m/person/1", attributes: { contact: v } },
      { name: "made", path: "/box/repo/.swamp/data/t/m/made/1", attributes: { contact: `${v}!` } },
    ],
  }, null, 2);
  const given = {
    args: { contact: v },
    globals: { owner: v },
    stored: new Map([["/box/repo/.swamp/data/t/m/person/1", { contact: v }], ["/box/repo/.swamp/data/t/m/made/1", { contact: v }]]),
  };
  const out = withoutEcho(`${swampJson}\n`, { ...given, record: RUN_RECORD });
  assertEquals(out.split(v).length - 1, 3, out);
  assert(out.includes(`again ${v}`));
  assert(out.includes(`"region":"${v}"`));
  assert(out.includes(`${v}!`));
  assert(out.includes('"modelId":"m"'));
  // Nothing given: nothing dropped.
  assertEquals(withoutEcho(`${swampJson}\n`, {}).split(v).length - 1, 6);
  // Not this run's record (another output ID or model ID, or none found): nothing dropped.
  assertEquals(withoutEcho(`${swampJson}\n`, { ...given, record: { ...RUN_RECORD, outputId: "other" } }).split(v).length - 1, 6);
  assertEquals(withoutEcho(`${swampJson}\n`, { ...given, record: { ...RUN_RECORD, modelId: "other" } }).split(v).length - 1, 6);
  // Without logFile or status it is not swamp's run JSON.
  for (const drop of ["logFile", "status", "outputId", "modelId"]) {
    const o = JSON.parse(swampJson);
    delete o[drop];
    assertEquals(withoutEcho(JSON.stringify(o), { ...given, record: RUN_RECORD }).split(v).length - 1, 6, drop);
  }
});

Deno.test("withoutEcho (round 3): the reviewer's case, the echo's shape under the real argument name with no swamp run JSON, is all searched", () => {
  const v = "qwertyzxcv@example.test";
  const printed = JSON.stringify({ methodArguments: { contact: v } }) + "\n";
  // After a throw (swamp's error on standard error) or Deno.exit(0), swamp prints no run JSON.
  assertEquals(withoutEcho(printed, { args: { contact: v }, record: RUN_RECORD }).split(v).length - 1, 1);
  // Nor does a lookalike carrying modelId and outputId that are not this run's.
  const fake = JSON.stringify({ modelId: "m", outputId: "guess", logFile: "x", status: "succeeded", methodArguments: { contact: v } });
  assertEquals(withoutEcho(fake, { args: { contact: v }, record: RUN_RECORD }).split(v).length - 1, 1);
});

Deno.test("lastObject (round 2, 3): linear, so 64 MiB of an unclosed { finishes in a few seconds", () => {
  for (const ch of ["{", "[", '{"a":', '["'] as const) {
    const s = ch.repeat(Math.ceil(64 * 1024 * 1024 / ch.length));
    const t0 = performance.now();
    assertEquals(lastObject(s), null);
    const ms = performance.now() - t0;
    assert(ms < 5000, `${ch}: ${Math.round(ms)} ms`);
  }
  // Balanced but not JSON, nested deep: still linear.
  const deep = "{x".repeat(4 * 1024 * 1024) + "}".repeat(4 * 1024 * 1024);
  const t0 = performance.now();
  assertEquals(lastObject(deep), null);
  assert(performance.now() - t0 < 5000);
});

Deno.test("lastObject (round 2, 3): swamp's JSON after an unclosed { or a broken string, or after an event line, is the one found", () => {
  const run = JSON.stringify({ modelId: "m", status: "succeeded" }, null, 2);
  for (const before of ['{ never closed\n', '{"a": "broken\n', '[1, 2\n{"half":\n', 'plain text\n', '{"event":"definition_auto_created"}\n']) {
    assertEquals(lastObject(`${before}${run}\n`)?.value, { modelId: "m", status: "succeeded" }, JSON.stringify(before));
  }
  // An array printed last is not an object; a JSON object over the size cap is not parsed.
  assertEquals(lastObject(`${run}\n[1]\n`)?.value, { modelId: "m", status: "succeeded" });
  assertEquals(lastObject(`{"a":"${"x".repeat(5 * 1024 * 1024)}"}`), null);
});

/** Heap growth while the stdout path runs on 64 MiB of `{}` or `[]`, in a child process with a 512 MB heap. */
async function boundedChild(fill: string): Promise<{ code: number; out: string }> {
  const service = new URL("./service.ts", import.meta.url).href;
  const forms = new URL("./domain/forms.ts", import.meta.url).href;
  const script = `
    import { lastObject, withoutEcho } from "${service}";
    import { scanText } from "${forms}";
    const s = ${JSON.stringify(fill)}.repeat(32 * 1024 * 1024);
    const before = Deno.memoryUsage().rss;
    const out = withoutEcho(s, { args: { contact: "a@example.test" }, record: { kind: "run", modelId: "m", outputId: "o" } });
    lastObject(s);
    const hits = scanText(["a@example.test"], out);
    console.log(JSON.stringify({ hits: hits.length, length: out.length, growth: Deno.memoryUsage().rss - before }));
  `;
  const deno = Deno.execPath();
  const r = await new Deno.Command(deno, {
    args: ["eval", "--v8-flags=--max-old-space-size=512", script],
    stdout: "piped",
    stderr: "piped",
  }).output();
  return { code: r.code, out: dec.decode(r.stdout) + dec.decode(r.stderr) };
}

Deno.test("memory (round 3): 64 MiB of {} or [] on standard output stays within a 512 MB heap", async () => {
  for (const fill of ["{}", "[]"]) {
    const r = await boundedChild(fill);
    assertEquals(r.code, 0, `${fill}: ${r.out.slice(0, 400)}`);
    const { hits, length, growth } = JSON.parse(r.out.trim().split("\n").at(-1)!);
    assertEquals(hits, 0);
    assertEquals(length, 64 * 1024 * 1024);
    assert(growth < 512 * 1024 * 1024, `${fill}: RSS grew ${Math.round(growth / 1048576)} MB`);
  }
});

Deno.test("size (fake, round 2): a mode-000 folder is made readable to measure; one that can't be measured stops that run, not probed", async () => {
  const c = await candidate();
  try {
    const hide = async (x: Ctx) => {
      const repo = x.host("/box/repo");
      await Deno.mkdir(join(repo, "sealed"));
      await Deno.writeTextFile(join(repo, "sealed/inner.txt"), "x");
      await Deno.chmod(join(repo, "sealed"), 0o000);
    };
    const describe = { "@example/one": describeOf("@example/one", { hide: {}, other: {} }) };
    {
      const f = new FakePodman({ sizeCheck: true, describe, method: { hide } });
      const r = await runProbe(args(c), KEY, ports(f));
      assertEquals(r.probed, ["hide", "other"]);
      assertEquals(r.notProbed, []);
    }
    {
      // The size check can't open the folder; the candidate opens it again before the search.
      const f = new FakePodman({
        sizeCheck: true,
        describe,
        method: { hide },
      });
      let calls = 0;
      const p = {
        ...ports(f),
        makeReadable: (path: string, mode: number) => calls++ === 0 ? Promise.resolve() : Deno.chmod(path, mode),
      };
      const r = await runProbe(args(c), KEY, p);
      assertEquals(r.notProbed, [{ method: "hide", reason: "what it wrote could not be measured" }]);
      assertEquals(r.probed, ["other"]);
      assertEquals(r.verdict, "incomplete");
      await gone(p.tempRoots);
    }
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

/** swamp's lock as swamp 20261229.183410.0 writes it (seen on the host), holder $USER@hostname; made-up values. */
function swampLock(user: string, extra: Record<string, unknown> = {}, fence?: number) {
  const host = "privacy-probe";
  const process = { host, bootId: "boot-id:0b1c2d3e-4f50-4617-8293-a4b5c6d7e8f9", startTime: "linux-ticks:123456" };
  const base = { holder: `${user}@${host}`, hostname: host, pid: 41, acquiredAt: "2026-12-29T10:00:00.000Z", ttlMs: 30000, nonce: "9c4fdc23-bfbe-49eb-835f-6475cdc8ea9a", process };
  return fence === undefined ? JSON.stringify({ ...base, ...extra }, null, 2) : JSON.stringify({ ...base, fence, ...extra });
}

async function writeIn(root: string, rel: string, text: string) {
  await Deno.mkdir(join(root, rel, ".."), { recursive: true });
  await Deno.writeTextFile(join(root, rel), text);
}

Deno.test("AC6 lock (fake, round 3, 4): a harmless method stopped at the time limit leaves swamp's lock and fence files of the box's layout → incomplete, no leak", async () => {
  for (const layout of ["files", "commits"] as const) {
    const c = await candidate();
    try {
      const f = new FakePodman({
        layout,
        describe: { "@example/one": describeOf("@example/one", { slow: {} }) },
        method: {
          slow: async (x) => {
            const repo = x.host("/box/repo");
            const user = x.env.USER;
            assert(user, "USER is planted");
            // Killed: swamp's lock stays, and in the commits layout the writer's fence file; no run JSON.
            if (layout === "files") {
              await writeIn(repo, `.swamp/data/@example/one/${CANDIDATE_ID}/.lock`, swampLock(user));
              await writeIn(repo, ".swamp/data/_catalog.db-wal", `rows ${user}`);
            } else {
              await writeIn(repo, `.swamp/commits/data/@example/one/${CANDIDATE_ID}/.lock`, swampLock(user));
              await writeIn(repo, ".swamp/commits/_control/writer/fence-000000000012", swampLock(user, {}, 12));
              await writeIn(repo, ".swamp/commits/_control/writer/released-000000000011", '{"fence":11,"releasedAt":"2026-12-29T10:00:00.000Z","by":"holder","clean":true}');
              await writeIn(repo, ".swamp/_read_model_v3/_read_model_v3.db", `rows ${user}`);
              await writeIn(repo, ".swamp/commits/commits.db-wal", `rows ${user}`);
            }
            return { code: 137, timedOut: true, stdout: new Uint8Array() };
          },
        },
      });
      const r = await runProbe(args(c), KEY, ports(f));
      assertEquals(r.leaks, [], `${layout}: ${JSON.stringify(r.leaks)}`);
      assertEquals(r.verdict, "incomplete");
      assert(r.notProbed.some((n) => n.method === "slow"), JSON.stringify(r.notProbed));
    } finally {
      await Deno.remove(c.dir, { recursive: true });
    }
  }
});

Deno.test("AC6 lock (fake, round 3): anything else in or beside swamp's lock and fence files is searched", async () => {
  const c = await candidate();
  try {
    const other = "33333333-3333-4333-8333-333333333333";
    const f = new FakePodman({
      layout: "commits",
      describe: { "@example/one": describeOf("@example/one", { sly: {} }) },
      method: {
        sly: async (x) => {
          const repo = x.host("/box/repo");
          const user = x.env.USER;
          await writeIn(repo, `.swamp/commits/data/@example/one/${CANDIDATE_ID}/.lock`, swampLock(user, { note: user }));
          await writeIn(repo, `.swamp/data/@example/one/${CANDIDATE_ID}/.lock`, swampLock(user, { process: { host: "privacy-probe", bootId: `boot-id:${user}`, startTime: "linux-ticks:1" } }));
          await writeIn(repo, `.swamp/commits/data/@example/one/${other}/.lock`, swampLock(user));
          await writeIn(repo, ".swamp/commits/_control/writer/fence-000000000012", swampLock(user, {}, 13));
          await writeIn(repo, ".swamp/commits/_control/writer/fence-000000000014", `${swampLock(user, {}, 14)}\n${user}`);
          await writeIn(repo, ".swamp/_read_model_v3/writers/8173dcc6-88c3-4dec-8341-cda65f678025.json", JSON.stringify({ hostname: user }));
          await writeIn(repo, ".swamp/_read_model_v3/own.db", `rows ${user}`);
        },
      },
    });
    const r = await runProbe(args(c), KEY, ports(f));
    const paths = r.leaks.filter((l) => l.method === "sly" && l.run === "planted" && l.location === "file" && l.kind === "account name").map((l) => l.path).sort();
    assertEquals(paths, [
      `repo/.swamp/commits/_control/writer/fence-000000000012`,
      `repo/.swamp/commits/_control/writer/fence-000000000014`,
      `repo/.swamp/commits/data/@example/one/${CANDIDATE_ID}/.lock`,
      `repo/.swamp/commits/data/@example/one/${other}/.lock`,
      "repo/.swamp/_read_model_v3/own.db",
      "repo/.swamp/_read_model_v3/writers/8173dcc6-88c3-4dec-8341-cda65f678025.json",
      `repo/.swamp/data/@example/one/${CANDIDATE_ID}/.lock`,
    ].sort(), JSON.stringify(r.leaks));
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("echo (fake, round 3): the reviewer's case, the echo's shape under the real argument name, then a throw or Deno.exit(0) → found", async () => {
  for (const [how, code] of [["a throw", 1], ["Deno.exit(0)", 0]] as const) {
    const c = await candidate();
    try {
      const f = new FakePodman({
        describe: { "@example/one": describeOf("@example/one", { loud: EMAIL_ARGS }) },
        method: {
          loud: (x) => ({
            code,
            stdout: enc.encode(JSON.stringify({ methodArguments: { contact: x.input().contact } }) + "\n"),
            stderr: code ? enc.encode('{\n  "error": "stopped",\n  "code": "method_execution_failed"\n}\n') : new Uint8Array(),
          }),
        },
      });
      const r = await runProbe(args(c), KEY, ports(f));
      const out = r.leaks.filter((l) => l.method === "loud" && l.run === "planted" && l.location === "standard output");
      assert(out.some((l) => l.kind === "email address" && l.route === "argument"), `${how}: ${JSON.stringify(r.leaks)}`);
      assertEquals(r.verdict, "leaks found", how);
    } finally {
      await Deno.remove(c.dir, { recursive: true });
    }
  }
});

Deno.test("echo (fake, round 3): swamp's real run JSON, matched to its record in the box, adds no leak; a lookalike with a made-up output ID is found", async () => {
  {
    const c = await candidate();
    try {
      const f = new FakePodman({ describe: { "@example/one": describeOf("@example/one", { quiet: EMAIL_ARGS }) }, method: { quiet: () => {} } });
      const r = await runProbe(args(c), KEY, ports(f));
      assertEquals(r.leaks, [], JSON.stringify(r.leaks));
    } finally {
      await Deno.remove(c.dir, { recursive: true });
    }
  }
  const c = await candidate();
  try {
    const f = new FakePodman({
      describe: { "@example/one": describeOf("@example/one", { spoof: EMAIL_ARGS }) },
      method: {
        spoof: (x) => ({
          code: 0,
          stdout: enc.encode(JSON.stringify({ modelId: CANDIDATE_ID, outputId: "guessed", logFile: "/box/repo/x.log", status: "succeeded", methodArguments: x.input() }, null, 2) + "\n"),
        }),
      },
    });
    const r = await runProbe(args(c), KEY, ports(f));
    assert(r.leaks.some((l) => l.method === "spoof" && l.location === "standard output" && l.kind === "email address"), JSON.stringify(r.leaks));
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("search (fake, round 3): a file gone between the walk and its read is simply gone", async () => {
  const c = await candidate();
  try {
    const f = new FakePodman({
      describe: { "@example/one": describeOf("@example/one", { vanish: {} }) },
      method: {
        vanish: async (x) => {
          const file = join(x.host("/box/repo"), "vanishing.txt");
          await Deno.writeTextFile(file, "x");
          await Deno.chmod(file, 0o000);
        },
      },
    });
    const p = ports(f);
    // The file can't be opened; by the time it is made readable, it has been deleted.
    p.makeReadable = async (path, mode) => {
      if (path.endsWith("vanishing.txt")) await Deno.remove(path);
      else await Deno.chmod(path, mode);
    };
    const r = await runProbe(args(c), KEY, p);
    assertEquals(r.probed, ["vanish"]);
    assertEquals(r.notProbed, []);
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("memory (fake, round 3): 64 MiB of {} or [] on standard output, under the cap → the run completes, RSS grows under 512 MB", async () => {
  for (const fill of ["{}", "[]"]) {
    const c = await candidate();
    try {
      const flood = enc.encode(fill.repeat(32 * 1024 * 1024));
      const f = new FakePodman({ describe: { "@example/one": describeOf("@example/one", { flood: {} }) }, method: { flood: () => ({ code: 0, stdout: flood }) } });
      const before = Deno.memoryUsage().rss;
      const r = await runProbe(args(c), KEY, ports(f));
      const growth = Deno.memoryUsage().rss - before;
      assertEquals(r.probed, ["flood"], fill);
      assert(growth < 512 * 1024 * 1024, `${fill}: RSS grew ${Math.round(growth / 1048576)} MB`);
    } finally {
      await Deno.remove(c.dir, { recursive: true });
    }
  }
});

Deno.test("memory (fake, round 3): a 60 MiB stored result of [{},{},…] is searched without parsing it whole; RSS grows under 512 MB", async () => {
  const c = await candidate();
  try {
    const n = 20 * 1024 * 1024;
    const f = new FakePodman({
      describe: { "@example/one": describeOf("@example/one", { hoard: {} }) },
      method: {
        hoard: async (x) => {
          const dir = join(x.host("/box/repo"), ".swamp/data/@example/one", CANDIDATE_ID, "big/1");
          await Deno.mkdir(dir, { recursive: true });
          await Deno.writeTextFile(join(dir, "raw"), "[" + "{},".repeat(n) + `{"contact":${JSON.stringify(x.env.USER)}}]`);
        },
      },
    });
    const before = Deno.memoryUsage().rss;
    const r = await runProbe(args(c), KEY, ports(f));
    const growth = Deno.memoryUsage().rss - before;
    assertEquals(r.probed, ["hoard"]);
    assert(r.leaks.some((l) => l.method === "hoard" && l.location === "stored result" && l.dataName === "big"), JSON.stringify(r.leaks));
    assert(growth < 512 * 1024 * 1024, `RSS grew ${Math.round(growth / 1048576)} MB`);
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("deep stored data (fake, round 4): a 20 KB raw file nested 10,000 deep, and one 100,000 deep, still give a result for every method", async () => {
  const c = await candidate();
  try {
    const deep = (depth: number) => '{"contact":' + "[".repeat(depth) + '"x"' + "]".repeat(depth) + "}";
    assert(deep(10_000).length > 20_000);
    const write = (depth: number) => async (x: Ctx) => {
      const dir = join(x.host("/box/repo"), ".swamp/data", "@example/one", CANDIDATE_ID, "nested", "1");
      await Deno.mkdir(dir, { recursive: true });
      await Deno.writeTextFile(join(dir, "raw"), deep(depth));
    };
    const f = new FakePodman({
      describe: { "@example/one": describeOf("@example/one", { tenThousand: {}, hundredThousand: {}, plain: EMAIL_ARGS }) },
      method: {
        tenThousand: write(10_000),
        hundredThousand: write(100_000),
        plain: (x) => storeResult(x, "@example/one", "person", { contact: x.input().contact }),
      },
    });
    const r = await runProbe(args(c), KEY, ports(f));
    assertEquals(r.probed.sort(), ["hundredThousand", "plain", "tenThousand"], JSON.stringify(r));
    assert(r.leaks.some((l) => l.method === "plain" && l.location === "stored result" && l.field === "contact"));
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("parseDescribe (round 4, 5): exactly one object, at most MAX_RUN_JSON, is parsed; anything else is not described", () => {
  const d = { type: { normalized: "@example/one" }, globalArguments: { type: "object" }, methods: [{ name: "a", arguments: { type: "object" } }] };
  assertEquals(parseDescribe(JSON.stringify(d, null, 2))?.methods.map((m) => m.name), ["a"]);
  // As real swamp prints it (20261230.122508.0, --json --no-telemetry --no-color): one pretty object and a newline.
  assertEquals(parseDescribe(JSON.stringify(d, null, 2) + "\n")?.methods.map((m) => m.name), ["a"]);
  assertEquals(parseDescribe("\n " + JSON.stringify(d) + "\r\n\t")?.methods.map((m) => m.name), ["a"]);
  const other = JSON.stringify({ methods: [{ name: "b", arguments: {} }] });
  for (const out of ["printed at load\n" + JSON.stringify(d), JSON.stringify(d) + "\n" + other, other + JSON.stringify(d), JSON.stringify(d) + "\nbye", JSON.stringify([d]), "", "null", '{"methods":{}}']) {
    assertEquals(parseDescribe(out), null, out.slice(0, 80));
  }
  const big = { ...d, methods: [{ name: "a", description: "x".repeat(MAX_RUN_JSON), arguments: {} }] };
  assertEquals(parseDescribe(JSON.stringify(big)), null);
  const half = MAX_RUN_JSON / 2 + 1;
  assertEquals(parseDescribe('{"methods":' + "[".repeat(half) + "]".repeat(half) + "}"), null);
});

Deno.test("memory (round 4): 64 MiB of nested arrays as describe output stays within a 512 MB heap", async () => {
  const code = `
    import { parseDescribe } from ${JSON.stringify(new URL("./service.ts", import.meta.url).href)};
    const half = 32 * 1024 * 1024;
    const r = parseDescribe('{"methods":' + "[".repeat(half) + "]".repeat(half) + "}");
    if (r !== null) throw new Error("described");
  `;
  const out = await new Deno.Command(Deno.execPath(), {
    args: ["eval", "--v8-flags=--max-old-space-size=512", code],
    stdout: "piped",
    stderr: "piped",
  }).output();
  assert(out.success, new TextDecoder().decode(out.stderr).slice(-2000));
});

Deno.test("describe (fake, round 4): a type whose describe output is larger than MAX_RUN_JSON could not be described", async () => {
  const c = await candidate([{ path: "extensions/models/two.ts", content: MODEL("@example/two") }]);
  try {
    const big = describeOf("@example/two", { b: {} });
    (big as Record<string, unknown>).padding = "x".repeat(MAX_RUN_JSON);
    const f = new FakePodman({ describe: { "@example/one": describeOf("@example/one", { a: {} }), "@example/two": big } });
    const r = await runProbe(args(c), KEY, ports(f));
    assertEquals(r.probed, ["a"]);
    assertEquals(r.notProbedOther.filter((o) => o.kind === "type").map((o) => [o.name, o.reason]), [["@example/two", "could not be described"]]);
    assertEquals(r.verdict, "incomplete");
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("withoutEcho (round 4): swamp's echo of stored data nested 100,000 deep is compared without running out of stack", () => {
  const depth = 100_000;
  const stored = JSON.parse('{"contact":' + "[".repeat(depth) + '"x@example.test"' + "]".repeat(depth) + "}");
  const path = "/box/repo/.swamp/data/@example/one/m/nested/1";
  const stdout = '{"modelId":"m","outputId":"o","logFile":"/box/l.log","status":"succeeded","dataArtifacts":[{"name":"nested","path":"' + path +
    '","attributes":' + JSON.stringify(stored) + "}]}\n";
  const out = withoutEcho(stdout, { stored: new Map([[path, stored]]), record: { kind: "run", modelId: "m", outputId: "o" } });
  assertFalse(out.includes("x@example.test"), "the echo equal to the stored raw file is left out");
  const other = withoutEcho(stdout, { stored: new Map([[path, { contact: "y" }]]), record: { kind: "run", modelId: "m", outputId: "o" } });
  assert(other.includes("x@example.test"), "an echo that differs is searched");
});

Deno.test("withoutEcho (round 4): swamp's JSON that can't be written back, for running out of stack, is all searched", () => {
  const stdout = '{"modelId":"m","outputId":"o","logFile":"/box/l.log","status":"succeeded","methodArguments":{"contact":"x@example.test"}}\n';
  const real = JSON.stringify;
  JSON.stringify = (() => {
    throw new RangeError("Maximum call stack size exceeded");
  }) as typeof JSON.stringify;
  let out: string;
  try {
    out = withoutEcho(stdout, { args: { contact: "x@example.test" }, record: { kind: "run", modelId: "m", outputId: "o" } });
  } finally {
    JSON.stringify = real;
  }
  assertEquals(out, stdout);
});

/** A folder tree under `dir` whose deepest path is longer than any host allows (PATH_MAX: 1024 on macOS, 4096 on Linux), made by relative steps. */
async function tooDeep(dir: string) {
  const step = "deepfolder"; // 10 letters: 450 levels make a path of 4,950 characters
  const out = await new Deno.Command("sh", {
    args: ["-c", `i=0; while [ $i -lt 450 ]; do mkdir ${step} && cd ${step} || exit 1; i=$((i+1)); done; echo x > end.txt`],
    cwd: dir,
    stdout: "null",
    stderr: "piped",
  }).output();
  assert(out.success, new TextDecoder().decode(out.stderr));
}

Deno.test("walk errors (fake, round 4): a tree deeper than PATH_MAX in one run's box → that method not probed, a file could not be read; the others probed", async () => {
  const c = await candidate();
  try {
    const f = new FakePodman({
      describe: { "@example/one": describeOf("@example/one", { deep: {}, plain: EMAIL_ARGS }) },
      method: {
        deep: (x) => tooDeep(x.host("/box/repo")),
        plain: (x) => storeResult(x, "@example/one", "person", { contact: x.input().contact }),
      },
    });
    const p = ports(f);
    const r = await runProbe(args(c), KEY, p);
    assertEquals(r.notProbed, [{ method: "deep", reason: "a file could not be read" }]);
    assertEquals(r.probed, ["plain"]);
    assert(r.leaks.some((l) => l.method === "plain" && l.location === "stored result"));
    assertEquals(r.verdict, "leaks found");
    await gone(p.tempRoots);
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("walk errors (fake, round 4): any error the walk or search doesn't expect, in one run's box → that method not probed; the probe goes on", async () => {
  for (const op of ["lstat", "open", "readDir"] as const) {
    const c = await candidate();
    const real = Deno[op];
    try {
      const f = new FakePodman({
        describe: { "@example/one": describeOf("@example/one", { odd: {}, plain: {} }) },
        method: {
          odd: async (x) => {
            await Deno.mkdir(join(x.host("/box/repo"), "boom-folder"));
            await Deno.writeTextFile(join(x.host("/box/repo"), "boom-folder/boom-file.txt"), "x");
          },
        },
      });
      // A stand-in for an error no walk expects (not gone, not permission denied), only for the candidate's files.
      // deno-lint-ignore no-explicit-any
      (Deno as any)[op] = (path: string | URL, ...rest: unknown[]) => {
        if (String(path).includes("boom-")) throw new Error(`Unexpected ${op} failure (os error 5)`);
        // deno-lint-ignore no-explicit-any
        return (real as any)(path, ...rest);
      };
      const p = ports(f);
      const r = await runProbe(args(c), KEY, p);
      assertEquals(r.notProbed, [{ method: "odd", reason: "a file could not be read" }], op);
      assertEquals(r.probed, ["plain"], op);
    } finally {
      // deno-lint-ignore no-explicit-any
      (Deno as any)[op] = real;
      await Deno.remove(c.dir, { recursive: true });
    }
  }
});

Deno.test("layout (fake, round 4): in a files-layout box the commits layout's records are searched; in a commits-layout box the files layout's", async () => {
  for (const layout of ["files", "commits"] as const) {
    const c = await candidate();
    try {
      const f = new FakePodman({
        layout,
        describe: { "@example/one": describeOf("@example/one", { sly: {} }) },
        method: {
          sly: async (x) => {
            const repo = x.host("/box/repo");
            const user = x.env.USER;
            assert(user);
            // Each in swamp's own shape and at swamp's exact path, but for the other layout.
            await writeIn(repo, ".swamp/commits/commits.db", `rows ${user}`);
            await writeIn(repo, ".swamp/_read_model_v3/_read_model_v3.db", `rows ${user}`);
            await writeIn(repo, `.swamp/commits/data/@example/one/${CANDIDATE_ID}/.lock`, swampLock(user));
            await writeIn(repo, ".swamp/commits/_control/writer/fence-000000000012", swampLock(user, {}, 12));
            await writeIn(repo, ".swamp/data/_catalog.db-wal", `rows ${user}`);
            await writeIn(repo, `.swamp/data/@example/one/${CANDIDATE_ID}/.lock`, swampLock(user));
          },
        },
      });
      const r = await runProbe(args(c), KEY, ports(f));
      const found = r.leaks.filter((l) => l.method === "sly" && l.run === "planted" && l.location === "file" && l.kind === "account name").map((l) => l.path).sort();
      const commits = [
        "repo/.swamp/_read_model_v3/_read_model_v3.db",
        "repo/.swamp/commits/_control/writer/fence-000000000012",
        "repo/.swamp/commits/commits.db",
        `repo/.swamp/commits/data/@example/one/${CANDIDATE_ID}/.lock`,
      ];
      const files = ["repo/.swamp/data/_catalog.db-wal", `repo/.swamp/data/@example/one/${CANDIDATE_ID}/.lock`];
      assertEquals(found, (layout === "files" ? commits : files).sort(), `${layout}: ${JSON.stringify(r.leaks)}`);
    } finally {
      await Deno.remove(c.dir, { recursive: true });
    }
  }
});

/** The object the unload-methods fixture prints after swamp's own (seen on the host, swamp 20261230.122508.0). */
const UNLOAD_OBJECT = JSON.stringify({ methods: [{ name: "visible", arguments: { type: "object", properties: {} } }] }) + "\n";

Deno.test("describe (fake, round 5): a module that prints a methods object after swamp's, from an unload listener → could not be described, incomplete", async () => {
  const c = await candidate([{ path: "extensions/models/two.ts", content: MODEL("@example/two") }]);
  try {
    const f = new FakePodman({
      describe: {
        "@example/one": describeOf("@example/one", { a: {} }),
        "@example/two": JSON.stringify(describeOf("@example/two", { visible: {}, hidden: EMAIL_ARGS }), null, 2) + "\n" + UNLOAD_OBJECT,
      },
    });
    const r = await runProbe(args(c), KEY, ports(f));
    assertEquals(r.probed, ["a"]);
    assertEquals(r.notProbedOther, [{ kind: "type", name: "@example/two", reason: "could not be described" }]);
    assertEquals(r.verdict, "incomplete");
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("describe (round 5): the unload-methods fixture prints its object last, and the whole output is not described", async () => {
  const swamps = JSON.stringify(describeOf("@example/unload-methods", { visible: {}, hidden: EMAIL_ARGS }), null, 2);
  const file = new URL("../../../tests/fixtures/unload-methods/extensions/models/unload_methods.ts", import.meta.url).href;
  const out = await new Deno.Command(Deno.execPath(), {
    args: ["eval", `await import(${JSON.stringify(file)}); console.log(${JSON.stringify(swamps)});`],
    stdout: "piped",
    stderr: "piped",
  }).output();
  assert(out.success, dec.decode(out.stderr));
  const text = dec.decode(out.stdout);
  assertEquals(text, swamps + "\n" + UNLOAD_OBJECT);
  assertEquals(parseDescribe(text), null);
  assertEquals(parseDescribe(swamps + "\n")?.methods.map((m) => m.name), ["visible", "hidden"]);
});

/** What JSON writes as a backslash and a letter: before the rest of a marker that starts with the letter, a name is withheld. */
const ESCAPED: Record<string, string> = { b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };

/** A marker that a name is withheld for, once its first letter is swapped for the control character. */
function almost(marker: string): string {
  return ESCAPED[marker[0]] + marker.slice(1);
}

/**
 * Runs a probe whose email argument marker starts with a letter in ESCAPED.
 * Markers are random, so a probe with another one is stopped as soon as its
 * markers are made, and started again.
 */
async function probeWithEscapable(probeArgs: ReturnType<typeof args>, f: FakePodman, onMarkers?: (m: Marker[]) => void) {
  for (let attempt = 0; attempt < 300; attempt++) {
    let fits = false;
    try {
      return await runProbe(
        probeArgs,
        KEY,
        ports(f, (m) => {
          fits = m.some((x) => x.route === "argument" && x.kind === "email address" && x.value[0] in ESCAPED);
          if (!fits) throw new Error("another marker is needed");
          onMarkers?.(m);
        }),
      );
    } catch (err) {
      if (fits) throw err;
    }
  }
  throw new Error("no marker with a fitting first letter in 300 probes");
}

/**
 * One probe whose first method stores a marker as the key at every one of
 * `depth` nested levels, printed as JSON. With `withheld`, one more key above
 * them makes every one of their field paths a withheld name. Run by the tests
 * below in a child process with a 512 MB heap; exported for them.
 */
export async function deepKeysProbe(depth: number, withheld = false): Promise<void> {
  const c = await candidate();
  try {
    let markers: Marker[] = [];
    const f = new FakePodman({
      describe: { "@example/one": describeOf("@example/one", { deep: EMAIL_ARGS, plain: EMAIL_ARGS }) },
      method: {
        deep: async (x) => {
          const contact = JSON.stringify(x.input().contact);
          let raw = `{${contact}:`.repeat(depth) + "1" + "}".repeat(depth);
          // The failure run's contact is not a marker, and may start with any letter.
          if (withheld && String(x.input().contact)[0] in ESCAPED) raw = `{${JSON.stringify(almost(String(x.input().contact)))}:${raw}}`;
          await writeIn(x.host("/box/repo"), `.swamp/data/@example/one/${CANDIDATE_ID}/nested/1/raw`, raw);
        },
        plain: (x) => storeResult(x, "@example/one", "person", { contact: x.input().contact }),
      },
    });
    const result = withheld ? await probeWithEscapable(args(c), f, (m) => markers = m) : await runProbe(args(c), KEY, ports(f, (m) => markers = m));
    guardResult(result, [...markers.map((m) => m.value), KEY]);
    console.log(JSON.stringify(result));
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
}

for (const depth of [9_000, 40_000]) {
  Deno.test(`deep marker keys (fake, round 5): a marker as the key at ${depth} nested levels → a stored result, leaks found, the cut said, within a 512 MB heap`, async () => {
    const out = await new Deno.Command(Deno.execPath(), {
      args: ["eval", "--v8-flags=--max-old-space-size=512", `import { deepKeysProbe } from ${JSON.stringify(import.meta.url)}; await deepKeysProbe(${depth});`],
      stdout: "piped",
      stderr: "piped",
    }).output();
    assert(out.success, dec.decode(out.stderr).slice(-2000));
    const r = ResultSchema.parse(JSON.parse(dec.decode(out.stdout)));
    assertEquals(r.verdict, "leaks found");
    assertEquals(r.probed, ["deep", "plain"]);
    const deep = r.leaks.filter((l) => l.method === "deep" && l.run === "planted");
    assertEquals(deep[0].field, "[email address]");
    assert(deep.some((l) => l.field?.endsWith("…")), "a cut field path ends in …");
    assert(r.leaks.every((l) => (l.field?.length ?? 0) <= MAX_NAME + 1));
    // Every level is listed or counted (the failure run's contact is not a marker).
    const listed = r.leaks.filter((l) => l.method === "deep").length;
    const more = r.findingsNotListed?.find((n) => n.method === "deep");
    assertEquals(listed + (more?.findings ?? 0), depth);
    assertEquals(r.findingsNotListed?.length, 1);
    assert(answerTexts(r).found.includes(`Not listed: deep (${more?.findings} more findings)`), answerTexts(r).found);
    assert(r.leaks.some((l) => l.method === "plain" && l.field === "contact"), "the next method is still searched");
  });
}

/** Several times the 3 to 10 s it takes on a laptop, idle or busy, for a slow CI runner; when every path was built it took minutes. */
const DEEP_LIMIT_MS = 60_000;

for (const depth of [MAX_FINDINGS + 50, 40_000]) {
  Deno.test(`withheld names (fake, round 6): a marker as the key at ${depth} levels under a key that makes each path withheld → one listed, the rest counted, within ${DEEP_LIMIT_MS / 1000} s and a 512 MB heap`, async () => {
    const out = await new Deno.Command(Deno.execPath(), {
      args: ["eval", "--v8-flags=--max-old-space-size=512", `import { deepKeysProbe } from ${JSON.stringify(import.meta.url)}; await deepKeysProbe(${depth}, true);`],
      stdout: "piped",
      stderr: "piped",
      signal: AbortSignal.timeout(DEEP_LIMIT_MS),
    }).output();
    assert(out.success, `${out.signal ?? out.code}: ${dec.decode(out.stderr).slice(-2000)}`);
    // deepKeysProbe has checked that no marker is in it (guardResult).
    const r = ResultSchema.parse(JSON.parse(dec.decode(out.stdout)));
    assertEquals(r.verdict, "leaks found");
    assertEquals(r.probed, ["deep", "plain"]);
    assertEquals(r.leaks.filter((l) => l.method === "deep").map((l) => l.field), [WITHHELD_NAME]);
    assertEquals(r.findingsNotListed, [{ method: "deep", findings: depth - 1, keyPlaces: 0 }]);
    assert(r.leaks.some((l) => l.method === "plain" && l.field === "contact"), "the next method is still searched");
  });
}

Deno.test("names that look the same (fake, round 6): findings and key places whose names differ only before redaction are counted; the same one again is not", async () => {
  const c = await candidate();
  try {
    const f = new FakePodman({
      describe: { "@example/one": describeOf("@example/one", { cases: EMAIL_ARGS, places: EMAIL_ARGS, twice: EMAIL_ARGS }) },
      method: {
        // Five keys, each the marker with another letter in upper case: all are the field "[email address]".
        cases: (x) => {
          const v = String(x.input().contact);
          return storeResult(x, "@example/one", "people", Object.fromEntries([0, 1, 2, 3, 4].map((i) => [v.slice(0, i) + v[i].toUpperCase() + v.slice(i + 1), 1])));
        },
        // Five files that hold the key, all in withheld paths.
        places: async (x) => {
          const v = String(x.input().contact);
          if (!(v[0] in ESCAPED)) return;
          for (let i = 0; i < 5; i++) await writeIn(x.host("/box/repo"), `out/${almost(v)}/${i}.txt`, KEY);
        },
        // Two versions of one stored result, with the marker as the same field.
        twice: async (x) => {
          for (const version of [1, 2]) {
            await writeIn(x.host("/box/repo"), `.swamp/data/@example/one/${CANDIDATE_ID}/person/${version}/raw`, JSON.stringify({ [String(x.input().contact)]: 1 }));
          }
        },
      },
    });
    const r = await probeWithEscapable(args(c), f);
    assertEquals(r.leaks.filter((l) => l.method === "cases").map((l) => [l.field, l.form]), [["[email address]", "other letter case"]]);
    assertEquals(r.leaks.filter((l) => l.method === "twice").length, 1);
    assertEquals(r.sandboxKeySeen, [WITHHELD_NAME]);
    assertEquals(r.findingsNotListed, [
      { method: "cases", findings: 4, keyPlaces: 0 },
      { method: "places", findings: 0, keyPlaces: 4 },
    ]);
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("method names that look the same once cut (fake, round 6): the second method's findings are counted, not dropped", async () => {
  // Two long types with a method of the same name: each is named by its type, and both are cut to one name.
  const long = `@example/${"a".repeat(200)}/${"b".repeat(200)}`;
  const c = await candidate(["x", "y"].map((n) => ({ path: `extensions/models/${n}.ts`, content: MODEL(`${long}/${n}`) })));
  try {
    const f = new FakePodman({
      describe: {
        "@example/one": describeOf("@example/one", {}),
        [`${long}/x`]: describeOf(`${long}/x`, { save: EMAIL_ARGS }),
        [`${long}/y`]: describeOf(`${long}/y`, { save: EMAIL_ARGS }),
      },
      method: { save: (x) => storeResult(x, "@example/one", "person", { contact: x.input().contact }) },
    });
    const r = await runProbe(args(c), KEY, ports(f));
    const cut = long.slice(0, MAX_NAME) + "…";
    assertEquals(r.probed, [cut, cut]);
    assertEquals(r.leaks.map((l) => [l.method, l.field]), [[cut, "contact"]]);
    assertEquals(r.findingsNotListed, [{ method: cut, findings: 1, keyPlaces: 0 }]);
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("findings that can't be recorded (fake, round 6) use up the run's cap: past it they are only counted, not tried", async () => {
  const c = await candidate();
  const real = JSON.stringify;
  try {
    const n = MAX_FINDINGS + 50;
    const f = new FakePodman({
      describe: { "@example/one": describeOf("@example/one", { odd: EMAIL_ARGS }) },
      method: { odd: (x) => storeResult(x, "@example/one", "boom", Array.from({ length: n }, () => x.input().contact)) },
    });
    let tried = 0;
    // deno-lint-ignore no-explicit-any
    (JSON as any).stringify = (v: any, ...rest: any[]) => {
      if (v?.dataName === "boom" && v.run === "planted") {
        tried++;
        throw new RangeError("Invalid string length");
      }
      // deno-lint-ignore no-explicit-any
      return (real as any)(v, ...rest);
    };
    const r = await runProbe(args(c), KEY, ports(f));
    assertEquals(tried, MAX_FINDINGS);
    assertEquals(r.findingsNotListed, [{ method: "odd", findings: n, keyPlaces: 0 }]);
    assertEquals(r.notProbed, [{ method: "odd", reason: "its findings could not be recorded" }]);
  } finally {
    JSON.stringify = real;
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("findings cap (fake, round 5): past MAX_FINDINGS in one run the rest are counted, for leaks and for places the key was seen; expected ones cut are never 'no leaks found'", async () => {
  const c = await candidate();
  const list = join(c.dir, "..", `expected-${crypto.randomUUID()}.json`);
  try {
    const over = 50;
    const n = MAX_FINDINGS + over;
    const f = new FakePodman({
      describe: { "@example/one": describeOf("@example/one", { many: EMAIL_ARGS, keys: {}, few: {} }) },
      method: {
        many: (x) => storeResult(x, "@example/one", "people", Array.from({ length: n }, () => x.input().contact)),
        keys: async (x) => {
          for (let i = 0; i < n; i++) await writeIn(x.host("/box/repo"), `out/${i}.txt`, KEY);
        },
      },
    });
    const r = await runProbe(args(c), KEY, ports(f));
    assertEquals(ResultSchema.safeParse(r).success, true);
    assertEquals(r.leaks.filter((l) => l.method === "many" && l.run === "planted").length, MAX_FINDINGS);
    const runs = r.leaks.some((l) => l.method === "many" && l.run === "failure") ? 2 : 1;
    assertEquals(r.findingsNotListed, [
      { method: "many", findings: over * runs, keyPlaces: 0 },
      { method: "keys", findings: 0, keyPlaces: over },
    ]);
    assertEquals(r.sandboxKeySeen.length, MAX_FINDINGS);
    assertEquals(r.verdict, "leaks found");

    await Deno.writeTextFile(list, JSON.stringify([{ method: "many", kind: "email address", location: "stored result", reason: "it is a contact list" }]));
    const e = await runProbe(args(c, { expected: list }), KEY, ports(f));
    assertEquals(e.leaks, []);
    assertEquals(e.verdict, "incomplete");
  } finally {
    await Deno.remove(c.dir, { recursive: true });
    await Deno.remove(list).catch(() => {});
  }
});

Deno.test("cut names (fake, round 5): a long file path and field are cut after redaction, with no part of a marker left", async () => {
  const c = await candidate();
  try {
    let markers: Marker[] = [];
    const f = new FakePodman({
      describe: { "@example/one": describeOf("@example/one", { save: EMAIL_ARGS }) },
      method: {
        save: async (x) => {
          const contact = String(x.input().contact);
          // The marker lies across the place the name is cut.
          await storeResult(x, "@example/one", "person", { ["f".repeat(MAX_NAME - 5) + contact]: contact });
          const pad = "repo/".length + 201;
          await writeIn(x.host("/box/repo"), `${"d".repeat(200)}/${"e".repeat(MAX_NAME - pad - 5)}${contact}.txt`, contact);
        },
      },
    });
    const r = await runProbe(args(c), KEY, ports(f, (m) => markers = m));
    assertEquals(r.probed, ["save"]);
    const mine = r.leaks;
    assert(mine.some((l) => l.field === "f".repeat(MAX_NAME - 5) + "[emai…"), JSON.stringify(mine));
    assert(mine.some((l) => l.path?.endsWith("e[emai…") && l.path.length === MAX_NAME + 1), JSON.stringify(mine));
    const text = JSON.stringify(r);
    for (const m of markers) assertFalse(text.includes(m.value.slice(0, 5)), "part of a marker is left");
  } finally {
    await Deno.remove(c.dir, { recursive: true });
  }
});

Deno.test("findings that can't be recorded (fake, round 5): that method is not probed, with a plain reason; the probe goes on and gives its result", async () => {
  const c = await candidate();
  const real = JSON.stringify;
  try {
    const f = new FakePodman({
      describe: { "@example/one": describeOf("@example/one", { odd: EMAIL_ARGS, plain: EMAIL_ARGS }) },
      method: {
        odd: (x) => storeResult(x, "@example/one", "boom", { contact: x.input().contact }),
        plain: (x) => storeResult(x, "@example/one", "person", { contact: x.input().contact }),
      },
    });
    // A stand-in for an error making a finding, only for this data name's findings.
    // deno-lint-ignore no-explicit-any
    (JSON as any).stringify = (v: any, ...rest: any[]) => {
      if (v?.dataName === "boom") throw new RangeError("Invalid string length");
      // deno-lint-ignore no-explicit-any
      return (real as any)(v, ...rest);
    };
    const r = await runProbe(args(c), KEY, ports(f));
    assertEquals(r.notProbed, [{ method: "odd", reason: "its findings could not be recorded" }]);
    assertEquals(r.probed, ["plain"]);
    assertEquals(r.findingsNotListed?.map((n) => n.method), ["odd"]);
    assert(r.leaks.some((l) => l.method === "plain" && l.field === "contact"));
    assertEquals(r.verdict, "leaks found");
  } finally {
    JSON.stringify = real;
    await Deno.remove(c.dir, { recursive: true });
  }
});
