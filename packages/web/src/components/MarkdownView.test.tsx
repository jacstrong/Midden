import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { caseRefHref } from '@midden/core';
import { classifyHref, MarkdownView, type MarkdownViewProps } from './MarkdownView';

const view = (source: string, props: Partial<MarkdownViewProps> = {}): HTMLElement =>
  render(<MarkdownView source={source} {...props} />).container.querySelector('.md')!;

describe('MarkdownView safety', () => {
  it('shows raw HTML as text instead of interpreting it', () => {
    const el = view(
      '<script>alert(1)</script>\n\nInline <img src=x onerror=alert(1)> and <b>bold</b>',
    );
    expect(el.querySelector('script, img, b')).toBeNull();
    expect(el.textContent).toContain('<script>alert(1)</script>');
    expect(el.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(el.textContent).toContain('<b>bold</b>');
  });

  it('only links http(s), mailto and midden references', () => {
    const el = view(
      [
        '[js](javascript:alert(1))',
        '[js2]( JaVaScRiPt:alert(1))',
        '[data](data:text/html,<script>alert(1)</script>)',
        '[vb](vbscript:msgbox)',
        '[rel](/admin)',
        '[frag](#top)',
        '[web](https://example.com/a?b=1&c=2)',
        '[mail](mailto:soc@example.com)',
        '<https://auto.example>',
      ].join('\n\n'),
    );
    const hrefs = [...el.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual([
      'https://example.com/a?b=1&c=2',
      'mailto:soc@example.com',
      'https://auto.example',
    ]);
    // the label of a refused link is still shown
    for (const label of ['js', 'js2', 'data', 'vb', 'rel', 'frag'])
      expect(el.textContent).toContain(label);
    for (const a of el.querySelectorAll('a')) {
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
      expect(a.getAttribute('target')).toBe('_blank');
    }
  });

  it('never loads images from outside Midden', () => {
    const el = view(
      '![beacon](https://tracker.example/p.gif)\n\n![inline](data:image/png;base64,AAAA)\n\n![file](file:///etc/passwd)',
    );
    expect(el.querySelector('img')).toBeNull();
    const links = [...el.querySelectorAll('a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['https://tracker.example/p.gif']);
    expect(el.textContent).toContain('[image: beacon]');
    expect(el.textContent).toContain('[image: inline]');
    expect(el.textContent).toContain('[image: file]');
  });

  it('keeps special characters literal everywhere', () => {
    const el = view('a & b < c `x<y&z` **s&t** \\* &amp; done');
    expect(el.textContent).toBe('a & b < c x<y&z s&t * &amp; done');
  });
});

describe('MarkdownView structure', () => {
  it('shifts headings and caps them at h6', () => {
    const el = view('# One\n\n## Two\n\n###### Six', { headingShift: 2 });
    expect(
      [...el.querySelectorAll('h3, h4, h6')].map((h) => h.tagName + ':' + h.textContent),
    ).toEqual(['H3:One', 'H4:Two', 'H6:Six']);
  });

  it('renders emphasis, code, lists, tasks, quotes, tables and line breaks', () => {
    const el = view(
      [
        'Line one',
        'line *two* ~~gone~~',
        '',
        '```powershell',
        'Get-Process | ? { $_.CPU -gt 100 }',
        '```',
        '',
        '3. third',
        '4. fourth',
        '',
        '- [x] contained',
        '- [ ] eradicated',
        '',
        '> analyst note',
        '',
        '| Host | Status |',
        '|:--|--:|',
        '| DC01 | **owned** |',
        '',
        '---',
      ].join('\n'),
    );
    const p = el.querySelector('p')!;
    expect(p.querySelector('br')).not.toBeNull();
    expect(p.querySelector('em')?.textContent).toBe('two');
    expect(p.querySelector('del')?.textContent).toBe('gone');
    const code = el.querySelector('pre code')!;
    expect(code.getAttribute('data-lang')).toBe('powershell');
    expect(code.textContent).toBe('Get-Process | ? { $_.CPU -gt 100 }');
    expect(el.querySelector('ol')?.getAttribute('start')).toBe('3');
    const boxes = [...el.querySelectorAll<HTMLInputElement>('input.md-task')];
    expect(boxes.map((b) => b.checked)).toEqual([true, false]);
    expect(boxes.every((b) => b.disabled)).toBe(true);
    expect(el.querySelector('blockquote')?.textContent).toContain('analyst note');
    const cells = [...el.querySelectorAll('table td')];
    expect(cells.map((c) => c.textContent)).toEqual(['DC01', 'owned']);
    expect((cells[1] as HTMLElement).style.textAlign).toBe('right');
    expect(el.querySelector('hr')).not.toBeNull();
  });

  it('hands case references to renderRef, for links and images', () => {
    const seen: string[] = [];
    const el = view(
      'See [DC01](midden:host/h_dc) and [the IOC](midden:ioc/evil%20host) ![shot](midden:attachment/att_1) [bad](midden:nope/x)',
      {
        renderRef: (ref, label, { image, key }) => {
          seen.push(`${ref.kind}:${ref.id}:${image}`);
          return (
            <mark key={key} data-kind={ref.kind}>
              {label}
            </mark>
          );
        },
      },
    );
    expect(seen).toEqual(['host:h_dc:false', 'ioc:evil host:false', 'attachment:att_1:true']);
    expect(el.querySelectorAll('mark')).toHaveLength(3);
    expect(el.querySelector('a')).toBeNull();
    expect(el.textContent).toContain('bad');
  });

  it('keeps a reference intact when the id has an unbalanced parenthesis', () => {
    const href = caseRefHref({ kind: 'ioc', id: 'cmd.exe /c (whoami' });
    const ids: string[] = [];
    view(`[ioc](${href}) after`, {
      renderRef: (ref, label, { key }) => {
        ids.push(ref.id);
        return <span key={key}>{label}</span>;
      },
    });
    expect(ids).toEqual(['cmd.exe /c (whoami']);
  });

  it('shows case references as plain labels by default', () => {
    const el = view('[DC01](midden:host/h_dc) ![shot](midden:attachment/att_1)');
    expect(el.querySelector('.md-ref')?.textContent).toBe('DC01');
    expect(el.querySelector('.md-image-missing')?.textContent).toBe('[image: shot]');
  });
});

describe('classifyHref', () => {
  it('classifies link targets', () => {
    expect(classifyHref(' https://x.test ')).toEqual({ kind: 'external', href: 'https://x.test' });
    expect(classifyHref('MAILTO:a@b.c')).toEqual({ kind: 'external', href: 'MAILTO:a@b.c' });
    expect(classifyHref('midden:event/ev_1')).toEqual({
      kind: 'ref',
      ref: { kind: 'event', id: 'ev_1' },
    });
    expect(classifyHref('http:/one-slash')).toBeNull();
    expect(classifyHref('ftp://x')).toBeNull();
  });
});
