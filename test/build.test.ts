import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ROOT, buildChangelog, checkChangelog } from "../src/build";
import { rewriteImageUrls } from "../src/publish";
import type { ImageRef } from "../src/types";

const SITE = "https://example.github.io/changelog";
const ID = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const ASSET = `https://github.com/user-attachments/assets/${ID}`;

describe("rewriteImageUrls", () => {
  const refs: ImageRef[] = [
    { kind: "repo", src: "../images/a.png", file: "images/a.png" },
    { kind: "attachment", src: ASSET, url: ASSET, assetId: ID },
  ];
  const urlFor = (ref: ImageRef) => (ref.kind === "repo" ? `${SITE}/${ref.file}` : `${SITE}/images/attachments/${ID}.png`);

  it("rewrites plain, bracketed and titled destinations, every time they appear", () => {
    const markdown = [`![a](../images/a.png)`, `![a]( <../images/a.png> "Title")`, `![b](${ASSET})`, `![b](${ASSET})`].join(
      "\n\n"
    );
    expect(rewriteImageUrls(markdown, refs, urlFor)).toBe(
      [
        `![a](${SITE}/images/a.png)`,
        `![a]( ${SITE}/images/a.png "Title")`,
        `![b](${SITE}/images/attachments/${ID}.png)`,
        `![b](${SITE}/images/attachments/${ID}.png)`,
      ].join("\n\n")
    );
  });

  it("leaves a longer path that only starts the same alone", () => {
    expect(rewriteImageUrls("![a](../images/a.png.bak)", refs, urlFor)).toBe("![a](../images/a.png.bak)");
  });
});

describe("buildChangelog", () => {
  let root: string | undefined;
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
    root = undefined;
  });

  const setup = (entries: Record<string, string>) => {
    root = mkdtempSync(path.join(os.tmpdir(), "changelog-"));
    mkdirSync(path.join(root, "entries"));
    mkdirSync(path.join(root, "images"));
    writeFileSync(path.join(root, "images", "lists.png"), "png bytes");
    writeFileSync(path.join(root, "images", "unused.png"), "not published");
    Object.entries(entries).forEach(([name, text]) => writeFileSync(path.join(root!, "entries", name), text));
    return root;
  };

  const pngResponse = () => new Response(new Uint8Array([137, 80, 78, 71]), { headers: { "Content-Type": "image/png" } });

  it("publishes entries newest first with every image on the site", async () => {
    const dir = setup({
      "2026-10-19-lists.md": "---\ndate: 2026-10-19\nimage: images/lists.png\n---\n# en: Lists\n\nText.\n\n# sv: Listor\n\nText.\n",
      "2026-11-03-history.md": [
        "---",
        "date: 2026-11-03",
        `image: <img width="800" alt="Hero" src="${ASSET}" />`,
        "---",
        "# en: History",
        "",
        "See below.",
        "",
        `<img alt="Step" src="${ASSET}">`,
        "",
        "# sv: Historik",
        "",
        "![Lista](../images/lists.png)",
        "",
      ].join("\n"),
    });
    const fetchImpl = vi.fn().mockImplementation(async () => pngResponse());

    const changelog = await buildChangelog({ root: dir, siteUrl: SITE, fetchImpl });

    // The pasted image is downloaded once, though it is used twice.
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(changelog).toEqual({
      entries: [
        {
          id: "2026-11-03-history",
          date: "2026-11-03",
          imageUrl: `${SITE}/images/attachments/${ID}.png`,
          text: {
            en: { title: "History", markdown: `See below.\n\n![Step](${SITE}/images/attachments/${ID}.png)` },
            sv: { title: "Historik", markdown: `![Lista](${SITE}/images/lists.png)` },
          },
        },
        {
          id: "2026-10-19-lists",
          date: "2026-10-19",
          imageUrl: `${SITE}/images/lists.png`,
          text: { en: { title: "Lists", markdown: "Text." }, sv: { title: "Listor", markdown: "Text." } },
        },
      ],
    });

    const out = path.join(dir, "dist");
    expect(JSON.parse(readFileSync(path.join(out, "changelog.json"), "utf8"))).toEqual(changelog);
    expect(existsSync(path.join(out, "images", "lists.png"))).toBe(true);
    expect(existsSync(path.join(out, "images", "attachments", `${ID}.png`))).toBe(true);
    expect(existsSync(path.join(out, "images", "unused.png"))).toBe(false);
    expect(readFileSync(path.join(out, "changelog.json"), "utf8")).not.toContain("github.com/user-attachments");
  });

  it("refuses to build when any entry is invalid or an image is missing, and lists every problem", async () => {
    const dir = setup({
      "2026-10-19-a.md": "---\ndate: 2026-10-19\naudience: public\n---\n# en: A\n\nB\n\n# sv: C\n\nD\n",
      "2026-10-20-b.md": "---\ndate: 2026-10-20\nimage: images/missing.png\n---\n# en: A\n\nB\n\n# sv: C\n\nD\n",
    });
    const error = await buildChangelog({ root: dir, siteUrl: SITE, fetchImpl: vi.fn() }).catch((e) => e);
    expect(error).toBeInstanceOf(AggregateError);
    expect(error.errors).toEqual([
      expect.stringMatching(/^entries\/2026-10-19-a\.md: unknown front matter "audience"/),
      'entries/2026-10-20-b.md: "images/missing.png" does not exist. Upload it to images/ first',
    ]);
    expect(existsSync(path.join(dir, "dist"))).toBe(false);
  });

  it("refuses to build when a pasted image cannot be downloaded", async () => {
    const dir = setup({
      "2026-10-19-a.md": `---\ndate: 2026-10-19\nimage: ${ASSET}\n---\n# en: A\n\nB\n\n# sv: C\n\nD\n`,
    });
    const fetchImpl = vi.fn().mockResolvedValue(new Response("", { status: 404 }));
    const error = await buildChangelog({ root: dir, siteUrl: SITE, fetchImpl }).catch((e) => e);
    expect(error.errors).toEqual([expect.stringMatching(/^entries\/2026-10-19-a\.md: could not download .* \(HTTP 404\)/)]);
  });
});

// Guards the real entries: CI fails here before a broken entry could reach the site.
describe("the entries in this repo", () => {
  it("are all valid and their images exist", async () => {
    const { entries, errors } = await checkChangelog(ROOT);
    expect(errors).toEqual([]);
    expect(entries.length).toBeGreaterThan(0);
  });
});
