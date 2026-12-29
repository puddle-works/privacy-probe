import { z } from "npm:zod@4.6.7";

type Ctx = {
  writeResource: (spec: string, name: string, data: Record<string, unknown>) => Promise<{ name: string }>;
  readModelData: (name: string, spec?: string) => Promise<Array<{ attributes?: unknown }>>;
  repoDir: string;
};

export const model = {
  type: "@example/expected",
  version: "2026.01.01.1",
  resources: {
    person: { description: "fixture data", schema: z.record(z.string(), z.unknown()), lifetime: "infinite" as const, garbageCollection: 5 },},
  methods: {
    lookup: {
      description: "fixture method lookup",
      arguments: z.object({ contact: z.string().email() }),
      execute: async (args: Record<string, any>, context: Ctx) => {
        return { dataHandles: [await context.writeResource("person", "person", { contact: args.contact })] };
      },
    },
    save: {
      description: "fixture method save",
      arguments: z.object({ contact: z.string().email() }),
      execute: async (args: Record<string, any>, context: Ctx) => {
        await Deno.writeTextFile(`${context.repoDir}/saved.txt`, args.contact);
      },
    },
  },
};
