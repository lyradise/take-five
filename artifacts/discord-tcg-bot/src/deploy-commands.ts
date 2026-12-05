import { REST, Routes } from "discord.js";
import { tcgCommand } from "./commands";

const token = process.env.DISCORD_TOKEN;
const clientId = process.env.CLIENT_ID;

if (!token) {
  throw new Error("DISCORD_TOKEN is missing. Add it in Secrets.");
}
if (!clientId || !/^\d{17,20}$/.test(clientId)) {
  throw new Error(
    "CLIENT_ID must be the Discord application's numeric Application ID."
  );
}

const rest = new REST({ version: "10" }).setToken(token);

(async () => {
  try {
    await rest.put(Routes.applicationCommands(clientId), {
      body: [
        tcgCommand.toJSON(),
        {"name":"addexclusive","default_member_permissions":"0","description":"Admin Only: Add a Global Exclusive card (1/1 or 1/3, 0.3% pack drop)","options":[{"name":"artist","type":3,"description":"Artist name","required":true},{"name":"album","type":3,"description":"Album name","required":true},{"name":"song","type":3,"description":"Song title","required":true},{"name":"cap","type":4,"description":"Global print limit (1/1 or 1/3)","required":true,"choices":[{"name":"1/1 (1 copy total)","value":1},{"name":"1/3 (3 copies total)","value":3}]},{"name":"image","type":11,"description":"Card artwork (.png/.jpg/.webp)","required":true}]},
        {"name":"removecard","default_member_permissions":"0","description":"Admin Only: Remove a card from a player's collection","options":[{"name":"user","type":6,"description":"The player to remove the card from","required":true},{"name":"card","type":3,"description":"Card to remove (autocomplete)","required":true,"autocomplete":true},{"name":"stars","type":4,"description":"Optional star rating (1-5) to target","required":false,"min_value":1,"max_value":5},{"name":"quantity","type":4,"description":"Number of copies to remove (default: 1)","required":false,"min_value":1,"max_value":100}]},
        {"name":"giveaway","default_member_permissions":"0","description":"Admin Only: Start a timed giveaway for credits, cards, or showcase mats","options":[{"name":"duration","type":3,"description":"How long the giveaway lasts","required":true,"choices":[{"name":"10 Seconds","value":"10"},{"name":"1 Minute","value":"60"},{"name":"5 Minutes","value":"300"},{"name":"10 Minutes","value":"600"},{"name":"30 Minutes","value":"1800"},{"name":"1 Hour","value":"3600"},{"name":"3 Hours","value":"10800"},{"name":"6 Hours","value":"21600"},{"name":"12 Hours","value":"43200"}]},{"name":"prize_type","type":3,"description":"What type of prize to give away","required":true,"choices":[{"name":"Credits","value":"credits"},{"name":"Card","value":"card"},{"name":"Showcase Mat","value":"mat"}]},{"name":"amount","type":4,"description":"Amount of credits (or copies of the card) per winner","required":true,"min_value":1},{"name":"item","type":3,"description":"Card or Showcase Mat to give away (autocomplete)","required":false,"autocomplete":true},{"name":"stars","type":4,"description":"Star rating (1-5) if giving away a card","required":false,"min_value":1,"max_value":5},{"name":"winners","type":4,"description":"Number of winners to pick (default: 1)","required":false,"min_value":1,"max_value":25}]},
        {
          name: "addcredits",
          default_member_permissions: "0",
          description: "Admin Only: Give credits to a user",
          options: [
            {
              name: "target",
              type: 6, // USER type
              description: "The user to give credits to",
              required: true,
            },
            {
              name: "amount",
              type: 4, // INTEGER type
              description: "Amount of credits to add",
              required: true,
            },
          ],
        },
        {
          name: "givecard",
          default_member_permissions: "0",
          description: "Admin Only: Grant a specific card to a player's collection",
          options: [
            {
              name: "user",
              type: 6, // USER
              description: "The player who will receive the card",
              required: true,
            },
            {
              name: "card",
              type: 3, // STRING
              description: "Card to grant (search by song, artist, or album)",
              required: true,
              autocomplete: true,
            },
            {
              name: "stars",
              type: 4, // INTEGER
              description: "Star rating (1-5; defaults to 1★ for songs, 5★ for album cards)",
              required: false,
              min_value: 1,
              max_value: 5,
            },
            {
              name: "quantity",
              type: 4, // INTEGER
              description: "Number of copies to grant (defaults to 1)",
              required: false,
              min_value: 1,
              max_value: 100,
            },
          ],
        },
        {
          name: "addcard",
          default_member_permissions: "0",
          description: "Admin Only: Add a new song card with an image attachment",
          options: [
            {
              name: "artist",
              type: 3, // STRING
              description: "Artist name (e.g. Laufey)",
              required: true,
            },
            {
              name: "album",
              type: 3, // STRING
              description: "Album name (e.g. Bewitched)",
              required: true,
            },
            {
              name: "song",
              type: 3, // STRING
              description: "Song title (e.g. Goddess)",
              required: true,
            },
            {
              name: "image",
              type: 11, // ATTACHMENT
              description: "Card artwork image (.jpg, .png, or .webp)",
              required: true,
            },
          ],
        },
        {
          name: "setalbumcard",
          default_member_permissions: "0",
          description: "Admin Only: Set custom artwork and name for a 5★ Special Album Card",
          options: [
            {
              name: "artist",
              type: 3, // STRING
              description: "Artist name (e.g. Laufey)",
              required: true,
            },
            {
              name: "album",
              type: 3, // STRING
              description: "Album name (e.g. Bewitched)",
              required: true,
            },
            {
              name: "image",
              type: 11, // ATTACHMENT
              description: "Custom Special Album Card artwork (.jpg, .png, or .webp)",
              required: true,
            },
            {
              name: "title",
              type: 3, // STRING
              description: "Optional custom card title (defaults to ✨ <Album> (Album Card))",
              required: false,
            },
          ],
        },
        {
          name: "editcard",
          default_member_permissions: "0",
          description: "Admin Only: Edit an existing song card's image or details",
          options: [
            {
              name: "artist",
              type: 3, // STRING
              description: "Current artist name of the card to edit",
              required: true,
            },
            {
              name: "song",
              type: 3, // STRING
              description: "Current song title of the card to edit",
              required: true,
            },
            {
              name: "image",
              type: 11, // ATTACHMENT
              description: "New card artwork image (.jpg, .png, or .webp)",
              required: false,
            },
            {
              name: "album",
              type: 3, // STRING
              description: "Current album name (optional, helps if duplicate song titles exist)",
              required: false,
            },
            {
              name: "newsong",
              type: 3, // STRING
              description: "Optional new song title",
              required: false,
            },
            {
              name: "newartist",
              type: 3, // STRING
              description: "Optional new artist name",
              required: false,
            },
            {
              name: "newalbum",
              type: 3, // STRING
              description: "Optional new album name",
              required: false,
            },
          ],
        },
        {
          name: "addmat",
          default_member_permissions: "0",
          description: "Admin Only: Add a custom 1120x630 showcase mat to the shop",
          options: [
            {
              name: "name",
              type: 3,
              description: "Mat display name (e.g. Snowy Streetlamp)",
              required: true,
            },
            {
              name: "price",
              type: 4,
              description: "Cost in credits (0 or higher)",
              required: true,
            },
            {
              name: "image",
              type: 11,
              description: "1120x630 showcase mat artwork (.png, .jpg, or .webp)",
              required: true,
            },
            {
              name: "custom_containers",
              type: 5,
              description: "True if your art already includes the 3 card boxes & username box (Default: true)",
              required: false,
            },
          ],
        },
        {
          name: "editmat",
          default_member_permissions: "0",
          description: "Admin Only: Edit an existing showcase mat's image, name, or price",
          options: [
            {
              name: "mat",
              type: 3, // STRING
              description: "Select the showcase mat to edit",
              required: true,
              autocomplete: true,
            },
            {
              name: "image",
              type: 11, // ATTACHMENT
              description: "New 1120x630 showcase mat artwork (.png, .jpg, or .webp)",
              required: false,
            },
            {
              name: "name",
              type: 3, // STRING
              description: "New display name for the mat",
              required: false,
            },
            {
              name: "price",
              type: 4, // INTEGER
              description: "New cost in credits (0 or higher)",
              required: false,
            },
            {
              name: "custom_containers",
              type: 5, // BOOLEAN
              description: "True if your art already includes the 3 card boxes & username box",
              required: false,
            },
          ],
        },
        {
          name: "togglecooldown",
          default_member_permissions: "0",
          description: "Admin Only: Turn the pack opening cooldown on or off for a specific user",
          options: [
            {
              name: "user",
              type: 6, // USER
              description: "The player whose pack cooldown you want to toggle",
              required: true,
            },
            {
              name: "enabled",
              type: 5, // BOOLEAN
              description: "Optional: True = cooldown ON, False = cooldown OFF (defaults to toggling)",
              required: false,
            },
          ],
        },
        {
          name: "resetprogress",
          default_member_permissions: "0",
          description: "Admin Only: Clear user cards (or wipe all player progress after testing)",
          options: [
            {
              name: "confirm",
              type: 3, // STRING
              description: "Type CONFIRM to authorize wiping player cards",
              required: true,
            },
            {
              name: "user",
              type: 6, // USER
              description: "Optional specific player to reset (leave blank to reset ALL players)",
              required: false,
            },
            {
              name: "resetcredits",
              type: 5, // BOOLEAN
              description: "Also reset credits back to starting amount? (Default: true)",
              required: false,
            },
          ],
        },
      ],
    });

    console.info("Registered the slash commands successfully with Discord.");
  } catch (error) {
    console.error("Failed to register slash commands:", error);
  }
})();