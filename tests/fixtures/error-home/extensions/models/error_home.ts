import { z } from "npm:zod@4.6.7";

type Ctx = {
  writeResource: (spec: string, name: string, data: Record<string, unknown>) => Promise<{ name: string }>;
  readModelData: (name: string, spec?: string) => Promise<Array<{ attributes?: unknown }>>;
  repoDir: string;
};

export const model = {
  type: "@example/error-home",
  version: "2026.01.01.1",
  resources: {},
  methods: {
    open: {
      description: "fixture method open",
      arguments: z.object({ homeDir: z.string() }),
      execute: async (args: Record<string, any>, context: Ctx) => {
        throw new Error(`cannot open ${args.homeDir}`);
      },
    },
  },
};
