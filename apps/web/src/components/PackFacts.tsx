import { detailsPages } from '../state/contentsWords';
import type { PackDetails } from '../desktop';
import {
  contentsText,
  installedImagesText,
  localDate,
  lookText,
  sourceText,
  stylesText,
} from './packFileText';

/**
 * Facts about a game's pack, shared by the Library's "What this game holds" and the
 * pack file dialog: dates are shown in local time, with the exact time
 * in UTC as their tooltip.
 */

/** A date in local time, with the exact time in UTC as its tooltip. */
export function When({ iso }: { iso: string }) {
  return (
    <time dateTime={iso} title={iso}>
      {localDate(iso)}
    </time>
  );
}

/** What is known about an installed game: where its data came from and when, and its map images. */
export function PackDetailsView({ details }: { details: PackDetails }) {
  const { pack, source } = details;
  const styles = stylesText(details.styles);
  return (
    <dl className="pack-details" data-testid="pack-details">
      <dt>Source</dt>
      <dd>{sourceText(source)}</dd>
      {source.newestPageAt ? (
        <>
          <dt>Pages last read</dt>
          <dd>
            <When iso={source.newestPageAt} />
            {source.oldestPageAt && source.oldestPageAt !== source.newestPageAt ? (
              <>
                {' '}
                (the oldest on <When iso={source.oldestPageAt} />)
              </>
            ) : null}
          </dd>
        </>
      ) : null}
      <dt>Pack version</dt>
      <dd>
        {pack.packVersion}
        {pack.gamePatch ? `, for game patch ${pack.gamePatch}` : ''}
      </dd>
      <dt>Contents</dt>
      <dd>{contentsText(details.contents, detailsPages(details))}</dd>
      <dt>Map images</dt>
      <dd>
        {installedImagesText(details)}
        {details.imagesAt ? (
          <>
            {' '}
            Last downloaded on <When iso={details.imagesAt} />.
          </>
        ) : null}
      </dd>
      {styles ? (
        <>
          <dt>Style sheets kept</dt>
          <dd data-testid="pack-details-styles">{styles}</dd>
        </>
      ) : null}
      {details.look ? (
        <>
          <dt>The wiki’s own look</dt>
          <dd data-testid="pack-details-look">{lookText(details.look)}</dd>
        </>
      ) : null}
      {details.readFrom ? (
        <>
          <dt>Pack file</dt>
          <dd data-testid="pack-details-read-from">
            Read from {details.readFrom.fileName} where it lies (made with{' '}
            {details.readFrom.header.exportedBy.name} {details.readFrom.header.exportedBy.version}{' '}
            on <When iso={details.readFrom.header.exportedAt} />
            ). Atlas never changes this file.
          </dd>
        </>
      ) : null}
      {details.packFile ? (
        <>
          <dt>Pack file</dt>
          <dd>
            Imported from {details.packFile.fileName} on <When iso={details.packFile.importedAt} />{' '}
            (made with {details.packFile.header.exportedBy.name}{' '}
            {details.packFile.header.exportedBy.version} on{' '}
            <When iso={details.packFile.header.exportedAt} />)
          </dd>
        </>
      ) : null}
    </dl>
  );
}
