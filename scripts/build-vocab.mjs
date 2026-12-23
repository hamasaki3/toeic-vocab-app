import fs from "node:fs";
import path from "node:path";

const SOURCES_DIR = path.resolve("sources");
const OUT_FILE = path.resolve("public/vocab.json");

// 単語帳以外のmdを除外するパターン（必要に応じて追加）
const EXCLUDE_PATTERNS = [
  /テンプレート/i,
  /template/i,
  /仕様/i,
  /spec/i,
  /README/i,
];

function walkMarkdownFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const results = [];

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkMarkdownFiles(fullPath));
    } else if (entry.isFile() && /\.md$/i.test(entry.name)) {
      if (EXCLUDE_PATTERNS.some((re) => re.test(entry.name))) continue;
      results.push(fullPath);
    }
  }
  return results.sort((a, b) => a.localeCompare(b, "ja"));
}

function stripFrontmatter(raw) {
  const match = raw.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  return match ? raw.slice(match[0].length) : raw;
}

function parseVocabMarkdown(content, sourceRel) {
  const body = stripFrontmatter(content);
  // ## 008 entrepreneur / ## [008] entrepreneur / ## 118 tentative に対応
  const headingRegex = /^##\s*\[?(\d{1,4})\]?\s+(.+?)\s*$/gm;
  const headings = [...body.matchAll(headingRegex)];
  const items = [];

  for (let i = 0; i < headings.length; i++) {
    const h = headings[i];
    const start = h.index + h[0].length;
    const end = i + 1 < headings.length ? headings[i + 1].index : body.length;
    const block = body.slice(start, end);

    const number = h[1].padStart(3, "0");
    const word = h[2].replace(/^\[|\]$/g, "").trim();

    const pronunciationMatch = block.match(/発音[：:]\s*`?([^`\r\n]+)`?/);
    const meaningMatch = block.match(/品詞[・／]?意味[：:]\s*([^\r\n]+)/);

    const examples = [...block.matchAll(/^\s*-\s*(`[^`]+`.*|\S.*（.+?）.*)$/gm)]
      .map((m) => m[1].trim())
      .filter((line) => !/^(発音|品詞|フレーズ・例文|派生語・関連語|類義語|ポイント・解説)/.test(line));

    const noteMatch = block.match(/ポイント・解説[：:]\s*\r?\n([\s\S]*?)(?=\r?\n---|\r?\n##|\s*$)/);

    const meaning = meaningMatch ? meaningMatch[1].trim() : "";
    const pronunciation = pronunciationMatch ? pronunciationMatch[1].trim() : "";
    const note = noteMatch
      ? noteMatch[1]
          .split(/\r?\n/)
          .map((l) => l.replace(/^\s*-\s*/, "").trim())
          .filter(Boolean)
          .join(" / ")
      : "";

    items.push({
      id: `${sourceRel}#${number}_${word.toLowerCase()}`,
      number,
      word,
      meaning,
      pronunciation,
      examples: examples.slice(0, 4),
      note,
      source: sourceRel,
    });
  }

  return items;
}

const files = walkMarkdownFiles(SOURCES_DIR);
const items = [];
const fileSummary = [];

for (const filePath of files) {
  const raw = fs.readFileSync(filePath, "utf8");
  const rel = path.relative(SOURCES_DIR, filePath).split(path.sep).join("/");
  const parsed = parseVocabMarkdown(raw, rel);
  items.push(...parsed);
  fileSummary.push({ file: rel, count: parsed.length });
}

fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
fs.writeFileSync(
  OUT_FILE,
  JSON.stringify(
    {
      updatedAt: new Date().toISOString(),
      fileCount: files.length,
      count: items.length,
      files: fileSummary,
      items,
    },
    null,
    2
  ),
  "utf8"
);

console.log(`Built ${items.length} items from ${files.length} files.`);
for (const s of fileSummary) {
  console.log(`  - ${s.file}: ${s.count}`);
}