// Writes licenses/Rust-and-npm.txt: the licenses of the packages that end up inside the app.
// Run it again after changing the dependencies: node tools/make_notices.mjs
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const targets = ["x86_64-pc-windows-msvc", "aarch64-pc-windows-msvc"];
const isLicense = (file) => /^(licen[cs]e|copying|copyright|notice|unlicense)/i.test(file);
const licensesIn = (folder) =>
  readdirSync(folder, { withFileTypes: true })
    .flatMap((entry) => {
      if (entry.isDirectory()) return /^licenses?$/i.test(entry.name) ? readdirSync(join(folder, entry.name)).map((file) => join(entry.name, file)) : [];
      return isLicense(entry.name) ? [entry.name] : [];
    })
    .sort()
    .map((file) => readFileSync(join(folder, file), "utf8").replace(/\r\n/g, "\n").trim());

// Everything the app itself uses, without what only builds or tests it.
const packages = new Map();
for (const target of targets) {
  const args = ["metadata", "--format-version", "1", "--locked", "--filter-platform", target, "--manifest-path", "src-tauri/Cargo.toml"];
  const { packages: all, resolve } = JSON.parse(execFileSync("cargo", args, { encoding: "utf8", maxBuffer: 1 << 28 }));
  const byId = new Map(all.map((entry) => [entry.id, entry]));
  const nodes = new Map(resolve.nodes.map((node) => [node.id, node]));
  const seen = new Set();
  const visit = (id) => {
    if (seen.has(id)) return;
    seen.add(id);
    for (const dep of nodes.get(id).deps) if (dep.dep_kinds.some((kind) => kind.kind === null)) visit(dep.pkg);
  };
  visit(resolve.root);
  seen.delete(resolve.root);
  for (const id of seen) {
    const { name, version, license, repository, authors, manifest_path } = byId.get(id);
    packages.set(`${name} ${version}`, { license, authors, link: repository ?? `https://crates.io/crates/${name}`, texts: licensesIn(dirname(manifest_path)) });
  }
}
for (const name of Object.keys(JSON.parse(readFileSync("package.json", "utf8")).dependencies)) {
  const folder = join("node_modules", name);
  const { version, license, repository } = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
  packages.set(`${name} ${version}`, { license, authors: [], link: repository.url.replace(/^git\+/, ""), texts: licensesIn(folder) });
}

// A few packages name their license but forgot the file. Two have a sister package with the same one.
const sameAs = { "alloc-stdlib": "alloc-no-stdlib", selectors: "cssparser" };
const mit = readFileSync("LICENSE", "utf8").replace(/\r\n/g, "\n").trim();
for (const [name, entry] of packages) {
  if (entry.texts.length) continue;
  const sister = [...packages].find(([other]) => other.split(" ")[0] === sameAs[name.split(" ")[0]]);
  if (sister) entry.texts = sister[1].texts;
  else if (/\bMIT\b/.test(entry.license)) entry.texts = [mit.replace(/Copyright .*/, `Copyright (c) ${entry.authors.map((author) => author.replace(/\s*<.*>/, "")).join(", ") || `the makers of ${name}`}`)];
  else throw new Error(`${name} (${entry.license}) has no license file`);
}

const names = [...packages.keys()].sort((a, b) => a.localeCompare(b, "en"));
const users = new Map(); // license text -> the packages that have it
for (const name of names) for (const text of packages.get(name).texts) users.set(text, [...(users.get(text) ?? []), name]);

const line = "=".repeat(80);
const list = names.map((name) => {
  const { license, link } = packages.get(name);
  return `${name}: ${license} (${link})`;
});
const texts = [...users].map(([text, by]) => `${line}\n${by.join(", ")}\n${line}\n\n${text}\n`);
if (!existsSync("licenses")) mkdirSync("licenses");
writeFileSync("licenses/Rust-and-npm.txt", `The app contains these packages. Their source code is at the links.\n\n${list.join("\n")}\n\n${texts.join("\n")}`);
console.log(`${names.length} packages, ${users.size} different license texts`);
