import { UiIcon, type UiIconName } from '../components/icons';
import { SectionBoundary } from '../components/SectionBoundary';
import { sitesOffered } from '../features';
import { useImportStatus } from '../state/importStatus';
import { showImportPane, useLibrary, type ImportPane } from '../state/libraryView';
import { useAtlas } from '../state/store';
import { SiteSetup } from '../components/SiteSetup';
import { AddScreen } from './AddScreen';
import { DownloadsScreen } from './DownloadsScreen';
import { ImportsScreen } from './ImportsScreen';
import { SiteRulesScreen } from './SiteRulesScreen';

const PANES: readonly { id: ImportPane; label: string; icon: UiIconName }[] = [
  { id: 'add', label: 'Add', icon: 'plus' },
  { id: 'imports', label: 'Imports', icon: 'layers' },
  { id: 'downloads', label: 'Downloads', icon: 'download' },
  { id: 'siterules', label: 'Site rules', icon: 'filters' },
];

/**
 * The buttons of the Import workspace's rail: Add, Imports, Downloads (with
 * a mark of how many wait for the person) and Site rules, where the app
 * keeps site rules files. `current` is false while Settings is shown.
 */
export function ImportRailButtons({
  className,
  current = true,
}: {
  className: string;
  current?: boolean;
}) {
  const pane = useLibrary((s) => s.importPane);
  const sites = useAtlas(sitesOffered);
  const status = useImportStatus();
  return PANES.filter((one) => one.id !== 'siterules' || (__ATLAS_DOWNLOADS__ && sites)).map(
    (one) => (
      <button
        key={one.id}
        type="button"
        className={className}
        aria-current={current && one.id === pane ? 'page' : undefined}
        data-testid={`section-${one.id}`}
        onClick={() => {
          showImportPane(one.id);
        }}
      >
        <span className="touch-section-icon">
          <UiIcon name={one.icon} size={22} />
        </span>
        {one.label}
        {one.id === 'downloads' && status.needsYou > 0 ? (
          <span
            className="rail-badge"
            data-testid="downloads-badge"
            aria-label={`${status.needsYou} need you`}
          >
            {status.needsYou}
          </span>
        ) : null}
      </button>
    ),
  );
}

/**
 * The Import workspace: where sites come in. One screen at a time, chosen
 * in its rail: Add, Imports, Downloads and Site rules. A wide window's
 * layout shows the rail itself; `rail` adds one here, for a narrow one.
 */
export function ImportWorkspace({ rail = false }: { rail?: boolean }) {
  const pane = useLibrary((s) => s.importPane);
  const sites = useAtlas(sitesOffered);
  const shown = pane === 'siterules' && !(__ATLAS_DOWNLOADS__ && sites) ? 'imports' : pane;
  return (
    <div className="import-workspace" data-testid="import-workspace" data-pane={shown}>
      {rail ? (
        <nav className="import-rail" aria-label="Import">
          <ImportRailButtons className="import-rail-button" />
        </nav>
      ) : null}
      <div className="import-screen">
        {shown === 'add' ? (
          <SectionBoundary key="add" part="Add">
            <AddScreen />
          </SectionBoundary>
        ) : null}
        {shown === 'imports' ? (
          <SectionBoundary key="imports" part="Imports">
            <ImportsScreen />
          </SectionBoundary>
        ) : null}
        {shown === 'downloads' ? (
          <SectionBoundary key="downloads" part="Downloads">
            <DownloadsScreen />
          </SectionBoundary>
        ) : null}
        {shown === 'siterules' ? (
          <SectionBoundary key="siterules" part="Site rules">
            <SiteRulesScreen />
          </SectionBoundary>
        ) : null}
      </div>
      {__ATLAS_DOWNLOADS__ ? <SiteSetup /> : null}
    </div>
  );
}
