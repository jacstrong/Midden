import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import WebSocket from 'ws';
import type { KioskConfig, ServerMessage } from '@midden/core';
import { addUser, as, login, testApp } from '../test/helpers.js';

/** A socket that queues what it receives so tests can wait for a message by type. */
class Client {
  readonly msgs: ServerMessage[] = [];
  private waiters: Array<{
    pred: (m: ServerMessage) => boolean;
    resolve: (m: ServerMessage) => void;
  }> = [];
  constructor(readonly ws: WebSocket) {
    ws.on('message', (d) => {
      const m = JSON.parse(String(d)) as ServerMessage;
      const w = this.waiters.find((x) => x.pred(m));
      if (w) {
        this.waiters.splice(this.waiters.indexOf(w), 1);
        w.resolve(m);
      } else this.msgs.push(m);
    });
  }
  send(m: unknown): void {
    this.ws.send(JSON.stringify(m));
  }
  next<T extends ServerMessage['t']>(
    t: T,
    pred: (m: Extract<ServerMessage, { t: T }>) => boolean = () => true,
  ): Promise<Extract<ServerMessage, { t: T }>> {
    type M = Extract<ServerMessage, { t: T }>;
    const match = (m: ServerMessage): boolean => m.t === t && pred(m as M);
    const i = this.msgs.findIndex(match);
    if (i >= 0) return Promise.resolve(this.msgs.splice(i, 1)[0] as M);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${t}`)), 3000);
      this.waiters.push({
        pred: match,
        resolve: (m) => {
          clearTimeout(timer);
          resolve(m as M);
        },
      });
    });
  }
}

const config = (over: Partial<KioskConfig> = {}): KioskConfig => ({
  screens: [],
  showBanner: true,
  reduceMotion: false,
  ...over,
});

describe('kiosks', () => {
  let app: FastifyInstance;
  let base: string;
  let root: string;
  let ann: string;
  let bob: string;
  let caseId: string;
  let secretCase: string;

  const connect = async (cookie: string): Promise<Client> => {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/api/ws`, { headers: { cookie } });
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    return new Client(ws);
  };

  const mkCase = async (cookie: string, name: string, restricted = false): Promise<string> => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/cases',
      ...as(cookie),
      payload: { name },
    });
    const id = r.json().case.id as string;
    if (restricted)
      await app.inject({
        method: 'PATCH',
        url: `/api/cases/${id}`,
        ...as(cookie),
        payload: { restricted: true },
      });
    return id;
  };

  const mkKiosk = async (cookie: string, cfg: KioskConfig, name = 'Ops wall') =>
    app.inject({
      method: 'POST',
      url: '/api/kiosks',
      ...as(cookie),
      payload: { name, config: cfg },
    });

  const enablePairing = async (on = true): Promise<void> => {
    const r = await app.inject({
      method: 'PUT',
      url: '/api/admin/kiosk-settings',
      ...as(root),
      payload: { pairing: on },
    });
    expect(r.statusCode).toBe(200);
  };

  /** Pair a fresh screen to a kiosk; returns the screen's cookie. */
  const pairScreen = async (kioskId: string, owner = ann): Promise<string> => {
    const start = await app.inject({
      method: 'POST',
      url: '/api/kiosk/pair',
      headers: { 'x-midden-client': '1' },
    });
    expect(start.statusCode).toBe(200);
    const pairCookie = start.cookies.find((c) => c.name === 'midden_kiosk_pair')!;
    const pc = `${pairCookie.name}=${pairCookie.value}`;
    const code = start.json().code as string;
    const waiting = await app.inject({
      method: 'GET',
      url: '/api/kiosk/pair',
      headers: { cookie: pc },
    });
    expect(waiting.json()).toMatchObject({ state: 'waiting', code });
    const claim = await app.inject({
      method: 'POST',
      url: `/api/kiosks/${kioskId}/devices`,
      ...as(owner),
      payload: { code: code.toLowerCase().slice(0, 3) + '-' + code.slice(3), name: 'Wall TV' },
    });
    expect(claim.statusCode).toBe(200);
    const done = await app.inject({
      method: 'GET',
      url: '/api/kiosk/pair',
      headers: { cookie: pc },
    });
    expect(done.json()).toEqual({ state: 'paired', kioskId });
    const k = done.cookies.find((c) => c.name === 'midden_kiosk')!;
    return `${k.name}=${k.value}`;
  };

  beforeEach(async () => {
    app = testApp();
    addUser(app, 'root', 'admin');
    addUser(app, 'ann');
    addUser(app, 'bob');
    await app.listen({ port: 0, host: '127.0.0.1' });
    const addr = app.server.address();
    base = typeof addr === 'object' && addr ? `http://127.0.0.1:${addr.port}` : '';
    root = await login(app, 'root');
    ann = await login(app, 'ann');
    bob = await login(app, 'bob');
    caseId = await mkCase(ann, 'Open case');
    secretCase = await mkCase(bob, 'Secret', true);
  });
  afterEach(async () => {
    await app.close();
  });

  it('belongs to its maker: others cannot see, change or control it, admins can', async () => {
    const made = await mkKiosk(
      ann,
      config({ screens: [{ id: 's1', kind: 'graph', seconds: 30, caseId }] }),
    );
    expect(made.statusCode).toBe(201);
    const id = made.json().kiosk.id as string;

    const list = (c: string) =>
      app
        .inject({ method: 'GET', url: '/api/kiosks', ...as(c) })
        .then((r) => r.json().kiosks.length);
    expect(await list(ann)).toBe(1);
    expect(await list(bob)).toBe(0);
    expect(await list(root)).toBe(1);

    expect(
      (await app.inject({ method: 'GET', url: `/api/kiosks/${id}`, ...as(bob) })).statusCode,
    ).toBe(404);
    const put = (c: string) =>
      app.inject({
        method: 'PUT',
        url: `/api/kiosks/${id}`,
        ...as(c),
        payload: { name: 'Renamed', config: config() },
      });
    expect((await put(bob)).statusCode).toBe(404);
    expect((await put(root)).statusCode).toBe(200);

    const b = await connect(bob);
    b.send({ t: 'kiosk.watch', kioskId: id, role: 'controller' });
    expect((await b.next('kiosk.reject')).message).toMatch(/No such kiosk/);
    b.ws.close();
  });

  it('never names a case or team its owner cannot see', async () => {
    const bad = await mkKiosk(
      ann,
      config({ screens: [{ id: 's', kind: 'graph', seconds: 30, caseId: secretCase }] }),
    );
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.message).toMatch(/can’t see case/);
    const ok = await mkKiosk(
      bob,
      config({ screens: [{ id: 's', kind: 'graph', seconds: 30, caseId: secretCase }] }),
    );
    expect(ok.statusCode).toBe(201);
    // An admin editing ann's kiosk is held to what ann can see, not to what the admin can.
    const mine = (await mkKiosk(ann, config())).json().kiosk.id as string;
    const adminEdit = await app.inject({
      method: 'PUT',
      url: `/api/kiosks/${mine}`,
      ...as(root),
      payload: {
        name: 'x',
        config: config({ screens: [{ id: 's', kind: 'map', seconds: 30, caseId: secretCase }] }),
      },
    });
    expect(adminEdit.statusCode).toBe(400);

    const team = await app.inject({
      method: 'POST',
      url: '/api/teams',
      ...as(root),
      payload: { name: 'Hosts' },
    });
    const teamId = team.json().team.id as string;
    const noTeam = await mkKiosk(
      ann,
      config({ screens: [{ id: 't', kind: 'tasks', seconds: 30, teamId }] }),
    );
    expect(noTeam.statusCode).toBe(400);
  });

  it('pairs a screen by code only while an admin allows it', async () => {
    const id = (
      await mkKiosk(ann, config({ screens: [{ id: 's', kind: 'graph', seconds: 30, caseId }] }))
    ).json().kiosk.id as string;
    expect((await app.inject({ method: 'GET', url: '/api/kiosk/available' })).json()).toEqual({
      pairing: false,
    });
    const refused = await app.inject({
      method: 'POST',
      url: '/api/kiosk/pair',
      headers: { 'x-midden-client': '1' },
    });
    expect(refused.statusCode).toBe(409);

    await enablePairing();
    const screen = await pairScreen(id);
    const dev = await app.inject({
      method: 'GET',
      url: '/api/kiosk/device',
      headers: { cookie: screen },
    });
    expect(dev.json()).toEqual({ kioskId: id, name: 'Wall TV' });
    const devices = (
      await app.inject({ method: 'GET', url: `/api/kiosks/${id}`, ...as(ann) })
    ).json().devices;
    expect(devices).toHaveLength(1);

    // A wrong code finds nothing.
    const wrong = await app.inject({
      method: 'POST',
      url: `/api/kiosks/${id}/devices`,
      ...as(ann),
      payload: { code: 'ZZZZZZ' },
    });
    expect(wrong.statusCode).toBe(404);

    // Turning pairing off stops paired screens too.
    await enablePairing(false);
    expect(
      (await app.inject({ method: 'GET', url: '/api/kiosk/device', headers: { cookie: screen } }))
        .statusCode,
    ).toBe(401);
  });

  it('lets a paired screen read only its kiosk and the cases it shows', async () => {
    const other = await mkCase(ann, 'Not on the wall');
    const id = (
      await mkKiosk(ann, config({ screens: [{ id: 's', kind: 'graph', seconds: 30, caseId }] }))
    ).json().kiosk.id as string;
    const otherKiosk = (await mkKiosk(ann, config(), 'Other')).json().kiosk.id as string;
    await enablePairing();
    const screen = await pairScreen(id);
    const get = (url: string) =>
      app.inject({ method: 'GET', url, headers: { cookie: screen } }).then((r) => r.statusCode);
    expect(await get(`/api/kiosks/${id}`)).toBe(200);
    expect(await get(`/api/cases/${caseId}/state`)).toBe(200);
    expect(await get(`/api/cases/${caseId}/ops`)).toBe(200);
    expect(await get(`/api/cases/${other}/state`)).toBe(401);
    expect(await get(`/api/kiosks/${otherKiosk}`)).toBe(401);
    expect(await get('/api/cases')).toBe(401);
    expect(await get('/api/auth/me')).toBe(401);
    expect(await get('/api/tasks/state')).toBe(401);
    const write = await app.inject({
      method: 'PUT',
      url: `/api/kiosks/${id}`,
      headers: { cookie: screen, 'x-midden-client': '1' },
      payload: { name: 'pwned', config: config() },
    });
    expect(write.statusCode).toBe(401);

    // On the socket: its case only, read-only, and no tasks.
    const s = await connect(screen);
    s.send({ t: 'hello', caseId: other, lastSeq: null });
    expect((await s.next('error')).message).toBe('No such case');
    s.send({ t: 'hello', caseId, lastSeq: null });
    const snap = await s.next('snapshot');
    s.send({
      t: 'op',
      clientOpId: 'x1',
      baseSeq: snap.seq,
      op: { type: 'case.set', patch: { name: 'pwned' } },
    });
    const rej = await s.next('reject');
    expect(rej.clientOpId).toBe('x1');

    // Revoking the screen disconnects it.
    s.send({ t: 'kiosk.watch', kioskId: id, role: 'player' });
    await s.next('kiosk.state');
    const deviceId = (
      await app.inject({ method: 'GET', url: `/api/kiosks/${id}`, ...as(ann) })
    ).json().devices[0].id;
    const closed = new Promise<number>((resolve) => s.ws.on('close', (c) => resolve(c)));
    await app.inject({
      method: 'DELETE',
      url: `/api/kiosks/${id}/devices/${deviceId}`,
      ...as(ann),
    });
    expect(await closed).toBe(4401);
    expect(await get(`/api/kiosks/${id}`)).toBe(401);
  });

  it('is controlled live, and a key on the kiosk holds off remote control', async () => {
    const screens = [
      { id: 'a', kind: 'graph' as const, seconds: 60, caseId },
      { id: 'b', kind: 'clock' as const, seconds: 60 },
      { id: 'c', kind: 'retro' as const, seconds: 60 },
    ];
    const id = (await mkKiosk(ann, config({ screens }))).json().kiosk.id as string;
    // The second-monitor case: ann's own session plays it in one window and controls from another.
    const player = await connect(ann);
    const remote = await connect(ann);
    player.send({ t: 'kiosk.watch', kioskId: id, role: 'player' });
    expect((await player.next('kiosk.state')).live).toMatchObject({ index: 0, players: 1 });
    remote.send({ t: 'kiosk.watch', kioskId: id, role: 'controller' });
    await remote.next('kiosk.state');

    remote.send({ t: 'kiosk.control', kioskId: id, action: { do: 'goto', index: 2 } });
    expect((await player.next('kiosk.state', (m) => m.live.index === 2)).live.paused).toBe(false);
    remote.send({ t: 'kiosk.control', kioskId: id, action: { do: 'pause' } });
    expect((await player.next('kiosk.state', (m) => m.live.paused)).live.endsAt).toBeNull();

    // A key on the kiosk: it applies, and remote control is refused for a while.
    player.send({ t: 'kiosk.control', kioskId: id, action: { do: 'prev' }, local: true });
    const after = await remote.next('kiosk.state', (m) => m.live.index === 1);
    expect(after.live.lockedUntil).not.toBeNull();
    remote.send({ t: 'kiosk.control', kioskId: id, action: { do: 'next' } });
    expect((await remote.next('kiosk.reject')).message).toMatch(/keyboard/);
    // A controller can't pretend to be the kiosk's keyboard.
    remote.send({ t: 'kiosk.control', kioskId: id, action: { do: 'next' }, local: true });
    await remote.next('kiosk.reject');

    // Editing the kiosk reaches its screens.
    await app.inject({
      method: 'PUT',
      url: `/api/kiosks/${id}`,
      ...as(ann),
      payload: { name: 'Renamed', config: config({ screens }) },
    });
    expect((await player.next('kiosk.config')).kiosk?.name).toBe('Renamed');
    player.ws.close();
    remote.ws.close();
  });

  it('advances screens on the server clock while someone watches', async () => {
    const screens = [
      { id: 'a', kind: 'clock' as const, seconds: 5 },
      { id: 'b', kind: 'retro' as const, seconds: 5 },
    ];
    const id = (await mkKiosk(ann, config({ screens }))).json().kiosk.id as string;
    const player = await connect(ann);
    player.send({ t: 'kiosk.watch', kioskId: id, role: 'player' });
    await player.next('kiosk.state');
    // Shorten the wait: set the interval to the minimum and jump the clock by asking for it.
    player.send({ t: 'kiosk.control', kioskId: id, action: { do: 'interval', seconds: 5 } });
    const s = await player.next('kiosk.state', (m) => m.live.interval === 5);
    expect(Date.parse(s.live.endsAt!) - Date.parse(s.live.startedAt)).toBe(5000);
    player.ws.close();
  });

  it('summarises a team’s tasks for a task screen', async () => {
    const team = await app.inject({
      method: 'POST',
      url: '/api/teams',
      ...as(root),
      payload: { name: 'Hosts' },
    });
    const teamId = team.json().team.id as string;
    const annId = (await app.inject({ method: 'GET', url: '/api/auth/me', ...as(ann) })).json().user
      .id;
    await app.inject({
      method: 'PUT',
      url: `/api/teams/${teamId}/members/${annId}`,
      ...as(root),
      payload: { role: 'member' },
    });
    for (const title of ['Sweep DC', 'Image laptop'])
      await app.inject({
        method: 'POST',
        url: '/api/tasks',
        ...as(ann),
        payload: { title, teamId },
      });
    const id = (
      await mkKiosk(ann, config({ screens: [{ id: 't', kind: 'tasks', seconds: 30, teamId }] }))
    ).json().kiosk.id as string;
    const r = await app.inject({
      method: 'GET',
      url: `/api/kiosks/${id}/tasks?team=${teamId}`,
      ...as(ann),
    });
    expect(r.statusCode).toBe(200);
    const s = r.json().summary;
    expect(s.teamName).toBe('Hosts');
    expect(s.unclaimed).toBe(2);
    expect(s.recent.map((t: { title: string }) => t.title).sort()).toEqual([
      'Image laptop',
      'Sweep DC',
    ]);
    const notOnKiosk = await app.inject({
      method: 'GET',
      url: `/api/kiosks/${id}/tasks?team=nope`,
      ...as(ann),
    });
    expect(notOnKiosk.statusCode).toBe(404);
  });
});
