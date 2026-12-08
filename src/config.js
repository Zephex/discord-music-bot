import "dotenv/config";

const env = process.env;

export const config = {
  token: env.DISCORD_TOKEN?.trim(),
  clientId: env.CLIENT_ID?.trim(),
  guildId: env.GUILD_ID?.trim() || null,
  prefix: env.PREFIX?.trim() || "!",
  defaultSource: env.DEFAULT_SOURCE?.trim() || "ytsearch",
  lavalink: {
    id: env.LAVALINK_NODE_ID?.trim() || "main",
    host: env.LAVALINK_HOST?.trim() || "127.0.0.1",
    port: Number(env.LAVALINK_PORT || 2333),
    password: env.LAVALINK_PASSWORD?.trim() || "youshallnotpass",
  },
};

export function assertConfig() {
  const missing = [];
  if (!config.token || config.token === "your_bot_token_here") missing.push("DISCORD_TOKEN");
  if (!config.clientId || config.clientId === "your_application_id_here") missing.push("CLIENT_ID");
  if (missing.length) {
    throw new Error(
      `Missing required environment variable(s): ${missing.join(", ")}\n` +
        `Copy .env.example to .env and fill in the values.`,
    );
  }
}
