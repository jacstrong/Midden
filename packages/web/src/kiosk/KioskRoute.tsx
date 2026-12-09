/**
 * `#/kiosk/<id>`: a kiosk on this screen under your own session (a second monitor).
 * `#/kiosk`: a screen paired to a kiosk, or one waiting to be paired by code.
 */
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { Player } from './Player';
import './kiosk.css';

type DeviceState =
  { kind: 'checking' } | { kind: 'paired'; kioskId: string } | { kind: 'unpaired' };

export default function KioskRoute({ kioskId }: { kioskId: string | null }) {
  if (kioskId) return <Player kioskId={kioskId} device={false} />;
  return <DeviceKiosk />;
}

function DeviceKiosk() {
  const [state, setState] = useState<DeviceState>({ kind: 'checking' });
  const check = useCallback(() => {
    api<{ kioskId: string }>('GET', '/api/kiosk/device')
      .then((r) => setState({ kind: 'paired', kioskId: r.kioskId }))
      .catch(() => setState({ kind: 'unpaired' }));
  }, []);
  useEffect(check, [check]);

  // A paired screen notices being unpaired (or pairing being turned off) within a minute.
  useEffect(() => {
    if (state.kind !== 'paired') return;
    const id = setInterval(() => {
      api('GET', '/api/kiosk/device').catch((err: unknown) => {
        if (err instanceof ApiError && err.status === 401) setState({ kind: 'unpaired' });
      });
    }, 60_000);
    return () => clearInterval(id);
  }, [state.kind]);

  if (state.kind === 'checking') return <div className="kiosk-msg">Loading…</div>;
  if (state.kind === 'paired')
    return (
      <Player kioskId={state.kioskId} device onUnpaired={() => setState({ kind: 'unpaired' })} />
    );
  return <PairScreen onPaired={check} />;
}

type Pairing =
  | { kind: 'starting' }
  | { kind: 'off' }
  | { kind: 'waiting'; code: string; expiresAt: string }
  | { kind: 'error'; message: string };

/** Shows a code for someone to enter on the Kiosks page, and waits for it to be used. */
function PairScreen({ onPaired }: { onPaired: () => void }) {
  const [p, setP] = useState<Pairing>({ kind: 'starting' });
  const begin = useCallback(() => {
    api<{ code: string; expiresAt: string }>('POST', '/api/kiosk/pair')
      .then((r) => setP({ kind: 'waiting', code: r.code, expiresAt: r.expiresAt }))
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.code === 'pairing_off') setP({ kind: 'off' });
        else
          setP({ kind: 'error', message: err instanceof Error ? err.message : 'Could not start' });
      });
  }, []);
  useEffect(begin, [begin]);
  const start = useCallback(() => {
    setP({ kind: 'starting' });
    begin();
  }, [begin]);

  useEffect(() => {
    if (p.kind !== 'waiting') return;
    const id = setInterval(() => {
      api<{ state: 'waiting' | 'paired' | 'expired' }>('GET', '/api/kiosk/pair')
        .then((r) => {
          if (r.state === 'paired') onPaired();
          else if (r.state === 'expired') start();
        })
        .catch(() => {});
    }, 3000);
    return () => clearInterval(id);
  }, [p.kind, onPaired, start]);

  return (
    <div className="kiosk-msg" data-testid="kiosk-pair">
      <div className="brand">
        <i className="dot" />
        <b>MIDDEN</b>
        <span>Kiosk</span>
      </div>
      {p.kind === 'starting' && <p>Getting a pairing code…</p>}
      {p.kind === 'off' && (
        <p>
          Kiosk pairing is turned off on this server. Sign in and open a kiosk from the Kiosks page
          instead, or ask an admin to turn pairing on.
        </p>
      )}
      {p.kind === 'error' && (
        <>
          <p>{p.message}</p>
          <button className="btn" onClick={start}>
            Try again
          </button>
        </>
      )}
      {p.kind === 'waiting' && (
        <>
          <p>
            To show a kiosk here, open Kiosks in Midden on another computer, pick the kiosk, and
            enter this code under “Pair a screen”:
          </p>
          <div className="pair-code" data-testid="pair-code">
            {p.code.slice(0, 3)}
            <span>–</span>
            {p.code.slice(3)}
          </div>
          <p className="dim">
            The code changes every 10 minutes. Nobody signs in on this screen; it shows only what
            the kiosk shows.
          </p>
        </>
      )}
      <a className="btn ghost" href="#/cases">
        Sign in instead
      </a>
    </div>
  );
}
