import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { pickFrameReady, showPickPage, type PickPage } from '../layoutFrame/pickFrame';
import { FRAME_SHELL } from '../layoutFrame/frameText';
import {
  matchesOf,
  previewInWords,
  previewOf,
  selectorFor,
  type PickField,
} from '../state/selectorPick';

/**
 * "Choose on the page" (see `state/selectorPick.ts`): a saved page shown
 * in a closed frame (no script runs in it and nothing is fetched, see
 * `layoutFrame/pickFrame.ts`). The person chooses what they are pointing
 * at (the article text, the menu, a picture area…), moves the pointer over
 * the page, where the part under it is outlined, and presses one. The app
 * writes a lasting selector for it, says how many of the saved pages it
 * matches and what it would read on this one, lets the person widen it to
 * the part around it or narrow it to a part inside, or change it by hand,
 * and then puts it in the field (`onUse`).
 */

/** A saved page, to count the pages a selector matches. */
export interface PickSavedPage {
  name: string;
  html: string;
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

export function PagePicker({
  html,
  pages,
  fields,
  initialField,
  onUse,
  testId = 'page-picker',
}: {
  /** The page shown. */
  html: string;
  /** Every saved page to count matches on, the page shown among them. */
  pages: readonly PickSavedPage[];
  fields: readonly PickField[];
  initialField?: string;
  /** Puts the selector in the field. */
  onUse: (field: PickField, selector: string) => void;
  testId?: string;
}) {
  const id = useId();
  const frame = useRef<HTMLIFrameElement>(null);
  const [shown, setShown] = useState<PickPage | null>(null);
  const [failed, setFailed] = useState(false);
  const [fieldId, setFieldId] = useState(initialField ?? fields[0]?.id ?? '');
  const [picked, setPicked] = useState<Element | null>(null);
  /** The parts pressed and narrowed back to: "Narrower" goes back down them first. */
  const [inner, setInner] = useState<Element[]>([]);
  const [selector, setSelector] = useState('');
  const [used, setUsed] = useState<string | null>(null);
  const field = fields.find((f) => f.id === fieldId) ?? fields[0] ?? null;

  // The page into the frame, once it is ready.
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    let live = true;
    setShown(null);
    setFailed(false);
    void pickFrameReady(el).then((doc) => {
      if (!live) return;
      const page = doc ? showPickPage(doc, html) : null;
      if (!page) {
        setFailed(true);
        return;
      }
      setShown(page);
      const fit = () => {
        const height = page.shown.documentElement.scrollHeight;
        if (height > 0) el.style.height = `${Math.min(Math.ceil(height), 4000)}px`;
      };
      fit();
    });
    return () => {
      live = false;
    };
  }, [html]);

  // Hover outlines the part under the pointer; a press chooses it. The frame runs nothing itself.
  useEffect(() => {
    if (!shown) return;
    const doc = shown.shown;
    let hovered: Element | null = null;
    const unhover = () => {
      hovered?.removeAttribute('data-atlas-hover');
      hovered = null;
    };
    const onOver = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target || typeof target.setAttribute !== 'function' || target === hovered) return;
      unhover();
      if (target.localName === 'html' || target.localName === 'body') return;
      hovered = target;
      target.setAttribute('data-atlas-hover', '');
    };
    const onPress = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const target = event.target as Element | null;
      if (!target || typeof target.closest !== 'function') return;
      const element = shown.pageElementOf(target);
      if (!element || element.localName === 'html') return;
      setInner([]);
      setPicked(element);
      setSelector(selectorFor(element, shown.page));
      setUsed(null);
    };
    doc.addEventListener('mouseover', onOver);
    doc.addEventListener('mouseleave', unhover);
    doc.addEventListener('click', onPress, true);
    return () => {
      unhover();
      doc.removeEventListener('mouseover', onOver);
      doc.removeEventListener('mouseleave', unhover);
      doc.removeEventListener('click', onPress, true);
    };
  }, [shown]);

  // The saved pages parsed once each (the page shown is parsed by the frame).
  const parsed = useMemo(
    () =>
      pages.map((p) => ({
        name: p.name,
        doc: p.html === html ? null : new DOMParser().parseFromString(p.html, 'text/html'),
      })),
    [pages, html],
  );

  const here = useMemo(
    () => (shown && selector ? matchesOf(shown.page, selector) : []),
    [shown, selector],
  );
  const valid = selector.trim() !== '' && (here.length > 0 || isSelector(selector));
  const reach =
    shown && selector
      ? parsed.filter((p) => matchesOf(p.doc ?? shown.page, selector).length > 0).length
      : 0;

  // The parts the selector finds on this page are marked; the one chosen more strongly.
  useEffect(() => {
    if (!shown) return;
    const doc = shown.shown;
    for (const el of Array.from(doc.querySelectorAll('[data-atlas-picked], [data-atlas-match]'))) {
      el.removeAttribute('data-atlas-picked');
      el.removeAttribute('data-atlas-match');
    }
    for (const el of here) {
      shown.shownElementOf(el)?.setAttribute('data-atlas-match', '');
    }
    const chosen = picked ? shown.shownElementOf(picked) : null;
    chosen?.setAttribute('data-atlas-picked', '');
  }, [shown, here, picked]);

  const choose = (element: Element, keepInner: Element[]) => {
    if (!shown) return;
    setInner(keepInner);
    setPicked(element);
    setSelector(selectorFor(element, shown.page));
    setUsed(null);
    shown.shownElementOf(element)?.scrollIntoView({ block: 'nearest' });
  };
  const wider = () => {
    const parent = picked?.parentElement;
    if (!picked || !parent || parent.localName === 'html') return;
    choose(parent, [picked, ...inner]);
  };
  const narrower = () => {
    if (!picked) return;
    const [back, ...rest] = inner;
    if (back) {
      choose(back, rest);
      return;
    }
    // The part inside with the most words.
    const children = Array.from(picked.children);
    const most = children.sort((a, b) => b.textContent.length - a.textContent.length)[0];
    if (most) choose(most, []);
  };

  const preview = here[0] ? previewInWords(previewOf(here[0])) : null;
  return (
    <div className="page-picker" data-testid={testId}>
      <div className="page-picker-head">
        <label htmlFor={`${id}-field`}>What to choose</label>
        <select
          id={`${id}-field`}
          value={field?.id ?? ''}
          data-testid={`${testId}-field`}
          onChange={(event) => {
            setFieldId(event.target.value);
            setUsed(null);
          }}
        >
          {fields.map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
            </option>
          ))}
        </select>
      </div>
      <p className="muted small">
        Move the pointer over the page: the part under it is outlined. Press it to choose it. The
        page is shown as you saved it, with nothing of it run and nothing fetched.
      </p>
      {failed ? (
        <p className="download-error" role="alert" data-testid={`${testId}-failed`}>
          The page could not be shown here.
        </p>
      ) : null}
      <div className="page-picker-frame">
        <iframe
          ref={frame}
          // No `allow-scripts`: nothing in the frame runs. Same origin only, so the app can fill it.
          sandbox="allow-same-origin"
          srcDoc={FRAME_SHELL}
          title="The saved page, to choose a part of it"
          data-testid={`${testId}-frame`}
          data-state={shown ? 'shown' : failed ? 'failed' : 'loading'}
        />
      </div>
      {picked || selector ? (
        <div className="page-picker-result" data-testid={`${testId}-result`}>
          <label htmlFor={`${id}-selector`}>Selector</label>
          <input
            id={`${id}-selector`}
            className="text-input"
            value={selector}
            spellCheck={false}
            data-testid={`${testId}-selector`}
            onChange={(event) => {
              setSelector(event.target.value);
              setUsed(null);
            }}
          />
          <p data-testid={`${testId}-reach`}>
            {valid
              ? `Matches ${plural(reach, 'saved page')} of ${plural(parsed.length, 'saved page')}${here.length > 1 ? `, and ${plural(here.length, 'part')} of this page` : ''}.`
              : 'This is not a selector the page can be searched with.'}
          </p>
          {preview ? (
            <p className="muted small" data-testid={`${testId}-preview`}>
              On this page it reads: {preview}
            </p>
          ) : null}
          <div className="row-actions wrap">
            <button
              type="button"
              className="button button-small"
              data-testid={`${testId}-wider`}
              disabled={!picked?.parentElement || picked.parentElement.localName === 'html'}
              onClick={wider}
            >
              Wider: the part around it
            </button>
            <button
              type="button"
              className="button button-small"
              data-testid={`${testId}-narrower`}
              disabled={!picked || (inner.length === 0 && picked.children.length === 0)}
              onClick={narrower}
            >
              Narrower: a part inside it
            </button>
            <button
              type="button"
              className="button button-primary button-small"
              data-testid={`${testId}-use`}
              disabled={!field || !valid}
              onClick={() => {
                if (!field) return;
                onUse(field, selector.trim());
                setUsed(field.label);
              }}
            >
              {field?.list ? `Add to “${field.label}”` : `Use for “${field?.label ?? ''}”`}
            </button>
          </div>
          {used ? (
            <p className="muted small" role="status" data-testid={`${testId}-used`}>
              Put in “{used}”.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Whether a text is a selector at all (it may match nothing on this page). */
function isSelector(text: string): boolean {
  try {
    document.createDocumentFragment().querySelector(text);
    return true;
  } catch {
    return false;
  }
}
