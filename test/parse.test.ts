import { describe, expect, it } from "vitest";
import { parseChangelogFile, parseFrontMatter, sortChangelogEntries, splitFrontMatter } from "../src/parse";

const ASSET = "https://github.com/user-attachments/assets/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const PASTED = `<img width="1512" height="982" alt="Screenshot 2026-12-08 at 15.03.12" src="${ASSET}" />`;

type EntrySource = { date?: string; image?: string; extraFrontMatter?: string; body?: string };

const source = ({
  date = "2026-10-19",
  image,
  extraFrontMatter = "",
  body = "# en: English title\n\nEnglish **text**.\n\n# sv: Svensk titel\n\nSvensk text.",
}: EntrySource = {}) =>
  [
    "---",
    `date: ${date}`,
    ...(image !== undefined ? [`image: ${image}`] : []),
    ...(extraFrontMatter ? [extraFrontMatter] : []),
    "---",
    "",
    body,
    "",
  ].join("\n");

describe("front matter", () => {
  it("splits front matter from the body, also with Windows line endings and a BOM", () => {
    expect(splitFrontMatter("﻿---\r\ndate: 2026-10-19\r\n---\r\n\r\n# en: Hi")).toEqual({
      frontMatter: "date: 2026-10-19",
      body: "\n# en: Hi",
    });
  });

  it("only closes the block on a line of its own", () => {
    expect(splitFrontMatter("---\nimage: a---\n---\nBody")).toEqual({ frontMatter: "image: a---", body: "Body" });
    expect(splitFrontMatter("---\n---\nBody")).toEqual({ frontMatter: "", body: "Body" });
  });

  it("returns null without front matter", () => {
    expect(splitFrontMatter("# en: Hi")).toBeNull();
  });

  it("reads key: value lines, strips quotes and skips comments", () => {
    expect(parseFrontMatter("date: 2026-10-19\n# a comment\nimage: 'images/a.png'")).toEqual({
      date: "2026-10-19",
      image: "images/a.png",
    });
  });

  it("keeps a pasted image tag whole, colons and quotes included", () => {
    expect(parseFrontMatter(`image: ${PASTED}`)).toEqual({ image: PASTED });
  });

  it("refuses a key set twice and lines that are not key: value", () => {
    expect(() => parseFrontMatter("date: 2026-10-19\ndate: 2026-10-20")).toThrow(/twice/);
    expect(() => parseFrontMatter("- not a pair")).toThrow(/line 2/);
  });
});

describe("parseChangelogFile", () => {
  it("parses a complete entry in both languages", () => {
    expect(parseChangelogFile("2026-10-19-lists.md", source({ image: "images/lists.png" }))).toEqual({
      id: "2026-10-19-lists",
      date: "2026-10-19",
      image: { kind: "repo", src: "images/lists.png", file: "images/lists.png" },
      text: {
        en: { title: "English title", markdown: "English **text**." },
        sv: { title: "Svensk titel", markdown: "Svensk text." },
      },
      bodyImages: [],
    });
  });

  it("treats an empty image line as no image", () => {
    expect(parseChangelogFile("2026-10-19-a.md", source({ image: "" })).image).toBeNull();
  });

  it.each([
    ["a pasted tag", PASTED],
    ["a Markdown image", `![Screenshot](${ASSET})`],
    ["a plain attachment URL", ASSET],
  ])("reads a front matter image given as %s", (_label, value) => {
    expect(parseChangelogFile("2026-10-19-a.md", source({ image: value })).image).toEqual({
      kind: "attachment",
      src: ASSET,
      url: ASSET,
      assetId: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
    });
  });

  it.each(["../images/a.png", "./images/a.png", "/images/a.png", "images/a.png"])(
    "accepts the repo image path %s",
    (value) => {
      expect(parseChangelogFile("2026-10-19-a.md", source({ image: value })).image).toMatchObject({
        kind: "repo",
        file: "images/a.png",
      });
    }
  );

  it("turns a pasted image in the text into Markdown and lists it", () => {
    const body = `# en: A\n\nText.\n\n${PASTED}\n\n# sv: B\n\nText.\n\n![Skärmbild](../images/b.png)`;
    const parsed = parseChangelogFile("2026-10-19-a.md", source({ body }));
    expect(parsed.text.en.markdown).toBe(`Text.\n\n![Screenshot 2026-12-08 at 15.03.12](${ASSET})`);
    expect(parsed.text.sv.markdown).toBe("Text.\n\n![Skärmbild](../images/b.png)");
    expect(parsed.bodyImages.map((ref) => ref.src)).toEqual([ASSET, "../images/b.png"]);
  });

  it("accepts the languages in any order and keeps sub-headings and code in the text", () => {
    const body = "# sv: Svensk\n\n## Underrubrik\n\nText.\n\n# en: English\n\n```\n# en: not a heading\n<img src='x'>\n```";
    const parsed = parseChangelogFile("2026-10-19-a.md", source({ body }));
    expect(parsed.text.sv).toEqual({ title: "Svensk", markdown: "## Underrubrik\n\nText." });
    expect(parsed.text.en.markdown).toBe("```\n# en: not a heading\n<img src='x'>\n```");
  });

  it.each([
    ["a file name without a date", "lists.md", source(), /file name/],
    ["a file name with capitals", "2026-10-19-Lists.md", source(), /file name/],
    ["no front matter", "2026-10-19-a.md", "# en: Hi\n\nText", /front matter/],
    ["a date that does not exist", "2026-02-30-a.md", source({ date: "2026-02-30" }), /real date/],
    ["a date that differs from the file name", "2026-10-20-a.md", source(), /file name starts with 2026-10-20/],
    ["audience, which this repo does not use", "2026-10-19-a.md", source({ extraFrontMatter: "audience: public" }), /unknown front matter "audience"/],
    ["a feature flag", "2026-10-19-a.md", source({ extraFrontMatter: "feature: x" }), /unknown front matter "feature"/],
    ["an image from another site", "2026-10-19-a.md", source({ image: "https://example.com/a.png" }), /"image" is not an image we can publish/],
    ["an image outside images/", "2026-10-19-a.md", source({ image: "assets/a.png" }), /"image" is not an image/],
    ["an SVG", "2026-10-19-a.md", source({ image: "images/a.svg" }), /"image" is not an image/],
    ["an image tag with an event handler", "2026-10-19-a.md", source({ image: `<img src="${ASSET}" onerror="x()">` }), /"onerror", which is not allowed/],
    ["a missing language", "2026-10-19-a.md", source({ body: "# en: Title\n\nText" }), /missing the "# sv: Title"/],
    ["a language twice", "2026-10-19-a.md", source({ body: "# en: A\n\nB\n\n# en: C\n\nD" }), /appears twice/],
    ["an unknown language", "2026-10-19-a.md", source({ body: "# de: Titel\n\nText" }), /unknown language "de"/],
    ["text before the first heading", "2026-10-19-a.md", source({ body: "Intro\n\n# en: A\n\nB" }), /before the first/],
    ["a title without text", "2026-10-19-a.md", source({ body: "# en: A\n\n# sv: B\n\nC" }), /en section has a title but no text/],
    ["a heading without a title", "2026-10-19-a.md", source({ body: "# en:\n\nA\n\n# sv: B\n\nC" }), /has no title/],
    ["raw HTML", "2026-10-19-a.md", source({ body: "# en: A\n\n<b>B</b>\n\n# sv: B\n\nC" }), /raw HTML/],
    ["a pasted image inside a sentence", "2026-10-19-a.md", source({ body: `# en: A\n\nSee ${PASTED} here\n\n# sv: B\n\nC` }), /on a line of its own/],
    ["a pasted image with a style", "2026-10-19-a.md", source({ body: `# en: A\n\n<img style="x" src="${ASSET}">\n\n# sv: B\n\nC` }), /"style", which is not allowed/],
    ["an image from another site in the text", "2026-10-19-a.md", source({ body: "# en: A\n\n![x](https://example.com/a.png)\n\n# sv: B\n\nC" }), /image "https:\/\/example.com\/a.png" is not allowed/],
    ["a reference-style image", "2026-10-19-a.md", source({ body: "# en: A\n\n![x][pic]\n\n[pic]: https://example.com/a.png\n\n# sv: B\n\nC" }), /not as a reference/],
    ["a javascript: link", "2026-10-19-a.md", source({ body: "# en: A\n\n[x](javascript:alert(1))\n\n# sv: B\n\nC" }), /link "javascript:alert\(1\)" is not allowed/],
  ])("refuses %s", (_label, fileName, fileSource, message) => {
    expect(() => parseChangelogFile(fileName, fileSource)).toThrow(message);
  });

  it("names the file in the error", () => {
    expect(() => parseChangelogFile("2026-10-19-a.md", source({ date: "x" }))).toThrow(/^entries\/2026-10-19-a\.md: /);
  });
});

describe("sortChangelogEntries", () => {
  it("puts the newest first and keeps same-day entries in a stable order", () => {
    const sorted = sortChangelogEntries([
      { id: "2026-09-04-a", date: "2026-09-04" },
      { id: "2026-11-03-a", date: "2026-11-03" },
      { id: "2026-11-03-b", date: "2026-11-03" },
      { id: "2026-10-19-a", date: "2026-10-19" },
    ]);
    expect(sorted.map((e) => e.id)).toEqual(["2026-11-03-b", "2026-11-03-a", "2026-10-19-a", "2026-09-04-a"]);
  });
});
