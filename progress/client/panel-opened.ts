// The panel reports here once it has recorded that it was opened, so the
// "Progress" pill goes away at once rather than on the next poll.
// The marker file is the only lasting record.
const listeners = new Set<(workspaceId: string, agentId?: string) => void>();

// `agentId` names the chat in a bot's shared workspace whose panel opened.
export function notePanelOpened(workspaceId: string, agentId?: string) {
  for (const listener of listeners) listener(workspaceId, agentId);
}

export function onPanelOpened(listener: (workspaceId: string, agentId?: string) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
