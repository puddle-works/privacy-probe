/**
 * Checks across the repo's workflow files. swamp only loads a workflow whose
 * file is named workflow-*.yaml and that has an id. It skips any other file
 * without a word, so `swamp workflow validate` and `workflow run` would not
 * see it.
 *
 * Run with: make test
 */
import { assert, assertEquals, assertMatch } from "jsr:@std/assert@1";
import { parse } from "jsr:@std/yaml@1";

const dir = new URL("../../workflows/", import.meta.url);
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

Deno.test("every workflow has its own UUID id", async () => {
  const ids: string[] = [];
  for await (const entry of Deno.readDir(dir)) {
    if (!entry.name.endsWith(".yaml")) continue;
    assertMatch(
      entry.name,
      /^workflow-/,
      `${entry.name} is not workflow-*.yaml`,
    );
    const wf = parse(await Deno.readTextFile(new URL(entry.name, dir))) as {
      id?: string;
    };
    assert(wf.id, `${entry.name} has no id`);
    assertMatch(wf.id, uuid, `${entry.name} id is not a UUID`);
    ids.push(wf.id);
  }
  assert(ids.length > 0, "no workflows found");
  assertEquals(new Set(ids).size, ids.length, "two workflows share an id");
});

/**
 * How puddlerouter fills a recipe's answer: with `each`, one line per item
 * and the `empty` text only for an empty list; without `each`, the template
 * from the data's fields alone.
 */
function render(recipe: { template: string; each?: { line: string }; empty?: string }, data: Record<string, unknown>): string {
  const fill = (t: string, d: Record<string, unknown>) => t.replace(/\{(\w+)\}/g, (_, k) => String(d[k] ?? ""));
  if (recipe.each) {
    const items = Array.isArray(data.items) ? data.items as Record<string, unknown>[] : [];
    if (items.length === 0) return recipe.empty ?? "";
    return fill(recipe.template, { ...data, items: items.map((i) => fill(recipe.each!.line, i)).join("\n") });
  }
  return fill(recipe.template, data);
}

Deno.test("each agreed phrase has its own recipe workflow: one model_method step calling latest, no each, the agreed empty answer (P7)", async () => {
  const spec = JSON.parse(await Deno.readTextFile(new URL("../../spec/app-spec.json", import.meta.url)));
  const whenEmpty = JSON.stringify(spec).match(/"whenEmpty":"([^"]*)"/)![1];
  assertEquals(whenEmpty, "No privacy probe has been run yet.");
  const phrases: Record<string, string> = {
    "workflow-privacy-probe-found.yaml": "what did the last privacy probe find",
    "workflow-privacy-probe-missed.yaml": "which methods did the last privacy probe miss",
  };
  const templates: Record<string, string> = {
    "workflow-privacy-probe-found.yaml": "{found}",
    "workflow-privacy-probe-missed.yaml": "{missed}",
  };
  for (const [file, phrase] of Object.entries(phrases)) {
    const wf = parse(await Deno.readTextFile(new URL(file, dir))) as {
      tags: Record<string, string>;
      jobs: Array<{ steps: Array<{ task: { type: string; methodName: string; modelIdOrName: string } }> }>;
    };
    const recipe = JSON.parse(wf.tags.puddlerouterRecipe);
    assertEquals(recipe.template, templates[file]);
    assertEquals(recipe.dataName, "answer");
    assertEquals("each" in recipe, false);
    assertEquals(recipe.empty, whenEmpty);
    // With no each, empty changes nothing the recipe renders.
    for (const answer of [{ found: "Last privacy probe: x.", missed: "Not probed at x: 0 of 1." }, { found: whenEmpty, missed: whenEmpty }]) {
      const { empty: _empty, ...without } = recipe;
      assertEquals(render(recipe, answer), render(without, answer));
      assertEquals(render(recipe, answer), answer[templates[file].slice(1, -1) as "found" | "missed"]);
    }
    assert(new RegExp(recipe.pattern).test(phrase), `${file} does not match its phrase`);
    const other = Object.values(phrases).find((p) => p !== phrase)!;
    assertEquals(new RegExp(recipe.pattern).test(other), false, `${file} matches the other phrase`);
    const steps = wf.jobs.flatMap((j) => j.steps);
    assertEquals(steps.length, 1);
    assertEquals(steps[0].task.type, "model_method");
    assertEquals(steps[0].task.methodName, "latest");
    assertEquals(steps[0].task.modelIdOrName, "privacy-probe-model");
  }
});

Deno.test("the entry workflow runs probe with the run form's inputs", async () => {
  const wf = parse(await Deno.readTextFile(new URL("workflow-privacy-probe.yaml", dir))) as {
    jobs: Array<{ steps: Array<{ task: { methodName: string; inputs: Record<string, string> } }> }>;
  };
  const task = wf.jobs[0].steps[0].task;
  assertEquals(task.methodName, "probe");
  assertEquals(Object.keys(task.inputs).sort(), ["checkout", "commit", "expected", "fixtures", "timeoutSeconds"]);
});
