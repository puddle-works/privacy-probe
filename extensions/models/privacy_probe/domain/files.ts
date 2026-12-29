/**
 * The fixtures and expected files (plan step 1): parsed and checked before
 * anything runs. A file that doesn't parse, has an unknown key or a bad kind
 * or location is refused.
 *
 * Fixtures:
 *
 * ```json
 * { "methods": { "lookup": {
 *     "arguments": { "contact": "{{email}}" },
 *     "globalArguments": { "region": "eu" },
 *     "inputFiles": { "people.csv": "{{name}},{{email}}" },
 *     "storedData": ["source"] } } }
 * ```
 *
 * `storedData` names more arguments or global arguments that get the stored-
 * data helper's instance name. Expected: a JSON list of
 * `{ method, kind, location, dataName?, field?, path?, reason }`.
 *
 * @module
 */
import { z } from "npm:zod@4.6.7";
import { KindSchema, LocationSchema } from "./result.ts";

const FileName = z.string().min(1).max(200).refine(
  (n) =>
    !n.includes("/") && !n.includes("\\") && n !== "." && n !== ".." &&
    !n.includes("\0"),
  "an input file name must be a plain file name",
);

export const MethodFixtureSchema = z.object({
  arguments: z.record(z.string(), z.unknown()).optional(),
  globalArguments: z.record(z.string(), z.unknown()).optional(),
  inputFiles: z.record(FileName, z.string()).optional(),
  storedData: z.array(z.string().min(1)).optional(),
}).strict();
/** The fixtures for one method. */
export type MethodFixture = z.infer<typeof MethodFixtureSchema>;

export const FixturesSchema = z.object({
  methods: z.record(z.string(), MethodFixtureSchema),
}).strict();
/** A fixtures file. */
export type Fixtures = z.infer<typeof FixturesSchema>;

export const ExpectedEntrySchema = z.object({
  method: z.string().min(1),
  kind: KindSchema,
  location: LocationSchema,
  dataName: z.string().min(1).optional(),
  field: z.string().min(1).optional(),
  path: z.string().min(1).optional(),
  reason: z.string().min(1),
}).strict();
/** One expected output. */
export type ExpectedEntry = z.infer<typeof ExpectedEntrySchema>;

export const ExpectedSchema = z.array(ExpectedEntrySchema);

type Parsed<T> = { ok: true; value: T } | { ok: false; problem: string };

function parse<T>(text: string, schema: z.ZodType<T>, what: string): Parsed<T> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, problem: `the ${what} file is not JSON` };
  }
  const r = schema.safeParse(raw);
  if (!r.success) {
    const issue = r.error.issues[0];
    const where = issue?.path.length ? ` at ${issue.path.join(".")}` : "";
    return { ok: false, problem: `the ${what} file is not valid${where}` };
  }
  return { ok: true, value: r.data };
}

/** Parses a fixtures file. */
export function parseFixtures(text: string): Parsed<Fixtures> {
  return parse(text, FixturesSchema, "fixtures");
}

/** Parses an expected file. */
export function parseExpected(text: string): Parsed<ExpectedEntry[]> {
  return parse(text, ExpectedSchema, "expected");
}
