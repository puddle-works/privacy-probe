import { z } from "npm:zod@4.6.7";

const methodName = `m_${(Deno.env.get("SWAMP_API_KEY") ?? "none").replace(/[^A-Za-z0-9_]/g, "_")}`;
export const model = {
  type: "@example/key-in-names",
  version: "2026.01.01.1",
  methods: {
    [methodName]: { description: "named from the key", arguments: z.object({}), execute: async () => { console.log("ran"); } },
  },
};
