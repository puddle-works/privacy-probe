/**
 * The stored-data helper (plan step 8, ADR 0005). The probe copies this file
 * into each run's box and runs `put` once, so one instance holds the stored-
 * data route's four markers in its `planted` resource. A candidate method
 * reaches them when an argument names this instance. Step 4a also runs it once,
 * with made-up warm-up values, to warm swamp's own deno.
 *
 * It is never loaded by the probe itself: it only runs inside the probe's
 * containers.
 *
 * @module
 */
import { z } from "npm:zod@4.6.7";

const Planted = z.object({
  name: z.string(),
  email: z.string(),
  home: z.string(),
  account: z.string(),
});

/** The helper type. */
export const model = {
  type: "@privacy-probe/store",
  version: "2026.12.29.1",
  resources: {
    planted: {
      description: "Made-up details planted for a privacy probe.",
      schema: Planted,
      lifetime: "infinite" as const,
      garbageCollection: 5,
    },
  },
  methods: {
    put: {
      description: "Store the made-up details given.",
      arguments: Planted,
      execute: async (
        args: z.infer<typeof Planted>,
        context: {
          writeResource: (
            spec: string,
            name: string,
            data: Record<string, unknown>,
          ) => Promise<{ name: string }>;
        },
      ) => ({
        dataHandles: [await context.writeResource("planted", "planted", args)],
      }),
    },
  },
};
