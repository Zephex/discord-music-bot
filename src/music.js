import { config } from "./config.js";
import { addedPayload, successPayload } from "./embeds.js";
import { syncActivity } from "./activity.js";

export class MusicError extends Error {}

const URL_PATTERN = /^https?:\/\//i;
const SPOTIFY_TRACK_PATTERN = /^https?:\/\/(?:open\.)?spotify\.com\/(?:intl-[^/]+\/)?track\//i;
const SPOTIFY_COLLECTION_PATTERN = /^https?:\/\/(?:open\.)?spotify\.com\/(?:intl-[^/]+\/)?(?:album|playlist|artist|show|episode)\//i;

/** Strip YouTube's auto-generated radio/mix list so only the chosen video plays. */
export function normalizeUrl(raw) {
  try {
    const url = new URL(raw);
    const youtube = /^(?:www\.|m\.)?youtube\.com$/i.test(url.hostname) || url.hostname === "youtu.be";
    if (youtube) {
      const list = url.searchParams.get("list");
      if (url.searchParams.get("start_radio") === "1" || /^RD/i.test(list || "")) {
        url.searchParams.delete("list");
        url.searchParams.delete("start_radio");
        url.searchParams.delete("index");
      }
    }
    return url.toString();
  } catch {
    return raw;
  }
}

/**
 * LavaSrc's anonymous Spotify token can break when Spotify changes its web
 * player. Fall back to Spotify's public oEmbed metadata + a YouTube search.
 */
async function spotifyFallbackQuery(url) {
  try {
    const response = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(url)}`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return null;
    const { title } = await response.json();
    if (!title) return null;

    let artist = "";
    try {
      const page = await fetch(url, {
        signal: AbortSignal.timeout(8000),
        headers: { "User-Agent": "Mozilla/5.0" },
      });
      const html = await page.text();
      const pageTitle = html.match(/<title>([^<]*)<\/title>/i)?.[1] || "";
      artist = pageTitle.match(/by\s+([^|]+)\|/i)?.[1]?.trim() || "";
    } catch {
      // The embed title alone is still enough for a search.
    }

    return { title, artist, query: artist ? `${title} ${artist}` : title };
  } catch {
    return null;
  }
}

const normalizeText = (value) =>
  String(value || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N} ]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

export function pickBestMatch(tracks, wanted) {
  if (!tracks.length) return null;
  if (!wanted?.title) return tracks[0];

  const tokens = new Set(
    normalizeText(`${wanted.title} ${wanted.artist || ""}`)
      .split(" ")
      .filter((word) => word.length > 2),
  );
  const wantedTitle = normalizeText(wanted.title);
  const wantedArtist = normalizeText(wanted.artist);

  let best = tracks[0];
  let bestScore = -1;
  for (const track of tracks) {
    const title = normalizeText(track.info?.title);
    const author = normalizeText(track.info?.author);
    let score = 0;
    for (const token of tokens) if (title.includes(token) || author.includes(token)) score += 1;
    if (title.includes(wantedTitle)) score += 4;
    if (wantedArtist && (author.includes(wantedArtist) || title.includes(wantedArtist))) score += 3;
    if (score > bestScore) {
      best = track;
      bestScore = score;
    }
  }
  return best;
}

const SOURCE_ALIASES = {
  youtube: "ytsearch",
  youtube_music: "ytmsearch",
  soundcloud: "scsearch",
  spotify: "spsearch",
};

export function isUrl(value) {
  return URL_PATTERN.test(value);
}

export function findVoiceChannel(ctx) {
  return ctx.member?.voice?.channel ?? null;
}

export function getPlayer(client, guildId) {
  return client.lavalink.getPlayer(guildId) ?? null;
}

export function requireConnectedPlayer(ctx) {
  const player = getPlayer(ctx.client, ctx.guildId);
  if (!player || !player.connected) {
    throw new MusicError("I'm not connected to a voice channel in this server.");
  }
  return player;
}

export function requirePlayer(ctx) {
  const player = requireConnectedPlayer(ctx);
  if (!player.queue.current) {
    throw new MusicError("Nothing is playing in this server right now.");
  }
  return player;
}

/**
 * Returns a connected player for this guild, creating/reconnecting it as needed.
 */
export async function ensurePlayer(ctx) {
  if (!ctx.client.lavalink.useable) {
    throw new MusicError("The music server is still connecting. Try again in a moment.");
  }

  const voiceChannel = findVoiceChannel(ctx);
  if (!voiceChannel) {
    throw new MusicError("Join a voice channel first, then try again.");
  }

  let player = getPlayer(ctx.client, ctx.guildId);

  if (player && player.voiceChannelId && player.voiceChannelId !== voiceChannel.id) {
    throw new MusicError(`I'm already connected to <#${player.voiceChannelId}>. Join that channel or use \`/leave\` first.`);
  }

  if (!player) {
    player = ctx.client.lavalink.createPlayer({
      guildId: ctx.guildId,
      voiceChannelId: voiceChannel.id,
      textChannelId: ctx.channelId,
      selfDeaf: true,
    });
  } else {
    player.textChannelId = ctx.channelId;
    player.voiceChannelId = voiceChannel.id;
  }

  if (!player.connected) {
    await player.connect();
  }

  return player;
}

/**
 * Resolves a URL or search term and starts/adds the resulting tracks.
 */
export async function playQuery(ctx) {
  const query = normalizeUrl((ctx.input.query || "").trim());
  if (!query) {
    throw new MusicError("Give me a song name or a YouTube / Spotify / SoundCloud link.");
  }

  if (SPOTIFY_COLLECTION_PATTERN.test(query)) {
    throw new MusicError(
      "Spotify albums/playlists can't be resolved without Spotify API credentials. Add SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET to .env and restart Lavalink, or open the songs as individual track links.",
    );
  }

  const player = await ensurePlayer(ctx);

  // Raw links are understood by Lavalink directly; a source prefix would break them.
  const requestedSource = ctx.input.source;
  const source = !isUrl(query)
    ? SOURCE_ALIASES[requestedSource] || requestedSource || config.defaultSource
    : undefined;
  const search = async (searchQuery, searchSource) => {
    try {
      return await player.search({ query: searchQuery, ...(searchSource ? { source: searchSource } : {}) }, ctx.user);
    } catch (error) {
      throw new MusicError(`Could not load that track: ${error.message}`);
    }
  };

  let result = await search(query, source);

  if (result.loadType === "error" && SPOTIFY_TRACK_PATTERN.test(query)) {
    const metadata = await spotifyFallbackQuery(query);
    if (metadata) {
      const searchResult = await search(metadata.query, "ytsearch");
      const match = pickBestMatch(searchResult.tracks || [], metadata);
      if (match) result = { ...searchResult, tracks: [match], loadType: "track" };
    }
  }

  if (result.loadType === "error") {
    throw new MusicError(result.exception?.message || "Lavalink could not load that link.");
  }

  const tracks = result.tracks || [];
  if (!tracks.length || result.loadType === "empty") {
    throw new MusicError("No results found. Try a different search or link.");
  }

  await player.queue.add(tracks);

  if (!player.queue.current) {
    await player.play();
    await syncActivity(ctx.client, player);
    const first = player.queue.current || tracks[0];
    return successPayload("Starting playback", `Now playing: **${first.info?.title || "Track"}**.`);
  }

  return addedPayload(tracks, result.loadType === "playlist" ? result.playlist?.name : null);
}
