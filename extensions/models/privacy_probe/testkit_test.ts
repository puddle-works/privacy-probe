/**
 * Helpers for the probe's tests: git repos made in temp folders, at fixed
 * commits, from tree entries (git mktree, no checkout) or from a fixture
 * folder under tests/fixtures/. Only made-up names and example.test emails.
 *
 * @module
 */
import { join } from "jsr:@std/path@1.1.4";

/** A clean environment for git in tests: no user or system config. */
export function testGitEnv(home: string): Record<string, string> {
  return {
    PATH: Deno.env.get("PATH") ?? "/usr/bin:/bin",
    HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_AUTHOR_NAME: "Test Author",
    GIT_AUTHOR_EMAIL: "author@example.test",
    GIT_COMMITTER_NAME: "Test Author",
    GIT_COMMITTER_EMAIL: "author@example.test",
    GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z",
    GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z",
    LC_ALL: "C",
  };
}

/** Runs git in a folder and returns its standard output. */
export async function git(
  dir: string,
  args: string[],
  input?: Uint8Array,
  env?: Record<string, string>,
): Promise<string> {
  const child = new Deno.Command("git", {
    args: ["-C", dir, ...args],
    clearEnv: true,
    env: env ?? testGitEnv(dir),
    stdin: input ? "piped" : "null",
    stdout: "piped",
    stderr: "piped",
  }).spawn();
  if (input) {
    const w = child.stdin.getWriter();
    await w.write(input);
    await w.close();
  }
  const out = await child.output();
  if (!out.success) {
    throw new Error(`git ${args.join(" ")}: ${new TextDecoder().decode(out.stderr)}`);
  }
  return new TextDecoder().decode(out.stdout).trim();
}

/** One entry of a commit made by `commitFromEntries`. */
export interface Entry {
  path: string;
  mode?: "100644" | "100755" | "120000" | "160000";
  content?: string | Uint8Array;
}

/** A new git repo in a temp folder. */
export async function newRepo(prefix = "pp-test-"): Promise<string> {
  const dir = await Deno.makeTempDir({ prefix });
  await git(dir, ["init", "-q", "-b", "main", "."]);
  return dir;
}

/**
 * Makes a commit from entries with git hash-object and git mktree, never
 * checking it out, so names no checkout would allow can be committed.
 */
export async function commitFromEntries(dir: string, entries: Entry[]): Promise<string> {
  const enc = new TextEncoder();
  type Node = Map<string, Node | { mode: string; oid: string; type: string }>;
  const root: Node = new Map();
  for (const e of entries) {
    const mode = e.mode ?? "100644";
    let oid: string;
    let type = "blob";
    if (mode === "160000") {
      oid = typeof e.content === "string" ? e.content : "1".repeat(40);
      type = "commit";
    } else {
      const bytes = typeof e.content === "string" ? enc.encode(e.content) : e.content ?? new Uint8Array();
      oid = await git(dir, ["hash-object", "-w", "--stdin"], bytes);
    }
    const parts = e.path.split("/");
    let node = root;
    for (const p of parts.slice(0, -1)) {
      let next = node.get(p);
      if (!next || !(next instanceof Map)) {
        next = new Map();
        node.set(p, next);
      }
      node = next as Node;
    }
    node.set(parts.at(-1)!, { mode, oid, type });
  }
  async function write(node: Node): Promise<string> {
    const lines: string[] = [];
    for (const [name, child] of node) {
      if (child instanceof Map) lines.push(`040000 tree ${await write(child)}\t${name}`);
      else lines.push(`${child.mode} ${child.type} ${child.oid}\t${name}`);
    }
    return await git(dir, ["mktree", "-z", "--missing"], enc.encode(lines.join("\0") + "\0"));
  }
  const tree = await write(root);
  const commit = await git(dir, ["commit-tree", tree, "-m", "fixture"]);
  await git(dir, ["update-ref", "refs/heads/main", commit]);
  return commit;
}

/** The repo's tests/fixtures/ folder. */
export const FIXTURES = new URL("../../../tests/fixtures/", import.meta.url).pathname;

/** Copies a fixture into a new git repo in a temp folder and commits it. */
export async function repoFromFixture(name: string): Promise<{ dir: string; commit: string }> {
  const dir = await newRepo(`pp-fixture-${name}-`);
  const src = join(FIXTURES, name);
  async function copy(from: string, to: string) {
    for await (const e of Deno.readDir(from)) {
      const a = join(from, e.name);
      const b = join(to, e.name);
      if (e.isDirectory) {
        await Deno.mkdir(b);
        await copy(a, b);
      } else if (e.isFile) {
        await Deno.copyFile(a, b);
      }
    }
  }
  await copy(src, dir);
  await git(dir, ["add", "-A"]);
  await git(dir, ["commit", "-q", "-m", `fixture ${name}`]);
  return { dir, commit: await git(dir, ["rev-parse", "HEAD"]) };
}

/** sha256 of every file under a folder, by relative path (symlinks by target). */
export async function hashTree(root: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  async function walk(dir: string, rel: string) {
    for await (const e of Deno.readDir(dir)) {
      const p = join(dir, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      const st = await Deno.lstat(p);
      if (st.isSymlink) out[r] = `link:${await Deno.readLink(p)}`;
      else if (st.isDirectory) await walk(p, r);
      else {
        const digest = await crypto.subtle.digest("SHA-256", await Deno.readFile(p));
        out[r] = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
      }
    }
  }
  await walk(root, "");
  return out;
}

/** Whether names that differ only in letter case clash in this folder's file system. */
export async function caseInsensitive(dir: string): Promise<boolean> {
  const probe = join(dir, "CaseProbe");
  await Deno.writeTextFile(probe, "x");
  try {
    await Deno.lstat(join(dir, "caseprobe"));
    return true;
  } catch {
    return false;
  } finally {
    await Deno.remove(probe);
  }
}
