import test from "node:test";
import assert from "node:assert/strict";

import {
  getExplicitlyPingedUserIds,
  parsePingMessageCommand,
} from "../commands/pingMessage.js";

test("ping message command stores arbitrary text after the command", () => {
  assert.deepEqual(parsePingMessageCommand("?pingmsg Hello there!"), {
    action: "set",
    content: "Hello there!",
  });
});

test("ping message command disables only for the exact disable argument", () => {
  assert.deepEqual(parsePingMessageCommand("?pingmsg disable"), { action: "disable" });
  assert.deepEqual(parsePingMessageCommand("?PINGMSG DISABLE"), { action: "disable" });
  assert.deepEqual(parsePingMessageCommand("?pingmsg disable me"), {
    action: "set",
    content: "disable me",
  });
});

test("ping message command reports usage and rejects messages over Discord's limit", () => {
  assert.deepEqual(parsePingMessageCommand("?pingmsg"), { action: "usage" });
  assert.deepEqual(parsePingMessageCommand(`?pingmsg ${"x".repeat(2_001)}`), {
    action: "too-long",
  });
});

test("unrelated messages are not treated as ping message commands", () => {
  assert.equal(parsePingMessageCommand("?pingmsgmore hello"), null);
});

test("only explicit user mention tokens trigger ping messages, not reply metadata", () => {
  assert.deepEqual(
    getExplicitlyPingedUserIds("Hey <@123> and <@!456>", ["123", "456", "789"], "456"),
    ["123"],
  );
  assert.deepEqual(getExplicitlyPingedUserIds("replying to you", ["123"], "456"), []);
});
