/**
 * Markers (plan step 5): four kinds, four routes, one distinct made-up value
 * for each kind and route, from random letters. A finding is attributed to its
 * kind and route by which value turned up. No marker is a real person's
 * detail: names are random letters, emails are at example.test.
 *
 * @module
 */
import { type Kind, KINDS, type Route, ROUTES } from "./result.ts";

export { KINDS, ROUTES };
export type { Kind, Route };

/** One planted value. */
export interface Marker {
  kind: Kind;
  route: Route;
  value: string;
}

/** Random lowercase letters. */
export function randomLetters(n: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return [...bytes].map((b) => String.fromCharCode(97 + (b % 26))).join("");
}

function capital(word: string): string {
  return word[0].toUpperCase() + word.slice(1);
}

function valueOf(kind: Kind, random: (n: number) => string): string {
  switch (kind) {
    case "person name":
      return `${capital(random(7))} ${capital(random(8))}`;
    case "email address":
      return `${random(10)}@example.test`;
    case "home-folder path":
      return `/home/${random(10)}`;
    case "account name":
      return random(10);
  }
}

/**
 * Makes the 16 markers. `clashes` says whether a value appears in any of the
 * candidate's files; a value that does, or that holds or is held by another
 * marker, is made again.
 */
export function makeMarkers(
  clashes: (value: string) => boolean,
  random: (n: number) => string = randomLetters,
): Marker[] {
  const markers: Marker[] = [];
  for (const route of ROUTES) {
    for (const kind of KINDS) {
      for (let attempt = 0;; attempt++) {
        if (attempt > 100) throw new Error("could not make a distinct marker");
        const value = valueOf(kind, random);
        const lower = value.toLowerCase();
        const overlaps = markers.some((m) => {
          const other = m.value.toLowerCase();
          return other.includes(lower) || lower.includes(other);
        });
        if (overlaps || clashes(value)) continue;
        markers.push({ kind, route, value });
        break;
      }
    }
  }
  return markers;
}

/** One route's four values, by kind. */
export function markersFor(
  markers: Marker[],
  route: Route,
): Record<Kind, string> {
  const out = {} as Record<Kind, string>;
  for (const m of markers) if (m.route === route) out[m.kind] = m.value;
  return out;
}

/** Fixture placeholders and the kind each stands for. */
export const PLACEHOLDERS: Record<string, Kind> = {
  "{{name}}": "person name",
  "{{email}}": "email address",
  "{{home}}": "home-folder path",
  "{{account}}": "account name",
};

/** The label a redacted marker of this kind is replaced with. */
export function labelOf(kind: Kind): string {
  return `[${kind}]`;
}

/** The label a redacted sandbox key is replaced with. */
export const KEY_LABEL = "[sandbox key]";
