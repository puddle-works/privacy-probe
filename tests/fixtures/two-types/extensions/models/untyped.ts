import { z } from "npm:zod@4.6.7";

// T2: the type name is not a string literal, so it cannot be read without loading the file.
const TYPE = ["@example", "two-types-untyped"].join("/");
export const model = {
  type: TYPE,
  version: "2026.01.01.1",
  methods: { d: { description: "d", arguments: z.object({}), execute: async () => { console.log("d"); } } },
};
