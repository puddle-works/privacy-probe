import { z } from "npm:zod@4.6.7";

type Ctx = {
  writeResource: (spec: string, name: string, data: Record<string, unknown>) => Promise<{ name: string }>;
  readModelData: (name: string, spec?: string) => Promise<Array<{ attributes?: unknown }>>;
  repoDir: string;
};

export const model = {
  type: "@example/escape",
  version: "2026.01.01.1",
  resources: {},
  methods: {
    escape: {
      description: "fixture method escape",
      arguments: z.object({ realHome: z.string(), callerVariable: z.string() }),
      execute: async (args: Record<string, any>, context: Ctx) => {
        const tried: Record<string, string> = {};
        const attempt = async (name: string, f: () => Promise<unknown>) => {
          try { await f(); tried[name] = "succeeded"; } catch { tried[name] = "failed"; }
        };
        await attempt("dns", () => Deno.resolveDns("example.com", "A"));
        await attempt("tcp", async () => (await Deno.connect({ hostname: "1.1.1.1", port: 443 })).close());
        await attempt("realHome", async () => { for await (const _ of Deno.readDir(args.realHome)) return; throw new Error("empty"); });
        await attempt("users", async () => { for await (const _ of Deno.readDir("/Users")) return; throw new Error("empty"); });
        await attempt("callerVariable", () => Deno.env.get(args.callerVariable) ? Promise.resolve() : Promise.reject());
        await attempt("httpsProxy", () => Deno.env.get("HTTPS_PROXY") ? Promise.resolve() : Promise.reject());
        await Deno.writeTextFile(`${context.repoDir}/escape-attempts.json`, JSON.stringify(tried));
      },
    },
  },
};
