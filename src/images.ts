import { writeFile } from "node:fs/promises";
import path from "node:path";
import type { ImageRef } from "./types";

/**
 * Images come in two ways:
 * - Pasted or dragged into GitHub's editor. GitHub uploads the file and writes an HTML tag such as
 *   `<img width="1024" alt="Screenshot" src="https://github.com/user-attachments/assets/…" />`.
 *   The build accepts that one tag, turns it into Markdown, downloads the file and publishes it with the feed.
 * - Uploaded to images/ and written as Markdown, `![description](../images/name.png)`.
 * No other image source is allowed, so everything the Hub shows is served from our own GitHub Pages site.
 */

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** `images/name.png`, also written `../images/…` (relative to entries/, so GitHub's preview works), `./images/…` or `/images/…`. */
const REPO_IMAGE = /^(?:\.\.\/|\.\/|\/)?(images\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:png|jpe?g|gif|webp))$/;
const ATTACHMENT = /^https:\/\/github\.com\/user-attachments\/assets\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/** Content types the Hub can show, and the file extension each is published with. SVG is left out on purpose. */
const IMAGE_TYPES: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};

export const IMAGE_HELP =
  "Paste the image into GitHub's editor, or upload it to images/ and write ![description](../images/name.png)";

export const classifyImageSrc = (src: string): ImageRef | null => {
  const repo = REPO_IMAGE.exec(src);
  if (repo) return { kind: "repo", src, file: repo[1] };
  const attachment = ATTACHMENT.exec(src);
  if (attachment) return { kind: "attachment", src, url: src, assetId: attachment[1] };
  return null;
};

const ALLOWED_IMG_ATTRIBUTES = ["src", "alt", "width", "height"];
// One ` name="value"` or ` name='value'` at a time, starting exactly where the previous one ended.
const IMG_ATTRIBUTE = /\s+([A-Za-z][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
// The whole line is one tag. Lazy, so a `>` inside a quoted value does not end it early.
const IMG_TAG = /^<img\b(.*?)\s*\/?>$/is;

const decodeEntities = (value: string) =>
  value
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

export const isImgTag = (value: string) => /^<img\b/i.test(value.trim());

/** Reads a pasted `<img>` tag. Throws on anything but quoted src, alt, width and height. */
export const parseImgTag = (tag: string): { src: string; alt: string } => {
  const match = IMG_TAG.exec(tag.trim());
  if (!match) throw new Error(`could not read the image tag "${tag.trim()}". ${IMAGE_HELP}`);

  const attributes = match[1];
  const values: Record<string, string> = {};
  let position = 0;
  while (position < attributes.length) {
    IMG_ATTRIBUTE.lastIndex = position;
    const attribute = IMG_ATTRIBUTE.exec(attributes);
    if (!attribute) throw new Error(`could not read the image tag "${tag.trim()}". ${IMAGE_HELP}`);
    const name = attribute[1].toLowerCase();
    if (!ALLOWED_IMG_ATTRIBUTES.includes(name)) {
      throw new Error(`the image tag has "${attribute[1]}", which is not allowed. Only src, alt, width and height are`);
    }
    if (name in values) throw new Error(`the image tag sets "${name}" twice`);
    values[name] = decodeEntities(attribute[2] ?? attribute[3]);
    position = IMG_ATTRIBUTE.lastIndex;
  }
  if (!values.src) throw new Error(`the image tag has no src. ${IMAGE_HELP}`);
  return { src: values.src, alt: values.alt ?? "" };
};

const escapeAlt = (alt: string) => alt.replace(/[\\[\]]/g, (char) => `\\${char}`).replace(/\s+/g, " ").trim();
const markdownDestination = (src: string) => (/[\s()<>]/.test(src) ? `<${src.replace(/[<>]/g, "")}>` : src);

export const toMarkdownImage = ({ src, alt }: { src: string; alt: string }) =>
  `![${escapeAlt(alt)}](${markdownDestination(src)})`;

const FENCE = /^[ \t]{0,3}(?:```|~~~)/;

/**
 * Turns each `<img>` tag that stands on a line of its own into a Markdown image, as GitHub's editor
 * pastes it. Code blocks are left alone. A tag inside a sentence stays HTML, which validation then refuses.
 */
export const normalizeImgTags = (markdown: string) => {
  let inFence = false;
  return markdown
    .split("\n")
    .map((line) => {
      if (FENCE.test(line)) inFence = !inFence;
      if (inFence || !isImgTag(line) || !line.trim().endsWith(">")) return line;
      const indent = /^[ \t]*/.exec(line)?.[0] ?? "";
      return indent + toMarkdownImage(parseImgTag(line));
    })
    .join("\n");
};

/**
 * Reads the `image:` front matter value: a pasted `<img>` tag, a Markdown image, or a plain path or URL.
 * Returns the source as written.
 */
export const imageSrcFromValue = (value: string) => {
  if (isImgTag(value)) return parseImgTag(value).src;
  const markdown = /^!\[[^\]]*\]\(\s*<?([^\s<>()]+)>?(?:\s+"[^"]*")?\s*\)$/.exec(value);
  return markdown ? markdown[1] : value;
};

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Downloads one pasted image into `outDir` as `<asset id>.<ext>` and returns that file name.
 * Throws with a reason the writer can act on.
 */
export const downloadAttachment = async (
  ref: Extract<ImageRef, { kind: "attachment" }>,
  outDir: string,
  fetchImpl: Fetch = fetch
): Promise<string> => {
  let response: Response;
  try {
    response = await fetchImpl(ref.url, {
      redirect: "follow",
      headers: { "User-Agent": "contentor-changelog-build" },
      signal: AbortSignal.timeout(30 * 1000),
    });
  } catch (error) {
    throw new Error(`could not download ${ref.url}: ${(error as Error).message}`);
  }
  if (!response.ok) {
    throw new Error(
      `could not download ${ref.url} (HTTP ${response.status}). Images pasted in another repository, or deleted, can't be published. Paste the image file again here`
    );
  }

  const type = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const ext = IMAGE_TYPES[type];
  if (!ext) throw new Error(`${ref.url} is not a PNG, JPEG, GIF or WebP image (got "${type || "no content type"}")`);

  const tooBig = `${ref.url} is larger than ${MAX_IMAGE_BYTES / 1024 / 1024} MB. Use a smaller image`;
  if (Number(response.headers.get("content-length")) > MAX_IMAGE_BYTES) throw new Error(tooBig);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > MAX_IMAGE_BYTES) throw new Error(tooBig);

  const fileName = `${ref.assetId}.${ext}`;
  await writeFile(path.join(outDir, fileName), bytes);
  return fileName;
};
