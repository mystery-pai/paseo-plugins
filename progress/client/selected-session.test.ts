import assert from "node:assert/strict";
import test from "node:test";
import { getSelectedSession, selectSession } from "./selected-session.ts";

test("a workspace remembers the chat selected for its panel", () => {
  assert.equal(getSelectedSession("w1"), null);
  selectSession("w1", "a1");
  assert.equal(getSelectedSession("w1"), "a1");
  selectSession("w1", "a2");
  assert.equal(getSelectedSession("w1"), "a2");
  assert.equal(getSelectedSession("w2"), null, "another workspace keeps its own choice");
});
