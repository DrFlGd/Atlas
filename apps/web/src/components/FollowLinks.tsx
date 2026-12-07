import { useEffect, useId } from 'react';
import { followFor, usedAdding, useAdding } from '../state/addingDefaults';
import { FOLLOW_CHOICES } from '../state/followLinks';
import { loadWikiNotes, setWikiFollow, useWikiNotes } from '../state/wikiNotes';

/**
 * Where the person starts reading a wiki's pages: how far the go follows
 * the links of the pages it reads (see `followLinks.ts`), one choice of
 * three, each with what it does. Kept per importer; nothing is read until
 * the person starts the go.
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
  const noteId = useId();
  useEffect(() => {
    void loadWikiNotes(importerId);
  }, [importerId]);
  return (
    <fieldset
      className="follow-links"
      data-testid="follow-links"
      data-follow={follow}
      disabled={disabled}
      aria-describedby={noteId}
    >
      <legend>Pages to read</legend>
      <div className="follow-links-options">
        {FOLLOW_CHOICES.map((choice) => (
          <label
            key={choice.id}
            className="follow-links-option"
            data-testid={`follow-links-${choice.id}`}
          >
            <input
              type="radio"
              name={name}
              value={choice.id}
              checked={follow === choice.id}
              onChange={() => void setWikiFollow(importerId, choice.id)}
            />
            <span>
              <strong>{choice.label}</strong>
              <span className="muted small">{choice.sentence}</span>
            </span>
          </label>
        ))}
      </div>
      <p className="muted small" id={noteId}>
        Links are followed only to the wiki’s own pages, never to a page read before or left out,
        and each page is read once, at the pace its rules file sets. A session has no page limit:
        the bar shows how many pages it has read and found as it goes, and Stop ends it after the
        page open now. Pages found and not read stay listed as found, to read in another session.
      </p>
    </fieldset>
  );
}
