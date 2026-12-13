const { Plugin, Modal, Notice, Setting, PluginSettingTab, normalizePath } = require("obsidian");

const DEFAULT_SETTINGS = {
  sourcesFolder: "Bible_notes",
  fragmentsFolder: "Bible_notes/Bible_Fragments",
  notesFolder: "Bible_notes",
  inheritBookAfterSemicolon: true,
  defaultBook: "",
  multiChapterSeparator: " → ",
  createBackupBeforeLinking: true,
  backupHistoryLimit: 1,
  backupHistory: {},
  lastBackup: null,
};

const BOOK_CHARS = "A-Za-zÀ-ÿŁłĄąĆćĘęŃńÓóŚśŹźŻż";
const REF_RE = new RegExp(
  `^\\s*(?:([123])\\s*)?([${BOOK_CHARS}]+)\\s+(\\d+)\\s*,\\s*(.+?)\\s*$`,
  "u"
);
const VERSE_HEADER_RE = /^#{6}\s+\*\*(.+?)\*\*\s*$/u;
const FOOTNOTE_ONLY_RE = /^\s*(?:\[\^\d+\]\s*)+$/;
const INLINE_FOOTNOTE_RE = /\[\^\d+\]/g;

// --- Masowe linkowanie odniesień w całej nocie (wzorzec ze skryptów) ---------
const DASH_CHARS = "-–—";
const DASH_CLASS = `[${DASH_CHARS}]`;
const SPEC_TAIL_CHARS = `0-9.,–—\\s-`;
// Sufiks (np. 14b, 1n) może być tylko przyklejony do cyfry — bez spacji.
const TAIL_PATTERN = `[${SPEC_TAIL_CHARS}]+(?<![\\s])[a-z]?`;
const EXPLICIT_RE = new RegExp(
  `(?<![\\w\\]])(?<num>[123]\\s*)?(?<book>[${BOOK_CHARS}]+)\\s+` +
    `(?<chapter>\\d+)\\s*,\\s*(?<tail>${TAIL_PATTERN})(?![\\w])`,
  "gu"
);
const BARE_RE = new RegExp(
  `(?<![\\w\\]])(?<chapter>\\d+)\\s*,\\s*(?<tail>${TAIL_PATTERN})(?![\\w])`,
  "gu"
);
const W_RE = new RegExp(
  `(?<![\\w])(?:w\\.|werset)\\s*` +
    `(?<body>\\d+(?:\\s*${DASH_CLASS}\\s*\\d+)?` +
    `(?:\\s*,\\s*\\d+(?:\\s*${DASH_CLASS}\\s*\\d+)?)*)(?![\\w])`,
  "giu"
);
const INHERIT_GAP_RE =
  /^[\s;,\(\)\d\.,–—-]*(?:i|oraz|i por\.|por\.|zob\.|zob\. też|też|także|lub|albo|jeszcze)?[\s;,\(\)\d\.,–—-]*$/iu;
const LINK_CONTEXT_RE = /\[\[(?:[^\]#|]*\/)?([^\]#|]+?)\s+\d+(?:#|\\?\|)/gu;
const PROTECTED_RES = [
  /\[\[[\s\S]*?\]\]/gu,
  /(?<!!)\[[^\]\n]*\]\([^\)\n]*\)/gu,
  /`{1,3}[\s\S]*?`{1,3}/gu,
  /\\\[[^\]]*\\\]/gu,
  /^#{1,6}\s+.*$/gmu,
];
// Wersety z pustym ciałem w źródłach BT5 — nagłówek nadal istnieje.
const MANUAL_EMPTY_VERSES = {
  "mk 9": [44, 46],
  "mk 11": [26],
  "syr 24": [18],
};

function capitalizeBook(book) {
  if (!book) return book;
  return book.charAt(0).toLocaleUpperCase("pl") + book.slice(1);
}

function expandVerseSpec(spec) {
  const cleaned = spec.replace(/\s+/g, "");
  if (!cleaned) throw new Error("Pusty zakres wersetów");

  const verses = [];
  const seen = new Set();

  for (const rawPart of cleaned.split(".")) {
    let part = rawPart.trim();
    if (!part) throw new Error(`Niepoprawny zakres wersetów: ${spec}`);

    const trailingN = /n$/i.test(part);
    if (trailingN) {
      part = part.slice(0, -1);
      if (!part) throw new Error("Skrót 'n' wymaga numeru wersetu, np. 1n");
      if (part.includes("-")) {
        throw new Error(`Nieobsługiwany zakres z 'n': ${part}n`);
      }
      if (!/^\d+$/.test(part)) throw new Error(`Niepoprawny werset: ${part}n`);
      verses.push(-Number(part));
      continue;
    }

    if (part.includes("-")) {
      const [left, right] = part.split("-", 2).map((s) => s.trim());
      if (!/^\d+$/.test(left) || !/^\d+$/.test(right)) {
        throw new Error(`Niepoprawny zakres: ${part}`);
      }
      const start = Number(left);
      const end = Number(right);
      if (start > end) throw new Error(`Zakres malejący: ${part}`);
      for (let v = start; v <= end; v++) {
        if (!seen.has(v)) {
          verses.push(v);
          seen.add(v);
        }
      }
    } else {
      if (!/^\d+$/.test(part)) throw new Error(`Niepoprawny werset: ${part}`);
      const v = Number(part);
      if (!seen.has(v)) {
        verses.push(v);
        seen.add(v);
      }
    }
  }

  return verses;
}

function resolveOpenRanges(verses, maxVerse) {
  const out = [];
  const seen = new Set();
  for (const v of verses) {
    if (v < 0) {
      const start = -v;
      if (start > maxVerse) {
        throw new Error(`Werset ${start} nie istnieje w rozdziale (max ${maxVerse})`);
      }
      for (let n = start; n <= maxVerse; n++) {
        if (!seen.has(n)) {
          out.push(n);
          seen.add(n);
        }
      }
    } else if (!seen.has(v)) {
      out.push(v);
      seen.add(v);
    }
  }
  return out;
}

function parseRef(text) {
  const m = REF_RE.exec(text.trim());
  if (!m) {
    throw new Error(
      `Niepoprawna referencja: "${text}". Oczekiwany format: Mt 1,1-3.6 lub 1P 2,5.9`
    );
  }
  const num = m[1] || null;
  const book = capitalizeBook(m[2]);
  const chapter = Number(m[3]);
  const verseSpec = m[4].replace(/\s+/g, "");
  const verses = expandVerseSpec(verseSpec);
  const bookKey = num ? `${num}${book}` : book;
  const bookDisplay = num ? `${num} ${book}` : book;
  return {
    num,
    book,
    chapter,
    verseSpec,
    verses,
    bookKey,
    bookDisplay,
    chapterLabel: `${bookKey} ${chapter}`,
    fragmentLabel: `${bookDisplay} ${chapter},${verseSpec}`,
    sourceFilename: `${bookKey} ${chapter}.md`,
    fragmentFilename: `${bookDisplay} ${chapter}.md`,
  };
}

function cleanVerseBody(lines) {
  const out = [];
  for (const line of lines) {
    if (FOOTNOTE_ONLY_RE.test(line)) continue;
    if (/^(Skrutacj|Footn)/i.test(line.trim())) continue;
    const trimmed = line.trim();
    if (trimmed.startsWith("[[") && trimmed.endsWith("]]")) continue;

    let cleaned = line.replace(INLINE_FOOTNOTE_RE, "");
    cleaned = cleaned.replace(/[ \t]{2,}/g, " ");
    cleaned = cleaned.replace(/\s+([.,;:!?])/g, "$1");
    cleaned = cleaned.replace(/\s+$/, "");
    if (!cleaned.trim()) continue;
    if (/^\s/.test(cleaned)) out.push(" " + cleaned.trim());
    else out.push(cleaned);
  }
  return out.join("\n");
}

function parseChapterVerses(text, chapterLabel) {
  const lines = text.split(/\r?\n/);
  const verses = new Map();
  let current = null;
  const exactPrefix = chapterLabel.toLocaleLowerCase("pl") + ",";

  for (const line of lines) {
    const hm = VERSE_HEADER_RE.exec(line);
    if (hm) {
      const label = hm[1].trim();
      let verseNum = null;
      if (label.toLocaleLowerCase("pl").startsWith(exactPrefix)) {
        const tail = label.split(",", 2)[1].trim();
        if (/^\d+$/.test(tail)) verseNum = Number(tail);
      }
      if (verseNum != null) {
        current = verseNum;
        verses.set(current, []);
      } else {
        current = null;
      }
      continue;
    }

    if (current == null) continue;
    if (line.startsWith("#") && !line.startsWith("######")) {
      current = null;
      continue;
    }
    if (line.trim() === "---") {
      current = null;
      continue;
    }
    verses.get(current).push(line);
  }

  const cleaned = new Map();
  for (const [num, bodyLines] of verses.entries()) {
    const body = cleanVerseBody(bodyLines);
    if (body) cleaned.set(num, body);
  }
  return cleaned;
}

function fragmentExists(text, fragmentLabel) {
  return (
    text.includes(`### **${fragmentLabel}**`) ||
    text.includes(`### ${fragmentLabel}`)
  );
}

function buildFragmentBlock(ref, verseBodies, notesFolder) {
  const missing = ref.verses.filter((v) => !verseBodies.has(v));
  if (missing.length) {
    throw new Error(
      `Brak wersetów w źródle ${ref.chapterLabel}: ${missing.join(", ")}`
    );
  }

  const folder = (notesFolder || "Bible_notes").replace(/^\/+|\/+$/g, "");
  const parts = [`### **${ref.fragmentLabel}**`];
  for (const v of ref.verses) {
    parts.push(`###### **${ref.chapterLabel},${v}**`);
    parts.push(verseBodies.get(v));
  }
  parts.push("");
  parts.push("");
  parts.push("Ref:");
  parts.push(`[[${folder}/${ref.chapterLabel}|${ref.chapterLabel}]]`);
  parts.push("");
  return parts.join("\n");
}

function isSingleVerse(ref) {
  // Tylko sam numer wersetu, np. "1" — nie 1-3, 1.6, 1n.
  return /^\d+$/.test(ref.verseSpec);
}

function makeLink(ref, fragmentsFolder) {
  const folder = fragmentsFolder.replace(/^\/+|\/+$/g, "");
  return `[[${folder}/${ref.bookDisplay} ${ref.chapter}#**${ref.fragmentLabel}**|${ref.fragmentLabel}]]`;
}

function makeVerseLink(ref, notesFolder) {
  const folder = (notesFolder || "Bible_notes").replace(/^\/+|\/+$/g, "");
  const heading = `${ref.chapterLabel},${ref.verseSpec}`;
  const alias = `${ref.bookDisplay} ${ref.chapter},${ref.verseSpec}`;
  return `[[${folder}/${ref.chapterLabel}#**${heading}**|${alias}]]`;
}

async function findSourceFile(vault, sourcesFolder, sourceFilename) {
  const exact = normalizePath(`${sourcesFolder}/${sourceFilename}`);
  let af = vault.getAbstractFileByPath(exact);
  if (af) return af;

  const folder = vault.getAbstractFileByPath(normalizePath(sourcesFolder));
  if (!folder || !folder.children) return null;
  const target = sourceFilename.toLocaleLowerCase("pl");
  return (
    folder.children.find(
      (f) => f.extension === "md" && f.name.toLocaleLowerCase("pl") === target
    ) || null
  );
}

async function ensureFragment(app, settings, rawRef) {
  const ref = parseRef(rawRef);

  const sourceFile = await findSourceFile(
    app.vault,
    settings.sourcesFolder,
    ref.sourceFilename
  );
  if (!sourceFile) {
    throw new Error(
      `Brak pliku źródłowego: ${settings.sourcesFolder}/${ref.sourceFilename}`
    );
  }

  const sourceText = await app.vault.read(sourceFile);
  const verseBodies = parseChapterVerses(sourceText, ref.chapterLabel);
  if (!verseBodies.size) {
    throw new Error(`Nie znaleziono wersetów w ${sourceFile.path}`);
  }

  const maxVerse = Math.max(...verseBodies.keys());
  if (ref.verses.some((v) => v < 0)) {
    ref.verses = resolveOpenRanges(ref.verses, maxVerse);
  } else {
    ref.verses = ref.verses.filter((v) => v > 0);
  }

  if (isSingleVerse(ref)) {
    const verseNum = Number(ref.verseSpec);
    if (!verseBodies.has(verseNum)) {
      throw new Error(
        `Brak wersetu ${ref.chapterLabel},${verseNum} w ${sourceFile.path}`
      );
    }
    return {
      status: "verse",
      ref,
      link: makeVerseLink(ref, settings.notesFolder || settings.sourcesFolder),
      path: sourceFile.path,
    };
  }

  const fragPath = normalizePath(
    `${settings.fragmentsFolder}/${ref.fragmentFilename}`
  );
  let fragFile = app.vault.getAbstractFileByPath(fragPath);
  let status;

  if (fragFile) {
    const existing = await app.vault.read(fragFile);
    if (fragmentExists(existing, ref.fragmentLabel)) {
      status = "exists";
    } else {
      const block = buildFragmentBlock(ref, verseBodies, settings.notesFolder);
      await app.vault.modify(fragFile, existing.replace(/\s*$/, "") + "\n\n\n" + block);
      status = "appended";
    }
  } else {
    const folderPath = normalizePath(settings.fragmentsFolder);
    if (!app.vault.getAbstractFileByPath(folderPath)) {
      await app.vault.createFolder(folderPath);
    }
    const block = buildFragmentBlock(ref, verseBodies, settings.notesFolder);
    fragFile = await app.vault.create(fragPath, block + "\n");
    status = "created";
  }

  return {
    status,
    ref,
    link: makeLink(ref, settings.fragmentsFolder),
    path: fragPath,
  };
}

// ---------------------------------------------------------------------------
// Pomocnicze funkcje masowego linkera
// ---------------------------------------------------------------------------

function normalizeKey(key) {
  return String(key || "").replace(/\s+/g, "");
}

function splitBookKey(bookKey) {
  const m = /^([123])(.+)$/u.exec(normalizeKey(bookKey));
  return m ? { num: m[1], book: m[2] } : { num: null, book: normalizeKey(bookKey) };
}

function makeBulkRef(bookKey, chapter, spec, suffix = null) {
  const raw = splitBookKey(bookKey);
  const book = capitalizeBook(raw.book);
  const num = raw.num;
  const cleanSpec = spec.replace(/[–—]/g, "-").replace(/\s+/g, "");
  const bookDisplay = num ? `${num} ${book}` : book;
  const key = `${num || ""}${book}`;
  return {
    num,
    book,
    chapter: Number(chapter),
    verseSpec: cleanSpec,
    verses: expandVerseSpec(cleanSpec),
    bookKey: key,
    bookDisplay,
    chapterLabel: `${key} ${chapter}`,
    fragmentLabel: `${bookDisplay} ${chapter},${cleanSpec}`,
    sourceFilename: `${key} ${chapter}.md`,
    fragmentFilename: `${bookDisplay} ${chapter}.md`,
    suffix: suffix || null,
  };
}

/**
 * Parsuje ogon odniesienia (część po przecinku).
 * Rozróżnia zakres wersetów (8-9,15) od zakresu wielorozdziałowego
 * (22,14–23,56) oraz fragmenty nieciągłe (1-3.7-8).
 */
function splitChainedTail(text, chapter) {
  // Dzieli ogon na segmenty rozdzielone przecinkami, które wprowadzają nowy
  // rozdział: ", 17,4" / ",3,16-4,6". Przecinek wewnątrz wzorca multi-chapter
  // (14-23,56) nie jest granicą, bo po nim nie występuje "cyfra,cyfra".
  const segments = [];
  let buf = "";
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === ",") {
      const rest = text.slice(i + 1);
      if (/^\d+,\d/u.test(rest)) {
        if (buf) segments.push({ chapter, tail: buf });
        let j = i + 1;
        let chap = "";
        while (j < text.length && /\d/u.test(text[j])) { chap += text[j]; j += 1; }
        if (text[j] === ",") {
          segments.push({ chapter: Number(chap), tail: text.slice(j + 1), _chained: true });
          return segments;
        }
      }
    }
    buf += ch;
  }
  segments.push({ chapter, tail: buf });
  // Spłaszcz: jeśli ostatni segment był oznaczony jako chained, już zwróciliśmy;
  // tutaj obsłuż przypadek wielu łańcuchów rekurencyjnie.
  if (segments.length === 1) return segments;
  return segments;
}

function splitChainedTailFull(text, chapter) {
  const out = [];
  let curChapter = chapter;
  let rest = String(text || "");
  while (rest) {
    // znajdź granicę nowego rozdziału: przecinek po którym jest \d+,\d
    // ale nie przecinek wewnątrz multi-chapter \d+-\d+,\d (po nim nie ma ,\d)
    let splitIdx = -1;
    let splitChapter = null;
    let splitTail = null;
    for (let i = 0; i < rest.length; i += 1) {
      if (rest[i] !== ",") continue;
      const after = rest.slice(i + 1);
      const m = /^\s*(\d+)\s*,\s*(\d.*)$/u.exec(after);
      if (!m) continue;
      splitIdx = i;
      splitChapter = Number(m[1]);
      splitTail = m[2];
      break;
    }
    if (splitIdx < 0) {
      out.push({ chapter: curChapter, tail: rest });
      break;
    }
    const left = rest.slice(0, splitIdx);
    if (left) out.push({ chapter: curChapter, tail: left });
    curChapter = splitChapter;
    rest = splitTail;
  }
  return out;
}

function parseTail(tail, chapter) {
  const chained = splitChainedTailFull(tail, chapter);
  if (chained.length > 1) {
    return { chained: chained.map((s) => parseSingleTail(s.tail, s.chapter)) };
  }
  return parseSingleTail(tail, chapter);
}

function parseSingleTail(tail, chapter) {
  let text = String(tail || "").trim();
  let suffix = null;
  if (/[a-z]$/iu.test(text) && !/\dn$/iu.test(text)) {
    suffix = text.slice(-1);
    text = text.slice(0, -1);
  }
  text = text
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, "")
    .replace(/[,.]+$/u, "");
  if (!text) throw new Error("Pusty zakres wersetów");

  let multi = null;
  const parts = [];
  for (const rawPart of text.split(".")) {
    if (!rawPart) throw new Error(`Niepoprawny zakres wersetów: ${tail}`);
    const cm = /^(\d+)-(\d+),(\d+)(?:-(\d+))?$/u.exec(rawPart);
    if (cm) {
      const a = Number(cm[1]);
      const b = Number(cm[2]);
      const c = Number(cm[3]);
      const d = cm[4] ? Number(cm[4]) : null;
      if (b === chapter) {
        throw new Error(`Niepoprawny zakres rozdziałów: ${tail}`);
      }
      // 22,14–23,56 → rozdział 23 (nie sąsiadujące numery).
      // 8–9,15 → wersety 8-9 i 15 tego samego rozdziału.
      if (b > chapter && a + 1 !== b) {
        multi = { chapter: b, spec: d ? `${c}-${d}` : `${c}` };
        parts.push(`${a}`);
        continue;
      }
      parts.push(`${a}-${b}.${c}${d ? `-${d}` : ""}`);
      continue;
    }
    if (!/^\d+(?:-\d+|n)?$/u.test(rawPart)) {
      throw new Error(`Niepoprawny zakres wersetów: ${tail}`);
    }
    parts.push(rawPart);
  }
  return { spec: parts.join("."), suffix, multi, chapter };
}

function firstNumber(spec) {
  const nums = String(spec).match(/\d+/gu);
  if (!nums) throw new Error(`Brak numeru wersetu w: ${spec}`);
  return Number(nums[0]);
}

function lastNumber(spec) {
  const nums = String(spec).match(/\d+/gu);
  if (!nums) throw new Error(`Brak numeru wersetu w: ${spec}`);
  return Number(nums[nums.length - 1]);
}

function withSuffix(link, suffix) {
  if (!suffix) return link;
  return link.slice(0, -2) + suffix + "]]";
}

function createLinkContext(app, settings) {
  return {
    app,
    vault: app.vault,
    settings,
    sourceCache: new Map(),
    fragmentCache: new Map(),
    textCache: new Map(),
    books: null,
    stats: {
      single: 0,
      fragments: 0,
      created: 0,
      appended: 0,
      chapters: 0,
      multi: 0,
      skipped: 0,
      candidates: 0,
      unresolved: 0,
    },
    errors: [],
    // Ślad zmian w plikach fragmentów — potrzebny do przywrócenia kopii.
    fragmentChanges: { created: [], appended: [] },
  };
}

function getBooks(ctx) {
  if (ctx.books) return ctx.books;
  const books = new Set();
  if (typeof ctx.vault.getMarkdownFiles === "function") {
    for (const file of ctx.vault.getMarkdownFiles()) {
      const m = /^(.*?)\s+\d+\.md$/iu.exec(file.name);
      if (m) books.add(normalizeKey(m[1]));
    }
  }
  ctx.books = books;
  return books;
}

function validBookKey(ctx, key) {
  return Boolean(key && getBooks(ctx).has(normalizeKey(key)));
}

async function findSourceCached(ctx, filename) {
  const key = `s:${ctx.settings.sourcesFolder}/${filename}`;
  if (ctx.sourceCache.has(key)) return ctx.sourceCache.get(key);
  let file = null;
  try {
    file = await findSourceFile(ctx.vault, ctx.settings.sourcesFolder, filename);
  } catch (err) {
    file = null;
  }
  ctx.sourceCache.set(key, file);
  return file;
}

async function readCached(ctx, file) {
  const key = `t:${file.path}`;
  if (ctx.textCache.has(key)) return ctx.textCache.get(key);
  const text = await ctx.vault.read(file);
  ctx.textCache.set(key, text);
  return text;
}

async function getVerseBodies(ctx, ref, file = null) {
  const sourceFile = file || (await findSourceCached(ctx, ref.sourceFilename));
  if (!sourceFile) {
    throw new Error(
      `Brak pliku źródłowego: ${ctx.settings.sourcesFolder}/${ref.sourceFilename}`
    );
  }
  const text = await readCached(ctx, sourceFile);
  const bodies = parseChapterVerses(text, ref.chapterLabel);
  for (const n of MANUAL_EMPTY_VERSES[ref.chapterLabel.toLocaleLowerCase("pl")] || []) {
    if (!bodies.has(n)) bodies.set(n, "");
  }
  return { file: sourceFile, bodies };
}

async function findFragmentCached(ctx, path) {
  const key = `f:${path}`;
  if (ctx.fragmentCache.has(key)) return ctx.fragmentCache.get(key);
  const file = ctx.vault.getAbstractFileByPath(path) || null;
  ctx.fragmentCache.set(key, file);
  return file;
}

function maxChapterForBook(ctx, bookKey) {
  const key = `m:${normalizeKey(bookKey)}`;
  if (ctx.sourceCache.has(key)) return ctx.sourceCache.get(key);
  let max = 0;
  const prefix = `${normalizeKey(bookKey)} `;
  const sourcePrefix = `${normalizePath(ctx.settings.sourcesFolder)}/`;
  if (typeof ctx.vault.getMarkdownFiles === "function") {
    for (const file of ctx.vault.getMarkdownFiles()) {
      if (!file.name.endsWith(".md")) continue;
      if (!file.path.startsWith(sourcePrefix)) continue;
      if (file.path.slice(sourcePrefix.length).includes("/")) continue;
      const stem = file.name.slice(0, -3);
      if (!stem.startsWith(prefix)) continue;
      const tail = stem.slice(prefix.length);
      if (/^\d+$/u.test(tail)) max = Math.max(max, Number(tail));
    }
  }
  ctx.sourceCache.set(key, max);
  return max;
}

async function chapterAvailable(ctx, bookKey, chapter) {
  const num = Number(chapter);
  if (!Number.isInteger(num) || num < 1 || num > maxChapterForBook(ctx, bookKey)) {
    return false;
  }
  const ref = makeBulkRef(bookKey, chapter, "1");
  return Boolean(await findSourceCached(ctx, ref.sourceFilename));
}

async function resolveRefLink(ctx, ref) {
  const { bodies } = await getVerseBodies(ctx, ref);
  if (ref.verses.some((v) => v < 0)) {
    const maxVerse = Math.max(...bodies.keys());
    ref.verses = resolveOpenRanges(ref.verses, maxVerse);
  } else {
    ref.verses = ref.verses.filter((v) => v > 0);
  }

  if (/^\d+$/u.test(ref.verseSpec)) {
    const verseNum = Number(ref.verseSpec);
    if (!bodies.has(verseNum)) {
      throw new Error(`Brak wersetu ${ref.chapterLabel},${verseNum} w źródle`);
    }
    ctx.stats.single += 1;
    const link = makeVerseLink(
      ref,
      ctx.settings.notesFolder || ctx.settings.sourcesFolder
    );
    return withSuffix(link, ref.suffix);
  }

  const fragPath = normalizePath(
    `${ctx.settings.fragmentsFolder}/${ref.fragmentFilename}`
  );
  let fragFile = await findFragmentCached(ctx, fragPath);
  if (fragFile) {
    const existing = await readCached(ctx, fragFile);
    if (!fragmentExists(existing, ref.fragmentLabel)) {
      const block = buildFragmentBlock(ref, bodies, ctx.settings.notesFolder);
      const updated = existing.replace(/\s*$/u, "") + "\n\n\n" + block + "\n";
      await ctx.vault.modify(fragFile, updated);
      ctx.textCache.set(`t:${fragFile.path}`, updated);
      ctx.fragmentChanges.appended.push({
        path: fragFile.path,
        before: existing,
        after: updated,
      });
      ctx.stats.appended += 1;
    }
  } else {
    const folderPath = normalizePath(ctx.settings.fragmentsFolder);
    if (!ctx.vault.getAbstractFileByPath(folderPath)) {
      await ctx.vault.createFolder(folderPath);
    }
    const block = buildFragmentBlock(ref, bodies, ctx.settings.notesFolder);
    const createdText = block + "\n";
    fragFile = await ctx.vault.create(fragPath, createdText);
    ctx.fragmentCache.set(`f:${fragPath}`, fragFile);
    ctx.textCache.set(`t:${fragFile.path}`, createdText);
    ctx.fragmentChanges.created.push({ path: fragFile.path, text: createdText });
    ctx.stats.created += 1;
  }
  ctx.stats.fragments += 1;
  return withSuffix(makeLink(ref, ctx.settings.fragmentsFolder), ref.suffix);
}

async function chapterLink(ctx, bookKey, chapter, suffix = null) {
  const ref = makeBulkRef(bookKey, chapter, "1", suffix);
  if (!(await findSourceCached(ctx, ref.sourceFilename))) {
    throw new Error(
      `Brak pliku rozdziału: ${ctx.settings.sourcesFolder}/${ref.sourceFilename}`
    );
  }
  ctx.stats.chapters += 1;
  const folder = ctx.settings.sourcesFolder.replace(/^\/+|\/+$/g, "");
  return withSuffix(
    `[[${folder}/${ref.chapterLabel}|${ref.bookDisplay} ${chapter}]]`,
    suffix
  );
}

async function linkMultiChapter(ctx, bookKey, ch1, first, second) {
  if (Number(second.chapter) <= Number(ch1)) {
    throw new Error(`Zły zakres wielorozdziałowy: ${ch1} → ${second.chapter}`);
  }
  const startRef = makeBulkRef(bookKey, ch1, "1");
  const { bodies: firstBodies } = await getVerseBodies(ctx, startRef);
  const maxFirst = Math.max(...firstBodies.keys());
  const start = firstNumber(first.spec);
  if (start > maxFirst) {
    throw new Error(`Brak wersetu ${startRef.chapterLabel},${start} w źródle`);
  }
  const firstSpec = `${start}-${maxFirst}`;
  const parts = [
    await resolveRefLink(
      ctx,
      makeBulkRef(bookKey, ch1, firstSpec, first.suffix || null)
    ),
  ];

  for (let ch = Number(ch1) + 1; ch < Number(second.chapter); ch += 1) {
    parts.push(await chapterLink(ctx, bookKey, ch));
  }

  const lastRef = makeBulkRef(bookKey, second.chapter, "1");
  const { bodies: lastBodies } = await getVerseBodies(ctx, lastRef);
  const maxLast = Math.max(...lastBodies.keys());
  const end = lastNumber(second.spec);
  if (end > maxLast) {
    throw new Error(`Brak wersetu ${lastRef.chapterLabel},${end} w źródle`);
  }
  if (end === maxLast) {
    parts.push(await chapterLink(ctx, bookKey, second.chapter, second.suffix || null));
  } else {
    parts.push(
      await resolveRefLink(
        ctx,
        makeBulkRef(bookKey, second.chapter, `1-${end}`, second.suffix || null)
      )
    );
  }
  ctx.stats.multi += 1;
  return parts.join(ctx.settings.multiChapterSeparator || " → ");
}

function outlineSectionSpan(text) {
  const lines = text.split("\n");
  if (!lines.length || !lines[0].startsWith("# ")) return null;
  const starts = [0];
  for (const line of lines) starts.push(starts[starts.length - 1] + line.length + 1);
  const endIdx = lines.findIndex((line, i) => i > 0 && line.startsWith("# "));
  if (endIdx < 0) return null;
  return { start: 0, end: starts[endIdx] };
}

function maskProtected(text) {
  let masked = text;
  for (const pattern of PROTECTED_RES) {
    pattern.lastIndex = 0;
    masked = masked.replace(pattern, (found) => found.replace(/[^\n]/gu, " "));
  }
  const span = outlineSectionSpan(text);
  if (span) {
    const blank = text.slice(span.start, span.end).replace(/[^\n]/gu, " ");
    masked = masked.slice(0, span.start) + blank + masked.slice(span.end);
  }
  return masked;
}

function buildLineMeta(text) {
  const lines = text.split("\n");
  const chapters = [];
  const table = [];
  const starts = [];
  let chapter = 1;
  let pos = 0;
  for (const line of lines) {
    starts.push(pos);
    pos += line.length + 1;
    const marker = /^\\\[(\d+)(?:,[^\]]*)?\\\]\s*$/u.exec(line.trim());
    const heading = /^#{1,6}\s+.*?\((\d+)\s*[,–—-]/u.exec(line);
    const simpleHeading = /^#{1,6}\s+(\d+)\s*[,–—-]/u.exec(line);
    const gospel = /^Ewangelia\s+[^\n]*?\s(\d+),/u.exec(line);
    if (marker) chapter = Number(marker[1]);
    else if (heading) chapter = Number(heading[1]);
    else if (simpleHeading) chapter = Number(simpleHeading[1]);
    else if (gospel) chapter = Number(gospel[1]);
    chapters.push(chapter);
    table.push(line.trimStart().startsWith("|"));
  }

  const footnoteChapter = new Map();
  const footnoteStart = lines.findIndex((line) => line.startsWith("# footnotes"));
  const limit = footnoteStart < 0 ? lines.length : footnoteStart;
  for (let i = 0; i < limit; i += 1) {
    for (const m of lines[i].matchAll(/\[\^(\d+)\]/gu)) {
      const n = Number(m[1]);
      if (!footnoteChapter.has(n)) footnoteChapter.set(n, chapters[i]);
    }
  }
  return { chapters, table, footnoteChapter, starts };
}

function lineIndex(pos, starts) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = Math.floor((lo + hi + 1) / 2);
    if (starts[mid] <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function trimExplicitOverconsume(m, text) {
  // Nie zjadaj numeru księgi następnego odnośnika, np. "J 20,31, 2 Tm 3,16".
  let raw = m[0];
  let tail = m.groups.tail || "";
  while (true) {
    const tm = /[,\s]+([123])\s*$/u.exec(tail);
    if (!tm) break;
    const after = text.slice(m.index + raw.length);
    if (!/^\s*[A-Za-zÀ-ÿŁłĄąĆćĘęŃńÓóŚśŹźŻż]+\s+\d+\s*,/u.test(after)) break;
    tail = tail.slice(0, tm.index);
    raw = raw.slice(0, raw.length - (m.groups.tail.length - tail.length));
  }
  if (raw === m[0]) return m;
  const adjusted = [...m];
  adjusted.index = m.index;
  adjusted.input = m.input;
  adjusted.groups = { ...m.groups, tail };
  adjusted[0] = raw;
  return adjusted;
}

function explicitMatches(text) {
  EXPLICIT_RE.lastIndex = 0;
  const out = [];
  let m;
  while ((m = EXPLICIT_RE.exec(text)) !== null) {
    const adj = trimExplicitOverconsume(m, text);
    out.push(adj);
    if (adj[0].length !== m[0].length) {
      EXPLICIT_RE.lastIndex = adj.index + adj[0].length;
    }
  }
  return out;
}

function keyFromExplicitMatch(m) {
  const num = (m.groups.num || "").replace(/\s+/g, "");
  const book = capitalizeBook(m.groups.book);
  return `${num}${book}`;
}

function currentBook(ctx, text, pos) {
  const lineStart = text.lastIndexOf("\n", pos - 1) + 1;
  const prefix = text.slice(lineStart, pos);
  let found = null;
  let lastEnd = -1;

  for (const m of explicitMatches(prefix)) {
    const key = keyFromExplicitMatch(m);
    if (validBookKey(ctx, key)) {
      found = key;
      lastEnd = m.index + m[0].length;
    }
  }
  LINK_CONTEXT_RE.lastIndex = 0;
  for (const m of prefix.matchAll(LINK_CONTEXT_RE)) {
    const key = normalizeKey(m[1]);
    if (validBookKey(ctx, key) && m.index + m[0].length > lastEnd) {
      found = key;
      lastEnd = m.index + m[0].length;
    }
  }
  if (!found) return null;
  let gap = text.slice(lineStart + lastEnd, pos);
  gap = gap.replace(/\[\[[^\]]*\]\]/gu, "").replace(/\]\]/gu, "");
  if (!INHERIT_GAP_RE.test(gap)) return null;
  return found;
}

async function resolveBookKey(ctx, text, pos, chapter) {
  const inherited = ctx.settings.inheritBookAfterSemicolon !== false
    ? currentBook(ctx, text, pos)
    : null;
  if (inherited && (await chapterAvailable(ctx, inherited, chapter))) {
    return inherited;
  }
  const fallback = (ctx.settings.defaultBook || "").trim();
  if (fallback) {
    const key = normalizeKey(capitalizeBook(fallback));
    if (await chapterAvailable(ctx, key, chapter)) return key;
  }
  return null;
}

function collectCandidates(ctx, masked) {
  const candidates = [];
  const add = (m, kind) => {
    // Ogon dopasowania może zawierać spację albo kropkę kończącą zdanie.
    const matched = m[0].replace(/[\s.,]+$/u, "");
    candidates.push({
      start: m.index,
      end: m.index + matched.length,
      kind,
      m,
    });
  };
  for (const m of explicitMatches(masked)) {
    if (!validBookKey(ctx, keyFromExplicitMatch(m))) continue;
    add(m, "explicit");
  }
  W_RE.lastIndex = 0;
  for (const m of masked.matchAll(W_RE)) add(m, "w");
  const chars = masked.split("");
  for (const c of candidates) {
    for (let i = c.start; i < c.end; i += 1) {
      if (chars[i] !== "\n") chars[i] = " ";
    }
  }
  BARE_RE.lastIndex = 0;
  for (const m of chars.join("").matchAll(BARE_RE)) add(m, "bare");
  candidates.sort((a, b) => a.start - b.start || b.end - a.end);
  return candidates;
}

async function linkAllReferences(app, settings, text) {
  const ctx = createLinkContext(app, settings);
  const masked = maskProtected(text);
  const meta = buildLineMeta(text);
  const candidates = collectCandidates(ctx, masked);
  ctx.stats.candidates = candidates.length;
  const replacements = [];
  let lastEnd = -1;

  for (const cand of candidates) {
    if (cand.start < lastEnd) continue;
    lastEnd = cand.end;
    const lineIdx = lineIndex(cand.start, meta.starts);
    const inTable = meta.table[lineIdx];
    try {
      let links = "";
      let candEnd = cand.end;
      const linkParsedRef = async (key, p) => {
        const ch = Number(p.chapter);
        if (p.multi) {
          return await linkMultiChapter(
            ctx,
            key,
            ch,
            { spec: p.spec, suffix: null },
            { chapter: p.multi.chapter, spec: p.multi.spec, suffix: p.suffix }
          );
        }
        return await resolveRefLink(ctx, makeBulkRef(key, ch, p.spec, p.suffix));
      };

      if (cand.kind === "explicit") {
        const key = keyFromExplicitMatch(cand.m);
        if (!validBookKey(ctx, key)) { ctx.stats.unresolved += 1; continue; }
        const chapter = Number(cand.m.groups.chapter);
        if (!(await chapterAvailable(ctx, key, chapter))) { ctx.stats.unresolved += 1; continue; }
        let tailStr = cand.m.groups.tail;
        candEnd = cand.end;
        let parsed;
        try {
          parsed = parseTail(tailStr, chapter);
        } catch (parseErr) {
          // Cofnij zbyt zachłannie zjedzony ogon, np. "31, 2" gdy dalej jest "2 Tm 3,16".
          let salvaged = null;
          let t2 = tailStr;
          while (true) {
            const trim = /[,\s]+\d+\s*$/u.exec(t2);
            if (!trim) break;
            t2 = t2.slice(0, trim.index);
            try {
              const p2 = parseTail(t2, chapter);
              salvaged = { parsed: p2, tail: t2 };
              break;
            } catch {}
          }
          if (!salvaged) throw parseErr;
          parsed = salvaged.parsed;
          // Przesuń koniec kandydata na koniec skróconego ogona.
          const fullMatch = cand.m[0];
          const tailIdx = fullMatch.lastIndexOf(tailStr);
          const trimmedMatch = fullMatch.slice(0, tailIdx) + salvaged.tail;
          candEnd = cand.start + trimmedMatch.replace(/[\s.,]+$/u, "").length;
        }
        const segments = parsed.chained ? parsed.chained : [parsed];
        const outLinks = [];
        let anyOk = false;
        for (let si = 0; si < segments.length; si += 1) {
          const seg = segments[si];
          try {
            if (!(await chapterAvailable(ctx, key, seg.chapter))) throw new Error(`Brak rozdziału ${key} ${seg.chapter}`);
            outLinks.push(await linkParsedRef(key, seg));
            anyOk = true;
          } catch (segErr) {
            ctx.stats.skipped += 1;
            ctx.errors.push(`${key} ${seg.chapter},${seg.spec || "?"}: ${segErr.message || segErr}`);
            // Zachowaj oryginalny tekst segmentu jako fallback.
            try {
              const fallbackRef = makeBulkRef(key, seg.chapter, seg.spec || "1", seg.suffix || null);
              outLinks.push(fallbackRef.fragmentLabel);
            } catch {
              outLinks.push(text.slice(cand.start, candEnd));
            }
          }
        }
        if (!anyOk) continue;
        links = outLinks.join("; ");
        // Kontynuacja typu " i 51" / " oraz 51" po dopasowaniu.
        let pos2 = candEnd;
        let rest2 = text.slice(pos2);
        let rebuilt = links;
        let extended = false;
        while (true) {
          const cm2 = /^(\s+(?:i|oraz)\s+)(\d+(?:\s*[-–—]\s*\d+)?(?:\s*[.,]\s*\d+(?:\s*[-–—]\s*\d+)?)*)/iu.exec(rest2);
          if (!cm2) break;
          const afterCont = rest2.slice(cm2[0].length);
          // Nie zjadaj "i 1 Kor ..." gdzie cyfra jest numerem księgi kolejnego odnośnika.
          if (/^\s*[A-Za-zÀ-ÿŁłĄąĆćĘęŃńÓóŚśŹźŻż]/u.test(afterCont)) break;
          const sepWord2 = cm2[1];
          const body2 = cm2[2];
          const bodyParts2 = body2.split(/\s*[.,]\s*/u).filter(Boolean);
          const bodyLinks2 = [];
          let bodyOk2 = true;
          for (const bp of bodyParts2) {
            const spec = bp.trim().replace(/[–—]/g, "-").replace(/\s+/g, "");
            if (!/^\d+(?:-\d+)?$/u.test(spec)) { bodyOk2 = false; break; }
            try { bodyLinks2.push(await resolveRefLink(ctx, makeBulkRef(key, chapter, spec, null))); } catch { bodyOk2 = false; break; }
          }
          if (!bodyOk2 || !bodyLinks2.length) break;
          const normSep = /\boraz\b/iu.test(sepWord2) ? " oraz " : " i ";
          rebuilt += normSep + bodyLinks2.join("; ");
          pos2 += cm2[0].length;
          rest2 = text.slice(pos2);
          extended = true;
        }
        if (extended) {
          links = rebuilt;
          lastEnd = pos2;
          if (inTable) links = links.replace(/\|/gu, "\\|");
          replacements.push({ start: cand.start, end: pos2, link: links });
          continue;
        }
      } else if (cand.kind === "bare") {
        const chapter = Number(cand.m.groups.chapter);
        const parsed = parseTail(cand.m.groups.tail, chapter);
        const key = await resolveBookKey(ctx, text, cand.start, chapter);
        if (!key) continue;
        const segments = parsed.chained ? parsed.chained : [parsed];
        const outLinks = [];
        let ok = true;
        for (const seg of segments) {
          // Gołe liczby w przypisach to często numery stron — odrzucaj tylko
          // wyraźnie wykraczające poza zakres wersetów rozdziału.
          if (!(await chapterAvailable(ctx, key, seg.chapter))) { ok = false; break; }
          const probe = makeBulkRef(key, seg.chapter, seg.spec, seg.suffix);
          try {
            const { bodies: probeBodies } = await getVerseBodies(ctx, probe);
            if (firstNumber(seg.spec) > Math.max(...probeBodies.keys())) { ok = false; break; }
          } catch { ok = false; break; }
          if (seg.multi && Number(seg.multi.chapter) > maxChapterForBook(ctx, key)) { ok = false; break; }
          outLinks.push(await linkParsedRef(key, seg));
        }
        if (!ok) continue;
        links = outLinks.join("; ");
      } else {
        const fallback = (settings.defaultBook || "").trim();
        if (!fallback) continue;
        const key = normalizeKey(capitalizeBook(fallback));
        let chapter = meta.chapters[lineIdx];
        if (text.startsWith("[^", meta.starts[lineIdx])) {
          const fm = /^\[\^(\d+)\]/u.exec(text.slice(meta.starts[lineIdx]));
          if (fm && meta.footnoteChapter.has(Number(fm[1]))) {
            chapter = meta.footnoteChapter.get(Number(fm[1]));
          }
        }
        const parts = [];
        for (const rawItem of cand.m.groups.body.split(",")) {
          const spec = rawItem.trim().replace(/[–—]/g, "-").replace(/\s+/g, "");
          if (!/^\d+(?:-\d+)?$/u.test(spec)) {
            throw new Error(`Niepoprawny zakres wersetów: ${rawItem}`);
          }
          parts.push(
            await resolveRefLink(ctx, makeBulkRef(key, chapter, spec, null))
          );
        }
        links = parts.join(", ");
      }
      const finalEnd = (cand.kind === "explicit") ? candEnd : cand.end;
      if (cand.kind === "explicit") lastEnd = finalEnd;
      if (inTable) links = links.replace(/\|/gu, "\\|");
      replacements.push({ start: cand.start, end: finalEnd, link: links });
    } catch (err) {
      ctx.stats.skipped += 1;
      ctx.errors.push(`${text.slice(cand.start, cand.end).trim()}: ${err.message || err}`);
    }
  }

  // Normalizuj separatory między sąsiadującymi rozpoznanymi odnośnikami.
  replacements.sort((a, b) => a.start - b.start);
  const merged = [];
  for (const r of replacements) {
    const prev = merged[merged.length - 1];
    if (prev) {
      const gap = text.slice(prev.end, r.start);
      if (/^[ \t,;]+$/u.test(gap)) {
        prev.end = r.end;
        prev.link = prev.link + "; " + r.link;
        continue;
      }
      if (/^[ \t]+(?:i|oraz)[ \t]+$/iu.test(gap)) {
        const sep = /\boraz\b/iu.test(gap) ? " oraz " : " i ";
        prev.end = r.end;
        prev.link = prev.link + sep + r.link;
        continue;
      }
    }
    merged.push({ ...r });
  }

  let updated = text;
  for (const r of merged.reverse()) {
    updated = updated.slice(0, r.start) + r.link + updated.slice(r.end);
  }
  return {
    text: updated,
    stats: ctx.stats,
    errors: ctx.errors,
    fragmentChanges: ctx.fragmentChanges,
  };
}

// ---------------------------------------------------------------------------
// Kopie zapasowe aktywnej notatki
// ---------------------------------------------------------------------------

function backupPathFor(notePath, index = 1) {
  const slot = Number(index) > 1 ? `.${Number(index)}` : "";
  return normalizePath(`${notePath}.bak${slot}`);
}

function clampBackupLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return Math.min(10, Math.max(1, Math.trunc(n)));
}

/**
 * Zapisuje kopię notatki razem z cache zmian w plikach fragmentów.
 * Dla jednej notatki jest dokładnie jedna kopia na slot historii — przed
 * każdym zapisem cache jest tworzone na nowo z wyniku bieżącej zamiany.
 */
async function writeBackup(app, notePath, originalText, opts = {}) {
  const limit = clampBackupLimit(opts.limit);
  const previous = Array.isArray(opts.history) ? opts.history : [];
  const retained = previous.slice(0, limit - 1);

  // Przesuń starsze kopie: .bak → .bak.2 → .bak.3 itd.
  for (let i = Math.min(limit, previous.length + 1); i >= 2; i -= 1) {
    const sourcePath = backupPathFor(notePath, i - 1);
    const targetPath = backupPathFor(notePath, i);
    const source = app.vault.getAbstractFileByPath(sourcePath);
    if (!source) continue;
    const text = await app.vault.read(source);
    const target = app.vault.getAbstractFileByPath(targetPath);
    if (target) await app.vault.modify(target, text);
    else await app.vault.create(targetPath, text);
  }
  for (let i = limit + 1; i <= 10; i += 1) {
    const stale = app.vault.getAbstractFileByPath(backupPathFor(notePath, i));
    if (stale && typeof app.vault.remove === "function") {
      await app.vault.remove(stale);
    }
  }

  const path = backupPathFor(notePath);
  const existing = app.vault.getAbstractFileByPath(path);
  if (existing) await app.vault.modify(existing, originalText);
  else await app.vault.create(path, originalText);

  const record = {
    notePath,
    backupPath: path,
    createdAt: new Date().toISOString(),
    cache: {
      created: (opts.cache && opts.cache.created) || [],
      appended: (opts.cache && opts.cache.appended) || [],
    },
  };
  return {
    record,
    history: [
      record,
      ...retained.map((old, idx) => ({
        ...old,
        backupPath: backupPathFor(notePath, idx + 2),
      })),
    ],
  };
}

/** Usuwa tylko fragmenty dopisane przez daną zamianę; obce zmiany zostawia. */
async function undoFragmentChanges(app, cache, skipped) {
  const appended = (cache && cache.appended) || [];
  for (const item of appended.slice().reverse()) {
    const file = app.vault.getAbstractFileByPath(normalizePath(item.path));
    if (!file) continue;
    const current = await app.vault.read(file);
    if (typeof item.after === "string" && current !== item.after) {
      skipped.push(item.path);
      continue;
    }
    await app.vault.modify(file, item.before);
  }

  const created = (cache && cache.created) || [];
  for (const item of created.slice().reverse()) {
    const file = app.vault.getAbstractFileByPath(normalizePath(item.path));
    if (!file) continue;
    const current = await app.vault.read(file);
    if (typeof item.text === "string" && current !== item.text) {
      skipped.push(item.path);
      continue;
    }
    if (typeof app.vault.remove === "function") await app.vault.remove(file);
  }
}

async function restoreBackup(app, info) {
  if (!info || !info.notePath || !info.backupPath) {
    throw new Error("Brak zapisanej kopii zapasowej.");
  }
  const backupFile = app.vault.getAbstractFileByPath(normalizePath(info.backupPath));
  if (!backupFile) {
    throw new Error(`Nie znaleziono kopii: ${info.backupPath}`);
  }
  const target = app.vault.getAbstractFileByPath(normalizePath(info.notePath));
  if (!target) {
    throw new Error(`Nie znaleziono notatki: ${info.notePath}`);
  }
  const text = await app.vault.read(backupFile);
  const skipped = [];
  await undoFragmentChanges(app, info.cache, skipped);
  await app.vault.modify(target, text);
  return { text, skipped };
}

class RestoreBackupModal extends Modal {
  constructor(app, info, onConfirm) {
    super(app);
    this.info = info;
    this.onConfirm = onConfirm;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h3", { text: "Przywrócić poprzednią wersję notatki?" });
    contentEl.createEl("p", {
      text: `Notatka: ${this.info.notePath}`,
      cls: "bible-fragment-hint",
    });
    contentEl.createEl("p", {
      text: `Kopia z: ${this.info.createdAt || "nieznana data"}`,
      cls: "bible-fragment-hint",
    });
    const cache = this.info.cache || {};
    const created = (cache.created || []).length;
    const appended = (cache.appended || []).length;
    if (created || appended) {
      contentEl.createEl("p", {
        text:
          `Usunięcie nowych fragmentów: ${created}, ` +
          `cofnięcie dopisanych fragmentów: ${appended}. ` +
          "Istniejące wcześniej fragmenty zostaną nienaruszone.",
        cls: "bible-fragment-hint",
      });
    }
    new Setting(contentEl).addButton((btn) => {
      btn
        .setButtonText("Przywróć")
        .setCta()
        .onClick(async () => {
          try {
            const result = await restoreBackup(this.app, this.info);
            this.close();
            this.onConfirm(result);
          } catch (err) {
            new Notice(String(err.message || err));
          }
        });
    });
    new Setting(contentEl).addButton((btn) => {
      btn.setButtonText("Anuluj").onClick(() => this.close());
    });
  }

  onClose() {
    this.contentEl.empty();
  }
}

class FragmentModal extends Modal {
  constructor(app, plugin, onSubmit) {
    super(app);
    this.plugin = plugin;
    this.onSubmit = onSubmit;
    this.userInput = "";
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h3", { text: "Link do fragmentu biblijnego (BT)" });
    contentEl.createEl("p", {
      text: "Np. Mt 1,1 · Mt 1,1-3 · Mt 1,1-3.6 · 1P 2,5.9 · 1 Sm 3,1",
      cls: "bible-fragment-hint",
    });

    new Setting(contentEl)
      .setName("Fragment")
      .addText((text) => {
        text.setPlaceholder("Mt 1,1-3.6");
        text.onChange((value) => {
          this.userInput = value;
        });
        text.inputEl.focus();
      });

    new Setting(contentEl).addButton((btn) => {
      btn
        .setButtonText("Wstaw link")
        .setCta()
        .onClick(() => this.handleInput());
    });

    contentEl.onkeydown = (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        this.handleInput();
      }
    };
  }

  async handleInput() {
    const value = (this.userInput || "").trim();
    if (!value) {
      new Notice("Podaj referencję fragmentu");
      return;
    }
    try {
      const result = await ensureFragment(this.app, this.plugin.settings, value);
      this.close();
      this.onSubmit(result);
    } catch (err) {
      new Notice(String(err.message || err));
    }
  }

  onClose() {
    this.contentEl.empty();
  }
}

class BibleFragmentSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Bible Fragment Linker" });

    new Setting(containerEl)
      .setName("Katalog źródeł (rozdziały)")
      .setDesc("Pliki z wersetami, np. Bible_notes lub Bible")
      .addText((text) =>
        text
          .setValue(this.plugin.settings.sourcesFolder)
          .onChange(async (value) => {
            this.plugin.settings.sourcesFolder = value.trim() || "Bible_notes";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Katalog fragmentów")
      .setDesc("Gdzie zapisywać / szukać fragmentów")
      .addText((text) =>
        text
          .setValue(this.plugin.settings.fragmentsFolder)
          .onChange(async (value) => {
            this.plugin.settings.fragmentsFolder =
              value.trim() || "Bible_notes/Bible_Fragments";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Dziedziczenie księgi po średniku")
      .setDesc(
        "W ciągu np. (Mt 1,2-3; 3,5-6; J 3,2; 5,10) odnośniki bez księgi dostają księgę poprzednika."
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.inheritBookAfterSemicolon !== false)
          .onChange(async (value) => {
            this.plugin.settings.inheritBookAfterSemicolon = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Domyślna księga")
      .setDesc(
        "Księga dla gołych odnośników (4,21) i zapisów „w. 19”. Gdy pusta, są pomijane."
      )
      .addText((text) =>
        text
          .setPlaceholder("np. Łk")
          .setValue(this.plugin.settings.defaultBook || "")
          .onChange(async (value) => {
            this.plugin.settings.defaultBook = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Separator zakresów wielorozdziałowych")
      .setDesc("Czym rozdzielać linki, np. Łk 22,14–23,56.")
      .addText((text) =>
        text
          .setPlaceholder(" → ")
          .setValue(
            this.plugin.settings.multiChapterSeparator === undefined
              ? " → "
              : this.plugin.settings.multiChapterSeparator
          )
          .onChange(async (value) => {
            this.plugin.settings.multiChapterSeparator = value || " → ";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Kopia zapasowa przed zamianą")
      .setDesc(
        "Zapisuje poprzednią treść notatki jako <nazwa>.md.bak przed każdą masową zamianą."
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.createBackupBeforeLinking !== false)
          .onChange(async (value) => {
            this.plugin.settings.createBackupBeforeLinking = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Liczba kopii zapasowych na notatkę")
      .setDesc("1–10. Domyślnie 1: jedna kopia i jeden cache na notatkę.")
      .addSlider((slider) =>
        slider
          .setLimits(1, 10, 1)
          .setValue(
            clampBackupLimit(this.plugin.settings.backupHistoryLimit)
          )
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.backupHistoryLimit = clampBackupLimit(value);
            await this.plugin.saveSettings();
          })
      );
  }
}

module.exports = class BibleFragmentLinkerPlugin extends Plugin {
  async onload() {
    await this.loadSettings();

    this.addCommand({
      id: "insert-bible-fragment-link",
      name: "Insert Bible fragment link",
      editorCallback: (editor) => {
        new FragmentModal(this.app, this, (result) => {
          editor.replaceSelection(result.link);
          const msgs = {
            verse: "Wstawiono link do wersetu",
            exists: "Fragment już istnieje — wstawiono link",
            appended: "Dodano fragment — wstawiono link",
            created: "Utworzono fragment — wstawiono link",
          };
          new Notice(msgs[result.status] || "Wstawiono link");
        }).open();
      },
    });

    this.addCommand({
      id: "ensure-bible-fragment",
      name: "Ensure Bible fragment (no insert)",
      callback: () => {
        new FragmentModal(this.app, this, (result) => {
          const msgs = {
            verse: `Link do wersetu (bez fragmentu): ${result.link}`,
            exists: `Fragment już istnieje: ${result.path}`,
            appended: `Dodano fragment: ${result.path}`,
            created: `Utworzono fragment: ${result.path}`,
          };
          new Notice(msgs[result.status] || result.path);
        }).open();
      },
    });

    this.addCommand({
      id: "link-all-bible-references",
      name: "Link all Bible references in active note",
      editorCallback: async (editor) => {
        try {
          const file = this.app.workspace.getActiveFile();
          if (!file || file.extension !== "md") {
            new Notice("Otwórz notatkę Markdown, aby zamienić odniesienia.");
            return;
          }
          const original = editor.getValue();
          const result = await linkAllReferences(this.app, this.settings, original);
          const { stats } = result;
          const changed = result.text !== original;
          if (changed && this.settings.createBackupBeforeLinking !== false) {
            try {
              const history = (this.settings.backupHistory || {})[file.path] || [];
              const saved = await writeBackup(this.app, file.path, original, {
                limit: this.settings.backupHistoryLimit,
                history,
                cache: result.fragmentChanges,
              });
              this.settings.backupHistory = Object.assign(
                {},
                this.settings.backupHistory,
                { [file.path]: saved.history }
              );
              this.settings.lastBackup = saved.record;
              await this.saveSettings();
            } catch (err) {
              new Notice(
                `Nie udało się utworzyć kopii zapasowej: ${err.message || err}. ` +
                  "Zmiany nie zostały zapisane."
              );
              return;
            }
          }
          if (changed) editor.setValue(result.text);
          const summary = [
            `sigla: ${stats.single}`,
            `fragmenty: ${stats.fragments}`,
            `nowe: ${stats.created}`,
            `dopisane: ${stats.appended}`,
            `rozdziały: ${stats.chapters}`,
            `wielorozdziałowe: ${stats.multi}`,
            `pominięte: ${stats.skipped}`,
            `kandydaci: ${stats.candidates || 0}`,
            `nierozpoznane: ${stats.unresolved || 0}`,
          ].join(" · ");
          new Notice(
            changed
              ? `Zamieniono odniesienia (${summary}).`
              : `Nie znaleziono odniesień do zamiany (${summary}).`
          );
          if (result.errors.length) {
            console.warn("Bible Fragment Linker:", result.errors);
            new Notice(
              `Pominięto ${result.errors.length} odniesień (szczegóły w konsoli).`
            );
          }
        } catch (err) {
          console.error("Bible Fragment Linker:", err);
          new Notice(`Błąd linkowania: ${err.message || err}`);
        }
      },
    });

    this.addCommand({
      id: "restore-last-backup",
      name: "Restore note from last backup",
      callback: () => {
        const active = this.app.workspace.getActiveFile();
        const history =
          (active && (this.settings.backupHistory || {})[active.path]) || [];
        const info = history[0] || this.settings.lastBackup;
        if (!info || !info.backupPath) {
          new Notice("Nie ma jeszcze kopii zapasowej utworzonej przez tę wtyczkę.");
          return;
        }
        if (!active || active.path !== info.notePath) {
          new Notice(
            `Ostatnia kopia dotyczy notatki ${info.notePath}. Otwórz ją, aby ją przywrócić.`
          );
          return;
        }
        new RestoreBackupModal(this.app, info, (result) => {
          const skipped = result && result.skipped ? result.skipped.length : 0;
          new Notice(
            `Przywrócono notatkę z kopii: ${info.backupPath}` +
              (skipped ? `. Pominięto ${skipped} zmienionych fragmentów.` : "")
          );
        }).open();
      },
    });

    this.addSettingTab(new BibleFragmentSettingTab(this.app, this));
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }
};

// Hooki używane przez testy jednostkowe poza Obsidianem.
module.exports.__test = {
  linkAllReferences,
  ensureFragment,
  parseRef,
  parseTail,
  makeBulkRef,
  maskProtected,
  collectCandidates,
  createLinkContext,
  normalizeKey,
  writeBackup,
  restoreBackup,
  backupPathFor,
  undoFragmentChanges,
  clampBackupLimit,
};
