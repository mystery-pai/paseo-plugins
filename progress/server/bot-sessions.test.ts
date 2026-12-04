// A bot's shared workspace keeps every chat in one progress file; these tests
// hold the reads and writes of two chats apart, and leave ordinary workspaces alone.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { promisify } from "node:util";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { EVENT_VERSION, PROGRESS_FILE_NAME, type ProgressEvent } from "../shared/events.ts";
import { parseWorkspaceId } from "../shared/workspace.ts";
import { AnswerQueue } from "./answers.ts";
import { runCli } from "./cli.ts";
import { handleGetDashboard, handleMarkPanelOpened } from "./dashboard.ts";
import { handlePreviewDeliverable } from "./open.ts";
import { findRoot, panelDashboardAt } from "./paths.ts";
import { compactRepeated, outsideDirectory, readProgress, readSessions } from "./progress-file.ts";

const context = { paseo: {} as PluginHandlerContext["paseo"] };
const WS = parseWorkspaceId("wks_00000000000000aa")!;
const T0 = Date.parse("2026-11-30T10:00:00.000Z");

async function botFolder(t: TestContext) {
  const base = await mkdtemp(join(tmpdir(), "progress-bot-sessions-"));
  const directory = join(base, "plugin-data", "paseo-bots", "shared", "Bots", "bot-abc");
  await mkdir(directory, { recursive: true });
  t.after(() => Promise.all([base, outsideDirectory(directory)].map((path) => rm(path, { recursive: true, force: true }))));
  const file = join(outsideDirectory(directory), PROGRESS_FILE_NAME);
  const run = (agentId: string, ...argv: string[]) => runCli(argv, { cwd: directory, now: () => new Date(T0), out: () => {}, agentId, workspace: WS });
  const dashboard = async (agentId?: string) => {
    const result = await handleGetDashboard({ workspaceId: WS, workspaceDirectory: directory, ...(agentId ? { agentId } : {}) }, context);
    assert.ok("dashboard" in result, "expected a dashboard, not unchanged");
    return result;
  };
  return { directory, file, run, dashboard };
}

test("two chats in one bot folder keep their runs, tickets and sessions apart", async (t) => {
  const f = await botFolder(t);
  assert.equal(await f.run("A", "start", "Run A"), 0);
  assert.equal(await f.run("A", "ticket", "add", "Ticket 01: A", "--estimate", "30"), 0);
  assert.equal(await f.run("B", "start", "Run B"), 0);
  assert.equal(await f.run("B", "ticket", "add", "Ticket 01: B", "--estimate", "45"), 0);
  assert.equal(await f.run("A", "ticket", "update", "T01", "--status", "done"), 0);

  const a = await f.dashboard("A");
  assert.equal(a.configured, true);
  assert.equal(a.sessionScoped, true);
  assert.equal(a.activeAgentId, "A");
  assert.equal(a.dashboard.run?.title, "Run A");
  assert.equal(a.dashboard.tickets[0]?.title, "Ticket 01: A");
  assert.equal(a.dashboard.tickets[0]?.status, "done");

  const b = await f.dashboard("B");
  assert.equal(b.activeAgentId, "B");
  assert.equal(b.dashboard.run?.title, "Run B");
  assert.equal(b.dashboard.tickets[0]?.title, "Ticket 01: B");
  assert.equal(b.dashboard.tickets[0]?.status, "not_started");

  // Asking for a chat before it wrote anything shows an empty panel, never another chat's run.
  const c = await f.dashboard("C");
  assert.equal(c.configured, false);
  assert.equal(c.activeAgentId, "C");
  assert.equal(c.dashboard.run, null);

  // With no chat named, the panel opens on the newest active chat.
  const latest = await f.dashboard();
  assert.equal(latest.activeAgentId, "A");
  assert.deepEqual((latest.sessions ?? []).map((session) => session.agentId).toSorted(), ["A", "B"]);

  const file = await readFile(f.file, "utf8");
  assert.match(file, /"by":"A"/);
  assert.match(file, /"by":"B"/);
});

test("an older file of ws and by lines belongs to its chats without a migration", async (t) => {
  const f = await botFolder(t);
  await mkdir(outsideDirectory(f.directory), { recursive: true });
  const iso = new Date(T0).toISOString();
  const lines: ProgressEvent[] = [
    { v: EVENT_VERSION, ts: iso, ws: WS, by: "A", type: "run.start", title: "Old A" },
    { v: EVENT_VERSION, ts: iso, ws: WS, by: "B", type: "run.start", title: "Old B" },
  ];
  await writeFile(f.file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);

  assert.equal((await f.dashboard("A")).dashboard.run?.title, "Old A");
  assert.equal((await f.dashboard("B")).dashboard.run?.title, "Old B");
  const sessions = await readSessions({ root: f.directory, workspace: WS });
  assert.deepEqual(sessions.map((session) => session.agentId).toSorted(), ["A", "B"]);
  assert.deepEqual(sessions.map((session) => session.title).toSorted(), ["Old A", "Old B"]);
});

test("opening one chat's panel retires only that chat's pill", async (t) => {
  const f = await botFolder(t);
  await f.run("A", "start", "Run A");
  await f.run("B", "start", "Run B");
  assert.equal((await f.dashboard("A")).panelOpened, false);
  await handleMarkPanelOpened({ workspaceId: WS, workspaceDirectory: f.directory, agentId: "A" }, context);
  assert.equal((await f.dashboard("A")).panelOpened, true);
  assert.equal((await f.dashboard("B")).panelOpened, false, "the other chat's pill stays");
});

test("answers for the same Q1 reach only the chat that asked", async (t) => {
  const f = await botFolder(t);
  const home = await mkdtemp(join(tmpdir(), "progress-bot-answers-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const agent = { status: "idle", workspaceId: "w", archivedAt: null, pendingPermissions: [] as unknown[] };
  const sends: Array<{ id: string; text: string }> = [];
  const paseo = {
    agents: {
      ref: (id: string) => ({
        get status() {
          return agent.status;
        },
        get workspaceId() {
          return WS;
        },
        get archivedAt() {
          return agent.archivedAt;
        },
        get pendingPermissions() {
          return agent.pendingPermissions;
        },
        refresh: async () => ({}),
        async send(text: string) {
          sends.push({ id, text });
        },
      }),
    },
  } as never;
  const queue = new AnswerQueue(async () => "now", home);
  queue.capture(paseo);

  await f.run("A", "start", "Run A");
  await f.run("B", "start", "Run B");
  await f.run("A", "question", "ask", "A question", "Which?", "--option", "A=Left | x", "--recommend", "A");
  await f.run("B", "question", "ask", "B question", "Which?", "--option", "A=Left | x", "--recommend", "A");

  const open = async (agentId: string) =>
    (await readProgress(panelDashboardAt({ workspaceId: WS, workspaceDirectory: f.directory, agentId }))).dashboard.questions.open;
  const target = async (agentId: string) => {
    const [question] = await open(agentId);
    assert.equal(question.id, "Q1");
    return { workspaceId: WS, workspaceDirectory: f.directory, questionId: question.id, askedAt: question.askedAt, agentId };
  };
  const a = await target("A");
  const b = await target("B");
  assert.equal(a.askedAt, b.askedAt, "both asked the same minute");

  assert.equal(await queue.send(a, { choice: "A" }), "sent");
  assert.equal(await queue.send(b, { choice: "A" }), "sent");
  assert.deepEqual(sends, [
    { id: "A", text: "Q1 A" },
    { id: "B", text: "Q1 A" },
  ]);

  // Answering A leaves B's Q1 waiting.
  const atA = panelDashboardAt({ workspaceId: WS, workspaceDirectory: f.directory, agentId: "A" });
  const atB = panelDashboardAt({ workspaceId: WS, workspaceDirectory: f.directory, agentId: "B" });
  assert.equal(queue.given(atA, (await open("A"))[0])?.state, "sent");
  assert.equal(queue.given(atB, (await open("B"))[0])?.state, "sent");
  assert.equal((await open("C")).length, 0, "the terminal's own view has no chat's question");
});

test("the same D1 in two chats previews each chat's own file", async (t) => {
  const f = await botFolder(t);
  await writeFile(join(f.directory, "a.txt"), "A's file\n");
  await writeFile(join(f.directory, "b.txt"), "B's file\n");
  await f.run("A", "start", "Run A");
  await f.run("B", "start", "Run B");
  assert.equal(await f.run("A", "deliverable", "add", "A file", "a.txt"), 0);
  assert.equal(await f.run("B", "deliverable", "add", "B file", "b.txt"), 0);

  const preview = (agentId: string) => handlePreviewDeliverable({ workspaceId: WS, workspaceDirectory: f.directory, ref: "D1", agentId }, context);
  const a = await preview("A");
  const b = await preview("B");
  assert.equal(a.kind, "text");
  assert.equal(b.kind, "text");
  assert.match(a.kind === "text" ? a.text : "", /A's file/);
  assert.match(b.kind === "text" ? b.text : "", /B's file/);
});

test("compacting a repeated line never replaces another chat's line", () => {
  const iso = new Date(T0).toISOString();
  const report = (by: string, progress: number): ProgressEvent => ({
    v: EVENT_VERSION,
    ts: iso,
    ws: WS,
    by,
    type: "ticket.update",
    id: "T01",
    progress,
  });
  const start: ProgressEvent = { v: EVENT_VERSION, ts: iso, ws: WS, by: "A", type: "run.start", title: "Run" };
  const a5 = report("A", 5);
  const b7 = report("B", 7);
  const a6 = report("A", 6);
  const text = `${[start, a5, b7].map((event) => JSON.stringify(event)).join("\n")}\n`;

  const compacted = compactRepeated(text, a6, true)!;
  assert.ok(compacted, "chat-scoped, A's report skips B's and replaces A's earlier one");
  const lines = compacted
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(lines.length, 3);
  assert.deepEqual(lines[1], JSON.parse(JSON.stringify(b7)), "the other chat's line stays as it was");
  assert.deepEqual([lines[2].by, lines[2].progress], ["A", 6], "A's report replaces A's earlier one");
  // Not scoped, B's report on the same ticket blocks the move, so nothing is replaced.
  assert.equal(compactRepeated(text, a6), null);
});

test("an ordinary workspace is not session-scoped and lists no sessions", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "progress-bot-plain-"));
  t.after(() => Promise.all([directory, outsideDirectory(directory)].map((path) => rm(path, { recursive: true, force: true }))));
  await promisify(execFile)("git", ["init", "-q"], { cwd: directory });
  await runCli(["start", "Run"], { cwd: directory, now: () => new Date(T0), out: () => {}, agentId: "a1", workspace: WS });
  const result = await handleGetDashboard({ workspaceId: WS, workspaceDirectory: directory, agentId: "a1" }, context);
  assert.ok("dashboard" in result);
  assert.equal(result.sessionScoped, undefined);
  assert.equal(result.activeAgentId, undefined);
  assert.equal(result.dashboard.run?.title, "Run");
  assert.deepEqual(await readSessions({ root: directory, workspace: WS }), []);
});

test("a subagent in a bot folder updates its parent chat's run without creating a second session", async (t) => {
  const f = await botFolder(t);
  assert.equal(await f.run("chat-a", "start", "Run A"), 0);
  assert.equal(await f.run("chat-a", "ticket", "add", "Ticket 01: A", "--estimate", "30"), 0);
  assert.equal(await f.run("chat-b", "start", "Run B"), 0);

  const subUpdate = await runCli(["ticket", "update", "T01", "--status", "working", "--stage", "Build"], {
    cwd: f.directory,
    now: () => new Date(T0 + 60_000),
    out: () => {},
    agentId: "sub-a1",
    parentAgentId: "chat-a",
    workspace: WS,
  });
  assert.equal(subUpdate, 0);

  const subAsk = await runCli(["question", "ask", "Pick format", "JSON or CSV?", "--option", "A=JSON | Structured", "--recommend", "A"], {
    cwd: f.directory,
    now: () => new Date(T0 + 120_000),
    out: () => {},
    agentId: "sub-a1",
    parentAgentId: "chat-a",
    workspace: WS,
  });
  assert.equal(subAsk, 0);

  const a = await f.dashboard("chat-a");
  assert.equal(a.dashboard.tickets[0]?.status, "working");
  assert.equal(a.dashboard.tickets[0]?.stage, "Build");
  assert.equal(a.dashboard.questions.open[0]?.agentId, "sub-a1", "answers still route back to the subagent that asked");
  assert.deepEqual(
    (await readSessions({ root: f.directory, workspace: WS })).map((s) => s.agentId),
    ["chat-a", "chat-b"],
    "subagent does not split into a separate session chip",
  );
  assert.equal((await f.dashboard("chat-b")).dashboard.tickets.length, 0);
});

test("a bot folder stays session-scoped even inside an ancestor git repo or from a subfolder", async (t) => {
  const base = await mkdtemp(join(tmpdir(), "progress-bot-dotfiles-"));
  const botDir = join(base, "plugin-data", "paseo-bots", "shared", "Bots", "bot-dot");
  const subDir = join(botDir, "notes");
  await mkdir(subDir, { recursive: true });
  t.after(() => Promise.all([base, outsideDirectory(botDir)].map((path) => rm(path, { recursive: true, force: true }))));
  // Simulate a dotfiles git repository rooted in ~ above ~/.paseo.
  await promisify(execFile)("git", ["init", "-q"], { cwd: base });

  assert.equal(findRoot(botDir), botDir);
  assert.equal(findRoot(subDir), botDir);

  assert.equal(await runCli(["start", "Run A"], { cwd: botDir, now: () => new Date(T0), out: () => {}, agentId: "A", workspace: WS }), 0);
  assert.equal(await runCli(["start", "Run B"], { cwd: subDir, now: () => new Date(T0 + 1000), out: () => {}, agentId: "B", workspace: WS }), 0);

  const a = await handleGetDashboard({ workspaceId: WS, workspaceDirectory: botDir, agentId: "A" }, context);
  const b = await handleGetDashboard({ workspaceId: WS, workspaceDirectory: subDir, agentId: "B" }, context);
  assert.ok("dashboard" in a && "dashboard" in b);
  assert.equal(a.sessionScoped, true);
  assert.equal(a.dashboard.run?.title, "Run A");
  assert.equal(b.sessionScoped, true);
  assert.equal(b.dashboard.run?.title, "Run B");
});
