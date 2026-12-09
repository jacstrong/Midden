/** The rows of the History page, shared with one event's history in the event editor. */
import type { ReactNode } from 'react';
import type { CaseState, Op } from '@midden/core';
import { describeOp as describe } from './historyText';
import type { OpHistoryItem } from '../lib/api';

function values(op: Op): Record<string, unknown> | null {
  if (
    op.type === 'host.set' ||
    op.type === 'event.set' ||
    op.type === 'case.set' ||
    op.type === 'scan.set' ||
    op.type === 'attachment.set' ||
    op.type === 'report.section.set'
  )
    return op.patch as Record<string, unknown>;
  return null;
}

/** A change's time as History shows it: UTC, to the second. */
export function historyTime(ts: string): string {
  return ts.replace('T', ' ').slice(0, 19);
}

/** Whether a row can be reverted at all (who may revert is the caller's call). */
export function revertable(it: OpHistoryItem): boolean {
  return it.inverse !== null && it.type !== 'noop';
}

export interface HistoryTableProps {
  items: OpHistoryItem[];
  state: CaseState;
  /** The last cell of a row, typically its Revert button. */
  action?: ((it: OpHistoryItem) => ReactNode) | undefined;
}

export function HistoryTable({ items, state, action }: HistoryTableProps) {
  return (
    <table className="tbl">
      <thead>
        <tr>
          <th>#</th>
          <th>When (UTC)</th>
          <th>Who</th>
          <th>Change</th>
          <th>Before → after</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        {items.map((it) => {
          const after = values(it.op);
          const before = it.inverse ? values(it.inverse) : null;
          return (
            <tr key={it.seq} style={{ cursor: 'default' }} data-testid="history-row">
              <td className="num">{it.seq}</td>
              <td className="ts">{historyTime(it.ts)}</td>
              <td>
                <span className="usr">{it.actor.name}</span>
              </td>
              <td className="tw">
                <div className="wrap">{describe(it.op, state)}</div>
              </td>
              <td className="tw">
                {after && (
                  <dl className="kv" style={{ fontSize: 10.5 }}>
                    {Object.keys(after).map((k) => (
                      <div key={k} style={{ display: 'contents' }}>
                        <dt>{k}</dt>
                        <dd>
                          {before && k in before && (
                            <>
                              <s style={{ color: 'var(--dimmer)' }}>{String(before[k] ?? '')}</s>{' '}
                              →{' '}
                            </>
                          )}
                          {String(after[k] ?? '')}
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
              </td>
              <td>{action?.(it)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
