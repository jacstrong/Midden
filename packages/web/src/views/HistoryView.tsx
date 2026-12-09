import { useEffect, useState } from 'react';
import { type Op } from '@midden/core';
import { describeOp as describe } from './historyText';
import { PAGE, hasOlder, mergeHead, mergeOlder } from './historyPages';
import { api, ApiError, type OpHistoryItem } from '../lib/api';
import { useCaseStore } from '../store/useCaseStore';
import { useUiStore } from '../store/useUiStore';
import { toast } from '../store/useToasts';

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

/** The newest page of ops below `before`, newest first. */
async function fetchPage(caseId: string, before: number): Promise<OpHistoryItem[]> {
  const r = await api<{ ops: OpHistoryItem[]; seq: number }>(
    'GET',
    `/api/cases/${caseId}/ops?limit=${PAGE}&before=${before}`,
  );
  return [...r.ops].reverse();
}

export function HistoryView() {
  const caseId = useCaseStore((s) => s.caseId);
  const seq = useCaseStore((s) => s.seq);
  const state = useCaseStore((s) => s.state);
  const access = useCaseStore((s) => s.access);
  const confirm = useUiStore((s) => s.confirm);
  // The loaded rows, tagged with their case so a switch of case never shows stale rows.
  const [list, setList] = useState<{ caseId: string | null; items: OpHistoryItem[] }>({
    caseId: null,
    items: [],
  });
  const items = list.caseId === caseId ? list.items : [];
  const [loadingOlder, setLoadingOlder] = useState(false);

  // Keep the head current: whenever seq moves, fetch the newest page and merge it in,
  // keeping any older pages already loaded.
  useEffect(() => {
    if (!caseId) return;
    let alive = true;
    fetchPage(caseId, seq + 1)
      .then((page) => {
        if (!alive) return;
        setList((cur) => ({
          caseId,
          items: mergeHead(cur.caseId === caseId ? cur.items : [], page),
        }));
      })
      .catch((err: unknown) =>
        toast(err instanceof ApiError ? err.message : 'Could not load history', 'bad'),
      );
    return () => {
      alive = false;
    };
  }, [caseId, seq]);

  const loadOlder = (): void => {
    const oldest = items[items.length - 1];
    if (!caseId || !oldest || loadingOlder) return;
    setLoadingOlder(true);
    fetchPage(caseId, oldest.seq)
      .then((page) => {
        setList((cur) =>
          cur.caseId === caseId ? { caseId, items: mergeOlder(cur.items, page) } : cur,
        );
      })
      .catch((err: unknown) =>
        toast(err instanceof ApiError ? err.message : 'Could not load history', 'bad'),
      )
      .finally(() => setLoadingOlder(false));
  };

  const revert = (it: OpHistoryItem): void => {
    confirm(
      'Revert change',
      `Undo #${it.seq} by ${it.actor.name} (${describe(it.op, state)})? This adds a new change that reverses it.`,
      'Revert',
      () => {
        void api('POST', `/api/cases/${caseId}/revert`, { seq: it.seq })
          .then(() => toast(`Reverted #${it.seq}`))
          .catch((err: unknown) =>
            toast(err instanceof ApiError ? err.message : 'Revert failed', 'bad'),
          );
      },
    );
  };

  return (
    <>
      <div className="toolbar">
        <span style={{ color: 'var(--dim)', fontSize: 10, letterSpacing: '.14em' }}>
          {items.length ? `${items.length} OF ${seq} CHANGES · NEWEST FIRST` : 'NO CHANGES YET'}
        </span>
        <span className="sp" />
        <a className="btn ghost" href={`/api/cases/${caseId}/ops?format=csv`} download>
          Export .csv
        </a>
      </div>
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
                <td className="ts">{it.ts.replace('T', ' ').slice(0, 19)}</td>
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
                <td>
                  {access.edit && it.inverse && it.type !== 'noop' && (
                    <button
                      className="btn sm ghost"
                      onClick={() => revert(it)}
                      data-testid="revert"
                    >
                      Revert
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {hasOlder(items) && (
        <div style={{ padding: 12, textAlign: 'center' }}>
          <button className="btn ghost" onClick={loadOlder} disabled={loadingOlder}>
            Load older
          </button>
        </div>
      )}
    </>
  );
}
