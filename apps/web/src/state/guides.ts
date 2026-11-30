import {
  applyOwnPages,
  GuideContents,
  GuideSearch,
  guidesTogether,
  type LoadedPack,
} from '@atlas/core';
import { parseId, type GuideEntry, type OwnPages, type Picture, type Video } from '@atlas/schema';
import type { GuidePicture } from '../markdown';
import { guideSearchText } from '../markdown';
import { useGameGuidebooks } from './guidebooks';
import { useGameCoverage } from './magazines';
import { useGuideLinks, useGuideGamesOffered, type OtherGuides } from './guideLinks';
import { ownPagesOf, useOwnPages } from './ownPages';
import { ownPictureUrl } from './ownPictures';
import type { LoadedGame } from './store';

/**
 * A game's guides as pages to read (the standard layout's Guides section):
 * its contents, a search over the pages' titles and text, and its pictures.
 * Worked out once per pack, when first asked for.
 */
export interface GameGuides {
  contents: GuideContents;
  search: GuideSearch;
  pictures: ReadonlyMap<string, GuidePicture>;
  /** The videos of the game and of the games read with it, by id, with where their files are. */
  videos: ReadonlyMap<string, ShownVideo>;
}

/** A video as a page shows it: its entry, with its files' addresses in its own pack's folder. */
export interface ShownVideo {
  video: Video;
  /** Its file's address; null when it was not kept. */
  url: string | null;
  posterUrl: string | null;
  subtitles: { url: string; language: string; label?: string; automatic?: boolean }[];
  /** The page of its video guide that shows it, when there is one. */
  guideId: string | null;
}

const videoOfPack = (pack: LoadedPack, video: Video): [string, ShownVideo] => {
  const poster = video.poster
    ? (pack.data.pictures ?? []).find((picture) => picture.id === video.poster)
    : undefined;
  return [
    video.id,
    {
      video,
      url: video.file ? pack.resolveUrl(video.file) : null,
      posterUrl: poster ? pack.resolveUrl(poster.file) : null,
      subtitles: (video.subtitles ?? []).map((subtitle) => ({
        url: pack.resolveUrl(subtitle.file),
        language: subtitle.language,
        ...(subtitle.label ? { label: subtitle.label } : {}),
        ...(subtitle.automatic ? { automatic: true } : {}),
      })),
      guideId: pack.data.guides.find((guide) => guide.video === video.id)?.id ?? null,
    },
  ];
};

const known = new WeakMap<
  LoadedPack,
  { others: readonly OtherGuides[]; own: OwnPages; guides: GameGuides }
>();
const NO_OTHERS: readonly OtherGuides[] = [];

/**
 * The other games whose guides are read with this game's (see
 * `guideLinks.ts`): none until the game's links are read.
 */
export function otherGuidesOf(game: LoadedGame): readonly OtherGuides[] {
  const links = useGuideLinks.getState();
  return links.gameId === game.pack.manifest.gameId ? links.others : NO_OTHERS;
}

// A picture with a copy for pages shows the copy there, and its file large.
const pictureOfPack = (pack: LoadedPack, picture: Picture): [string, GuidePicture] => [
  picture.id,
  {
    url: pack.resolveUrl(picture.pageCopy?.file ?? picture.file),
    ...(picture.pageCopy ? { fullUrl: pack.resolveUrl(picture.file) } : {}),
    ...(picture.caption ? { caption: picture.caption } : {}),
    ...(picture.credit ? { credit: picture.credit } : {}),
    ...(picture.width && picture.height ? { width: picture.width, height: picture.height } : {}),
  },
];

/**
 * The game's guides as shown: the person's own pages and changes laid over
 * the pack's (see `ownPages.ts`), with the pages of the other games read
 * with it.
 */
export function guidesOf(game: LoadedGame): GameGuides {
  const others = otherGuidesOf(game);
  const own = ownPagesOf(game.pack.manifest.gameId);
  const cached = known.get(game.pack);
  if (cached?.others === others && cached.own === own) return cached.guides;
  const together = guidesTogether(
    applyOwnPages(game.pack.data, own),
    others.map((other) => ({
      gameId: other.gameId,
      title: other.title,
      data: other.pack.data,
      homePage: other.pack.homePage,
    })),
  );
  const aliases = guideAliases([game.pack, ...others.map((other) => other.pack)]);
  // The home page, unless the person hid it: the landing page is then made from the contents.
  const home = game.pack.homePage;
  const homePage = home && !own.pages.some((page) => page.id === home && page.hidden) ? home : null;
  const contents = new GuideContents({ ...together, ...(aliases ? { aliases } : {}), homePage });
  // Each picture from its own pack's folder.
  const pictures = new Map([
    ...(game.pack.data.pictures ?? []).map((picture) => pictureOfPack(game.pack, picture)),
    ...others.flatMap((other) =>
      (other.pack.data.pictures ?? []).map((picture) => pictureOfPack(other.pack, picture)),
    ),
  ]);
  // Each video from its own pack's folder.
  const videos = new Map([
    ...(game.pack.data.videos ?? []).map((video) => videoOfPack(game.pack, video)),
    ...others.flatMap((other) =>
      (other.pack.data.videos ?? []).map((video) => videoOfPack(other.pack, video)),
    ),
  ]);
  // Read with the renderer itself, so hidden text is never found or quoted.
  const guides: GameGuides = {
    contents,
    search: new GuideSearch(contents.browsable ? contents.pages() : [], guideSearchText),
    pictures,
    videos,
  };
  known.set(game.pack, { others, own, guides });
  return guides;
}

/**
 * Other names of guides, by the id each stands for now (the packs'
 * `idMigrations` of guides): a page read under another name, say. Null
 * when there are none.
 */
export function guideAliases(packs: readonly LoadedPack[]): Record<string, string> | null {
  let aliases: Record<string, string> | null = null;
  for (const pack of packs) {
    for (const [from, to] of Object.entries(pack.manifest.idMigrations)) {
      if (parseId(from)?.kind !== 'guide') continue;
      aliases ??= {};
      aliases[from] = to;
    }
  }
  return aliases;
}

/**
 * Whether the Guides section is there: the game's guides can be read as
 * pages, or (a game with a map) other games on this device have pages to
 * read with it, or it has guidebooks. Follows the guides of other games
 * and the guidebooks as they load.
 */
export function useGuidesSection(game: LoadedGame | null): boolean {
  useGuideLinks((s) => s.others);
  useOwnPages((s) => s.own);
  const offered = useGuideGamesOffered(
    (s) => game !== null && s.gameId === game.pack.manifest.gameId && s.offered,
  );
  // A game's guidebooks are read in Guides too.
  const guidebooks = useGameGuidebooks(game?.entry.id).length > 0;
  // And the issues of magazines that cover it.
  const magazines = useGameCoverage(game?.entry.id).length > 0;
  return hasGuidePages(game) || (offered && hasMap(game)) || guidebooks || magazines;
}

/** Whether a game has a map: a game of guides and lists only has none. */
export function hasMap(game: LoadedGame | null): boolean {
  return (game?.pack.data.maps.length ?? 0) > 0;
}

/** Whether a game's guides can be read as pages, in a Guides section. */
export function hasGuidePages(game: LoadedGame | null): boolean {
  return game !== null && guidesOf(game).contents.browsable;
}

/**
 * The picture of a game with this id, as a guide shows it, or null: one of
 * the pack's, or a photo the person added to a page (null while its file
 * is read; follow `useOwnPictures`).
 */
export function pictureOf(game: LoadedGame, id: string): GuidePicture | null {
  const packPicture = guidesOf(game).pictures.get(game.pack.currentId(id));
  if (packPicture) return packPicture;
  const gameId = game.pack.manifest.gameId;
  const pages = useOwnPages.getState();
  // One being edited first: its caption as changed.
  const picture =
    (pages.gameId === gameId ? pages.draftPictures.find((p) => p.id === id) : undefined) ??
    ownPagesOf(gameId, pages).pictures?.find((p) => p.id === id);
  if (!picture) return null;
  const url = ownPictureUrl(gameId, picture);
  if (!url || url === 'missing') return null;
  return {
    url,
    ...(picture.caption ? { caption: picture.caption } : {}),
    ...(picture.width && picture.height ? { width: picture.width, height: picture.height } : {}),
  };
}

/**
 * The guides the Lists section offers to read: those the Guides section
 * does not show as pages (walkthroughs of the lists, say).
 */
export function listedGuides(game: LoadedGame): readonly GuideEntry[] {
  const { contents } = guidesOf(game);
  const { guides } = game.checklists;
  // A page the person hid is a page still, not a guide of the lists.
  const hidden = new Set(
    ownPagesOf(game.pack.manifest.gameId)
      .pages.filter((page) => page.hidden)
      .map((page) => page.id),
  );
  return contents.browsable
    ? guides.filter((g) => !contents.isPage(g.id) && !hidden.has(g.id))
    : guides;
}

/** Whether a game has anything for the Lists section: a list, or a guide not read in Guides. */
export function hasListsSection(game: LoadedGame | null): boolean {
  return game !== null && (game.checklists.checklists.length > 0 || listedGuides(game).length > 0);
}
