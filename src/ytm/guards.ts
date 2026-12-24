// Small checks for the YouTube Music page. No page access in here, so they are easy to test.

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

const QUIET_SHARE = 0.015; // about -36 dB below the loudest part
const QUIET_MS = 500;

/**
 * Many songs fade out and then leave seconds of silence. This notices when the
 * song is over for the ear, so that Blend can go on to the next one.
 */
export class QuietEnding {
  private loudest = 0;
  private quietMs = 0;

  newSong(): void {
    this.loudest = 0;
    this.quietMs = 0;
  }

  /** Call often while the song plays. `secondsLeft` and `blendSec` limit it to the very end. */
  check(samples: Float32Array, volume: number, elapsedMs: number, secondsLeft: number, blendSec: number): boolean {
    if (volume <= 0) return false;
    const loudness = Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length) / volume;
    this.loudest = Math.max(this.loudest, loudness);
    const quiet = loudness < this.loudest * QUIET_SHARE;
    this.quietMs = quiet && secondsLeft < blendSec ? this.quietMs + elapsedMs : 0;
    return this.quietMs >= QUIET_MS;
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
