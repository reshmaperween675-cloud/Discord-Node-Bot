import test from "node:test";
import assert from "node:assert/strict";

import {
  buildVerificationDetailsUrl,
  buildVerificationLogEmbed,
  parseVerificationDevCommand,
} from "../verification/devLogs.js";

test("verification dev-log commands parse the server ID and channel mention", () => {
  assert.deepEqual(parseVerificationDevCommand("?sggk 12345678901234567"), {
    name: "sggk",
    argument: "12345678901234567",
  });
  assert.deepEqual(parseVerificationDevCommand("?stp <#12345678901234567>"), {
    name: "stp",
    argument: "<#12345678901234567>",
  });
  assert.equal(parseVerificationDevCommand("?sggkey 12345678901234567"), null);
});

test("verification detail links contain IDs but no bearer token", () => {
  assert.equal(
    buildVerificationDetailsUrl(
      "12345678901234567",
      "23456789012345678",
      "https://example.com/api/dashboard/auth/oauth/callback",
    ),
    "https://example.com/dashboard/verification?userId=12345678901234567&guildId=23456789012345678",
  );
  assert.equal(buildVerificationDetailsUrl("bad", "23456789012345678", "https://example.com/cb"), null);
});

test("verification log embeds contain only display name, username, and user ID", () => {
  const embed = buildVerificationLogEmbed(
    { id: "12345678901234567", username: "member-name" },
    "Member Display",
    "23456789012345678",
  ).toJSON();

  assert.deepEqual(embed.fields?.map((field) => field.name), [
    "Display name",
    "Username",
    "User ID",
  ]);
  assert.deepEqual(embed.fields?.map((field) => field.value), [
    "Member Display",
    "member-name",
    "12345678901234567",
  ]);
  assert.equal(JSON.stringify(embed).toLowerCase().includes("ipaddress"), false);
  assert.equal(JSON.stringify(embed).toLowerCase().includes("country"), false);
  assert.equal(JSON.stringify(embed).toLowerCase().includes("state"), false);
});
