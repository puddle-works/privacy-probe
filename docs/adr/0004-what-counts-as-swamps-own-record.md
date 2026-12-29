# ADR 0004: What counts as swamp's own record of what it was given

Status: accepted (request #926); paths seen in real swamp runs on the host (20261229.170131.0 and 20261229.183410.0)

## Context

swamp records what a method was given: the model definition with its global
arguments, the run record with its arguments, its method-summary report, its
databases, and the `methodArguments` and `globalArguments` echoed in its JSON
output. Those hold the planted values but are not the candidate letting them
out (AC7). A candidate could also write into the same folders.

## Decision

Only the paths swamp gives this run's own instances are skipped, never globs
over other names. The box's image follows the host's swamp version, so two
layouts are kept, each as a real swamp wrote it in a fresh repo on the host
with made-up fixtures and `--no-telemetry`, under `repo/`: 20261229.170131.0
(files datastore) and 20261229.183410.0 (the commits datastore, with
`.swamp/_read_model_v3/` and `.swamp/commits/`).

- each definition by the instance's name: `models/TYPE/NAME.yaml`,
  `.swamp/definitions-evaluated/TYPE/NAME.yaml`, and for the stored-data
  helper, which swamp creates on its first run,
  `.swamp/auto-definitions/TYPE/NAME.yaml`;
- each run record as `.swamp/outputs/TYPE/METHOD/MODELID-TIMESTAMP.yaml`; the
  `.log` beside it is the method's log and is searched;
- swamp's method summaries, stored as data of the instance:
  `.swamp/data/TYPE/MODELID/report-swamp-method-summary/N/{raw,metadata.yaml}`,
  its `latest`, and the same for `report-swamp-method-summary-json`;
- swamp's database files at their exact paths: `.swamp/data/_catalog.db*`,
  `.swamp/_extension_catalog.db*`, `.swamp/run_tracker.db*`, and in the
  commits layout `.swamp/_read_model_v3/_catalog_v3.db*`,
  `.swamp/_read_model_v3/_read_model_v3.db*`, `.swamp/commits/commits.db*`
  and `.swamp/commits/commits-outbox.db*` (each with `-shm` and `-wal`): no
  `*.db` glob, so a candidate's own `leak.db` is searched.

The model ID is read from the definition swamp wrote for the instance
(`models/TYPE/NAME.yaml`, or the helper's auto-definition), never from
standard output, which the candidate shares: a method that prints a made-up
`modelId` and calls `Deno.exit` can't choose which records are skipped.

swamp's lock and fence records hold `$USER@hostname` as their `holder`, and
`$USER` is a planted marker. Each of this run's instances' lock at its exact
path (`.swamp/data/TYPE/MODELID/.lock`, as round 3's reviewer saw on
20261229.173551.0, and `.swamp/commits/data/TYPE/MODELID/.lock` on
20261229.183410.0), which a killed run or `Deno.exit` leaves behind, and the
writer's `.swamp/commits/_control/writer/fence-NNNNNNNNNNNN` files, which
every run leaves, are searched without their holder only when their content
is exactly swamp's shape: one JSON object with only swamp's keys (`holder`,
`hostname`, `pid`, `acquiredAt`, `ttlMs`, `nonce`, `process` with `host`,
`bootId`, `startTime`, and for a fence file `fence`, equal to the number in its
name), their types, and `holder` equal to the planted `$USER`, `@` and the
record's own `hostname`. The rest of the file is still searched; anything else
there is searched whole. The other control files (`released-*`,
`_read_model_v3/writers/*.json`, `checkout_view.json`, the empty `*.lock`
files, `.swamp/bundles/`) held no planted value on the host and are searched.

On standard output, swamp's own JSON is the last object printed, and only
when it carries what swamp's JSON has and matches what swamp wrote in the box
for this step: for a method run, `modelId`, `outputId`, `logFile` and
`status`, with the model ID and the output ID of the step's one run record
(its `id` and `definitionId`); for a create, `id`, `type`, `name` and `path`,
matching the instance's definition. When a method throws or calls
`Deno.exit`, swamp prints no run JSON at all (seen on the host), and whatever
the candidate printed, under any key, is searched. From swamp's own JSON the
only thing left out is swamp's echo of values swamp was given, matched
exactly: a `methodArguments` or `globalArguments` key holding the very value
sent for that key, and a `dataArtifacts[].attributes` equal to the stored raw
file at its `path`, which is searched there. Anything else under those keys is
searched. Only that one object is parsed, and only up to 4 MiB; the rest of
standard output is searched as text, in windows, so memory stays bounded
whatever the candidate prints. A stored result is parsed for its field names
up to the same 4 MiB; a larger one is searched in chunks, without field names. Anything else in swamp's folders is searched,
as is a planted input that was changed and any new file beside it. Other
`report-*` data is a report.

Both layouts' file lists are pinned in `domain/locations_test.ts`
(`REAL_RUN_FILES`, `REAL_RUN_FILES_V3`) and `SWAMP_RECORD_PATHS_CONFIRMED` is
true. That the container's swamp writes the same is confirmed by the AC7 and
AC6 container tests, which need the sandbox key.

## Consequences

A false positive from a swamp record shows up as a leak in AC5 and AC7, not
as a silent miss.
