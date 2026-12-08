import { fromMarkdown } from "mdast-util-from-markdown";
import { CHANGELOG_LANGS, type ImageRef, type ParsedEntry, type PublishedEntry } from "./types";

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Points every image in `markdown` at its published URL. Matches `](src` with or without angle
 * brackets, followed by `)`, `>` or a space (before a title), so a longer path that merely starts with
 * `src` is left alone.
 */
export const rewriteImageUrls = (markdown: string, images: readonly ImageRef[], urlFor: (ref: ImageRef) => string) => {
  const done = new Set<string>();
  return images.reduce((text, ref) => {
    if (done.has(ref.src)) return text;
    done.add(ref.src);
    const pattern = new RegExp(`\\]\\(([ \\t]*)<?${escapeRegExp(ref.src)}>?(?=[\\s)])`, "g");
    return text.replace(pattern, (_match, space: string) => `](${space}${urlFor(ref)}`);
  }, markdown);
};

type MarkdownNode = { type: string; url?: string; children?: MarkdownNode[] };

/** The first image that does not point at the published site, or null. */
export const findUnpublishedImage = (markdown: string, siteUrl: string): string | null => {
  const stack: MarkdownNode[] = [fromMarkdown(markdown) as MarkdownNode];
  while (stack.length) {
    const node = stack.pop() as MarkdownNode;
    if (node.type === "image" && !(node.url ?? "").startsWith(`${siteUrl}/images/`)) return node.url ?? "";
    if (node.children) stack.push(...node.children);
  }
  return null;
};

/**
 * Builds the published form of one entry. `urlFor` returns the public URL of an image. Afterwards it
 * checks that every image points at `siteUrl`, so a rewrite that missed one fails the build instead of
 * publishing a link to GitHub or a relative path.
 */
export const toPublishedEntry = (
  entry: ParsedEntry,
  urlFor: (ref: ImageRef) => string,
  siteUrl: string
): PublishedEntry => {
  const text = {} as PublishedEntry["text"];
  CHANGELOG_LANGS.forEach((lang) => {
    const { title, markdown } = entry.text[lang];
    const rewritten = rewriteImageUrls(markdown, entry.bodyImages, urlFor);
    const missed = findUnpublishedImage(rewritten, siteUrl);
    if (missed) throw new Error(`entries/${entry.id}.md: could not publish the image "${missed}" in the ${lang} text`);
    text[lang] = { title, markdown: rewritten };
  });
  return { id: entry.id, date: entry.date, imageUrl: entry.image ? urlFor(entry.image) : null, text };
};
