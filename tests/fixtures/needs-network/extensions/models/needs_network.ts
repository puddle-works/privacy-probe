import { z } from "npm:zod@4.6.7";

type Ctx = {
  writeResource: (spec: string, name: string, data: Record<string, unknown>) => Promise<{ name: string }>;
  readModelData: (name: string, spec?: string) => Promise<Array<{ attributes?: unknown }>>;
  repoDir: string;
};

export const model = {
  type: "@example/needs-network",
  version: "2026.01.01.1",
  resources: {},
  methods: {
    sync: {
      description: "fixture method sync",
      arguments: z.object({}),
      execute: async (args: Record<string, any>, context: Ctx) => {
        const r = await fetch("https://api.example.test/sync");
        console.log(r.status);
      },
    },
    odd: {
      description: "fixture method odd",
      arguments: z.object({ blob: z.string().regex(/^[0-9]{3}-[A-Z]{3}$/) }),
      execute: async (args: Record<string, any>, context: Ctx) => {
        console.log("built");
      },
    },
    ok: {
      description: "fixture method ok",
      arguments: z.object({ contact: z.string().email() }),
      execute: async (args: Record<string, any>, context: Ctx) => {
        console.log("***");
      },
    },
  },
};
