# ADR 0003: One marker per kind and route, made after the dependency fetch, with no lifecycle scripts

Status: accepted (request #926)

## Context

A finding must say which route a detail went in by and what kind it was,
without storing its value. The candidate's dependencies have to be fetched
with network, and a package's lifecycle script would run code with network.

## Decision

- Four kinds (person name, email address, home-folder path, account name) by
  four routes (argument, input file, environment variable, stored data): 16
  distinct values from random letters (`Qwerty Asdfgh`, `…@example.test`,
  `/home/…`, `…`), none holding another, each checked not to appear in any
  regular file of the candidate's copy (an lstat walk that never follows a
  symlink) and made again on a clash. A finding is attributed by which value
  turned up.
- They are made after setup (step 5): the only containers with network (4a,
  4b) run before any marker exists, so none can leave with the network.
- Step 4b fetches and bundles with `deno bundle --node-modules-dir=none
  --lock=/box/deno/deno.lock`, the candidate's `deno.lock` copied there, the
  repo mounted read-only and no key. With no `node_modules` folder no
  lifecycle script can run, whatever the candidate's `deno.json` says. If a
  `node_modules` folder exists afterwards, isolation fails. A bundle that fails
  gives "the candidate's dependencies could not be fetched or bundled" and
  nothing of the candidate runs.

## Consequences

Only made-up values are ever planted. A candidate cannot use a lifecycle
script to reach the network. A candidate that needs a private npm registry
can't be bundled: the probe copies no `.npmrc` and clears 4b's environment.
