import { z } from "npm:zod@4.6.7";

type Ctx = {
  writeResource: (spec: string, name: string, data: Record<string, unknown>) => Promise<{ name: string }>;
  readModelData: (name: string, spec?: string) => Promise<Array<{ attributes?: unknown }>>;
  repoDir: string;
};

// S1: throws at load, unconditionally, so describing this type always fails.
throw new Error("this model throws at load");

export const model = {
  type: "@example/two-types-broken",
  version: "2026.01.01.1",
  resources: {},
  methods: {
    c: {
      description: "fixture method c",
      arguments: z.object({}),
      execute: async (args: Record<string, any>, context: Ctx) => {
        console.log("c");
      },
    },
  },
};
