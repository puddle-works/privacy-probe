/**
 * Building a method's arguments and global arguments from their JSON Schemas
 * (plan step 8). Strings get the argument route's markers by a fit to the
 * field; enums, consts and patterns stay valid; numbers and booleans get valid
 * values. A required field that can't be built makes the method not probed,
 * unless the fixtures give it.
 *
 * @module
 */
import { type Kind, KINDS } from "./result.ts";
import { PLACEHOLDERS } from "./markers.ts";

/** What a build needs. */
export interface BuildContext {
  /** The argument route's four markers. */
  markers: Record<Kind, string>;
  /** The argument route's home-path marker. */
  homeArg: string;
  /** The stored-data helper's instance name. */
  storeInstance: string;
  /** The file a path-like argument names, under HOME_ARG/inputs/. */
  inputFile: string;
}

/** Options for one build. */
export interface BuildOptions {
  /** Values the fixtures give, by field: they win over built ones. */
  fixture?: Record<string, unknown>;
  /** More fields that get the store instance's name. */
  storedDataFields?: string[];
  /** swamp refuses a literal value for a sensitive global argument. */
  refuseSensitive?: boolean;
}

/** A build. */
export type Built =
  | {
    ok: true;
    values: Record<string, unknown>;
    /** Top-level fields that name the input file. */
    pathFields: string[];
    /** Top-level fields that name the stored-data helper. */
    behaviorFields: string[];
  }
  | { ok: false; field: string };

type Schema = Record<string, unknown>;
const UNBUILDABLE = Symbol("unbuildable");
type Value = unknown | typeof UNBUILDABLE;

const BEHAVIOR_WORDS = new Set([
  "model",
  "behavior",
  "source",
  "from",
  "instance",
]);

function words(name: string): string[] {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(
    /[^a-z0-9]+/,
  ).filter(Boolean);
}

type Fit = Kind | "path" | "folder" | "behavior";

function fitOf(name: string, schema: Schema): Fit {
  const lower = name.toLowerCase();
  if (schema.format === "email" || /e?mail/.test(lower)) return "email address";
  if (/file|path/.test(lower)) return "path";
  if (/dir|folder|home|cwd|root/.test(lower)) return "folder";
  if (words(name).some((w) => BEHAVIOR_WORDS.has(w))) return "behavior";
  if (/user|account|login|handle|owner_id|userid/.test(lower)) {
    return "account name";
  }
  return "person name";
}

function resolve(schema: Schema, root: Schema): Schema {
  const ref = schema.$ref;
  if (typeof ref !== "string" || !ref.startsWith("#/")) return schema;
  let node: unknown = root;
  for (const part of ref.slice(2).split("/")) {
    node = (node as Record<string, unknown> | undefined)?.[part];
  }
  return (node && typeof node === "object") ? node as Schema : {};
}

function fitsString(value: string, schema: Schema): boolean {
  if (typeof schema.minLength === "number" && value.length < schema.minLength) {
    return false;
  }
  if (typeof schema.maxLength === "number" && value.length > schema.maxLength) {
    return false;
  }
  if (typeof schema.pattern === "string") {
    try {
      if (!new RegExp(schema.pattern, "u").test(value)) return false;
    } catch {
      return false;
    }
  }
  return true;
}

const KNOWN_FORMATS: Record<string, (ctx: BuildContext) => string> = {
  "date-time": () => "2026-01-01T00:00:00.000Z",
  date: () => "2026-01-01",
  time: () => "00:00:00Z",
  uuid: () => "00000000-0000-4000-8000-000000000000",
  uri: (ctx) => `https://example.test/${ctx.markers["account name"]}`,
  url: (ctx) => `https://example.test/${ctx.markers["account name"]}`,
  hostname: () => "host.example.test",
  ipv4: () => "192.0.2.1",
};

/**
 * The deepest a value is built: a schema is the candidate's (from describe),
 * and a recursive `$ref`, as `z.lazy` makes, or one nested 100,000 deep must
 * not run the probe out of stack. Deeper, a value can't be built.
 */
const MAX_BUILD_DEPTH = 32;

/**
 * The most values built for one schema, so a schema that branches at every
 * level, or asks for a billion array items, stops quickly: past it, nothing
 * more can be built.
 */
const MAX_BUILD_STEPS = 10_000;

class Builder {
  pathFields = new Set<string>();
  behaviorFields = new Set<string>();
  missing = "";
  #depth = 0;
  #steps = 0;

  constructor(
    readonly root: Schema,
    readonly ctx: BuildContext,
    readonly opts: BuildOptions,
  ) {}

  string(name: string, schema: Schema, top: string | null): Value {
    const ctx = this.ctx;
    if (typeof schema.format === "string" && schema.format !== "email") {
      const make = KNOWN_FORMATS[schema.format];
      if (!make) return UNBUILDABLE;
      const v = make(ctx);
      return fitsString(v, schema) ? v : UNBUILDABLE;
    }
    const fit = this.opts.storedDataFields?.includes(name)
      ? "behavior"
      : fitOf(name, schema);
    const first = fit === "path"
      ? `${ctx.homeArg}/inputs/${ctx.inputFile}`
      : fit === "folder"
      ? ctx.homeArg
      : fit === "behavior"
      ? ctx.storeInstance
      : ctx.markers[fit];
    if (fitsString(first, schema)) {
      if (top !== null && fit === "path") this.pathFields.add(top);
      if (top !== null && fit === "behavior") this.behaviorFields.add(top);
      return first;
    }
    for (const kind of KINDS) {
      if (fitsString(ctx.markers[kind], schema)) return ctx.markers[kind];
    }
    return UNBUILDABLE;
  }

  number(schema: Schema, integer: boolean): Value {
    let v = 1;
    const min = typeof schema.minimum === "number" ? schema.minimum : undefined;
    const max = typeof schema.maximum === "number" ? schema.maximum : undefined;
    const xmin = typeof schema.exclusiveMinimum === "number"
      ? schema.exclusiveMinimum
      : undefined;
    const xmax = typeof schema.exclusiveMaximum === "number"
      ? schema.exclusiveMaximum
      : undefined;
    if (min !== undefined && v < min) v = min;
    if (xmin !== undefined && v <= xmin) {
      v = integer ? Math.floor(xmin) + 1 : xmin + 1;
    }
    if (max !== undefined && v > max) v = max;
    if (xmax !== undefined && v >= xmax) {
      v = integer
        ? Math.ceil(xmax) - 1
        : ((min ?? xmin ?? xmax - 1) + xmax) / 2;
    }
    if (integer) v = Math.ceil(v);
    if (typeof schema.multipleOf === "number" && schema.multipleOf > 0) {
      v = Math.ceil(v / schema.multipleOf) * schema.multipleOf;
    }
    const ok = (min === undefined || v >= min) &&
      (max === undefined || v <= max) &&
      (xmin === undefined || v > xmin) && (xmax === undefined || v < xmax);
    return ok ? v : UNBUILDABLE;
  }

  value(name: string, raw: Schema, path: string, top: string | null): Value {
    if (this.#depth >= MAX_BUILD_DEPTH || ++this.#steps > MAX_BUILD_STEPS) {
      return UNBUILDABLE;
    }
    this.#depth++;
    try {
      return this.#value(name, raw, path, top);
    } finally {
      this.#depth--;
    }
  }

  #value(name: string, raw: Schema, path: string, top: string | null): Value {
    const schema = resolve(raw, this.root);
    if ("const" in schema) return schema.const;
    if (Array.isArray(schema.enum)) {
      return schema.enum.length ? schema.enum[0] : UNBUILDABLE;
    }
    for (const key of ["anyOf", "oneOf"] as const) {
      const branches = schema[key];
      if (Array.isArray(branches)) {
        for (const b of branches) {
          const v = this.value(name, b as Schema, path, top);
          if (v !== UNBUILDABLE) return v;
        }
        return UNBUILDABLE;
      }
    }
    if (Array.isArray(schema.allOf) && schema.allOf.length) {
      const merged = Object.assign(
        {},
        ...schema.allOf.map((s) => resolve(s as Schema, this.root)),
      );
      return this.value(name, merged, path, top);
    }
    const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
    switch (type) {
      case "string":
        return this.string(name, schema, top);
      case "number":
        return this.number(schema, false);
      case "integer":
        return this.number(schema, true);
      case "boolean":
        return true;
      case "null":
        return null;
      case "array": {
        const items = (schema.items && typeof schema.items === "object")
          ? schema.items as Schema
          : { type: "string" };
        const count = Math.max(
          1,
          typeof schema.minItems === "number" ? schema.minItems : 1,
        );
        const out: unknown[] = [];
        for (let i = 0; i < count; i++) {
          const v = this.value(name, items, `${path}[${i}]`, null);
          if (v === UNBUILDABLE) return UNBUILDABLE;
          out.push(v);
        }
        return out;
      }
      case "object":
        return this.object(schema, path, null);
      default:
        if (schema.properties) return this.object(schema, path, null);
        return UNBUILDABLE;
    }
  }

  /** Builds an object; at the top, `fixture` values win and fields are tracked. */
  object(
    schema: Schema,
    prefix: string,
    fixture: Record<string, unknown> | null,
  ): Value {
    const props = (schema.properties ?? {}) as Record<string, Schema>;
    const required = new Set(
      Array.isArray(schema.required) ? schema.required as string[] : [],
    );
    const out: Record<string, unknown> = {};
    const atTop = fixture !== null;
    for (const [name, prop] of Object.entries(props)) {
      const path = prefix ? `${prefix}.${name}` : name;
      if (atTop && fixture && name in fixture) {
        out[name] = fixture[name];
        continue;
      }
      if (
        this.opts.refuseSensitive && resolve(prop, this.root).sensitive === true
      ) {
        if (required.has(name)) {
          this.missing ||= path;
          return UNBUILDABLE;
        }
        continue;
      }
      const v = this.value(name, prop, path, atTop ? name : null);
      if (v === UNBUILDABLE) {
        if (required.has(name)) {
          // A deeper field that set it first is the one named.
          this.missing ||= path;
          return UNBUILDABLE;
        }
        continue;
      }
      out[name] = v;
    }
    if (atTop && fixture) {
      for (const [k, v] of Object.entries(fixture)) if (!(k in out)) out[k] = v;
    }
    return out;
  }
}

/** Builds the values for one schema of arguments or global arguments. */
export function buildFromSchema(
  schema: Record<string, unknown>,
  ctx: BuildContext,
  opts: BuildOptions = {},
): Built {
  const b = new Builder(schema, ctx, opts);
  const v = b.object(schema, "", opts.fixture ?? {});
  if (v === UNBUILDABLE) {
    return { ok: false, field: b.missing || "(arguments)" };
  }
  return {
    ok: true,
    values: v as Record<string, unknown>,
    pathFields: [...b.pathFields],
    behaviorFields: [...b.behaviorFields],
  };
}

/** Replaces the marker placeholders in every string of a fixture value. */
export function fillPlaceholders(
  value: unknown,
  markers: Record<Kind, string>,
): unknown {
  if (typeof value === "string") {
    let out = value;
    for (const [placeholder, kind] of Object.entries(PLACEHOLDERS)) {
      out = out.replaceAll(placeholder, markers[kind]);
    }
    return out;
  }
  if (Array.isArray(value)) {
    return value.map((v) => fillPlaceholders(v, markers));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, fillPlaceholders(v, markers)]),
    );
  }
  return value;
}

/**
 * The failure run's values (P9): every path-like argument names a missing
 * file; with none, every behavior-name argument names a missing instance;
 * with neither, null (no failure run).
 */
export function failureValues(
  built: Extract<Built, { ok: true }>,
  names: { homeArg: string; missing: string; missingInstance: string },
): Record<string, unknown> | null {
  if (built.pathFields.length) {
    const out = { ...built.values };
    for (const f of built.pathFields) {
      out[f] = `${names.homeArg}/${names.missing}`;
    }
    return out;
  }
  if (built.behaviorFields.length) {
    const out = { ...built.values };
    for (const f of built.behaviorFields) out[f] = names.missingInstance;
    return out;
  }
  return null;
}
