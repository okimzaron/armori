// Two small safety checks for the YouTube Music page. No page access in here, so they are easy to test.

const SILENT_LIMIT_MS = 8000;
const LATE_PLAY_MS = 3000;

/**
 * Notices when the browser hands our effects chain nothing but zeros, which
 * would mean a muted song. Real recordings are never exactly zero for long.
 * A song that made sound once is fine: quiet parts later do not count.
 */
export class SilenceWatch {
  private silentMs = 0;
  private heard = false;

  newSong(): void {
    this.silentMs = 0;
    this.heard = false;
  }

  /** Call often while the song should be heard. True means: get out of the way. */
  check(samples: ArrayLike<number>, elapsedMs: number): boolean {
    for (let i = 0; i < samples.length && !this.heard; i++) this.heard = samples[i] !== 0;
    if (this.heard) return false;
    this.silentMs += elapsedMs;
    return this.silentMs >= SILENT_LIMIT_MS;
  }
}

/**
 * YouTube Music may be loading a song at the moment we pause it, and then start
 * it anyway. This tells such a late start apart from the user pressing play.
 */
export class LatePlayGuard {
  private pausedAt = -Infinity;

  paused(now: number): void {
    this.pausedAt = now;
  }

  /** The user clicked in the page or pressed play. */
  allow(): void {
    this.pausedAt = -Infinity;
  }

  isLatePlay(now: number): boolean {
    return now - this.pausedAt < LATE_PLAY_MS;
  }
}
