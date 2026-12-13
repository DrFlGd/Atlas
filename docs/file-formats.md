# Atlas file formats, version 1.0

This page is the reference for every file format Atlas and Atlas Importer write and read as data: what each holds, how it is versioned, how a reader treats what it does not know, and how a format is extended without breaking the apps already out there. Every name in the examples is made up.

Two pages go deeper and stay the reference for their format: `docs/pack-file-format.md` (the `.atlaspack` file, which other apps such as Game Repo read) and `packages/importer-api/site-rules/atlas-site-rules.md` (the site rules file, with its JSON Schema beside it). The JSON Schemas of the pack folder's files are in `docs/schemas/`, made from the code by a test (`packages/schema/src/formatSchemas.test.ts`), so they never drift from what the apps write.

## The formats

| Format                                                  | Where                                           | `format` / version                 | Written by                           | Shared with others                   |
| ------------------------------------------------------- | ----------------------------------------------- | ---------------------------------- | ------------------------------------ | ------------------------------------ |
| Pack file                                               | `<name>.atlaspack`                              | `atlas-pack-file` 14               | Atlas (Export), Importer, other apps | Yes: other devices, Game Repo        |
| Pack folder                                             | the maps folder, one folder per game            | `schemaVersion` 2                  | Importer, Atlas, Map Maker, tools    | Through a pack file                  |
| Media entries                                           | `media.json` and `media/` in a pack             | inside the pack folder             | Importer or a tool (none yet)        | Through a pack file                  |
| Videos                                                  | `videos.json` and `videos/` in a pack           | inside the pack folder             | Importer                             | Through a pack file                  |
| Wiki's own look                                         | `look.json` and `look/` in a pack               | `version` 1                        | Importer                             | Through a pack file, when ticked     |
| Original pages                                          | `look/originals.json` and `look/o-<id>.json`    | `version` 1                        | Importer                             | Through a pack file, when ticked     |
| Offline copy of a site                                  | `import/offline/index.json` in a pack folder    | `atlas-offline` 1                  | Importer                             | Never                                |
| Page data and style sheets                              | `import/index.json`, `import/styles/index.json` | `atlas-import` 1, `atlas-styles` 1 | Importer                             | Never                                |
| Site rules file                                         | `<site>.atlas-site.json` in the Sites folder    | `atlas-site-rules` 1.0             | The person, an agent, the Importer   | Yes: shipped with the Importer       |
| Guide links                                             | `<game>.guide-links.json` beside the game       | `atlas-guide-links` 3              | Atlas                                | In a pack file (`mine/`), when asked |
| Own lists, locations, pages, notes, routes, game groups | beside the game in the maps folder              | `atlas-own-*` (see below)          | Atlas                                | In a pack file (`mine/`), when asked |
| Progress export                                         | any `.json` file the person saves               | `atlas-progress` 1                 | Atlas                                | Yes: other devices                   |
| Shared settings                                         | `settings.json` in the shared Atlas folder      | `atlas-settings` 1                 | Every Atlas app; read by Game Repo   | Read by other apps on the computer   |

The person's progress (found marks, ticks, profiles) lives in the app's own storage and leaves it only as a progress export.

## Rules every format follows from 1.0

These rules hold from Atlas 1.0 on. Formats older than 1.0 keep reading as they did: nothing written before 1.0 stops opening.

1. **A file says what it is.** Every file has a `format` (or, for the pack folder, `schemaVersion` in the manifest) and an integer `version`. A reader refuses a file whose `format` is not its own.
2. **The version is the major version.** `version` changes only for a change an older reader could not read right: a field whose meaning changes, a field that becomes required, an entry or a part a reader must not pass over. A reader refuses a file of a newer `version` with one sentence that names the app and version that made it, when the file says, and that a newer version of the app reads it. It never half reads such a file.
3. **Additions are minor.** A new optional field, a new optional file or part, a new value of an open list (a type of media, a kind of source) keeps `version`. Where a format counts its additions, it raises its `minor` (the pack file's description, the site rules file); elsewhere the addition simply appears.
4. **Readers are tolerant, writers are strict.** A reader ignores a field it does not know, takes a value it does not know of an optional field as absent, and leaves out an entry of a list it cannot read (a video of a newer form, a media entry of an unknown type, a progress row of a later state) while reading the rest. A writer writes only fields the format names, each in its bounds, and tools check what they write against the strict schemas (`validatePackFolder` for a pack folder, `checkSiteRules` for a rules file, the JSON Schemas in `docs/schemas/`).
5. **The one exception: site rules files are strict for readers too.** A rules file sets limits (which pages, how fast, which licence). A limit an app does not know must never be skipped, so an unknown field refuses the whole file. Such a file says the minor version it needs (`"minor": 2`), and an older Importer refuses it with one sentence that a newer one reads it.
6. **Writing again keeps what a reader does not know.** An app that changes a file another app (or a newer version) also writes keeps the fields it does not know: the shared settings file keeps every unknown field; the site rules editor changes only the text of the field it sets; the shell changes a pack's JSON files as JSON values, never through a narrower type. An app that reads a person's own file of a newer version (own lists, locations, pages, notes, guide links, game groups) shows it and does not write over it.
7. **Write the lowest version that holds the content.** A pack file without audio stays at the version of what else it carries, so an app made before 1.0 opens every file it can.
8. **Optional parts are declared.** A pack says which optional parts it has, so a reader asks only for those: the manifest's `look`, `pageVideos` and `media` (each only `true`), a guide's `video`, the description's counts (`contents.videos`, `videoFiles`, `media`, `mediaFiles`, `typePictures`), and for a pack file the person's choices at export (each part that may be large or personal is left out unless ticked: videos, audio, the wiki's own look, the map's icons, photos kept for one's own use, one's own things).
9. **Ids are stable.** Content ids are `<game>:<kind>:<local>`. A reader takes an id of a kind it does not know (`[a-z][a-z0-9-]*`) where any id may stand (a link's ends, another name of an id, a progress row), and leaves out what it cannot use; it never refuses the pack for it. A writer uses only the kinds this page names.
10. **Limits are part of the format.** Every list, text and file has a bound (stated with its field below or in the schema). A reader checks the bound before it reads; a file over it is refused or the entry left out, as its format says.
11. **No real site in public examples.** Examples, fixtures and tests use made-up names (`Lantern Quest`, `builds.example.org`). Site rules files for real sites live only in the Importer's private repository.

## How to extend a format

- **A new optional field.** Add it to the schema as optional, read leniently (`descriptive`, `lenient` or `optionalEnum` in `packages/schema/src/entities.ts`), and describe it here or in the format's own page. No version change. In the pack file's description, raise `minor` only when the field means a part a reader may want to know is there. In a site rules file, raise `SITE_RULES_MINOR` and the guide's list of minor versions, and say in the guide that a file using the field writes `"minor"`.
- **A new optional part of a pack** (a file or a folder of files). Name its list in `PACK_FILES` of the desktop shell, declare it in the manifest (`"<part>": true`) so readers ask for it only then, leave its files out of a pack file unless the person ticks it, and count it in the description. A pack file that carries it is written at version 14 at least with `minor` raised; Atlas 1.0 and later pass over its entries, older apps refuse the file as newer.
- **A new type of media.** Add the type to `MEDIA_TYPES` and its formats (extension and MIME type) to `MEDIA_FORMATS` in `packages/schema/src/media.ts`, and the extensions to `MEDIA_EXTENSIONS` and the limits in the `atlas-pack` crate. Its entries go in `media.json`, its files in `media/`, its ids are `<game>:media:<name>`. An app that does not know the type leaves its entries out and passes over its files. Raise the pack file's `minor`.
- **A new reader app.** Read the pack file with the `atlas-pack` crate or with the checks in `docs/pack-file-format.md`, and a pack folder with `loadPack` in `@atlas/core` or the read schemas (`packReadSchemas`, `readMediaList`). Follow rule 4: never refuse a file for a field you do not know.
- **A new field of a site rules file.** Add it to the schema in `packages/importer-api/src/siteRules.ts`, regenerate the JSON Schema (`ATLAS_WRITE_SITE_RULES_SCHEMA=1`), describe it in `atlas-site-rules.md`, and raise `SITE_RULES_MINOR`. A site limit or choice always goes in a rules file, never in code.
- **A breaking change.** Raise the major version, keep reading every older version (with a migration test from a made-up file of each), and write the new version only for content that needs it.

## The pack file (`.atlaspack`)

A ZIP archive of one game's pack folder, with a description (`atlaspack.json`) first and small pictures of its maps after it. `docs/pack-file-format.md` is its full reference: the container, every field of the description, each version and what it added, 3D maps, guidebooks, magazines, videos, the wiki's own look, media, the checks a reader makes and the `atlas-pack` crate.

- **Version 14 is Atlas 1.0.** It adds media other than videos (`media.json`, `media/`) and two rules: a reader passes over an entry it does not know (one with a safe name, outside `mine/`, `import/` and `preview/`), and the description's optional `minor` counts additions made after version 14. Files without media are still written at the version of what they carry (1 to 13), so older apps and Game Repo with an older crate open them.
- **What another app relies on** (the pack contract with Game Repo): the first entry is the description; `format`, `version`, `packId`, `title`, `packVersion`, `detail`, `exportedAt`, `exportedBy`, `pack`, `source`, `contents`, `images`, `files` and `bytes` are always there; small pictures come right after it; a newer version is refused with a sentence; fields a reader does not know are ignored (the crate has no `deny_unknown_fields`); a pack is known by `packId`, newer by `pack.updated` then `exportedAt`; a file is written as `.part` and renamed. None of this changes in 1.0. `detail` stays one of `overview`, `standard` and `full`: a new level would be a new major version.

## The pack folder

One folder per game in the maps folder (or in a folder the person added), and the content of a pack file. Its files:

| File or folder                                                                         | Required                                          | What it holds                                                                                                |
| -------------------------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `manifest.json`                                                                        | yes                                               | What the pack is (below).                                                                                    |
| `maps.json`, `layers.json`, `categoryGroups.json`, `categories.json`, `locations.json` | yes, unless the game has no map (then all absent) | The maps, their image layers, the types of location and their groups, and the locations.                     |
| `regions.json`                                                                         | no                                                | Areas of the maps.                                                                                           |
| `entities.json`                                                                        | no                                                | Things locations hold (items, bosses).                                                                       |
| `checklists.json`, `checklistItems.json`                                               | no                                                | Lists and their steps (a guide's steps are list entries).                                                    |
| `guides.json`, `sections.json`                                                         | no                                                | Pages in Markdown, and the contents they are listed in.                                                      |
| `pictures.json`, `pictures/`                                                           | no                                                | The pictures pages and locations show.                                                                       |
| `links.json`, `presets.json`                                                           | no                                                | Links between content, and named sets of visible types.                                                      |
| `routes.json`                                                                          | no                                                | Ordered paths on the maps.                                                                                   |
| `videos.json`, `videos/`                                                               | no                                                | Videos of a video guide and videos pages show.                                                               |
| `media.json`, `media/`                                                                 | no                                                | Media other than videos: audio now (see "Media entries").                                                    |
| `look.json`, `look/`                                                                   | no                                                | The wiki's own look, and the original pages with their kept style sheets (`look/originals.json`).            |
| `scene/`                                                                               | no                                                | The models of 3D maps.                                                                                       |
| tiles (as each layer's `url` says), `offline-tiles/<layer>.json`                       | no                                                | Map images, and the record of which levels are downloaded (`atlas-tile-status` 1).                           |
| `import/`                                                                              | no                                                | The page data a game was read from, its style sheets and the offline copy of its site. Never in a pack file. |
| `.atlas/`                                                                              | no                                                | The app's own records (lock, downloads). Never in a pack file.                                               |

Every JSON file is UTF-8, at most 64 MB (the manifest less), and the whole pack's JSON at most 256 MB. The fields of each file, with their forms and bounds, are in `docs/schemas/<file>.schema.json`. Required fields:

| File                  | Fields (`?` optional)                                                                                                                                                                                                                                                                                                                                                                  |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `manifest.json`       | `schemaVersion`, `gameId`, `title`, `packVersion`, `gamePatch`, `attribution`, `idMigrations`, and optional `idSections?`, `homePage?`, `pageWidth?`, `siteWidth?`, `pageLayout?`, `mapLinks?`, `toolLinks?`, `pagesInOrder?`, `look?`, `pageVideos?`, `media?`, and (version 2) `created?`, `updated?`, `writtenBy?`, `source?`, `contents?`, `madeInApp?`, `personalUse?`, `system?` |
| `maps.json`           | `id`, `name`, `width`, `height`, `worldTransform?`, `scene?`                                                                                                                                                                                                                                                                                                                           |
| `layers.json`         | `id`, `mapId`, `name`, `tiles`, `minZoom`, `maxZoom`, `tileSize`, `heights?`                                                                                                                                                                                                                                                                                                           |
| `regions.json`        | `id`, `mapId`, `parentId`, `name`, `polygon?`, `center?`                                                                                                                                                                                                                                                                                                                               |
| `categoryGroups.json` | `id`, `name`, `order`                                                                                                                                                                                                                                                                                                                                                                  |
| `categories.json`     | `id`, `groupId`, `name`, `icon`, `color`, `trackable`, `defaultVisible`, `picture?`                                                                                                                                                                                                                                                                                                    |
| `locations.json`      | `id`, `mapId`, `layerId`, `x`, `y`, `categoryId`, `regionId`, `name`, `entityIds`, `guideId`, `since`, `flagId?`, `photos?`, `height?`                                                                                                                                                                                                                                                 |
| `entities.json`       | `id`, `name`, `kind`, `description?`                                                                                                                                                                                                                                                                                                                                                   |
| `checklists.json`     | `id`, `name`, `description?`, `order`, `kind?`, `type?`                                                                                                                                                                                                                                                                                                                                |
| `checklistItems.json` | `id`, `checklistId`, `name`, `order`, `locationIds`, `entityIds`, `section?`, `note?`, `optional?`, `photos?`                                                                                                                                                                                                                                                                          |
| `guides.json`         | `id`, `title`, `body`, `locationIds`, `order?`, `source?`, `filedUnder?`, `video?`, `offlineOnly?`                                                                                                                                                                                                                                                                                     |
| `sections.json`       | `id`, `title`, `items`, `placeByLinks?`, `unheaded?`                                                                                                                                                                                                                                                                                                                                   |
| `pictures.json`       | `id`, `file`, `caption?`, `credit?`, `license?`, `source?`, `remote?`, `shownAt?`, `pageCopy?`, `cut?`, `shareable`, `width?`, `height?`                                                                                                                                                                                                                                               |
| `links.json`          | `id`, `fromId`, `toId`, `kind`, `label?`                                                                                                                                                                                                                                                                                                                                               |
| `presets.json`        | `id`, `name`, `categoryIds`                                                                                                                                                                                                                                                                                                                                                            |
| `routes.json`         | `id`, `title`, `description?`, `type?`, `color?`, `order?`, `steps`                                                                                                                                                                                                                                                                                                                    |
| `videos.json`         | `id`, `title`, `file?`, `bytes?`, `duration?`, `width?`, `height?`, `poster?`, `chapters?`, `subtitles?`, `source`, `notKept?`, `notKeptReason?`, `pageLinks?`                                                                                                                                                                                                                         |
| `media.json`          | `id`, `type`, `title`, `file?`, `mimeType?`, `bytes?`, `duration?`, `poster?`, `chapters?`, `subtitles?`, `transcripts?`, `source?`, `notKept?`, `notKeptReason?`, `attachedTo?`                                                                                                                                                                                                       |

**A page of the Offline site only.** A guide with `"offlineOnly": true` is a page the Importer kept only in the game's offline copy of the site (a page the site's scripts draw, such as a planner, read from a site whose rules file keeps every page, `offline.everyPage`): its `title` is the page's, its `body` one line that says where it is kept, and its `source.url` the page's address. Atlas lists it in the menu and the page tree marked "Offline site only" and opens it in the Offline site on Windows; elsewhere it says the Offline site is not available. A reader that does not know the field shows the page as its line of text. Any other value counts as absent. The Importer writes it only for an app that says it keeps it (`keepsOfflineOnly` of the import context).

What each field means is said with its schema in `packages/schema/src/entities.ts` (and `scene.ts`, `routes.ts`, `media.ts`), and for the parts other apps read in `docs/pack-file-format.md`.

**Versions.** The manifest's `schemaVersion` is the pack folder's major version: 2 (version 1, without the descriptive fields of version 2, is still read). It has not changed since the descriptive fields came; every field added since is optional and read leniently, so a pack written by a newer tool opens in an older app without the parts it cannot use. A reader refuses a `schemaVersion` it does not know with one sentence.

**Reading.** `loadPack` in `@atlas/core` reads a pack folder with the read schemas: unknown fields are left out; an unknown value of an optional list field (a list `type`, a page width) counts as absent; a video that cannot be read is left out, and its page is shown as its text; a link or another name (`idMigrations`) of content of a kind the app does not read is left out; references between known content are checked, and a pack whose known content does not hold together is refused with its problems. The optional files are asked for only when the pack says it has them (pages for `sections.json`, a page that names a video or `pageVideos` for `videos.json`, `look` for `look.json`); `media.json` is not read by any part of the app yet.

**Writing.** A tool checks a folder it writes with `validatePackFolder` (`packages/pipeline`): the strict schemas, the integrity rules, `checkMedia` for `media.json` with the manifest's `media`, and that every file named is there.

### Media entries

`media.json` lists the media of a pack other than videos: audio now, other types later. It is the general media entry of the format; a video's entry in `videos.json` is the same shape for the type `video`, kept in its own file as Atlas 0.38 to 0.42 read it. The manifest says the pack has the list (`"media": true`). An example is in `docs/pack-file-format.md` ("Media other than videos").

| Field           | Form                                                                  | Meaning                                                                                                                                                                                                      |
| --------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`            | `<game>:media:<name>`                                                 | The entry's id. One kind of id for every type of media.                                                                                                                                                      |
| `type`          | `audio`                                                               | The type of media. A reader leaves out an entry of a type it does not know.                                                                                                                                  |
| `title`         | text, 1 to 500                                                        | Its title.                                                                                                                                                                                                   |
| `file`          | `media/<name>.<extension>`                                            | Its file, when kept. The extension is that of a format of its type: audio `m4a`, `mp3`, `ogg`, `opus`, `flac`, `wav`.                                                                                        |
| `mimeType`      | `type/subtype`                                                        | Optional. The file's MIME type; when given, the one its extension names (`audio/mp4`, `audio/mpeg`, `audio/ogg`, `audio/flac`, `audio/wav`).                                                                 |
| `bytes`         | whole number                                                          | The file's size, when kept.                                                                                                                                                                                  |
| `duration`      | seconds, above 0, at most 360,000                                     | How long it is.                                                                                                                                                                                              |
| `poster`        | a picture id of `pictures.json`                                       | A picture shown for it (a cover).                                                                                                                                                                            |
| `chapters`      | list of `{title, start, end?}`, at most 500, in order                 | Its chapters, in seconds.                                                                                                                                                                                    |
| `subtitles`     | list of `{file, language, label?, automatic?}`, at most 20            | Timed text, WebVTT, `media/<name>.<language>.vtt`. `automatic`: made by its site, not its maker.                                                                                                             |
| `transcripts`   | list of `{file, language, label?}`, at most 20                        | Plain transcripts, UTF-8 text, `media/<name>.<language>.txt`.                                                                                                                                                |
| `source`        | `{url, site, credit?, creditUrl?, license?, publishedOn?, readAt}`    | Where it came from: its page, the site's name, its maker, the licence its site's rules file states, the day it was published and when it was read. Absent for the person's own file.                         |
| `notKept`       | `tooLarge`, `refused`, `failed`, `notPlayable`, `leftOut`, `notAsked` | Why its file is not here, when it is not. `leftOut`: left out of a pack file ("Include audio" not ticked).                                                                                                   |
| `notKeptReason` | text, at most 500                                                     | What the site or the app said, in a sentence.                                                                                                                                                                |
| `attachedTo`    | list of `{id, at?, chapter?}`, at most 200                            | What it belongs to: any content id of the pack (a page, a location, a list or one of its steps, a route, a map, an area), optionally at a moment (`at` in seconds, or `chapter`). None: the game as a whole. |

A page links to an entry, or a moment of it, as it links to a video (`[the climb](lantern:media:bell-theme "@1:00")`, `"#chapter"`), and shows one as it shows a picture (`![the theme](lantern:media:bell-theme)`). The list holds at most 10,000 entries; in a pack file each media file is at most 16 GB and each text file 16 MB, stored. Atlas 1.0 plays no media yet: it shows such a link as its text, and such a picture as its words; an app before 1.0 shows the link as one that leads nowhere.

### Videos, the wiki's own look and original pages

`videos.json` (a video guide's videos and those pages show), `look.json` (a wiki's own look, version 1) and `look/originals.json` with `look/o-<id>.json` (the original pages and their kept style sheets, version 1) are described in `docs/pack-file-format.md` ("Video guides", "The wiki's own look"). A look or a list of originals of a later version is not shown, and the page is shown in the app's own look.

### The offline copy of a site

`import/offline/index.json` holds a site's answers kept for its scripts to run only offline in a walled window (the Importer's "offline site", which a site's rules file turns on). It is the Importer's own record in the game's folder, never served to pages, never in a pack file:

```json
{
  "format": "atlas-offline",
  "version": 1,
  "hosts": ["builds.example.org"],
  "hide": [".cookie-banner"],
  "answers": [
    {
      "url": "https://builds.example.org/api/items",
      "type": "application/json",
      "body": "3f9a….json",
      "bytes": 52011
    }
  ]
}
```

`hosts` (at most 40) are the hosts whose answers are kept, the only ones the window may go to, each a host name: where the rules file names `*.` and a domain (every host under it), the index lists each host under it that an answer was kept from, never the `*.` form; `hide` (at most 20) selectors of elements the window hides; `answers` (at most 50,000) each address in standard form, the type the site gave, the file of its body in `import/offline/bodies/` and its length (each at most 32 MB, all at most 1 GB). An index that is not version 1 counts as none (the copy is read again). Only the Importer on one computer writes it, so it needs no reader tolerance; a field added later must be optional, and an index of version 2 would be a copy an older Importer reads again rather than one it misreads.

`import/index.json` (`atlas-import` 1, the pages a game was read from) and `import/styles/index.json` (`atlas-styles` 1, the style sheets kept for laying pages out) are the same kind of record: the Importer's own, never in a pack file.

## The site rules file (`*.atlas-site.json`)

One JSON file per site that tells the Importer which addresses are the site's pages, how they may be read and what to record: the site's limits and choices, never the code's. Its reference is `packages/importer-api/site-rules/atlas-site-rules.md`, its JSON Schema `atlas-site-rules.schema.json` beside it, and its check `checkSiteRules` in `@atlas/importer-api`; the Importer's tutorial explains it to a person. Three shapes share the format: a site file, a reader's defaults (`<reader>.reader.atlas-site.json`) and a refusal (`<id>.refused.atlas-site.json`). At most 64 KB.

- **Version 1.0.** `"version": 1`, and from 1.0 an optional `"minor"` (0 when absent). This app reads up to minor 2, every field of the guide: 1 adds hosts written `*.` and a domain, 2 adds `offline.everyPage` (every page under the game's address in the offline copy, a page with no text as "Offline site only") `article.missingWords` (words of a "page not found" page the site answers as any other), `pages.onlyFrom` (a type of page followed only from some pages, such as the builds a site's list of the best links to) and the mark `{number}` of an address pattern (one whole part of a path made of digits only).
- **Strict.** A field the format does not name, a value of the wrong form, or a version or minor version the app does not know refuses the whole file, each problem naming its field (rule 5).
- **Kept as written.** The rules file editor changes only the text of the field it sets, so fields and their order stay.
- **Which file wins.** A file of the person's that is switched on wins over the file the Importer comes with for the same site, with a warning that says what it widens.

## The person's own files

Kept beside the game in the maps folder (in the desktop app) or where progress is kept (in a browser), and carried in a pack file under `mine/` only when the person asks. Each is written strictly and read tolerantly; a file of a newer version is read and shown, and never written over by the older app.

| File                       | `format`              | Version | Notes                                                                 |
| -------------------------- | --------------------- | ------- | --------------------------------------------------------------------- |
| `<game>.my-lists.json`     | `atlas-own-lists`     | 1       | The person's own lists; a list shared alone is `atlas-list` 1.        |
| `<game>.my-locations.json` | `atlas-own-locations` | 3       | Own locations, types and areas; 2 adds names of maps, 3 type looks.   |
| `<game>.my-pages.json`     | `atlas-own-pages`     | 1       | Own pages and changes to the pack's pages.                            |
| `<game>.my-notes.json`     | `atlas-own-notes`     | 1       | Notes on the game's locations.                                        |
| `<game>.my-routes.json`    | `atlas-own-routes`    | 1       | Own routes.                                                           |
| `<game>.guide-links.json`  | `atlas-guide-links`   | 3       | Links between pages and the map (below).                              |
| `game-groups.json`         | `atlas-game-groups`   | 1       | Games shown under one title; one group alone is `atlas-game-group` 1. |

**Guide links** (`docs/schemas/guide-links.schema.json`): `format`, `version`, `gameId`, `updatedAt`, `guidesFrom` (other games whose pages are read with this one's, at most 20) and `choices`, by page id: `{ "state": "linked", "targets": [...] }` (1 to 20 targets: `type` with a type's `id`, `name`, `region` with an area's `id`, or `location` with a location's `id` and, from version 3, the moment of the page's video or media it is seen at, `at` or `chapter`) or `{ "state": "skipped" }`. Written at the lowest version that holds its choices.

## The progress export (`atlas-progress`)

What "Export profile" and "Export all profiles" save, and "Import progress" reads:

| Field        | Form                                                               | Meaning                                                                                                                                                                                    |
| ------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `format`     | `atlas-progress`                                                   |                                                                                                                                                                                            |
| `version`    | `1`                                                                | A file of another version is refused with a sentence.                                                                                                                                      |
| `exportedAt` | ISO 8601 time                                                      | When it was saved.                                                                                                                                                                         |
| `scope`      | `profile` or `all`                                                 | One profile, or every profile on the device.                                                                                                                                               |
| `profiles`   | list of `{id, gameId, name, createdAt, updatedAt, deleted}`        | The profiles; times in milliseconds since 1970. A profile export holds exactly one.                                                                                                        |
| `progress`   | list of `{profileId, targetId, state, updatedAt, deleted, source}` | One row per location found or list step done: `targetId` a content id, `state` `found`, `source` `manual`, `save` or `memory`. A deleted row (a tombstone) carries an undo across devices. |
| `presets`    | list of `{id, gameId, name, categoryIds, updatedAt, deleted}`      | Sets of visible types the person saved.                                                                                                                                                    |

An import merges row by row (the newer `updatedAt` wins) or replaces. From 1.0 a reader ignores fields it does not know and leaves out a row or preset it cannot read (a state or a source added later), counting them, rather than refusing the file; a row whose target is content of a kind it does not know (progress on media, say) is kept and travels on in its next export. A new state of progress (such as "heard" for audio) is therefore an addition, not a new version.

## The shared settings file (`atlas-settings`)

One small file every Atlas app on the computer reads and writes: `%LOCALAPPDATA%\Atlas\settings.json` on Windows, `~/Library/Application Support/Atlas/settings.json` on macOS, `$XDG_DATA_HOME/atlas/settings.json` on Linux, and the app's own data folder on Android. At most 1 MB.

| Field                 | Form                       | Meaning                                                                                                                  |
| --------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `format`, `version`   | `atlas-settings`, `1`      | A file of another version counts as the defaults.                                                                        |
| `mapsFolder`          | path or `null`             | The maps folder; `null` for the default beside this file.                                                                |
| `packsFolder`         | path, optional             | The packs folder the person chose (Game Repo and other apps read it to hand over pack files).                            |
| `locations`           | list of `{path, kind}`     | Folders of games the person added, at most 100.                                                                          |
| `packFiles`           | list of paths              | Pack files opened from elsewhere, at most 100.                                                                           |
| `downloads`           | object                     | The person's download pace: `parallel`, `pauseMs`, `requestsPerMinute`, `kilobytesPerSecond`, `photos`, `photosWithMap`. |
| `siteReaderStartedAt` | time, optional             | When an app that reads sites last started.                                                                               |
| `linuxAppImage`       | path, optional, Linux only | The AppImage the viewer last started from.                                                                               |

Every change reads the file again first and writes it whole as `.part` renamed over it. From 1.0 an app keeps every top-level field it does not know when it writes the file, so a setting a newer app (or another app) added is never lost; before 1.0, an app left such a field out.

## Checks

Each rule above has tests: made-up packs and files of older and newer forms (`packages/core/src/pack/loadPack.test.ts`, `packages/schema/src/media.test.ts`, `packages/pipeline/src/pack/validateFolder.test.ts`, `packages/core/src/progress/exchange.test.ts`, `packages/importer-api/src/siteRules.test.ts`, `crates/atlas-pack/src/tests.rs`, `apps/desktop/src-tauri/src/packfile/tests.rs`, `apps/desktop/src-tauri/src/settings.rs`), and the committed JSON Schemas are compared with the code's at each test run.
