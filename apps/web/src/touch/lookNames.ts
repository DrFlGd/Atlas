import type { LookChoice } from '@atlas/schema';
import { useOriginals } from '../state/originals';
import { lookOf, useOwnPages } from '../state/ownPages';
import type { LoadedGame } from '../state/store';

/** The looks a wiki's pages are shown in, as the menu names them. */
export const LOOK_NAMES: readonly { look: LookChoice; name: string; says: string }[] = [
  {
    look: 'atlas',
    name: 'Atlas look',
    says: 'The app’s own fonts and colours, as every other page.',
  },
  {
    look: 'wiki',
    name: 'Wiki’s look',
    says: 'The wiki’s own fonts, colours, backgrounds and boxes, as close as the app can show them.',
  },
  {
    look: 'original',
    name: 'Original page',
    says: 'The page as you saved it, with the wiki’s own style sheets. Nothing of the site runs.',
  },
];

/** The name of the look the reader shows a page in, as the menu names it. */
export function useLookName(game: LoadedGame): string {
  const choice = lookOf(game, useOwnPages());
  const originals = useOriginals();
  const hasOriginals =
    originals.packId === game.entry.id && Object.keys(originals.index?.pages ?? {}).length > 0;
  const look = !choice.offered
    ? 'atlas'
    : choice.look === 'original' && !hasOriginals
      ? 'wiki'
      : choice.look;
  return LOOK_NAMES.find((item) => item.look === look)?.name ?? 'Atlas look';
}
