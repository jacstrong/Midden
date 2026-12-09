/**
 * Who created an event and who last edited it, and the event's own history, at the foot of
 * the event editor. All of it comes from the op log, so there is no stored field to keep in
 * sync. Hosted only: a case file has no op log.
 */
import { useEffect, useRef, useState } from 'react';
import { api, ApiError, type OpHistoryItem } from '../lib/api';
import { useCaseStore } from '../store/useCaseStore';
import { toast } from '../store/useToasts';
import { HistoryTable, historyTime, revertable } from '../views/HistoryTable';
import { PAGE, mergeEntityHead, mergeEntityOlder, type EntityHistory } from '../views/historyPages';

async function fetchOps(caseId: string, query: string): Promise<OpHistoryItem[]> {
  const r = await api<{ ops: OpHistoryItem[] }>('GET', `/api/cases/${caseId}/ops?${query}`);
  return r.ops;
}

/** The newest page of one entity's ops below `before`, newest first. */
async function fetchEntityPage(
  caseId: string,
  entity: string,
  before: number,
): Promise<OpHistoryItem[]> {
  const q = `entity=${encodeURIComponent(entity)}&limit=${PAGE}&before=${before}`;
  return [...(await fetchOps(caseId, q))].reverse();
}

/** Resolves once the local case has caught up to `seq`. */
export function whenSeq(seq: number): Promise<void> {
  return new Promise((resolve) => {
    if (useCaseStore.getState().seq >= seq) return resolve();
    const unsub = useCaseStore.subscribe((s) => {
      if (s.seq < seq) return;
      unsub();
      resolve();
    });
  });
}

const loadFailed = (err: unknown): void =>
  toast(err instanceof ApiError ? err.message : 'Could not load history', 'bad');

export interface EventHistoryProps {
  eventId: string;
  /** Called once a revert made here has reached the local case. */
  onReverted?: (() => void) | undefined;
}

export function EventHistory({ eventId, onReverted }: EventHistoryProps) {
  const caseId = useCaseStore((s) => s.caseId);
  const seq = useCaseStore((s) => s.seq);
  const state = useCaseStore((s) => s.state);
  const canEdit = useCaseStore((s) => s.access.edit);
  const [open, setOpen] = useState(false);
  const [hist, setHist] = useState<EntityHistory & { loaded: boolean }>({
    items: [],
    more: false,
    loaded: false,
  });
  // The oldest op, fetched on its own so "Created by" never waits on paging back.
  const [first, setFirst] = useState<OpHistoryItem | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [armed, setArmed] = useState<number | null>(null);
  // A revert lands after a round trip: call the editor's latest callback, which sees its
  // latest form, not the one from when Revert was clicked.
  const onRevertedRef = useRef(onReverted);
  useEffect(() => {
    onRevertedRef.current = onReverted;
  });

  // Keep the head current as the case moves.
  useEffect(() => {
    if (!caseId) return;
    let alive = true;
    fetchEntityPage(caseId, eventId, seq + 1)
      .then((head) => {
        if (alive) setHist((cur) => ({ ...mergeEntityHead(cur, head), loaded: true }));
      })
      .catch(loadFailed);
    return () => {
      alive = false;
    };
  }, [caseId, eventId, seq]);

  // The creating op does not change once found; until then, look again as the case moves.
  const firstKey = first ? 0 : seq;
  useEffect(() => {
    if (!caseId) return;
    let alive = true;
    fetchOps(caseId, `entity=${encodeURIComponent(eventId)}&after=0&limit=1`)
      .then((ops) => {
        if (alive && ops[0]) setFirst(ops[0]);
      })
      .catch(loadFailed);
    return () => {
      alive = false;
    };
  }, [caseId, eventId, firstKey]);

  const loadOlder = (): void => {
    const oldest = hist.items[hist.items.length - 1];
    if (!caseId || !oldest || loadingOlder) return;
    setLoadingOlder(true);
    fetchEntityPage(caseId, eventId, oldest.seq)
      .then((page) => setHist((cur) => ({ ...mergeEntityOlder(cur, page), loaded: true })))
      .catch(loadFailed)
      .finally(() => setLoadingOlder(false));
  };

  const revert = (it: OpHistoryItem): void => {
    setArmed(null);
    api<{ seq: number }>('POST', `/api/cases/${caseId}/revert`, { seq: it.seq })
      .then(async (r) => {
        toast(`Reverted #${it.seq}`);
        await whenSeq(r.seq);
        onRevertedRef.current?.();
      })
      .catch((err: unknown) =>
        toast(err instanceof ApiError ? err.message : 'Revert failed', 'bad'),
      );
  };

  if (!caseId) return null;
  const created = first ?? (hist.loaded && !hist.more ? hist.items.at(-1) : undefined);
  const latest = hist.items[0];
  const edited = latest && latest.seq !== created?.seq ? latest : undefined;

  return (
    <div className="evhist" data-testid="event-history">
      <div className="evmeta">
        {created ? (
          <span data-testid="event-created">
            Created by <span className="usr">{created.actor.name}</span> · {historyTime(created.ts)}{' '}
            UTC
          </span>
        ) : (
          hist.loaded && <span>No recorded changes</span>
        )}
        {edited && (
          <span data-testid="event-edited">
            Last edited by <span className="usr">{edited.actor.name}</span> ·{' '}
            {historyTime(edited.ts)} UTC
          </span>
        )}
        <span className="sp" />
        <button
          type="button"
          className="btn sm ghost"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          data-testid="event-history-toggle"
        >
          {open ? 'Hide history' : 'History'}
        </button>
      </div>
      {open && (
        <>
          <HistoryTable
            items={hist.items}
            state={state}
            action={(it) =>
              canEdit &&
              revertable(it) &&
              (armed === it.seq ? (
                <span className="inline">
                  <button
                    type="button"
                    className="btn sm mag"
                    onClick={() => revert(it)}
                    data-testid="revert-confirm"
                  >
                    Revert #{it.seq}
                  </button>
                  <button type="button" className="btn sm ghost" onClick={() => setArmed(null)}>
                    Keep
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  className="btn sm ghost"
                  onClick={() => setArmed(it.seq)}
                  data-testid="revert"
                >
                  Revert
                </button>
              ))
            }
          />
          {hist.more && (
            <div style={{ padding: 8, textAlign: 'center' }}>
              <button
                type="button"
                className="btn sm ghost"
                onClick={loadOlder}
                disabled={loadingOlder}
              >
                Load older
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
