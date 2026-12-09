/** One line of plain English for a change, as History shows it and the case archive records it. */
import { definedKeys, type CaseState, type Op } from '@midden/core';

export function describeOp(op: Op, state: CaseState): string {
  const hostName = (id: string): string => state.hosts[id]?.name ?? id;
  const eventName = (id: string): string =>
    state.events[id]?.activity || state.events[id]?.indicator || id;
  const attachmentName = (id: string): string => state.attachments[id]?.name ?? id;
  const sectionName = (id: string): string =>
    id === 'summary' ? 'Summary' : state.report.sections[id]?.title || 'Untitled section';
  switch (op.type) {
    case 'case.set':
      return `Case details: ${definedKeys(op.patch).join(', ')}`;
    case 'host.add':
      return `Added host ${op.host.name}`;
    case 'host.set':
      return `Host ${hostName(op.id)}: ${definedKeys(op.patch).join(', ')}`;
    case 'host.remove':
      return `Removed host ${hostName(op.id)}`;
    case 'event.add':
      return `Added event "${(op.event.activity || op.event.indicator || '').slice(0, 60)}"`;
    case 'event.set':
      return `Event "${eventName(op.id).slice(0, 40)}": ${definedKeys(op.patch).join(', ')}`;
    case 'event.remove':
      return `Removed event ${eventName(op.id).slice(0, 40)}`;
    case 'scan.add':
      return `Added scan ${op.scan.name}`;
    case 'scan.set':
      return `Scan ${op.id}: ${definedKeys(op.patch).join(', ')}`;
    case 'scan.remove':
      return `Removed scan ${op.id}`;
    case 'link.set':
      return `Linked ${hostName(op.hostId)} to ${op.ip}`;
    case 'link.remove':
      return `Unlinked ${hostName(op.hostId)} from ${op.ip}`;
    case 'attachment.add':
      return `Attached ${op.att.name}`;
    case 'attachment.set':
      return `Attachment ${attachmentName(op.id)}: ${definedKeys(op.patch).join(', ')}`;
    case 'attachment.remove':
      return `Removed attachment ${op.id}`;
    case 'report.section.add':
      return `Report: added section "${(op.section.title || 'Untitled section').slice(0, 60)}"`;
    case 'report.section.set':
      return `Report: edited "${sectionName(op.id).slice(0, 40)}" (${definedKeys(op.patch).join(', ')})`;
    case 'report.section.remove':
      return `Report: removed section "${sectionName(op.id).slice(0, 40)}"`;
    case 'report.layout.set':
      return op.layout ? 'Report: reordered or hid sections' : 'Report: reset section order';
    case 'report.draft.set':
      return op.draft
        ? `Report: "${sectionName(op.key).slice(0, 40)}" marked as an agent draft`
        : `Report: accepted the agent draft of "${sectionName(op.key).slice(0, 40)}"`;
    case 'batch': {
      // A token's change to report text arrives with its draft marks: name the change.
      const marks = op.ops.filter((o) => o.type === 'report.draft.set' && o.draft);
      const rest = op.ops.filter((o) => !marks.includes(o));
      if (marks.length && rest.length) {
        const what =
          rest.length === 1
            ? describeOp(rest[0]!, state)
            : describeOp({ type: 'batch', ops: rest }, state);
        return `${what}, as an agent draft`;
      }
      // Adding a section also places it: name the section, not the two steps.
      const add = op.ops.find((o) => o.type === 'report.section.add');
      if (op.ops.length === 2 && add && op.ops.some((o) => o.type === 'report.layout.set'))
        return describeOp(add, state);
      return `Batch of ${op.ops.length}: ${[...new Set(op.ops.map((o) => o.type))].join(', ')}`;
    }
    case 'op.revert':
      return `Reverted change #${op.targetSeq}`;
    case 'noop':
      return 'No change';
  }
}
