import { useSyncExternalStore } from "react";

// The chat the Progress panel shows in a bot's shared workspace. Opening the
// panel from a chat's pill selects it; the panel's own switcher changes it.
const selected = new Map<string, string>();
const listeners = new Set<() => void>();

export function selectSession(workspaceId: string, agentId: string): void {
  if (selected.get(workspaceId) === agentId) return;
  selected.set(workspaceId, agentId);
  for (const listener of listeners) listener();
}

export function clearSelectedSession(workspaceId: string): void {
  if (!selected.delete(workspaceId)) return;
  for (const listener of listeners) listener();
}

export function getSelectedSession(workspaceId: string): string | null {
  return selected.get(workspaceId) ?? null;
}

export function useSelectedSession(workspaceId: string): string | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => getSelectedSession(workspaceId),
    () => getSelectedSession(workspaceId),
  );
}
