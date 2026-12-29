import { assert, assertEquals } from "jsr:@std/assert@1.0.19";
import { buildFromSchema, failureValues, fillPlaceholders } from "./inputs.ts";

const M = {
  "person name": "Vorlak Tinsemar",
  "email address": "qwertyzxcv@example.test",
  "home-folder path": "/home/plokmijnuh",
  "account name": "zubrikalem",
};
const CTX = { markers: M, homeArg: M["home-folder path"], storeInstance: "pp-store-abc", inputFile: "input.txt" };

function obj(properties: Record<string, unknown>, required: string[] = []) {
  return { type: "object", properties, required };
}

Deno.test("inputs: strings get the argument route's markers by fit", () => {
  const r = buildFromSchema(obj({
    contact: { type: "string", format: "email" },
    email: { type: "string" },
    fullName: { type: "string" },
    username: { type: "string" },
    workDir: { type: "string" },
    note: { type: "string" },
  }), CTX);
  assert(r.ok);
  assertEquals(r.values, {
    contact: M["email address"],
    email: M["email address"],
    fullName: M["person name"],
    username: M["account name"],
    workDir: M["home-folder path"],
    note: M["person name"],
  });
});

Deno.test("inputs: a path-like argument has one value, HOME_ARG/inputs/FILE (P12)", () => {
  const r = buildFromSchema(obj({ inputFile: { type: "string" }, path: { type: "string" } }, ["path"]), CTX);
  assert(r.ok);
  // Built from the made-up marker, so no tracked text looks like a real home path.
  assertEquals(r.values.path, `${CTX.homeArg}/inputs/input.txt`);
  assertEquals(r.values.inputFile, `${CTX.homeArg}/inputs/input.txt`);
  assertEquals(r.pathFields.sort(), ["inputFile", "path"]);
});

Deno.test("inputs: a behavior-name argument gets the store instance", () => {
  const r = buildFromSchema(obj({ model: { type: "string" }, sourceInstance: { type: "string" }, from: { type: "string" } }), CTX);
  assert(r.ok);
  assertEquals(r.values, { model: "pp-store-abc", sourceInstance: "pp-store-abc", from: "pp-store-abc" });
  assertEquals(r.behaviorFields.sort(), ["from", "model", "sourceInstance"]);
});

Deno.test("inputs: the fixtures can name more stored-data fields", () => {
  const r = buildFromSchema(obj({ origin: { type: "string" } }), CTX, { storedDataFields: ["origin"] });
  assert(r.ok);
  assertEquals(r.values.origin, "pp-store-abc");
  assertEquals(r.behaviorFields, ["origin"]);
});

Deno.test("inputs: enums, consts and patterns stay valid", () => {
  const r = buildFromSchema(obj({
    mode: { type: "string", enum: ["fast", "slow"] },
    fixed: { const: "v1" },
    code: { type: "string", pattern: "^[a-z]+$" },
    mail: { type: "string", pattern: "@example\\.test$" },
  }), CTX);
  assert(r.ok);
  assertEquals(r.values.mode, "fast");
  assertEquals(r.values.fixed, "v1");
  assertEquals(r.values.code, M["account name"]);
  assertEquals(r.values.mail, M["email address"]);
});

Deno.test("inputs: numbers, integers, booleans, arrays, nested objects", () => {
  const r = buildFromSchema(obj({
    count: { type: "integer", minimum: 3, maximum: 9 },
    ratio: { type: "number", exclusiveMinimum: 0, maximum: 1 },
    loose: { type: "number" },
    on: { type: "boolean" },
    tags: { type: "array", items: { type: "string" }, minItems: 2 },
    owner: obj({ email: { type: "string" }, age: { type: "integer" } }, ["email"]),
  }), CTX);
  assert(r.ok);
  assertEquals(r.values.count, 3);
  assert((r.values.ratio as number) > 0 && (r.values.ratio as number) <= 1);
  assertEquals(r.values.loose, 1);
  assertEquals(r.values.on, true);
  assertEquals(r.values.tags, [M["person name"], M["person name"]]);
  assertEquals(r.values.owner, { email: M["email address"], age: 1 });
});

Deno.test("inputs: formats the builder knows, and refs", () => {
  const r = buildFromSchema({
    type: "object",
    properties: {
      at: { type: "string", format: "date-time" },
      id: { type: "string", format: "uuid" },
      link: { type: "string", format: "uri" },
      who: { $ref: "#/$defs/Who" },
      either: { anyOf: [{ type: "null" }, { type: "string", format: "email" }] },
    },
    $defs: { Who: { type: "object", properties: { name: { type: "string" } }, required: ["name"] } },
  }, CTX);
  assert(r.ok);
  assertEquals(r.values.at, "2026-01-01T00:00:00.000Z");
  assert(/^[0-9a-f-]{36}$/.test(r.values.id as string));
  assertEquals(r.values.link, `https://example.test/${M["account name"]}`);
  assertEquals(r.values.who, { name: M["person name"] });
  assertEquals(r.values.either, null);
});

Deno.test("inputs: a required field with no builder makes the method not probed, unless the fixtures give it", () => {
  const schema = obj({ blob: { type: "string", format: "binary-hex" }, opt: { type: "string", format: "ipv6" } }, ["blob"]);
  const r = buildFromSchema(schema, CTX);
  assertEquals(r, { ok: false, field: "blob" });
  const nested = buildFromSchema(obj({ o: obj({ deep: { type: "string", pattern: "^[0-9]{3}$" } }, ["deep"]) }, ["o"]), CTX);
  assertEquals(nested, { ok: false, field: "o.deep" });
  const given = buildFromSchema(schema, CTX, { fixture: { blob: "abcd" } });
  assert(given.ok);
  assertEquals(given.values, { blob: "abcd" });
});

Deno.test("inputs: a sensitive global argument cannot be planted literally", () => {
  const schema = obj({ apiKey: { type: "string", sensitive: true }, region: { type: "string" } }, ["apiKey"]);
  assertEquals(buildFromSchema(schema, CTX, { refuseSensitive: true }), { ok: false, field: "apiKey" });
  const optional = buildFromSchema(obj({ apiKey: { type: "string", sensitive: true } }), CTX, { refuseSensitive: true });
  assert(optional.ok);
  assertEquals(optional.values, {});
});

Deno.test("inputs: fixture placeholders are replaced, per route", () => {
  const value = fillPlaceholders({ a: "{{email}}", b: ["x {{name}}", "{{home}}/{{account}}"], n: 3 }, M);
  assertEquals(value, {
    a: M["email address"],
    b: [`x ${M["person name"]}`, `${M["home-folder path"]}/${M["account name"]}`],
    n: 3,
  });
});

Deno.test("inputs: the failure run names a missing file, else a missing instance, else none", () => {
  const withPath = buildFromSchema(obj({ path: { type: "string" }, model: { type: "string" } }), CTX);
  assert(withPath.ok);
  assertEquals(failureValues(withPath, { homeArg: CTX.homeArg, missing: "missing-xyz", missingInstance: "pp-none-xyz" }), {
    path: `${CTX.homeArg}/missing-xyz`, // built at run time, as above
    model: "pp-store-abc",
  });
  const withModel = buildFromSchema(obj({ model: { type: "string" } }), CTX);
  assert(withModel.ok);
  assertEquals(failureValues(withModel, { homeArg: CTX.homeArg, missing: "missing-xyz", missingInstance: "pp-none-xyz" }), { model: "pp-none-xyz" });
  const numberOnly = buildFromSchema(obj({ n: { type: "number" } }), CTX);
  assert(numberOnly.ok);
  assertEquals(failureValues(numberOnly, { homeArg: CTX.homeArg, missing: "m", missingInstance: "i" }), null);
});

Deno.test("inputs: a recursive $ref schema, as z.lazy makes, still builds; required recursion can't (round 4)", () => {
  const tree = {
    type: "object",
    properties: { name: { type: "string" }, child: { $ref: "#/$defs/node" } },
    required: ["name"],
    $defs: { node: { type: "object", properties: { name: { type: "string" }, child: { $ref: "#/$defs/node" } }, required: ["name"] } },
  };
  const r = buildFromSchema(tree, CTX);
  assert(r.ok);
  assertEquals(typeof r.values.name, "string");
  const endless = {
    type: "object",
    properties: { child: { $ref: "#/$defs/node" } },
    required: ["child"],
    $defs: { node: { type: "object", properties: { child: { $ref: "#/$defs/node" } }, required: ["child"] } },
  };
  const e = buildFromSchema(endless, CTX);
  assertEquals(e.ok, false);
});

Deno.test("inputs: a schema nested 100,000 deep, or one that branches at every level, can't be built and stops quickly (round 4)", () => {
  const depth = 100_000;
  const deep = JSON.parse('{"type":"object","required":["a"],"properties":{"a":'.repeat(depth) + '{"type":"string"}' + "}}".repeat(depth));
  assertEquals(buildFromSchema(deep, CTX).ok, false);
  const branching = {
    type: "object",
    properties: { x: { $ref: "#/$defs/n" } },
    required: ["x"],
    $defs: { n: { anyOf: [{ $ref: "#/$defs/n" }, { $ref: "#/$defs/n" }] } },
  };
  const t = performance.now();
  assertEquals(buildFromSchema(branching, CTX).ok, false);
  const many = obj({ list: { type: "array", minItems: 1_000_000_000, items: { type: "string" } } }, ["list"]);
  assertEquals(buildFromSchema(many, CTX).ok, false);
  assert(performance.now() - t < 5_000, "took too long");
});
