import assert from "node:assert/strict";
import { test } from "node:test";
import { stepSchema } from "../browser/actions.ts";
import { stepText } from "./step-text.ts";

const silent = ["refuse_next", "answer_next", "real_click"];
const kinds = [...stepSchema.shape.do.options.filter((kind) => !silent.includes(kind)), "read", "screenshot", "tour", "evaluate"];

test("every action of a session has a sentence in both languages, with or without a name", () => {
  for (const kind of kinds)
    for (const detail of [undefined, "Send"]) {
      const [english, french] = ["en", "fr"].map((lang) => stepText({ at: 0, do: kind, detail }, lang));
      assert.ok(english && french && english !== french, kind);
      assert.doesNotMatch(english + french, /undefined|“”|«\s*»/);
    }
  assert.equal(stepText({ at: 0, do: "click", detail: "Send" }, "fr"), "Clique sur «\u00a0Send\u00a0»");
});
