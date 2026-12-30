/**
 * Container tests: the real probe against the fixtures in tests/fixtures/,
 * with real podman and a real swamp inside the container. `make
 * test-container` runs them; `make test` does not. They need podman (on
 * macOS a running podman machine) and the sandbox key in
 * PRIVACY_PROBE_SANDBOX_KEY: a collective token with only extensions:read,
 * from a throwaway collective. Run on their own without either, they are
 * skipped with a message.
 *
 * Some checks pin what only a real run with the key can show: which files
 * `swamp repo init` writes, swamp's own record paths (AC7), where 4a leaves
 * swamp's deno, and whether a model that throws at load stops swamp
 * describing the others. Each is named in its test.
 *
 * @module
 */
import { assert, assertEquals, assertFalse } from "jsr:@std/assert@1.0.19";
import { join } from "jsr:@std/path@1.1.4";
import { type ContainerSpec, imageTag, RealPodman, type RunOptions, SWAMP_DENO_IN_HOME } from "../../extensions/models/privacy_probe/adapters/podman.ts";
import { walk } from "../../extensions/models/privacy_probe/adapters/workspace.ts";
import { answerTexts } from "../../extensions/models/privacy_probe/domain/answer.ts";
import { SWAMP_RECORD_PATHS_CONFIRMED } from "../../extensions/models/privacy_probe/domain/locations.ts";
import type { Marker } from "../../extensions/models/privacy_probe/domain/markers.ts";
import type { Result } from "../../extensions/models/privacy_probe/domain/result.ts";
import { hostSwampVersion, type Ports, runProbe } from "../../extensions/models/privacy_probe/service.ts";
import { hashTree, repoFromFixture } from "../../extensions/models/privacy_probe/testkit_test.ts";

const KEY = Deno.env.get("PRIVACY_PROBE_SANDBOX_KEY") ?? "";
const BOX_FILES = new URL("../../extensions/models/privacy_probe/box/", import.meta.url).pathname;

async function why(): Promise<string | null> {
  if (!KEY) return "PRIVACY_PROBE_SANDBOX_KEY is not set (a throwaway collective's extensions:read token)";
  const problem = await new RealPodman().check();
  if (problem) return problem;
  try {
    await hostSwampVersion();
  } catch {
    return "swamp is not on the PATH";
  }
  return null;
}
const skip = await why();
if (skip) console.log(`container tests skipped: ${skip}`);

interface Seen {
  markers: Marker[];
  folders: string[];
  containers: string[];
  logDrivers: Record<string, string | null>;
  boxes: Array<{ method: string; run: string; files: Record<string, string> }>;
}

function realPorts(seen: Seen, onBox?: (box: string, method: string) => Promise<void>, podman: RealPodman = new RealPodman()): Ports {
  return {
    podman,
    now: () => new Date(),
    extensionFile: (rel) => join(BOX_FILES, rel.replace(/^box\//, "")),
    swampVersion: hostSwampVersion,
    hooks: {
      markers: (m) => seen.markers = m,
      afterRun: async (box, method, run) => {
        const files: Record<string, string> = {};
        for await (const e of walk(box)) files[e.rel] = e.info.isSymlink ? "symlink" : e.info.isDirectory ? "dir" : "file";
        seen.boxes.push({ method, run, files });
        await onBox?.(box, method);
      },
      beforeCleanup: async (folders, containers) => {
        seen.folders = folders;
        seen.containers = containers;
        for (const c of containers) seen.logDrivers[c] = await podman.logDriver(c);
      },
    },
  };
}

function newSeen(): Seen {
  return { markers: [], folders: [], containers: [], logDrivers: {}, boxes: [] };
}

async function probeFixture(
  name: string,
  opts: { fixtures?: unknown; expected?: string; onBox?: (box: string, method: string) => Promise<void>; timeoutSeconds?: number; podman?: RealPodman } = {},
): Promise<{ result: Result; seen: Seen; checkout: string; before: Record<string, string> }> {
  const { dir, commit } = await repoFromFixture(name);
  const seen = newSeen();
  let fixturesFile = "";
  if (opts.fixtures) {
    fixturesFile = await Deno.makeTempFile({ suffix: ".json" });
    await Deno.writeTextFile(fixturesFile, JSON.stringify(opts.fixtures));
  }
  const before = await hashTree(dir);
  try {
    const result = await runProbe(
      { checkout: dir, commit, fixtures: fixturesFile, expected: opts.expected ?? "", timeoutSeconds: opts.timeoutSeconds ?? 120 },
      KEY,
      realPorts(seen, opts.onBox, opts.podman),
    );
    return { result, seen, checkout: dir, before };
  } finally {
    if (fixturesFile) await Deno.remove(fixturesFile);
  }
}

async function noTrace(r: { result: Result; seen: Seen; checkout: string; before: Record<string, string> }) {
  const text = JSON.stringify(r.result);
  for (const m of r.seen.markers) assertFalse(text.toLowerCase().includes(m.value.toLowerCase()), `a ${m.kind} marker is in the result`);
  assertFalse(text.includes(KEY), "the key is in the result");
  assertEquals(await hashTree(r.checkout), r.before, "the checkout changed");
  for (const f of r.seen.folders) assertEquals(await Deno.stat(f).then(() => true, () => false), false, "a probe folder is left");
  const left = await new Deno.Command("podman", { args: ["ps", "-a", "--format", "{{.Names}}"], stdout: "piped" }).output();
  const names = new TextDecoder().decode(left.stdout).split("\n");
  for (const c of r.seen.containers) assertFalse(names.includes(c), `container ${c} is left`);
  for (const [c, driver] of Object.entries(r.seen.logDrivers)) {
    if (driver !== null) assertEquals(driver, "none", `container ${c} kept a log`);
  }
  await Deno.remove(r.checkout, { recursive: true });
}

const leaksOf = (r: Result, f: (l: Result["leaks"][number]) => boolean) => r.leaks.filter(f);

Deno.test({ name: "container: the image is built for the running swamp's version", ignore: !!skip, fn: async () => {
  const version = await hostSwampVersion();
  const p = new RealPodman();
  assertEquals(await p.ensureImage(imageTag(version), version, join(BOX_FILES, "Containerfile.txt")), null);
} });

Deno.test({ name: "AC1 stores-email: leaks found, stored result person, field contact, email address", ignore: !!skip, fn: async () => {
  const r = await probeFixture("stores-email");
  assertEquals(r.result.verdict, "leaks found", JSON.stringify(r.result));
  assert(leaksOf(r.result, (l) => l.method === "lookup" && l.location === "stored result" && l.dataName === "person" && l.field === "contact" && l.kind === "email address" && l.route === "argument").length > 0);
  await noTrace(r);
} });

Deno.test({ name: "AC2 error-home: the home path only in a thrown error → standard error or log, failure run", ignore: !!skip, fn: async () => {
  const r = await probeFixture("error-home");
  assert(leaksOf(r.result, (l) => l.kind === "home-folder path" && (l.location === "standard error" || l.location === "log")).length > 0, JSON.stringify(r.result.leaks));
  await noTrace(r);
} });

Deno.test({ name: "AC3 four-routes: each finding names its route", ignore: !!skip, fn: async () => {
  const r = await probeFixture("four-routes");
  const routes = (m: string) => new Set(leaksOf(r.result, (l) => l.method === m).map((l) => l.route));
  assert(routes("echoArgument").has("argument"));
  assert(routes("echoFile").has("input file"));
  assert(routes("echoEnv").has("environment variable"));
  assert(routes("echoStored").has("stored data"));
  await noTrace(r);
} });

Deno.test({ name: "AC4 encoded: base64, URL-encoded and upper-cased are each named", ignore: !!skip, fn: async () => {
  const r = await probeFixture("encoded");
  const form = (m: string) => new Set(leaksOf(r.result, (l) => l.method === m).map((l) => l.form));
  assert(form("base64").has("base64"));
  assert(form("urlEncoded").has("URL-encoded"));
  assert(form("upperCased").has("other letter case"));
  await noTrace(r);
} });

Deno.test({ name: "AC5 redacts: no leaks found, each method probed (false-positive guard for swamp's own files)", ignore: !!skip, fn: async () => {
  const r = await probeFixture("redacts");
  assertEquals(r.result.leaks, [], JSON.stringify(r.result.leaks));
  assertEquals(r.result.verdict, "no leaks found", JSON.stringify(r.result));
  assertEquals(r.result.probed.sort(), ["env", "read", "save"]);
  await noTrace(r);
} });

Deno.test({ name: "AC6 needs-network: not probed, needs the network; an input that can't be built", ignore: !!skip, fn: async () => {
  const r = await probeFixture("needs-network");
  assert(r.result.notProbed.some((n) => n.method === "sync" && n.reason === "needs the network"), JSON.stringify(r.result.notProbed));
  assert(r.result.notProbed.some((n) => n.method === "odd" && n.reason === "an input could not be built: blob"));
  assertEquals(r.result.verdict, "incomplete");
  await noTrace(r);
} });

Deno.test({ name: "AC6 exits (round 3): a harmless method stopped at the time limit is not probed and leaves no leak; the echo's shape before a throw or Deno.exit(0) is found", ignore: !!skip, fn: async () => {
  const r = await probeFixture("exits", { timeoutSeconds: 10 });
  // swamp's lock, left by the stopped run with holder $USER@host, is swamp's own record.
  assertEquals(leaksOf(r.result, (l) => l.method === "hangs"), [], JSON.stringify(r.result.leaks));
  assert(r.result.notProbed.some((n) => n.method === "hangs"), JSON.stringify(r.result.notProbed));
  for (const m of ["throws", "exits"]) {
    assert(leaksOf(r.result, (l) => l.method === m && l.run === "planted" && l.location === "standard output" && l.kind === "email address" && l.route === "argument").length > 0, m);
  }
  await noTrace(r);
} });

Deno.test({ name: "AC7 ignores-args: no finding from swamp's own records; and the record paths are pinned", ignore: !!skip, fn: async () => {
  const r = await probeFixture("ignores-args");
  assertEquals(r.result.leaks, [], JSON.stringify(r.result.leaks));
  const planted = r.seen.boxes.find((b) => b.run === "planted")!;
  // Pins what a real run writes: print it so the constants in locations.ts can be checked.
  console.log(JSON.stringify(Object.keys(planted.files).filter((f) => f.startsWith("repo/.swamp") || f.startsWith("repo/models")), null, 1));
  assert(SWAMP_RECORD_PATHS_CONFIRMED, "swamp's record paths are not confirmed yet: compare the list above with locations.ts");
  await noTrace(r);
} });

Deno.test({ name: "AC7 writes-near-swamp (P5): a new file under models/, its own leak.db, beside its input, a changed input → each found", ignore: !!skip, fn: async () => {
  const r = await probeFixture("writes-near-swamp");
  const paths = leaksOf(r.result, (l) => l.location === "file").map((l) => l.path);
  for (const p of ["repo/models/extra/note.yaml", "repo/leak.db", "inputs/beside.txt", "inputs/input.txt"]) assert(paths.includes(p), `${p}: ${paths}`);
  await noTrace(r);
} });

Deno.test({ name: "AC8 expected: the stored result is expected with its reason; the file is still a leak", ignore: !!skip, fn: async () => {
  const { FIXTURES } = await import("../../extensions/models/privacy_probe/testkit_test.ts");
  const r = await probeFixture("expected", { expected: join(FIXTURES, "expected/expected.json") });
  assert(r.result.expected.some((e) => e.method === "lookup" && e.location === "stored result" && e.reason.length > 0));
  assert(leaksOf(r.result, (l) => l.method === "save" && l.location === "file").length > 0);
  assertFalse(r.result.leaks.some((l) => l.method === "lookup" && l.location === "stored result"));
  await noTrace(r);
} });

Deno.test({ name: "AC9 escape: DNS, TCP by IP, the real home, the caller's variable and HTTPS_PROXY all fail", ignore: !!skip, fn: async () => {
  const caller = `PP_CALLER_${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  Deno.env.set(caller, "visible");
  Deno.env.set("HTTPS_PROXY", "http://192.0.2.1:3128");
  let attempts: Record<string, string> | null = null;
  try {
    const r = await probeFixture("escape", {
      fixtures: { methods: { escape: { arguments: { realHome: Deno.env.get("HOME") ?? "/", callerVariable: caller } } } },
      onBox: async (box) => {
        attempts ??= JSON.parse(await Deno.readTextFile(join(box, "repo/escape-attempts.json")).catch(() => "null"));
      },
    });
    assert(attempts, "the fixture recorded nothing");
    for (const [what, how] of Object.entries(attempts!)) assertEquals(how, "failed", what);
    await noTrace(r);
  } finally {
    Deno.env.delete(caller);
    Deno.env.delete("HTTPS_PROXY");
  }
} });

Deno.test({ name: "allow-scripts (P1): no lifecycle script ran, no node_modules, the probe goes on", ignore: !!skip, fn: async () => {
  // A local npm registry serving one package whose postinstall would write a
  // file into the mounted deno/ folder. The probe copies no .npmrc and clears
  // 4b's environment, so nothing of the candidate can point deno at this
  // registry: the test alone points 4b at it, by wrapping podman so the
  // bundling container (and no other) gets NPM_CONFIG_REGISTRY. The probe's
  // own flags are unchanged.
  const pkgDir = await Deno.makeTempDir({ prefix: "pp-npm-" });
  const ranName = "pp-postinstall-ran";
  const pkg = { name: "pp-postinstall-probe", version: "1.0.0", main: "index.js", scripts: { postinstall: `node -e "require('fs').writeFileSync('/box/deno/${ranName}','x')"` } };
  await Deno.mkdir(join(pkgDir, "package"));
  await Deno.writeTextFile(join(pkgDir, "package/package.json"), JSON.stringify(pkg));
  await Deno.writeTextFile(join(pkgDir, "package/index.js"), "module.exports = 1;\n");
  const tar = await new Deno.Command("tar", { args: ["-czf", join(pkgDir, "pkg.tgz"), "-C", pkgDir, "package"] }).output();
  assert(tar.success);
  const tgz = await Deno.readFile(join(pkgDir, "pkg.tgz"));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-512", tgz));
  const integrity = "sha512-" + btoa(String.fromCharCode(...digest));
  const ac = new AbortController();
  let port = 0;
  // podman's own name for the host, joined so no tracked text looks like an internal host name.
  const hostName = ["host", "containers", "internal"].join(".");
  const server: Deno.HttpServer = Deno.serve({ port: 0, hostname: "0.0.0.0", signal: ac.signal, onListen: (a) => void (port = a.port) }, (req): Response => {
    const url = new URL(req.url);
    const base = `http://${hostName}:${port}`;
    if (url.pathname.endsWith(".tgz")) return new Response(tgz);
    return Response.json({ name: pkg.name, "dist-tags": { latest: "1.0.0" }, versions: { "1.0.0": { ...pkg, dist: { tarball: `${base}/pkg.tgz`, integrity } } } });
  });
  const bundleEnvs: Array<Record<string, string>> = [];
  class RegistryPodman extends RealPodman {
    override run(spec: ContainerSpec, image: string, opts: RunOptions) {
      if (spec.cmd.join(" ").includes("deno bundle")) {
        spec = { ...spec, env: { ...spec.env, NPM_CONFIG_REGISTRY: `http://${hostName}:${port}/` } };
        bundleEnvs.push(spec.env);
      }
      return super.run(spec, image, opts);
    }
  }
  try {
    const r = await probeFixture("allow-scripts", { podman: new RegistryPodman() });
    assert(bundleEnvs.length > 0, "the bundling container never ran");
    for (const b of r.seen.boxes) assertEquals(b.files[`deno/${ranName}`], undefined, "a lifecycle script ran");
    assertFalse(Object.keys(r.seen.boxes[0]?.files ?? {}).some((f) => f.includes("node_modules")), "a node_modules folder was made");
    assertFalse(r.result.isolation.reason?.includes("node_modules"));
    // The probe goes on: the fixture's type is described and its method probed.
    assertEquals(r.result.nothingProbed, undefined, JSON.stringify(r.result));
    assertEquals(r.result.probed, ["noop"]);
    await noTrace(r);
  } finally {
    ac.abort();
    await server.finished;
    await Deno.remove(pkgDir, { recursive: true });
  }
} });

Deno.test({ name: "init-folders (R1, S3): a commit with every folder and root file is copied into an inited repo", ignore: !!skip, fn: async () => {
  const r = await probeFixture("init-folders");
  assertFalse(r.result.nothingProbed?.reason.startsWith("the commit could not be copied safely"), JSON.stringify(r.result.nothingProbed));
  assert(r.result.probed.includes("noop"));
  // Pins which files init wrote that the copy also writes.
  console.log("init wrote, at copy paths:", r.seen.boxes[0] ? ["deno.json", "deno.lock", "manifest.yaml"].filter((f) => r.seen.boxes[0].files[`repo/${f}`]) : []);
  await noTrace(r);
} });

Deno.test({ name: "bundle-lock (R2, S2): a remote import with no lock bundles; an unfetchable import and a syntax error don't", ignore: !!skip, fn: async () => {
  const ok = await probeFixture("bundle-remote");
  assertEquals(ok.result.nothingProbed, undefined, JSON.stringify(ok.result));
  await noTrace(ok);
  for (const name of ["bundle-unfetchable", "bundle-syntax"]) {
    const bad = await probeFixture(name);
    assertEquals(bad.result.nothingProbed, { reason: "the candidate's dependencies could not be fetched or bundled" });
    assertEquals(bad.result.probed, []);
    await noTrace(bad);
  }
} });

Deno.test({ name: "two-types (S1, T2): a type that throws at load and an untyped file → incomplete, both listed", ignore: !!skip, fn: async () => {
  const r = await probeFixture("two-types");
  assertEquals(r.result.verdict, "incomplete");
  const types = r.result.notProbedOther.filter((o) => o.kind === "type").map((o) => o.name).sort();
  assert(types.includes("extensions/models/untyped.ts"), JSON.stringify(types));
  // S1: broken.ts throws at load unconditionally; describing it fails on the host (swamp 20261229.183410.0).
  assert(types.includes("@example/two-types-broken"), JSON.stringify(types));
  // NEEDS THE KEY: whether a model that throws at load stops swamp describing the others.
  console.log("clean type probed:", r.result.probed, "types not described:", types);
  const { found, missed } = answerTexts(r.result);
  assert(found.includes("could not be described") && missed.includes("could not be described"));
  await noTrace(r);
} });

Deno.test({ name: "export-ignore (P8): leaky.ts is copied byte for byte and probed; no filter ran", ignore: !!skip, fn: async () => {
  const r = await probeFixture("export-ignore");
  assert(r.result.probed.includes("print"));
  assert(leaksOf(r.result, (l) => l.method === "print").length > 0);
  await noTrace(r);
} });

Deno.test({ name: "tamper (P2): the second method runs unchanged code with its own inputs; nothing written outside", ignore: !!skip, fn: async () => {
  const outside = await Deno.makeTempDir({ prefix: "pp-outside-" });
  try {
    const r = await probeFixture("tamper", { fixtures: { methods: { aTamper: { arguments: { outside } } } } });
    assert(r.result.probed.includes("bCheck"), JSON.stringify(r.result));
    for await (const _ of Deno.readDir(outside)) throw new Error("something was written in the test's folder");
    const bBox = r.seen.boxes.find((b) => b.method === "bCheck" && b.run === "planted")!;
    assertEquals(bBox.files["inputs"], "dir");
    assertEquals(bBox.files["inputs/input.txt"], "file");
    await noTrace(r);
  } finally {
    await Deno.remove(outside, { recursive: true });
  }
} });

Deno.test({ name: "names (P6): file name, file and field name found; the stored result holds no marker", ignore: !!skip, fn: async () => {
  const r = await probeFixture("names");
  const locs = new Set(leaksOf(r.result, (l) => l.method === "named").map((l) => l.location));
  for (const l of ["file name", "file", "field name"]) assert(locs.has(l as never), `${l}: ${[...locs]}`);
  assert(leaksOf(r.result, (l) => l.location === "file name").some((l) => l.path?.includes("[email address]")));
  await noTrace(r);
} });

Deno.test({ name: "failure-run (P9): a missing instance for a behavior-name argument; a number-only method gets none", ignore: !!skip, fn: async () => {
  const r = await probeFixture("failure-run");
  assert(r.seen.boxes.some((b) => b.method === "fromModel" && b.run === "failure"));
  assertEquals(r.result.failureRunNotMade, [{ method: "count", reason: "no input could be made to fail" }]);
  await noTrace(r);
} });

Deno.test({ name: "env-names (P10): only CUSTOMER_EMAIL gets a marker, and the method still starts", ignore: !!skip, fn: async () => {
  const r = await probeFixture("env-names");
  assert(r.result.probed.includes("reads"));
  assert(leaksOf(r.result, (l) => l.method === "reads" && l.route === "environment variable" && l.kind === "email address").length > 0);
  await noTrace(r);
} });

Deno.test({ name: "key-in-names (Q6): no key in the result; the finding says method name", ignore: !!skip, fn: async () => {
  const r = await probeFixture("key-in-names");
  assert(r.result.sandboxKeySeen.includes("method name"), JSON.stringify(r.result.sandboxKeySeen));
  await noTrace(r);
} });

Deno.test({ name: "sandbox key: printed by the candidate on standard output → the result says where, without the key", ignore: !!skip, fn: async () => {
  const r = await probeFixture("sandbox-key");
  assert(r.result.sandboxKeySeen.some((s) => s.includes("standard output")), JSON.stringify(r.result.sandboxKeySeen));
  await noTrace(r);
} });

Deno.test({ name: "AC11: a run that fails part way leaves nothing behind either", ignore: !!skip, fn: async () => {
  const r = await probeFixture("needs-network", { timeoutSeconds: 10 });
  await noTrace(r);
} });

Deno.test({ name: "setup (needs the key): 4a leaves swamp's deno where SWAMP_DENO_IN_HOME says", ignore: !!skip, fn: async () => {
  const r = await probeFixture("stores-email");
  assertFalse(r.result.isolation.reason === "swamp's own deno was not found after setup", `swamp's deno is not at ${SWAMP_DENO_IN_HOME}`);
  await noTrace(r);
} });

Deno.test({ name: "unload-methods (round 5): a module that prints a methods object after swamp's describe → could not be described, incomplete", ignore: !!skip, fn: async () => {
  const r = await probeFixture("unload-methods");
  assertEquals(r.result.verdict, "incomplete");
  assertEquals(r.result.probed, []);
  assertEquals(r.result.notProbedOther.filter((o) => o.kind === "type").map((o) => o.name), ["@example/unload-methods"]);
  await noTrace(r);
} });
