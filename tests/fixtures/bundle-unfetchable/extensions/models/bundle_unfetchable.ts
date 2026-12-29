import "https://deno.example.test/missing.ts";
import { z } from "npm:zod@4.6.7";

type Ctx = {
  writeResource: (spec: string, name: string, data: Record<string, unknown>) => Promise<{ name: string }>;
  readModelData: (name: string, spec?: string) => Promise<Array<{ attributes?: unknown }>>;
  repoDir: string;
};

export const model = {
  type: "@example/bundle-unfetchable",
  version: "2026.01.01.1",
  resources: {},
  methods: {
    noop: {
      description: "fixture method noop",
      arguments: z.object({}),
      execute: async (args: Record<string, any>, context: Ctx) => {
        console.log("ran");
      },
    },
  },
};
