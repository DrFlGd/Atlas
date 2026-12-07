import { useEffect, useMemo } from 'react';
import type { ListedPack } from '../desktop';
import { useDownloadsView } from '../state/downloadsView';
import { gameKind, useGameFacts, type GameFacts, type GameKind } from '../state/gameFacts';
import { useImport } from '../state/importing';
import { useImportJobs, type ImportJob } from '../state/importJobs';
import {
  downloadsOf,
  importKeys,
  importLive,
  jobOf,
  runFacts,
  runTouches,
  wikiPageCounts,
  type ImportFacts,
  type ImportLive,
} from '../state/importsView';
import type { QueueEntry } from '../state/jobQueue';
import type { RunState } from '../state/importRun';
import { hostOf } from '../state/siteFacts';
import { useAtlas } from '../state/store';
import { loadWikiNotes, useWikiNotes, type WikiNotes } from '../state/wikiNotes';
import { useTick } from './shown';

/** One import, as Imports lists it and its view shows it. */
export interface ImportRow {
  pack: ListedPack;
  kind: GameKind;
  /** Its site's host, from the first page it was made from; null when it records none. */
  host: string | null;
  /** The first page it was made from. */
  url: string | null;
  facts: ImportFacts;
  live: ImportLive;
  game: GameFacts | undefined;
  notes: WikiNotes | undefined;
  /** The session reading its pages now, or the one that stopped last. */
  run: RunState | null;
  job: { job: ImportJob; entry: QueueEntry } | null;
}

/**
 * The imports: every map, wiki or guide of the Library that was added from
 * a site, each with where it stands. Worked out from what the app holds;
 * nothing is read from a site.
 */
export function useImports(): ImportRow[] {
  const packs = useAtlas((s) => s.library?.packs);
  const byId = useGameFacts((s) => s.byId);
  const notes = useWikiNotes((s) => s.byImporter);
  const phase = useImport((s) => s.phase);
  const jobs = useImportJobs((s) => s.jobs);
  const queue = useImportJobs((s) => s.queue);
  const downloads = useDownloadsView((s) => s.jobs);
  // "Finished today" turns into "Finished yesterday" without a reload.
  const minute = useTick(true, 60_000);
  const imported = useMemo(() => (packs ?? []).filter((pack) => pack.imported), [packs]);
  const importerIds = [...new Set(imported.map((pack) => pack.imported!.importerId))].join(' ');
  useEffect(() => {
    for (const importerId of importerIds.split(' ').filter(Boolean)) {
      void loadWikiNotes(importerId);
    }
  }, [importerIds]);
  return useMemo(() => {
    const run = phase.kind === 'run' || phase.kind === 'listing' ? phase.run : null;
    const now = new Date(minute);
    return imported.map((pack): ImportRow => {
      const game = byId[pack.id];
      const kind = gameKind(pack, game?.details ?? null);
      const own = notes[pack.imported!.importerId];
      const keys = importKeys(pack, kind === 'wiki' ? own : undefined);
      const touching = run && runTouches(run, pack.id, keys) ? run : null;
      const job = jobOf(keys, jobs, queue);
      const url = pack.pages?.[0]?.url ?? null;
      const facts: ImportFacts = {
        pages:
          kind === 'wiki'
            ? wikiPageCounts(pack, own, game?.details?.contents.guides ?? pack.pages?.length ?? 0)
            : null,
        run: touching ? runFacts(touching) : null,
        job: job
          ? {
              status: job.entry.status,
              done: job.entry.diagnostics.pagesDone,
              total: Math.max(job.entry.diagnostics.pagesFound, job.entry.diagnostics.pagesDone),
            }
          : null,
        downloads: downloadsOf(pack.id, kind === 'wiki', downloads),
        readAt: game?.details?.source.newestPageAt ?? null,
      };
      return {
        pack,
        kind,
        host: url ? hostOf(url) : null,
        url,
        facts,
        live: importLive(facts, now),
        game,
        notes: own,
        run: touching,
        job,
      };
    });
  }, [imported, byId, notes, phase, jobs, queue, downloads, minute]);
}
