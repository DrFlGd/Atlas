import { useId, useState, type ReactNode } from 'react';
import {
  DEFAULT_FOLLOW,
  FOLLOW_CHOICES,
  isFollowLinks,
  type FollowLinks,
} from '../state/followLinks';
import {
  JOBS_AT_ONCE_LABELS,
  LICENCE_DEFAULT_LABELS,
  LOOK_DEFAULT_LABELS,
  PICTURES_DEFAULT_LABELS,
  TAKE_DEFAULT_LABELS,
  VIDEO_CAPTIONS_LABELS,
  VIDEO_QUALITY_LABELS,
  VIDEO_RATE_LABELS,
  VIDEO_SIZE_LABELS,
  WAY_DEFAULT_LABELS,
  captionLanguagesOf,
  clearThisTime,
  setAdvancedOpen,
  setThisTime,
  useAdding,
  useUsedAdding,
  usedDefaultsLine,
  type AddingDefaults,
} from '../state/addingDefaults';

/**
 * The default settings of adding where the person adds: the line that says
 * which are used ({@link UsedDefaults}), and the choices that change them
 * for this time only ({@link ThisTimeChoices}), under Advanced. Settings,
 * "Adding", changes them for good (`library/AddingSettings.tsx`).
 */

/** The line that says which default settings are used, with the way to change them for this time. */
export function UsedDefaults({
  part,
  testId = 'adding-defaults-line',
}: {
  part: string;
  testId?: string;
}) {
  const used = useUsedAdding();
  const thisTime = useAdding((s) => s.thisTime);
  const changed = Object.keys(thisTime).length > 0;
  return (
    <div className="adding-defaults-line muted small" data-testid={testId}>
      <span data-testid={`${testId}-text`}>
        {usedDefaultsLine(used, thisTime, { downloads: __ATLAS_DOWNLOADS__ })}
      </span>{' '}
      <button
        type="button"
        className="link-button"
        data-testid={`${testId}-change`}
        onClick={() => {
          setAdvancedOpen(part, true);
        }}
      >
        Change them for this time
      </button>
      {changed ? (
        <>
          {' '}
          <button
            type="button"
            className="link-button"
            data-testid={`${testId}-reset`}
            onClick={clearThisTime}
          >
            Use the default settings again
          </button>
        </>
      ) : null}
    </div>
  );
}

function Choice<V extends string>({
  label,
  value,
  labels,
  testId,
  onChange,
}: {
  label: string;
  value: V;
  labels: Record<V, string>;
  testId: string;
  onChange: (value: V) => void;
}) {
  const id = useId();
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        className="select"
        data-testid={testId}
        value={value}
        onChange={(event) => {
          onChange(event.target.value as V);
        }}
      >
        {(Object.keys(labels) as V[]).map((key) => (
          <option key={key} value={key}>
            {labels[key]}
          </option>
        ))}
      </select>
    </>
  );
}

function Tick({
  label,
  checked,
  testId,
  onChange,
}: {
  label: ReactNode;
  checked: boolean;
  testId: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="checkbox-row adding-tick">
      <input
        type="checkbox"
        data-testid={testId}
        checked={checked}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
      />
      <span>{label}</span>
    </label>
  );
}

/**
 * A field of caption languages (`en, de`): what is typed stays as typed,
 * and each change that names at least one language is passed on, written
 * the way it is kept.
 */
export function CaptionLanguagesField({
  value,
  testId,
  disabled = false,
  onChange,
  label = 'Caption languages',
}: {
  value: string;
  testId: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  label?: string;
}) {
  const id = useId();
  const [text, setText] = useState(value);
  const [shown, setShown] = useState(value);
  // Changed elsewhere (Back to the defaults, say): the field follows.
  if (shown !== value) {
    setShown(value);
    if (captionLanguagesOf(text).join(', ') !== value) setText(value);
  }
  const named = captionLanguagesOf(text);
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <span className="caption-languages">
        <input
          id={id}
          type="text"
          className="text-input"
          data-testid={testId}
          value={text}
          disabled={disabled}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={named.length === 0 ? 'true' : undefined}
          aria-describedby={named.length === 0 ? `${id}-wrong` : undefined}
          onChange={(event) => {
            setText(event.target.value);
            const languages = captionLanguagesOf(event.target.value);
            if (languages.length > 0) onChange(languages.join(', '));
          }}
        />
        {named.length === 0 ? (
          <span id={`${id}-wrong`} className="muted small" role="alert">
            Write a language as a code such as en or pt-BR.
          </span>
        ) : null}
      </span>
    </>
  );
}

/** The words of the choices of how far a session follows links, as in Settings. */
const FOLLOW_DEFAULT_LABELS = Object.fromEntries(
  FOLLOW_CHOICES.map((one) => [one.id, one.label]),
) as Record<FollowLinks, string>;

/** The settings of adding, as a form: for this time, or for good in Settings. */
export function AddingForm({
  values,
  change,
  testPrefix,
  sentences,
  only,
}: {
  values: AddingDefaults;
  change: <K extends keyof AddingDefaults>(key: K, value: AddingDefaults[K]) => void;
  testPrefix: string;
  /** One sentence for each setting, shown under it (Settings). */
  sentences?: Partial<Record<keyof AddingDefaults, string>>;
  /** The settings shown; all when left out. */
  only?: readonly (keyof AddingDefaults)[];
}) {
  const shows = (key: keyof AddingDefaults) => !only || only.includes(key);
  const say = (key: keyof AddingDefaults) =>
    sentences?.[key] ? (
      <p className="muted small adding-sentence" data-testid={`${testPrefix}-${key}-sentence`}>
        {sentences[key]}
      </p>
    ) : null;
  return (
    <div className="adding-form" data-testid={testPrefix}>
      {shows('way') ? (
        <div className="adding-setting">
          <div className="settings-grid">
            <Choice
              label="How pages are read"
              value={values.way}
              labels={WAY_DEFAULT_LABELS}
              testId={`${testPrefix}-way`}
              onChange={(value) => {
                change('way', value);
              }}
            />
          </div>
          {say('way')}
          <Tick
            label="Ask me the first time I add from a site"
            checked={values.askFirst}
            testId={`${testPrefix}-askFirst`}
            onChange={(value) => {
              change('askFirst', value);
            }}
          />
          {say('askFirst')}
        </div>
      ) : null}
      {shows('follow') ? (
        <div className="adding-setting">
          <div className="settings-grid">
            <Choice
              label="Pages read with the pages ticked"
              value={isFollowLinks(values.follow) ? values.follow : DEFAULT_FOLLOW}
              labels={FOLLOW_DEFAULT_LABELS}
              testId={`${testPrefix}-follow`}
              onChange={(value) => {
                change('follow', value);
              }}
            />
          </div>
          {say('follow')}
        </div>
      ) : null}
      {__ATLAS_DOWNLOADS__ && shows('pictures') ? (
        <div className="adding-setting">
          <div className="settings-grid">
            <Choice
              label="Pictures"
              value={values.pictures}
              labels={PICTURES_DEFAULT_LABELS}
              testId={`${testPrefix}-pictures`}
              onChange={(value) => {
                change('pictures', value);
              }}
            />
          </div>
          {say('pictures')}
        </div>
      ) : null}
      {shows('licence') ? (
        <div className="adding-setting">
          <div className="settings-grid">
            <Choice
              label="A site that states no licence"
              value={values.licence}
              labels={LICENCE_DEFAULT_LABELS}
              testId={`${testPrefix}-licence`}
              onChange={(value) => {
                change('licence', value);
              }}
            />
          </div>
          {say('licence')}
        </div>
      ) : null}
      {__ATLAS_DOWNLOADS__ && shows('downloadImages') ? (
        <div className="adding-setting">
          <Tick
            label="Download a map’s images as soon as it is added"
            checked={values.downloadImages}
            testId={`${testPrefix}-downloadImages`}
            onChange={(value) => {
              change('downloadImages', value);
            }}
          />
          {say('downloadImages')}
        </div>
      ) : null}
      {__ATLAS_DOWNLOADS__ && shows('measure') ? (
        <div className="adding-setting">
          <Tick
            label="Measure the map picture from the page"
            checked={values.measure}
            testId={`${testPrefix}-measure`}
            onChange={(value) => {
              change('measure', value);
            }}
          />
          {say('measure')}
        </div>
      ) : null}
      {shows('oneTitle') ? (
        <div className="adding-setting">
          <Tick
            label="Put a game’s maps, wikis and guides under one title when their names are the same"
            checked={values.oneTitle}
            testId={`${testPrefix}-oneTitle`}
            onChange={(value) => {
              change('oneTitle', value);
            }}
          />
          {say('oneTitle')}
        </div>
      ) : null}
      {shows('look') ? (
        <div className="adding-setting">
          <div className="settings-grid">
            <Choice
              label="Looking for a game"
              value={values.look}
              labels={LOOK_DEFAULT_LABELS}
              testId={`${testPrefix}-look`}
              onChange={(value) => {
                change('look', value);
              }}
            />
          </div>
          {say('look')}
        </div>
      ) : null}
      {shows('take') ? (
        <div className="adding-setting">
          <div className="settings-grid">
            <Choice
              label="What is added"
              value={values.take}
              labels={TAKE_DEFAULT_LABELS}
              testId={`${testPrefix}-take`}
              onChange={(value) => {
                change('take', value);
              }}
            />
          </div>
          {say('take')}
        </div>
      ) : null}
      {__ATLAS_DOWNLOADS__ && shows('videoQuality') ? (
        <div className="adding-setting">
          <div className="settings-grid">
            <Choice
              label="Video quality"
              value={values.videoQuality}
              labels={VIDEO_QUALITY_LABELS}
              testId={`${testPrefix}-videoQuality`}
              onChange={(value) => {
                change('videoQuality', value);
              }}
            />
          </div>
          {say('videoQuality')}
        </div>
      ) : null}
      {__ATLAS_DOWNLOADS__ && shows('videoSize') ? (
        <div className="adding-setting">
          <div className="settings-grid">
            <Choice
              label="Largest video kept"
              value={values.videoSize}
              labels={VIDEO_SIZE_LABELS}
              testId={`${testPrefix}-videoSize`}
              onChange={(value) => {
                change('videoSize', value);
              }}
            />
          </div>
          {say('videoSize')}
        </div>
      ) : null}
      {__ATLAS_DOWNLOADS__ && shows('videoRate') ? (
        <div className="adding-setting">
          <div className="settings-grid">
            <Choice
              label="Video download speed"
              value={values.videoRate}
              labels={VIDEO_RATE_LABELS}
              testId={`${testPrefix}-videoRate`}
              onChange={(value) => {
                change('videoRate', value);
              }}
            />
          </div>
          {say('videoRate')}
        </div>
      ) : null}
      {__ATLAS_DOWNLOADS__ && shows('videoCaptions') ? (
        <div className="adding-setting">
          <div className="settings-grid">
            <Choice
              label="Video captions"
              value={values.videoCaptions}
              labels={VIDEO_CAPTIONS_LABELS}
              testId={`${testPrefix}-videoCaptions`}
              onChange={(value) => {
                change('videoCaptions', value);
              }}
            />
          </div>
          {say('videoCaptions')}
          <div className="settings-grid">
            <CaptionLanguagesField
              value={values.videoCaptionLanguages}
              testId={`${testPrefix}-videoCaptionLanguages`}
              onChange={(value) => {
                change('videoCaptionLanguages', value);
              }}
            />
          </div>
          {say('videoCaptionLanguages')}
        </div>
      ) : null}
      {__ATLAS_DOWNLOADS__ && shows('jobsAtOnce') ? (
        <div className="adding-setting">
          <div className="settings-grid">
            <Choice
              label="Jobs at once, on different sites"
              value={values.jobsAtOnce}
              labels={JOBS_AT_ONCE_LABELS}
              testId={`${testPrefix}-jobsAtOnce`}
              onChange={(value) => {
                change('jobsAtOnce', value);
              }}
            />
          </div>
          {say('jobsAtOnce')}
        </div>
      ) : null}
      {__ATLAS_DOWNLOADS__ && shows('autoPack') ? (
        <div className="adding-setting">
          <Tick
            label="Make the .atlaspack file when a job is done"
            checked={values.autoPack}
            testId={`${testPrefix}-autoPack`}
            onChange={(value) => {
              change('autoPack', value);
            }}
          />
          {say('autoPack')}
        </div>
      ) : null}
    </div>
  );
}

/** The settings of adding for this time only, under Advanced where the person adds. */
export function ThisTimeChoices() {
  const used = useUsedAdding();
  return (
    <div className="adding-this-time" data-testid="adding-this-time">
      <p className="muted small">
        Changed here, a setting counts for what you add until you press Done. Settings, Adding,
        changes them for good.
      </p>
      <AddingForm
        values={used}
        testPrefix="this-time"
        // Measuring has its own tick box below, for the addresses in the box.
        only={[
          'way',
          'follow',
          'pictures',
          'licence',
          'downloadImages',
          'oneTitle',
          'look',
          'take',
          'videoSize',
          'videoRate',
        ]}
        change={(key, value) => {
          setThisTime(key, value);
        }}
      />
    </div>
  );
}
