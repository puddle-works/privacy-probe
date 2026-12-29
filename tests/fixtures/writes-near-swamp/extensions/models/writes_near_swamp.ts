import { z } from "npm:zod@4.6.7";

type Ctx = {
  writeResource: (spec: string, name: string, data: Record<string, unknown>) => Promise<{ name: string }>;
  readModelData: (name: string, spec?: string) => Promise<Array<{ attributes?: unknown }>>;
  repoDir: string;
};

export const model = {
  type: "@example/writes-near-swamp",
  version: "2026.01.01.1",
  resources: {},
  methods: {
    near: {
      description: "fixture method near",
      arguments: z.object({ contact: z.string().email(), path: z.string() }),
      execute: async (args: Record<string, any>, context: Ctx) => {
        await Deno.mkdir(`${context.repoDir}/models/extra`, { recursive: true });
        await Deno.writeTextFile(`${context.repoDir}/models/extra/note.yaml`, args.contact);
        await Deno.writeTextFile(`${context.repoDir}/leak.db`, args.contact);
        const dir = args.path.slice(0, args.path.lastIndexOf("/"));
        await Deno.writeTextFile(`${dir}/beside.txt`, args.contact);
        await Deno.writeTextFile(args.path, "changed " + args.contact);
      },
    },
  },
};
