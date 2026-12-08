# Bob Father Bot

A Discord music bot built with **discord.js v14** and **Lavalink v4**. It joins voice channels and plays music from **YouTube**, **Spotify**, and **SoundCloud** links (plus plain-text searches). Both slash commands (`/play`) and prefix commands (`!play`) work. The bot's Discord activity shows the song it's currently playing (and `Paused` when paused).

Spotify doesn't expose a playable audio stream to bots, so LavaSrc resolves Spotify tracks to a playable YouTube track by ISRC/title (with a YouTube-search fallback). YouTube links are played natively; SoundCloud uses the [Soundy](https://github.com/lpaiu-cs/soundy-plugin) plugin because Lavaplayer's built-in SoundCloud source no longer understands SoundCloud's AAC-HLS streams.

## Requirements

- Node.js 18+ (Node 22 recommended)
- Docker with Docker Compose (runs the Lavalink audio node)
- A Discord application/bot

## Setup

### 1. Create the Discord bot

1. Go to <https://discord.com/developers/applications> and create an application.
2. Copy the **Application ID** from the general page.
3. On the **Bot** page, create/reset the token and copy it.
4. On the **Bot** page, enable **Message Content Intent** (required for `!` prefix commands).
5. Invite the bot with the `bot` and `applications.commands` scopes and these permissions:
   - Connect, Speak
   - View Channel, Send Messages, Embed Links, Use External Emojis

   Example invite URL (replace the client id):

   ```
   https://discord.com/oauth2/authorize?client_id=CLIENT_ID&permissions=2150910976&scope=bot%20applications.commands
   ```

### 2. Configure

```bash
cp .env.example .env
```

Edit `.env` and set at minimum `DISCORD_TOKEN` and `CLIENT_ID`.

If you want Spotify links to work reliably, create an app at <https://developer.spotify.com/dashboard> and set `SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET` too. (LavaSrc can often resolve Spotify URLs with an anonymous token, but credentials are strongly recommended.)

While developing, set `GUILD_ID` to a test server id: slash commands then register instantly instead of taking up to an hour.

### 3. Install and start Lavalink

```bash
docker compose up -d
```

This pulls Lavalink `4.2.2`, the [youtube-plugin](https://github.com/lavalink-devs/youtube-source) and [LavaSrc](https://github.com/topi314/LavaSrc), then starts the node on `127.0.0.1:2333`. Check that plugins loaded with:

```bash
docker compose logs -f lavalink
```

Configuration lives in [`lavalink/application.yml`](lavalink/application.yml). If you change `LAVALINK_PASSWORD` in `.env`, the Compose file passes it into the container automatically.

### 4. Install dependencies and deploy commands

```bash
npm install
npm run register
```

`npm run register` overwrites the bot's slash commands with the ones defined in [`src/commands.js`](src/commands.js). Run it again after adding/renaming a command.

### 5. Run the bot

```bash
npm start
```

Join a voice channel and try:

```
/play https://www.youtube.com/watch?v=dQw4w9WgXcQ
/play https://open.spotify.com/track/...
/play https://soundcloud.com/artist/track
/play never gonna give you up
!play something else
```

## Commands

| Command | What it does |
| --- | --- |
| `/play <query|link> [source]` | Play a track or playlist. `source` can be `youtube`, `youtube_music`, `soundcloud`, or `spotify` (only used for text searches; links are auto-detected). |
| `/pause`, `/resume` | Pause / resume playback |
| `/skip`, `/previous` | Move through the queue |
| `/stop` | Stop and clear the queue (stays in the voice channel) |
| `/queue` | Show upcoming tracks |
| `/nowplaying` | Show the current track |
| `/volume <0-100>` | Show or change volume |
| `/seek <seconds>` | Seek in the current track |
| `/shuffle` | Shuffle the queue |
| `/loop <off\|track\|queue>` | Set repeat mode |
| `/leave` | Disconnect from voice |
| `/ping`, `/help` | Diagnostics / command list |

Every command also works with the prefix configured in `.env` (default `!`), e.g. `!queue`, `!volume 50`.

## Admin panel

An optional sign-in admin panel can be served at your own domain (for example **https://your-domain.example**) through a reverse proxy such as Caddy. Start it with `npm run admin` and fill in the admin variables in `.env.example`. It supports:

- Discord OAuth sign-in (only the application owner, or IDs listed in `ADMIN_USER_IDS`, can log in)
- Bot status, connected guilds, current track, position, queue, volume and repeat mode
- Playback controls from the browser: play, pause/resume, skip, previous, stop, shuffle, loop, seek, volume, leave
- Viewing the last 150 lines of the bot and Lavalink logs
- Restarting the bot and Lavalink services

Setup steps that need your Discord developer portal / root shell are listed in [ADMIN_SETUP.md](ADMIN_SETUP.md).

## Project layout

```
src/index.js                  bot entry point, slash + prefix dispatch
src/config.js                 environment configuration
src/lavalink.js               Lavalink manager and player events
src/music.js                  voice checks, searching and playback helpers
src/commands.js               shared command definitions
src/embeds.js                 embed formatting helpers
src/activity.js               Discord activity/status sync
src/admin-api.js              localhost control API for the admin panel
admin/server.js               Discord OAuth admin web server
admin/public/                 admin panel HTML/CSS/JS
scripts/register-commands.js  slash command deployment
lavalink/application.yml      Lavalink + plugin configuration
docker-compose.yml            Lavalink container
```

## Troubleshooting

- **"The music server is still connecting"** — Lavalink isn't up yet. Run `docker compose up -d` and check `docker compose logs lavalink`.
- **Bot doesn't respond to `!` commands** — enable the Message Content Intent in the Discord developer portal.
- **Slash commands don't appear** — run `npm run register`; global commands can take up to an hour to propagate, so use `GUILD_ID` while testing.
- **YouTube "Sign in to confirm you're not a bot" / "All clients failed to load the item"** — YouTube often flags datacenter IPs. The config tries `ANDROID_VR`, `MWEB`, `WEB`, `WEBEMBEDDED`, `IOS` and others in order, which fixes most videos. If it still fails, the durable fixes are a residential proxy for Lavalink or OAuth via a **burner** Google account (`plugins.youtube.oauth.refreshToken` in `lavalink/application.yml`); see the [youtube-source docs](https://github.com/lavalink-devs/youtube-source#using-oauth-tokens). The bot stops the queue after repeated failures instead of spamming errors.
- **Cipher errors ("Must find sig function")** — update `youtube-plugin` in `lavalink/application.yml` to the [latest release](https://github.com/lavalink-devs/youtube-source/releases) and restart Lavalink. A [remote cipher server](https://github.com/kikkia/yt-cipher) is another option.
- **Spotify links fail** — LavaSrc's anonymous Spotify token breaks whenever Spotify changes its web player. For individual track links the bot falls back to Spotify's public metadata and picks the best-matching YouTube result. Album and playlist links cannot be reconstructed without the Spotify API, so they return a clear error instead of queueing an arbitrary song. Add `SPOTIFY_CLIENT_ID` / `SPOTIFY_CLIENT_SECRET` from [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard) and restart Lavalink for full album/playlist support.
- **A single link queues lots of random songs** — YouTube share links sometimes contain `start_radio=1` or a `list=RD...` auto-generated mix; the bot strips those parameters so only the chosen video plays. Intentional playlists (`list=PL...`) are still queued in full.
- **SoundCloud tracks fail with "Did not detect any supported formats"** — SoundCloud switched to fragmented AAC-HLS, which Lavaplayer's built-in source can't parse. `lavalink/application.yml` disables the built-in source and enables the Soundy plugin. The plugin jar is not tracked by Git; download `soundy-plugin-<version>.jar` from the [releases page](https://github.com/lpaiu-cs/soundy-plugin/releases) into `lavalink/plugins/` if setting this up on a fresh machine.
- **SoundCloud loads but playback fails with "No playable stream found"** — that specific upload is region-blocked, DRM-protected, or preview-only, so its audio cannot be streamed by any bot. The bot detects this and automatically plays the matching YouTube version instead (the message says "SoundCloud fallback").
- **Bot connects but is silent** — make sure you didn't server-deafen the bot manually, check `/volume`, and look at `lavalink/logs/lavalink.log` (or `docker compose logs lavalink`) for source errors.
