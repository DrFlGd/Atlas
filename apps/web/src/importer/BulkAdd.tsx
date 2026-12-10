import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { useKept } from '../state/keptState';
import { UiIcon } from '../components/icons';
import { sitesOffered } from '../features';
import { useAdding, usedAdding } from '../state/addingDefaults';
import { FOLLOW_CHOICES, isFollowLinks, type FollowLinks } from '../state/followLinks';
import {
  addBulkJobs,
  bulkFromList,
  bulkFromText,
  listSites,
  type BulkCandidate,
} from '../state/importJobs';
import { showImportPane } from '../state/libraryView';
import { WAY_WORDS, atOnceWords, hostOf, pauseWords, useSiteFacts } from '../state/siteFacts';
import { openSiteSetup } from '../state/siteSetup';
import { localDay } from '../state/packFile';
import { useAtlas } from '../state/store';
import { Card, Chip, Heading, InfoTip, Switch } from './ui';

/**
 * Several imports made at once (see `addBulkJobs` in `state/importJobs.ts`):
 * a list of addresses, checked and sorted by site before anything is read
 * ({@link BulkAddresses}), and a site's own list of games, maps, wikis and
 * guides, to tick ({@link SiteList}). Each address ticked becomes a job in
 * Downloads.
 */

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString('en')} ${count === 1 ? one : many}`;

type Site = Awaited<ReturnType<typeof listSites>>[number];

/** The candidates of one site, in the order given. */
interface SiteGroup {
  site: string;
  title: string;
  candidates: BulkCandidate[];
  usable: BulkCandidate[];
}

function bySite(candidates: readonly BulkCandidate[]): SiteGroup[] {
  const groups = new Map<string, SiteGroup>();
  for (const one of candidates) {
    let group = groups.get(one.site);
    if (!group) {
      group = { site: one.site, title: one.importerTitle ?? one.site, candidates: [], usable: [] };
      groups.set(one.site, group);
    }
    group.candidates.push(one);
    if (one.kind !== null) group.usable.push(one);
  }
  // Sites that can be added first; a site with no rules file last.
  return [...groups.values()].sort(
    (a, b) => Number(a.usable.length === 0) - Number(b.usable.length === 0),
  );
}

/** What a site's addresses are, in a few words: "5 map pages", "2 wikis or guides". */
function whatOf(group: SiteGroup): string {
  const games = group.usable.filter((one) => one.kind === 'games').length;
  const pages = group.usable.length - games;
  const words = [
    pages > 0 ? plural(pages, 'address', 'addresses') : '',
    games > 0 ? plural(games, 'game’s maps', 'games’ maps') : '',
  ].filter(Boolean);
  return words.length > 0
    ? words.join(', ')
    : plural(group.candidates.length, 'address', 'addresses');
}

/** What each job does when its pages are read: how far links are followed, and the pack file. */
function ForEachOne({
  follow,
  setFollow,
  autoPack,
  setAutoPack,
  title,
}: {
  follow: FollowLinks;
  setFollow: (follow: FollowLinks) => void;
  autoPack: boolean;
  setAutoPack: (on: boolean) => void;
  title: string;
}) {
  const id = useId();
  return (
    <Card label={title} testId="bulk-jobs-options">
      <Heading level={2}>{title}</Heading>
      <div className="add-after-row">
        <label htmlFor={id} className="bulk-follow-label">
          <strong>Also read</strong>
        </label>
        <select
          id={id}
          className="select"
          data-testid="bulk-jobs-follow"
          value={follow}
          onChange={(event) => {
            const value = event.target.value;
            if (isFollowLinks(value)) setFollow(value);
          }}
        >
          {FOLLOW_CHOICES.map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.id === 'ticked' ? 'Only the page given' : choice.label}
            </option>
          ))}
        </select>
        <InfoTip label="About Also read">
          For a wiki or a guide: whether a job also reads the pages its page links to. A map page is
          read by itself.
        </InfoTip>
      </div>
      <div className="add-after-row">
        <Switch checked={autoPack} testId="bulk-jobs-autopack" onChange={setAutoPack}>
          <strong>Make a pack file</strong>
          <small>
            <span className="imp-mono">{`Game - Site - ${localDay()}.atlaspack`}</span>, when each
            job is done and its pictures are here.
          </small>
        </Switch>
        <InfoTip label="About the pack file">
          A pack file (.atlaspack) holds one map, wiki or guide for a game, to read in Atlas on
          another computer or on Android. It is written to the packs folder with the day in its
          name.
        </InfoTip>
      </div>
    </Card>
  );
}

/** The foot of both screens: what was ticked, in one line, and the two ways to go on. */
function BulkFoot({
  line,
  chosen,
  onDone,
  follow,
  autoPack,
}: {
  line: string;
  chosen: readonly BulkCandidate[];
  onDone: () => void;
  follow: FollowLinks;
  autoPack: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const add = (start: boolean) => {
    setBusy(true);
    void addBulkJobs(chosen, { follow, autoPack, start })
      .then(() => {
        onDone();
        showImportPane('downloads');
      })
      .finally(() => {
        setBusy(false);
      });
  };
  const jobs = plural(chosen.length, 'job', 'jobs');
  return (
    <footer className="page-foot">
      <span className="page-foot-line" data-testid="bulk-jobs-line">
        {line}
      </span>
      <button
        type="button"
        className="button button-large"
        data-testid="bulk-jobs-save"
        disabled={chosen.length === 0 || busy}
        title="Keeps the jobs in Downloads, not started; nothing is read now"
        onClick={() => {
          add(false);
        }}
      >
        Add to Downloads for later
      </button>
      <button
        type="button"
        className="button button-primary button-large"
        data-testid="bulk-jobs-add"
        disabled={chosen.length === 0 || busy}
        onClick={() => {
          add(true);
        }}
      >
        <UiIcon name="play" size={16} />
        {chosen.length === 0 ? 'Tick what to add' : `Make ${jobs} and start them`}
      </button>
    </footer>
  );
}

/** One site of the check: what it is, its rules file, how it runs, and its addresses to tick. */
function CheckRow({
  group,
  ticked,
  onTick,
}: {
  group: SiteGroup;
  ticked: ReadonlySet<string>;
  onTick: (url: string, on: boolean) => void;
}) {
  const sites = useAtlas((s) => __ATLAS_DOWNLOADS__ && sitesOffered(s));
  const first = group.candidates[0]!;
  const facts = useSiteFacts(first.url);
  const known = group.usable.length > 0;
  const host = hostOf(first.url);
  return (
    <li
      className={known ? 'bulk-site' : 'bulk-site bulk-site-need'}
      data-testid="bulk-site"
      data-site={group.site}
      data-known={known}
    >
      <div className="bulk-site-row">
        <span className="bulk-site-name">
          <span className="downloads-site-letter" aria-hidden="true">
            {known ? group.title.slice(0, 1).toUpperCase() : '?'}
          </span>
          <span>
            <strong>{known ? group.title : host}</strong>
            <small>{known ? host : 'Atlas has not seen this site'}</small>
          </span>
        </span>
        <span className="bulk-site-what">{whatOf(group)}</span>
        <span className="bulk-site-file">
          {known ? <Chip>Has a rules file</Chip> : <span className="muted">None yet</span>}
        </span>
        <span className="bulk-site-runs">
          {known && facts ? (
            <>
              <strong>{WAY_WORDS[facts.way]}</strong>
              <small>
                {atOnceWords(facts)}, {facts.pauseMs.toLocaleString('en')} ms
              </small>
            </>
          ) : known ? (
            <small>As its rules file says</small>
          ) : (
            <span className="muted">Left out until it has a file</span>
          )}
        </span>
        <span className="bulk-site-state">
          {known ? (
            <Chip tone="ok">
              <UiIcon name="check" size={14} /> Ready
            </Chip>
          ) : sites ? (
            <button
              type="button"
              className="button button-small button-need"
              data-testid="bulk-set-up"
              onClick={() => void openSiteSetup(first.url)}
            >
              Set up this site
            </button>
          ) : null}
        </span>
      </div>
      <ul className="bulk-site-pages">
        {group.candidates.map((one) => (
          <li key={one.url}>
            <label className="checkbox-row" data-testid="bulk-job-candidate">
              <input
                type="checkbox"
                disabled={one.kind === null}
                checked={one.kind !== null && ticked.has(one.url)}
                onChange={(event) => {
                  onTick(one.url, event.target.checked);
                }}
              />
              <span>
                {`${one.site}: ${one.title}`}
                {one.kind === 'games' ? ' (its maps)' : ''}
                {one.problem ? <span className="muted small"> {one.problem}</span> : null}
              </span>
            </label>
          </li>
        ))}
      </ul>
    </li>
  );
}

/** "How it will run": one track for each site, a block for each job, side by side. */
function HowItRuns({ groups }: { groups: readonly SiteGroup[] }) {
  const atOnce = useAdding((s) => s.defaults.jobsAtOnce);
  const running = groups.filter((group) => group.usable.length > 0);
  if (running.length === 0) return null;
  const most = Math.max(...running.map((group) => group.usable.length));
  return (
    <Card label="How it will run" testId="bulk-how-it-runs">
      <Heading
        level={2}
        line="Sites side by side, each at its own pace."
        infoLabel="About how jobs run"
        info={`Jobs on one site run one after another, at the pace its rules file sets. Up to ${atOnce} jobs on different sites run at once (Settings, Adding). You can change the order in Downloads at any time.`}
      >
        How it will run
      </Heading>
      <ul className="bulk-tracks">
        {running.map((group) => (
          <li key={group.site} className="bulk-track">
            <span className="bulk-track-name">{group.title}</span>
            <span className="bulk-track-line" aria-hidden="true">
              {group.usable.map((one, index) => (
                <span
                  key={one.url}
                  className={index % 2 === 0 ? 'bulk-track-job' : 'bulk-track-job bulk-track-job-b'}
                  style={{ flexGrow: 1, maxWidth: `${100 / most}%` }}
                />
              ))}
            </span>
            <span className="bulk-track-count">{plural(group.usable.length, 'job', 'jobs')}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** No address ticked: the first value of the ticks kept. */
const NONE_TICKED = new Set<string>();

/** Several addresses: pasted or loaded from a text file, then checked, sorted by site. */
export function BulkAddresses() {
  const id = useId();
  // Kept in a store: another way of adding, or a job starting, never loses them.
  const [text, setText] = useKept('several.text', '');
  const [candidates, setCandidates] = useKept<BulkCandidate[] | null>('several.candidates', null);
  const [ticked, setTicked] = useKept<Set<string>>('several.ticked', NONE_TICKED);
  const [follow, setFollow] = useKept<FollowLinks>('several.follow', 'ticked');
  const defaultPack = useAdding((s) => usedAdding(s).autoPack);
  const [autoPack, setAutoPack] = useKept<boolean | null>('several.autoPack', null);
  const lines = text.split('\n').filter((line) => line.trim()).length;
  const groups = useMemo(() => bySite(candidates ?? []), [candidates]);
  const usable = candidates?.filter((one) => one.kind !== null) ?? [];
  const chosen = usable.filter((one) => ticked.has(one.url));
  const unknown = groups.filter((group) => group.usable.length === 0).length;
  const check = () => {
    void bulkFromText(text).then((found) => {
      setCandidates(found);
      setTicked(new Set(found.filter((one) => one.kind !== null).map((one) => one.url)));
    });
  };
  const chosenSites = new Set(chosen.map((one) => one.site)).size;
  return (
    <div className="bulk" data-testid="bulk-jobs">
      <div className="page-body bulk-columns touch-scroll" data-scroll-root>
        <div className="bulk-side">
          <Card label="The addresses">
            <div className="bulk-head">
              <Heading level={2} line="One on each line.">
                <label htmlFor={id}>The addresses</label>
              </Heading>
              <label className="button button-small">
                <UiIcon name="folder" size={14} /> Open a list file…
                <input
                  type="file"
                  accept=".txt,.csv,text/plain"
                  className="visually-hidden"
                  data-testid="bulk-jobs-file"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void file.text().then(setText);
                    event.target.value = '';
                  }}
                />
              </label>
            </div>
            <textarea
              id={id}
              className="bulk-input"
              rows={10}
              spellCheck={false}
              placeholder="https://…"
              data-testid="bulk-jobs-addresses"
              value={text}
              onChange={(event) => {
                setText(event.target.value);
              }}
            />
            <div className="bulk-chips">
              {candidates ? (
                <>
                  <Chip tone="ok" testId="bulk-jobs-usable">
                    <UiIcon name="check" size={14} /> {usable.length} can be added
                  </Chip>
                  {unknown > 0 ? (
                    <Chip tone="need" testId="bulk-jobs-unknown">
                      {plural(unknown, 'site', 'sites')} Atlas has not seen
                    </Chip>
                  ) : null}
                </>
              ) : null}
              <span className="imp-grow" />
              <button
                type="button"
                className="button button-small button-primary"
                data-testid="bulk-jobs-list"
                disabled={!text.trim()}
                title="Sorts the addresses by site. Nothing is opened or read to make the list."
                onClick={check}
              >
                {candidates ? 'Check them again' : `Check ${plural(lines, 'address', 'addresses')}`}
              </button>
            </div>
          </Card>
          <ForEachOne
            title="For each one, when its pages are read"
            follow={follow}
            setFollow={setFollow}
            autoPack={autoPack ?? defaultPack}
            setAutoPack={setAutoPack}
          />
        </div>
        <div className="bulk-main">
          <Card label="The check" testId="bulk-check">
            <Heading
              level={2}
              line={
                candidates
                  ? 'Sorted by site. Nothing was opened to make this list.'
                  : 'Paste the addresses and press Check. Nothing is opened to make the list.'
              }
            >
              The check
            </Heading>
            {candidates && candidates.length > 0 ? (
              <>
                <div className="bulk-check-head" aria-hidden="true">
                  <span>Site</span>
                  <span>What</span>
                  <span>Rules file</span>
                  <span>How it runs</span>
                  <span />
                </div>
                <ul className="bulk-sites" data-testid="bulk-jobs-candidates">
                  {groups.map((group) => (
                    <CheckRow
                      key={group.site}
                      group={group}
                      ticked={ticked}
                      onTick={(url, on) => {
                        setTicked((now) => {
                          const next = new Set(now);
                          if (on) next.add(url);
                          else next.delete(url);
                          return next;
                        });
                      }}
                    />
                  ))}
                </ul>
              </>
            ) : candidates ? (
              <p className="imp-empty">No address was found in the text.</p>
            ) : null}
          </Card>
          {candidates ? (
            <HowItRuns
              groups={groups.map((group) => ({
                ...group,
                usable: group.usable.filter((one) => ticked.has(one.url)),
              }))}
            />
          ) : null}
        </div>
      </div>
      <BulkFoot
        line={
          candidates
            ? `${plural(chosen.length, 'address', 'addresses')} on ${plural(chosenSites, 'site', 'sites')}. Each becomes a job in Downloads.`
            : 'Nothing is read until you start the jobs.'
        }
        chosen={chosen}
        follow={follow}
        autoPack={autoPack ?? defaultPack}
        onDone={() => {
          setCandidates(null);
          setText('');
        }}
      />
    </div>
  );
}

/** "Read today at 9:02", "Read on 3 December". */
function readWhen(iso: string | null): string {
  if (!iso) return '';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const today = new Date();
  const sameDay = at.toDateString() === today.toDateString();
  return sameDay
    ? `List read today at ${at.toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' })}`
    : `List read on ${at.toLocaleDateString('en', { day: 'numeric', month: 'long' })}`;
}

/**
 * A site's whole list: the games, maps, wikis or guides a site lists, as
 * tiles to tick. The list kept from an earlier reading is used until the
 * person asks to read it again.
 */
export function SiteList({
  browse,
  reading = null,
  onReading,
}: {
  browse: ReactNode;
  /** What shows while the site's list is being read: its pages, and how to stop. */
  reading?: ReactNode;
  /** Told when the reading of a list starts and ends, so that this screen stays shown meanwhile. */
  onReading?: (on: boolean) => void;
}) {
  const [sites, setSites] = useState<Site[]>([]);
  // Kept in a store: another way of adding, or a job starting, never loses them.
  const [site, setSite] = useKept('list.site', '');
  const [candidates, setCandidates] = useKept<BulkCandidate[] | null>('list.candidates', null);
  const [ticked, setTicked] = useKept<Set<string>>('list.ticked', NONE_TICKED);
  const [query, setQuery] = useKept('list.query', '');
  const [only, setOnly] = useKept('list.only', false);
  const [follow, setFollow] = useKept<FollowLinks>('list.follow', 'ticked');
  const defaultPack = useAdding((s) => usedAdding(s).autoPack);
  const [autoPack, setAutoPack] = useKept<boolean | null>('list.autoPack', null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const library = useAtlas((s) => s.library?.packs);
  useEffect(() => {
    let live = true;
    listSites().then(
      (found) => {
        if (!live) return;
        setSites(found);
        setSite((now) => (now === '' ? (found[0]?.id ?? '') : now));
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [setSite]);
  const chosenSite = sites.find((one) => one.id === site);
  const facts = useSiteFacts(candidates?.[0]?.url ?? null);
  const fromList = async (again: boolean) => {
    setBusy(true);
    setProblem(null);
    onReading?.(true);
    try {
      const found = await bulkFromList(site, again);
      if ('problem' in found) setProblem(found.problem);
      else {
        setCandidates(found.candidates);
        // Nothing is ticked at first: a site's list can be long.
        setTicked(new Set());
      }
      setSites(await listSites());
    } finally {
      setBusy(false);
      onReading?.(false);
    }
  };
  const usable = candidates?.filter((one) => one.kind !== null) ?? [];
  const chosen = usable.filter((one) => ticked.has(one.url));
  const words = query.trim().toLowerCase();
  const shown = (candidates ?? []).filter(
    (one) => (!words || one.title.toLowerCase().includes(words)) && (!only || ticked.has(one.url)),
  );
  const titles = new Set((library ?? []).map((pack) => pack.title.toLowerCase()));
  const tick = (urls: readonly string[], on: boolean) => {
    setTicked((now) => {
      const next = new Set(now);
      for (const url of urls) {
        if (on) next.add(url);
        else next.delete(url);
      }
      return next;
    });
  };
  return (
    <div className="bulk" data-testid="bulk-jobs-sites">
      <div className="page-body bulk-columns bulk-columns-list touch-scroll" data-scroll-root>
        <div className="bulk-main">
          <div className="sitelist-bar">
            <span className="imp-cap">The site</span>
            {sites.length === 0 ? (
              <span className="muted" data-testid="bulk-jobs-no-sites">
                No site of this app gives a list of its own.
              </span>
            ) : (
              <span className="sitelist-sites" role="radiogroup" aria-label="The site">
                {sites.map((one) => (
                  <label
                    key={one.id}
                    className="sitelist-site"
                    data-on={one.id === site}
                    data-testid="bulk-jobs-site-choice"
                    data-site={one.id}
                  >
                    <input
                      type="radio"
                      name="sitelist-site"
                      className="visually-hidden"
                      checked={one.id === site}
                      onChange={() => {
                        setSite(one.id);
                        setCandidates(null);
                        setProblem(null);
                      }}
                    />
                    <UiIcon name="map" size={16} />
                    {one.site}
                    {one.kept !== null ? <small>{one.kept.toLocaleString('en')} kept</small> : null}
                  </label>
                ))}
              </span>
            )}
            <select
              className="visually-hidden"
              aria-label="The site"
              tabIndex={-1}
              data-testid="bulk-jobs-site"
              value={site}
              onChange={(event) => {
                setSite(event.target.value);
                setCandidates(null);
              }}
            >
              {sites.map((one) => (
                <option key={one.id} value={one.id}>
                  {one.site}
                </option>
              ))}
            </select>
            <span className="imp-grow" />
            <span className="muted" data-testid="bulk-jobs-site-when">
              {readWhen(chosenSite?.readAt ?? null)}
            </span>
            {chosenSite?.kept !== null && chosenSite?.kept !== undefined ? (
              <button
                type="button"
                className="button button-small button-primary"
                data-testid="bulk-jobs-site-kept"
                disabled={busy}
                title="Shows the list kept from the last reading. Nothing is read."
                onClick={() => void fromList(false)}
              >
                Show the list kept
              </button>
            ) : null}
            <button
              type="button"
              className="button button-small"
              data-testid="bulk-jobs-site-read"
              disabled={busy || !site}
              title="Reads the site’s list now, at the pace its rules file sets"
              onClick={() => void fromList(true)}
            >
              <UiIcon name="recenter" size={14} />
              {busy
                ? 'Reading…'
                : chosenSite?.kept !== null && chosenSite?.kept !== undefined
                  ? 'Read the list again'
                  : 'Read its list'}
            </button>
          </div>
          {problem ? (
            <p className="download-error" role="alert" data-testid="bulk-jobs-problem">
              {problem}
            </p>
          ) : null}
          {reading ? (
            <div className="sitelist-reading imp-card" data-testid="bulk-jobs-reading">
              {reading}
            </div>
          ) : null}
          {candidates ? (
            <>
              <div className="sitelist-tools">
                <label className="imp-find">
                  <UiIcon name="search" size={16} />
                  <span className="visually-hidden">Find in the list</span>
                  <input
                    type="search"
                    placeholder={`Find in the list of ${candidates.length.toLocaleString('en')}`}
                    data-testid="bulk-jobs-find"
                    value={query}
                    onChange={(event) => {
                      setQuery(event.target.value);
                    }}
                  />
                </label>
                <button
                  type="button"
                  className="imp-filter"
                  aria-pressed={!only}
                  onClick={() => {
                    setOnly(false);
                  }}
                >
                  All <span>{candidates.length.toLocaleString('en')}</span>
                </button>
                <button
                  type="button"
                  className="imp-filter"
                  aria-pressed={only}
                  onClick={() => {
                    setOnly(true);
                  }}
                >
                  Ticked <span>{chosen.length.toLocaleString('en')}</span>
                </button>
                <button
                  type="button"
                  className="button button-small"
                  data-testid="bulk-jobs-tick-all"
                  onClick={() => {
                    tick(
                      shown.filter((one) => one.kind !== null).map((one) => one.url),
                      true,
                    );
                  }}
                >
                  Tick these
                </button>
                <button
                  type="button"
                  className="button button-small"
                  data-testid="bulk-jobs-tick-none"
                  onClick={() => {
                    setTicked(new Set());
                  }}
                >
                  Untick all
                </button>
              </div>
              <ul className="sitelist-tiles" data-testid="bulk-jobs-candidates">
                {shown.map((one) => (
                  <li key={one.url}>
                    <label
                      className="sitelist-tile"
                      data-on={ticked.has(one.url)}
                      data-testid="bulk-job-candidate"
                    >
                      <input
                        type="checkbox"
                        disabled={one.kind === null}
                        checked={one.kind !== null && ticked.has(one.url)}
                        onChange={(event) => {
                          tick([one.url], event.target.checked);
                        }}
                      />
                      <span className="sitelist-tile-cover" aria-hidden="true">
                        {one.title.slice(0, 1).toUpperCase()}
                      </span>
                      {titles.has(one.title.toLowerCase()) ? (
                        <span className="sitelist-tile-mark">In your Library</span>
                      ) : null}
                      <span className="sitelist-tile-text">
                        <strong>{one.title}</strong>
                        <small>
                          {one.kind === 'games'
                            ? 'Its maps'
                            : one.kind === 'pages'
                              ? one.site
                              : (one.problem ?? 'Cannot be added')}
                        </small>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              {shown.length === 0 ? (
                <p className="imp-empty">Nothing in the list matches.</p>
              ) : null}
            </>
          ) : reading ? null : (
            <p className="imp-empty" data-testid="bulk-jobs-sites-empty">
              {sites.length > 0
                ? 'Choose a site and show its list. Reading a list asks the site once, at the pace its rules file sets; nothing else is read until you start.'
                : ''}
            </p>
          )}
          <div className="sitelist-browse">{browse}</div>
        </div>
        <div className="bulk-side">
          <Card label="Ticked" testId="bulk-jobs-ticked">
            <Heading level={2}>{`${plural(chosen.length, 'job', 'jobs')} ticked`}</Heading>
            {facts ? (
              <p className="imp-note imp-note-accent">
                <UiIcon name="layout" size={16} />
                <span>
                  {facts.title} is read {WAY_WORDS[facts.way].toLowerCase()}, {atOnceWords(facts)},{' '}
                  {pauseWords(facts.pauseMs)}.
                </span>
              </p>
            ) : (
              <p className="imp-note-line">Each one ticked becomes a job in Downloads.</p>
            )}
          </Card>
          <ForEachOne
            title="For each one, when its pages are read"
            follow={follow}
            setFollow={setFollow}
            autoPack={autoPack ?? defaultPack}
            setAutoPack={setAutoPack}
          />
          <Card label="Order">
            <Heading level={2}>Order</Heading>
            <p className="imp-note-line">As listed. Change it in Downloads at any time.</p>
          </Card>
        </div>
      </div>
      <BulkFoot
        line={
          chosen.length > 0
            ? `${plural(chosen.length, 'job', 'jobs')}${chosenSite ? ` on ${chosenSite.site}` : ''}, one after another.`
            : 'Nothing is read until you start the jobs.'
        }
        chosen={chosen}
        follow={follow}
        autoPack={autoPack ?? defaultPack}
        onDone={() => {
          setTicked(new Set());
        }}
      />
    </div>
  );
}
