import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BASE, ensureUser, H, signIn } from './helpers';

const SCAN_XML = resolve(import.meta.dirname, '../../packages/core/fixtures/nmap/lab-small.xml');
const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000002000100' +
    '05fe02fea7a3a0e40000000049454e44ae426082',
  'hex',
);
const SAMPLE = Buffer.from('MZ pretend dropper for the archive test');
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

test.describe('case archive', () => {
  test.beforeAll(async ({ request }) => {
    await ensureUser(request, 'ann', 'ann-password-123');
  });

  test('an analyst exports a whole case from the cases page as a zip that checks out', async ({
    page,
  }) => {
    await signIn(page, 'ann', 'ann-password-123');
    await expect(page.getByTestId('nav-cases')).toBeVisible();
    const api = page.request;
    const name = `Archive ${Date.now()}`;
    const created = await api.post(`${BASE}/api/cases`, {
      headers: H,
      data: { name, number: 'IR-ARC' },
    });
    expect(created.ok()).toBeTruthy();
    const caseId = ((await created.json()) as { case: { id: string } }).case.id;
    const base = `${BASE}/api/cases/${caseId}`;

    const send = async (op: unknown): Promise<void> => {
      const r = await api.post(`${base}/ops`, { headers: H, data: { op } });
      expect(r.ok(), await r.text()).toBeTruthy();
    };
    await send({
      type: 'host.add',
      host: { id: 'h_arc', name: 'WKS-ARC-01', ip: '10.9.8.7', status: 'compromised' },
    });
    const op = await api.post(`${base}/ops`, {
      headers: H,
      data: {
        op: {
          type: 'event.add',
          event: {
            id: 'ev_arc',
            hostId: 'h_arc',
            ts: '2026-11-04T09:14:00Z',
            activity: 'Beacon to 203.0.113.7',
            indicator: '203.0.113.7',
            itype: 'ip',
            sev: 'high',
            conf: 'medium',
          },
        },
      },
    });
    expect(op.ok()).toBeTruthy();
    const upload = async (file: string, buffer: Buffer, mimeType: string, dangerous: boolean) => {
      const r = await api.post(`${base}/attachments`, {
        headers: H,
        multipart: {
          targetKind: 'event',
          targetId: 'ev_arc',
          dangerous: dangerous ? '1' : '0',
          file: { name: file, mimeType, buffer },
        },
      });
      expect(r.status(), await r.text()).toBeLessThan(300);
    };
    await upload('beacon.png', PNG, 'image/png', false);
    await send({
      type: 'case.set',
      patch: {
        summary: 'It started with [the beacon](midden:event/ev_arc) to 203.0.113.7.',
      },
    });
    await upload('dropper.exe', SAMPLE, 'application/octet-stream', true);
    const scan = await api.post(`${base}/scans`, {
      headers: H,
      multipart: {
        name: 'Lab sweep',
        file: {
          name: 'lab-small.xml',
          mimeType: 'application/xml',
          buffer: readFileSync(SCAN_XML),
        },
      },
    });
    expect(scan.status(), await scan.text()).toBeLessThan(300);

    await page.getByTestId('refresh-cases').click();
    const row = page.getByTestId('case-row').filter({ hasText: name });
    await row.getByTestId('case-export').click();
    const dialog = page.getByRole('dialog', { name: 'Export case archive' });
    await expect(dialog.getByTestId('archive-evidence')).toHaveText(/1 evidence file/);
    await dialog.getByTestId('archive-dangerous').getByRole('checkbox').check();
    await dialog.getByText('Cyberpunk', { exact: true }).click();
    await expect(dialog.getByTestId('archive-evidence')).toHaveText(/2 evidence files/);
    // Building the page must not load its images against the app's own address.
    const stray: string[] = [];
    page.on('request', (r) => {
      if (/^\/(evidence|scans)\//.test(new URL(r.url()).pathname)) stray.push(r.url());
    });
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      dialog.getByTestId('archive-go').click(),
    ]);
    expect(download.suggestedFilename()).toBe(`IR-ARC ${name}.zip`);
    await expect(dialog).toBeHidden();
    expect(stray).toEqual([]);

    const dir = mkdtempSync(join(tmpdir(), 'midden-archive-'));
    const zipPath = join(dir, 'archive.zip');
    await download.saveAs(zipPath);
    // A standard tool reads it and every CRC checks out.
    expect(execFileSync('unzip', ['-t', zipPath], { encoding: 'utf8' })).toContain(
      'No errors detected',
    );
    execFileSync('unzip', ['-q', zipPath, '-d', dir]);
    const root = join(dir, `IR-ARC ${name}`);
    const evidence = readdirSync(join(root, 'evidence')).sort();
    expect(evidence).toEqual(
      [`${sha(SAMPLE).slice(0, 12)}-dropper.exe.zip`, `${sha(PNG).slice(0, 12)}-beacon.png`].sort(),
    );
    expect(readdirSync(join(root, 'scans'))).toHaveLength(1);
    for (const f of [
      'case.json',
      'timeline.csv',
      'indicators.csv',
      'history.csv',
      'index.html',
      'README.txt',
    ])
      expect(readdirSync(root)).toContain(f);

    // Every checksum verifies, and every file but the list itself is listed.
    const sums = readFileSync(join(root, 'SHA256SUMS'), 'utf8').trim().split('\n');
    for (const line of sums) {
      const [hash, path] = line.split('  ') as [string, string];
      expect(sha(readFileSync(join(root, path))), path).toBe(hash);
    }
    expect(sums).toHaveLength(9);

    // The screenshot is the original bytes; the sample is still wrapped with the usual password.
    expect(readFileSync(join(root, 'evidence', `${sha(PNG).slice(0, 12)}-beacon.png`))).toEqual(
      PNG,
    );
    const inner = join(dir, 'inner');
    execFileSync('unzip', [
      '-q',
      '-P',
      'infected',
      join(
        root,
        'evidence',
        evidence.find((e) => e.endsWith('.zip'))!,
      ),
      '-d',
      inner,
    ]);
    expect(readFileSync(join(inner, 'dropper.exe'))).toEqual(SAMPLE);

    const json = JSON.parse(readFileSync(join(root, 'case.json'), 'utf8')) as {
      case: { name: string };
    };
    expect(json.case.name).toBe(name);
    const history = readFileSync(join(root, 'history.csv'), 'utf8');
    expect(history).toContain(',ann,');
    expect(history).toContain('Beacon to 203.0.113.7');
    expect(readFileSync(join(root, 'README.txt'), 'utf8')).toContain('password "infected"');
    expect(readFileSync(join(root, 'index.html'), 'utf8')).not.toMatch(/<script/i);

    // The page works from disk: links go back and forth, and the screenshot loads.
    const index = pathToFileURL(join(root, 'index.html')).href;
    await page.goto(index);
    await expect(page.locator('html')).toHaveAttribute('data-style', 'cyber');
    await expect(page.locator('h1')).toHaveText(name);
    await page
      .locator('[data-report-section="summary"]')
      .getByRole('link', { name: 'the beacon' })
      .click();
    await expect(page).toHaveURL(/#event-ev_arc$/);
    const card = page.locator('#event-ev_arc');
    await expect(card).toBeInViewport();
    await card.getByRole('link', { name: 'WKS-ARC-01' }).click();
    await expect(page).toHaveURL(/#host-h_arc$/);
    await expect(page.locator('#host-h_arc')).toContainText('Compromised');
    await page.goBack();
    await expect(page).toHaveURL(/#event-ev_arc$/);
    await card.getByRole('link', { name: 'beacon.png' }).click();
    const preview = page.locator('.a-preview img');
    await expect(preview).toBeVisible();
    expect(await preview.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
    await expect(page.locator('[id^="file-"]').filter({ hasText: 'dropper.exe' })).toContainText(
      'password infected',
    );
  });
});
