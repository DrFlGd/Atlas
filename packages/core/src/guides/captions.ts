import { normalizeText } from '../search/searchIndex';
import { GuideSearch } from './guideText';

/**
 * A video's captions (WebVTT, as a video guide keeps them beside its
 * video): read into cues, and searched, so that search finds a moment of
 * a video by what is said in it.
 *
 * Automatic captions, made by a video site rather than the video's maker,
 * usually roll up: each cue shows the line before it again above the new
 * one, and short cues in between show one line alone. Read for search,
 * such a line counts once, at the cue that first shows it
 * ({@link cleanCues}). The file itself is kept and played as it is.
 */

/** One cue of a caption file: when it shows, in seconds, and its words. */
export interface CaptionCue {
  start: number;
  end: number;
  /** Its lines, without marks, joined by line breaks. */
  text: string;
}

/** The most cues read of one file. */
export const MAX_CUES = 50_000;

const TIME = /^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/u;

/** `00:01:02.500` or `01:02.500` in seconds; null for anything else. */
export function vttTime(text: string): number | null {
  const parts = TIME.exec(text.trim());
  if (!parts) return null;
  const minutes = Number(parts[2]);
  const seconds = Number(parts[3]);
  if (seconds > 59 || (parts[1] !== undefined && minutes > 59)) return null;
  return (
    Number(parts[1] ?? 0) * 3600 + minutes * 60 + seconds + Number(parts[4]!.padEnd(3, '0')) / 1000
  );
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  lrm: '',
  rlm: '',
};

/** A cue's line as words: its marks (`<c>`, `<b>`, `<00:00:01.200>`, `<v Name>`) left out. */
function plainLine(line: string): string {
  return line
    .replace(/<[^>]*>/gu, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/giu, (whole, name: string) => {
      if (name.startsWith('#x') || name.startsWith('#X')) {
        return String.fromCodePoint(Number.parseInt(name.slice(2), 16) || 32);
      }
      if (name.startsWith('#')) return String.fromCodePoint(Number(name.slice(1)) || 32);
      return ENTITIES[name.toLowerCase()] ?? whole;
    })
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * The cues of a WebVTT file, in its order, each with its lines as words;
 * the header, notes, styles and regions left out, and a cue without words
 * or with a time that cannot be read skipped. Never throws.
 */
export function parseVtt(text: string): CaptionCue[] {
  const cues: CaptionCue[] = [];
  const blocks = text
    .replace(/^\uFEFF/u, '')
    .replace(/\r\n?/gu, '\n')
    .split(/\n{2,}/u);
  for (const block of blocks) {
    if (cues.length >= MAX_CUES) break;
    const lines = block.split('\n');
    const at = lines.findIndex((line) => line.includes('-->'));
    // The header, a note, a style or a region; or a cue's id with no time.
    if (at < 0 || at > 1 || /^(?:WEBVTT|NOTE|STYLE|REGION)\b/u.test(lines[0]!)) continue;
    const [from, rest] = lines[at]!.split('-->');
    const start = vttTime(from ?? '');
    const end = vttTime((rest ?? '').trim().split(/\s+/u)[0] ?? '');
    if (start === null || end === null) continue;
    const words = lines
      .slice(at + 1)
      .map(plainLine)
      .filter(Boolean);
    if (words.length === 0) continue;
    cues.push({ start, end: Math.max(start, end), text: words.join('\n') });
  }
  return cues;
}

/**
 * The cues with each line said once: a line the cue before showed already
 * (captions rolling up) is left out, and a cue with nothing new is left
 * out; the lines left of a cue are joined by spaces.
 */
export function cleanCues(cues: readonly CaptionCue[]): CaptionCue[] {
  const out: CaptionCue[] = [];
  let shown: string[] = [];
  for (const cue of cues) {
    const lines = cue.text
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    const fresh = lines.filter((line) => !shown.includes(line));
    shown = lines;
    if (fresh.length === 0) {
      const last = out.at(-1);
      if (last) last.end = Math.max(last.end, cue.end);
      continue;
    }
    out.push({ start: cue.start, end: cue.end, text: fresh.join(' ') });
  }
  return out;
}

/** A caption file's words for search: its cues read and cleaned. */
export const captionCuesOf = (vtt: string): CaptionCue[] => cleanCues(parseVtt(vtt));

/** One video's captions, in one language, for {@link CaptionSearch}. */
export interface CaptionTrack {
  videoId: string;
  cues: readonly CaptionCue[];
}

/** A moment of a video whose captions have the words looked for. */
export interface CaptionHit {
  videoId: string;
  /** Where the cue starts, in seconds. */
  start: number;
  /** The words around it, from the cue and the one after it. */
  snippet: string;
  /** Where the query's words are in `snippet`, as [start, end) character ranges. */
  marks: [number, number][];
}

/** The most moments of one video listed for a search. */
export const CAPTION_HITS_PER_VIDEO = 5;

const SEPARATOR = '\u0000';
const WORD_SPLIT = /[^\p{L}\p{N}]+/u;

/** The longest pause between two cues, in seconds, that still reads as one sentence said over both. */
export const CUE_JOIN_SECONDS = 2;

const joinsNext = (cue: CaptionCue, next: CaptionCue | undefined): next is CaptionCue =>
  next !== undefined && next.start - cue.end <= CUE_JOIN_SECONDS;

/**
 * Search over captions: every word of the query must be in a cue, or in
 * it and the cue right after it (a sentence said over two cues, at most
 * {@link CUE_JOIN_SECONDS} apart), the cue itself
 * saying one of them. Moments are listed in the order of the tracks
 * given, each video's by time; the same second of a video in two
 * languages counts once.
 */
export class CaptionSearch {
  private readonly search: GuideSearch;

  constructor(private readonly tracks: readonly CaptionTrack[]) {
    this.search = new GuideSearch(
      tracks.flatMap((track, t) =>
        track.cues.map((cue, i) => ({
          id: `${t}${SEPARATOR}${i}`,
          title: '',
          body: joinsNext(cue, track.cues[i + 1])
            ? `${cue.text} ${track.cues[i + 1]!.text}`
            : cue.text,
          locationIds: [],
        })),
      ),
      (text) => text,
    );
  }

  find(query: string, limit = 50, perVideo = CAPTION_HITS_PER_VIDEO): CaptionHit[] {
    if (limit <= 0) return [];
    const terms = normalizeText(query).split(WORD_SPLIT).filter(Boolean);
    const found = this.search
      .search(query, Number.MAX_SAFE_INTEGER)
      .map((hit) => {
        const [t, i] = hit.guide.id.split(SEPARATOR).map(Number) as [number, number];
        return { t, i, hit };
      })
      // A moment is the cue that says a word of the query, not the one before it.
      .filter(({ t, i }) => {
        const said = normalizeText(this.tracks[t]!.cues[i]!.text);
        return terms.some((term) => said.includes(term));
      })
      .sort((a, b) => a.t - b.t || a.i - b.i);
    const out: CaptionHit[] = [];
    const counted = new Map<string, number>();
    const seen = new Set<string>();
    for (const { t, i, hit } of found) {
      const track = this.tracks[t]!;
      const cue = track.cues[i]!;
      const moment = `${track.videoId}${SEPARATOR}${Math.floor(cue.start)}`;
      const count = counted.get(track.videoId) ?? 0;
      if (seen.has(moment) || count >= perVideo) continue;
      seen.add(moment);
      counted.set(track.videoId, count + 1);
      out.push({
        videoId: track.videoId,
        start: cue.start,
        snippet: hit.snippet,
        marks: hit.marks,
      });
      if (out.length >= limit) break;
    }
    // A video's moments in other languages come with its own, by time.
    const order = new Map<string, number>();
    this.tracks.forEach((track, t) => {
      if (!order.has(track.videoId)) order.set(track.videoId, t);
    });
    return out.sort((a, b) => order.get(a.videoId)! - order.get(b.videoId)! || a.start - b.start);
  }
}
