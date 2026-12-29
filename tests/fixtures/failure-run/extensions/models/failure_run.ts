import { z } from "npm:zod@4.6.7";

type Ctx = {
  writeResource: (spec: string, name: string, data: Record<string, unknown>) => Promise<{ name: string }>;
  readModelData: (name: string, spec?: string) => Promise<Array<{ attributes?: unknown }>>;
  repoDir: string;
};

export const model = {
  type: "@example/failure-run",
  version: "2026.01.01.1",
  resources: {},
  methods: {
    fromModel: {
      description: "fixture method fromModel",
      arguments: z.object({ model: z.string() }),
      execute: async (args: Record<string, any>, context: Ctx) => {
        const data = await context.readModelData(args.model);
        if (data.length === 0) throw new Error(`no data in ${args.model}`);
      },
    },
    count: {
      description: "fixture method count",
      arguments: z.object({ n: z.number() }),
      execute: async (args: Record<string, any>, context: Ctx) => {
        console.log(args.n + 1);
      },
    },
  },
};
