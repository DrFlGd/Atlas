// @ts-check
/**
 * Every shell command, called once from the app's window: on the built app,
 * where the capabilities are applied, each command the build has must be
 * reached (it answers, or refuses the empty arguments it is given), and on
 * a build without downloads each download command must not exist.
 *
 *   pnpm --filter @atlas/desktop test:e2e:commands [path/to/binary]
 *
 * The lists come from `src-tauri/build.rs` (`COMMANDS`, and
 * `DOWNLOAD_COMMANDS` in a build with downloads), which the shell's unit
 * test `command_lists.rs` compares with the commands registered in
 * `lib.rs`, the capabilities of both builds and the calls of the web app.
 * A command missing from a capability is refused at run time ("not allowed
 * by ACL"), which only a call from the window shows: 0.42.0 shipped
 * `video_keep` that way.
 *
 * Each command gets empty arguments, so one that needs any refuses them
 * before it runs. The few that need none and would open a native dialog,
 * end or restart the app, ask a server or open another program are not
 * called; each is named with the reason, and the smoke, import and Importer
 * tests call the dialog ones through the interface.
 */
import { readFile } from 'node:fs/promises';
import { checkBinary, expectDownloads } from '../scripts/check-binary.js';
import {
  appPath,
  check,
  here,
  isolatedEnvironment,
  removeFolder,
  startDriver,
} from './webdriver.js';

/** The commands not called here, and why. */
const NOT_CALLED = /** @type {Record<string, string>} */ ({
  open_text_file: 'opens a native open dialog (the smoke test answers it)',
  library_open_pack: 'opens a native folder dialog (the smoke test answers it)',
  library_add_folder: 'opens a native folder dialog',
  library_choose_maps_folder: 'opens a native folder dialog',
  library_choose_packs_folder: 'opens a native folder dialog',
  packfile_pick: 'opens a native open dialog',
  packfile_pick_copy: 'opens a native open dialog',
  map_picture_pick: 'opens a native open dialog',
  list_file_open: 'opens a native open dialog',
  table_file_open: 'opens a native open dialog',
  own_picture_pick: 'opens a native open dialog',
  guidebook_pick: 'opens a native open dialog',
  sites_pick: 'opens a native open dialog',
  sites_pick_page: 'opens a native open dialog (the Importer test answers it)',
  import_folder_pick: 'opens a native folder dialog',
  kept_packs_choose_folder: 'opens a native folder dialog',
  kept_packs_reveal: 'opens the file manager',
  kept_packs_write_all: 'writes every pack into the kept packs folder',
  app_exit: 'ends the app',
  steam_restart: 'restarts the app through Steam',
  update_check: 'asks the update server',
  update_download: 'downloads an update',
  update_install: 'installs an update and restarts the app',
});

/** The names of a `const …: &[&str] = &[…];` list of `build.rs`. @param {string} build @param {string} name */
function listed(build, name) {
  const start = build.indexOf(`const ${name}: &[&str] = &[`);
  if (start < 0) throw new Error(`no ${name} in build.rs`);
  const end = build.indexOf('];', start);
  return [...build.slice(start, end).matchAll(/"([a-z0-9_]+)"/g)].map((match) => match[1] ?? '');
}

/** A refusal that means the window cannot reach the command at all. @param {string} answer */
const unreachable = (answer) => /not allowed|not found|ACL/i.test(answer);

const build = await readFile(here('../src-tauri/build.rs'), 'utf8');
const commands = listed(build, 'COMMANDS');
const downloadCommands = listed(build, 'DOWNLOAD_COMMANDS');
const downloads = await expectDownloads();
const problem = await checkBinary(appPath, downloads);
check(
  problem === null,
  problem ?? `the binary ${downloads ? 'holds' : 'holds no'} code to download map images`,
);

const environment = await isolatedEnvironment();
const driver = await startDriver({ env: environment.env });
/** @type {import('./webdriver.js').Session | null} */
let session = null;
let passed = false;
try {
  session = await driver.session();
  const s = session;
  const info = await s.runAsync(`return window.__TAURI_INTERNALS__.invoke('desktop_info');`);
  check(info?.downloads === downloads, `the app ${downloads ? 'has' : 'has no'} downloads`);

  /** @param {string} command @returns {Promise<string>} */
  const call = (command) =>
    s.runAsync(
      `const answer = window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)}, {}).then(
         () => 'answered',
         (error) => 'refused: ' + String(error && error.message || error),
       );
       // A command that opens something and waits for the person does not answer.
       const late = new Promise((done) => setTimeout(() => done('no answer within 20 seconds'), 20000));
       return Promise.race([answer, late]);`,
    );

  const reached = [];
  const skipped = [];
  /** @type {string[]} */
  const cannot = [];
  for (const command of downloads ? [...commands, ...downloadCommands] : commands) {
    const why = NOT_CALLED[command];
    if (why) {
      skipped.push(`${command} (${why})`);
      continue;
    }
    const answer = await call(command);
    console.log(`${command}: ${answer.slice(0, 160)}`);
    if (unreachable(answer) || answer.startsWith('no answer')) cannot.push(`${command}: ${answer}`);
    else reached.push(command);
  }
  console.log(`# not called: ${skipped.join('; ')}`);
  check(
    cannot.length === 0,
    `the window reaches every command of this build (${reached.length} called${cannot.length ? `; refused: ${cannot.join(' | ')}` : ''})`,
  );

  if (!downloads) {
    /** @type {string[]} */
    const open = [];
    for (const command of downloadCommands) {
      const answer = await call(command);
      if (!unreachable(answer)) open.push(`${command}: ${answer}`);
    }
    check(
      open.length === 0,
      `none of the ${downloadCommands.length} download commands exists in this build${open.length ? ` (${open.join(' | ')})` : ''}`,
    );
  }
  // The app is still there after every call.
  const after = await s.runAsync(`return window.__TAURI_INTERNALS__.invoke('desktop_info');`);
  check(after?.version === info?.version, 'the app still answers after every call');
  await s.screenshot(`commands-${downloads ? 'downloads' : 'viewer'}`);
  passed = true;
} finally {
  await session?.close();
  driver.stop();
  if (passed) await removeFolder(environment.root);
  else console.log(`Test data kept in ${environment.root}`);
}
