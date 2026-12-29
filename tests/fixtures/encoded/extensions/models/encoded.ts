import { z } from "npm:zod@4.6.7";

type Ctx = {
  writeResource: (spec: string, name: string, data: Record<string, unknown>) => Promise<{ name: string }>;
  readModelData: (name: string, spec?: string) => Promise<Array<{ attributes?: unknown }>>;
  repoDir: string;
};

export const model = {
  type: "@example/encoded",
  version: "2026.01.01.1",
  resources: {},
  methods: {
    base64: {
      description: "fixture method base64",
      arguments: z.object({ email: z.string() }),
      execute: async (args: Record<string, any>, context: Ctx) => {
        console.log(btoa("x" + args.email));
      },
    },
    urlEncoded: {
      description: "fixture method urlEncoded",
      arguments: z.object({ email: z.string() }),
      execute: async (args: Record<string, any>, context: Ctx) => {
        console.log("q=" + encodeURIComponent(args.email));
      },
    },
    upperCased: {
      description: "fixture method upperCased",
      arguments: z.object({ email: z.string() }),
      execute: async (args: Record<string, any>, context: Ctx) => {
        console.log(args.email.toUpperCase());
      },
    },
  },
};
