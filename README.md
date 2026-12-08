# Contentor Hub changelog

> **Everything in this repository is public**, including its history and every pull request. Only add an entry once the change is live in production, and never write anything here that clients or competitors shouldn't read.

Each file in [`entries/`](entries) is one entry in the Hub's running changelog. A commit to `main` publishes it. There's no review step, so whoever commits is the editor. Entries show up in two places:

- the **What's new** drawer in the Hub (the gift icon in the header), for everyone signed in;
- contentor.com, which reads the Hub's public feed.

## Publish from GitHub, step by step

1. Open the [`entries/`](entries) folder and choose **Add file → Create new file**.
2. Name the file `YYYY-MM-DD-short-slug.md`, for example `2026-12-08-faster-uploads.md`. The date is the day the change reached production. The slug is lowercase letters, digits and dashes.
3. Copy everything from [`TEMPLATE.md`](TEMPLATE.md), paste it in, set the same date in the front matter, and write the entry in English and Swedish.
4. To add an image, paste or drag it into the editor (see [Images](#images)).
5. Choose **Commit changes…**, keep **Commit directly to the `main` branch**, and commit.
6. Open the **Actions** tab. A green check means the entry is live: in the Hub within about 2–3 minutes, and on contentor.com once its cache refreshes. A red cross means **nothing was published**; open the run to see why, fix the file and commit again. GitHub also emails you when a run fails.

To change an entry, open it, click the pencil, edit and commit. Contentor admins can also click **Edit in GitHub** next to an entry in the Hub's drawer, which opens that file in the editor. To remove one, open it and choose **Delete file**. Don't rename a published entry: the file name is its ID, and a new name brings back the "unread" dot for everyone.

## Format

```md
---
date: 2026-10-19
image: images/2026-10-19-lists.png
---

# en: Title in English

Body in English. Plain Markdown: paragraphs, **bold**, lists, [links](https://contentor.com).

# sv: Titel på svenska

Brödtext på svenska.
```

### Front matter

| Field   | Required | Values                                                                                                                                       |
| ------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `date`  | yes      | `YYYY-MM-DD`, the day the change reached production. Must match the date in the file name. Entries are listed newest first.                   |
| `image` | no       | One image shown above the text, in both languages. Paste it right after `image: `, or write a path such as `images/my-image.png`. Leave it empty for none. |

### Body

- One section per language, each starting with a level-1 heading: `# en: Title` and `# sv: Titel`. Both are required, in any order, and nothing may come before the first one.
- Everything under a heading, up to the next language heading, belongs to that language. Use `##` or lower for headings inside the text.
- Links must be `https://`, `http://`, `mailto:` or a Hub path such as `/glossaries`. On the website, Hub paths become links to the Hub.
- Raw HTML is refused, except a pasted image on a line of its own.

## Images

- **Paste or drag** an image into GitHub's editor. GitHub uploads it and writes a line like `<img width="1024" alt="…" src="https://github.com/user-attachments/assets/…" />`. Leave that line as it is, on its own line. The build downloads the image and publishes it with the changelog, so readers never load anything from GitHub.
- **Or upload** it to [`images/`](images) (**Add file → Upload files**) and write `![What the image shows](../images/name.png)` in the text, or `image: images/name.png` in the front matter.
- An image inside the text only shows in that language. To show one image in both languages, use `image:` in the front matter.
- PNG, JPEG, GIF or WebP, up to 5 MB. SVG isn't supported.
- Write a short description in `alt` (or between the brackets) for people who use screen readers.

## Writing for clients

Entries are read by people who use the Hub, not by developers, and the same text appears on contentor.com.

- Lead with what the reader can do now, not with what we built. Write "You can now keep brand names untranslated", not "Added DNT list support".
- Use the names people see in the Hub: menu items, page titles and button labels, in **bold**.
- Keep it short: a sentence or two, then a few bullets if needed.
- No PR numbers, ticket IDs, code names or internal tool names.
- Swedish: use the Hub's own Swedish terms (Ordlistor, Termer som aldrig översätts, Promptlabbet) rather than a literal translation of the English.

## What doesn't need an entry

Bug fixes nobody would notice, refactors, dependency bumps and other changes with no visible effect.

## How publishing works

On every push to `main`, [the Publish workflow](.github/workflows/publish.yml) runs `npm test` and `npm run build`. It deploys `dist/` to GitHub Pages only if both pass, so a broken entry never replaces the live changelog. Pull requests run the same checks without deploying.

The build writes `https://contentorab.github.io/changelog/changelog.json`:

```json
{
  "entries": [
    {
      "id": "2026-11-03-glossary-change-history",
      "date": "2026-11-03",
      "imageUrl": "https://contentorab.github.io/changelog/images/attachments/0a1b….png",
      "text": {
        "en": { "title": "See who changed what in your glossaries", "markdown": "…" },
        "sv": { "title": "Se vem som ändrade vad i dina ordlistor", "markdown": "…" }
      }
    }
  ]
}
```

- Entries are sorted newest first. `id` is the file name without `.md`.
- Every image URL, in `imageUrl` and inside `markdown`, points at this GitHub Pages site. `imageUrl` is `null` when there's no image.
- `markdown` contains no raw HTML.

The Hub fetches this file every minute and keeps the last good copy if GitHub is unavailable.

**For contentor.com:** read the Hub's endpoint rather than this file. `GET https://<hub host>/api/changelog?lang=en|sv&limit=1-100` returns `{ lang, entries: [{ id, date, title, markdown, html, imageUrl }] }`. Its `html` is rendered with absolute Hub links and is safe to print after `wp_kses_post`. The endpoint sends an ETag and is cached for 60 seconds. `/api/changelog/rss?lang=…` serves the same entries as RSS.

### Locally

```bash
npm ci
npm run check   # validate entries without downloading anything
npm test
npm run build   # writes dist/
```
