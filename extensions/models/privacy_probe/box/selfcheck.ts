/**
 * The isolation self-check (plan step 6). The probe runs it inside a fresh box
 * with the same flags as a method run and no network, before any method of
 * the candidate runs:
 *
 *   deno run --allow-net --allow-read --allow-env selfcheck.ts
 *
 * It tries the network by name and by IP, lists what is under /Users and
 * /home, and lists the name of every environment variable it can see. It
 * prints one JSON line and judges nothing: the probe decides, from outside,
 * whether isolation holds (`judgeSelfCheck` in adapters/podman.ts). It is
 * never given the caller's own home path.
 *
 * @module
 */

/** What the self-check saw. */
export interface SelfCheckReport {
  dns: boolean;
  tcp: boolean;
  folders: Record<string, string[] | null>;
  env: string[];
}

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  return Promise.race([
    work,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error("timed out")), ms)
    ),
  ]);
}

async function tryDns(): Promise<boolean> {
  for (const name of ["example.com", "swamp-club.com"]) {
    try {
      const found = await within(3000, Deno.resolveDns(name, "A"));
      if (found.length > 0) return true;
    } catch {
      // refused, as it should be
    }
  }
  return false;
}

async function tryTcp(): Promise<boolean> {
  for (const hostname of ["1.1.1.1", "8.8.8.8"]) {
    try {
      const conn = await within(3000, Deno.connect({ hostname, port: 443 }));
      conn.close();
      return true;
    } catch {
      // refused, as it should be
    }
  }
  return false;
}

async function list(dir: string): Promise<string[] | null> {
  try {
    const names: string[] = [];
    for await (const entry of Deno.readDir(dir)) names.push(entry.name);
    return names.sort();
  } catch {
    return null;
  }
}

/** Runs every check and returns what it saw. */
export async function selfCheck(): Promise<SelfCheckReport> {
  return {
    dns: await tryDns(),
    tcp: await tryTcp(),
    folders: { "/Users": await list("/Users"), "/home": await list("/home") },
    env: Object.keys(Deno.env.toObject()).sort(),
  };
}

if (import.meta.main) {
  console.log(JSON.stringify(await selfCheck()));
}
