// paseo-bots gives every bot one shared Paseo workspace, so all of that bot's
// chats share a workspaceId. Their working directories are the bot's own
// folder, which is what lets the Progress plugin tell them apart.
const BOT_DIRECTORY = /(?:^|\/)plugin-data\/paseo-bots?\/shared\/Bots\/[^/]+$/;

// True for `<paseo-home>/plugin-data/paseo-bots/shared/Bots/<bot-id>`, including
// the older `paseo-bot` spelling. The `Bots` folder itself is not a bot's.
export function isBotDirectory(directory: string | null | undefined): boolean {
  if (!directory) return false;
  const normalized = directory.replace(/\\/g, "/").replace(/\/+$/, "");
  return BOT_DIRECTORY.test(normalized);
}
