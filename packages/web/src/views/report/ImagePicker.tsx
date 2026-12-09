/**
 * Insert an image into report text: pick one already in the case (from any event, host or
 * section), or upload new ones. Dangerous files and non-images are not offered.
 */
import { useMemo, useRef, type KeyboardEvent } from 'react';
import { isInlineImage, type AttachmentMeta } from '@midden/core';
import { useCaseStore } from '../../store/useCaseStore';
import { IMAGE_ACCEPT } from './sectionFiles';

export function ImagePicker({
  onPick,
  onUpload,
  onClose,
}: {
  onPick(att: AttachmentMeta): void;
  onUpload(files: File[]): void;
  onClose(): void;
}) {
  const caseId = useCaseStore((s) => s.caseId);
  const all = useCaseStore((s) => s.state.attachments);
  const images = useMemo(
    () =>
      Object.values(all)
        .filter(isInlineImage)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [all],
  );
  const input = useRef<HTMLInputElement>(null);

  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return;
    // Close only the picker, not the whole editor.
    e.preventDefault();
    e.stopPropagation();
    onClose();
  };

  return (
    <div
      className="image-picker"
      data-testid="image-picker"
      role="dialog"
      aria-label="Insert an image"
      onKeyDown={onKey}
    >
      <div className="image-picker-head">
        <button
          type="button"
          className="btn sm"
          autoFocus
          onClick={() => input.current?.click()}
          data-testid="image-upload"
        >
          Upload an image…
        </button>
        <span className="hint">or paste or drop one into the text</span>
        <span className="sp" />
        <button type="button" className="btn sm ghost" onClick={onClose}>
          Close
        </button>
        <input
          ref={input}
          type="file"
          accept={IMAGE_ACCEPT}
          multiple
          hidden
          data-testid="image-input"
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            if (files.length) onUpload(files);
          }}
        />
      </div>
      {images.length ? (
        <ul className="image-picker-grid" aria-label="Images in this case">
          {images.map((a) => (
            <li key={a.id}>
              <button
                type="button"
                title={a.note ? `${a.name}\n${a.note}` : a.name}
                onClick={() => onPick(a)}
              >
                <img
                  src={`/api/cases/${caseId}/attachments/${encodeURIComponent(a.id)}`}
                  alt=""
                  loading="lazy"
                />
                <span>{a.name}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="hint image-picker-empty">No images in this case yet.</p>
      )}
    </div>
  );
}
