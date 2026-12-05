import { SlashCommandBuilder } from "discord.js";

export const tcgCommand = new SlashCommandBuilder()
  .setName("tcg")
  .setDescription("Trading card game commands")
  .addSubcommand((subcommand) =>
    subcommand
      .setName("open")
      .setDescription("Spend credits to open a card pack"),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("balance")
      .setDescription("Check your credits and next hourly refill time"),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("showcollection")
      .setDescription("Show the cards in your collection or another player's collection")
      .addUserOption((option) =>
        option
          .setName("user")
          .setDescription("Optional player whose collection you want to view")
          .setRequired(false),
      ),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("merge")
      .setDescription("Merge duplicate copies of a card to upgrade its stars (2x/3x/4x/5x)"),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("completion")
      .setDescription("View your album completion and star-tier mastery progress"),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("viewexclusives")
      .setDescription("View all Global Exclusive cards and how many copies remain"),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("rates")
      .setDescription("View card pull rates and pack odds"),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("catalog")
      .setDescription("Browse all available song cards in the game (25 per page)")
      .addStringOption((option) =>
        option
          .setName("artist")
          .setDescription("Optional artist name to filter by")
          .setRequired(false)
          .setAutocomplete(true),
      )
      .addStringOption((option) =>
        option
          .setName("album")
          .setDescription("Filter catalog by album")
          .setRequired(false)
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("shop")
      .setDescription("Browse and buy 5 featured 5★ cards (rotates every 5 days)"),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("quicksell")
      .setDescription("Quicksell cards for credits (1★=1, 2★=2, 3★=2, 4★=3, 5★=5)"),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("showcase")
      .setDescription("Display 3 of your favorite cards on a showcase mat")
      .addUserOption((option) =>
        option
          .setName("user")
          .setDescription("Optional player whose showcase you want to view")
          .setRequired(false),
      ),
  )
  .addSubcommand((subcommand) => subcommand.setName("gift").setDescription("Gift a card and/or credits to another player").addUserOption((o) => o.setName("user").setDescription("The player you want to send a gift to").setRequired(true)).addStringOption((o) => o.setName("card").setDescription("Optional card from your collection to gift").setRequired(false).setAutocomplete(true)).addIntegerOption((o) => o.setName("credits").setDescription("Optional amount of credits to gift").setRequired(false))) .addSubcommand((subcommand) =>
    subcommand
      .setName("trade")
      .setDescription("Trade a card with another player")
      .addUserOption((option) =>
        option
          .setName("user")
          .setDescription("The player you want to trade with")
          .setRequired(true),
      ),
  );
