# Discord TCG Bot

A Node.js Discord bot based on the command and pack-collection flow in
[DiscordTCG](https://github.com/ChrisGermano/DiscordTCG), adapted to use this
project's PostgreSQL database instead of MongoDB.

The starter music catalog includes:

- Laufey songs from *Bewitched*
- Clairo songs from *Immunity*
- `/tcg open` — spends 5 credits and adds five illustrated song cards.
- `/tcg showcollection` — privately shows card images, artist, album, song, star rarity, and duplicates.
- `/tcg albums` — shows completion progress for the albums in the current game catalog.

The six starter tracks are three-song samples from the two real albums. Album
completion counts cards currently included in the game catalog, not every song
on the commercial albums. Add more tracks and matching images in
`src/data/cards.ts` and `assets/cards/` to expand the albums. The included art
is original song-inspired imagery, not official artist photography or album art.

The earlier fantasy demo cards are marked inactive rather than deleted, and
player credits are preserved. They do not appear in the music collection or
new packs.

## Setup

1. `DISCORD_TOKEN` is stored in Replit Secrets. Do not paste it into chat or
   commit it to the project.
2. Add `CLIENT_ID` as a regular Replit variable. It is the **Application ID**
   shown in Discord Developer Portal → your app → General Information. It is
   not the bot token.
3. Create the game tables in the development database:

   ```sh
   pnpm --filter @workspace/db run push
   ```

4. Register the slash command:

   ```sh
   pnpm --filter @workspace/discord-tcg-bot run deploy
   ```

   This updates the application's global slash commands to the `/tcg` command
   defined in this project.
5. In Discord Developer Portal → OAuth2 → URL Generator, select the `bot` and
   `applications.commands` scopes. Give the bot permission to send messages
   and embed links, then open the generated link and add it to your server.
6. Start the **Discord TCG Bot** workflow. Try `/tcg open`,
   `/tcg showcollection`, and `/tcg albums`.

Replit supplies `DATABASE_URL` for the project's PostgreSQL database. No
MongoDB account or `MONGODB_URI` is needed.

## Configuration

Optional regular variables:

- `PACK_COST` (default `5`)
- `DEFAULT_CREDITS` (default `10`)
- `CURRENCY_NAME` (default `credits`)
