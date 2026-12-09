import {
  ChannelType,
  EmbedBuilder,
  PermissionFlagsBits,
  type Client,
  type Message,
} from "discord.js";
import { getPool } from "../persistence.js";
import { isLowoOwner } from "../utility/lowoOwner.js";

const DEV_LOG_CONFIG_KEY = "verification:dev_log_config";
const SNOWFLAKE_PATTERN = /^\d{17,20}$/;

interface VerificationDevLogConfig {
  guildId: string | null;
  channelId: string | null;
}

type VerificationDevCommand = {
  name: "sggk" | "stp";
  argument: string;
};

interface VerifiedUserLog {
  id: string;
  username: string;
}

export function parseVerificationDevCommand(content: string): VerificationDevCommand | null {
  const match = /^\?(sggk|stp)(?:\s+([\s\S]*))?$/i.exec(content.trim());
  if (!match) return null;
  return {
    name: match[1]!.toLowerCase() as VerificationDevCommand["name"],
    argument: (match[2] ?? "").trim(),
  };
}

export function buildVerificationDetailsUrl(
  userId: string,
  guildId: string,
  callbackUri = process.env.DASHBOARD_OAUTH_REDIRECT_URI ?? process.env.OAUTH_REDIRECT_URI,
): string | null {
  if (!callbackUri || !SNOWFLAKE_PATTERN.test(userId) || !SNOWFLAKE_PATTERN.test(guildId)) {
    return null;
  }
  try {
    const url = new URL("/dashboard/verification", callbackUri);
    url.searchParams.set("userId", userId);
    url.searchParams.set("guildId", guildId);
    return url.toString();
  } catch {
    return null;
  }
}

export function buildVerificationLogEmbed(
  user: VerifiedUserLog,
  displayName: string,
  guildId: string,
): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(0x2f80ed)
    .setTitle("Member Verified")
    .addFields(
      { name: "Display name", value: displayName.trim().slice(0, 1024) || "Unknown" },
      { name: "Username", value: user.username.slice(0, 1024) || "Unknown" },
      { name: "User ID", value: user.id },
    )
    .setTimestamp();
  const detailsUrl = buildVerificationDetailsUrl(user.id, guildId);
  if (detailsUrl) embed.setDescription(`[View private verification details](${detailsUrl})`);
  return embed;
}

async function loadConfig(): Promise<VerificationDevLogConfig> {
  const result = await getPool().query<{ value: unknown }>(
    "SELECT value FROM bot_kv WHERE key = $1",
    [DEV_LOG_CONFIG_KEY],
  );
  const value = result.rows[0]?.value;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { guildId: null, channelId: null };
  }

  const config = value as Record<string, unknown>;
  return {
    guildId: typeof config.guildId === "string" && SNOWFLAKE_PATTERN.test(config.guildId)
      ? config.guildId
      : null,
    channelId: typeof config.channelId === "string" && SNOWFLAKE_PATTERN.test(config.channelId)
      ? config.channelId
      : null,
  };
}

async function saveConfig(config: VerificationDevLogConfig): Promise<void> {
  await getPool().query(
    `INSERT INTO bot_kv (key, value, updated_at) VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value = $2::jsonb, updated_at = NOW()`,
    [DEV_LOG_CONFIG_KEY, JSON.stringify(config)],
  );
}

async function dmOwner(message: Message, content: string): Promise<void> {
  try {
    await message.author.send({ content });
  } catch (error) {
    console.error(`[VERIFY DEV LOG] Could not DM Lowo owner ${message.author.id}:`, error);
  }
}

async function handleSetDevGuild(
  message: Message,
  client: Client,
  guildId: string,
): Promise<void> {
  if (!SNOWFLAKE_PATTERN.test(guildId)) {
    await dmOwner(message, "Usage: `?sggk <server ID>`");
    return;
  }

  const guild = client.guilds.cache.get(guildId);
  if (!guild) {
    await dmOwner(message, "❌ The bot isn't in that server. Add it there first, then try again.");
    return;
  }

  const current = await loadConfig();
  await saveConfig({
    guildId,
    channelId: current.guildId === guildId ? current.channelId : null,
  });
  await dmOwner(
    message,
    `✅ Verification log server set to **${guild.name}**. Run \`?stp #logs\` in that server to choose the log channel.`,
  );
}

async function handleSetLogChannel(
  message: Message,
  client: Client,
  channelMention: string,
): Promise<void> {
  const config = await loadConfig();
  if (!config.guildId) {
    await dmOwner(message, "❌ Set the development server first with `?sggk <server ID>`.");
    return;
  }
  if (message.guildId !== config.guildId) {
    await dmOwner(message, "❌ Run `?stp #logs` inside the configured development server.");
    return;
  }

  const mentionMatch = /^<#(\d{17,20})>$/.exec(channelMention);
  const channel = message.mentions.channels.first();
  if (
    !mentionMatch ||
    message.mentions.channels.size !== 1 ||
    !channel ||
    channel.id !== mentionMatch[1] ||
    (channel.type !== ChannelType.GuildText && channel.type !== ChannelType.GuildAnnouncement)
  ) {
    await dmOwner(message, "Usage: `?stp #logs` (mention a text channel in the configured development server).");
    return;
  }

  const botUser = client.user;
  const permissions = botUser ? channel.permissionsFor(botUser) : null;
  if (
    !permissions?.has(PermissionFlagsBits.ViewChannel) ||
    !permissions.has(PermissionFlagsBits.SendMessages) ||
    !permissions.has(PermissionFlagsBits.EmbedLinks)
  ) {
    await dmOwner(message, "❌ I need **View Channel**, **Send Messages**, and **Embed Links** in that channel.");
    return;
  }

  await saveConfig({ guildId: config.guildId, channelId: channel.id });
  await dmOwner(message, `✅ Verification embeds will be sent to <#${channel.id}>.`);
}

export async function handleVerificationDevLogCommand(
  message: Message,
  client: Client,
): Promise<boolean> {
  const command = parseVerificationDevCommand(message.content);
  if (!command) return false;
  if (!isLowoOwner(message.author.id)) return true;

  if (message.guild) {
    await message.delete().catch((error) =>
      console.error("[VERIFY DEV LOG] Could not delete the owner's setup command:", error),
    );
  }

  try {
    if (command.name === "sggk") {
      await handleSetDevGuild(message, client, command.argument);
    } else {
      await handleSetLogChannel(message, client, command.argument);
    }
  } catch (error) {
    console.error(`[VERIFY DEV LOG] Failed to process ?${command.name}:`, error);
    await dmOwner(message, "❌ Couldn't update verification log settings. Please try again.");
  }
  return true;
}

export async function logVerifiedMember(
  user: VerifiedUserLog,
  displayName: string,
  guildId: string,
): Promise<void> {
  try {
    const config = await loadConfig();
    if (!config.channelId) return;

    const botToken = process.env.DISCORD_BOT_TOKEN ?? process.env.DISCORD_TOKEN;
    if (!botToken) {
      console.error("[VERIFY DEV LOG] Bot token is unavailable; verification log was not sent.");
      return;
    }

    const response = await fetch(`https://discord.com/api/v10/channels/${config.channelId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bot ${botToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        embeds: [buildVerificationLogEmbed(user, displayName, guildId).toJSON()],
        allowed_mentions: { parse: [] },
      }),
    });
    if (!response.ok) {
      console.error(`[VERIFY DEV LOG] Discord rejected the verification log (HTTP ${response.status}).`);
    }
  } catch (error) {
    console.error("[VERIFY DEV LOG] Failed to send verification log:", error);
  }
}
