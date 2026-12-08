import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { downloadAttachment } from "./images";
import { parseChangelogFile, sortChangelogEntries } from "./parse";
import { toPublishedEntry } from "./publish";
import type { ImageRef, ParsedEntry, PublishedChangelog } from "./types";

/**
 * Builds the site GitHub Pages serves:
 *   dist/changelog.json                 every entry, both languages, newest first
 *   dist/images/<name>                  files from images/
 *   dist/images/attachments/<id>.<ext>  images pasted into GitHub's editor, downloaded from GitHub
 *
 * `npm run build` does all of it. `npm run check` only validates (no downloads, no output).
 * Any problem stops the build, so the site keeps the last good version.
 */

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_SITE_URL = "https://contentorab.github.io/changelog";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export const readEntries = async (entriesDir: string): Promise<{ entries: ParsedEntry[]; errors: string[] }> => {
  const names = (await readdir(entriesDir)).filter((name) => name.endsWith(".md")).sort();
  const entries: ParsedEntry[] = [];
  const errors: string[] = [];
  await Promise.all(
    names.map(async (name) => {
      try {
        entries.push(parseChangelogFile(name, await readFile(path.join(entriesDir, name), "utf8")));
      } catch (error) {
        errors.push((error as Error).message);
      }
    })
  );
  return { entries: sortChangelogEntries(entries), errors: errors.sort() };
};

const allImages = (entry: ParsedEntry) => [...(entry.image ? [entry.image] : []), ...entry.bodyImages];

/** Images in images/ that an entry uses but that do not exist. */
export const findMissingRepoImages = (entries: readonly ParsedEntry[], root: string) =>
  entries.flatMap((entry) =>
    allImages(entry)
      .filter((ref): ref is Extract<ImageRef, { kind: "repo" }> => ref.kind === "repo")
      .filter((ref) => !existsSync(path.join(root, ref.file)))
      .map((ref) => `entries/${entry.id}.md: "${ref.src}" does not exist. Upload it to images/ first`)
  );

export type BuildOptions = {
  root?: string;
  outDir?: string;
  siteUrl?: string;
  fetchImpl?: Fetch;
};

export const buildChangelog = async ({
  root = ROOT,
  outDir = path.join(root, "dist"),
  siteUrl = DEFAULT_SITE_URL,
  fetchImpl = fetch,
}: BuildOptions = {}): Promise<PublishedChangelog> => {
  const { entries, errors } = await readEntries(path.join(root, "entries"));
  errors.push(...findMissingRepoImages(entries, root));
  if (errors.length) throw new AggregateError(errors, `${errors.length} problem(s) in entries/`);

  await rm(outDir, { recursive: true, force: true });
  const attachmentsDir = path.join(outDir, "images", "attachments");
  await mkdir(attachmentsDir, { recursive: true });

  // Files from images/ that entries use. Unused files are not published.
  const repoFiles = new Set(entries.flatMap(allImages).flatMap((ref) => (ref.kind === "repo" ? [ref.file] : [])));
  await Promise.all([...repoFiles].map((file) => copyFile(path.join(root, file), path.join(outDir, file))));

  // Each pasted image once, even when both languages use it.
  const attachments = new Map<string, Extract<ImageRef, { kind: "attachment" }>>();
  const usedBy = new Map<string, string>();
  entries.forEach((entry) =>
    allImages(entry).forEach((ref) => {
      if (ref.kind !== "attachment" || attachments.has(ref.assetId)) return;
      attachments.set(ref.assetId, ref);
      usedBy.set(ref.assetId, entry.id);
    })
  );
  const downloaded = new Map<string, string>();
  const downloadErrors: string[] = [];
  await Promise.all(
    [...attachments.values()].map(async (ref) => {
      try {
        downloaded.set(ref.assetId, await downloadAttachment(ref, attachmentsDir, fetchImpl));
      } catch (error) {
        downloadErrors.push(`entries/${usedBy.get(ref.assetId)}.md: ${(error as Error).message}`);
      }
    })
  );
  if (downloadErrors.length) {
    throw new AggregateError(downloadErrors.sort(), `${downloadErrors.length} image(s) could not be downloaded`);
  }

  const urlFor = (ref: ImageRef) =>
    ref.kind === "repo" ? `${siteUrl}/${ref.file}` : `${siteUrl}/images/attachments/${downloaded.get(ref.assetId)}`;
  const changelog: PublishedChangelog = { entries: entries.map((entry) => toPublishedEntry(entry, urlFor, siteUrl)) };
  await writeFile(path.join(outDir, "changelog.json"), `${JSON.stringify(changelog, null, 2)}\n`);
  return changelog;
};

/** `--check`: validate entries and images/ only. */
export const checkChangelog = async (root = ROOT) => {
  const { entries, errors } = await readEntries(path.join(root, "entries"));
  errors.push(...findMissingRepoImages(entries, root));
  return { entries, errors };
};

const printErrors = (title: string, errors: readonly string[]) => {
  console.error(`\n${title}\n`);
  errors.forEach((message) => console.error(`  ✗ ${message}`));
  console.error("\nNothing was published. Fix the entry and commit again.\n");
};

const main = async () => {
  if (process.argv.includes("--check")) {
    const { entries, errors } = await checkChangelog();
    if (errors.length) {
      printErrors(`${errors.length} problem(s) in entries/:`, errors);
      process.exitCode = 1;
      return;
    }
    console.log(`All ${entries.length} entries are valid.`);
    return;
  }

  try {
    const siteUrl = (process.env.CHANGELOG_SITE_URL || DEFAULT_SITE_URL).replace(/\/+$/, "");
    const { entries } = await buildChangelog({ siteUrl });
    console.log(`Built dist/changelog.json with ${entries.length} entries for ${siteUrl}`);
  } catch (error) {
    if (error instanceof AggregateError) printErrors(`${error.message}:`, error.errors.map(String));
    else console.error(error);
    process.exitCode = 1;
  }
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main();
}
