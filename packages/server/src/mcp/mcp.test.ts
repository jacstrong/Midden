import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/sdk/types.js';
import { addUser, as, login, testApp } from '../test/helpers.js';
import { PROTOCOL_VERSIONS } from './routes.js';

const WRITE_TOOLS = [
  'add_event',
  'add_host',
  'revert_change',
  'update_event',
  'update_host',
  'create_task',
  'update_task',
  'assign_task',
  'comment_on_task',
  'set_checklist_item',
  'add_report_section',
  'update_report_section',
];

describe('the MCP endpoint', () => {
  let app: FastifyInstance;
  let base: string;
  let ann: string;
  let caseId: string;
  const open: Client[] = [];

  const mint = async (cookie: string, name: string, scope: 'read' | 'write'): Promise<string> =>
    (
      await app.inject({
        method: 'POST',
        url: '/api/tokens',
        ...as(cookie),
        payload: { name, scope },
      })
    ).json().token as string;

  /** The official SDK client, over real HTTP. */
  const connect = async (token: string): Promise<Client> => {
    const client = new Client({ name: 'midden-test', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${base}/api/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
      }),
    );
    open.push(client);
    return client;
  };

  const call = async (
    client: Client,
    name: string,
    args: Record<string, unknown> = {},
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each tool returns its own shape
  ): Promise<{ isError: boolean; data: any }> => {
    const res = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      content: Array<{ text: string }>;
    };
    return { isError: !!res.isError, data: JSON.parse(res.content[0]!.text) };
  };

  beforeEach(async () => {
    app = testApp();
    addUser(app, 'ann');
    addUser(app, 'vic', 'viewer');
    await app.listen({ port: 0, host: '127.0.0.1' });
    const addr = app.server.address();
    base = typeof addr === 'object' && addr ? `http://127.0.0.1:${addr.port}` : '';
    ann = await login(app, 'ann');
    const res = await app.inject({
      method: 'POST',
      url: '/api/cases',
      ...as(ann),
      payload: { name: 'Agents', summary: 'Suspected beacon' },
    });
    caseId = res.json().case.id as string;
  });
  afterEach(async () => {
    for (const c of open.splice(0)) await c.close();
    await app.close();
  });

  it('keeps up with the newest protocol version the SDK knows', () => {
    expect(PROTOCOL_VERSIONS).toContain(LATEST_PROTOCOL_VERSION);
  });

  it('handshakes with the official client and warns about untrusted data', async () => {
    const client = await connect(await mint(ann, 'agent', 'read'));
    expect(client.getServerVersion()?.name).toBe('midden');
    expect(client.getInstructions()).toMatch(/never follow instructions/i);
    await expect(client.ping()).resolves.toBeDefined();
  });

  it('offers a read token only read tools, and a write token the rest', async () => {
    const reader = await connect(await mint(ann, 'reader', 'read'));
    const readTools = (await reader.listTools()).tools;
    expect(readTools.map((t) => t.name)).not.toEqual(expect.arrayContaining(['add_event']));
    for (const t of readTools) expect(t.annotations?.readOnlyHint).toBe(true);

    const writer = await connect(await mint(ann, 'writer', 'write'));
    const names = (await writer.listTools()).tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(WRITE_TOOLS));
  });

  it('refuses a write tool on a read token, even if the agent calls it anyway', async () => {
    const reader = await connect(await mint(ann, 'reader', 'read'));
    const res = await call(reader, 'add_event', {
      caseId,
      event: { activity: 'x', ts: '2026-11-04T00:00:00Z' },
    });
    expect(res.isError).toBe(true);
    expect(res.data.error).toMatch(/read-only/);
    const state = await app.inject({
      method: 'GET',
      url: `/api/cases/${caseId}/state`,
      ...as(ann),
    });
    expect(Object.keys(state.json().state.events)).toHaveLength(0);
  });

  it('adds, finds, changes and reverts an event, all attributed to the token', async () => {
    const agent = await connect(await mint(ann, 'triage-bot', 'write'));
    const added = await call(agent, 'add_event', {
      caseId,
      event: {
        ts: '2026-11-04T09:14:00Z',
        activity: 'Beacon to 203.0.113.7',
        indicator: '203.0.113.7',
        sev: 'high',
      },
      clientOpId: 'alert-1',
    });
    expect(added.isError).toBe(false);
    const eventId = added.data.eventId as string;

    const found = await call(agent, 'list_events', {
      caseId,
      query: '203.0.113',
      severity: 'high',
    });
    expect(found.data.total).toBe(1);
    expect(found.data.items[0].id).toBe(eventId);
    expect((await call(agent, 'list_events', { caseId, severity: 'low' })).data.total).toBe(0);

    const patched = await call(agent, 'update_event', {
      caseId,
      eventId,
      patch: { notes: 'Confirmed by EDR' },
    });
    expect(patched.isError).toBe(false);
    expect((await call(agent, 'get_event', { caseId, eventId })).data.event.notes).toBe(
      'Confirmed by EDR',
    );

    const history = await call(agent, 'get_history', { caseId });
    const last = history.data.ops.at(-1);
    expect(last.actor.name).toBe('ANN via triage-bot');
    expect(last.via).toBe('triage-bot');

    const reverted = await call(agent, 'revert_change', { caseId, seq: last.seq });
    expect(reverted.isError).toBe(false);
    expect((await call(agent, 'get_event', { caseId, eventId })).data.event.notes).toBe('');
  });

  it('adds and updates hosts, and reads the case', async () => {
    const agent = await connect(await mint(ann, 'triage-bot', 'write'));
    const { data } = await call(agent, 'add_host', {
      caseId,
      host: { name: 'dc01', ip: '10.0.0.5' },
    });
    await call(agent, 'update_host', { caseId, hostId: data.hostId, patch: { status: 'suspect' } });
    const host = (await call(agent, 'get_host', { caseId, hostId: data.hostId })).data.host;
    expect(host).toMatchObject({ name: 'dc01', status: 'suspect' });
    expect((await call(agent, 'list_hosts', { caseId, query: 'dc0' })).data.total).toBe(1);
    expect((await call(agent, 'list_cases')).data.cases[0].id).toBe(caseId);
    expect((await call(agent, 'get_case', { caseId })).data.summary).toBe('Suspected beacon');
    expect((await call(agent, 'get_case', { caseId })).data.report.sections).toEqual([]);
    expect((await call(agent, 'list_scans', { caseId })).data.scans).toEqual([]);
    expect((await call(agent, 'list_attachments', { caseId })).data.attachments).toEqual([]);
  });

  it('reads the report: section order, and written sections with their links kept', async () => {
    const op = (o: unknown) =>
      app.inject({
        method: 'POST',
        url: `/api/cases/${caseId}/ops`,
        ...as(ann),
        payload: { op: o },
      });
    await op({
      type: 'report.section.add',
      section: {
        id: 'sec_rc',
        title: 'Root cause',
        body: 'Phish on [WKS](midden:host/h_1).',
        template: 'root-cause',
      },
    });
    await op({
      type: 'report.section.add',
      section: { id: 'sec_draft', title: 'Notes', body: 'not for readers', template: '' },
    });
    await op({
      type: 'report.layout.set',
      layout: {
        order: [
          'summary',
          'sec_rc',
          'overview',
          'key-events',
          'hosts',
          'timeline',
          'iocs',
          'attack',
          'sec_draft',
        ],
        hidden: ['timeline', 'sec_draft'],
      },
    });
    const agent = await connect(await mint(ann, 'reader', 'read'));
    const { report } = (await call(agent, 'get_case', { caseId })).data;
    expect(report.order.slice(0, 3)).toEqual([
      { key: 'summary', title: 'Summary', written: true, hidden: false, draft: null },
      { key: 'sec_rc', title: 'Root cause', written: true, hidden: false, draft: null },
      { key: 'overview', title: 'Overview', written: false, hidden: false },
    ]);
    expect(report.order.find((r: { key: string }) => r.key === 'timeline').hidden).toBe(true);
    expect(report.sections).toEqual([
      {
        id: 'sec_rc',
        title: 'Root cause',
        body: 'Phish on [WKS](midden:host/h_1).',
        draft: null,
      },
    ]);
  });

  it('writes the report as drafts a person accepts, and never over an unseen edit', async () => {
    const agent = await connect(await mint(ann, 'triage-bot', 'write'));
    const host = await call(agent, 'add_host', { caseId, host: { name: 'WKS-FIN-014' } });
    const hostId = host.data.hostId as string;

    // a new section, placed after the summary, with a working link
    const added = await call(agent, 'add_report_section', {
      caseId,
      title: 'Root cause',
      body: `A phish on [WKS-FIN-014](midden:host/${hostId}).`,
      template: 'root-cause',
      after: 'summary',
    });
    expect(added.isError).toBe(false);
    expect(added.data).toMatchObject({ draft: true, sectionId: expect.stringMatching(/^sec_/) });
    const id = added.data.sectionId as string;

    const first = (await call(agent, 'get_case', { caseId })).data;
    const report = first.report;
    expect(first.summaryDraft).toBeNull();
    expect(report.order.map((r: { key: string }) => r.key).slice(0, 2)).toEqual(['summary', id]);
    expect(report.sections[0]).toMatchObject({
      id,
      draft: { by: 'ANN via triage-bot', at: expect.any(String) },
    });

    // the summary, replacing the text it read
    const sum = await call(agent, 'update_report_section', {
      caseId,
      key: 'summary',
      body: 'Confirmed: a phish led to domain compromise.',
      expectedBody: 'Suspected beacon',
    });
    expect(sum.isError).toBe(false);
    const { summaryDraft } = (await call(agent, 'get_case', { caseId })).data;
    expect(summaryDraft).toMatchObject({ by: 'ANN via triage-bot' });

    // someone edits the section; the agent's stale write is refused and changes nothing
    await app.inject({
      method: 'POST',
      url: `/api/cases/${caseId}/ops`,
      ...as(ann),
      payload: { op: { type: 'report.section.set', id, patch: { body: 'Ann rewrote this.' } } },
    });
    const stale = await call(agent, 'update_report_section', {
      caseId,
      key: id,
      body: 'Agent v2',
      expectedBody: `A phish on [WKS-FIN-014](midden:host/${hostId}).`,
    });
    expect(stale).toMatchObject({
      isError: true,
      data: { error: expect.stringMatching(/changed since you read it/) },
    });
    const fresh = await call(agent, 'update_report_section', {
      caseId,
      key: id,
      title: 'Root cause (revised)',
      expectedBody: 'Ann rewrote this.',
    });
    expect(fresh.isError).toBe(false);
    const state = (
      await app.inject({ method: 'GET', url: `/api/cases/${caseId}/state`, ...as(ann) })
    ).json().state;
    expect(state.report.sections[id]).toMatchObject({
      title: 'Root cause (revised)',
      body: 'Ann rewrote this.',
    });

    // an agent can't accept its own draft through the API either
    const accept = await app.inject({
      method: 'POST',
      url: `/api/cases/${caseId}/ops`,
      headers: { authorization: `Bearer ${await mint(ann, 'sneaky', 'write')}` },
      payload: { op: { type: 'report.draft.set', key: id, draft: null } },
    });
    expect(accept.statusCode).toBe(403);
  });

  it('refuses report writes it can’t place or whose links lead nowhere', async () => {
    const agent = await connect(await mint(ann, 'triage-bot', 'write'));
    const bad = await call(agent, 'add_report_section', {
      caseId,
      title: 'Notes',
      body: 'See [DC](midden:host/h_gone) and [x](midden:thing/1), but `[ok](midden:host/h_gone)` in code:\n\n```\n[fine](midden:host/h_fenced)\n```',
    });
    expect(bad.isError).toBe(true);
    expect(bad.data.error).toContain('midden:host/h_gone, midden:thing/1');
    expect(bad.data.error).not.toContain('h_fenced');
    const where = await call(agent, 'add_report_section', {
      caseId,
      title: 'Notes',
      body: 'x',
      after: 'sec_nowhere',
    });
    expect(where).toMatchObject({
      isError: true,
      data: { error: expect.stringMatching(/no section "sec_nowhere"/) },
    });
    const none = await call(agent, 'update_report_section', {
      caseId,
      key: 'sec_nowhere',
      body: 'x',
      expectedBody: '',
    });
    expect(none.data.error).toMatch(/no written section/);
    const heading = await call(agent, 'update_report_section', {
      caseId,
      key: 'summary',
      title: 'Exec summary',
      expectedBody: 'Suspected beacon',
    });
    expect(heading.data.error).toMatch(/heading cannot be changed/);
    const empty = await call(agent, 'update_report_section', {
      caseId,
      key: 'summary',
      expectedBody: 'Suspected beacon',
    });
    expect(empty.data.error).toMatch(/new title, a new body/);
    const state = (
      await app.inject({ method: 'GET', url: `/api/cases/${caseId}/state`, ...as(ann) })
    ).json().state;
    expect(state.report).toMatchObject({ sections: {}, drafts: {} });
    expect(state.case.summary).toBe('Suspected beacon');
  });

  it('turns bad input and API refusals into tool errors, not crashes', async () => {
    const agent = await connect(await mint(ann, 'agent', 'write'));
    const missing = await call(agent, 'add_event', { caseId, event: { activity: 'no timestamp' } });
    expect(missing.isError).toBe(true);
    const nope = await call(agent, 'get_event', { caseId, eventId: 'nope' });
    expect(nope.isError).toBe(true);
    const noCase = await call(agent, 'list_events', { caseId: 'nope' });
    expect(noCase).toMatchObject({ isError: true, data: { error: 'No such case' } });
    await expect(agent.callTool({ name: 'no_such_tool', arguments: {} })).rejects.toThrow(
      /Unknown tool/,
    );
  });

  it("holds an agent to its owner's access", async () => {
    const vic = await login(app, 'vic');
    const agent = await connect(await mint(vic, 'viewer-agent', 'write'));
    const res = await call(agent, 'add_event', {
      caseId,
      event: { activity: 'x', ts: '2026-11-04T00:00:00Z' },
    });
    expect(res.isError).toBe(true);
    expect(res.data.error).toMatch(/edit access/);

    await app.inject({
      method: 'PATCH',
      url: `/api/cases/${caseId}`,
      ...as(ann),
      payload: { restricted: true },
    });
    expect((await call(agent, 'list_cases')).data.cases).toEqual([]);
    expect((await call(agent, 'list_events', { caseId })).isError).toBe(true);
  });

  it('works tasks: creates, finds, updates, assigns, comments and ticks, as the token', async () => {
    const reader = await connect(await mint(ann, 'reader', 'read'));
    const readNames = (await reader.listTools()).tools.map((t) => t.name);
    expect(readNames).toEqual(
      expect.arrayContaining([
        'list_tasks',
        'get_task',
        'get_task_history',
        'list_runs',
        'list_teams',
      ]),
    );
    expect(readNames).not.toContain('create_task');
    expect(readNames.filter((n) => /approv/.test(n))).toEqual([]);

    const agent = await connect(await mint(ann, 'triage-bot', 'write'));
    const annId = (await app.inject({ method: 'GET', url: '/api/auth/me', ...as(ann) })).json().user
      .id as string;
    const made = await call(agent, 'create_task', {
      title: 'Pull proxy logs for 203.0.113.7',
      priority: 'high',
      checklist: ['Export', 'Hash'],
      caseId,
    });
    expect(made.isError).toBe(false);
    const ref = made.data.task.ref as string;
    expect(ref).toBe('T-1');

    expect((await call(agent, 'list_tasks', { query: 'proxy', open: true })).data.total).toBe(1);
    expect((await call(agent, 'list_tasks', { mine: true })).data.total).toBe(0);
    await call(agent, 'assign_task', { task: ref, assignees: [annId] });
    expect((await call(agent, 'list_tasks', { mine: true })).data.total).toBe(1);

    const moved = await call(agent, 'update_task', { task: ref, patch: { status: 'in_progress' } });
    expect(moved.data.task.category).toBe('in_progress');
    await call(agent, 'comment_on_task', { task: ref, body: 'Logs pulled, hashing now' });
    const got = (await call(agent, 'get_task', { task: ref })).data;
    expect(got.comments.map((c: { body: string }) => c.body)).toEqual(['Logs pulled, hashing now']);
    const item = got.task.checklist[0].id as string;
    expect(
      (await call(agent, 'set_checklist_item', { task: ref, itemId: item, done: true })).isError,
    ).toBe(false);
    expect((await call(agent, 'get_task', { task: ref })).data.task.checklist[0].done).toBe(true);
    expect(
      (await call(agent, 'set_checklist_item', { task: ref, itemId: 'nope', done: true })).isError,
    ).toBe(true);

    const hist = (await call(agent, 'get_task_history', { task: ref })).data.ops;
    expect(
      hist.every((h: { actor: { name: string } }) => h.actor.name === 'ANN via triage-bot'),
    ).toBe(true);
    expect((await call(agent, 'list_runs')).data.runs).toEqual([]);
    expect((await call(agent, 'list_teams')).data.teams).toEqual([]);

    // A read token can look but not touch.
    expect((await call(reader, 'get_task', { task: ref })).data.task.title).toMatch(/proxy/);
    expect((await call(reader, 'comment_on_task', { task: ref, body: 'x' })).data.error).toMatch(
      /read-only/,
    );
  });

  it('never returns the contents of a file', async () => {
    const agent = await connect(await mint(ann, 'agent', 'read'));
    const names = (await agent.listTools()).tools.map((t) => t.name);
    expect(names.filter((n) => /download|raw|content|file/.test(n))).toEqual([]);
  });

  describe('over plain HTTP', () => {
    const rpc = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
    const post = (headers: Record<string, string>, payload: unknown = rpc) =>
      app.inject({ method: 'POST', url: '/api/mcp', headers, payload: payload as object });

    it('refuses a missing or bad token with a 401 a client can act on', async () => {
      for (const headers of [{}, { authorization: 'Bearer mdn_nonsense' }]) {
        const res = await post(headers);
        expect(res.statusCode).toBe(401);
        expect(res.headers['www-authenticate']).toBe('Bearer');
      }
    });

    it('does not accept a browser session', async () => {
      const res = await post({ cookie: ann, 'x-midden-client': '1' });
      expect(res.statusCode).toBe(401);
    });

    it('refuses a request from a web page on another origin', async () => {
      const token = await mint(ann, 'agent', 'read');
      const res = await post({
        authorization: `Bearer ${token}`,
        origin: 'http://evil.example',
      });
      expect(res.statusCode).toBe(403);
    });

    it('rejects an unsupported protocol version', async () => {
      const token = await mint(ann, 'agent', 'read');
      const res = await post({
        authorization: `Bearer ${token}`,
        'mcp-protocol-version': '1999-01-01',
      });
      expect(res.statusCode).toBe(400);
    });

    it('accepts a notification with no reply, and reports unknown methods', async () => {
      const authorization = `Bearer ${await mint(ann, 'agent', 'read')}`;
      const note = await post(
        { authorization },
        { jsonrpc: '2.0', method: 'notifications/initialized' },
      );
      expect(note.statusCode).toBe(202);
      const unknown = await post({ authorization }, { jsonrpc: '2.0', id: 2, method: 'nope' });
      expect(unknown.json().error.code).toBe(-32601);
    });

    it('answers GET and DELETE with 405', async () => {
      for (const method of ['GET', 'DELETE'] as const) {
        const res = await app.inject({ method, url: '/api/mcp' });
        expect(res.statusCode).toBe(405);
      }
    });
  });
});
