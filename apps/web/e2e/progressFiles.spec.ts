import type { Page } from '@playwright/test';
import { expect, test } from './layout';
import { collectErrors, demoLocations, expectOverallFound, openMap, selectByName } from './helpers';

/**
 * Found marks kept as a file in the maps folder, in the desktop app: the
 * game's progress file is merged in when the game is shown, written a
 * moment after a mark, merged again when the window comes back to the
 * front (what another app such as the Importer wrote), and "Go back to a
 * backup" in Profiles. A stand-in shell keeps the file in the page and
 * merges as the real one does (newest change wins); the file, its lock,
 * its backups and an unreadable file are covered by the shell's own tests
 * (`src-tauri/src/progressfile.rs`), the merge by core's
 * (`progress/progressFile.test.ts`).
 */

test.use({ layout: 'standard' });

interface Row {
  profileId: string;
  targetId: string;
  updatedAt: number;
  deleted: boolean;
}

interface FileShell {
  file: string | null;
  backups: { name: string; savedAt: string; text: string }[];
  calls: { command: string; forceBackup?: boolean }[];
}

const profile = {
  id: 'other-app',
  gameId: 'demo',
  name: 'Playthrough 1',
  createdAt: 5,
  updatedAt: 5,
  deleted: false,
};

function fileText(rows: Row[]): string {
  return JSON.stringify({
    format: 'atlas-progress-file',
    version: 1,
    gameId: 'demo',
    savedAt: '2026-12-13T12:00:00.000Z',
    savedBy: 'Atlas Importer 0.0.0',
    profiles: [profile],
    progress: rows.map((row) => ({ ...row, state: 'found', source: 'manual' })),
    presets: [],
  });
}

/** The stand-in shell, run in the page before the app. */
function installFileShell(start: { file: string | null; backups: FileShell['backups'] }) {
  const shell: FileShell = { file: start.file, backups: start.backups, calls: [] };
  (window as unknown as { __fileShell: FileShell }).__fileShell = shell;
  type Rec = Record<string, unknown>;
  const keyOf = (list: string, r: Rec) =>
    list === 'progress' ? `${String(r.profileId)}|${String(r.targetId)}` : String(r.id);
  const merge = (there: Rec, incoming: Rec) => {
    const out: Rec = { ...there, savedAt: incoming.savedAt, savedBy: incoming.savedBy };
    for (const list of ['profiles', 'progress', 'presets']) {
      const keyed = new Map<string, Rec>();
      for (const r of (there[list] as Rec[] | undefined) ?? []) keyed.set(keyOf(list, r), r);
      for (const r of (incoming[list] as Rec[] | undefined) ?? []) {
        const old = keyed.get(keyOf(list, r));
        if (!old || (r.updatedAt as number) > (old.updatedAt as number))
          keyed.set(keyOf(list, r), r);
      }
      out[list] = [...keyed.values()];
    }
    return out;
  };
  const invoke = (command: string, args: Rec = {}) => {
    switch (command) {
      case 'desktop_info':
        return Promise.resolve({
          name: 'Atlas',
          version: '0.0.0',
          platform: 'windows',
          downloads: false,
          folders: true,
          maps: true,
          progressFiles: true,
          progressFile: true,
          imports: false,
        });
      case 'progress_file_sync': {
        shell.calls.push({ command, forceBackup: args.forceBackup as boolean });
        const incoming = JSON.parse(args.contents as string) as Rec;
        let there: Rec | null = null;
        let setAside: string | null = null;
        if (shell.file !== null) {
          try {
            there = JSON.parse(shell.file) as Rec;
          } catch {
            setAside = 'demo.progress.2026-12-13T12-00-00Z.unreadable.json';
          }
        }
        const merged = there ? merge(there, incoming) : incoming;
        shell.file = JSON.stringify(merged);
        return Promise.resolve({
          contents: shell.file,
          written: true,
          newer: false,
          setAside,
          backup: null,
        });
      }
      case 'progress_file_backups':
        shell.calls.push({ command });
        return Promise.resolve(
          shell.backups.map(({ name, savedAt, text }) => ({ name, savedAt, bytes: text.length })),
        );
      case 'progress_file_backup_read':
        return Promise.resolve(shell.backups.find((b) => b.name === args.name)?.text ?? '');
      default:
        return Promise.resolve(null);
    }
  };
  (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = { invoke };
}

const fileShell = (page: Page) =>
  page.evaluate(() => (window as unknown as { __fileShell: FileShell }).__fileShell);

test('found marks are kept in the game’s progress file, shared with another app, with backups to go back to', async ({
  page,
  request,
}) => {
  const errors = collectErrors(page);
  const relics = (await demoLocations(request)).filter(
    (l) => l.categoryId === 'demo:cat:relic' && l.mapId === 'demo:map:world',
  );
  const [first, second, third] = relics;
  // The other app found one relic; a backup of a morning holds it alone.
  const start = fileText([
    { profileId: 'other-app', targetId: first!.id, updatedAt: 100, deleted: false },
  ]);
  await page.addInitScript(installFileShell, {
    file: start,
    backups: [
      {
        name: 'demo.progress.2026-12-13T09-00-00Z.json',
        savedAt: '2026-12-13T09:00:00Z',
        text: start,
      },
    ],
  });
  await openMap(page);
  // Merged in as the game is shown: its profile, and its mark.
  await expectOverallFound(page, 1);
  await expect(page.locator('.touch-rail-profile')).toHaveAttribute(
    'aria-label',
    'Profile: Playthrough 1',
  );

  // A mark here is written to the file a moment later.
  await selectByName(page, second!.name);
  await page.keyboard.press('f');
  await expectOverallFound(page, 2);
  await expect
    .poll(async () => (await fileShell(page)).file ?? '', { timeout: 10_000 })
    .toContain(second!.id);

  // The other app marks a third; when this window comes back to the front, it shows.
  await page.evaluate(
    ({ id }) => {
      const shell = (window as unknown as { __fileShell: FileShell }).__fileShell;
      const file = JSON.parse(shell.file!) as { progress: Record<string, unknown>[] };
      file.progress.push({
        profileId: 'other-app',
        targetId: id,
        state: 'found',
        source: 'manual',
        updatedAt: Date.now(),
        deleted: false,
      });
      shell.file = JSON.stringify(file);
      window.dispatchEvent(new Event('focus'));
    },
    { id: third!.id },
  );
  await expectOverallFound(page, 3);

  // Profiles says where it is kept, and goes back to a backup.
  await page.locator('.touch-rail-profile').click();
  const dialog = page.getByTestId('profile-dialog');
  const kept = dialog.getByTestId('progress-file');
  await expect(kept).toContainText('is also kept in the Maps folder, as demo.progress.json');
  await expect(kept).toContainText('Atlas and Atlas Importer share it.');
  await kept.getByTestId('progress-backups-open').click();
  await expect(kept.getByTestId('progress-backup')).toHaveCount(1);
  await kept.getByTestId('progress-backup').first().click();
  await expect(kept.getByTestId('progress-backup-contents')).toContainText(
    'It holds Playthrough 1 (one mark).',
  );
  await kept.getByTestId('progress-backup-restore').click();
  await expect(page.getByTestId('toast')).toContainText('Went back to the backup of');
  await expectOverallFound(page, 1);
  // The file as it was is kept as a backup first, and the file is what the backup holds.
  expect((await fileShell(page)).calls.some((c) => c.forceBackup === true)).toBe(true);
  await expect
    .poll(async () => {
      const file = JSON.parse((await fileShell(page)).file!) as { progress: Row[] };
      return file.progress.filter((r) => !r.deleted).map((r) => r.targetId);
    })
    .toEqual([first!.id]);
  expect(errors).toEqual([]);
});

test('an unreadable progress file is kept aside, said, and never written over', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.addInitScript(installFileShell, { file: '{ half a fi', backups: [] });
  await openMap(page);
  await expect(page.getByTestId('toast')).toContainText(
    'could not be read, so it was kept aside in the Maps folder as demo.progress.2026-12-13T12-00-00Z.unreadable.json',
  );
  expect(errors).toEqual([]);
});

test('in a browser, progress is kept as before: no file, no backups', async ({ page }) => {
  await openMap(page);
  await page.locator('.touch-rail-profile').click();
  await expect(page.getByTestId('profile-dialog')).toBeVisible();
  await expect(page.getByTestId('progress-file')).toHaveCount(0);
});
