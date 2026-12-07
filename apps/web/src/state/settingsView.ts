import { create } from 'zustand';

/** The topics of Settings, as its menu lists them (see `library/SettingsScreen.tsx`). */
export type SettingsTopic =
  | 'look'
  | 'folders'
  | 'background'
  | 'updates'
  | 'adding'
  | 'answers'
  | 'downloads'
  | 'finding'
  | 'packs'
  | 'sites'
  | 'log'
  | 'about';

/** The topic chosen; null for the first the app has. */
export const useSettingsTopic = create<{ topic: SettingsTopic | null }>(() => ({ topic: null }));

/** Shows a topic of Settings (the screen itself is opened by `openSettings`). */
export function showSettingsTopic(topic: SettingsTopic): void {
  useSettingsTopic.setState({ topic });
}
