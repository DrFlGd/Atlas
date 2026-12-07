import { useGameCards } from '../state/gameCards';

/** The colours a drawn cover is made of, by a number worked out from the game's title. */
const DRAWN = [
  ['#1f3b4d', '#2f6f6a'],
  ['#3a2f55', '#6a4f8f'],
  ['#4a3324', '#8a6a3c'],
  ['#213a2b', '#4f8a57'],
  ['#3b2433', '#8a4f6d'],
  ['#22344f', '#4f73a8'],
] as const;

function drawnOf(title: string): readonly [string, string] {
  let sum = 0;
  for (const letter of title) sum = (sum * 31 + (letter.codePointAt(0) ?? 0)) % 9973;
  return DRAWN[sum % DRAWN.length]!;
}

/**
 * A game's cover: a picture made of the game's own data (a piece of its
 * first map, else the first picture of its pages; see `gameCards.ts`), or,
 * for a game with neither, a drawn one with the first letter of its title.
 * No art is fetched. Decorative: the game's name stands beside it.
 */
export function GameCover({
  id,
  title,
  className = '',
}: {
  id: string;
  title: string;
  className?: string;
}) {
  const cover = useGameCards((s) => s.byId[id]?.cover ?? null);
  const [from, to] = drawnOf(title);
  return (
    <span
      className={`game-cover ${className}`.trim()}
      data-cover={cover ? 'picture' : 'drawn'}
      aria-hidden="true"
      style={
        cover
          ? { backgroundImage: `url("${cover}")` }
          : { backgroundImage: `linear-gradient(135deg, ${from}, ${to})` }
      }
    >
      {cover ? null : (
        <span className="game-cover-letter">
          {String.fromCodePoint(title.trim().codePointAt(0) ?? 63)}
        </span>
      )}
    </span>
  );
}
