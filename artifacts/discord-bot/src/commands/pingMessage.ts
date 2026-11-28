import type { Message } from "discord.js";
import { getPool, isUsingDatabase } from "../persistence.js";

type PingMessageCommand =
  | { action: "set"; content: string }
  | { action: "disable" }
  | { action: "usage" }
  | { action: "too-long" };

const MAX_PING_MESSAGE_LENGTH = 2_000;
const localPingMessages = new Map<string, string>();

function pingMessageKey(userId: string): string {
  return `pingmsg:${userId}`;
}

export function parsePingMessageCommand(content: string): PingMessageCommand | null {
  const match = /^\?pingmsg(?:\s+([\s\S]*))?$/i.exec(content.trim());
  if (!match) return null;

  const value = match[1]?.trim();
  if (!value) return { action: "usage" };
  if (value.toLowerCase() === "disable") return { action: "disable" };
  if (value.length > MAX_PING_MESSAGE_LENGTH) return { action: "too-long" };
  return { action: "set", content: value };
}

export function getExplicitlyPingedUserIds(
  content: string,
  mentionedUserIds: Iterable<string>,
  authorId: string,
): string[] {
  const explicitMentions = new Set(
    [...content.matchAll(/<@!?(\d+)>/g)].map((match) => match[1]),
  );
  return [...new Set(mentionedUserIds)].filter(
    (userId) => userId !== authorId && explicitMentions.has(userId),
  );
}

async function getPingMessages(userIds: string[]): Promise<Map<string, string>> {
  const uniqueIds = [...new Set(userIds)];
  if (!uniqueIds.length) return new Map();

  if (!isUsingDatabase()) {
    return new Map(uniqueIds.flatMap((id) => {
      const value = localPingMessages.get(id);
      return value ? [[id, value] as const] : [];
    }));
  }

  const keys = uniqueIds.map(pingMessageKey);
  const result = await getPool().query<{ key: string; value: unknown }>(
    "SELECT key, value FROM bot_kv WHERE key = ANY($1::text[])",
    [keys],
  );
  const messages = new Map<string, string>();
  for (const row of result.rows) {
    if (typeof row.value !== "string" || !row.value.trim()) continue;
    const userId = row.key.slice("pingmsg:".length);
    messages.set(userId, row.value);
  }
  return messages;
}

async function savePingMessage(userId: string, value: string): Promise<void> {
  if (!isUsingDatabase()) {
    localPingMessages.set(userId, value);
    return;
  }

  await getPool().query(
    `INSERT INTO bot_kv (key, value, updated_at) VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value = $2::jsonb, updated_at = NOW()`,
    [pingMessageKey(userId), JSON.stringify(value)],
  );
}

async function deletePingMessage(userId: string): Promise<void> {
  if (!isUsingDatabase()) {
    localPingMessages.delete(userId);
    return;
  }

  await getPool().query("DELETE FROM bot_kv WHERE key = $1", [pingMessageKey(userId)]);
}

export async function handlePingMessage(message: Message): Promise<boolean> {
  const command = parsePingMessageCommand(message.content);
  if (command) {
    try {
      if (command.action === "usage") {
        await message.reply("Usage: `?pingmsg <message>` or `?pingmsg disable`");
      } else if (command.action === "too-long") {
        await message.reply("🖕🤬 Your ping message must be 2000 characters or fewer.");
      } else if (command.action === "disable") {
        await deletePingMessage(message.author.id);
        await message.reply("✅😘 Your ping message has been disabled.");
      } else {
        await savePingMessage(message.author.id, command.content);
        await message.reply("✅ Your ping message has been set.");
      }
    } catch (err) {
      console.error(`[PINGMSG] Failed to update setting for user ${message.author.id}:`, err);
      await message.reply("❌😔 Couldn't update your ping message. Please try again later.");
    }
    return true;
  }

  const mentionedUserIds = getExplicitlyPingedUserIds(
    message.content,
    message.mentions.users.keys(),
    message.author.id,
  );
  if (!mentionedUserIds.length) return false;
  if (!("send" in message.channel)) return false;

  try {
    const pingMessages = await getPingMessages(mentionedUserIds);
    for (const userId of mentionedUserIds) {
      const content = pingMessages.get(userId);
      if (!content) continue;
      await message.channel.send({ content, allowedMentions: { parse: [] } });
    }
  } catch (err) {
    console.error("[PINGMSG] Failed to load or send a ping message:", err);
  }

  return false;
}
