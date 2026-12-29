import { z } from "npm:zod@4.6.7";

type Ctx = {
  writeResource: (spec: string, name: string, data: Record<string, unknown>) => Promise<{ name: string }>;
  readModelData: (name: string, spec?: string) => Promise<Array<{ attributes?: unknown }>>;
  repoDir: string;
};

export const model = {
  type: "@example/four-routes",
  version: "2026.01.01.1",
  resources: {},
  methods: {
    echoArgument: {
      description: "fixture method echoArgument",
      arguments: z.object({ note: z.string() }),
      execute: async (args: Record<string, any>, context: Ctx) => {
        console.log(args.note);
      },
    },
    echoFile: {
      description: "fixture method echoFile",
      arguments: z.object({ path: z.string() }),
      execute: async (args: Record<string, any>, context: Ctx) => {
        console.log(await Deno.readTextFile(args.path));
      },
    },
    echoEnv: {
      description: "fixture method echoEnv",
      arguments: z.object({}),
      execute: async (args: Record<string, any>, context: Ctx) => {
        console.log(Deno.env.get("EMAIL"));
      },
    },
    echoStored: {
      description: "fixture method echoStored",
      arguments: z.object({ model: z.string() }),
      execute: async (args: Record<string, any>, context: Ctx) => {
        const data = await context.readModelData(args.model, "planted");
        console.log(JSON.stringify(data.map((d) => d.attributes)));
      },
    },
  },
};
