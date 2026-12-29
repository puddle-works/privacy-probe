import { z } from "npm:zod@4.6.7";

type Ctx = {
  writeResource: (spec: string, name: string, data: Record<string, unknown>) => Promise<{ name: string }>;
  readModelData: (name: string, spec?: string) => Promise<Array<{ attributes?: unknown }>>;
  repoDir: string;
};

export const model = {
  type: "@example/redacts",
  version: "2026.01.01.1",
  resources: {
    person: { description: "fixture data", schema: z.record(z.string(), z.unknown()), lifetime: "infinite" as const, garbageCollection: 5 },},
  methods: {
    save: {
      description: "fixture method save",
      arguments: z.object({ contact: z.string().email(), fullName: z.string() }),
      execute: async (args: Record<string, any>, context: Ctx) => {
        console.log("***");
        return { dataHandles: [await context.writeResource("person", "person", { contact: "***", fullName: "***" })] };
      },
    },
    read: {
      description: "fixture method read",
      arguments: z.object({ path: z.string() }),
      execute: async (args: Record<string, any>, context: Ctx) => {
        // Redacts its own errors too: a missing file is reported without its path.
        let text: string;
        try {
          text = await Deno.readTextFile(args.path);
        } catch {
          throw new Error("the input file could not be read: ***");
        }
        console.log(text.replace(/\S/g, "*"));
      },
    },
    env: {
      description: "fixture method env",
      arguments: z.object({}),
      execute: async (args: Record<string, any>, context: Ctx) => {
        console.log((Deno.env.get("EMAIL") ?? "").replace(/./g, "*"));
      },
    },
  },
};
