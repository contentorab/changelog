export const CHANGELOG_LANGS = ["en", "sv"] as const;
export type ChangelogLang = (typeof CHANGELOG_LANGS)[number];

export const isChangelogLang = (value: unknown): value is ChangelogLang =>
  typeof value === "string" && (CHANGELOG_LANGS as readonly string[]).includes(value);

export type ChangelogText = {
  title: string;
  /** Markdown body, without the language heading. */
  markdown: string;
};

/**
 * An image as written in an entry. `src` is the exact text the writer used, so the build can swap it for
 * the published URL.
 * - `repo`: a file in images/, e.g. `images/glossary.png`.
 * - `attachment`: an image pasted into GitHub's editor, stored by GitHub at `url`.
 */
export type ImageRef =
  | { kind: "repo"; src: string; file: string }
  | { kind: "attachment"; src: string; url: string; assetId: string };

/** One parsed and validated file from entries/. */
export type ParsedEntry = {
  /** File name without `.md`, e.g. `2026-10-19-do-not-translate-lists`. Stable: the Hub uses it as the "seen" key. */
  id: string;
  /** `YYYY-MM-DD`. */
  date: string;
  /** The `image:` shown above the text in both languages, or null. */
  image: ImageRef | null;
  text: Record<ChangelogLang, ChangelogText>;
  /** Images inside the text, in either language. */
  bodyImages: ImageRef[];
};

/** One entry of the published changelog.json. The Hub reads exactly this shape. */
export type PublishedEntry = {
  id: string;
  date: string;
  /** Absolute URL on GitHub Pages, or null. */
  imageUrl: string | null;
  text: Record<ChangelogLang, ChangelogText>;
};

export type PublishedChangelog = {
  entries: PublishedEntry[];
};
