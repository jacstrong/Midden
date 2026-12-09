import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  apply,
  applyAll,
  emptyState,
  inverse,
  isEffectivelyNoop,
  normalizeState,
} from './reducer.js';
import { parseOp, opSize, opTouches, touchedFields, type Op } from './ops.js';
import type { AttachmentMeta, CaseState, Event, Host, ReportSection } from '../domain/types.js';
import { MAX_SECTION_BODY } from '../domain/schemas.js';

const host = (id: string, extra: Partial<Host> = {}): Host => ({
  id,
  name: id.toUpperCase(),
  ip: '',
  os: '',
  role: '',
  zone: '',
  crit: 'moderate',
  status: 'unknown',
  owner: '',
  tags: [],
  notes: '',
  ...extra,
});
const event = (id: string, extra: Partial<Event> = {}): Event => ({
  id,
  ts: '2026-07-14T13:00:00.000Z',
  off: 0,
  hostId: '',
  srcHostId: '',
  user: '',
  priv: '',
  indicator: '',
  itype: '',
  activity: '',
  cmd: '',
  tactic: '',
  technique: '',
  source: '',
  link: '',
  conf: 'medium',
  sev: 'medium',
  key: false,
  tags: [],
  evidence: '',
  notes: '',
  ...extra,
});

describe('reducer basics', () => {
  it('adds, patches and removes entities', () => {
    let s = emptyState('2026-01-01T00:00:00.000Z');
    s = apply(s, { type: 'host.add', host: host('h1') });
    s = apply(s, { type: 'event.add', event: event('e1', { hostId: 'h1' }) });
    expect(Object.keys(s.hosts)).toEqual(['h1']);
    s = apply(s, { type: 'host.set', id: 'h1', patch: { status: 'compromised', name: undefined } });
    expect(s.hosts.h1?.status).toBe('compromised');
    expect(s.hosts.h1?.name).toBe('H1');
    s = apply(s, { type: 'host.remove', id: 'h1' });
    expect(s.hosts.h1).toBeUndefined();
    // dangling reference is kept, not cleared
    expect(s.events.e1?.hostId).toBe('h1');
  });

  it('ignores adds for existing ids and sets for missing ids', () => {
    let s = apply(emptyState(), { type: 'host.add', host: host('h1', { name: 'first' }) });
    const s2 = apply(s, { type: 'host.add', host: host('h1', { name: 'second' }) });
    expect(s2).toBe(s);
    s = apply(s, { type: 'event.set', id: 'missing', patch: { user: 'x' } });
    expect(Object.keys(s.events)).toEqual([]);
  });

  it('never lets a patch change the id', () => {
    let s = apply(emptyState(), { type: 'host.add', host: host('h1') });
    s = apply(s, { type: 'host.set', id: 'h1', patch: { id: 'evil' } as never });
    expect(s.hosts.h1?.id).toBe('h1');
  });

  it('applies batches atomically in order and reverts via op.revert', () => {
    const s0 = emptyState();
    const batch: Op = {
      type: 'batch',
      ops: [
        { type: 'host.add', host: host('h1') },
        { type: 'host.set', id: 'h1', patch: { status: 'suspect' } },
        { type: 'link.set', hostId: 'h1', ip: '10.0.0.1' },
      ],
    };
    const s1 = apply(s0, batch);
    expect(s1.hosts.h1?.status).toBe('suspect');
    expect(Object.keys(s1.links)).toEqual(['h1|10.0.0.1']);
    const inv = inverse(s0, batch);
    expect(inv.type).toBe('batch');
    const s2 = apply(s1, { type: 'op.revert', targetSeq: 1, inverse: inv });
    expect(s2).toEqual(s0);
  });

  it('validates ops with the schema and strips unknown keys', () => {
    const op = parseOp({ type: 'host.set', id: 'h1', patch: { status: 'compromised', bogus: 1 } });
    expect(op).toEqual({ type: 'host.set', id: 'h1', patch: { status: 'compromised' } });
    expect(() => parseOp({ type: 'nope' })).toThrow();
    // patches never gain defaulted keys and never coerce bad values
    const p2 = parseOp({ type: 'event.set', id: 'e1', patch: { user: 'x' } });
    expect(p2).toEqual({ type: 'event.set', id: 'e1', patch: { user: 'x' } });
    expect(() => parseOp({ type: 'host.set', id: 'h1', patch: { status: 'bogus' } })).toThrow();
    expect(() => parseOp({ type: 'event.set', id: 'e1', patch: { off: '5' } })).toThrow();
    expect(() => parseOp({ type: 'host.set', id: '', patch: {} })).toThrow();
    expect(
      opSize({
        type: 'batch',
        ops: [{ type: 'noop' }, { type: 'batch', ops: [{ type: 'noop' }] }],
      }),
    ).toBe(2);
    expect(
      touchedFields({ type: 'event.set', id: 'e1', patch: { user: 'a', priv: undefined } }),
    ).toEqual(['e1/user']);
  });

  it("matches the ops in one entity's history", () => {
    const set: Op = { type: 'event.set', id: 'e1', patch: { user: 'a' } };
    expect(opTouches(set, 'e1')).toBe(true);
    // ids are matched whole, not as a prefix of a longer id
    expect(opTouches(set, 'e')).toBe(false);
    expect(opTouches({ type: 'event.set', id: 'e10', patch: { user: 'a' } }, 'e1')).toBe(false);
    expect(opTouches({ type: 'event.remove', id: 'e1' }, 'e1')).toBe(true);
    expect(opTouches({ type: 'batch', ops: [{ type: 'noop' }, set] }, 'e1')).toBe(true);
    expect(opTouches({ type: 'op.revert', targetSeq: 3, inverse: set }, 'e1')).toBe(true);
    expect(opTouches({ type: 'case.set', patch: { name: 'e1' } }, 'e1')).toBe(false);
  });
});

const section = (id: string, extra: Partial<ReportSection> = {}): ReportSection => ({
  id,
  title: id.toUpperCase(),
  body: '',
  template: '',
  ...extra,
});

describe('report ops', () => {
  it('adds, patches and removes written sections', () => {
    let s = emptyState();
    s = apply(s, { type: 'report.section.add', section: section('sec_1', { body: '# hi' }) });
    s = apply(s, { type: 'report.section.set', id: 'sec_1', patch: { title: 'Root cause' } });
    expect(s.report.sections.sec_1).toEqual({
      id: 'sec_1',
      title: 'Root cause',
      body: '# hi',
      template: '',
    });
    const before = s;
    expect(apply(s, { type: 'report.section.set', id: 'ghost', patch: { title: 'x' } })).toBe(s);
    expect(apply(s, { type: 'report.section.add', section: section('sec_1') })).toBe(s);
    s = apply(s, { type: 'report.section.remove', id: 'sec_1' });
    expect(s.report.sections).toEqual({});
    expect(apply(s, inverse(before, { type: 'report.section.remove', id: 'sec_1' }))).toEqual(
      before,
    );
  });

  it('sets the layout and treats an identical layout as no change', () => {
    const layout = { order: ['timeline', 'summary'], hidden: ['iocs'] };
    const s = apply(emptyState(), { type: 'report.layout.set', layout });
    expect(s.report.layout).toEqual(layout);
    const same = { type: 'report.layout.set', layout: { ...layout } } as const;
    expect(isEffectivelyNoop(s, same)).toBe(true);
    const reset = apply(s, inverse(emptyState(), { type: 'report.layout.set', layout }));
    expect(reset.report.layout).toBeNull();
  });

  it('validates report ops strictly', () => {
    expect(
      parseOp({ type: 'report.section.set', id: 'sec_1', patch: { body: 'x', bogus: 1 } }),
    ).toEqual({ type: 'report.section.set', id: 'sec_1', patch: { body: 'x' } });
    expect(() =>
      parseOp({
        type: 'report.section.set',
        id: 'sec_1',
        patch: { body: 'x'.repeat(MAX_SECTION_BODY + 1) },
      }),
    ).toThrow();
    expect(() =>
      parseOp({ type: 'report.section.set', id: 'sec_1', patch: { title: 5 } }),
    ).toThrow();
    // an added section gets defaults, like host.add
    expect(parseOp({ type: 'report.section.add', section: { id: 'sec_1' } })).toEqual({
      type: 'report.section.add',
      section: { id: 'sec_1', title: '', body: '', template: '' },
    });
    expect(parseOp({ type: 'report.layout.set', layout: null })).toEqual({
      type: 'report.layout.set',
      layout: null,
    });
    expect(() =>
      parseOp({ type: 'report.layout.set', layout: { order: [''], hidden: [] } }),
    ).toThrow();
    expect(
      touchedFields({ type: 'report.section.set', id: 'sec_1', patch: { body: 'b' } }),
    ).toEqual(['sec_1/body']);
    expect(touchedFields({ type: 'report.layout.set', layout: null })).toEqual(['report/layout']);
  });

  it('normalizeState fills a missing report and leaves complete state alone', () => {
    const full = emptyState();
    expect(normalizeState(full)).toBe(full);
    const { report: _drop, ...old } = full;
    const fixed = normalizeState(old as CaseState);
    expect(fixed.report).toEqual({ sections: {}, layout: null, drafts: {} });
    // a report saved before drafts existed gains an empty map
    const { drafts: _d, ...oldReport } = full.report;
    expect(
      normalizeState({ ...full, report: oldReport as typeof full.report }).report.drafts,
    ).toEqual({});
  });
});

describe('agent drafts', () => {
  const mark = { by: 'Ann via triage-bot', at: '2026-12-08T14:02:00.000Z' };
  const sec = { id: 'sec_1', title: 'Root cause', body: 'x', template: '' };
  const withSection = () => apply(emptyState(), { type: 'report.section.add', section: sec });

  it('marks and accepts the summary and written sections, and only those', () => {
    let s = withSection();
    s = apply(s, { type: 'report.draft.set', key: 'sec_1', draft: mark });
    s = apply(s, { type: 'report.draft.set', key: 'summary', draft: mark });
    expect(s.report.drafts).toEqual({ sec_1: mark, summary: mark });
    // no mark for text that doesn't exist
    expect(apply(s, { type: 'report.draft.set', key: 'sec_x', draft: mark })).toBe(s);
    // the same mark again, and accepting what isn't marked, change nothing
    expect(apply(s, { type: 'report.draft.set', key: 'sec_1', draft: { ...mark } })).toBe(s);
    s = apply(s, { type: 'report.draft.set', key: 'sec_1', draft: null });
    expect(s.report.drafts).toEqual({ summary: mark });
    expect(apply(s, { type: 'report.draft.set', key: 'sec_1', draft: null })).toBe(s);
  });

  it('drops a section’s mark with it, and the inverse brings both back', () => {
    const before = apply(withSection(), { type: 'report.draft.set', key: 'sec_1', draft: mark });
    const op: Op = { type: 'report.section.remove', id: 'sec_1' };
    const after = apply(before, op);
    expect(after.report.drafts).toEqual({});
    expect(apply(after, inverse(before, op))).toEqual(before);
  });

  it('undoes an accept by restoring the mark', () => {
    const before = apply(withSection(), { type: 'report.draft.set', key: 'sec_1', draft: mark });
    const op: Op = { type: 'report.draft.set', key: 'sec_1', draft: null };
    expect(inverse(before, op)).toEqual({ type: 'report.draft.set', key: 'sec_1', draft: mark });
    expect(inverse(emptyState(), { type: 'report.draft.set', key: 'sec_1', draft: mark })).toEqual({
      type: 'noop',
    });
  });

  it('validates draft ops and names the field they touch', () => {
    expect(parseOp({ type: 'report.draft.set', key: 'summary', draft: null })).toEqual({
      type: 'report.draft.set',
      key: 'summary',
      draft: null,
    });
    expect(() => parseOp({ type: 'report.draft.set', key: '', draft: null })).toThrow();
    expect(() => parseOp({ type: 'report.draft.set', key: 'summary', draft: { by: 1 } })).toThrow();
    expect(touchedFields({ type: 'report.draft.set', key: 'sec_1', draft: null })).toEqual([
      'draft/sec_1',
    ]);
  });
});

/* ---------------- property tests ---------------- */

const ids = ['a', 'b', 'c', 'd'];
const arbId = fc.constantFrom(...ids);
const arbStr = fc.string({ maxLength: 8 });
const arbHost = arbId.chain((id) =>
  fc
    .record({
      name: arbStr,
      ip: arbStr,
      notes: arbStr,
      status: fc.constantFrom('unknown', 'compromised', 'clean'),
    })
    .map((f) => host(id, f as Partial<Host>)),
);
const arbEvent = arbId.chain((id) =>
  fc
    .record({
      hostId: arbId,
      user: arbStr,
      key: fc.boolean(),
      tags: fc.array(arbStr, { maxLength: 3 }),
    })
    .map((f) => event(id, f)),
);
const arbHostPatch = fc.record(
  {
    name: arbStr,
    status: fc.constantFrom('unknown', 'compromised', 'clean'),
    tags: fc.array(arbStr, { maxLength: 2 }),
  },
  { requiredKeys: [] },
);
const arbEventPatch = fc.record(
  { user: arbStr, activity: arbStr, key: fc.boolean(), off: fc.integer({ min: -720, max: 840 }) },
  { requiredKeys: [] },
);

const arbAttachment = arbId.map((id): AttachmentMeta => ({
  id,
  sha256: 'ab'.repeat(32),
  size: 4,
  mime: 'text/plain',
  name: `${id}.txt`,
  target: { kind: 'event', id: 'a' },
  uploadedBy: 'u1',
  uploadedByName: 'Ann',
  createdAt: '2026-07-14T13:00:00.000Z',
  md5: '',
  note: '',
  dangerous: false,
}));

const arbSection = arbId.chain((id) =>
  fc
    .record({ title: arbStr, body: arbStr, template: fc.constantFrom('', 'scope') })
    .map((f) => section(id, f)),
);
const arbLayoutKeys = fc.array(fc.constantFrom(...ids, 'summary', 'timeline', 'iocs'), {
  maxLength: 5,
});

const arbLeafOp: fc.Arbitrary<Op> = fc.oneof(
  fc.constant<Op>({ type: 'noop' }),
  arbSection.map((sec): Op => ({ type: 'report.section.add', section: sec })),
  fc
    .tuple(arbId, fc.record({ title: arbStr, body: arbStr }, { requiredKeys: [] }))
    .map(([id, patch]): Op => ({ type: 'report.section.set', id, patch })),
  arbId.map((id): Op => ({ type: 'report.section.remove', id })),
  fc
    .tuple(
      fc.constantFrom(...ids, 'summary'),
      fc.option(fc.record({ by: arbStr, at: fc.constantFrom('t1', 't2') }), { nil: null }),
    )
    .map(([key, draft]): Op => ({ type: 'report.draft.set', key, draft })),
  fc
    .option(fc.record({ order: arbLayoutKeys, hidden: arbLayoutKeys }), { nil: null })
    .map((layout): Op => ({ type: 'report.layout.set', layout })),
  arbAttachment.map((att): Op => ({ type: 'attachment.add', att })),
  fc
    .tuple(arbId, fc.record({ note: arbStr }, { requiredKeys: [] }))
    .map(([id, patch]): Op => ({ type: 'attachment.set', id, patch })),
  arbId.map((id): Op => ({ type: 'attachment.remove', id })),

  fc
    .record({ name: arbStr, summary: arbStr }, { requiredKeys: [] })
    .map((patch): Op => ({ type: 'case.set', patch })),
  arbHost.map((h): Op => ({ type: 'host.add', host: h })),
  fc.tuple(arbId, arbHostPatch).map(([id, patch]): Op => ({
    type: 'host.set',
    id,
    patch: patch as Op extends { type: 'host.set' } ? never : never,
  })),
  arbId.map((id): Op => ({ type: 'host.remove', id })),
  arbEvent.map((e): Op => ({ type: 'event.add', event: e })),
  fc.tuple(arbId, arbEventPatch).map(([id, patch]): Op => ({ type: 'event.set', id, patch })),
  arbId.map((id): Op => ({ type: 'event.remove', id })),
  fc
    .tuple(arbId, fc.constantFrom('10.0.0.1', '10.0.0.2'))
    .map(([hostId, ip]): Op => ({ type: 'link.set', hostId, ip })),
  fc
    .tuple(arbId, fc.constantFrom('10.0.0.1', '10.0.0.2'))
    .map(([hostId, ip]): Op => ({ type: 'link.remove', hostId, ip })),
);
const arbOp: fc.Arbitrary<Op> = fc.oneof(
  { weight: 4, arbitrary: arbLeafOp },
  {
    weight: 1,
    arbitrary: fc.array(arbLeafOp, { maxLength: 4 }).map((ops): Op => ({ type: 'batch', ops })),
  },
);
const arbState: fc.Arbitrary<CaseState> = fc
  .array(arbOp, { maxLength: 12 })
  .map((ops) => applyAll(emptyState('2026-01-01T00:00:00.000Z'), ops));

describe('reducer properties', () => {
  it('apply then inverse restores the previous state', () => {
    fc.assert(
      fc.property(arbState, arbOp, (s, op) => {
        const after = apply(s, op);
        const back = apply(after, inverse(s, op));
        expect(back).toEqual(s);
      }),
      { numRuns: 1000 },
    );
  });

  it('replay is deterministic and inverse of a revert re-applies', () => {
    fc.assert(
      fc.property(arbState, fc.array(arbOp, { maxLength: 6 }), (s, ops) => {
        expect(applyAll(s, ops)).toEqual(applyAll(s, ops));
        let cur = s;
        for (const op of ops) {
          const inv = inverse(cur, op);
          const next = apply(cur, op);
          const revert: Op = { type: 'op.revert', targetSeq: 1, inverse: inv };
          const reverted = apply(next, revert);
          expect(reverted).toEqual(cur);
          expect(apply(reverted, inverse(next, revert))).toEqual(next);
          cur = next;
        }
      }),
      { numRuns: 300 },
    );
  });

  it('patches to disjoint fields of the same entity commute', () => {
    fc.assert(
      fc.property(arbState, arbId, arbStr, arbStr, (s, id, user, activity) => {
        const a: Op = { type: 'event.set', id, patch: { user } };
        const b: Op = { type: 'event.set', id, patch: { activity } };
        expect(applyAll(s, [a, b])).toEqual(applyAll(s, [b, a]));
      }),
      { numRuns: 300 },
    );
  });

  it('every op passes its own schema after a round-trip through JSON', () => {
    fc.assert(
      fc.property(arbOp, (op) => {
        expect(parseOp(JSON.parse(JSON.stringify(op)))).toBeTruthy();
      }),
      { numRuns: 300 },
    );
  });
});
