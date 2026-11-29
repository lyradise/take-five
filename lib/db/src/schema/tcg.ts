import {
  boolean,
  check,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export type TcgCardRarity =
  | "common"
  | "uncommon"
  | "rare"
  | "legendary"
  | "deity";

export const tcgCards = pgTable(
  "tcg_cards",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull().unique(),
    description: text("description").notNull(),
    rarity: text("rarity").$type<TcgCardRarity>().notNull(),
    type: text("type").notNull(),
    cardSet: text("card_set").notNull(),
    power: integer("power").notNull().default(0),
    artist: text("artist"),
    album: text("album"),
    song: text("song"),
    stars: integer("stars").notNull().default(1),
    imageFile: text("image_file"),
    isActive: boolean("is_active").notNull().default(false),
  },
  (table) => ({
    starsRange: check(
      "tcg_cards_stars_range",
      sql.raw("stars between 1 and 5"),
    ),
  }),
);

export const tcgPlayers = pgTable("tcg_players", {
  discordUserId: text("discord_user_id").primaryKey(),
  username: text("username").notNull(),
  credits: integer("credits").notNull().default(50),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const tcgPlayerCards = pgTable(
  "tcg_player_cards",
  {
    discordUserId: text("discord_user_id")
      .notNull()
      .references(() => tcgPlayers.discordUserId, { onDelete: "cascade" }),
    cardId: text("card_id")
      .notNull()
      .references(() => tcgCards.id, { onDelete: "restrict" }),
    stars: integer("stars").notNull().default(1),
    quantity: integer("quantity").notNull().default(1),
    special: boolean("special").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    playerCardKey: primaryKey({
      columns: [table.discordUserId, table.cardId, table.stars, table.special],
    }),
    playerCardStarsRange: check(
      "tcg_player_cards_stars_range",
      sql.raw("stars between 1 and 5"),
    ),
  }),
);
