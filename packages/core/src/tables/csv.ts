/**
 * Spreadsheet files (CSV) as Excel on Windows opens and saves them.
 *
 * Written: UTF-8 with a byte order mark (so Excel reads accents and other
 * scripts right), a comma between fields, a line end of CR LF, every text
 * field in double quotes (a quote inside doubled), numbers as they are. A
 * text that starts with `=`, `+`, `-` or `@` gets an apostrophe before it,
 * so a spreadsheet shows it as text and never runs it as a formula; reading
 * takes that apostrophe away again.
 *
 * Read: with or without the byte order mark, fields between commas,
 * semicolons (what Excel saves where a comma is the decimal mark) or tabs,
 * whichever the first line has most of outside quotes, quoted or not, line
 * ends of CR LF, LF or CR.
 */

export type CsvValue = string | number | boolean | null | undefined;

/** The most rows a spreadsheet of locations is read with. */
export const MAX_CSV_ROWS = 10_000;
/** The longest text read as a spreadsheet: 20 MB. */
export const MAX_CSV_CHARS = 20_000_000;

const FORMULA_START = /^[=+\-@\t\r]/u;

function field(value: CsvValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  const text = FORMULA_START.test(value) ? `'${value}` : value;
  return `"${text.replace(/"/gu, '""')}"`;
}

/** A spreadsheet's text: a header row, then the rows. */
export function toCsv(header: readonly string[], rows: readonly (readonly CsvValue[])[]): string {
  const lines = [header.map(field), ...rows.map((row) => row.map(field))].map((cells) =>
    cells.join(','),
  );
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/** A spreadsheet as read: its first row, the other rows, and what stood between fields. */
export interface CsvTable {
  header: string[];
  rows: string[][];
  delimiter: ',' | ';' | '\t';
  /** Rows past {@link MAX_CSV_ROWS}, not read. */
  cut: number;
}

function guessDelimiter(text: string): CsvTable['delimiter'] {
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === '\n' || char === '\r')) break;
    else if (!quoted && char in counts) counts[char as keyof typeof counts]++;
  }
  if (counts[';'] > counts[','] && counts[';'] >= counts['\t']) return ';';
  if (counts['\t'] > counts[','] && counts['\t'] > counts[';']) return '\t';
  return ',';
}

/** A field as written by {@link toCsv}, or by hand: without the apostrophe that kept it from being a formula. */
export function plainField(value: string): string {
  return value.startsWith("'") && FORMULA_START.test(value.slice(1)) ? value.slice(1) : value;
}

/** Reads a spreadsheet's text (see the top of this file). Rows with no text at all are left out. */
export function parseCsv(input: string): CsvTable {
  const text = input.replace(/^\uFEFF/u, '');
  const delimiter = guessDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let wasQuoted = false;
  let cut = 0;
  const endCell = () => {
    row.push(wasQuoted ? cell : cell.trim());
    cell = '';
    wasQuoted = false;
  };
  const endRow = () => {
    endCell();
    if (row.some((value) => value.trim() !== '')) {
      if (rows.length <= MAX_CSV_ROWS) rows.push(row.map(plainField));
      else cut++;
    }
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += char;
      continue;
    }
    if (char === '"' && cell.trim() === '') {
      quoted = true;
      wasQuoted = true;
      cell = '';
    } else if (char === delimiter) endCell();
    else if (char === '\r' || char === '\n') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else cell += char;
  }
  if (cell !== '' || row.length > 0) endRow();
  const [header = [], ...rest] = rows;
  return { header: header.map((name) => name.trim()), rows: rest, delimiter, cut };
}

/**
 * A number of a spreadsheet's field: `12`, `-3.5`, or with a comma as the
 * decimal mark (`12,5`), as a spreadsheet saves it where that is the
 * custom. Null for anything else.
 */
export function csvNumber(value: string | undefined): number | null {
  const text = (value ?? '').trim().replace(/\s/gu, '');
  if (text === '') return null;
  const normal = /^[-+]?\d+,\d+$/u.test(text) ? text.replace(',', '.') : text;
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/iu.test(normal)) return null;
  const number = Number(normal);
  return Number.isFinite(number) ? number : null;
}
