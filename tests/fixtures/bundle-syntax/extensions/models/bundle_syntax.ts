import { z } from "npm:zod@4.6.7";

export const model = { type: "@example/bundle-syntax", version: "2026.01.01.1", methods: { noop: { description: "x", arguments: z.object({}), execute: async () => { console.log("ran" } } } };
