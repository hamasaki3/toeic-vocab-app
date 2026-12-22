import fs from "node:fs";
import path from "node:path";

const SOURCES_DIR = path.resolve("sources");
const OUT_FILE = path.resolve("public/vocab.json");

const files = fs
  .readdirSync(SOURCES_DIR)
  .filter((f) => /\.(md|txt)$/i.test(f))
  .sort();

const items = [];

for (const file of files) {
  const raw = fs.readFileSync(path.join(SOURCES_DIR, file), "utf8");
  const lines = raw.split(/\r?\n/);

  for (const line of lines) {
    // 例: "- 015 type: 【名】型・種類" や "015 | type | 【名】型・種類" などに合わせて調整
    const m = line.match(/^\s*[-*]?\s*(\d{3})\s+[|:]?\s*([A-Za-z0-9\-'\s]+?)\s+[|:]\s*(.+)$/);
    if (m) {
      items.push({
        id: `${m[1]}_${m[2].trim()}`,
        number: m[1],
        word: m[2].trim(),
        meaning: m[3].trim(),
        source: file,
      });
    }
  }
}

fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
fs.writeFileSync(OUT_FILE, JSON.stringify({ updatedAt: new Date().toISOString(), count: items.length, items }, null, 2));
console.log(`Built ${items.length} words from ${files.length} files.`);
