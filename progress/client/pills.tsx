import type { PluginButtonContentProps, PluginButtonIconProps, PluginButtonRegistration, PluginClientContext } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import React, { useEffect, useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { isBotDirectory } from "../shared/bot-scope";
import { type AttentionResult, getAttention } from "../shared/rpc";
import { isIdle, type Pill, pillFor } from "./pill-state";
import { observeDirectory, type PaseoAgentUpdate, type PaseoWorkspaceUpdate } from "./directory";
import { onPanelOpened } from "./panel-opened";
import { IconSwap } from "./motion";
import { Spinner } from "./spinner";
import { messagesFor, resolveLocale } from "./i18n";
import { ProgressLanguageProvider, useProgressLanguage } from "./language";
import { AttentionPopover } from "./pill-popover";
import { selectSession } from "./selected-session";

export const PILL_POLL_MS = 5_000;
// A worktree with nothing going on (no file, or a closed run with nothing
// waiting) is checked on every 6th poll, 30 seconds. Its agents' updates
// still trigger a check, at most once a poll interval.
export const IDLE_POLL_EVERY = 6;

export function progressPanel(): { id: "progress"; location: "explorer" } {
  return { id: "progress", location: "explorer" };
}

type Workspace = { id: string; workspaceDirectory?: string; projectRootPath: string; status?: string };

function directoryOf(workspace: Workspace): string {
  return workspace.workspaceDirectory ?? workspace.projectRootPath;
}

// The report key: the workspace id, or `<workspaceId>:<agentId>` for a chat in
// a bot's shared workspace.
function reportKey(workspaceId: string, agentId: string | undefined): string {
  return agentId ? `${workspaceId}:${agentId}` : workspaceId;
}

// A pill above the message box for every agent whose workspace has something
// to show; pill-state.ts decides what. Questions or something stuck open a
// popover with the questions, their Copy buttons and a way into the panel.
// The other pills open the panel. Paseo can't open a panel without switching
// to its workspace, so the first-run pill is a nudge in that workspace rather
// than opening the panel on its own.
export function contributePills(client: PluginClientContext) {
  const workspaces = new Map<string, string>();
  // The last report per workspace; in a bot's shared workspace one per chat.
  // A key is the workspace id, or `<workspaceId>:<agentId>` for a bot chat.
  const reports = new Map<string, AttentionResult>();
  const running = new Set<string>();
  let locale = resolveLocale("system");
  const phone = Platform.OS !== "web";
  const botOf = (workspaceId: string) => isBotDirectory(workspaces.get(workspaceId));
  // The chat a pill belongs to: its agent in a bot's shared workspace, none elsewhere.
  const scopeOf = (workspaceId: string, agentId: string | undefined) => (botOf(workspaceId) && agentId ? agentId : undefined);
  const agentRunning = (agentId: string | undefined) => Boolean(agentId && agents.find((agent) => agent.id === agentId)?.status === "running");
  const pillOf = (workspaceId: string, agentId?: string) =>
    pillFor(
      reports.get(reportKey(workspaceId, scopeOf(workspaceId, agentId))),
      { phone, running: botOf(workspaceId) ? agentRunning(agentId) : running.has(workspaceId) },
      messagesFor(locale),
    );
  // Bumped on each report so a poll that was already in flight can't bring the pill back.
  let openedReports = 0;
  const listeners = new Set<() => void>();
  const pills = new Map<string, { workspaceId: string; label: string; title: string; mode: Pill["mode"]; pill: PluginButtonRegistration }>();
  const pending = new Set<string>();
  // Polls left before an idle workspace is checked again, and when each was last checked.
  const idleWait = new Map<string, number>();
  const checkedAt = new Map<string, number>();
  let agents: Array<{ id: string; workspaceId?: string | null; status?: string }> = [];
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  // The rule doesn't count <LocalizedPillIcon />, which closes over this scope, as a use of it.
  // oxlint-disable-next-line unicorn/consistent-function-scoping
  function PillIcon(props: PluginButtonIconProps) {
    return (
      <ProgressLanguageProvider>
        <LocalizedPillIcon {...props} />
      </ProgressLanguageProvider>
    );
  }

  function LocalizedPillIcon(props: PluginButtonIconProps) {
    const language = useProgressLanguage();
    useEffect(() => {
      if (stopped || locale === language.locale) return;
      locale = language.locale;
      publish();
    }, [language.locale]);
    const icon = useSyncExternalStore(
      (listener) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      () => pillOf(props.workspaceId, props.context === "agent" ? props.agentId : undefined)?.icon ?? "checklist",
    );
    return (
      <IconSwap swapKey={icon} size={props.size}>
        {icon === "stuck" ? (
          <Icon name="OctagonAlert" size={props.size} color={props.theme.colors.statusDanger} />
        ) : icon === "questions" ? (
          <Icon name="MessageCircleQuestion" size={props.size} color={props.color} />
        ) : icon === "working" ? (
          <Spinner color={props.color} size={props.size} />
        ) : (
          <Icon name="ListChecks" size={props.size} color={props.color} />
        )}
      </IconSwap>
    );
  }

  const panel = progressPanel();
  const openPanel = (workspaceId: string) => {
    client.openPanel(panel.id, { workspaceId, location: panel.location });
  };

  // Opening from a bot chat's pill shows that chat in the panel.
  const openFrom = (workspaceId: string, agentId: string | undefined) => {
    if (agentId) selectSession(workspaceId, agentId);
    openPanel(workspaceId);
  };

  const buttonFor = (workspaceId: string, agentId: string | undefined, mode: Pill["mode"], label: string) =>
    mode === "attention"
      ? { title: messagesFor(locale).needsYou, icon: PillIcon, label, behavior: { kind: "popover" as const, Content: PillContent } }
      : {
          title: messagesFor(locale).openProgress,
          icon: PillIcon,
          label,
          behavior: { kind: "action" as const, onPress: () => openFrom(workspaceId, agentId) },
        };

  function PillContent(props: PluginButtonContentProps) {
    return (
      <ProgressLanguageProvider>
        <AttentionPopover
          {...props}
          openPanel={() => openFrom(props.workspaceId, scopeOf(props.workspaceId, props.context === "agent" ? props.agentId : undefined))}
        />
      </ProgressLanguageProvider>
    );
  }

  const publish = () => {
    if (stopped) return;
    const seen = new Set<string>();
    for (const agent of agents) {
      const workspaceId = agent.workspaceId;
      if (!workspaceId) continue;
      const agentId = botOf(workspaceId) ? agent.id : undefined;
      const wanted = pillOf(workspaceId, agentId);
      if (!wanted) continue;
      const { mode, label } = wanted;
      const title = mode === "attention" ? messagesFor(locale).needsYou : messagesFor(locale).openProgress;
      seen.add(agent.id);
      const existing = pills.get(agent.id);
      if (existing && existing.workspaceId !== workspaceId) {
        existing.pill.remove();
        pills.delete(agent.id);
      }
      const entry = pills.get(agent.id);
      if (!entry) {
        const pill = client.addComposerPill({
          id: "progress-attention",
          workspaceId,
          agentId: agent.id,
          button: buttonFor(workspaceId, agentId, mode, label),
        });
        pills.set(agent.id, { workspaceId, title, label, mode, pill });
      } else if (entry.mode !== mode) {
        entry.pill.update(buttonFor(workspaceId, agentId, mode, label));
        Object.assign(entry, { mode, label, title });
      } else if (entry.label !== label || entry.title !== title) {
        entry.pill.update({ label, title });
        Object.assign(entry, { label, title });
      }
    }
    for (const [agentId, entry] of pills) {
      if (!seen.has(agentId)) {
        entry.pill.remove();
        pills.delete(agentId);
      }
    }
  };

  const redrawIcons = () => {
    for (const listener of listeners) listener();
  };
  const setReport = (key: string, next: AttentionResult | undefined) => {
    if (next) reports.set(key, next);
    else reports.delete(key);
    redrawIcons();
  };
  const setRunning = (workspace: Workspace) => {
    const isRunning = workspace.status === "running";
    if (running.has(workspace.id) === isRunning) return;
    if (isRunning) running.add(workspace.id);
    else running.delete(workspace.id);
    redrawIcons();
  };

  // Only workspaces with an agent can show a pill, so only those are read.
  const refresh = async (workspaceId: string, agentId?: string) => {
    const directory = workspaces.get(workspaceId);
    const scoped = scopeOf(workspaceId, agentId);
    const key = reportKey(workspaceId, scoped);
    if (stopped || !directory || pending.has(key)) return;
    pending.add(key);
    checkedAt.set(key, Date.now());
    const reportsBefore = openedReports;
    try {
      const result = await client.rpc(getAttention, { workspaceId, workspaceDirectory: directory, ...(scoped ? { agentId: scoped } : {}) });
      if (stopped || workspaces.get(workspaceId) !== directory) return;
      // The panel was opened while this poll was in flight: its answer is already out of date.
      setReport(key, openedReports === reportsBefore ? result : { ...result, panelOpened: true });
      if (isIdle(result)) idleWait.set(key, IDLE_POLL_EVERY - 1);
      else idleWait.delete(key);
      publish();
    } catch {
      /* Try again on the next poll. */
    } finally {
      pending.delete(key);
    }
  };
  // Every chat in a bot's shared workspace polls on its own; another
  // workspace polls once.
  const targets = () => {
    const found = new Map<string, { workspaceId: string; agentId?: string }>();
    for (const agent of agents) {
      const workspaceId = agent.workspaceId;
      if (!workspaceId || !workspaces.has(workspaceId)) continue;
      const agentId = botOf(workspaceId) ? agent.id : undefined;
      found.set(reportKey(workspaceId, agentId), { workspaceId, agentId });
    }
    return found;
  };
  const refreshWorkspace = (workspaceId: string) => {
    for (const agent of agents) {
      if (agent.workspaceId !== workspaceId) continue;
      void refresh(workspaceId, botOf(workspaceId) ? agent.id : undefined);
    }
  };
  const due = (key: string) => {
    const wait = idleWait.get(key);
    if (!wait) return true;
    idleWait.set(key, wait - 1);
    return false;
  };
  // An agent update can mean a new run; check soon, but not on every update.
  const nudge = (workspaceId: string, agentId: string | undefined) => {
    const key = reportKey(workspaceId, scopeOf(workspaceId, agentId));
    if (Date.now() - (checkedAt.get(key) ?? 0) >= PILL_POLL_MS) void refresh(workspaceId, agentId);
  };
  // The next poll doesn't wait on this one: a slow worktree can't hold up every pill.
  // `pending` already stops a second check of the same worktree overlapping.
  const sync = () => {
    for (const [key, target] of targets()) if (due(key)) void refresh(target.workspaceId, target.agentId);
    if (!stopped) timer = setTimeout(sync, PILL_POLL_MS);
  };
  const clearKey = (key: string) => {
    reports.delete(key);
    idleWait.delete(key);
    checkedAt.delete(key);
  };
  const clearReports = (workspaceId: string) => {
    for (const key of [...reports.keys(), ...idleWait.keys(), ...checkedAt.keys()]) {
      if (key !== workspaceId && !key.startsWith(`${workspaceId}:`)) continue;
      clearKey(key);
    }
  };
  const forget = (workspaceId: string) => {
    workspaces.delete(workspaceId);
    clearReports(workspaceId);
    running.delete(workspaceId);
    redrawIcons();
  };

  const stopWorkspaces = observeDirectory({
    list: (options) => client.paseo.workspaces.list(options),
    select: (message) => (message.type === "workspace_update" ? message.payload : undefined),
    snapshot: (entries) => {
      const next = new Map((entries as Workspace[]).map((workspace) => [workspace.id, directoryOf(workspace)]));
      for (const id of Array.from(workspaces.keys())) if (!next.has(id)) forget(id);
      for (const workspace of entries as Workspace[]) setRunning(workspace);
      const hasAgent = new Set(agents.map((agent) => agent.workspaceId));
      for (const [id, directory] of next) {
        if (workspaces.get(id) !== directory) {
          clearReports(id);
          workspaces.set(id, directory);
          if (hasAgent.has(id)) refreshWorkspace(id);
        }
      }
      publish();
    },
    update: (update: PaseoWorkspaceUpdate) => {
      if (update.kind === "remove") forget(update.id);
      else {
        setRunning(update.workspace as Workspace);
        const directory = directoryOf(update.workspace as Workspace);
        if (workspaces.get(update.workspace.id) !== directory) {
          clearReports(update.workspace.id);
          workspaces.set(update.workspace.id, directory);
          if (agents.some((agent) => agent.workspaceId === update.workspace.id)) refreshWorkspace(update.workspace.id);
        }
      }
      publish();
    },
  });
  const stopAgents = observeDirectory({
    list: (options) => client.paseo.agents.list({ ...options, filter: { includeArchived: false } }),
    select: (message) => (message.type === "agent_update" ? message.payload : undefined),
    snapshot: (entries) => {
      agents = entries.map(({ agent }) => agent);
      // Drop reports for chats that left the directory, so they don't pile up.
      const live = targets();
      for (const key of new Set([...reports.keys(), ...idleWait.keys(), ...checkedAt.keys()])) if (!live.has(key)) clearKey(key);
      for (const [key, target] of live) if (!reports.has(key)) void refresh(target.workspaceId, target.agentId);
      publish();
    },
    update: (update: PaseoAgentUpdate) => {
      const id = update.kind === "remove" ? update.agentId : update.agent.id;
      const removed = agents.find((agent) => agent.id === id);
      agents = agents.filter((agent) => agent.id !== id);
      if (update.kind !== "remove") {
        agents.push(update.agent);
        if (update.agent.workspaceId && workspaces.has(update.agent.workspaceId)) {
          nudge(update.agent.workspaceId, botOf(update.agent.workspaceId) ? update.agent.id : undefined);
        }
      } else if (removed?.workspaceId) {
        const workspaceId = removed.workspaceId;
        // A bot chat's report is its own; a plain workspace's is shared by its
        // agents, so it goes only when the last one does.
        if (botOf(workspaceId)) clearKey(reportKey(workspaceId, id));
        else if (!agents.some((agent) => agent.workspaceId === workspaceId)) clearReports(workspaceId);
        redrawIcons();
      }
      publish();
    },
  });
  const stopOpened = onPanelOpened((workspaceId, agentId) => {
    openedReports++;
    const key = reportKey(workspaceId, scopeOf(workspaceId, agentId));
    const report = reports.get(key);
    if (report) setReport(key, { ...report, panelOpened: true });
    publish();
  });
  timer = setTimeout(sync, PILL_POLL_MS);

  return () => {
    stopped = true;
    stopWorkspaces();
    stopAgents();
    stopOpened();
    if (timer) clearTimeout(timer);
    for (const { pill } of pills.values()) pill.remove();
    pills.clear();
    listeners.clear();
  };
}
