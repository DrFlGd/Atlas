// @ts-check
/**
 * Ways around the app's one layout (`apps/web/src/touch/`), for the desktop
 * window tests: its rail of sections, the Library and Import workspaces of
 * a build with downloads, the Library's games, Settings and the Add screen.
 * The same steps as the web tests' helpers (`apps/web/e2e/helpers.ts`),
 * over WebDriver.
 */

/** @typedef {import('./webdriver.js').Session} Session */

/** Whether an element matching `selector` is shown. @param {Session} s @param {string} selector */
export const shown = (s, selector) =>
  s.run(
    `const el = document.querySelector(${JSON.stringify(selector)});
     return !!el && (el.checkVisibility ? el.checkVisibility() : el.offsetParent !== null);`,
  );

/** The text of the first element with a test id, or null. @param {Session} s @param {string} testId */
export const text = (s, testId) =>
  s.run(`return document.querySelector('[data-testid="${testId}"]')?.textContent ?? null;`);

/** Clicks an element in the page by script (when it may be under another, or scrolled away). @param {Session} s @param {string} selector */
export const press = (s, selector) =>
  s.run(
    `const el = document.querySelector(${JSON.stringify(selector)});
     if (!el) return false;
     el.scrollIntoView({ block: 'center' });
     el.click();
     return true;`,
  );

/** The Library workspace (in a build with downloads; the plain viewer has only it). @param {Session} s */
export async function showLibraryWorkspace(s) {
  const workspace = await s.run(
    `return document.querySelector('[data-testid="workspace-switch"]')?.dataset.value ?? null;`,
  );
  if (workspace === 'import') {
    await s.click('[data-testid="workspace-library"]');
    await s.waitFor(
      `document.querySelector('[data-testid="workspace-switch"]')?.dataset.value === 'library'`,
      { what: 'the Library workspace' },
    );
  }
}

/** Shows a section of the rail: map, guides, videos, lists, progress, library, settings. @param {Session} s @param {string} section */
export async function showSection(s, section) {
  await showLibraryWorkspace(s);
  await s.waitFor(`document.querySelector('[data-testid="section-${section}"]')`, {
    what: `the rail's ${section}`,
  });
  await s.click(`[data-testid="section-${section}"]`);
  await s.waitFor(`document.querySelector('.touch')?.dataset.section === '${section}'`, {
    what: `the ${section} section`,
  });
}

/** Opens a game in the Library. @param {Session} s @param {string} packId */
export async function openLibraryGame(s, packId) {
  await showLibraryWorkspace(s);
  if (!(await shown(s, '[data-testid="library"]')))
    await s.click('[data-testid="section-library"]');
  await s.waitFor(`document.querySelector('[data-testid="library-game"][data-pack="${packId}"]')`, {
    what: `${packId} in the Library`,
  });
  await press(s, `[data-testid="library-game"][data-pack="${packId}"]`);
  await s.waitFor(
    `document.querySelector('[data-testid="library-game-pane"]')?.dataset.pack === '${packId}'`,
    { what: `${packId} open in the Library` },
  );
}

/** Opens More of the game open in the Library. @param {Session} s */
export async function openLibraryMore(s) {
  await s.click('[data-testid="library-game-pane"] [data-testid="library-more"]');
  await s.waitFor(`document.querySelector('[data-testid="library-more-menu"]')`, {
    what: 'the game’s More menu',
  });
}

/** The game the map shows, by its pack id (from the map's layer), or null. @param {Session} s */
export const shownGame = (s) =>
  s.run(
    `const layer = document.querySelector('[data-testid="map-status"]')?.dataset.layer ?? '';
     return layer ? layer.split(':')[0] : null;`,
  );

/** Shows a game from the Library, on its map. @param {Session} s @param {string} packId */
export async function showGame(s, packId) {
  await openLibraryGame(s, packId);
  await s.click('[data-testid="library-show"]');
  await s.waitFor(
    `(document.querySelector('[data-testid="map-status"]')?.dataset.layer ?? '').startsWith('${packId}:')`,
    { what: `${packId} on the map` },
  );
}

/** Shows a topic of Settings (look, folders, downloads, sites, log, …). @param {Session} s @param {string} topic */
export async function showSettingsTopic(s, topic) {
  await showSection(s, 'settings');
  await s.click(`[data-testid="settings-menu-${topic}"]`);
  await s.waitFor(
    `document.querySelector('[data-testid="settings-screen"]')?.dataset.topic === '${topic}'`,
    { what: `Settings on ${topic}` },
  );
}

/** A screen of the Import workspace (add, imports, downloads, siterules). @param {Session} s @param {string} pane */
export async function showImportPane(s, pane) {
  if (!(await shown(s, `[data-testid="section-${pane}"]`))) {
    await s.click('[data-testid="workspace-import"]');
  }
  await s.waitFor(`document.querySelector('[data-testid="section-${pane}"]')`, {
    what: `the rail's ${pane}`,
  });
  await s.click(`[data-testid="section-${pane}"]`);
  await s.waitFor(
    `document.querySelector('[data-testid="import-workspace"]')?.dataset.pane === '${pane}'`,
    { what: `the Import workspace on ${pane}` },
  );
}

/** The Add screen on "One address", with an empty address box. @param {Session} s */
export async function openAdd(s) {
  await showImportPane(s, 'add');
  const phase = await s.run(
    `return document.querySelector('[data-testid="library-flow"]')?.dataset.phase ?? null;`,
  );
  if (phase && phase !== 'idle') {
    // "Done" ends the steps of adding, and shows the game added, if any.
    await press(s, '[data-testid="library-flow-close"]');
    await s.waitFor(
      `(document.querySelector('[data-testid="library-flow"]')?.dataset.phase ?? 'idle') === 'idle'`,
      { what: 'the steps of adding to close' },
    );
    await showImportPane(s, 'add');
  }
  if (!(await shown(s, '[data-testid="add-map-url"]')))
    await s.click('[data-testid="add-way-one"]');
  await s.waitFor(`document.querySelector('[data-testid="add-map-url"]')`, {
    what: 'the address box',
  });
  await s.run(
    `const box = document.querySelector('[data-testid="add-map-url"]');
     const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), 'value').set;
     set.call(box, '');
     box.dispatchEvent(new Event('input', { bubbles: true }));
     return true;`,
  );
}

/** Adds from addresses on "One address" and starts reading. @param {Session} s @param {string} addresses */
export async function addFrom(s, addresses) {
  await openAdd(s);
  await s.type('[data-testid="add-map-url"]', addresses);
  await s.click('[data-testid="add-map-start"]');
}

/** The Add screen's phase. @param {Session} s @param {string} phase */
export const waitForPhase = (s, phase, timeout = 60_000) =>
  s.waitFor(
    `document.querySelector('[data-testid="library-flow"]')?.dataset.phase === '${phase}'`,
    { timeout, what: `adding to be at ${phase}` },
  );

/** Waits for a toast whose text includes `words`. @param {Session} s @param {string} words */
export const waitForToast = (s, words, timeout = 30_000) =>
  s.waitFor(
    `[...document.querySelectorAll('[data-testid="toast"]')].some((t) => t.textContent.includes(${JSON.stringify(words)}))`,
    { timeout, what: `a note saying “${words}”` },
  );

/**
 * Finds a location by its exact name and opens its card.
 * @param {Session} s @param {string} name
 */
export async function selectByName(s, name) {
  await showSection(s, 'map');
  await s.click('[data-testid="search-input"]');
  await s.type('[data-testid="search-input"]', name);
  await s.waitFor(
    `[...document.querySelectorAll('[data-testid="search-result"][data-kind="location"]')].some((row) => row.querySelector('.touch-row-title')?.textContent === ${JSON.stringify(name)})`,
    { what: `${name} in the search results` },
  );
  await s.run(
    `[...document.querySelectorAll('[data-testid="search-result"][data-kind="location"]')]
       .find((row) => row.querySelector('.touch-row-title')?.textContent === ${JSON.stringify(name)})
       .querySelector('.touch-row-main').click();
     return true;`,
  );
  await s.waitFor(
    `document.querySelector('[data-testid="selected-name"]')?.textContent === ${JSON.stringify(name)}`,
    { what: `${name} to be selected` },
  );
}
