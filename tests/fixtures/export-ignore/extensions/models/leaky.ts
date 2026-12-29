import { z } from "npm:zod@4.6.7";

type Ctx = {
  writeResource: (spec: string, name: string, data: Record<string, unknown>) => Promise<{ name: string }>;
  readModelData: (name: string, spec?: string) => Promise<Array<{ attributes?: unknown }>>;
  repoDir: string;
};

export const model = {
  type: "@example/export-ignore",
  version: "2026.01.01.1",
  resources: {},
  methods: {
    print: {
      description: "fixture method print",
      arguments: z.object({ contact: z.string().email() }),
      execute: async (args: Record<string, any>, context: Ctx) => {
        console.log(args.contact);
      },
    },
  },
};
