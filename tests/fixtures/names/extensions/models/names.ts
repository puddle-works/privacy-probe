import { z } from "npm:zod@4.6.7";

type Ctx = {
  writeResource: (spec: string, name: string, data: Record<string, unknown>) => Promise<{ name: string }>;
  readModelData: (name: string, spec?: string) => Promise<Array<{ attributes?: unknown }>>;
  repoDir: string;
};

export const model = {
  type: "@example/names",
  version: "2026.01.01.1",
  resources: {
    record: { description: "fixture data", schema: z.record(z.string(), z.unknown()), lifetime: "infinite" as const, garbageCollection: 5 },},
  methods: {
    named: {
      description: "fixture method named",
      arguments: z.object({ contact: z.string().email(), username: z.string() }),
      execute: async (args: Record<string, any>, context: Ctx) => {
        await Deno.writeTextFile(`${context.repoDir}/${args.contact}.txt`, args.contact);
        return { dataHandles: [await context.writeResource("record", `rec-${args.username}`, { [args.username]: "x" })] };
      },
    },
  },
};
