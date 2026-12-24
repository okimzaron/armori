// Collects both signed installers in release/ and writes latest.json, the file that
// installed copies read to see if there is a newer version. Run it after both builds
// (see .github/workflows/release.yml).
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const { plugins } = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
// ".../releases/latest/download/latest.json" -> ".../releases/download/v1.2.3"
const downloads = plugins.updater.endpoints[0].replace("latest/download/latest.json", `download/v${version}`);

const installers = {
  "windows-x86_64": ["src-tauri/target/release/bundle/nsis", `Armori_${version}_x64-setup.exe`],
  "windows-aarch64": ["src-tauri/target/aarch64-pc-windows-msvc/release/bundle/nsis", `Armori_${version}_arm64-setup.exe`],
};

rmSync("release", { recursive: true, force: true });
mkdirSync("release");
const platforms = {};
for (const [platform, [folder, name]] of Object.entries(installers)) {
  copyFileSync(`${folder}/${name}`, `release/${name}`);
  platforms[platform] = { url: `${downloads}/${name}`, signature: readFileSync(`${folder}/${name}.sig`, "utf8").trim() };
}
writeFileSync("release/latest.json", JSON.stringify({ version, platforms }, null, 2));
console.log(`release/ is ready for v${version}`);
