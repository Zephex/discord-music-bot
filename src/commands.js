import { config } from "./config.js";
import {
  errorPayload,
  helpPayload,
  infoPayload,
  nowPlayingPayload,
  queuePayload,
  successPayload,
} from "./embeds.js";
import { MusicError, findVoiceChannel, playQuery, requireConnectedPlayer, requirePlayer } from "./music.js";
import { syncActivity } from "./activity.js";

const sourceChoices = [
  { name: "YouTube", value: "youtube" },
  { name: "YouTube Music", value: "youtube_music" },
  { name: "SoundCloud", value: "soundcloud" },
  { name: "Spotify", value: "spotify" },
];

/**
 * Each command is shared by both slash commands and prefix commands.
 * `options` describes the slash-command options, `parseArgs` turns prefix
 * arguments into the same `ctx.input` shape.
 */
export const commands = [
  {
    name: "play",
    description: "Play a song or playlist from YouTube, Spotify or SoundCloud",
    aliases: ["p"],
    options: [
      { name: "query", description: "Song name or link", type: "string", required: true },
      { name: "source", description: "Where to search when you don't paste a link", type: "string", required: false, choices: sourceChoices },
    ],
    parseArgs: (args) => ({ query: args.join(" ") }),
    run: playQuery,
  },
  {
    name: "pause",
    description: "Pause the current track",
    aliases: [],
    options: [],
    parseArgs: () => ({}),
    run: async (ctx) => {
      const player = requirePlayer(ctx);
      if (player.paused) return infoPayload("Already paused", "Playback is already paused. Use `/resume` to continue.");
      await player.pause();
      await syncActivity(ctx.client, player);
      return successPayload("Paused", "Playback paused.");
    },
  },
  {
    name: "resume",
    description: "Resume a paused track",
    aliases: [],
    options: [],
    parseArgs: () => ({}),
    run: async (ctx) => {
      const player = requirePlayer(ctx);
      if (!player.paused) return infoPayload("Not paused", "Playback is already running.");
      await player.resume();
      await syncActivity(ctx.client, player);
      return successPayload("Resumed", "Back to the music.");
    },
  },
  {
    name: "skip",
    description: "Skip to the next track",
    aliases: ["s"],
    options: [],
    parseArgs: () => ({}),
    run: async (ctx) => {
      const player = requirePlayer(ctx);
      const next = player.queue.tracks[0];
      await player.skip(0, false);
      return successPayload("Skipped", next ? `Next up: **${next.info?.title || "Unknown"}**` : "That was the last track.");
    },
  },
  {
    name: "previous",
    description: "Play the previously played track again",
    aliases: [],
    options: [],
    parseArgs: () => ({}),
    run: async (ctx) => {
      const player = requireConnectedPlayer(ctx);
      const previous = await player.queue.shiftPrevious();
      if (!previous) return errorPayload("There is no previous track.");
      await player.play({ clientTrack: previous });
      await syncActivity(ctx.client, player);
      return successPayload("Previous track", `Playing **${previous.info?.title || "Unknown"}** again.`);
    },
  },
  {
    name: "stop",
    description: "Stop playback and clear the queue",
    aliases: [],
    options: [],
    parseArgs: () => ({}),
    run: async (ctx) => {
      const player = requireConnectedPlayer(ctx);
      await player.stopPlaying(true);
      await syncActivity(ctx.client, player);
      return successPayload("Stopped", "Playback stopped and the queue was cleared. Use `/leave` to disconnect me.");
    },
  },
  {
    name: "queue",
    description: "Show the current queue",
    aliases: ["q"],
    options: [],
    parseArgs: () => ({}),
    run: async (ctx) => {
      const player = requireConnectedPlayer(ctx);
      return queuePayload(player);
    },
  },
  {
    name: "nowplaying",
    description: "Show the track that is currently playing",
    aliases: ["np"],
    options: [],
    parseArgs: () => ({}),
    run: async (ctx) => {
      const player = requirePlayer(ctx);
      return nowPlayingPayload(player, player.queue.current);
    },
  },
  {
    name: "volume",
    description: "Show or change the playback volume (0-100)",
    aliases: ["vol"],
    options: [{ name: "level", description: "Volume from 0 to 100", type: "integer", required: false }],
    parseArgs: (args) => ({ level: args[0] === undefined ? undefined : Number(args[0]) }),
    run: async (ctx) => {
      const player = requireConnectedPlayer(ctx);
      const level = ctx.input.level;
      if (level === undefined || Number.isNaN(level)) {
        return infoPayload("Volume", `Current volume is **${player.volume}%**. Use \`/volume <0-100>\` to change it.`);
      }
      if (!Number.isInteger(level) || level < 0 || level > 100) {
        throw new MusicError("Volume must be a whole number between 0 and 100.");
      }
      await player.setVolume(level);
      return successPayload("Volume changed", `Volume set to **${level}%**.`);
    },
  },
  {
    name: "seek",
    description: "Seek to a position in the current track",
    aliases: [],
    options: [{ name: "seconds", description: "Position in seconds", type: "integer", required: true }],
    parseArgs: (args) => ({ seconds: Number(args[0]) }),
    run: async (ctx) => {
      const player = requirePlayer(ctx);
      const seconds = ctx.input.seconds;
      if (!Number.isInteger(seconds) || seconds < 0) {
        throw new MusicError("Give me a position in seconds, for example `/seek 90`.");
      }
      if (!player.queue.current.info?.isSeekable) {
        throw new MusicError("This track cannot be seeked.");
      }
      const position = seconds * 1000;
      if (position > player.queue.current.info.length) {
        throw new MusicError("That position is past the end of the track.");
      }
      await player.seek(position);
      return successPayload("Seeked", `Moved to **${seconds}** seconds.`);
    },
  },
  {
    name: "shuffle",
    description: "Shuffle the queue",
    aliases: [],
    options: [],
    parseArgs: () => ({}),
    run: async (ctx) => {
      const player = requireConnectedPlayer(ctx);
      if (player.queue.tracks.length < 2) return infoPayload("Shuffle", "There aren't enough tracks to shuffle.");
      await player.queue.shuffle();
      return successPayload("Shuffled", `${player.queue.tracks.length} tracks shuffled.`);
    },
  },
  {
    name: "loop",
    description: "Set the repeat mode",
    aliases: [],
    options: [
      {
        name: "mode",
        description: "Repeat off, the current track, or the whole queue",
        type: "string",
        required: true,
        choices: [
          { name: "Off", value: "off" },
          { name: "Track", value: "track" },
          { name: "Queue", value: "queue" },
        ],
      },
    ],
    parseArgs: (args) => ({ mode: (args[0] || "").toLowerCase() }),
    run: async (ctx) => {
      const player = requireConnectedPlayer(ctx);
      const mode = ctx.input.mode;
      if (!["off", "track", "queue"].includes(mode)) {
        throw new MusicError("Choose one of: `off`, `track`, or `queue`.");
      }
      await player.setRepeatMode(mode);
      return successPayload("Repeat mode", `Repeat mode set to **${mode}**.`);
    },
  },
  {
    name: "leave",
    description: "Disconnect the bot from the voice channel",
    aliases: ["dc"],
    options: [],
    parseArgs: () => ({}),
    run: async (ctx) => {
      const player = requireConnectedPlayer(ctx);
      await player.destroy("Left by command");
      await syncActivity(ctx.client);
      return successPayload("Left the channel", "Catch you later!");
    },
  },
  {
    name: "ping",
    description: "Check the bot's latency",
    aliases: [],
    options: [],
    parseArgs: () => ({}),
    run: async (ctx) => {
      const vc = findVoiceChannel(ctx);
      return infoPayload("Pong", `WebSocket ping: **${ctx.client.ws.ping}ms**${vc ? `\nVoice channel: <#${vc.id}>` : ""}`);
    },
  },
  {
    name: "help",
    description: "List all commands",
    aliases: ["h"],
    options: [],
    parseArgs: () => ({}),
    run: async () => helpPayload(config.prefix),
  },
];

export const commandsByName = new Map(commands.flatMap((command) => [[command.name, command], ...command.aliases.map((alias) => [alias, command])]));
