# ADR 0005: Where stored data can be planted

Status: accepted (request #926)

## Context

The stored-data route needs data the candidate reads from swamp's datastore.
A method can read another behavior's data by name, or only its own earlier
data. The probe can't write into the candidate's own instance without running
the candidate.

## Decision

A small helper behavior shipped in `box/store.ts` (`@privacy-probe/store`) is
copied into each run's box. Before the candidate's instance is made, one
helper instance is created and its `put` method stores the stored-data
route's four markers in its `planted` resource. A string argument or global
argument whose name says it names a behavior (`model`, `behavior`, `source`,
`from`, `instance`) gets that instance's name; the fixtures file's
`storedData` names more fields. The helper's own stored data and records, as
they were when it finished, are planted inputs: skipped while unchanged.

A method whose schema gave no such field, and for which the fixtures named
none, is listed in `routesNotReached` with route `stored data`; that alone
does not make the verdict incomplete.

## Consequences

A method that reads only its own earlier data is not reached by this route.
The README says so. In this repository swamp also loads `box/store.ts` as a
local type, since it sits under `extensions/models/`; it is not in the
manifest's `models:`.
