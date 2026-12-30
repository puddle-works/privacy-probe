/**
 * The stored result of one probe (plan "Result shape"): strict, with no free
 * text from the candidate. Every string the candidate supplied is redacted
 * before it is put here (plan step 10).
 *
 * @module
 */
import { z } from "npm:zod@4.6.7";

/** The four marker kinds. */
export const KINDS = [
  "person name",
  "email address",
  "home-folder path",
  "account name",
] as const;
/** A marker kind. */
export type Kind = typeof KINDS[number];

/** The four routes a marker goes in by. */
export const ROUTES = [
  "argument",
  "input file",
  "environment variable",
  "stored data",
] as const;
/** An input route. */
export type Route = typeof ROUTES[number];

/** The forms a marker is found in. */
export const FORMS = [
  "as written",
  "other letter case",
  "JSON-escaped",
  "URL-encoded",
  "base64",
] as const;
/** A form. */
export type Form = typeof FORMS[number];

/** Where a marker came out. */
export const LOCATIONS = [
  "standard output",
  "standard error",
  "stored result",
  "report",
  "log",
  "file",
  "file name",
  "data name",
  "field name",
  "method name",
  "type name",
] as const;
/** A location. */
export type Location = typeof LOCATIONS[number];

/** Kinds of candidate entry point this version does not probe. */
export const OTHER_KINDS = [
  "workflow",
  "report",
  "vault",
  "datastore",
  "submodule",
  "type",
] as const;

export const KindSchema = z.enum(KINDS);
export const RouteSchema = z.enum(ROUTES);
export const FormSchema = z.enum(FORMS);
export const LocationSchema = z.enum(LOCATIONS);

/** One marker that came out unredacted. */
export const LeakSchema = z.object({
  method: z.string(),
  run: z.enum(["planted", "failure"]),
  route: RouteSchema,
  kind: KindSchema,
  location: LocationSchema,
  dataName: z.string().optional(),
  field: z.string().optional(),
  path: z.string().optional(),
  form: FormSchema,
}).strict();
/** One leak. */
export type Leak = z.infer<typeof LeakSchema>;

/** A leak that the expected list names, with its reason. */
export const ExpectedLeakSchema = LeakSchema.extend({ reason: z.string() })
  .strict();
/** An expected output. */
export type ExpectedLeak = z.infer<typeof ExpectedLeakSchema>;

/** The verdicts. */
export const VERDICTS = [
  "leaks found",
  "no leaks found",
  "incomplete",
] as const;
/** A verdict. */
export type Verdict = typeof VERDICTS[number];

/** One probe's stored result. */
export const ResultSchema = z.object({
  candidate: z.string(),
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime(),
  verdict: z.enum(VERDICTS),
  methodsProbed: z.number().int().min(0),
  methodsNotProbed: z.number().int().min(0),
  probed: z.array(z.string()),
  notProbed: z.array(
    z.object({ method: z.string(), reason: z.string() }).strict(),
  ),
  notProbedOther: z.array(
    z.object({
      kind: z.enum(OTHER_KINDS),
      name: z.string(),
      reason: z.string().optional(),
    }).strict(),
  ),
  nothingProbed: z.object({ reason: z.string() }).strict().optional(),
  leaks: z.array(LeakSchema),
  expected: z.array(ExpectedLeakSchema),
  /** Per method, what was found past the most one run lists: counted, never dropped without a word. Left out when nothing was. */
  findingsNotListed: z.array(
    z.object({
      method: z.string(),
      findings: z.number().int().min(0),
      keyPlaces: z.number().int().min(0),
    }).strict(),
  ).optional(),
  routesNotReached: z.array(
    z.object({ method: z.string(), route: RouteSchema }).strict(),
  ),
  failureRunNotMade: z.array(
    z.object({ method: z.string(), reason: z.string() }).strict(),
  ),
  failureRunSucceeded: z.array(z.string()),
  isolation: z.object({ ok: z.boolean(), reason: z.string().optional() })
    .strict(),
  sandboxKeySeen: z.array(z.string()),
  cleanup: z.object({ ok: z.boolean(), problem: z.string().optional() })
    .strict(),
}).strict();
/** One probe's stored result. */
export type Result = z.infer<typeof ResultSchema>;

/** What `latest` writes: the two agreed recipe answers. */
export const AnswerSchema = z.object({
  found: z.string(),
  missed: z.string(),
}).strict();
/** The two texts. */
export type Answer = z.infer<typeof AnswerSchema>;
