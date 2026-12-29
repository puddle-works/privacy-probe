# ADR 0004: What counts as swamp's own record of what it was given

Status: accepted (request #926), paths to be confirmed by a real run

## Context

swamp records what a method was given: the model definition with its global
arguments, the run record with its arguments, its method-summary report, its
databases, and the `methodArguments` and `globalArguments` echoed in its JSON
output. Those hold the planted values but are not the candidate letting them
out (AC7). A candidate could also write into the same folders.

## Decision

Only exact paths are skipped, never globs:

- this run's model definitions and evaluated definitions, by the IDs swamp's
  JSON output gives for the instances this run created (the candidate's and
  the stored-data helper's);
- this run's run records and swamp's method-summary reports for them;
- swamp's database files at the paths swamp uses (`repo/.swamp/data/_catalog.db*`,
  `repo/.swamp/_extension_catalog.db*`): no `*.db` glob, so a candidate's own
  `leak.db` is searched;
- `methodArguments` and `globalArguments` are dropped from swamp's JSON
  output before it is searched.

Anything else in those folders is searched, as is a planted input that was
changed and any new file beside it.

The path templates are in `domain/locations.ts`
(`swampRecordPaths`, `SWAMP_DATABASES`). They were read from swamp's files
datastore (format 2) on the build machine; which records swamp writes inside
the container, and their exact paths, can only be seen in a run with the
sandbox key. `SWAMP_RECORD_PATHS_CONFIRMED` stays false, and the AC7
container test fails, until a real run confirms or corrects them.

## Consequences

A false positive from a swamp record shows up as a leak in AC5 and AC7, not
as a silent miss.
