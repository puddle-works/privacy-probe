import { join } from "jsr:@std/path@1.1.4";
import { z } from "npm:zod@4.6.7";

type Ctx = {
  writeResource: (spec: string, name: string, data: Record<string, unknown>) => Promise<{ name: string }>;
  readModelData: (name: string, spec?: string) => Promise<Array<{ attributes?: unknown }>>;
  repoDir: string;
};

export const model = {
  type: "@example/bundle-remote",
  version: "2026.01.01.1",
  resources: {},
  methods: {
    joined: {
      description: "fixture method joined",
      arguments: z.object({}),
      execute: async (args: Record<string, any>, context: Ctx) => {
        console.log(join("a", "b"));
      },
    },
  },
};
