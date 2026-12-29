# ADR 0006: A fresh box per run from a base no candidate code touched, and the safe copy of the commit

Status: accepted (request #926)

## Context

A candidate method can change anything it can write: its own copied code,
its input files, swamp's sign-in cache, or a symlink where the next run's
inputs go. The commit itself can hold paths no checkout would allow.

## Decision

The base (`home/`, `repo/`, `deno/` in a new folder under the system temp
folder) is made by the setup steps alone and is never mounted into a
container that runs candidate code. The self-check, the describe step and
each method's planted run and failure run get a fresh box copied from it,
symlinks recreated as symlinks and never followed. In each box every host
write (input files, fixture files, the helper) happens first and is recorded
by path and hash; only then do containers start, and the host never writes to
that box again. After each run the box is searched by an lstat walk, then
removed.

The commit is copied with `git ls-tree -r -z` and `git cat-file --batch` under
a safe git environment (`GIT_NO_LAZY_FETCH`, `GIT_NO_REPLACE_OBJECTS`,
`GIT_OPTIONAL_LOCKS=0`, no user or system config): raw blobs, so no
`.gitattributes` rule or filter applies, and a missing object is refused, never
fetched. Only `extensions/`, `workflows/`, `reports/` and the root
`manifest.yaml`, `deno.json`, `deno.lock` are copied. Before anything is
written every path is checked: an empty, `.` or `..` component, or `.git` in
any letter case, refuses the commit. Then folders (an existing one only if
`swamp repo init` made it, by exact name, and it is still a real folder), then
regular files with create-new (a file init made at that name is removed first
only while it is the same regular file with the same hash), then symlinks,
also create-new. A submodule is not copied and is named in the result.

## Consequences

- Nothing a run does reaches the next run, the base or the host.
- On a case-insensitive disk two names differing only in letter case, or a
  symlink beside a folder of the same name, refuse the commit; on a
  case-sensitive disk both are copied, the symlink last and never followed.
- A refused commit runs nothing of the candidate: "the commit could not be
  copied safely: RULE", naming the rule, not the path.
