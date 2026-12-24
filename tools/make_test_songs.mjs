// Makes a folder of short test songs: node tools/make_test_songs.mjs <folder>
// Each song is one steady tone, so a test can hear which songs are playing.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const folder = process.argv[2];
if (!folder) throw new Error("Give a folder to write to");

function tone(hz, seconds, rate = 44100) {
  const samples = Math.floor(seconds * rate);
  const file = Buffer.alloc(44 + samples * 2);
  file.write("RIFF", 0);
  file.writeUInt32LE(36 + samples * 2, 4);
  file.write("WAVEfmt ", 8);
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20); // plain samples
  file.writeUInt16LE(1, 22); // one channel
  file.writeUInt32LE(rate, 24);
  file.writeUInt32LE(rate * 2, 28);
  file.writeUInt16LE(2, 32);
  file.writeUInt16LE(16, 34);
  file.write("data", 36);
  file.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) {
    file.writeInt16LE(Math.round(Math.sin((2 * Math.PI * hz * i) / rate) * 8000), 44 + i * 2);
  }
  return file;
}

mkdirSync(join(folder, "more"), { recursive: true });
writeFileSync(join(folder, "1 Low tone.wav"), tone(300, 20));
writeFileSync(join(folder, "1 Low tone.lrc"), "[ar:Nobody]\n[00:01.00]First line\n[00:04.00]Second line\n[00:07.00]\n[00:08.00]Third line\n[00:11.00]Fourth line\n[00:14.00]Last line\n");
writeFileSync(join(folder, "2 Damaged.mp3"), Buffer.from("this is not music"));
writeFileSync(join(folder, "3 High tone.wav"), tone(1200, 20));
writeFileSync(join(folder, "more", "4 Short tone.wav"), tone(3000, 5));
writeFileSync(join(folder, "notes.txt"), "not a song");
