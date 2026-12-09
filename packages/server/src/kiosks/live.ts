/**
 * The live side of kiosks: which screen each kiosk is on, held in memory and shared by every
 * screen showing it and everyone controlling it. The server keeps the clock, so two screens
 * paired to one kiosk stay in step and a controller sees what the room sees. A restart starts
 * each kiosk over at its first screen.
 */
import {
  advanceKiosk,
  applyKioskAction,
  initialKioskLive,
  rescheduleKiosk,
  type Kiosk,
  type KioskAction,
  type KioskLive,
  type KioskScreen,
  type ServerMessage,
} from '@midden/core';

export interface KioskWatcher {
  /** The socket's client id. */
  id: string;
  role: 'player' | 'controller';
  /** Set when the watcher is a paired screen, so revoking it can disconnect it. */
  deviceId: string | null;
  send(msg: ServerMessage): void;
  close(): void;
}

interface Room {
  live: KioskLive;
  screens: KioskScreen[];
  watchers: Map<string, KioskWatcher>;
  timer: ReturnType<typeof setTimeout> | null;
}

export class KioskHub {
  private readonly rooms = new Map<string, Room>();

  constructor(private readonly now: () => number = Date.now) {}

  private room(kiosk: Kiosk): Room {
    let r = this.rooms.get(kiosk.id);
    if (!r) {
      r = {
        live: initialKioskLive(kiosk.config.screens, this.now()),
        screens: kiosk.config.screens,
        watchers: new Map(),
        timer: null,
      };
      this.rooms.set(kiosk.id, r);
    }
    return r;
  }

  /** The live state, starting the kiosk if nobody has looked at it yet. */
  state(kiosk: Kiosk): KioskLive {
    return this.room(kiosk).live;
  }

  watch(kiosk: Kiosk, w: KioskWatcher): void {
    const r = this.room(kiosk);
    const wasIdle = r.watchers.size === 0;
    r.watchers.set(w.id, w);
    // Nobody was watching, so the clock was stopped: give the current screen its full time.
    if (wasIdle) r.live = rescheduleKiosk(r.live, r.screens, this.now());
    this.publish(kiosk.id, r);
  }

  unwatch(kioskId: string, watcherId: string): void {
    const r = this.rooms.get(kioskId);
    if (!r?.watchers.delete(watcherId)) return;
    this.publish(kioskId, r);
  }

  /** A socket closed: leave every kiosk it watched. */
  leaveAll(watcherId: string): void {
    for (const id of this.rooms.keys()) this.unwatch(id, watcherId);
  }

  control(
    kiosk: Kiosk,
    action: KioskAction,
    local: boolean,
  ): { ok: true } | { ok: false; message: string } {
    const r = this.room(kiosk);
    const res = applyKioskAction(r.live, action, r.screens, this.now(), local);
    if (!res.ok) return res;
    r.live = res.live;
    this.publish(kiosk.id, r);
    return { ok: true };
  }

  /** The kiosk was edited (or deleted, with null): tell its watchers and re-time it. */
  configChanged(kioskId: string, kiosk: Kiosk | null): void {
    const r = this.rooms.get(kioskId);
    if (!r) return;
    for (const w of r.watchers.values()) w.send({ t: 'kiosk.config', kioskId, kiosk });
    if (!kiosk) {
      if (r.timer) clearTimeout(r.timer);
      this.rooms.delete(kioskId);
      return;
    }
    r.screens = kiosk.config.screens;
    r.live = rescheduleKiosk(r.live, r.screens, this.now());
    this.publish(kioskId, r);
  }

  /** A paired screen was revoked: disconnect it now rather than at its next request. */
  dropDevice(deviceId: string): void {
    for (const r of this.rooms.values())
      for (const w of r.watchers.values()) if (w.deviceId === deviceId) w.close();
  }

  closeAll(): void {
    for (const r of this.rooms.values()) if (r.timer) clearTimeout(r.timer);
    this.rooms.clear();
  }

  private publish(kioskId: string, r: Room): void {
    r.live = {
      ...r.live,
      players: [...r.watchers.values()].filter((w) => w.role === 'player').length,
    };
    const msg: ServerMessage = { t: 'kiosk.state', kioskId, live: r.live };
    for (const w of r.watchers.values()) w.send(msg);
    this.schedule(kioskId, r);
  }

  /** Run the screen clock only while someone is watching. */
  private schedule(kioskId: string, r: Room): void {
    if (r.timer) clearTimeout(r.timer);
    r.timer = null;
    if (!r.watchers.size || !r.live.endsAt) return;
    const wait = Math.max(0, Date.parse(r.live.endsAt) - this.now());
    r.timer = setTimeout(() => {
      r.timer = null;
      r.live = advanceKiosk(r.live, r.screens, this.now());
      this.publish(kioskId, r);
    }, wait);
    r.timer.unref?.();
  }
}
