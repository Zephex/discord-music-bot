import http from "node:http";
import { commandsByName } from "./commands.js";
import { playQuery } from "./music.js";

const PORT = Number(process.env.BOT_ADMIN_PORT || 3131);
const TOKEN = process.env.ADMIN_API_TOKEN;

function send(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return {};
  }
}

function describePlayer(client, player) {
  const guild = client.guilds.cache.get(player.guildId);
  const voiceChannels = guild
    ? guild.channels.cache
        .filter((channel) => channel.isVoiceBased())
        .map((channel) => ({ id: channel.id, name: channel.name }))
        .slice(0, 50)
    : [];
  const current = player.queue.current;
  const info = current?.info;

  return {
    guildId: player.guildId,
    guildName: guild?.name || player.guildId,
    voiceChannelId: player.voiceChannelId,
    voiceChannelName: voiceChannels.find((channel) => channel.id === player.voiceChannelId)?.name || null,
    voiceChannels,
    connected: player.connected,
    track: info
      ? { title: info.title, author: info.author, uri: info.uri, length: info.length, isStream: info.isStream }
      : null,
    position: player.position,
    paused: player.paused,
    volume: player.volume,
    repeatMode: player.repeatMode,
    queueLength: player.queue.tracks.length,
    queue: player.queue.tracks.slice(0, 10).map((track) => ({
      title: track.info?.title,
      author: track.info?.author,
      uri: track.info?.uri,
    })),
  };
}

async function handleControl(client, body) {
  const { guildId, action, value, voiceChannelId, userId } = body;
  if (!guildId || !action) throw new Error("guildId and action are required");

  const player = client.lavalink.getPlayer(guildId);

  if (action === "play") {
    const channelId = voiceChannelId || player?.voiceChannelId;
    if (!channelId) throw new Error("No voice channel selected");
    const ctx = {
      client,
      user: { id: userId || "web-admin" },
      member: { voice: { channel: { id: channelId } } },
      guildId,
      channelId: player?.textChannelId || "",
      input: { query: String(value || "") },
    };
    return playQuery(ctx);
  }

  const command = commandsByName.get(action);
  if (!command) throw new Error(`Unknown action: ${action}`);

  const inputs = {
    volume: { level: Number(value) },
    seek: { seconds: Number(value) },
    loop: { mode: String(value || "").toLowerCase() },
  };

  const ctx = {
    client,
    user: { id: userId || "web-admin" },
    member: player ? { voice: { channel: { id: player.voiceChannelId } } } : null,
    guildId,
    channelId: player?.textChannelId || "",
    input: inputs[action] || {},
  };

  return command.run(ctx);
}

export function startAdminApi(client) {
  if (!TOKEN) {
    console.warn("[admin-api] ADMIN_API_TOKEN is not set; local control API disabled.");
    return;
  }

  const server = http.createServer(async (req, res) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) {
      return send(res, 401, { error: "Unauthorized" });
    }

    const url = new URL(req.url || "/", "http://localhost");

    try {
      if (req.method === "GET" && url.pathname === "/status") {
        return send(res, 200, {
          uptime: process.uptime(),
          ping: client.ws.ping,
          lavalinkReady: client.lavalink.useable,
          activity: client.user?.presence?.activities?.[0]
            ? {
                name: client.user.presence.activities[0].name,
                type: client.user.presence.activities[0].type,
                url: client.user.presence.activities[0].url,
                state: client.user.presence.activities[0].state,
              }
            : null,
          players: [...client.lavalink.players.values()].map((player) => describePlayer(client, player)),
        });
      }

      if (req.method === "POST" && url.pathname === "/control") {
        const body = await readBody(req);
        await handleControl(client, body);
        return send(res, 200, { ok: true });
      }

      return send(res, 404, { error: "Not found" });
    } catch (error) {
      return send(res, 400, { error: error.message || "Request failed" });
    }
  });

  server.listen(PORT, "127.0.0.1", () => {
    console.log(`[admin-api] Local control API listening on 127.0.0.1:${PORT}`);
  });
}
