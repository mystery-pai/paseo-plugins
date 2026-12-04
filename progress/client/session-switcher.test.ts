import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { clientHarness } from "../../test-support/client-harness.mjs";

const directory = fileURLToPath(new URL("..", import.meta.url));

type Element = { type: unknown; props: Record<string, any> };

test("each session is a chip; pressing one selects it for the panel", () => {
  const h = clientHarness(directory, {
    react: { ...React },
    "react-native": { Platform: { OS: "web" }, ScrollView: "ScrollView", View: "View", Text: "Text" },
    "@getpaseo/plugin/client": {
      openExternalUrl: async () => {},
      useAgent: (id: string) => (id === "a1" ? "Chat A" : null),
    },
    "@getpaseo/plugin/client/ui": { Icon: () => null },
  });
  const { SessionSwitcher } = h.load("client/session-switcher.tsx");
  const { getSelectedSession } = h.load("client/selected-session.ts");
  const sessions = [
    { agentId: "a1", title: "Fallback A", updatedAt: "2026-11-30T11:00:00Z", finished: false, openQuestions: 1, stuck: 0, done: 0, total: 0 },
    { agentId: "a2", title: "Run B", updatedAt: "2026-11-30T10:00:00Z", finished: true, openQuestions: 0, stuck: 0, done: 2, total: 2 },
  ];
  const tree = SessionSwitcher({
    colors: {
      accent: "#00f",
      border: "#ccc",
      surface0: "#fff",
      surface1: "#f5f5f5",
      surface2: "#eee",
      foreground: "#000",
      foregroundMuted: "#666",
      statusSuccess: "#0a0",
    },
    workspaceId: "w1",
    sessions,
    active: "a1",
  });
  // Render the chips only; the pressable inside them needs the host's animation.
  const chips = (tree.props.children as Element[]).map((chip) => (chip.type as (props: unknown) => Element)(chip.props));
  // The agent's own title wins over the stored run title.
  const first = chips.find((chip) => chip.props.accessibilityLabel === "Chat A")!;
  assert.ok(first);
  assert.equal(first.props["aria-selected"], true);
  const second = chips.find((chip) => chip.props.accessibilityLabel === "Run B")!;
  assert.equal(second.props["aria-selected"], false);
  second.props.onPress();
  assert.equal(getSelectedSession("w1"), "a2");
});
