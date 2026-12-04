import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { createHash } from "node:crypto";
import { isBotDirectory } from "../shared/bot-scope.ts";
import { hasTicketsAndAllSettled, type Dashboard } from "../shared/dashboard.ts";
import { parseWorkspaceId } from "../shared/workspace.ts";
import type { AttentionResult, DashboardResult, RunState } from "../shared/rpc.ts";
import { type AnswerQueue, withAnswers } from "./answers.ts";
import { markPanelOpened, readProgress, readSessions } from "./progress-file.ts";
import { findRoot, panelDashboardAt } from "./paths.ts";
import { historyFolder, inGitRepo, listFolders, setHistoryFolder } from "./store.ts";

const versions = new WeakMap<Dashboard, { key: string; version: string }>();

export async function handleMarkPanelOpened(input: { workspaceId: string; workspaceDirectory: string; agentId?: string }, _context: PluginHandlerContext) {
  await markPanelOpened(panelDashboardAt(input));
  return {};
}

// The panel polls with the version it already has; when nothing it shows has
// changed, the reply is just "unchanged" instead of the whole dashboard again.
export async function handleGetDashboard(
  input: { workspaceId: string; workspaceDirectory: string; since?: string; agentId?: string },
  context: PluginHandlerContext,
  answers?: AnswerQueue,
): Promise<DashboardResult | { unchanged: true; version: string }> {
  answers?.capture(context.paseo);
  const root = findRoot(input.workspaceDirectory);
  // A bot's shared workspace keeps every chat in one file, so the panel reads
  // one chat at a time; every other workspace keeps reading the whole file.
  const sessionScoped = isBotDirectory(root);
  const now = new Date();
  const workspace = parseWorkspaceId(input.workspaceId);
  const sessions = sessionScoped ? await readSessions({ root, workspace }, now) : undefined;
  // A caller that names a chat gets that chat even before it has written
  // anything, so the panel never falls back to another chat's run.
  const activeAgentId = sessionScoped ? input.agentId?.trim() || sessions?.[0]?.agentId || null : null;
  const at = { root, workspace, session: activeAgentId };
  const { file, ...result } = await readProgress(at, now);
  const savedTo = await historyFolder(at.root);
  const inRepo = await inGitRepo(at.root);
  const answered = withAnswers(result.dashboard, at, answers);
  // Other workspaces keep the version they had: their cache key stays the same.
  const key = sessionScoped
    ? JSON.stringify([result.panelOpened, file, savedTo, inRepo, answered.key, true, activeAgentId, sessions])
    : JSON.stringify([result.panelOpened, file, savedTo, inRepo, answered.key]);
  let cached = versions.get(result.dashboard);
  if (!cached || cached.key !== key) {
    cached = {
      key,
      version: createHash("sha1")
        .update(JSON.stringify(result) + key)
        .digest("base64url"),
    };
    versions.set(result.dashboard, cached);
  }
  const { version } = cached;
  if (input.since === version) return { unchanged: true, version };
  const answer = { ...result, dashboard: answered.dashboard, file, savedTo, inRepo, root: at.root, version };
  return sessionScoped ? { ...answer, sessionScoped: true, activeAgentId, sessions } : answer;
}

// Just what a message-box pill needs, so polling every workspace stays small.
export async function handleGetAttention(
  input: { workspaceId: string; workspaceDirectory: string; agentId?: string },
  _context: PluginHandlerContext,
): Promise<AttentionResult> {
  const { configured, dashboard, panelOpened } = await readProgress(panelDashboardAt(input));
  return {
    configured,
    questions: dashboard.questions.open.length,
    stuck: dashboard.stuck.length,
    run: runState(dashboard),
    panelOpened,
  };
}

function runState(dashboard: Dashboard): RunState {
  if (!dashboard.run || dashboard.run.finished) return "closed";
  return hasTicketsAndAllSettled(dashboard.tickets) ? "ticketsSettled" : "ticketsLeft";
}

export async function handleListFolders(input: { workspaceId: string; workspaceDirectory: string; folder: string }, _context: PluginHandlerContext) {
  return listFolders(findRoot(input.workspaceDirectory), input.folder);
}

// Runs only when the user picks a folder, or stops saving, in the panel.
export async function handleSetHistoryFolder(
  input: { workspaceId: string; workspaceDirectory: string; folder: string | null },
  _context: PluginHandlerContext,
) {
  return { savedTo: await setHistoryFolder(findRoot(input.workspaceDirectory), input.folder) };
}
