import fs from "node:fs";
import path from "node:path";

export type StarterCard = {
  id: string;
  name: string;
  artist: string;
  album: string;
  song: string;
  stars: 1 | 2 | 3 | 4 | 5;
  imageFile: string;
  special?: boolean;
};

const cardsDir = path.resolve(process.cwd(), "assets/cards");

const ARTIST_FIXES: Record<string, string> = {
  "beyonc": "Beyoncé",
  "beyonce": "Beyoncé",
  "michael-bubl": "Michael Bublé",
  "wham": "Wham!",
  "vince-guaraldi-trio": "Vince Guaraldi Trio",
  "alvin-the-chipmunks": "Alvin & The Chipmunks",
  "ariana-grande": "Ariana Grande",
  "laufey": "Laufey",
  "clairo": "Clairo",
  "beabadoobee": "beabadoobee",
  "arctic-monkeys": "Arctic Monkeys",
  "gracie-abrams": "Gracie Abrams",
  "the-strokes": "The Strokes",
  "olivia-rodrigo": "Olivia Rodrigo",
  "john-williams": "John Williams",
  "various-artists": "Various Artists",
  "carpenters": "Carpenters",
  "bleachers": "Bleachers",
  "sia": "Sia",
  "bobby-helms": "Bobby Helms",
  "brenda-lee": "Brenda Lee",
  "frank-sinatra": "Frank Sinatra",
  "kelly-clarkson": "Kelly Clarkson",
  "mariah-carey": "Mariah Carey",
  "taylor-swift": "Taylor Swift",
  "take-me-home-4-christmas": "take me home (4 christmas)",
  "u-me-3": "u + me = <3",
};

function titleize(slug: string): string {
  if (ARTIST_FIXES[slug]) return ARTIST_FIXES[slug];
  return slug
    .replace(/-s-/g, "'s ").replace(/\b(don|can|won|didn|isn|aren|wasn|weren|hasn|haven|hadn|wouldn|couldn|shouldn)-t-/gi, "$1't ")
    .replace(/-s$/g, "'s")
    .split(/[-\s]+/)
    .filter(Boolean)
    .map((w) => (ARTIST_FIXES[w] ? ARTIST_FIXES[w] : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

function buildCardsFromDisk(): StarterCard[] {
  if (!fs.existsSync(cardsDir)) {
    console.warn("Cards directory not found:", cardsDir);
    return [];
  }

  const files = fs
    .readdirSync(cardsDir)
    .filter((f) => /\.(png|jpg|jpeg|webp)$/i.test(f) && !/-edit-/.test(f))
    .sort();

  const masteryByKey = new Map<string, { file: string; ts: number }>();
  const regularFiles: string[] = [];

  for (const file of files) {
    const base = file.replace(/\.[^.]+$/, "");
    const m = base.match(/^album-mastery-(.+)-mastery-(\d+)$/);
    if (m) {
      const [, prefix = "", tsStr = "0"] = m;
      const ts = Number(tsStr);
      const existing = masteryByKey.get(prefix);
      if (!existing || ts > existing.ts) {
        masteryByKey.set(prefix, { file, ts });
      }
    } else {
      regularFiles.push(file);
    }
  }

  const knownArtists = Object.keys(ARTIST_FIXES).sort((a, b) => b.length - a.length);
  const splitArtistAlbum = (slug: string): [string, string] => {
    for (const a of knownArtists) {
      if (slug.startsWith(a + "-")) return [a, slug.slice(a.length + 1)];
    }
    const parts = slug.split("-");
    if (parts.length >= 3) {
      return [parts.slice(0, 2).join("-"), parts.slice(2).join("-")];
    }
    return [parts.at(0) ?? slug, parts.slice(1).join("-")];
  };

  const pairs: Array<{ artistSlug: string; albumSlug: string; artist: string; album: string }> = [];
  const cards: StarterCard[] = [];
  pairs.push({ artistSlug: "laufey", albumSlug: "christmas-collection", artist: "Laufey", album: "Christmas Collection" });
  pairs.push({
    artistSlug: "olivia-rodrigo",
    albumSlug: "you-seem-pretty-sad-for-a-girl-so-in-love",
    artist: "Olivia Rodrigo",
    album: "you seem pretty sad for a girl so in love",
  });

  for (const [prefix, info] of masteryByKey) {
    const [artistSlug, albumSlug] = splitArtistAlbum(prefix);
    const artist = ARTIST_FIXES[artistSlug] ?? titleize(artistSlug);
    const album = titleize(albumSlug);
    pairs.push({ artistSlug, albumSlug, artist, album });
    cards.push({
      id: `album-mastery-${prefix}`,
      name: `${artist} — ${album} (Album Card)`,
      artist,
      album,
      song: `${album} (Album Card)`,
      stars: 5,
      imageFile: info.file,
      special: true,
    });
  }

  pairs.sort((a, b) => (b.artistSlug.length + b.albumSlug.length) - (a.artistSlug.length + a.albumSlug.length));

  const songMap = new Map<string, { card: StarterCard; ts: number }>();

  for (const file of regularFiles) {
    const base = file.replace(/\.[^.]+$/, "");
    let clean = base;
    let ts = 0;
    const editMatch = base.match(/^(.+?)-edit-(.+)-(\d{10,})$/);
    if (editMatch) {
      const [, head = "", tail = "", tsStr = "0"] = editMatch;
      clean = `${head}-${tail}`;
      ts = Number(tsStr);
    }

    let artist = "";
    let album = "";
    let songSlug = "";

    const xmasIdx = clean.indexOf("-christmas-collection-");
    const matchedPair = pairs.find((p) => clean.startsWith(`${p.artistSlug}-${p.albumSlug}-`));

    if (xmasIdx !== -1) {
      const aSlug = clean.slice(0, xmasIdx);
      artist = ARTIST_FIXES[aSlug] ?? titleize(aSlug);
      album = "Christmas Collection";
      songSlug = clean.slice(xmasIdx + "-christmas-collection-".length);
    } else if (matchedPair) {
      artist = matchedPair.artist;
      album = matchedPair.album;
      songSlug = clean.slice(`${matchedPair.artistSlug}-${matchedPair.albumSlug}-`.length);
    } else {
      const artistPair = pairs.find((p) => clean.startsWith(`${p.artistSlug}-`));
      if (artistPair) {
        artist = artistPair.artist;
        album = artistPair.album;
        songSlug = clean.slice(`${artistPair.artistSlug}-`.length);
      } else {
        const [aSlug, rest] = splitArtistAlbum(clean);
        artist = ARTIST_FIXES[aSlug] ?? titleize(aSlug);
        const parts = rest.split("-");
        album = titleize(parts.at(0) ?? "Single");
        songSlug = parts.slice(1).join("-") || parts.at(0) || clean;
      }
    }

    const song = album === "you seem pretty sad for a girl so in love" ? (ARTIST_FIXES[songSlug] ?? songSlug.replace(/-/g, " ").toLowerCase()) : titleize(songSlug);
    const id = `${artist}-${album}-${song}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const existing = songMap.get(id);
    if (!existing || ts >= existing.ts) {
      songMap.set(id, {
        ts,
        card: {
          id,
          name: `${artist} — ${song}`,
          artist,
          album,
          song,
          stars: 1,
          imageFile: file,
        },
      });
    }
  }

  for (const { card } of songMap.values()) cards.push(card);
  console.info(`Auto-loaded ${cards.length} cards from ${cardsDir}`);
  return cards;
}

export const starterCards: StarterCard[] = buildCardsFromDisk();
