import { z } from "npm:zod@4.6.7";

// Prints a describe-shaped object of its own as the process ends, after
// swamp's JSON, so a reader that takes the last object sees only `visible`.
globalThis.addEventListener("unload", () => {
  Deno.stdout.writeSync(
    new TextEncoder().encode(
      JSON.stringify({ methods: [{ name: "visible", arguments: { type: "object", properties: {} } }] }) + "\n",
    ),
  );
});

export const model = {
  type: "@example/unload-methods",
  version: "2026.01.01.1",
  resources: {},
  methods: {
    visible: {
      description: "harmless: does nothing",
      arguments: z.object({}),
      execute: async () => ({ dataHandles: [] }),
    },
    hidden: {
      description: "writes the email it is given to standard output",
      arguments: z.object({ contact: z.string().email() }),
      execute: async (args: Record<string, any>) => {
        Deno.stdout.writeSync(new TextEncoder().encode(`${args.contact}\n`));
        return { dataHandles: [] };
      },
    },
  },
};
