/**
 * Timestamp handling, ported unchanged from the prototype.
 *
 * Events store `ts` as an ISO-8601 UTC instant and `off` as the source-system timezone offset
 * in minutes east of UTC, so a timestamp can always be re-rendered the way the analyst saw it
 * in the source system.
 */

export type OffsetChoice = number | 'local';

export const TZ_OPTIONS: ReadonlyArray<readonly [string, string]> = [
  ['local', 'Local (this browser)'],
  ['0', 'UTC ±00:00'],
  ['-720', 'UTC −12:00'],
  ['-660', 'UTC −11:00'],
  ['-600', 'UTC −10:00'],
  ['-540', 'UTC −09:00'],
  ['-480', 'UTC −08:00 PST'],
  ['-420', 'UTC −07:00 MST/PDT'],
  ['-360', 'UTC −06:00 CST/MDT'],
  ['-300', 'UTC −05:00 EST/CDT'],
  ['-240', 'UTC −04:00 EDT'],
  ['-210', 'UTC −03:30'],
  ['-180', 'UTC −03:00'],
  ['-120', 'UTC −02:00'],
  ['-60', 'UTC −01:00'],
  ['60', 'UTC +01:00 CET'],
  ['120', 'UTC +02:00 CEST'],
  ['180', 'UTC +03:00'],
  ['210', 'UTC +03:30'],
  ['240', 'UTC +04:00'],
  ['270', 'UTC +04:30'],
  ['300', 'UTC +05:00'],
  ['330', 'UTC +05:30 IST'],
  ['345', 'UTC +05:45'],
  ['360', 'UTC +06:00'],
  ['420', 'UTC +07:00'],
  ['480', 'UTC +08:00'],
  ['540', 'UTC +09:00 JST'],
  ['570', 'UTC +09:30'],
  ['600', 'UTC +10:00'],
  ['660', 'UTC +11:00'],
  ['720', 'UTC +12:00'],
  ['780', 'UTC +13:00'],
];

export function pad(n: number | string, w = 2): string {
  let s = String(n);
  while (s.length < w) s = '0' + s;
  return s;
}

/** Minutes east of UTC for the running environment at the given instant. */
export function browserOffset(ms?: number | null): number {
  return -new Date(ms == null ? Date.now() : ms).getTimezoneOffset();
}

/** How to read an all-numeric date such as `3/12/2026`, where either part could be the month. */
export type DateOrder = 'mdy' | 'dmy';

export interface TimestampParseOptions {
  /** Used when the day and month could be swapped. Default `mdy` (US, as Windows shows it). */
  order?: DateOrder | undefined;
  /** "Now", for filling in a missing year (syslog). Default `Date.now()`. */
  now?: number | undefined;
}

export interface TimestampParseOk {
  ok: true;
  /** The instant, as an ISO-8601 UTC string. */
  iso: string;
  /** The shape it was read as, for display: "ISO 8601", "Syslog (no year)", "Epoch seconds"… */
  format: string;
  /**
   * The offset (minutes east of UTC) the text itself carried — a `Z`, `+02:00`, `UTC`, `EST`,
   * or an epoch, which is always UTC. Null when the text had no zone and `offMin` was used.
   */
  textOffset: number | null;
  /** What had to be assumed, one sentence each (a filled-in year, how a zone name was read…). */
  notes: string[];
  /** Set when the day and month could be swapped: the reading used and the other one. */
  ambiguity?: {
    used: DateOrder;
    other: DateOrder;
    /** The date as read, e.g. "3 December 2026". */
    reading: string;
    otherReading: string;
    otherIso: string;
  };
}

export interface TimestampParseFail {
  ok: false;
  /** Why, in a sentence an analyst can act on. */
  reason: string;
}

export type TimestampParse = TimestampParseOk | TimestampParseFail;

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
] as const;

/** 1–12 for a month name or its abbreviation ("Dec", "Sept", "December"), else null. */
function monthNumber(word: string): number | null {
  const w = word.toLowerCase().replace(/\.$/, '');
  if (w.length < 3) return null;
  const i = MONTHS.findIndex((m) => m.startsWith(w));
  return i < 0 ? null : i + 1;
}

function monthName(mo: number): string {
  const m = MONTHS[mo - 1] ?? '';
  return m.charAt(0).toUpperCase() + m.slice(1);
}

interface ZoneName {
  off: number;
  note?: string;
}

/** Zone names analysts' tools print after a time. Ambiguous abbreviations carry a note. */
const ZONE_NAMES: Record<string, ZoneName> = {
  z: { off: 0 },
  ut: { off: 0 },
  utc: { off: 0 },
  gmt: { off: 0 },
  'coordinated universal time': { off: 0 },
  'greenwich mean time': { off: 0 },
  est: { off: -300 },
  edt: { off: -240 },
  cst: {
    off: -360,
    note: 'CST read as US Central Standard Time (UTC−06:00), not China Standard Time.',
  },
  cdt: { off: -300 },
  mst: { off: -420 },
  mdt: { off: -360 },
  pst: { off: -480 },
  pdt: { off: -420 },
  akst: { off: -540 },
  akdt: { off: -480 },
  hst: { off: -600 },
  'eastern standard time': { off: -300 },
  'eastern daylight time': { off: -240 },
  'central standard time': { off: -360 },
  'central daylight time': { off: -300 },
  'mountain standard time': { off: -420 },
  'mountain daylight time': { off: -360 },
  'pacific standard time': { off: -480 },
  'pacific daylight time': { off: -420 },
  wet: { off: 0 },
  west: { off: 60 },
  bst: { off: 60, note: 'BST read as British Summer Time (UTC+01:00).' },
  cet: { off: 60 },
  cest: { off: 120 },
  'central european standard time': { off: 60 },
  'central european summer time': { off: 120 },
  eet: { off: 120 },
  eest: { off: 180 },
  ist: {
    off: 330,
    note: 'IST read as India Standard Time (UTC+05:30), not Irish or Israel Standard Time.',
  },
  jst: { off: 540 },
  kst: { off: 540 },
  aest: { off: 600 },
  aedt: { off: 660 },
};

/** The text ends in a time of day, optionally with AM/PM: a zone may follow it. */
const ENDS_IN_TIME = /\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d+)?(?: ?[AP]M)?$/i;

interface ZoneSplit {
  body: string;
  off: number | null;
  note?: string | undefined;
  unknown?: string;
}

/** Peel a trailing zone (`Z`, `+02:00`, `-0500`, `UTC+5`, `EST`, `Eastern Standard Time`) off. */
function splitZone(s: string): ZoneSplit {
  // Unix `date` puts the zone between the time and the year: `Thu Dec  3 14:22:07 UTC 2026`
  const mid = s.match(/^(.*\d:\d{2}(?::\d{2})?(?:[.,]\d+)?) ([A-Za-z]{1,5}) (\d{4})$/);
  const midZone = mid && ZONE_NAMES[mid[2]!.toLowerCase()];
  if (mid && midZone) return { body: `${mid[1]} ${mid[3]}`, off: midZone.off, note: midZone.note };
  const num = s.match(
    /^(.*?) ?(?:(?:UTC|GMT) ?([+-])(\d{1,2})(?::?(\d{2}))?|([+-])(\d{2})(?::?(\d{2}))?)$/i,
  );
  if (num && ENDS_IN_TIME.test(num[1]!)) {
    const sign = (num[2] ?? num[5]) === '-' ? -1 : 1;
    const h = +(num[3] ?? num[6]!);
    const m = +(num[4] ?? num[7] ?? 0);
    if (h <= 14 && m < 60) return { body: num[1]!, off: sign * (h * 60 + m) };
  }
  const named = s.match(/^(.*\d(?: ?[AP]M)?) ?([A-Za-z][A-Za-z .]*?)$/i);
  if (named && ENDS_IN_TIME.test(named[1]!)) {
    const name = named[2]!.toLowerCase().replace(/\./g, '').trim();
    if (name === 'am' || name === 'pm') return { body: s, off: null };
    const z = ZONE_NAMES[name];
    if (z) return { body: named[1]!, off: z.off, note: z.note };
    return { body: s, off: null, unknown: named[2]! };
  }
  return { body: s, off: null };
}

interface Fields {
  y: number | null;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
  frac: string;
  ampm: string;
}

/** Time of day: hour, minute, optional second, optional fraction (any length), optional AM/PM. */
const T = String.raw`(\d{1,2}):(\d{2})(?::(\d{2}))?(?:[.,](\d+))?(?: ?([AP]M))?`;
const WD = String.raw`(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,? )?`;
const MON = String.raw`([a-z]{3,9}\.?)`;
const ORD = String.raw`(?:st|nd|rd|th)?`;
const rx = (src: string): RegExp => new RegExp('^' + src + '$', 'i');

const P_YMD = rx(String.raw`(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:(?:T ?| |, )${T})?`);
const P_NUM = rx(String.raw`(\d{1,2})([-/.])(\d{1,2})\2(\d{4})(?:(?:T|,? )${T})?`);
const P_MON_D_Y = rx(String.raw`${WD}${MON} (\d{1,2})${ORD},? (\d{4})(?:[ ,@T]+${T})?`);
const P_D_MON_Y = rx(String.raw`${WD}(\d{1,2})${ORD}[ /-]${MON}[ /-](\d{4})(?:[ ,@:T]+${T})?`);
const P_CTIME = rx(String.raw`${WD}${MON} (\d{1,2}) ${T} (\d{4})`);
const P_SYSLOG = rx(String.raw`${WD}${MON} (\d{1,2}) ${T}`);

/** Time groups, starting at index `i` of a match, into fields. */
function timeFrom(m: RegExpMatchArray, i: number): Omit<Fields, 'y' | 'mo' | 'd'> {
  return {
    h: +(m[i] ?? 0),
    mi: +(m[i + 1] ?? 0),
    s: +(m[i + 2] ?? 0),
    frac: m[i + 3] ?? '',
    ampm: (m[i + 4] ?? '').toUpperCase(),
  };
}

/** Wall-clock fields → milliseconds as if they were UTC, or a reason they don't name a time. */
function wallClock(f: Fields & { y: number }): number | string {
  if (f.mo < 1 || f.mo > 12) return `There is no month ${f.mo}.`;
  const dim = new Date(Date.UTC(f.y, f.mo, 0)).getUTCDate();
  if (f.d < 1 || f.d > dim) return `${monthName(f.mo)} ${f.y} has no day ${f.d}.`;
  let h = f.h;
  if (f.ampm) {
    if (h < 1 || h > 12) return `${h} ${f.ampm} is not a time: with AM/PM the hour runs 1–12.`;
    if (f.ampm === 'PM' && h < 12) h += 12;
    if (f.ampm === 'AM' && h === 12) h = 0;
  } else if (h > 23) return `There is no hour ${h}.`;
  if (f.mi > 59) return `There is no minute ${f.mi}.`;
  if (f.s > 59) return `There is no second ${f.s}.`;
  const t = new Date(0);
  t.setUTCFullYear(f.y, f.mo - 1, f.d);
  t.setUTCHours(h, f.mi, f.s, +(f.frac + '000').slice(0, 3));
  return t.getTime();
}

const MAX_MS = 8.64e15;

function epoch(s: string): TimestampParse | null {
  const m = s.match(/^(\d+)(?:\.(\d+))?$/);
  if (!m) return null;
  const int = m[1]!;
  const frac = m[2] ?? '';
  let ms: number;
  let format: string;
  switch (int.length) {
    case 10:
      ms = +int * 1000 + +(frac + '000').slice(0, 3);
      format = 'Epoch seconds';
      break;
    case 13:
      ms = +int;
      format = 'Epoch milliseconds';
      break;
    case 16:
      ms = +int.slice(0, 13);
      format = 'Epoch microseconds';
      break;
    case 19:
      ms = +int.slice(0, 13);
      format = 'Epoch nanoseconds';
      break;
    default:
      return {
        ok: false,
        reason:
          `A ${int.length}-digit number is not an epoch time: expected 10 digits (seconds), ` +
          '13 (milliseconds), 16 (microseconds) or 19 (nanoseconds).',
      };
  }
  return { ok: true, iso: new Date(ms).toISOString(), format, textOffset: 0, notes: [] };
}

/** Strip what copying from a tool tends to bring along with the timestamp. */
function normalise(raw: string): string {
  let s = raw
    // Event Viewer pastes carry invisible left-to-right marks; Windows 11 puts a narrow no-break
    // space before AM/PM.
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/[\u00a0\u2007\u202f]/g, ' ')
    .trim();
  // A whole `<TimeCreated SystemTime="…" />` element, or `SystemTime='…'` from it
  const attr = s.match(/SystemTime\s*=\s*["']([^"']+)["']/i);
  if (attr) s = attr[1]!;
  s = s
    .replace(/\s*\(.*\)$/, '')
    .replace(/,$/, '')
    // A field label copied with the value: `"@timestamp": "…"`, `Arrival Time: …`, `[SystemTime] …`
    .replace(
      /^["']?(?:@timestamp|timestamp|time|timecreated|\[?systemtime\]?|arrival time|epoch arrival time|epoch time)["']?\s*(?:[:=]\s*|\s(?=["'\d]))/i,
      '',
    )
    .replace(/^["']|["']$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return s;
}

/**
 * Parse a human-entered or pasted timestamp, saying how it was read.
 *
 * Accepts ISO-8601 (any fraction length, `Z` or an offset), `YYYY-MM-DD HH:MM:SS`,
 * `YYYY/MM/DD` (Arkime), numeric `M/D/YYYY` or `D/M/YYYY` with optional AM/PM (Windows),
 * month names (`Dec 3, 2026 @ 14:22:07.123` Kibana, `Dec  3, 2026 14:22:07.123456789 UTC`
 * Wireshark, `03/Dec/2026:14:22:07 +0000`, `Thu Dec  3 14:22:07 2026`), syslog `Dec  3 14:22:07`
 * with no year, and epoch seconds (with a fraction), milliseconds, microseconds or nanoseconds.
 *
 * A zone in the text wins over `offMin`, which applies only to text without one. When the day
 * and month could be swapped, `opts.order` decides and the result says so in `ambiguity`.
 */
export function parseTimestampDetailed(
  raw: string | null | undefined,
  offMin: OffsetChoice,
  opts: TimestampParseOptions = {},
): TimestampParse {
  const s = normalise(String(raw ?? ''));
  if (!s) return { ok: false, reason: 'Nothing to read.' };

  const ep = epoch(s);
  if (ep) return ep;

  const zone = splitZone(s);
  if (zone.unknown) return { ok: false, reason: `Unknown time zone "${zone.unknown}".` };
  const body = zone.body;
  const notes: string[] = [];
  if (zone.note) notes.push(zone.note);

  let f: Fields | null = null;
  let format = '';
  /** For an all-numeric date: the two leading numbers and the order to read them in. */
  let swap: { a: number; b: number; order: DateOrder; ambiguous: boolean } | null = null;
  let m: RegExpMatchArray | null;

  if ((m = body.match(P_YMD))) {
    f = { y: +m[1]!, mo: +m[2]!, d: +m[3]!, ...timeFrom(m, 4) };
    format = /\dT/i.test(body) ? 'ISO 8601' : 'Year-month-day';
  } else if ((m = body.match(P_NUM))) {
    const a = +m[1]!;
    const b = +m[3]!;
    const wanted = opts.order ?? 'mdy';
    let order = wanted;
    if (a > 12 && b <= 12) order = 'dmy';
    else if (b > 12 && a <= 12) order = 'mdy';
    if (order !== wanted)
      notes.push(
        order === 'dmy'
          ? `Read as day/month, since ${a} cannot be a month.`
          : `Read as month/day, since ${b} cannot be a month.`,
      );
    swap = { a, b, order, ambiguous: order === wanted && a !== b && a <= 12 && b <= 12 };
    const [mo, d] = order === 'mdy' ? [a, b] : [b, a];
    f = { y: +m[4]!, mo, d, ...timeFrom(m, 5) };
    format = order === 'mdy' ? 'Month/day/year' : 'Day/month/year';
  } else if ((m = body.match(P_MON_D_Y))) {
    const mo = monthNumber(m[1]!);
    if (mo) {
      f = { y: +m[3]!, mo, d: +m[2]!, ...timeFrom(m, 4) };
      format = 'Month name, day, year';
    }
  } else if ((m = body.match(P_D_MON_Y))) {
    const mo = monthNumber(m[2]!);
    if (mo) {
      f = { y: +m[3]!, mo, d: +m[1]!, ...timeFrom(m, 4) };
      format = 'Day, month name, year';
    }
  } else if ((m = body.match(P_CTIME))) {
    const mo = monthNumber(m[1]!);
    if (mo) {
      f = { y: +m[8]!, mo, d: +m[2]!, ...timeFrom(m, 3) };
      format = 'Unix date';
    }
  } else if ((m = body.match(P_SYSLOG))) {
    const mo = monthNumber(m[1]!);
    if (mo) {
      f = { y: null, mo, d: +m[2]!, ...timeFrom(m, 3) };
      format = 'Syslog (no year)';
    }
  }
  if (!f) return { ok: false, reason: 'Not a timestamp format Midden knows.' };

  const toIso = (fields: Fields & { y: number }): string => {
    const wall = wallClock(fields);
    if (typeof wall === 'string') return wall;
    const off = zone.off ?? (offMin === 'local' ? browserOffset(wall) : +offMin || 0);
    const ms = wall - off * 60000;
    return Math.abs(ms) < MAX_MS ? new Date(ms).toISOString() : 'Out of range.';
  };
  const isIso = (v: string): boolean => /^[+-]?\d{4,6}-\d{2}-\d{2}T/.test(v);

  let y = f.y;
  if (y === null) {
    // Syslog: the year it was most recently that date, allowing a little clock skew.
    const now = opts.now ?? Date.now();
    y = new Date(now).getUTCFullYear();
    const thisYear = toIso({ ...f, y });
    if (isIso(thisYear) && Date.parse(thisYear) > now + 2 * 86_400_000) y -= 1;
    notes.push(`No year in the text: assumed ${y}.`);
  }
  const iso = toIso({ ...f, y });
  if (!isIso(iso)) return { ok: false, reason: iso };

  const out: TimestampParseOk = { ok: true, iso, format, textOffset: zone.off, notes };
  if (swap?.ambiguous) {
    const other: DateOrder = swap.order === 'mdy' ? 'dmy' : 'mdy';
    const otherIso = toIso({ ...f, y, mo: f.d, d: f.mo });
    if (isIso(otherIso))
      out.ambiguity = {
        used: swap.order,
        other,
        reading: `${f.d} ${monthName(f.mo)} ${y}`,
        otherReading: `${f.mo} ${monthName(f.d)} ${y}`,
        otherIso,
      };
  }
  return out;
}

/**
 * Parse a human-entered timestamp into an ISO UTC string, or null. See
 * {@link parseTimestampDetailed} for the formats and for how the result was arrived at.
 */
export function parseTimestamp(
  raw: string | null | undefined,
  offMin: OffsetChoice,
  opts?: TimestampParseOptions,
): string | null {
  const r = parseTimestampDetailed(raw, offMin, opts);
  return r.ok ? r.iso : null;
}

/** `2026-12-03 14:22:07 UTC`, with milliseconds only when there are some. */
export function fmtUtc(iso: string): string {
  const t = toEpoch(iso);
  const p = fmtParts(t, 0);
  const ms = ((t % 1000) + 1000) % 1000;
  return p.date + ' ' + p.time + (ms ? '.' + pad(ms, 3) : '') + ' UTC';
}

export function offsetLabel(min: number | null | undefined): string {
  if (min === 0 || min == null) return 'UTC';
  const s = min < 0 ? '−' : '+';
  const a = Math.abs(min);
  return 'UTC' + s + pad(Math.floor(a / 60)) + ':' + pad(a % 60);
}

export interface DateTimeParts {
  date: string;
  time: string;
}

/** Split an epoch into date and time strings as seen at the given offset. */
export function fmtParts(epoch: number, offMin: number): DateTimeParts {
  const d = new Date(epoch + offMin * 60000);
  return {
    date: d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()),
    time: pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ':' + pad(d.getUTCSeconds()),
  };
}

export function toEpoch(iso: string): number {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
}

export function humanSpan(ms: number): string {
  if (ms < 0 || !Number.isFinite(ms)) return '—';
  const m = Math.floor(ms / 60000);
  const h = Math.floor(m / 60);
  const d = Math.floor(h / 24);
  if (d > 0) return d + 'd ' + (h % 24) + 'h';
  if (h > 0) return h + 'h ' + (m % 60) + 'm';
  if (m > 0) return m + 'm';
  return Math.round(ms / 1000) + 's';
}

/** Compact UTC stamp for filenames: `2026-07-14T130241`. */
export function fileStamp(now: number = Date.now()): string {
  const p = fmtParts(now, 0);
  return p.date + 'T' + p.time.replace(/:/g, '');
}
