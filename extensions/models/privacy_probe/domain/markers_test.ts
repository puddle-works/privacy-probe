import { assert, assertEquals, assertNotEquals } from "jsr:@std/assert@1.0.19";
import { KINDS, makeMarkers, markersFor, ROUTES } from "./markers.ts";

Deno.test("markers: 16 distinct values, one per kind and route", () => {
  const markers = makeMarkers(() => false);
  assertEquals(markers.length, 16);
  assertEquals(new Set(markers.map((m) => m.value)).size, 16);
  for (const kind of KINDS) {
    for (const route of ROUTES) {
      assertEquals(
        markers.filter((m) => m.kind === kind && m.route === route).length,
        1,
        `${kind} / ${route}`,
      );
    }
  }
});

Deno.test("markers: each kind has its shape and none holds another", () => {
  const markers = makeMarkers(() => false);
  for (const m of markers) {
    if (m.kind === "person name") assert(/^[A-Z][a-z]+ [A-Z][a-z]+$/.test(m.value));
    if (m.kind === "email address") assert(/^[a-z]+@example\.test$/.test(m.value));
    if (m.kind === "home-folder path") assert(/^\/home\/[a-z]+$/.test(m.value));
    if (m.kind === "account name") assert(/^[a-z]+$/.test(m.value));
    for (const other of markers) {
      if (other === m) continue;
      assert(!m.value.toLowerCase().includes(other.value.toLowerCase()));
    }
  }
});

Deno.test("markers: a value found in the candidate's files is made again", () => {
  let first = "";
  let asked = 0;
  const markers = makeMarkers((value) => {
    asked++;
    if (!first) {
      first = value;
      return true;
    }
    return false;
  });
  assertEquals(markers.length, 16);
  assert(asked >= 17);
  assert(!markers.some((m) => m.value === first));
});

Deno.test("markers: markersFor gives one route's four values by kind", () => {
  const markers = makeMarkers(() => false);
  const arg = markersFor(markers, "argument");
  const env = markersFor(markers, "environment variable");
  assertEquals(Object.keys(arg).sort(), [...KINDS].sort());
  assertNotEquals(arg["email address"], env["email address"]);
});
