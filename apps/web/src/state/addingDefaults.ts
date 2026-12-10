import {
  isReadingWay,
  type PictureSize,
  type ReadingWay,
  type SiteInfo,
} from '@atlas/importer-api';
import { useMemo } from 'react';
import { create } from 'zustand';
import { DEFAULT_FOLLOW, isFollowLinks, type FollowLinks } from './followLinks';
import { DEFAULT_PICTURE_SIZE } from './readingWays';
import { SETTINGS, progressStore } from './services';

/**
 * The default settings of adding, in the Importer: what the steps of adding
 * use without asking, so that the plain way through them is short. They are
 * kept in the app's own settings (`addingDefaults`), changed in Settings,
 * "Adding", and for one time only under "Advanced" where the person adds
 * (`thisTime`, forgotten when the steps of adding close).
 *
 * The rules every default follows:
 *
 * - a default never widens what a site's rules file allows: a way of
 *   reading the file does not offer is never used, and a refusal stays a
 *   refusal (the steps check those before any default counts);
 * - a choice the person made for a site (kept with the importer's wiki
 *   notes, `wikiNotes.ts`) wins over a default;
 * - the licence question stays as it is unless the person chose "Record
 *   none" here, and that never fills in a licence.
 *
 * Nothing here reads a page.
 */

/** How a site's pages are read when the person has not chosen for the site. */
export type WayDefault = 'site' | ReadingWay;
/** The size pictures are kept at when the person has not chosen for the site. */
export type PicturesDefault = 'site' | PictureSize;
/** What happens when a page states no licence and its site's file says to ask. */
export type LicenceDefault = 'ask' | 'none';
/** When the sites are asked while the person looks for a game by its name. */
export type LookDefault = 'press' | 'every';
/** What is added from a source: the person ticks, or everything listed. */
export type TakeDefault = 'tick' | 'all';
/** The quality videos are kept at, by the height of the picture, or the best there is. */
export type VideoQuality = '360' | '480' | '720' | '1080' | '1440' | '2160' | 'best';
/** The largest a video may be, in megabytes, or no limit. */
export type VideoSize = 'none' | '500' | '1000' | '2000' | '4000' | '8000';
/** The fastest a video downloads, in kilobytes a second, or as fast as the site's file allows. */
export type VideoRate = 'none' | '1000' | '2500' | '5000' | '10000';
/**
 * The captions kept of a video: none, the ones its maker made, or those
 * and the ones its site makes itself (automatic captions), where the
 * site's file allows them.
 */
export type VideoCaptions = 'none' | 'own' | 'auto';
/** The most jobs in Downloads that run at once, across sites (one job of a site at a time). */
export type JobsAtOnce = '1' | '2' | '3' | '4' | '5' | '6';

export const VIDEO_QUALITIES: readonly VideoQuality[] = [
  '360',
  '480',
  '720',
  '1080',
  '1440',
  '2160',
  'best',
];

export interface AddingDefaults {
  /** 1. How a site's pages are read. */
  way: WayDefault;
  /** 1. Ask how a site is read the first time something is added from it (today's question). */
  askFirst: boolean;
  /** 2. Pages read with the pages ticked (see `followLinks.ts`). */
  follow: FollowLinks;
  /** 3. Pictures. */
  pictures: PicturesDefault;
  /** 4. A site that states no licence, where its file says to ask. */
  licence: LicenceDefault;
  /** 5. Download a map's images as soon as it is added. */
  downloadImages: boolean;
  /** 6. Measure the map picture from the page. */
  measure: boolean;
  /** 7. Put sources of one game under one title when their names are the same. */
  oneTitle: boolean;
  /** 8. Looking for a game: ask a site only when its button is pressed, or every site. */
  look: LookDefault;
  /** 9. What is added from a source. */
  take: TakeDefault;
  /** 10. The quality videos are kept at; each import can choose another. */
  videoQuality: VideoQuality;
  /** 11. The largest a video may be: none by default. A site's rules file may set a smaller one. */
  videoSize: VideoSize;
  /** 12. The fastest a video downloads. A site's rules file may set a slower one. */
  videoRate: VideoRate;
  /** 13. The captions kept of a video; each import can choose others. */
  videoCaptions: VideoCaptions;
  /** 13. Their languages, as written (`en, de`); each import can choose others. */
  videoCaptionLanguages: string;
  /** 14. The most jobs in Downloads that run at once, on different sites. */
  jobsAtOnce: JobsAtOnce;
  /** 15. A job makes the game's .atlaspack file in the packs folder once its pages and pictures are in. */
  autoPack: boolean;
  /**
   * 16. The videos the pages read show from video sites are downloaded
   * after the session, at the quality of videos (10), and play in the
   * pages. Off: they stay links. Each import can choose (step 3 of Add).
   */
  pageVideos: boolean;
}

export const DEFAULT_ADDING: Readonly<AddingDefaults> = Object.freeze({
  way: 'site',
  askFirst: false,
  follow: DEFAULT_FOLLOW,
  pictures: 'site',
  licence: 'ask',
  downloadImages: false,
  measure: false,
  oneTitle: true,
  look: 'press',
  take: 'tick',
  videoQuality: '720',
  videoSize: 'none',
  videoRate: 'none',
  videoCaptions: 'own',
  videoCaptionLanguages: 'en',
  jobsAtOnce: '3',
  autoPack: false,
  pageVideos: false,
});

const isWayDefault = (value: unknown): value is WayDefault =>
  value === 'site' || isReadingWay(value);
const isPicturesDefault = (value: unknown): value is PicturesDefault =>
  value === 'site' || value === 'full' || value === 'shown';

/** One setting of `value` when it is a value of that setting, else undefined. */
function partOf(key: keyof AddingDefaults, value: unknown): unknown {
  switch (key) {
    case 'way':
      return isWayDefault(value) ? value : undefined;
    case 'pictures':
      return isPicturesDefault(value) ? value : undefined;
    case 'follow':
      return isFollowLinks(value) ? value : undefined;
    case 'licence':
      return value === 'ask' || value === 'none' ? value : undefined;
    case 'look':
      return value === 'press' || value === 'every' ? value : undefined;
    case 'take':
      return value === 'tick' || value === 'all' ? value : undefined;
    case 'videoQuality':
      return (VIDEO_QUALITIES as readonly unknown[]).includes(value) ? value : undefined;
    case 'videoSize':
      return typeof value === 'string' && Object.hasOwn(VIDEO_SIZE_LABELS, value)
        ? value
        : undefined;
    case 'videoRate':
      return typeof value === 'string' && Object.hasOwn(VIDEO_RATE_LABELS, value)
        ? value
        : undefined;
    case 'videoCaptions':
      return typeof value === 'string' && Object.hasOwn(VIDEO_CAPTIONS_LABELS, value)
        ? value
        : undefined;
    case 'videoCaptionLanguages':
      return typeof value === 'string' && captionLanguagesOf(value).length > 0
        ? captionLanguagesOf(value).join(', ')
        : undefined;
    case 'jobsAtOnce':
      return typeof value === 'string' && Object.hasOwn(JOBS_AT_ONCE_LABELS, value)
        ? value
        : undefined;
    case 'askFirst':
    case 'autoPack':
    case 'downloadImages':
    case 'measure':
    case 'oneTitle':
    case 'pageVideos':
      return typeof value === 'boolean' ? value : undefined;
  }
}

const KEYS = Object.keys(DEFAULT_ADDING) as (keyof AddingDefaults)[];

/** The settings among `value` that are settings of adding, each checked; anything else is dropped. */
export function addingPartOf(value: unknown): Partial<AddingDefaults> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const given = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of KEYS) {
    const part = partOf(key, given[key]);
    if (part !== undefined) out[key] = part;
  }
  return out;
}

/** The defaults as stored: each setting kept, or its default when it is missing or not one. */
export function addingDefaultsOf(value: unknown): AddingDefaults {
  return { ...DEFAULT_ADDING, ...addingPartOf(value) };
}

/** The settings of `defaults` that differ from the shipped ones: what is stored. */
export function changedDefaults(defaults: AddingDefaults): Partial<AddingDefaults> {
  const out: Record<string, unknown> = {};
  for (const key of KEYS) if (defaults[key] !== DEFAULT_ADDING[key]) out[key] = defaults[key];
  return out;
}

/**
 * The way a site is read: the one the person chose for it, where its file
 * still offers it; else the default's way, where the file offers it; else
 * the file's first. Never a way the file does not offer.
 */
export function wayFor(
  info: Pick<SiteInfo, 'ways'>,
  chosen: ReadingWay | undefined,
  preferred: WayDefault,
): ReadingWay {
  if (chosen !== undefined && info.ways.includes(chosen)) return chosen;
  if (preferred !== 'site' && info.ways.includes(preferred)) return preferred;
  return info.ways[0]!;
}

/** The size a site's pictures are kept at: the one chosen for it, else the default's. */
export function picturesFor(
  chosen: PictureSize | undefined,
  preferred: PicturesDefault,
): PictureSize {
  if (chosen) return chosen;
  return preferred === 'site' ? DEFAULT_PICTURE_SIZE : preferred;
}

/** How far a session follows links: as chosen for the importer's wikis, else the default's. */
export function followFor(
  chosen: FollowLinks | null | undefined,
  preferred: FollowLinks,
): FollowLinks {
  return chosen ?? preferred;
}

// ---------------------------------------------------------------------------
// The words

export const WAY_DEFAULT_LABELS: Record<WayDefault, string> = {
  site: 'As its site file says first',
  fetch: 'By itself, where its file allows it',
  window: 'In a window of this app, where its file allows it',
  browse: 'As I browse, where its file allows it',
};

export const PICTURES_DEFAULT_LABELS: Record<PicturesDefault, string> = {
  site: 'As its site file says',
  full: 'Full size',
  shown: 'As the page shows them',
};

export const LICENCE_DEFAULT_LABELS: Record<LicenceDefault, string> = {
  ask: 'Ask me each time',
  none: 'Record none and keep it for my own use',
};

export const VIDEO_QUALITY_LABELS: Record<VideoQuality, string> = {
  '360': '360p',
  '480': '480p',
  '720': '720p',
  '1080': '1080p',
  '1440': '1440p',
  '2160': '2160p (4K)',
  best: 'Best there is',
};

export const JOBS_AT_ONCE_LABELS: Record<JobsAtOnce, string> = {
  '1': 'One at a time',
  '2': '2',
  '3': '3',
  '4': '4',
  '5': '5',
  '6': '6',
};

export const VIDEO_SIZE_LABELS: Record<VideoSize, string> = {
  none: 'No limit',
  '500': '500 MB',
  '1000': '1 GB',
  '2000': '2 GB',
  '4000': '4 GB',
  '8000': '8 GB',
};

export const VIDEO_RATE_LABELS: Record<VideoRate, string> = {
  none: 'As fast as its site file allows',
  '1000': '1 MB a second',
  '2500': '2.5 MB a second',
  '5000': '5 MB a second',
  '10000': '10 MB a second',
};

export const VIDEO_CAPTIONS_LABELS: Record<VideoCaptions, string> = {
  none: 'None',
  own: 'The maker’s own',
  auto: 'The maker’s and automatic ones',
};

/** The most caption languages one import asks for. */
export const MAX_CAPTION_LANGUAGES = 10;

/**
 * The languages written in a captions language field (`en, pt-BR`), each
 * once, in order: codes such as `en` or `pt-BR`, anything else left out.
 */
export function captionLanguagesOf(text: string): string[] {
  const out: string[] = [];
  for (const piece of text.split(/[\s,;]+/u)) {
    const match = /^([A-Za-z]{2,3})(?:-([A-Za-z0-9]{2,8}))?$/u.exec(piece);
    if (!match) continue;
    const code = match[2]
      ? `${match[1]!.toLowerCase()}-${match[2].length === 2 ? match[2].toUpperCase() : match[2]}`
      : match[1]!.toLowerCase();
    if (!out.includes(code)) out.push(code);
    if (out.length >= MAX_CAPTION_LANGUAGES) break;
  }
  return out;
}

/** The height a quality asks for; null for the best there is. */
export const qualityHeight = (quality: VideoQuality): number | null =>
  quality === 'best' ? null : Number(quality);

export const LOOK_DEFAULT_LABELS: Record<LookDefault, string> = {
  press: 'Ask a site only when I press its button',
  every: 'Ask every site as I look',
};

export const TAKE_DEFAULT_LABELS: Record<TakeDefault, string> = {
  tick: 'Let me tick the maps and pages',
  all: 'Add everything it lists',
};

/** What each setting does, in one plain sentence, for Settings. */
export const DEFAULT_SENTENCES: Record<keyof AddingDefaults, string> = {
  way: 'How this app reads a site’s pages when you have not chosen a way for that site. A way the site’s file does not offer is never used.',
  askFirst:
    'When this is ticked, adding from a site for the first time asks you how its pages are read before anything is read.',
  follow: 'Which pages a session reads besides the pages you tick on a wiki.',
  pictures:
    'The size a page’s pictures are kept at when you have not chosen one for its site. No site file says one yet, so “As its site file says” keeps them at full size.',
  licence:
    'What happens when a page states no licence and its site’s file says to ask you. This never applies to a site a file refuses, and never fills in a licence.',
  downloadImages:
    'When this is ticked, a map’s images start downloading as soon as the map is added, with the pace set for downloads.',
  measure:
    'When this is ticked, a map picture is measured from its page as it is read, for maps that come out cut off. It zooms the page out, which takes up to about two minutes more for each map.',
  oneTitle:
    'When this is ticked, the maps, wikis and guides you add for one game are shown under one title when their names are the same.',
  look: 'When you look for a game by its name, whether this app asks each site only when you press its button, or every site one after another.',
  take: 'Whether you tick the maps and pages of a game’s page or a wiki before they are added, or everything it lists is added.',
  videoQuality:
    'The quality a video guide’s videos are kept at. You can choose another each time you add videos; a site’s file may keep a lower one.',
  videoSize:
    'The largest a video may be. A larger one is not kept: its page shows a tile that opens it on the web. A site’s file may set a smaller limit.',
  videoRate:
    'The fastest a video downloads. A site’s file may set a slower pace, which then counts.',
  videoCaptions:
    'The captions kept with a video guide’s videos. Automatic ones are made by the site, not the video’s maker, and are kept only where the maker made none and the site’s file allows them. You can choose others each time you add videos.',
  videoCaptionLanguages:
    'The languages of the captions kept, as codes such as en or pt-BR, with commas between them. A site’s file may keep fewer.',
  jobsAtOnce:
    'The most jobs in Downloads that run at the same time. Only jobs on different sites run together; jobs on one site run one after another, with the pause and the pages at once its site rules file sets. A job waiting for you in its window does not count.',
  autoPack:
    'When this is ticked, a new job makes the game’s .atlaspack file in your packs folder once its pages are read and its pictures are downloaded. Each job can change it.',
  pageVideos:
    'When this is on, the videos a wiki’s or guide’s pages show from a video site are downloaded once a session’s pages are read, at the quality of videos, with the video tools and the video site’s file, and play in the pages. Off, they stay links. Videos can be large; each import can choose.',
};

/**
 * The defaults that differ from the shipped ones, in a few words each, for
 * the line that says which defaults are used; empty when all are the shipped ones.
 */
export function defaultsInWords(used: AddingDefaults, options: { downloads: boolean }): string[] {
  const words: string[] = [];
  if (used.way !== 'site') words.push(`pages read ${WAY_DEFAULT_LABELS[used.way].toLowerCase()}`);
  if (used.askFirst) words.push('you are asked how a new site is read');
  if (used.follow !== DEFAULT_FOLLOW) {
    words.push(
      used.follow === 'ticked'
        ? 'only the pages ticked are read'
        : 'every page the links lead to is read',
    );
  }
  if (options.downloads && used.pictures !== 'site') {
    words.push(
      used.pictures === 'full' ? 'pictures at full size' : 'pictures as the page shows them',
    );
  }
  if (used.licence === 'none') words.push('no licence recorded where a site states none');
  if (options.downloads && used.downloadImages) words.push('map images downloaded at once');
  if (options.downloads && used.measure) words.push('map pictures measured from the page');
  if (!used.oneTitle) words.push('sources of one game kept apart');
  if (used.look === 'every') words.push('every site asked as you look');
  if (used.take === 'all') words.push('everything listed is added');
  if (options.downloads && used.videoQuality !== DEFAULT_ADDING.videoQuality) {
    words.push(`videos at ${VIDEO_QUALITY_LABELS[used.videoQuality]}`);
  }
  if (options.downloads && used.videoSize !== 'none') {
    words.push(`videos up to ${VIDEO_SIZE_LABELS[used.videoSize]}`);
  }
  if (options.downloads && used.videoRate !== 'none') {
    words.push(`videos at most ${VIDEO_RATE_LABELS[used.videoRate]}`);
  }
  if (options.downloads && used.videoCaptions === 'none') words.push('no video captions');
  if (options.downloads && used.videoCaptions === 'auto') {
    words.push('automatic video captions too');
  }
  if (options.downloads && used.pageVideos) words.push('the pages’ videos downloaded');
  if (
    options.downloads &&
    used.videoCaptions !== 'none' &&
    used.videoCaptionLanguages !== DEFAULT_ADDING.videoCaptionLanguages
  ) {
    words.push(`video captions in ${used.videoCaptionLanguages}`);
  }
  return words;
}

/**
 * The line that says which defaults are used: the shipped ones in one
 * sentence, or the changed ones named.
 */
export function usedDefaultsLine(
  used: AddingDefaults,
  thisTime: Partial<AddingDefaults>,
  options: { downloads: boolean },
): string {
  const words = defaultsInWords(used, options);
  const changedNow = Object.keys(thisTime).length > 0;
  const lead = changedNow ? 'For this time' : 'Default settings';
  if (words.length === 0) {
    return `${lead}: each site is read as its file says first, the pages that ticked pages link to are read too, a site that states no licence asks you, and you tick what is added.`;
  }
  return `${lead}: ${words.join('; ')}.`;
}

// ---------------------------------------------------------------------------
// Kept, and for one time

interface AddingState {
  defaults: AddingDefaults;
  /** Changed for this time only, under Advanced; forgotten when the steps of adding close. */
  thisTime: Partial<AddingDefaults>;
  /** Which Advanced parts are open, by part. */
  advanced: Record<string, boolean>;
  loaded: boolean;
}

export const useAdding = create<AddingState>()(() => ({
  defaults: { ...DEFAULT_ADDING },
  thisTime: {},
  advanced: {},
  loaded: false,
}));

const get = useAdding.getState;
const set = useAdding.setState;

/**
 * Reads the defaults as they are stored now (each add reads them again,
 * so a change made anywhere counts at once) and which Advanced parts are
 * open. Unreadable settings are the shipped ones.
 */
export async function loadAddingDefaults(): Promise<AddingDefaults> {
  try {
    const store = progressStore();
    const [value, advanced] = await Promise.all([
      store.getSetting(SETTINGS.addingDefaults),
      store.getSetting(SETTINGS.addingAdvanced),
    ]);
    const defaults = addingDefaultsOf(value);
    set({ defaults, advanced: advancedOf(advanced), loaded: true });
    return defaults;
  } catch {
    set({ loaded: true });
    return get().defaults;
  }
}

function advancedOf(value: unknown): Record<string, boolean> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, boolean] => typeof entry[1] === 'boolean',
    ),
  );
}

/** Changes one default and keeps it. */
export async function setAddingDefault<K extends keyof AddingDefaults>(
  key: K,
  value: AddingDefaults[K],
): Promise<void> {
  const defaults = { ...get().defaults, [key]: value };
  set({ defaults });
  await keep(defaults);
}

/** "Back to the defaults": every setting of adding as the app comes with it. */
export async function resetAddingDefaults(): Promise<void> {
  const defaults = { ...DEFAULT_ADDING };
  set({ defaults });
  await keep(defaults);
}

async function keep(defaults: AddingDefaults): Promise<void> {
  try {
    await progressStore().putSetting(SETTINGS.addingDefaults, changedDefaults(defaults));
  } catch {
    // Kept until the app closes.
  }
}

/** Changes a setting for this time only (under Advanced where the person adds). */
export function setThisTime<K extends keyof AddingDefaults>(
  key: K,
  value: AddingDefaults[K],
): void {
  const thisTime: Partial<AddingDefaults> = Object.fromEntries(
    Object.entries(get().thisTime).filter(([one]) => one !== key),
  );
  if (value !== get().defaults[key]) thisTime[key] = value;
  set({ thisTime });
}

/** Forgets what was changed for this time: when the steps of adding close. */
export function clearThisTime(): void {
  if (Object.keys(get().thisTime).length > 0) set({ thisTime: {} });
}

/** The settings adding uses now: the defaults, with what was changed for this time. */
export function usedAdding(
  state: Pick<AddingState, 'defaults' | 'thisTime'> = get(),
): AddingDefaults {
  return { ...state.defaults, ...state.thisTime };
}

/** The settings adding uses now, kept up to date (see {@link usedAdding}). */
export function useUsedAdding(): AddingDefaults {
  const defaults = useAdding((s) => s.defaults);
  const thisTime = useAdding((s) => s.thisTime);
  return useMemo(() => ({ ...defaults, ...thisTime }), [defaults, thisTime]);
}

/** Opens or closes an Advanced part, and keeps that. */
export function setAdvancedOpen(part: string, open: boolean): void {
  const advanced = { ...get().advanced, [part]: open };
  set({ advanced });
  progressStore()
    .putSetting(SETTINGS.addingAdvanced, advanced)
    .catch(() => undefined);
}
