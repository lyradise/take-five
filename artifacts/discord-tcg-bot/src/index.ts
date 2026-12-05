import { registerExclusiveCard, getGlobalExclusivesStatus, ModalBuilder, TextInputBuilder, TextInputStyle } from "discord.js";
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
  if (stars <= 0) return "<:exclusive:1578610579042471936> **" + ex.song + "** — " + ex.artist + " (*" + ex.album + "*)\n↳ Print: **1/" + ex.maxCopies + "** · " + stock + claimTag;
        });
        const embed = new EmbedBuilder()
          .setColor(0xd4af37)
          .setTitle("<:exclusive:1578610579042471936> Global Exclusives (0.3% Pack Drop)")
          .setDescription(lines.join("\n\n"));
        await interaction.editReply({ embeds: [embed] });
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
            : formatStars(s.card.stars) +
              " " +
              s.card.song +
              " — " +
              s.card.artist +
              " (" +
              s.card.album +
              ")";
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
