/**
 * The two agreed recipe answers (plan "The texts `latest` writes"), made from
 * the latest stored result alone. No model is called.
 *
 * @module
 */
import type { Leak, Result } from "./result.ts";

/** Both texts when nothing is stored. */
export const EMPTY_ANSWER = "No privacy probe has been run yet.";

/** Most item lines in one text, then "… and N more". */
export const MAX_LINES = 20;

function when(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${
    p(d.getUTCDate())
  } ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} UTC`;
}

function where(l: Leak): string {
  switch (l.location) {
    case "stored result":
      return l.field
        ? `the stored result, field ${l.field}`
        : `the stored result ${l.dataName ?? ""}`.trimEnd();
    case "standard output":
    case "standard error":
      return l.location;
    case "log":
      return "a log";
    case "report":
      return `the report ${l.dataName ?? ""}`.trimEnd();
    case "file":
      return `the file ${l.path ?? ""}`.trimEnd();
    case "file name":
      return `the file name ${l.path ?? ""}`.trimEnd();
    case "field name":
      return `a field name of the stored result ${l.dataName ?? ""}`.trimEnd();
    case "data name":
      return "a data name";
    case "method name":
      return "the method name";
    case "type name":
      return "the type name";
  }
}

function capped(lines: string[]): string[] {
  const unique = [...new Set(lines)];
  if (unique.length <= MAX_LINES) return unique;
  return [
    ...unique.slice(0, MAX_LINES),
    `… and ${unique.length - MAX_LINES} more`,
  ];
}

/** Items on one line, at most MAX_LINES of them. */
function inline(items: string[]): string {
  const more = items.length > MAX_LINES
    ? `, … and ${items.length - MAX_LINES} more`
    : "";
  return items.slice(0, MAX_LINES).join(", ") + more;
}

const s = (n: number) => n === 1 ? "" : "s";

function verdictText(r: Result): string {
  if (r.verdict === "leaks found") return `Leaks found: ${r.leaks.length}`;
  if (r.verdict === "no leaks found") return "No leaks found";
  return "Incomplete";
}

/** The `found` and `missed` texts for the latest stored result, or the empty text. */
export function answerTexts(
  r: Result | null,
): { found: string; missed: string } {
  if (!r) return { found: EMPTY_ANSWER, missed: EMPTY_ANSWER };
  const short = r.commit.slice(0, 7);
  const head = `Last privacy probe: ${r.candidate} at ${short}, ${
    when(r.startedAt)
  }.`;
  if (r.nothingProbed) {
    const why = r.nothingProbed.reason;
    return {
      found: `${head} Incomplete: nothing was probed (${why}).`,
      missed:
        `Not probed at ${r.candidate} ${short}: nothing was probed (${why}).`,
    };
  }
  const total = r.methodsProbed + r.methodsNotProbed;
  const types = r.notProbedOther.filter((o) => o.kind === "type");

  const found = [
    `${head} ${
      verdictText(r)
    }. Methods probed: ${r.methodsProbed} of ${total}.`,
    ...capped(r.leaks.map((l) => `- ${l.method}: ${l.kind} in ${where(l)}`)),
  ];
  const notListed = (r.findingsNotListed ?? []).map((n) => {
    const what = [
      ...(n.findings ? [`${n.findings} more finding${s(n.findings)}`] : []),
      ...(n.keyPlaces
        ? [
          `${n.keyPlaces} more place${s(n.keyPlaces)} the sandbox key was seen`,
        ]
        : []),
    ];
    return `${n.method} (${what.join(", ")})`;
  });
  if (notListed.length) found.push(`Not listed: ${inline(notListed)}`);
  const missedItems = [
    ...r.notProbed.map((n) => `${n.method} (${n.reason})`),
    ...types.map((t) => `${t.name} (could not be described)`),
  ];
  if (missedItems.length) {
    found.push(`Not probed: ${inline(missedItems)}`);
  }

  const missed = [
    `Not probed at ${r.candidate} ${short}: ${r.methodsNotProbed} of ${total}.`,
    ...capped([
      ...r.notProbed.map((n) => `- ${n.method}: ${n.reason}`),
      ...types.map((t) => `- ${t.name}: could not be described`),
    ]),
  ];
  return { found: found.join("\n"), missed: missed.join("\n") };
}
