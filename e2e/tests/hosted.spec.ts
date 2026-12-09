import { expect, test } from '@playwright/test';
import { ADMIN, BASE, ensureUser, H, signIn, userPage } from './helpers';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SCAN_XML = resolve(import.meta.dirname, '../../packages/core/fixtures/nmap/lab-small.xml');

test.describe('hosted collaboration', () => {
  test.beforeAll(async ({ request }) => {
    await ensureUser(request, 'ann', 'ann-password-123');
    await ensureUser(request, 'bob', 'bob-password-123');
    await ensureUser(request, 'vic', 'vic-password-123', 'viewer');
  });

  test('admin signs in, must change the seeded password, then manages users', async ({ page }) => {
    await signIn(page, ADMIN.username, ADMIN.password);
    // first login forces a password change; setting the same value keeps later tests valid
    const pw = page.getByTestId('password-form');
    await expect(pw.or(page.getByTestId('nav-users'))).toBeVisible();
    if (await pw.isVisible()) {
      await page.getByLabel('New password', { exact: true }).fill(ADMIN.password);
      await page.getByLabel('New password again').fill(ADMIN.password);
      await page.getByRole('button', { name: 'Save password' }).click();
    }
    await expect(page.getByTestId('nav-users')).toBeVisible();
    await page.getByTestId('nav-users').click();
    await expect(page.getByTestId('user-row')).toHaveCount(4);
    await page.locator('#nuName').fill('carl');
    await page.locator('#nuRole').selectOption('viewer');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByTestId('temp-password')).toContainText('carl');
    await expect(page.getByTestId('user-row')).toHaveCount(5);
  });

  test('an analyst creates an API token, uses it, and revokes it', async ({ page, request }) => {
    await signIn(page, 'ann', 'ann-password-123');
    await page.getByTestId('nav-tokens').click();
    await page.locator('#ntName').fill('e2e-agent');
    await page.locator('#ntScope').selectOption('write');
    await expect(page.getByTestId('write-warning')).toBeVisible();
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    const token = await page.getByTestId('fresh-token').locator('code').innerText();
    expect(token).toMatch(/^mdn_/);

    const headers = { authorization: `Bearer ${token}` };
    expect((await request.get('/api/cases', { headers })).status()).toBe(200);
    expect((await request.get('/api/users', { headers })).status()).toBe(403);

    const row = page.getByTestId('token-row').filter({ hasText: 'e2e-agent' });
    await row.getByRole('button', { name: 'Revoke' }).click();
    await expect(row).toHaveCount(0);
    expect((await request.get('/api/cases', { headers })).status()).toBe(401);
  });

  test('two analysts edit one case live, see each other, get conflict notices, and revert from history', async ({
    browser,
  }) => {
    const ann = await userPage(browser, 'ann', 'ann-password-123');
    const bob = await userPage(browser, 'bob', 'bob-password-123');

    // ann creates a case
    await ann.locator('#ncName').fill('Live Collab');
    await ann.locator('#ncNumber').fill('IR-E2E');
    await ann.getByRole('button', { name: 'Create' }).click();
    await expect(ann).toHaveURL(/#\/c\/case_[^/]+\/graph$/);
    const caseUrl = ann.url();
    await expect(ann.getByTestId('presence')).toContainText('A');

    // bob opens the same case from the list
    await bob.getByTestId('nav-cases').click();
    await bob.getByTestId('case-row').filter({ hasText: 'Live Collab' }).click();
    await expect(bob).toHaveURL(caseUrl);
    await expect(bob.locator('#caseName')).toHaveValue('Live Collab');
    await expect(ann.getByTestId('presence').locator('.avatar')).toHaveCount(2);

    // ann adds a host; bob sees it without reloading
    await ann.keyboard.press('h');
    await ann.getByRole('dialog').getByLabel('Hostname', { exact: true }).fill('DC-01');
    await ann.getByRole('dialog').getByLabel('IP address(es)').fill('10.0.0.5');
    await ann.getByTestId('host-save').click();
    await expect(bob.getByTestId('st-hosts')).toHaveText('1');

    // bob adds an event; ann sees it
    await bob.keyboard.press('n');
    const bd = bob.getByRole('dialog');
    await bd.getByLabel('Timestamp', { exact: true }).fill('2026-07-14 09:00:00');
    await bd.getByLabel('Activity', { exact: true }).fill('Suspicious logon');
    await bob.getByTestId('event-save').click();
    await expect(ann.getByTestId('st-events')).toHaveText('1');
    await expect(ann.getByTestId('graph-row')).toContainText('Suspicious logon');

    // same-field conflict: both open the host; bob saves status first, then ann saves status
    await ann.getByTestId('tab-hosts').click();
    await bob.getByTestId('tab-hosts').click();
    await ann.getByTestId('host-card').click();
    await bob.getByTestId('host-card').click();
    await bob.getByRole('dialog').getByLabel('Status').selectOption('compromised');
    await bob.getByTestId('host-save').click();
    // ann's open editor is told that bob changed the field
    await expect(ann.getByTestId('remote-changed')).toContainText('bob changed status');
    await ann.getByRole('dialog').getByLabel('Status').selectOption('contained');
    await ann.getByTestId('host-save').click();
    await expect(
      ann.getByTestId('toast').filter({ hasText: 'bob also changed status' }),
    ).toBeVisible();
    await expect(bob.getByTestId('host-card')).toContainText('Contained');

    // history shows the chain and reverts the last change
    await ann.getByTestId('tab-history').click();
    const rows = ann.getByTestId('history-row');
    await expect(rows.first()).toContainText('ann');
    await expect(rows.first()).toContainText('contained');
    await rows.first().getByTestId('revert').click();
    await ann.getByRole('alertdialog').getByRole('button', { name: 'Revert' }).click();
    await expect(rows.first()).toContainText('Reverted change');
    await expect(bob.getByTestId('host-card')).toContainText('Compromised');

    // a viewer can read but not edit
    const vic = await userPage(browser, 'vic', 'vic-password-123');
    await vic.goto(caseUrl);
    await expect(vic.getByTestId('banner-readonly')).toBeVisible();
    await expect(vic.getByTestId('btn-new-event')).toHaveCount(0);
    await vic.keyboard.press('n');
    await expect(vic.getByRole('dialog')).toHaveCount(0);
    await expect(vic.getByTestId('st-hosts')).toHaveText('1');

    await ann.context().close();
    await bob.context().close();
    await vic.context().close();
  });

  test('a scan uploaded by one analyst appears for the other, and promotion overlays the map', async ({
    browser,
  }) => {
    const ann = await userPage(browser, 'ann', 'ann-password-123');
    const bob = await userPage(browser, 'bob', 'bob-password-123');
    await ann.locator('#ncName').fill('Terrain Case');
    await ann.getByRole('button', { name: 'Create' }).click();
    await expect(ann).toHaveURL(/#\/c\//);
    const url = ann.url();
    await bob.goto(url);
    await expect(bob.locator('#caseName')).toHaveValue('Terrain Case');

    // ann uploads; the server parses it and broadcasts the result to both clients
    await ann.getByTestId('tab-scans').click();
    await ann.getByTestId('scan-file-input').setInputFiles(SCAN_XML);
    await expect(ann.getByTestId('terrain-row')).toHaveCount(6, { timeout: 20_000 });

    // bob sees the same scan without reloading
    await bob.getByTestId('tab-scans').click();
    await expect(bob.getByTestId('scan-tab')).toHaveCount(1);
    await expect(bob.getByTestId('terrain-row')).toHaveCount(6);
    await expect(bob.getByTestId('terrain-row').filter({ hasText: '10.20.1.5' })).toContainText(
      'Domain controller',
    );

    // server-side filtering
    await ann.locator('#tPort').fill('445');
    await expect(ann.getByTestId('terrain-row')).toHaveCount(2);
    await ann.locator('#tPort').fill('');
    await expect(ann.getByTestId('terrain-row')).toHaveCount(6);

    // promoting on one side creates the case host everywhere, linked by address
    await ann
      .getByTestId('terrain-row')
      .filter({ hasText: '10.20.1.5' })
      .getByTestId('promote-host')
      .click();
    await expect(bob.getByTestId('st-hosts')).toHaveText('1');
    await expect(bob.getByTestId('terrain-row').filter({ hasText: '10.20.1.5' })).toContainText(
      'dc-corp-01',
    );

    // bob marks it compromised; ann's map overlays the new status on the terrain
    await bob.getByTestId('tab-hosts').click();
    await bob.getByTestId('host-card').click();
    await bob.getByRole('dialog').getByLabel('Status').selectOption('compromised');
    await bob.getByTestId('host-save').click();
    await ann.getByTestId('tab-map').click();
    await expect(ann.getByTestId('map-hub')).toHaveCount(5);
    await ann.getByTestId('expand-all').click();
    await expect(ann.getByTestId('map-host')).toHaveCount(6);
    // the linked host is ringed in the compromised colour
    await expect(ann.locator('[data-testid="map-host"] circle[stroke="#ff1f3d"]')).toHaveCount(1);

    // the alive-host list is available for the next scan phase
    const [download] = await Promise.all([
      ann.waitForEvent('download'),
      ann
        .getByTestId('tab-scans')
        .click()
        .then(() => ann.getByTestId('download-targets').click()),
    ]);
    const dir = mkdtempSync(join(tmpdir(), 'midden-targets-'));
    const saved = join(dir, download.suggestedFilename());
    await download.saveAs(saved);
    expect(readFileSync(saved, 'utf8').trim().split('\n')).toHaveLength(6);

    await ann.context().close();
    await bob.context().close();
  });

  test('attaches evidence to an event, shares it, and serves it safely', async ({ browser }) => {
    const ann = await userPage(browser, 'ann', 'ann-password-123');
    const bob = await userPage(browser, 'bob', 'bob-password-123');
    await ann.locator('#ncName').fill('Evidence Case');
    await ann.getByRole('button', { name: 'Create' }).click();
    await expect(ann).toHaveURL(/#\/c\//);
    const url = ann.url();
    await bob.goto(url);

    // an event to hang the evidence on
    await ann.keyboard.press('n');
    const dlg = ann.getByRole('dialog');
    await dlg.getByLabel('Timestamp', { exact: true }).fill('2026-07-14 13:26:30');
    await dlg.getByLabel('Activity', { exact: true }).fill('LSASS memory dumped');
    await ann.getByTestId('event-save').click();
    await expect(ann.getByRole('dialog')).toBeHidden();
    await expect(bob.getByTestId('st-events')).toHaveText('1');

    // attach a PNG through the editor
    await ann.getByTestId('tab-timeline').click();
    // the row's own Edit button, rather than a double click that can land on it twice
    await ann.getByTestId('timeline-row').first().getByRole('button', { name: 'Edit' }).click();
    await expect(ann.getByRole('dialog')).toBeVisible();
    const png = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000002000100' +
        '05fe02fea7a3a0e40000000049454e44ae426082',
      'hex',
    );
    // uploading goes through its own dialog: pick the file, write a note, upload; it then
    // returns to the event editor rather than closing it
    const attach = async (
      page: typeof ann,
      file: { name: string; mimeType: string; buffer: Buffer },
      note = '',
      dangerous = false,
    ): Promise<void> => {
      await page.getByTestId('attach-file').click();
      await page.getByTestId('attach-input').setInputFiles(file);
      await expect(page.getByTestId('attach-chosen')).toContainText(file.name);
      if (note) await page.getByTestId('attach-note').fill(note);
      if (dangerous) {
        await page.getByTestId('attach-dangerous').check();
        await expect(page.getByTestId('danger-notice')).toContainText('infected');
      }
      await page.getByTestId('attach-submit').click();
      await expect(page.getByTestId('event-save')).toBeVisible();
    };
    await attach(
      ann,
      { name: 'lsass.png', mimeType: 'image/png', buffer: png },
      'Screenshot of the procdump alert',
    );
    await expect(ann.getByTestId('attachment')).toHaveCount(1);
    await expect(ann.getByTestId('attachment')).toContainText('lsass.png');

    // bob sees it on the same event without reloading
    await bob.getByTestId('tab-timeline').click();
    await bob.getByTestId('timeline-row').first().getByRole('button', { name: 'Edit' }).click();
    await expect(bob.getByRole('dialog')).toBeVisible();
    await expect(bob.getByTestId('attachment')).toHaveCount(1);

    // clicking an attachment opens its record: both hashes, the uploader, the note
    await bob.getByTestId('attachment').first().click();
    await expect(bob.getByTestId('hash-sha-256')).toHaveText(/^[0-9a-f]{64}$/);
    await expect(bob.getByTestId('hash-md5')).toHaveText(/^[0-9a-f]{32}$/);
    await expect(bob.getByRole('dialog')).toContainText(/uploaded by\s*ann/i);
    await expect(bob.getByTestId('attachment-note')).toHaveValue(
      'Screenshot of the procdump alert',
    );
    // bob edits the note; it is an op like any other, so ann sees it without reloading
    await bob
      .getByTestId('attachment-note')
      .fill('Screenshot of the procdump alert, from the EDR console');
    await bob.getByTestId('attachment-save-note').click();
    await expect(bob.getByTestId('attachment-save-note')).toBeHidden();
    await ann.getByTestId('attachment').first().click();
    await expect(ann.getByTestId('attachment-note')).toHaveValue(
      'Screenshot of the procdump alert, from the EDR console',
    );
    // closing the record returns to the editor, not to the graph
    await bob.getByRole('button', { name: 'Close' }).click();
    await expect(bob.getByTestId('event-save')).toBeVisible();
    await ann.getByRole('button', { name: 'Close' }).click();
    await expect(ann.getByTestId('event-save')).toBeVisible();

    // a file pretending to be an image is served as a download, not rendered
    await attach(ann, {
      name: 'notes.png',
      mimeType: 'image/png',
      buffer: Buffer.from('2026-07-14 13:02:41 4624 CORP\\j.reyes logon type 10\n'),
    });
    await expect(ann.getByTestId('attachment')).toHaveCount(2);
    await ann.getByTestId('attachment').nth(1).click();
    const href = await ann.getByTestId('attachment-download').getAttribute('href');
    const served = await ann.request.get(`${BASE}${href}`);
    expect(served.headers()['content-type']).toContain('text/plain');
    expect(served.headers()['content-disposition']).toContain('attachment;');
    expect(served.headers()['x-content-type-options']).toBe('nosniff');
    await ann.getByRole('button', { name: 'Close' }).click();

    // an executable is flagged on sight, shown with a warning to both analysts, and every
    // download of it is an encrypted zip rather than the sample itself
    await attach(ann, {
      name: 'dropper.exe',
      mimeType: 'application/octet-stream',
      buffer: Buffer.concat([Buffer.from('MZ\x90\x00', 'latin1'), Buffer.alloc(200, 0xcc)]),
    });
    await expect(ann.getByTestId('attachment')).toHaveCount(3);
    const exe = ann.getByTestId('attachment').nth(2);
    await expect(exe).toHaveAttribute('data-dangerous', '1');
    await expect(exe).toContainText('dangerous');
    await expect(bob.getByTestId('attachment').nth(2)).toHaveAttribute('data-dangerous', '1');
    await bob.getByTestId('attachment').nth(2).click();
    await expect(bob.getByTestId('danger-notice')).toContainText('infected');
    await expect(bob.getByTestId('attachment-download')).toContainText('dropper.exe.zip');
    const exeHref = await bob.getByTestId('attachment-download').getAttribute('href');
    const wrapped = await bob.request.get(`${BASE}${exeHref}`);
    expect(wrapped.headers()['content-type']).toContain('application/zip');
    expect(wrapped.headers()['content-disposition']).toContain('dropper.exe.zip');
    expect((await wrapped.body()).indexOf(Buffer.from('MZ\x90', 'latin1'))).toBe(-1);
    await bob.getByRole('button', { name: 'Close' }).click();

    // removing it from the record takes the file with it
    await ann.getByTestId('attachment').nth(2).click();
    await ann.getByTestId('attachment-remove').click();
    await ann.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
    await expect(ann.getByTestId('attachment')).toHaveCount(2);
    expect((await ann.request.get(`${BASE}${exeHref}`)).status()).toBe(404);

    await ann.context().close();
    await bob.context().close();
  });

  test('uploads an image into the report summary, which both analysts see and the .md names', async ({
    browser,
    browserName,
  }) => {
    const ann = await userPage(browser, 'ann', 'ann-password-123');
    const bob = await userPage(browser, 'bob', 'bob-password-123');
    await ann.locator('#ncName').fill('Report Images Case');
    await ann.getByRole('button', { name: 'Create' }).click();
    await expect(ann).toHaveURL(/#\/c\//);
    await bob.goto(ann.url());

    await ann.getByTestId('tab-report').click();
    await ann.getByRole('button', { name: 'Start writing' }).click();
    const summary = ann.getByTestId('report').locator('[data-section="summary"]');
    await summary.hover();
    await summary.getByRole('button', { name: 'Edit' }).click();
    const editor = ann.getByTestId('section-editor');
    const text = editor.getByLabel('Section text (Markdown)');
    await text.fill('The beacon, as the EDR saw it:');
    await editor.getByRole('button', { name: 'Insert an image' }).click();
    const png = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000002000100' +
        '05fe02fea7a3a0e40000000049454e44ae426082',
      'hex',
    );
    await ann
      .getByTestId('image-input')
      .setInputFiles({ name: 'beacon.png', mimeType: 'image/png', buffer: png });
    await expect(text).toHaveValue(
      /^The beacon, as the EDR saw it:\n\n!\[beacon\.png\]\(midden:attachment\/att_[\w-]+\)$/,
    );
    await editor.getByTestId('section-save').click();
    await expect(editor).toHaveCount(0);

    // the picture loads for ann and, live, for bob
    const img = summary.locator('img');
    await expect(img).toHaveAttribute('src', /\/api\/cases\/.+\/attachments\/att_/);
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1);
    await bob.getByTestId('tab-report').click();
    const bobImg = bob.getByTestId('report').locator('[data-section="summary"] img');
    await expect.poll(() => bobImg.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1);

    // clicking it opens the evidence record, attached to the summary
    await bobImg.click();
    await expect(bob.getByRole('dialog')).toContainText(/report section\s*Summary/);
    await expect(bob.getByTestId('hash-sha-256')).toHaveText(/^[0-9a-f]{64}$/);
    const sha = (await bob.getByTestId('hash-sha-256').textContent())!;
    await bob.keyboard.press('Escape');

    // the Markdown file can't carry the picture, so it names the file and its hash
    const [download] = await Promise.all([
      ann.waitForEvent('download'),
      ann.getByRole('button', { name: 'Download .md' }).click(),
    ]);
    const saved = join(mkdtempSync(join(tmpdir(), 'midden-e2e-')), download.suggestedFilename());
    await download.saveAs(saved);
    expect(readFileSync(saved, 'utf8')).toContain(
      `*[Image: beacon.png, sha256 ${sha.slice(0, 12)}…]*`,
    );

    // the PDF copy loads the picture from the server and carries it into the file
    const printed = ann.locator('#print-root [data-print-section="summary"] img');
    await expect(printed).toHaveAttribute('src', /\/api\/cases\/.+\/attachments\/att_/);
    await expect.poll(() => printed.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1);
    if (browserName === 'chromium') {
      await ann.emulateMedia({ media: 'print' });
      const pdf = (await ann.pdf({ preferCSSPageSize: true, printBackground: true })).toString(
        'latin1',
      );
      expect(pdf).toMatch(/\/Subtype\s*\/Image/);
    }
    await ann.context().close();
    await bob.context().close();
  });

  test('an agent drafts report text over MCP, marked until the analyst accepts it', async ({
    browser,
    browserName,
    request,
  }) => {
    const ann = await userPage(browser, 'ann', 'ann-password-123');
    await ann.locator('#ncName').fill('Agent Drafts Case');
    await ann.getByRole('button', { name: 'Create' }).click();
    await expect(ann).toHaveURL(/#\/c\//);
    const caseId = /#\/c\/([^/?]+)/.exec(ann.url())![1]!;
    const made = await ann.request.post('/api/tokens', {
      headers: H,
      data: { name: 'triage-bot', scope: 'write' },
    });
    const token = (await made.json()).token as string;
    await ann.getByTestId('tab-report').click();
    await ann.getByRole('button', { name: 'Start writing' }).click();
    await expect(ann.getByTestId('agent-drafts')).toHaveCount(0);

    // the agent writes a section through MCP, as plain JSON-RPC over HTTP
    const res = await request.post('/api/mcp', {
      headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' },
      data: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'add_report_section',
          arguments: {
            caseId,
            title: 'Root cause',
            body: 'A phishing email delivered a **macro**.',
            after: 'summary',
          },
        },
      },
    });
    const reply = await res.json();
    expect(reply.result.isError).toBeFalsy();
    const sectionId = JSON.parse(reply.result.content[0].text).sectionId as string;

    // it appears live for the analyst, marked as the agent's draft
    const sec = ann.getByTestId('report').locator(`[data-section="${sectionId}"]`);
    await expect(sec.getByTestId('agent-draft')).toContainText('Agent draft · triage-bot');
    await expect(ann.getByTestId('agent-drafts')).toHaveText('1 agent draft to review');

    // both downloads say it hasn't been reviewed
    const [download] = await Promise.all([
      ann.waitForEvent('download'),
      ann.getByRole('button', { name: 'Download .md' }).click(),
    ]);
    const saved = join(mkdtempSync(join(tmpdir(), 'midden-e2e-')), download.suggestedFilename());
    await download.saveAs(saved);
    expect(readFileSync(saved, 'utf8')).toContain(
      '## Root cause\n\n> **Agent draft** by triage-bot, not yet reviewed.',
    );
    await ann.getByTestId('pdf-open').click();
    await expect(ann.getByTestId('pdf-drafts')).toContainText('an agent draft');
    await ann.getByRole('button', { name: 'Cancel' }).click();
    if (browserName === 'chromium') {
      await ann.emulateMedia({ media: 'print' });
      await expect(
        ann.locator(
          `#print-root [data-print-section="${sectionId}"] [data-testid="print-draft-note"]`,
        ),
      ).toHaveText('Agent draft by triage-bot, not yet reviewed.');
      await ann.emulateMedia({ media: 'screen' });
    }

    // the analyst reviews and accepts it; History says who did
    await sec.getByRole('button', { name: 'Accept the agent draft of Root cause' }).click();
    await expect(sec.getByTestId('agent-draft')).toHaveCount(0);
    await expect(ann.getByTestId('agent-drafts')).toHaveCount(0);
    await expect(ann.locator('#print-root [data-testid="print-draft-note"]')).toHaveCount(0);
    await ann.getByTestId('tab-history').click();
    await expect(ann.getByText('Report: accepted the agent draft of "Root cause"')).toBeVisible();
    await expect(
      ann.getByText('Report: added section "Root cause", as an agent draft'),
    ).toBeVisible();
    await ann.context().close();
  });

  test('going offline blocks edits and reconnecting catches up on missed changes', async ({
    browser,
  }) => {
    const ann = await userPage(browser, 'ann', 'ann-password-123');
    const bob = await userPage(browser, 'bob', 'bob-password-123');
    await ann.locator('#ncName').fill('Reconnect Case');
    await ann.getByRole('button', { name: 'Create' }).click();
    await expect(ann).toHaveURL(/#\/c\//);
    const url = ann.url();
    await bob.goto(url);
    await expect(bob.locator('#caseName')).toHaveValue('Reconnect Case');

    // the light is green with a live connection, and says so on hover
    await expect(bob.getByTestId('status-light')).toHaveAttribute('data-tone', 'ok');
    await bob.getByTestId('status-light').hover();
    await expect(bob.getByRole('tooltip')).toContainText(/live connection/i);

    await bob.context().setOffline(true);
    await expect(bob.getByTestId('banner-offline')).toBeVisible({ timeout: 20_000 });
    await expect(bob.getByTestId('status-light')).toHaveAttribute('data-tone', 'bad');
    await bob.getByTestId('status-light').hover();
    await expect(bob.getByRole('tooltip')).toContainText(/cannot be reached|reaching the server/i);
    // ann keeps working
    await ann.keyboard.press('h');
    await ann.getByRole('dialog').getByLabel('Hostname', { exact: true }).fill('WHILE-OFFLINE');
    await ann.getByTestId('host-save').click();
    await expect(ann.getByTestId('st-hosts')).toHaveText('1');
    // bob cannot edit
    await bob.keyboard.press('h');
    await bob.getByRole('dialog').getByLabel('Hostname', { exact: true }).fill('BLOCKED');
    await bob.getByTestId('host-save').click();
    await expect(bob.getByTestId('toast').filter({ hasText: 'Offline' })).toBeVisible();
    await bob.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

    await bob.context().setOffline(false);
    await expect(bob.getByTestId('banner-offline')).toBeHidden({ timeout: 15000 });
    await expect(bob.getByTestId('status-light')).toHaveAttribute('data-tone', 'ok');
    await expect(bob.getByTestId('st-hosts')).toHaveText('1');
    await bob.getByTestId('tab-hosts').click();
    await expect(bob.getByTestId('host-card')).toContainText('WHILE-OFFLINE');

    await ann.context().close();
    await bob.context().close();
  });
});
