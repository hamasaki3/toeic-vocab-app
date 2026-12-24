import fs from "node:fs";
import path from "node:path";

const SOURCES_DIR = path.resolve("sources");
const OUT_FILE = path.resolve("public/vocab.json");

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

function cleanText(str = "") {
  return str
    .replace(/\[span_\d+\]\(start_span\)|\[span_\d+\]\(end_span\)/g, "")
    .replace(/\[span_\d+\]/g, "")
    .replace(/^\s*```+\s*$/gm, "")
    .replace(/\r\n/g, "\n")
    .trim();
}

function stripNoiseBlocks(raw) {
  let text = cleanText(raw);
  // 先頭フロントマター除去
  text = text.replace(/^---\n[\s\S]*?\n---\n?/, "");
  // 途中に挟まる aliases: [] ブロック除去
  text = text.replace(/^---\n[\s\S]*?aliases:[\s\S]*?\n---\n?/gm, "");
  // ページタイトル行（# 2026-12-06 単語帳）除去
  text = text.replace(/^#\s+\d{4}-\d{2}-\d{2}\s+単語帳.*$/gm, "");
  return text;
}

function splitSections(block) {
  // ## / ### 見出し単位で分割（本文冒頭も "" キーで保持）
  const lines = block.split("\n");
  const sections = [{ heading: "", level: 0, lines: [] }];

  for (const line of lines) {
    const m = line.match(/^(#{2,4})\s+(.+?)\s*$/);
    if (m) {
      sections.push({
        heading: cleanText(m[2]),
        level: m[1].length,
        lines: [],
      });
    } else {
      sections[sections.length - 1].lines.push(line);
    }
  }
  return sections;
}

function parseMeaningLines(text) {
  const cleaned = cleanText(text);
  const results = [];
  for (const rawLine of cleaned.split("\n")) {
    const line = rawLine.replace(/^\s*-\s*/, "").replace(/\*\*/g, "").trim();
    if (!line) continue;
    const m = line.match(/^(?:\[([^\]]+)\]|【([^】]+)】)\s*(.+)$/);
    if (m) {
      results.push({ pos: (m[1] || m[2]).trim(), text: m[3].trim() });
    } else {
      results.push({ pos: "", text: line });
    }
  }
  return results;
}

function parseExamples(lines) {
  const examples = [];
  let current = null;

  for (const raw of lines) {
    const line = cleanText(raw);
    if (!line || line === "---") continue;

    // 引用ブロック形式（> **EN** > JA）
    if (line.startsWith(">")) {
      const q = line.replace(/^>\s*/, "").replace(/\*\*/g, "").trim();
      if (/^[A-Za-z0-9\s,'".\-!?()/:;—–]+$/.test(q) && q.split(" ").length >= 3) {
        current = { en: q, ja: "", note: "" };
        examples.push(current);
      } else if (q.startsWith("※")) {
        if (current) current.note = [current.note, q].filter(Boolean).join(" / ");
      } else if (current && !current.ja) {
        current.ja = q;
      }
      continue;
    }

    // 箇条書きの注釈（- ※ ...）
    if (/^\s*-\s*※/.test(line)) {
      const note = line.replace(/^\s*-\s*/, "").replace(/\*\*/g, "").trim();
      if (current) current.note = [current.note, note].filter(Boolean).join(" / ");
      continue;
    }

    // サブ箇条書きの和訳（  - 日本語）
    if (/^\s{2,}-\s+/.test(line)) {
      const ja = line.replace(/^\s*-\s*/, "").replace(/\*\*/g, "").trim();
      if (current) {
        if (!current.ja) current.ja = ja;
        else current.note = [current.note, ja].filter(Boolean).join(" / ");
      }
      continue;
    }

    // トップレベル箇条書き（例文 or コロケーション）
    if (/^\s*-\s+/.test(line)) {
      const item = line.replace(/^\s*-\s*/, "").trim();
      // `en`（ja） 形式
      const parenMatch = item.match(/^`?([^`（(]+?)`?\s*[（(]([^）)]+)[）)]$/);
      if (parenMatch) {
        current = {
          en: parenMatch[1].replace(/\*\*/g, "").trim(),
          ja: parenMatch[2].replace(/\*\*/g, "").trim(),
          note: "",
        };
        examples.push(current);
        continue;
      }
      // en — ja 形式
      const dashMatch = item.match(/^`?(.+?)`?\s+[—–-]{1,2}\s+(.+)$/);
      if (dashMatch && /[A-Za-z]/.test(dashMatch[1])) {
        const jaPart = dashMatch[2].replace(/\*\*/g, "").trim();
        const jaNoteMatch = jaPart.match(/^(.+?)\s*[（(]([^）)]+)[）)]$/);
        current = {
          en: dashMatch[1].replace(/\*\*/g, "").trim(),
          ja: jaNoteMatch ? jaNoteMatch[1].trim() : jaPart,
          note: jaNoteMatch ? jaNoteMatch[2].trim() : "",
        };
        examples.push(current);
        continue;
      }
      // 英語フレーズ行（後続行で和訳が付く想定）
      current = {
        en: item.replace(/\*\*/g, "").replace(/^`|`$/g, "").trim(),
        ja: "",
        note: "",
      };
      examples.push(current);
    }
  }

  return examples;
}

function parseRelations(lines) {
  const list = [];
  for (const raw of lines) {
    const line = cleanText(raw).replace(/^\s*-\s*/, "").trim();
    if (!line || line === "---") continue;
    const m = line.match(
      /^(?:\[([^\]]+)\]\s*)?`?([^`（(【]+?)`?\s*(?:[（(]([^）)]+)[）)]|【([^】]+)】\s*(.+)|[:：]\s*(.+))?$/
    );
    if (m) {
      list.push({
        pos: (m[1] || m[4] || "").trim(),
        word: (m[2] || "").replace(/\*\*/g, "").trim(),
        meaning: (m[3] || m[5] || m[6] || "").replace(/\*\*/g, "").trim(),
      });
    } else {
      list.push({ pos: "", word: line.replace(/\*\*/g, ""), meaning: "" });
    }
  }
  return list;
}

function parseNotes(lines) {
  const notes = [];
  for (const raw of lines) {
    const line = cleanText(raw);
    if (!line || line === "---") continue;
    const normalized = line
      .replace(/^>\s*/, "")
      .replace(/^\s*-\s*/, "")
      .replace(/\*\*/g, "")
      .trim();
    if (normalized) notes.push(normalized);
  }
  return notes;
}

function parseVocabMarkdown(content, sourceRel) {
  const body = stripNoiseBlocks(content);
  // 単語エントリ見出し（# 035 disposable / ## 008 `entrepreneur` / ## 079. unveil [...] / # reimburse）
  const entryRegex =
    /^(#{1,3})\s+(?:\[?(\d{1,4})\]?\.?\s+)?`?([A-Za-z][A-Za-z0-9'’\-/ ]*?)`?(?:\s*\[[^\]]+\])?(?:\s*\?)?\s*$/gm;

  // 非単語の重要語法セクションも拾うため、全 # / ## 見出し位置を走査
  const allHeadings = [...body.matchAll(/^(#{1,2})\s+(.+?)\s*$/gm)];
  const items = [];

  for (let i = 0; i < allHeadings.length; i++) {
    const h = allHeadings[i];
    const titleRaw = cleanText(h[2]);

    // 重要語法・補足セクション
    if (/^(重要語法|補足)/.test(titleRaw)) {
      const start = h.index + h[0].length;
      const end = i + 1 < allHeadings.length ? allHeadings[i + 1].index : body.length;
      const block = cleanText(body.slice(start, end));
      items.push({
        id: `${sourceRel}#grammar_${i}`,
        kind: "grammar",
        number: "",
        word: titleRaw,
        pronunciation: "",
        meaning: "",
        meanings: [],
        examples: parseExamples(block.split("\n")),
        derivatives: [],
        synonyms: [],
        notes: parseNotes(block.split("\n")),
        rawMarkdown: block,
        source: sourceRel,
      });
      continue;
    }

    // 単語見出し判定
    entryRegex.lastIndex = 0;
    const em = entryRegex.exec(h[0]);
    if (!em) continue;

    const number = em[2] ? em[2].padStart(3, "0") : "";
    const word = cleanText(em[3]);
    const start = h.index + h[0].length;
    const end = i + 1 < allHeadings.length ? allHeadings[i + 1].index : body.length;
    const block = cleanText(body.slice(start, end));
    const sections = splitSections(block);

    let pronunciation = "";
    const meanings = [];
    const examples = [];
    const derivatives = [];
    const synonyms = [];
    const notes = [];
    let sourceMeta = "";

    // 発音（見出し直下 `[gɪər]` 形式）
    const firstLines = sections[0]?.lines || [];
    const inlinePron = firstLines.find((l) => /^\s*\[[^\]]+\]\s*$/.test(cleanText(l)));
    if (inlinePron) {
      pronunciation = cleanText(inlinePron).replace(/^\[|\]$/g, "");
    }

    for (const sec of sections) {
      const secTitle = sec.heading;
      const secLines = sec.lines.filter((l) => cleanText(l) !== "---");

      if (/意味・品詞|品詞・意味/.test(secTitle)) {
        meanings.push(...parseMeaningLines(secLines.join("\n")));
        continue;
      }
      if (/発音記号|発音/.test(secTitle)) {
        const joined = cleanText(secLines.join(" "));
        const pm = joined.match(/`?(\/[^/`]+\/|\[[^\]]+\])`?/);
        if (pm) pronunciation = pm[1];
        continue;
      }
      if (/例文|フレーズ|コロケーション/.test(secTitle)) {
        examples.push(...parseExamples(secLines));
        continue;
      }
      if (/派生語|関連語/.test(secTitle)) {
        derivatives.push(...parseRelations(secLines));
        continue;
      }
      if (/類義語/.test(secTitle)) {
        synonyms.push(...parseRelations(secLines));
        continue;
      }
      if (/解説|ポイント|語源|試験対策/.test(secTitle)) {
        notes.push(...parseNotes(secLines));
        continue;
      }
      if (/出典/.test(secTitle)) {
        sourceMeta = parseNotes(secLines).join(" / ");
        continue;
      }

      // 見出しなし（セクション0）のインライン項目抽出
      for (const raw of secLines) {
        const line = cleanText(raw);
        if (!line || /^\s*\[[^\]]+\]\s*$/.test(line)) continue;

        const pronM = line.match(/発音[：:]\s*\*?\*?`?([^`*\n]+)`?/);
        if (pronM && !pronunciation) pronunciation = pronM[1].trim();

        const meanM = line.match(/品詞[・／]?意味[：:]\s*\*?\*?(.*)$/);
        if (meanM) {
          if (meanM[1].trim()) {
            meanings.push(...parseMeaningLines(meanM[1]));
          } else {
            // 次行以降に品詞リストが続くケースは後続処理に任せる
          }
          continue;
        }

        const derivM = line.match(/(?:派生語|関連語)[：:]\s*(.+)$/);
        if (derivM) derivatives.push(...parseRelations([derivM[1]]));

        const synM = line.match(/類義語[：:]\s*(.+)$/);
        if (synM) synonyms.push(...parseRelations([synM[1]]));

        const noteM = line.match(/(?:ポイント・解説|解説・ポイント|解説)[：:]\s*(.+)$/);
        if (noteM) notes.push(noteM[1].replace(/\*\*/g, "").trim());

        if (/^>\s*\*\*解説\*\*/.test(line)) {
          notes.push(line.replace(/^>\s*\*\*解説\*\*\s*/, "").trim());
        }
      }

      // セクション0内の箇条書き例文（`083 complimentary` 形式など）
      const bulletEx = parseExamples(secLines.filter((l) => /^\s*-\s+/.test(l)));
      if (bulletEx.length && !examples.length) {
        examples.push(...bulletEx);
      }
    }

    const meaningText = meanings
      .map((m) => (m.pos ? `[${m.pos}] ${m.text}` : m.text))
      .join(" / ");

    items.push({
      id: `${sourceRel}#${number || "no-num"}_${word.toLowerCase().replace(/\s+/g, "-")}`,
      kind: "vocab",
      number,
      word,
      pronunciation,
      meaning: meaningText,
      meanings,
      examples,
      derivatives,
      synonyms,
      notes,
      note: notes.join(" / "),
      sourceMeta,
      rawMarkdown: block,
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
