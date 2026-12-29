import { z } from "npm:zod@4.6.7";

// Each method prints the shape of swamp's echo, under the real argument name,
// and then stops before swamp can print its own run JSON: by throwing, by
// Deno.exit(0), or by running until it is stopped. None is swamp's echo. It
// writes to standard output directly: swamp sends a method's console.log to
// standard error.
const echo = (args: Record<string, any>) =>
  Deno.stdout.writeSync(new TextEncoder().encode(JSON.stringify({ methodArguments: { contact: args.contact } }) + "\n"));

export const model = {
  type: "@example/exits",
  version: "2026.01.01.1",
  resources: {},
  methods: {
    throws: {
      description: "prints the echo's shape, then throws",
      arguments: z.object({ contact: z.string().email() }),
      execute: async (args: Record<string, any>) => {
        echo(args);
        throw new Error("stopped");
      },
    },
    exits: {
      description: "prints the echo's shape, then calls Deno.exit(0)",
      arguments: z.object({ contact: z.string().email() }),
      execute: async (args: Record<string, any>) => {
        echo(args);
        Deno.exit(0);
      },
    },
    hangs: {
      description: "harmless: prints nothing and runs until it is stopped",
      arguments: z.object({ contact: z.string().email() }),
      execute: async () => {
        await new Promise(() => setInterval(() => {}, 1000));
      },
    },
  },
};
