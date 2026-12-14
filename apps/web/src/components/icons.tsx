import { glyphColorOn, glyphFor } from '@atlas/core';
import { useState } from 'react';
import { useAtlas } from '../state/store';
import { useTypePicture } from '../state/typePictures';

interface GlyphBadgeProps {
  icon: string;
  color: string;
  size?: number;
  /** Drawn faded, as on the map for found markers. */
  muted?: boolean;
  /**
   * The type it is the badge of: drawn with the type's own picture where
   * the person uses the map's icons and its file is there (see
   * `typePictures.ts`), else with `icon`.
   */
  typeId?: string | undefined;
}

/**
 * A category's marker glyph on its coloured badge, as drawn on the map, or
 * the type's own picture. Decorative.
 */
export function GlyphBadge({ icon, color, size = 20, muted = false, typeId }: GlyphBadgeProps) {
  const picture = useTypePicture(typeId);
  // A picture that could not be shown is tried again once more photos are saved.
  const revision = useAtlas((s) => s.tileRevision);
  const [failed, setFailed] = useState<string | null>(null);
  const failedKey = picture ? `${picture}@${revision}` : null;
  if (picture && failed !== failedKey) {
    return (
      <svg
        className="glyph-badge glyph-badge-picture"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        aria-hidden="true"
        focusable="false"
        style={muted ? { opacity: 0.45 } : undefined}
      >
        <image
          href={picture}
          x="0"
          y="0"
          width="24"
          height="24"
          preserveAspectRatio="xMidYMid meet"
          onError={() => {
            setFailed(failedKey);
          }}
        />
      </svg>
    );
  }
  const glyph = glyphFor(icon);
  return (
    <svg
      className="glyph-badge"
      width={size}
      height={size}
      viewBox="-5 -5 34 34"
      aria-hidden="true"
      focusable="false"
      style={muted ? { opacity: 0.45 } : undefined}
    >
      <circle
        cx="12"
        cy="12"
        r="16"
        fill={color}
        stroke="var(--atlas-marker-outline)"
        strokeWidth="1.6"
      />
      <path d={glyph.shape} fill={glyphColorOn(color)} />
      {glyph.holes ? <path d={glyph.holes} fill={color} fillRule="evenodd" /> : null}
    </svg>
  );
}

/** Interface icons, drawn on a 20 × 20 grid with strokes. Decorative; buttons carry the label. */
const UI_PATHS = {
  filters: 'M3 5h14M6 10h8M8.5 15h3',
  details: 'M4 4h12v12H4zM7 8h6M7 11h6M7 14h3',
  search: 'M8.5 3.5a5 5 0 1 1 0 10a5 5 0 1 1 0-10zM12.2 12.2L16.5 16.5',
  close: 'M5 5l10 10M15 5L5 15',
  check: 'M4 10.5l4 4l8-9',
  undo: 'M7 5L3.5 8.5L7 12M4 8.5h7.5a4.5 4.5 0 0 1 0 9H9',
  user: 'M10 3.5a3 3 0 1 1 0 6a3 3 0 1 1 0-6zM4 16.5c.8-3 3.2-4.5 6-4.5s5.2 1.5 6 4.5',
  sun: 'M10 6.5a3.5 3.5 0 1 1 0 7a3.5 3.5 0 1 1 0-7zM10 1.5v2M10 16.5v2M1.5 10h2M16.5 10h2M4 4l1.4 1.4M14.6 14.6L16 16M4 16l1.4-1.4M14.6 5.4L16 4',
  moon: 'M15.5 12.5A6.5 6.5 0 0 1 7.5 4.5a6.5 6.5 0 1 0 8 8z',
  chevron: 'M7 5l5 5l-5 5',
  layers: 'M10 3l7 4l-7 4l-7-4zM3 11l7 4l7-4',
  target: 'M10 4a6 6 0 1 1 0 12a6 6 0 1 1 0-12zM10 1.5v4M10 14.5v4M1.5 10h4M14.5 10h4',
  trash: 'M4.5 6h11M8 6V4h4v2M6 6l.8 10h6.4L14 6',
  copy: 'M7 7h9v9H7zM4 13V4h9',
  pencil: 'M4 16l1-4l8-8l3 3l-8 8zM11.5 5.5l3 3',
  plus: 'M10 4v12M4 10h12',
  download: 'M10 3v10M6 9l4 4l4-4M4 16h12',
  upload: 'M10 14V4M6 8l4-4l4 4M4 16h12',
  folder: 'M2.5 5h5l1.5 2h8.5v9h-15z',
  checklist: 'M9 5.5h8M9 10h8M9 14.5h8M2.8 5.5l1.4 1.4l2.6-2.6M2.8 10l1.4 1.4l2.6-2.6M3 14.5h3',
  save: 'M4 3.5h9.5L16.5 6.5v10h-13zM7 3.5v4h6v-4M6.5 16.5v-5h7v5',
  mapPlus: 'M2.5 5l5-2l5 2l5-2v7M2.5 5v12l5-2l4 1.6M7.5 3v12M12.5 5v6M15.5 12.5v5M13 15h5',
  map: 'M2.5 5l5-2l5 2l5-2v12l-5 2l-5-2l-5 2zM7.5 3v12M12.5 5v12',
  bars: 'M4 16.5v-6M10 16.5v-13M16 16.5v-9',
  back: 'M9 4l-6 6l6 6M3 10h14',
  // Guides read as pages.
  forward: 'M11 4l6 6l-6 6M17 10H3',
  home: 'M3 9.5l7-6l7 6M5 8v8.5h3.8v-5h2.4v5H15V8',
  book: 'M10 5.5C8.5 4 6 3.5 3 3.5v12c3 0 5.5.5 7 2c1.5-1.5 4-2 7-2v-12c-3 0-5.5.5-7 2zM10 5.5v12',
  external: 'M11 3.5h5.5V9M16.5 3.5L9 11M14 12v4.5H3.5V6H8',
  chevronDown: 'M5 7l5 5l5-5',
  chevronUp: 'M5 12l5-5l5 5',
  pin: 'M10 18c-3.6-4-5.5-7-5.5-9.5a5.5 5.5 0 0 1 11 0c0 2.5-1.9 5.5-5.5 9.5zM10 6.5a2 2 0 1 1 0 4a2 2 0 1 1 0-4z',
  foundCircle: 'M10 3a7 7 0 1 1 0 14a7 7 0 1 1 0-14zM6.8 10.2l2.2 2.2l4.2-4.6',
  layout: 'M2.5 4h15v12h-15zM5.5 4v12M10 4v12',
  keyboard:
    'M2.5 5.5h15v9h-15zM5.5 8.5h0M8.5 8.5h0M11.5 8.5h0M14.5 8.5h0M5.5 11.5h0M7.5 11.5h5M14.5 11.5h0',
  // The list editor's (src/touch/editor/) and its templates'.
  grid: 'M3.5 3.5h5.5v5.5h-5.5zM11 3.5h5.5v5.5h-5.5zM3.5 11h5.5v5.5h-5.5zM11 11h5.5v5.5h-5.5z',
  eye: 'M2 10s3-5.5 8-5.5s8 5.5 8 5.5s-3 5.5-8 5.5s-8-5.5-8-5.5zM10 7.6a2.4 2.4 0 1 1 0 4.8a2.4 2.4 0 1 1 0-4.8z',
  eyeOff:
    'M2 10s3-5.5 8-5.5s8 5.5 8 5.5s-3 5.5-8 5.5s-8-5.5-8-5.5zM4 16L16 4M10 7.6a2.4 2.4 0 1 1 0 4.8a2.4 2.4 0 1 1 0-4.8z',
  image:
    'M3 4.5h14v11h-14zM3 13l4-3.5l3.5 3l2.5-2l4 3.5M13 6.9a1.1 1.1 0 1 1 0 2.2a1.1 1.1 0 1 1 0-2.2z',
  route:
    'M6 15.5h4.5a3 3 0 0 0 0-6h-1a3 3 0 0 1 0-6h4.5M4.5 14a1.5 1.5 0 1 1 0 3a1.5 1.5 0 1 1 0-3zM15.5 2a1.5 1.5 0 1 1 0 3a1.5 1.5 0 1 1 0-3z',
  numbered: 'M3 4.5h1.3v4M3 12h2.2l-2.2 3.5h2.4M9 5.5h8M9 10h8M9 14.5h8',
  bullets: 'M8 5.5h9M8 10h9M8 14.5h9M3.5 5.5h.01M3.5 10h.01M3.5 14.5h.01',
  link: 'M8.5 11.5l3-3M7 9l-1.5 1.5a2.5 2.5 0 0 0 3.5 3.5L10.5 12.5M13 11l1.5-1.5a2.5 2.5 0 0 0-3.5-3.5L9.5 7.5',
  more: 'M4.5 10h.01M10 10h.01M15.5 10h.01',
  grip: 'M4 7h12M4 10h12M4 13h12',
  arrowUp: 'M10 16V4M5 9l5-5l5 5',
  arrowDown: 'M10 4v12M5 11l5 5l5-5',
  heading: 'M5 4v12M15 4v12M5 10h10',
  sparkle: 'M10 3l1.6 4.4L16 9l-4.4 1.6L10 15l-1.6-4.4L4 9l4.4-1.6z',
  library: 'M3 4.5h4v11H3zM8.5 4.5h4v11h-4zM14 6l3 .8l-2.4 9.4l-3-.8',
  settings:
    'M10 7.4a2.6 2.6 0 1 1 0 5.2a2.6 2.6 0 1 1 0-5.2zM10 2.5v2.2M10 15.3v2.2M2.5 10h2.2M15.3 10h2.2M4.7 4.7l1.6 1.6M13.7 13.7l1.6 1.6M4.7 15.3l1.6-1.6M13.7 6.3l1.6-1.6',
  camera: 'M3 6.5h3l1.5-2h5l1.5 2h3v9H3zM10 8a2.8 2.8 0 1 1 0 5.6a2.8 2.8 0 1 1 0-5.6z',
  picture: 'M3 4h14v12H3zM3 13l4-4l3 3l3-3l4 4M7 6.3a1.2 1.2 0 1 1 0 2.4a1.2 1.2 0 1 1 0-2.4z',
  pinPlace:
    'M10 17s5-4.6 5-8.5a5 5 0 0 0-10 0C5 12.4 10 17 10 17zM10 6.7a1.8 1.8 0 1 1 0 3.6a1.8 1.8 0 1 1 0-3.6z',
  pause: 'M7 4.5v11M13 4.5v11',
  play: 'M6 4l10 6l-10 6z',
  expand: 'M3.5 8V3.5H8M12 3.5h4.5V8M16.5 12v4.5H12M8 16.5H3.5V12',
  video: 'M2.5 5h11v10h-11zM13.5 8.5l4-2.5v8l-4-2.5',
  // A video's captions (VideoPlayer.tsx): a frame with "CC" in it.
  captions: 'M2.5 4.5h15v11h-15zM8.6 8.4a2 2 0 1 0 0 3.2M14.1 8.4a2 2 0 1 0 0 3.2',
  power: 'M10 2.5v7M6 5.2a6 6 0 1 0 8 0',
  // The width of a game's guide pages (PageWidthMenu.tsx): arrows apart.
  width: 'M2.5 10h15M5.5 6.5L2 10l3.5 3.5M14.5 6.5L18 10l-3.5 3.5',
  // The contents beside a page in Guides (GuidesScreen.tsx), folded away or brought back:
  // a bar at the left of a frame, an arrow to it or from it.
  contentsHide: 'M2.5 4h15v12h-15zM7.5 4v12M13.5 7.5L11 10l2.5 2.5',
  contentsShow: 'M2.5 4h15v12h-15zM7.5 4v12M11 7.5l2.5 2.5L11 12.5',
  // "Text size and spacing" of Guides (ReadingMenu.tsx): a large letter and a small one.
  textSize: 'M2.5 15.5l4-11l4 11M4 11.5h5M12 15.5l2.75-7l2.75 7M13 13h3.5',
  // A bookmark on a page (GuidesScreen.tsx): a star, filled while the page has one.
  star: 'M10 2.8l2.2 4.6l5 .7l-3.6 3.5l.9 5L10 14.2l-4.5 2.4l.9-5L2.8 8.1l5-.7z',
  // Pages read lately: a clock.
  clock: 'M10 3a7 7 0 1 1 0 14a7 7 0 1 1 0-14zM10 6.5V10l2.5 2',
  // "Keep on top" (CompanionButton.tsx): a small window over a larger one.
  onTop: 'M2.5 6.5h9v9h-9zM6.5 6.5V3.5h11v9h-6M2.5 9h9',
  // Presses go through the small window to the game below: a pointer.
  pointer: 'M5 3l10.5 6.2l-4.6 1.2L13.4 16l-2.1 1l-2.5-5.6L5 14.5z',
  // The larger view of a picture (PictureViewer.tsx).
  zoomIn: 'M8.5 3.5a5 5 0 1 1 0 10a5 5 0 1 1 0-10zM12.2 12.2L16.5 16.5M6.5 8.5h4M8.5 6.5v4',
  zoomOut: 'M8.5 3.5a5 5 0 1 1 0 10a5 5 0 1 1 0-10zM12.2 12.2L16.5 16.5M6.5 8.5h4',
  // The 3D view (components/SceneTools.tsx).
  cube: 'M10 2.5l7 4v7l-7 4l-7-4v-7zM3 6.5l7 4l7-4M10 10.5v7',
  fromAbove: 'M10 2v7M7 6l3 3l3-3M3 13.5l7-3.5l7 3.5l-7 3.5z',
  recenter: 'M3.5 10a6.5 6.5 0 1 0 2-4.7M3.5 3v3.5H7M10 8a2 2 0 1 1 0 4a2 2 0 1 1 0-4z',
  cut: 'M2.5 9.5h15M5 13l5 3l5-3M5 6l5-3l5 3',
  // A name over a point: the names of the areas.
  titles: 'M3 4h14v7H11.5L10 13.5L8.5 11H3zM6 7.5h8M10 16.5v1',
  // Floors one above the other: each floor in its own colour.
  floorColours: 'M10 2.5l7 3l-7 3l-7-3zM3 9.5l7 3l7-3M3 13.5l7 3l7-3',
  // A painter's palette with dots of paint: a type's colour and icon.
  palette:
    'M10 3a7 7 0 1 0 0 14c1 0 1.6-.7 1.6-1.5c0-.9-.8-1.3-.8-2.1c0-.9.7-1.4 1.6-1.4H14a3 3 0 0 0 3-3C17 5.7 13.9 3 10 3zM6.3 9.6h.01M7.6 6.4h.01M11 5.6h.01M13.8 7.6h.01',
  // A painter's palette: how the model is drawn ("Look").
  look: 'M10 3a7 7 0 1 0 0 14c1.3 0 1.7-1 1-2.1c-.6-1 0-2.2 1.3-2.2H14a3 3 0 0 0 3-3C17 6 14 3 10 3zM6.3 9.3h.01M8.3 6.3h.01M12 6h.01',
} as const;

export type UiIconName = keyof typeof UI_PATHS;

export function UiIcon({
  name,
  size = 18,
  strokeWidth = 1.7,
}: {
  name: UiIconName;
  size?: number;
  strokeWidth?: number;
}) {
  return (
    <svg
      className="ui-icon"
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={UI_PATHS[name]} />
    </svg>
  );
}
