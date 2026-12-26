/** Takes the web links out of pasted text. The same link counts once. */
export function findLinks(text: string): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  // Browsers often hide the https:// of a link, so people copy it without.
  const links = words.map((word) => (/^([a-z0-9-]+\.)+[a-z]{2,}\//i.test(word) ? `https://${word}` : word));
  return [...new Set(links.filter((word) => /^https?:\/\/[^/]+\.[^/]+/i.test(word)))];
}