# ADR 0004: What counts as swamp's own record of what it was given

Status: accepted (request #926); paths seen in a real swamp run on the host

## Context

swamp records what a method was given: the model definition with its global
arguments, the run record with its arguments, its method-summary report, its
databases, and the `methodArguments` and `globalArguments` echoed in its JSON
output. Those hold the planted values but are not the candidate letting them
out (AC7). A candidate could also write into the same folders.

## Decision

Only the paths swamp gives this run's own instances are skipped, never globs
over other names. As a real swamp (20261229.170131.0, files datastore) wrote
them in a fresh repo, under `repo/`:

- each definition by the instance's name: `models/TYPE/NAME.yaml`,
  `.swamp/definitions-evaluated/TYPE/NAME.yaml`, and for the stored-data
  helper, which swamp creates on its first run,
  `.swamp/auto-definitions/TYPE/NAME.yaml`;
- each run record as `.swamp/outputs/TYPE/METHOD/MODELID-TIMESTAMP.yaml`, for
  the model ID swamp's JSON output gives (`id` from create, `modelId` from a
  method run); the `.log` beside it is the method's log and is searched;
- swamp's method summaries, stored as data of the instance:
  `.swamp/data/TYPE/MODELID/report-swamp-method-summary/N/{raw,metadata.yaml}`,
  its `latest`, and the same for `report-swamp-method-summary-json`;
- swamp's database files at their exact paths
  (`.swamp/data/_catalog.db*`, `.swamp/_extension_catalog.db*`,
  `.swamp/run_tracker.db*`): no `*.db` glob, so a candidate's own `leak.db`
  is searched.

Nothing on standard output can be told for sure to be swamp's: the
candidate can print the same bytes, and when a method throws or calls
`Deno.exit`, swamp prints no run JSON at all (seen on the host, swamp
20261229.173551.0), so the last JSON object may be the candidate's. So all of
standard output is searched, and the only thing left out is swamp's echo of
values swamp was given, matched exactly, in the last JSON object: a
`methodArguments` or `globalArguments` key holding the very value sent for
that key, and a `dataArtifacts[].attributes` equal to the stored raw file at
its `path`, which is searched there. Anything else under those keys is
searched. Anything else in swamp's folders is searched, as is a planted input that
was changed and any new file beside it. Other `report-*` data is a report.

The real file list is pinned in `domain/locations_test.ts` and
`SWAMP_RECORD_PATHS_CONFIRMED` is true. That the container's swamp writes
the same is confirmed by the AC7 container test, which needs the sandbox key.

## Consequences

A false positive from a swamp record shows up as a leak in AC5 and AC7, not
as a silent miss.
