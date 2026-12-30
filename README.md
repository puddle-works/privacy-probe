# Run privacy probes against an extension under review

Take one extension checkout at one full commit ID, plant made-up personal details in the inputs of its behavior methods, run each method through swamp inside an isolated throwaway container, and store which markers came out unredacted, by method, route, location, kind and form but never by value, with every method it could not probe and why; the latest result is answered from storage without calling a model.

## What it is for

Before an extension is published, a reviewer wants to know whether its
methods let personal details out: into a stored result, a log, a report, a
file, standard output or standard error. The probe plants made-up details
(random-letter names, `example.test` emails, `/home/…` paths, account names)
through four routes (arguments, an input file, environment variables, stored
data), runs every method in its own fresh box inside a podman container with
no network, and reports each marker that came out, by where and in what form
(as written, other letter case, JSON-escaped, URL-encoded or base64). It never
stores a marker's value, the sandbox key or the candidate's output.

## For the user

Your builder will give you a one-line command to run it. It asks for the values below.

| What to enter | Kind | Default |
|---|---|---|
| Absolute path of the candidate extension's local git checkout. It is only read: the probe copies the commit out of it with git and never changes it. A probe with it empty is refused before anything runs. | string | empty |
| The full 40-character commit ID to probe; it must be in the checkout. A probe with it empty, short or unknown is refused before anything runs. | string | empty |
| Optional absolute path to a JSON file of inputs the argument schemas cannot describe, by method: argument values, global arguments, input files and stored data. Marker placeholders in it, such as {{email}}, are replaced with this run's markers. Empty means none. | string | empty |
| Optional absolute path to a JSON list of expected outputs, each with a method, a marker kind, a location and a reason. A marker that matches one is reported as expected with its reason, not as a leak. Empty means none. | string | empty |
| Time limit for each method run, in seconds, from 10 to 900. A run that passes it is stopped and its method listed as not probed. | integer | `120` |

**You get:** One stored result per probe: the candidate's name and the commit, when it ran, the verdict (leaks found, no leaks found, or incomplete) and how many methods were probed and not probed. Each leak names the method, the input route the marker went in by (argument, input file, environment variable or stored data), the marker kind (person name, email address, home-folder path or account name), the location it came out in (standard output, standard error, a stored result with its data name and field, a report, a log, or a file written in the workspace, by its path in the workspace) and the form it was found in (as written, other letter case, JSON-escaped, URL-encoded or base64). Outputs on the expected list are listed as expected with their reason. Each method not probed is listed with its reason, and any workflows or reports the candidate has are listed as not probed. When isolation cannot be set up, nothing of the candidate runs and the result says why, with the verdict incomplete. When the sandbox key turns up in anything the candidate wrote, the result says where, without its value. Marker values, the sandbox key and the candidate's output are never stored. Asked for the latest probe, it answers from the latest stored result alone and calls no model.

Ask it, through puddlerouter, "what did the last privacy probe find" or
"which methods did the last privacy probe miss". Both answer from the latest
stored result; nothing is run.

## What it needs

- swamp, git and deno (swamp's own deno is enough:
  `swamp doctor extensions --json | jq -r '.denoPath'`).
- podman. On macOS a running podman machine: `podman machine start`, and
  `podman machine inspect --format '{{.State}}'` says `running`.
- A sandbox sign-in: swamp inside the container needs one to start, and the
  candidate can read it, so it must be a key that is worth nothing.

### The sandbox key

1. Create a new, empty collective at swamp-club.com that holds nothing and
   that you use for nothing else (for example `privacy-probe-sandbox`).
2. Make a token for it with only the `extensions:read` scope:

   ```bash
   swamp auth token create --collective privacy-probe-sandbox \
     --scopes extensions:read --name privacy-probe-sandbox --ttl 30d
   ```

3. Store the printed API key in a vault, never in a file:

   ```bash
   pbpaste | swamp vault put <vault> sandboxApiKey
   ```

   (copy the key first; on Linux pipe it from `xclip -o` or similar). It is
   then never on a command line or in shell history.

Treat the key as a honeytoken. A result whose `sandboxKeySeen` is not empty
says where the candidate let it out: rotate it (make a new token, put it in
the vault, delete the old one).

## Building the image

Every probe container runs `localhost/puddleworks-privacy-probe:<swamp
version>`, built from `extensions/models/privacy_probe/box/Containerfile.txt`. The
probe builds it on first use and again whenever swamp's version changes. To
build it ahead (it needs network; no candidate code runs):

```bash
V=$(swamp --version | awk '{print $2}')
podman build --build-arg SWAMP_VERSION="$V" \
  -t "localhost/puddleworks-privacy-probe:$V" \
  -f extensions/models/privacy_probe/box/Containerfile.txt \
  extensions/models/privacy_probe/box
```

## Running a probe

Create the model instance the workflows use, once:

```bash
swamp model create @puddleworks/privacy-probe privacy-probe-model \
  --global-arg 'sandboxApiKey=${{ vault.get("<vault>", "sandboxApiKey") }}'
```

Probe a commit:

```bash
swamp workflow run @puddleworks/privacy-probe \
  --input checkout=/absolute/path/to/candidate \
  --input commit=<full 40-character commit ID>
```

Read the result:

```bash
swamp data query 'behavior("privacy-probe-model") && name == "result"' --select content
```

or the two ready-made answers:

```bash
swamp workflow run @puddleworks/privacy-probe-found
swamp workflow run @puddleworks/privacy-probe-missed
```

### Fixtures and expected outputs

A fixtures file gives what a schema can't, by method name:

```json
{ "methods": { "lookup": {
  "arguments": { "contact": "{{email}}" },
  "globalArguments": { "region": "eu" },
  "inputFiles": { "people.csv": "{{name}},{{email}}" },
  "storedData": ["source"] } } }
```

`{{name}}`, `{{email}}`, `{{home}}` and `{{account}}` become this run's
markers for that route. `storedData` names more arguments that should name the
stored-data helper's instance. An expected file is a JSON list:

```json
[{ "method": "lookup", "kind": "email address", "location": "stored result",
   "dataName": "person", "reason": "the contact record is what it is for" }]
```

### Reading the result

- `verdict`: `leaks found` if any leak; else `incomplete` if anything was
  missed (a method not probed, a type that could not be described, isolation
  that failed, nothing probed); else `no leaks found`.
- `leaks`: method, run (`planted` or `failure`), route, kind, location, and
  `dataName`, `field` or `path` where they apply, and the form. Every name the
  candidate supplied is redacted: a marker in it shows as `[email address]`.
  A name longer than 300 characters is then cut, and ends in `…`. A cut name
  never matches an expected entry that names it.
- `findingsNotListed`: only there when one run had more than the result lists
  (200 findings, and 200 places the sandbox key was seen, for each method's
  planted or failure run). It gives, by method, how many more were found; one
  that repeats a listed finding can be counted too. Any of them may be a
  leak, so the verdict is then never `no leaks found`.
- `notProbed`, `notProbedOther` (workflows, reports, vaults, datastores,
  submodules, types that could not be described), `nothingProbed`,
  `routesNotReached`, `failureRunNotMade`, `failureRunSucceeded`.
- `isolation`, `sandboxKeySeen`, `cleanup`.

## Limits

- Stored data reaches only behaviors named in inputs or fixtures: a method
  that reads only its own earlier data is not reached by that route
  (`routesNotReached`).
- Reworded details (summarised, translated) are not found.
- The sandbox key is readable by the candidate: that is why it must be a
  throwaway key, and why the probe looks for it in everything the candidate
  wrote.
- A method with no input that can be made to fail gets no failure run
  (`failureRunNotMade`).
- A sensitive global argument can't be given a literal value, so a method
  that requires one is not probed ("an input could not be built").
- Workflows and reports are not entry points in this version: they are
  listed as not probed.
- The probe skips swamp's own records only at their exact paths, and only
  for the datastore layout the box's repo has (see ADR 0004). The box's repo
  is made with `swamp repo init --format 2`, which on swamp 20261229.185822.0
  gives the files layout. The probe reads the layout from what that init
  made, before any candidate file is written, and searches the other
  layout's paths like any other file. Skipped in both layouts: this run's
  instance definitions, run records and method summaries, and
  `.swamp/_extension_catalog.db*` and `.swamp/run_tracker.db*`. Skipped only
  in the files layout: `.swamp/data/_catalog.db*`. Skipped only in the
  commits layout: the `.swamp/_read_model_v3/` and `.swamp/commits/`
  databases. This run's lock files, and in the commits layout the writer's
  fence files, are searched without swamp's holder only when they are
  exactly swamp's shape; otherwise they are searched whole.
- A marker the candidate writes into one of those skipped files itself is
  not found. A swamp release that moves or reshapes the records makes them
  show up as leaks until the probe is updated: a false alarm.
- Any error while walking or reading one run's box that the probe doesn't
  expect, such as a path too long for the host, makes that method not probed
  ("a file could not be read"). The probe goes on with the other methods.

- Finding more than one run can list, or names too long to keep, never stops
  the probe: the rest is counted (see `findingsNotListed`). If a finding can't
  be recorded at all, its method is not probed ("its findings could not be
  recorded").
- A type is described only when swamp's describe prints one JSON object and
  nothing else on standard output. A module that prints anything there as it
  loads (`console.log` included) or as it ends could not be described, and its
  methods are not probed.
- A module that changes `JSON.stringify` (or similar) as it loads, or prints a
  describe of its own and exits before swamp prints, can hide a method from
  describe. The probe can't tell: the hidden method is not listed anywhere.

## For the builder

Spec: version 2, hash `49a4cc0e34af0ec65afcd857184d6f17ff39e5d744640da3595d9312f6c461d7`.

- Extension: `@puddleworks/privacy-probe` in `extensions/models/privacy_probe.ts`
  (thin; the service, domain and adapters are under `extensions/models/privacy_probe/`).
- Entry point: workflow `@puddleworks/privacy-probe` in
  `workflows/workflow-privacy-probe.yaml`; recipes
  `workflows/workflow-privacy-probe-found.yaml` and
  `workflows/workflow-privacy-probe-missed.yaml`.
- Decisions: `docs/adr/`.
- Delivery method: `packaged_script`

Test it:

```bash
DENO=$(swamp doctor extensions --json | jq -r '.denoPath')
$DENO check extensions/models/privacy_probe.ts
$DENO test --allow-read --allow-write --allow-run --allow-env --allow-net extensions/models/
```

These are the unit tests: `make test` runs the same, and every one of them
runs (none is skipped). The tests against real podman and a real swamp in
the container are in `tests/container/` and run only with
`make test-container`. It needs podman (on macOS a running podman machine)
and the sandbox key in `PRIVACY_PROBE_SANDBOX_KEY`, and stops at once without
the key. It builds the probe's image for the running swamp if it is missing,
pulls the deno stand-in image (`docker.io/denoland/deno:debian-2.9.9`) if it
is missing, and names the image in `PRIVACY_PROBE_IMAGE` for the tests. Read
the key without echoing it:

```bash
read -rs PRIVACY_PROBE_SANDBOX_KEY && export PRIVACY_PROBE_SANDBOX_KEY
make test-container
```

CI (`.github/workflows/ci.yml`) runs the tests and a publish dry run. The
dry run needs two repository secrets, `SWAMP_API_KEY` and
`SWAMP_SIGNIN_TOKEN`: `swamp auth token create` prints both.
