/**
 * Checks against the real podman. They are not unit tests: `make test`
 * leaves them out, and `make test-container` runs them, with the probe's
 * image built for the running swamp and named in PRIVACY_PROBE_IMAGE.
 *
 * @module
 */
import { assertEquals } from "jsr:@std/assert@1.0.19";
import { join } from "jsr:@std/path@1.1.4";
import {
  type ContainerSpec,
  judgeSelfCheck,
  RealPodman,
  selfCheckSpec,
} from "../../extensions/models/privacy_probe/adapters/podman.ts";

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

// Checks against the real podman that need no sandbox key. They need podman
// usable and both images present: the probe's image and the deno image used
// as a stand-in for swamp's own deno (which only a signed-in swamp unpacks).
const STAND_IN = "docker.io/denoland/deno:debian-2.9.9";
const PROBE_IMAGE = Deno.env.get("PRIVACY_PROBE_IMAGE") ?? "";

async function podmanReady(): Promise<string | null> {
  const p = new RealPodman();
  const problem = await p.check();
  if (problem) return problem;
  for (const image of [STAND_IN, PROBE_IMAGE]) {
    if (!image) return "PRIVACY_PROBE_IMAGE is not set";
    const out = await new Deno.Command("podman", { args: ["image", "exists", image] }).output().catch(() => null);
    if (!out?.success) return `image ${image} is not present`;
  }
  return null;
}
const notReady = await podmanReady();
const ignore = notReady !== null;
if (ignore) console.log(`podman checks skipped: ${notReady}`);

Deno.test({
  name: "podman (real): attached output still arrives with --log-driver=none, and inspect shows it",
  ignore,
  fn: async () => {
    const p = new RealPodman();
    const name = `pp-test-logs-${crypto.randomUUID().slice(0, 8)}`;
    try {
      const out = await p.run(spec({ name, passEnv: [], mounts: [], workdir: "/", cmd: ["sh", "-c", "echo to-out; echo to-err >&2"] }), PROBE_IMAGE, { timeoutMs: 60_000, clientEnv: {} });
      assertEquals(new TextDecoder().decode(out.stdout).trim(), "to-out");
      assertEquals(new TextDecoder().decode(out.stderr).trim(), "to-err");
      assertEquals(await p.logDriver(name), "none");
    } finally {
      assertEquals(await p.remove(name), null);
    }
  },
});

Deno.test({
  name: "podman (real): with --unsetenv-all only the probe's variables and HOSTNAME=privacy-probe are set (Q8)",
  ignore,
  fn: async () => {
    const p = new RealPodman();
    const name = `pp-test-env-${crypto.randomUUID().slice(0, 8)}`;
    try {
      const out = await p.run(
        spec({ name, passEnv: [], mounts: [], workdir: "/", env: { PATH: "/usr/bin:/bin", HOME: "/home/x" }, cmd: ["env"] }),
        PROBE_IMAGE,
        { timeoutMs: 60_000, clientEnv: { PP_CALLER_ONLY_VARIABLE: "yes", HTTPS_PROXY: "http://192.0.2.1:3128" } },
      );
      const lines = new TextDecoder().decode(out.stdout).trim().split("\n").sort();
      assertEquals(lines, ["HOME=/home/x", "HOSTNAME=privacy-probe", "PATH=/usr/bin:/bin"]);
    } finally {
      await p.remove(name);
    }
  },
});

Deno.test({
  name: "podman (real): the self-check with no network passes; with network it is refused (AC9)",
  ignore,
  fn: async () => {
    const p = new RealPodman();
    const box = await Deno.makeTempDir({ prefix: "pp-selfcheck-" });
    const names: string[] = [];
    try {
      await Deno.mkdir(join(box, "tools"));
      await Deno.mkdir(join(box, "home"));
      await Deno.mkdir(join(box, "inputs"));
      await Deno.mkdir(join(box, "deno"));
      await Deno.copyFile(new URL("../../extensions/models/privacy_probe/box/selfcheck.ts", import.meta.url).pathname, join(box, "tools/selfcheck.ts"));
      const envMarkers = { USER: "zzaccount" };
      for (const network of [false, true]) {
        const s = selfCheckSpec({ name: `pp-test-sc-${network}-${crypto.randomUUID().slice(0, 6)}`, box, homeEnv: "/home/zzenvhome", homeArg: "/home/zzarghome", envMarkers, deno: "deno" });
        s.passEnv = [];
        s.user = "1000:1000";
        s.entrypoint = s.cmd[0];
        s.cmd = s.cmd.slice(1);
        s.network = network;
        names.push(s.name);
        const out = await p.run(s, STAND_IN, { timeoutMs: 120_000, clientEnv: { PP_CALLER_ONLY_VARIABLE: "yes", HTTPS_PROXY: "http://192.0.2.1:3128" } });
        const verdict = judgeSelfCheck(new TextDecoder().decode(out.stdout), { envNames: Object.keys(s.env), homeEntries: ["zzenvhome", "zzarghome"] });
        assertEquals(verdict.ok, !network, JSON.stringify(verdict));
      }
    } finally {
      for (const n of names) await p.remove(n);
      await Deno.remove(box, { recursive: true });
    }
  },
});
