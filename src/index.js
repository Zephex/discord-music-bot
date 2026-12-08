import { Client, Events, GatewayIntentBits } from "discord.js";
import { assertConfig, config } from "./config.js";
import { commandsByName } from "./commands.js";
import { errorPayload, infoPayload } from "./embeds.js";
import { createLavalinkManager, registerLavalinkEvents } from "./lavalink.js";
import { MusicError } from "./music.js";
import { startAdminApi } from "./admin-api.js";

assertConfig();

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

client.lavalink = createLavalinkManager(client);

// Lavalink needs raw gateway voice packets to connect to voice channels.
client.on(Events.Raw, (data) => client.lavalink.sendRawData(data));

client.once(Events.ClientReady, async () => {
  registerLavalinkEvents(client);
  await client.lavalink.init({ id: client.user.id, username: client.user.username });
  startAdminApi(client);
  console.log(`Logged in as ${client.user.tag} (prefix: ${config.prefix})`);
});

async function dispatch(command, ctx, send) {
  let result;
  try {
    result = await command.run(ctx);
  } catch (error) {
    if (error instanceof MusicError) {
      result = errorPayload(error.message);
    } else {
      console.error(`Command "${command.name}" failed:`, error);
      result = errorPayload("Something went wrong while running that command.");
    }
  }

  if (!result) result = infoPayload("Done", "");

  try {
    await send(result);
  } catch (error) {
    console.error(`Could not send the response to "${command.name}":`, error);
  }
}

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  const command = commandsByName.get(interaction.commandName);
  if (!command) return;

  if (!interaction.inGuild() || !interaction.guild) {
    await interaction.reply({ content: "This bot only works inside a server.", ephemeral: true }).catch(() => {});
    return;
  }

  await interaction.deferReply().catch(() => {});

  const input = {};
  for (const option of command.options ?? []) {
    const value = interaction.options.get(option.name)?.value;
    if (value !== undefined && value !== null) input[option.name] = value;
  }

  const member =
    (await interaction.guild.members.fetch(interaction.user.id).catch(() => null)) || interaction.member;

  await dispatch(
    command,
    {
      client,
      user: interaction.user,
      member,
      guild: interaction.guild,
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      input,
      isSlash: true,
    },
    (result) => interaction.editReply(result),
  );
});

client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot || !message.guild || !message.content.startsWith(config.prefix)) return;

  const body = message.content.slice(config.prefix.length).trim();
  if (!body) return;

  const [name, ...args] = body.split(/\s+/);
  const command = commandsByName.get(name.toLowerCase());
  if (!command) return;

  await dispatch(
    command,
    {
      client,
      user: message.author,
      member: message.member,
      guild: message.guild,
      guildId: message.guildId,
      channelId: message.channelId,
      input: command.parseArgs(args),
      isSlash: false,
    },
    (result) => message.reply(result),
  );
});

process.on("unhandledRejection", (error) => console.error("[unhandledRejection]", error));
process.on("uncaughtException", (error) => console.error("[uncaughtException]", error));

await client.login(config.token);
