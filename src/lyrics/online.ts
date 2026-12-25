// Looks up lyrics on lrclib.net, a free public site. It runs when the user
// opens the lyrics of a song that has none saved. It sends the title and the artist
// of that song, and nothing else.

import { parseLyrics, type LyricLine } from "./lyrics.ts";

/** One answer of lrclib.net. We use only these fields. */
export interface FoundLyrics {
  trackName: string;
  artistName: string;
  duration: number;
  instrumental: boolean;
  plainLyrics: string | null;
  syncedLyrics: string | null;
}

const SEARCH = "https://lrclib.net/api/search";
const TIMEOUT_MS = 10000;
/** A version that is longer or shorter than this has its words at other moments. */
const SAME_VERSION_SEC = 3;

/** Throws when the site cannot be reached. */
export async function searchLyrics(title: string, artist: string): Promise<FoundLyrics[]> {
  const song = songName(title, artist);
  const exact = await ask({ track_name: song.title, artist_name: song.artist });
  if (exact.length > 0 || !song.artist) return exact;
  return ask({ q: `${song.title} ${song.artist}` });
}

async function ask(query: Record<string, string>): Promise<FoundLyrics[]> {
  const response = await fetch(`${SEARCH}?${new URLSearchParams(query)}`, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`lrclib.net answered ${response.status}`);
  const answer: unknown = await response.json();
  return Array.isArray(answer) ? answer.filter(isFound) : [];
}

function isFound(value: unknown): value is FoundLyrics {
  if (typeof value !== "object" || value === null) return false;
  const { trackName, artistName, duration, plainLyrics, syncedLyrics } = value as Record<string, unknown>;
  const textOrNull = (text: unknown) => text === null || typeof text === "string";
  return typeof trackName === "string" && typeof artistName === "string" && typeof duration === "number" && textOrNull(plainLyrics) && textOrNull(syncedLyrics);
}

/** Turns "Artist - Song (Official Video)" into the names a lyrics site knows. */
export function songName(title: string, artist: string): { title: string; artist: string } {
  let name = title
    .replace(/[([][^)\]]*\b(official|video|audio|lyrics?|visuali[sz]er|remaster(ed)?|hd|4k|mv|feat|ft)\b[^)\]]*[)\]]/gi, "")
    .replace(/\s(feat|ft)\.?\s.*$/i, "")
    .trim();
  let singer = artist.replace(/VEVO$|\s-\sTopic$/i, "").split(/,|&| • | feat\.? | ft\.? /i)[0].trim();
  const [before, ...after] = name.split(/\s[-–—]\s/);
  // Only split at the dash when the first half really is the artist, or when we know no artist.
  const channel = words(before).replaceAll(" ", "") === words(singer).replaceAll(" ", ""); // "RickAstley"
  if (after.length > 0 && (!singer || channel || words(before).includes(words(singer)))) {
    name = after.join(" - ");
    if (!singer || channel) singer = before;
  }
  return { title: name || title, artist: singer };
}

/** Lower case, no accents and no signs, with a space at both ends: " beyonce ". */
function words(text: string): string {
  const letters = text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  return ` ${letters.replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
}

/**
 * Picks the answer that fits this song. An empty list means it has no words, and
 * null means that no answer is good enough: better no lyrics than wrong ones.
 */
export function pickLyrics(found: FoundLyrics[], title: string, artist: string, duration: number): LyricLine[] | null {
  const song = songName(title, artist);
  const [wantedTitle, wantedArtist] = [words(song.title), words(song.artist)];
  const distance = (one: FoundLyrics) => Math.abs(one.duration - duration);
  const sameVersion = (one: FoundLyrics) => duration > 0 && distance(one) <= SAME_VERSION_SEC;
  const right = found
    .filter((one) => words(songName(one.trackName, one.artistName).title) === wantedTitle)
    // Without an artist, the length is the only other proof.
    .filter((one) => (wantedArtist.trim() ? words(one.artistName).includes(wantedArtist) : sameVersion(one)))
    .sort((a, b) => distance(a) - distance(b));

  const timed = right.find((one) => one.syncedLyrics && sameVersion(one));
  if (timed) return parseLyrics(timed.syncedLyrics!);
  const plain = right.find((one) => one.plainLyrics);
  if (plain) return parseLyrics(plain.plainLyrics!);
  return right.some((one) => one.instrumental) ? [] : null;
}
