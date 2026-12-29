<!-- BEGIN swamp managed section - DO NOT EDIT -->
# Swamp

This repository is managed with [swamp](https://github.com/swamp-club/swamp).

## Rules

1. **Search before you build.** To use a behavior the repo already has, run it — `swamp behavior list <keyword> --json` shows its methods and arguments. When building new automation for AWS, APIs, or any external service: (a) search community extensions with `swamp extension search <query>` — prefer `@swamp/*` official extensions first, (b) search local/installed types with `swamp behavior type search <query>`, (c) if a community extension exists, install it with `swamp extension pull <package>` instead of building from scratch, (d) extend an existing type if it covers the domain but lacks the method you need, (e) only create a custom extension behavior in `extensions/models/` as a last resort. Use the `swamp` skill for guidance. The `command/shell` behavior is ONLY for ad-hoc one-off shell commands, NEVER for wrapping CLI tools or building integrations.
2. **Extend, don't be clever.** When a behavior covers the domain but lacks the method you need, extend it with `export const extension` — don't bypass it with shell scripts, CLI tools, or multi-step hacks. One method, one purpose. Use `swamp behavior type describe <type> --json` to check available methods.
3. **Use the data model.** Once data exists in a behavior (via `lookup`, `start`, `sync`, etc.), reference it with CEL expressions. Don't re-fetch data that's already available.
4. **CEL expressions everywhere.** Wire behaviors together with CEL expressions. Always prefer `data.latest("<name>", "<dataName>").attributes.<field>` over the deprecated `model.<name>.resource.<spec>.<instance>.attributes.<field>` pattern.
5. **Verify before destructive operations.** Always `swamp behavior get <name> --json` and verify resource IDs before running delete/stop/destroy methods.
6. **Prefer fan-out methods over loops.** When operating on multiple targets, use a single method that handles all targets internally (factory pattern) rather than looping N separate `swamp behavior run` calls against the same behavior. Multiple parallel calls against the same behavior contend on the per-behavior lock, causing timeouts. A single fan-out method acquires the lock once and produces all outputs in one execution. Check `swamp behavior type describe` for methods that accept filters or produce multiple outputs.
7. **Extension npm deps are bundled; pin them.** Swamp's bundler inlines all npm packages (except zod) into extension bundles at bundle time. When the extension has a `deno.json`, the `deno.lock` beside it decides which versions are bundled; otherwise the registry's current release does. Always pin explicit versions in `npm:` and `jsr:` import specifiers (e.g., `npm:lodash-es@4.17.21`) — `swamp extension push` warns on unpinned and range specifiers.
8. **Reports for reusable data pipelines.** When the task involves building a repeatable pipeline to transform, aggregate, or analyze behavior output (security reports, cost analysis, compliance checks, summaries), create a report extension. Use the `swamp` skill for guidance.
9. **"Workflow" means a swamp workflow.** In this repository the word "workflow" (and "create/run/execute/validate/debug workflow", "automate", "orchestrate", "automated/nightly job") refers to a swamp workflow — a declarative YAML DAG of behavior-method steps authored via `swamp workflow create`. Load and follow the `swamp` skill for these requests. Do NOT interpret these as a request to build an agent task list, spin up worktrees, or schedule a cron/remote agent. Only use those orchestration mechanisms when the user explicitly names one (e.g. "task list", "subagent", "worktree", "cron", "remote agent") or explicitly asks you to do the work yourself step by step rather than author a swamp workflow.
10. **Use swamp, don't bypass it.** Always work through swamp commands — don't go around them with raw shell tools. Use `swamp data query` to find data, not `grep`/`find` on `.swamp/` files. Use behavior methods to interact with resources, not `curl`/`aws`/`gcloud`/`kubectl` when a behavior type already wraps that API — check with `swamp behavior type search`. Learn a behavior's methods and arguments from `swamp behavior list <keyword> --json` or `swamp behavior type describe <type> --compact --json`; use `swamp help` for a flag you have not seen or when a command is rejected, not guesswork. Composing with swamp output is fine (e.g. piping `--json` through `jq`) — the anti-pattern is bypassing swamp entirely.
11. **Inspect reports after failures.** When a behavior method or workflow run fails, inspect its generated reports before retrying or changing definitions. Reports run even on failure and capture structured diagnostics — error messages, execution status, arguments, and data output pointers. Use `swamp report get @swamp/method-summary --model <model> --json` for method failures or `swamp report get @swamp/workflow-summary --workflow <workflow> --json` for workflow failures. Run `swamp help report get` to confirm current retrieval syntax.

## Skills

**IMPORTANT:** Always load swamp skills, even when in plan mode. The skills provide
essential context for working with this repository.

- `swamp` - Swamp CLI — behaviors, workflows, data, vaults, extensions, publishing, repos, reports, issues, and troubleshooting
- `swamp-getting-started` - Interactive onboarding for new swamp users

## Getting Started

If you were asked to read a task brief under `tasks/` (a file whose first
line is `<!-- swamp start brief v1 -->`), read that brief, then invoke the
`swamp-getting-started` skill and follow it from its brief entry point.

If the user is new to swamp or asks to get started, or a swamp command you
run shows this repository has no behaviors yet, invoke the
`swamp-getting-started` skill. It checks for existing behaviors itself and walks
new users through an interactive onboarding tutorial.

Otherwise, use the `swamp` skill to work with swamp behaviors.

## Commands

Use `swamp --help` to see available commands. For a machine-readable JSON
schema of the CLI (commands, options, arguments) intended for agent
consumption, run `swamp help [<command>...]` — e.g. `swamp help` returns
the full tree, and `swamp help behavior run` scopes to a subtree.

Behaviors (formerly models) are managed with `swamp behavior` — e.g.
`swamp behavior run <name> <method>` (or
`swamp behavior run @<type> <method> <name>` to run against a type
directly). Every `swamp model …` spelling remains supported.
<!-- END swamp managed section -->

## Puddle repo

This repo is a puddle made from `puddle-works/puddle-template` ([ADR-004][adr]).
It holds one puddle: one extension with one bounded purpose.

- `make test` runs every test in `extensions/models/`. One of them checks that
  each workflow is a `workflow-*.yaml` file with its own UUID `id`; swamp skips
  any other file without a word.
- `make contracts-check` and `make guardrails-check` run the shared checks from
  puddle-tooling. Every workflow in `workflows/` needs `maxReruns` and
  `maxWallClock` tags, and a workflow that reads another model's data with
  `data.latest` needs an entry in `contracts.ts`.
- `make publish VISIBILITY=private DRY_RUN=1` runs the publish dry run. Never
  push with `--yes`; `VISIBILITY` must equal `visibility:` in `manifest.yaml`.
- Review reports live in `swamp-extension-review/` and are committed with the
  version they review. `.claude/settings.json` asks before each adversarial
  review round starts, since a round costs a fresh agent: a build has two at
  most, publish included, as Factory's `round` counts them.
- `example.ts`, its test and `workflows/workflow-example.yaml` are
  placeholders. Replace them; do not extend them.
- A web UI is Preact rendered on the server, written with `h()` in `.ts`,
  because the swamp registry rejects `.tsx`. Capture's page works this way
  ([ADR-006][ui]).

[adr]: https://github.com/puddle-works/puddleworks-apps/blob/main/docs/adr/ADR-004-one-repo-per-puddle.md
[ui]: https://github.com/puddle-works/puddleworks-capture/blob/main/docs/adr/ADR-006-preact-on-the-server.md

<!-- BEGIN puddleworks-factory app section -->
# privacy-probe

Run privacy probes against an extension under review. Built by puddleworks-factory from the app spec `privacy-probe`;
the specification below was agreed before it was handed over.

Spec: [where it was agreed](http://127.0.0.1:3002/requests/e551d08f-e219-4a98-91a3-487e2f51d2c7), version 2, hash `49a4cc0e34af0ec65afcd857184d6f17ff39e5d744640da3595d9312f6c461d7`.

## Bounded purpose

Take one extension checkout at one full commit ID, plant made-up personal details in the inputs of its behavior methods, run each method through swamp inside an isolated throwaway container, and store which markers came out unredacted, by method, route, location, kind and form but never by value, with every method it could not probe and why; the latest result is answered from storage without calling a model.

## Inputs (the run form)

- `checkout` (string, empty) — Absolute path of the candidate extension's local git checkout. It is only read: the probe copies the commit out of it with git and never changes it. A probe with it empty is refused before anything runs.
- `commit` (string, empty) — The full 40-character commit ID to probe; it must be in the checkout. A probe with it empty, short or unknown is refused before anything runs.
- `fixtures` (string, empty) — Optional absolute path to a JSON file of inputs the argument schemas cannot describe, by method: argument values, global arguments, input files and stored data. Marker placeholders in it, such as {{email}}, are replaced with this run's markers. Empty means none.
- `expected` (string, empty) — Optional absolute path to a JSON list of expected outputs, each with a method, a marker kind, a location and a reason. A marker that matches one is reported as expected with its reason, not as a leak. Empty means none.
- `timeoutSeconds` (integer, `120`) — Time limit for each method run, in seconds, from 10 to 900. A run that passes it is stopped and its method listed as not probed.

## Settings (set once per model instance)

- `sandboxApiKey` (secret — vault only) — API key of a collective token with only the extensions:read scope, from a throwaway collective that holds nothing, read with vault.get(). swamp inside the container needs a sign-in to start; the candidate can read this key, so it must never be the owner's own. Treat it as a honeytoken and rotate it if it is ever seen outside a probe.

## Output

One stored result per probe: the candidate's name and the commit, when it ran, the verdict (leaks found, no leaks found, or incomplete) and how many methods were probed and not probed. Each leak names the method, the input route the marker went in by (argument, input file, environment variable or stored data), the marker kind (person name, email address, home-folder path or account name), the location it came out in (standard output, standard error, a stored result with its data name and field, a report, a log, or a file written in the workspace, by its path in the workspace) and the form it was found in (as written, other letter case, JSON-escaped, URL-encoded or base64). Outputs on the expected list are listed as expected with their reason. Each method not probed is listed with its reason, and any workflows or reports the candidate has are listed as not probed. When isolation cannot be set up, nothing of the candidate runs and the result says why, with the verdict incomplete. When the sandbox key turns up in anything the candidate wrote, the result says where, without its value. Marker values, the sandbox key and the candidate's output are never stored. Asked for the latest probe, it answers from the latest stored result alone and calls no model.

## Out of scope

- Changing or fixing the candidate
- Real personal details or credentials as markers
- Probing methods against real services, accounts or hosts
- Secrets and tokens, which #852 secret-leak-scan covers
- Scanning existing files or git history, which #920 covers
- Workflows and report extensions as entry points in this version; any the candidate has are listed as not probed
- Personal details that were summarised, translated or otherwise reworded

Anything on this list, or anything beyond the purpose above, needs a new
spec. Do not add it here, and do not add permissions or secrets the
settings above do not name.

## Finishing the draft

1. Replace the `run` stub in `extensions/models/privacy_probe.ts` with the
   real behaviour. Keep the argument names: the workflow and the run form
   depend on them.
2. Give `ResultSchema.items` the shape of the output above, and add tests for
   the behaviour to `extensions/models/privacy_probe_test.ts`. Leave the
   generated tests as they are: they stub `run`, so they keep passing. Tests
   of the behaviour call `run` directly with working settings.
3. If the tests need permissions (`--allow-read`, `--allow-net`, …), add the
   same flags to the "Test it" command in `README.md` and to the test commands
   in `.github/workflows/ci.yml`, and, if the repo has a `Makefile`, to its
   `test` target.
4. `deno check` and `deno test` must pass before review.

A web UI is Preact rendered on the server, written with `h()` in `.ts`,
because the swamp registry rejects `.tsx`. The Factory's viewer works this
way.

## Builder profile

`spec/factory.json` is this app's builder profile: what the extension is the
home for, its methods and what each serves, where new code goes, what
to reuse, its test fixtures and its invariants. Read it before changing the
app, complete the starter the draft wrote, and keep it true as the app
changes; readiness checks it. The Factory's
`docs/contracts/factory-profile.md` says what each field holds.

## Recipe

These phrases were agreed for this app:

- "what did the last privacy probe find": Last privacy probe: example-extension at 1a2b3c4, 2026-12-29 10:00 UTC. Leaks found: 1. Methods probed: 4 of 5.
- lookup: email address in the stored result, field contact
Not probed: sync (needs the network)
- "which methods did the last privacy probe miss": Not probed at example-extension 1a2b3c4: 1 of 5.
- sync: needs the network

`workflows/workflow-privacy-probe-recipe.yaml` sends them to `run`. To finish it:

1. In its `puddlerouterRecipe` tag, set `each.line` to one line of the answer,
   using fields of each item in `items`, like `{title}`, and make
   `template` read as the answer should.
2. You may widen `pattern`, but must not drop an example phrase.
3. Readiness checks each phrase, and the build result reports how each went.

A recipe calls one method, and has 10 s to answer before the router gives up on it.

- If the entry point ends up with several steps, keep one method that does them
  all by calling the code directly, and point the recipe at it. Never start
  `swamp` on the same instance from a method: it waits on its own lock until it
  fails.
- If that takes too long, or a step belongs to another extension, add a method
  that answers from the latest stored result (`context.readResource`), starts
  nothing new, and says so when nothing has run yet. In the recipe workflow, set
  `methodName`, and `dataName`, `each` and `template` to fit it.
- If it needs free text, no recipe can call it: delete the file, take it out of
  the manifest's `workflows:` and remove the manifest's `puddlerouter-recipe` label.
  Readiness says so, and no example is reported.

If the recipe's method changes nothing at all, add `effects-read` to the
manifest's labels: the recipe then answers without asking first, and readiness
runs it to time it. Otherwise readiness doesn't run it, so time it yourself on
something safe.

Whoever installs it needs the model instance `privacy-probe-model` with its settings set.
A collective other than `@puddleworks` also needs an `allow:` entry in their
`puddlerouter.yaml`.

<!-- END puddleworks-factory app section -->
