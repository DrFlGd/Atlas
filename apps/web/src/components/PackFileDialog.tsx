import { detailsPages, headerPages } from '../state/contentsWords';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  desktop,
  type ContentCounts,
  type Detail,
  type PackDetails,
  type PackFileAdds,
  type PackFileExported,
  type PackFileHeader,
  type PackFileInfo,
  type PackFileOptions,
  type PackFileProgress,
  type PickedPackFile,
} from '../desktop';
import { useGameFacts } from '../state/gameFacts';
import { presentMembers, useSourceFacts, useTitleOf } from '../state/gameGroups';
import {
  cancelPackFile,
  closePackFileDialog,
  exportPackFile,
  importPackFile,
  loadExportOptions,
  loadPackDetails,
  packFileProgress,
  type MineRestored,
} from '../state/packFile';
import { useAtlas } from '../state/store';
import { exportLicenceCheck, useLicenceToCheck } from '../state/licenceCheck';
import { LicenceToSet } from './SiteReading';
import { formatBytes } from './downloadFormat';
import { UiIcon } from './icons';
import { When } from './PackFacts';
import {
  compareWithInstalled,
  contentsText,
  DETAIL_LABELS,
  exportHolds,
  freshnessText,
  holdsNamesText,
  imagesDownloadedAt,
  imagesText,
  installedImagesText,
  mineHint,
  mineLabel,
  mineText,
  packKind,
  photosHint,
  iconsHint,
  lookHint,
  photosLabel,
  PICTURES_IN_FILE_LABELS,
  picturesInFileText,
  replaceText,
  savedText,
  sourceText,
  wikisApartText,
  type PackKind,
  type PicturesInFile,
} from './packFileText';

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Counts of a game not read yet. */
const NO_CONTENTS: ContentCounts = {
  maps: 0,
  layers: 0,
  locations: 0,
  categories: 0,
  regions: 0,
  checklists: 0,
  guides: 0,
};

/** Said when exporting a game kept for personal use; the export itself is not held back. */
export const PERSONAL_USE_EXPORT =
  'This game is kept for personal use. The file is for your own devices.';

/** What each level of detail puts in a pack file of a game with a map. */
const DETAIL_DESCRIPTIONS: Record<Detail, string> = {
  overview: 'The smallest file. Good for finding your way; blurry when zoomed in close.',
  standard: 'Sharp at most zoom levels, at about a quarter of the size of full detail.',
  full: 'Every level of the map images downloaded. The largest file.',
};

/**
 * "Export to a file…" and "Import a pack file…", in the desktop app: one game in one
 * `.atlaspack` file, to copy to another computer or to Atlas for Android.
 * In the desktop app without downloads, "Add a pack file…" instead: the
 * file is copied into the packs folder and read there, and stays a file.
 * A game with a map goes with the map images chosen; a game of pages and
 * pictures with no map (a wiki) goes with its pages, and the dialog speaks
 * of pages and pictures and offers no detail. Shown over the Maps dialog.
 * While a file is being written or read the dialog stays open, with a
 * Cancel button. In the Android app it imports only, after showing the
 * picked file being copied into the app.
 */
export function PackFileDialog() {
  const state = useAtlas((s) => s.packFileDialog);
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (state && !dialog.open) dialog.showModal();
    if (!state && dialog.open) dialog.close();
  }, [state]);

  if (!desktop) return null;
  return (
    <dialog
      ref={ref}
      className="dialog pack-file-dialog"
      aria-labelledby={titleId}
      data-testid="pack-file-dialog"
      onCancel={(event) => {
        // Escape does not close it while a file is being written or read.
        if (busy) event.preventDefault();
      }}
      onClose={() => {
        setBusy(false);
        closePackFileDialog();
      }}
    >
      {state ? (
        <div className="dialog-body">
          <header className="dialog-head">
            <h2 id={titleId}>
              {state.kind === 'export'
                ? `Export ${state.title}`
                : state.kind === 'import' && state.file.adds
                  ? 'Add a pack file'
                  : 'Import a pack file'}
            </h2>
            <button
              type="button"
              className="icon-button"
              aria-label="Close"
              disabled={busy}
              onClick={closePackFileDialog}
            >
              <UiIcon name="close" />
            </button>
          </header>
          {state.kind === 'export' ? (
            <ExportView
              key={state.packId}
              packId={state.packId}
              title={state.title}
              setBusy={setBusy}
            />
          ) : state.kind === 'copy' ? (
            <CopyView picked={state.picked} setBusy={setBusy} />
          ) : state.file.adds ? (
            <AddView
              key={state.file.path}
              file={state.file}
              adds={state.file.adds}
              setBusy={setBusy}
            />
          ) : (
            <ImportView key={state.file.path} file={state.file} setBusy={setBusy} />
          )}
        </div>
      ) : null}
    </dialog>
  );
}

/** How far the file being written or read is, asked every 400 ms while mounted. */
function useJobProgress(): PackFileProgress | null {
  const [progress, setProgress] = useState<PackFileProgress | null>(null);
  useEffect(() => {
    let live = true;
    const look = () => {
      packFileProgress().then(
        (now) => {
          if (live) setProgress(now);
        },
        () => undefined,
      );
    };
    look();
    const timer = window.setInterval(look, 400);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, []);
  return progress;
}

/**
 * Shown while a file is being written, read, added to the packs folder or
 * (on Android) copied into the app. Adding copies the file (counted in
 * bytes) and then checks the copy (counted in files).
 */
export function JobProgress({ verb }: { verb: string }) {
  const progress = useJobProgress();
  const adding = progress?.kind === 'add';
  // Pictures made smaller before anything is written: counted by pictures.
  const shrinking =
    progress !== null && progress.entriesTotal === 0 && (progress.picturesTotal ?? 0) > 0;
  const done = (shrinking ? progress.picturesDone : progress?.bytesDone) ?? 0;
  const total = (shrinking ? progress.picturesTotal : progress?.bytesTotal) ?? 0;
  const pictureCount = (count: number) => count.toLocaleString('en');
  return (
    <div className="download-overall" data-testid="pack-file-progress">
      <span className="download-figures">
        <span>{verb}…</span>
        <span className="muted small">
          {shrinking
            ? `Making the pictures smaller: ${pictureCount(done)} of ${pictureCount(total)}`
            : progress && progress.entriesTotal > 0
              ? `${adding ? 'Checking the copy: ' : ''}${progress.entriesDone.toLocaleString('en')} of ${progress.entriesTotal.toLocaleString('en')} files · ${formatBytes(done)} of ${formatBytes(total)}`
              : (progress?.kind === 'copy' || adding) && total > 0
                ? `${adding ? 'Copying: ' : ''}${formatBytes(done)} of ${formatBytes(total)}`
                : 'Starting…'}
        </span>
      </span>
      <span
        className="meter"
        role="progressbar"
        aria-label={verb}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        aria-valuetext={
          shrinking
            ? `${pictureCount(done)} of ${pictureCount(total)} pictures`
            : `${formatBytes(done)} of ${formatBytes(total)}`
        }
      >
        <span className="meter-fill" style={{ width: `${(done / Math.max(1, total)) * 100}%` }} />
      </span>
      <div className="row-actions">
        <button
          type="button"
          className="button"
          data-testid="pack-file-cancel"
          disabled={progress?.cancelling === true}
          onClick={() => void cancelPackFile()}
        >
          {progress?.cancelling ? 'Cancelling…' : 'Cancel'}
        </button>
      </div>
    </div>
  );
}

/**
 * Android: the picked file being copied into the app, before the import
 * dialog shows what is in it. Cancel stops the copy and keeps nothing.
 */
function CopyView({
  picked,
  setBusy,
}: {
  picked: PickedPackFile;
  setBusy: (busy: boolean) => void;
}) {
  useEffect(() => {
    setBusy(true);
    return () => {
      setBusy(false);
    };
  }, [setBusy]);
  return (
    <div className="download-body">
      <p className="path" data-testid="copy-file">
        {picked.fileName}
        {picked.size !== null ? <span className="muted"> ({formatBytes(picked.size)})</span> : null}
      </p>
      <p className="download-note" data-testid="copy-note">
        <strong>{picked.title}</strong>. The file is copied into the app first; then you see what
        importing it does. The copy is deleted when the import is over.
      </p>
      <JobProgress verb="Copying the file into the app" />
    </div>
  );
}

function ExportView({
  packId,
  title,
  setBusy,
}: {
  packId: string;
  title: string;
  setBusy: (busy: boolean) => void;
}) {
  const name = useId();
  const [options, setOptions] = useState<PackFileOptions | null>(null);
  const [chosen, setChosen] = useState<Detail | null>(null);
  const [withProgress, setWithProgress] = useState(false);
  // A game made in the app is mostly the person's own: theirs go with it unless they say not.
  const madeInApp = useAtlas(
    (s) => s.library?.packs.find((pack) => pack.id === packId)?.madeInApp === true,
  );
  const [withMine, setWithMine] = useState(madeInApp);
  const personalUse = useAtlas(
    (s) => s.library?.packs.find((pack) => pack.id === packId)?.personalUse === true,
  );
  // The sites of the game whose licence is to check: said, with the form to set it; never in the way.
  const toCheck = useLicenceToCheck(packId);
  const [building, setBuilding] = useState(0);
  const mineId = useId();
  // Off until asked for: a file with them is one to keep, not to pass on.
  const [withPhotos, setWithPhotos] = useState(false);
  const photosId = useId();
  // The map's icons: off until asked for, as the photos are.
  const [withIcons, setWithIcons] = useState(false);
  const iconsId = useId();
  const [withVideos, setWithVideos] = useState(false);
  const videosId = useId();
  // Audio and other media: off until asked for, as the videos are.
  const [withMedia, setWithMedia] = useState(false);
  const mediaId = useId();
  // The wiki's own look: off until asked for, as the map's icons are.
  const [withLook, setWithLook] = useState(false);
  const lookId = useId();
  // Full size until asked otherwise: the file is then as large as the pictures here.
  const [picturesInFile, setPicturesInFile] = useState<PicturesInFile>('full');
  const sizeName = useId();
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<PackFileExported | null>(null);
  const [error, setError] = useState<string | null>(null);
  // What the game holds: what the Library read already, then what the shell says now.
  const known = useGameFacts((s) => s.byId[packId]?.details?.contents ?? null);
  const [contents, setContents] = useState(known);
  const kind: PackKind | null = contents ? packKind(contents) : null;
  // The wikis shown with this game under one title: never in its file.
  const group = useTitleOf(packId);
  const sourceFacts = useSourceFacts(group);
  const catalog = useAtlas((s) => s.catalog);
  const wikis = group
    ? presentMembers(group, catalog).flatMap((entry) => {
        const facts = sourceFacts[entry.id];
        return entry.id !== packId && facts?.maps.length === 0 ? [facts.title] : [];
      })
    : [];

  useEffect(() => {
    let live = true;
    loadPackDetails(packId).then(
      (details) => {
        if (live) setContents(details.contents);
      },
      // Without them the dialog speaks of a game with a map, as it always did.
      () => {
        if (live) setContents((before) => before ?? { ...NO_CONTENTS, maps: 1 });
      },
    );
    loadExportOptions(packId).then(
      (loaded) => {
        if (!live) return;
        setOptions(loaded);
        // The most detail there is: what this computer has.
        setChosen(loaded.details.findLast((option) => option.available)?.detail ?? null);
      },
      (reason: unknown) => {
        if (live) setError(errorText(reason));
      },
    );
    return () => {
      live = false;
    };
  }, [packId]);

  const ownUse = options?.ownUsePictures ?? 0;
  const icons = options?.typePictures ?? 0;
  const videos = options?.videos ?? 0;
  const media = options?.media ?? 0;
  const lookFiles = options?.lookFiles ?? 0;
  // The pictures the file would carry, and their bytes at full size.
  const carried = (options?.pictures ?? 0) + (withPhotos ? ownUse : 0) + (withIcons ? icons : 0);
  const carriedBytes =
    (options?.pictureBytes ?? 0) +
    (withPhotos ? (options?.ownUsePictureBytes ?? 0) : 0) +
    (withIcons ? (options?.typePictureBytes ?? 0) : 0);
  // Offered by a shell that can make them smaller, for a game with pictures.
  const sizeOffered =
    options?.pictures !== undefined && (options.pictures > 0 || ownUse > 0 || icons > 0);

  const start = (detail: Detail) => {
    setError(null);
    setRunning(true);
    setBusy(true);
    exportPackFile(
      packId,
      detail,
      withProgress,
      withMine,
      withPhotos && ownUse > 0,
      sizeOffered && carried > 0 && picturesInFile === 'smaller',
      withIcons && icons > 0,
      withVideos && videos > 0,
      withLook && lookFiles > 0,
      withMedia && media > 0,
    )
      .then(setResult, (reason: unknown) => {
        setError(errorText(reason));
      })
      .finally(() => {
        setRunning(false);
        setBusy(false);
      });
  };

  const pages = kind === 'pages';
  // For a game of pages it decides whether the pictures of the pages go, so it comes first.
  const photosBox =
    options && kind && ownUse > 0 ? (
      <label className="checkbox-row pack-file-check">
        <input
          type="checkbox"
          data-testid="export-with-photos"
          aria-labelledby={`${photosId}-name`}
          aria-describedby={`${photosId}-hint`}
          checked={withPhotos}
          disabled={running}
          onChange={(event) => {
            setWithPhotos(event.target.checked);
          }}
        />
        <span>
          <span id={`${photosId}-name`}>{photosLabel(kind)}</span>
          <span id={`${photosId}-hint`} className="muted small pack-file-hint">
            {photosHint(ownUse, formatBytes(options.ownUsePictureBytes ?? 0), kind)}
          </span>
        </span>
      </label>
    ) : null;
  const iconsBox =
    options && kind && icons > 0 ? (
      <label className="checkbox-row pack-file-check">
        <input
          type="checkbox"
          data-testid="export-with-icons"
          aria-labelledby={`${iconsId}-name`}
          aria-describedby={`${iconsId}-hint`}
          checked={withIcons}
          disabled={running}
          onChange={(event) => {
            setWithIcons(event.target.checked);
          }}
        />
        <span>
          <span id={`${iconsId}-name`}>Include this map’s icons</span>
          <span id={`${iconsId}-hint`} className="muted small pack-file-hint">
            {iconsHint(icons, formatBytes(options.typePictureBytes ?? 0))}
          </span>
        </span>
      </label>
    ) : null;
  // The wiki's own look stays out of a file unless the person ticks it: it is for their own use.
  const lookBox =
    options && kind && lookFiles > 0 ? (
      <label className="checkbox-row pack-file-check">
        <input
          type="checkbox"
          data-testid="export-with-look"
          aria-labelledby={`${lookId}-name`}
          aria-describedby={`${lookId}-hint`}
          checked={withLook}
          disabled={running}
          onChange={(event) => {
            setWithLook(event.target.checked);
          }}
        />
        <span>
          <span id={`${lookId}-name`}>Include the wiki’s own look</span>
          <span id={`${lookId}-hint`} className="muted small pack-file-hint">
            {lookHint(Math.max(0, lookFiles - 1), formatBytes(options.lookBytes ?? 0))}
          </span>
        </span>
      </label>
    ) : null;
  // Videos stay out of a file unless the person ticks them: they are kept for their own use.
  const videosBox =
    options && kind && videos > 0 ? (
      <label className="checkbox-row pack-file-check">
        <input
          type="checkbox"
          data-testid="export-with-videos"
          aria-labelledby={`${videosId}-name`}
          aria-describedby={`${videosId}-hint`}
          checked={withVideos}
          disabled={running}
          onChange={(event) => {
            setWithVideos(event.target.checked);
          }}
        />
        <span>
          <span id={`${videosId}-name`}>Include videos</span>
          <span id={`${videosId}-hint`} className="muted small pack-file-hint">
            {videos === 1 ? 'The video' : `The ${videos} videos`} kept on this computer, about{' '}
            {formatBytes(options.videoBytes ?? 0)} in all. Without them, each video is a tile that
            opens it on the web. Share videos only where their makers allow it.
          </span>
        </span>
      </label>
    ) : null;
  // Shown only for a game with audio files here, which no reader keeps yet.
  const mediaBox =
    options && kind && media > 0 ? (
      <label className="checkbox-row pack-file-check">
        <input
          type="checkbox"
          data-testid="export-with-media"
          aria-labelledby={`${mediaId}-name`}
          aria-describedby={`${mediaId}-hint`}
          checked={withMedia}
          disabled={running}
          onChange={(event) => {
            setWithMedia(event.target.checked);
          }}
        />
        <span>
          <span id={`${mediaId}-name`}>Include audio</span>
          <span id={`${mediaId}-hint`} className="muted small pack-file-hint">
            {media === 1 ? 'The audio file' : `The ${media} audio files`} kept on this computer,
            about {formatBytes(options.mediaBytes ?? 0)} in all. Without them, the file lists them
            only. Share audio only where its makers allow it.
          </span>
        </span>
      </label>
    ) : null;
  const apart = kind === 'map' ? wikisApartText(wikis) : null;
  if (result) return <ExportResult result={result} pictures={carried} />;
  return (
    <div className="download-body">
      {kind ? (
        <p className="download-intro" data-testid="export-intro">
          A pack file holds <strong>{title}</strong> in one file:{' '}
          {exportHolds(kind, { shared: options?.pictures ?? 0, ownUse })} Your progress is not in
          this file. Tick below to save it in a second file.
        </p>
      ) : null}
      {apart ? (
        <p className="download-intro" data-testid="export-wikis-apart">
          {apart}
        </p>
      ) : null}
      {personalUse ? (
        <p className="download-intro" data-testid="export-personal-use">
          {PERSONAL_USE_EXPORT}
        </p>
      ) : null}
      {toCheck ? (
        <div className="download-intro export-licence-check" data-testid="export-licence-check">
          <p>{exportLicenceCheck(toCheck.sites.length)}</p>
          {toCheck.sites.map((site) => (
            <LicenceToSet
              key={site.key}
              importerId={toCheck.importerId}
              siteKey={site.key}
              name={toCheck.sites.length > 1 ? site.key : undefined}
              toCheck
              disabled={running}
              onAnswered={(answering) => {
                setBuilding((n) => n + 1);
                void answering.finally(() => {
                  setBuilding((n) => n - 1);
                });
              }}
            />
          ))}
        </div>
      ) : null}
      {building > 0 ? (
        <p className="muted small" role="status" data-testid="export-licence-building">
          {title} is built again from its saved pages with the licence you set. Export when it is
          done.
        </p>
      ) : null}
      {error ? (
        <p className="download-error" role="alert" data-testid="pack-file-error">
          {error}
        </p>
      ) : null}
      {!options || !kind ? (
        error ? null : (
          <p className="muted small" data-testid="export-looking">
            {kind === 'pages'
              ? 'Looking at the pages and pictures…'
              : kind === 'map'
                ? 'Looking at the map images…'
                : 'Looking at what this game holds…'}
          </p>
        )
      ) : !options.exportable ? (
        <p className="download-error" data-testid="export-refused">
          {options.reason}
        </p>
      ) : (
        <>
          {pages ? null : (
            <fieldset className="detail-options" disabled={running}>
              <legend className="visually-hidden">How much detail</legend>
              {options.details.map((option) => (
                <label
                  key={option.detail}
                  className="detail-option"
                  data-detail={option.detail}
                  data-testid="export-detail"
                  aria-disabled={!option.available}
                >
                  <input
                    type="radio"
                    name={name}
                    value={option.detail}
                    disabled={!option.available}
                    checked={chosen === option.detail}
                    onChange={() => {
                      setChosen(option.detail);
                    }}
                  />
                  <span className="detail-text">
                    <span className="detail-label">{DETAIL_LABELS[option.detail]}</span>
                    <span className="detail-description">{DETAIL_DESCRIPTIONS[option.detail]}</span>
                    <span className="detail-numbers" data-testid={`export-${option.detail}`}>
                      {option.available
                        ? `${option.images.toLocaleString('en')} map image${option.images === 1 ? '' : 's'} · about ${formatBytes(option.bytes)}`
                        : option.reason}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          {options.wholeLayers.length > 0 ? (
            <p className="download-note" data-testid="export-whole-layers">
              The map images of {options.wholeLayers.join(', ')} come with the game, so they are
              included whole at every detail and counted in each size.
            </p>
          ) : null}
          {options.downloading ? (
            <p className="download-note" role="status">
              {pages ? 'Pictures' : 'Map images'} of this game are downloading. Pause or cancel that
              first, then export.
            </p>
          ) : null}
          {pages ? photosBox : null}
          <label className="checkbox-row pack-file-check">
            <input
              type="checkbox"
              data-testid="export-with-progress"
              checked={withProgress}
              disabled={running}
              onChange={(event) => {
                setWithProgress(event.target.checked);
              }}
            />
            <span>
              Also save my progress beside it
              <span className="muted small pack-file-hint">
                A second file next to the pack file, ending in <code>.progress.json</code>. It holds
                the progress of every game and profile, as “Export all profiles” saves it. Import it
                under Profiles on the other device.
              </span>
            </span>
          </label>
          <label className="checkbox-row pack-file-check">
            <input
              type="checkbox"
              data-testid="export-with-mine"
              aria-labelledby={`${mineId}-name`}
              aria-describedby={`${mineId}-hint`}
              checked={withMine}
              disabled={running}
              onChange={(event) => {
                setWithMine(event.target.checked);
              }}
            />
            <span>
              <span id={`${mineId}-name`}>{mineLabel(kind, contents ?? NO_CONTENTS)}</span>
              <span id={`${mineId}-hint`} className="muted small pack-file-hint">
                {mineHint(kind, contents ?? NO_CONTENTS)}
              </span>
            </span>
          </label>
          {pages ? null : photosBox}
          {iconsBox}
          {lookBox}
          {videosBox}
          {mediaBox}
          {sizeOffered ? (
            <fieldset
              className="detail-options pack-file-pictures"
              disabled={running || carried === 0}
              data-testid="export-picture-size"
            >
              <legend className="pack-file-legend">Pictures in the file</legend>
              {(['full', 'smaller'] as const).map((choice) => (
                <label
                  key={choice}
                  className="detail-option"
                  data-testid={`export-pictures-${choice}`}
                >
                  <input
                    type="radio"
                    name={sizeName}
                    value={choice}
                    checked={picturesInFile === choice}
                    onChange={() => {
                      setPicturesInFile(choice);
                    }}
                  />
                  <span className="detail-text">
                    <span className="detail-label">{PICTURES_IN_FILE_LABELS[choice]}</span>
                    <span className="detail-description">
                      {picturesInFileText(choice, carried, formatBytes(carriedBytes))}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
          ) : null}
          {running ? (
            <JobProgress
              verb={
                pages ? 'Saving the pages and pictures in the pack file' : 'Saving the pack file'
              }
            />
          ) : (
            <div className="row-actions">
              <button
                type="button"
                className="button button-primary"
                data-testid="export-start"
                disabled={!chosen || options.downloading || building > 0}
                onClick={() => {
                  if (chosen) start(chosen);
                }}
              >
                Export
              </button>
              <button type="button" className="button" onClick={closePackFileDialog}>
                Cancel
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Data read from pages on <date> and map images downloaded on <date>, as far as recorded. */
function DatesLine({ header }: { header: PackFileHeader }) {
  const pages = header.source.newestPageAt;
  const images = imagesDownloadedAt(header);
  const parts: ReactNode[] = [];
  if (pages) {
    parts.push(
      <span key="pages">
        data read from the game’s pages on <When iso={pages} />
      </span>,
    );
  }
  if (images) {
    parts.push(
      <span key="images">
        map images downloaded on <When iso={images} />
      </span>,
    );
  }
  if (parts.length === 0) return null;
  return (
    <p className="download-note" data-testid="pack-file-dates">
      It holds {parts[0]}
      {parts[1] ? <> and {parts[1]}</> : null}.
    </p>
  );
}

/** `pictures`: the pictures that went in the file, said for a game of pages. */
function ExportResult({ result, pictures }: { result: PackFileExported; pictures: number }) {
  return (
    <div className="download-body">
      <p data-testid="export-result">
        Saved <strong>{result.fileName}</strong> ({formatBytes(result.size)}):{' '}
        {savedText(result.header, pictures)}
      </p>
      <p className="path">{result.path}</p>
      <DatesLine header={result.header} />
      {result.header.mine ? (
        <p className="download-note" data-testid="export-mine">
          It holds your own {mineText(result.header.mine)}.
        </p>
      ) : null}
      {result.progressFile ? (
        <p className="download-note" data-testid="export-progress-file">
          Your progress (every game and profile) is saved beside it:{' '}
          <span className="path-inline">{result.progressFile}</span>
        </p>
      ) : null}
      {result.progressError ? (
        <p className="download-error" role="alert" data-testid="export-progress-error">
          The pack file is saved. {result.progressError}
        </p>
      ) : null}
      <div className="row-actions">
        <button type="button" className="button button-primary" onClick={closePackFileDialog}>
          Done
        </button>
      </div>
    </div>
  );
}

function ImportView({ file, setBusy }: { file: PackFileInfo; setBusy: (busy: boolean) => void }) {
  const { header, installed } = file;
  const kind = packKind(header.contents);
  const freshness = installed?.details ? compareWithInstalled(header, installed.details) : null;
  const older = freshness?.verdict === 'installed-newer';
  const [confirmOlder, setConfirmOlder] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<Awaited<ReturnType<typeof importPackFile>> | null>(null);
  const [error, setError] = useState<string | null>(null);

  const start = () => {
    setError(null);
    setRunning(true);
    setBusy(true);
    importPackFile(file, file.replaces)
      .then(setResult, (reason: unknown) => {
        setError(errorText(reason));
      })
      .finally(() => {
        setRunning(false);
        setBusy(false);
      });
  };

  if (result) {
    return (
      <div className="download-body">
        <p data-testid="import-result">
          {result.replaced ? 'Replaced' : 'Imported'} <strong>{result.title}</strong>. It is in the
          maps folder and shown now.
          {result.replaced
            ? kind === 'map'
              ? ' Your found marks are kept.'
              : ' Your progress is kept.'
            : ''}
        </p>
        {result.mine ? <MineNote mine={result.mine} /> : null}
        <div className="row-actions">
          <button type="button" className="button button-primary" onClick={closePackFileDialog}>
            Done
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="download-body">
      <FileSummary file={file} />
      {installed ? (
        <>
          <Compare
            header={header}
            installed={installed.details}
            title={installed.title}
            kind={kind}
          />
          {freshness ? (
            <p
              className={older ? 'download-error' : 'download-note'}
              data-testid="import-verdict"
              data-verdict={freshness.verdict}
            >
              {freshnessText(freshness)}
            </p>
          ) : null}
        </>
      ) : null}
      {file.blocked ? (
        <p className="download-error" data-testid="import-blocked">
          {file.blocked}
        </p>
      ) : installed ? (
        <p className="download-note" data-testid="import-replace-note">
          {replaceText(kind, installed, file.replaces)}
        </p>
      ) : null}
      {error ? (
        <p className="download-error" role="alert" data-testid="pack-file-error">
          {error}
        </p>
      ) : null}
      {running ? (
        <JobProgress verb="Importing" />
      ) : file.blocked ? (
        <div className="row-actions">
          <button type="button" className="button" onClick={closePackFileDialog}>
            Close
          </button>
        </div>
      ) : older && !confirmOlder ? (
        <div className="row-actions wrap">
          <button type="button" className="button button-primary" onClick={closePackFileDialog}>
            Keep the installed game
          </button>
          <button
            type="button"
            className="button"
            data-testid="import-older"
            onClick={() => {
              setConfirmOlder(true);
            }}
          >
            Replace it with the older file…
          </button>
        </div>
      ) : older ? (
        <div className="removal-confirm" role="group" aria-label="Replace with the older file?">
          <p>
            Replace the newer {installed?.title ?? header.title} with the older data in this file?
          </p>
          <div className="row-actions wrap">
            <button
              type="button"
              className="button button-danger"
              data-testid="import-start"
              onClick={start}
            >
              Replace with the older file
            </button>
            <button
              type="button"
              className="button"
              onClick={() => {
                setConfirmOlder(false);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="row-actions">
          <button
            type="button"
            className="button button-primary"
            data-testid="import-start"
            onClick={start}
          >
            {file.replaces ? 'Import and replace' : 'Import'}
          </button>
          <button type="button" className="button" onClick={closePackFileDialog}>
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}

/** What a pack file holds, who made it and when, before it is imported or added. */
function FileSummary({ file }: { file: PackFileInfo }) {
  const { header } = file;
  const kind = packKind(header.contents);
  const names = holdsNamesText(header);
  return (
    <>
      <p className="path" data-testid="import-file">
        {file.fileName} <span className="muted">({formatBytes(file.size)})</span>
      </p>
      <p data-testid="import-summary">
        <strong>{header.title}</strong>, version {header.packVersion}
        {header.pack.gamePatch ? ` (game patch ${header.pack.gamePatch})` : ''}:{' '}
        {contentsText(header.contents, headerPages(header))}.
        {kind === 'map' ? ` ${imagesText(header)}` : ''}
      </p>
      {names ? (
        <p className="download-note" data-testid="import-names">
          {names}
        </p>
      ) : null}
      <p className="download-note">
        {sourceText(header.source)} Made with {header.exportedBy.name} {header.exportedBy.version}{' '}
        on <When iso={header.exportedAt} />.
      </p>
      <DatesLine header={header} />
      {header.mine ? (
        <p className="download-note" data-testid="import-has-mine">
          It also holds someone’s own {mineText(header.mine)}. They are added to yours for this
          game; one with the same name and id as one of yours replaces it.
        </p>
      ) : null}
    </>
  );
}

/** What of the person's own things in a file was added to theirs. */
function MineNote({ mine }: { mine: MineRestored }) {
  const count =
    mine.lists +
    mine.locations +
    mine.types +
    mine.areas +
    mine.photos +
    mine.pages +
    mine.sections +
    mine.notes +
    mine.routes +
    (mine.guideLinks ? 1 : 0);
  return (
    <p className="download-note" data-testid="import-mine">
      {count > 0 ? `Your own ${mineText(mine)} from the file were added to yours.` : ''}
      {mine.title ? (
        <span data-testid="import-title">
          {' '}
          It is shown under the title {mine.title} with its other sources.
        </span>
      ) : null}
      {mine.problem ? ` ${mine.problem}` : ''}
    </p>
  );
}

/**
 * A reader (the desktop app without downloads): the pack file is copied
 * into the packs folder, unless it is there already, checked there and
 * read from there. It replaces nothing: when another pack of the same game
 * is there, the one changed last is shown, and a folder of the game is
 * shown before any pack file.
 */
function AddView({
  file,
  adds,
  setBusy,
}: {
  file: PackFileInfo;
  adds: PackFileAdds;
  setBusy: (busy: boolean) => void;
}) {
  const { header, installed } = file;
  const kind = packKind(header.contents);
  const freshness = installed?.details ? compareWithInstalled(header, installed.details) : null;
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<Awaited<ReturnType<typeof importPackFile>> | null>(null);
  const [error, setError] = useState<string | null>(null);

  const start = () => {
    setError(null);
    setRunning(true);
    setBusy(true);
    importPackFile(file, false)
      .then(setResult, (reason: unknown) => {
        setError(errorText(reason));
      })
      .finally(() => {
        setRunning(false);
        setBusy(false);
      });
  };

  if (result) {
    const added = result.added;
    return (
      <div className="download-body">
        <p data-testid="add-result">
          {added?.copied ? (
            <>
              Added <strong>{result.title}</strong> to the packs folder as {added.fileName}.
            </>
          ) : (
            <>
              <strong>{result.title}</strong> is read from the packs folder.
            </>
          )}
          {added?.shown ? ' It is shown now.' : added?.note ? ` ${added.note}` : ''}
        </p>
        {added ? <p className="path">{added.path}</p> : null}
        {result.mine ? <MineNote mine={result.mine} /> : null}
        <div className="row-actions">
          <button type="button" className="button button-primary" onClick={closePackFileDialog}>
            Done
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="download-body">
      <FileSummary file={file} />
      <p className="download-note" data-testid="add-where">
        {adds.copy ? (
          <>
            It is copied into the packs folder, <span className="path-inline">{adds.folder}</span>,
            and read from there; the file you chose is left as it is.
            {adds.renamed
              ? ` Another file there is named ${file.fileName}, so the copy is named ${adds.fileName}.`
              : ''}
          </>
        ) : (
          <>
            It is in the packs folder already, as {adds.fileName}, so nothing is copied. Atlas reads
            it there.
          </>
        )}
      </p>
      {installed ? (
        <>
          <Compare
            header={header}
            installed={installed.details}
            title={installed.title}
            kind={kind}
            now="shown now"
          />
          {freshness ? (
            <p
              className="download-note"
              data-testid="import-verdict"
              data-verdict={freshness.verdict}
            >
              {freshnessText(freshness, undefined, true)}
            </p>
          ) : null}
        </>
      ) : null}
      {adds.note ? (
        <p className="download-note" data-testid="add-note">
          {adds.note}
        </p>
      ) : null}
      {installed ? (
        <p className="download-note" data-testid="add-kept">
          Adding it changes nothing in the game shown now, and{' '}
          {kind === 'map' ? 'your found marks are kept.' : 'your progress is kept.'}
        </p>
      ) : null}
      {file.blocked ? (
        <p className="download-error" data-testid="import-blocked">
          {file.blocked}
        </p>
      ) : null}
      {error ? (
        <p className="download-error" role="alert" data-testid="pack-file-error">
          {error}
        </p>
      ) : null}
      {running ? (
        <JobProgress verb={adds.copy ? 'Adding' : 'Reading'} />
      ) : file.blocked ? (
        <div className="row-actions">
          <button type="button" className="button" onClick={closePackFileDialog}>
            Close
          </button>
        </div>
      ) : (
        <div className="row-actions">
          <button
            type="button"
            className="button button-primary"
            data-testid="import-start"
            onClick={start}
          >
            {adds.copy ? 'Add' : 'Read it'}
          </button>
          <button type="button" className="button" onClick={closePackFileDialog}>
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}

/** The file and the installed game side by side; for a file of pages, without map images. */
function Compare({
  header,
  installed,
  title,
  kind,
  now = 'installed now',
}: {
  header: PackFileHeader;
  installed: PackDetails | null;
  title: string;
  kind: PackKind;
  /** How the column of the game there now is headed, after its title. */
  now?: string;
}) {
  const date = (iso: string | null | undefined) => (iso ? <When iso={iso} /> : 'Not recorded');
  const fileImages = imagesDownloadedAt(header);
  const rows: [string, ReactNode, ReactNode][] = [
    ['Version', header.packVersion, installed?.pack.packVersion ?? '—'],
    [
      'Pages last read',
      date(header.source.newestPageAt),
      installed ? date(installed.source.newestPageAt) : '—',
    ],
    [
      'Contents',
      contentsText(header.contents, headerPages(header)),
      installed ? contentsText(installed.contents, detailsPages(installed)) : '—',
    ],
  ];
  if (kind === 'map') {
    rows.push([
      'Map images',
      <>
        {imagesText(header)}
        {fileImages ? (
          <>
            {' '}
            Downloaded on <When iso={fileImages} />.
          </>
        ) : null}
      </>,
      installed ? (
        <>
          {installedImagesText(installed)}
          {installed.imagesAt ? (
            <>
              {' '}
              Last on <When iso={installed.imagesAt} />.
            </>
          ) : null}
        </>
      ) : (
        '—'
      ),
    ]);
  }
  rows.push([
    'Made',
    <>
      Exported on <When iso={header.exportedAt} />
    </>,
    installed?.packFile ? (
      <>
        Imported from {installed.packFile.fileName} on <When iso={installed.packFile.importedAt} />
      </>
    ) : installed ? (
      sourceText(installed.source)
    ) : (
      '—'
    ),
  ]);
  return (
    <table className="pack-compare" data-testid="import-compare">
      <thead>
        <tr>
          <th scope="col">
            <span className="visually-hidden">What</span>
          </th>
          <th scope="col">In this file</th>
          <th scope="col">
            {title}, {now}
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, file, now]) => (
          <tr key={label}>
            <th scope="row">{label}</th>
            <td>{file}</td>
            <td>{now}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
