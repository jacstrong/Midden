import { describe, expect, it } from 'vitest';
import {
  fileStamp,
  fmtParts,
  fmtUtc,
  humanSpan,
  offsetLabel,
  pad,
  parseTimestamp,
  parseTimestampDetailed,
} from './time.js';

/** "Now" for the tests that fill in a missing year: 2026-12-08 12:00 UTC. */
const NOW = Date.UTC(2026, 11, 8, 12);
/** The instant every analyst-tool sample below names: 2026-12-03 14:22:07 UTC. */
const AT = '2026-12-03T14:22:07.000Z';
const AT_MS = '2026-12-03T14:22:07.123Z';

/**
 * One row per sample pasted from a tool: [tool, text, source timezone, expected ISO, read as].
 * The samples are written from each tool's documented display formats; add real pastes here as
 * analysts report them.
 */
const SAMPLES: Array<[string, string, number | 'local', string, string]> = [
  // Kibana / Elasticsearch
  ['Kibana', 'Dec 3, 2026 @ 14:22:07.123', 0, AT_MS, 'Month name, day, year'],
  ['Kibana', 'Dec 3, 2026 @ 09:22:07.123', -300, AT_MS, 'Month name, day, year'],
  ['Kibana (older)', 'December 3rd 2026, 14:22:07.123', 0, AT_MS, 'Month name, day, year'],
  ['Elasticsearch', '2026-12-03T14:22:07.123Z', -300, AT_MS, 'ISO 8601'],
  ['Elasticsearch', '2026-12-03T09:22:07.123-05:00', 0, AT_MS, 'ISO 8601'],
  ['Elasticsearch', '2026-12-03T15:22:07.123+0100', 0, AT_MS, 'ISO 8601'],
  ['Elasticsearch', '"@timestamp": "2026-12-03T14:22:07.123Z",', 0, AT_MS, 'ISO 8601'],
  // Arkime
  ['Arkime', '2026/12/03 14:22:07 UTC', -300, AT, 'Year-month-day'],
  ['Arkime', '2026/12/03 09:22:07 EST', 0, AT, 'Year-month-day'],
  ['Arkime', '2026/12/03 14:22:07.123', 0, AT_MS, 'Year-month-day'],
  // Grafana
  ['Grafana', '2026-12-03 14:22:07', 0, AT, 'Year-month-day'],
  ['Grafana', '2026-12-03 15:22:07.123', 60, AT_MS, 'Year-month-day'],
  ['Grafana', '1796307727123', 0, AT_MS, 'Epoch milliseconds'],
  // Wireshark
  ['Wireshark', '2026-12-03 14:22:07.123456789', 0, AT_MS, 'Year-month-day'],
  ['Wireshark', 'Dec  3, 2026 14:22:07.123456789 UTC', -300, AT_MS, 'Month name, day, year'],
  [
    'Wireshark',
    'Dec  3, 2026 09:22:07.123456789 Eastern Standard Time',
    0,
    AT_MS,
    'Month name, day, year',
  ],
  [
    'Wireshark',
    'Arrival Time: Dec  3, 2026 14:22:07.123456789 UTC',
    0,
    AT_MS,
    'Month name, day, year',
  ],
  ['Wireshark', '1796307727.123456789', -300, AT_MS, 'Epoch seconds'],
  ['Wireshark', 'Epoch Arrival Time: 1796307727.123456789', 0, AT_MS, 'Epoch seconds'],
  // Windows Event Log / Event Viewer
  ['Event Viewer', '12/3/2026 2:22:07 PM', 0, AT, 'Month/day/year'],
  ['Event Viewer', '12/3/2026 9:22:07 AM', -300, AT, 'Month/day/year'],
  // Copied from Event Viewer: left-to-right marks, and a narrow no-break space before PM
  ['Event Viewer', '\u200e12/\u200e3/\u200e2026 2:22:07\u202fPM', 0, AT, 'Month/day/year'],
  [
    'Event Log XML',
    '<TimeCreated SystemTime="2026-12-03T14:22:07.1234567Z" />',
    -300,
    AT_MS,
    'ISO 8601',
  ],
  ['Event Log XML', "SystemTime='2026-12-03T14:22:07.1234567Z'", 0, AT_MS, 'ISO 8601'],
  ['Event Viewer details', 'SystemTime 2026-12-03T14:22:07.1234567Z', 0, AT_MS, 'ISO 8601'],
  ['Event Viewer details', '[SystemTime] 2026-12-03T14:22:07.1234567Z', 0, AT_MS, 'ISO 8601'],
  // Syslog
  ['Syslog (RFC 3164)', 'Dec  3 14:22:07', 0, AT, 'Syslog (no year)'],
  ['Syslog (RFC 3164)', 'Dec  3 09:22:07', -300, AT, 'Syslog (no year)'],
  ['Syslog (RFC 5424)', '2026-12-03T14:22:07.123456+00:00', -300, AT_MS, 'ISO 8601'],
  ['Unix date', 'Thu Dec  3 14:22:07 2026', 0, AT, 'Unix date'],
  ['Unix date', 'Thu Dec  3 14:22:07 UTC 2026', 0, AT, 'Unix date'],
  // Epoch
  ['Epoch seconds', '1796307727', -300, AT, 'Epoch seconds'],
  ['Epoch milliseconds', '1796307727123', 0, AT_MS, 'Epoch milliseconds'],
  ['Epoch microseconds', '1796307727123456', 0, AT_MS, 'Epoch microseconds'],
  ['Epoch nanoseconds', '1796307727123456789', 0, AT_MS, 'Epoch nanoseconds'],
  // Web and mail logs
  ['Apache / nginx', '03/Dec/2026:14:22:07 +0000', -300, AT, 'Day, month name, year'],
  ['RFC 2822', 'Thu, 03 Dec 2026 14:22:07 GMT', -300, AT, 'Day, month name, year'],
  ['Day first', '3 Dec 2026 14:22:07', 0, AT, 'Day, month name, year'],
];

describe('parseTimestampDetailed: analyst tool samples', () => {
  it.each(SAMPLES)('%s: %s (source %s)', (_tool, raw, off, iso, format) => {
    const r = parseTimestampDetailed(raw, off, { now: NOW });
    expect(r).toMatchObject({ ok: true, iso, format });
  });
});

describe('parseTimestampDetailed: being explicit', () => {
  it('says when the zone came from the text, and when it did not', () => {
    expect(parseTimestampDetailed('2026-12-03 09:22:07 EST', 0)).toMatchObject({
      textOffset: -300,
    });
    expect(parseTimestampDetailed('1796307727', 120)).toMatchObject({ textOffset: 0 });
    expect(parseTimestampDetailed('2026-12-03 14:22:07', 120)).toMatchObject({
      textOffset: null,
    });
  });

  it('flags a day and month that could be swapped, with the other reading', () => {
    const r = parseTimestampDetailed('3/12/2026 14:22:07', 0);
    expect(r).toMatchObject({
      ok: true,
      iso: '2026-03-12T14:22:07.000Z',
      format: 'Month/day/year',
      ambiguity: {
        used: 'mdy',
        other: 'dmy',
        reading: '12 March 2026',
        otherReading: '3 December 2026',
        otherIso: AT,
      },
    });
    expect(parseTimestampDetailed('3/12/2026 14:22:07', 0, { order: 'dmy' })).toMatchObject({
      iso: AT,
      format: 'Day/month/year',
      ambiguity: { used: 'dmy', otherIso: '2026-03-12T14:22:07.000Z' },
    });
  });

  it('is not ambiguous when the day and month are equal', () => {
    const r = parseTimestampDetailed('5/5/2026', 0);
    expect(r.ok && r.ambiguity).toBe(undefined);
  });

  it('reads day/month when the first number cannot be a month, and says so', () => {
    const r = parseTimestampDetailed('13.3.2026 14:22', 0);
    expect(r).toMatchObject({
      ok: true,
      iso: '2026-03-13T14:22:00.000Z',
      format: 'Day/month/year',
    });
    expect(r.ok && r.ambiguity).toBe(undefined);
    expect(r.ok && r.notes).toEqual(['Read as day/month, since 13 cannot be a month.']);
    // …and month/day when asked for day/month but the second cannot be one
    expect(parseTimestampDetailed('3/13/2026', 0, { order: 'dmy' })).toMatchObject({
      iso: '2026-03-13T00:00:00.000Z',
      notes: ['Read as month/day, since 13 cannot be a month.'],
    });
  });

  it('fills in a missing syslog year, going back a year rather than into the future', () => {
    expect(parseTimestampDetailed('Dec  3 14:22:07', 0, { now: NOW })).toMatchObject({
      iso: AT,
      notes: ['No year in the text: assumed 2026.'],
    });
    expect(parseTimestampDetailed('Dec 31 23:59:59', 0, { now: NOW })).toMatchObject({
      iso: '2025-12-31T23:59:59.000Z',
      notes: ['No year in the text: assumed 2025.'],
    });
    // A couple of days ahead is clock skew, not last year
    expect(parseTimestampDetailed('Dec  9 01:00:00', 0, { now: NOW })).toMatchObject({
      iso: '2026-12-09T01:00:00.000Z',
    });
  });

  it('notes how an ambiguous zone abbreviation was read', () => {
    expect(parseTimestampDetailed('2026-12-03 08:22:07 CST', 0)).toMatchObject({
      iso: AT,
      notes: [expect.stringMatching(/US Central/)],
    });
  });

  const rejects: Array<[string, RegExp]> = [
    ['', /Nothing/],
    ['not a date', /not a timestamp format/i],
    ['yesterday-ish', /not a timestamp format/i],
    ['Dec 3', /not a timestamp format/i],
    ['12345', /5-digit number is not an epoch/],
    ['2/30/2026', /February 2026 has no day 30/],
    ['2026-02-29', /February 2026 has no day 29/],
    ['13/13/2026', /no month 13/],
    ['2026-13-03', /no month 13/],
    ['2026-12-03 25:00:00', /no hour 25/],
    ['2026-12-03 14:61:00', /no minute 61/],
    ['12/3/2026 13:00 PM', /hour runs 1–12/],
    ['2026-12-03 14:22:07 XYZ', /Unknown time zone "XYZ"/],
    ['Foo 3, 2026 14:22:07', /not a timestamp format/i],
  ];
  it.each(rejects)('rejects %j and says why', (raw, why) => {
    const r = parseTimestampDetailed(raw, 0);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(why);
  });
});

describe('fmtUtc', () => {
  it('shows milliseconds only when there are some', () => {
    expect(fmtUtc(AT)).toBe('2026-12-03 14:22:07 UTC');
    expect(fmtUtc(AT_MS)).toBe('2026-12-03 14:22:07.123 UTC');
  });
});

describe('parseTimestamp', () => {
  const cases: Array<[string, number | 'local', string | null]> = [
    ['2026-07-14 13:02:41', 0, '2026-07-14T13:02:41.000Z'],
    ['2026-07-14T13:02:41', 0, '2026-07-14T13:02:41.000Z'],
    ['2026-07-14 13:02', 0, '2026-07-14T13:02:00.000Z'],
    ['2026-07-14', 0, '2026-07-14T00:00:00.000Z'],
    ['2026/07/14 13:02:41.123456', 0, '2026-07-14T13:02:41.123Z'],
    ['2026-07-14 13:02:41', -300, '2026-07-14T18:02:41.000Z'],
    ['2026-07-14 13:02:41', 120, '2026-07-14T11:02:41.000Z'],
    ['2026-07-14T13:02:41Z', -300, '2026-07-14T13:02:41.000Z'],
    ['2026-07-14T13:02:41+02:00', 0, '2026-07-14T11:02:41.000Z'],
    ['2026-07-14 13:02:41 -0500', 0, '2026-07-14T18:02:41.000Z'],
    ['7/14/2026 1:02:41 PM', 0, '2026-07-14T13:02:41.000Z'],
    ['7/14/2026 12:15 AM', 0, '2026-07-14T00:15:00.000Z'],
    ['07-14-2026', 0, '2026-07-14T00:00:00.000Z'],
    ['1752498161', 0, '2025-07-14T13:02:41.000Z'],
    ['1752498161000', 0, '2025-07-14T13:02:41.000Z'],
    ['"2026-07-14 13:02:41"', 0, '2026-07-14T13:02:41.000Z'],
    ['2026-07-14 13:02:41 (source clock)', 0, '2026-07-14T13:02:41.000Z'],
    ['not a date', 0, null],
    ['', 0, null],
  ];
  it.each(cases)('parses %s at offset %s', (raw, off, expected) => {
    expect(parseTimestamp(raw, off)).toBe(expected);
  });
});

describe('formatting', () => {
  it('renders parts at an offset', () => {
    const ep = Date.parse('2026-07-14T13:02:41Z');
    expect(fmtParts(ep, 0)).toEqual({ date: '2026-07-14', time: '13:02:41' });
    expect(fmtParts(ep, -300)).toEqual({ date: '2026-07-14', time: '08:02:41' });
    expect(fmtParts(ep, 330)).toEqual({ date: '2026-07-14', time: '18:32:41' });
  });
  it('labels offsets', () => {
    expect(offsetLabel(0)).toBe('UTC');
    expect(offsetLabel(null)).toBe('UTC');
    expect(offsetLabel(-300)).toBe('UTC−05:00');
    expect(offsetLabel(330)).toBe('UTC+05:30');
  });
  it('humanises spans', () => {
    expect(humanSpan(-1)).toBe('—');
    expect(humanSpan(30_000)).toBe('30s');
    expect(humanSpan(5 * 60_000)).toBe('5m');
    expect(humanSpan(3 * 3_600_000 + 7 * 60_000)).toBe('3h 7m');
    expect(humanSpan(2 * 86_400_000 + 5 * 3_600_000)).toBe('2d 5h');
  });
  it('pads and stamps', () => {
    expect(pad(7)).toBe('07');
    expect(pad(7, 3)).toBe('007');
    expect(fileStamp(Date.parse('2026-07-14T13:02:41Z'))).toBe('2026-07-14T130241');
  });
});
