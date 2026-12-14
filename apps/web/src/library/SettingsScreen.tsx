import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { VideoToolsSettings } from '../components/VideoTools';
import { UiIcon, type UiIconName } from '../components/icons';
import { ProblemReportSetting } from '../components/ProblemReport';
import { sitesOffered } from '../features';
import { openSiteRules, workspacesOffered } from '../state/libraryView';
import { showSettingsTopic, useSettingsTopic, type SettingsTopic } from '../state/settingsView';
import { useAtlas } from '../state/store';
import { ProgressTools } from '../touch/DesktopTools';
import { Settings } from '../touch/GamesScreen';
import { AddingSettings, FindingSites } from './AddingSettings';
import { AnswerSettings } from './AnswerSettings';
import { BackgroundSettings } from './BackgroundSettings';
import { ExitButton } from './ExitAtlas';
import { KeptPacks } from './KeptPacks';
import { OldFolders } from './OldFolders';
import { PreviousCopiesSetting } from './SafetySettings';
import { SitesSettings } from './SitesSettings';
import { SteamLaunchSettings } from './SteamLaunchSettings';
import { SteamShortcutSettings } from './SteamShortcutSettings';
import { ActivityLogSetting, DownloadSpeed, Locations, MapsFolder } from './StorageSettings';
import { UpdateSettings } from './UpdateSettings';
import '../styles/library.css';
import '../styles/importer.css';

interface Topic {
  id: SettingsTopic;
  group: 'The app' | 'Importing' | 'Help';
  label: string;
  icon: UiIconName;
  /** Words the search finds it by, besides its own text. */
  words: string;
}

const TOPICS: readonly Topic[] = [
  {
    id: 'look',
    group: 'The app',
    label: 'Look and controls',
    icon: 'palette',
    words: 'theme dark light layout keys controls progress',
  },
  {
    id: 'folders',
    group: 'The app',
    label: 'Folders',
    icon: 'folder',
    words: 'maps folder packs folder other folders location old',
  },
  {
    id: 'background',
    group: 'The app',
    label: 'Background and Steam',
    icon: 'power',
    words: 'tray hotkey start with windows steam shortcut',
  },
  {
    id: 'updates',
    group: 'The app',
    label: 'Updates',
    icon: 'recenter',
    words: 'new version update check',
  },
  {
    id: 'adding',
    group: 'Importing',
    label: 'Adding',
    icon: 'plus',
    words: 'defaults follow links pictures licence jobs at once pack file earlier copies go back',
  },
  {
    id: 'answers',
    group: 'Importing',
    label: 'Refusals and errors',
    icon: 'details',
    words: 'answers codes 403 404 429 500 retry skip pause stop person check',
  },
  {
    id: 'downloads',
    group: 'Importing',
    label: 'Downloads',
    icon: 'download',
    words: 'speed photos size video tools',
  },
  {
    id: 'finding',
    group: 'Importing',
    label: 'Finding a game',
    icon: 'search',
    words: 'find by name sites list',
  },
  {
    id: 'packs',
    group: 'Importing',
    label: 'Pack files kept',
    icon: 'cube',
    words: 'atlaspack kept written',
  },
  {
    id: 'sites',
    group: 'Importing',
    label: 'Site rules',
    icon: 'filters',
    words: 'rules file site pause ways',
  },
  {
    id: 'log',
    group: 'Help',
    label: 'Activity log',
    icon: 'bullets',
    words: 'log what happened copy problem report crash error send',
  },
  { id: 'about', group: 'Help', label: 'About', icon: 'details', words: 'version name' },
];

const GROUPS = ['The app', 'Importing', 'Help'] as const;

/**
 * Settings, in the desktop app: a menu at the side in three groups (the
 * app, importing, help), a search over them, and one topic on screen at a
 * time. A topic with nothing to show in this app (Atlas in the background
 * outside Windows, say) is left out of the menu. It is a section of its own.
 * Its head has "Exit Atlas" where the window may give no other way to end
 * it (see `ExitAtlas.tsx`).
 */
export function SettingsScreen() {
  const app = useAtlas((s) => s.app);
  const sites = useAtlas((s) => __ATLAS_DOWNLOADS__ && sitesOffered(s));
  const workspaces = useAtlas(workspacesOffered);
  const chosen = useSettingsTopic((s) => s.topic);
  const [query, setQuery] = useState('');
  const body = useRef<HTMLDivElement>(null);
  /** The topics that hold something in this app, and the text of each, for the search. */
  const [held, setHeld] = useState<Partial<Record<SettingsTopic, string>>>({});

  // What each topic holds is known once it is drawn: read after every draw, kept when it changes.
  useLayoutEffect(() => {
    const root = body.current;
    if (!root) return;
    const read = () => {
      const next: Partial<Record<SettingsTopic, string>> = {};
      for (const panel of root.querySelectorAll<HTMLElement>('[data-topic]')) {
        if (panel.childElementCount > 0) {
          next[panel.dataset.topic as SettingsTopic] = panel.textContent.toLowerCase();
        }
      }
      setHeld((before) =>
        Object.keys(next).length === Object.keys(before).length &&
        Object.entries(next).every(([key, text]) => before[key as SettingsTopic] === text)
          ? before
          : next,
      );
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
    };
  }, []);

  const words = query.trim().toLowerCase();
  const listed = TOPICS.filter(
    (topic) =>
      (topic.id === 'sites' ? sites && workspaces : held[topic.id] !== undefined) &&
      (!words ||
        topic.label.toLowerCase().includes(words) ||
        topic.words.includes(words) ||
        (held[topic.id]?.includes(words) ?? false)),
  );
  const panels = listed.filter((topic) => topic.id !== 'sites');
  // A search that leaves out the topic chosen shows its first match.
  const current = panels.find((topic) => topic.id === chosen)?.id ?? panels[0]?.id ?? null;
  useEffect(() => {
    body.current?.scrollTo({ top: 0 });
  }, [current]);

  const panel = (id: SettingsTopic, children: ReactNode) => (
    <div
      className="settings-topic"
      data-topic={id}
      data-testid={`settings-topic-${id}`}
      hidden={current !== id}
    >
      {children}
    </div>
  );
  return (
    <section
      className="library-settings settings-screen"
      aria-label="Settings"
      data-testid="settings-screen"
      data-topic={current ?? undefined}
    >
      <nav className="settings-menu" aria-label="Settings topics">
        <h1>Settings</h1>
        <label className="imp-find">
          <UiIcon name="search" size={16} />
          <span className="visually-hidden">Find a setting</span>
          <input
            type="search"
            placeholder="Find a setting"
            data-testid="settings-find"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
            }}
          />
        </label>
        <div className="settings-menu-list touch-scroll">
          {GROUPS.map((group) => {
            const topics = listed.filter((topic) => topic.group === group);
            if (topics.length === 0) return null;
            return (
              <div key={group} className="settings-menu-group">
                <h2 className="imp-cap">{group}</h2>
                {topics.map((topic) => (
                  <button
                    key={topic.id}
                    type="button"
                    className="settings-menu-item"
                    aria-current={topic.id === current ? 'page' : undefined}
                    data-testid={`settings-menu-${topic.id}`}
                    onClick={() => {
                      if (topic.id === 'sites') {
                        openSiteRules();
                        return;
                      }
                      setQuery('');
                      showSettingsTopic(topic.id);
                    }}
                  >
                    <UiIcon name={topic.icon} size={18} />
                    <span>{topic.label}</span>
                    {topic.id === 'sites' ? <UiIcon name="forward" size={14} /> : null}
                  </button>
                ))}
              </div>
            );
          })}
          {listed.length === 0 ? (
            <p className="imp-empty" data-testid="settings-none">
              No setting matches.
            </p>
          ) : null}
        </div>
        <div className="settings-menu-foot">
          <ExitButton place="settings" />
        </div>
      </nav>
      <div className="library-settings-body settings-body touch-scroll" data-scroll-root ref={body}>
        {panel(
          'look',
          <div className="settings-group settings-group-general">
            <Settings withLog={false} />
            <ProgressTools />
          </div>,
        )}
        {panel(
          'folders',
          <>
            <MapsFolder />
            <Locations />
            <OldFolders />
          </>,
        )}
        {panel(
          'background',
          <>
            <BackgroundSettings />
            <SteamShortcutSettings />
            <SteamLaunchSettings />
          </>,
        )}
        {panel('updates', <UpdateSettings />)}
        {panel(
          'adding',
          __ATLAS_DOWNLOADS__ ? (
            <>
              <AddingSettings />
              <PreviousCopiesSetting />
            </>
          ) : null,
        )}
        {panel('answers', __ATLAS_DOWNLOADS__ ? <AnswerSettings /> : null)}
        {panel(
          'downloads',
          <>
            <DownloadSpeed />
            {__ATLAS_DOWNLOADS__ ? <VideoToolsSettings /> : null}
          </>,
        )}
        {panel('finding', __ATLAS_DOWNLOADS__ ? <FindingSites standalone /> : null)}
        {panel('packs', __ATLAS_DOWNLOADS__ ? <KeptPacks /> : null)}
        {panel(
          'log',
          <>
            <ActivityLogSetting />
            <ProblemReportSetting />
          </>,
        )}
        {panel(
          'about',
          <section className="settings-group" aria-label="About">
            <h2 className="settings-group-title">About</h2>
            <p className="app-version" data-testid="app-version">
              {app?.name ?? 'Atlas'}
              {app?.version ? ` ${app.version}` : ''}
            </p>
          </section>,
        )}
        {/* Without the Import workspace, site rules stay a part of Settings. */}
        {__ATLAS_DOWNLOADS__ && sites && !workspaces ? <SitesSettings /> : null}
      </div>
    </section>
  );
}
