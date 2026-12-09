/**
 * The kiosk channel on the page's shared socket: follows one kiosk's live state, as the screen
 * showing it (player) or as someone controlling it (controller).
 */
import type { Kiosk, KioskAction, KioskDevice, KioskLive, ServerMessage } from '@midden/core';
import { SocketHub, type SocketChannel } from '../lib/socket';
import type { Banner } from '../components/ClassificationBanner';

/** GET /api/kiosks/:id */
export interface KioskView {
  kiosk: Kiosk;
  live: KioskLive;
  devices: KioskDevice[];
  banner: Banner | null;
}

export interface KioskListeners {
  state(live: KioskLive): void;
  config(kiosk: Kiosk | null): void;
  reject(message: string): void;
  connection(online: boolean): void;
}

export class KioskChannel implements SocketChannel {
  private readonly hub = SocketHub.shared();
  private closed = false;

  constructor(
    readonly kioskId: string,
    readonly role: 'player' | 'controller',
    private readonly on: KioskListeners,
  ) {
    this.hub.add(this);
  }

  onConnecting(): void {
    this.on.connection(false);
  }

  onOpen(): void {
    if (this.closed) return;
    this.on.connection(true);
    this.hub.send({ t: 'kiosk.watch', kioskId: this.kioskId, role: this.role });
  }

  onClose(): void {
    this.on.connection(false);
  }

  onMessage(m: ServerMessage): void {
    if (this.closed) return;
    if (m.t === 'kiosk.state' && m.kioskId === this.kioskId) this.on.state(m.live);
    else if (m.t === 'kiosk.config' && m.kioskId === this.kioskId) this.on.config(m.kiosk);
    else if (m.t === 'kiosk.reject' && m.kioskId === this.kioskId) this.on.reject(m.message);
  }

  control(action: KioskAction, local = false): void {
    this.hub.send({ t: 'kiosk.control', kioskId: this.kioskId, action, local });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.hub.send({ t: 'kiosk.unwatch', kioskId: this.kioskId });
    this.hub.remove(this);
  }
}
