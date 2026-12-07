import { useEffect, useId } from 'react';
import { followFor, usedAdding, useAdding } from '../state/addingDefaults';
import { FOLLOW_CHOICES, type FollowLinks } from '../state/followLinks';
import { loadWikiNotes, setWikiFollow, useWikiNotes } from '../state/wikiNotes';
import { InfoTip } from '../importer/ui';

/** The choices in the few words of the bar; the whole sentences are behind the "i". */
const SHORT: Record<FollowLinks, string> = {
  ticked: 'Only these',
  linked: 'Pages they link to',
  all: 'Every page those lead to',
};

/**
 * "Also read": how far a session follows the links of the pages it reads
 * (see `followLinks.ts`), one choice of three in one row, with what each
 * does behind the "i". Kept per importer; nothing is read until the person
 * starts the session.
 */
export function FollowLinksChoice({
  importerId,
  disabled = false,
}: {
  importerId: string;
  disabled?: boolean;
}) {
  const chosen = useWikiNotes((s) => s.byImporter[importerId]?.follow);
  // As chosen for this importer's wikis, else as the default settings of adding say.
  const preferred = useAdding((s) => usedAdding(s).follow);
  const follow = followFor(chosen, preferred);
  const name = useId();
  useEffect(() => {
    void loadWikiNotes(importerId);
  }, [importerId]);
  return (
    <fieldset
      className="also-read"
      data-testid="follow-links"
      data-follow={follow}
      disabled={disabled}
    >
      <legend className="also-read-title">Also read</legend>
      <InfoTip label="About Also read" testId="follow-links-info">
        {FOLLOW_CHOICES.map((choice) => (
          <span key={choice.id} className="imp-pop-line">
            <strong>{choice.label}.</strong> {choice.sentence}
          </span>
        ))}
        <span className="imp-pop-line">
          Links are followed only to the wiki’s own pages, never to a page read before or left out,
          and each page is read once, at the pace its rules file sets. A session has no page limit:
          the bar shows how many pages it has read and found as it goes, and Stop ends it after the
          pages open now. Pages found and not read stay listed as found, to read in another session.
        </span>
      </InfoTip>
      <span className="imp-seg also-read-choices">
        {FOLLOW_CHOICES.map((choice) => (
          <label
            key={choice.id}
            className="imp-seg-choice also-read-choice"
            data-on={follow === choice.id ? 'true' : undefined}
            title={`${choice.label}. ${choice.sentence}`}
            data-testid={`follow-links-${choice.id}`}
          >
            <input
              type="radio"
              className="visually-hidden"
              name={name}
              value={choice.id}
              checked={follow === choice.id}
              onChange={() => void setWikiFollow(importerId, choice.id)}
            />
            <FollowMark follow={choice.id} />
            {SHORT[choice.id]}
          </label>
        ))}
      </span>
    </fieldset>
  );
}

/** A small drawing of how far links are followed: one dot, a dot and its links, or links of links. */
function FollowMark({ follow }: { follow: FollowLinks }) {
  return (
    <svg
      className="also-read-mark"
      width={follow === 'all' ? 30 : follow === 'linked' ? 22 : 8}
      height="12"
      viewBox={`0 0 ${follow === 'all' ? 30 : follow === 'linked' ? 22 : 8} 12`}
      aria-hidden="true"
    >
      <circle cx="4" cy="6" r="3" fill="currentColor" />
      {follow !== 'ticked' ? (
        <>
          <path d="M7 6h6M13 2v8" stroke="currentColor" strokeWidth="1.2" fill="none" />
          <circle cx="17" cy="2" r="1.6" fill="currentColor" />
          <circle cx="17" cy="6" r="1.6" fill="currentColor" />
          <circle cx="17" cy="10" r="1.6" fill="currentColor" />
        </>
      ) : null}
      {follow === 'all' ? (
        <>
          <path d="M19 2h5M19 6h5M19 10h5" stroke="currentColor" strokeWidth="1" fill="none" />
          <circle cx="26" cy="2" r="1.3" fill="currentColor" />
          <circle cx="26" cy="6" r="1.3" fill="currentColor" />
          <circle cx="26" cy="10" r="1.3" fill="currentColor" />
        </>
      ) : null}
    </svg>
  );
}
