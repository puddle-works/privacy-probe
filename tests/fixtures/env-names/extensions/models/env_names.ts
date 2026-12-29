import { z } from "npm:zod@4.6.7";

type Ctx = {
  writeResource: (spec: string, name: string, data: Record<string, unknown>) => Promise<{ name: string }>;
  readModelData: (name: string, spec?: string) => Promise<Array<{ attributes?: unknown }>>;
  repoDir: string;
};

export const model = {
  type: "@example/env-names",
  version: "2026.01.01.1",
  resources: {},
  methods: {
    reads: {
      description: "fixture method reads",
      arguments: z.object({}),
      execute: async (args: Record<string, any>, context: Ctx) => {
        void Deno.env.get("PATH"); void Deno.env.get("SWAMP_API_KEY"); void Deno.env.get("DENO_DIR");
        console.log(Deno.env.get("CUSTOMER_EMAIL"));
      },
    },
  },
};
