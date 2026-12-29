import { assert, assertEquals } from "jsr:@std/assert@1.0.19";
import { join } from "jsr:@std/path@1.1.4";
import { readCommit } from "./git.ts";
import {
  checkPaths,
  copyTree,
  type InitRecord,
  makeBase,
  readableWalk,
  readCandidateFiles,
  recordInit,
  recordTree,
  removeTree,
  treeSize,
  selectEntries,
  sha256Hex,
  walk,
  walkWith,
  writeCommit,
} from "./workspace.ts";
import { caseInsensitive, commitFromEntries, type Entry, newRepo } from "../testkit_test.ts";

const enc = new TextEncoder();
const dec = new TextDecoder();
const NO_INIT: InitRecord = { folders: new Set(), files: new Map() };

async function entriesOf(entries: Entry[]) {
  const dir = await newRepo();
  try {
    const commit = await commitFromEntries(dir, entries);
    const read = await readCommit(dir, commit);
    assert("entries" in read);
    return selectEntries(read.entries);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

async function isEmpty(dir: string) {
  for await (const _ of Deno.readDir(dir)) return false;
  return true;
}

Deno.test("copy: path rules refuse empty, . and .. components and .git in any case (Q1)", () => {
  assertEquals(checkPaths(["extensions/models/a.ts", "manifest.yaml"]), null);
  assertEquals(checkPaths(["extensions/../x"]), "a path has an empty, . or .. component");
  assertEquals(checkPaths(["extensions/./x"]), "a path has an empty, . or .. component");
  assertEquals(checkPaths(["extensions//x"]), "a path has an empty, . or .. component");
  assertEquals(checkPaths(["/abs"]), "a path has an empty, . or .. component");
  assertEquals(checkPaths(["extensions/.GIT/config"]), "a path has a .git component");
  assertEquals(checkPaths([".git/hooks/x"]), "a path has a .git component");
});

Deno.test("copy: only extensions/, workflows/, reports/ and the three root files; submodules named", async () => {
  const s = await entriesOf([
    { path: "extensions/models/a.ts", content: "a" },
    { path: "workflows/workflow-x.yaml", content: "w" },
    { path: "reports/r.ts", content: "r" },
    { path: "manifest.yaml", content: "name: x" },
    { path: "deno.json", content: "{}" },
    { path: "deno.lock", content: "{}" },
    { path: "README.md", content: "no" },
    { path: "src/other.ts", content: "no" },
    { path: "extensions/vendor/lib", mode: "160000" },
  ]);
  assertEquals(s.copy.map((e) => e.path).sort(), [
    "deno.json",
    "deno.lock",
    "extensions/models/a.ts",
    "manifest.yaml",
    "reports/r.ts",
    "workflows/workflow-x.yaml",
  ]);
  assertEquals(s.submodules, ["extensions/vendor/lib"]);
});

Deno.test("unsafe-paths (a): a symlink Models beside models/x.ts never writes outside repo/", async () => {
  const outside = await Deno.makeTempDir({ prefix: "pp-outside-" });
  const repo = await Deno.makeTempDir({ prefix: "pp-repo-" });
  try {
    const s = await entriesOf([
      { path: "extensions/Models", mode: "120000", content: outside },
      { path: "extensions/models/x.ts", content: "export const x = 1;\n" },
    ]);
    const refused = await writeCommit(repo, s.copy, NO_INIT);
    if (await caseInsensitive(repo)) {
      assertEquals(refused, "a symlink name is already taken");
    } else {
      assertEquals(refused, null);
      assertEquals(await Deno.readTextFile(join(repo, "extensions/models/x.ts")), "export const x = 1;\n");
      assertEquals(await Deno.readLink(join(repo, "extensions/Models")), outside);
    }
    assert(await isEmpty(outside), "nothing is written in the test's own folder");
  } finally {
    await Deno.remove(outside, { recursive: true });
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("unsafe-paths (b, c): a .. entry or a .GIT folder refuses the commit before any write", async () => {
  for (const bad of [
    [{ path: "extensions/..", content: "x" }, { path: "extensions/models/a.ts", content: "a" }],
    [{ path: "extensions/.GIT/config", content: "x" }, { path: "extensions/models/a.ts", content: "a" }],
  ]) {
    const repo = await Deno.makeTempDir({ prefix: "pp-repo-" });
    try {
      const s = await entriesOf(bad);
      const refused = await writeCommit(repo, s.copy, NO_INIT);
      assert(refused?.includes("component"), refused ?? "not refused");
      assert(await isEmpty(repo), "nothing was written");
    } finally {
      await Deno.remove(repo, { recursive: true });
    }
  }
});

Deno.test("unsafe-paths (d): two names differing only in letter case", async () => {
  const repo = await Deno.makeTempDir({ prefix: "pp-repo-" });
  try {
    const s = await entriesOf([
      { path: "extensions/models/a.ts", content: "lower" },
      { path: "extensions/models/A.ts", content: "upper" },
    ]);
    const refused = await writeCommit(repo, s.copy, NO_INIT);
    if (await caseInsensitive(repo)) assertEquals(refused, "a file name is already taken");
    else assertEquals(refused, null);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("T1: an unchanged init deno.json is replaced by the commit's bytes", async () => {
  const repo = await Deno.makeTempDir({ prefix: "pp-repo-" });
  try {
    await Deno.writeTextFile(join(repo, "deno.json"), '{"init":true}');
    const init = await recordInit(repo);
    assertEquals(init.files.get("deno.json"), await sha256Hex(enc.encode('{"init":true}')));
    const s = await entriesOf([{ path: "deno.json", content: '{"commit":true}' }]);
    assertEquals(await writeCommit(repo, s.copy, init), null);
    assertEquals(await Deno.readTextFile(join(repo, "deno.json")), '{"commit":true}');
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("T1: a changed init deno.json, or a symlink at that name, refuses the commit", async () => {
  const s = await entriesOf([{ path: "deno.json", content: '{"commit":true}' }]);
  {
    const repo = await Deno.makeTempDir({ prefix: "pp-repo-" });
    try {
      await Deno.writeTextFile(join(repo, "deno.json"), '{"init":true}');
      const init = await recordInit(repo);
      await Deno.writeTextFile(join(repo, "deno.json"), '{"changed":true}');
      assertEquals(await writeCommit(repo, s.copy, init), "a file name is already taken");
      assertEquals(await Deno.readTextFile(join(repo, "deno.json")), '{"changed":true}');
    } finally {
      await Deno.remove(repo, { recursive: true });
    }
  }
  {
    const repo = await Deno.makeTempDir({ prefix: "pp-repo-" });
    const outside = await Deno.makeTempDir({ prefix: "pp-outside-" });
    try {
      await Deno.writeTextFile(join(repo, "deno.json"), '{"init":true}');
      const init = await recordInit(repo);
      await Deno.remove(join(repo, "deno.json"));
      await Deno.symlink(join(outside, "target.json"), join(repo, "deno.json"));
      assertEquals(await writeCommit(repo, s.copy, init), "a file name is already taken");
      assert(await isEmpty(outside));
    } finally {
      await Deno.remove(repo, { recursive: true });
      await Deno.remove(outside, { recursive: true });
    }
  }
});

Deno.test("init-folders: folders init made are accepted; a symlink where init made a folder refuses (R1)", async () => {
  const commit: Entry[] = [
    { path: "extensions/models/a.ts", content: "a" },
    { path: "workflows/workflow-a.yaml", content: "w" },
    { path: "reports/r.ts", content: "r" },
    { path: "deno.json", content: "{}" },
    { path: "deno.lock", content: "{}" },
    { path: "manifest.yaml", content: "name: a" },
  ];
  const s = await entriesOf(commit);
  const repo = await Deno.makeTempDir({ prefix: "pp-repo-" });
  try {
    for (const f of ["extensions", "extensions/models", "workflows", "reports"]) await Deno.mkdir(join(repo, f));
    const init = await recordInit(repo);
    assertEquals([...init.folders].sort(), ["extensions", "extensions/models", "reports", "workflows"]);
    assertEquals(await writeCommit(repo, s.copy, init), null);
    assertEquals(await Deno.readTextFile(join(repo, "extensions/models/a.ts")), "a");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
  const repo2 = await Deno.makeTempDir({ prefix: "pp-repo-" });
  const outside = await Deno.makeTempDir({ prefix: "pp-outside-" });
  try {
    const init: InitRecord = { folders: new Set(["extensions", "extensions/models"]), files: new Map() };
    await Deno.mkdir(join(repo2, "extensions"));
    await Deno.symlink(outside, join(repo2, "extensions/models"));
    assertEquals(await writeCommit(repo2, s.copy, init), "a folder name is already taken");
    assert(await isEmpty(outside));
  } finally {
    await Deno.remove(repo2, { recursive: true });
    await Deno.remove(outside, { recursive: true });
  }
});

Deno.test("copy: modes kept; symlinks written last as links", async () => {
  const s = await entriesOf([
    { path: "extensions/models/run.sh", mode: "100755", content: "#!/bin/sh\n" },
    { path: "extensions/models/link.ts", mode: "120000", content: "run.sh" },
  ]);
  const repo = await Deno.makeTempDir({ prefix: "pp-repo-" });
  try {
    assertEquals(await writeCommit(repo, s.copy, NO_INIT), null);
    assertEquals((await Deno.stat(join(repo, "extensions/models/run.sh"))).mode! & 0o111, 0o111);
    assertEquals(await Deno.readLink(join(repo, "extensions/models/link.ts")), "run.sh");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("base: made under the temp folder with home/, repo/ and deno/; removed whole", async () => {
  const b = await makeBase();
  try {
    for (const d of ["home", "repo", "deno"]) assert((await Deno.lstat(join(b.base, d))).isDirectory);
  } finally {
    assertEquals(await removeTree(b.root), null);
  }
  assertEquals(await Deno.stat(b.root).then(() => true, () => false), false);
});

Deno.test("S4: the base record and the marker clash read never follow a symlink", async () => {
  const outside = await Deno.makeTempDir({ prefix: "pp-outside-" });
  const root = await Deno.makeTempDir({ prefix: "pp-base-" });
  try {
    await Deno.writeTextFile(join(outside, "secret.txt"), "Qzxvbnmlkj Poiuytr");
    await Deno.mkdir(join(root, "repo"));
    await Deno.writeTextFile(join(root, "repo/a.ts"), "plain");
    await Deno.symlink(join(outside, "secret.txt"), join(root, "repo/link.txt"));
    const record = await recordTree(root);
    assertEquals(record.get("repo/link.txt"), { type: "symlink", target: join(outside, "secret.txt") });
    assertEquals(record.get("repo/a.ts")?.type, "file");
    const texts = await readCandidateFiles(join(root, "repo"));
    assertEquals(texts.length, 1);
    assertEquals(dec.decode(texts[0]), "plain");
  } finally {
    await Deno.remove(outside, { recursive: true });
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("box: a copy of the base recreates symlinks as symlinks and never follows them", async () => {
  const outside = await Deno.makeTempDir({ prefix: "pp-outside-" });
  const root = await Deno.makeTempDir({ prefix: "pp-base-" });
  const box = await Deno.makeTempDir({ prefix: "pp-box-" });
  try {
    await Deno.mkdir(join(root, "repo/sub"), { recursive: true });
    await Deno.writeTextFile(join(root, "repo/sub/a.ts"), "a");
    await Deno.symlink(outside, join(root, "repo/out"));
    await copyTree(root, join(box, "copy"));
    assertEquals(await Deno.readTextFile(join(box, "copy/repo/sub/a.ts")), "a");
    assertEquals(await Deno.readLink(join(box, "copy/repo/out")), outside);
    assert(await isEmpty(outside));
  } finally {
    for (const d of [outside, root, box]) await Deno.remove(d, { recursive: true });
  }
});

Deno.test("treeSize (round 2): a mode-000 or mode-0400 folder is made readable and measured; one that stays so throws", async () => {
  const root = await Deno.makeTempDir({ prefix: "pp-size-" });
  try {
    for (const [name, mode] of [["sealed", 0o000], ["listable", 0o400]] as const) {
      await Deno.mkdir(join(root, name));
      await Deno.writeTextFile(join(root, name, "inner.txt"), "12345");
      await Deno.chmod(join(root, name), mode);
    }
    assertEquals(await treeSize(root), 10);
    for (const [name, mode] of [["sealed", 0o000], ["listable", 0o400]] as const) {
      await Deno.chmod(join(root, name), mode);
      let threw = false;
      try {
        await treeSize(root, () => Promise.resolve());
      } catch {
        threw = true;
      }
      assert(threw, name);
      await Deno.chmod(join(root, name), 0o700);
    }
  } finally {
    await removeTree(root);
  }
});

/** A tree with a/inner.txt, b/deep/inner.txt and c.txt, each 5 bytes. */
async function threeEntries(): Promise<string> {
  const root = await Deno.makeTempDir({ prefix: "pp-gone-" });
  await Deno.mkdir(join(root, "a"));
  await Deno.writeTextFile(join(root, "a/inner.txt"), "12345");
  await Deno.mkdir(join(root, "b/deep"), { recursive: true });
  await Deno.writeTextFile(join(root, "b/deep/inner.txt"), "12345");
  await Deno.writeTextFile(join(root, "c.txt"), "12345");
  return root;
}

Deno.test("walks (round 3): a folder deleted between listing and reading is simply gone, in every walk", async () => {
  for (const which of ["walk", "readableWalk"] as const) {
    const root = await threeEntries();
    try {
      const seen: string[] = [];
      const it = which === "walk" ? walk(root) : readableWalk(root);
      for await (const e of it) {
        seen.push(e.rel);
        // Listed (its entry was read), then deleted before the walk reads it.
        if (e.rel === "a" || e.rel === "b/deep") await Deno.remove(e.path, { recursive: true });
      }
      assertEquals(seen, ["a", "b", "b/deep", "c.txt"], which);
    } finally {
      await removeTree(root);
    }
  }
});

Deno.test("treeSize (round 3): a folder deleted during the walk is gone, not unmeasured", async () => {
  const root = await threeEntries();
  try {
    // a can't be listed; by the time it is made readable, it has been deleted.
    await Deno.chmod(join(root, "a"), 0o000);
    const size = await treeSize(root, async (path) => {
      await Deno.chmod(path, 0o700);
      await Deno.remove(path, { recursive: true });
    });
    assertEquals(size, 10);
  } finally {
    await removeTree(root);
  }
});

Deno.test("recordTree (round 3): a file or folder gone during the base record is left out", async () => {
  const root = await threeEntries();
  try {
    const seen: string[] = [];
    for await (const e of walk(root)) {
      seen.push(e.rel);
      if (e.rel === "b") await Deno.remove(e.path, { recursive: true });
    }
    assertEquals(seen, ["a", "a/inner.txt", "b", "c.txt"]);
    const rec = await recordTree(root);
    assertEquals([...rec.keys()].sort(), ["a", "a/inner.txt", "c.txt"]);
  } finally {
    await removeTree(root);
  }
});

Deno.test("walks (round 4): a tree 100,000 folders deep is walked with a stack, depth first, without running out of stack", async () => {
  // A host path can't be this deep, so the folders are listed by a stand-in.
  const depth = 100_000;
  const info = (isDirectory: boolean) => ({ isDirectory, isFile: !isDirectory, isSymlink: false, size: 1 }) as Deno.FileInfo;
  const list = (rel: string): Promise<{ rel: string; path: string; info: Deno.FileInfo }[]> => {
    const level = rel ? (rel.length + 1) / 2 : 0; // "d/d/…/d"
    const at = (name: string) => (rel ? `${rel}/${name}` : name);
    if (level >= depth) return Promise.resolve([]);
    return Promise.resolve([
      { rel: at("d"), path: at("d"), info: info(true) },
      { rel: at("f.txt"), path: at("f.txt"), info: info(false) },
    ]);
  };
  let n = 0;
  let deepest = 0;
  const order: string[] = [];
  for await (const e of walkWith(list, "")) {
    n++;
    if (order.length < 4) order.push(e.rel);
    if (e.info.isDirectory) deepest++;
  }
  assertEquals(n, 2 * depth);
  assertEquals(deepest, depth);
  assertEquals(order, ["d", "d/d", "d/d/d", "d/d/d/d"]);
});
