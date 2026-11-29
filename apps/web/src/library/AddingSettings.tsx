import { useEffect, useState } from 'react';
import { importsOffered, sitesOffered } from '../features';
import { AddingForm } from '../components/AddingChoices';
import { FindSiteRow } from '../components/FindResults';
import { howFoundText } from '../components/findText';
import {
  DEFAULT_SENTENCES,
  changedDefaults,
  loadAddingDefaults,
  resetAddingDefaults,
  setAddingDefault,
  useAdding,
} from '../state/addingDefaults';
import { forgetList, loadFindSites, useFind, type FindSite } from '../state/findSources';
import { useAtlas } from '../state/store';

/**
 * Settings, "Adding", in Atlas Importer: the default settings of adding
 * (`state/addingDefaults.ts`), each with one plain sentence, and "Back to
 * the defaults". The steps of adding use them without asking; under
 * Advanced there, they can be changed for one time.
 */
export function AddingSettings() {
  const shown = useImporterSettings();
  const defaults = useAdding((s) => s.defaults);
  const loaded = useAdding((s) => s.loaded);
  useEffect(() => {
    if (shown) void loadAddingDefaults();
  }, [shown]);
  if (!shown) return null;
  const changed = Object.keys(changedDefaults(defaults)).length > 0;
  return (
    <section className="settings-group" aria-label="Adding" data-testid="settings-adding">
      <h2 className="settings-group-title">Adding</h2>
      <p className="muted small">
        The default settings of adding a map, wiki or guide for a game. The steps of adding use them
        without asking, and name them in one line; under Advanced there, you can change them for one
        time. None of them lets this app read a site in a way its site rules file does not allow.
      </p>
      {loaded ? (
        <AddingForm
          values={defaults}
          testPrefix="setting-adding"
          sentences={DEFAULT_SENTENCES}
          change={(key, value) => void setAddingDefault(key, value)}
        />
      ) : null}
      <div className="row-actions">
        <button
          type="button"
          className="button"
          data-testid="setting-adding-reset"
          disabled={!changed}
          onClick={() => void resetAddingDefaults()}
        >
          Back to the defaults
        </button>
      </div>
      <p className="muted small" data-testid="setting-adding-state">
        {changed
          ? 'Some settings differ from the defaults.'
          : 'Every setting is as Atlas Importer comes with it.'}
      </p>
    </section>
  );
}

/** Settings of adding are shown in Atlas Importer, where it has importers. */
function useImporterSettings(): boolean {
  const importers = useAtlas((s) => s.config?.importers.length ?? 0);
  const imports = useAtlas(importsOffered);
  return __ATLAS_DOWNLOADS__ && importers > 0 && imports;
}

/**
 * How each site a game is found on by its name is found (`findSources.ts`):
 * names this app knows, a list kept with when it was read and what it
 * holds, a search, or addresses made from the name; with "Read its list",
 * "Update the list" and "Forget the list". Part of Settings, Sites, or a
 * section of its own where Sites is not shown.
 */
export function FindingSites({ standalone = false }: { standalone?: boolean }) {
  const shown = useImporterSettings();
  const offered = useAtlas(sitesOffered);
  const sites = useFind((s) => s.sites);
  const loaded = useFind((s) => s.loaded);
  useEffect(() => {
    if (shown) void loadFindSites();
  }, [shown]);
  if (!shown || (standalone && offered)) return null;
  const body = (
    <div className="finding-sites" data-testid="settings-finding">
      <h3 className="settings-subtitle">Finding a game by its name</h3>
      <p className="muted small">
        Where you add, typing a game’s name looks for its maps, wikis and guides on these sites.
        This app asks a site only when you press its button there, or here; a list read is kept on
        this computer and searched there afterwards.
      </p>
      {loaded && sites.length === 0 ? (
        <p className="muted small">No importer of this app says how to find a game on its sites.</p>
      ) : (
        <ul className="find-site-list">
          {sites.map((site) => (
            <FindingSite key={site.id} site={site} />
          ))}
        </ul>
      )}
    </div>
  );
  if (!standalone) return body;
  return (
    <section className="settings-group" aria-label="Sites" data-testid="settings-finding-section">
      <h2 className="settings-group-title">Sites</h2>
      {body}
    </section>
  );
}

function FindingSite({ site }: { site: FindSite }) {
  const kept = useFind((s) => s.kept[site.id]);
  const [forgetting, setForgetting] = useState(false);
  return (
    <li className="finding-site" data-testid="settings-finding-site" data-site={site.id}>
      {site.list ? (
        <ul className="find-site-list">
          <FindSiteRow site={site} quiet />
        </ul>
      ) : (
        <p className="find-site-head">
          <strong>{site.site}</strong>
        </p>
      )}
      <ul className="finding-site-ways muted small" data-testid="settings-finding-how">
        {howFoundText(site, kept).map((sentence) => (
          <li key={sentence}>{sentence}</li>
        ))}
      </ul>
      {kept ? (
        <div className="row-actions">
          <button
            type="button"
            className="button"
            data-testid="settings-finding-forget"
            disabled={forgetting}
            onClick={() => {
              setForgetting(true);
              void forgetList(site.id).finally(() => {
                setForgetting(false);
              });
            }}
          >
            Forget the list
          </button>
        </div>
      ) : null}
    </li>
  );
}
