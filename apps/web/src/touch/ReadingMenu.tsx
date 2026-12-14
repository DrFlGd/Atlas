import { useEffect, useId, useRef, useState } from 'react';
import { UiIcon } from '../components/icons';
import {
  chooseComfort,
  DEFAULT_COMFORT,
  isUsualComfort,
  LINE_SPACING_NAMES,
  LINE_SPACINGS,
  TEXT_SIZES,
  useReadingComfort,
} from './readingComfort';

/**
 * "Text size and spacing" in the head of Guides, beside "Page width", on
 * a phone too: how large the text of the pages is and how far apart their
 * lines are, kept on this device (see `readingComfort.ts`).
 */
export function ReadingMenu() {
  const size = useReadingComfort((s) => s.size);
  const spacing = useReadingComfort((s) => s.spacing);
  const [open, setOpen] = useState(false);
  const panel = useId();
  const root = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLButtonElement>('[data-size][aria-pressed="true"]')?.focus();
    const onDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);
  const usual = isUsualComfort({ size, spacing });
  const label = `Text size and spacing: ${size}%, ${LINE_SPACING_NAMES[spacing].name.toLowerCase()} spacing`;
  return (
    <span
      ref={root}
      className="guides-width guides-comfort"
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          event.stopPropagation();
          setOpen(false);
          button.current?.focus();
        }
      }}
    >
      <button
        ref={button}
        type="button"
        className="touch-icon-button"
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panel : undefined}
        data-testid="guides-comfort"
        data-size={size}
        data-spacing={spacing}
        onClick={() => {
          setOpen(!open);
        }}
      >
        <UiIcon name="textSize" size={20} />
      </button>
      {open ? (
        <div
          id={panel}
          className="guides-width-menu guides-comfort-menu"
          role="dialog"
          aria-label="Text size and spacing"
          data-testid="guides-comfort-menu"
        >
          <p className="guides-comfort-title" id={`${panel}-size`}>
            Text size
          </p>
          <div className="guides-comfort-choices" role="group" aria-labelledby={`${panel}-size`}>
            {TEXT_SIZES.map((value) => (
              <button
                key={value}
                type="button"
                className="guides-comfort-choice"
                aria-pressed={value === size}
                data-size={value}
                data-testid={`guides-size-${value}`}
                onClick={() => {
                  chooseComfort({ size: value });
                }}
              >
                {value}%
              </button>
            ))}
          </div>
          <p className="guides-comfort-title" id={`${panel}-spacing`}>
            Line spacing
          </p>
          <div className="guides-comfort-choices" role="group" aria-labelledby={`${panel}-spacing`}>
            {LINE_SPACINGS.map((value) => (
              <button
                key={value}
                type="button"
                className="guides-comfort-choice"
                aria-pressed={value === spacing}
                data-testid={`guides-spacing-${value}`}
                onClick={() => {
                  chooseComfort({ spacing: value });
                }}
              >
                {LINE_SPACING_NAMES[value].name}
              </button>
            ))}
          </div>
          <div className="guides-comfort-foot">
            <p className="guides-width-note">Kept on this device, for every game.</p>
            <button
              type="button"
              className="touch-text-button"
              disabled={usual}
              data-testid="guides-comfort-usual"
              onClick={() => {
                chooseComfort(DEFAULT_COMFORT);
              }}
            >
              As usual
            </button>
          </div>
        </div>
      ) : null}
    </span>
  );
}
