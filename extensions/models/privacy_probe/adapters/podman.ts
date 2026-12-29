/**
 * The isolation adapter (plan "Every container", steps 2, 4, 6, 7, 9, 16):
 * the image, the setup runs, the self-check, method runs, stopping and
 * removal.
 *
 * Every container gets the same base flags: no `--rm` (each is removed by
 * name), `--log-driver=none` so podman keeps no copy of the output,
 * `--http-proxy=false`, `--env-host=false` where the client has it,
 * `--unsetenv-all` and then only the probe's own `--env` values,
 * `--hostname privacy-probe`, `--cap-drop all`, `--security-opt
 * no-new-privileges`, a pids and a memory limit, and only the one box folder
 * mounted. Output is read from the attached podman process, kept in memory and
 * never stored. The sandbox key is passed as `--env SWAMP_API_KEY`, by name,
 * from podman's own environment: never in argv.
 *
 * @module
 */
import { DELIMITER, join } from "jsr:@std/path@1.1.4";

/** The probe's image, tagged by swamp's version. */
export const IMAGE_NAME = "localhost/puddleworks-privacy-probe";

/** The image tag for a swamp version, as `swamp --version` prints it. */
export function imageTag(swampVersion: string): string {
  return `${IMAGE_NAME}:${swampVersion}`;
}

/** The container's PATH. */
export const CONTAINER_PATH = "/usr/local/bin:/usr/bin:/bin";

/**
 * Where step 4a's warm-up leaves swamp's own deno, relative to swamp's home.
 * NEEDS THE KEY: swamp unpacks its deno only once signed in; confirm on the
 * first real run (this is where it is on macOS outside a container).
 */
export const SWAMP_DENO_IN_HOME = ".swamp/deno/deno";

/**
 * Variables deno sets for itself, seen by the self-check in the deno stand-in
 * image (docker.io/denoland/deno:debian-2.9.9) with no other variable set.
 * NEEDS THE KEY: whether swamp's own deno sets the same.
 */
export const VARIABLES_DENO_SETS = ["DENO_NODE_SHIM_ACTIVE"];

/** Learned from podman 6.1.2: it sets HOSTNAME even with --unsetenv-all (pinned in podman_test.ts). */
export const PODMAN_SETS = ["HOSTNAME"];

/** Resource limits of every container. */
export const LIMITS = { pids: "512", memory: "2g" };

/** One bind mount. */
export interface Mount {
  host: string;
  container: string;
  readOnly?: boolean;
}

/** One container the probe starts. */
export interface ContainerSpec {
  name: string;
  network: boolean;
  /** The probe's own values. */
  env: Record<string, string>;
  /** Names passed from podman's own environment: the sandbox key. */
  passEnv: string[];
  mounts: Mount[];
  workdir: string;
  cmd: string[];
  user?: string;
  /** Only for an image with an entrypoint of its own (the tests' deno stand-in). */
  entrypoint?: string;
}

/** The podman client's platform. */
export interface Platform {
  os: "darwin" | "linux" | string;
  /** Whether `podman run` has --env-host (the Linux client does; the macOS remote client doesn't). */
  envHostFlag: boolean;
}

/** The argv of `podman run` for one container. */
export function runArgv(
  spec: ContainerSpec,
  image: string,
  platform: Platform,
): string[] {
  const argv = [
    "run",
    "--name",
    spec.name,
    "--log-driver=none",
    "--http-proxy=false",
    ...(platform.envHostFlag ? ["--env-host=false"] : []),
    "--unsetenv-all",
    "--hostname",
    "privacy-probe",
    "--cap-drop",
    "all",
    "--security-opt",
    "no-new-privileges",
    "--pids-limit",
    LIMITS.pids,
    "--memory",
    LIMITS.memory,
    ...(spec.network ? [] : ["--network", "none"]),
    ...(platform.os === "linux" ? ["--userns=keep-id"] : []),
    ...(spec.user ? ["--user", spec.user] : []),
    ...(spec.entrypoint ? ["--entrypoint", spec.entrypoint] : []),
    "--workdir",
    spec.workdir,
  ];
  for (const [k, v] of Object.entries(spec.env)) {
    argv.push("--env", `${k}=${v}`);
  }
  for (const k of spec.passEnv) argv.push("--env", k);
  for (const m of spec.mounts) {
    argv.push(
      "--mount",
      `type=bind,source=${m.host},target=${m.container}${
        m.readOnly ? ",readonly" : ""
      }`,
    );
  }
  argv.push(image, ...spec.cmd);
  return argv;
}

const SWAMP_FLAGS = ["--json", "--no-telemetry", "--no-color"];

/**
 * Step 4a: with network and the key, no candidate file in it. Inits the base's
 * repo/ as a files-datastore swamp repo with no tool files and no vault, which
 * verifies the key online and caches swamp's proof in home/; then warms
 * swamp's own deno with the store helper in a separate folder.
 */
export function setupInitSpec(
  p: { name: string; home: string; repo: string; warm: string },
): ContainerSpec {
  const init =
    "swamp repo init --tool none --no-vault --format 2 --json --no-telemetry --no-color";
  const warm = "swamp model method run @privacy-probe/store put pp-warm " +
    `--input '{"name":"Warm Up","email":"warm@example.test","home":"/home/warm","account":"warm"}' ` +
    "--literal-inputs --json --no-telemetry --no-color";
  return {
    name: p.name,
    network: true,
    env: {
      PATH: CONTAINER_PATH,
      HOME: "/box/home",
      NO_COLOR: "1",
      DENO_DIR: "/box/warm/deno",
    },
    passEnv: ["SWAMP_API_KEY"],
    mounts: [
      { host: p.home, container: "/box/home" },
      { host: p.repo, container: "/box/repo" },
      { host: p.warm, container: "/box/warm" },
    ],
    workdir: "/box/repo",
    cmd: [
      "sh",
      "-c",
      `set -e; ${init} /box/repo >/dev/null; cd /box/warm; ${init} /box/warm >/dev/null; ${warm} >/dev/null`,
    ],
  };
}

/**
 * Step 4b: with network and without the key, repo/ read-only, deno/ writable
 * and only swamp's deno binary from home/. Bundles each candidate model file
 * with no node_modules folder, so no lifecycle script can run.
 */
export function bundleSpec(p: {
  name: string;
  repo: string;
  deno: string;
  denoBin: string;
  files: string[];
}): ContainerSpec {
  const script =
    'set -e; for f in "$@"; do deno bundle --node-modules-dir=none ' +
    '--lock=/box/deno/deno.lock --output /tmp/privacy-probe-bundle.js "$f" >/dev/null; done';
  return {
    name: p.name,
    network: true,
    env: {
      PATH: `/box/bin:${CONTAINER_PATH}`,
      HOME: "/tmp",
      NO_COLOR: "1",
      DENO_DIR: "/box/deno",
    },
    passEnv: [],
    mounts: [
      { host: p.repo, container: "/box/repo", readOnly: true },
      { host: p.deno, container: "/box/deno" },
      { host: p.denoBin, container: "/box/bin/deno", readOnly: true },
    ],
    workdir: "/box/repo",
    cmd: ["sh", "-c", script, "sh", ...p.files],
  };
}

/** What every candidate-facing container shares. */
export interface MethodRunParts {
  name: string;
  /** The box folder on the host. */
  box: string;
  /** The environment route's home-path marker: HOME, mounted over the box's home/. */
  homeEnv: string;
  /** The argument route's home-path marker: its inputs/ is the box's inputs/. */
  homeArg: string;
  /** The environment route's other planted variables. */
  envMarkers: Record<string, string>;
  cmd: string[];
}

/** The flags of a method run (steps 6, 7, 9): one box, no network, the key by name. */
export function methodSpec(p: MethodRunParts): ContainerSpec {
  return {
    name: p.name,
    network: false,
    env: {
      ...p.envMarkers,
      PATH: CONTAINER_PATH,
      HOME: p.homeEnv,
      DENO_DIR: "/box/deno",
      NO_COLOR: "1",
    },
    passEnv: ["SWAMP_API_KEY"],
    mounts: [
      { host: p.box, container: "/box" },
      { host: join(p.box, "home"), container: p.homeEnv },
      { host: join(p.box, "inputs"), container: `${p.homeArg}/inputs` },
    ],
    workdir: "/box/repo",
    cmd: p.cmd,
  };
}

/** Step 6: the self-check, with the method-run flags. */
export function selfCheckSpec(
  p: Omit<MethodRunParts, "cmd"> & { deno?: string },
): ContainerSpec {
  const deno = p.deno ?? `${p.homeEnv}/${SWAMP_DENO_IN_HOME}`;
  return methodSpec({
    ...p,
    cmd: [
      deno,
      "run",
      "--allow-net",
      "--allow-read",
      "--allow-env",
      "/box/tools/selfcheck.ts",
    ],
  });
}

/** swamp's argv for describing one type. */
export function describeCmd(type: string): string[] {
  return ["swamp", "model", "type", "describe", type, ...SWAMP_FLAGS];
}

/** swamp's argv for the store helper's create and run, planting the stored-data markers. */
export function storeCmd(
  instance: string,
  values: Record<string, string>,
): string[] {
  return [
    "swamp",
    "model",
    "method",
    "run",
    "@privacy-probe/store",
    "put",
    instance,
    "--input",
    JSON.stringify(values),
    "--literal-inputs",
    ...SWAMP_FLAGS,
  ];
}

/** swamp's argv for creating the candidate's instance with its global arguments. */
export function createCmd(
  type: string,
  instance: string,
  globals: Record<string, unknown>,
): string[] {
  const argv = ["swamp", "model", "create", type, instance];
  for (const [k, v] of Object.entries(globals)) {
    argv.push(
      "--global-arg",
      `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`,
    );
  }
  return [...argv, ...SWAMP_FLAGS];
}

/** swamp's argv for one method run. */
export function methodCmd(
  instance: string,
  method: string,
  args: Record<string, unknown>,
): string[] {
  return [
    "swamp",
    "model",
    "method",
    "run",
    instance,
    method,
    "--input",
    JSON.stringify(args),
    "--literal-inputs",
    ...SWAMP_FLAGS,
  ];
}

/** Whether isolation holds, judged from the self-check's output. */
export function judgeSelfCheck(
  stdout: string,
  expect: { envNames: string[]; homeEntries: string[] },
): { ok: true } | { ok: false; reason: string } {
  let report: {
    dns?: unknown;
    tcp?: unknown;
    folders?: Record<string, unknown>;
    env?: unknown;
  };
  try {
    const line = stdout.trim().split("\n").at(-1) ?? "";
    report = JSON.parse(line);
  } catch {
    return { ok: false, reason: "the isolation self-check did not run" };
  }
  if (!report || typeof report !== "object" || !Array.isArray(report.env)) {
    return { ok: false, reason: "the isolation self-check did not run" };
  }
  if (report.dns !== false || report.tcp !== false) {
    return { ok: false, reason: "the network was reachable from the box" };
  }
  const users = report.folders?.["/Users"];
  if (users !== null && !(Array.isArray(users) && users.length === 0)) {
    return {
      ok: false,
      reason: "something of the host was visible under /Users",
    };
  }
  const home = report.folders?.["/home"];
  if (
    home !== null &&
    !(Array.isArray(home) &&
      home.every((h) => expect.homeEntries.includes(String(h))))
  ) {
    return {
      ok: false,
      reason: "something of the host was visible under /home",
    };
  }
  const allowed = new Set([
    ...expect.envNames,
    ...PODMAN_SETS,
    ...VARIABLES_DENO_SETS,
  ]);
  if (report.env.some((n) => !allowed.has(String(n)))) {
    return {
      ok: false,
      reason: "a variable the probe did not set was visible in the box",
    };
  }
  return { ok: true };
}

/** What one container run gave. */
export interface RunOutput {
  code: number;
  stdout: Uint8Array;
  stderr: Uint8Array;
  timedOut: boolean;
  tooMuch: boolean;
  /** Stopped because what it wrote could not be measured: never "not too much". */
  unmeasured?: boolean;
}

/** Options of one run. */
export interface RunOptions {
  timeoutMs: number;
  /** Added to podman's own environment (the sandbox key, the self-check's bait variables). */
  clientEnv: Record<string, string>;
  /** Called every few seconds; true stops the run as writing too much. */
  tooMuch?: () => Promise<boolean>;
}

/**
 * One check of the size limit. A size that can't be measured (the callback
 * throws) is a failure to measure, never "not too much", so the 2 GiB stop
 * is never turned off by a folder the candidate made unreadable.
 */
export async function sizeCheck(
  tooMuch: () => Promise<boolean>,
): Promise<"ok" | "too much" | "unmeasured"> {
  try {
    return (await tooMuch()) ? "too much" : "ok";
  } catch {
    return "unmeasured";
  }
}

/** The isolation port the service uses. Tests give a fake. */
export interface Podman {
  /** Why isolation can't be set up (no podman, macOS machine not running), or null. */
  check(): Promise<string | null>;
  platform(): Promise<Platform>;
  /** Builds the image if it is missing; why it failed, or null. */
  ensureImage(
    tag: string,
    swampVersion: string,
    containerfile: string,
  ): Promise<string | null>;
  run(spec: ContainerSpec, image: string, opts: RunOptions): Promise<RunOutput>;
  /** The container's log driver, for AC11. */
  logDriver(name: string): Promise<string | null>;
  /** Removes a container by its name; what went wrong, or null. */
  remove(name: string): Promise<string | null>;
}

/** Most output kept from one stream: beyond it the run is stopped. */
export const MAX_STREAM = 64 * 1024 * 1024;

const CLIENT_ENV = [
  "HOME",
  "TMPDIR",
  "XDG_RUNTIME_DIR",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "CONTAINER_HOST",
  "CONTAINER_CONNECTION",
  "CONTAINERS_CONF",
  "CONTAINERS_STORAGE_CONF",
];

/** podman on this machine. */
export class RealPodman implements Podman {
  readonly #path: string;
  #platform?: Platform;

  constructor(opts: { path?: string } = {}) {
    this.#path = opts.path ?? Deno.env.get("PATH") ?? "/usr/bin:/bin";
  }

  async #binary(): Promise<string | null> {
    for (const dir of this.#path.split(DELIMITER)) {
      if (!dir) continue;
      const candidate = join(dir, "podman");
      try {
        const st = await Deno.stat(candidate);
        if (st.isFile) return candidate;
      } catch {
        // not here
      }
    }
    return null;
  }

  #env(extra: Record<string, string> = {}): Record<string, string> {
    const env: Record<string, string> = { PATH: this.#path };
    for (const k of CLIENT_ENV) {
      const v = Deno.env.get(k);
      if (v !== undefined) env[k] = v;
    }
    return { ...env, ...extra };
  }

  async #quick(
    args: string[],
    timeoutMs = 120_000,
  ): Promise<{ ok: boolean; stdout: string }> {
    const bin = await this.#binary();
    if (!bin) return { ok: false, stdout: "" };
    // Only fixed subcommands from this file: machine inspect, info, run --help, image
    // exists, build of the shipped Containerfile.txt, inspect, and rm of a container by
    // the name the probe gave it. An argument array, never a shell, a cleared
    // environment and a timeout.
    // swamp-quality-ignore deno-command: podman is the probe's isolation; fixed subcommands from this file, an argument array, never a shell, a cleared environment, a timeout
    const child = new Deno.Command(bin, {
      args,
      clearEnv: true,
      env: this.#env(),
      stdin: "null",
      stdout: "piped",
      stderr: "null",
    }).spawn();
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // already gone
      }
    }, timeoutMs);
    const out = await child.output();
    clearTimeout(timer);
    return { ok: out.success, stdout: new TextDecoder().decode(out.stdout) };
  }

  async check(): Promise<string | null> {
    if (!(await this.#binary())) return "podman is not installed";
    if ((await this.platform()).os === "darwin") {
      const inspect = await this.#quick(["machine", "inspect"], 30_000);
      try {
        const state = JSON.parse(inspect.stdout)?.[0]?.State;
        if (state !== "running") return "the podman machine is not running";
      } catch {
        return "the podman machine is not running";
      }
    }
    if (
      !(await this.#quick(["info", "--format", "{{.Host.Arch}}"], 30_000)).ok
    ) {
      return "podman is not reachable";
    }
    return null;
  }

  async platform(): Promise<Platform> {
    if (this.#platform) return this.#platform;
    const help = await this.#quick(["run", "--help"], 30_000);
    this.#platform = {
      os: Deno.build.os,
      envHostFlag: help.stdout.includes("--env-host"),
    };
    return this.#platform;
  }

  async ensureImage(
    tag: string,
    swampVersion: string,
    containerfile: string,
  ): Promise<string | null> {
    if ((await this.#quick(["image", "exists", tag], 30_000)).ok) return null;
    const dir = containerfile.slice(0, containerfile.lastIndexOf("/")) || ".";
    const built = await this.#quick(
      [
        "build",
        "--build-arg",
        `SWAMP_VERSION=${swampVersion}`,
        "-t",
        tag,
        "-f",
        containerfile,
        dir,
      ],
      20 * 60_000,
    );
    return built.ok ? null : "the probe's image could not be built";
  }

  async run(
    spec: ContainerSpec,
    image: string,
    opts: RunOptions,
  ): Promise<RunOutput> {
    const bin = await this.#binary();
    if (!bin) throw new Error("podman is not installed");
    const argv = runArgv(spec, image, await this.platform());
    // Every container runs with all capabilities dropped, no new privileges, pids and
    // memory limits and only the probe's own box folders mounted; method runs have no
    // network. The argv comes from runArgv, an array, never a shell; the sandbox key is
    // passed by name from a cleared environment, never in argv; with a timeout and an
    // output cap.
    // swamp-quality-ignore deno-command: podman run is how the probe isolates each candidate run; argv from runArgv, an array, never a shell, the key passed by name, never in argv
    const child = new Deno.Command(bin, {
      args: argv,
      clearEnv: true,
      env: this.#env(opts.clientEnv),
      stdin: "null",
      stdout: "piped",
      stderr: "piped",
    }).spawn();
    let timedOut = false;
    let tooMuch = false;
    let unmeasured = false;
    const stop = () => {
      try {
        child.kill("SIGKILL");
      } catch {
        // already gone
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, opts.timeoutMs);
    const watcher = opts.tooMuch
      ? setInterval(async () => {
        const size = await sizeCheck(opts.tooMuch!);
        if (size === "too much") tooMuch = true;
        if (size === "unmeasured") unmeasured = true;
        if (size !== "ok") stop();
      }, 5000)
      : undefined;
    const read = async (stream: ReadableStream<Uint8Array>) => {
      const parts: Uint8Array[] = [];
      let size = 0;
      for await (const chunk of stream) {
        if (size + chunk.length > MAX_STREAM) {
          tooMuch = true;
          stop();
          continue;
        }
        parts.push(chunk);
        size += chunk.length;
      }
      const out = new Uint8Array(size);
      let at = 0;
      for (const p of parts) {
        out.set(p, at);
        at += p.length;
      }
      return out;
    };
    const [stdout, stderr, status] = await Promise.all([
      read(child.stdout),
      read(child.stderr),
      child.status,
    ]);
    clearTimeout(timer);
    if (watcher !== undefined) clearInterval(watcher);
    if (timedOut || tooMuch || unmeasured) await this.remove(spec.name);
    return { code: status.code, stdout, stderr, timedOut, tooMuch, unmeasured };
  }

  async logDriver(name: string): Promise<string | null> {
    const out = await this.#quick([
      "inspect",
      "--format",
      "{{.HostConfig.LogConfig.Type}}",
      name,
    ], 30_000);
    return out.ok ? out.stdout.trim() : null;
  }

  async remove(name: string): Promise<string | null> {
    const out = await this.#quick(
      ["rm", "-f", "--ignore", "--time", "2", name],
      120_000,
    );
    return out.ok ? null : "a container could not be removed";
  }
}
