/**
 * Agent drafts: report text an API token writes is marked as a draft until a person accepts
 * it. The mark is set here, by the server, not by the client: any write token can post raw
 * ops, so neither the agent nor the MCP layer can be trusted to set it, and a token must
 * never be able to clear one (accept its own work).
 */
import { definedKeys, type Op, type ReportDraft } from '@midden/core';

/** Report keys whose text an op writes: `summary`, or written section ids. */
export function reportTextKeys(op: Op): string[] {
  const keys = new Set<string>();
  const walk = (o: Op): void => {
    switch (o.type) {
      case 'case.set':
        if (o.patch.summary !== undefined) keys.add('summary');
        return;
      case 'report.section.add':
        keys.add(o.section.id);
        return;
      case 'report.section.set':
        if (definedKeys(o.patch).some((k) => k === 'title' || k === 'body')) keys.add(o.id);
        return;
      case 'batch':
        return o.ops.forEach(walk);
      case 'op.revert':
        return walk(o.inverse);
      default:
        return;
    }
  };
  walk(op);
  return [...keys];
}

/** Whether an op, anywhere inside it, clears a draft mark. */
export function clearsDraft(op: Op): boolean {
  switch (op.type) {
    case 'report.draft.set':
      return op.draft === null;
    case 'batch':
      return op.ops.some(clearsDraft);
    case 'op.revert':
      return clearsDraft(op.inverse);
    default:
      return false;
  }
}

/**
 * The op with a draft mark for each key appended, so the text and its mark are one history
 * entry and reverting one reverts the other. A revert keeps its shape; the marks go inside.
 */
export function withDraftMarks(op: Op, keys: string[], draft: ReportDraft): Op {
  if (!keys.length) return op;
  const marks: Op[] = keys.map((key) => ({ type: 'report.draft.set', key, draft }));
  if (op.type === 'op.revert') return { ...op, inverse: withDraftMarks(op.inverse, keys, draft) };
  if (op.type === 'batch') return { type: 'batch', ops: [...op.ops, ...marks] };
  return { type: 'batch', ops: [op, ...marks] };
}

export type DraftRuling = { ok: true; op: Op } | { ok: false; message: string };

/**
 * Apply the agent-draft rules to an op from `actor`. People's ops pass unchanged: they create
 * no marks and may accept them. A token's op may not clear a mark, unless the server built it
 * (`internal`: a revert of a stored op), and any report text it writes is marked as its draft.
 */
export function applyDraftRules(
  op: Op,
  actor: { name: string; via?: string | undefined },
  opts: { internal?: boolean | undefined; at: string },
): DraftRuling {
  if (!actor.via) return { ok: true, op };
  if (!opts.internal && clearsDraft(op))
    return { ok: false, message: 'An API token cannot accept an agent draft; a person must' };
  return { ok: true, op: withDraftMarks(op, reportTextKeys(op), { by: actor.name, at: opts.at }) };
}
