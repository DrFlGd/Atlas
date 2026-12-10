import { siteInfoOf, type AtlasImporter, type SiteInfo } from '@atlas/importer-api';
import { useEffect, useMemo, useState } from 'react';
import type { ListedPack } from '../desktop';
import { loadImporters } from './importing';
import { useAtlas } from './store';
import { loadWikiNotes, useWikiNotes, type SiteChoices } from './wikiNotes';

/**
 * A licence "to check": a page that states no licence is read anyway (see
 * `convertWithLicence` in `importing.ts`), its licence recorded as not
 * stated, never with a question that waits on the person. Its game is then
 * kept for personal use (the manifest's `personalUse`). The site's licence
 * is to check while the game is, and nothing answers for the site: neither
 * the person (their answer kept with the importer's wiki notes) nor its
 * rules file (`SiteInfo.rulesLicence`). The person sets it on the wiki's
 * screen or where they export the game, at any time; the games read from
 * the site are then built again from their saved pages, so the pages
 * already read take it (`answerSiteLicence`). Nothing here reads a page.
 */

/** Said where a game is exported while the licence of a site it was read from is to check. */
export const exportLicenceCheck = (sites: number): string =>
  `Before you export it, check the licence of the ${sites === 1 ? 'site' : 'sites'} below. You can still export without setting it: the file then keeps these pages for your own use.`;

/** Whether the licence of a site is to check, for a game read from it. */
export function licenceToCheck(
  personalUse: boolean,
  site: Pick<SiteInfo, 'rulesLicence'>,
  choices: Pick<SiteChoices, 'licence'> | undefined,
): boolean {
  return personalUse && !choices?.licence && !site.rulesLicence;
}

/**
 * The sites a game was read from whose licence is to check (see
 * {@link licenceToCheck}), each once, in the order of its pages. None for
 * a game not kept for personal use, or for an importer that does not say
 * what its sites are (no answer can be kept for one).
 */
export function sitesToCheckOf(
  importer: Pick<AtlasImporter, 'siteInfo' | 'fetch' | 'pageReader' | 'browseReader'>,
  pack: Pick<ListedPack, 'personalUse' | 'pages'>,
  sites: Readonly<Record<string, SiteChoices>>,
): SiteInfo[] {
  if (pack.personalUse !== true || !importer.siteInfo) return [];
  const seen = new Map<string, SiteInfo>();
  for (const page of pack.pages ?? []) {
    const info = siteInfoOf(importer, page.url);
    if (!seen.has(info.key)) seen.set(info.key, info);
  }
  return [...seen.values()].filter((info) => licenceToCheck(true, info, sites[info.key]));
}

/** A game's sites whose licence is to check, with the importer that read them. */
export interface LicenceToCheck {
  importerId: string;
  sites: SiteInfo[];
}

/** The sites of a game in the Library whose licence is to check, followed as answers change. */
export function useLicenceToCheck(packId: string): LicenceToCheck | null {
  const listed = useAtlas((s) => s.library?.packs.find((pack) => pack.id === packId));
  const importerId = listed?.imported?.importerId ?? null;
  const sites = useWikiNotes((s) => (importerId ? s.byImporter[importerId]?.sites : undefined));
  const [importer, setImporter] = useState<AtlasImporter | null>(null);
  useEffect(() => {
    if (!importerId) return;
    let live = true;
    void loadWikiNotes(importerId).catch(() => undefined);
    void loadImporters().then((all) => {
      if (live) setImporter(all.find((one) => one.id === importerId) ?? null);
    });
    return () => {
      live = false;
    };
  }, [importerId]);
  return useMemo(() => {
    if (!listed || !importerId || importer?.id !== importerId) return null;
    const toCheck = sitesToCheckOf(importer, listed, sites ?? {});
    return toCheck.length > 0 ? { importerId, sites: toCheck } : null;
  }, [listed, importerId, importer, sites]);
}
