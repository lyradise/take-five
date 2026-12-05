import fs from "node:fs";
import path from "node:path";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import { db, pool, tcgCards, tcgPlayerCards, tcgPlayers } from "@workspace/db";
import { starterCards } from "./data/cards";

const PACK_COST = Number.parseInt(process.env.PACK_COST ?? "5", 10);
const DEFAULT_CREDITS = Number.parseInt(
  process.env.DEFAULT_CREDITS ?? "50",
  10,
);
const REFILL_AMOUNT = Number.parseInt(
  process.env.REFILL_AMOUNT ?? String(PACK_COST),
  10,
);
const MAX_REFILL_CREDITS = Number.parseInt(
  process.env.MAX_REFILL_CREDITS ?? "30",
  10,
);
const REFILL_INTERVAL_MS = 30 * 60 * 1000;
const CURRENCY_NAME = process.env.CURRENCY_NAME?.trim() || "credits";

const starsByLegacyRarity = [
  "common",
  "uncommon",
  "rare",
  "legendary",
  "deity",
] as const;

if (!Number.isInteger(PACK_COST) || PACK_COST < 1) {
  throw new Error("PACK_COST must be a positive whole number.");
}

if (!Number.isInteger(DEFAULT_CREDITS) || DEFAULT_CREDITS < 0) {
  throw new Error("DEFAULT_CREDITS must be zero or a positive whole number.");
}

if (!Number.isInteger(REFILL_AMOUNT) || REFILL_AMOUNT < 1) {
  throw new Error("REFILL_AMOUNT must be a positive whole number.");
}

if (!Number.isInteger(MAX_REFILL_CREDITS) || MAX_REFILL_CREDITS < 1) {
  throw new Error("MAX_REFILL_CREDITS must be a positive whole number.");
}

export type MusicCard = {
  id: string;
  name: string;
  artist: string;
  album: string;
  song: string;
  stars: number;
  imageFile: string;
};

export type OwnedCard = MusicCard & { quantity: number };

export type AlbumProgress = {
  artist: string;
  album: string;
  collectedSongs: number;
  totalSongs: number;
};

export type PlayerBalance = {
  credits: number;
  maxRefillCredits: number;
  refillAmount: number;
  nextRefillAt: Date | null;
  currencyName: string;
};

export class NotEnoughCreditsError extends Error {
  constructor(
    readonly balance: number,
    readonly nextRefillAt: Date | null,
  ) {
    super("Not enough credits to open a pack.");
    this.name = "NotEnoughCreditsError";
  }
}

export class MergeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MergeError";
  }
}

export class TradeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TradeError";
  }
}

export type TradeItem = {
  cardId?: string;
  stars?: number;
  credits?: number;
};

export async function executeCardTrade(
  playerAId: string,
  playerAUsername: string,
  offerA: TradeItem,
  playerBId: string,
  playerBUsername: string,
  offerB: TradeItem,
): Promise<{
  cardReceivedByA: MusicCard | null;
  creditsReceivedByA: number;
  cardReceivedByB: MusicCard | null;
  creditsReceivedByB: number;
}> {
  if (playerAId === playerBId) {
    throw new TradeError("You cannot trade with yourself.");
  }

  const now = new Date();

  return db.transaction(async (transaction) => {
    // Ensure both player rows exist
    for (const p of [
      { id: playerAId, name: playerAUsername },
      { id: playerBId, name: playerBUsername },
    ]) {
      await transaction
        .insert(tcgPlayers)
        .values({
          discordUserId: p.id,
          username: p.name,
          credits: DEFAULT_CREDITS,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: tcgPlayers.discordUserId,
          set: { username: p.name },
        });
    }

    const creditsA = Math.max(0, Math.floor(offerA.credits ?? 0));
    const creditsB = Math.max(0, Math.floor(offerB.credits ?? 0));
    const hasCardA = Boolean(offerA.cardId && offerA.stars);
    const hasCardB = Boolean(offerB.cardId && offerB.stars);
    if (!hasCardA && creditsA <= 0) throw new TradeError(`${playerAUsername} must offer a card or credits.`);
    if (!hasCardB && creditsB <= 0) throw new TradeError(`${playerBUsername} must offer a card or credits.`);

    // Lock player rows in deterministic ID order to prevent deadlocks
    const [firstLockId, secondLockId] =
      playerAId < playerBId ? [playerAId, playerBId] : [playerBId, playerAId];

    const [firstLocked] = await transaction
      .select()
      .from(tcgPlayers)
      .where(eq(tcgPlayers.discordUserId, firstLockId))
      .for("update");

    const [secondLocked] = await transaction
      .select()
      .from(tcgPlayers)
      .where(eq(tcgPlayers.discordUserId, secondLockId))
      .for("update");

    const rowA = firstLockId === playerAId ? firstLocked : secondLocked;
    const rowB = firstLockId === playerBId ? firstLocked : secondLocked;
    if (!rowA || rowA.credits < creditsA) throw new TradeError(`${playerAUsername} doesn't have ${creditsA} credits.`);
    if (!rowB || rowB.credits < creditsB) throw new TradeError(`${playerBUsername} doesn't have ${creditsB} credits.`);

    let mappedA: MusicCard | null = null;
    let stackA: { quantity: number } | undefined;
    if (hasCardA && offerA.cardId && offerA.stars) {
      const [cardAInfo] = await transaction.select().from(tcgCards).where(and(eq(tcgCards.id, offerA.cardId), eq(tcgCards.isActive, true)));
      mappedA = cardAInfo ? toMusicCard(cardAInfo) : null;
      if (!mappedA) throw new TradeError("One of the selected song cards is no longer active.");
      [stackA] = await transaction.select().from(tcgPlayerCards).where(and(eq(tcgPlayerCards.discordUserId, playerAId), eq(tcgPlayerCards.cardId, offerA.cardId), eq(tcgPlayerCards.stars, offerA.stars), eq(tcgPlayerCards.special, false))).for("update");
      if (!stackA || stackA.quantity < 1) throw new TradeError(`${playerAUsername} no longer has a ${offerA.stars}★ copy of ${mappedA.song}.`);
    }

    let mappedB: MusicCard | null = null;
    let stackB: { quantity: number } | undefined;
    if (hasCardB && offerB.cardId && offerB.stars) {
      const [cardBInfo] = await transaction.select().from(tcgCards).where(and(eq(tcgCards.id, offerB.cardId), eq(tcgCards.isActive, true)));
      mappedB = cardBInfo ? toMusicCard(cardBInfo) : null;
      if (!mappedB) throw new TradeError("One of the selected song cards is no longer active.");
      [stackB] = await transaction.select().from(tcgPlayerCards).where(and(eq(tcgPlayerCards.discordUserId, playerBId), eq(tcgPlayerCards.cardId, offerB.cardId), eq(tcgPlayerCards.stars, offerB.stars), eq(tcgPlayerCards.special, false))).for("update");
      if (!stackB || stackB.quantity < 1) throw new TradeError(`${playerBUsername} no longer has a ${offerB.stars}★ copy of ${mappedB.song}.`);
    }

    // Helper to decrement sender stack
    const removeOneCopy = async (
      ownerId: string,
      offer: TradeItem,
      currentQty: number,
    ) => {
      if (currentQty === 1) {
        await transaction
          .delete(tcgPlayerCards)
          .where(
            and(
              eq(tcgPlayerCards.discordUserId, ownerId),
              eq(tcgPlayerCards.cardId, offer.cardId!),
              eq(tcgPlayerCards.stars, offer.stars!),
              eq(tcgPlayerCards.special, false),
            ),
          );
      } else {
        await transaction
          .update(tcgPlayerCards)
          .set({ quantity: currentQty - 1 })
          .where(
            and(
              eq(tcgPlayerCards.discordUserId, ownerId),
              eq(tcgPlayerCards.cardId, offer.cardId!),
              eq(tcgPlayerCards.stars, offer.stars!),
              eq(tcgPlayerCards.special, false),
            ),
          );
      }
    };

    // Helper to increment recipient stack
    const addOneCopy = async (recipientId: string, offer: TradeItem) => {
      await transaction
        .insert(tcgPlayerCards)
        .values({
          discordUserId: recipientId,
          cardId: offer.cardId!,
          stars: offer.stars!,
          quantity: 1,
          special: false,
        })
        .onConflictDoUpdate({
          target: [
            tcgPlayerCards.discordUserId,
            tcgPlayerCards.cardId,
            tcgPlayerCards.stars,
            tcgPlayerCards.special,
          ],
          set: { quantity: sql.raw('"tcg_player_cards"."quantity" + 1') },
        });
    };

    if (hasCardA && stackA) {
      await removeOneCopy(playerAId, offerA, stackA.quantity);
      await addOneCopy(playerBId, offerA);
    }
    if (hasCardB && stackB) {
      await removeOneCopy(playerBId, offerB, stackB.quantity);
      await addOneCopy(playerAId, offerB);
    }
    if (creditsA !== creditsB) {
      await transaction.update(tcgPlayers).set({ credits: rowA.credits - creditsA + creditsB }).where(eq(tcgPlayers.discordUserId, playerAId));
      await transaction.update(tcgPlayers).set({ credits: rowB.credits - creditsB + creditsA }).where(eq(tcgPlayers.discordUserId, playerBId));
    }

    return {
      cardReceivedByA: mappedB && offerB.stars ? { ...mappedB, stars: offerB.stars } : null,
      creditsReceivedByA: creditsB,
      cardReceivedByB: mappedA && offerA.stars ? { ...mappedA, stars: offerA.stars } : null,
      creditsReceivedByB: creditsA,
    };
  });
}


function calculateHourlyRefill(
  currentCredits: number,
  lastUpdatedAt: Date | null,
  now: Date = new Date(),
): {
  credits: number;
  updatedAt: Date;
  nextRefillAt: Date | null;
  changed: boolean;
} {
  const baseTime = lastUpdatedAt ?? now;

  if (currentCredits >= MAX_REFILL_CREDITS) {
    return {
      credits: currentCredits,
      updatedAt: now,
      nextRefillAt: null,
      changed: lastUpdatedAt === null,
    };
  }

  const elapsedMs = Math.max(0, now.getTime() - baseTime.getTime());
  const elapsedHours = Math.floor(elapsedMs / REFILL_INTERVAL_MS);

  if (elapsedHours <= 0) {
    return {
      credits: currentCredits,
      updatedAt: baseTime,
      nextRefillAt: new Date(baseTime.getTime() + REFILL_INTERVAL_MS),
      changed: lastUpdatedAt === null,
    };
  }

  const refilledCredits = Math.min(
    MAX_REFILL_CREDITS,
    currentCredits + elapsedHours * REFILL_AMOUNT,
  );

  const nextUpdatedAt =
    refilledCredits >= MAX_REFILL_CREDITS
      ? now
      : new Date(baseTime.getTime() + elapsedHours * REFILL_INTERVAL_MS);

  const nextRefillAt =
    refilledCredits >= MAX_REFILL_CREDITS
      ? null
      : new Date(nextUpdatedAt.getTime() + REFILL_INTERVAL_MS);

  return {
    credits: refilledCredits,
    updatedAt: nextUpdatedAt,
    nextRefillAt,
    changed: true,
  };
}

function toMusicCard(card: typeof tcgCards.$inferSelect): MusicCard | null {
  if (
    !card.isActive ||
    !card.artist ||
    !card.album ||
    !card.song ||
    !card.imageFile ||
    card.stars < 1 ||
    card.stars > 5
  ) {
    return null;
  }

  return {
    id: card.id,
    name: card.name,
    artist: card.artist,
    album: card.album,
    song: card.song,
    stars: card.stars,
    imageFile: card.imageFile,
  };
}

export async function initializeGameData(): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS tcg_showcase_mats (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      price INTEGER NOT NULL DEFAULT 100,
      image_file TEXT NOT NULL,
      custom_containers BOOLEAN NOT NULL DEFAULT true,
      is_active BOOLEAN NOT NULL DEFAULT true
    )
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS tcg_player_mats (
      discord_user_id TEXT NOT NULL,
      mat_id TEXT NOT NULL,
      PRIMARY KEY (discord_user_id, mat_id)
    )
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS tcg_player_showcase (
      discord_user_id TEXT NOT NULL,
      slot INTEGER NOT NULL,
      card_id TEXT NOT NULL,
      stars INTEGER NOT NULL,
      mat_theme TEXT NOT NULL DEFAULT 'plain',
      PRIMARY KEY (discord_user_id, slot)
    )
  `);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS tcg_exclusives (card_id TEXT PRIMARY KEY, max_copies INTEGER NOT NULL, minted_count INTEGER NOT NULL DEFAULT 0)`);
  await db.execute(sql`ALTER TABLE tcg_exclusives ADD COLUMN IF NOT EXISTS group_id TEXT`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS tcg_exclusive_claims (card_id TEXT NOT NULL, discord_user_id TEXT NOT NULL, serial_number INTEGER NOT NULL, PRIMARY KEY (card_id, discord_user_id))`);
  await restorePersistedAssets();

  // Clean up any leftover misparsed duplicate cards (e.g. album = "6", song = "Inch")
  await db.execute(sql`
    WITH bad AS (
      SELECT id FROM tcg_cards
      WHERE LOWER(artist) LIKE 'beyonc%' AND LOWER(album) = '6' AND LOWER(song) = 'inch'
    ),
    good AS (
      SELECT id FROM tcg_cards
      WHERE LOWER(artist) LIKE 'beyonc%' AND LOWER(album) = 'lemonade' AND LOWER(song) = '6 inch'
      LIMIT 1
    ),
    moved AS (
      INSERT INTO tcg_player_cards (discord_user_id, card_id, stars, special, quantity)
      SELECT pc.discord_user_id, good.id, pc.stars, pc.special, pc.quantity
      FROM tcg_player_cards pc
      JOIN bad ON pc.card_id = bad.id
      CROSS JOIN good
      ON CONFLICT (discord_user_id, card_id, stars, special)
      DO UPDATE SET quantity = tcg_player_cards.quantity + EXCLUDED.quantity
      RETURNING 1
    )
    DELETE FROM tcg_player_cards WHERE card_id IN (SELECT id FROM bad);
  `);
  await db.execute(sql`
    UPDATE tcg_player_showcase
    SET card_id = (
      SELECT id FROM tcg_cards
      WHERE LOWER(artist) LIKE 'beyonc%' AND LOWER(album) = 'lemonade' AND LOWER(song) = '6 inch'
      LIMIT 1
    )
    WHERE card_id IN (
      SELECT id FROM tcg_cards
      WHERE LOWER(artist) LIKE 'beyonc%' AND LOWER(album) = '6' AND LOWER(song) = 'inch'
    );
  `);
  await db.execute(sql`
    DELETE FROM tcg_cards
    WHERE LOWER(artist) LIKE 'beyonc%' AND LOWER(album) = '6' AND LOWER(song) = 'inch';
  `);
  await db.execute(sql`
    DELETE FROM tcg_persisted_assets WHERE file_name LIKE '%-edit-%';
  `);

  const matsDir = path.resolve(process.cwd(), "assets/mats");
  if (fs.existsSync(matsDir)) {
    const matFiles = fs.readdirSync(matsDir).filter((f) => /\.(png|jpg|jpeg|webp)$/i.test(f));
    for (const file of matFiles) {
      const slug = file.replace(/\.[^.]+$/, "").replace(/^mat-(?:mat-)?/, "").replace(/-[a-z0-9]{6,}-\d+$/, "");
      const name = slug.split("-").filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ") || "Showcase Mat";
      const id = "mat-" + slug;
      await db.execute(sql`
        INSERT INTO tcg_showcase_mats (id, name, price, image_file, custom_containers, is_active)
        VALUES (${id}, ${name}, 100, ${file}, true, true)
        ON CONFLICT (id) DO UPDATE SET image_file = EXCLUDED.image_file, is_active = true
      `);
    }
  }

  const cardRows = starterCards.map((card) => ({
    ...card,
    description: card.song,
    rarity: starsByLegacyRarity[card.stars - 1],
    type: "Music",
    cardSet: card.album,
    power: 0,
    isActive: true,
  }));

  await db.transaction(async (transaction) => {
    for (const card of cardRows) {
      await transaction
        .insert(tcgCards)
        .values(card)
        .onConflictDoNothing({ target: tcgCards.id });
    }
  });
}

export function slugifyCardId(artist: string, album: string, song: string): string {
  const raw = artist + "-" + album + "-" + song;
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}


export async function editMusicCard(input: {
  artist: string;
  song: string;
  album?: string;
  newArtist?: string;
  newAlbum?: string;
  newSong?: string;
  imageFile?: string;
}): Promise<MusicCard> {
  const searchArtist = input.artist.trim().toLowerCase();
  const searchSong = input.song.trim().toLowerCase();
  const searchAlbum = input.album?.trim().toLowerCase();

  const existingCards = await getActiveMusicCards();
  const target = existingCards.find(
    (c) =>
      c.artist.trim().toLowerCase() === searchArtist &&
      c.song.trim().toLowerCase() === searchSong &&
      (!searchAlbum || c.album.trim().toLowerCase() === searchAlbum),
  );

  if (!target) {
    throw new Error(
      "Could not find an active card matching **" +
        input.song.trim() +
        "** by **" +
        input.artist.trim() +
        "**.",
    );
  }

  let updatedArtist = input.newArtist?.trim().replace(/\s+/g, " ") || target.artist;
  let updatedAlbum = input.newAlbum?.trim().replace(/\s+/g, " ") || target.album;
  const updatedSong = input.newSong?.trim().replace(/\s+/g, " ") || target.song;
  const updatedImage = input.imageFile?.trim() || target.imageFile;

  // Snap to canonical artist/album casing if matching existing entries
  const matchedArtist = existingCards.find(
    (c) => c.id !== target.id && c.artist.toLowerCase() === updatedArtist.toLowerCase(),
  );
  if (matchedArtist) updatedArtist = matchedArtist.artist;

  const matchedAlbum = existingCards.find(
    (c) =>
      c.id !== target.id &&
      c.artist.toLowerCase() === updatedArtist.toLowerCase() &&
      c.album.toLowerCase() === updatedAlbum.toLowerCase(),
  );
  if (matchedAlbum) updatedAlbum = matchedAlbum.album;

  const updatedName = updatedArtist + " — " + updatedSong;

  const [saved] = await db
    .update(tcgCards)
    .set({
      name: updatedName,
      description: updatedSong,
      cardSet: updatedAlbum,
      artist: updatedArtist,
      album: updatedAlbum,
      song: updatedSong,
      imageFile: updatedImage,
    })
    .where(eq(tcgCards.id, target.id))
    .returning();

  const mapped = toMusicCard(saved);
  if (!mapped) {
    throw new Error("Failed to update the card in the database.");
  }
  return mapped;
}

export async function createMusicCard(input: {
  artist: string;
  album: string;
  song: string;
  imageFile: string;
}): Promise<MusicCard> {
  let artist = input.artist.trim().replace(/\s+/g, " ");
  let album = input.album.trim().replace(/\s+/g, " ");
  const song = input.song.trim().replace(/\s+/g, " ");
  const imageFile = input.imageFile.trim();

  if (!artist || !album || !song || !imageFile) {
    throw new Error("Artist, album, song, and image file are all required.");
  }

  // Match existing canonical artist & album capitalization if already present in catalog
  const existingCards = await getActiveMusicCards();
  const matchedArtist = existingCards.find(
    (c) => c.artist.toLowerCase() === artist.toLowerCase(),
  );
  if (matchedArtist) {
    artist = matchedArtist.artist;
  }

  const matchedAlbum = existingCards.find(
    (c) =>
      c.artist.toLowerCase() === artist.toLowerCase() &&
      c.album.toLowerCase() === album.toLowerCase(),
  );
  if (matchedAlbum) {
    album = matchedAlbum.album;
  }

  const baseId = slugifyCardId(artist, album, song) || "card-" + Date.now();
  const cardName = artist + " — " + song;

  const [created] = await db
    .insert(tcgCards)
    .values({
      id: baseId,
      name: cardName,
      description: song,
      rarity: "common",
      type: "Music",
      cardSet: album,
      power: 0,
      artist,
      album,
      song,
      stars: 1,
      imageFile,
      isActive: true,
    })
    .onConflictDoUpdate({
      target: tcgCards.id,
      set: {
        name: cardName,
        description: song,
        cardSet: album,
        artist,
        album,
        song,
        imageFile,
        isActive: true,
      },
    })
    .returning();

  const mapped = toMusicCard(created);
  if (!mapped) {
    throw new Error("Failed to save the new music card.");
  }
  return mapped;
}

export async function archiveMusicCard(cardId: string): Promise<void> {
  await db
    .update(tcgCards)
    .set({ isActive: false })
    .where(eq(tcgCards.id, cardId));
}

function rollStarsForSlot(slot: number): number {
  const roll = Math.random();

  if (slot < 3) {
    if (roll < 0.03) return 3;
    if (roll < 0.25) return 2;
    return 1;
  }

  // Rare slots (4 & 5): ~1 in 150 packs for 5★, ~1 in 30 packs for 4★
  if (roll < 0.00334) return 5;
  if (roll < 0.02015) return 4;
  if (roll < 0.20) return 3;
  if (roll < 0.55) return 2;
  return 1;
}

function pickWeightedCard(
  cards: MusicCard[],
  weights: number[],
): MusicCard {
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);
  if (totalWeight <= 0) {
    return cards[Math.floor(Math.random() * cards.length)];
  }
  let roll = Math.random() * totalWeight;
  for (let i = 0; i < cards.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return cards[i];
  }
  return cards[cards.length - 1];
}

function generatePack(
  cards: MusicCard[],
  ownedStatusByCardId?: Map<string, { owned: boolean; hasFiveStar: boolean }>,
): MusicCard[] {
  if (cards.length === 0) {
    throw new Error("No active music cards are available to put in a pack.");
  }

  const pickedInThisPack = new Map<string, number>();

  return Array.from({ length: 5 }, (_, slot) => {
    const weights = cards.map((card) => {
      const status = ownedStatusByCardId?.get(card.id);
      let weight = 1.0;
      if (!status || !status.owned) {
        weight = 1.5; // Gently boost unowned cards
      } else if (status.hasFiveStar) {
        weight = 0.45; // Reduce dupes for cards already at 5★
      }

      // Seasonal Christmas Collection cards are 4x rarer to pull
      if (card.album.trim().toLowerCase() === "christmas collection") {
        weight *= 0.25;
      }

      // Soft intra-pack anti-dupe so the same 5-card pack rarely repeats a song
      const packCount = pickedInThisPack.get(card.id) ?? 0;
      if (packCount > 0) {
        weight *= Math.pow(0.25, packCount);
      }
      return weight;
    });

    const baseCard = pickWeightedCard(cards, weights);
    pickedInThisPack.set(baseCard.id, (pickedInThisPack.get(baseCard.id) ?? 0) + 1);

    return {
      ...baseCard,
      stars: rollStarsForSlot(slot),
    };
  });
}


export async function getSortedCatalog(): Promise<MusicCard[]> {
  const cards = await getActiveMusicCards();
  return [...cards].sort((a, b) => {
    const groupA = getAlbumGroupArtist(a.artist, a.album);
    const groupB = getAlbumGroupArtist(b.artist, b.album);
    const artistCmp = groupA.localeCompare(groupB);
    if (artistCmp !== 0) return artistCmp;
    const albumCmp = a.album.localeCompare(b.album);
    if (albumCmp !== 0) return albumCmp;
    const idxA = getTrackOrderIndex(a.artist, a.album, a.song);
    const idxB = getTrackOrderIndex(b.artist, b.album, b.song);
    if (idxA !== idxB) return idxA - idxB;
    return a.song.localeCompare(b.song);
  });
}

let activeCardsCache: { cards: MusicCard[]; expiresAt: number } | null = null;

const cardsAssetDir = path.resolve(process.cwd(), "assets/cards");
export async function persistAssetFile(subdir: "cards" | "mats", fileName: string, buffer: Buffer): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS tcg_persisted_assets (
      file_name TEXT PRIMARY KEY,
      subdir TEXT NOT NULL,
      data_base64 TEXT NOT NULL
    )
  `);
  const b64 = buffer.toString("base64");
  await db.execute(sql`
    INSERT INTO tcg_persisted_assets (file_name, subdir, data_base64)
    VALUES (${fileName}, ${subdir}, ${b64})
    ON CONFLICT (file_name) DO UPDATE SET subdir = EXCLUDED.subdir, data_base64 = EXCLUDED.data_base64
  `);
}

export async function restorePersistedAssets(): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS tcg_persisted_assets (
      file_name TEXT PRIMARY KEY,
      subdir TEXT NOT NULL,
      data_base64 TEXT NOT NULL
    )
  `);
  const res = await db.execute(sql`SELECT file_name, subdir, data_base64 FROM tcg_persisted_assets`);
  const rows = (res.rows ?? res) as Array<{ file_name: string; subdir: string; data_base64: string }>;
  for (const r of rows) {
    const dir = path.resolve(process.cwd(), "assets", r.subdir === "mats" ? "mats" : "cards");
    fs.mkdirSync(dir, { recursive: true });
    const fullPath = path.join(dir, r.file_name);
    if (!fs.existsSync(fullPath)) {
      fs.writeFileSync(fullPath, Buffer.from(r.data_base64, "base64"));
    }
  }
}

export async function getActiveMusicCards(): Promise<MusicCard[]> {
  if (activeCardsCache && Date.now() < activeCardsCache.expiresAt) {
    return activeCardsCache.cards;
  }
  const rows = await db
    .select()
    .from(tcgCards)
    .where(eq(tcgCards.isActive, true));
  return rows
    .map(toMusicCard)
    .filter((card): card is MusicCard => card !== null && fs.existsSync(path.join(cardsAssetDir, card.imageFile)))
    .sort(
      (a, b) =>
        a.artist.localeCompare(b.artist) ||
        a.album.localeCompare(b.album) ||
        a.song.localeCompare(b.song),
    );
  const sorted = rows
    .map(toMusicCard)
    .filter((card): card is MusicCard => card !== null)
    .sort(
      (a, b) =>
        a.artist.localeCompare(b.artist) ||
        a.album.localeCompare(b.album) ||
        a.song.localeCompare(b.song),
    );
  activeCardsCache = { cards: sorted, expiresAt: Date.now() + 5 * 60 * 1000 };
  return sorted;
}

export async function getPlayerBalance(
  discordUserId: string,
  username: string,
): Promise<PlayerBalance> {
  const now = new Date();

  return db.transaction(async (transaction) => {
    await transaction
      .insert(tcgPlayers)
      .values({
        discordUserId,
        username,
        credits: DEFAULT_CREDITS,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: tcgPlayers.discordUserId,
        set: { username },
      });

    const [player] = await transaction
      .select()
      .from(tcgPlayers)
      .where(eq(tcgPlayers.discordUserId, discordUserId))
      .for("update");

    if (!player) {
      throw new Error("Could not load the player account.");
    }

    const refill = calculateHourlyRefill(player.credits, player.updatedAt, now);

    if (refill.changed) {
      await transaction
        .update(tcgPlayers)
        .set({
          credits: refill.credits,
          updatedAt: refill.updatedAt,
        })
        .where(eq(tcgPlayers.discordUserId, discordUserId));
    }

    return {
      credits: refill.credits,
      maxRefillCredits: MAX_REFILL_CREDITS,
      refillAmount: REFILL_AMOUNT,
      nextRefillAt: refill.nextRefillAt,
      currencyName: CURRENCY_NAME,
    };
  });
}

export async function openPack(discordUserId: string, username: string) {
  const ownedRows = await db
    .select({
      cardId: tcgPlayerCards.cardId,
      stars: tcgPlayerCards.stars,
      quantity: tcgPlayerCards.quantity,
    })
    .from(tcgPlayerCards)
    .where(
      and(
        eq(tcgPlayerCards.discordUserId, discordUserId),
        eq(tcgPlayerCards.special, false),
        gt(tcgPlayerCards.quantity, 0),
      ),
    );
  const ownedStatus = new Map<string, { owned: boolean; hasFiveStar: boolean }>();
  for (const row of ownedRows) {
    const prev = ownedStatus.get(row.cardId) ?? { owned: false, hasFiveStar: false };
    ownedStatus.set(row.cardId, {
      owned: true,
      hasFiveStar: prev.hasFiveStar || row.stars >= 5,
    });
  }
  const pack = generatePack((await getActiveMusicCards()).filter((c) => !c.special && !c.imageFile?.startsWith("album-mastery-") && !c.id.startsWith("exclusive-")), ownedStatus);
  const now = new Date();

  const result = await db.transaction(async (transaction) => {
    await transaction
      .insert(tcgPlayers)
      .values({
        discordUserId,
        username,
        credits: DEFAULT_CREDITS,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: tcgPlayers.discordUserId,
        set: { username },
      });

    const [player] = await transaction
      .select()
      .from(tcgPlayers)
      .where(eq(tcgPlayers.discordUserId, discordUserId))
      .for("update");

    if (!player) {
      throw new Error("Could not load the player account.");
    }

    const refill = calculateHourlyRefill(player.credits, player.updatedAt, now);

    if (refill.credits < PACK_COST) {
      if (refill.changed) {
        await transaction
          .update(tcgPlayers)
          .set({
            credits: refill.credits,
            updatedAt: refill.updatedAt,
          })
          .where(eq(tcgPlayers.discordUserId, discordUserId));
      }
      throw new NotEnoughCreditsError(refill.credits, refill.nextRefillAt);
    }

    const remainingCredits = refill.credits - PACK_COST;
    const nextUpdatedAt =
      refill.credits >= MAX_REFILL_CREDITS &&
      remainingCredits < MAX_REFILL_CREDITS
        ? now
        : refill.updatedAt;

    const nextRefillAt =
      remainingCredits < MAX_REFILL_CREDITS
      ? new Date(nextUpdatedAt.getTime() + REFILL_INTERVAL_MS)
      : null;
      const [updatedPlayer] = await transaction
      .update(tcgPlayers)
      .set({
      credits: remainingCredits,
      updatedAt: nextUpdatedAt,
      })
      .where(eq(tcgPlayers.discordUserId, discordUserId))
      .returning({ credits: tcgPlayers.credits });
      if (Math.random() < 0.003 && pack.length > 0) {
        const grpRes = await transaction.execute(sql`SELECT COALESCE(e.group_id, e.card_id) AS group_id FROM tcg_exclusives e JOIN tcg_cards c ON c.id = e.card_id WHERE e.minted_count < e.max_copies AND c.is_active = true AND NOT EXISTS (SELECT 1 FROM tcg_exclusive_claims cl WHERE cl.card_id = COALESCE(e.group_id, e.card_id) AND cl.discord_user_id = ${discordUserId}) GROUP BY COALESCE(e.group_id, e.card_id) ORDER BY RANDOM() LIMIT 1`);
        const pickedGroup = (grpRes as any).rows?.[0]?.group_id;
        const exRes = pickedGroup ? await transaction.execute(sql`SELECT e.card_id, COALESCE(e.group_id, e.card_id) AS group_id, e.max_copies, e.minted_count, c.name, c.artist, c.album, c.song, c.description, c.stars, c.image_file FROM tcg_exclusives e JOIN tcg_cards c ON c.id = e.card_id WHERE COALESCE(e.group_id, e.card_id) = ${pickedGroup} AND e.minted_count < e.max_copies AND c.is_active = true ORDER BY e.card_id ASC LIMIT 1 FOR UPDATE OF e`) : null;
        const exRow = (exRes as any)?.rows?.[0];
        if (exRow) {
          const serialMatch = String(exRow.card_id).match(/-([0-9]+)$/);
          const claimSerial = serialMatch ? Number(serialMatch[1]) : 1;
          await transaction.execute(sql`UPDATE tcg_exclusives SET minted_count = minted_count + 1 WHERE card_id = ${exRow.card_id}`);
          await transaction.execute(sql`INSERT INTO tcg_exclusive_claims (card_id, discord_user_id, serial_number) VALUES (${exRow.group_id}, ${discordUserId}, ${claimSerial})`);
          pack[pack.length - 1] = { id: exRow.card_id, name: exRow.name, artist: exRow.artist, album: exRow.album, song: exRow.song, description: exRow.description, stars: 1, imageFile: exRow.image_file, special: false };
        }
      }
      for (const card of pack) {
      await transaction
      .insert(tcgPlayerCards)
      .values({
      discordUserId,
      cardId: card.id,
      stars: card.stars,
      quantity: 1,
      special: false,
      })
      .onConflictDoUpdate({
      target: [
      tcgPlayerCards.discordUserId,
      tcgPlayerCards.cardId,
      tcgPlayerCards.stars,
      tcgPlayerCards.special,
      ],
      set: { quantity: sql.raw('"tcg_player_cards"."quantity" + 1') },
      });
      }
      return { credits: updatedPlayer.credits, nextRefillAt };
      });
      return {
      cards: pack,
      credits: result.credits,
      cost: PACK_COST,
      currencyName: CURRENCY_NAME,
      nextRefillAt: result.nextRefillAt,
      };
      }
      export async function getCollection(
  discordUserId: string,
): Promise<OwnedCard[]> {
  const rows = await db
    .select({
      id: tcgCards.id,
      name: tcgCards.name,
      artist: tcgCards.artist,
      album: tcgCards.album,
      song: tcgCards.song,
      stars: tcgPlayerCards.stars,
      imageFile: tcgCards.imageFile,
      quantity: tcgPlayerCards.quantity,
      special: tcgPlayerCards.special,
    })
    .from(tcgPlayerCards)
    .innerJoin(tcgCards, eq(tcgPlayerCards.cardId, tcgCards.id))
    .where(
      and(
        eq(tcgPlayerCards.discordUserId, discordUserId),
        gt(tcgPlayerCards.quantity, 0),
        sql.raw('("tcg_cards"."is_active" = true OR "tcg_player_cards"."special" = true)'),
      ),
    )
    .orderBy(
      sql.raw('"tcg_player_cards"."special" DESC'),
      tcgCards.artist,
      tcgCards.album,
      tcgCards.song,
      tcgPlayerCards.stars,
    );
      return rows.filter(
      (
      row,
      ): row is typeof row & {
      artist: string;
      album: string;
      song: string;
      imageFile: string;
      } =>
      Boolean(
      row.artist &&
      row.album &&
      row.song &&
      row.imageFile &&
      row.stars >= 1 &&
      row.stars <= 5,
      ),
      ) as OwnedCard[];
      }
      export async function getMergeableCards(
      discordUserId: string,
      ): Promise<OwnedCard[]> {
      const rows = await db
      .select({
      id: tcgCards.id,
      name: tcgCards.name,
      artist: tcgCards.artist,
      album: tcgCards.album,
      song: tcgCards.song,
      stars: tcgPlayerCards.stars,
      imageFile: tcgCards.imageFile,
      quantity: tcgPlayerCards.quantity,
      })
      .from(tcgPlayerCards)
      .innerJoin(tcgCards, eq(tcgPlayerCards.cardId, tcgCards.id))
      .where(
      and(
      eq(tcgPlayerCards.discordUserId, discordUserId),
      eq(tcgCards.isActive, true),
      gt(tcgPlayerCards.quantity, 1),
      lt(tcgPlayerCards.stars, 5),
      ),
      )
      .orderBy(
      tcgCards.artist,
      tcgCards.album,
      tcgCards.song,
      tcgPlayerCards.stars,
      );
      return rows.filter(
      (
      row,
      ): row is typeof row & {
      artist: string;
      album: string;
      song: string;
      imageFile: string;
      } =>
      Boolean(
      row.artist &&
      row.album &&
      row.song &&
      row.imageFile &&
      row.stars >= 1 &&
      row.stars <= 4 &&
      row.quantity >= getMergeRequiredCopies(row.stars),
      ),
      ) as OwnedCard[];
      }
      export function getMergeRequiredCopies(fromStars: number): number {
  if (fromStars === 1) return 2;
  if (fromStars === 2) return 3;
  if (fromStars === 3) return 4;
  if (fromStars === 4) return 5;
  return 2;
}

function getMergeCreditReward(fromStars: number): number {
  if (fromStars >= 1 && fromStars <= 4) return fromStars;
  return 0;
}

export async function mergeCardCopies(
  discordUserId: string,
  cardId: string,
  fromStars: number,
): Promise<{
  upgradedCard: OwnedCard;
  remainingSourceQuantity: number;
  creditsEarned: number;
  newBalance: number;
}> {
  if (!Number.isInteger(fromStars) || fromStars < 1 || fromStars > 4) {
    throw new MergeError("Only <:1star:1574822076018204814> through <:4star:1574822240543834223> cards can be merged.");
  }
  return db.transaction(async (transaction) => {
      const [cardInfo] = await transaction
      .select()
      .from(tcgCards)
      .where(and(eq(tcgCards.id, cardId), eq(tcgCards.isActive, true)));
      if (
      !cardInfo ||
      !cardInfo.artist ||
      !cardInfo.album ||
      !cardInfo.song ||
      !cardInfo.imageFile
      ) {
      throw new MergeError("That song card is no longer available.");
      }
      const [sourceStack] = await transaction
      .select()
      .from(tcgPlayerCards)
      .where(
      and(
      eq(tcgPlayerCards.discordUserId, discordUserId),
      eq(tcgPlayerCards.cardId, cardId),
      eq(tcgPlayerCards.stars, fromStars),
      eq(tcgPlayerCards.special, false),
      ),
      )
      .for("update");
      const requiredCopies = getMergeRequiredCopies(fromStars);
      if (!sourceStack || sourceStack.quantity < requiredCopies) {
      throw new MergeError(
      "You need at least " + requiredCopies + " copies of that " + fromStars + "★ card to merge.",
      );
      }
      const remainingSourceQuantity = sourceStack.quantity - requiredCopies;
      if (remainingSourceQuantity === 0) {
      await transaction
      .delete(tcgPlayerCards)
      .where(
      and(
      eq(tcgPlayerCards.discordUserId, discordUserId),
      eq(tcgPlayerCards.cardId, cardId),
      eq(tcgPlayerCards.stars, fromStars),
      eq(tcgPlayerCards.special, false),
      ),
      );
      } else {
      await transaction
      .update(tcgPlayerCards)
      .set({ quantity: remainingSourceQuantity })
      .where(
      and(
      eq(tcgPlayerCards.discordUserId, discordUserId),
      eq(tcgPlayerCards.cardId, cardId),
      eq(tcgPlayerCards.stars, fromStars),
      eq(tcgPlayerCards.special, false),
      ),
      );
      }
      const targetStars = fromStars + 1;
      const [upgradedStack] = await transaction
      .insert(tcgPlayerCards)
      .values({
      discordUserId,
      cardId,
      stars: targetStars,
      quantity: 1,
      special: false,
      })
      .onConflictDoUpdate({
      target: [
      tcgPlayerCards.discordUserId,
      tcgPlayerCards.cardId,
      tcgPlayerCards.stars,
      tcgPlayerCards.special,
      ],
      set: { quantity: sql.raw('"tcg_player_cards"."quantity" + 1') },
      })
      .returning({ quantity: tcgPlayerCards.quantity });

    const creditsEarned = getMergeCreditReward(fromStars);
    await transaction
      .insert(tcgPlayers)
      .values({
        discordUserId,
        username: "Player",
        credits: DEFAULT_CREDITS + creditsEarned,
        lastRefillAt: new Date(),
      })
      .onConflictDoUpdate({
        target: tcgPlayers.discordUserId,
        set: {
          credits: sql.raw('"tcg_players"."credits" + ' + creditsEarned),
        },
      });

    const [playerRow] = await transaction
      .select({ credits: tcgPlayers.credits })
      .from(tcgPlayers)
      .where(eq(tcgPlayers.discordUserId, discordUserId));

    return {
      upgradedCard: {
        id: cardInfo.id,
        name: cardInfo.name,
        artist: cardInfo.artist,
        album: cardInfo.album,
        song: cardInfo.song,
        stars: targetStars,
        imageFile: cardInfo.imageFile,
        quantity: upgradedStack?.quantity ?? 1,
      },
      remainingSourceQuantity,
      creditsEarned,
      newBalance: playerRow?.credits ?? creditsEarned,
    };
  });
}

export type MergeAllSummaryItem = {
  card: MusicCard;
  fromStars: number;
  toStars: number;
  upgradesCount: number;
};

export async function mergeAllCards(
  discordUserId: string,
): Promise<{
  totalMerges: number;
  summary: MergeAllSummaryItem[];
  creditsEarned: number;
  newBalance: number;
}> {
  return db.transaction(async (transaction) => {
    const ownedRows = await transaction
      .select({
        cardId: tcgPlayerCards.cardId,
        stars: tcgPlayerCards.stars,
        quantity: tcgPlayerCards.quantity,
      })
      .from(tcgPlayerCards)
      .innerJoin(tcgCards, eq(tcgPlayerCards.cardId, tcgCards.id))
      .where(
        and(
          eq(tcgPlayerCards.discordUserId, discordUserId),
          eq(tcgCards.isActive, true),
          eq(tcgPlayerCards.special, false),
          gt(tcgPlayerCards.quantity, 0),
        ),
      )
      .for("update");

    if (ownedRows.length === 0) {
      return { totalMerges: 0, summary: [], creditsEarned: 0, newBalance: 0 };
    }

    const activeCards = await transaction
      .select()
      .from(tcgCards)
      .where(eq(tcgCards.isActive, true));

    const cardMap = new Map<string, MusicCard>();
    for (const row of activeCards) {
      const mapped = toMusicCard(row);
      if (mapped) cardMap.set(mapped.id, mapped);
    }

    // Group quantities by cardId -> starTier
    const inventory = new Map<string, Map<number, number>>();
    for (const row of ownedRows) {
      if (!cardMap.has(row.cardId)) continue;
      let tiers = inventory.get(row.cardId);
      if (!tiers) {
        tiers = new Map<number, number>();
        inventory.set(row.cardId, tiers);
      }
      tiers.set(row.stars, (tiers.get(row.stars) ?? 0) + row.quantity);
    }

    let totalMerges = 0;
    const summary: MergeAllSummaryItem[] = [];

    // Cascade merges from 1★ up to 4★ per song
    for (const [cardId, tiers] of inventory.entries()) {
      const cardInfo = cardMap.get(cardId);
      if (!cardInfo) continue;

      for (let star = 1; star <= 4; star++) {
        const qty = tiers.get(star) ?? 0;
        const req = getMergeRequiredCopies(star);
        const upgrades = Math.floor(qty / req);
        if (upgrades > 0) {
          tiers.set(star, qty - upgrades * req);
          tiers.set(star + 1, (tiers.get(star + 1) ?? 0) + upgrades);
          totalMerges += upgrades;
          summary.push({
            card: { ...cardInfo, stars: star + 1 },
            fromStars: star,
            toStars: star + 1,
            upgradesCount: upgrades,
          });
        }
      }
    }

    if (totalMerges === 0) {
      return { totalMerges: 0, summary: [] };
    }

    // Write updated stacks back to DB
    for (const [cardId, tiers] of inventory.entries()) {
      for (const [star, finalQty] of tiers.entries()) {
        if (finalQty <= 0) {
          await transaction
            .delete(tcgPlayerCards)
            .where(
              and(
                eq(tcgPlayerCards.discordUserId, discordUserId),
                eq(tcgPlayerCards.cardId, cardId),
                eq(tcgPlayerCards.stars, star),
                eq(tcgPlayerCards.special, false),
              ),
            );
        } else {
          await transaction
            .insert(tcgPlayerCards)
            .values({
              discordUserId,
              cardId,
              stars: star,
              quantity: finalQty,
              special: false,
            })
            .onConflictDoUpdate({
              target: [
                tcgPlayerCards.discordUserId,
                tcgPlayerCards.cardId,
                tcgPlayerCards.stars,
                tcgPlayerCards.special,
              ],
              set: { quantity: finalQty },
            });
        }
      }
    }

    summary.sort(
      (a, b) =>
        b.toStars - a.toStars ||
        a.card.song.localeCompare(b.card.song),
    );

    const creditsEarned = summary.reduce(
      (sum, item) => sum + getMergeCreditReward(item.fromStars) * item.upgradesCount,
      0,
    );
    let newBalance = 0;
    if (creditsEarned > 0) {
      await transaction
        .insert(tcgPlayers)
        .values({
          discordUserId,
          username: "Player",
          credits: DEFAULT_CREDITS + creditsEarned,
          lastRefillAt: new Date(),
        })
        .onConflictDoUpdate({
          target: tcgPlayers.discordUserId,
          set: {
            credits: sql.raw('"tcg_players"."credits" + ' + creditsEarned),
          },
        });

      const [playerRow] = await transaction
        .select({ credits: tcgPlayers.credits })
        .from(tcgPlayers)
        .where(eq(tcgPlayers.discordUserId, discordUserId));
      newBalance = playerRow?.credits ?? creditsEarned;
    }

    return {
      totalMerges,
      summary,
      creditsEarned,
      newBalance,
    };
  });
}

export async function getAlbumProgress(
      discordUserId: string,
      ): Promise<AlbumProgress[]> {
      const [catalog, ownedCards] = await Promise.all([
      getActiveMusicCards(),
      db
      .select({ cardId: tcgPlayerCards.cardId })
      .from(tcgPlayerCards)
      .where(eq(tcgPlayerCards.discordUserId, discordUserId)),
      ]);
      const ownedCardIds = new Set(ownedCards.map((card) => card.cardId));
      const albums = new Map<string, AlbumProgress>();
      for (const card of catalog) {
      if (card.special || card.imageFile?.startsWith("album-mastery-")) continue;
      const groupArtist = getAlbumGroupArtist(card.artist, card.album);
      const key = groupArtist.trim().toLowerCase() + "\u0000" + card.album.trim().toLowerCase();
      const album = albums.get(key) ?? {
      artist: groupArtist,
      album: card.album,
      collectedSongs: 0,
      totalSongs: 0,
      };
      album.totalSongs += 1;
      if (ownedCardIds.has(card.id)) album.collectedSongs += 1;
      albums.set(key, album);
      }
      return [...albums.values()].sort(
      (first, second) =>
      first.artist.localeCompare(second.artist) ||
      first.album.localeCompare(second.album),
      );
      }
      
export type UnlockedAlbumCard = {
  id: string;
  artist: string;
  album: string;
  imageFile: string;
  creditsAwarded: number;
  newBalance: number;
};


export async function setAlbumMasteryCard(input: {
  artist: string;
  album: string;
  title?: string;
  imageFile: string;
}): Promise<MusicCard> {
  let artist = input.artist.trim().replace(/\s+/g, " ");
  let album = input.album.trim().replace(/\s+/g, " ");
  const imageFile = input.imageFile.trim();

  if (!artist || !album || !imageFile) {
    throw new Error("Artist, album, and image file are required.");
  }
  artist = getAlbumGroupArtist(artist, album);

  const existingCards = await getActiveMusicCards();
  const matchedArtist = existingCards.find(
    (c) => c.artist.toLowerCase() === artist.toLowerCase(),
  );
  if (matchedArtist) artist = matchedArtist.artist;

  const matchedAlbum = existingCards.find(
    (c) =>
      c.artist.toLowerCase() === artist.toLowerCase() &&
      c.album.toLowerCase() === album.toLowerCase(),
  );
  if (matchedAlbum) album = matchedAlbum.album;

  const displayTitle =
    input.title?.trim() || "<:album_completion:1575031920071540801> " + album + " (Album Card)";
  const masteryId =
    "album-mastery-" +
    (slugifyCardId(artist, album, "mastery") || Date.now().toString());
  const cardName = artist + " — " + album + " (Album Mastery)";

  const [saved] = await db
    .insert(tcgCards)
    .values({
      id: masteryId,
      name: cardName,
      description: "5★ Album Completion Reward for " + album,
      rarity: "legendary",
      type: "Album",
      cardSet: album,
      power: 0,
      artist,
      album,
      song: displayTitle,
      stars: 5,
      imageFile,
      isActive: false,
    })
    .onConflictDoUpdate({
      target: tcgCards.id,
      set: {
        name: cardName,
        description: "5★ Album Completion Reward for " + album,
        cardSet: album,
        artist,
        album,
        song: displayTitle,
        imageFile,
        isActive: false,
      },
    })
    .returning();

  if (!saved) {
    throw new Error("Failed to save the special album card.");
  }
  return {
    id: saved.id,
    name: saved.name,
    artist,
    album,
    song: displayTitle,
    stars: 5,
    imageFile,
  };
}

export async function checkAndGrantAlbumMastery(
  discordUserId: string,
): Promise<UnlockedAlbumCard[]> {
  const albums = await getDetailedAlbumCompletion(discordUserId);
  const completedFiveStar = albums.filter(
    (a) => a.totalSongs > 0 && a.completedStarTier >= 5,
  );

  if (completedFiveStar.length === 0) {
    return [];
  }

  const activeCatalog = await getActiveMusicCards();
  const newlyUnlocked: UnlockedAlbumCard[] = [];

  for (const album of completedFiveStar) {
    const masteryId =
      "album-mastery-" +
      (slugifyCardId(album.artist, album.album, "mastery") ||
        Date.now().toString());

    // Check if player already owns this special album card
    const [existing] = await db
      .select({ quantity: tcgPlayerCards.quantity })
      .from(tcgPlayerCards)
      .where(
        and(
          eq(tcgPlayerCards.discordUserId, discordUserId),
          eq(tcgPlayerCards.cardId, masteryId),
          eq(tcgPlayerCards.special, true),
        ),
      );

    if (existing && existing.quantity > 0) {
      continue;
    }

    // Check if admin already configured custom artwork/title for this album mastery card
    const [existingCardDef] = await db
      .select()
      .from(tcgCards)
      .where(eq(tcgCards.id, masteryId));

    const sampleTrack = activeCatalog.find(
      (c) =>
        c.artist.trim().toLowerCase() === album.artist.trim().toLowerCase() &&
        c.album.trim().toLowerCase() === album.album.trim().toLowerCase(),
    );
    const imageFile = existingCardDef?.imageFile || sampleTrack?.imageFile || "default.jpg";
    const displaySongTitle = existingCardDef?.song || "<:album_completion:1575031920071540801> " + album.album + " (Album Card)";

    await db
      .insert(tcgCards)
      .values({
        id: masteryId,
        name: album.artist + " — " + album.album + " (Album Mastery)",
        description: "5★ Album Completion Reward for " + album.album,
        rarity: "legendary",
        type: "Album",
        cardSet: album.album,
        power: 0,
        artist: album.artist,
        album: album.album,
        song: displaySongTitle,
        stars: 5,
        imageFile,
        isActive: false,
      })
      .onConflictDoNothing();

    await db
      .insert(tcgPlayerCards)
      .values({
        discordUserId,
        cardId: masteryId,
        stars: 5,
        quantity: 1,
        special: true,
      })
      .onConflictDoUpdate({
        target: [
          tcgPlayerCards.discordUserId,
          tcgPlayerCards.cardId,
          tcgPlayerCards.stars,
          tcgPlayerCards.special,
        ],
        set: { quantity: 1 },
      });

    const masteryBonus = 30;
    await db
      .insert(tcgPlayers)
      .values({
        discordUserId,
        username: "Player",
        credits: DEFAULT_CREDITS + masteryBonus,
        lastRefillAt: new Date(),
      })
      .onConflictDoUpdate({
        target: tcgPlayers.discordUserId,
        set: {
          credits: sql.raw('"tcg_players"."credits" + ' + masteryBonus),
        },
      });

    const [playerRow] = await db
      .select({ credits: tcgPlayers.credits })
      .from(tcgPlayers)
      .where(eq(tcgPlayers.discordUserId, discordUserId));

    newlyUnlocked.push({
      id: masteryId,
      artist: album.artist,
      album: album.album,
      imageFile,
      creditsAwarded: masteryBonus,
      newBalance: playerRow?.credits ?? masteryBonus,
    });
  }

  return newlyUnlocked;
}

const COMPILATION_ALBUMS: Record<string, string> = {
  "christmas collection": "Various Artists",
};

function getAlbumGroupArtist(artist: string, album: string): string {
  return COMPILATION_ALBUMS[normalizeTrackKey(album)] ?? artist;
}

const OFFICIAL_TRACKLISTS: Record<string, string[]> = {
  "the strokes|the new abnormal": [
    "the adults are talking",
    "selfless",
    "brooklyn bridge to chorus",
    "bad decisions",
    "eternal summer",
    "at the door",
    "why are sundays so depressing",
    "not the same anymore",
    "ode to the mets",
  ],
  "arctic monkeys|favourite worst nightmare": [
    "brianstorm",
    "teddy picker",
    "d is for dangerous",
    "balaclava",
    "fluorescent adolescent",
    "only ones who know",
    "do me a favour",
    "this house is a circus",
    "if you were there, beware",
    "the bad thing",
    "old yellow bricks",
    "505",
  ],
  "compilation|christmas collection": [
    "rockin' around the christmas tree",
    "jingle bell rock",
    "take me home (4 christmas)",
    "sleigh ride",
    "christmas time is here",
    "christmas tree farm",
    "last christmas",
    "the chipmunk song",
    "all i want for christmas is you",
    "santa baby",
    "have yourself a merry little christmas",
    "somewhere in my memory",
    "santa tell me",
    "underneath the tree",
    "it's beginning to look a lot like christmas",
    "snowman",
    "hedwig's theme",
    "merry christmas, please don't call",
  ],
  "abba|voulez-vous": [
    "as good as new",
    "voulez-vous",
    "i have a dream",
    "angeleyes",
    "the king has lost his crown",
    "does your mother know",
    "if it wasn't for the nights",
    "chiquitita",
    "lovers (live a little longer)",
    "kisses of fire",
    "summer night city",
    "lovelight",
    "gimme! gimme! gimme! (a man after midnight)",
  ],
  "laufey|bewitched": [
    "dreamer",
    "second best",
    "haunted",
    "must be love",
    "while you were sleeping",
    "lovesick",
    "california and me",
    "nocturne (interlude)",
    "promise",
    "from the start",
    "misty",
    "serendipity",
    "letter to my 13 year old self",
    "bewitched",
    "bored",
    "trouble",
    "it could happen to you",
    "goddess",
  ],
  "clairo|immunity": [
    "alewife",
    "impossible",
    "closer to you",
    "north",
    "bags",
    "softly",
    "sofia",
    "white flag",
    "feel something",
    "sinking",
    "i wouldn't ask you",
  ],
  "beyonce|lemonade": [
    "pray you catch me",
    "hold up",
    "don't hurt yourself",
    "sorry",
    "6 inch",
    "daddy lessons",
    "love drought",
    "sandcastles",
    "forward",
    "freedom",
    "all night",
    "formation",
    "sorry (original demo)",
  ],
  "olivia rodrigo|you seem pretty sad for a girl so in love": [
    "drop dead",
    "stupid song",
    "honeybee",
    "maggots for brains",
    "u + me = <3",
    "my way",
    "purple",
    "the cure",
    "begged",
    "what's wrong with me",
    "less",
    "expectations",
    "cigarette smoke",
    "never do",
  ],
  "gracie abrams|good riddance": [
    "best",
    "i know it won't work",
    "full machine",
    "where do we go now?",
    "i should hate you",
    "will you cry?",
    "amelie",
    "difficult",
    "this is what the drugs are for",
    "fault line",
    "the blue",
    "right now",
    "block me out",
    "unsteady",
    "405",
    "two people",
  ],
  "taylor swift|evermore": [
    "willow",
    "champagne problems",
    "gold rush",
    "'tis the damn season",
    "tolerate it",
    "no body, no crime",
    "happiness",
    "dorothea",
    "coney island",
    "ivy",
    "cowboy like me",
    "long story short",
    "marjorie",
    "closure",
    "evermore",
    "right where you left me",
    "it's time to go",
  ],
  "beabadoobee|this is how tomorrow moves": [
    "take a bite",
    "california",
    "one time",
    "real man",
    "tie my shoes",
    "girl song",
    "coming home",
    "ever seen",
    "a cruel affair",
    "post",
    "beaches",
    "everything i want",
    "the man who left too soon",
    "this is how it went",
  ],
};

function normalizeTrackKey(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u2018\u2019]/g, "'")
    .trim()
    .toLowerCase();
}

function getTrackOrderIndex(artist: string, album: string, song: string): number {
  const normAlbum = normalizeTrackKey(album);
  const compKey = "compilation|" + normAlbum;
  const key = normalizeTrackKey(artist) + "|" + normAlbum;
  const list = OFFICIAL_TRACKLISTS[compKey] ?? OFFICIAL_TRACKLISTS[key];
  if (!list) return Number.MAX_SAFE_INTEGER;
  const cleanSong = normalizeTrackKey(song)
    .replace(/\s+—\s+.+$/, "")
    .replace(/\s*(?:[\(\[]\s*(?:feat|ft|with)\.?\s+[^\)\]]+[\)\]]|\b(?:feat|ft)\.?\s+.+)$/gi, "")
    .trim();
  const idx = list.indexOf(cleanSong);
  return idx === -1 ? Number.MAX_SAFE_INTEGER : idx;
}

export type AlbumTrackProgress = {
  id: string;
  song: string;
  bestStars: number;
};

export type DetailedAlbumProgress = {
  artist: string;
  album: string;
  totalSongs: number;
  collectedSongs: number;
  completedStarTier: number;
  nextTargetStar: number | null;
  tracksRemainingForNext: number;
  tracks: AlbumTrackProgress[];
};

export async function getDetailedAlbumCompletion(
  discordUserId: string,
): Promise<DetailedAlbumProgress[]> {
  const [catalog, ownedRows] = await Promise.all([
    getActiveMusicCards(),
    db
      .select({
        cardId: tcgPlayerCards.cardId,
        stars: tcgPlayerCards.stars,
      })
      .from(tcgPlayerCards)
      .where(
        and(
          eq(tcgPlayerCards.discordUserId, discordUserId),
          gt(tcgPlayerCards.quantity, 0),
        ),
      ),
  ]);

  const maxStarsByCard = new Map<string, number>();
  for (const row of ownedRows) {
    const prev = maxStarsByCard.get(row.cardId) ?? 0;
    if (row.stars > prev) {
      maxStarsByCard.set(row.cardId, row.stars);
    }
  }

  const albums = new Map<string, DetailedAlbumProgress>();

  for (const card of catalog) {
    if (
      card.id.startsWith("album-mastery-") ||
      card.imageFile?.startsWith("album-mastery-") ||
      card.song.includes("(Album Card)")
    ) {
      continue;
    }
    const groupArtist = getAlbumGroupArtist(card.artist, card.album);
    const isCompilation = groupArtist !== card.artist;
    const key = groupArtist + "\u0000" + card.album;
    let entry = albums.get(key);
    if (!entry) {
      entry = {
        artist: groupArtist,
        album: card.album,
        totalSongs: 0,
        collectedSongs: 0,
        completedStarTier: 5,
        nextTargetStar: 1,
        tracksRemainingForNext: 0,
        tracks: [],
      };
      albums.set(key, entry);
    }

    const bestStar = maxStarsByCard.get(card.id) ?? 0;
    entry.totalSongs += 1;
    if (bestStar >= 1) {
      entry.collectedSongs += 1;
    }
    entry.completedStarTier = Math.min(entry.completedStarTier, bestStar);
    entry.tracks.push({
      id: card.id,
      song: isCompilation ? card.song + " — " + card.artist : card.song,
      bestStars: bestStar,
    });
  }

  for (const entry of albums.values()) {
    entry.tracks.sort((a, b) => {
      const idxA = getTrackOrderIndex(entry.artist, entry.album, a.song);
      const idxB = getTrackOrderIndex(entry.artist, entry.album, b.song);
      if (idxA !== idxB) return idxA - idxB;
      return 0; // Preserves database insertion order (createdAt) for new albums
    });
    if (entry.completedStarTier >= 5) {
      entry.nextTargetStar = null;
      entry.tracksRemainingForNext = 0;
    } else {
      const target = entry.completedStarTier + 1;
      entry.nextTargetStar = target;
      entry.tracksRemainingForNext = entry.tracks.filter(
        (t) => t.bestStars < target,
      ).length;
    }
  }

  return [...albums.values()].sort(
    (a, b) =>
      a.artist.localeCompare(b.artist) ||
      a.album.localeCompare(b.album),
  );
}

export async function closeDatabase(): Promise {
      await pool.end();
      }
      export {
      CURRENCY_NAME,
      DEFAULT_CREDITS,
      MAX_REFILL_CREDITS,
      PACK_COST,
      REFILL_AMOUNT,
      };
      export async function addCreditsAdmin(
      discordUserId: string,
      username: string,
      amount: number,
      ): Promise {
      const now = new Date();
      await db.transaction(async (transaction) => {
      await transaction
      .insert(tcgPlayers)
      .values({
      discordUserId,
      username: username || "Admin Granted",
      credits: DEFAULT_CREDITS,
      updatedAt: now,
      })
      .onConflictDoNothing();
      await transaction
      .update(tcgPlayers)
      .set({
      credits: sql.raw("credits + " + Math.trunc(amount)),
      })
      .where(eq(tcgPlayers.discordUserId, discordUserId));
      });
      }

export async function resetPlayerProgress(options: {
  discordUserId?: string;
  resetCredits?: boolean;
}): Promise<{ clearedAll: boolean; resetCredits: boolean }> {
  if (options.discordUserId) {
    await db
      .delete(tcgPlayerCards)
      .where(eq(tcgPlayerCards.discordUserId, options.discordUserId));

    if (options.resetCredits) {
      await db
        .update(tcgPlayers)
        .set({
          credits: DEFAULT_CREDITS,
          lastRefillAt: new Date(),
        })
        .where(eq(tcgPlayers.discordUserId, options.discordUserId));
    }

    return { clearedAll: false, resetCredits: Boolean(options.resetCredits) };
  }

  // Global reset: clear all player inventories while preserving card catalog & album definitions
  await db.delete(tcgPlayerCards);

  if (options.resetCredits) {
    await db.update(tcgPlayers).set({
      credits: DEFAULT_CREDITS,
      lastRefillAt: new Date(),
    });
  }

  return { clearedAll: true, resetCredits: Boolean(options.resetCredits) };
}


export const SHOP_CARD_PRICE = 100;
export const SHOP_ROTATION_MS = 5 * 24 * 60 * 60 * 1000;

function seededShuffle<T>(items: T[], seed: number): T[] {
  const arr = [...items];
  let s = (seed ^ 0x9e3779b9) >>> 0;
  for (let i = arr.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export async function getFeaturedShop(nowMs: number = Date.now()): Promise<{
  rotationIndex: number;
  nextRotationAt: Date;
  price: number;
  cards: MusicCard[];
}> {
  const rotationIndex = Math.floor(nowMs / SHOP_ROTATION_MS);
  const nextRotationAt = new Date((rotationIndex + 1) * SHOP_ROTATION_MS);
  const activeCards = (await getActiveMusicCards()).filter((c) => !c.special && !c.imageFile?.startsWith("album-mastery-") && !c.id.startsWith("exclusive-"));
  const shuffled = seededShuffle(activeCards, rotationIndex);
  const featured = shuffled.slice(0, 5).map((card) => ({
    ...card,
    stars: 5,
  }));

  return {
    rotationIndex,
    nextRotationAt,
    price: SHOP_CARD_PRICE,
    cards: featured,
  };
}

export async function buyFeaturedShopCard(
  discordUserId: string,
  username: string,
  cardId: string,
  nowMs: number = Date.now(),
): Promise<{
  purchasedCard: OwnedCard;
  creditsSpent: number;
  newBalance: number;
}> {
  const shop = await getFeaturedShop(nowMs);
  const featured = shop.cards.find((c) => c.id === cardId);
  if (!featured) {
    throw new Error("That card is no longer in the current 5-day shop rotation.");
  }

  return db.transaction(async (transaction) => {
    await transaction
      .insert(tcgPlayers)
      .values({
        discordUserId,
        username,
        credits: DEFAULT_CREDITS,
        updatedAt: new Date(nowMs),
      })
      .onConflictDoUpdate({
        target: tcgPlayers.discordUserId,
        set: { username },
      });

    const [player] = await transaction
      .select()
      .from(tcgPlayers)
      .where(eq(tcgPlayers.discordUserId, discordUserId))
      .for("update");

    if (!player) {
      throw new Error("Could not load your player account.");
    }

    const refill = calculateHourlyRefill(player.credits, player.updatedAt, new Date(nowMs));
    const currentCredits = refill.credits;

    if (currentCredits < SHOP_CARD_PRICE) {
      throw new NotEnoughCreditsError(
        "You need " +
          SHOP_CARD_PRICE +
          " " +
          CURRENCY_NAME +
          " to buy a featured <:5star:1574822266020040807> card (you currently have " +
          currentCredits +
          ").",
      );
    }

    const newBalance = currentCredits - SHOP_CARD_PRICE;
    await transaction
      .update(tcgPlayers)
      .set({
        credits: newBalance,
        updatedAt: refill.changed ? refill.updatedAt : player.updatedAt,
      })
      .where(eq(tcgPlayers.discordUserId, discordUserId));

    const [upserted] = await transaction
      .insert(tcgPlayerCards)
      .values({
        discordUserId,
        cardId: featured.id,
        stars: 5,
        quantity: 1,
        special: false,
      })
      .onConflictDoUpdate({
        target: [
          tcgPlayerCards.discordUserId,
          tcgPlayerCards.cardId,
          tcgPlayerCards.stars,
          tcgPlayerCards.special,
        ],
        set: {
          quantity: sql.raw('"tcg_player_cards"."quantity" + 1'),
        },
      })
      .returning({ quantity: tcgPlayerCards.quantity });

    return {
      purchasedCard: {
        ...featured,
        stars: 5,
        quantity: upserted?.quantity ?? 1,
      },
      creditsSpent: SHOP_CARD_PRICE,
      newBalance,
    };
  });
}


export type ShowcaseSlotItem = {
  slot: number;
  card: OwnedCard | null;
};

export type ShowcaseMat = {
  id: string;
  name: string;
  price: number;
  imageFile: string;
  customContainers: boolean;
};

export type ShowcaseStarPosition = "top" | "left";

export type PlayerShowcase = {
  matTheme: string;
  matInfo: ShowcaseMat | null;
  starPosition: ShowcaseStarPosition;
  slots: ShowcaseSlotItem[];
};

let showcaseStarColReady = false;
async function ensureShowcaseStarPositionColumn(): Promise<void> {
  if (showcaseStarColReady) return;
  await db.execute(sql`
    ALTER TABLE tcg_player_showcase
    ADD COLUMN IF NOT EXISTS star_position TEXT NOT NULL DEFAULT 'top'
  `);
  showcaseStarColReady = true;
}

export async function getPlayerShowcase(
  discordUserId: string,
): Promise<PlayerShowcase> {
  await ensureShowcaseStarPositionColumn();
  const [collection, savedResult] = await Promise.all([
    getCollection(discordUserId),
    db.execute(sql`
      SELECT slot, card_id, stars, mat_theme, star_position
      FROM tcg_player_showcase
      WHERE discord_user_id = ${discordUserId}
      ORDER BY slot ASC
    `),
  ]);

  const rows = (savedResult.rows ?? savedResult) as Array<{
    slot: number;
    card_id: string;
    stars: number;
    mat_theme?: string;
    star_position?: string;
  }>;

  const ownedMap = new Map<string, OwnedCard>();
  for (const item of collection) {
    ownedMap.set(item.id + ":" + item.stars, item);
  }

  let matTheme = "plain";
  const bySlot = new Map<number, OwnedCard | null>();

  for (const r of rows) {
    if (r.mat_theme) matTheme = r.mat_theme;
    const slotNum = Number(r.slot);
    if (slotNum >= 1 && slotNum <= 3) {
      const owned = ownedMap.get(r.card_id + ":" + Number(r.stars)) ?? null;
      bySlot.set(slotNum, owned);
    }
  }

  const matInfo = matTheme !== "plain" ? await getShowcaseMatById(matTheme) : null;
  const resolvedTheme = matInfo ? matInfo.id : "plain";

  return {
    matTheme: resolvedTheme,
    matInfo,
    starPosition: rows.some((r) => r.star_position === "left") ? "left" : "top",
    slots: Array.of(1, 2, 3).map((slot) => ({
      slot,
      card: bySlot.get(slot) ?? null,
    })),
  };
}

export async function setPlayerShowcaseSlot(
  discordUserId: string,
  slot: number,
  selection: { cardId: string; stars: number } | null,
): Promise<PlayerShowcase> {
  if (!Number.isInteger(slot) || slot < 1 || slot > 3) {
    throw new Error("Showcase slot must be 1, 2, or 3.");
  }

  if (!selection) {
    await db.execute(sql`
      DELETE FROM tcg_player_showcase
      WHERE discord_user_id = ${discordUserId} AND slot = ${slot}
    `);
    return getPlayerShowcase(discordUserId);
  }

  const collection = await getCollection(discordUserId);
  const owned = collection.find(
    (c) => c.id === selection.cardId && c.stars === selection.stars && c.quantity > 0,
  );
  if (!owned) {
    throw new Error("You no longer own that card at that star tier.");
  }

  const dupCheckRes = await db.execute(sql`
    SELECT slot FROM tcg_player_showcase
    WHERE discord_user_id = ${discordUserId}
      AND slot IN (1, 2, 3)
      AND slot <> ${slot}
      AND card_id = ${selection.cardId}
    LIMIT 1
  `);
  const dupRows = (dupCheckRes.rows ?? dupCheckRes) as Array<{ slot: number }>;
  if (dupRows.length > 0) {
    throw new Error("That song card is already equipped in Slot " + dupRows[0].slot + "!");
  }

  await ensureShowcaseStarPositionColumn();
  const existingThemeRes = await db.execute(sql`
    SELECT mat_theme, star_position FROM tcg_player_showcase
    WHERE discord_user_id = ${discordUserId}
    LIMIT 1
  `);
  const existingRows = (existingThemeRes.rows ?? existingThemeRes) as Array<{ mat_theme?: string; star_position?: string }>;
  const currentTheme = existingRows.at(0)?.mat_theme || "plain";
  const currentStarPos = existingRows.at(0)?.star_position === "left" ? "left" : "top";

  await db.execute(sql`
    INSERT INTO tcg_player_showcase (discord_user_id, slot, card_id, stars, mat_theme, star_position)
    VALUES (${discordUserId}, ${slot}, ${selection.cardId}, ${selection.stars}, ${currentTheme}, ${currentStarPos})
    ON CONFLICT (discord_user_id, slot)
    DO UPDATE SET card_id = EXCLUDED.card_id, stars = EXCLUDED.stars
  `);

  return getPlayerShowcase(discordUserId);
}


export async function togglePlayerShowcaseStarPosition(
  discordUserId: string,
): Promise<PlayerShowcase> {
  await ensureShowcaseStarPositionColumn();
  const current = await getPlayerShowcase(discordUserId);
  const nextPos: ShowcaseStarPosition = current.starPosition === "left" ? "top" : "left";

  const existing = await db.execute(sql`
    SELECT slot FROM tcg_player_showcase
    WHERE discord_user_id = ${discordUserId}
  `);
  const rows = (existing.rows ?? existing) as Array<{ slot: number }>;

  if (rows.length === 0) {
    await db.execute(sql`
      INSERT INTO tcg_player_showcase (discord_user_id, slot, card_id, stars, mat_theme, star_position)
      VALUES (${discordUserId}, 0, '', 0, 'plain', ${nextPos})
      ON CONFLICT (discord_user_id, slot)
      DO UPDATE SET star_position = EXCLUDED.star_position
    `);
  } else {
    await db.execute(sql`
      UPDATE tcg_player_showcase
      SET star_position = ${nextPos}
      WHERE discord_user_id = ${discordUserId}
    `);
  }

  return getPlayerShowcase(discordUserId);
}

export async function createShowcaseMat(input: {
  name: string;
  price: number;
  imageFile: string;
  customContainers?: boolean;
}): Promise<ShowcaseMat> {
  const name = input.name.trim().replace(/\s+/g, " ");
  const price = Math.max(0, Math.floor(input.price));
  const imageFile = input.imageFile.trim();
  const customContainers = input.customContainers ?? true;

  if (!name || !imageFile) {
    throw new Error("Mat name and image file are required.");
  }

  const baseSlug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "mat";
  const id = "mat-" + baseSlug + "-" + Date.now().toString(36);

  await db.execute(sql`
    INSERT INTO tcg_showcase_mats (id, name, price, image_file, custom_containers, is_active)
    VALUES (${id}, ${name}, ${price}, ${imageFile}, ${customContainers}, true)
  `);

  return { id, name, price, imageFile, customContainers };
}

export async function getActiveShowcaseMats(): Promise<ShowcaseMat[]> {
  const res = await db.execute(sql`
    SELECT id, name, price, image_file, custom_containers
    FROM tcg_showcase_mats
    WHERE is_active = true
    ORDER BY price ASC, name ASC
  `);
  const rows = (res.rows ?? res) as Array<{
    id: string;
    name: string;
    price: number;
    image_file: string;
    custom_containers: boolean;
  }>;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    price: Number(r.price),
    imageFile: r.image_file,
    customContainers: Boolean(r.custom_containers),
  }));
}

export async function getShowcaseMatById(matId: string): Promise<ShowcaseMat | null> {
  const res = await db.execute(sql`
    SELECT id, name, price, image_file, custom_containers
    FROM tcg_showcase_mats
    WHERE id = ${matId} AND is_active = true
    LIMIT 1
  `);
  const rows = (res.rows ?? res) as Array<{
    id: string;
    name: string;
    price: number;
    image_file: string;
    custom_containers: boolean;
  }>;
  const r = rows.at(0);
  if (!r) return null;
  return {
    id: r.id,
    name: r.name,
    price: Number(r.price),
    imageFile: r.image_file,
    customContainers: Boolean(r.custom_containers),
  };
}

export async function getOwnedShowcaseMatIds(discordUserId: string): Promise<Set<string>> {
  const res = await db.execute(sql`
    SELECT mat_id FROM tcg_player_mats
    WHERE discord_user_id = ${discordUserId}
  `);
  const rows = (res.rows ?? res) as Array<{ mat_id: string }>;
  return new Set(rows.map((r) => r.mat_id));
}

export async function buyShowcaseMat(
  discordUserId: string,
  username: string,
  matId: string,
  nowMs: number = Date.now(),
): Promise<{
  mat: ShowcaseMat;
  creditsSpent: number;
  newBalance: number;
}> {
  const mat = await getShowcaseMatById(matId);
  if (!mat) {
    throw new Error("That showcase mat is no longer available.");
  }

  const owned = await getOwnedShowcaseMatIds(discordUserId);
  if (owned.has(mat.id)) {
    throw new Error("You already own the **" + mat.name + "** mat!");
  }

  return db.transaction(async (transaction) => {
    await transaction
      .insert(tcgPlayers)
      .values({
        discordUserId,
        username,
        credits: DEFAULT_CREDITS,
        updatedAt: new Date(nowMs),
      })
      .onConflictDoUpdate({
        target: tcgPlayers.discordUserId,
        set: { username },
      });

    const [player] = await transaction
      .select()
      .from(tcgPlayers)
      .where(eq(tcgPlayers.discordUserId, discordUserId))
      .for("update");

    if (!player) {
      throw new Error("Could not load your player account.");
    }

    const refill = calculateHourlyRefill(player.credits, player.updatedAt, new Date(nowMs));
    const currentCredits = refill.credits;

    if (currentCredits < mat.price) {
      throw new NotEnoughCreditsError(
        "You need " +
          mat.price +
          " " +
          CURRENCY_NAME +
          " to buy **" +
          mat.name +
          "** (you currently have " +
          currentCredits +
          ").",
      );
    }

    const newBalance = currentCredits - mat.price;
    await transaction
      .update(tcgPlayers)
      .set({
        credits: newBalance,
        updatedAt: refill.changed ? refill.updatedAt : player.updatedAt,
      })
      .where(eq(tcgPlayers.discordUserId, discordUserId));

    await transaction.execute(sql`
      INSERT INTO tcg_player_mats (discord_user_id, mat_id)
      VALUES (${discordUserId}, ${mat.id})
      ON CONFLICT DO NOTHING
    `);

    return {
      mat,
      creditsSpent: mat.price,
      newBalance,
    };
  });
}

export async function adminGrantShowcaseMat(
  discordUserId: string,
  matId: string,
): Promise<void> {
  await db.execute(sql`
    INSERT INTO tcg_player_mats (discord_user_id, mat_id)
    VALUES (${discordUserId}, ${matId})
    ON CONFLICT DO NOTHING
  `);
}

export async function setPlayerShowcaseMat(
  discordUserId: string,
  matId: string,
): Promise<PlayerShowcase> {
  if (matId !== "plain") {
    const owned = await getOwnedShowcaseMatIds(discordUserId);
    if (!owned.has(matId)) {
      throw new Error("You haven't unlocked that showcase mat yet. Buy it in /tcg shop!");
    }
  }

  const existing = await db.execute(sql`
    SELECT slot FROM tcg_player_showcase
    WHERE discord_user_id = ${discordUserId}
  `);
  const rows = (existing.rows ?? existing) as Array<{ slot: number }>;

  if (rows.length === 0) {
    await db.execute(sql`
      INSERT INTO tcg_player_showcase (discord_user_id, slot, card_id, stars, mat_theme)
      VALUES (${discordUserId}, 0, '', 0, ${matId})
      ON CONFLICT (discord_user_id, slot)
      DO UPDATE SET mat_theme = EXCLUDED.mat_theme
    `);
  } else {
    await db.execute(sql`
      UPDATE tcg_player_showcase
      SET mat_theme = ${matId}
      WHERE discord_user_id = ${discordUserId}
    `);
  }

  return getPlayerShowcase(discordUserId);
}


export async function updateShowcaseMat(input: {
  matId: string;
  name?: string;
  price?: number;
  imageFile?: string;
  customContainers?: boolean;
}): Promise<{ updated: ShowcaseMat; previousImageFile: string }> {
  const existing = await getShowcaseMatById(input.matId);
  if (!existing) {
    throw new Error("Could not find that showcase mat.");
  }

  const nextName =
    input.name !== undefined && input.name.trim().length > 0
      ? input.name.trim().replace(/\s+/g, " ")
      : existing.name;
  const nextPrice =
    input.price !== undefined && Number.isInteger(input.price) && input.price >= 0
      ? Math.floor(input.price)
      : existing.price;
  const nextImageFile =
    input.imageFile !== undefined && input.imageFile.trim().length > 0
      ? input.imageFile.trim()
      : existing.imageFile;
  const nextCustomContainers =
    input.customContainers !== undefined
      ? input.customContainers
      : existing.customContainers;

  await db.execute(sql`
    UPDATE tcg_showcase_mats
    SET
      name = ${nextName},
      price = ${nextPrice},
      image_file = ${nextImageFile},
      custom_containers = ${nextCustomContainers}
    WHERE id = ${existing.id}
  `);

  return {
    updated: {
      id: existing.id,
      name: nextName,
      price: nextPrice,
      imageFile: nextImageFile,
      customContainers: nextCustomContainers,
    },
    previousImageFile: existing.imageFile,
  };
}


export async function giftToPlayer(input: {
  senderId: string;
  senderUsername: string;
  recipientId: string;
  recipientUsername: string;
  cardSelection?: { cardId: string; stars: number } | null;
  creditsAmount?: number;
  nowMs?: number;
}): Promise<{
  giftedCard: {
    id: string;
    song: string;
    artist: string;
    album: string;
    stars: number;
    special: boolean;
  } | null;
  creditsGifted: number;
  senderNewBalance: number;
  recipientNewBalance: number;
}> {
  const {
    senderId,
    senderUsername,
    recipientId,
    recipientUsername,
    cardSelection = null,
    creditsAmount = 0,
    nowMs = Date.now(),
  } = input;

  if (senderId === recipientId) {
    throw new Error("You cannot send a gift to yourself.");
  }

  const cleanCredits = Math.floor(creditsAmount || 0);
  if (cleanCredits < 0) {
    throw new Error("Credit gift amount cannot be negative.");
  }

  if (!cardSelection && cleanCredits <= 0) {
    throw new Error("Choose a card and/or enter at least 1 credit to gift.");
  }

  return db.transaction(async (transaction) => {
    // Ensure both player rows exist
    await transaction
      .insert(tcgPlayers)
      .values({
        discordUserId: senderId,
        username: senderUsername,
        credits: DEFAULT_CREDITS,
        updatedAt: new Date(nowMs),
      })
      .onConflictDoUpdate({
        target: tcgPlayers.discordUserId,
        set: { username: senderUsername },
      });

    await transaction
      .insert(tcgPlayers)
      .values({
        discordUserId: recipientId,
        username: recipientUsername,
        credits: DEFAULT_CREDITS,
        updatedAt: new Date(nowMs),
      })
      .onConflictDoUpdate({
        target: tcgPlayers.discordUserId,
        set: { username: recipientUsername },
      });

    const [sender] = await transaction
      .select()
      .from(tcgPlayers)
      .where(eq(tcgPlayers.discordUserId, senderId))
      .for("update");

    const [recipient] = await transaction
      .select()
      .from(tcgPlayers)
      .where(eq(tcgPlayers.discordUserId, recipientId))
      .for("update");

    if (!sender || !recipient) {
      throw new Error("Could not load player accounts for gifting.");
    }

    const senderRefill = calculateHourlyRefill(sender.credits, sender.updatedAt, new Date(nowMs));
    const recipientRefill = calculateHourlyRefill(
      recipient.credits,
      recipient.updatedAt,
      new Date(nowMs),
    );

    let senderCredits = senderRefill.credits;
    let recipientCredits = recipientRefill.credits;

    if (cleanCredits > 0) {
      if (senderCredits < cleanCredits) {
        throw new NotEnoughCreditsError(
          "You only have " +
            senderCredits +
            " " +
            CURRENCY_NAME +
            " available to gift.",
        );
      }
      senderCredits -= cleanCredits;
      recipientCredits += cleanCredits;
    }

    await transaction
      .update(tcgPlayers)
      .set({
        credits: senderCredits,
        updatedAt: senderRefill.changed ? senderRefill.updatedAt : sender.updatedAt,
      })
      .where(eq(tcgPlayers.discordUserId, senderId));

    await transaction
      .update(tcgPlayers)
      .set({
        credits: recipientCredits,
        updatedAt: recipientRefill.changed ? recipientRefill.updatedAt : recipient.updatedAt,
      })
      .where(eq(tcgPlayers.discordUserId, recipientId));

    let giftedCardInfo: {
      id: string;
      song: string;
      artist: string;
      album: string;
      stars: number;
      special: boolean;
    } | null = null;

    if (cardSelection) {
      const [ownedRow] = await transaction
        .select()
        .from(tcgPlayerCards)
        .where(
          and(
            eq(tcgPlayerCards.discordUserId, senderId),
            eq(tcgPlayerCards.cardId, cardSelection.cardId),
            eq(tcgPlayerCards.stars, cardSelection.stars),
          ),
        )
        .for("update");

      if (!ownedRow || ownedRow.quantity <= 0) {
        throw new Error("You no longer own a copy of that card at that star rating.");
      }

      const [cardMeta] = await transaction.select().from(tcgCards).where(eq(tcgCards.id, cardSelection.cardId));
      if (!cardMeta) {
        throw new Error("That card could not be found in the catalog.");
      }

      const remainingQty = ownedRow.quantity - 1;
      if (remainingQty <= 0) {
        await transaction
          .delete(tcgPlayerCards)
          .where(
            and(
              eq(tcgPlayerCards.discordUserId, senderId),
              eq(tcgPlayerCards.cardId, cardSelection.cardId),
              eq(tcgPlayerCards.stars, cardSelection.stars),
            ),
          );

        // Clear showcase slot if sender just gifted their last copy of this card/star tier
        await transaction.execute(sql`
          DELETE FROM tcg_player_showcase
          WHERE discord_user_id = ${senderId}
            AND card_id = ${cardSelection.cardId}
            AND stars = ${cardSelection.stars}
        `);
      } else {
        await transaction
          .update(tcgPlayerCards)
          .set({ quantity: remainingQty })
          .where(
            and(
              eq(tcgPlayerCards.discordUserId, senderId),
              eq(tcgPlayerCards.cardId, cardSelection.cardId),
              eq(tcgPlayerCards.stars, cardSelection.stars),
            ),
          );
      }

      const [existingRecipientCard] = await transaction
        .select()
        .from(tcgPlayerCards)
        .where(
          and(
            eq(tcgPlayerCards.discordUserId, recipientId),
            eq(tcgPlayerCards.cardId, cardSelection.cardId),
            eq(tcgPlayerCards.stars, cardSelection.stars),
          ),
        )
        .for("update");

      if (existingRecipientCard) {
        await transaction
          .update(tcgPlayerCards)
          .set({ quantity: existingRecipientCard.quantity + 1 })
          .where(
            and(
              eq(tcgPlayerCards.discordUserId, recipientId),
              eq(tcgPlayerCards.cardId, cardSelection.cardId),
              eq(tcgPlayerCards.stars, cardSelection.stars),
            ),
          );
      } else {
        await transaction.insert(tcgPlayerCards).values({
          discordUserId: recipientId,
          cardId: cardSelection.cardId,
          stars: cardSelection.stars,
          quantity: 1,
          special: Boolean(cardMeta.special),
        });
      }

      giftedCardInfo = {
        id: cardMeta.id,
        song: cardMeta.song,
        artist: cardMeta.artist,
        album: cardMeta.album,
        stars: cardSelection.stars,
        special: Boolean(cardMeta.special),
      };
    }

    return {
      giftedCard: giftedCardInfo,
      creditsGifted: cleanCredits,
      senderNewBalance: senderCredits,
      recipientNewBalance: recipientCredits,
    };
  });
}


const cooldownExemptCache = new Set<string>();
let cooldownTableInitialized = false;

async function ensureCooldownExemptionTable(): Promise<void> {
  if (cooldownTableInitialized) return;
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS tcg_cooldown_exemptions (
      discord_user_id TEXT PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  const res = await db.execute(sql`SELECT discord_user_id FROM tcg_cooldown_exemptions`);
  const rows = (res.rows ?? res) as Array<{ discord_user_id: string }>;
  cooldownExemptCache.clear();
  for (const row of rows) {
    cooldownExemptCache.add(row.discord_user_id);
  }
  cooldownTableInitialized = true;
}

export async function isUserCooldownExempt(discordUserId: string): Promise<boolean> {
  await ensureCooldownExemptionTable();
  return cooldownExemptCache.has(discordUserId);
}

export async function toggleUserCooldown(
  discordUserId: string,
  explicitCooldownEnabled?: boolean,
): Promise<{ cooldownEnabled: boolean }> {
  await ensureCooldownExemptionTable();
  const currentlyExempt = cooldownExemptCache.has(discordUserId);
  const nextCooldownEnabled =
    explicitCooldownEnabled !== undefined ? explicitCooldownEnabled : currentlyExempt;

  if (nextCooldownEnabled) {
    await db.execute(sql`
      DELETE FROM tcg_cooldown_exemptions WHERE discord_user_id = ${discordUserId}
    `);
    cooldownExemptCache.delete(discordUserId);
  } else {
    await db.execute(sql`
      INSERT INTO tcg_cooldown_exemptions (discord_user_id)
      VALUES (${discordUserId})
      ON CONFLICT (discord_user_id) DO NOTHING
    `);
    cooldownExemptCache.add(discordUserId);
  }

  return { cooldownEnabled: nextCooldownEnabled };
}


export async function adminRemoveCardFromPlayer(input: {
  discordUserId: string;
  cardId: string;
  stars?: number;
  quantity?: number;
}): Promise<{
  card: { id: string; song: string; artist: string; album: string; special: boolean };
  stars: number;
  quantityRemoved: number;
  remainingQuantity: number;
}> {
  const { discordUserId, cardId, quantity = 1 } = input;
  const cleanQty = Math.max(1, Math.min(100, Math.floor(quantity)));

  return db.transaction(async (transaction) => {
    const [cardMeta] = await transaction
      .select()
      .from(tcgCards)
      .where(eq(tcgCards.id, cardId));

    if (!cardMeta) {
      throw new Error("Card could not be found in the database.");
    }

    const ownedRows = await transaction
      .select()
      .from(tcgPlayerCards)
      .where(
        and(
          eq(tcgPlayerCards.discordUserId, discordUserId),
          eq(tcgPlayerCards.cardId, cardId),
          ...(input.stars !== undefined ? [eq(tcgPlayerCards.stars, input.stars)] : []),
        ),
      )
      .for("update");

    const targetRow = ownedRows.sort((a, b) => b.stars - a.stars)[0];
    if (!targetRow || targetRow.quantity <= 0) {
      throw new Error("That player does not own that card" + (input.stars !== undefined ? " at " + input.stars + "★" : "") + ".");
    }

    const removed = Math.min(cleanQty, targetRow.quantity);
    const remaining = targetRow.quantity - removed;

    if (remaining <= 0) {
      await transaction
        .delete(tcgPlayerCards)
        .where(
          and(
            eq(tcgPlayerCards.discordUserId, discordUserId),
            eq(tcgPlayerCards.cardId, cardId),
            eq(tcgPlayerCards.stars, targetRow.stars),
          ),
        );
    } else {
      await transaction
        .update(tcgPlayerCards)
        .set({ quantity: remaining })
        .where(
          and(
            eq(tcgPlayerCards.discordUserId, discordUserId),
            eq(tcgPlayerCards.cardId, cardId),
            eq(tcgPlayerCards.stars, targetRow.stars),
          ),
        );
    }

    return {
      card: {
        id: cardMeta.id,
        song: cardMeta.song,
        artist: cardMeta.artist,
        album: cardMeta.album,
        special: Boolean(cardMeta.special),
      },
      stars: targetRow.stars,
      quantityRemoved: removed,
      remainingQuantity: remaining,
    };
  });
}

export async function adminGiveCardToPlayer(input: {
  discordUserId: string;
  username: string;
  cardId: string;
  stars?: number;
  quantity?: number;
}): Promise<{
  card: {
    id: string;
    song: string;
    artist: string;
    album: string;
    special: boolean;
  };
  stars: number;
  quantityAdded: number;
  newTotalQuantity: number;
}> {
  const { discordUserId, username, cardId, quantity = 1 } = input;
  const cleanQty = Math.max(1, Math.min(100, Math.floor(quantity)));

  return db.transaction(async (transaction) => {
    await transaction
      .insert(tcgPlayers)
      .values({
        discordUserId,
        username,
        credits: DEFAULT_CREDITS,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: tcgPlayers.discordUserId,
        set: { username },
      });

    const [cardMeta] = await transaction
      .select()
      .from(tcgCards)
      .where(eq(tcgCards.id, cardId));

    if (!cardMeta) {
      throw new Error("Card could not be found in the database.");
    }

    const isSpecial = Boolean(cardMeta.special);
    const resolvedStars = isSpecial
      ? 5
      : Math.max(1, Math.min(5, Math.floor(input.stars ?? 1)));

    const [existing] = await transaction
      .select()
      .from(tcgPlayerCards)
      .where(
        and(
          eq(tcgPlayerCards.discordUserId, discordUserId),
          eq(tcgPlayerCards.cardId, cardId),
          eq(tcgPlayerCards.stars, resolvedStars),
        ),
      )
      .for("update");

    let newTotalQuantity = cleanQty;
    if (existing) {
      newTotalQuantity = existing.quantity + cleanQty;
      await transaction
        .update(tcgPlayerCards)
        .set({ quantity: newTotalQuantity })
        .where(
          and(
            eq(tcgPlayerCards.discordUserId, discordUserId),
            eq(tcgPlayerCards.cardId, cardId),
            eq(tcgPlayerCards.stars, resolvedStars),
          ),
        );
    } else {
      await transaction.insert(tcgPlayerCards).values({
        discordUserId,
        cardId,
        stars: resolvedStars,
        quantity: cleanQty,
        special: isSpecial,
      });
    }

    return {
      card: {
        id: cardMeta.id,
        song: cardMeta.song,
        artist: cardMeta.artist,
        album: cardMeta.album,
        special: isSpecial,
      },
      stars: resolvedStars,
      quantityAdded: cleanQty,
      newTotalQuantity,
    };
  });
}

export function getQuicksellValue(stars: number): number {
  if (stars === 1) return 1;
  if (stars === 2 || stars === 3) return 2;
  if (stars === 4) return 3;
  if (stars === 5) return 5;
  return 0;
}

export async function quicksellSingleStack(
  discordUserId: string,
  username: string,
  cardId: string,
  stars: number,
  quantityToSell: number = 1,
) {
  const exCheck = await db.execute(sql`SELECT max_copies FROM tcg_exclusives WHERE card_id = ${cardId}`);
  const isExclusive = Boolean((exCheck as any).rows?.[0]);
  const unitValue = isExclusive ? 50 : getQuicksellValue(stars);
  if (unitValue <= 0) throw new Error("Invalid star tier.");
  const cleanCount = Math.max(1, Math.floor(quantityToSell));
  return db.transaction(async (tx) => {
    await tx.insert(tcgPlayers).values({ discordUserId, username, credits: DEFAULT_CREDITS, updatedAt: new Date() }).onConflictDoUpdate({ target: tcgPlayers.discordUserId, set: { username } });
    const [player] = await tx.select().from(tcgPlayers).where(eq(tcgPlayers.discordUserId, discordUserId)).for("update");
    const [cardInfo] = await tx.select().from(tcgCards).where(eq(tcgCards.id, cardId));
    const mapped = cardInfo ? toMusicCard(cardInfo) : null;
    if (!mapped || mapped.special || mapped.imageFile?.startsWith("album-mastery-")) throw new Error("Special Album Cards cannot be quicksold.");
    const [stack] = await tx.select().from(tcgPlayerCards).where(and(eq(tcgPlayerCards.discordUserId, discordUserId), eq(tcgPlayerCards.cardId, cardId), eq(tcgPlayerCards.stars, stars), eq(tcgPlayerCards.special, false))).for("update");
    if (!stack || stack.quantity < cleanCount) throw new Error("Not enough copies to quicksell.");
    const rem = stack.quantity - cleanCount;
    if (rem === 0) await tx.delete(tcgPlayerCards).where(and(eq(tcgPlayerCards.discordUserId, discordUserId), eq(tcgPlayerCards.cardId, cardId), eq(tcgPlayerCards.stars, stars), eq(tcgPlayerCards.special, false)));
    else await tx.update(tcgPlayerCards).set({ quantity: rem }).where(and(eq(tcgPlayerCards.discordUserId, discordUserId), eq(tcgPlayerCards.cardId, cardId), eq(tcgPlayerCards.stars, stars), eq(tcgPlayerCards.special, false)));
    const creditsEarned = cleanCount * unitValue;
    const newBalance = (player?.credits ?? DEFAULT_CREDITS) + creditsEarned;
    await tx.update(tcgPlayers).set({ credits: newBalance }).where(eq(tcgPlayers.discordUserId, discordUserId));
    return { card: { ...mapped, stars }, stars, soldCount: cleanCount, creditsEarned, newBalance };
  });
}

export async function quicksellBulk(discordUserId: string, username: string, mode: "duplicates" | "1star" | "2star" | "3star") {
  return db.transaction(async (tx) => {
    await tx.insert(tcgPlayers).values({ discordUserId, username, credits: DEFAULT_CREDITS, updatedAt: new Date() }).onConflictDoUpdate({ target: tcgPlayers.discordUserId, set: { username } });
    const [player] = await tx.select().from(tcgPlayers).where(eq(tcgPlayers.discordUserId, discordUserId)).for("update");
    const rows = await tx.select({ cardId: tcgPlayerCards.cardId, stars: tcgPlayerCards.stars, quantity: tcgPlayerCards.quantity, imageFile: tcgCards.imageFile }).from(tcgPlayerCards).innerJoin(tcgCards, eq(tcgPlayerCards.cardId, tcgCards.id)).where(and(eq(tcgPlayerCards.discordUserId, discordUserId), eq(tcgPlayerCards.special, false))).for("update");
    let soldCount = 0, creditsEarned = 0;
    for (const r of rows) {
      if (r.imageFile?.startsWith("album-mastery-") || r.cardId.startsWith("exclusive-")) continue;
      const toSell = mode === "duplicates" ? Math.max(0, r.quantity - 1) : (mode === "1star" && r.stars === 1) || (mode === "2star" && r.stars === 2) || (mode === "3star" && r.stars === 3) ? r.quantity : 0;
      if (toSell <= 0) continue;
      soldCount += toSell;
      creditsEarned += toSell * getQuicksellValue(r.stars);
      const rem = r.quantity - toSell;
      if (rem === 0) await tx.delete(tcgPlayerCards).where(and(eq(tcgPlayerCards.discordUserId, discordUserId), eq(tcgPlayerCards.cardId, r.cardId), eq(tcgPlayerCards.stars, r.stars), eq(tcgPlayerCards.special, false)));
      else await tx.update(tcgPlayerCards).set({ quantity: rem }).where(and(eq(tcgPlayerCards.discordUserId, discordUserId), eq(tcgPlayerCards.cardId, r.cardId), eq(tcgPlayerCards.stars, r.stars), eq(tcgPlayerCards.special, false)));
    }
    if (soldCount === 0) throw new Error("No eligible cards to quicksell.");
    const newBalance = (player?.credits ?? DEFAULT_CREDITS) + creditsEarned;
    await tx.update(tcgPlayers).set({ credits: newBalance }).where(eq(tcgPlayers.discordUserId, discordUserId));
    return { soldCount, creditsEarned, newBalance };
  });
}

export async function registerExclusiveCard(
  cardId: string,
  maxCopies: number,
  groupId?: string,
  meta?: { name: string; artist: string; album: string; song: string; description: string; imageFile: string },
): Promise<void> {
  const g = groupId || cardId;
  if (meta) {
    await db
      .insert(tcgCards)
      .values({
        id: cardId,
        name: meta.name,
        description: meta.description,
        rarity: "common",
        type: "Music",
        cardSet: meta.album,
        power: 0,
        artist: meta.artist,
        album: meta.album,
        song: meta.song,
        stars: 1,
        imageFile: meta.imageFile,
        isActive: true,
      })
      .onConflictDoUpdate({
        target: tcgCards.id,
        set: {
          name: meta.name,
          artist: meta.artist,
          album: meta.album,
          song: meta.song,
          description: meta.description,
          stars: 1,
          imageFile: meta.imageFile,
          isActive: true,
        },
      });
  }
  await db.execute(sql`INSERT INTO tcg_exclusives (card_id, group_id, max_copies, minted_count) VALUES (${cardId}, ${g}, ${maxCopies}, 0) ON CONFLICT (card_id) DO UPDATE SET max_copies = ${maxCopies}, group_id = ${g}`);
}

export async function getGlobalExclusivesStatus(discordUserId: string) {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS tcg_exclusives (card_id TEXT PRIMARY KEY, group_id TEXT, max_copies INTEGER NOT NULL, minted_count INTEGER NOT NULL DEFAULT 0)`);
  await db.execute(sql`ALTER TABLE tcg_exclusives ADD COLUMN IF NOT EXISTS group_id TEXT`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS tcg_exclusive_claims (card_id TEXT NOT NULL, discord_user_id TEXT NOT NULL, serial_number INTEGER NOT NULL, PRIMARY KEY (card_id, discord_user_id))`);
  const res = await db.execute(sql`
    SELECT e.card_id, COALESCE(e.group_id, e.card_id) AS group_id, e.max_copies, e.minted_count, c.song, c.artist, c.album, c.image_file
    FROM tcg_exclusives e
    JOIN tcg_cards c ON c.id = e.card_id
    WHERE c.is_active = true
    ORDER BY e.card_id ASC
  `);
  const claimsRes = await db.execute(sql`SELECT card_id, serial_number FROM tcg_exclusive_claims WHERE discord_user_id = ${discordUserId}`);
  const claimMap = new Map<string, number>();
  for (const cr of ((claimsRes as any).rows ?? claimsRes ?? [])) {
    if (cr?.card_id) claimMap.set(String(cr.card_id), Number(cr.serial_number ?? 1));
  }
  const grouped = new Map<string, { cardId: string; song: string; artist: string; album: string; imageFile: string; maxCopies: number; mintedCount: number; userSerial: number | null }>();
  for (const r of ((res as any).rows ?? res ?? [])) {
    if (!r?.card_id) continue;
    const gid = String(r.group_id || r.card_id);
    const cleanSong = String(r.song || "").replace(/\s*\(\d+\/\d+\)$/, "");
    const existing = grouped.get(gid);
    if (existing) {
      existing.maxCopies += Number(r.max_copies || 0);
      existing.mintedCount += Number(r.minted_count || 0);
    } else {
      grouped.set(gid, {
        cardId: gid,
        song: cleanSong,
        artist: String(r.artist || ""),
        album: String(r.album || ""),
        imageFile: String(r.image_file || ""),
        maxCopies: Number(r.max_copies || 0),
        mintedCount: Number(r.minted_count || 0),
        userSerial: claimMap.get(gid) ?? null,
      });
    }
  }
  return Array.from(grouped.values()).sort((a, b) => a.maxCopies - b.maxCopies || a.artist.localeCompare(b.artist));
}

export async function getPersistedAssetBuffer(fileName: string): Promise<Buffer | null> {
  const res = await db.execute(sql`SELECT data_base64 FROM tcg_persisted_assets WHERE file_name = ${fileName} LIMIT 1`);
  const row = ((res as any).rows ?? res ?? [])[0];
  if (row?.data_base64) return Buffer.from(String(row.data_base64), "base64");
  const basePrefix = fileName.replace(/\.png$/i, "") + "%";
  const res2 = await db.execute(sql`SELECT data_base64 FROM tcg_persisted_assets WHERE file_name LIKE ${basePrefix} ORDER BY file_name ASC LIMIT 1`);
  const row2 = ((res2 as any).rows ?? res2 ?? [])[0];
  return row2?.data_base64 ? Buffer.from(String(row2.data_base64), "base64") : null;
}
