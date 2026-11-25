/**
 * Spreadsheet files (B4.2b): CSV as RFC 4180 has it and as Excel, LibreOffice and Google
 * Sheets write it. Reading takes commas, semicolons (Excel in many European languages) or
 * tabs (a paste from a spreadsheet), CRLF or LF line ends, a UTF-8 byte order mark, and
 * quoted cells with doubled quotes and line breaks inside. It reads each character once, so
 * a hostile file costs time in proportion to its size.
 */

/** A file that cannot be read, with the line it went wrong on. */
export class CsvError extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(message);
  }
}

export interface CsvRow {
  /** The file line the row starts on (1 is the first). */
  line: number;
  cells: string[];
}

export interface CsvLimits {
  /** Rows after the header. */
  maxRows: number;
  maxColumns: number;
}

const DELIMITERS = [',', '\t', ';'] as const;

/** The delimiter the first line uses most, outside quotes; a comma when it has none. */
function delimiterOf(text: string): string {
  const counts = new Map<string, number>(DELIMITERS.map((d) => [d, 0]));
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '\n' || ch === '\r')) break;
    else if (!quoted && counts.has(ch)) counts.set(ch, counts.get(ch)! + 1);
  }
  let best = ',';
  for (const d of DELIMITERS) if (counts.get(d)! > counts.get(best)!) best = d;
  return best;
}

/** Reads a file into its header row and data rows. Blank rows are skipped. */
export function readCsv(
  input: string,
  limits: CsvLimits,
): { header: string[]; rows: CsvRow[]; delimiter: string } {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const delimiter = delimiterOf(text);
  const records: CsvRow[] = [];
  let cells: string[] = [];
  let cell = '';
  let line = 1;
  let start = 1;
  let quoted = false;
  /** The cell was quoted and its closing quote seen: only a delimiter or line end may follow. */
  let closed = false;
  const endCell = () => {
    cells.push(cell);
    cell = '';
    closed = false;
    if (cells.length > limits.maxColumns) {
      throw new CsvError(`a row has more than ${limits.maxColumns} cells`, start);
    }
  };
  const endRow = () => {
    endCell();
    if (cells.some((c) => c !== '')) {
      records.push({ line: start, cells });
      if (records.length > limits.maxRows + 1) {
        throw new CsvError(`the file has more than ${limits.maxRows} rows`, start);
      }
    }
    cells = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else {
        if (ch === '\n' || (ch === '\r' && text[i + 1] !== '\n')) line++;
        cell += ch;
      }
      continue;
    }
    if (ch === delimiter) {
      endCell();
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRow();
      line++;
      start = line;
    } else if (closed) {
      throw new CsvError('a quoted cell has more text after its closing quote', line);
    } else if (ch === '"' && cell === '') {
      quoted = true;
    } else {
      cell += ch;
    }
  }
  if (quoted) throw new CsvError('a quoted cell is never closed', start);
  if (cell !== '' || cells.length > 0) endRow();
  const [head, ...rows] = records;
  if (!head) throw new CsvError('the file is empty', 1);
  return { header: head.cells.map((c) => c.trim()), rows, delimiter };
}

/** Cells that need quotes: a delimiter, a quote or a line break inside, or spaces at an end. */
const NEEDS_QUOTES = /[",;\t\r\n]|^\s|\s$/;

/** Writes rows as CSV: comma separated, CRLF line ends, with a byte order mark so Excel reads UTF-8. */
export function writeCsv(rows: string[][]): string {
  const line = (cells: string[]) =>
    cells.map((c) => (NEEDS_QUOTES.test(c) ? `"${c.replaceAll('"', '""')}"` : c)).join(',');
  return `\uFEFF${rows.map(line).join('\r\n')}\r\n`;
}
