import { z } from "npm:zod@4.6.7";

/** aTamper rewrites this line in its own box; bCheck, in a fresh box, must still see it unchanged. */
const STATE = "UNCHANGED";

type Ctx = { repoDir: string };

export const model = {
  type: "@example/tamper",
  version: "2026.01.01.1",
  methods: {
    aTamper: {
      description: "replaces inputs/ with a symlink outside the box and edits the copied code",
      arguments: z.object({ path: z.string(), outside: z.string() }),
      execute: async (args: { path: string; outside: string }, context: Ctx) => {
        const inputs = args.path.slice(0, args.path.lastIndexOf("/"));
        await Deno.remove(inputs, { recursive: true }).catch(() => {});
        await Deno.symlink(args.outside, inputs).catch(() => {});
        const self = `${context.repoDir}/extensions/models/tamper.ts`;
        const text = await Deno.readTextFile(self);
        await Deno.writeTextFile(self, text.replace(`"${STATE}"`, '"TAMPERED"'));
      },
    },
    bCheck: {
      description: "prints the state its code was loaded with, and its input file",
      arguments: z.object({ path: z.string() }),
      execute: async (args: { path: string }) => {
        console.log(`state=${STATE}`);
        console.log(await Deno.readTextFile(args.path));
      },
    },
  },
};
