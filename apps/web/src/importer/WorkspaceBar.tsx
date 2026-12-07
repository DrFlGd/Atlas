import { useEffect } from 'react';
import { UiIcon } from '../components/icons';
import { downloadsOffered } from '../features';
import { followDownloads } from '../state/downloadsView';
import { loadJobs } from '../state/importJobs';
import { useImportStatus } from '../state/importStatus';
import {
  setDownloadsOpen,
  showWorkspace,
  useLibrary,
  type Workspace,
} from '../state/libraryView';
import { useNowLine } from '../state/nowLine';
import { useAtlas } from '../state/store';
import { Seg, StateDot } from './ui';

/**
 * The bar at the top of an app that adds from sites: the switch between
 * the two workspaces, Import and Library, and the status chip, which says
 * how much is being read and how much waits for the person, and opens
 * Downloads. `onClose` and `onSettings` are the classic layout's, whose
 * Library fills the window.
 */
export function WorkspaceBar({
  workspace,
  fixed = false,
  onSettings,
  onClose,
}: {
  workspace: Workspace;
  fixed?: boolean;
  onSettings?: () => void;
  onClose?: () => void;
}) {
  return (
    <header
      className={fixed ? 'workspace-bar workspace-bar-fixed' : 'workspace-bar'}
      data-testid="workspace-bar"
      data-workspace={workspace}
    >
      <span className="workspace-brand" aria-hidden="true">
        <span>A</span>
      </span>
      <Seg
        strong
        label="Workspace"
        testId="workspace-switch"
        value={workspace}
        onChange={showWorkspace}
        choices={[
          {
            id: 'import',
            label: 'Import',
            testId: 'workspace-import',
            title: 'Add from sites, and see how far each import is',
          },
          {
            id: 'library',
            label: 'Library',
            testId: 'workspace-library',
            title: 'The games on this computer, to show and read',
          },
        ]}
      />
      <span className="workspace-space" />
      <StatusChip />
      {onSettings ? (
        <button
          type="button"
          className="icon-button"
          aria-label="Settings"
          title="Settings"
          data-testid="library-settings"
          onClick={onSettings}
        >
          <UiIcon name="settings" />
        </button>
      ) : null}
      {onClose ? (
        <button
          type="button"
          className="icon-button"
          aria-label="Close the Library"
          title="Close and go back to the map"
          data-testid="library-close"
          onClick={onClose}
        >
          <UiIcon name="close" />
        </button>
      ) : null}
    </header>
  );
}

/**
 * The status chip: "Reading 2, Needs you 1". It takes the place of the
 * strip that lay under the Library, and opens Downloads. The whole
 * sentence of what goes on now is its description.
 */
export function StatusChip() {
  const status = useImportStatus();
  const now = useNowLine();
  const downloads = useAtlas(downloadsOffered);
  // The jobs of the shell and the jobs kept, followed while the bar is shown.
  useEffect(() => {
    void loadJobs();
    if (!__ATLAS_DOWNLOADS__ || !downloads) return;
    return followDownloads();
  }, [downloads]);
  const open = useLibrary((s) => s.workspace === 'import' && s.importPane === 'downloads');
  const quiet = status.reading + status.downloading + status.needsYou === 0;
  return (
    <span className="workspace-status-wrap" data-testid="library-strip">
      <button
        type="button"
        className="workspace-status"
        aria-pressed={open}
        title="Opens Downloads: what runs now, what needs you, what is next and what is done"
        data-testid="all-downloads"
        data-reading={status.reading}
        data-downloading={status.downloading}
        data-needs-you={status.needsYou}
        onClick={() => {
          setDownloadsOpen(true);
        }}
      >
        {status.reading > 0 ? (
          <span className="workspace-status-part" data-testid="status-reading">
            <StateDot state="reading" />
            Reading {status.reading}
          </span>
        ) : null}
        {status.downloading > 0 ? (
          <span className="workspace-status-part" data-testid="status-downloading">
            <StateDot state="reading" />
            Downloading {status.downloading}
          </span>
        ) : null}
        {status.needsYou > 0 ? (
          <span className="workspace-status-part" data-testid="status-needs-you">
            <StateDot state="needs-you" />
            Needs you {status.needsYou}
          </span>
        ) : null}
        {quiet ? (
          <span className="workspace-status-part workspace-status-quiet">
            <StateDot state="waiting" />
            {status.waiting > 0 ? `Waiting ${status.waiting}` : 'Nothing is being read'}
          </span>
        ) : null}
        <span className="visually-hidden" data-testid="library-strip-now">
          {' '}
          Now: {now.text}
        </span>
      </button>
    </span>
  );
}
