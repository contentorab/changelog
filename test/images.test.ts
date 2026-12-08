import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MAX_IMAGE_BYTES,
  classifyImageSrc,
  downloadAttachment,
  imageSrcFromValue,
  normalizeImgTags,
  parseImgTag,
} from "../src/images";

const ID = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const ASSET = `https://github.com/user-attachments/assets/${ID}`;

describe("parseImgTag", () => {
  it("reads the tag exactly as GitHub's editor pastes it", () => {
    expect(
      parseImgTag(`<img width="1512" height="982" alt="Screenshot 2026-12-08 at 15.03.12" src="${ASSET}" />`)
    ).toEqual({ src: ASSET, alt: "Screenshot 2026-12-08 at 15.03.12" });
  });

  it.each([
    [`<img src='${ASSET}'>`, ""],
    [`<IMG SRC="${ASSET}" ALT="x">`, "x"],
    [`<img alt="a > b &amp; c" src="${ASSET}"/>`, "a > b & c"],
    [`  <img src="${ASSET}">  `, ""],
  ])("accepts %s", (tag, alt) => {
    expect(parseImgTag(tag)).toEqual({ src: ASSET, alt });
  });

  it.each([
    [`<img src="${ASSET}" onerror="alert(1)">`, /"onerror", which is not allowed/],
    [`<img src="${ASSET}" style="width:1px">`, /"style", which is not allowed/],
    [`<img src=${ASSET}>`, /could not read the image tag/],
    [`<img src="${ASSET}" src="${ASSET}">`, /"src" twice/],
    [`<img alt="x">`, /no src/],
    [`<div>`, /could not read the image tag/],
  ])("refuses %s", (tag, message) => {
    expect(() => parseImgTag(tag)).toThrow(message);
  });
});

describe("normalizeImgTags", () => {
  it("turns a tag on its own line into Markdown and escapes the description", () => {
    expect(normalizeImgTags(`Text\n\n<img alt="Step [1]" src="${ASSET}">\n\nMore`)).toBe(
      `Text\n\n![Step \\[1\\]](${ASSET})\n\nMore`
    );
  });

  it("leaves code blocks and tags inside a sentence alone", () => {
    const markdown = "```\n<img src=\"a\">\n```\n\nSee <img src=\"b\"> here";
    expect(normalizeImgTags(markdown)).toBe(markdown);
  });
});

describe("classifyImageSrc", () => {
  it.each([
    ["images/a.png", { kind: "repo", file: "images/a.png" }],
    ["../images/a-b_c.2.jpeg", { kind: "repo", file: "images/a-b_c.2.jpeg" }],
    [ASSET, { kind: "attachment", assetId: ID, url: ASSET }],
  ])("accepts %s", (src, expected) => {
    expect(classifyImageSrc(src)).toMatchObject({ src, ...expected });
  });

  it.each([
    "images/a.svg",
    "images/a.PNG",
    "images/sub/a.png",
    "../../images/a.png",
    "https://example.com/a.png",
    `${ASSET}/extra`,
    "https://github.com/user-attachments/files/123/report.pdf",
  ])("refuses %s", (src) => {
    expect(classifyImageSrc(src)).toBeNull();
  });
});

describe("imageSrcFromValue", () => {
  it.each([
    [`<img src="${ASSET}" />`, ASSET],
    [`![A](${ASSET})`, ASSET],
    [`![A](<../images/a.png> "Title")`, "../images/a.png"],
    ["images/a.png", "images/a.png"],
  ])("reads %s", (value, expected) => {
    expect(imageSrcFromValue(value)).toBe(expected);
  });
});

describe("downloadAttachment", () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  const ref = { kind: "attachment", src: ASSET, url: ASSET, assetId: ID } as const;
  const response = (body: BodyInit, type: string, status = 200) =>
    new Response(body, { status, headers: { "Content-Type": type } });

  it("saves the image under its asset id with the right extension", async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), "changelog-"));
    const fetchImpl = vi.fn().mockResolvedValue(response(new Uint8Array([1, 2, 3]), "image/jpeg"));
    expect(await downloadAttachment(ref, dir, fetchImpl)).toBe(`${ID}.jpg`);
    expect([...readFileSync(path.join(dir, `${ID}.jpg`))]).toEqual([1, 2, 3]);
    expect(fetchImpl).toHaveBeenCalledWith(ASSET, expect.objectContaining({ redirect: "follow" }));
  });

  it.each([
    ["a missing image", () => response("", "text/html", 404), /HTTP 404\). Images pasted in another repository/],
    ["a page instead of an image", () => response("<html>", "text/html; charset=utf-8"), /not a PNG, JPEG, GIF or WebP/],
    ["an SVG", () => response("<svg/>", "image/svg+xml"), /not a PNG/],
    ["a file that is too large", () => response(new Uint8Array(MAX_IMAGE_BYTES + 1), "image/png"), /larger than 5 MB/],
  ])("refuses %s", async (_label, reply, message) => {
    dir = mkdtempSync(path.join(os.tmpdir(), "changelog-"));
    await expect(downloadAttachment(ref, dir, vi.fn().mockImplementation(async () => reply()))).rejects.toThrow(message);
  });

  it("explains a network error", async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), "changelog-"));
    await expect(downloadAttachment(ref, dir, vi.fn().mockRejectedValue(new Error("offline")))).rejects.toThrow(
      `could not download ${ASSET}: offline`
    );
  });
});
