import { Router, type Request, type Response } from "express";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { eq } from "drizzle-orm";
import { db, tcgCards } from "@workspace/db";
import { ADMIN_HTML, ADMIN_JS } from "./admin-ui";

const router = Router();
const ADMIN_PASSWORD = (process.env.ADMIN_PASSWORD || "admin123").trim();
const cardAssetDirectory = process.cwd().endsWith("api-server")
  ? join(process.cwd(), "../discord-tcg-bot/assets/cards")
  : join(process.cwd(), "artifacts/discord-tcg-bot/assets/cards");

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function isAuthorized(req: Request): boolean {
  const got = String(
    req.query.pw || req.body?.pw || req.header("x-admin-password") || "",
  ).trim();
  return got === ADMIN_PASSWORD;
}

router.get("/admin/card-images/:filename", (req: Request, res: Response) => {
  const safeName = basename(req.params.filename || "");
  if (!safeName || safeName !== req.params.filename) {
    res.status(400).send("Invalid filename");
    return;
  }
  res.sendFile(join(cardAssetDirectory, safeName));
});

router.get("/admin/cards", async (req: Request, res: Response) => {
  if (!isAuthorized(req)) {
    res.status(401).json({ error: "Invalid admin password" });
    return;
  }

  const rows = await db
    .select()
    .from(tcgCards)
    .where(eq(tcgCards.isActive, true));

  rows.sort(
    (a, b) =>
      (a.artist || "").localeCompare(b.artist || "") ||
      (a.album || "").localeCompare(b.album || "") ||
      (a.song || "").localeCompare(b.song || ""),
  );

  res.json({ cards: rows });
});

router.post("/admin/cards", async (req: Request, res: Response) => {
  if (!isAuthorized(req)) {
    res.status(401).json({ error: "Invalid admin password" });
    return;
  }

  const { artist, album, song, imageBase64, originalFilename } = req.body ?? {};

  if (
    typeof artist !== "string" ||
    typeof album !== "string" ||
    typeof song !== "string" ||
    typeof imageBase64 !== "string" ||
    !artist.trim() ||
    !album.trim() ||
    !song.trim() ||
    !imageBase64.trim()
  ) {
    res.status(400).json({ error: "Artist, album, song, and image are required." });
    return;
  }

  try {
    await mkdir(cardAssetDirectory, { recursive: true });

    const commaIndex = imageBase64.indexOf(",");
    const rawBase64 = commaIndex !== -1 ? imageBase64.slice(commaIndex + 1) : imageBase64;
    const buffer = Buffer.from(rawBase64, "base64");

    const lowerName = String(originalFilename || "").toLowerCase();
    const ext = lowerName.endsWith(".png")
      ? ".png"
      : lowerName.endsWith(".webp")
        ? ".webp"
        : ".jpg";

    const id = slugify(artist + "-" + album + "-" + song) || "card-" + Date.now();
    const imageFile = id + ext;
    const cardName = artist.trim() + " — " + song.trim();

    await writeFile(join(cardAssetDirectory, imageFile), buffer);

    const [saved] = await db
      .insert(tcgCards)
      .values({
        id,
        name: cardName,
        description: song.trim(),
        rarity: "common",
        type: "Music",
        cardSet: album.trim(),
        power: 0,
        artist: artist.trim(),
        album: album.trim(),
        song: song.trim(),
        stars: 1,
        imageFile,
        isActive: true,
      })
      .onConflictDoUpdate({
        target: tcgCards.id,
        set: {
          name: cardName,
          description: song.trim(),
          cardSet: album.trim(),
          artist: artist.trim(),
          album: album.trim(),
          song: song.trim(),
          imageFile,
          isActive: true,
        },
      })
      .returning();

    res.json({ card: saved });
  } catch (error) {
    console.error("Dashboard add card error:", error);
    res.status(500).json({ error: "Failed to save card." });
  }
});

router.put("/admin/cards/:id", async (req: Request, res: Response) => {
  if (!isAuthorized(req)) {
    res.status(401).json({ error: "Invalid admin password" });
    return;
  }

  const { artist, album, song, imageBase64, originalFilename } = req.body ?? {};
  if (
    typeof artist !== "string" ||
    typeof album !== "string" ||
    typeof song !== "string" ||
    !artist.trim() ||
    !album.trim() ||
    !song.trim()
  ) {
    res.status(400).json({ error: "Artist, album, and song are required." });
    return;
  }

  try {
    const [existing] = await db
      .select()
      .from(tcgCards)
      .where(eq(tcgCards.id, req.params.id));

    if (!existing) {
      res.status(404).json({ error: "Card not found." });
      return;
    }

    let imageFile = existing.imageFile || req.params.id + ".jpg";

    if (typeof imageBase64 === "string" && imageBase64.trim()) {
      await mkdir(cardAssetDirectory, { recursive: true });
      const commaIndex = imageBase64.indexOf(",");
      const rawBase64 = commaIndex !== -1 ? imageBase64.slice(commaIndex + 1) : imageBase64;
      const buffer = Buffer.from(rawBase64, "base64");

      const lowerName = String(originalFilename || "").toLowerCase();
      const ext = lowerName.endsWith(".png")
        ? ".png"
        : lowerName.endsWith(".webp")
          ? ".webp"
          : ".jpg";

      imageFile = req.params.id + ext;
      await writeFile(join(cardAssetDirectory, imageFile), buffer);
    }

    const cardName = artist.trim() + " — " + song.trim();
    const [updated] = await db
      .update(tcgCards)
      .set({
        name: cardName,
        description: song.trim(),
        cardSet: album.trim(),
        artist: artist.trim(),
        album: album.trim(),
        song: song.trim(),
        imageFile,
        isActive: true,
      })
      .where(eq(tcgCards.id, req.params.id))
      .returning();

    res.json({ card: updated });
  } catch (error) {
    console.error("Dashboard edit card error:", error);
    res.status(500).json({ error: "Failed to update card." });
  }
});

router.delete("/admin/cards/:id", async (req: Request, res: Response) => {
  if (!isAuthorized(req)) {
    res.status(401).json({ error: "Invalid admin password" });
    return;
  }

  await db
    .update(tcgCards)
    .set({ isActive: false })
    .where(eq(tcgCards.id, req.params.id));

  res.json({ ok: true });
});

router.get("/admin/app.js", (_req: Request, res: Response) => {
  res.type("application/javascript").send(ADMIN_JS);
});

router.get("/admin", (_req: Request, res: Response) => {
  res.type("html").send(ADMIN_HTML);
});

export default router;
