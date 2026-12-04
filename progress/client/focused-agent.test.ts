import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { clientHarness } from "../../test-support/client-harness.mjs";

const directory = fileURLToPath(new URL("..", import.meta.url));

test("selectFocusedAgentId reads the focused paseo/agent tab and ignores non-agent tabs", () => {
  const h = clientHarness(directory, {
    "@getpaseo/plugin/client": { useWorkspaceLayout: () => null },
  });
  const { selectFocusedAgentId } = h.load("client/focused-agent.ts");

  assert.equal(selectFocusedAgentId({ panes: [], tabs: [], focusedPaneId: null, focusedTabId: null, explorer: { visible: true } }), null);
  assert.equal(
    selectFocusedAgentId({
      panes: [],
      tabs: [
        { id: "t1", paneId: "p1", panelId: "paseo/agent", params: { agentId: "agent-1" }, locations: ["workspace"], title: "Chat 1", modified: false },
        { id: "t2", paneId: "p1", panelId: "paseo/file", params: { path: "a.ts" }, locations: ["workspace"], title: "a.ts", modified: false },
      ],
      focusedPaneId: "p1",
      focusedTabId: "t1",
      explorer: { visible: true },
    }),
    "agent-1",
  );
  assert.equal(
    selectFocusedAgentId({
      panes: [],
      tabs: [
        { id: "t1", paneId: "p1", panelId: "paseo/agent", params: { agentId: "agent-1" }, locations: ["workspace"], title: "Chat 1", modified: false },
        { id: "t2", paneId: "p1", panelId: "paseo/file", params: { path: "a.ts" }, locations: ["workspace"], title: "a.ts", modified: false },
      ],
      focusedPaneId: "p1",
      focusedTabId: "t2",
      explorer: { visible: true },
    }),
    null,
  );
});
