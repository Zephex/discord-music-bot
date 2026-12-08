import { EmbedBuilder } from "discord.js";

const COLORS = {
  blurple: 0x5865f2,
  green: 0x2ecc71,
  red: 0xe74c3c,
  yellow: 0xf1c40f,
};

export function payload(embed) {
  return { embeds: [embed] };
}

export function embed({ title, description, color = COLORS.blurple, footer, fields }) {
  const e = new EmbedBuilder().setColor(color).setTimestamp();
  if (title) e.setTitle(title);
  if (description) e.setDescription(description);
  if (footer) e.setFooter({ text: footer });
  if (fields?.length) e.addFields(fields);
  return e;
}

export function errorPayload(message) {
  return payload(embed({ title: "Error", description: message, color: COLORS.red }));
}

export function infoPayload(title, description) {
  return payload(embed({ title, description, color: COLORS.blurple }));
}

export function successPayload(title, description) {
  return payload(embed({ title, description, color: COLORS.green }));
}

export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "LIVE";
  const total = Math.floor(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function truncate(text, max = 60) {
  const value = text || "Unknown title";
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function trackDescription(track, index, requester) {
  const info = track.info || {};
  const position = index === null ? "" : `\`${index}.\` `;
  const duration = info.isStream ? "LIVE" : formatDuration(info.length);
  const by = info.author ? ` — ${truncate(info.author, 30)}` : "";
  const requesterMention = requester ? ` <@${requester}>` : "";
  return `${position}[${truncate(info.title)}](${info.uri || "https://discord.com"})${by} \`${duration}\`${requesterMention}`;
}

export function nowPlayingPayload(player, track) {
  const info = track?.info || {};
  const e = embed({
    title: "🎵 Now playing",
    description: trackDescription(track, null, track.requester?.id),
    color: COLORS.blurple,
    footer: `Source: ${info.sourceName || "unknown"}${player.paused ? " · paused" : ""}`,
    fields: [
      { name: "Volume", value: `${player.volume}%`, inline: true },
      { name: "Repeat", value: player.repeatMode || "off", inline: true },
      { name: "In queue", value: `${player.queue.tracks.length} track(s)`, inline: true },
    ],
  });
  if (info.artworkUrl) e.setThumbnail(info.artworkUrl);
  return payload(e);
}

export function queuePayload(player) {
  const current = player.queue.current;
  const upcoming = player.queue.tracks.slice(0, 10);
  const lines = upcoming.map((track, i) => trackDescription(track, i + 1, track.requester?.id));
  if (!lines.length) lines.push("Nothing else in the queue.");

  const description = [
    current ? `**Now playing:** ${trackDescription(current, null, current.requester?.id)}` : "**Now playing:** nothing",
    "",
    "**Up next**",
    ...lines,
  ].join("\n");

  return payload(
    embed({
      title: `Queue — ${player.queue.tracks.length} track(s)`,
      description,
      footer: `Total length: ${formatDuration(player.queue.utils.totalDuration())}`,
    }),
  );
}

export function addedPayload(tracks, playlistName) {
  if (tracks.length === 1) {
    return successPayload("Added to queue", trackDescription(tracks[0], null, tracks[0].requester?.id));
  }
  if (playlistName) {
    return successPayload("Playlist added", `**${tracks.length} tracks** from *${truncate(playlistName, 80)}* were added.`);
  }
  const list = tracks.slice(0, 10).map((t, i) => trackDescription(t, i + 1, t.requester?.id)).join("\n");
  return successPayload("Added to queue", `${tracks.length} tracks added.\n\n${list}`);
}

export function helpPayload(prefix) {
  const rows = [
    ["play <query|link> [source]", "Play a track/playlist. Sources: youtube, youtube_music, soundcloud, spotify"],
    ["pause", "Pause playback"],
    ["resume", "Resume playback"],
    ["skip", "Skip to the next track"],
    ["previous", "Play the previous track again"],
    ["stop", "Stop playback and clear the queue"],
    ["queue", "Show the queue"],
    ["nowplaying", "Show the current track"],
    ["volume <0-100>", "Show or change the volume"],
    ["seek <seconds>", "Seek in the current track"],
    ["shuffle", "Shuffle the queue"],
    ["loop <off|track|queue>", "Set the repeat mode"],
    ["leave", "Disconnect from the voice channel"],
    ["ping", "Check the bot's latency"],
  ]
    .map(([cmd, desc]) => `\`${prefix}${cmd}\` — ${desc}`)
    .join("\n");

  return payload(
    embed({
      title: "Music bot commands",
      description: `Every command also exists as a slash command: \`/play\`, \`/skip\`, \`/queue\`, …\n\n${rows}`,
      footer: "Join a voice channel, then use /play with a YouTube, Spotify or SoundCloud link.",
    }),
  );
}

export { COLORS };
