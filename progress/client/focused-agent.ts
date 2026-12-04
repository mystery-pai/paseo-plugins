import { type PluginWorkspaceLayoutState, useWorkspaceLayout } from "@getpaseo/plugin/client";

// The agent chat currently focused in a workspace's main panes, or null when a
// non-agent tab (file, terminal, ...) has focus. Explorer never takes focus, so
// interacting with the Progress panel keeps the focused chat intact.
export function selectFocusedAgentId(state: PluginWorkspaceLayoutState): string | null {
  if (!state.focusedTabId) return null;
  const tab = state.tabs.find((entry) => entry.id === state.focusedTabId);
  if (!tab || tab.panelId !== "paseo/agent") return null;
  return typeof tab.params.agentId === "string" && tab.params.agentId.trim() ? tab.params.agentId : null;
}

export function useFocusedAgentId(workspaceId: string): string | null {
  return useWorkspaceLayout(workspaceId, selectFocusedAgentId);
}
