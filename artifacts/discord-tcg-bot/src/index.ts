import { existsSync } from "node:fs";
import { ModalBuilder, TextInputBuilder, TextInputStyle } from "discord.js";
import { fileURLToPath } from "node:url";
process.env.FONTCONFIG_FILE = fileURLToPath(new URL("../assets/fonts/fonts.conf", import.meta.url));
import sharp from "sharp";
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  StringSelectMenuBuilder,
  type ChatInputCommandInteraction,
  type MessageActionRowComponentBuilder,
} from "discord.js";
import { access, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { starterCards } from "./data/cards";
import { tcgCommand } from "./commands";
import {
  addCreditsAdmin,
  registerExclusiveCard,
  getGlobalExclusivesStatus,
  getPersistedAssetBuffer,
  buyFeaturedShopCard,
  buyShowcaseMat,
  createShowcaseMat,
  getActiveShowcaseMats,
  persistAssetFile,
  adminGrantShowcaseMat,
  getOwnedShowcaseMatIds,
  setPlayerShowcaseMat,
  updateShowcaseMat,
  getFeaturedShop,
  getQuicksellValue,
  quicksellSingleStack,
  quicksellBulk,
  SHOP_CARD_PRICE,
  checkAndGrantAlbumMastery,
  closeDatabase,
  createMusicCard,
  CURRENCY_NAME,
  DEFAULT_CREDITS,
  editMusicCard,
  executeCardTrade,
  getAlbumProgress,
  getDetailedAlbumCompletion,
  getSortedCatalog,
  getCollection,
  getMergeableCards,
  getMergeRequiredCopies,
  getPlayerBalance,
  getPlayerShowcase,
  setPlayerShowcaseSlot,
  type PlayerShowcase,
  initializeGameData,
  mergeAllCards,
  mergeCardCopies,
  MergeError,
  NotEnoughCreditsError,
  openPack,
  PACK_COST,
  resetPlayerProgress,
  setAlbumMasteryCard,
  slugifyCardId,
  TradeError,
  type MusicCard,
  type OwnedCard,
  giftToPlayer,
  isUserCooldownExempt,
  toggleUserCooldown,
  adminGiveCardToPlayer,
  adminRemoveCardFromPlayer,
  togglePlayerShowcaseStarPosition,
} from "./store";

const token = process.env.DISCORD_TOKEN;
if (!token) {
  throw new Error("DISCORD_TOKEN is missing. Add it in Secrets.");
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
import { createServer } from "node:http";
createServer((_, res) => { res.writeHead(200); res.end("OK"); }).listen(process.env.PORT || 8000);

const cardAssetDirectory = fileURLToPath(
  new URL("../assets/cards/", import.meta.url),
);
const matAssetDirectory = fileURLToPath(
  new URL("../assets/mats/", import.meta.url),
);
function matImagePath(fileName: string): string {
  return join(matAssetDirectory, basename(fileName));
}
const itemsPerPage = 7;

const STAR_EMOJI_BY_TIER: Record<number, string> = {
  1: "<:1star:1574822076018204814>", // Silver
  2: "<:2star:1574822188882862090>", // Bronze
  3: "<:3star:1574822218997698690>", // Red
  4: "<:4star:1574822240543834223>", // Purple
  5: "<:5star:1574822266020040807>", // Blue
};

function formatMasteryUnlocks(
  unlocked: { artist: string; album: string; creditsAwarded: number; newBalance: number }[],
): string {
  if (unlocked.length === 0) return "";
  const fiveStarEmoji = STAR_EMOJI_BY_TIER[5] ?? "5★";
  const parts = unlocked.map(
    (u) =>
      fiveStarEmoji +
      " Album Complete for **" +
      u.album +
      "**! You received the **" +
      u.album +
      "** Album Card for **" +
      u.artist +
      "** and earned **" +
      u.creditsAwarded +
      " credits**. Your balance is now **" +
      u.newBalance +
      " credits**.",
  );
  return "\n\n" + parts.join("\n\n");
}

async function announceMasteryUnlocks(
  channel: unknown,
  userId: string,
  unlocked: { artist: string; album: string; creditsAwarded: number; newBalance: number }[],
): Promise<void> {
  if (unlocked.length === 0) return;
  if (channel && typeof channel === "object" && "send" in channel && typeof (channel as { send?: unknown }).send === "function") {
    const text = formatMasteryUnlocks(unlocked).replace(/^\n+/, "");
    await (channel as { send: (payload: unknown) => Promise<unknown> }).send({
      content: "<@" + userId + ">\n" + text,
      allowedMentions: { users: [userId] },
    });
  }
}

function formatStars(stars: number): string {
  if (stars <= 0) return "<:exclusive:1578610579042471936>";
  const emoji = STAR_EMOJI_BY_TIER[stars] ?? "⭐";
  return emoji.repeat(stars);
}

function formatCompactStars(stars: number): string {
  if (stars <= 0) return "<:exclusive:1578610579042471936>";
  const emoji = STAR_EMOJI_BY_TIER[stars] ?? "⭐";
  return emoji.repeat(stars);
}

function formatRefillTimer(nextRefillAt: Date | null): string {
  if (!nextRefillAt) return "Full (at hourly refill cap)";
  const unixSeconds = Math.floor(nextRefillAt.getTime() / 1000);
  return "<t:" + unixSeconds + ":R> (<t:" + unixSeconds + ":t>)";
}

function cardImagePath(imageFile: string): string {
  const safeFileName = basename(imageFile);
  if (safeFileName !== imageFile) {
    throw new Error("Invalid card image filename: " + imageFile);
  }
  return join(cardAssetDirectory, safeFileName);
}

type DisplayCard = MusicCard | OwnedCard;

function buildAdaptivePalette(baseRgba: Buffer): {
  palette: Uint8Array;
  mapPixel: (r: number, g: number, b: number) => number;
} {
  // Build a custom 255-color palette tailored to this card's exact colors (plus index 255 for transparency)
  // Using 32x32x32 15-bit histogram -> top 255 weighted buckets
  const hist = new Uint32Array(32768);
  const sumR = new Float64Array(32768);
  const sumG = new Float64Array(32768);
  const sumB = new Float64Array(32768);

  for (let p = 0; p < baseRgba.length; p += 4) {
    if (baseRgba[p + 3] < 40) continue;
    const r = baseRgba[p];
    const g = baseRgba[p + 1];
    const b = baseRgba[p + 2];
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    hist[key]++;
    sumR[key] += r;
    sumG[key] += g;
    sumB[key] += b;
  }

  const buckets: { count: number; r: number; g: number; b: number }[] = [];
  for (let k = 0; k < 32768; k++) {
    if (hist[k] > 0) {
      buckets.push({
        count: hist[k],
        r: Math.round(sumR[k] / hist[k]),
        g: Math.round(sumG[k] / hist[k]),
        b: Math.round(sumB[k] / hist[k]),
      });
    }
  }

  // Sort by frequency and pick 240 card colors + 15 bright sparkle/gold highlight colors
  buckets.sort((a, b) => b.count - a.count);
  const chosen = buckets.slice(0, 240);

  const highlights = [
    { r: 255, g: 255, b: 255 },
    { r: 255, g: 252, b: 230 },
    { r: 254, g: 240, b: 138 },
    { r: 253, g: 224, b: 71 },
    { r: 250, g: 204, b: 21 },
    { r: 255, g: 235, b: 245 },
    { r: 224, g: 242, b: 254 },
    { r: 243, g: 232, b: 255 },
  ];
  for (const h of highlights) {
    if (chosen.length < 255) chosen.push({ count: 1, r: h.r, g: h.g, b: h.b });
  }
  while (chosen.length < 256) {
    chosen.push({ count: 0, r: 0, g: 0, b: 0 });
  }

  const palette = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    palette[i * 3] = chosen[i].r;
    palette[i * 3 + 1] = chosen[i].g;
    palette[i * 3 + 2] = chosen[i].b;
  }

  // 15-bit lookup cache for instant nearest-color mapping
  const lut = new Int16Array(32768).fill(-1);
  const mapPixel = (r: number, g: number, b: number): number => {
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const cached = lut[key];
    if (cached !== -1) return cached;

    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < 255; i++) {
      const dr = r - palette[i * 3];
      const dg = g - palette[i * 3 + 1];
      const db = b - palette[i * 3 + 2];
      const dist = dr * dr * 2 + dg * dg * 4 + db * db * 3;
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    lut[key] = bestIdx;
    return bestIdx;
  };

  return { palette, mapPixel };
}

function encodeAdaptiveAnimatedGif(
  width: number,
  height: number,
  palette: Uint8Array,
  indexedFrames: Uint8Array[],
  delayMs: number,
): Buffer {
  const out: number[] = [];
  const pushStr = (s: string) => {
    for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
  };
  const pushU16 = (v: number) => {
    out.push(v & 0xff, (v >> 8) & 0xff);
  };

  pushStr("GIF89a");
  pushU16(width);
  pushU16(height);
  out.push(0xf7, 255, 0x00); // Global 256-color table, background index 255
  for (let i = 0; i < palette.length; i++) out.push(palette[i]);

  // Infinite loop extension
  out.push(0x21, 0xff, 0x0b);
  pushStr("NETSCAPE2.0");
  out.push(0x03, 0x01, 0x00, 0x00, 0x00);

  const delayCs = Math.max(2, Math.round(delayMs / 10));

  for (const indices of indexedFrames) {
    // Graphic Control Extension with transparent color index = 255
    out.push(0x21, 0xf9, 0x04, 0x05);
    pushU16(delayCs);
    out.push(255, 0x00);

    out.push(0x2c);
    pushU16(0);
    pushU16(0);
    pushU16(width);
    pushU16(height);
    out.push(0x00);

    const minCodeSize = 8;
    out.push(minCodeSize);
    const clearCode = 1 << minCodeSize;
    const eoiCode = clearCode + 1;

    const lzwBytes: number[] = [];
    let bitBuf = 0;
    let bitCount = 0;
    const writeBits = (code: number, size: number) => {
      bitBuf |= code << bitCount;
      bitCount += size;
      while (bitCount >= 8) {
        lzwBytes.push(bitBuf & 0xff);
        bitBuf >>= 8;
        bitCount -= 8;
      }
    };

    let codeSize = minCodeSize + 1;
    let nextCode = eoiCode + 1;
    let dict = new Map<number, number>();

    writeBits(clearCode, codeSize);
    let prefix = indices[0];

    for (let i = 1; i < indices.length; i++) {
      const k = indices[i];
      const key = (prefix << 8) | k;
      const found = dict.get(key);
      if (found !== undefined) {
        prefix = found;
      } else {
        writeBits(prefix, codeSize);
        if (nextCode < 4096) {
          dict.set(key, nextCode++);
          if (nextCode > (1 << codeSize) && codeSize < 12) codeSize++;
        } else {
          writeBits(clearCode, codeSize);
          dict = new Map<number, number>();
          codeSize = minCodeSize + 1;
          nextCode = eoiCode + 1;
        }
        prefix = k;
      }
    }

    writeBits(prefix, codeSize);
    writeBits(eoiCode, codeSize);
    if (bitCount > 0) lzwBytes.push(bitBuf & 0xff);

    for (let offset = 0; offset < lzwBytes.length; offset += 255) {
      const chunkLen = Math.min(255, lzwBytes.length - offset);
      out.push(chunkLen);
      for (let j = 0; j < chunkLen; j++) out.push(lzwBytes[offset + j]);
    }
    out.push(0x00);
  }

  out.push(0x3b);
  return Buffer.from(out);
}

const holoGifCache = new Map<string, Buffer>();

async function renderHoloCardBuffer(imagePath: string): Promise<Buffer> {
  const cached = holoGifCache.get(imagePath);
  if (cached) return cached;
  const { data: fullRgba, info: fullInfo } = await sharp(imagePath)
    .resize({ width: 340, withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const fullW = fullInfo.width;
  const fullH = fullInfo.height;

  // Detect tight card bounds (ignoring transparent or near-black outer padding)
  let minX = fullW;
  let maxX = 0;
  let minY = fullH;
  let maxY = 0;

  for (let y = 0; y < fullH; y++) {
    for (let x = 0; x < fullW; x++) {
      const idx = (y * fullW + x) * 4;
      const r = fullRgba[idx];
      const g = fullRgba[idx + 1];
      const b = fullRgba[idx + 2];
      const a = fullRgba[idx + 3];
      const isCard = a >= 40 && !(r < 14 && g < 14 && b < 14);
      if (isCard) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX <= minX || maxY <= minY) {
    minX = 0;
    maxX = fullW - 1;
    minY = 0;
    maxY = fullH - 1;
  }

  const cardW = maxX - minX + 1;
  const cardH = maxY - minY + 1;

  // Tightly crop to the card itself so there is zero black background
  const baseRgba = await sharp(fullRgba, {
    raw: { width: fullW, height: fullH, channels: 4 },
  })
    .extract({ left: minX, top: minY, width: cardW, height: cardH })
    .raw()
    .toBuffer();

  const { palette, mapPixel } = buildAdaptivePalette(baseRgba);

  const sparkles = [
    { cx: Math.round(cardW * 0.14), cy: Math.round(cardH * 0.11), maxR: 18, phase: 0.0 },
    { cx: Math.round(cardW * 0.85), cy: Math.round(cardH * 0.15), maxR: 15, phase: 1.7 },
    { cx: Math.round(cardW * 0.16), cy: Math.round(cardH * 0.80), maxR: 14, phase: 3.2 },
    { cx: Math.round(cardW * 0.85), cy: Math.round(cardH * 0.84), maxR: 18, phase: 4.6 },
    { cx: Math.round(cardW * 0.50), cy: Math.round(cardH * 0.08), maxR: 12, phase: 2.4 },
  ];

  const frameCount = 8;
  const indexedFrames: Uint8Array[] = [];
  const borderThickness = 2;

  for (let f = 0; f < frameCount; f++) {
    const t = f / frameCount;
    const sweepPos = -0.3 + t * 1.6;
    const indices = new Uint8Array(cardW * cardH);

    const activeSparkles = sparkles.map((s) => {
      const pulse = 0.15 + 0.85 * Math.pow(Math.sin(t * Math.PI * 2 + s.phase) * 0.5 + 0.5, 2.2);
      return {
        cx: s.cx,
        cy: s.cy,
        r: Math.max(3, s.maxR * pulse),
        alpha: pulse * 0.9,
      };
    });

    for (let y = 0; y < cardH; y++) {
      const ny = y / cardH;
      for (let x = 0; x < cardW; x++) {
        const nx = x / cardW;
        const pIdx = y * cardW + x;
        const idx = pIdx * 4;
        const br = baseRgba[idx];
        const bg = baseRgba[idx + 1];
        const bb = baseRgba[idx + 2];
        const ba = baseRgba[idx + 3];

        // Transparent corners use GIF transparent index 255
        if (ba < 40) {
          indices[pIdx] = 255;
          continue;
        }

        // Gentle diagonal sheen glide
        let hr = 255;
        let hg = 252;
        let hb = 235;
        let ha = 0.03;

        const bandDist = Math.abs(nx * 0.72 + ny * 0.68 - sweepPos);
        if (bandDist < 0.11) {
          ha += (1 - bandDist / 0.11) * 0.22;
        }

        // Subtle gold inner rim
        const onBorder =
          x < borderThickness ||
          x >= cardW - borderThickness ||
          y < borderThickness ||
          y >= cardH - borderThickness;
        if (onBorder) {
          hr = 253;
          hg = 224;
          hb = 71;
          ha = 0.45;
        }

        // Twinkling 4-point sparkles
        for (const s of activeSparkles) {
          const dx = Math.abs(x - s.cx);
          const dy = Math.abs(y - s.cy);
if (dx > s.r || dy > s.r) continue;
const dist = Math.hypot(dx, dy);
if (dist <= s.r) {
const glow = Math.pow(1 - dist / s.r, 2.2) * 0.45;
const armX = Math.max(0, 1 - dx / s.r) * Math.max(0, 1 - dy / (s.r * 0.13));
const armY = Math.max(0, 1 - dy / s.r) * Math.max(0, 1 - dx / (s.r * 0.13));
const intensity = Math.min(1, (glow + Math.max(armX, armY)) * s.alpha);
if (intensity > 0.02) {
hr = 255;
hg = 252;
hb = 230;
ha = Math.min(0.95, Math.max(ha, intensity));
}
}
}
const screenR = 255 - Math.round(((255 - br) * (255 - hr)) / 255);
const screenG = 255 - Math.round(((255 - bg) * (255 - hg)) / 255);
const screenB = 255 - Math.round(((255 - bb) * (255 - hb)) / 255);
const outR = Math.round(br * (1 - ha) + screenR * ha);
const outG = Math.round(bg * (1 - ha) + screenG * ha);
const outB = Math.round(bb * (1 - ha) + screenB * ha);
indices[pIdx] = mapPixel(outR, outG, outB);
}
}
indexedFrames.push(indices);
}
const gifBuf = encodeAdaptiveAnimatedGif(cardW, cardH, palette, indexedFrames, 110);
  holoGifCache.set(imagePath, gifBuf);
  return gifBuf;
}
async function buildCardPayload(cards: DisplayCard[], filePrefix: string) {
  const files: AttachmentBuilder[] = [];
  const embeds: EmbedBuilder[] = [];

  for (let index = 0; index < cards.length; index++) {
    const card = cards[index];
    const isAlbumCard = card.song.includes("(Album Card)");
    const ext = isAlbumCard ? ".gif" : extname(card.imageFile) || ".jpg";
    const attachmentName =
      filePrefix + "-" + card.id + "-" + Date.now() + "-" + index + ext;

    if (isAlbumCard) {
      const holoBuffer = await renderHoloCardBuffer(cardImagePath(card.imageFile));
      files.push(new AttachmentBuilder(holoBuffer, { name: attachmentName }));
    } else {
      files.push(
        new AttachmentBuilder(cardImagePath(card.imageFile), {
          name: attachmentName,
        }),
      );
    }

    const embed = new EmbedBuilder()
      .setColor(isAlbumCard ? 0xf7d560 : 0x6c75a8)
      .setTitle(card.artist)
      .setDescription(
        "**Song:** " +
          card.song +
          "\n**Album:** " +
          card.album +
          "\n" +
          (card.id.startsWith("exclusive-") ? "<:exclusive:1578610579042471936>" : formatStars(card.stars)),
      )
      .setImage("attachment://" + attachmentName);

    if ("quantity" in card) {
      embed.addFields({
        name: "Copies",
        value: String(card.quantity),
        inline: true,
      });
    }

    embeds.push(embed);
  }

  return { embeds, files };
}

async function buildPackSpreadPayload(cards: MusicCard[], revealedCount = cards.length) {
  const cardWidth = 300;
  const cardHeight = 420;
  const gap = 16;
  const totalWidth = cards.length * cardWidth + (cards.length - 1) * gap;
  const backBuffer = await sharp({ create: { width: cardWidth, height: cardHeight, channels: 4, background: { r: 24, g: 27, b: 38, alpha: 1 } } }).png().toBuffer();
  const resizedBuffers = await Promise.all(
    cards.map((card, idx) =>
      idx < revealedCount
        ? sharp(cardImagePath(card.imageFile)).resize(cardWidth, cardHeight, { fit: "cover" }).png().toBuffer()
        : Promise.resolve(backBuffer),
    ),
  );

  const stitchedBuffer = await sharp({
    create: {
      width: totalWidth,
      height: cardHeight,
      channels: 4,
      background: { r: 15, g: 17, b: 23, alpha: 0 },
    },
  })
    .composite(
      resizedBuffers.map((input, index) => ({
        input,
        left: index * (cardWidth + gap),
        top: 0,
      })),
    )
    .png()
    .toBuffer();

  const attachmentName = "pack-spread-" + revealedCount + "-" + Date.now() + ".png";
  const file = new AttachmentBuilder(stitchedBuffer, { name: attachmentName });

  const lines = cards.map((card, idx) =>
    idx < revealedCount
      ? "**" + (idx + 1) + ".** " + formatStars(card.stars) + " **" + card.song + "** — " + card.artist + (card.id.startsWith("exclusive-") ? "" : " (*" + card.album + "*)")
      : "**" + (idx + 1) + ".** *Unrevealed Card*",
  );

  const embed = new EmbedBuilder()
    .setColor(0x6c75a8)
    .setTitle("Pack Pulls")
    .setDescription(lines.join("\n"))
    .setImage("attachment://" + attachmentName);

  return { embeds: [embed], files: [file] };
}

type GroupedSong = {
  id: string;
  name: string;
  artist: string;
  album: string;
  song: string;
  imageFile: string;
  highestStars: number;
  totalQuantity: number;
  tiers: { stars: number; quantity: number }[];
};

function groupCardsBySong(cards: OwnedCard[]): GroupedSong[] {
  const map = new Map<string, GroupedSong>();

  for (const card of cards) {
    let entry = map.get(card.id);
    if (!entry) {
      entry = {
        id: card.id,
        name: card.name,
        artist: card.artist,
        album: card.album,
        song: card.song,
        imageFile: card.imageFile,
        highestStars: card.stars,
        totalQuantity: 0,
        tiers: [],
      };
      map.set(card.id, entry);
    }

    entry.highestStars = Math.max(entry.highestStars, card.stars);
    entry.totalQuantity += card.quantity;
    entry.tiers.push({ stars: card.stars, quantity: card.quantity });
  }

  for (const entry of map.values()) {
    entry.tiers.sort((a, b) => b.stars - a.stars);
  }

  return [...map.values()];
}

function buildCollectionPageView(
  allGroupedSongs: GroupedSong[],
  username: string,
  pageIndex: number,
  disabled: boolean = false,
  searchQuery: string = "",
) {
  const totalPages = Math.max(1, Math.ceil(allGroupedSongs.length / itemsPerPage));
  const safePage = Math.min(Math.max(0, pageIndex), totalPages - 1);
  const start = safePage * itemsPerPage;
  const pageSongs = allGroupedSongs.slice(start, start + itemsPerPage);
  const totalCopies = allGroupedSongs.reduce((sum, s) => sum + s.totalQuantity, 0);

  const lines = pageSongs.map((song, idx) => {
    const number = start + idx + 1;
    const tierSummary = song.tiers
      .map((t) => (song.id.startsWith("exclusive-") ? "<:exclusive:1578610579042471936>" : formatCompactStars(t.stars)) + " `x" + t.quantity + "`")
      .join(" · ");

    if (song.id.startsWith("exclusive-")) {
      return "<:exclusive:1578610579042471936> **" + song.song + "** — *" + song.artist + "*";
    }
    if (song.song.includes("(Album Card)")) {
      return "**" + song.song + "** — *" + song.artist + "*";
    }
    return (
      "**" +
      song.song +
      "** — " +
      song.artist +
      " (*" +
      song.album +
      "*)\n↳ " +
      tierSummary
    );
  });

  const cleanQuery = searchQuery.trim();
  const descriptionText =
    lines.length > 0
      ? (cleanQuery ? "🔎 Filter: **" + cleanQuery + "**\n\n" : "") + lines.join("\n")
      : "No cards matched **" + cleanQuery + "** in " + username + "'s collection.";

  const embed = new EmbedBuilder()
    .setColor(0x6c75a8)
    .setTitle(username + "'s Music Collection")
    .setDescription(descriptionText)
    .setFooter({
      text:
        "Page " +
        (safePage + 1) +
        " of " +
        totalPages +
        " · " +
        allGroupedSongs.length +
        (cleanQuery ? " matching songs · " : " unique songs · ") +
        totalCopies +
        " total cards",
    });

  const components: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [];

  if (pageSongs.length > 0) {
    const selectMenu = new StringSelectMenuBuilder()
      .setCustomId("collection-inspect")
      .setPlaceholder("Select a song on this page to view card details...")
      .setDisabled(disabled)
      .addOptions(
        pageSongs.map((song) => ({
          label: (song.song.includes("(Album Card)")
          ? song.album + " (Album Card) - " + song.artist
          : song.song.replace(/<a?:[^:]+:\d+>/g, "").trim() + " — " + song.artist
        ).slice(0, 100),
          value: song.id,
        })),
      );

    const selectRow =
      new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        selectMenu,
      );
    components.push(selectRow);
  }

  const navButtons: ButtonBuilder[] = [];
  if (totalPages > 1) {
    navButtons.push(
      new ButtonBuilder()
        .setCustomId("collection-prev")
        .setLabel("◀ Previous")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled || safePage === 0),
      new ButtonBuilder()
        .setCustomId("collection-next")
        .setLabel("Next ▶")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled || safePage >= totalPages - 1),
    );
  }
  navButtons.push(
    new ButtonBuilder()
      .setCustomId("collection-search")
      .setLabel("🔍 Search")
      .setStyle(ButtonStyle.Primary)
      .setDisabled(disabled),
  );
  if (cleanQuery) {
    navButtons.push(
      new ButtonBuilder()
        .setCustomId("collection-clear-search")
        .setLabel("✖ Clear Search")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled),
    );
  }
  components.push(
    new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      ...navButtons,
    ),
  );

  return { embeds: [embed], components, safePage };
}

async function buildSingleCardInspectView(
  song: GroupedSong,
  username: string,
  disabled: boolean = false,
) {
  const bestCard: MusicCard = {
    id: song.id,
    name: song.name,
    artist: song.artist,
    album: song.album,
    song: song.song,
    stars: song.highestStars,
    imageFile: song.imageFile,
  };

  const { embeds, files } = await buildCardPayload([bestCard], "inspect-card");
  if (song.song.includes("(Album Card)")) {
    embeds.at(0)?.setDescription(
      "**Album:** " + song.album + "\n**Owned Copies:** " + song.totalQuantity
    );
  } else {
    embeds.at(0)?.setDescription(
      "**Song:** " + song.song + "\n**Album:** " + song.album
    );
    const breakdown = song.tiers
      .map((t) => formatCompactStars(t.stars) + " ×" + t.quantity)
      .join("\n");

    embeds.at(0)?.addFields({
      name: "Owned Copies (" + song.totalQuantity + " total)",
      value: breakdown,
      inline: false,
    });
  }
  embeds
    .at(0)
    ?.setFooter({ text: "Viewing card from " + username + "'s collection" });

  const backButton = new ButtonBuilder()
    .setCustomId("collection-back")
    .setLabel("◀ Back to Collection")
    .setStyle(ButtonStyle.Primary)
    .setDisabled(disabled);

  const buttonRow =
    new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      backButton,
    );

  return { embeds, files, components: [buttonRow] };
}

async function sendCollection(
  interaction: ChatInputCommandInteraction,
  cards: OwnedCard[],
  targetUser: { id: string; username: string } = interaction.user,
): Promise<void> {
  const isSelf = targetUser.id === interaction.user.id;
  if (cards.length === 0) {
    await interaction.editReply(
      isSelf
        ? "Your music collection is empty. Use `/tcg open` to get your first song cards."
        : "**" + targetUser.username + "**'s music collection is empty.",
    );
    return;
  }

  const allGroupedSongs = groupCardsBySong(cards);
  let currentPage = 0;
  let searchQuery = "";
  let inspectedSong: GroupedSong | null = null;

  const getFilteredSongs = () => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allGroupedSongs;
    return allGroupedSongs.filter(
      (s) =>
        s.song.replace(/<a?:[^:]+:\d+>/g, "").toLowerCase().includes(q) ||
        s.artist.toLowerCase().includes(q) ||
        s.album.toLowerCase().includes(q),
    );
  };

  const initialView = buildCollectionPageView(
    getFilteredSongs(),
    targetUser.username,
    currentPage,
    false,
    searchQuery,
  );

  const replyMessage = await interaction.editReply({
    embeds: initialView.embeds,
    components: initialView.components,
  });

  const collector = replyMessage.createMessageComponentCollector({
    time: 5 * 60 * 1000,
  });

  collector.on("collect", async (componentInteraction) => {
    if (componentInteraction.user.id !== interaction.user.id) {
      await componentInteraction.reply({
        content: "This is not your command! Use `/tcg showcollection` to browse your own or someone else's collection.",
        ephemeral: true,
      });
      return;
    }

    if (componentInteraction.isButton()) {
      if (componentInteraction.customId === "collection-search") {
        const modalId = "collection-search-modal-" + Date.now();
        const modal = new ModalBuilder()
          .setCustomId(modalId)
          .setTitle("Search Collection");
        const queryInput = new TextInputBuilder()
          .setCustomId("collection-search-input")
          .setLabel("Song title, artist, or album")
          .setStyle(TextInputStyle.Short)
          .setPlaceholder("e.g. Frank Sinatra, Lemonade, 505...")
          .setRequired(false)
          .setValue(searchQuery);
        modal.addComponents(
          new ActionRowBuilder<TextInputBuilder>().addComponents(queryInput),
        );
        await componentInteraction.showModal(modal);
        try {
          const submitted = await componentInteraction.awaitModalSubmit({
            filter: (m) =>
              m.customId === modalId && m.user.id === interaction.user.id,
            time: 60 * 1000,
          });
          await submitted.deferUpdate();
          searchQuery = submitted.fields
            .getTextInputValue("collection-search-input")
            .trim();
          currentPage = 0;
          inspectedSong = null;
          const updatedView = buildCollectionPageView(
            getFilteredSongs(),
            targetUser.username,
            currentPage,
            false,
            searchQuery,
          );
          currentPage = updatedView.safePage;
          await interaction.editReply({
            embeds: updatedView.embeds,
            components: updatedView.components,
            files: [],
          });
        } catch {
          // Modal closed or timed out
        }
        return;
      }

      if (componentInteraction.customId === "collection-clear-search") {
        searchQuery = "";
        currentPage = 0;
        inspectedSong = null;
} else if (componentInteraction.customId === "collection-prev") {
currentPage = Math.max(0, currentPage - 1);
} else if (componentInteraction.customId === "collection-next") {
currentPage += 1;
} else if (componentInteraction.customId === "collection-back") {
inspectedSong = null;
}
const updatedView = buildCollectionPageView(
getFilteredSongs(),
targetUser.username,
currentPage,
false,
searchQuery,
);
currentPage = updatedView.safePage;
await componentInteraction.update({
embeds: updatedView.embeds,
components: updatedView.components,
files: [],
});
return;
}

    if (
      componentInteraction.isStringSelectMenu() &&
      componentInteraction.customId === "collection-inspect"
    ) {
      const selectedId = componentInteraction.values.at(0);
      const selectedSong = allGroupedSongs.find((song) => song.id === selectedId);

      if (!selectedSong) {
        await componentInteraction.reply({
          content: "Could not find that song in your collection.",
          ephemeral: true,
        });
        return;
      }

      inspectedSong = selectedSong;
      await componentInteraction.deferUpdate();
      const inspectView = await buildSingleCardInspectView(
        selectedSong,
        targetUser.username,
      );

      await componentInteraction.editReply({
        embeds: inspectView.embeds,
        components: inspectView.components,
        files: inspectView.files,
      });
    }
  });

  collector.on("end", async () => {
    try {
      if (inspectedSong) {
        const disabledBackButton = new ButtonBuilder()
          .setCustomId("collection-back")
          .setLabel("◀ Back to Collection")
          .setStyle(ButtonStyle.Primary)
          .setDisabled(true);

        const disabledRow =
          new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
            disabledBackButton,
          );

        await interaction.editReply({
          components: [disabledRow],
        });
      } else {
        const expiredView = buildCollectionPageView(
          allGroupedSongs,
          interaction.user.username,
          currentPage,
          true,
        );
        await interaction.editReply({
          embeds: expiredView.embeds,
          components: expiredView.components,
        });
      }
    } catch {
      // Ignore if message was deleted
    }
  });
}

function buildMergeMenuView(
      mergeable: OwnedCard[],
      username: string,
      disabled: boolean = false,
      ) {
      const visibleItems = mergeable.slice(0, 24);
      const lines = visibleItems.map((card, idx) => {
      const nextStars = card.stars + 1;
      return (
      "" +
      (idx + 1) +
      ". " +
      card.song +
      " (" +
      card.artist +
      ") · " +
      getMergeRequiredCopies(card.stars) +
      "x " +
      formatCompactStars(card.stars) +
      " ➔ " +
      formatCompactStars(nextStars)
      );
      });
      const embed = new EmbedBuilder()
      .setColor(0xd49b42)
      .setTitle(username + "'s Card Merge Workshop")
      .setDescription((() => {
        const header =
          "Combine copies of the same song at the same star rating to upgrade it by +1★ (2x " +
          formatCompactStars(1) +
          ", 3x " +
          formatCompactStars(2) +
          ", 4x " +
          formatCompactStars(3) +
          ", 5x " +
          formatCompactStars(4) +
          ").\n\n";
        const kept: string[] = [];
        let len = header.length;
        for (const line of lines) {
          if (len + line.length + 60 > 4000) break;
          kept.push(line);
          len += line.length + 1;
        }
        const hiddenCount = mergeable.length - kept.length;
        const footer =
          hiddenCount > 0
            ? "\n...and **" + hiddenCount + "** more eligible merges — pick from the dropdown or click **Merge All**."
            : "";
        return header + kept.join("\n") + footer;
      })());
      const selectMenu = new StringSelectMenuBuilder()
      .setCustomId("merge-select")
      .setPlaceholder("Choose a card to merge (+1★)...")
      .setDisabled(disabled)
      .addOptions(
      visibleItems.map((card) => ({
      label: (
      card.song +
      " (" +
      card.stars +
      "★ ➔ " +
      (card.stars + 1) +
      "★)"
      ).slice(0, 100),
      description: (
      card.artist +
      " · Uses " +
      getMergeRequiredCopies(card.stars) +
      " of your " +
      card.quantity +
      " copies"
      ).slice(0, 100),
      value: card.id + ":" + card.stars,
      })),
      );
      const row =
      new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      selectMenu,
      );
      const mergeAllButton = new ButtonBuilder()
        .setCustomId("merge-all")
        .setLabel("Merge All")
        .setStyle(ButtonStyle.Success)
        .setDisabled(disabled);
      const buttonRow =
        new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
          mergeAllButton,
        );
      return { embeds: [embed], components: [row, buttonRow] };
      }
      async function sendMergeWorkshop(
      interaction: ChatInputCommandInteraction,
      ): Promise {
      let mergeable = await getMergeableCards(interaction.user.id);
      if (mergeable.length === 0) {
      await interaction.editReply(
      "You don't have any cards eligible to merge right now (need 2x " + formatCompactStars(1) + ", 3x " + formatCompactStars(2) + ", 4x " + formatCompactStars(3) + ", or 5x " + formatCompactStars(4) + " copies of the same song).",
      );
      return;
      }
      const initialView = buildMergeMenuView(mergeable, interaction.user.username);
      const replyMessage = await interaction.editReply({
      embeds: initialView.embeds,
      components: initialView.components,
      });
      const collector = replyMessage.createMessageComponentCollector({
      time: 3 * 60 * 1000,
      });
      let isMerging = false;
      collector.on("collect", async (componentInteraction) => {
      if (componentInteraction.user.id !== interaction.user.id) {
      await componentInteraction.reply({
      content: "Use /tcg merge to merge your own cards.",
      ephemeral: true,
      });
      return;
      }
      if (isMerging) {
      await componentInteraction.deferUpdate().catch(() => {});
      return;
      }
      isMerging = true;
      try {
      if (
        componentInteraction.isButton() &&
        componentInteraction.customId === "merge-all"
      ) {
        await componentInteraction.deferUpdate();
        const result = await mergeAllCards(interaction.user.id);
        const unlockedMastery = await checkAndGrantAlbumMastery(interaction.user.id);
        
        if (result.totalMerges === 0) {
          await interaction.editReply({
            content:
              "You don't have any eligible duplicates to merge right now (need 2x " +
              formatCompactStars(1) +
              ", 3x " +
              formatCompactStars(2) +
              ", 4x " +
              formatCompactStars(3) +
              ", or 5x " +
              formatCompactStars(4) +
              " copies of the same song).",
            embeds: [],
            components: [],
          });
          return;
        }

        const allLines = result.summary.map(
          (item) =>
            "• **" +
            item.card.song +
            "** — " +
            item.card.artist +
            ": " +
            item.upgradesCount +
            "× (" +
            formatCompactStars(item.fromStars) +
            " ➔ " +
            formatCompactStars(item.toStars) +
            ")",
        );

        const lines: string[] = [];
        let charLen = 0;
        for (const line of allLines) {
          if (lines.length >= 20 || charLen + line.length + 250 > 3900) break;
          lines.push(line);
          charLen += line.length + 1;
        }

        if (result.summary.length > lines.length) {
          lines.push("...and **" + (result.summary.length - lines.length) + "** more upgrades.");
        }

        const earnedUnit =
          result.creditsEarned === 1 && CURRENCY_NAME.endsWith("s")
            ? CURRENCY_NAME.slice(0, -1)
            : CURRENCY_NAME;
        const balanceUnit =
          result.newBalance === 1 && CURRENCY_NAME.endsWith("s")
            ? CURRENCY_NAME.slice(0, -1)
            : CURRENCY_NAME;
        const mergeAllEmbed = new EmbedBuilder()
          .setColor(0x57f287)
          .setTitle("✨ Merged All Eligible Cards!")
          .setDescription(
            lines.join("\n") +
              "\n\nTotal upgrades performed: **" +
              result.totalMerges +
              "**\nEarned **+" +
              result.creditsEarned +
              " " +
              earnedUnit +
              "** (New Balance: **" +
              result.newBalance +
              " " +
              balanceUnit +
              "**)",
          );

        await interaction.editReply({
          content: "",
          embeds: [mergeAllEmbed],
          components: [],
        });
        return;
      }

      if (
      componentInteraction.isButton() &&
      componentInteraction.customId === "merge-again"
      ) {
      mergeable = await getMergeableCards(interaction.user.id);
      if (mergeable.length === 0) {
      await componentInteraction.update({
      content: "You have no more eligible duplicates left to merge!",
      embeds: [],
      components: [],
      files: [],
      });
      collector.stop();
      return;
      }
      const menuView = buildMergeMenuView(mergeable, interaction.user.username);
      await componentInteraction.update({
      content: "",
      embeds: menuView.embeds,
      components: menuView.components,
      files: [],
      });
      return;
      }
      if (
      componentInteraction.isStringSelectMenu() &&
      componentInteraction.customId === "merge-select"
      ) {
      const selected = componentInteraction.values.at(0);
      if (!selected) return;
      const splitIndex = selected.lastIndexOf(":");
      const cardId = selected.slice(0, splitIndex);
      const fromStars = Number.parseInt(selected.slice(splitIndex + 1), 10);
      try {
      const result = await mergeCardCopies(
      interaction.user.id,
      cardId,
      fromStars,
      );
      const { embeds, files } = await buildCardPayload(
      [result.upgradedCard],
      "merged-card",
      );
      const unlockedMastery = await checkAndGrantAlbumMastery(interaction.user.id);
        const remainingMergeable = await getMergeableCards(interaction.user.id);
      const components: ActionRowBuilder[] =
      [];
      if (remainingMergeable.length > 0) {
      const againButton = new ButtonBuilder()
      .setCustomId("merge-again")
      .setLabel("Merge Another Card")
      .setStyle(ButtonStyle.Success);
      components.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
      againButton,
      ),
      );
      }
      await componentInteraction.update({
      content:
      "You've merged " +
      getMergeRequiredCopies(fromStars) +
      "x " +
      formatStars(fromStars) +
      " " +
      result.upgradedCard.song +
      " into " +
      formatStars(result.upgradedCard.stars) +
      " and earned " +
      result.creditsEarned +
      " credit" +
      (result.creditsEarned === 1 ? "" : "s") +
      ".  Your balance is now " +
      result.newBalance +
      " credit" +
      (result.newBalance === 1 ? "" : "s"),
      embeds,
      files,
      components,
      });
      } catch (error) {
      console.error("Merge error:", error);
      const message =
      error instanceof MergeError
      ? error.message
      : "Could not complete that merge: " + (error instanceof Error ? error.message : String(error));
      await componentInteraction.reply({
      content: "❌ " + message,
      ephemeral: true,
      });
      }
      }
      } finally {
        isMerging = false;
      }
      });
      collector.on("end", async () => {
      try {
      await interaction.editReply({ components: [] });
      } catch {
      // Ignore if message was deleted
      }
      });
      }
      function formatTradeOffer(card: OwnedCard | null, credits: number, accepted: boolean): string {
        const status = accepted ? "✅ Accepted" : "⏳ Waiting to accept";
        const parts: string[] = [];
        if (card) {
          parts.push(
            formatCompactStars(card.stars) +
              " " +
              card.song +
              " — " +
              card.artist +
              " (*" +
              card.album +
              "*)",
          );
        }
        if (credits > 0) {
          parts.push("**" + credits + "** credit" + (credits === 1 ? "" : "s"));
        }
        return parts.length > 0 ? parts.join("\n+ ") + "\n" + status : "Nothing offered yet · " + status;
      }

      function buildTradeView(params: {
        initiatorName: string;
        initiatorCards: OwnedCard[];
        initiatorSearch: string;
        initiatorOffer: OwnedCard | null;
        initiatorCredits: number;
        initiatorBalance: number;
        initiatorAccepted: boolean;
        targetName: string;
        targetCards: OwnedCard[];
        targetSearch: string;
        targetOffer: OwnedCard | null;
        targetCredits: number;
        targetBalance: number;
        targetAccepted: boolean;
        disabled?: boolean;
      }) {
        const {
          initiatorName,
          initiatorCards,
          initiatorSearch,
          initiatorOffer,
          initiatorCredits,
          initiatorBalance,
          initiatorAccepted,
          targetName,
          targetCards,
          targetSearch,
          targetOffer,
          targetCredits,
          targetBalance,
          targetAccepted,
          disabled = false,
        } = params;

        const initiatorHasOffer = Boolean(initiatorOffer) || initiatorCredits > 0;
        const targetHasOffer = Boolean(targetOffer) || targetCredits > 0;

        const embed = new EmbedBuilder()
          .setColor(0x57b887)
          .setTitle("Trade: " + initiatorName + " ⇄ " + targetName)
          .setDescription(
            "Select a card from your dropdown (use **Search Card** to filter) and/or click **Credits** to offer credits, then click Confirm once both offers are locked in.",
          )
          .addFields(
            {
              name: initiatorName + "'s Offer (Balance: " + initiatorBalance + " credits)",
              value: formatTradeOffer(initiatorOffer, initiatorCredits, initiatorAccepted),
              inline: false,
            },
            {
              name: targetName + "'s Offer (Balance: " + targetBalance + " credits)",
              value: formatTradeOffer(targetOffer, targetCredits, targetAccepted),
              inline: false,
            },
          )
          .setFooter({
            text: "Changing a card or credit amount automatically resets both acceptances.",
          });

        const filterAndSort = (list: OwnedCard[], query: string, selected: OwnedCard | null) => {
          const q = query.trim().toLowerCase();
          const filtered = q
            ? list.filter(
                (c) =>
                  c.song.toLowerCase().includes(q) ||
                  c.artist.toLowerCase().includes(q) ||
                  c.album.toLowerCase().includes(q),
              )
            : list;
          const sorted = [...filtered]
            .sort((a, b) => b.stars - a.stars || a.song.localeCompare(b.song))
            .slice(0, 24);
          if (selected && !sorted.some((c) => c.id === selected.id && c.stars === selected.stars)) {
            sorted.unshift(selected);
            if (sorted.length > 24) sorted.pop();
          }
          return sorted;
        };

        const rows: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [];

        if (initiatorCards.length > 0) {
          const initVisible = filterAndSort(initiatorCards, initiatorSearch, initiatorOffer);
          const initPlaceholder = initiatorSearch
            ? initiatorName + " (Filter: " + initiatorSearch + ")"
            : initiatorName + ": Choose a card (or None)...";
          rows.push(
            new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
              new StringSelectMenuBuilder()
                .setCustomId("trade-select-initiator")
                .setPlaceholder(initPlaceholder.slice(0, 150))
                .setDisabled(disabled)
                .addOptions([
                  {
                    label: "No Card (Credits Only)",
                    description: "Clear card from offer",
                    value: "none",
                    default: !initiatorOffer,
                  },
                  ...initVisible.map((card) => ({
                    label: (card.song + " (" + card.stars + "★)").slice(0, 100),
                    description: (card.artist + " · x" + card.quantity + " owned").slice(0, 100),
                    value: card.id + ":" + card.stars,
                    default: initiatorOffer?.id === card.id && initiatorOffer?.stars === card.stars,
                  })),
                ]),
            ),
          );
        }

        if (targetCards.length > 0) {
          const targVisible = filterAndSort(targetCards, targetSearch, targetOffer);
          const targPlaceholder = targetSearch
            ? targetName + " (Filter: " + targetSearch + ")"
            : targetName + ": Choose a card (or None)...";
          rows.push(
            new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
              new StringSelectMenuBuilder()
                .setCustomId("trade-select-target")
                .setPlaceholder(targPlaceholder.slice(0, 150))
                .setDisabled(disabled)
                .addOptions([
                  {
                    label: "No Card (Credits Only)",
                    description: "Clear card from offer",
                    value: "none",
                    default: !targetOffer,
                  },
                  ...targVisible.map((card) => ({
                    label: (card.song + " (" + card.stars + "★)").slice(0, 100),
                    description: (card.artist + " · x" + card.quantity + " owned").slice(0, 100),
                    value: card.id + ":" + card.stars,
                    default: targetOffer?.id === card.id && targetOffer?.stars === card.stars,
                  })),
                ]),
            ),
          );
        }

        const editRowButtons: ButtonBuilder[] = [];
        if (initiatorCards.length > 0) {
          editRowButtons.push(
            new ButtonBuilder()
              .setCustomId("trade-search-initiator")
              .setLabel((initiatorSearch ? "🔍 " + initiatorName + " (" + initiatorSearch + ")" : "🔍 Search (" + initiatorName + ")").slice(0, 80))
              .setStyle(ButtonStyle.Secondary)
              .setDisabled(disabled),
          );
        }
        if (targetCards.length > 0) {
          editRowButtons.push(
            new ButtonBuilder()
              .setCustomId("trade-search-target")
              .setLabel((targetSearch ? "🔍 " + targetName + " (" + targetSearch + ")" : "🔍 Search (" + targetName + ")").slice(0, 80))
              .setStyle(ButtonStyle.Secondary)
              .setDisabled(disabled),
          );
        }
        editRowButtons.push(
          new ButtonBuilder()
            .setCustomId("trade-credits-initiator")
            .setLabel(("Credits (" + initiatorName + ")").slice(0, 80))
            .setStyle(ButtonStyle.Primary)
            .setDisabled(disabled),
          new ButtonBuilder()
            .setCustomId("trade-credits-target")
            .setLabel(("Credits (" + targetName + ")").slice(0, 80))
            .setStyle(ButtonStyle.Primary)
            .setDisabled(disabled),
        );
        rows.push(
          new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(...editRowButtons),
        );

        const acceptInitiatorButton = new ButtonBuilder()
          .setCustomId("trade-accept-initiator")
          .setLabel(
            initiatorAccepted
              ? "✅ " + initiatorName + " Confirmed"
              : "Confirm (" + initiatorName + ")",
          )
          .setStyle(ButtonStyle.Success)
          .setDisabled(
            disabled || !initiatorHasOffer || !targetHasOffer || initiatorAccepted,
          );
        const acceptTargetButton = new ButtonBuilder()
          .setCustomId("trade-accept-target")
          .setLabel(
            targetAccepted
              ? "✅ " + targetName + " Confirmed"
              : "Confirm (" + targetName + ")",
          )
          .setStyle(ButtonStyle.Success)
          .setDisabled(
            disabled || !initiatorHasOffer || !targetHasOffer || targetAccepted,
          );
        const cancelButton = new ButtonBuilder()
          .setCustomId("trade-cancel")
          .setLabel("Cancel")
          .setStyle(ButtonStyle.Danger)
          .setDisabled(disabled);

        rows.push(
          new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
            acceptInitiatorButton,
            acceptTargetButton,
            cancelButton,
          ),
        );

        return { embeds: [embed], components: rows };
      }

      async function sendTradeSession(
        interaction: ChatInputCommandInteraction,
      ): Promise<void> {
        const initiator = interaction.user;
        const target = interaction.options.getUser("user", true);
        if (target.bot) {
          await interaction.editReply("You cannot trade with a bot.");
          return;
        }
        if (target.id === initiator.id) {
await interaction.editReply("You cannot start a trade with yourself.");
return;
}
const [rawInitiatorCards, rawTargetCards, initBal, targBal] = await Promise.all([
getCollection(initiator.id),
getCollection(target.id),
getPlayerBalance(initiator.id, initiator.username),
getPlayerBalance(target.id, target.username),
]);
const initiatorCards = rawInitiatorCards.filter(
(c) => !c.special && !c.imageFile?.startsWith("album-mastery-"),
);
const targetCards = rawTargetCards.filter(
(c) => !c.special && !c.imageFile?.startsWith("album-mastery-") && !c.id.startsWith("exclusive-"),
);
const initiatorBalance = initBal.credits;
const targetBalance = targBal.credits;
if (initiatorCards.length === 0 && initiatorBalance <= 0) {
await interaction.editReply("You don't have any cards or credits to trade yet!");
return;
}
if (targetCards.length === 0 && targetBalance <= 0) {
await interaction.editReply(target.username + " doesn't have any cards or credits to trade yet!");
return;
}
let initiatorSearch = "";
let targetSearch = "";
let initiatorOffer: OwnedCard | null = null;
let targetOffer: OwnedCard | null = null;
let initiatorCredits = 0;
let targetCredits = 0;
let initiatorAccepted = false;
let targetAccepted = false;
let completed = false;
const renderTrade = (disabled = false) =>
buildTradeView({
initiatorName: initiator.username,
initiatorCards,
initiatorSearch,
initiatorOffer,
initiatorCredits,
initiatorBalance,
initiatorAccepted,
targetName: target.username,
targetCards,
targetSearch,
targetOffer,
targetCredits,
targetBalance,
targetAccepted,
disabled,
});
const initialView = renderTrade();
const replyMessage = await interaction.editReply({
content: "<@" + target.id + ">, " + initiator.username + " wants to trade with you!",
embeds: initialView.embeds,
components: initialView.components,
});
const collector = replyMessage.createMessageComponentCollector({
time: 3 * 60 * 1000,
});
collector.on("collect", async (componentInteraction) => {
const clickerId = componentInteraction.user.id;
if (clickerId !== initiator.id && clickerId !== target.id) {
await componentInteraction.reply({
content:
"Only " +
initiator.username +
" and " +
target.username +
" can interact with this trade.",
ephemeral: true,
});
return;
}
if (
componentInteraction.isButton() &&
componentInteraction.customId === "trade-cancel"
) {
completed = true;
collector.stop("cancelled");
await componentInteraction.update({
content: "❌ Trade cancelled by " + componentInteraction.user.username + ".",
embeds: [],
components: [],
});
return;
}
if (
componentInteraction.isButton() &&
(componentInteraction.customId === "trade-search-initiator" ||
componentInteraction.customId === "trade-search-target")
) {
const isInit = componentInteraction.customId === "trade-search-initiator";
if ((isInit && clickerId !== initiator.id) || (!isInit && clickerId !== target.id)) {
await componentInteraction.reply({
content: "❌ You can only search your own cards.",
ephemeral: true,
});
return;
}
const modalId = "trade-search-" + Date.now();
const modal = new ModalBuilder()
.setCustomId(modalId)
.setTitle("Search Your Cards");
modal.addComponents(
new ActionRowBuilder().addComponents(
new TextInputBuilder()
.setCustomId("q")
.setLabel("Song title, artist, or album (blank to clear)")
.setStyle(TextInputStyle.Short)
.setRequired(false)
.setValue(isInit ? initiatorSearch : targetSearch),
),
);
await componentInteraction.showModal(modal);
try {
const sub = await componentInteraction.awaitModalSubmit({
filter: (m) => m.customId === modalId && m.user.id === clickerId,
time: 60000,
});
const q = sub.fields.getTextInputValue("q").trim();
if (isInit) initiatorSearch = q;
else targetSearch = q;
const v = renderTrade();
await sub.update({ embeds: v.embeds, components: v.components });
} catch {}
return;
}
if (
componentInteraction.isButton() &&
(componentInteraction.customId === "trade-credits-initiator" ||
componentInteraction.customId === "trade-credits-target")
) {
const isInit = componentInteraction.customId === "trade-credits-initiator";
if ((isInit && clickerId !== initiator.id) || (!isInit && clickerId !== target.id)) {
await componentInteraction.reply({
content: "❌ You can only set your own credits.",
ephemeral: true,
});
return;
}
const maxBal = isInit ? initiatorBalance : targetBalance;
const modalId = "trade-credits-" + Date.now();
const modal = new ModalBuilder()
.setCustomId(modalId)
.setTitle("Offer Credits");
modal.addComponents(
new ActionRowBuilder().addComponents(
new TextInputBuilder()
.setCustomId("amt")
.setLabel("Credits to offer (0 to " + maxBal + ")")
.setStyle(TextInputStyle.Short)
.setRequired(true)
.setValue(String(isInit ? initiatorCredits : targetCredits)),
),
);
await componentInteraction.showModal(modal);
try {
const sub = await componentInteraction.awaitModalSubmit({
filter: (m) => m.customId === modalId && m.user.id === clickerId,
time: 60000,
});
const raw = sub.fields.getTextInputValue("amt").trim();
const val = Number.parseInt(raw, 10);
if (!Number.isFinite(val) || val < 0 || String(val) !== raw || val > maxBal) {
await sub.reply({
content: "❌ Enter a valid number between 0 and " + maxBal + ".",
ephemeral: true,
});
return;
}
if (isInit) initiatorCredits = val;
else targetCredits = val;
initiatorAccepted = false;
targetAccepted = false;
const v = renderTrade();
await sub.update({ embeds: v.embeds, components: v.components });
} catch {}
return;
}
if (componentInteraction.isStringSelectMenu()) {
if (componentInteraction.customId === "trade-select-initiator") {
if (clickerId !== initiator.id) {
await componentInteraction.reply({
content: "❌ Only " + initiator.username + " can select from this dropdown.",
ephemeral: true,
});
return;
}
} else if (componentInteraction.customId === "trade-select-target") {
if (clickerId !== target.id) {
await componentInteraction.reply({
content: "❌ Only " + target.username + " can select from this dropdown.",
ephemeral: true,
});
return;
}
} else {
return;
}
const selected = componentInteraction.values.at(0);
if (!selected) return;
if (selected === "none") {
if (clickerId === initiator.id) initiatorOffer = null;
else targetOffer = null;
} else {
const splitIndex = selected.lastIndexOf(":");
const cardId = selected.slice(0, splitIndex);
const stars = Number.parseInt(selected.slice(splitIndex + 1), 10);
if (clickerId === initiator.id) {
initiatorOffer =
initiatorCards.find((c) => c.id === cardId && c.stars === stars) ?? null;
} else {
targetOffer =
targetCards.find((c) => c.id === cardId && c.stars === stars) ?? null;
}
}
initiatorAccepted = false;
targetAccepted = false;
const updatedView = renderTrade();
await componentInteraction.update({
embeds: updatedView.embeds,
components: updatedView.components,
});
return;
}
if (
componentInteraction.isButton() &&
(componentInteraction.customId === "trade-accept-initiator" ||
componentInteraction.customId === "trade-accept-target")
) {
if (
componentInteraction.customId === "trade-accept-initiator" &&
clickerId !== initiator.id
) {
await componentInteraction.reply({
content: "❌ Only " + initiator.username + " can click their Confirm button.",
ephemeral: true,
});
return;
}
if (
componentInteraction.customId === "trade-accept-target" &&
clickerId !== target.id
) {
await componentInteraction.reply({
content: "❌ Only " + target.username + " can click their Confirm button.",
ephemeral: true,
});
return;
}
if (
(!initiatorOffer && initiatorCredits <= 0) ||
(!targetOffer && targetCredits <= 0)
) {
await componentInteraction.reply({
content: "Both players must offer a card or credits before confirming.",
ephemeral: true,
});
return;
}
if (clickerId === initiator.id) initiatorAccepted = true;
else targetAccepted = true;
if (initiatorAccepted && targetAccepted) {
try {
const result = await executeCardTrade(
initiator.id,
initiator.username,
{
cardId: initiatorOffer?.id,
stars: initiatorOffer?.stars,
credits: initiatorCredits,
},
target.id,
target.username,
{
cardId: targetOffer?.id,
stars: targetOffer?.stars,
credits: targetCredits,
},
);
const [initiatorMastery, targetMastery] = await Promise.all([
checkAndGrantAlbumMastery(initiator.id),
checkAndGrantAlbumMastery(target.id),
]);
await announceMasteryUnlocks(interaction.channel, initiator.id, initiatorMastery);
await announceMasteryUnlocks(interaction.channel, target.id, targetMastery);
completed = true;
collector.stop("completed");
const receivedA = [
result.cardReceivedByA
? formatCompactStars(result.cardReceivedByA.stars) +
" " +
result.cardReceivedByA.song +
" — " +
result.cardReceivedByA.artist
: "",
result.creditsReceivedByA > 0
? "" +
result.creditsReceivedByA +
" credit" +
(result.creditsReceivedByA === 1 ? "" : "s")
: "",
]
.filter(Boolean)
.join("\n+ ");
const receivedB = [
result.cardReceivedByB
? formatCompactStars(result.cardReceivedByB.stars) +
" " +
result.cardReceivedByB.song +
" — " +
result.cardReceivedByB.artist
: "",
result.creditsReceivedByB > 0
? "" +
result.creditsReceivedByB +
" credit" +
(result.creditsReceivedByB === 1 ? "" : "s")
: "",
]
.filter(Boolean)
.join("\n+ ");
const summaryEmbed = new EmbedBuilder()
.setColor(0x57b887)
.setTitle("✅ Trade Complete!")
.addFields(
{
name: initiator.username + " received",
value: receivedA || "Nothing",
inline: false,
},
{
name: target.username + " received",
value: receivedB || "Nothing",
inline: false,
},
);
await componentInteraction.update({
content: "",
embeds: [summaryEmbed],
components: [],
});
} catch (error) {
completed = true;
collector.stop("error");
const message =
error instanceof TradeError
? error.message
: "Could not complete the trade due to a database error.";
await componentInteraction.update({
content: "❌ " + message,
embeds: [],
components: [],
});
}
return;
}
const waitingView = renderTrade();
await componentInteraction.update({
embeds: waitingView.embeds,
components: waitingView.components,
});
}
});
      collector.on("end", async () => {
      if (completed) return;
      try {
      await interaction.editReply({
      content: "⌛ This trade offer expired after 3 minutes.",
      components: [],
      });
      } catch {
      // Ignore if message was deleted
      }
      });
      }
      async function buildCatalogGridImage(
  cards: MusicCard[],
): Promise<AttachmentBuilder> {
  const cols = 5;
  const rows = Math.ceil(cards.length / cols);
  const thumbW = 240;
  const thumbH = 336;
  const gap = 16;
  const pad = 16;

  const canvasW = pad * 2 + cols * thumbW + (cols - 1) * gap;
  const canvasH = pad * 2 + rows * thumbH + (rows - 1) * gap;

  const composites: sharp.OverlayOptions[] = [];

  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    const col = i % cols;
    const row = Math.floor(i / cols);
    const left = pad + col * (thumbW + gap);
    const top = pad + row * (thumbH + gap);

    let tileBuffer: Buffer;
    try {
      tileBuffer = await sharp(cardImagePath(card.imageFile))
        .resize(thumbW, thumbH, { fit: "cover" })
        .png()
        .toBuffer();
    } catch {
      tileBuffer = await sharp({
        create: {
          width: thumbW,
          height: thumbH,
          channels: 4,
          background: { r: 44, g: 47, b: 56, alpha: 1 },
        },
      })
        .png()
        .toBuffer();
    }

    composites.push({ input: tileBuffer, left, top });
  }

  const gridBuffer = await sharp({
    create: {
      width: canvasW,
      height: canvasH,
      channels: 4,
      background: { r: 24, g: 26, b: 32, alpha: 1 },
    },
  })
    .composite(composites)
    .jpeg({ quality: 85 })
    .toBuffer();

  return new AttachmentBuilder(gridBuffer, { name: "catalog-grid.jpg" });
}

const openPackCooldowns = new Map<string, number>();
const OPEN_PACK_COOLDOWN_MS = 5_000;

const starIconPngCache = new Map<number, Buffer>();

async function getStarIconBuffer(stars: number, size: number = 48): Promise<Buffer> {
  const cached = starIconPngCache.get(stars);
  if (cached) {
    return sharp(cached).resize(size, size).png().toBuffer();
  }

  const emojiTag = STAR_EMOJI_BY_TIER[stars] ?? "";
  const idMatch = emojiTag.match(/:(\d+)>/);
  if (idMatch) {
    for (const ext of ["webp", "png"]) {
      try {
        const res = await fetch(
          "https://discordapp.com" + idMatch[1] + "." + ext + "?size=96",
        );
        if (res.ok) {
          const raw = Buffer.from(await res.arrayBuffer());
          starIconPngCache.set(stars, raw);
          return sharp(raw).resize(size, size).png().toBuffer();
        }
      } catch {
        // Try next format or shaded fallback
      }
    }
  }

  // Shaded 3D beveled 5-point star with crisp dark outline
  const tierHex: Record<number, [number, number]> = {
    1: [0xe2e6f0, 0x8e96aa], // Silver
    2: [0xf0a868, 0x9c5522], // Bronze
    3: [0xff5964, 0x9e1924], // Red
    4: [0xc77dff, 0x6a1b9a], // Purple
    5: [0x56cfe1, 0x1d4ed8], // Blue
  };
  const [lightHex, darkHex] = tierHex[stars] ?? [0xffe066, 0xb8860b];
  const lr = (lightHex >> 16) & 255, lg = (lightHex >> 8) & 255, lb = lightHex & 255;
  const dr = (darkHex >> 16) & 255, dg = (darkHex >> 8) & 255, db = darkHex & 255;

  const s = 96;
  const px = Buffer.alloc(s * s * 4, 0);
  const cx = (s - 1) / 2;
  const cy = (s - 1) / 2 + 2;
  const outerR = s * 0.44;
  const innerR = s * 0.20;
  const borderPad = 3.2;

  const verts: Array<[number, number]> = [];
  for (let k = 0; k < 10; k++) {
    const r = k % 2 === 0 ? outerR : innerR;
    const ang = -Math.PI / 2 + (k * Math.PI) / 5;
    verts.push([cx + r * Math.cos(ang), cy + r * Math.sin(ang)]);
  }

  function pointInStar(pxX: number, pxY: number, scale: number): boolean {
    let inside = false;
    for (let i = 0, j = 9; i < 10; j = i++) {
      const xi = cx + (verts[i][0] - cx) * scale;
      const yi = cy + (verts[i][1] - cy) * scale;
      const xj = cx + (verts[j][0] - cx) * scale;
      const yj = cy + (verts[j][1] - cy) * scale;
      const intersect =
        yi > pxY !== yj > pxY &&
        pxX < ((xj - xi) * (pxY - yi)) / (yj - yi + 1e-9) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }

  const outlineScale = (outerR + borderPad) / outerR;

  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const inFill = pointInStar(x, y, 1.0);
      const inOutline = inFill || pointInStar(x, y, outlineScale);
      if (!inOutline) continue;

      const idx4 = (y * s + x) * 4;
      if (!inFill) {
        px[idx4] = 20;
        px[idx4 + 1] = 22;
        px[idx4 + 2] = 30;
        px[idx4 + 3] = 245;
      } else {
        const grad = Math.min(1, Math.max(0, (y - (cy - outerR)) / (outerR * 1.9)));
        const facet = ((Math.atan2(y - cy, x - cx) + Math.PI) / (Math.PI / 5)) % 2 < 1 ? 0.88 : 1.04;
        const r = Math.min(255, Math.round((lr * (1 - grad) + dr * grad) * facet));
        const g = Math.min(255, Math.round((lg * (1 - grad) + dg * grad) * facet));
        const b = Math.min(255, Math.round((lb * (1 - grad) + db * grad) * facet));
        px[idx4] = r;
        px[idx4 + 1] = g;
        px[idx4 + 2] = b;
        px[idx4 + 3] = 255;
      }
    }
  }

  const rendered = await sharp(px, { raw: { width: s, height: s, channels: 4 } })
    .png()
    .toBuffer();
  starIconPngCache.set(stars, rendered);
  return sharp(rendered).resize(size, size).png().toBuffer();
}

async function renderPangoTextBuffer(
  markup: string,
  width: number,
  _bold: boolean = true,
): Promise<Buffer> {
  const fontFile = fileURLToPath(
    new URL("../assets/fonts/Montserrat-Medium.ttf", import.meta.url),
  );
  return sharp({
    text: {
      text: markup,
      font: "Montserrat",
      fontfile: fontFile,
      width,
      align: "centre",
      rgba: true,
    },
  })
    .png()
    .toBuffer();
}

function createCardSlotContainerBuffer(w: number, h: number, radius: number = 18): Buffer {
  const px = Buffer.alloc(w * h * 4, 0);
  const border = 2;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = Math.max(radius - x, 0, x - (w - 1 - radius));
      const dy = Math.max(radius - y, 0, y - (h - 1 - radius));
      const dist = Math.hypot(dx, dy);

      if (dist > radius) continue;

      const idx = (y * w + x) * 4;
      if (dist >= radius - border) {
        px[idx] = 225;
        px[idx + 1] = 230;
        px[idx + 2] = 242;
        px[idx + 3] = 185;
      } else {
        px[idx] = 16;
        px[idx + 1] = 18;
        px[idx + 2] = 25;
        px[idx + 3] = 180;
      }
    }
  }
  return px;
}

async function buildSingleMatPreviewAttachment(mat: {
  id: string;
  name: string;
  price: number;
  imageFile: string;
}): Promise<AttachmentBuilder> {
  const thumbW = 760;
  const thumbH = 428;
  let thumbBuf: Buffer;
  try {
    thumbBuf = await sharp(matImagePath(mat.imageFile))
      .resize(thumbW, thumbH, { fit: "cover" })
      .png()
      .toBuffer();
  } catch {
    thumbBuf = await sharp({
      create: {
        width: thumbW,
        height: thumbH,
        channels: 4,
        background: { r: 34, g: 37, b: 46, alpha: 1 },
      },
    })
      .png()
      .toBuffer();
  }
  return new AttachmentBuilder(thumbBuf, { name: "mat-preview.png" });
}

function extractBrightAccentHex(r: number, g: number, b: number): string {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;

  let h = 0;
  let s = 0;
  let l = (max + min) / 2;

  if (d !== 0) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      case bn:
        h = (rn - gn) / d + 4;
        break;
    }
    h /= 6;
  }

  // Ensure vibrant saturation (unless nearly grayscale) and high lightness for readability on dark pill
  const boostedS = s < 0.08 ? s : Math.min(0.95, Math.max(0.75, s * 1.55));
  const boostedL = Math.min(0.78, Math.max(0.66, l));

  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };

  let outR: number, outG: number, outB: number;
  if (boostedS === 0) {
    outR = outG = outB = boostedL;
  } else {
    const q = boostedL < 0.5 ? boostedL * (1 + boostedS) : boostedL + boostedS - boostedL * boostedS;
    const p = 2 * boostedL - q;
    outR = hue2rgb(p, q, h + 1 / 3);
    outG = hue2rgb(p, q, h);
    outB = hue2rgb(p, q, h - 1 / 3);
  }

  const toHex = (v: number) => Math.round(v * 255).toString(16).padStart(2, "0");
  return "#" + toHex(outR) + toHex(outG) + toHex(outB);
}

let albumVinylIconCache: Buffer | null = null;

async function getAlbumVinylIconBuffer(size: number = 20): Promise<Buffer> {
  if (albumVinylIconCache) {
    return sharp(albumVinylIconCache).resize(size, size).png().toBuffer();
  }

  // Render crisp 128x128 white vinyl disc + highlight wedge + beamed eighth note directly in RGBA
  const s = 128;
  const px = Buffer.alloc(s * s * 4, 0);
  const cx = 56;
  const cy = 62;

  function setWhite(x: number, y: number, a: number = 255) {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= s || iy < 0 || iy >= s) return;
    const p = (iy * s + ix) * 4;
    px[p] = 255;
    px[p + 1] = 255;
    px[p + 2] = 255;
    px[p + 3] = Math.max(px[p + 3], a);
  }

  function clearPx(x: number, y: number) {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= s || iy < 0 || iy >= s) return;
    const p = (iy * s + ix) * 4;
    px[p + 3] = 0;
  }

  // 1. Main vinyl disc (r=50), inner label ring cutout (r=19), spindle dot (r=6), and highlight wedge
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);
      if (dist <= 50) {
        const ang = Math.atan2(dy, dx); // radians
        const inWedge = dist >= 24 && dist <= 46 && ang >= -2.45 && ang <= -1.85;
        const inLabelCutout = dist > 6 && dist <= 19;
        if (!inWedge && !inLabelCutout) {
          setWhite(x, y, 255);
        }
      }
    }
  }

  // 2. Knockout gap around overlapping beamed eighth note (♫) on bottom-right
  const clearDisc = (x0: number, y0: number, r: number) => {
    for (let y = Math.floor(y0 - r); y <= Math.ceil(y0 + r); y++) {
      for (let x = Math.floor(x0 - r); x <= Math.ceil(x0 + r); x++) {
        if (Math.hypot(x - x0, y - y0) <= r) clearPx(x, y);
      }
    }
  };
  const clearLine = (x1: number, y1: number, x2: number, y2: number, halfW: number) => {
    const steps = Math.ceil(Math.hypot(x2 - x1, y2 - y1) * 2);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      clearDisc(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, halfW);
    }
  };

  clearDisc(78, 106, 17);
  clearDisc(106, 98, 17);
  clearLine(88, 104, 88, 66, 8);
  clearLine(116, 96, 116, 58, 8);
  clearLine(88, 66, 116, 58, 9);

  // 3. Draw crisp white beamed eighth note (♫)
  const drawDisc = (x0: number, y0: number, r: number) => {
    for (let y = Math.floor(y0 - r); y <= Math.ceil(y0 + r); y++) {
      for (let x = Math.floor(x0 - r); x <= Math.ceil(x0 + r); x++) {
        if (Math.hypot(x - x0, y - y0) <= r) setWhite(x, y, 255);
      }
    }
  };
  const drawLine = (x1: number, y1: number, x2: number, y2: number, halfW: number) => {
    const steps = Math.ceil(Math.hypot(x2 - x1, y2 - y1) * 2);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      drawDisc(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, halfW);
    }
  };

  drawDisc(78, 106, 12);
  drawDisc(106, 98, 12);
  drawLine(88, 104, 88, 66, 4);
  drawLine(116, 96, 116, 58, 4);
  drawLine(88, 66, 116, 58, 5.5);

  const rendered = await sharp(px, { raw: { width: s, height: s, channels: 4 } })
    .resize(size, size, { kernel: sharp.kernel.lanczos3 })
    .png()
    .toBuffer();
  albumVinylIconCache = rendered;
  return rendered;
}

let crownIconPngCache: Buffer | null = null;

async function getCrownIconBuffer(size: number = 56): Promise<Buffer> {
  if (crownIconPngCache) {
    return sharp(crownIconPngCache).resize(size, size).png().toBuffer();
  }

  // Render at 256x256 with smooth anti-aliasing and a soft warm-bronze outline
  const s = 256;
  const px = Buffer.alloc(s * s * 4, 0);
  const cx = (s - 1) / 2;

  const crownVerts = [
    { x: 42, y: 178 },
    { x: 30, y: 84 },
    { x: 84, y: 128 },
    { x: 128, y: 54 },
    { x: 172, y: 128 },
    { x: 226, y: 84 },
    { x: 214, y: 178 },
  ];

  const tipOrbs = [
    { x: 30, y: 78, r: 13 },
    { x: 128, y: 48, r: 15.5 },
    { x: 226, y: 78, r: 13 },
  ];

  function isInsideShape(pxX: number, pxY: number, expand: number): boolean {
    let inside = false;
    for (let i = 0, j = crownVerts.length - 1; i < crownVerts.length; j = i++) {
      const xi = crownVerts[i].x;
      const yi = crownVerts[i].y;
      const xj = crownVerts[j].x;
      const yj = crownVerts[j].y;
      const intersect =
        yi > pxY !== yj > pxY &&
        pxX < ((xj - xi) * (pxY - yi)) / (yj - yi + 1e-9) + xi;
      if (intersect) inside = !inside;
    }
    if (inside) return true;

    // Rounded lower band
    if (pxX >= 42 && pxX <= 214 && pxY >= 186 && pxY <= 208) return true;

    // Tip orbs
    for (const orb of tipOrbs) {
      if (Math.hypot(pxX - orb.x, pxY - orb.y) <= orb.r + expand) return true;
    }

    if (expand > 0) {
      // Uniform thin dilation around polygon & band edges
      const steps = 12;
      for (let k = 0; k < steps; k++) {
        const ang = (k * Math.PI * 2) / steps;
        const sx = pxX + Math.cos(ang) * expand;
        const sy = pxY + Math.sin(ang) * expand;
        if (isInsideShape(sx, sy, 0)) return true;
      }
    }
    return false;
  }

  const outlineWidth = 4.2;

  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const inCore = isInsideShape(x, y, 0);
      const inBorder = !inCore && isInsideShape(x, y, outlineWidth);
      if (!inCore && !inBorder) continue;

      const p = (y * s + x) * 4;
      if (inBorder) {
        // Soft warm dark-amber border instead of harsh black
        px[p] = 112;
        px[p + 1] = 76;
        px[p + 2] = 18;
        px[p + 3] = 235;
      } else {
        // 3D faceted gold gradient (bright top-left highlight -> rich warm gold)
        const vGrad = Math.max(0, Math.min(1, (y - 45) / 165));
        const hFacet = x < cx ? 1.04 : 0.94;
        const r = Math.min(255, Math.round((255 - vGrad * 28) * hFacet));
        const g = Math.min(255, Math.round((226 - vGrad * 54) * hFacet));
        const b = Math.min(255, Math.round((98 - vGrad * 46) * hFacet));
        px[p] = r;
        px[p + 1] = g;
        px[p + 2] = b;
        px[p + 3] = 255;

        // Subtle inner rim highlight near top edges
        const isTopHighlight = !isInsideShape(x, y - 4, 0) && y < 185;
        if (isTopHighlight) {
          px[p] = Math.min(255, px[p] + 22);
          px[p + 1] = Math.min(255, px[p + 1] + 22);
          px[p + 2] = Math.min(255, px[p + 2] + 45);
        }

        // Center sapphire jewel with soft bezel & specular glint
        const jewelDist = Math.hypot(x - cx, y - 144);
        if (jewelDist <= 16.5) {
          if (jewelDist > 13.5) {
            px[p] = 148;
            px[p + 1] = 104;
            px[p + 2] = 26;
          } else {
            px[p] = 64;
            px[p + 1] = 192;
            px[p + 2] = 250;
            if (Math.hypot(x - (cx - 4), y - 140) <= 3.5) {
              px[p] = 215;
              px[p + 1] = 245;
              px[p + 2] = 255;
            }
          }
        }
      }
    }
  }

  const rendered = await sharp(px, { raw: { width: s, height: s, channels: 4 } })
    .resize(size, size, { kernel: sharp.kernel.lanczos3 })
    .png()
    .toBuffer();
  crownIconPngCache = rendered;
  return rendered;
}

function idxSourceForEmojiLookup(): string[] {
  const ids = new Set<string>(["1575031920071540801"]);
  for (const [id, emoji] of client.emojis.cache) {
    if (emoji.name && /crown|album|mastery|special/i.test(emoji.name)) {
      ids.add(id);
    }
  }
  return Array.from(ids);
}

async function applyStaticHoloEffect(cardPngBuffer: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(cardPngBuffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  const px = Buffer.from(data);

  const sparkles = [
    { x: Math.round(w * 0.22), y: Math.round(h * 0.20), r: 16 },
    { x: Math.round(w * 0.78), y: Math.round(h * 0.28), r: 19 },
    { x: Math.round(w * 0.34), y: Math.round(h * 0.48), r: 14 },
    { x: Math.round(w * 0.70), y: Math.round(h * 0.62), r: 17 },
    { x: Math.round(w * 0.25), y: Math.round(h * 0.76), r: 15 },
    { x: Math.round(w * 0.80), y: Math.round(h * 0.84), r: 13 },
    { x: Math.round(w * 0.52), y: Math.round(h * 0.16), r: 13 },
  ];

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx4 = (y * w + x) * 4;
      const alpha = px[idx4 + 3];
      if (alpha === 0) continue;

      let r = px[idx4];
      let g = px[idx4 + 1];
      let b = px[idx4 + 2];

      // 1. Diagonal iridescent rainbow holo sheen
      const diag = (x / w) * 0.68 + (y / h) * 0.32;
      const band1 = Math.exp(-Math.pow((diag - 0.36) / 0.11, 2));
      const band2 = Math.exp(-Math.pow((diag - 0.74) / 0.09, 2)) * 0.65;
      const sheen = Math.min(1, band1 + band2);

      if (sheen > 0.01) {
        const phase = (x * 0.025 + y * 0.018);
        const prismR = 165 + 90 * Math.sin(phase);
        const prismG = 175 + 80 * Math.sin(phase + 2.094);
        const prismB = 190 + 65 * Math.sin(phase + 4.188);
        const mix = sheen * 0.30;
        r = r * (1 - mix) + prismR * mix;
        g = g * (1 - mix) + prismG * mix;
        b = b * (1 - mix) + prismB * mix;
      }

      // 2. Crisp 4-point star sparkles
      for (const sp of sparkles) {
        const dx = Math.abs(x - sp.x);
        const dy = Math.abs(y - sp.y);
        if (dx <= sp.r && dy <= sp.r) {
          const dist = Math.hypot(dx, dy);
          const core = Math.max(0, 1 - dist / (sp.r * 0.35));
          const horizRay =
            dy <= 1.6 ? Math.max(0, 1 - dx / sp.r) * (1 - dy / 2.2) : 0;
          const vertRay =
            dx <= 1.6 ? Math.max(0, 1 - dy / sp.r) * (1 - dx / 2.2) : 0;
          const flare = Math.min(1, core * 1.15 + Math.max(horizRay, vertRay) * 0.95);
          if (flare > 0.01) {
            r = r + (255 - r) * flare;
            g = g + (252 - g) * flare;
            b = b + (232 - b) * flare;
          }
        }
      }

      // 3. Metallic gold inner border (3px)
      if (x < 3 || x >= w - 3 || y < 3 || y >= h - 3) {
        r = r * 0.25 + 247 * 0.75;
        g = g * 0.25 + 213 * 0.75;
        b = b * 0.25 + 96 * 0.75;
      }

      px[idx4] = Math.min(255, Math.max(0, Math.round(r)));
      px[idx4 + 1] = Math.min(255, Math.max(0, Math.round(g)));
      px[idx4 + 2] = Math.min(255, Math.max(0, Math.round(b)));
    }
  }

  return sharp(px, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
}

async function buildShowcaseMatAttachment(
  showcase: PlayerShowcase,
  username: string = "PLAYER",
): Promise<AttachmentBuilder> {
  const canvasW = 1120;
  const canvasH = 630;
  const boxW = 282;
  const boxH = 484;
  const gap = 50;
  const customMat = showcase.matInfo;
  const hideDefaultContainers = Boolean(customMat?.customContainers);
  const baseStartX = Math.floor((canvasW - (3 * boxW + 2 * gap)) / 2);
  const boxLeftBySlot = Array.of(baseStartX, baseStartX + boxW + gap, baseStartX + 2 * (boxW + gap));
  const boxTopBySlot = Array.of(118, 98, 118);
  const bannerW = 380;
  const bannerH = 44;
  const bannerX1 = Math.floor((canvasW - bannerW) / 2);
  const bannerX2 = bannerX1 + bannerW;

  let baseMatBuffer: Buffer | null = null;
  let artistAccentHex = "#f7d560";
  if (customMat) {
    try {
      baseMatBuffer = await sharp(matImagePath(customMat.imageFile))
        .resize(canvasW, canvasH, { fit: "cover" })
        .png()
        .toBuffer();
      const stats = await sharp(baseMatBuffer).stats();
      if (stats.dominant) {
        artistAccentHex = extractBrightAccentHex(
          stats.dominant.r,
          stats.dominant.g,
          stats.dominant.b,
        );
      }
    } catch {
      baseMatBuffer = null;
    }
  }

  const matPx = Buffer.alloc(canvasW * canvasH * 4);
  if (!baseMatBuffer) {
    for (let y = 0; y < canvasH; y++) {
      for (let x = 0; x < canvasW; x++) {
        const p = (y * canvasW + x) * 4;
        const isOuterBorder = x < 4 || x >= canvasW - 4 || y < 4 || y >= canvasH - 4;
        const isInnerTrim =
          (x >= 12 && x <= 13 && y >= 12 && y < canvasH - 12) ||
          (x >= canvasW - 14 && x <= canvasW - 13 && y >= 12 && y < canvasH - 12) ||
          (y >= 12 && y <= 13 && x >= 12 && x < canvasW - 12) ||
          (y >= canvasH - 14 && y <= canvasH - 13 && x >= 12 && x < canvasW - 12);
        const slopeOffset = Math.floor((y - 10) * 0.45);
        const inBannerFill =
          y >= 10 && y <= 10 + bannerH && x >= bannerX1 + slopeOffset && x <= bannerX2 - slopeOffset;
        const inBannerBorder =
          y >= 10 && y <= 14 + bannerH && x >= bannerX1 + slopeOffset - 4 && x <= bannerX2 - slopeOffset + 4 && !inBannerFill;
        if (inBannerFill) {
          matPx[p] = 245; matPx[p + 1] = 246; matPx[p + 2] = 250; matPx[p + 3] = 255;
        } else if (inBannerBorder) {
          matPx[p] = 45; matPx[p + 1] = 48; matPx[p + 2] = 58; matPx[p + 3] = 255;
        } else if (isOuterBorder) {
          matPx[p] = 50; matPx[p + 1] = 54; matPx[p + 2] = 66; matPx[p + 3] = 255;
        } else if (isInnerTrim) {
          matPx[p] = 72; matPx[p + 1] = 77; matPx[p + 2] = 92; matPx[p + 3] = 255;
        } else {
          matPx[p] = 26; matPx[p + 1] = 28; matPx[p + 2] = 35; matPx[p + 3] = 255;
        }
      }
    }
  }

  const composites: sharp.OverlayOptions[] = [];
  const safeUser = username.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").toUpperCase().slice(0, 18);
  try {
    if (hideDefaultContainers) {
      const userMainBuf = await renderPangoTextBuffer('<span foreground="#ffffff" font_desc="Montserrat Bold 26" letter_spacing="1400">' + safeUser + "</span>", bannerW - 24, true);
      const userMeta = await sharp(userMainBuf).metadata();
      const uW = userMeta.width ?? 220;
      const uH = userMeta.height ?? 28;
      const pillW = Math.min(bannerW, Math.max(220, uW + 44));
      const pillH = 44;
      const pillLeft = Math.floor((canvasW - pillW) / 2);
      const pillTop = 10;
      const pillRaw = createCardSlotContainerBuffer(pillW, pillH, 14);
      for (let k = 3; k < pillRaw.length; k += 4) {
        if (pillRaw[k] > 0) {
          pillRaw[k - 3] = 12;
          pillRaw[k - 2] = 14;
          pillRaw[k - 1] = 20;
          pillRaw[k] = 190;
        }
      }
      const pillPng = await sharp(pillRaw, { raw: { width: pillW, height: pillH, channels: 4 } }).png().toBuffer();
      const userLeft = Math.floor((canvasW - uW) / 2);
      const userTop = pillTop + Math.floor((pillH - uH) / 2);
      composites.push({ input: pillPng, left: pillLeft, top: pillTop });
      composites.push({ input: userMainBuf, left: userLeft, top: userTop });
    } else {
      const userTextBuf = await renderPangoTextBuffer('<span foreground="#1a1c23" font_desc="Montserrat Bold 28" letter_spacing="1200">' + safeUser + "</span>", bannerW - 30, true);
      const userMeta = await sharp(userTextBuf).metadata();
      const userLeft = Math.floor((canvasW - (userMeta.width ?? bannerW)) / 2);
      const userTop = 10 + Math.floor((bannerH - (userMeta.height ?? 28)) / 2);
      composites.push({ input: userTextBuf, left: userLeft, top: userTop });
    }
  } catch {}

  const containerRaw = createCardSlotContainerBuffer(boxW, boxH, 18);
  const containerPng = await sharp(containerRaw, { raw: { width: boxW, height: boxH, channels: 4 } }).png().toBuffer();

  for (let i = 0; i < 3; i++) {
    const slotItem = showcase.slots[i];
    const boxX = boxLeftBySlot[i];
    const boxTopY = boxTopBySlot[i];
    if (!hideDefaultContainers) {
      composites.push({ input: containerPng, left: boxX, top: boxTopY });
    }
    if (!slotItem || !slotItem.card) continue;
    const card = slotItem.card;
    const innerPad = 12;
    const innerW = boxW - innerPad * 2;
    const innerH = 374;
    let cardBuf: Buffer;
    try {
      cardBuf = await sharp(cardImagePath(card.imageFile)).trim().resize(innerW, innerH, { fit: "fill" }).png().toBuffer();
    } catch {
      cardBuf = await sharp({ create: { width: innerW, height: innerH, channels: 4, background: { r: 46, g: 50, b: 62, alpha: 1 } } }).png().toBuffer();
    }
    if (card.special) {
      cardBuf = await applyStaticHoloEffect(cardBuf);
    }
    composites.push({ input: cardBuf, left: boxX + innerPad, top: boxTopY + innerPad });

    const isLeftStars = showcase.starPosition === "left";
    if (card.special) {
      const crownSize = 56;
      const crownBuf = await getCrownIconBuffer(crownSize);
      if (isLeftStars) {
        const crownLeft = Math.max(4, boxX - Math.round(crownSize * 0.48));
        const crownTop = boxTopY + 18;
        composites.push({ input: crownBuf, left: crownLeft, top: crownTop });
      } else {
        const crownLeft = boxX + Math.floor((boxW - crownSize) / 2);
        const crownTop = boxTopY - Math.round(crownSize * 0.52);
        composites.push({ input: crownBuf, left: crownLeft, top: Math.max(4, crownTop) });
      }
    } else {
      const starCount = Math.min(Math.max(card.stars, 1), 5);
      const starSize = 46;
      const starOverlap = -3;
      if (isLeftStars) {
        const starLeftX = Math.max(4, boxX - Math.round(starSize * 0.48));
        let cursorY = boxTopY + 14;
        for (let s = 0; s < starCount; s++) {
          const starBuf = await getStarIconBuffer(starCount, starSize);
          composites.push({ input: starBuf, left: starLeftX, top: cursorY });
          cursorY += starSize + starOverlap;
        }
      } else {
        const totalStarsW = starCount * starSize + (starCount - 1) * starOverlap;
        let cursorX = boxX + Math.floor((boxW - totalStarsW) / 2);
        const starTopY = boxTopY - Math.round(starSize * 0.48);
        for (let s = 0; s < starCount; s++) {
          const starBuf = await getStarIconBuffer(starCount, starSize);
          composites.push({ input: starBuf, left: cursorX, top: Math.max(4, starTopY) });
          cursorX += starSize + starOverlap;
        }
      }
    }

    const displaySong = (card.special ? card.album : card.song).toUpperCase();
    const displayArtist = card.artist.toUpperCase();
    const escSong = displaySong.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const escArtist = displayArtist.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    try {
      const scrimW = boxW - 28;
      const scrimH = 68;
      const scrimLeft = boxX + 14;
      const scrimTop = boxTopY + boxH - scrimH - 12;

      const scrimRaw = createCardSlotContainerBuffer(scrimW, scrimH, 12);
      for (let k = 3; k < scrimRaw.length; k += 4) {
        if (scrimRaw[k] > 0) {
          scrimRaw[k - 3] = 12;
          scrimRaw[k - 2] = 14;
          scrimRaw[k - 1] = 20;
          scrimRaw[k] = 190;
        }
      }
      const scrimPng = await sharp(scrimRaw, { raw: { width: scrimW, height: scrimH, channels: 4 } }).png().toBuffer();
      composites.push({ input: scrimPng, left: scrimLeft, top: scrimTop });

      if (card.special) {
        const iconSize = 32;
        const iconGap = 10;
        const textMaxW = scrimW - 20 - iconSize - iconGap;
        const songMarkup = '<span foreground="#ffffff" font_desc="Montserrat Bold 16" letter_spacing="400" line_height="0.95">' + escSong + "</span>";
        const artistMarkup = '<span foreground="' + artistAccentHex + '" font_desc="Montserrat Bold 12" letter_spacing="650">' + escArtist + "</span>";
        const [songBuf, artistBuf, vinylBuf] = await Promise.all([
          renderPangoTextBuffer(songMarkup, textMaxW, false),
          renderPangoTextBuffer(artistMarkup, textMaxW, false),
          getAlbumVinylIconBuffer(iconSize),
        ]);
        const [sMeta, aMeta] = await Promise.all([
          sharp(songBuf).metadata(),
          sharp(artistBuf).metadata(),
        ]);
        const sW = sMeta.width ?? 100;
        const sH = sMeta.height ?? 18;
        const aW = aMeta.width ?? 80;
        const aH = aMeta.height ?? 14;
        const textBlockW = Math.max(sW, aW);
        const lineGap = 3;
        const textBlockH = sH + lineGap + aH;

        const groupW = iconSize + iconGap + textBlockW;
        const groupLeft = Math.max(scrimLeft + 8, boxX + Math.floor((boxW - groupW) / 2));
        const iconLeft = groupLeft;
        const iconTop = scrimTop + Math.floor((scrimH - iconSize) / 2);
        const textLeft = iconLeft + iconSize + iconGap;
        const textTop = scrimTop + Math.max(2, Math.floor((scrimH - textBlockH) / 2));

        composites.push({ input: vinylBuf, left: iconLeft, top: iconTop });
        composites.push({ input: songBuf, left: textLeft, top: textTop });
        composites.push({ input: artistBuf, left: textLeft, top: textTop + sH + lineGap });
      } else {
        const mainMarkup = '<span foreground="#ffffff" font_desc="Montserrat Bold 16" letter_spacing="400" line_height="0.92">' + escSong + '</span>\n<span foreground="' + artistAccentHex + '" font_desc="Montserrat Bold 12" letter_spacing="650">' + escArtist + "</span>";
        const captionBuf = await renderPangoTextBuffer(mainMarkup, scrimW - 16, true);
        const capMeta = await sharp(captionBuf).metadata();
        const capW = capMeta.width ?? (scrimW - 16);
        const capH = capMeta.height ?? 38;
        const capLeft = boxX + Math.floor((boxW - capW) / 2);
        const capTop = scrimTop + Math.max(2, Math.floor((scrimH - capH) / 2));

        composites.push({ input: captionBuf, left: Math.max(scrimLeft + 4, capLeft), top: capTop });
      }
    } catch {}
  }

  const baseSharp = baseMatBuffer ? sharp(baseMatBuffer) : sharp(matPx, { raw: { width: canvasW, height: canvasH, channels: 4 } });
  const finalBuffer = await baseSharp.composite(composites).png().toBuffer();
  const uniqueName = "showcase-mat-" + Date.now() + ".png";
  return new AttachmentBuilder(finalBuffer, { name: uniqueName });
}
async function handleInteraction(interaction: ChatInputCommandInteraction) {
      const ADMIN_IDS = new Set(["1241453297244831767", "933548595683131413"]);
      if (interaction.commandName === "giveaway") {
      if (!ADMIN_IDS.has(interaction.user.id)) {
        return interaction.reply({ content: "❌ You do not have permission to use this developer command.", ephemeral: true });
      }
      const durationSec = Number(interaction.options.getString("duration", true));
      const prizeType = interaction.options.getString("prize_type", true);
      const amount = interaction.options.getInteger("amount", true);
      const itemId = interaction.options.getString("item")?.trim() ?? "";
      const stars = interaction.options.getInteger("stars") ?? undefined;
      const winnerCount = interaction.options.getInteger("winners") ?? 1;
      let prizeLabel = "";
      let selectedCard: Awaited<ReturnType<typeof getSortedCatalog>>[number] | undefined;
      let selectedMat: Awaited<ReturnType<typeof getActiveShowcaseMats>>[number] | undefined;
      if (prizeType === "credits") {
        prizeLabel = "**" + amount + " " + CURRENCY_NAME + "**";
      } else if (prizeType === "card") {
        if (!itemId) return interaction.reply({ content: "❌ Please choose a card in the item option.", ephemeral: true });
        selectedCard = (await getSortedCatalog()).find((c) => c.id === itemId);
        if (!selectedCard) return interaction.reply({ content: "❌ Could not find that card.", ephemeral: true });
        const cardTitle = selectedCard.special ? selectedCard.album + " (Album Card)" : selectedCard.song + (stars ? " (" + stars + "★)" : "");
        prizeLabel = "**" + amount + "× " + cardTitle + "** — *" + selectedCard.artist + "*";
      } else if (prizeType === "mat") {
        if (!itemId) return interaction.reply({ content: "❌ Please choose a showcase mat in the item option.", ephemeral: true });
        selectedMat = (await getActiveShowcaseMats()).find((m) => m.id === itemId);
        if (!selectedMat) return interaction.reply({ content: "❌ Could not find that showcase mat.", ephemeral: true });
        prizeLabel = "**" + selectedMat.name + "** (Showcase Mat)";
      }
      const endUnix = Math.floor((Date.now() + durationSec * 1000) / 1000);
      const entrants = new Map<string, string>();
      const btnId = "giveaway-enter-" + Date.now();
      const makeEmbed = (ended: boolean, winnersText?: string) => new EmbedBuilder()
        .setColor(ended ? 0x95a5a6 : 0xf7d560)
        .setTitle(ended ? "🎉 Giveaway Ended!" : "Giveaway")
        .setDescription("**Prize:** " + prizeLabel + "\n**Winners:** " + winnerCount + "\n**Entries:** " + entrants.size + "\n" + (ended ? "**Ended:** <t:" + endUnix + ":R>" : "**Ends:** <t:" + endUnix + ":R> (<t:" + endUnix + ":t>)") + (winnersText ? "\n\n🏆 **Winner(s):** " + winnersText : ""))
        .setFooter({ text: "Hosted by " + interaction.user.username });
      const makeRow = (disabled: boolean) => new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        new ButtonBuilder().setCustomId(btnId).setLabel(disabled ? "Giveaway Ended (" + entrants.size + " entries)" : "🎉 Enter Giveaway (" + entrants.size + ")").setStyle(disabled ? ButtonStyle.Secondary : ButtonStyle.Success).setDisabled(disabled)
      );
      await interaction.reply({ embeds: [makeEmbed(false)], components: [makeRow(false)] });
      const msg = await interaction.fetchReply();
      const collector = msg.createMessageComponentCollector({ time: durationSec * 1000 });
      collector.on("collect", async (bi) => {
        if (!bi.isButton() || bi.customId !== btnId) return;
        if (entrants.has(bi.user.id)) { await bi.reply({ content: "✅ You are already entered!", ephemeral: true }); return; }
        entrants.set(bi.user.id, bi.user.username);
        await bi.update({ embeds: [makeEmbed(false)], components: [makeRow(false)] });
      });
      collector.on("end", async () => {
        try {
          if (entrants.size === 0) {
            await interaction.editReply({ embeds: [makeEmbed(true, "No one entered.")], components: [makeRow(true)] });
            return;
          }
          const pool = Array.from(entrants.entries()).sort(() => Math.random() - 0.5);
          const winners = pool.slice(0, Math.min(winnerCount, pool.length));
          for (const [winId, winName] of winners) {
            try {
              if (prizeType === "credits") await addCreditsAdmin(winId, winName, amount);
              else if (prizeType === "card" && selectedCard) {
                await adminGiveCardToPlayer({ discordUserId: winId, username: winName, cardId: selectedCard.id, stars, quantity: amount });
                await checkAndGrantAlbumMastery(winId);
              } else if (prizeType === "mat" && selectedMat) {
                await adminGrantShowcaseMat(winId, selectedMat.id);
              }
            } catch (e) { console.error("Giveaway grant error:", e); }
          }
          const mentions = winners.map(([id]) => "<@" + id + ">").join(", ");
          await interaction.editReply({ embeds: [makeEmbed(true, mentions)], components: [makeRow(true)] });
          if (interaction.channel && "send" in interaction.channel) {
            await interaction.channel.send({ content: "🎉 Congratulations " + mentions + "! You won " + prizeLabel + "!", allowedMentions: { users: winners.map(([id]) => id) } });
          }
        } catch (e) { console.error("Giveaway end error:", e); }
      });
      return;
    }
    if (interaction.commandName === "removecard") {
      if (!ADMIN_IDS.has(interaction.user.id)) {
        return interaction.reply({ content: "❌ You do not have permission to use this developer command.", ephemeral: true });
      }
      const targetUser = interaction.options.getUser("user", true);
      const cardId = interaction.options.getString("card", true).trim();
      const stars = interaction.options.getInteger("stars") ?? undefined;
      const quantity = interaction.options.getInteger("quantity") ?? 1;
      await interaction.deferReply({ ephemeral: true });
      try {
        const res = await adminRemoveCardFromPlayer({
          discordUserId: targetUser.id,
          cardId,
          stars,
          quantity,
        });
        const cardLabel = res.card.special
          ? "**" + res.card.album + " (Album Card)** — *" + res.card.artist + "*"
          : formatStars(res.stars) + " **" + res.card.song + "** — *" + res.card.artist + "* (" + res.card.album + ")";
        return interaction.editReply({
          content:
            "✅ Removed **" + res.quantityRemoved + "×** " + cardLabel +
            " from **" + targetUser.username + "**'s collection (remaining: **x" + res.remainingQuantity + "**).",
        });
      } catch (error) {
        return interaction.editReply({
          content: "❌ " + (error instanceof Error ? error.message : "Could not remove card."),
        });
      }
    }
    if (interaction.commandName === "addcredits") {
      if (!ADMIN_IDS.has(interaction.user.id)) {
      return interaction.reply({
      content: "❌ You do not have permission to use this developer command.",
      ephemeral: true,
      });
      }
      const targetUser = interaction.options.getUser("target");
      const amount = interaction.options.getInteger("amount");
      if (!targetUser || !amount || amount <= 0) {
      return interaction.reply({
      content:
      "❌ Please provide a valid target user and a positive number of credits.",
      ephemeral: true,
      });
      }
      try {
      await addCreditsAdmin(targetUser.id, targetUser.username, amount);
      return interaction.reply({
      content:
      "✅ Successfully added " +
      amount +
      " " +
      CURRENCY_NAME +
      " to " +
      targetUser.username +
      "!",
      ephemeral: true,
      });
      } catch (error) {
      console.error("Admin grant execution loop error:", error);
      return interaction.reply({
      content:
      "❌ Failed to update credits inside the database repository data tables.",
      ephemeral: true,
      });
      }
      }
            if (interaction.commandName === "addexclusive") {
        if (!ADMIN_IDS.has(interaction.user.id)) return interaction.reply({ content: "❌ You do not have permission to use this developer command.", ephemeral: true });
        const artist = interaction.options.getString("artist", true).trim();
        const song = interaction.options.getString("name", true).trim();
        const album = "Exclusive";
        const cap = interaction.options.getInteger("cap", true);
        const attachment = interaction.options.getAttachment("image", true);
        if (!attachment.contentType?.startsWith("image/")) return interaction.reply({ content: "❌ Please attach a valid image file.", ephemeral: true });
        await interaction.deferReply({ ephemeral: true });
        try {
          const res = await fetch(attachment.url);
          if (!res.ok) throw new Error("Failed to download image.");
          const rawBuf = Buffer.from(await res.arrayBuffer());
          const fontFile = fileURLToPath(new URL("../assets/fonts/Montserrat-BoldItalic.ttf", import.meta.url));
          const baseSlug = ("exclusive-" + artist + "-" + song).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
          const probe = sharp(rawBuf).ensureAlpha();
          const pMeta = await probe.metadata();
          const imgW = pMeta.width || 600;
          const imgH = pMeta.height || 840;
          const { data: alphaData } = await probe.extractChannel(3).raw().toBuffer({ resolveWithObject: true });
          let minX = imgW, minY = imgH, maxX = 0, maxY = 0;
          for (let y = 0; y < imgH; y++) {
            for (let x = 0; x < imgW; x++) {
              if (alphaData[y * imgW + x] > 40) {
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
              }
            }
          }
          if (maxX <= minX || maxY <= minY) { minX = 0; minY = 0; maxX = imgW - 1; maxY = imgH - 1; }
          const cardW = maxX - minX + 1;
          const cardH = maxY - minY + 1;
          const stampW = Math.max(104, Math.round(cardW * 0.36));
          const stampH = Math.max(58, Math.round(stampW * 0.56));
          const cx = Math.round(stampH * 0.50);
          const cy = Math.round(stampH * 0.50);
          const rOuter = Math.round(stampH * 0.43);
          const rInner = Math.round(stampH * 0.34);
          const px = Buffer.alloc(stampW * stampH * 4, 0);
          const setPx = (x: number, y: number, a: number) => {
            const ix = Math.round(x), iy = Math.round(y);
            if (ix < 0 || ix >= stampW || iy < 0 || iy >= stampH) return;
            const off = (iy * stampW + ix) * 4;
            if (a > px[off + 3]) { px[off] = 255; px[off + 1] = 248; px[off + 2] = 231; px[off + 3] = a; }
          };
          for (let y = 0; y < stampH; y++) {
            for (let x = 0; x < stampW; x++) {
              const dist = Math.hypot(x - cx, y - cy);
              const angle = Math.atan2(y - cy, x - cx);
              const distress = Math.sin(angle * 13 + dist * 0.7) * Math.cos(angle * 7 - dist * 0.4);
              if (dist < rOuter - 1) {
                const off = (y * stampW + x) * 4;
                px[off] = 20; px[off + 1] = 22; px[off + 2] = 31; px[off + 3] = 115;
              }
              if (Math.abs(dist - rOuter) <= 1.35 && distress > -0.55) setPx(x, y, 225);
              if (Math.abs(dist - rInner) <= 0.95 && distress > -0.45) setPx(x, y, 195);
            }
          }
          const waveStartX = cx + Math.round(rOuter * 0.72);
          const waveEndX = stampW - 4;
          const amp = Math.max(2, Math.round(stampH * 0.048));
          const freq = (Math.PI * 2.5) / Math.max(20, waveEndX - waveStartX);
          for (const step of [-2, -1, 0, 1, 2]) {
            const baseY = cy + step * Math.max(4, Math.round(rOuter * 0.28));
            for (let x = waveStartX; x <= waveEndX; x += 0.5) {
              const wy = baseY + Math.sin((x - waveStartX) * freq) * amp;
              if (Math.sin(x * 0.45 + step * 1.9) > -0.68) {
                setPx(x, wy, 210);
                setPx(x, wy + 0.8, 150);
              }
            }
          }
          const baseStampBuf = await sharp(px, { raw: { width: stampW, height: stampH, channels: 4 } }).png().toBuffer();

          for (let serial = 1; serial <= cap; serial++) {
            const rawTxt = await sharp({
              text: {
                text: `<span foreground="#fff8e7"><b>${serial}/${cap}</b></span>`,
                font: "Montserrat",
                fontfile: fontFile,
                rgba: true,
                dpi: 144,
              },
            }).png().toBuffer();
            const targetTxtH = Math.max(13, Math.round(rInner * 0.68));
            const txtBuf = await sharp(rawTxt).resize({ height: targetTxtH }).png().toBuffer();
            const txtMeta = await sharp(txtBuf).metadata();
            const txtW = txtMeta.width || 24;
            const txtH = txtMeta.height || targetTxtH;

            const flatStamp = await sharp(baseStampBuf)
              .composite([{ input: txtBuf, left: Math.max(0, cx - Math.round(txtW / 2)), top: Math.max(0, cy - Math.round(txtH / 2)) }])
              .png()
              .toBuffer();
            const tiltedStamp = await sharp(flatStamp)
              .rotate(-11, { background: { r: 0, g: 0, b: 0, alpha: 0 } })
              .png()
              .toBuffer();
            const tMeta = await sharp(tiltedStamp).metadata();
            const tW = tMeta.width || stampW;
            const tH = tMeta.height || stampH;

            const insetX = Math.round(cardW * 0.045);
            const insetY = Math.round(cardH * 0.032);
            const left = Math.max(minX + 4, maxX - tW - insetX);
            const top = Math.min(maxY - tH - 4, minY + insetY);

            const stampedBuf = await sharp(rawBuf)
              .ensureAlpha()
              .composite([{ input: tiltedStamp, left, top }])
              .png()
              .toBuffer();
            const copyId = cap === 1 ? baseSlug : `${baseSlug}-${serial}`;
            const copyName = `${song} (${serial}/${cap})`;
            const fileName = `${copyId}.png`;
            await writeFile(cardImagePath(fileName), stampedBuf);
            await persistAssetFile(fileName, "cards", stampedBuf);
            await registerExclusiveCard(copyId, 1, baseSlug, { name: copyName, artist, album, song: copyName, description: `Global Exclusive (${serial}/${cap})`, imageFile: fileName });
          }
          return interaction.editReply(`✅ Added Global Exclusive **${song}** (*${artist}*) with a **1/${cap}** print cap (0.3% pack drop, 50-credit quicksell).`);
        } catch (err: any) {
          return interaction.editReply("❌ " + (err?.message || "Failed to add exclusive card."));
        }
      }
      if (interaction.commandName === "addcard") {
      if (!ADMIN_IDS.has(interaction.user.id)) {
      return interaction.reply({
      content: "❌ You do not have permission to use this developer command.",
      ephemeral: true,
      });
      }
      const artist = interaction.options.getString("artist", true).trim();
      const album = interaction.options.getString("album", true).trim();
      const song = interaction.options.getString("song", true).trim();
      const attachment = interaction.options.getAttachment("image", true);
      if (!attachment.contentType?.startsWith("image/")) {
      return interaction.reply({
      content: "❌ Please attach a valid image file (.jpg, .png, or .webp).",
      ephemeral: true,
      });
      }
      await interaction.deferReply({ ephemeral: true });
      try {
      const response = await fetch(attachment.url);
      if (!response.ok) {
      throw new Error("Failed to download image from Discord.");
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      const ext = attachment.name?.toLowerCase().endsWith(".png")
      ? ".png"
      : attachment.name?.toLowerCase().endsWith(".webp")
      ? ".webp"
      : ".jpg";
      const fileName =
      (slugifyCardId(artist, album, song) || "card-" + Date.now()) + ext;
      await writeFile(cardImagePath(fileName), buffer);
      await persistAssetFile("cards", fileName, buffer);
      const created = await createMusicCard({
      artist,
      album,
      song,
      imageFile: fileName,
      });
      const { embeds, files } = await buildCardPayload([created], "new-card");
      embeds.at(0)?.setDescription(
        "**Song:** " + created.song + "\n**Album:** " + created.album,
      );
      return interaction.editReply({
      content:
      "✅ Added " +
      created.song +
      " by " +
      created.artist +
      " to the live card pool!",
      embeds,
      files,
      });
      } catch (error) {
      console.error("Admin addcard error:", error);
      return interaction.editReply({
      content:
      "❌ Failed to add the new card. Check the server logs for details.",
      });
      }
      }
        if (interaction.commandName === "setalbumcard") {
    if (!ADMIN_IDS.has(interaction.user.id)) {
      return interaction.reply({
        content: "❌ You do not have permission to use this developer command.",
        ephemeral: true,
      });
    }
    const artist = interaction.options.getString("artist", true).trim();
    const album = interaction.options.getString("album", true).trim();
    const title = interaction.options.getString("title")?.trim();
    const attachment = interaction.options.getAttachment("image", true);
    if (!attachment.contentType?.startsWith("image/")) {
      return interaction.reply({
        content: "❌ Please attach a valid image file (.jpg, .png, or .webp).",
        ephemeral: true,
      });
    }
    await interaction.deferReply({ ephemeral: true });
    try {
      const response = await fetch(attachment.url);
      if (!response.ok) {
        throw new Error("Failed to download image from Discord.");
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      const ext = attachment.name?.toLowerCase().endsWith(".png")
        ? ".png"
        : attachment.name?.toLowerCase().endsWith(".webp")
          ? ".webp"
          : ".jpg";
      const fileName =
        "album-mastery-" +
        (slugifyCardId(artist, album, "mastery") || Date.now()) +
        "-" +
        Date.now() +
        ext;
      await writeFile(cardImagePath(fileName), buffer);
      await persistAssetFile("cards", fileName, buffer);
      const saved = await setAlbumMasteryCard({
        artist,
        album,
        title,
        imageFile: fileName,
      });
      const { embeds, files } = await buildCardPayload([saved], "album-mastery");
      embeds.at(0)?.setDescription(
        "**Card:** " + saved.song + "\n**Album:** " + saved.album,
      );
      return interaction.editReply({
        content:
          "✅ Updated Special Album Card **" +
          saved.song +
          "** for **" +
          saved.artist +
          " — " +
          saved.album +
          "**!",
        embeds,
        files,
      });
    } catch (error) {
      console.error("Admin setalbumcard error:", error);
      return interaction.editReply({
        content:
          "❌ Failed to update the special album card. Check the server logs for details.",
      });
    }
  }

    if (interaction.commandName === "editcard") {
    if (!ADMIN_IDS.has(interaction.user.id)) {
      return interaction.reply({
        content: "❌ You do not have permission to use this developer command.",
        ephemeral: true,
      });
    }
    const artist = interaction.options.getString("artist", true).trim();
    const song = interaction.options.getString("song", true).trim();
    const album = interaction.options.getString("album")?.trim();
    const newSong = interaction.options.getString("newsong")?.trim();
    const newArtist = interaction.options.getString("newartist")?.trim();
    const newAlbum = interaction.options.getString("newalbum")?.trim();
    const attachment = interaction.options.getAttachment("image");

    if (!attachment && !newSong && !newArtist && !newAlbum) {
      return interaction.reply({
        content: "❌ Please provide a new image attachment or at least one field to update.",
        ephemeral: true,
      });
    }

    if (attachment && !attachment.contentType?.startsWith("image/")) {
      return interaction.reply({
        content: "❌ Please attach a valid image file (.jpg, .png, or .webp).",
        ephemeral: true,
      });
    }

    await interaction.deferReply({ ephemeral: true });
    try {
      let fileName: string | undefined;
      if (attachment) {
        const response = await fetch(attachment.url);
        if (!response.ok) {
          throw new Error("Failed to download image from Discord.");
        }
        const buffer = Buffer.from(await response.arrayBuffer());
        const ext = attachment.name?.toLowerCase().endsWith(".png")
          ? ".png"
          : attachment.name?.toLowerCase().endsWith(".webp")
            ? ".webp"
            : ".jpg";
        fileName =
          (slugifyCardId(newArtist || artist, newAlbum || album || "edit", newSong || song) ||
            "card-" + Date.now()) +
          "-" +
          Date.now() +
          ext;
        await writeFile(cardImagePath(fileName), buffer);
      await persistAssetFile("cards", fileName, buffer);
      }

      const updated = await editMusicCard({
        artist,
        song,
        album,
        newArtist,
        newAlbum,
        newSong,
        imageFile: fileName,
      });

      const { embeds, files } = await buildCardPayload([updated], "edited-card");
      embeds.at(0)?.setDescription(
        "**Song:** " + updated.song + "\n**Album:** " + updated.album,
      );
      return interaction.editReply({
        content:
          "✅ Updated **" +
          updated.song +
          "** by **" +
          updated.artist +
          "** (*" +
          updated.album +
          "*)!",
        embeds,
        files,
      });
    } catch (error) {
      console.error("Admin editcard error:", error);
      const msg =
        error instanceof Error
          ? error.message
          : "Failed to edit the card. Check the server logs for details.";
      return interaction.editReply({
        content: "❌ " + msg,
      });
    }
  }

    if (interaction.commandName === "resetprogress") {
    if (!ADMIN_IDS.has(interaction.user.id)) {
      return interaction.reply({
        content: "❌ You do not have permission to use this developer command.",
        ephemeral: true,
      });
    }

    const confirmText = interaction.options.getString("confirm", true).trim();
    if (confirmText !== "CONFIRM") {
      return interaction.reply({
        content:
          "⚠️ Safety check failed. You must type **CONFIRM** (all caps) in the `confirm` field to reset progress.",
        ephemeral: true,
      });
    }

    const targetUser = interaction.options.getUser("user");
    const shouldResetCredits =
      interaction.options.getBoolean("resetcredits") ?? true;

    await interaction.deferReply({ ephemeral: true });
    try {
      await resetPlayerProgress({
        discordUserId: targetUser?.id,
        resetCredits: shouldResetCredits,
      });

      const scopeText = targetUser
        ? "**" + targetUser.username + "**'s collection"
        : "**ALL players'** collections";
      const creditText = shouldResetCredits
        ? " and reset credits to starting balance"
        : " (kept existing credits)";

      return interaction.editReply({
        content:
          "✅ Successfully cleared " +
          scopeText +
          creditText +
          ". Your song catalog and custom album artwork remain intact!",
      });
    } catch (error) {
      console.error("Admin resetprogress error:", error);
      return interaction.editReply({
        content: "❌ Failed to reset progress. Check the server logs for details.",
      });
    }
  }

  if (interaction.commandName === "addmat") {
    if (!ADMIN_IDS.has(interaction.user.id)) {
      return interaction.reply({ content: "❌ You do not have permission to use this developer command.", ephemeral: true });
    }
    const name = interaction.options.getString("name")?.trim();
    const price = interaction.options.getInteger("price");
    const attachment = interaction.options.getAttachment("image");
    const customContainers = interaction.options.getBoolean("custom_containers") ?? true;
    if (!name || price === null || price < 0 || !attachment) {
      return interaction.reply({ content: "❌ Please provide a mat name, a non-negative credit price, and an image attachment.", ephemeral: true });
    }
    if (!attachment.contentType?.startsWith("image/")) {
      return interaction.reply({ content: "❌ Please attach a valid image file (.png, .jpg, or .webp).", ephemeral: true });
    }
    await interaction.deferReply({ ephemeral: true });
    try {
      const response = await fetch(attachment.url);
      if (!response.ok) throw new Error("Failed to download mat image from Discord.");
      const buffer = Buffer.from(await response.arrayBuffer());
      const ext = attachment.name?.toLowerCase().endsWith(".png") ? ".png" : attachment.name?.toLowerCase().endsWith(".webp") ? ".webp" : ".jpg";
      const fileName = "mat-" + name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") + "-" + Date.now() + ext;
      await writeFile(matImagePath(fileName), buffer);
      await persistAssetFile("mats", fileName, buffer);
      const saved = await createShowcaseMat({ name, price, imageFile: fileName, customContainers });
      return interaction.editReply({
        content: "✅ Added showcase mat " + saved.name + " to /tcg shop for " + saved.price + " " + CURRENCY_NAME + " (Custom Containers: " + (saved.customContainers ? "Yes" : "No") + ").",
      });
    } catch (error) {
      console.error("Add mat failed:", error);
      return interaction.editReply({ content: "❌ " + (error instanceof Error ? error.message : "Could not add showcase mat.") });
    }
  }

  if (interaction.commandName === "editmat") {
    if (!ADMIN_IDS.has(interaction.user.id)) {
      return interaction.reply({ content: "❌ You do not have permission to use this developer command.", ephemeral: true });
    }
    const matId = interaction.options.getString("mat")?.trim();
    const newName = interaction.options.getString("name") ?? undefined;
    const newPrice = interaction.options.getInteger("price") ?? undefined;
    const attachment = interaction.options.getAttachment("image");
    const newCustomContainers = interaction.options.getBoolean("custom_containers") ?? undefined;
    if (!matId) {
      return interaction.reply({ content: "❌ Please choose a showcase mat to edit.", ephemeral: true });
    }
    if (newName === undefined && newPrice === undefined && !attachment && newCustomContainers === undefined) {
      return interaction.reply({ content: "❌ Provide at least one field to update (image, name, price, or custom_containers).", ephemeral: true });
    }
    if (newPrice !== undefined && newPrice < 0) {
      return interaction.reply({ content: "❌ Price must be 0 or higher.", ephemeral: true });
    }
    if (attachment && !attachment.contentType?.startsWith("image/")) {
      return interaction.reply({ content: "❌ Please attach a valid image file (.png, .jpg, or .webp).", ephemeral: true });
    }
    await interaction.deferReply({ ephemeral: true });
    try {
      let newFileName: string | undefined = undefined;
      if (attachment) {
        const response = await fetch(attachment.url);
        if (!response.ok) throw new Error("Failed to download new mat image from Discord.");
        const buffer = Buffer.from(await response.arrayBuffer());
        const ext = attachment.name?.toLowerCase().endsWith(".png") ? ".png" : attachment.name?.toLowerCase().endsWith(".webp") ? ".webp" : ".jpg";
        const slug = (newName ?? matId).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "mat";
        newFileName = "mat-" + slug + "-" + Date.now() + ext;
        await writeFile(matImagePath(newFileName), buffer);
        await persistAssetFile("mats", newFileName, buffer);
      }
      const { updated, previousImageFile } = await updateShowcaseMat({
        matId,
        name: newName,
        price: newPrice,
        imageFile: newFileName,
        customContainers: newCustomContainers,
      });
      if (newFileName && previousImageFile && previousImageFile !== newFileName) {
        try {
          const { unlink } = await import("node:fs/promises");
          await unlink(matImagePath(previousImageFile));
        } catch {}
      }
      return interaction.editReply({
        content: "✅ Updated showcase mat **" + updated.name + "** · Price: **" + updated.price + " " + CURRENCY_NAME + "** · Custom Containers: **" + (updated.customContainers ? "Yes" : "No") + "**" + (newFileName ? " · Artwork updated!" : ""),
      });
    } catch (error) {
      console.error("Edit mat failed:", error);
      return interaction.editReply({ content: "❌ " + (error instanceof Error ? error.message : "Could not edit showcase mat.") });
    }
  }

  if (interaction.commandName === "givecard") {
    if (!ADMIN_IDS.has(interaction.user.id)) {
      return interaction.reply({
        content: "❌ You do not have permission to use this developer command.",
        ephemeral: true,
      });
    }
    const targetUser = interaction.options.getUser("user", true);
    const cardId = interaction.options.getString("card", true).trim();
    const stars = interaction.options.getInteger("stars") ?? undefined;
    const quantity = interaction.options.getInteger("quantity") ?? 1;

    await interaction.deferReply({ ephemeral: true });
    try {
      const granted = await adminGiveCardToPlayer({
        discordUserId: targetUser.id,
        username: targetUser.username,
        cardId,
        stars,
        quantity,
      });
      const unlockedMastery = await checkAndGrantAlbumMastery(targetUser.id);
      const cardLabel = granted.card.special
        ? "**" + granted.card.album + " (Album Card)** — *" + granted.card.artist + "*"
        : formatStars(granted.stars) +
          " **" +
          granted.card.song +
          "** — *" +
          granted.card.artist +
          "* (" +
          granted.card.album +
          ")";

      if (unlockedMastery.length > 0 && interaction.channel && "send" in interaction.channel) {
        await interaction.channel.send({
          content: "<@" + targetUser.id + ">" + formatMasteryUnlocks(unlockedMastery),
          allowedMentions: { users: [targetUser.id] },
        });
      }

      return interaction.editReply({
        content:
          "✅ Added **" +
          granted.quantityAdded +
          "×** " +
          cardLabel +
          " to **" +
          targetUser.username +
          "**'s collection (now owns **x" +
          granted.newTotalQuantity +
          "**).",
      });
    } catch (error) {
      console.error("Admin givecard failed:", error);
      return interaction.editReply({
        content: "❌ " + (error instanceof Error ? error.message : "Could not grant card."),
      });
    }
  }

  if (interaction.commandName === "togglecooldown") {
    if (!ADMIN_IDS.has(interaction.user.id)) {
      return interaction.reply({
        content: "❌ You do not have permission to use this developer command.",
        ephemeral: true,
      });
    }
    const targetUser = interaction.options.getUser("user", true);
    const explicitEnabled = interaction.options.getBoolean("enabled") ?? undefined;
    await interaction.deferReply({ ephemeral: true });
    try {
      const { cooldownEnabled } = await toggleUserCooldown(targetUser.id, explicitEnabled);
      return interaction.editReply({
        content: cooldownEnabled
          ? "⏳ Pack opening cooldown is now **ON** for **" + targetUser.username + "** (<@" + targetUser.id + ">)."
          : "⚡ Pack opening cooldown is now **OFF** for **" + targetUser.username + "** (<@" + targetUser.id + ">).",
      });
    } catch (error) {
      console.error("Toggle cooldown failed:", error);
      return interaction.editReply({
        content: "❌ " + (error instanceof Error ? error.message : "Could not toggle cooldown."),
      });
    }
  }

  if (interaction.commandName !== "tcg") return;
      const subcommand = interaction.options.getSubcommand();
      await interaction.deferReply({
        ephemeral:
          subcommand !== "open" &&
          subcommand !== "showcollection" &&
          subcommand !== "merge" &&
          subcommand !== "mergeall" &&
          subcommand !== "trade" &&
          subcommand !== "gift" &&
          subcommand !== "completion" &&
          subcommand !== "rates" &&
          subcommand !== "catalog" &&
          subcommand !== "viewexclusives" &&
          subcommand !== "shop" &&
          subcommand !== "quicksell" &&
          subcommand !== "showcase",
      });
      try {
      if (subcommand === "open") {
      const now = Date.now();
      const lastOpenedAt = openPackCooldowns.get(interaction.user.id) ?? 0;
      const bypassCooldown = await isUserCooldownExempt(interaction.user.id);
      const remainingMs = bypassCooldown ? 0 : OPEN_PACK_COOLDOWN_MS - (now - lastOpenedAt);
      if (remainingMs > 0) {
        const readyAtUnix = Math.ceil((lastOpenedAt + OPEN_PACK_COOLDOWN_MS) / 1000);
        await interaction.editReply(
          "⏳ You can open another pack <t:" + readyAtUnix + ":R>.",
        );
        setTimeout(() => {
          interaction.deleteReply().catch(() => {});
        }, remainingMs);
        return;
      }
      openPackCooldowns.set(interaction.user.id, now);
      const pack = await openPack(
      interaction.user.id,
      interaction.user.username,
      );
      const unlockedMastery = await checkAndGrantAlbumMastery(interaction.user.id);
      const initialSpread = await buildPackSpreadPayload(pack.cards, 1);
      let revealed = 1;
      const baseText = "Pack opened · " + pack.cost + " " + pack.currencyName + " spent · " + pack.credits + " " + pack.currencyName + " remaining" + (pack.nextRefillAt ? " · Next refill " + formatRefillTimer(pack.nextRefillAt) : "");
      const getRow = (step: number) => step >= pack.cards.length ? [] : [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId("reveal-next").setLabel(`Reveal Next Card (${step + 1}/${pack.cards.length})`).setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId("reveal-all").setLabel("Reveal All").setStyle(ButtonStyle.Secondary)
      )];
      await interaction.editReply({ content: baseText, embeds: initialSpread.embeds, files: initialSpread.files, components: getRow(1) });
      const msg = await interaction.fetchReply();
      let isFlipping = false;
      const collector = msg.createMessageComponentCollector({ time: 120_000 });
      collector.on("collect", async (btn) => {
        if (!btn.isButton()) return;
        if (btn.user.id !== interaction.user.id) return btn.reply({ content: "❌ Only the person who opened this pack can reveal its cards.", ephemeral: true });
        if (isFlipping) return btn.deferUpdate().catch(() => {});
        isFlipping = true;
        try {
          await btn.deferUpdate();
          revealed = btn.customId === "reveal-all" ? pack.cards.length : Math.min(pack.cards.length, revealed + 1);
          const nextSpread = await buildPackSpreadPayload(pack.cards, revealed);
          await btn.editReply({ content: baseText, embeds: nextSpread.embeds, files: nextSpread.files, attachments: [], components: getRow(revealed) });
          if (revealed >= pack.cards.length) collector.stop("revealed");
        } finally {
          isFlipping = false;
        }
      });
      collector.on("end", async (_, reason) => {
        if (reason !== "revealed") {
          const finalSpread = await buildPackSpreadPayload(pack.cards, pack.cards.length);
          await msg.edit({ content: baseText, embeds: finalSpread.embeds, files: finalSpread.files, attachments: [], components: [] }).catch(() => {});
        }
        
      });
      return;
      }
      if (subcommand === "balance") {
      const status = await getPlayerBalance(
      interaction.user.id,
      interaction.user.username,
      );
      const embed = new EmbedBuilder()
      .setColor(0x6c75a8)
      .setTitle(interaction.user.username + "'s Wallet")
      .addFields(
      {
      name: "Balance",
      value: "" + status.credits + " " + status.currencyName,
      inline: true,
      },
      {
      name: "Hourly Refill",
      value:
      "+" +
      status.refillAmount +
      " " +
      status.currencyName +
      "/30m (up to " +
      status.maxRefillCredits +
      ")",
      inline: true,
      },
      {
      name: "Next Refill",
      value: formatRefillTimer(status.nextRefillAt),
      inline: false,
      },
      );
      await interaction.editReply({ embeds: [embed] });
      return;
      }
      if (subcommand === "showcollection") {
      const targetUser = interaction.options.getUser("user") ?? interaction.user;
      const unlockedMastery = await checkAndGrantAlbumMastery(targetUser.id);
      await announceMasteryUnlocks(interaction.channel, targetUser.id, unlockedMastery);
      await sendCollection(
        interaction,
        await getCollection(targetUser.id),
        targetUser,
      );
      return;
    }
      if (subcommand === "merge") {
      await sendMergeWorkshop(interaction);
      return;
      }

    if (subcommand === "mergeall") {
      const result = await mergeAllCards(interaction.user.id);
      const unlockedMastery = await checkAndGrantAlbumMastery(interaction.user.id);
      if (result.totalMerges === 0) {
        await interaction.editReply(
          "You don't have any eligible duplicates to merge right now (need 2x " + formatCompactStars(1) + ", 3x " + formatCompactStars(2) + ", 4x " + formatCompactStars(3) + ", or 5x " + formatCompactStars(4) + " copies of the same song).",
        );
        return;
      }

      const lines = result.summary.slice(0, 20).map(
        (item) =>
          "• **" +
          item.card.song +
          "** — " +
          item.card.artist +
          ": " +
          item.upgradesCount +
          "× (" +
          formatCompactStars(item.fromStars) +
          " ➔ " +
          formatCompactStars(item.toStars) +
          ")",
      );

      if (result.summary.length > 20) {
        lines.push("*...and " + (result.summary.length - 20) + " more upgrades*");
      }

      const embed = new EmbedBuilder()
        .setColor(0xd49b42)
        .setTitle("✨ Bulk Merge Complete!")
        .setDescription(
          "Completed **" +
            result.totalMerges +
            "** total merge" +
            (result.totalMerges === 1 ? "" : "s") +
            ":\n\n" +
            lines.join("\n") +
            "\n\nEarned **+" + result.creditsEarned + "** credit" + (result.creditsEarned === 1 ? "" : "s") + " (New Balance: **" + result.newBalance + "**)" +
            formatMasteryUnlocks(unlockedMastery),
        );

      await interaction.editReply({ embeds: [embed] });
      return;
    }

          if (subcommand === "gift") {
      const recipient = interaction.options.getUser("user", true);
      const rawCardVal = interaction.options.getString("card")?.trim() ?? "";
      const creditsAmount = interaction.options.getInteger("credits") ?? 0;

      if (recipient.bot) {
        await interaction.editReply("❌ You cannot send gifts to a bot.");
        return;
      }
if (recipient.id === interaction.user.id) {
await interaction.editReply("❌ You cannot send a gift to yourself.");
return;
}
if (!rawCardVal && creditsAmount <= 0) {
await interaction.editReply(
"❌ Please select a card and/or enter at least 1 credit to gift.",
);
return;
}
if (creditsAmount < 0) {
await interaction.editReply("❌ Credit gift amount cannot be negative.");
return;
}
let cardSelection: { cardId: string; stars: number } | null = null;
if (rawCardVal) {
const splitIdx = rawCardVal.lastIndexOf(":");
if (splitIdx === -1) {
await interaction.editReply(
"❌ Please pick a card from the autocomplete suggestions.",
);
return;
}
const cardId = rawCardVal.slice(0, splitIdx);
const stars = Number.parseInt(rawCardVal.slice(splitIdx + 1), 10);
if (!cardId || !Number.isInteger(stars) || stars < 1 || stars > 5) {
await interaction.editReply("❌ Invalid card selection.");
return;
}
cardSelection = { cardId, stars };
}
try {
const result = await giftToPlayer({
senderId: interaction.user.id,
senderUsername: interaction.user.username,
recipientId: recipient.id,
recipientUsername: recipient.username,
cardSelection,
creditsAmount,
});
const unlockedMastery = result.giftedCard
? await checkAndGrantAlbumMastery(recipient.id)
: [];
const giftParts: string[] = [];
if (result.giftedCard) {
const cardLabel = result.giftedCard.special
? "" + result.giftedCard.song + " — " + result.giftedCard.artist
: formatStars(result.giftedCard.stars) +
" " +
result.giftedCard.song +
" — " +
result.giftedCard.artist +
" (" +
result.giftedCard.album +
")";
giftParts.push("**Card:** " + cardLabel);
}
if (result.creditsGifted > 0) {
const creditUnit = result.creditsGifted === 1 && CURRENCY_NAME.endsWith("s") ? CURRENCY_NAME.slice(0, -1) : CURRENCY_NAME;
giftParts.push("**Credits:** **" + result.creditsGifted + " " + creditUnit + "**");
}
const giftEmbed = new EmbedBuilder()
.setColor(0xf7d560)
.setTitle("🎁 Gift Sent!")
.setDescription(
"<@" +
interaction.user.id +
"> sent a gift to <@" +
recipient.id +
">!\n\n" +
giftParts.join("\n") +
"\n\nYour remaining balance: **" +
result.senderNewBalance +
" " +
CURRENCY_NAME +
"**",
);
await interaction.deleteReply().catch(() => {});
if (interaction.channel && "send" in interaction.channel) {
  await interaction.channel.send({
    content: "<@" + recipient.id + ">",
    embeds: [giftEmbed],
    allowedMentions: { users: [recipient.id] },
  });
}
} catch (error) {
const msg =
error instanceof NotEnoughCreditsError
? error.message
: error instanceof Error
? error.message
: "Could not complete that gift.";
await interaction.editReply("❌ " + msg);
}
return;
}
if (subcommand === "trade") {
      await sendTradeSession(interaction);
      return;
      }
      if (subcommand === "completion") {
      const unlockedMastery = await checkAndGrantAlbumMastery(interaction.user.id);
      
      const albums = await getDetailedAlbumCompletion(interaction.user.id);
      if (albums.length === 0) {
        await interaction.editReply("No albums are available yet.");
        return;
      }

      const buildOverviewView = (disabled: boolean = false) => {
        const completedCount = albums.filter((a) => a.completedStarTier > 0).length;
        const masteredCount = albums.filter((a) => a.nextTargetStar === null).length;
        const embed = new EmbedBuilder()
          .setColor(0xf7d560)
          .setTitle(interaction.user.username + "'s Album Completion")
          .setDescription(
            "**" + completedCount + "/" + albums.length + " albums completed | " + masteredCount + "/" + albums.length + " albums mastered**\nSelect an album below for more information on upgrading it to the next star level",
          )
          .addFields(
            albums.map((album) => {
              const titleSuffix =
                album.completedStarTier > 0
                  ? " " + formatCompactStars(album.completedStarTier)
                  : " (" + album.collectedSongs + "/" + album.totalSongs + ")";

              const nextLabel =
                album.nextTargetStar === null
                  ? "Maxed out"
                  : album.tracksRemainingForNext +
                    " track" +
                    (album.tracksRemainingForNext === 1 ? "" : "s") +
                    " left for " +
                    formatCompactStars(album.nextTargetStar);

              return {
                name: album.artist + " — " + album.album + titleSuffix,
                value: "**" + nextLabel + "**",
                inline: false,
              };
            }),
          );

        const menu = new StringSelectMenuBuilder()
          .setCustomId("completion-album-select")
          .setPlaceholder("Inspect an album's tracks...")
          .setDisabled(disabled)
          .addOptions(
            albums.slice(0, 25).map((album, idx) => ({
              label: (album.artist + " — " + album.album).slice(0, 100),
              value: String(idx),
            })),
          );

        const row =
          new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
            menu,
          );

        return { embeds: [embed], components: [row] };
      };

      const buildAlbumDetailView = (
        albumIndex: number,
        disabled: boolean = false,
      ) => {
        const album = albums[albumIndex];
        const target = album.nextTargetStar;

        const lines = album.tracks.map((track) => {
          if (target === null) {
            return "✅ **" + track.song + "** — " + formatCompactStars(5);
          }
          if (track.bestStars >= target) {
            return "✅ **" + track.song + "** — " + formatCompactStars(track.bestStars);
          }
          if (track.bestStars === 0) {
            return (
              "❌ **" +
              track.song +
              "** — *Not collected yet* (needs " +
              formatCompactStars(target) +
              ")"
            );
          }
          return (
            "⬆️ **" +
            track.song +
            "** — " +
            formatCompactStars(track.bestStars) +
            " *(needs " +
            formatCompactStars(target) +
            ")*"
          );
        });

        const subtitle =
          target === null
            ? "All tracks are at **" + formatCompactStars(5) + "**!"
            : "**" +
              album.tracksRemainingForNext +
              " track" +
              (album.tracksRemainingForNext === 1 ? "" : "s") +
              " left** to reach **" +
              formatCompactStars(target) +
              " Complete**";

        const embed = new EmbedBuilder()
          .setColor(0xf7d560)
          .setTitle(album.artist + " — " + album.album)
          .setDescription(subtitle + "\n\n" + lines.join("\n"));

        const backButton = new ButtonBuilder()
          .setCustomId("completion-back")
          .setLabel("◀ Back to All Albums")
          .setStyle(ButtonStyle.Primary)
          .setDisabled(disabled);

        const row =
          new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
            backButton,
          );

        return { embeds: [embed], components: [row] };
      };

      let selectedAlbumIndex: number | null = null;
      const initialView = buildOverviewView();
      const replyMessage = await interaction.editReply({
        embeds: initialView.embeds,
        components: initialView.components,
      });

      const collector = replyMessage.createMessageComponentCollector({
        time: 5 * 60 * 1000,
      });

      collector.on("collect", async (componentInteraction) => {
        if (componentInteraction.user.id !== interaction.user.id) {
          await componentInteraction.reply({
            content: "Use `/tcg completion` to browse your own progress.",
            ephemeral: true,
          });
          return;
        }

        if (
          componentInteraction.isButton() &&
          componentInteraction.customId === "completion-back"
        ) {
          selectedAlbumIndex = null;
          const view = buildOverviewView();
          await componentInteraction.update({
            embeds: view.embeds,
            components: view.components,
          });
          return;
        }

        if (
          componentInteraction.isStringSelectMenu() &&
          componentInteraction.customId === "completion-album-select"
        ) {
          const idx = Number.parseInt(
            componentInteraction.values.at(0) ?? "0",
            10,
          );
          if (!albums[idx]) return;
          selectedAlbumIndex = idx;
          const detailView = buildAlbumDetailView(idx);
          await componentInteraction.update({
            embeds: detailView.embeds,
            components: detailView.components,
          });
        }
      });

      collector.on("end", async () => {
        try {
          const expired =
            selectedAlbumIndex !== null
              ? buildAlbumDetailView(selectedAlbumIndex, true)
              : buildOverviewView(true);
          await interaction.editReply({
            embeds: expired.embeds,
            components: expired.components,
          });
        } catch {
          // Ignore if message was deleted
        }
      });

      return;
    }
            if (subcommand === "viewexclusives") {
        const list = await getGlobalExclusivesStatus(interaction.user.id);
        if (list.length === 0) {
          await interaction.editReply("No Global Exclusive cards have been released yet.");
          return;
        }
        let selectedIdx = 0;
        const renderExclusives = async (disabled = false) => {
          const lines = list.map((ex, i) => {
            const left = Math.max(0, ex.maxCopies - ex.mintedCount);
            const stock = left === 0 ? "🔒 **All Pulled** (" + ex.maxCopies + "/" + ex.maxCopies + ")" : "✨ **" + left + "/" + ex.maxCopies + " remaining**";
            const claimTag = ex.userSerial ? " · ✅ You pulled **#" + ex.userSerial + "/" + ex.maxCopies + "**" : "";
            const pointer = i === selectedIdx ? "▶ " : "";
            return pointer + "**" + ex.song + "** — " + ex.artist + "\n↳ " + stock + claimTag;
          });
          const featured = list[selectedIdx];
          const files: AttachmentBuilder[] = [];
          const embed = new EmbedBuilder()
            .setColor(0xd4af37)
            .setTitle("<:exclusive:1578610579042471936> Global Exclusives (0.3% Pack Drop)")
            .setDescription(lines.join("\n\n"));
          if (featured) {
            const targetFile = featured.imageFile || (featured.cardId + ".png");
            const localPath = cardImagePath(targetFile);
            let imgSource: string | Buffer | null = existsSync(localPath) ? localPath : null;
            if (!imgSource) {
              const dbBuf = await getPersistedAssetBuffer(targetFile);
              if (dbBuf) {
                await writeFile(localPath, dbBuf).catch(() => {});
                imgSource = dbBuf;
              }
            }
            if (imgSource) {
              const attName = "exclusive-preview-" + selectedIdx + "-" + Date.now() + ".png";
              files.push(new AttachmentBuilder(imgSource, { name: attName }));
              embed.setImage("attachment://" + attName);
            }
          }
          const components = list.length > 1
            ? [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
                new StringSelectMenuBuilder()
                  .setCustomId("exclusive-preview-select")
                  .setPlaceholder("Preview another Exclusive card")
                  .setDisabled(disabled)
                  .addOptions(list.map((ex, i) => ({
                    label: ex.song + " — " + ex.artist,
                    description: Math.max(0, ex.maxCopies - ex.mintedCount) + "/" + ex.maxCopies + " remaining",
                    value: String(i),
                    default: i === selectedIdx,
                  })))
              )]
            : [];
          return { embeds: [embed], files, attachments: [], components };
        };
        await interaction.editReply(await renderExclusives(false));
        if (list.length > 1) {
          const msg = await interaction.fetchReply();
          const collector = msg.createMessageComponentCollector({ time: 120_000 });
          collector.on("collect", async (sel) => {
            if (!sel.isStringSelectMenu()) return;
            if (sel.user.id !== interaction.user.id) return sel.reply({ content: "❌ Only the person who ran this command can switch previews.", ephemeral: true });
            selectedIdx = Number(sel.values[0]) || 0;
            await sel.update(await renderExclusives(false));
          });
          collector.on("end", async () => { msg.edit(await renderExclusives(true)).catch(() => {}); });
        }
        return;
      }
      if (subcommand === "rates") {
      const embed = new EmbedBuilder()
        .setColor(0xf7d560)
        .setTitle("Card Pack Pull Rates")
        .setDescription(
          "Each pack contains **5 cards**: **3 Standard Slots** (Cards 1–3) and **2 Rare Slots** (Cards 4–5).",
        )
        .addFields(
          {
            name: "Standard Slots (Cards 1–3)",
            value:
              formatCompactStars(1) + " **75.0%**\n" +
              formatCompactStars(2) + " **22.0%**\n" +
              formatCompactStars(3) + " **3.0%**\n" +
              formatCompactStars(4) + " **0.0%**\n" +
              formatCompactStars(5) + " **0.0%**",
            inline: true,
          },
          {
            name: "Rare Slots (Cards 4–5)",
            value:
              formatCompactStars(1) + " **45.0%**\n" +
              formatCompactStars(2) + " **35.0%**\n" +
              formatCompactStars(3) + " **17.99%**\n" +
              formatCompactStars(4) + " **1.68%**\n" +
              formatCompactStars(5) + " **0.33%**",
            inline: true,
          },
          {
            name: "<:exclusive:1578610579042471936> Global Exclusives",
            value: "**0.3%** chance per pack · Limited **1/1** & **1/3** global prints · Quicksells for **50** " + CURRENCY_NAME,
            inline: false,
          },
          {
            name: "Per-Pack Odds (5 Cards)",
            value:
              "• At least one " + formatCompactStars(4) + ": **~3.33%** *(1 in 30 packs)*\n" +
              "• At least one " + formatCompactStars(5) + ": **~0.67%** *(1 in 150 packs)*",
            inline: false,
          },
        );

      await interaction.editReply({ embeds: [embed] });
      return;
    }

    if (subcommand === "showcase") {
      const targetUser = interaction.options.getUser("user") ?? interaction.user;
      const isOwner = targetUser.id === interaction.user.id;
      let showcase = await getPlayerShowcase(targetUser.id);
      let cachedOwned = isOwner ? await getCollection(interaction.user.id) : [];
      let editingSlot: number | null = null;
      let cardPage = 0;
      let cardSearchQuery = "";
      let cachedMatName = "showcase-mat.png";

      const buildShowcasePayload = async (disabled: boolean = false, rerenderImage: boolean = true) => {
        const matAttachment = rerenderImage
          ? await buildShowcaseMatAttachment(showcase, targetUser.username)
          : null;
        if (matAttachment?.name) {
          cachedMatName = matAttachment.name;
        }
        const slotLines = showcase.slots.map((s) => {
          if (!s.card) {
            return "Slot " + s.slot + ": Empty";
          }
          const title = s.card.special
            ? s.card.song + " — " + s.card.artist
            : s.card.id.startsWith("exclusive-")
              ? "<:exclusive:1578610579042471936> " + s.card.song + " — " + s.card.artist
              : formatStars(s.card.stars) + " " + s.card.song + " — " + s.card.artist + " (" + s.card.album + ")";
          return "Slot " + s.slot + ": " + title;
        });

        const matDisplayName = showcase.matInfo ? showcase.matInfo.name : "Plain";
        const embed = new EmbedBuilder()
          .setColor(0xf7d560)
          .setTitle(targetUser.username + "'s Card Showcase")
          .setDescription("Mat: **" + matDisplayName + "**")
          .setImage("attachment://" + cachedMatName);

        const components: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [];

        if (isOwner) {
          const slotButtons = Array.of(1, 2, 3).map((slotNum) =>
            new ButtonBuilder()
              .setCustomId("showcase-slot-" + slotNum)
              .setLabel("Set Slot " + slotNum)
              .setStyle(editingSlot === slotNum ? ButtonStyle.Primary : ButtonStyle.Secondary)
              .setDisabled(disabled),
          );
          const changeMatButton = new ButtonBuilder()
            .setCustomId("showcase-change-mat")
            .setLabel("Change Mat")
            .setStyle(editingSlot === 0 ? ButtonStyle.Primary : ButtonStyle.Secondary)
            .setDisabled(disabled);

          const toggleStarPosButton = new ButtonBuilder()
            .setCustomId("showcase-toggle-star-pos")
            .setLabel(showcase.starPosition === "left" ? "Stars: Left" : "Stars: Top")
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(disabled);

          components.push(
            new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
              ...slotButtons,
              changeMatButton,
              toggleStarPosButton,
            ),
          );

          if (editingSlot === 0) {
            const [allMats, ownedMatIds] = await Promise.all([
              getActiveShowcaseMats(),
              getOwnedShowcaseMatIds(interaction.user.id),
            ]);
            const unlockedMats = allMats.filter((m) => ownedMatIds.has(m.id));
            const matOptions = [
              { label: "Plain (Default)", value: "plain" },
              ...unlockedMats.slice(0, 24).map((m) => ({
                label: m.name.slice(0, 100),
                value: m.id,
              })),
            ];
            const matPicker = new StringSelectMenuBuilder()
              .setCustomId("showcase-pick-mat")
              .setPlaceholder("Choose a showcase mat to equip...")
              .setDisabled(disabled)
              .addOptions(matOptions);
            components.push(
              new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(matPicker),
            );
          } else if (editingSlot !== null) {
            // Exclude cards already equipped in the other two slots
            const usedCardIdsInOtherSlots = new Set(
              showcase.slots
                .filter((s) => s.slot !== editingSlot && s.card !== null)
                .map((s) => s.card!.id),
            );

            const availableOwned = cachedOwned.filter(
              (c) => !usedCardIdsInOtherSlots.has(c.id),
            );

            const sortedOwned = [...availableOwned].sort((a, b) => {
              if (b.stars !== a.stars) return b.stars - a.stars;
              if (Number(Boolean(b.special)) !== Number(Boolean(a.special))) {
                return Number(Boolean(b.special)) - Number(Boolean(a.special));
              }
              return a.song.localeCompare(b.song);
            });

            const q = cardSearchQuery.trim().toLowerCase();
            const filtered = q
              ? sortedOwned.filter(
                  (c) =>
                    c.song.toLowerCase().includes(q) ||
                    c.artist.toLowerCase().includes(q) ||
                    c.album.toLowerCase().includes(q),
                )
              : sortedOwned;

            const perPage = 24;
            const totalPages = Math.max(1, Math.ceil(filtered.length / perPage));
            const safePage = Math.min(Math.max(0, cardPage), totalPages - 1);
            cardPage = safePage;
            const pageItems = filtered.slice(safePage * perPage, (safePage + 1) * perPage);

            const options = [
              {
                label: "Clear Slot " + editingSlot,
                description: "Leave this showcase slot empty",
                value: "clear",
              },
              ...pageItems.map((card) => ({
                label: (
                  (card.special
                    ? card.album + " (Album Card)"
                    : card.song + " (" + card.stars + "★)") +
                  " — " +
                  card.artist
                ).slice(0, 100),
                description: card.album.slice(0, 100),
                value: card.id + ":" + card.stars,
              })),
            ];

            const placeholderText =
              (q ? 'Matches for "' + cardSearchQuery + '" · ' : "") +
              "Page " +
              (safePage + 1) +
              "/" +
              totalPages +
              " — Choose card for Slot " +
              editingSlot +
              "...";

            const picker = new StringSelectMenuBuilder()
              .setCustomId("showcase-pick-card")
              .setPlaceholder(placeholderText.slice(0, 150))
              .setDisabled(disabled)
              .addOptions(options);

            components.push(
              new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(picker),
            );

            if (sortedOwned.length > perPage || q) {
              const navButtons: ButtonBuilder[] = [
                new ButtonBuilder()
                  .setCustomId("showcase-card-prev")
                  .setLabel("◀ Prev")
                  .setStyle(ButtonStyle.Secondary)
                  .setDisabled(disabled || safePage === 0),
                new ButtonBuilder()
                  .setCustomId("showcase-card-search")
                  .setLabel(q ? '🔍 "' + cardSearchQuery.slice(0, 18) + '"' : "🔍 Search")
                  .setStyle(q ? ButtonStyle.Primary : ButtonStyle.Secondary)
                  .setDisabled(disabled),
                new ButtonBuilder()
                  .setCustomId("showcase-card-next")
                  .setLabel("Next ▶")
                  .setStyle(ButtonStyle.Secondary)
                  .setDisabled(disabled || safePage >= totalPages - 1),
              ];
              if (q) {
                navButtons.push(
                  new ButtonBuilder()
                    .setCustomId("showcase-card-clear-search")
                    .setLabel("Reset Filter")
                    .setStyle(ButtonStyle.Secondary)
                    .setDisabled(disabled),
                );
              }
              components.push(
                new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(...navButtons),
              );
            }
          }
        }

        return matAttachment
          ? { embeds: [embed], components, files: [matAttachment] }
          : { embeds: [embed], components };
      };

      const initialPayload = await buildShowcasePayload(false, true);
      const replyMessage = await interaction.editReply(initialPayload);
      if (!isOwner) return;

      const collector = replyMessage.createMessageComponentCollector({
        time: 3 * 60 * 1000,
      });

      collector.on("collect", async (componentInteraction) => {
if (componentInteraction.user.id !== interaction.user.id) {
await componentInteraction.reply({
content: "Run /tcg showcase to customize your own showcase.",
ephemeral: true,
});
return;
}
if (
componentInteraction.isButton() &&
componentInteraction.customId === "showcase-toggle-star-pos"
) {
await componentInteraction.deferUpdate();
showcase = await togglePlayerShowcaseStarPosition(interaction.user.id);
const updatedPayload = await buildShowcasePayload(false, true);
await interaction.editReply(updatedPayload);
return;
}
if (
componentInteraction.isButton() &&
componentInteraction.customId === "showcase-change-mat"
) {
await componentInteraction.deferUpdate();
editingSlot = editingSlot === 0 ? null : 0;
const nextPayload = await buildShowcasePayload(false, false);
await interaction.editReply(nextPayload);
return;
}
if (
componentInteraction.isStringSelectMenu() &&
componentInteraction.customId === "showcase-pick-mat"
) {
const chosenMat = componentInteraction.values.at(0);
if (!chosenMat) return;
await componentInteraction.deferUpdate();
try {
showcase = await setPlayerShowcaseMat(interaction.user.id, chosenMat);
editingSlot = null;
const updatedPayload = await buildShowcasePayload(false, true);
await interaction.editReply({ ...updatedPayload, attachments: [] });
} catch (err) {
await componentInteraction.followUp({
content: "❌ " + (err instanceof Error ? err.message : "Could not equip showcase mat."),
ephemeral: true,
});
}
return;
}
if (
componentInteraction.isButton() &&
componentInteraction.customId.startsWith("showcase-slot-")
) {
await componentInteraction.deferUpdate();
const clickedSlot = Number.parseInt(
componentInteraction.customId.replace("showcase-slot-", ""),
10,
);
if (editingSlot === clickedSlot) {
editingSlot = null;
} else {
editingSlot = clickedSlot;
cardPage = 0;
cardSearchQuery = "";
}
const nextPayload = await buildShowcasePayload(false, false);
await interaction.editReply(nextPayload);
return;
}
if (
componentInteraction.isButton() &&
componentInteraction.customId === "showcase-card-prev"
) {
await componentInteraction.deferUpdate();
cardPage = Math.max(0, cardPage - 1);
const nextPayload = await buildShowcasePayload(false, false);
await interaction.editReply(nextPayload);
return;
}
if (
componentInteraction.isButton() &&
componentInteraction.customId === "showcase-card-next"
) {
await componentInteraction.deferUpdate();
cardPage += 1;
const nextPayload = await buildShowcasePayload(false, false);
await interaction.editReply(nextPayload);
return;
}
if (
componentInteraction.isButton() &&
componentInteraction.customId === "showcase-card-clear-search"
) {
await componentInteraction.deferUpdate();
cardSearchQuery = "";
cardPage = 0;
const nextPayload = await buildShowcasePayload(false, false);
await interaction.editReply(nextPayload);
return;
}
if (
componentInteraction.isButton() &&
componentInteraction.customId === "showcase-card-search"
) {
const modalId = "showcase-search-modal-" + Date.now();
const modal = new ModalBuilder()
.setCustomId(modalId)
.setTitle("Search Your Cards");
const queryInput = new TextInputBuilder()
.setCustomId("showcase-search-input")
.setLabel("Song title, artist, or album")
.setStyle(TextInputStyle.Short)
.setPlaceholder("e.g. Frank Sinatra, Lemonade, 505...")
.setRequired(false)
.setValue(cardSearchQuery);
modal.addComponents(
new ActionRowBuilder().addComponents(queryInput),
);
await componentInteraction.showModal(modal);
try {
const submitted = await componentInteraction.awaitModalSubmit({
filter: (m) => m.customId === modalId && m.user.id === interaction.user.id,
time: 60 * 1000,
});
await submitted.deferUpdate();
cardSearchQuery = submitted.fields.getTextInputValue("showcase-search-input").trim();
cardPage = 0;
const nextPayload = await buildShowcasePayload(false, false);
await interaction.editReply(nextPayload);
} catch {
// Modal closed or timed out
}
return;
}
if (
componentInteraction.isStringSelectMenu() &&
componentInteraction.customId === "showcase-pick-card" &&
editingSlot !== null
) {
const val = componentInteraction.values.at(0);
if (!val) return;
await componentInteraction.deferUpdate();
try {
if (val === "clear") {
showcase = await setPlayerShowcaseSlot(interaction.user.id, editingSlot, null);
} else {
const splitIdx = val.lastIndexOf(":");
const cardId = val.slice(0, splitIdx);
const stars = Number.parseInt(val.slice(splitIdx + 1), 10);
showcase = await setPlayerShowcaseSlot(interaction.user.id, editingSlot, {
cardId,
stars,
});
}
editingSlot = null;
cardPage = 0;
cardSearchQuery = "";
const updatedPayload = await buildShowcasePayload(false, true);
await interaction.editReply({ ...updatedPayload, attachments: [] });
} catch (err) {
await componentInteraction.followUp({
content:
"❌ " +
(err instanceof Error ? err.message : "Could not update showcase slot."),
ephemeral: true,
});
}
}
});
collector.on("end", async () => {
try {
editingSlot = null;
const expiredPayload = await buildShowcasePayload(true, false);
await interaction.editReply({
embeds: expiredPayload.embeds,
components: expiredPayload.components,
});
} catch {
// Ignore if message was deleted
}
});
return;
}

if (subcommand === "quicksell") {
      let searchQuery = "";
      let selectedKey: string | null = null;
      let pendingBulkMode: "duplicates" | "1star" | "2star" | "3star" | null = null;

      const loadSellable = async () => {
        const [rawCards, bal] = await Promise.all([
          getCollection(interaction.user.id),
          getPlayerBalance(interaction.user.id, interaction.user.username),
        ]);
        const cards = rawCards.filter((c) => !c.special && !c.imageFile?.startsWith("album-mastery-") && !c.id.startsWith("exclusive-"));
        return { cards, balance: bal.credits };
      };

      const renderQuicksellView = async (statusNote: string = "", disabled: boolean = false) => {
        const { cards, balance } = await loadSellable();
        if (cards.length === 0) {
          const emptyEmbed = new EmbedBuilder()
            .setColor(0xe67e22)
            .setTitle(interaction.user.username + "'s Quicksell")
            .setDescription((statusNote ? statusNote + "\n\n" : "") + "You don't have any cards left to quicksell.\nYour Balance: **" + balance + " " + CURRENCY_NAME + "**");
          return { embeds: [emptyEmbed], components: [] };
        }
        const q = searchQuery.trim().toLowerCase();
        const filtered = q ? cards.filter((c) => c.song.toLowerCase().includes(q) || c.artist.toLowerCase().includes(q) || c.album.toLowerCase().includes(q)) : cards;
        const visible = [...filtered].sort((a, b) => a.stars - b.stars || a.song.localeCompare(b.song)).slice(0, 25);
        let selectedCard = selectedKey ? cards.find((c) => c.id + ":" + c.stars === selectedKey) ?? null : null;
        if (!selectedCard && visible.length > 0) {
          selectedCard = visible[0];
          selectedKey = selectedCard.id + ":" + selectedCard.stars;
        }
        let dupCount = 0, dupCredits = 0, oneStarCount = 0, twoStarCount = 0, threeStarCount = 0;
        for (const c of cards) {
          const val = getQuicksellValue(c.stars);
          if (c.quantity > 1) { dupCount += c.quantity - 1; dupCredits += (c.quantity - 1) * val; }
          if (c.stars === 1) oneStarCount += c.quantity;
          if (c.stars === 2) twoStarCount += c.quantity;
          if (c.stars === 3) threeStarCount += c.quantity;
        }
        const rateLine = formatCompactStars(1) + " = **1** · " + formatCompactStars(2) + " = **2** · " + formatCompactStars(3) + " = **2** · " + formatCompactStars(4) + " = **3** · " + formatCompactStars(5) + " = **5** " + CURRENCY_NAME;
        const selectedSummary = selectedCard
          ? "**Selected:** " + formatCompactStars(selectedCard.stars) + " **" + selectedCard.song + "** — " + selectedCard.artist + " (x" + selectedCard.quantity + " owned · **" + getQuicksellValue(selectedCard.stars) + "** " + CURRENCY_NAME + " each)"
          : "No matching cards found for **" + searchQuery + "**.";
        const embed = new EmbedBuilder()
          .setColor(0xe67e22)
          .setTitle(interaction.user.username + "'s Quicksell")
          .setDescription((statusNote ? statusNote + "\n\n" : "") + "Rates: " + rateLine + "\nYour Balance: **" + balance + " " + CURRENCY_NAME + "**" + (searchQuery ? "\nFilter: **" + searchQuery + "**" : "") + "\n\n" + selectedSummary);
        const rows: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [];
        if (visible.length > 0) {
          rows.push(new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
            new StringSelectMenuBuilder().setCustomId("qs-select").setPlaceholder("Choose a card to quicksell...").setDisabled(disabled).addOptions(
              visible.map((c) => ({
                label: (c.song + " (" + c.stars + "★) — " + getQuicksellValue(c.stars) + " " + CURRENCY_NAME).slice(0, 100),
                description: (c.artist + " · x" + c.quantity + " owned").slice(0, 100),
                value: c.id + ":" + c.stars,
                default: selectedKey === c.id + ":" + c.stars,
              }))
            )
          ));
        }
        const unitVal = selectedCard ? getQuicksellValue(selectedCard.stars) : 0;
        const allVal = selectedCard ? selectedCard.quantity * unitVal : 0;
        rows.push(new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
          new ButtonBuilder().setCustomId("qs-sell-one").setLabel(selectedCard ? "Quicksell 1 (+" + unitVal + ")" : "Quicksell 1").setStyle(ButtonStyle.Danger).setDisabled(disabled || !selectedCard),
          new ButtonBuilder().setCustomId("qs-sell-stack").setLabel(selectedCard ? "Quicksell All x" + selectedCard.quantity + " (+" + allVal + ")" : "Quicksell Stack").setStyle(ButtonStyle.Danger).setDisabled(disabled || !selectedCard || selectedCard.quantity <= 1),
          new ButtonBuilder().setCustomId("qs-search").setLabel(searchQuery ? "🔍 Filter: " + searchQuery.slice(0, 20) : "🔍 Search").setStyle(ButtonStyle.Secondary).setDisabled(disabled),
        ));
        rows.push(new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
          new ButtonBuilder().setCustomId("qs-bulk-dups").setLabel(pendingBulkMode === "duplicates" ? "Confirm Sell " + dupCount + " Dupes (+" + dupCredits + ")?" : "Sell All Dupes (" + dupCount + " · +" + dupCredits + ")").setStyle(pendingBulkMode === "duplicates" ? ButtonStyle.Success : ButtonStyle.Secondary).setDisabled(disabled || dupCount === 0),
          new ButtonBuilder().setCustomId("qs-bulk-1star").setLabel(pendingBulkMode === "1star" ? "Confirm Sell All " + oneStarCount + " 1★?" : "Sell All 1★ (" + oneStarCount + ")").setStyle(pendingBulkMode === "1star" ? ButtonStyle.Success : ButtonStyle.Secondary).setDisabled(disabled || oneStarCount === 0),
          new ButtonBuilder().setCustomId("qs-bulk-2star").setLabel(pendingBulkMode === "2star" ? "Confirm Sell All " + twoStarCount + " 2★?" : "Sell All 2★ (" + twoStarCount + ")").setStyle(pendingBulkMode === "2star" ? ButtonStyle.Success : ButtonStyle.Secondary).setDisabled(disabled || twoStarCount === 0),
          new ButtonBuilder().setCustomId("qs-bulk-3star").setLabel(pendingBulkMode === "3star" ? "Confirm Sell All " + threeStarCount + " 3★?" : "Sell All 3★ (" + threeStarCount + ")").setStyle(pendingBulkMode === "3star" ? ButtonStyle.Success : ButtonStyle.Secondary).setDisabled(disabled || threeStarCount === 0),
        ));
        return { embeds: [embed], components: rows };
      };

      const initialView = await renderQuicksellView();
      const replyMessage = await interaction.editReply({ embeds: initialView.embeds, components: initialView.components });
      const collector = replyMessage.createMessageComponentCollector({ time: 3 * 60 * 1000 });
      let busy = false;
      collector.on("collect", async (ci) => {
        if (ci.user.id !== interaction.user.id) { await ci.reply({ content: "Run `/tcg quicksell` yourself to quicksell your own cards.", ephemeral: true }); return; }
        if (busy) { await ci.deferUpdate().catch(() => {}); return; }
        busy = true;
        try {
          if (ci.isStringSelectMenu() && ci.customId === "qs-select") {
            selectedKey = ci.values.at(0) ?? null;
            pendingBulkMode = null;
            const v = await renderQuicksellView();
            await ci.update({ embeds: v.embeds, components: v.components });
            return;
          }
          if (ci.isButton() && ci.customId === "qs-search") {
            const modalId = "qs-search-" + Date.now();
            const modal = new ModalBuilder().setCustomId(modalId).setTitle("Search Cards to Quicksell");
            modal.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(new TextInputBuilder().setCustomId("q").setLabel("Song title, artist, or album (blank to clear)").setStyle(TextInputStyle.Short).setRequired(false).setValue(searchQuery)));
            await ci.showModal(modal);
            try {
              const sub = await ci.awaitModalSubmit({ filter: (m) => m.customId === modalId && m.user.id === interaction.user.id, time: 60000 });
              searchQuery = sub.fields.getTextInputValue("q").trim();
              selectedKey = null;
              pendingBulkMode = null;
              const v = await renderQuicksellView();
              await sub.update({ embeds: v.embeds, components: v.components });
            } catch {}
            return;
          }
          if (ci.isButton() && (ci.customId === "qs-sell-one" || ci.customId === "qs-sell-stack")) {
            if (!selectedKey) { await ci.deferUpdate(); return; }
            const splitIdx = selectedKey.lastIndexOf(":");
            const cardId = selectedKey.slice(0, splitIdx);
            const stars = Number.parseInt(selectedKey.slice(splitIdx + 1), 10);
            const { cards } = await loadSellable();
            const targetCard = cards.find((c) => c.id === cardId && c.stars === stars);
            if (!targetCard) { const v = await renderQuicksellView("That card stack is no longer available."); await ci.update({ embeds: v.embeds, components: v.components }); return; }
            const qty = ci.customId === "qs-sell-stack" ? targetCard.quantity : 1;
            const res = await quicksellSingleStack(interaction.user.id, interaction.user.username, cardId, stars, qty);
            pendingBulkMode = null;
            const v = await renderQuicksellView("✅ Quicksold **" + res.soldCount + "×** " + formatCompactStars(res.stars) + " **" + res.card.song + "** for **+" + res.creditsEarned + " " + CURRENCY_NAME + "**!");
            await ci.update({ embeds: v.embeds, components: v.components });
            return;
          }
          if (ci.isButton() && ci.customId.startsWith("qs-bulk-")) {
            const modeMap: Record<string, "duplicates" | "1star" | "2star" | "3star"> = { "qs-bulk-dups": "duplicates", "qs-bulk-1star": "1star", "qs-bulk-2star": "2star", "qs-bulk-3star": "3star" };
            const clickedMode = modeMap[ci.customId];
            if (!clickedMode) return;
            if (pendingBulkMode !== clickedMode) {
              pendingBulkMode = clickedMode;
              const v = await renderQuicksellView("⚠️ Click the green **Confirm** button again to complete that bulk quicksell.");
              await ci.update({ embeds: v.embeds, components: v.components });
              return;
            }
            pendingBulkMode = null;
            const res = await quicksellBulk(interaction.user.id, interaction.user.username, clickedMode);
            const v = await renderQuicksellView("✅ Quicksold **" + res.soldCount + "** card" + (res.soldCount === 1 ? "" : "s") + " for **+" + res.creditsEarned + " " + CURRENCY_NAME + "**!");
            await ci.update({ embeds: v.embeds, components: v.components });
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Could not complete quicksell.";
          await ci.reply({ content: "❌ " + msg, ephemeral: true }).catch(() => {});
        } finally { busy = false; }
      });
      collector.on("end", async () => {
        try { const v = await renderQuicksellView("", true); await interaction.editReply({ embeds: v.embeds, components: v.components }); } catch {}
      });
      return;
    }

if (subcommand === "shop") {

      const [shop, balanceInfo, allMats, initialOwnedMats] = await Promise.all([
        getFeaturedShop(),
        getPlayerBalance(interaction.user.id, interaction.user.username),
        getActiveShowcaseMats(),
        getOwnedShowcaseMatIds(interaction.user.id),
      ]);
      if (shop.cards.length === 0 && allMats.length === 0) {
        await interaction.editReply("No items are currently available in the shop.");
        return;
      }
      let activeTab: "cards" | "mats" = "cards";
      let matIndex = 0;
      let currentCredits = balanceInfo.credits;
      const ownedMatIds = new Set(initialOwnedMats);
      const nextRotationUnix = Math.floor(shop.nextRotationAt.getTime() / 1000);
      const { embeds: spreadEmbeds, files } = shop.cards.length > 0 ? await buildPackSpreadPayload(shop.cards) : { embeds: [], files: [] };

      const buildShopView = async (disabled: boolean = false) => {
        const components: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [];
        components.push(
          new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
            new ButtonBuilder().setCustomId("shop-tab-cards").setLabel("Featured 5★ Cards").setStyle(activeTab === "cards" ? ButtonStyle.Primary : ButtonStyle.Secondary).setDisabled(disabled),
            new ButtonBuilder().setCustomId("shop-tab-mats").setLabel("Showcase Mats (" + allMats.length + ")").setStyle(activeTab === "mats" ? ButtonStyle.Primary : ButtonStyle.Secondary).setDisabled(disabled),
          ),
        );
        if (activeTab === "mats") {
          if (allMats.length === 0) {
            const emptyMatEmbed = new EmbedBuilder()
              .setColor(0xf7d560)
              .setTitle("Shop")
              .setDescription("Switch tabs below to buy Showcase Mats.\nYour Balance: **" + currentCredits + " " + CURRENCY_NAME + "**\n\n*No custom showcase mats have been added to the shop yet.*");
            return { embeds: [emptyMatEmbed], components, files: [] };
          }
          const safeIdx = ((matIndex % allMats.length) + allMats.length) % allMats.length;
          const currentMat = allMats[safeIdx];
          const isOwned = ownedMatIds.has(currentMat.id);
          const previewAttachment = await buildSingleMatPreviewAttachment(currentMat);
          const matEmbed = new EmbedBuilder()
            .setColor(0xf7d560)
            .setTitle("Shop")
            .setDescription(
              "Switch tabs below to buy Featured " + formatCompactStars(5) + " cards.\nBrowse Showcase Mats (" + (safeIdx + 1) + " of " + allMats.length + ") · Your Balance: **" + currentCredits + " " + CURRENCY_NAME + "**\n\n" +
              "**" + currentMat.name + "** · " + (isOwned ? "✅ **Owned**" : "**" + currentMat.price + " " + CURRENCY_NAME + "**")
            )
            .setImage("attachment://mat-preview.png");

          const navRow = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
            new ButtonBuilder()
              .setCustomId("shop-mat-prev")
              .setLabel("◀ Prev")
              .setStyle(ButtonStyle.Secondary)
              .setDisabled(disabled || allMats.length <= 1),
            new ButtonBuilder()
              .setCustomId("shop-mat-buy")
              .setLabel(isOwned ? "✅ Owned" : ("Buy (" + currentMat.price + " " + CURRENCY_NAME + ")").slice(0, 80))
              .setStyle(isOwned ? ButtonStyle.Secondary : ButtonStyle.Success)
              .setDisabled(disabled || isOwned),
            new ButtonBuilder()
              .setCustomId("shop-mat-next")
              .setLabel("Next ▶")
              .setStyle(ButtonStyle.Secondary)
              .setDisabled(disabled || allMats.length <= 1),
          );
          components.push(navRow);
          return { embeds: [matEmbed], components, files: [previewAttachment] };
        }
        const cardLines = shop.cards.map((card, i) => "**" + (i + 1) + ".** " + formatStars(5) + " **" + card.song + "** — " + card.artist + " (*" + card.album + "*) · **" + shop.price + " " + CURRENCY_NAME + "**");
        const shopEmbed = new EmbedBuilder()
          .setColor(0xf7d560)
          .setTitle("Shop")
          .setDescription("Switch tabs below to buy Showcase Mats.\nRotates <t:" + nextRotationUnix + ":R> · Your Balance: **" + currentCredits + " " + CURRENCY_NAME + "**\n\n" + cardLines.join("\n"));
        const imageEmbed = spreadEmbeds.at(0);
        if (imageEmbed) shopEmbed.setImage(imageEmbed.data.image?.url ?? "attachment://pack-spread.png");
        const selectMenu = new StringSelectMenuBuilder()
          .setCustomId("shop-buy-select")
          .setPlaceholder("Select a 5★ card to buy for " + shop.price + " " + CURRENCY_NAME + "...")
          .setDisabled(disabled)
          .addOptions(shop.cards.map((card) => ({ label: (card.song + " — " + card.artist + " (5★)").slice(0, 100), description: (card.album + " · Costs " + shop.price + " " + CURRENCY_NAME).slice(0, 100), value: card.id })));
        components.push(new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(selectMenu));
        return { embeds: [shopEmbed], components, files };
      };

      const initialView = await buildShopView(false);
      const replyMessage = await interaction.editReply({ embeds: initialView.embeds, components: initialView.components, files: initialView.files });
      const collector = replyMessage.createMessageComponentCollector({ time: 3 * 60 * 1000 });

      collector.on("collect", async (componentInteraction) => {
        if (componentInteraction.user.id !== interaction.user.id) {
          await componentInteraction.reply({ content: "Run /tcg shop yourself to browse and buy items.", ephemeral: true });
          return;
        }
        if (componentInteraction.isButton()) {
          if (componentInteraction.customId === "shop-tab-cards") {
            activeTab = "cards";
            const view = await buildShopView(false);
            await componentInteraction.update({ content: "", embeds: view.embeds, components: view.components, files: view.files });
            return;
          }
          if (componentInteraction.customId === "shop-tab-mats") {
            activeTab = "mats";
            const view = await buildShopView(false);
            await componentInteraction.update({ content: "", embeds: view.embeds, components: view.components, files: view.files });
            return;
          }
          if (componentInteraction.customId === "shop-mat-prev" && allMats.length > 0) {
            matIndex = (matIndex - 1 + allMats.length) % allMats.length;
            const view = await buildShopView(false);
            await componentInteraction.update({ content: "", embeds: view.embeds, components: view.components, files: view.files });
            return;
          }
          if (componentInteraction.customId === "shop-mat-next" && allMats.length > 0) {
            matIndex = (matIndex + 1) % allMats.length;
            const view = await buildShopView(false);
            await componentInteraction.update({ content: "", embeds: view.embeds, components: view.components, files: view.files });
            return;
          }
          if (componentInteraction.customId === "shop-mat-buy" && allMats.length > 0) {
            const safeIdx = ((matIndex % allMats.length) + allMats.length) % allMats.length;
            const targetMat = allMats[safeIdx];
            try {
              const purchase = await buyShowcaseMat(interaction.user.id, interaction.user.username, targetMat.id);
              currentCredits = purchase.newBalance;
              ownedMatIds.add(purchase.mat.id);
              const updatedView = await buildShopView(false);
              await componentInteraction.update({
                content: "✅ You bought the " + purchase.mat.name + " showcase mat for " + purchase.creditsSpent + " " + CURRENCY_NAME + "! Equip it anytime in /tcg showcase. Remaining balance: " + purchase.newBalance + " " + CURRENCY_NAME + ".",
                embeds: updatedView.embeds, components: updatedView.components, files: updatedView.files,
              });
            } catch (error) {
              const msg = error instanceof NotEnoughCreditsError ? error.message : error instanceof Error ? error.message : "Could not complete that mat purchase.";
              await componentInteraction.reply({ content: "❌ " + msg, ephemeral: true });
            }
            return;
          }
        }
        if (!componentInteraction.isStringSelectMenu() || componentInteraction.customId !== "shop-buy-select") return;
        const chosenCardId = componentInteraction.values.at(0);
        if (!chosenCardId) return;
        try {
          const purchase = await buyFeaturedShopCard(interaction.user.id, interaction.user.username, chosenCardId);
          currentCredits = purchase.newBalance;
          const unlockedMastery = await checkAndGrantAlbumMastery(interaction.user.id);
          
          const updatedView = await buildShopView(false);
          await componentInteraction.update({
            content: "✅ You bought " + formatStars(5) + " " + purchase.purchasedCard.song + " — " + purchase.purchasedCard.artist + " for " + purchase.creditsSpent + " " + CURRENCY_NAME + "! Remaining balance: " + purchase.newBalance + " " + CURRENCY_NAME + ".",
            embeds: updatedView.embeds, components: updatedView.components, files: updatedView.files,
          });
        } catch (error) {
          const msg = error instanceof NotEnoughCreditsError ? error.message : error instanceof Error ? error.message : "Could not complete that shop purchase.";
          await componentInteraction.reply({ content: "❌ " + msg, ephemeral: true });
        }
      });

      collector.on("end", async () => {
        try {
          const expiredView = await buildShopView(true);
          await interaction.editReply({ embeds: expiredView.embeds, components: expiredView.components });
        } catch {}
      });
      return;
    }

    if (subcommand === "catalog") {
      const artistFilter = interaction.options.getString("artist")?.trim();
      const albumFilter = interaction.options.getString("album")?.trim();
      const [allCatalog, ownedCards] = await Promise.all([
        getSortedCatalog(),
        getCollection(interaction.user.id),
      ]);

      const catalog = allCatalog.filter((c) => {
        if (c.special || c.imageFile?.startsWith("album-mastery-") || c.id.startsWith("exclusive-")) return false;
        const matchesArtist =
          !artistFilter ||
          c.artist.toLowerCase() === artistFilter.toLowerCase() ||
          (artistFilter.toLowerCase() === "various artists" &&
            c.album.toLowerCase() === "christmas collection");
        const matchesAlbum =
          !albumFilter || c.album.toLowerCase() === albumFilter.toLowerCase();
        return matchesArtist && matchesAlbum;
      });

      if (catalog.length === 0) {
        const filterParts = [
          artistFilter ? "artist **" + artistFilter + "**" : "",
          albumFilter ? "album **" + albumFilter + "**" : "",
        ].filter(Boolean);
        await interaction.editReply(
          filterParts.length > 0
            ? "No cards found for " + filterParts.join(" and ") + "."
            : "No cards are currently available in the catalog.",
        );
        return;
      }

      const ownedIds = new Set(ownedCards.map((c) => c.id));
      const catalogPageSize = 15; // 5 columns x 3 rows visual grid
      let currentPage = 0;

      const pageAttachmentCache = new Map<number, AttachmentBuilder>();
      const buildCatalogGridView = async (
        pageIndex: number,
        disabled: boolean = false,
      ) => {
        const totalPages = Math.max(1, Math.ceil(catalog.length / catalogPageSize));
        const safePage = Math.min(Math.max(0, pageIndex), totalPages - 1);
        const start = safePage * catalogPageSize;
        const pageItems = catalog.slice(start, start + catalogPageSize);

        let gridAttachment = pageAttachmentCache.get(safePage);
        if (!gridAttachment) {
          gridAttachment = await buildCatalogGridImage(pageItems);
          pageAttachmentCache.set(safePage, gridAttachment);
        }

        const lines = pageItems.map((card, idx) => {
          const num = start + idx + 1;
          const badge = ownedIds.has(card.id) ? "✅" : "▫️";
          return (
            badge +
            " **" +
            card.song +
            "** — " +
            card.artist +
            " (*" +
            card.album +
            "*)"
          );
        });

        const titleText = artistFilter
          ? (artistFilter.toLowerCase() === "various artists"
              ? "Various Artists (Christmas Collection)"
              : catalog[0].artist) + " — Card Catalog"
          : "Music Card Catalog";

        const embed = new EmbedBuilder()
          .setColor(0xf7d560)
          .setTitle(titleText)
          .setDescription(lines.join("\n"))
          .setImage("attachment://catalog-grid.jpg")
          .setFooter({
            text:
              "Page " +
              (safePage + 1) +
              " of " +
              totalPages +
              " · Showing " +
              (start + 1) +
              "–" +
              (start + pageItems.length) +
              " of " +
              catalog.length +
              " cards (✅ = owned)",
          });

        const components: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [];

        if (totalPages > 1) {
          const prevBtn = new ButtonBuilder()
            .setCustomId("catalog-prev")
            .setLabel("◀ Previous")
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(disabled || safePage === 0);

          const nextBtn = new ButtonBuilder()
            .setCustomId("catalog-next")
            .setLabel("Next ▶")
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(disabled || safePage >= totalPages - 1);

          components.push(
            new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
              prevBtn,
              nextBtn,
            ),
          );
        }

        return { embeds: [embed], files: [gridAttachment], components, safePage };
      };

      const initialView = await buildCatalogGridView(currentPage);
      const replyMessage = await interaction.editReply({
        embeds: initialView.embeds,
        files: initialView.files,
        components: initialView.components,
      });

      const collector = replyMessage.createMessageComponentCollector({
        time: 5 * 60 * 1000,
      });

      collector.on("collect", async (componentInteraction) => {
        if (componentInteraction.user.id !== interaction.user.id) {
          await componentInteraction.reply({
            content: "Use `/tcg catalog` to browse the card catalog yourself.",
            ephemeral: true,
          });
          return;
        }

        if (componentInteraction.isButton()) {
          await componentInteraction.deferUpdate();

          if (componentInteraction.customId === "catalog-prev") {
            currentPage = Math.max(0, currentPage - 1);
          } else if (componentInteraction.customId === "catalog-next") {
            currentPage += 1;
          }

          const view = await buildCatalogGridView(currentPage);
          currentPage = view.safePage;
          await componentInteraction.editReply({
            embeds: view.embeds,
            files: view.files,
            components: view.components,
          });
        }
      });

      collector.on("end", async () => {
        try {
          const totalPages = Math.max(1, Math.ceil(catalog.length / catalogPageSize));
          if (totalPages > 1) {
            const disabledRow = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
              new ButtonBuilder().setCustomId("catalog-prev").setLabel("◀ Previous").setStyle(ButtonStyle.Secondary).setDisabled(true),
              new ButtonBuilder().setCustomId("catalog-next").setLabel("Next ▶").setStyle(ButtonStyle.Secondary).setDisabled(true),
            );
            await interaction.editReply({ components: [disabledRow] });
          }
        } catch {
          // Ignore if message was deleted
        }
      });

      return;
    }

    await interaction.editReply("That TCG command is not available.");
  } catch (error) {
      if (error instanceof NotEnoughCreditsError) {
      const timerMessage = error.nextRefillAt
      ? " Your next refill is " + formatRefillTimer(error.nextRefillAt) + "."
      : "";
      await interaction.editReply(
      "You have " +
      error.balance +
      " " +
      CURRENCY_NAME +
      "; a pack costs " +
      PACK_COST +
      "." +
      timerMessage,
      );
      return;
      }
      console.error("TCG command failed:", error);
      await interaction.editReply(
      "The command could not be completed. Please try again in a moment.",
      );
      }
      }

async function start() {
  for (const card of starterCards) {
    await access(cardImagePath(card.imageFile));
  }
  await initializeGameData();

      client.on(Events.InteractionCreate, async (interaction) => {
      if (interaction.isAutocomplete()) {
    if (interaction.commandName === "giveaway") {
      const prizeType = interaction.options.getString("prize_type");
      const focused = interaction.options.getFocused().trim().toLowerCase();
      if (prizeType === "mat") {
        const mats = await getActiveShowcaseMats();
        const matches = mats
          .filter((m) => !focused || m.name.toLowerCase().includes(focused) || m.id.toLowerCase().includes(focused))
          .slice(0, 25)
          .map((m) => ({ name: m.name.slice(0, 100), value: m.id }));
        await interaction.respond(matches);
      } else {
        const allCards = await getSortedCatalog();
        const matches = allCards
          .filter((c) => !focused || c.song.toLowerCase().includes(focused) || c.artist.toLowerCase().includes(focused) || c.album.toLowerCase().includes(focused))
          .slice(0, 25)
          .map((c) => ({ name: ((c.special ? c.album + " (Album Card)" : c.song) + " — " + c.artist + (c.special ? "" : " (" + c.album + ")")).slice(0, 100), value: c.id }));
        await interaction.respond(matches);
      }
      return;
    }
    if (interaction.commandName === "givecard" || interaction.commandName === "removecard") {
      const focused = interaction.options.getFocused().trim().toLowerCase();
      const allCards = await getSortedCatalog();
      const matches = allCards
        .filter(
          (c) =>
            !focused ||
            c.song.toLowerCase().includes(focused) ||
            c.artist.toLowerCase().includes(focused) ||
            c.album.toLowerCase().includes(focused),
        )
        .slice(0, 25)
        .map((c) => ({
          name: (
            (c.special ? c.album + " (Album Card)" : c.song) +
            " — " +
            c.artist +
            (c.special ? "" : " (" + c.album + ")")
          ).slice(0, 100),
          value: c.id,
        }));
      await interaction.respond(matches);
      return;
    }
    if (interaction.commandName === "tcg" && interaction.options.getSubcommand(false) === "gift") {
      const focused = interaction.options.getFocused().trim().toLowerCase();
      const owned = await getCollection(interaction.user.id);
      const sorted = [...owned].sort((a, b) => {
        if (b.stars !== a.stars) return b.stars - a.stars;
        return a.song.localeCompare(b.song);
      });
      const matches = sorted
        .filter(
          (c) =>
            !focused ||
            c.song.toLowerCase().includes(focused) ||
            c.artist.toLowerCase().includes(focused) ||
            c.album.toLowerCase().includes(focused),
        )
        .slice(0, 25)
        .map((c) => {
          const title = c.special
            ? c.album + " (Album Card)"
            : c.song + " (" + c.stars + "★)";
          const qtySuffix = c.quantity > 1 ? " [x" + c.quantity + "]" : "";
          return {
            name: (title + " — " + c.artist + qtySuffix).slice(0, 100),
            value: c.id + ":" + c.stars,
          };
        });
      await interaction.respond(matches);
      return;
    }
    if (interaction.commandName === "editmat") {
      const adminList = new Set((process.env.ADMIN_IDS ?? "").split(",").map((s) => s.trim()).filter(Boolean));
      if (adminList.size > 0 && !adminList.has(interaction.user.id)) {
        await interaction.respond([]);
        return;
      }
      const focused = interaction.options.getFocused().trim().toLowerCase();
      const mats = await getActiveShowcaseMats();
      const matches = mats
        .filter((m) => !focused || m.name.toLowerCase().includes(focused) || m.id.toLowerCase().includes(focused))
        .slice(0, 25)
        .map((m) => ({
          name: m.name.slice(0, 100),
          value: m.id,
        }));
      await interaction.respond(matches);
      return;
    }
    if (
      interaction.commandName === "tcg" &&
      interaction.options.getSubcommand(false) === "catalog"
    ) {
      const focusedOption = interaction.options.getFocused(true);
      const focused = focusedOption.value.trim().toLowerCase();
      const allCards = (await getSortedCatalog()).filter((c) => !c.special && !c.imageFile?.startsWith("album-mastery-") && !c.id.startsWith("exclusive-"));
      if (focusedOption.name === "album") {
        const selectedArtist = interaction.options.getString("artist")?.trim().toLowerCase();
        const filteredByArtist = selectedArtist
          ? allCards.filter(
              (c) =>
                c.artist.toLowerCase() === selectedArtist ||
                (selectedArtist === "various artists" &&
                  c.album.toLowerCase() === "christmas collection"),
            )
          : allCards;
        const uniqueAlbums = [...new Set(filteredByArtist.map((c) => c.album))];
        const matches = uniqueAlbums
          .filter((a) => a.toLowerCase().includes(focused))
          .slice(0, 25)
          .map((a) => ({ name: a, value: a }));
        await interaction.respond(matches);
      } else {
        const selectedAlbum = interaction.options.getString("album")?.trim().toLowerCase();
        const filteredByAlbum = selectedAlbum
          ? allCards.filter((c) => c.album.toLowerCase() === selectedAlbum)
          : allCards;
        const uniqueArtists = [
          ...new Set([
            ...filteredByAlbum.map((c) => c.artist),
            ...(filteredByAlbum.some((c) => c.album.toLowerCase() === "christmas collection")
              ? ["Various Artists"]
              : []),
          ]),
        ];
        const matches = uniqueArtists
          .filter((a) => a.toLowerCase().includes(focused))
          .slice(0, 25)
          .map((a) => ({ name: a, value: a }));
        await interaction.respond(matches);
      }
    }
    return;
  }

  if (!interaction.isChatInputCommand()) return;
      await handleInteraction(interaction as ChatInputCommandInteraction);
      });
      client.once(Events.ClientReady, async (readyClient) => {
  try {
    if (client.application) {
      await client.application.commands.create(tcgCommand.toJSON());
      await client.application.commands.create({
        name: "addexclusive",
        default_member_permissions: "0",
        description: "Admin Only: Add an Exclusive card (1/1 or 1/3, 0.3% pack drop)",
        options: [
          { name: "artist", type: 3, description: "Artist name", required: true },
          { name: "name", type: 3, description: "Card name", required: true },
          { name: "cap", type: 4, description: "Global print limit (1/1 or 1/3)", required: true, choices: [{ name: "1/1 (1 copy total)", value: 1 }, { name: "1/3 (3 copies total)", value: 3 }] },
          { name: "image", type: 11, description: "Card artwork (.png/.jpg/.webp)", required: true },
        ],
      } as any);
      console.info("Synced /tcg slash command with Discord.");
    }
  } catch (err) {
    console.error("Failed to sync /tcg slash command:", err);
  }

      console.info(
      "Discord music-card bot is online as " + readyClient.user.tag + ".",
      );
      console.info(
      "Loaded " +
      starterCards.length +
      " starter song cards; packs cost " +
      PACK_COST +
      " " +
      CURRENCY_NAME +
      ".",
      );
      console.info(
      "New players start with " + DEFAULT_CREDITS + " " + CURRENCY_NAME + ".",
      );
      });
      client.rest.on("rateLimited", (info) => console.warn("Discord REST rate-limited:", info));
      client.on("error", (err) => console.error("Discord client error:", err));
      client.on("debug", (m) => { if (/429|Gateway|Ready|Shard|WS|Session|Token|Error/i.test(m)) console.info("[discord]", m); })
      await client.login(token);
      }
      for (const signal of ["SIGINT", "SIGTERM"] as const) {
      process.once(signal, () => {
      client.destroy();
      void closeDatabase().finally(() => process.exit(0));
      });
      }
      start().catch(async (error: unknown) => {
      console.error("Discord music-card bot could not start:", error);
      await closeDatabase();
      process.exitCode = 1;
      });

process.on("SIGTERM", () => { try { client.destroy(); } catch {} process.exit(0); });
process.on("SIGINT", () => { try { client.destroy(); } catch {} process.exit(0); });
