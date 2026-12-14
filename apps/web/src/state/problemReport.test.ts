import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ImportJob } from './importJobs';

vi.mock('../desktop', () => ({ desktop: null }));

const { problemAsk, problemReportName, problemReportSavedLine } = await import('./problemReport');
const { jobsOfImport, problemRules, rulesMinor } = await import('./problemReportImport');
const { noteAppError, resetAppErrors } = await import('./appErrors');

afterEach(() => {
  resetAppErrors();
});

const job = (id: string, urls: string[]): ImportJob => ({
  id,
  name: id,
  createdAt: '2026-12-10T09:00:00.000Z',
  updatedAt: '2026-12-10T09:00:00.000Z',
  what: {
    kind: 'pages',
    site: 'Harbour Wiki',
    pages: urls.map((url) => ({ url, title: url, importerId: 'other-wikis' })),
  },
});

describe('the report’s file', () => {
  it('is named after what it is of, with the day', () => {
    const at = new Date(2026, 11, 3, 10, 0);
    expect(problemReportName('example-wiki', at)).toBe(
      'example-wiki-problem-report-2026-12-03.zip',
    );
    expect(problemReportName('Atlas Importer', at)).toBe(
      'atlas-importer-problem-report-2026-12-03.zip',
    );
    expect(problemReportName('///', at)).toBe('atlas-problem-report-2026-12-03.zip');
  });

  it('says it was saved and that nothing was sent', () => {
    expect(problemReportSavedLine({ name: 'a.zip', files: [], bytes: 1 })).toBe(
      'Saved the problem report a.zip. Nothing was sent anywhere: send the file to whoever helps you.',
    );
  });
});

describe('problemAsk', () => {
  it('gives the screen and the errors met lately, and no import for the app’s report', async () => {
    noteAppError('Lists', new Error('broke'), { at: new Date('2026-12-10T09:00:00Z') });
    const ask = await problemAsk('Settings');
    expect(ask.screen).toBe('Settings');
    expect(ask.errors).toEqual([
      { at: '2026-12-10T09:00:00.000Z', screen: 'Lists', message: 'Error: broke' },
    ]);
    expect(ask.import).toBeUndefined();
  });

  it('gives a job of no game in the Library by its entry alone', async () => {
    const one = job('job-quay', ['https://harbour.example.net/wiki/Quay']);
    const ask = await problemAsk('Downloads', { job: one });
    expect(ask.import).toEqual({
      packId: '',
      title: 'job-quay',
      address: '',
      rules: null,
      job: one,
      offline: null,
    });
  });
});

describe('the parts of an import', () => {
  it('reads the minor version a rules file says it needs', () => {
    expect(rulesMinor('{"minor": 3}')).toBe(3);
    expect(rulesMinor('{"minor": "3"}')).toBeNull();
    expect(rulesMinor('not json')).toBeNull();
  });

  it('gives the rules file with its key, and whose it is', () => {
    const entry = {
      name: 'harbour.atlas-site.json',
      own: true,
      key: 'own/harbour',
      importer: 'Other wikis',
    };
    expect(problemRules(entry as never, '{"minor":1}')).toEqual({
      name: 'harbour.atlas-site.json',
      own: true,
      key: 'own/harbour',
      minor: 1,
      comesWith: null,
      text: '{"minor":1}',
    });
  });

  it('finds the jobs that read the import’s pages', () => {
    const jobs = [
      job('quay', ['https://harbour.example.net/wiki/Quay']),
      job('other', ['https://tides.example.org/wiki/Bells']),
    ];
    const found = jobsOfImport(
      { packId: 'harbour', pages: ['https://harbour.example.net/wiki/Quay#Top'] },
      jobs,
    );
    expect(found.map((one) => one.id)).toEqual(['quay']);
  });
});
