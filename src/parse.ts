import { fromMarkdown } from "mdast-util-from-markdown";
import { IMAGE_HELP, classifyImageSrc, imageSrcFromValue, normalizeImgTags } from "./images";
import {
  CHANGELOG_LANGS,
  isChangelogLang,
  type ChangelogLang,
  type ChangelogText,
  type ImageRef,
  type ParsedEntry,
} from "./types";

/** `YYYY-MM-DD-slug.md`, slug in lowercase letters, digits and single dashes. */
export const CHANGELOG_FILE_PATTERN = /^(\d{4}-\d{2}-\d{2})-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;
export const MAX_CHANGELOG_TITLE_LENGTH = 120;

const FRONT_MATTER_KEYS = ["date", "image"] as const;
type FrontMatterKey = (typeof FRONT_MATTER_KEYS)[number];

// `# en: Title`. Two lowercase letters so `# Note: ...` stays an ordinary heading in the text.
const LANG_HEADING = /^#[ \t]+([a-z]{2})[ \t]*:[ \t]*(.*?)[ \t]*$/;
const FENCE = /^[ \t]{0,3}(?:```|~~~)/;

export class ChangelogParseError extends Error {
  constructor(
    readonly file: string,
    readonly reason: string
  ) {
    super(`entries/${file}: ${reason}`);
    this.name = "ChangelogParseError";
  }
}

export const isRealDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

/** Links may go to the web, to an email address, or to a Hub path. Anything else (javascript:, data:) is refused. */
export const isAllowedChangelogUrl = (url: string) =>
  /^(?:https?:\/\/|mailto:)/i.test(url) || (url.startsWith("/") && !url.startsWith("//"));

const unquote = (value: string) => {
  const quoted = /^(["'])(.*)\1$/.exec(value);
  return quoted ? quoted[2] : value;
};

/** Splits `---` front matter from the body. Returns null when the file does not start with front matter. */
export const splitFrontMatter = (source: string): { frontMatter: string; body: string } | null => {
  const normalized = source.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  // The closing `---` has to start a line, so a value ending in "---" cannot close the block.
  const match = /^---\n(?:([\s\S]*?)\n)?---[ \t]*(?:\n|$)/.exec(normalized);
  if (!match) return null;
  return { frontMatter: match[1] ?? "", body: normalized.slice(match[0].length) };
};

/**
 * Reads the small `key: value` subset of YAML the entries use. A full YAML parser would accept
 * nesting and types we never want here, and would turn `2026-10-19` into a Date.
 */
export const parseFrontMatter = (block: string): Record<string, string> => {
  const fields: Record<string, string> = {};
  block.split("\n").forEach((rawLine, index) => {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) return;
    const match = /^([A-Za-z][\w-]*)[ \t]*:[ \t]*(.*)$/.exec(line);
    // +2: the opening `---` is line 1.
    if (!match) throw new Error(`front matter line ${index + 2} is not "key: value": "${line}"`);
    const [, key, value] = match;
    if (key in fields) throw new Error(`front matter sets "${key}" twice`);
    fields[key] = unquote(value.trim());
  });
  return fields;
};

type MarkdownNode = { type: string; url?: string; value?: string; children?: MarkdownNode[] };

/** Checks one language's Markdown and returns the images it uses, or the first problem found. */
export const inspectMarkdown = (markdown: string): { problem: string } | { images: ImageRef[] } => {
  const images: ImageRef[] = [];
  const stack: MarkdownNode[] = [fromMarkdown(markdown) as MarkdownNode];
  while (stack.length) {
    const node = stack.pop() as MarkdownNode;
    if (node.type === "html") {
      return /^<img\b/i.test(node.value ?? "")
        ? { problem: "a pasted image has to be on a line of its own" }
        : { problem: "raw HTML is not allowed. Use Markdown instead" };
    }
    if (node.type === "imageReference") {
      return { problem: "write images as ![description](link), not as a reference" };
    }
    if (node.type === "image") {
      const ref = classifyImageSrc(node.url ?? "");
      if (!ref) return { problem: `image "${node.url}" is not allowed. ${IMAGE_HELP}` };
      images.push(ref);
    } else if (typeof node.url === "string" && !isAllowedChangelogUrl(node.url)) {
      return {
        problem: `link "${node.url}" is not allowed. Use https://, http://, mailto: or a Hub path such as /glossaries`,
      };
    }
    if (node.children) stack.push(...node.children);
  }
  return { images };
};

const parseLanguageSections = (
  body: string,
  fail: (reason: string) => never
): { text: Record<ChangelogLang, ChangelogText>; images: ImageRef[] } => {
  const sections: Partial<Record<ChangelogLang, { title: string; lines: string[] }>> = {};
  let current: { title: string; lines: string[] } | null = null;
  let inFence = false;

  body.split("\n").forEach((line) => {
    if (FENCE.test(line)) inFence = !inFence;
    const heading = inFence ? null : LANG_HEADING.exec(line);
    if (heading) {
      const lang = heading[1];
      if (!isChangelogLang(lang)) {
        fail(
          `unknown language "${lang}" in "${line.trim()}". Use ${CHANGELOG_LANGS.map((l) => `"# ${l}:"`).join(" or ")}`
        );
      }
      if (sections[lang]) fail(`"# ${lang}:" appears twice`);
      current = { title: heading[2], lines: [] };
      sections[lang] = current;
      return;
    }
    if (current) {
      current.lines.push(line);
    } else if (line.trim()) {
      fail(`text before the first language heading: "${line.trim()}". Start each language with "# en: Title"`);
    }
  });

  const text = {} as Record<ChangelogLang, ChangelogText>;
  const images: ImageRef[] = [];
  CHANGELOG_LANGS.forEach((lang) => {
    const section = sections[lang];
    if (!section) fail(`missing the "# ${lang}: Title" section`);
    const title = section.title.trim();
    const markdown = section.lines.join("\n").trim();
    if (!title) fail(`"# ${lang}:" has no title`);
    if (title.length > MAX_CHANGELOG_TITLE_LENGTH) {
      fail(`the ${lang} title is ${title.length} characters. Keep it under ${MAX_CHANGELOG_TITLE_LENGTH}`);
    }
    if (!markdown) fail(`the ${lang} section has a title but no text`);
    const inspected = inspectMarkdown(markdown);
    if ("problem" in inspected) fail(`${lang} text: ${inspected.problem}`);
    images.push(...inspected.images);
    text[lang] = { title, markdown };
  });
  return { text, images };
};

/**
 * Parses and validates one entry file. Throws ChangelogParseError with a message aimed at whoever
 * wrote the entry, so the failed build points straight at the fix.
 */
export const parseChangelogFile = (fileName: string, source: string): ParsedEntry => {
  // Typed as a never-returning function so each failed check narrows the value after it.
  const fail: (reason: string) => never = (reason) => {
    throw new ChangelogParseError(fileName, reason);
  };
  const attempt = <T>(run: () => T): T => {
    try {
      return run();
    } catch (error) {
      return fail((error as Error).message);
    }
  };

  const nameMatch = CHANGELOG_FILE_PATTERN.exec(fileName);
  if (!nameMatch) fail('file name must look like "YYYY-MM-DD-short-slug.md" (lowercase, digits and dashes)');
  const fileDate = nameMatch[1];

  const split = splitFrontMatter(source);
  if (!split) fail('the file must start with front matter between two "---" lines');

  const fields = attempt(() => parseFrontMatter(split.frontMatter));
  const unknownKeys = Object.keys(fields).filter((key) => !(FRONT_MATTER_KEYS as readonly string[]).includes(key));
  if (unknownKeys.length) {
    fail(
      `unknown front matter ${unknownKeys.map((k) => `"${k}"`).join(", ")}. Allowed: ${FRONT_MATTER_KEYS.join(", ")}`
    );
  }
  const get = (key: FrontMatterKey) => (fields[key] === "" ? undefined : fields[key]);

  const date = get("date");
  if (!date) fail('"date" is required');
  if (!isRealDate(date)) fail(`"date" must be a real date written YYYY-MM-DD, got "${date}"`);
  if (date !== fileDate) fail(`"date" is ${date} but the file name starts with ${fileDate}. Make them match`);

  let image: ImageRef | null = null;
  const imageValue = get("image");
  if (imageValue !== undefined) {
    image = classifyImageSrc(attempt(() => imageSrcFromValue(imageValue)));
    if (!image) fail(`"image" is not an image we can publish: "${imageValue}". ${IMAGE_HELP}`);
  }

  const body = attempt(() => normalizeImgTags(split.body));
  const { text, images } = parseLanguageSections(body, fail);

  return { id: fileName.replace(/\.md$/, ""), date, image, text, bodyImages: images };
};

/** Newest first. Entries from the same day keep a stable order by id. */
export const sortChangelogEntries = <T extends { id: string; date: string }>(entries: readonly T[]): T[] =>
  [...entries].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
