import { LavalinkManager } from "lavalink-client";
import { config } from "./config.js";
import { errorPayload, infoPayload, nowPlayingPayload, payload, embed, COLORS } from "./embeds.js";
import { syncActivity } from "./activity.js";

export function createLavalinkManager(client) {
  return new LavalinkManager({
    nodes: [
      {
        id: config.lavalink.id,
        host: config.lavalink.host,
        port: config.lavalink.port,
        authorization: config.lavalink.password,
        secure: false,
        retryAmount: 5,
        retryDelay: 5000,
      },
    ],
    sendToShard: (guildId, data) => client.guilds.cache.get(guildId)?.shard?.send(data),
    client: {
      id: config.clientId,
      username: "Bob Father Bot",
    },
    autoSkip: true,
    playerOptions: {
      defaultSearchPlatform: config.defaultSource,
      onDisconnect: { autoReconnect: true, destroyPlayer: false },
      onEmptyQueue: { destroyAfterMs: 60_000 },
    },
    queueOptions: {
      maxPreviousTracks: 25,
    },
  });
}

/**
 * Some SoundCloud tracks are region-blocked, DRM-protected or preview-only,
 * so no bot can stream the audio. Fall back to the same recording on YouTube.
 */
export async function soundCloudFallback(client, player, track) {
  const uri = track?.info?.uri;
  if (!uri || !/soundcloud\.com/i.test(uri) || player.getData("soundcloudFallback")) return false;

  player.setData("soundcloudFallback", true);
  try {
    const response = await fetch(
      `https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(uri)}`,
      { signal: AbortSignal.timeout(8000) },
    );
    if (!response.ok) return false;
    const metadata = await response.json();
    if (!metadata.title) return false;

    const result = await player.search({ query: metadata.title, source: "ytsearch" }, track?.requester || client.user);
    const youtubeTrack = result.tracks?.[0];
    if (!youtubeTrack) return false;

    await player.play({ clientTrack: youtubeTrack });
    await syncActivity(client, player);
    await sendToChannel(
      client,
      player.textChannelId,
      infoPayload("SoundCloud fallback", `That SoundCloud track can't be streamed here, so I'm playing the YouTube version: **${youtubeTrack.info.title}**.`),
    );
    return true;
  } catch (error) {
    console.error(`[Lavalink] SoundCloud fallback failed: ${error.message}`);
    return false;
  }
}

async function sendToChannel(client, channelId, message) {
  if (!channelId) return;
  const channel = client.channels.cache.get(channelId) || (await client.channels.fetch(channelId).catch(() => null));
  if (channel?.isTextBased() && channel.send) {
    await channel.send(message).catch(() => {});
  }
}

export function registerLavalinkEvents(client) {
  const manager = client.lavalink;

  manager.nodeManager.on("connect", (node) => {
    console.log(`[Lavalink] Node "${node.id}" connected.`);
  });

  manager.nodeManager.on("disconnect", (node, reason) => {
    console.warn(`[Lavalink] Node "${node.id}" disconnected: ${reason || "unknown reason"}`);
  });

  manager.nodeManager.on("error", (node, error) => {
    console.error(`[Lavalink] Node "${node.id}" error:`, error?.message || error);
  });

  manager.on("trackStart", async (player, track) => {
    if (!track) return;
    player.setData("soundcloudFallback", false);
    await sendToChannel(client, player.textChannelId, nowPlayingPayload(player, track));
    await syncActivity(client, player);
  });

  const errorState = new Map();

  manager.on("trackError", async (player, track, event) => {
    if (await soundCloudFallback(client, player, track)) return;

    const rawMessage = event?.exception?.message || "Unknown playback error";
    // Lavalink exceptions include full Java stack traces; show only the first line.
    const summary = rawMessage.split("\n")[0].slice(0, 300);
    console.error(`[Lavalink] Track error in ${player.guildId}: ${summary}`);

    const now = Date.now();
    const state = errorState.get(player.guildId) || { times: [], lastSentAt: 0 };
    state.times = state.times.filter((time) => now - time < 120_000);
    state.times.push(now);
    errorState.set(player.guildId, state);

    if (state.times.length >= 3) {
      if (now - state.lastSentAt > 60_000) {
        state.lastSentAt = now;
        await sendToChannel(
          client,
          player.textChannelId,
          errorPayload(
            "Playback keeps failing — likely a YouTube bot-check on this server's IP. I stopped the queue to avoid spam. Try again later, or configure OAuth/a proxy for Lavalink.",
          ),
        );
      }
      await player.stopPlaying(true).catch(() => {});
      await syncActivity(client);
      return;
    }

    if (now - state.lastSentAt < 60_000) return;
    state.lastSentAt = now;
    await sendToChannel(client, player.textChannelId, errorPayload(`Playback failed: ${summary}`));
  });

  manager.on("trackStuck", async (player, track) => {
    await sendToChannel(client, player.textChannelId, errorPayload("The track got stuck, skipping to the next one."));
  });

  manager.on("queueEnd", async (player) => {
    await sendToChannel(
      client,
      player.textChannelId,
      payload(embed({ title: "Queue finished", description: "Add more songs with `/play`.", color: COLORS.yellow })),
    );
    await syncActivity(client);
  });

  manager.on("playerDestroy", async () => {
    await syncActivity(client);
  });
}
