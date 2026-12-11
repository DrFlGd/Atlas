import { beforeAll, describe, expect, it } from 'vitest';
import { jobsUnreadable, loadJobs, saveJob, unreadableJobs, useImportJobs } from './importJobs';
import { openProgressStore, progressStore, SETTINGS } from './services';

describe('saved jobs that cannot be read', () => {
  beforeAll(async () => {
    // No IndexedDB here: the store kept in memory, as in a browser that allows none.
    await openProgressStore();
  });

  it('tells a list that cannot be read from no list at all', () => {
    expect(unreadableJobs(null)).toBe(false);
    expect(unreadableJobs(undefined)).toBe(false);
    expect(unreadableJobs([])).toBe(false);
    expect(unreadableJobs({ jobs: 'from a newer app' })).toBe(true);
    expect(unreadableJobs('broken')).toBe(true);
  });

  it('never writes over them: changes stay in this session only', async () => {
    const saved = { jobs: 'from a newer app' };
    await progressStore().putSetting(SETTINGS.importJobs, saved);
    await loadJobs();
    expect(jobsUnreadable()).toBe(true);
    const job = await saveJob({
      kind: 'pages',
      site: 'Demo map site',
      pages: [{ url: 'https://maps.example.com/a/east', title: 'East', importerId: 'demo' }],
    });
    expect(job).not.toBeNull();
    expect(useImportJobs.getState().jobs).toHaveLength(1);
    expect(await progressStore().getSetting(SETTINGS.importJobs)).toEqual(saved);
  });
});
