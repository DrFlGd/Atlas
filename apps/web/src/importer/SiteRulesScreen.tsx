import { SitesSettings } from '../library/SitesSettings';

/** Site rules, in the Import workspace's rail (see `library/SitesSettings.tsx`). */
export function SiteRulesScreen() {
  return __ATLAS_DOWNLOADS__ ? <SitesSettings /> : null;
}
