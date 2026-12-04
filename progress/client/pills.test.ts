import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { clientHarness } from "../../test-support/client-harness.mjs";

const directory = fileURLToPath(new URL("..", import.meta.url));
const BOT = "/Users/me/.paseo/plugin-data/paseo-bots/shared/Bots/bot-1";

test("a bot folder gives every chat its own pill and poll", async (t) => {
  const h = clientHarness(directory, {
    react: { ...React },
    "react-native": { Platform: { OS: "web" } },
    "@getpaseo/plugin/client": { openExternalUrl: async () => {} },
    "@getpaseo/plugin/client/ui": { Icon: () => null },
  });
  const calls: Array<Record<string, unknown>> = [];
  h.client.rpc = async (_contract: unknown, input: Record<string, unknown>) => {
    calls.push(input);
    if (input.agentId === "a1") return { configured: true, questions: 2, stuck: 0, run: "ticketsLeft", panelOpened: true };
    return { configured: true, questions: 0, stuck: 0, run: "ticketsLeft", panelOpened: false };
  };
  const { contributePills } = h.load("client/pills.tsx");
  const { getSelectedSession } = h.load("client/selected-session.ts");
  const stop = contributePills(h.client);
  t.after(stop);

  h.workspaces.bootstrap([{ id: "w1", workspaceDirectory: BOT, projectRootPath: BOT }]);
  h.agents.bootstrap([{ agent: { id: "a1", workspaceId: "w1", status: "running" } }, { agent: { id: "a2", workspaceId: "w1", status: "idle" } }]);
  for (let i = 0; i < 3; i++) await h.flush();

  assert.deepEqual(calls.map((input) => input.agentId).sort(), ["a1", "a2"], "each chat is polled on its own");
  assert.equal(
    calls.every((input) => input.workspaceDirectory === BOT && input.workspaceId === "w1"),
    true,
  );

  const pills = h.registrations.filter((entry) => entry.placement === "composer") as Array<any>;
  assert.equal(pills.length, 2);
  const a1 = pills.find((pill) => pill.agentId === "a1")!;
  const a2 = pills.find((pill) => pill.agentId === "a2")!;
  assert.equal(a1.button.label, "2 questions", "one chat's questions don't show on the other's pill");
  assert.equal(a1.button.behavior.kind, "popover");
  assert.equal(a2.button.label, "Progress");
  assert.equal(a2.button.behavior.kind, "action");

  a2.button.behavior.onPress();
  assert.equal(getSelectedSession("w1"), "a2");
  assert.deepEqual(h.openedPanels, [{ id: "progress", workspaceId: "w1", location: "explorer" }]);
});

test("an ordinary workspace polls once and keeps its workspace pill", async (t) => {
  const h = clientHarness(directory, {
    react: { ...React },
    "react-native": { Platform: { OS: "web" } },
    "@getpaseo/plugin/client": { openExternalUrl: async () => {} },
    "@getpaseo/plugin/client/ui": { Icon: () => null },
  });
  const calls: Array<Record<string, unknown>> = [];
  h.client.rpc = async (_contract: unknown, input: Record<string, unknown>) => {
    calls.push(input);
    return { configured: true, questions: 1, stuck: 0, run: "ticketsLeft", panelOpened: true };
  };
  const { contributePills } = h.load("client/pills.tsx");
  const stop = contributePills(h.client);
  t.after(stop);
  h.workspaces.bootstrap([{ id: "w1", workspaceDirectory: "/Users/me/dev/repo", projectRootPath: "/Users/me/dev/repo" }]);
  h.agents.bootstrap([{ agent: { id: "a1", workspaceId: "w1", status: "running" } }, { agent: { id: "a2", workspaceId: "w1", status: "running" } }]);
  for (let i = 0; i < 3; i++) await h.flush();

  assert.equal(calls.length, 1, "one poll for the workspace, not one per agent");
  assert.equal("agentId" in calls[0], false);
  assert.equal(h.registrations.filter((entry) => entry.placement === "composer").length, 2);
});

test("opening one bot chat's panel retires only that chat's pill", async (t) => {
  const h = clientHarness(directory, {
    react: { ...React },
    "react-native": { Platform: { OS: "web" } },
    "@getpaseo/plugin/client": { openExternalUrl: async () => {} },
    "@getpaseo/plugin/client/ui": { Icon: () => null },
  });
  h.client.rpc = async () => ({ configured: true, questions: 0, stuck: 0, run: "ticketsLeft", panelOpened: false });
  const { contributePills } = h.load("client/pills.tsx");
  const { notePanelOpened } = h.load("client/panel-opened.ts");
  const stop = contributePills(h.client);
  t.after(stop);
  h.workspaces.bootstrap([{ id: "w1", workspaceDirectory: BOT, projectRootPath: BOT }]);
  h.agents.bootstrap([{ agent: { id: "a1", workspaceId: "w1", status: "idle" } }, { agent: { id: "a2", workspaceId: "w1", status: "idle" } }]);
  for (let i = 0; i < 3; i++) await h.flush();
  const pills = h.registrations.filter((entry) => entry.placement === "composer") as Array<any>;
  assert.equal(pills.length, 2);

  notePanelOpened("w1", "a1");
  await h.flush();
  assert.equal(pills.find((pill) => pill.agentId === "a1").removed, true);
  assert.equal(pills.find((pill) => pill.agentId === "a2").removed, false, "the other chat keeps its pill");
});

test("removing one agent of a plain workspace keeps the shared report", async (t) => {
  const h = clientHarness(directory, {
    react: { ...React },
    "react-native": { Platform: { OS: "web" } },
    "@getpaseo/plugin/client": { openExternalUrl: async () => {} },
    "@getpaseo/plugin/client/ui": { Icon: () => null },
  });
  h.client.rpc = async () => ({ configured: true, questions: 0, stuck: 0, run: "ticketsLeft", panelOpened: false });
  const { contributePills } = h.load("client/pills.tsx");
  const stop = contributePills(h.client);
  t.after(stop);
  h.workspaces.bootstrap([{ id: "w1", workspaceDirectory: "/Users/me/dev/repo", projectRootPath: "/Users/me/dev/repo" }]);
  h.agents.bootstrap([{ agent: { id: "a1", workspaceId: "w1", status: "running" } }, { agent: { id: "a2", workspaceId: "w1", status: "running" } }]);
  for (let i = 0; i < 3; i++) await h.flush();
  const pills = h.registrations.filter((entry) => entry.placement === "composer") as Array<any>;
  assert.equal(pills.length, 2);

  h.agents.update({ kind: "remove", agentId: "a1" });
  await h.flush();
  assert.equal(pills.find((pill) => pill.agentId === "a1").removed, true);
  assert.equal(pills.find((pill) => pill.agentId === "a2").removed, false, "the other agent still sees the workspace's 1 question");
});

test("removing one bot chat clears its own report only", async (t) => {
  const h = clientHarness(directory, {
    react: { ...React },
    "react-native": { Platform: { OS: "web" } },
    "@getpaseo/plugin/client": { openExternalUrl: async () => {} },
    "@getpaseo/plugin/client/ui": { Icon: () => null },
  });
  h.client.rpc = async (_contract: unknown, input: Record<string, unknown>) => ({
    configured: true,
    questions: input.agentId === "a1" ? 2 : 1,
    stuck: 0,
    run: "ticketsLeft",
    panelOpened: true,
  });
  const { contributePills } = h.load("client/pills.tsx");
  const stop = contributePills(h.client);
  t.after(stop);
  h.workspaces.bootstrap([{ id: "w1", workspaceDirectory: BOT, projectRootPath: BOT }]);
  h.agents.bootstrap([{ agent: { id: "a1", workspaceId: "w1", status: "running" } }, { agent: { id: "a2", workspaceId: "w1", status: "running" } }]);
  for (let i = 0; i < 3; i++) await h.flush();
  const pills = h.registrations.filter((entry) => entry.placement === "composer") as Array<any>;
  assert.equal(pills.find((pill) => pill.agentId === "a1").button.label, "2 questions");
  assert.equal(pills.find((pill) => pill.agentId === "a2").button.label, "1 question");

  h.agents.update({ kind: "remove", agentId: "a1" });
  await h.flush();
  assert.equal(pills.find((pill) => pill.agentId === "a1").removed, true);
  assert.equal(pills.find((pill) => pill.agentId === "a2").removed, false);
  assert.equal(pills.find((pill) => pill.agentId === "a2").button.label, "1 question");
});
