import { NO_LICENCE_RECORDED, type AtlasImporter, type SiteLicence } from '@atlas/importer-api';
import { describe, expect, it } from 'vitest';
import { convertWithLicence, unstatedLicence } from './importing';
import { licenceToCheck, sitesToCheckOf } from './licenceCheck';

/**
 * The licence of a page, in order: the one the page states (the importer
 * reads it), else the person's answer for the site, else the site's rules
 * file's; with neither, the page is read anyway with the licence not
 * stated, and the site is "licence to check". Nothing waits on the person.
 */

const answer: SiteLicence = {
  name: 'CC BY-SA 4.0',
  url: 'https://creativecommons.org/licenses/by-sa/4.0/',
  confirmedAt: '2026-12-01T00:00:00.000Z',
};

/** A made-up importer's convert: the page states `stated`, the file answers `file`, `ask` as the file says. */
const reader =
  ({ stated, file, ask = true }: { stated?: string; file?: string; ask?: boolean }) =>
  (given: SiteLicence | undefined) => {
    const licence = stated ?? given?.name ?? file;
    return Promise.resolve(
      licence
        ? { ok: true as const, licence }
        : { ok: false as const, ...(ask ? { askLicence: true } : {}) },
    );
  };

describe('the licence a page is read under', () => {
  it('takes the licence the page states, over any answer', async () => {
    const read = await convertWithLicence(answer, reader({ stated: 'CC BY 4.0' }));
    expect(read).toEqual({ outcome: { ok: true, licence: 'CC BY 4.0' }, unstated: false });
  });

  it('takes the person’s answer for the site over the file’s', async () => {
    const read = await convertWithLicence(answer, reader({ file: 'Blank' }));
    expect(read).toEqual({ outcome: { ok: true, licence: 'CC BY-SA 4.0' }, unstated: false });
  });

  it('takes the file’s answer when the person gave none', async () => {
    const read = await convertWithLicence(undefined, reader({ file: 'Blank' }));
    expect(read).toEqual({ outcome: { ok: true, licence: 'Blank' }, unstated: false });
  });

  it('reads a page anyway, with the licence not stated, when nothing answers and the file asks', async () => {
    const read = await convertWithLicence(undefined, reader({}));
    expect(read.unstated).toBe(true);
    expect(read.outcome).toEqual({ ok: true, licence: NO_LICENCE_RECORDED });
  });

  it('reads at once with the licence not stated for a site known to ask', async () => {
    const asked: (SiteLicence | undefined)[] = [];
    const read = await convertWithLicence(
      undefined,
      (given) => {
        asked.push(given);
        return reader({})(given);
      },
      { unstatedFirst: true },
    );
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ basis: 'none', name: NO_LICENCE_RECORDED });
    expect(read.unstated).toBe(true);
  });

  it('keeps the meaning of { "ask": false }: a page that states none is not read', async () => {
    const read = await convertWithLicence(undefined, reader({ ask: false }));
    expect(read).toEqual({ outcome: { ok: false }, unstated: false });
  });

  it('records the licence not stated as none, kept for the person’s own use', () => {
    expect(unstatedLicence('2026-12-10T00:00:00.000Z')).toEqual({
      basis: 'none',
      name: NO_LICENCE_RECORDED,
      confirmedAt: '2026-12-10T00:00:00.000Z',
    });
  });
});

describe('a site whose licence is to check', () => {
  const importer: Pick<AtlasImporter, 'siteInfo' | 'fetch' | 'pageReader' | 'browseReader'> = {
    pageReader: '() => null',
    fetch: { addresses: (url: string) => [url] },
    siteInfo: (url) => ({ key: new URL(url).hostname, ways: ['fetch'] }),
  };
  const pages = (...urls: string[]) => urls.map((url) => ({ url, mapId: null }));

  it('is one of a game kept for personal use that nothing answers for', () => {
    expect(licenceToCheck(true, {}, undefined)).toBe(true);
    expect(licenceToCheck(false, {}, undefined)).toBe(false);
    expect(licenceToCheck(true, {}, { licence: answer })).toBe(false);
    expect(licenceToCheck(true, { rulesLicence: { basis: 'none', name: 'x' } }, undefined)).toBe(
      false,
    );
  });

  it('is listed once for each site of the game, in the order of its pages', () => {
    const pack = {
      personalUse: true,
      pages: pages(
        'https://b.example/wiki/One',
        'https://a.example/wiki/Two',
        'https://b.example/wiki/Three',
      ),
    };
    expect(sitesToCheckOf(importer, pack, {}).map((site) => site.key)).toEqual([
      'b.example',
      'a.example',
    ]);
    expect(
      sitesToCheckOf(importer, pack, { 'b.example': { licence: answer } }).map((site) => site.key),
    ).toEqual(['a.example']);
    expect(sitesToCheckOf(importer, { ...pack, personalUse: false }, {})).toEqual([]);
  });
});
