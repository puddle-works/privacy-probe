/**
 * Reading one commit out of the candidate's checkout (plan steps 1 and 3).
 *
 * Every git call runs with a cleared environment and the variables below, so
 * git never fetches a missing object, never swaps content through a replace
 * ref, never takes an optional lock, never asks for a password and reads no
 * user or system config (Q7). `core.fsmonitor` and hooks are switched off on
 * the command line. Blobs are read raw with `git cat-file --batch`, so no
 * `.gitattributes` rule and no filter driver applies (P8). The checkout is
 * never written.
 *
 * @module
 */
import { isAbsolute } from "jsr:@std/path@1.1.4";

/** The environment of every git call. */
export const GIT_ENV: Record<string, string> = {
  GIT_NO_LAZY_FETCH: "1",
  GIT_NO_REPLACE_OBJECTS: "1",
  GIT_OPTIONAL_LOCKS: "0",
  GIT_TERMINAL_PROMPT: "0",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  LC_ALL: "C",
};

const NOT_ALL_OBJECTS = "the commit's objects are not all in the checkout";

/** One entry of the commit's tree. */
export interface TreeEntry {
  path: string;
  mode: string;
  type: "blob" | "commit";
  oid: string;
  /** The raw blob bytes; absent for a submodule. */
  bytes?: Uint8Array;
}

interface GitOut {
  ok: boolean;
  stdout: Uint8Array;
}

async function gitIn(
  checkout: string,
  args: string[],
  extraEnv: Record<string, string> = {},
  input?: Uint8Array,
): Promise<GitOut> {
  // Reads the given commit only (rev-parse, cat-file, ls-tree): fixed subcommands, an
  // argument array, never a shell, a cleared environment with no user or system config,
  // hooks and fsmonitor off and no lazy fetch, so nothing in the checkout runs.
  // swamp-quality-ignore deno-command: git reads the one commit the probe is given: fixed read-only subcommands, an argument array, never a shell, a cleared environment, no hooks
  const child = new Deno.Command("git", {
    args: [
      "-c",
      "core.fsmonitor=false",
      "-c",
      "core.hooksPath=/dev/null",
      "-C",
      checkout,
      ...args,
    ],
    clearEnv: true,
    env: {
      PATH: Deno.env.get("PATH") ?? "/usr/bin:/bin",
      ...GIT_ENV,
      ...extraEnv,
    },
    stdin: input ? "piped" : "null",
    stdout: "piped",
    stderr: "null",
  }).spawn();
  if (input) {
    const w = child.stdin.getWriter();
    await w.write(input);
    await w.close();
  }
  const out = await child.output();
  return { ok: out.success, stdout: out.stdout };
}

const text = (b: Uint8Array) => new TextDecoder().decode(b).trim();

/**
 * Step 1's checks of the checkout and the commit. Returns why it is refused,
 * or null. A commit whose objects are not all in the checkout is refused.
 */
export async function checkCommit(
  checkout: string,
  commit: string,
  extraEnv: Record<string, string> = {},
): Promise<string | null> {
  if (!checkout) return "the checkout is empty";
  if (!isAbsolute(checkout)) return "the checkout must be an absolute path";
  try {
    if (!(await Deno.stat(checkout)).isDirectory) {
      return "the checkout is not a folder";
    }
  } catch {
    return "the checkout does not exist";
  }
  const bare = await gitIn(
    checkout,
    ["rev-parse", "--is-bare-repository"],
    extraEnv,
  );
  if (!bare.ok) return "the checkout is not a git checkout";
  if (text(bare.stdout) !== "true") {
    const top = await gitIn(
      checkout,
      ["rev-parse", "--show-toplevel"],
      extraEnv,
    );
    const toplevel = top.ok ? text(top.stdout) : "";
    const real = await Deno.realPath(checkout);
    if (!toplevel || (await Deno.realPath(toplevel)) !== real) {
      return "the checkout is not the top of a git checkout";
    }
  }
  if (!commit) return "the commit is empty";
  if (!/^[0-9a-f]{40}$/.test(commit)) {
    return "the commit must be the full 40-character commit ID";
  }
  if (
    !(await gitIn(checkout, ["cat-file", "-e", `${commit}^{commit}`], extraEnv))
      .ok
  ) {
    return "the commit is not in the checkout";
  }
  const listed = await listTree(checkout, commit, extraEnv);
  if (!listed) return NOT_ALL_OBJECTS;
  const blobs = listed.filter((e) => e.type === "blob").map((e) => e.oid);
  if (blobs.length) {
    const check = await gitIn(
      checkout,
      ["cat-file", "--batch-check"],
      extraEnv,
      new TextEncoder().encode(blobs.join("\n") + "\n"),
    );
    if (!check.ok || /\bmissing\b/.test(text(check.stdout))) {
      return NOT_ALL_OBJECTS;
    }
  }
  return null;
}

async function listTree(
  checkout: string,
  commit: string,
  extraEnv: Record<string, string>,
): Promise<TreeEntry[] | null> {
  const out = await gitIn(checkout, [
    "ls-tree",
    "-r",
    "-z",
    "--full-tree",
    commit,
  ], extraEnv);
  if (!out.ok) return null;
  const entries: TreeEntry[] = [];
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let start = 0;
  for (let i = 0; i < out.stdout.length; i++) {
    if (out.stdout[i] !== 0) continue;
    const record = out.stdout.subarray(start, i);
    start = i + 1;
    const tab = record.indexOf(9);
    const [mode, type, oid] = new TextDecoder().decode(record.subarray(0, tab))
      .split(" ");
    let path: string;
    try {
      path = decoder.decode(record.subarray(tab + 1));
    } catch {
      path = "\0";
    }
    if (type !== "blob" && type !== "commit") continue;
    entries.push({ path, mode, type, oid });
  }
  return entries;
}

/** Reads every entry of the commit with its raw bytes, or says why it can't. */
export async function readCommit(
  checkout: string,
  commit: string,
  extraEnv: Record<string, string> = {},
): Promise<{ entries: TreeEntry[] } | { refused: string }> {
  const entries = await listTree(checkout, commit, extraEnv);
  if (!entries) return { refused: NOT_ALL_OBJECTS };
  if (entries.some((e) => e.path === "\0")) {
    return { refused: "a path is not valid UTF-8" };
  }
  const blobs = entries.filter((e) => e.type === "blob");
  if (blobs.length === 0) return { entries };
  const out = await gitIn(
    checkout,
    ["cat-file", "--batch"],
    extraEnv,
    new TextEncoder().encode(blobs.map((b) => b.oid).join("\n") + "\n"),
  );
  if (!out.ok) return { refused: NOT_ALL_OBJECTS };
  const bytes = new Map<string, Uint8Array>();
  let pos = 0;
  const buf = out.stdout;
  while (pos < buf.length) {
    const nl = buf.indexOf(10, pos);
    if (nl < 0) break;
    const header = new TextDecoder().decode(buf.subarray(pos, nl)).split(" ");
    if (header[1] === "missing" || header.length < 3) {
      return { refused: NOT_ALL_OBJECTS };
    }
    const size = Number(header[2]);
    bytes.set(header[0], buf.slice(nl + 1, nl + 1 + size));
    pos = nl + 1 + size + 1;
  }
  for (const b of blobs) {
    const got = bytes.get(b.oid);
    if (!got) return { refused: NOT_ALL_OBJECTS };
    b.bytes = got;
  }
  return { entries };
}
