import { readFile } from 'node:fs/promises';
import { expect, type Page, type Route } from '@playwright/test';
import { downloadsEnabled } from '../tooling/buildFlags.ts';

/**
 * A stand-in for the desktop shell, for the "Add a map" tests: the page
 * gets a fake `__TAURI_INTERNALS__.invoke` whose import window hands over
 * made-up page data for the made-up demo importer
 * (`packages/importer-api/demo/demo-importer.js`), which the tests serve as
 * the build's one importer. Nothing is opened and no site is asked for
 * anything; the real import window is covered by the desktop tests.
 *
 * The made-up site has, for each world, map pages
 * (`/demo-maps/<world>/<map>`), checklist pages
 * (`/demo-maps/<world>/checklists/<slug>`), guide pages (which the demo
 * importer does not read), a game page (`/demo-maps/<world>`) that links
 * to all of them, and a list of worlds (`/demo-maps`).
 */

/** The app under test was built with map image downloads (run with the build's `ATLAS_ENABLE_DOWNLOADS`). */
export const DOWNLOADS_BUILD = downloadsEnabled(process.env.ATLAS_ENABLE_DOWNLOADS);

export const SITE = 'https://maps.example.com/demo-maps';
const PACKS = 'http://atlas-pack.localhost/';
const IMPORTER = new URL('../../../packages/importer-api/demo/demo-importer.js', import.meta.url);
const WIKI_IMPORTER = new URL(
  '../../../packages/importer-api/demo/example-wiki-importer.js',
  import.meta.url,
);
const OTHER_WIKIS_IMPORTER = new URL(
  '../../../packages/importer-api/demo/other-wikis-importer.js',
  import.meta.url,
);

/** The made-up Example Wiki that `example-wiki-importer.js` reads, answered by `import_fetch`. */
export const WIKI = 'https://wiki.example.org/wiki';

export interface WikiSite {
  /** The contents: each heading's pages, by slug. */
  headings: { title: string; pages: string[] }[];
  /**
   * Every page there is, by slug: its title, its text and the slugs it links
   * to; for a wiki the "Other wikis" importer reads, the deed of the licence
   * the page states, if any.
   */
  pages: Record<
    string,
    {
      title: string;
      body: string;
      links?: string[];
      licence?: string;
      /** A picture the page shows as the person browses it (its alternative text), on the wiki's own site. */
      picture?: string;
      /** The wiki forwards this name to another page, by slug: it answers that page, from its own address. */
      forward?: string;
      /** The page answers this HTML (`text/html`) in place of its title, text and links in JSON. */
      html?: string;
    }
  >;
  /**
   * Slugs the site answers with a page that asks to confirm the reader is a
   * person (403), which stops a go read by itself.
   */
  busy?: string[];
  /**
   * Its pages (not its contents) are shown only to a person: the importer
   * has them opened in a window (`fetch.inWindow`), where the fake shell
   * hands over what the site would have answered.
   */
  inWindow?: boolean;
}

export const EXAMPLE_WIKI: WikiSite = {
  headings: [
    { title: 'Basics', pages: ['Welcome', 'Bells', 'Gates'] },
    { title: 'Sights', pages: ['Harbour', 'Lighthouse', 'Missing'] },
  ],
  pages: {
    Welcome: {
      title: 'Welcome',
      body: 'The isle has [bells](Bells) and [gates](Gates).',
      links: ['Bells', 'Gates', 'Old_bell', 'Rusty_gate'],
    },
    Bells: { title: 'Bells', body: 'Ring every bell once.' },
    Gates: { title: 'Gates', body: 'Gates open at dusk.' },
    // Boats, Oars, Lamp and Keeper are in no contents: reached only through links, two deep.
    Harbour: {
      title: 'Harbour',
      body: '[The boats](example-wiki:guide:boats) leave at dawn.',
      links: ['Boats', 'Welcome'],
    },
    Lighthouse: {
      title: 'Lighthouse',
      body: 'The light turns all night.',
      links: ['Lamp', 'Keeper'],
    },
    Boats: {
      title: 'Boats',
      body: 'Each has [oars](example-wiki:guide:oars).',
      links: ['Oars', 'Harbour'],
    },
    Oars: { title: 'Oars', body: 'Two to a boat.', links: ['Boats'] },
    Lamp: { title: 'Lamp', body: 'It burns oil.' },
    Keeper: { title: 'Keeper', body: 'She lives up the stairs.', links: ['Lighthouse'] },
    Old_bell: { title: 'Old bell', body: 'It is cracked.' },
    Rusty_gate: { title: 'Rusty gate', body: 'It squeaks.' },
  },
};

export interface World {
  name: string;
  maps: Record<string, string>;
  /** Checklist pages: rows name a place (1 or 2) of one of the world's maps. */
  checklists?: Record<
    string,
    { name: string; rows: { map: string; place: number; name: string }[] }
  >;
  /** Guide pages, which the demo importer cannot add. */
  guides?: Record<string, string>;
}

/** The made-up site's worlds, by slug. */
export const WORLDS: Record<string, World> = {
  'test-valley': {
    name: 'Test Valley',
    maps: { 'east-field': 'East Field', 'west-ridge': 'West Ridge' },
    checklists: {
      beacons: {
        name: 'Every beacon',
        rows: [
          { map: 'east-field', place: 1, name: 'East Field beacon' },
          { map: 'west-ridge', place: 1, name: 'West Ridge beacon' },
        ],
      },
    },
    guides: { 'where-to-start': 'Where to start' },
  },
  'test-hills': { name: 'Test Hills', maps: { 'high-pass': 'High Pass' } },
  demo: { name: 'Demo again', maps: { plain: 'Plain' } },
};

interface ShellEvent {
  /**
   * `read`: a poll that handed over the page's data. `browse`: the person
   * went to a page in a window opened for browsing ({@link browseTo}).
   * `source`: the app asked for a page kept with a pack (its address).
   * `save`: the app saved a pack, made from the page at that address.
   * `delete`: the app deleted a pack (its id).
   * `styles`: the app asked for the style sheets kept for a game.
   * `show`: the person brought the page window to the front ("Show its window").
   * `keep-videos`: the app kept videos a game's pages show (its id).
   */
  what:
    | 'open'
    | 'navigate'
    | 'close'
    | 'poll'
    | 'read'
    | 'fetch'
    | 'browse'
    | 'source'
    | 'save'
    | 'delete'
    | 'styles'
    | 'show'
    | 'keep-videos';
  url: string | null;
  at: number;
  purpose?: string;
  /** The window was opened kept for the go's next pages. */
  keep?: boolean;
  /** The window was opened for the person to browse (browse and keep). */
  browse?: boolean;
}

export interface MockShell {
  events: ShellEvent[];
  /** Slugs (the last part of the address) whose page keeps waiting until taken out of here. */
  hold: string[];
  /** Slugs whose window the person closes. */
  close: string[];
  /** Slugs whose page shows the site's check: no data, and the window asks for attention after a while. */
  check: string[];
  /**
   * A kept window that lags: the first poll after each move hands over the
   * page shown before, with its address, as a shell without its own check
   * would. The app must never take it for the page asked for.
   */
  lag: boolean;
  /** Maps the site has added since, by world: their game page lists them too. */
  extra: Record<string, Record<string, string>>;
  /** The picture files the app asked to write with a pack, by pack id. */
  pictures: Record<string, string[]>;
  /** Milliseconds the shell takes to hand over one page kept with a pack (a slow disk). */
  slowSources: number;
  /** The style sheets kept for each game, by pack id, as `library_style_texts` hands them over. */
  styleTexts: Record<string, { address?: string; text: string }[]>;
  /** How many jobs of Downloads the app last said are in its queue (`import_jobs_going`). */
  jobsGoing: number;
  /**
   * Changes to the made-up wiki since it was read, by slug: a page's new
   * text (a page it did not have is added, listed under the contents
   * heading `listUnder`), or `gone` (the wiki answers 404). Its pages are
   * answered with an `ETag` made from their text, and a request that sends
   * that `ETag` back (`If-None-Match`) is answered 304.
   */
  wikiEdits: Record<string, { title?: string; body: string; listUnder?: string } | 'gone'>;
  /** The addresses `import_fetch` was asked for with what the app had of them (`conditions`), in order. */
  conditional: { url: string; ifNoneMatch?: string; ifModifiedSince?: string }[];
  reports: {
    outcome: string;
    message?: string;
    pages?: string[];
    run?: Record<string, number>;
    kinds?: Record<string, number>;
    alreadyAdded?: number;
    games?: number;
    update?: boolean;
  }[];
  /**
   * The video tools and yt-dlp, as the shell's `videos/` answers them,
   * from made-up answers: whether yt-dlp is here, what each address holds
   * (yt-dlp's JSON, or a problem), what downloading each gives, and the
   * addresses downloaded and the files an import kept, in order. A
   * download asked for captions keeps a file for each language asked:
   * `en`, the maker's own, always; any other only with automatic ones
   * (`autoSubtitles`), as the site's own. `limits` has what each download
   * was asked with.
   */
  videos: {
    ready: boolean;
    inspect: Record<string, string | { trouble: string; reason: string; said: string }>;
    download: Record<
      string,
      { info: string; bytes: number } | { trouble: string; reason: string; said: string }
    >;
    downloaded: string[];
    limits: { subtitles?: string[]; autoSubtitles?: boolean }[];
    kept: { staged: string; file: string; to: string }[];
    /** The files of videos kept before that an import asked to remove (`removeFiles`), in order. */
    removed: string[];
    /** Milliseconds a download takes. */
    ms: number;
  };
  /**
   * The offline copies of sites the games keep (`offline/play.rs`): the
   * addresses each game's copy holds, by pack id (none: no copy), whether
   * this system shows them, and the calls for the view over the reader's
   * page area, in order (`open` and `place` with the place asked).
   */
  offline: {
    supported: boolean;
    held: Record<string, string[]>;
    calls: {
      command: string;
      url?: string;
      packId?: string;
      title?: string;
      place?: Record<string, unknown>;
    }[];
    /**
     * The window of its own (`offline/out.rs`), while it is open: its
     * serial, game and page (`popOut` and `closeWindow` are in `calls`).
     */
    window: { serial: number; packId: string; url: string } | null;
    /** Counts the windows opened. */
    serial: number;
    /** The texts of the answers each game's copy holds that a test gives, by pack id and address. */
    data?: Record<string, Record<string, string>>;
    /**
     * The reports of a copy saved (`offline_report_save`): the game, the
     * name offered and what the app gave. `reportDialog` 'closed' closes
     * the save dialog; 'fails' has the shell fail.
     */
    reports?: { packId: string; suggestedName: string; ask: Record<string, unknown> }[];
    reportDialog?: 'closed' | 'fails';
  };
  /** The Sites folder: its files by name, and which are switched on (`sites.json`). */
  sites: {
    files: Record<string, string>;
    switches: { on: Record<string, string>; off: string[] };
    /** The file the person chooses at the next "Add a rules file…", or null (they close the dialog). */
    pick: { name: string; text: string } | null;
    /** The page the person chooses at the next "Try on a saved page…", or null. */
    page: { name: string; text: string } | null;
    /** What the person saved with "Save the guide…" and "Save the schema…". */
    saved: { what: string; contents: string }[];
    /** Saved pages kept as checks, by the file's name: the index and the pages by name. */
    checks?: Record<string, { index: string; pages: Record<string, string> }>;
  };
  /**
   * The packs folder under "Games in other folders", as the shell's
   * `library/packsfolder.rs` answers it; listed only when `setUp` asks for
   * it (`packsFolder`).
   */
  packsFolder: {
    path: string;
    isDefault: boolean;
    /** The folder is there (not on a drive that is not connected). */
    exists: boolean;
    /** The default packs folder. */
    defaultPath: string;
    /** The pack files in it, and their size in bytes. */
    files: number;
    bytes: number;
    /** The folder the person chooses in the next folder dialog, or null (they close it). */
    pick: string | null;
    /** The next choice is refused with this sentence, if set. */
    refuse: string | null;
    /** The pack files the next move leaves in the old folder, each with why. */
    left: { path: string; reason: string }[];
    /** The commands called, with their arguments, in order. */
    calls: string[];
  };
  /**
   * "Make a 3D map from game files": the folder the person picks in the
   * next folder dialog (null: they close it), its files as text by path,
   * how long a build of one model takes, and the calls made.
   */
  gameFolder: {
    pick: { name: string; files: Record<string, string> } | null;
    buildMs: number;
    calls: string[];
  };
  /**
   * Downloading a map's images (`tiles_plan`, `tiles_start`), answered only
   * once a test switches it on: a plan with one size, nothing installed,
   * and each start recorded, with nothing downloaded.
   */
  tiles: { on: boolean; started: { packId: string; detail: string }[] };
  /** Settings, "Keep packs for Game Repo up to date" (a build with downloads). */
  keptPacks: {
    /** What `kept_packs_status` answers (`KeptPacksStatus`). */
    status: KeptPacksState;
    /** The folder the person chooses in the next folder dialog, or null (they close it). */
    pick: string | null;
    /** The games listed once it is on. */
    games: Record<string, unknown>[];
    /** The commands called, in order. */
    calls: string[];
  };
  /**
   * Settings, "Atlas in the background" (the app without downloads on
   * Windows), as the shell's `background` module answers it.
   */
  /**
   * "Keep on top" (the shell's `companion`): whether the small window is
   * open and lets presses through, why click-through is refused (the key
   * that stops it is taken), and the commands called, in order.
   */
  companion: {
    open: boolean;
    clickThrough: boolean;
    refuse: string | null;
    calls: { command: string; args: Record<string, unknown> }[];
  };
  background: {
    /** What `background_state` answers (`BackgroundState`). */
    state: {
      keepRunning: boolean;
      onTop: boolean;
      hotkey: { on: boolean; keys: string; offered: string; problem: string | null };
      startWithSystem: { on: boolean | null; problem: string | null };
    };
    /** Combinations another program uses: the system does not take them. */
    taken: string[];
    /** Writing the entry that starts Atlas with Windows fails with this, if set. */
    startFails: string | null;
    /** The commands called with their arguments, in order. */
    calls: { command: string; args: Record<string, unknown> }[];
  };
  /**
   * "Add a guidebook…" and "Remove this guidebook…", as the shell's
   * `guidebooks` module answers them: what `guidebook_pick` hands over
   * (once), the pack listed after `guidebook_add`, and the calls.
   */
  guidebooks: {
    pick: Record<string, unknown> | null;
    /** Listed (or listed again, by id) once a guidebook is added. */
    added: Record<string, unknown> | null;
    calls: { command: string; args: Record<string, unknown> }[];
  };
  /**
   * Settings, "Atlas in Steam" (the app without downloads on Windows and
   * Linux), as the shell's `steam` module answers it: its status
   * (`SteamStatus`), changed by `steam_set` and `steam_restart` as the
   * shell would change it, and the commands called with their arguments.
   */
  steam: {
    status: Record<string, unknown>;
    calls: { command: string; args: Record<string, unknown> }[];
  };
  /**
   * Updating Atlas itself, as the shell's `updates` module answers it:
   * what `update_check` finds (an `UpdateCheck`), or the sentence it
   * fails with; the sentence the download fails with, if set; and the
   * commands called, in order. `update_install` only notes the call, where
   * the real shell ends Atlas.
   */
  updates: {
    check: Record<string, unknown> | string;
    downloadFails: string | null;
    calls: string[];
  };
  /**
   * Crashes, problem reports, earlier copies and storage (the shell's
   * `problemreport.rs`, `previous.rs` and `storage.rs`), with made-up
   * answers. `reportDialog` 'closed' closes the save dialog; 'fails' has
   * the shell fail. `copies` are each game's earlier copies, newest first;
   * `storage` what measuring a game finds; `leftovers` what "Find files no
   * game uses" finds. `calls` notes each command, in order.
   */
  safety: {
    logged: { level: string; screen: string; message: string }[];
    reports: { suggestedName: string; ask: Record<string, unknown> }[];
    reportDialog: 'closed' | 'fails' | null;
    copies: Record<string, Record<string, unknown>[]>;
    current: Record<string, unknown>;
    storage: Record<string, unknown>;
    leftovers: { name: string; kind: string; bytes: number }[];
    calls: { command: string; args: Record<string, unknown> }[];
  };
}

/** The state of the kept packs, as the shell sends it. */
interface KeptPacksState {
  on: boolean;
  folder: string;
  folderIsDefault: boolean;
  folderDefaultFrom: 'gameRepo' | 'packsFolder';
  folderChosen: boolean;
  schedule: string;
  videos: boolean;
  running: boolean;
  writing: null;
  lastCheckAt: string | null;
  problem: string | null;
  notice: null;
  games: Record<string, unknown>[];
  serial: number;
}

/**
 * Stands in for the shell: the import window's commands, the library and
 * saving. A page of map `never` never hands over data; `broken` hands over
 * data in the wrong shape; the others after two polls, unless held.
 */
function installFakeShell({
  worlds,
  downloads,
  wiki,
  others,
  pages,
  listed,
  background,
  companion,
  packsFolder,
  steamLaunch,
  steam,
  exit,
  updates,
  siteFiles,
}: {
  worlds: Record<string, World>;
  downloads: boolean;
  wiki: WikiSite | null;
  others: Record<string, WikiSite>;
  pages: Record<string, string>;
  listed: Record<string, unknown>[];
  background: boolean;
  companion: boolean | 'linux';
  packsFolder: boolean;
  steamLaunch: Record<string, string> | null;
  steam: Record<string, unknown> | null;
  exit: boolean;
  updates: { way: Record<string, unknown>; platform: string } | null;
  siteFiles: Record<string, string>;
}) {
  const shell: MockShell = {
    events: [],
    hold: [],
    close: [],
    check: [],
    lag: false,
    extra: {},
    pictures: {},
    slowSources: 0,
    styleTexts: {},
    jobsGoing: 0,
    wikiEdits: {},
    conditional: [],
    reports: [],
    sites: {
      files: { ...siteFiles },
      switches: { on: {}, off: [] },
      pick: null,
      page: null,
      saved: [],
    },
    offline: { supported: true, held: {}, calls: [], window: null, serial: 0 },
    safety: {
      logged: [],
      reports: [],
      reportDialog: null,
      copies: {},
      current: { pages: 3, pictures: 12, locations: 40, maps: 1 },
      storage: {
        pages: 2_400_000,
        pictures: 18_000_000,
        mapImages: 52_000_000,
        videos: 120_000_000,
        offline: 9_500_000,
        look: 300_000,
        previous: 1_200_000,
        other: 40_000,
        total: 203_440_000,
        files: 812,
        stopped: false,
      },
      leftovers: [],
      calls: [],
    },
    videos: {
      ready: false,
      inspect: {},
      download: {},
      downloaded: [],
      limits: [],
      kept: [],
      removed: [],
      ms: 300,
    },
    packsFolder: {
      path: '/home/test/.local/share/atlas/packs',
      isDefault: true,
      exists: true,
      defaultPath: '/home/test/.local/share/atlas/packs',
      files: 2,
      bytes: 3_400_000,
      pick: null,
      refuse: null,
      left: [],
      calls: [],
    },
    gameFolder: { pick: null, buildMs: 0, calls: [] },
    keptPacks: {
      status: {
        on: false,
        folder: '/maps/packs',
        folderIsDefault: true,
        folderDefaultFrom: 'packsFolder',
        folderChosen: false,
        schedule: 'start',
        videos: false,
        running: false,
        writing: null,
        lastCheckAt: null,
        problem: null,
        notice: null,
        games: [],
        serial: 1,
      },
      pick: null,
      games: [],
      calls: [],
    },
    companion: { open: false, clickThrough: false, refuse: null, calls: [] },
    background: {
      state: {
        keepRunning: false,
        onTop: false,
        hotkey: { on: false, keys: 'Ctrl+Alt+M', offered: 'Ctrl+Alt+M', problem: null },
        startWithSystem: { on: false, problem: null },
      },
      taken: [],
      startFails: null,
      calls: [],
    },
    guidebooks: { pick: null, added: null, calls: [] },
    tiles: { on: false, started: [] },
    steam: { status: steam ?? {}, calls: [] },
    updates: { check: { state: 'upToDate', version: '0.26.0' }, downloadFails: null, calls: [] },
  };
  /** The kept packs' state after a change: listed when on, with a new serial. */
  const keptPacks = () => {
    const kept = shell.keptPacks;
    kept.status.serial += 1;
    kept.status.games = kept.status.on ? kept.games : [];
    kept.status.lastCheckAt = kept.status.on ? '2026-11-12T10:00:00Z' : kept.status.lastCheckAt;
    return structuredClone(kept.status);
  };
  (window as unknown as { __mockShell: MockShell }).__mockShell = shell;
  const write = (
    window as unknown as { __writePack: (id: string, files: unknown) => Promise<void> }
  ).__writePack;
  // Files written into a pack the shell has, the others kept (as `video_keep` writes them).
  const writeSome = (
    window as unknown as { __writePackFiles: (id: string, files: unknown) => Promise<void> }
  ).__writePackFiles;
  let current: {
    url: string;
    polls: number;
    keep: boolean;
    previous: string | null;
    /** Opened for the person to browse: each page they go to is handed over once. */
    browse?: boolean;
    read?: boolean;
    /** Opened by "Set up this site": a made-up page of `pages` is handed over as its copy. */
    setup?: boolean;
  } | null = null;
  // The person goes to another page in a window opened for browsing (see `browseTo`).
  (window as unknown as { __browseTo: (url: string) => void }).__browseTo = (url) => {
    if (!current?.browse) throw new Error('No window is open for browsing.');
    current = { ...current, url, polls: 0, read: false };
    shell.events.push({ what: 'browse', url, at: Date.now() });
  };
  const packs: Record<string, unknown>[] = structuredClone(listed);
  const sources: Record<
    string,
    { key: string; url: string; importedAt: string; mapId?: string; data: string }[]
  > = {};
  // What each pack written holds, and the pages it was made from, for the Library's facts.
  const contents: Record<string, Record<string, number>> = {};
  const pagesOf: Record<string, number> = {};
  const written: Record<string, { url: string; mapId?: string; importedAt?: string }[]> =
    Object.fromEntries(
      listed.flatMap((pack) =>
        Array.isArray(pack.pages) && pack.pages.length > 0
          ? [[pack.id as string, pack.pages as { url: string }[]]]
          : [],
      ),
    );
  /** The packs folder the person picked and has not confirmed yet. */
  let pendingPacksFolder: string | null = null;
  /** What changing the packs folder to `path` would do, or the sentence that refuses it. */
  const packsFolderChoice = (path: string) => {
    const folder = shell.packsFolder;
    if (folder.refuse) {
      const refusal = folder.refuse;
      folder.refuse = null;
      // Tauri rejects with the command's error value, a string.
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      throw refusal;
    }
    // eslint-disable-next-line @typescript-eslint/only-throw-error
    if (path === folder.path) throw 'That is the packs folder already.';
    pendingPacksFolder = path;
    return {
      path,
      current: folder.path,
      isDefault: path === folder.defaultPath,
      files: folder.files,
      bytes: folder.bytes,
      sameDrive: !path.startsWith('/media/'),
    };
  };
  const listing = () => ({
    mapsFolder: { path: '/maps', isDefault: true, exists: true },
    ...(packsFolder
      ? {
          packsFolder: {
            path: shell.packsFolder.path,
            exists: shell.packsFolder.exists,
            isDefault: shell.packsFolder.isDefault,
          },
        }
      : {}),
    packs: structuredClone(packs),
    hidden: [],
    locations: [],
    busy: [],
  });
  const mapsOf = (world: string) => ({ ...worlds[world]?.maps, ...shell.extra[world] });
  const mapData = (world: string, map: string) => {
    const site = worlds[world];
    const maps = mapsOf(world);
    const slug = map === 'broken' ? (Object.keys(maps)[0] ?? map) : map;
    const name = maps[slug];
    if (!site || !name || map === 'never') return null;
    return {
      world: { slug: world, name: site.name },
      map: {
        slug,
        name,
        width: 512,
        height: 512,
        maxZoom: 1,
        tiles: `https://tiles.example.com/${slug}/{z}/{x}/{y}.png`,
      },
      places:
        map === 'broken'
          ? [{ id: 'one', name: '', kind: 1, x: 'a', y: null }]
          : [
              { id: 1, name: `${name} beacon`, kind: 'beacon', x: 100, y: 120 },
              { id: 2, name: `${name} camp`, kind: 'camp', x: 400, y: 300 },
            ],
    };
  };
  const pageData = (address: string) => {
    const url = new URL(address);
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] !== 'demo-maps') return null;
    const [, world = '', second, third] = parts;
    const site = worlds[world];
    const base = `${url.origin}/demo-maps`;
    if (parts.length === 1) {
      // The list of worlds: a world with one map links straight to it.
      return {
        heading: 'Demo map site',
        links: [
          ...Object.entries(worlds).map(([slug, other]) => {
            const maps = Object.keys(other.maps);
            return {
              href: maps.length === 1 ? `${base}/${slug}/${maps[0]}` : `${base}/${slug}`,
              text: other.name,
            };
          }),
          { href: 'https://elsewhere.example.org/demo-maps/far-away', text: 'Far away' },
        ],
      };
    }
    if (!site) return null;
    if (parts.length === 2) {
      // A game page: its maps, checklists and guides, and a link to another world.
      return {
        heading: site.name,
        links: [
          { href: `${base}/test-hills`, text: 'Test Hills' },
          ...Object.keys(site.guides ?? {}).map((slug) => ({
            href: `${base}/${world}/guides/${slug}`,
            text: site.guides![slug]!,
          })),
          ...Object.entries(mapsOf(world)).map(([slug, name]) => ({
            href: `${base}/${world}/${slug}`,
            text: name,
          })),
          ...Object.entries(site.checklists ?? {}).map(([slug, list]) => ({
            href: `${base}/${world}/checklists/${slug}/`,
            text: list.name,
          })),
          // The same map twice, as sites do.
          ...Object.keys(mapsOf(world))
            .slice(0, 1)
            .map((slug) => ({ href: `${base}/${world}/${slug}?from=menu`, text: '' })),
        ],
      };
    }
    if (second === 'checklists' && third) {
      const list = site.checklists?.[third];
      return list
        ? { world: { slug: world, name: site.name }, checklist: { slug: third, ...list } }
        : null;
    }
    return parts.length === 3 && second ? mapData(world, second) : null;
  };
  /**
   * What the made-up wiki answers for an address: robots.txt, its contents
   * and its pages, as JSON (a page given as HTML, as HTML).
   */
  const wikiAnswer = (address: string) => {
    const answer = (status: number, body: unknown) => ({
      url: address,
      finalUrl: address,
      status,
      contentType: 'application/json',
      text: typeof body === 'string' ? body : JSON.stringify(body),
      retryAfter: null,
    });
    const at = new URL(address);
    // A made-up page of a test's own (`pages`), as HTML; its site's robots.txt allows all.
    const own = Object.keys(pages).some((key) => new URL(key).origin === at.origin);
    if (own) {
      if (at.pathname === '/robots.txt') return answer(200, 'User-agent: *\nAllow: /');
      const html = pages[`${at.origin}${at.pathname}${at.search}`];
      return html === undefined
        ? answer(404, 'Not found')
        : { ...answer(200, html), contentType: 'text/html' };
    }
    // The Example Wiki, or a wiki only the "Other wikis" importer reads.
    const site = at.origin === 'https://wiki.example.org' ? wiki : (others[at.hostname] ?? null);
    if (!site || at.protocol !== 'https:') return null;
    if (at.pathname === '/robots.txt') return answer(200, 'User-agent: *\nDisallow: /private/');
    const slug = at.pathname.replace(/^\/wiki\//, '');
    // The wiki as it is now: its pages changed since it was read (`wikiEdits`, the Example Wiki only).
    const edits = site === wiki ? shell.wikiEdits : {};
    const pageOf = (name: string) => {
      const edit = edits[name];
      if (edit === 'gone') return undefined;
      if (edit) {
        const before = site.pages[name];
        return { title: edit.title ?? before?.title ?? name, ...before, body: edit.body };
      }
      return site.pages[name];
    };
    if (slug === 'Contents') {
      return answer(200, {
        headings: site.headings.map((heading) => ({
          title: heading.title,
          pages: [
            ...heading.pages,
            ...Object.entries(edits).flatMap(([name, edit]) =>
              edit !== 'gone' && edit.listUnder === heading.title ? [name] : [],
            ),
          ].map((page) => ({
            slug: page,
            title: pageOf(page)?.title ?? page.replaceAll('_', ' '),
          })),
        })),
      });
    }
    if (site.busy?.includes(slug)) {
      const check = '<html><head><title>Just a moment...</title></head><body></body></html>';
      return { ...answer(403, check), contentType: 'text/html' };
    }
    const page = pageOf(slug);
    // Forwarded: the page it leads to, answered from its own address.
    const forward = page?.forward;
    if (forward) {
      const to = site.pages[forward];
      const finalUrl = `${at.origin}/wiki/${forward}`;
      return to ? { ...answer(200, to), finalUrl } : { ...answer(404, 'Not found'), finalUrl };
    }
    if (page?.html !== undefined) return { ...answer(200, page.html), contentType: 'text/html' };
    return page ? answer(200, page) : answer(404, 'Not found');
  };
  /** A wiki page as a window shows it: what its reader would read, in the shape of a fetched page. */
  const wikiWindowData = (address: string) => {
    const answer = wikiAnswer(address);
    if (!answer) return null;
    const { retryAfter: _, ...page } = answer;
    return { fetched: [page] };
  };
  /** A made-up PNG's bytes in base64: the PNG signature and a few bytes. */
  const PNG = btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3));
  /**
   * A page as the browse reader would read it from a window the person
   * browses: an article page of a wiki, with the picture it shows; null for
   * anything else (a page the wiki does not have), as the reader returns.
   */
  const browsedData = (address: string) => {
    const data = wikiWindowData(address);
    const at = new URL(address);
    const site = others[at.hostname] ?? (at.origin === 'https://wiki.example.org' ? wiki : null);
    const slug = at.pathname.replace(/^\/wiki\//, '');
    if (!data || data.fetched[0]?.status !== 200) return null;
    const picture = site?.pages[slug]?.picture;
    return picture ? { ...data, shown: [{ alt: picture, type: 'image/png', data: PNG }] } : data;
  };
  /**
   * "Atlas in the background", as the shell's `background` module answers
   * it: the same sentences for what this stand-in refuses. Not offered: the
   * shell's answer of an app that does not offer it.
   */
  const answerBackground = (command: string, args: Record<string, unknown>) => {
    const kept = shell.background;
    kept.calls.push({ command, args });
    // Tauri rejects with the command's error value, a string.
    /* eslint-disable @typescript-eslint/only-throw-error */
    if (!background) throw 'Atlas runs in the background only on Windows for now.';
    const state = kept.state;
    const taken = (keys: string) =>
      `Another program uses ${keys} already, so Atlas cannot. Choose another combination.`;
    if (command === 'background_set') {
      const on = args.on === true;
      switch (args.setting) {
        case 'keepRunning':
          state.keepRunning = on;
          break;
        case 'onTop':
          state.onTop = on;
          break;
        case 'hotkey':
          if (on && kept.taken.includes(state.hotkey.keys)) throw taken(state.hotkey.keys);
          state.hotkey.on = on;
          state.hotkey.problem = null;
          break;
        case 'startWithSystem':
          if (kept.startFails) throw kept.startFails;
          state.startWithSystem.on = on;
          break;
        default:
          throw 'Atlas has no such setting.';
      }
    }
    if (command === 'background_set_hotkey') {
      const press = args.keys as {
        code: string;
        ctrl: boolean;
        alt: boolean;
        shift: boolean;
        win: boolean;
      };
      const key = /^Key([A-Z])$|^Digit(\d)$|^(F\d{1,2})$/.exec(press.code);
      if (!key)
        throw 'Atlas cannot use this key for the hotkey. Press a letter, a digit or a function key with it.';
      if (!press.ctrl && !press.alt && !press.shift && !press.win) {
        throw 'Press at least one of Ctrl, Alt, Shift or the Windows key together with one other key.';
      }
      const keys = [
        press.ctrl ? 'Ctrl+' : '',
        press.alt ? 'Alt+' : '',
        press.shift ? 'Shift+' : '',
        press.win ? 'Win+' : '',
        key[1] ?? key[2] ?? key[3],
      ].join('');
      if (keys === 'Alt+F4') throw 'Windows keeps Alt+F4 for itself. Choose another combination.';
      if (state.hotkey.on && kept.taken.includes(keys)) throw taken(keys);
      state.hotkey.keys = keys;
    }
    /* eslint-enable @typescript-eslint/only-throw-error */
    return structuredClone(state);
  };
  // The shell's events: the app listens as with Tauri's event plugin; `__fakeEmit` sends one.
  const callbacks = new Map<number, (message: { payload: unknown }) => void>();
  const listening: { event: string; handler: number }[] = [];
  const transformCallback = (callback: (message: { payload: unknown }) => void) => {
    const id = callbacks.size + 1;
    callbacks.set(id, callback);
    return id;
  };
  (window as unknown as { __fakeEmit: unknown }).__fakeEmit = (event: string, payload: unknown) => {
    for (const one of listening) {
      if (one.event === event) callbacks.get(one.handler)?.({ payload });
    }
  };
  const invoke = async (command: string, args: Record<string, unknown> = {}) => {
    switch (command) {
      case 'plugin:event|listen':
        listening.push({ event: args.event as string, handler: args.handler as number });
        return listening.length;
      case 'plugin:event|unlisten':
        return null;
      case 'import_jobs_going':
        shell.jobsGoing = args.count as number;
        return null;
      case 'app_wait':
        // The shell's timer: here the page's own (the test's clock).
        await new Promise((resolve) => setTimeout(resolve, args.ms as number));
        return null;
      case 'desktop_info':
        return {
          name: 'Atlas',
          version: updates ? '0.26.0' : '0.0.0',
          platform: updates?.platform ?? (steamLaunch || exit ? 'linux' : 'test'),
          downloads,
          sites: downloads,
          ...(background ? { background: true } : {}),
          ...(companion
            ? {
                companion: {
                  seeThrough: true,
                  clickThrough: companion !== 'linux',
                  leaveKeys: 'Ctrl+Alt+T',
                  ...(companion === 'linux'
                    ? {
                        whyNot:
                          'Only on Windows can presses go through the small window, since only there Atlas is sure to hear the key that stops it.',
                      }
                    : {}),
                },
              }
            : {}),
          ...(steamLaunch ? { steamLaunch } : {}),
          ...(steam ? { steam: true } : {}),
          ...(exit ? { exit: true } : {}),
          ...(updates ? { updates: updates.way } : {}),
        };
      case 'update_check': {
        const kept = shell.updates;
        kept.calls.push(command);
        // Tauri rejects with the command's error value, a string.
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        if (typeof kept.check === 'string') throw kept.check;
        return structuredClone(kept.check);
      }
      case 'update_download': {
        const kept = shell.updates;
        kept.calls.push(command);
        // Half, then all of a made-up 120 MB, a moment apart.
        await new Promise((resolve) => setTimeout(resolve, 600));
        // Tauri rejects with the command's error value, a string.
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        if (kept.downloadFails) throw kept.downloadFails;
        await new Promise((resolve) => setTimeout(resolve, 600));
        return null;
      }
      case 'update_progress':
        return shell.updates.calls.includes('update_download')
          ? { state: 'downloading', received: 60_000_000, total: 120_000_000 }
          : { state: 'idle' };
      case 'update_install':
        // The real shell ends Atlas here and starts the new version; the stand-in only notes the call.
        shell.updates.calls.push(command);
        return null;
      case 'app_exit':
        // The real shell ends the app here; the stand-in only notes the call.
        shell.background.calls.push({ command, args });
        return null;
      case 'steam_status':
        return structuredClone(shell.steam.status);
      case 'steam_set': {
        // Written at once while Steam is closed; else it waits.
        const kept = shell.steam;
        kept.calls.push({ command, args });
        const status = kept.status;
        const on = args.on === true;
        if (typeof args.user === 'string') status.user = args.user;
        status.wanted = on;
        status.waiting = status.running === true;
        status.inSteam = on && status.running !== true;
        return structuredClone(status);
      }
      case 'steam_restart': {
        // The helper closes Steam, writes and starts it again.
        const kept = shell.steam;
        kept.calls.push({ command, args });
        kept.status.waiting = false;
        kept.status.inSteam = kept.status.wanted;
        return null;
      }
      case 'companion_open':
      case 'companion_close':
      case 'companion_state':
      case 'companion_click_through': {
        const kept = shell.companion;
        kept.calls.push({ command, args: structuredClone(args) });
        if (command === 'companion_open') kept.open = true;
        if (command === 'companion_close') {
          kept.open = false;
          kept.clickThrough = false;
        }
        if (command === 'companion_click_through') {
          if (args.on === true && kept.refuse) {
            // Tauri rejects with the command's error value, a string.
            // eslint-disable-next-line @typescript-eslint/only-throw-error
            throw kept.refuse;
          }
          kept.clickThrough = args.on === true && kept.open;
        }
        return { open: kept.open, clickThrough: kept.clickThrough };
      }
      case 'background_state':
      case 'background_set':
      case 'background_set_hotkey':
      case 'background_pause_hotkey':
        return answerBackground(command, args);
      case 'sites_list':
        return {
          folder: '/maps/Sites',
          files: Object.keys(shell.sites.files)
            .sort()
            .map((name) => ({ name, text: shell.sites.files[name] })),
          switches: structuredClone(shell.sites.switches),
          checks: Object.keys(shell.sites.checks ?? {}).sort(),
        };
      case 'sites_checks_read':
        return shell.sites.checks?.[args.name as string]?.index ?? null;
      case 'sites_check_page': {
        const text = shell.sites.checks?.[args.name as string]?.pages[args.page as string];
        if (text === undefined) throw new Error('The page kept as a check is not there any more.');
        return text;
      }
      case 'sites_checks_write': {
        const name = args.name as string;
        const checks = (shell.sites.checks ??= {});
        if (args.index === null) {
          /* eslint-disable-next-line @typescript-eslint/no-dynamic-delete */
          delete checks[name];
          return null;
        }
        const kept = (checks[name] ??= { index: '', pages: {} });
        for (const page of args.remove as string[]) {
          /* eslint-disable-next-line @typescript-eslint/no-dynamic-delete */
          delete kept.pages[page];
        }
        const add = args.add as { page: string; text: string } | null;
        if (add) kept.pages[add.page] = add.text;
        kept.index = args.index as string;
        return null;
      }
      case 'sites_pick': {
        const picked = shell.sites.pick;
        shell.sites.pick = null;
        return picked;
      }
      case 'sites_pick_page': {
        const picked = shell.sites.page;
        shell.sites.page = null;
        return picked;
      }
      case 'sites_add':
        shell.sites.files[args.name as string] = args.text as string;
        return null;
      case 'sites_remove': {
        const name = args.name as string;
        const had = name in shell.sites.files;
        /* eslint-disable @typescript-eslint/no-dynamic-delete */
        delete shell.sites.files[name];
        delete shell.sites.switches.on[args.key as string];
        /* eslint-enable @typescript-eslint/no-dynamic-delete */
        return had;
      }
      case 'sites_switch':
        shell.sites.switches = structuredClone(
          args.switches as { on: Record<string, string>; off: string[] },
        );
        return structuredClone(shell.sites.switches);
      case 'sites_save': {
        const what = args.what as string;
        shell.sites.saved.push({ what, contents: args.contents as string });
        return { name: what === 'guide' ? 'atlas-site-rules.md' : 'atlas-site-rules.schema.json' };
      }
      case 'library_list':
        return listing();
      case 'library_free_space':
        // A made-up drive with 3 GB free.
        return 3_000_000_000;
      case 'guidebook_pick': {
        shell.guidebooks.calls.push({ command, args });
        const picked = shell.guidebooks.pick;
        shell.guidebooks.pick = null;
        return picked;
      }
      case 'guidebook_forget_picked':
        shell.guidebooks.calls.push({ command, args });
        return null;
      case 'guidebook_add': {
        shell.guidebooks.calls.push({ command, args: structuredClone(args) });
        const added = structuredClone(shell.guidebooks.added);
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        if (!added) throw 'Pick the guidebook’s file again.';
        const at = packs.findIndex((pack) => pack.id === added.id);
        if (at >= 0) packs[at] = added;
        else packs.push(added);
        const request = args.request as { title: string; gameTitle: string };
        return {
          packId: added.id,
          message: `${request.title} was added to the guidebooks of ${request.gameTitle}. Its pack file is in the packs folder.`,
          listing: listing(),
        };
      }
      case 'guidebook_remove': {
        shell.guidebooks.calls.push({ command, args: structuredClone(args) });
        const at = packs.findIndex((pack) => pack.id === args.packId);
        if (at >= 0) packs.splice(at, 1);
        return { packId: args.packId, message: 'The guidebook was removed.', listing: listing() };
      }
      case 'library_choose_packs_folder': {
        const folder = shell.packsFolder;
        folder.calls.push(command);
        const picked = folder.pick;
        folder.pick = null;
        return picked === null ? null : packsFolderChoice(picked);
      }
      case 'library_default_packs_folder':
        shell.packsFolder.calls.push(command);
        return packsFolderChoice(shell.packsFolder.defaultPath);
      case 'library_apply_packs_folder': {
        const folder = shell.packsFolder;
        const moveFiles = args.moveFiles === true;
        folder.calls.push(`${command} ${moveFiles ? 'move' : 'leave'}`);
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        if (pendingPacksFolder === null) throw 'Choose the new folder first.';
        const target = pendingPacksFolder;
        pendingPacksFolder = null;
        const left = moveFiles ? folder.left : [];
        const moved = moveFiles ? folder.files - left.length : 0;
        folder.path = target;
        folder.isDefault = target === folder.defaultPath;
        folder.files = moved;
        folder.left = [];
        return {
          folder: target,
          moved,
          renamed: moved > 1 ? [{ from: 'a.atlaspack', to: `${target}/a (2).atlaspack` }] : [],
          left,
        };
      }
      case 'import_open':
        current = {
          url: args.url as string,
          polls: 0,
          keep: args.keep === true,
          previous: null,
          ...(args.browse === true ? { browse: true, read: false } : {}),
          ...(typeof args.reader === 'string' && args.reader.includes('const PICK =')
            ? { setup: true }
            : {}),
        };
        shell.events.push({
          what: 'open',
          url: current.url,
          at: Date.now(),
          ...(typeof args.purpose === 'string' ? { purpose: args.purpose } : {}),
          ...(current.keep ? { keep: true } : {}),
          ...(current.browse ? { browse: true } : {}),
        });
        return null;
      case 'import_navigate': {
        // The person closed the window: nothing is opened.
        if (!current) return 'closed';
        if (current.browse) {
          // eslint-disable-next-line @typescript-eslint/only-throw-error
          throw 'The person browses in this window, so this app does not move it.';
        }
        if (!current.keep) {
          // eslint-disable-next-line @typescript-eslint/only-throw-error
          throw 'The page window is not kept for the next page.';
        }
        current = { url: args.url as string, polls: 0, keep: true, previous: current.url };
        shell.events.push({ what: 'navigate', url: current.url, at: Date.now() });
        return 'navigated';
      }
      case 'import_poll': {
        if (!current) return { state: 'failed', message: 'No page is open.' };
        current.polls++;
        shell.events.push({ what: 'poll', url: current.url, at: Date.now() });
        const slug = new URL(current.url).pathname.split('/').filter(Boolean).pop() ?? '';
        if (shell.close.includes(slug)) {
          current = null;
          return { state: 'closed' };
        }
        if (current.browse) {
          // Each page the person opens, once it has loaded, once; never while it shows a check.
          const browsed = browsedData(current.url);
          if (current.read || current.polls < 2 || shell.check.includes(slug) || !browsed) {
            return { state: 'waiting', loading: current.polls < 2, note: null };
          }
          current.read = true;
          shell.events.push({ what: 'read', url: current.url, at: Date.now() });
          return { state: 'ready', data: JSON.stringify(browsed), address: current.url };
        }
        if (shell.lag && current.previous && current.polls === 1) {
          // Still the page before, handed over as if it were the new one.
          return {
            state: 'ready',
            data: JSON.stringify(wikiWindowData(current.previous) ?? pageData(current.previous)),
            address: current.previous,
          };
        }
        if (shell.check.includes(slug)) {
          return { state: 'waiting', loading: false, note: null, attention: current.polls > 3 };
        }
        const setupHtml = current.setup ? pages[current.url] : undefined;
        const data =
          setupHtml === undefined
            ? (wikiWindowData(current.url) ?? pageData(current.url))
            : { url: current.url, html: setupHtml };
        if (!data || shell.hold.includes(slug) || current.polls < 2) {
          return { state: 'waiting', loading: current.polls < 2, note: null };
        }
        shell.events.push({ what: 'read', url: current.url, at: Date.now() });
        return {
          state: 'ready',
          data: JSON.stringify(data),
          ...(current.keep ? { address: current.url } : {}),
        };
      }
      case 'import_fetch': {
        // The made-up wiki: robots.txt, its contents and its pages.
        const address = args.url as string;
        shell.events.push({ what: 'fetch', url: address, at: Date.now() });
        const answer = wikiAnswer(address);
        if (!answer) {
          // eslint-disable-next-line @typescript-eslint/only-throw-error
          throw 'The site could not be reached.';
        }
        const conditions = args.conditions as
          { ifNoneMatch?: string; ifModifiedSince?: string } | undefined;
        if (conditions) shell.conditional.push({ url: address, ...conditions });
        // The Example Wiki's pages carry an ETag made from their text; sent back unchanged, a 304.
        if (answer.status !== 200 || !address.startsWith('https://wiki.example.org/wiki/')) {
          return answer;
        }
        let made = 0;
        for (const char of answer.text) made = (made * 31 + char.charCodeAt(0)) >>> 0;
        const etag = `"${made.toString(16)}"`;
        return conditions?.ifNoneMatch === etag
          ? { ...answer, status: 304, text: '', contentType: '', etag }
          : { ...answer, etag };
      }
      case 'import_show':
        // "Show its window": the page window open now is brought to the front.
        if (current) shell.events.push({ what: 'show', url: current.url, at: Date.now() });
        return current !== null;
      case 'import_close':
        if (current) shell.events.push({ what: 'close', url: current.url, at: Date.now() });
        current = null;
        return null;
      case 'import_report':
        shell.reports.push(args.report as MockShell['reports'][number]);
        return null;
      case 'library_style_texts':
        shell.events.push({ what: 'styles', url: null, at: Date.now() });
        return structuredClone(shell.styleTexts[args.packId as string] ?? []);
      case 'library_import_sources':
        return (sources[args.packId as string] ?? []).map((source) => ({ ...source }));
      case 'library_import_source_list':
        return (sources[args.packId as string] ?? []).map(({ data: _, ...page }) => page);
      case 'library_import_source': {
        const asked = (sources[args.packId as string] ?? []).find((s) => s.key === args.key);
        shell.events.push({ what: 'source', url: asked?.url ?? null, at: Date.now() });
        if (shell.slowSources > 0) {
          await new Promise((resolve) => setTimeout(resolve, shell.slowSources));
        }
        const one = (sources[args.packId as string] ?? []).find((s) => s.key === args.key);
        return one ? { ...one } : null;
      }
      case 'video_tools_status':
      case 'video_tools_get': {
        if (command === 'video_tools_get') shell.videos.ready = true;
        const here = shell.videos.ready;
        const tool = (id: string, name: string, needed: boolean, licence: string) => ({
          id,
          name,
          use: `What ${name} does for videos.`,
          licence,
          licenceUrl: `https://tools.example.org/${id}/licence`,
          home: `https://tools.example.org/${id}`,
          needed,
          path: here && needed ? `/data/video-tools/${id}` : '',
          version: here && needed ? '2026.11.30' : '',
          from: here && needed ? 'tools' : '',
          offered: true,
        });
        return {
          tools: [
            tool('yt-dlp', 'yt-dlp', true, 'Unlicense'),
            tool('ffmpeg', 'FFmpeg', true, 'GPL-3.0'),
            tool('deno', 'Deno', false, 'MIT'),
          ],
          fetching: null,
          ready: here,
        };
      }
      case 'video_inspect': {
        const answer = shell.videos.inspect[args.address as string];
        if (answer === undefined) {
          return {
            json: null,
            problem: { trouble: 'failed', reason: 'The site has no such video.', said: '' },
          };
        }
        return typeof answer === 'string'
          ? { json: answer, problem: null }
          : { json: null, problem: answer };
      }
      case 'video_download': {
        const address = args.address as string;
        const limits = (args.limits ?? {}) as { subtitles?: string[]; autoSubtitles?: boolean };
        shell.videos.downloaded.push(address);
        shell.videos.limits.push(limits);
        await new Promise((resolve) => setTimeout(resolve, shell.videos.ms));
        const staged = `v1-${shell.videos.downloaded.length}`;
        const answer = shell.videos.download[address];
        if (!answer || 'trouble' in answer) {
          return {
            staged,
            files: { video: null, bytes: 0, info: null, thumbnail: null, subtitles: [] },
            info: null,
            problem: answer ?? { trouble: 'failed', reason: 'It could not be read.', said: '' },
          };
        }
        return {
          staged,
          files: {
            video: 'video.mp4',
            bytes: answer.bytes,
            info: 'video.info.json',
            thumbnail: null,
            subtitles: (limits.subtitles ?? [])
              .filter((language) => language === 'en' || limits.autoSubtitles === true)
              .map((language) => [`video.${language}.vtt`, language]),
          },
          info: answer.info,
          problem: null,
        };
      }
      case 'video_progress':
        return { done: 500, total: 1000, speed: 250_000, eta: 2, part: 0, stage: 'Downloading' };
      case 'video_keep': {
        // The videos a game's pages show, kept with it: its videos.json, and its manifest marked.
        const request = args.request as {
          packId: string;
          files: Record<string, string>;
          videoFiles: { staged: string; file: string; to: string }[];
          removeFiles?: string[];
        };
        shell.videos.kept.push(...request.videoFiles);
        shell.videos.removed.push(...(request.removeFiles ?? []));
        shell.events.push({ what: 'keep-videos', url: request.packId, at: Date.now() });
        await writeSome(request.packId, request.files);
        return listing();
      }
      case 'video_stop':
      case 'video_discard':
        return null;
      case 'offline_site_facts': {
        const held = shell.offline.held[args.packId as string];
        return {
          supported: shell.offline.supported,
          kept: held !== undefined,
          holds: held?.includes(args.url as string) ?? false,
        };
      }
      case 'offline_site_held': {
        const held = shell.offline.held[args.packId as string];
        return {
          supported: shell.offline.supported,
          kept: held !== undefined,
          url: (args.urls as string[]).find((url) => held?.includes(url)) ?? null,
        };
      }
      case 'offline_site_open':
        shell.offline.calls.push({
          command: 'open',
          url: args.url as string,
          place: args.place as Record<string, unknown>,
        });
        return null;
      case 'offline_site_place':
        shell.offline.calls.push({
          command: 'place',
          place: args.place as Record<string, unknown>,
        });
        return null;
      case 'offline_site_close':
        shell.offline.calls.push({ command: 'close' });
        return true;
      case 'offline_site_pop_out': {
        const packId = args.packId as string;
        const url = args.url as string;
        shell.offline.calls.push({ command: 'popOut', packId, url, title: args.title as string });
        if (!shell.offline.held[packId]?.includes(url)) {
          throw new Error('The offline site does not hold this page.');
        }
        // One window for every game: another game's copy takes a new one.
        if (shell.offline.window?.packId !== packId) shell.offline.serial += 1;
        shell.offline.window = { serial: shell.offline.serial, packId, url };
        return shell.offline.serial;
      }
      case 'offline_site_kept':
        return shell.offline.held[args.packId as string] ?? [];
      case 'offline_site_data':
        return shell.offline.data?.[args.packId as string]?.[args.url as string] ?? null;
      case 'app_log_error':
        shell.safety.logged.push({
          level: args.level as string,
          screen: args.screen as string,
          message: args.message as string,
        });
        return true;
      case 'problem_report_save': {
        shell.safety.calls.push({ command, args });
        if (shell.safety.reportDialog === 'closed') return null;
        if (shell.safety.reportDialog === 'fails') {
          // Tauri rejects with the command's error value, a string.
          // eslint-disable-next-line @typescript-eslint/only-throw-error
          throw 'Could not save the problem report: the disk is full.';
        }
        const ask = args.ask as Record<string, unknown>;
        shell.safety.reports.push({ suggestedName: args.suggestedName as string, ask });
        const files = ['README.txt', 'report.json', 'activity.log', 'errors.json'];
        if (ask.import) files.push('import/job.json', 'import/state/manifest.json');
        return { name: args.suggestedName as string, files, bytes: 48_213 };
      }
      case 'previous_copy_keep':
        shell.safety.calls.push({ command, args });
        return null;
      case 'previous_copy_list':
        return {
          copies: structuredClone(shell.safety.copies[args.packId as string] ?? []),
          current: structuredClone(shell.safety.current),
        };
      case 'previous_copy_restore': {
        shell.safety.calls.push({ command, args });
        const packId = args.packId as string;
        const copies = shell.safety.copies[packId] ?? [];
        const chosen = copies.find((copy) => copy.name === args.name);
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        if (!chosen) throw 'That copy is not there any more.';
        const undo = {
          name: '20261212T101500000Z',
          keptAt: '2026-12-12T10:15:00Z',
          why: 'back',
          counts: structuredClone(shell.safety.current),
          bytes: 80_000_000,
          extraBytes: 0,
          linked: true,
        };
        shell.safety.current = structuredClone(chosen.counts as Record<string, unknown>);
        shell.safety.copies[packId] = [undo, ...copies.filter((copy) => copy !== chosen)];
        return { wentBack: { undo: undo.name, counts: undo.counts }, listing: listing() };
      }
      case 'previous_copy_remove': {
        shell.safety.calls.push({ command, args });
        const packId = args.packId as string;
        const before = shell.safety.copies[packId] ?? [];
        shell.safety.copies[packId] =
          args.name === null ? [] : before.filter((copy) => copy.name !== args.name);
        return before.length - shell.safety.copies[packId].length;
      }
      case 'storage_measure':
        shell.safety.calls.push({ command, args });
        return structuredClone(shell.safety.storage);
      case 'storage_cancel':
        shell.safety.calls.push({ command, args });
        return null;
      case 'storage_leftovers':
        shell.safety.calls.push({ command, args });
        return structuredClone(shell.safety.leftovers);
      case 'storage_remove_leftovers': {
        shell.safety.calls.push({ command, args });
        const names = args.names as string[];
        const gone = shell.safety.leftovers.filter((left) => names.includes(left.name));
        shell.safety.leftovers = shell.safety.leftovers.filter(
          (left) => !names.includes(left.name),
        );
        return { freed: gone.reduce((sum, left) => sum + left.bytes, 0), kept: [] };
      }
      case 'offline_copy_remove':
        shell.safety.calls.push({ command, args });
        shell.safety.storage = { ...shell.safety.storage, offline: 0 };
        return 9_500_000;
      case 'offline_report_save': {
        if (shell.offline.reportDialog === 'closed') return null;
        const packId = args.packId as string;
        // Tauri rejects with the command's error value, a string.
        if (shell.offline.reportDialog === 'fails') {
          // eslint-disable-next-line @typescript-eslint/only-throw-error
          throw 'Could not save lq-offline-report.zip: the disk is full.';
        }
        if (!shell.offline.held[packId]) {
          // eslint-disable-next-line @typescript-eslint/only-throw-error
          throw 'This game keeps no offline copy of its site.';
        }
        shell.offline.reports = [
          ...(shell.offline.reports ?? []),
          {
            packId,
            suggestedName: args.suggestedName as string,
            ask: args.ask as Record<string, unknown>,
          },
        ];
        return { name: args.suggestedName as string, files: 14, leftOut: 238, bytes: 812_345 };
      }
      case 'offline_site_window_close': {
        shell.offline.calls.push({ command: 'closeWindow' });
        const open = shell.offline.window;
        shell.offline.window = null;
        return { closed: open !== null, packId: open?.packId ?? null, url: open?.url ?? null };
      }
      case 'library_save_import': {
        const request = args.request as {
          packId: string;
          importer: { id: string; title: string };
          sourceKey: string;
          pageUrl: string;
          importedAt: string;
          mapId?: string;
          pageData: string;
          files: Record<string, string>;
          pictures?: Record<string, string>;
          videoFiles?: { staged: string; file: string; to: string }[];
        };
        shell.videos.kept.push(...(request.videoFiles ?? []));
        shell.events.push({ what: 'save', url: request.pageUrl, at: Date.now() });
        await write(request.packId, request.files);
        if (request.pictures) {
          (shell.pictures[request.packId] ??= []).push(...Object.keys(request.pictures));
        }
        const kept = (sources[request.packId] ??= []);
        const at = kept.findIndex((source) => source.key === request.sourceKey);
        const source = {
          key: request.sourceKey,
          url: request.pageUrl,
          importedAt: request.importedAt,
          ...(request.mapId ? { mapId: request.mapId } : {}),
          data: request.pageData,
        };
        if (at >= 0) kept[at] = source;
        else kept.push(source);
        const manifest = JSON.parse(request.files['manifest.json']!) as {
          title: string;
          packVersion: string;
          source?: { pages: { url: string; mapId?: string; importedAt?: string }[] };
          personalUse?: unknown;
        };
        written[request.packId] = manifest.source?.pages ?? [];
        const listed = {
          id: request.packId,
          title: manifest.title,
          url: `http://atlas-pack.localhost/${request.packId}/`,
          origin: 'maps-folder',
          path: `/maps/${request.packId}`,
          packVersion: manifest.packVersion,
          bundled: false,
          imported: { importerId: request.importer.id, importerTitle: request.importer.title },
          pages: (manifest.source?.pages ?? []).map((page) => ({
            url: page.url,
            mapId: page.mapId ?? null,
          })),
          // As the shell reads it: only `true` marks the game kept for personal use.
          personalUse: manifest.personalUse === true,
        };
        const count = (file: string) => {
          try {
            return (JSON.parse(request.files[file] ?? '[]') as unknown[]).length;
          } catch {
            return 0;
          }
        };
        // Its pages, as the shell counts them: guides that are not one location's note.
        try {
          const guides = JSON.parse(request.files['guides.json'] ?? '[]') as {
            locationIds?: unknown[];
          }[];
          pagesOf[request.packId] = guides.filter(
            (guide) => (guide.locationIds?.length ?? 0) !== 1,
          ).length;
        } catch {
          // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
          delete pagesOf[request.packId];
        }
        contents[request.packId] = {
          maps: count('maps.json'),
          layers: count('layers.json'),
          locations: count('locations.json'),
          categories: count('categories.json'),
          regions: count('regions.json'),
          checklists: count('checklists.json'),
          guides: count('guides.json'),
        };
        const index = packs.findIndex((pack) => pack.id === request.packId);
        if (index >= 0) packs[index] = listed;
        else packs.push(listed);
        return listing();
      }
      case 'library_images_info':
        return { files: 0, bytes: 0, downloading: false };
      case 'library_delete_pack': {
        // The pack and everything kept with it go.
        const id = args.id as string;
        shell.events.push({ what: 'delete', url: id, at: Date.now() });
        const index = packs.findIndex((pack) => pack.id === id);
        if (index >= 0) packs.splice(index, 1);
        /* eslint-disable @typescript-eslint/no-dynamic-delete */
        delete sources[id];
        delete contents[id];
        delete pagesOf[id];
        delete written[id];
        delete shell.pictures[id];
        /* eslint-enable @typescript-eslint/no-dynamic-delete */
        return { complete: true };
      }
      case 'library_pack_details': {
        // The demo pack that comes with the app, or a pack written here.
        const id = args.id as string;
        return {
          pack: { id, title: id, packVersion: '1.0.0', schemaVersion: 1, attribution: [] },
          source: written[id]
            ? { kind: 'web-pages', pages: written[id] }
            : { kind: 'app', pages: [] },
          contents: contents[id] ?? {
            maps: 2,
            layers: 3,
            locations: 5000,
            categories: 4,
            regions: 0,
            checklists: 1,
            guides: 1,
          },
          // The demo's one guide is a page of its own, not a location's note.
          pages: pagesOf[id] ?? (contents[id] ? undefined : 1),
          layers: [],
          detail: null,
          imagesAt: null,
          archive: false,
          packFile: null,
        };
      }
      case 'packfile_options': {
        // Export is not offered here: this stand-in writes no pack files.
        const listed = packs.find((pack) => pack.id === args.id);
        return {
          packId: args.id,
          title: listed?.title ?? '',
          exportable: false,
          reason: 'This stand-in shell writes no pack files.',
          details: [],
          wholeLayers: [],
          defaultNames: { overview: '', standard: '', full: '' },
          downloading: false,
        };
      }
      case 'kept_packs_status':
        shell.keptPacks.calls.push(command);
        return structuredClone(shell.keptPacks.status);
      case 'kept_packs_choose_folder': {
        const kept = shell.keptPacks;
        kept.calls.push(command);
        if (!kept.pick) return null;
        Object.assign(kept.status, {
          on: true,
          folder: kept.pick,
          folderIsDefault: false,
          folderChosen: true,
        });
        return keptPacks();
      }
      case 'kept_packs_set': {
        const choice = args.choice as { on: boolean; schedule: string; videos: boolean };
        shell.keptPacks.calls.push(
          `${command} ${choice.on ? 'on' : 'off'} ${choice.schedule}${choice.videos ? ' with videos' : ''}`,
        );
        Object.assign(shell.keptPacks.status, choice);
        return keptPacks();
      }
      case 'kept_packs_write_again': {
        const kept = shell.keptPacks;
        kept.calls.push(`${command} ${String(args.id)}`);
        kept.games = kept.games.map((game) =>
          game.id === args.id ? { ...game, state: 'up-to-date', reason: null } : game,
        );
        return keptPacks();
      }
      case 'kept_packs_write_all':
      case 'kept_packs_cancel':
        shell.keptPacks.calls.push(command);
        return keptPacks();
      case 'kept_packs_reveal':
        shell.keptPacks.calls.push(command);
        return null;
      case 'library_old_folders':
        // The settings of an app without downloads: no old folders here.
        return { mapsFolder: '/maps', siteReader: false, folders: [], madeHere: [] };
      case 'made_pack_mine_offer':
        // No pack file of a map made in the app here: never an offer.
        return null;
      case 'made_pack_plan':
      case 'made_pack_write':
      case 'made_pack_open_plan':
      case 'made_pack_open':
      case 'made_pack_close':
      case 'made_pack_mine_take':
      case 'import_folder_pick': {
        shell.gameFolder.calls.push(command);
        const picked = shell.gameFolder.pick;
        return picked ? { token: 'folder-1', name: picked.name } : null;
      }
      case 'import_folder_list': {
        const files = shell.gameFolder.pick?.files ?? {};
        const path = typeof args.path === 'string' ? args.path : '';
        shell.gameFolder.calls.push(`${command} ${path}`);
        const prefix = path === '' ? '' : `${path}/`;
        const entries = new Map<string, { name: string; folder: boolean; size: number }>();
        for (const [file, text] of Object.entries(files)) {
          if (!file.startsWith(prefix)) continue;
          const rest = file.slice(prefix.length);
          const cut = rest.indexOf('/');
          const name = cut < 0 ? rest : rest.slice(0, cut);
          if (!entries.has(name)) {
            entries.set(name, { name, folder: cut >= 0, size: cut >= 0 ? 0 : text.length });
          }
        }
        return [...entries.values()].sort((a, b) => a.name.localeCompare(b.name));
      }
      case 'import_folder_read': {
        const path = typeof args.path === 'string' ? args.path : '';
        shell.gameFolder.calls.push(`${command} ${path}`);
        const text = shell.gameFolder.pick?.files[path];
        // Tauri rejects with the command's error value, a string.
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        if (text === undefined) throw 'That file is not in the folder.';
        return new TextEncoder().encode(text);
      }
      case 'import_folder_close':
        shell.gameFolder.calls.push(command);
        return null;
      case 'import_keep_model': {
        shell.gameFolder.calls.push(command);
        return `local-${shell.gameFolder.calls.filter((c) => c === command).length}`;
      }
      case 'import_build_scene': {
        const request = args.request as { folder: string; floors?: { id: string }[] };
        shell.gameFolder.calls.push(`${command} ${request.folder}`);
        await new Promise((resolve) => setTimeout(resolve, shell.gameFolder.buildMs));
        const floors =
          (request.floors?.length ?? 0) >= 2 ? request.floors!.map((f) => f.id) : ['all'];
        return {
          ok: true,
          scene: {
            axes: ['+x', '+y', '+z'],
            heights: [-2, 6],
            cells: [
              {
                id: '0-0',
                bounds: [-20, -20, 20, 20],
                lods: [{ level: 0, file: `scene/${request.folder}/0-0/lod0.glb`, triangles: 12 }],
              },
            ],
          },
          rendered: {
            width: 400,
            height: 400,
            worldTransform: { a: 0.1, b: 0, c: 0, d: -0.1, e: -20, f: 20 },
            layers: floors.map((id) => ({
              id,
              url: `tiles/${request.folder}/${id}/{z}/{x}/{y}.png`,
              minZoom: 0,
              maxZoom: 1,
              tileSize: 256,
            })),
          },
          triangles: 12,
          warnings: [],
          problem: null,
          message: null,
        };
      }
      case 'import_reuse_model':
        // This stand-in keeps no models: a build again finds none kept.
        shell.gameFolder.calls.push(command);
        return null;
      case 'import_discard_scenes':
        shell.gameFolder.calls.push(command);
        return null;
      case 'made_pack_mine_choose':
        // Tauri rejects with the command's error value, a string.
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw 'This stand-in shell writes no pack files.';
      case 'tiles_plan':
        if (shell.tiles.on) {
          return {
            packId: args.packId as string,
            options: [{ detail: 'standard', installed: false }],
            recommended: 'standard',
            unfinished: null,
            job: null,
            busyWith: null,
            queue: [],
          };
        }
        // Tauri rejects with the command's error value, a string.
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw `Unknown command ${command}`;
      case 'photos_set_paces':
        // The pace of each site's pictures, from the rules files in force: no download here.
        return null;
      case 'tiles_start':
        if (shell.tiles.on) {
          shell.tiles.started.push({
            packId: args.packId as string,
            detail: args.detail as string,
          });
          return null;
        }
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw `Unknown command ${command}`;
      default:
        // Tauri rejects with the command's error value, a string.
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw `Unknown command ${command}`;
    }
  };
  (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
    invoke,
    transformCallback,
  };
}

/** Lists the demo importer in `config.json`, serves it, and serves the packs the fake shell writes. */
export async function setUp(
  page: Page,
  downloads = DOWNLOADS_BUILD,
  {
    wiki = null,
    others = null,
    listed = [],
    background = false,
    companion = false,
    packsFolder = false,
    served = {},
    steamLaunch = null,
    steam = null,
    exit = false,
    pages = {},
    importers = [],
    updates = null,
    siteFiles = {},
  }: {
    wiki?: WikiSite | null;
    /** Wikis no importer knows, by host, read by the "Other wikis" importer (a general reader). */
    others?: Record<string, WikiSite> | null;
    /** Packs the shell lists from the start, as it lists packs in the maps folder (`ListedPack`). */
    listed?: Record<string, unknown>[];
    /** The shell offers "Atlas in the background" (the app without downloads on Windows). */
    background?: boolean;
    /**
     * The shell offers "Keep on top", see-through and click-through (as on
     * Windows), or (`'linux'`) see-through only, with why.
     */
    companion?: boolean | 'linux';
    /** The shell lists the packs folder, which can be changed (see {@link MockShell.packsFolder}). */
    packsFolder?: boolean;
    /**
     * The shell runs on Linux and gives the Steam launch line it built
     * (`DesktopInfo::steam_launch`, see the shell's `linux.rs`).
     */
    steamLaunch?: Record<string, string> | null;
    /**
     * The shell offers "Atlas in Steam" (`DesktopInfo::steam`), and this is
     * what `steam_status` answers first (a `SteamStatus`).
     */
    steam?: Record<string, unknown> | null;
    /** The shell offers "Exit Atlas" whatever the settings (`DesktopInfo::exit`, on Linux). */
    exit?: boolean;
    /**
     * Files the pack protocol serves, by pack id (or `_picked/<token>`) and
     * name, read in parts as the shell serves them (`Range`, `206`).
     */
    served?: Record<string, Record<string, Buffer | string>>;
    /** Made-up pages answered as HTML by `import_fetch`, by address (no fragment), on sites of their own. */
    pages?: Record<string, string>;
    /** More made-up importers the build lists, each module's source given. */
    importers?: { id: string; title: string; source: string }[];
    /**
     * How the shell says this copy updates (`DesktopInfo::updates`), and the
     * system it runs on; see {@link MockShell.updates} for its answers.
     */
    updates?: { way: Record<string, unknown>; platform: string } | null;
    /** Rules files of the person's in the Sites folder from the start, by name. */
    siteFiles?: Record<string, string>;
  } = {},
) {
  const packs: Record<string, Record<string, string>> = {};
  await page.exposeFunction('__writePack', (id: string, files: Record<string, string>) => {
    packs[id] = files;
  });
  await page.exposeFunction('__writePackFiles', (id: string, files: Record<string, string>) => {
    const before = packs[id] ?? {};
    const manifest = JSON.parse(before['manifest.json'] ?? '{}') as Record<string, unknown>;
    const videos = JSON.parse(files['videos.json'] ?? '[]') as { pageLinks?: string[] }[];
    if (videos.some((video) => video.pageLinks)) manifest.pageVideos = true;
    packs[id] = {
      ...before,
      ...files,
      'manifest.json': `${JSON.stringify(manifest, null, 2)}\n`,
    };
  });
  const importer = await readFile(IMPORTER, 'utf8');
  const wikiImporter = wiki?.inWindow
    ? windowedWikiImporter(await readFile(WIKI_IMPORTER, 'utf8'))
    : await readFile(WIKI_IMPORTER, 'utf8');
  const otherWikis = await readFile(OTHER_WIKIS_IMPORTER, 'utf8');
  await page.route('**/config.json', async (route) => {
    const response = await route.fetch();
    const config = (await response.json()) as Record<string, unknown>;
    await route.fulfill({
      json: {
        ...config,
        importers: [
          {
            id: 'demo-maps',
            title: 'Demo map site',
            description: 'Reads the made-up demo map site.',
            version: '1.0.0',
            module: 'importers/demo-maps.js',
          },
          ...(wiki
            ? [
                {
                  id: 'example-wiki',
                  title: 'Example Wiki',
                  description: 'Reads the made-up Example Wiki.',
                  version: '1.0.0',
                  module: 'importers/example-wiki.js',
                },
              ]
            : []),
          ...importers.map(({ id, title }) => ({
            id,
            title,
            description: `Reads made-up pages (${title}).`,
            version: '1.0.0',
            module: `importers/${id}.js`,
          })),
          ...(others
            ? [
                {
                  id: 'other-wikis',
                  title: 'Other wikis',
                  description: 'Reads made-up wikis this app does not know.',
                  version: '1.0.0',
                  module: 'importers/other-wikis.js',
                },
              ]
            : []),
        ],
      },
    });
  });
  await page.route('**/importers/demo-maps.js', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: importer }),
  );
  await page.route('**/importers/example-wiki.js', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: wikiImporter }),
  );
  await page.route('**/importers/other-wikis.js', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: otherWikis }),
  );
  for (const { id, source } of importers) {
    await page.route(`**/importers/${id}.js`, (route) =>
      route.fulfill({ contentType: 'text/javascript', body: source }),
    );
  }
  await page.route(`${PACKS}**`, (route) => {
    const [, id = '', name = ''] =
      /^\/([^/]+)\/(.+)$/.exec(new URL(route.request().url()).pathname) ?? [];
    const path = new URL(route.request().url()).pathname;
    const file = Object.entries(served).find(([pack]) => path.startsWith(`/${pack}/`));
    if (file) return serveFile(route, file[1][path.slice(file[0].length + 2)]);
    const body = packs[id]?.[name];
    const headers = { 'access-control-allow-origin': '*' };
    return body === undefined
      ? route.fulfill({ status: 404, headers, body: 'not found' })
      : route.fulfill({ headers, contentType: 'application/json', body });
  });
  await page.clock.install();
  await page.addInitScript(installFakeShell, {
    worlds: WORLDS,
    downloads,
    wiki,
    others: others ?? {},
    pages,
    listed,
    background,
    companion,
    packsFolder,
    steamLaunch,
    steam,
    exit,
    updates,
    siteFiles,
  });
  await page.goto('./');
  await expect(page.getByTestId('marker-count')).toHaveText('5,000');
}

/** Answers a request for a file the pack protocol serves, a part of it when a range is asked for. */
function serveFile(route: Route, file: Buffer | string | undefined) {
  const headers: Record<string, string> = {
    'access-control-allow-origin': '*',
    'access-control-expose-headers': 'Accept-Ranges, Content-Length, Content-Range',
    'accept-ranges': 'bytes',
  };
  if (route.request().method() === 'OPTIONS') {
    return route.fulfill({
      status: 204,
      headers: { ...headers, 'access-control-allow-headers': 'Range' },
    });
  }
  if (file === undefined) return route.fulfill({ status: 404, headers, body: 'not found' });
  const body = typeof file === 'string' ? Buffer.from(file) : file;
  const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range ?? '');
  if (!range) return route.fulfill({ headers, body });
  const start = Number(range[1]);
  const end = range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
  if (start > end) {
    return route.fulfill({
      status: 416,
      headers: { ...headers, 'content-range': `bytes */${body.length}` },
    });
  }
  return route.fulfill({
    status: 206,
    headers: { ...headers, 'content-range': `bytes ${start}-${end}/${body.length}` },
    body: body.subarray(start, end + 1),
  });
}

/** Changes the stand-in of "Atlas in the background" (see {@link MockShell.background}). */
export const setBackground = (
  page: Page,
  change: { taken?: string[]; startFails?: string | null },
) =>
  page.evaluate((change) => {
    Object.assign((window as unknown as { __mockShell: MockShell }).__mockShell.background, change);
  }, change);

export const mock = (page: Page) =>
  page.evaluate(() => (window as unknown as { __mockShell: MockShell }).__mockShell);

/**
 * The Example Wiki's importer with its pages (not its contents) opened in a
 * window (`fetch.inWindow`), as for a site that shows its pages only to a
 * person. The fake shell hands over the data itself, so the reader is never run.
 */
function windowedWikiImporter(source: string): string {
  const fetchPart = `  fetch: {
    addresses: (url) => (isPage(url) ? [url.trim()] : []),
  },`;
  if (!source.includes(fetchPart))
    throw new Error('The Example Wiki importer changed: update fakeShell.ts.');
  return source.replace(
    fetchPart,
    `  fetch: {
    addresses: (url) => (isPage(url) ? [url.trim()] : []),
    inWindow: (url) => isPage(url),
  },
  pageReader: '() => null',`,
  );
}

/** The person goes to `url` in the window opened for browsing, as they would by a link. */
export const browseTo = (page: Page, url: string) =>
  page.evaluate((url) => {
    (window as unknown as { __browseTo: (url: string) => void }).__browseTo(url);
  }, url);

/** The file the person chooses at the next "Add a rules file…". */
export const pickSiteFile = (page: Page, file: { name: string; text: string }) =>
  page.evaluate((file) => {
    (window as unknown as { __mockShell: MockShell }).__mockShell.sites.pick = file;
  }, file);

/** The page the person chooses at the next "Try on a saved page…". */
export const pickSavedPage = (page: Page, saved: { name: string; text: string }) =>
  page.evaluate((saved) => {
    (window as unknown as { __mockShell: MockShell }).__mockShell.sites.page = saved;
  }, saved);

/** Changes the stand-in of the packs folder (see {@link MockShell.packsFolder}). */
export const setPacksFolder = (page: Page, change: Partial<MockShell['packsFolder']>) =>
  page.evaluate((change) => {
    Object.assign(
      (window as unknown as { __mockShell: MockShell }).__mockShell.packsFolder,
      change,
    );
  }, change);

/** The folder the person chooses in the next folder dialog of the kept packs, and the games listed. */
export const setKeptPacks = (
  page: Page,
  {
    status,
    ...kept
  }: {
    pick?: string | null;
    games?: Record<string, unknown>[];
    /** Changes to what `kept_packs_status` answers, sent with the next answer. */
    status?: Partial<KeptPacksState>;
  },
) =>
  page.evaluate(
    ({ kept, status }) => {
      const shell = (window as unknown as { __mockShell: MockShell }).__mockShell.keptPacks;
      Object.assign(shell, kept);
      Object.assign(shell.status, status ?? {});
    },
    { kept, status },
  );

/** Sends an event of the shell to the app (see `eventListener` of `src/desktop.ts`). */
export const emitShellEvent = (page: Page, event: string, payload: unknown) =>
  page.evaluate(
    ([event, payload]) => {
      (window as unknown as { __fakeEmit: (event: string, payload: unknown) => void }).__fakeEmit(
        event,
        payload,
      );
    },
    [event, payload] as const,
  );

export const setMock = (
  page: Page,
  patch: Partial<
    Pick<
      MockShell,
      | 'hold'
      | 'close'
      | 'check'
      | 'lag'
      | 'extra'
      | 'slowSources'
      | 'styleTexts'
      | 'gameFolder'
      | 'tiles'
      | 'wikiEdits'
    >
  >,
) =>
  page.evaluate((patch) => {
    Object.assign((window as unknown as { __mockShell: MockShell }).__mockShell, patch);
  }, patch);

export const url = (world: string, map: string) => `${SITE}/${world}/${map}`;

export async function paste(page: Page, text: string) {
  // The address box of the Add screen, in the Import workspace.
  const box = page.getByTestId('add-map-url');
  if (!(await box.isVisible())) {
    if (!(await page.getByTestId('section-add').isVisible())) {
      await page.getByTestId('workspace-import').click();
    }
    await page.getByTestId('section-add').click();
    if (!(await box.isVisible())) await page.getByTestId('add-way-one').click();
  }
  await box.fill(text);
}

export const rows = (page: Page) => page.getByTestId('add-map-run-page');

export async function expectStates(page: Page, states: string[]) {
  await expect(rows(page)).toHaveCount(states.length);
  for (const [i, state] of states.entries()) {
    await expect(rows(page).nth(i)).toHaveAttribute('data-state', state);
  }
}

/** The pages opened, in order, and checks that each was closed before the next opened, with the pause between. */
export async function openedPages(page: Page): Promise<string[]> {
  const { events } = await mock(page);
  const opened: string[] = [];
  let lastClose: number | null = null;
  let open: string | null = null;
  for (const event of events) {
    if (event.what === 'open') {
      expect(open, `${event.url} opened while ${open} was open`).toBeNull();
      if (lastClose !== null) expect(event.at - lastClose).toBeGreaterThanOrEqual(3000);
      open = event.url;
      opened.push(event.url!);
    } else if (event.what === 'close' && open) {
      lastClose = event.at;
      open = null;
    }
  }
  return opened;
}

/** Errors on the page, other than packs the fake shell has not written. */
export const realErrors = (errors: string[]) =>
  errors.filter((e) => !/Failed to load resource.*404/.test(e));
