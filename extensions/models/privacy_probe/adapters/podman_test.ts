import { assert, assertEquals, assertFalse } from "jsr:@std/assert@1.0.19";
import { join } from "jsr:@std/path@1.1.4";
import {
  bundleSpec,
  type ContainerSpec,
  judgeSelfCheck,
  methodSpec,
  RealPodman,
  runArgv,
  setupInitSpec,
  sizeCheck,
  VARIABLES_DENO_SETS,
} from "./podman.ts";

const MAC = { os: "darwin" as const, envHostFlag: false };
const LINUX = { os: "linux" as const, envHostFlag: true };
const IMAGE = "localhost/puddleworks-privacy-probe:test";

function spec(over: Partial<ContainerSpec> = {}): ContainerSpec {
  return {
    name: "pp-test-1",
    network: false,
    env: { PATH: "/usr/bin:/bin", HOME: "/home/abc" },
    passEnv: ["SWAMP_API_KEY"],
    mounts: [{ host: "/tmp/box", container: "/box" }],
    workdir: "/box/repo",
    cmd: ["swamp", "--version"],
    ...over,
  };
}

Deno.test("podman: every container gets the base flags (Every container)", () => {
  const argv = runArgv(spec(), IMAGE, MAC);
  for (const flag of ["--log-driver=none", "--http-proxy=false", "--unsetenv-all", "--security-opt", "no-new-privileges", "--pids-limit", "--memory"]) {
    assert(argv.includes(flag), flag);
  }
  assertEquals(argv[argv.indexOf("--hostname") + 1], "privacy-probe");
  assertEquals(argv[argv.indexOf("--cap-drop") + 1], "all");
  assertEquals(argv[argv.indexOf("--network") + 1], "none");
  assertFalse(argv.includes("--rm"));
  assertFalse(argv.includes("--env-host=false"), "the macOS client has no --env-host");
  assert(runArgv(spec(), IMAGE, LINUX).includes("--env-host=false"));
  assert(runArgv(spec(), IMAGE, LINUX).includes("--userns=keep-id"));
  assertEquals(argv.slice(-3), [IMAGE, "swamp", "--version"]);
});

Deno.test("podman: the sandbox key goes by name from podman's environment, never in argv (step 14)", () => {
  const argv = runArgv(spec(), IMAGE, MAC);
  assertEquals(argv[argv.indexOf("SWAMP_API_KEY") - 1], "--env");
  assertFalse(argv.some((a) => a.startsWith("SWAMP_API_KEY=")));
});

Deno.test("podman: with network, no --network none", () => {
  assertFalse(runArgv(spec({ network: true }), IMAGE, MAC).includes("none"));
});

Deno.test("podman: 4a has network and the key, inits a files repo, no tools, no vault, no telemetry", () => {
  const s = setupInitSpec({ name: "pp-a", home: "/t/base/home", repo: "/t/base/repo", warm: "/t/warm" });
  assertEquals(s.network, true);
  assertEquals(s.passEnv, ["SWAMP_API_KEY"]);
  const script = s.cmd.join(" ");
  for (const part of ["repo init", "--tool none", "--no-vault", "--format 2", "--no-telemetry"]) assert(script.includes(part), part);
  assertEquals(s.env.HOME, "/box/home");
  assertEquals(s.mounts.map((m) => m.container).sort(), ["/box/home", "/box/repo", "/box/warm"]);
});

Deno.test("allow-scripts (P1): the 4b container's argv holds --node-modules-dir=none and no SWAMP_API_KEY", () => {
  // Joined at run time, so no tracked text looks like a real home path.
  const denoBin = join("/t/base", "home", ".swamp/deno/deno");
  const s = bundleSpec({ name: "pp-b", repo: "/t/base/repo", deno: "/t/base/deno", denoBin, files: ["extensions/models/a.ts"] });
  const argv = runArgv(s, IMAGE, LINUX);
  assert(argv.join(" ").includes("--node-modules-dir=none"));
  assert(argv.join(" ").includes("--lock=/box/deno/deno.lock"));
  assertFalse(argv.join(" ").includes("SWAMP_API_KEY"));
  assertEquals(s.network, true);
  const repo = s.mounts.find((m) => m.container === "/box/repo");
  assertEquals(repo?.readOnly, true);
  assertFalse(s.mounts.some((m) => m.host === "/t/base/home"), "the sign-in proof is not mounted");
  assertEquals(s.env.DENO_DIR, "/box/deno");
  assertEquals(argv.at(-1), "extensions/models/a.ts");
});

Deno.test("podman: a method run mounts one box, HOME over home/, HOME_ARG/inputs over inputs/, no network", () => {
  // The made-up home paths are joined at run time, so no tracked text looks like a real home path.
  const argHome = join("/home", "argmarker");
  const s = methodSpec({
    name: "pp-m",
    box: "/t/box-1",
    homeEnv: "/home/envmarker",
    homeArg: argHome,
    envMarkers: { USER: "acct", EMAIL: "e@example.test" },
    cmd: ["swamp", "model", "method", "run", "x", "y"],
  });
  assertEquals(s.network, false);
  assertEquals(s.env.HOME, "/home/envmarker");
  assertEquals(s.env.USER, "acct");
  assertEquals(s.env.DENO_DIR, "/box/deno");
  assertEquals(s.mounts, [
    { host: "/t/box-1", container: "/box" },
    { host: "/t/box-1/home", container: "/home/envmarker" },
    { host: "/t/box-1/inputs", container: join(argHome, "inputs") },
  ]);
  assertEquals(s.passEnv, ["SWAMP_API_KEY"]);
});

const GOOD = JSON.stringify({ dns: false, tcp: false, folders: { "/Users": null, "/home": ["envmarker", "argmarker"] }, env: ["DENO_DIR", "HOME", "HOSTNAME", "PATH", "SWAMP_API_KEY", "USER"] });
const EXPECT = { envNames: ["DENO_DIR", "HOME", "PATH", "SWAMP_API_KEY", "USER"], homeEntries: ["envmarker", "argmarker"] };

Deno.test("self-check: passes when nothing reaches out and only the probe's variables are there", () => {
  assertEquals(judgeSelfCheck(GOOD, EXPECT), { ok: true });
  const withDeno = JSON.parse(GOOD);
  withDeno.env.push(...VARIABLES_DENO_SETS);
  assertEquals(judgeSelfCheck(JSON.stringify(withDeno), EXPECT), { ok: true });
});

Deno.test("self-check: refuses on any success or an unexpected name (AC9 unit)", () => {
  const bad = (patch: Record<string, unknown>) => JSON.stringify({ ...JSON.parse(GOOD), ...patch });
  assertEquals(judgeSelfCheck(bad({ dns: true }), EXPECT).ok, false);
  assertEquals(judgeSelfCheck(bad({ tcp: true }), EXPECT).ok, false);
  assertEquals(judgeSelfCheck(bad({ folders: { "/Users": ["someone"], "/home": [] } }), EXPECT).ok, false);
  assertEquals(judgeSelfCheck(bad({ folders: { "/Users": null, "/home": ["envmarker", "argmarker", "other"] } }), EXPECT).ok, false);
  assertEquals(judgeSelfCheck(bad({ env: ["HOME", "PATH", "PP_CALLER_ONLY"] }), EXPECT).ok, false);
  assertEquals(judgeSelfCheck(bad({ env: ["HOME", "HTTPS_PROXY"] }), EXPECT).ok, false);
  assertEquals(judgeSelfCheck("not json", EXPECT).ok, false);
  assertEquals(judgeSelfCheck("", EXPECT).ok, false);
});

Deno.test("AC10: podman missing from PATH means isolation fails before anything runs", async () => {
  const empty = await Deno.makeTempDir();
  try {
    assertEquals(await new RealPodman({ path: empty }).check(), "podman is not installed");
  } finally {
    await Deno.remove(empty);
  }
});

Deno.test("size check (round 2): a size that can't be measured is a failure to measure, never \"not too much\"", async () => {
  assertEquals(await sizeCheck(() => Promise.resolve(false)), "ok");
  assertEquals(await sizeCheck(() => Promise.resolve(true)), "too much");
  assertEquals(await sizeCheck(() => Promise.reject(new Deno.errors.PermissionDenied("no"))), "unmeasured");
});
