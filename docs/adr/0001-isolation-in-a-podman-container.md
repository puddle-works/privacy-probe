# ADR 0001: Isolation in a podman container on both systems

Status: accepted (request #926, decision 926-1 A)

## Context

AC9 asks that a candidate method cannot reach the network, the host's home
folders or any variable from the caller's environment. swamp must run the
candidate, and swamp needs a sign-in to start: a swamp started from a swamp
method can only pass on the parent's nested gate pass while the issuing
process is a live ancestor running the same executable.

Tested natively (request-926-v1-isolation.md):

- macOS `sandbox-exec` blocks the network, the real home and `/Users`, but the
  candidate can read the parent swamp's whole environment through the
  `kern.procargs2` sysctl. No sandbox rule stopped that without also stopping
  deno. AC9 is not met.
- Linux bubblewrap blocks the network and hides the home and other processes,
  but any user namespace hides the parent's `/proc/PID/exe`, so swamp refuses
  the nested pass. AC9 can't be met with the nested pass.

## Decision

Every container the probe starts is a podman container on both systems, from
the probe's own image (`localhost/puddleworks-privacy-probe:SWAMPVERSION`). On
macOS it runs in podman's Linux VM, so no Mac process, file or variable is
visible at all. Every container gets the same base flags: no `--rm` (each is
removed by name), `--log-driver=none`, `--http-proxy=false`, `--env-host=false`
where the client has it (Linux), `--unsetenv-all` and only the probe's own
`--env` values, `--hostname privacy-probe`, `--cap-drop all`, `--security-opt
no-new-privileges`, a pids and a memory limit, `--userns=keep-id` on Linux so
the host can remove what the box wrote, and only the one box folder mounted.
Output is read from the attached podman process.

Before any method runs, a self-check (`box/selfcheck.ts`) in a box with the
method-run flags tries DNS, TCP by IP, lists `/Users` and `/home` and every
variable name it sees. Any success, any host entry or any variable the probe
did not set fails isolation, and nothing of the candidate runs.

Learned with podman 6.1.2 on macOS (pinned in `adapters/podman_test.ts`):
attached output still arrives with `--log-driver=none` and `podman inspect`
shows the driver `none`; with `--unsetenv-all` podman still sets `HOSTNAME`
(to `privacy-probe`) and nothing else; a variable and `HTTPS_PROXY` set in
podman's own environment are not passed in; the macOS remote client has no
`--env-host` flag.

## Consequences

- No podman, a stopped podman machine, an image that won't build or a failed
  self-check give a result `incomplete` with the reason (AC10).
- swamp inside needs a sign-in of its own: ADR 0002.
