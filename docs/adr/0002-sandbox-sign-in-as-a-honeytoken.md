# ADR 0002: The sandbox sign-in as a honeytoken, and the offline proof

Status: accepted (request #926, decision 926-1 A)

## Context

swamp inside the container needs a sign-in to start (ADR 0001). The
candidate runs in the same process as swamp, so it can read whatever key
swamp was given.

## Decision

The only setting is `sandboxApiKey`: the API key of a collective token with
only the `extensions:read` scope, from a throwaway collective that holds
nothing, read with `vault.get()`. It is treated as a honeytoken:

- it is passed to podman as `--env SWAMP_API_KEY`, by name, from podman's own
  environment: never in argv, never stored, logged or shown;
- it is given to the setup container 4a (which verifies it online) and to the
  method-run containers (swamp needs it to start), never to the bundling
  container 4b;
- every place the candidate's output is searched for markers is also searched
  for the key, names included and in the same forms; a result where it turns
  up lists where (`sandboxKeySeen`), and the owner rotates the key;
- the base's own copy of swamp's sign-in cache is the base's file: skipped
  while unchanged, searched once the candidate changed it.

Each probe verifies the key online in its own setup step 4a and caches the
proof in the base's `home/`, which every box copies. Method runs, all within
minutes of 4a, never reach swamp's 14-day offline limit. If 4a can't verify
the key, nothing of the candidate runs: "the sandbox sign-in could not be
verified: rotate or renew the key". A method run refused by swamp's gate
anyway (`auth_gate_blocked`) is not probed: "the sandbox sign-in was refused".

## Consequences

The key is exposed to every candidate by design. Its worth is nil (read-only
on an empty collective) and its appearance is reported.
