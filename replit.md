# Music Artist Card Bot

A Node.js Discord collecting game where players open illustrated song cards, collect artists, and complete album sets.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm --filter @workspace/discord-tcg-bot run start` — run the Discord bot
- `pnpm --filter @workspace/discord-tcg-bot run deploy` — register `/tcg` commands with Discord
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL` — Replit PostgreSQL; `DISCORD_TOKEN` — Replit Secret; `CLIENT_ID` — Discord Application ID

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `artifacts/discord-tcg-bot/src/` — Discord client, slash commands, and starter catalog
- `artifacts/discord-tcg-bot/assets/cards/` — original starter card illustrations
- `lib/db/src/schema/tcg.ts` — PostgreSQL schema for cards, players, and collections
- `artifacts/discord-tcg-bot/README.md` — setup steps and player commands

## Architecture decisions

- The DiscordTCG pack and collection flow is adapted to Replit PostgreSQL; MongoDB is not used.
- Player card additions and credit deductions happen in one database transaction.
- Legacy fantasy cards are archived without deleting card or player records.
- Album completion counts the songs currently active in the game catalog.

## Product

- Players can open five-card music packs, view illustrated artist/song cards, and track album completion.

## User preferences

- Clearly explain database and Discord setup steps and what the user needs to do.

## Gotchas

- Run the database schema push before starting the bot for the first time.
- Register Discord slash commands with `CLIENT_ID` before trying them in a server.
- The MongoDB secret is unused after switching this bot to PostgreSQL.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
