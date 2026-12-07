import { expect, test as base } from '@playwright/test';

/**
 * What the layout is made for in a test. The app has one layout (a rail,
 * one panel and the map), made for fingers or for a mouse (see
 * `src/touch/uiMode.ts`). Every page of a test opens as `?ui=standard`
 * would for the rest of a session: as the setting "Controls" gives, which
 * on the test's computer is a mouse. A test or group can ask for none (the
 * address and the settings decide) with `test.use({ layout: null })`.
 */
export type TestLayout = 'standard' | null;

export const test = base.extend<{ layout: TestLayout; pinLayout: undefined }>({
  layout: ['standard', { option: true }],
  pinLayout: [
    async ({ page, layout }, use) => {
      if (layout) {
        await page.addInitScript((value) => {
          try {
            window.sessionStorage.setItem('atlas-ui', value);
          } catch {
            // A page without storage, such as about:blank.
          }
        }, layout);
      }
      await use(undefined);
    },
    { auto: true },
  ],
});

export { expect };
