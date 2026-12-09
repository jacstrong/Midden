import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { CaseState, Op } from '@midden/core';
import { addUser, as, login, testApp } from '../test/helpers.js';
import { applyDraftRules, clearsDraft, reportTextKeys, withDraftMarks } from './drafts.js';

const section = (id: string, body = 'text') => ({ id, title: 'Root cause', body, template: '' });

describe('draft rules', () => {
  const mark = { by: 'Ann via bot', at: 't' };

  it('finds the report text an op writes, inside batches and reverts too', () => {
    expect(reportTextKeys({ type: 'case.set', patch: { summary: 's' } })).toEqual(['summary']);
    expect(reportTextKeys({ type: 'case.set', patch: { name: 'n' } })).toEqual([]);
    expect(
      reportTextKeys({ type: 'report.section.set', id: 's1', patch: { template: 'x' } }),
    ).toEqual([]);
    const op: Op = {
      type: 'op.revert',
      targetSeq: 3,
      inverse: {
        type: 'batch',
        ops: [
          { type: 'report.section.add', section: section('s1') },
          { type: 'report.section.set', id: 's2', patch: { title: 't' } },
          { type: 'report.section.set', id: 's1', patch: { body: 'b' } },
        ],
      },
    };
    expect(reportTextKeys(op)).toEqual(['s1', 's2']);
  });

  it('spots a clear anywhere in an op', () => {
    const clear: Op = { type: 'report.draft.set', key: 's1', draft: null };
    expect(clearsDraft(clear)).toBe(true);
    expect(clearsDraft({ type: 'report.draft.set', key: 's1', draft: mark })).toBe(false);
    expect(clearsDraft({ type: 'batch', ops: [{ type: 'noop' }, clear] })).toBe(true);
    expect(clearsDraft({ type: 'op.revert', targetSeq: 1, inverse: clear })).toBe(true);
  });

  it('appends marks so the text and its mark are one change, keeping a revert a revert', () => {
    const set: Op = { type: 'report.section.set', id: 's1', patch: { body: 'b' } };
    const m: Op = { type: 'report.draft.set', key: 's1', draft: mark };
    expect(withDraftMarks(set, ['s1'], mark)).toEqual({ type: 'batch', ops: [set, m] });
    expect(withDraftMarks({ type: 'batch', ops: [set] }, ['s1'], mark)).toEqual({
      type: 'batch',
      ops: [set, m],
    });
    expect(withDraftMarks({ type: 'op.revert', targetSeq: 2, inverse: set }, ['s1'], mark)).toEqual(
      { type: 'op.revert', targetSeq: 2, inverse: { type: 'batch', ops: [set, m] } },
    );
    expect(withDraftMarks(set, [], mark)).toBe(set);
  });

  it('leaves people’s ops alone and refuses a token’s clear unless the server built it', () => {
    const clear: Op = { type: 'report.draft.set', key: 's1', draft: null };
    expect(applyDraftRules(clear, { name: 'Ann' }, { at: 't' })).toEqual({ ok: true, op: clear });
    const token = { name: 'Ann via bot', via: 'bot' };
    expect(applyDraftRules(clear, token, { at: 't' }).ok).toBe(false);
    expect(applyDraftRules(clear, token, { at: 't', internal: true })).toEqual({
      ok: true,
      op: clear,
    });
  });
});

describe('agent drafts over the API', () => {
  let app: FastifyInstance;
  let ann: string;
  let caseId: string;
  let token: string;

  beforeEach(async () => {
    app = testApp();
    addUser(app, 'ann');
    await app.ready();
    ann = await login(app, 'ann');
    const c = await app.inject({
      method: 'POST',
      url: '/api/cases',
      ...as(ann),
      payload: { name: 'Drafts' },
    });
    caseId = c.json().case.id as string;
    const t = await app.inject({
      method: 'POST',
      url: '/api/tokens',
      ...as(ann),
      payload: { name: 'triage-bot', scope: 'write' },
    });
    token = t.json().token as string;
  });
  afterEach(async () => {
    await app.close();
  });

  const byToken = (op: Op) =>
    app.inject({
      method: 'POST',
      url: `/api/cases/${caseId}/ops`,
      headers: { authorization: `Bearer ${token}` },
      payload: { op },
    });
  const byAnn = (op: Op) =>
    app.inject({ method: 'POST', url: `/api/cases/${caseId}/ops`, ...as(ann), payload: { op } });
  const state = async (): Promise<CaseState> =>
    (await app.inject({ method: 'GET', url: `/api/cases/${caseId}/state`, ...as(ann) })).json()
      .state as CaseState;
  const revert = (seq: number, headers: Record<string, string> | null = null) =>
    app.inject({
      method: 'POST',
      url: `/api/cases/${caseId}/revert`,
      ...(headers ? { headers } : as(ann)),
      payload: { seq },
    });
  const accept: Op = { type: 'report.draft.set', key: 'sec_rc', draft: null };

  it('marks what a token writes as its draft, as one history entry', async () => {
    const add = await byToken({ type: 'report.section.add', section: section('sec_rc') });
    expect(add.statusCode).toBe(200);
    const sum = await byToken({ type: 'case.set', patch: { summary: 'Phished.' } });
    expect(sum.statusCode).toBe(200);
    const drafts = (await state()).report.drafts;
    expect(Object.keys(drafts).sort()).toEqual(['sec_rc', 'summary']);
    expect(drafts.sec_rc!.by).toBe('ANN via triage-bot');
    expect(Date.parse(drafts.sec_rc!.at)).not.toBeNaN();

    const ops = (
      await app.inject({ method: 'GET', url: `/api/cases/${caseId}/ops`, ...as(ann) })
    ).json().ops as Array<{ seq: number; op: Op }>;
    const mine = ops.find((o) => o.seq === add.json().seq)!.op;
    expect(mine).toMatchObject({
      type: 'batch',
      ops: [{ type: 'report.section.add' }, { type: 'report.draft.set', key: 'sec_rc' }],
    });
    // a token's other changes are left as they were
    const name = await byToken({ type: 'case.set', patch: { name: 'Renamed' } });
    const nameOp = (
      await app.inject({ method: 'GET', url: `/api/cases/${caseId}/ops`, ...as(ann) })
    ).json().ops as Array<{ seq: number; op: Op }>;
    expect(nameOp.find((o) => o.seq === name.json().seq)!.op.type).toBe('case.set');
  });

  it('keeps the mark through a person’s edit until they accept it', async () => {
    await byToken({ type: 'report.section.add', section: section('sec_rc') });
    const edit = await byAnn({
      type: 'report.section.set',
      id: 'sec_rc',
      patch: { body: 'fixed' },
    });
    expect(edit.statusCode).toBe(200);
    expect((await state()).report.drafts.sec_rc).toBeDefined();
    expect((await byAnn(accept)).statusCode).toBe(200);
    expect((await state()).report.drafts).toEqual({});
  });

  it('never lets a token accept a draft, even hidden in a batch or a revert', async () => {
    await byToken({ type: 'report.section.add', section: section('sec_rc') });
    for (const op of [
      accept,
      { type: 'batch', ops: [{ type: 'noop' }, accept] },
      { type: 'op.revert', targetSeq: 1, inverse: accept },
    ] satisfies Op[]) {
      const r = await byToken(op);
      expect(r.statusCode).toBe(403);
      expect(r.json().error.code).toBe('perm');
    }
    expect((await state()).report.drafts.sec_rc).toBeDefined();
  });

  it('marks an accepted section again when a token changes it', async () => {
    await byToken({ type: 'report.section.add', section: section('sec_rc') });
    await byAnn(accept);
    await byToken({ type: 'report.section.set', id: 'sec_rc', patch: { body: 'v2' } });
    expect((await state()).report.drafts.sec_rc?.by).toBe('ANN via triage-bot');
  });

  it('reverting a token’s edit takes its mark with it', async () => {
    await byAnn({ type: 'report.section.add', section: section('sec_rc', 'mine') });
    const edit = await byToken({
      type: 'report.section.set',
      id: 'sec_rc',
      patch: { body: 'agent text' },
    });
    expect((await state()).report.drafts.sec_rc).toBeDefined();
    expect((await revert(edit.json().seq as number)).statusCode).toBe(200);
    const s = await state();
    expect(s.report.sections.sec_rc!.body).toBe('mine');
    expect(s.report.drafts).toEqual({});
  });

  it('lets a person undo an accept, and a token revert its own change from the log', async () => {
    const add = await byToken({ type: 'report.section.add', section: section('sec_rc') });
    const ok = await byAnn(accept);
    await revert(ok.json().seq as number);
    expect((await state()).report.drafts.sec_rc).toBeDefined();
    // the server builds the revert from the op log, so it may clear the mark it added
    const r = await revert(add.json().seq as number, { authorization: `Bearer ${token}` });
    expect(r.statusCode).toBe(200);
    expect((await state()).report).toMatchObject({ sections: {}, drafts: {} });
  });

  it('refuses to accept text that does not exist', async () => {
    const r = await byAnn({ type: 'report.draft.set', key: 'sec_none', draft: null });
    expect(r.statusCode).toBe(404);
  });
});
