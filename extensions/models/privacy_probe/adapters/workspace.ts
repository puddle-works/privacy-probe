/**
 * The base folder and the boxes copied from it (plan steps 3, 5, 6, 9, 10,
 * 16), and the safe copy of the commit into the base's `repo/` (Q1, R1, S3).
 *
 * Every walk is an lstat walk: a symlink is recorded or copied as a link, by
 * its target text, and never followed.
 *
 * @module
 */
import { dirname, join } from "jsr:@std/path@1.1.4";
import type { TreeEntry } from "./git.ts";
import type { BaseEntry } from "../domain/locations.ts";
import { CHUNK_SIZE } from "../domain/forms.ts";

/** Folders of the commit that are copied, and the root files. */
export const COPIED_FOLDERS = ["extensions", "workflows", "reports"];
export const COPIED_FILES = ["manifest.yaml", "deno.json", "deno.lock"];

/** sha256 of bytes, as hex. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    bytes as Uint8Array<ArrayBuffer>,
  );
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** sha256 of a file's bytes. */
export async function sha256File(path: string): Promise<string> {
  return await sha256Hex(await Deno.readFile(path));
}

/** The entries that are copied, and the submodules named in the result. */
export function selectEntries(entries: TreeEntry[]): {
  copy: TreeEntry[];
  submodules: string[];
} {
  const copy: TreeEntry[] = [];
  const submodules: string[] = [];
  for (const e of entries) {
    if (e.type === "commit") {
      submodules.push(e.path);
      continue;
    }
    const top = e.path.split("/")[0];
    if (
      COPIED_FILES.includes(e.path) ||
      (COPIED_FOLDERS.includes(top) && e.path.includes("/"))
    ) {
      copy.push(e);
    }
  }
  return { copy, submodules };
}

/** Checks every path before anything is written; returns the rule broken, or null. */
export function checkPaths(paths: string[]): string | null {
  for (const p of paths) {
    const parts = p.split("/");
    if (parts.some((c) => c === "" || c === "." || c === "..")) {
      return "a path has an empty, . or .. component";
    }
  }
  for (const p of paths) {
    if (p.split("/").some((c) => c.toLowerCase() === ".git")) {
      return "a path has a .git component";
    }
  }
  return null;
}

/** What `swamp repo init` made in `repo/`, recorded right after step 4a. */
export interface InitRecord {
  /** Real folders, by relative path. */
  folders: Set<string>;
  /** Regular files and their sha256, by relative path. */
  files: Map<string, string>;
}

/** The lstat walk of `repo/` right after 4a. */
export async function recordInit(repo: string): Promise<InitRecord> {
  const rec: InitRecord = { folders: new Set(), files: new Map() };
  for (const [rel, e] of await recordTree(repo)) {
    if (e.type === "dir") rec.folders.add(rel);
    else if (e.type === "file") rec.files.set(rel, e.sha256!);
  }
  return rec;
}

function isExists(err: unknown): boolean {
  return err instanceof Deno.errors.AlreadyExists;
}

async function lstatOrNull(path: string): Promise<Deno.FileInfo | null> {
  try {
    return await Deno.lstat(path);
  } catch {
    return null;
  }
}

/**
 * Writes the commit's entries into `repo/`: folders first (an existing one
 * only if init made it, by exact name, and it is still a real folder), then
 * regular files with create-new, then symlinks, also create-new. A file init
 * made at a name the commit also writes is removed first, only while it is
 * the same regular file init left. Returns the rule broken, or null.
 */
export async function writeCommit(
  repo: string,
  entries: TreeEntry[],
  init: InitRecord,
): Promise<string | null> {
  const blobs = entries.filter((e) => e.type === "blob");
  const rule = checkPaths(blobs.map((e) => e.path));
  if (rule) return rule;

  for (const e of blobs) {
    const recorded = init.files.get(e.path);
    if (recorded === undefined) continue;
    const st = await lstatOrNull(join(repo, e.path));
    if (!st || !st.isFile || st.isSymlink) {
      return "a file name is already taken";
    }
    if ((await sha256File(join(repo, e.path))) !== recorded) {
      return "a file name is already taken";
    }
    await Deno.remove(join(repo, e.path));
  }

  const folders = new Set<string>();
  for (const e of blobs) {
    const parts = e.path.split("/");
    for (let i = 1; i < parts.length; i++) {
      folders.add(parts.slice(0, i).join("/"));
    }
  }
  const ordered = [...folders].sort((a, b) =>
    a.split("/").length - b.split("/").length || (a < b ? -1 : 1)
  );
  for (const f of ordered) {
    try {
      await Deno.mkdir(join(repo, f));
    } catch (err) {
      if (!isExists(err)) throw err;
      const st = await lstatOrNull(join(repo, f));
      if (!init.folders.has(f) || !st || !st.isDirectory || st.isSymlink) {
        return "a folder name is already taken";
      }
    }
  }

  const decoder = new TextDecoder();
  for (const e of blobs.filter((b) => b.mode !== "120000")) {
    const mode = e.mode === "100755" ? 0o755 : 0o644;
    let file: Deno.FsFile;
    try {
      file = await Deno.open(join(repo, e.path), {
        write: true,
        createNew: true,
        mode,
      });
    } catch (err) {
      if (isExists(err)) return "a file name is already taken";
      throw err;
    }
    try {
      await file.write(e.bytes ?? new Uint8Array());
    } finally {
      file.close();
    }
    await Deno.chmod(join(repo, e.path), mode);
  }
  for (const e of blobs.filter((b) => b.mode === "120000")) {
    try {
      await Deno.symlink(decoder.decode(e.bytes), join(repo, e.path));
    } catch (err) {
      if (isExists(err)) return "a symlink name is already taken";
      throw err;
    }
  }
  return null;
}

/** A new base: `home/`, `repo/` and `deno/`, empty, in a new folder under the temp folder. */
export async function makeBase(): Promise<{
  root: string;
  base: string;
  home: string;
  repo: string;
  deno: string;
}> {
  const root = await Deno.makeTempDir({ prefix: "privacy-probe-" });
  const base = join(root, "base");
  await Deno.mkdir(base);
  for (const d of ["home", "repo", "deno"]) await Deno.mkdir(join(base, d));
  return {
    root,
    base,
    home: join(base, "home"),
    repo: join(base, "repo"),
    deno: join(base, "deno"),
  };
}

/** One entry of an lstat walk. */
export interface WalkEntry {
  rel: string;
  path: string;
  info: Deno.FileInfo;
}

/**
 * Every entry under a folder, depth first, never through a symlink; an entry
 * gone meanwhile is left out. Walked with an explicit stack of open folders,
 * never by recursion, so a tree the candidate nested deep can't run the probe
 * out of stack.
 */
export function walk(root: string, rel = ""): AsyncGenerator<WalkEntry> {
  return walkWith((r) => listFolder(root, r), rel);
}

/** A depth-first walk over folders listed by `list`, with an explicit stack. */
export async function* walkWith(
  list: (rel: string) => Promise<WalkEntry[]>,
  rel: string,
): AsyncGenerator<WalkEntry> {
  const open: Array<{ entries: WalkEntry[]; next: number }> = [
    { entries: await list(rel), next: 0 },
  ];
  while (open.length) {
    const top = open[open.length - 1];
    if (top.next >= top.entries.length) {
      open.pop();
      continue;
    }
    const e = top.entries[top.next++];
    yield e;
    if (e.info.isDirectory && !e.info.isSymlink) {
      open.push({ entries: await list(e.rel), next: 0 });
    }
  }
}

/**
 * Whether an error means the file or folder is no longer there (deleted, or
 * replaced by a file, between listing and reading): it is simply gone.
 */
export function isGone(err: unknown): boolean {
  return err instanceof Deno.errors.NotFound ||
    err instanceof Deno.errors.NotADirectory;
}

/** A file or folder that could not be read, even after making it readable. */
export class Unreadable extends Error {}

/** Makes a file or folder readable; failing is reported by the read that follows. */
export type MakeReadable = (path: string, mode: number) => Promise<void>;

const chmod: MakeReadable = (path, mode) => Deno.chmod(path, mode);

/**
 * One folder's entries, by lstat, sorted. A folder below the root that is
 * gone by the time it is read has no entries, and an entry gone meanwhile is
 * left out: what was deleted during a walk is simply gone, not an error. The
 * root itself must be there.
 */
async function listFolder(root: string, rel: string): Promise<WalkEntry[]> {
  const dir = rel ? join(root, rel) : root;
  const names: string[] = [];
  try {
    for await (const e of Deno.readDir(dir)) names.push(e.name);
  } catch (err) {
    if (rel && isGone(err)) return [];
    throw err;
  }
  names.sort();
  const entries: WalkEntry[] = [];
  for (const name of names) {
    const r = rel ? `${rel}/${name}` : name;
    const path = join(root, r);
    try {
      entries.push({ rel: r, path, info: await Deno.lstat(path) });
    } catch (err) {
      if (!isGone(err)) throw err;
    }
  }
  return entries;
}

/**
 * walk(), for a tree the candidate wrote: a folder that can't be listed
 * (mode 000) or can be listed but not entered (mode 0400) is made 0700 once
 * and read again; if it still can't be, Unreadable.
 */
export function readableWalk(
  root: string,
  makeReadable: MakeReadable = chmod,
  rel = "",
): AsyncGenerator<WalkEntry> {
  return walkWith(async (r) => {
    const dir = r ? join(root, r) : root;
    for (let attempt = 0;; attempt++) {
      try {
        return await listFolder(root, r);
      } catch (err) {
        if (!(err instanceof Deno.errors.PermissionDenied)) throw err;
        if (attempt > 0) throw new Unreadable("a file could not be read");
        await makeReadable(dir, 0o700).catch(() => {});
      }
    }
  }, rel);
}

/** The record of a tree: each regular file by hash, each symlink by its target text. */
export async function recordTree(
  root: string,
): Promise<Map<string, BaseEntry>> {
  const out = new Map<string, BaseEntry>();
  for await (const e of walk(root)) {
    try {
      if (e.info.isSymlink) {
        out.set(e.rel, {
          type: "symlink",
          target: await Deno.readLink(e.path),
        });
      } else if (e.info.isDirectory) out.set(e.rel, { type: "dir" });
      else if (e.info.isFile) {
        out.set(e.rel, { type: "file", sha256: await sha256File(e.path) });
      }
    } catch (err) {
      if (!isGone(err)) throw err; // gone meanwhile: left out
    }
  }
  return out;
}

/** The bytes of every regular file under a folder, for the marker clash check (R4). */
export async function readCandidateFiles(root: string): Promise<Uint8Array[]> {
  const out: Uint8Array[] = [];
  for await (const e of walk(root)) {
    if (e.info.isFile && !e.info.isSymlink) {
      out.push(await Deno.readFile(e.path));
    }
  }
  return out;
}

/** Copies a tree; symlinks are recreated as symlinks, never followed. */
export async function copyTree(from: string, to: string): Promise<void> {
  await Deno.mkdir(to, { recursive: true });
  for await (const e of walk(from)) {
    const dest = join(to, e.rel);
    if (e.info.isSymlink) await Deno.symlink(await Deno.readLink(e.path), dest);
    else if (e.info.isDirectory) await Deno.mkdir(dest);
    else if (e.info.isFile) {
      await Deno.copyFile(e.path, dest);
      if (e.info.mode !== null) await Deno.chmod(dest, e.info.mode & 0o777);
    }
  }
}

/** Writes a new file in a box: create-new, its parent folders made as real folders. */
export async function writeNew(
  root: string,
  rel: string,
  bytes: Uint8Array,
): Promise<void> {
  const parent = dirname(join(root, rel));
  await Deno.mkdir(parent, { recursive: true });
  const st = await Deno.lstat(parent);
  if (!st.isDirectory || st.isSymlink) {
    throw new Error("a box folder is not a real folder");
  }
  const file = await Deno.open(join(root, rel), {
    write: true,
    createNew: true,
    mode: 0o644,
  });
  try {
    await file.write(bytes);
  } finally {
    file.close();
  }
}

/** A file's bytes in chunks. */
export async function* readChunks(
  path: string,
  size = CHUNK_SIZE,
): AsyncGenerator<Uint8Array> {
  const file = await Deno.open(path, { read: true });
  try {
    const buf = new Uint8Array(size);
    while (true) {
      const n = await file.read(buf);
      if (n === null) break;
      yield buf.slice(0, n);
    }
  } finally {
    file.close();
  }
}

/**
 * The total size of the regular files under a folder. A folder that can't be
 * read even after making it readable throws (Unreadable): a size that can't
 * be measured is never taken as small.
 */
export async function treeSize(
  root: string,
  makeReadable: MakeReadable = chmod,
): Promise<number> {
  let total = 0;
  for await (const e of readableWalk(root, makeReadable)) {
    if (e.info.isFile) total += e.info.size;
  }
  return total;
}

/** Removes a tree; returns what went wrong, or null. */
export async function removeTree(path: string): Promise<string | null> {
  try {
    await Deno.remove(path, { recursive: true });
    return null;
  } catch (err) {
    if (err instanceof Deno.errors.NotFound) return null;
    try {
      for await (const e of walk(path)) {
        if (e.info.isDirectory && !e.info.isSymlink) {
          await Deno.chmod(e.path, 0o700);
        }
      }
      await Deno.remove(path, { recursive: true });
      return null;
    } catch {
      return "a probe folder could not be removed";
    }
  }
}
