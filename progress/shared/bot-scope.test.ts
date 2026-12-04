import assert from "node:assert/strict";
import test from "node:test";
import { isBotDirectory } from "./bot-scope.ts";

test("a bot's folder is the one under plugin-data/paseo-bots/shared/Bots", () => {
  assert.equal(isBotDirectory("/Users/me/.paseo/plugin-data/paseo-bots/shared/Bots/bot-123"), true);
  assert.equal(isBotDirectory("/Users/me/.paseo/plugin-data/paseo-bot/shared/Bots/bot-123"), true);
  assert.equal(isBotDirectory("/Users/me/.paseo/plugin-data/paseo-bots/shared/Bots/bot-123/"), true);
  assert.equal(isBotDirectory("C:\\Users\\me\\.paseo\\plugin-data\\paseo-bots\\shared\\Bots\\bot-123"), true);
  assert.equal(isBotDirectory("plugin-data/paseo-bots/shared/Bots/bot-123"), true);
});

test("the Bots folder itself, a folder under a bot, and everything else are not", () => {
  assert.equal(isBotDirectory("/Users/me/.paseo/plugin-data/paseo-bots/shared/Bots"), false);
  assert.equal(isBotDirectory("/Users/me/.paseo/plugin-data/paseo-bots/shared/Bots/"), false);
  assert.equal(isBotDirectory("/Users/me/.paseo/plugin-data/paseo-bots/shared/Bots/bot-123/sub"), false);
  assert.equal(isBotDirectory("/Users/me/dev/my-app"), false);
  assert.equal(isBotDirectory(""), false);
  assert.equal(isBotDirectory(null), false);
  assert.equal(isBotDirectory(undefined), false);
});
