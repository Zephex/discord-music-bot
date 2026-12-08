import { REST, Routes, SlashCommandBuilder } from "discord.js";
import { assertConfig, config } from "../src/config.js";
import { commands } from "../src/commands.js";

assertConfig();

function applyOption(optionBuilder, option) {
  optionBuilder.setName(option.name).setDescription(option.description).setRequired(Boolean(option.required));
  if (option.choices?.length) optionBuilder.addChoices(...option.choices);
  return optionBuilder;
}

const body = commands.map((command) => {
  const builder = new SlashCommandBuilder()
    .setName(command.name)
    .setDescription(command.description.slice(0, 100));

  for (const option of command.options ?? []) {
    if (option.type === "integer") {
      builder.addIntegerOption((o) => applyOption(o, option));
    } else {
      builder.addStringOption((o) => applyOption(o, option));
    }
  }

  return builder.toJSON();
});

const rest = new REST().setToken(config.token);
const route = config.guildId
  ? Routes.applicationGuildCommands(config.clientId, config.guildId)
  : Routes.applicationCommands(config.clientId);

const registered = await rest.put(route, { body });
console.log(`Registered ${registered.length} slash commands ${config.guildId ? `in guild ${config.guildId}` : "globally"}.`);
