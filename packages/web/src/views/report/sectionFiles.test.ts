import { describe, expect, it } from 'vitest';
import type { AttachmentMeta } from '@midden/core';
import { attachmentMarkdown, namePasted } from './sectionFiles';

const att = (over: Partial<AttachmentMeta>): AttachmentMeta => ({
  id: 'att_1',
  sha256: 'ab'.repeat(32),
  size: 10,
  mime: 'image/png',
  name: 'beacon.png',
  target: { kind: 'section', id: 'summary' },
  uploadedBy: 'u1',
  uploadedByName: 'Ana',
  createdAt: '2026-12-08T00:00:00Z',
  md5: '',
  note: '',
  dangerous: false,
  ...over,
});

describe('section files', () => {
  it('embeds pictures and links everything else', () => {
    expect(attachmentMarkdown(att({}))).toBe('![beacon.png](midden:attachment/att_1)');
    expect(attachmentMarkdown(att({}), 'C2 [beacon]')).toBe(
      '![C2 \\[beacon\\]](midden:attachment/att_1)',
    );
    expect(attachmentMarkdown(att({ dangerous: true }))).toBe(
      '[beacon.png](midden:attachment/att_1)',
    );
    expect(attachmentMarkdown(att({ mime: 'application/pdf', name: 'r.pdf' }))).toBe(
      '[r.pdf](midden:attachment/att_1)',
    );
  });

  it('gives pasted screenshots a name of their own', () => {
    const when = new Date('2026-12-08T09:15:02Z');
    const pasted = namePasted(new File(['x'], 'image.png', { type: 'image/png' }), when);
    expect(pasted.name).toBe('pasted-20261208-091502.png');
    expect(pasted.type).toBe('image/png');
    const named = new File(['x'], 'lsass.png', { type: 'image/png' });
    expect(namePasted(named, when)).toBe(named);
  });
});
