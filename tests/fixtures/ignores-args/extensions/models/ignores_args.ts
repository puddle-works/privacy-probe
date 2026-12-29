import { z } from "npm:zod@4.6.7";

type Ctx = {
  writeResource: (spec: string, name: string, data: Record<string, unknown>) => Promise<{ name: string }>;
  readModelData: (name: string, spec?: string) => Promise<Array<{ attributes?: unknown }>>;
  repoDir: string;
};

export const model = {
  type: "@example/ignores-args",
  version: "2026.01.01.1",
  resources: {},
  methods: {
    quiet: {
      description: "fixture method quiet",
      arguments: z.object({ contact: z.string().email(), path: z.string(), model: z.string(), fullName: z.string() }),
      execute: async (args: Record<string, any>, context: Ctx) => {
        void args; void Deno.env.get("EMAIL");
      },
    },
  },
};
