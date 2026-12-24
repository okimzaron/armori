import type { LocalTrack } from "../audio/localPlayer.ts";

export type SortKey = "title" | "artist" | "album" | "newest";

const compareText = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare;

/** Every typed word must be somewhere in the title, artist, album or folder. */
export function searchTracks(tracks: LocalTrack[], query: string): LocalTrack[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return tracks;
  return tracks.filter((track) => {
    const text = `${track.title}\n${track.artist}\n${track.album}\n${track.folder}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

export function sortTracks(tracks: LocalTrack[], key: SortKey): LocalTrack[] {
  return [...tracks].sort((a, b) => {
    if (key === "newest") return b.modifiedMs - a.modifiedMs;
    return compareText(a[key], b[key]) || compareText(a.title, b.title);
  });
}
