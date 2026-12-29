/**
 * Leaks against the expected list (plan step 11), why a method was not
 * probed (step 12), and the verdict (step 13).
 *
 * @module
 */
import type { ExpectedEntry } from "./files.ts";
import type { ExpectedLeak, Leak, Verdict } from "./result.ts";

/** Splits findings into leaks and expected outputs (AC8). */
export function splitExpected(
  findings: Leak[],
  entries: ExpectedEntry[],
): { leaks: Leak[]; expected: ExpectedLeak[] } {
  const leaks: Leak[] = [];
  const expected: ExpectedLeak[] = [];
  for (const f of findings) {
    const match = entries.find((e) =>
      e.method === f.method && e.kind === f.kind && e.location === f.location &&
      (e.dataName === undefined || e.dataName === f.dataName) &&
      (e.field === undefined || e.field === f.field) &&
      (e.path === undefined || e.path === f.path)
    );
    if (match) expected.push({ ...f, reason: match.reason });
    else leaks.push(f);
  }
  return { leaks, expected };
}

const NETWORK = [
  /dns error/i,
  /failed to lookup address/i,
  /getaddrinfo/i,
  /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH/,
  /network is unreachable/i,
  /error sending request/i,
  /connection refused/i,
  /NetworkError|fetch failed/i,
  /Temporary failure in name resolution/i,
];
const SIGN_IN = [
  /\b401\b/,
  /\b403\b/,
  /unauthori[sz]ed/i,
  /not signed in|please sign in|sign-in required|login required|not_authenticated/i,
  /invalid (api )?(key|token)|missing (api )?(key|token)/i,
];

/** What a failed, stopped or oversized planted run is listed with. */
export function failureReason(run: {
  output: string;
  timedOut: boolean;
  tooMuch: boolean;
  /** Stopped because what it wrote could not be measured. */
  unmeasured?: boolean;
  timeoutSeconds: number;
}): string {
  if (run.unmeasured) return "what it wrote could not be measured";
  if (run.tooMuch) return "wrote more than 2 GiB";
  if (run.timedOut) return `timed out after ${run.timeoutSeconds} s`;
  if (run.output.includes("auth_gate_blocked")) {
    return "the sandbox sign-in was refused";
  }
  if (NETWORK.some((p) => p.test(run.output))) return "needs the network";
  if (SIGN_IN.some((p) => p.test(run.output))) return "needs a sign-in";
  return "failed";
}

/** What decides a verdict. */
export interface VerdictInput {
  leaks: number;
  nothingProbed: boolean;
  methodsKnown: number;
  typesNotDescribed: number;
  methodsNotProbed: number;
  isolationOk: boolean;
}

/** Step 13: leaks found if any; else incomplete if anything was missed; else no leaks found. */
export function decideVerdict(v: VerdictInput): Verdict {
  if (v.leaks > 0) return "leaks found";
  if (
    v.nothingProbed || v.methodsKnown === 0 || v.typesNotDescribed > 0 ||
    v.methodsNotProbed > 0 || !v.isolationOk
  ) return "incomplete";
  return "no leaks found";
}
