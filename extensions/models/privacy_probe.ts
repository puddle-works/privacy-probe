/**
 * @puddleworks/privacy-probe — Run privacy probes against an extension under
 * review
 *
 * Take one extension checkout at one full commit ID, plant made-up personal
 * details in the inputs of its behavior methods, run each method through swamp
 * inside an isolated throwaway container, and store which markers came out
 * unredacted, by method, route, location, kind and form but never by value,
 * with every method it could not probe and why; the latest result is answered
 * from storage without calling a model.
 *
 * Output: One stored result per probe: the candidate's name and the commit,
 * when it ran, the verdict (leaks found, no leaks found, or incomplete) and how
 * many methods were probed and not probed. Each leak names the method, the
 * input route the marker went in by (argument, input file, environment variable
 * or stored data), the marker kind (person name, email address, home-folder
 * path or account name), the location it came out in (standard output, standard
 * error, a stored result with its data name and field, a report, a log, or a
 * file written in the workspace, by its path in the workspace) and the form it
 * was found in (as written, other letter case, JSON-escaped, URL-encoded or
 * base64). Outputs on the expected list are listed as expected with their
 * reason. Each method not probed is listed with its reason, and any workflows
 * or reports the candidate has are listed as not probed. When isolation cannot
 * be set up, nothing of the candidate runs and the result says why, with the
 * verdict incomplete. When the sandbox key turns up in anything the candidate
 * wrote, the result says where, without its value. Marker values, the sandbox
 * key and the candidate's output are never stored. Asked for the latest probe,
 * it answers from the latest stored result alone and calls no model.
 *
 * Out of scope:
 * - Changing or fixing the candidate
 * - Real personal details or credentials as markers
 * - Probing methods against real services, accounts or hosts
 * - Secrets and tokens, which #852 secret-leak-scan covers
 * - Scanning existing files or git history, which #920 covers
 * - Workflows and report extensions as entry points in this version; any the
 * candidate has are listed as not probed
 * - Personal details that were summarised, translated or otherwise reworded
 *
 * The model is thin: `probe` calls the service (privacy_probe/service.ts),
 * which uses the domain (privacy_probe/domain/) and the adapters for git, the
 * disk and podman (privacy_probe/adapters/). `latest` answers the two agreed
 * recipe phrases from the latest stored result alone: it calls no model and
 * starts no container.
 *
 * @module
 */
import { z } from "npm:zod@4.6.7";
import { RealPodman } from "./privacy_probe/adapters/podman.ts";
import { answerTexts } from "./privacy_probe/domain/answer.ts";
import {
  AnswerSchema,
  type Result,
  ResultSchema,
} from "./privacy_probe/domain/result.ts";
import { hostSwampVersion, runProbe } from "./privacy_probe/service.ts";

export { AnswerSchema, ResultSchema };
export type { Result };

/** Settings fixed once per model instance by the builder, not the person running it. */
export const GlobalArgsSchema = z.object({
  sandboxApiKey: z.string().min(1).meta({
    sensitive: true,
    description:
      "API key of a collective token with only the extensions:read scope, from a throwaway collective that holds nothing, read with vault.get(). swamp inside the container needs a sign-in to start; the candidate can read this key, so it must never be the owner's own. Treat it as a honeytoken and rotate it if it is ever seen outside a probe.",
  }),
});
/** The settings, as the run method receives them. */
export type GlobalArgs = z.infer<typeof GlobalArgsSchema>;

/** Arguments for `run` — one per specification input. */
export const RunArgsSchema = z.object({
  checkout: z.string().default("").describe(
    "Absolute path of the candidate extension's local git checkout. It is only read: the probe copies the commit out of it with git and never changes it. A probe with it empty is refused before anything runs.",
  ),
  commit: z.string().default("").describe(
    "The full 40-character commit ID to probe; it must be in the checkout. A probe with it empty, short or unknown is refused before anything runs.",
  ),
  fixtures: z.string().default("").describe(
    "Optional absolute path to a JSON file of inputs the argument schemas cannot describe, by method: argument values, global arguments, input files and stored data. Marker placeholders in it, such as {{email}}, are replaced with this run's markers. Empty means none.",
  ),
  expected: z.string().default("").describe(
    "Optional absolute path to a JSON list of expected outputs, each with a method, a marker kind, a location and a reason. A marker that matches one is reported as expected with its reason, not as a leak. Empty means none.",
  ),
  timeoutSeconds: z.number().int().min(10).max(900).default(120).describe(
    "Time limit for each method run, in seconds, from 10 to 900. A run that passes it is stopped and its method listed as not probed.",
  ),
});
/** The inputs of one run. */
export type RunArgs = z.infer<typeof RunArgsSchema>;

/** Where the shipped box files are, relative to the manifest. */
const BOX_DIR = "extensions/models/privacy_probe/box";

interface ProbeContext {
  globalArgs: GlobalArgs;
  writeResource: (
    specName: string,
    name: string,
    data: Record<string, unknown>,
  ) => Promise<{ name: string }>;
  extensionFile: (path: string) => string;
  logger?: { info: (message: string) => void };
}

interface LatestContext {
  readResource: (name: string) => Promise<Record<string, unknown> | null>;
  writeResource: ProbeContext["writeResource"];
  logger?: { info: (message: string) => void };
}

/** "CANDIDATE at SHORT": the candidate's name as stored (already redacted) and the short commit. */
function which(r: Result): string {
  return `${r.candidate} at ${r.commit.slice(0, 7)}`;
}

/**
 * One probe of one commit: copy it out of the checkout, plant the markers,
 * run each method in its own fresh box in a podman container, and return the
 * result to store. Refuses bad inputs before anything runs.
 */
export function run(
  args: RunArgs,
  settings: GlobalArgs,
  context?: Pick<ProbeContext, "extensionFile" | "logger">,
): Promise<Result> {
  return runProbe(args, settings.sandboxApiKey, {
    podman: new RealPodman(),
    now: () => new Date(),
    extensionFile: (rel) => {
      if (!context) {
        throw new Error("the extension's shipped files are not available");
      }
      return context.extensionFile(`${BOX_DIR}/${rel.replace(/^box\//, "")}`);
    },
    swampVersion: hostSwampVersion,
    log: (line) => context?.logger?.info(line),
  });
}

/** What the probe method calls. Tests swap `run` here to check the wiring without the real behaviour. */
export const behaviour = { run };

const RESULT_DESCRIPTION =
  "One stored result per probe: the candidate's name and the commit, " +
  "when it ran, the verdict (leaks found, no leaks found, or " +
  "incomplete) and how many methods were probed and not probed. Each " +
  "leak names the method, the input route the marker went in by " +
  "(argument, input file, environment variable or stored data), the " +
  "marker kind (person name, email address, home-folder path or " +
  "account name), the location it came out in (standard output, " +
  "standard error, a stored result with its data name and field, a " +
  "report, a log, or a file written in the workspace, by its path in " +
  "the workspace) and the form it was found in (as written, other " +
  "letter case, JSON-escaped, URL-encoded or base64). Outputs on the " +
  "expected list are listed as expected with their reason. Each " +
  "method not probed is listed with its reason, and any workflows or " +
  "reports the candidate has are listed as not probed. When isolation " +
  "cannot be set up, nothing of the candidate runs and the result " +
  "says why, with the verdict incomplete. When the sandbox key turns " +
  "up in anything the candidate wrote, the result says where, without " +
  "its value. Marker values, the sandbox key and the candidate's " +
  "output are never stored. Asked for the latest probe, it answers " +
  "from the latest stored result alone and calls no model.";

/** The `@puddleworks/privacy-probe` model: `probe` stores one result; `latest` answers from it. */
export const model = {
  type: "@puddleworks/privacy-probe",
  version: "2026.12.29.1",
  globalArguments: GlobalArgsSchema,
  resources: {
    result: {
      description: RESULT_DESCRIPTION,
      schema: ResultSchema,
      lifetime: "infinite" as const,
      garbageCollection: 20,
    },
    answer: {
      description:
        "The two agreed recipe answers, found and missed, made from the " +
        "latest stored result alone.",
      schema: AnswerSchema,
      lifetime: "infinite" as const,
      garbageCollection: 5,
    },
  },
  methods: {
    probe: {
      description:
        "Take one extension checkout at one full commit ID, plant made-up " +
        "personal details in the inputs of its behavior methods, run each " +
        "method through swamp inside an isolated throwaway container, and " +
        "store which markers came out unredacted, by method, route, " +
        "location, kind and form but never by value, with every method it " +
        "could not probe and why.",
      arguments: RunArgsSchema,
      execute: async (args: RunArgs, context: ProbeContext) => {
        // Only the commit, the stored (redacted) name, the verdict and counts:
        // never a marker, the key or anything the candidate printed.
        context.logger?.info(
          `privacy probe started: commit ${args.commit.slice(0, 7)}`,
        );
        const result = await behaviour.run(args, context.globalArgs, context);
        const handle = await context.writeResource("result", "result", result);
        const total = result.methodsProbed + result.methodsNotProbed;
        const leaks = result.leaks.length;
        context.logger?.info(
          `privacy probe finished: ${which(result)}, ${result.verdict}, ` +
            `${result.methodsProbed} of ${total} methods probed, ` +
            `${leaks} leak${leaks === 1 ? "" : "s"}`,
        );
        return { dataHandles: [handle] };
      },
    },
    latest: {
      description:
        "Answer what the last privacy probe found and which methods it " +
        "missed, from the latest stored result alone. Calls no model and " +
        "starts nothing.",
      arguments: z.object({}),
      execute: async (_args: Record<string, never>, context: LatestContext) => {
        context.logger?.info(
          "latest privacy probe answer: reading the latest stored result",
        );
        const stored = await context.readResource("result");
        let latest: Result | null = null;
        if (stored) {
          const parsed = ResultSchema.safeParse(stored);
          if (!parsed.success) {
            throw new Error(
              "the latest stored result is not a privacy probe result",
            );
          }
          latest = parsed.data;
        }
        const handle = await context.writeResource(
          "answer",
          "answer",
          answerTexts(latest),
        );
        context.logger?.info(
          `latest privacy probe answer written: ${
            latest
              ? `${which(latest)}, ${latest.verdict}`
              : "no probe has run yet"
          }`,
        );
        return { dataHandles: [handle] };
      },
    },
  },
};
