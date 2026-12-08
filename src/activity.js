import { ActivityType } from "discord.js";

/**
 * Keeps the bot's Discord status in sync with the track it is playing.
 * With multiple guilds, the explicitly changed player (or the first active
 * player) wins; when nothing is playing the status falls back to a hint.
 */
export async function syncActivity(client, changedPlayer = null) {
  if (!client.user) return;

  const players = [...(client.lavalink?.players?.values?.() ?? [])];
  const active = players.filter((player) => player.connected && player.queue?.current);
  const player =
    changedPlayer && active.includes(changedPlayer)
      ? changedPlayer
      : active[0] || null;

  if (!player) {
    await client.user.setActivity("Use /play", { type: ActivityType.Playing });
    return;
  }

  const info = player.queue.current.info || {};
  const title = info.title || "Unknown title";
  const author = info.author;

  await client.user.setActivity(player.paused ? `⏸ ${title}` : title, {
    type: ActivityType.Listening,
    // Discord renders the activity name as a link when a url is set.
    ...(info.uri && /^https?:\/\//i.test(info.uri) ? { url: info.uri } : {}),
    ...(player.paused
      ? { state: "Paused" }
      : author
        ? { state: `by ${author}` }
        : {}),
  });
}
