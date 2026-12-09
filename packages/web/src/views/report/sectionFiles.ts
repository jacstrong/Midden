/** Uploading files into report text: a section's images are attachments targeted at it. */
import { caseRefLink, isInlineImage, type AttachmentMeta } from '@midden/core';
import { apiUpload } from '../../lib/api';

export interface SectionUpload {
  attachment: AttachmentMeta;
  dangerReason: string | null;
}

/** Image types the picker offers for upload (what the server will show inline). */
export const IMAGE_ACCEPT = 'image/png,image/jpeg,image/gif,image/webp';

/**
 * Upload one file to a written section (or `summary`). The server sniffs the bytes, so a file
 * that only claims to be an image still lands as an ordinary, downloadable attachment.
 */
export function uploadToSection(
  caseId: string,
  sectionKey: string,
  file: File,
): Promise<SectionUpload> {
  const form = new FormData();
  form.append('file', file, file.name || 'file');
  form.append('targetKind', 'section');
  form.append('targetId', sectionKey);
  return apiUpload<SectionUpload>(`/api/cases/${caseId}/attachments`, form);
}

/**
 * Browsers name every pasted screenshot `image.png`; give each a name that tells them apart
 * in the evidence list.
 */
export function namePasted(file: File, now: Date = new Date()): File {
  const m = /^image\.(\w+)$/i.exec(file.name);
  if (!m) return file;
  const stamp = now.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
  return new File([file], `pasted-${stamp}.${m[1]!.toLowerCase()}`, { type: file.type });
}

/**
 * Markdown for an attachment in report text: an embedded image for a picture that may be
 * shown, otherwise a link that opens the attachment.
 */
export function attachmentMarkdown(att: AttachmentMeta, caption: string = att.name): string {
  const link = caseRefLink({ kind: 'attachment', id: att.id }, caption);
  return isInlineImage(att) ? '!' + link : link;
}
