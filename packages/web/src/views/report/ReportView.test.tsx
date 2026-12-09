import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import {
  addSectionOp,
  apply,
  demoCaseState as fullDemo,
  emptyState,
  moveSectionOp,
  resolveLayout,
  setSectionHiddenOp,
  type AttachmentMeta,
  type CaseState,
  type Op,
} from '@midden/core';
import { ReportView } from './ReportView';
import { useCaseStore } from '../../store/useCaseStore';
import { useUiStore } from '../../store/useUiStore';

const FULL = { read: true, edit: true, manage: true, role: 'local' } as const;

/** The example case without its written sections, so tests start from the default layout. */
const demoCaseState = (): CaseState => ({
  ...fullDemo(),
  report: { sections: {}, layout: null, drafts: {} },
});

beforeEach(() => {
  sessionStorage.clear();
  useUiStore.getState().closeModal();
});

async function show(
  state: CaseState,
  access: typeof FULL | { edit: false } = FULL,
): Promise<HTMLElement> {
  await useCaseStore.getState().replace(state);
  useCaseStore.setState({ access: { ...FULL, ...access } as never });
  render(<ReportView />);
  return screen.getByTestId('report');
}

const sectionIds = (report: HTMLElement): string[] =>
  [...report.querySelectorAll('[data-section]')].map((el) => el.getAttribute('data-section')!);

describe('ReportView', () => {
  it('shows the example case with its written sections and working links', async () => {
    const report = await show(fullDemo());
    const ids = sectionIds(report);
    expect(ids.slice(0, 2)).toEqual(['summary', 'sec_demo_root_cause']);
    expect(ids.at(-1)).toBe('sec_demo_recommendations');
    const rc = section(report, 'sec_demo_root_cause');
    expect(within(rc).getByRole('button', { name: 'WKS-FIN-014' })).toBeTruthy();
    expect(section(report, 'sec_demo_recommendations').querySelector('table')).toBeTruthy();
  });

  it('renders the default sections in order, with ATT&CK coverage on screen', async () => {
    const report = await show(demoCaseState());
    expect(sectionIds(report)).toEqual([
      'summary',
      'overview',
      'key-events',
      'hosts',
      'timeline',
      'iocs',
      'attack',
    ]);
    const attack = report.querySelector('[data-section="attack"]')!;
    expect(attack.textContent).toContain('Credential Access');
    expect(attack.textContent).toContain('T1003.006 DCSync');
  });

  it('follows the stored layout, skips hidden sections and shows written ones', async () => {
    let s = demoCaseState();
    s = apply(
      s,
      addSectionOp(s, { id: 'sec_rc', title: 'Root cause', body: 'Phishing.', template: '' }, 0),
    );
    s = apply(s, addSectionOp(s, { id: 'sec_blank', title: '', body: '', template: '' }));
    s = apply(s, moveSectionOp(s, 'timeline', 1));
    s = apply(s, setSectionHiddenOp(s, 'iocs', true));
    const report = await show(s);
    expect(sectionIds(report)).toEqual([
      'sec_rc',
      'timeline',
      'summary',
      'overview',
      'key-events',
      'hosts',
      'attack',
      'sec_blank',
    ]);
    expect(screen.getByRole('heading', { name: 'Root cause' })).toBeTruthy();
    const blank = report.querySelector('[data-section="sec_blank"]')!;
    expect(blank.className).toContain('report-empty');
    expect(blank.textContent).toContain('Untitled section');
  });

  it('marks an empty summary so print leaves it out', async () => {
    const s = demoCaseState();
    s.case.summary = '';
    const report = await show(s);
    expect(report.querySelector('[data-section="summary"]')!.className).toContain('report-empty');
  });

  it('shows the empty state for a case with nothing recorded', async () => {
    await useCaseStore.getState().replace(emptyState());
    render(<ReportView />);
    expect(screen.getByText('Nothing to report yet')).toBeTruthy();
  });
});

/** Record every op while still applying it through the real local store. */
function recordOps(): Op[] {
  const sent: Op[] = [];
  const real = useCaseStore.getState().adapter;
  useCaseStore.setState({
    dispatch: async (op, opts) => {
      sent.push(op);
      return real.dispatch(op, opts);
    },
  });
  return sent;
}

const live = () => useCaseStore.getState().state;
const section = (report: HTMLElement, key: string): HTMLElement =>
  report.querySelector<HTMLElement>(`[data-section="${key}"]`)!;
const tools = (report: HTMLElement, key: string) => within(section(report, key));
const order = () =>
  resolveLayout(live())
    .filter((r) => !r.hidden)
    .map((r) => r.key);

describe('ReportView editing', () => {
  it('edits the summary in place and saves it to the case', async () => {
    const sent = recordOps();
    const report = await show(demoCaseState());
    fireEvent.click(section(report, 'summary').querySelector('.report-section-body')!);
    const editor = screen.getByTestId('section-editor');
    expect(within(editor).queryByLabelText('Section title')).toBeNull();
    const text = within(editor).getByLabelText('Section text (Markdown)');
    expect((text as HTMLTextAreaElement).value).toContain('Commodity loader');
    fireEvent.change(text, { target: { value: 'Contained. **No encryption.**' } });
    fireEvent.click(screen.getByTestId('section-save'));
    await vi.waitFor(() => expect(screen.queryByTestId('section-editor')).toBeNull());
    expect(sent).toEqual([
      { type: 'case.set', patch: { summary: 'Contained. **No encryption.**' } },
    ]);
    expect(section(report, 'summary').querySelector('strong')?.textContent).toBe('No encryption.');
  });

  it('adds a section from a template at the end and opens it for writing', async () => {
    const report = await show(demoCaseState());
    fireEvent.click(screen.getByTestId('report-add-section'));
    fireEvent.click(screen.getByRole('button', { name: 'Root cause' }));
    const editor = await screen.findByTestId('section-editor');
    expect((within(editor).getByLabelText('Section title') as HTMLInputElement).value).toBe(
      'Root cause',
    );
    const text = within(editor).getByLabelText('Section text (Markdown)');
    expect(text.getAttribute('placeholder')).toContain('How the actor got in');
    fireEvent.change(text, { target: { value: 'Macro-enabled phish.' } });
    fireEvent.keyDown(text, { key: 'Enter', ctrlKey: true });
    await vi.waitFor(() => expect(screen.queryByTestId('section-editor')).toBeNull());
    const [sec] = Object.values(live().report.sections);
    expect(sec).toMatchObject({
      title: 'Root cause',
      body: 'Macro-enabled phish.',
      template: 'root-cause',
    });
    expect(order().at(-1)).toBe(sec!.id);
    expect(section(report, sec!.id).textContent).toContain('Macro-enabled phish.');
  });

  it('adds a blank section directly below another', async () => {
    const report = await show(demoCaseState());
    fireEvent.click(tools(report, 'overview').getByRole('button', { name: 'Add a section below' }));
    fireEvent.click(screen.getByRole('button', { name: 'Blank section' }));
    await screen.findByTestId('section-editor');
    const id = Object.keys(live().report.sections)[0]!;
    expect(order().slice(0, 3)).toEqual(['summary', 'overview', id]);
  });

  it('saves only the fields that changed', async () => {
    let s = demoCaseState();
    s = apply(s, addSectionOp(s, { id: 'sec_1', title: 'Scope', body: 'old', template: '' }));
    const sent = recordOps();
    const report = await show(s);
    fireEvent.click(tools(report, 'sec_1').getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Section text (Markdown)'), {
      target: { value: 'new' },
    });
    fireEvent.click(screen.getByTestId('section-save'));
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({ type: 'report.section.set', id: 'sec_1', patch: { body: 'new' } });
  });

  it('cancels with Escape, asking first only when there are changes', async () => {
    const report = await show(demoCaseState());
    fireEvent.click(tools(report, 'summary').getByRole('button', { name: 'Edit' }));
    const text = screen.getByLabelText('Section text (Markdown)');
    fireEvent.keyDown(text, { key: 'Escape' });
    expect(screen.queryByTestId('section-editor')).toBeNull();

    fireEvent.click(tools(report, 'summary').getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Section text (Markdown)'), { target: { value: 'x' } });
    fireEvent.keyDown(screen.getByLabelText('Section text (Markdown)'), { key: 'Escape' });
    const modal = useUiStore.getState().modal;
    expect(modal.kind).toBe('confirm');
    expect(screen.getByTestId('section-editor')).toBeTruthy();
    act(() => {
      if (modal.kind === 'confirm') modal.onOk();
    });
    expect(screen.queryByTestId('section-editor')).toBeNull();
    expect(live().case.summary).toContain('Commodity loader');
  });

  it('keeps an unsaved draft across a reload and offers to discard it', async () => {
    await useCaseStore.getState().replace(demoCaseState());
    useCaseStore.setState({ access: FULL as never });
    const first = render(<ReportView />);
    const report1 = first.getByTestId('report');
    fireEvent.click(tools(report1, 'summary').getByRole('button', { name: 'Edit' }));
    fireEvent.change(first.getByLabelText('Section text (Markdown)'), {
      target: { value: 'half-written' },
    });
    // a reload: the component goes away without saving, and a fresh one mounts
    first.unmount();
    const again = render(<ReportView />);
    const report2 = again.getByTestId('report');
    expect(within(section(report2, 'summary')).getByText('unsaved draft')).toBeTruthy();
    fireEvent.click(tools(report2, 'summary').getByRole('button', { name: 'Edit' }));
    expect(again.getByText(/Restored your unsaved draft/)).toBeTruthy();
    const text = again.getByLabelText('Section text (Markdown)') as HTMLTextAreaElement;
    expect(text.value).toBe('half-written');
    fireEvent.click(again.getByRole('button', { name: 'Discard draft' }));
    expect(
      (again.getByLabelText('Section text (Markdown)') as HTMLTextAreaElement).value,
    ).toContain('Commodity loader');
  });

  it('moves, hides and shows sections', async () => {
    const report = await show(demoCaseState());
    fireEvent.click(tools(report, 'timeline').getByRole('button', { name: 'Move up' }));
    await vi.waitFor(() => expect(order().indexOf('timeline')).toBe(3));
    expect(tools(report, 'summary').getByRole('button', { name: 'Move up' })).toBeDisabled();
    fireEvent.click(tools(report, 'iocs').getByRole('button', { name: 'Hide' }));
    await vi.waitFor(() => expect(section(report, 'iocs')).toBeNull());
    const strip = screen.getByTestId('report-hidden');
    fireEvent.click(within(strip).getByRole('button', { name: /Indicators of compromise/ }));
    await vi.waitFor(() => expect(section(report, 'iocs')).not.toBeNull());
    expect(screen.queryByTestId('report-hidden')).toBeNull();
  });

  it('reorders by dragging a section onto another', async () => {
    const report = await show(demoCaseState());
    const data = new Map<string, string>();
    const dataTransfer = {
      setData: (t: string, v: string) => void data.set(t, v),
      getData: (t: string) => data.get(t) ?? '',
      get types() {
        return [...data.keys()];
      },
      setDragImage: () => undefined,
      effectAllowed: 'all',
      dropEffect: 'none',
    };
    fireEvent.dragStart(tools(report, 'attack').getByTestId('section-drag'), {
      dataTransfer,
    });
    const target = section(report, 'overview');
    target.getBoundingClientRect = () => ({ top: 100, height: 100 }) as DOMRect;
    // jsdom has no DragEvent, so clientY has to be put on the event by hand
    const at = (ev: Event): Event => Object.defineProperty(ev, 'clientY', { value: 110 });
    fireEvent(target, at(createEvent.dragOver(target, { dataTransfer })));
    expect(target.className).toContain('drop-before');
    fireEvent(target, at(createEvent.drop(target, { dataTransfer })));
    await vi.waitFor(() => expect(order().slice(0, 3)).toEqual(['summary', 'attack', 'overview']));
  });

  it('deletes a written section after confirming', async () => {
    let s = demoCaseState();
    s = apply(s, addSectionOp(s, { id: 'sec_1', title: 'Scope', body: 'x', template: '' }));
    const report = await show(s);
    fireEvent.click(tools(report, 'sec_1').getByRole('button', { name: 'Delete' }));
    const modal = useUiStore.getState().modal;
    expect(modal.kind === 'confirm' && modal.message).toContain('Scope');
    expect(tools(report, 'summary').queryByRole('button', { name: 'Delete' })).toBeNull();
    act(() => {
      if (modal.kind === 'confirm') modal.onOk();
    });
    await vi.waitFor(() => expect(live().report.sections.sec_1).toBeUndefined());
  });

  it('gives viewers the report without any editing controls', async () => {
    let s = demoCaseState();
    s = apply(s, setSectionHiddenOp(s, 'iocs', true));
    const report = await show(s, { edit: false });
    expect(report.querySelector('.report-tools')).toBeNull();
    expect(screen.queryByTestId('report-add-section')).toBeNull();
    expect(screen.queryByTestId('report-hidden')).toBeNull();
    fireEvent.click(section(report, 'summary').querySelector('.report-section-body')!);
    expect(screen.queryByTestId('section-editor')).toBeNull();
  });

  it('lets an empty case start writing straight away', async () => {
    await useCaseStore.getState().replace(emptyState());
    useCaseStore.setState({ access: FULL as never });
    render(<ReportView />);
    fireEvent.click(screen.getByRole('button', { name: 'Start writing' }));
    expect(screen.getByTestId('report-add-section')).toBeTruthy();
  });
});

describe('links to case items', () => {
  const withSummary = (summary: string): CaseState =>
    apply(demoCaseState(), { type: 'case.set', patch: { summary } });

  it('inserts a link when `[[` is typed and an item is picked', async () => {
    const report = await show(withSummary(''));
    fireEvent.click(tools(report, 'summary').getByRole('button', { name: 'Edit' }));
    const text = screen.getByLabelText('Section text (Markdown)') as HTMLTextAreaElement;
    fireEvent.change(text, { target: { value: 'Lateral movement to [[' } });
    const picker = screen.getByTestId('ref-picker');
    const find = within(picker).getByRole('combobox');
    fireEvent.change(find, { target: { value: 'dc-corp' } });
    fireEvent.keyDown(find, { key: 'Enter' });
    expect(screen.queryByTestId('ref-picker')).toBeNull();
    expect(text.value).toBe('Lateral movement to [DC-CORP-01](midden:host/h_dc)');
    expect(screen.getByTestId('section-editor')).toBeTruthy();
  });

  it('links the selected text from the toolbar, keeping it as the label', async () => {
    const report = await show(withSummary('Beacon to the C2 address.'));
    fireEvent.click(tools(report, 'summary').getByRole('button', { name: 'Edit' }));
    const text = screen.getByLabelText('Section text (Markdown)') as HTMLTextAreaElement;
    text.setSelectionRange(17, 24);
    fireEvent.click(screen.getByRole('button', { name: 'Link a host, event or indicator' }));
    const picker = screen.getByTestId('ref-picker');
    fireEvent.change(within(picker).getByRole('combobox'), { target: { value: '185.243' } });
    fireEvent.click(within(picker).getAllByRole('option')[0]!);
    expect(text.value).toBe('Beacon to the C2 [address](midden:ioc/185.243.115.44).');
  });

  it('closes only the picker on Escape', async () => {
    const report = await show(withSummary(''));
    fireEvent.click(tools(report, 'summary').getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Section text (Markdown)'), { target: { value: '[[' } });
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });
    expect(screen.queryByTestId('ref-picker')).toBeNull();
    expect(screen.getByTestId('section-editor')).toBeTruthy();
  });

  it('opens a linked host or event instead of the editor', async () => {
    const report = await show(
      withSummary(
        'Started on [the workstation](midden:host/h_wks) at [the phish](midden:event/ev_demo_01).',
      ),
    );
    const body = within(section(report, 'summary'));
    const host = body.getByRole('button', { name: 'the workstation' });
    expect(host.getAttribute('title')).toBe('Open host: WKS-FIN-014');
    fireEvent.click(host);
    expect(useUiStore.getState().modal).toEqual({ kind: 'host', id: 'h_wks' });
    expect(screen.queryByTestId('section-editor')).toBeNull();
    fireEvent.click(body.getByRole('button', { name: 'the phish' }));
    expect(useUiStore.getState().modal).toEqual({ kind: 'event', id: 'ev_demo_01' });
  });

  it('opens a linked indicator as a filtered, expanded Indicators view', async () => {
    const report = await show(withSummary('C2 at [185.243.115.44](midden:ioc/185.243.115.44).'));
    fireEvent.click(
      within(section(report, 'summary')).getByRole('button', { name: '185.243.115.44' }),
    );
    const ui = useUiStore.getState();
    expect(ui.filters.q).toBe('185.243.115.44');
    expect(ui.expanded).toEqual({ 'ioc:185.243.115.44': true });
  });

  it('shows a link to a deleted item as plain text', async () => {
    const report = await show(withSummary('Seen on [old box](midden:host/h_gone).'));
    const body = section(report, 'summary');
    expect(within(body).queryByRole('button', { name: 'old box' })).toBeNull();
    const gone = body.querySelector('.md-ref.deleted')!;
    expect(gone.textContent).toBe('old box');
    expect(gone.getAttribute('title')).toBe('This host is no longer in the case');
  });
});

describe('images in report text', () => {
  const PNG_META = (id: string, over: Partial<AttachmentMeta> = {}): AttachmentMeta => ({
    id,
    sha256: 'ab'.repeat(32),
    size: 10,
    mime: 'image/png',
    name: `${id}.png`,
    target: { kind: 'event', id: 'ev_demo_03' },
    uploadedBy: 'u1',
    uploadedByName: 'Ana',
    createdAt: '2026-12-08T00:00:00Z',
    md5: '',
    note: '',
    dangerous: false,
    ...over,
  });
  const withImages = (summary: string): CaseState => {
    let s = apply(demoCaseState(), { type: 'case.set', patch: { summary } });
    for (const a of [
      PNG_META('att_shot'),
      PNG_META('att_bad', { dangerous: true }),
      PNG_META('att_pdf', { mime: 'application/pdf', name: 'triage.pdf' }),
    ])
      s = apply(s, { type: 'attachment.add', att: a });
    return s;
  };
  const caps = useCaseStore.getState().capabilities;
  const serve = (): void =>
    useCaseStore.setState({ caseId: 'c1', capabilities: { ...caps, attachments: true } });

  afterEach(() => {
    useCaseStore.setState({ caseId: null, capabilities: caps });
    vi.unstubAllGlobals();
  });

  it('shows a case image with its caption and opens the attachment on click', async () => {
    serve();
    const report = await show(withImages('Beacon:\n\n![C2 traffic](midden:attachment/att_shot)'));
    const img = section(report, 'summary').querySelector('img')!;
    expect(img.getAttribute('src')).toBe('/api/cases/c1/attachments/att_shot');
    expect(img.getAttribute('alt')).toBe('C2 traffic');
    expect(section(report, 'summary').querySelector('.md-caption')?.textContent).toBe('C2 traffic');
    fireEvent.click(img);
    expect(useUiStore.getState().modal).toEqual({ kind: 'attachment', id: 'att_shot' });
    expect(screen.queryByTestId('section-editor')).toBeNull();
  });

  it('never shows dangerous files or non-images inline, and marks removed ones', async () => {
    serve();
    const report = await show(
      withImages(
        '![x](midden:attachment/att_bad) ![](midden:attachment/att_pdf) ![gone](midden:attachment/att_old) ![](https://evil.test/p.png)',
      ),
    );
    const body = section(report, 'summary');
    expect(body.querySelectorAll('img')).toHaveLength(0);
    const cards = within(body).getAllByTestId('md-file');
    expect(cards.map((c) => c.textContent)).toEqual([
      'Dangerous fileatt_bad.pngx',
      'Filetriage.pdf',
    ]);
    expect(within(body).getByTestId('md-image-missing').textContent).toBe('[image removed: gone]');
    expect(body.textContent).toContain('[image: image]');
  });

  it('shows a placeholder where there is no server to fetch the image from', async () => {
    const report = await show(withImages('![C2 traffic](midden:attachment/att_shot)'));
    const body = section(report, 'summary');
    expect(body.querySelector('img')).toBeNull();
    expect(body.textContent).toContain('[image: C2 traffic]');
    fireEvent.click(tools(report, 'summary').getByRole('button', { name: 'Edit' }));
    expect(screen.queryByRole('button', { name: 'Insert an image' })).toBeNull();
  });

  it('inserts an image already in the case on a line of its own', async () => {
    serve();
    const report = await show(withImages('Beacon to C2.'));
    fireEvent.click(tools(report, 'summary').getByRole('button', { name: 'Edit' }));
    const text = screen.getByLabelText('Section text (Markdown)') as HTMLTextAreaElement;
    text.setSelectionRange(text.value.length, text.value.length);
    fireEvent.click(screen.getByRole('button', { name: 'Insert an image' }));
    const picker = screen.getByTestId('image-picker');
    // only pictures that may be shown are offered
    expect(within(picker).getAllByRole('listitem')).toHaveLength(1);
    fireEvent.click(within(picker).getByRole('button', { name: 'att_shot.png' }));
    expect(screen.queryByTestId('image-picker')).toBeNull();
    expect(text.value).toBe('Beacon to C2.\n\n![att_shot.png](midden:attachment/att_shot)');
  });

  it('uploads a pasted screenshot to the section and embeds it', async () => {
    serve();
    const sent: FormData[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        sent.push(init.body as FormData);
        const file = (init.body as FormData).get('file') as File;
        const attachment = PNG_META('att_new', {
          name: file.name,
          target: { kind: 'section', id: 'summary' },
        });
        return new Response(JSON.stringify({ attachment, dangerReason: null }), { status: 201 });
      }),
    );
    const report = await show(withImages(''));
    fireEvent.click(tools(report, 'summary').getByRole('button', { name: 'Edit' }));
    const text = screen.getByLabelText('Section text (Markdown)') as HTMLTextAreaElement;
    const shot = new File([new Uint8Array([137, 80, 78, 71])], 'image.png', { type: 'image/png' });
    fireEvent.paste(text, { clipboardData: { files: [shot], types: ['Files'] } });
    await vi.waitFor(() =>
      expect(text.value).toMatch(/^!\[pasted-\d{8}-\d{6}\.png\]\(midden:attachment\/att_new\)$/),
    );
    expect(sent).toHaveLength(1);
    expect(sent[0]!.get('targetKind')).toBe('section');
    expect(sent[0]!.get('targetId')).toBe('summary');
    expect(screen.queryByTestId('section-uploading')).toBeNull();
  });

  it('links a dropped file that is not an image and says why', async () => {
    serve();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const attachment = PNG_META('att_log', { mime: 'text/plain', name: 'auth.log' });
        return new Response(JSON.stringify({ attachment, dangerReason: null }), { status: 201 });
      }),
    );
    const report = await show(withImages('See '));
    fireEvent.click(tools(report, 'summary').getByRole('button', { name: 'Edit' }));
    const text = screen.getByLabelText('Section text (Markdown)') as HTMLTextAreaElement;
    text.setSelectionRange(4, 4);
    const log = new File(['x'], 'auth.log', { type: 'text/plain' });
    fireEvent.drop(text, { dataTransfer: { files: [log], types: ['Files'] } });
    await vi.waitFor(() => expect(text.value).toBe('See [auth.log](midden:attachment/att_log)'));
  });
});

describe('agent drafts on the Report tab', () => {
  const mark = { by: 'Ann via triage-bot', at: '2026-12-08T14:02:00.000Z' };
  const RC = 'sec_demo_root_cause';
  const drafted = (...keys: string[]): CaseState =>
    keys.reduce<CaseState>(
      (s, key) => apply(s, { type: 'report.draft.set', key, draft: mark }),
      fullDemo(),
    );

  it('badges each draft with its agent, and Accept clears it', async () => {
    const sent = recordOps();
    const report = await show(drafted('summary', RC));
    const badge = within(section(report, RC)).getByTestId('agent-draft');
    expect(badge.textContent).toContain('Agent draft · triage-bot · 14:02');
    expect(badge.querySelector('[title]')!.getAttribute('title')).toBe(
      'Written by triage-bot with Ann’s API token on 2026-12-08 at 14:02 UTC. Nobody has accepted it yet.',
    );
    expect(within(section(report, 'summary')).getByTestId('agent-draft')).toBeTruthy();
    expect(within(section(report, 'overview')).queryByTestId('agent-draft')).toBeNull();

    fireEvent.click(
      within(section(report, RC)).getByRole('button', {
        name: 'Accept the agent draft of Root cause',
      }),
    );
    await vi.waitFor(() =>
      expect(within(section(report, RC)).queryByTestId('agent-draft')).toBeNull(),
    );
    expect(sent).toEqual([{ type: 'report.draft.set', key: RC, draft: null }]);
    expect(live().report.drafts).toEqual({ summary: mark });
  });

  it('keeps the badge when a person edits the text', async () => {
    const report = await show(drafted(RC));
    fireEvent.click(within(section(report, RC)).getByRole('button', { name: 'Edit' }));
    const text = within(screen.getByTestId('section-editor')).getByLabelText(
      'Section text (Markdown)',
    );
    fireEvent.change(text, { target: { value: 'Ann fixed a typo.' } });
    fireEvent.click(screen.getByTestId('section-save'));
    await vi.waitFor(() => expect(screen.queryByTestId('section-editor')).toBeNull());
    expect(within(section(report, RC)).getByTestId('agent-draft')).toBeTruthy();
  });

  it('counts the drafts in the toolbar and steps through them', async () => {
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.getAttribute('data-section') ?? '');
    };
    await show(drafted(RC, 'summary'));
    const btn = screen.getByTestId('agent-drafts');
    expect(btn.textContent).toBe('2 agent drafts to review');
    fireEvent.click(btn);
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(scrolled).toEqual(['summary', RC, 'summary']);
  });

  it('shows viewers the badge but no Accept, and no count without drafts', async () => {
    const report = await show(drafted(RC), { edit: false });
    expect(within(section(report, RC)).getByTestId('agent-draft')).toBeTruthy();
    expect(screen.queryByTestId('accept-draft')).toBeNull();
    render(<ReportView />);
    await useCaseStore.getState().replace(fullDemo());
    expect(screen.queryAllByTestId('agent-drafts')).toHaveLength(0);
  });

  it('marks drafts in the PDF copy and warns in the Download PDF dialog', async () => {
    await show(drafted(RC));
    const printed = document.querySelector<HTMLElement>(
      `#print-root [data-print-section="${RC}"]`,
    )!;
    expect(within(printed).getByTestId('print-draft-note').textContent).toBe(
      'Agent draft by triage-bot, not yet reviewed.',
    );
    expect(document.querySelectorAll('#print-root [data-testid="print-draft-note"]')).toHaveLength(
      1,
    );
    fireEvent.click(screen.getByTestId('pdf-open'));
    expect(screen.getByTestId('pdf-drafts').textContent).toContain(
      'This report has an agent draft that nobody has accepted yet.',
    );
  });
});
