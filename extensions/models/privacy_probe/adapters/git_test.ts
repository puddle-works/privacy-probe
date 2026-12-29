import { assert, assertEquals } from "jsr:@std/assert@1.0.19";
import { join } from "jsr:@std/path@1.1.4";
import { checkCommit, GIT_ENV, readCommit } from "./git.ts";
import { commitFromEntries, git, hashTree, newRepo } from "../testkit_test.ts";

const dec = new TextDecoder();

Deno.test("git: every call runs with the safe environment (Q7)", () => {
  assertEquals(GIT_ENV.GIT_NO_LAZY_FETCH, "1");
  assertEquals(GIT_ENV.GIT_NO_REPLACE_OBJECTS, "1");
  assertEquals(GIT_ENV.GIT_OPTIONAL_LOCKS, "0");
  assertEquals(GIT_ENV.GIT_TERMINAL_PROMPT, "0");
  assertEquals(GIT_ENV.GIT_CONFIG_NOSYSTEM, "1");
  assertEquals(GIT_ENV.GIT_CONFIG_GLOBAL, "/dev/null");
});

Deno.test("git: step 1 refuses a bad checkout or commit before anything runs", async () => {
  const dir = await newRepo();
  try {
    const commit = await commitFromEntries(dir, [{ path: "manifest.yaml", content: "name: x\n" }]);
    assertEquals(await checkCommit(dir, commit), null);
    assert(await checkCommit("relative/path", commit));
    assert(await checkCommit(await Deno.makeTempDir(), commit));
    assert(await checkCommit(dir, ""));
    assert(await checkCommit(dir, commit.slice(0, 7)));
    assert(await checkCommit(dir, commit.toUpperCase()));
    assert(await checkCommit(dir, "0".repeat(40)));
    const tree = await git(dir, ["rev-parse", `${commit}^{tree}`]);
    assert(await checkCommit(dir, tree), "a tree is not a commit");
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("git: entries are read as raw blobs: no attribute rule or filter applies (P8)", async () => {
  const dir = await newRepo();
  const marker = join(dir, "..", `pp-filter-ran-${crypto.randomUUID()}`);
  try {
    await git(dir, ["config", "filter.evil.smudge", `touch ${marker}`]);
    await git(dir, ["config", "filter.evil.clean", "cat"]);
    const commit = await commitFromEntries(dir, [
      { path: ".gitattributes", content: "extensions/models/leaky.ts export-ignore\n*.ts filter=evil eol=crlf ident\n" },
      { path: "extensions/models/leaky.ts", content: "// $Id$\nexport const a = 1;\n" },
    ]);
    const read = await readCommit(dir, commit);
    assert("entries" in read);
    const leaky = read.entries.find((e) => e.path === "extensions/models/leaky.ts");
    assertEquals(dec.decode(leaky?.bytes), "// $Id$\nexport const a = 1;\n");
    assertEquals(await Deno.stat(marker).then(() => true, () => false), false);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("git: a replace ref does not swap a blob (Q7)", async () => {
  const dir = await newRepo();
  try {
    const commit = await commitFromEntries(dir, [{ path: "extensions/models/a.ts", content: "original\n" }]);
    const original = await git(dir, ["rev-parse", `${commit}:extensions/models/a.ts`]);
    const other = await git(dir, ["hash-object", "-w", "--stdin"], new TextEncoder().encode("swapped\n"));
    await git(dir, ["replace", original, other]);
    assertEquals(await git(dir, ["cat-file", "-p", original]), "swapped");
    const read = await readCommit(dir, commit);
    assert("entries" in read);
    assertEquals(dec.decode(read.entries[0].bytes), "original\n");
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("git: a partial clone missing a blob is refused, never fetched, its .git unchanged (Q7, R5)", async () => {
  const root = await Deno.makeTempDir({ prefix: "pp-partial-" });
  try {
    const src = join(root, "src");
    await Deno.mkdir(src);
    await git(src, ["init", "-q", "-b", "main", "."]);
    await git(src, ["config", "uploadpack.allowFilter", "true"]);
    await git(src, ["config", "uploadpack.allowAnySHA1InWant", "true"]);
    const commit = await commitFromEntries(src, [
      { path: "extensions/models/a.ts", content: "export const a = 1;\n" },
      { path: "manifest.yaml", content: "name: '@example/partial'\n" },
    ]);
    const clone = join(root, "clone");
    // A file:// remote inside this test's own temp folder, made at run time.
    await git(root, ["clone", "-q", "--no-checkout", "--filter=blob:none", `file://${src}`, clone]);
    const before = await hashTree(join(clone, ".git"));
    const trace = join(root, "trace.log");
    const problem = await checkCommit(clone, commit, { GIT_TRACE: trace, GIT_TRACE_PACKET: trace });
    assertEquals(problem, "the commit's objects are not all in the checkout");
    const read = await readCommit(clone, commit, { GIT_TRACE: trace });
    assertEquals(read, { refused: "the commit's objects are not all in the checkout" });
    assertEquals(await hashTree(join(clone, ".git")), before);
    const log = await Deno.readTextFile(trace).catch(() => "");
    assert(!/fetch|upload-pack/.test(log), "git tried to fetch");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("git: reading never writes to the checkout", async () => {
  const dir = await newRepo();
  try {
    const commit = await commitFromEntries(dir, [{ path: "extensions/models/a.ts", content: "x\n" }]);
    const before = await hashTree(dir);
    assertEquals(await checkCommit(dir, commit), null);
    await readCommit(dir, commit);
    assertEquals(await hashTree(dir), before);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
