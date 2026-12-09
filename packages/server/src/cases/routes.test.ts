import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { demoCaseState, writeCaseFile } from '@midden/core';
import { addUser, as, login, testApp } from '../test/helpers.js';

describe('case routes', () => {
  let app: FastifyInstance;
  let admin: string;
  let ann: string;
  let bob: string;
  let vic: string;
  beforeEach(async () => {
    app = testApp();
    addUser(app, 'admin', 'admin');
    addUser(app, 'ann');
    addUser(app, 'bob');
    addUser(app, 'vic', 'viewer');
    await app.ready();
    admin = await login(app, 'admin');
    ann = await login(app, 'ann');
    bob = await login(app, 'bob');
    vic = await login(app, 'vic');
  });
  afterEach(async () => {
    await app.close();
  });

  const create = async (
    cookie: string,
    body: object = { name: 'Op Test', number: 'IR-1' },
  ): Promise<string> => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/cases',
      ...as(cookie),
      payload: body,
    });
    expect(res.statusCode).toBe(201);
    return res.json().case.id as string;
  };

  it('creates a case with an owner and a first case.set op, and lists it', async () => {
    const id = await create(ann);
    const list = await app.inject({ method: 'GET', url: '/api/cases', ...as(bob) });
    expect(list.json().cases.map((c: { id: string }) => c.id)).toEqual([id]);
    expect(list.json().cases[0].access).toMatchObject({
      read: true,
      edit: true,
      manage: false,
      role: 'open',
    });
    const ops = await app.inject({ method: 'GET', url: `/api/cases/${id}/ops`, ...as(bob) });
    expect(ops.json().ops).toHaveLength(1);
    expect(ops.json().ops[0]).toMatchObject({ seq: 1, type: 'case.set', actor: { name: 'ANN' } });
    const st = await app.inject({ method: 'GET', url: `/api/cases/${id}/state`, ...as(bob) });
    expect(st.json().state.case.name).toBe('Op Test');
    expect(
      (await app.inject({ method: 'POST', url: '/api/cases', ...as(vic), payload: { name: 'x' } }))
        .statusCode,
    ).toBe(403);
  });

  it('enforces open/restricted access and membership', async () => {
    const id = await create(ann, { name: 'Secret', restricted: true });
    expect(
      (await app.inject({ method: 'GET', url: `/api/cases/${id}`, ...as(bob) })).statusCode,
    ).toBe(404);
    expect(
      (await app.inject({ method: 'GET', url: `/api/cases/${id}`, ...as(admin) })).statusCode,
    ).toBe(200);
    // bob cannot add himself
    const bobId = (await app.inject({ method: 'GET', url: '/api/auth/me', ...as(bob) })).json().user
      .id as string;
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: `/api/cases/${id}/members/${bobId}`,
          ...as(bob),
          payload: { role: 'editor' },
        })
      ).statusCode,
    ).toBe(404);
    // owner adds bob as viewer: can read, cannot edit
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: `/api/cases/${id}/members/${bobId}`,
          ...as(ann),
          payload: { role: 'viewer' },
        })
      ).statusCode,
    ).toBe(200);
    const asBob = await app.inject({ method: 'GET', url: `/api/cases/${id}`, ...as(bob) });
    expect(asBob.json().case.access).toMatchObject({ read: true, edit: false, role: 'viewer' });
    const denied = await app.inject({
      method: 'POST',
      url: `/api/cases/${id}/ops`,
      ...as(bob),
      payload: { op: { type: 'noop' } },
    });
    expect(denied.statusCode).toBe(403);
    // global viewer on an open case: read only
    const open = await create(ann);
    const v = await app.inject({ method: 'GET', url: `/api/cases/${open}`, ...as(vic) });
    expect(v.json().case.access).toMatchObject({ read: true, edit: false });
    // archived cases are read-only even for the owner
    await app.inject({
      method: 'PATCH',
      url: `/api/cases/${open}`,
      ...as(ann),
      payload: { archived: true },
    });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/cases/${open}/ops`,
          ...as(ann),
          payload: { op: { type: 'noop' } },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (await app.inject({ method: 'GET', url: '/api/cases?archived=1', ...as(ann) })).json().cases,
    ).toHaveLength(1);
  });

  it('accepts ops over REST, exposes history with inverses, reverts, exports and imports', async () => {
    const id = await create(ann);
    const add = await app.inject({
      method: 'POST',
      url: `/api/cases/${id}/ops`,
      ...as(ann),
      payload: {
        op: { type: 'host.add', host: { id: 'h1', name: 'WKS' } },
        clientOpId: 'k1',
        baseSeq: 1,
      },
    });
    expect(add.json()).toMatchObject({ seq: 2, overwrote: [], duplicate: false });
    const again = await app.inject({
      method: 'POST',
      url: `/api/cases/${id}/ops`,
      ...as(ann),
      payload: {
        op: { type: 'host.add', host: { id: 'h1', name: 'WKS' } },
        clientOpId: 'k1',
        baseSeq: 1,
      },
    });
    expect(again.json()).toMatchObject({ seq: 2, duplicate: true });
    const set = await app.inject({
      method: 'POST',
      url: `/api/cases/${id}/ops`,
      ...as(bob),
      payload: { op: { type: 'host.set', id: 'h1', patch: { status: 'compromised' } }, baseSeq: 2 },
    });
    expect(set.json().seq).toBe(3);
    const conflict = await app.inject({
      method: 'POST',
      url: `/api/cases/${id}/ops`,
      ...as(ann),
      payload: { op: { type: 'host.set', id: 'h1', patch: { status: 'clean' } }, baseSeq: 2 },
    });
    expect(conflict.json().overwrote).toEqual([
      { field: 'h1/status', bySeq: 3, byActor: { id: expect.any(String), name: 'BOB' } },
    ]);

    const hist = await app.inject({
      method: 'GET',
      url: `/api/cases/${id}/ops?after=1`,
      ...as(vic),
    });
    expect(hist.json().ops.map((o: { type: string }) => o.type)).toEqual([
      'host.add',
      'host.set',
      'host.set',
    ]);
    expect(hist.json().ops[2].inverse).toEqual({
      type: 'host.set',
      id: 'h1',
      patch: { status: 'compromised' },
    });
    const csv = await app.inject({
      method: 'GET',
      url: `/api/cases/${id}/ops?format=csv`,
      ...as(vic),
    });
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body.split('\r\n')).toHaveLength(5);

    const rev = await app.inject({
      method: 'POST',
      url: `/api/cases/${id}/revert`,
      ...as(ann),
      payload: { seq: 4 },
    });
    expect(rev.json().seq).toBe(5);
    const st = await app.inject({ method: 'GET', url: `/api/cases/${id}/state`, ...as(ann) });
    expect(st.json().state.hosts.h1.status).toBe('compromised');
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/cases/${id}/revert`,
          ...as(vic),
          payload: { seq: 4 },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/cases/${id}/ops`,
          ...as(ann),
          payload: { op: { type: 'host.set', id: 'nope', patch: {} } },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/cases/${id}/ops`,
          ...as(ann),
          payload: { op: { type: 'bogus' } },
        })
      ).statusCode,
    ).toBe(400);

    const imp = await app.inject({
      method: 'POST',
      url: `/api/cases/${id}/import`,
      ...as(ann),
      payload: { file: writeCaseFile(demoCaseState()) },
    });
    expect(imp.json().report.events).toBe(14);
    const exp = await app.inject({ method: 'GET', url: `/api/cases/${id}/export`, ...as(vic) });
    expect(exp.json().schema).toBe('midden.case.v2');
    expect(exp.json().events).toHaveLength(14);
    expect(exp.json().hosts).toHaveLength(6);
  });

  it('pages history back from the newest op and exports every op as CSV', async () => {
    const id = await create(ann);
    const annId = app.db.get<{ id: string }>("SELECT id FROM users WHERE username = 'ann'")!.id;
    const rt = app.runtimes.get(id);
    for (let i = 2; i <= 2105; i++) {
      const r = rt.appendOp(
        { id: annId, name: 'ANN' },
        { type: 'case.set', patch: { name: `n${i}` } },
        {
          canEdit: true,
        },
      );
      expect(r.ok).toBe(true);
    }
    const seqs = async (q: string): Promise<number[]> =>
      (await app.inject({ method: 'GET', url: `/api/cases/${id}/ops?${q}`, ...as(vic) }))
        .json()
        .ops.map((o: { seq: number }) => o.seq);

    // The History view asks for the newest page with before = seq + 1, then pages back.
    const head = await seqs('limit=100&before=2106');
    expect(head).toHaveLength(100);
    expect(head[0]).toBe(2006);
    expect(head[99]).toBe(2105);
    const older = await seqs('limit=100&before=2006');
    expect(older[0]).toBe(1906);
    expect(older[99]).toBe(2005);
    expect(await seqs('limit=100&before=6')).toEqual([1, 2, 3, 4, 5]);
    // Without a cursor the JSON API still pages forward from the oldest op.
    expect((await seqs('limit=100'))[0]).toBe(1);

    // The CSV ignores limit and before: every op, oldest first, newest last.
    for (const q of ['format=csv', 'format=csv&limit=2000', 'format=csv&before=10']) {
      const csv = await app.inject({ method: 'GET', url: `/api/cases/${id}/ops?${q}`, ...as(vic) });
      const rows = csv.body.split('\r\n');
      expect(rows).toHaveLength(2106);
      expect(rows[1]!.startsWith('1,')).toBe(true);
      expect(rows[2105]!.startsWith('2105,')).toBe(true);
    }
  });

  it("returns one entity's history with entity=", async () => {
    const id = await create(ann);
    const annId = app.db.get<{ id: string }>("SELECT id FROM users WHERE username = 'ann'")!.id;
    const rt = app.runtimes.get(id);
    const actor = { id: annId, name: 'ANN' };
    const ev = (eid: string, activity: string) => ({
      ...demoCaseState().events['ev_demo_04']!,
      id: eid,
      activity,
    });
    const append = (op: Parameters<typeof rt.appendOp>[1]): number => {
      const r = rt.appendOp(actor, op, { canEdit: true });
      if (!r.ok) throw new Error(r.message);
      return r.seq;
    };
    append({ type: 'event.add', event: ev('ev_a', 'first') }); // 2
    append({ type: 'event.add', event: ev('ev_ab', 'other') }); // 3: an id that starts with ev_a
    append({ type: 'event.add', event: ev('evXa', 'like-wildcard') }); // 4: matches ev_a if _ were a wildcard
    append({ type: 'event.set', id: 'ev_a', patch: { user: 'x' } }); // 5
    // A report section that names the event mentions its id but does not change it.
    append({
      type: 'report.section.add',
      section: { id: 'sec_1', title: 'See "ev_a"', body: '"ev_a"', template: '' },
    }); // 6
    append({
      type: 'batch',
      ops: [
        { type: 'event.set', id: 'ev_ab', patch: { user: 'y' } },
        { type: 'event.set', id: 'ev_a', patch: { priv: 'admin' } },
      ],
    }); // 7
    const rev = await app.inject({
      method: 'POST',
      url: `/api/cases/${id}/revert`,
      ...as(ann),
      payload: { seq: 5 },
    });
    expect(rev.statusCode).toBe(200); // 8

    const seqs = async (q: string): Promise<number[]> =>
      (await app.inject({ method: 'GET', url: `/api/cases/${id}/ops?${q}`, ...as(vic) }))
        .json()
        .ops.map((o: { seq: number }) => o.seq);
    expect(await seqs('entity=ev_a&before=100')).toEqual([2, 5, 7, 8]);
    // Paging: the newest two, then the rest; the oldest one from the front.
    expect(await seqs('entity=ev_a&before=100&limit=2')).toEqual([7, 8]);
    expect(await seqs('entity=ev_a&before=7&limit=2')).toEqual([2, 5]);
    expect(await seqs('entity=ev_a&limit=1')).toEqual([2]);
    expect(await seqs('entity=ev_ab&before=100')).toEqual([3, 7]);
    expect(await seqs('entity=nothing&before=100')).toEqual([]);
    const csv = await app.inject({
      method: 'GET',
      url: `/api/cases/${id}/ops?entity=ev_a&format=csv`,
      ...as(vic),
    });
    expect(csv.body.split('\r\n')).toHaveLength(5);
  });

  it('serves health and a 404 for unknown API paths', async () => {
    const h = await app.inject({ method: 'GET', url: '/api/health' });
    expect(h.json()).toMatchObject({ ok: true, argon2: true });
    expect((await app.inject({ method: 'GET', url: '/api/nothing' })).statusCode).toBe(404);
  });
});
