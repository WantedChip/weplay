import { ServerEventSchema, type ClientEvent, type ServerEvent } from '../shared/events';
import type { ConnectionRole } from '../shared/types';

export type SocketConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

export interface WePlaySocketOptions {
  venueSlug: string;
  role: ConnectionRole;
  token?: string | null;
  onEvent: (event: ServerEvent) => void;
  onStateChange: (state: SocketConnectionState) => void;
}

export class WePlaySocketClient {
  private readonly options: WePlaySocketOptions;
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private closedManually = false;

  constructor(options: WePlaySocketOptions) {
    this.options = options;
    this.connect();
  }

  private buildUrl(): string {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const params = new URLSearchParams({ role: this.options.role });
    if (this.options.token) {
      params.set('token', this.options.token);
    }
    return `${protocol}//${window.location.host}/parties/venue-room/${encodeURIComponent(
      this.options.venueSlug
    )}?${params.toString()}`;
  }

  private connect(): void {
    if (this.closedManually) return;
    this.options.onStateChange(this.reconnectAttempt === 0 ? 'connecting' : 'reconnecting');

    const socket = new WebSocket(this.buildUrl());
    this.ws = socket;

    socket.addEventListener('open', () => {
      if (this.ws !== socket) return;
      this.reconnectAttempt = 0;
      this.options.onStateChange('connected');
    });

    socket.addEventListener('message', (msg) => {
      if (this.ws !== socket) return;
      try {
        const raw = JSON.parse(String(msg.data));
        const parsed = ServerEventSchema.safeParse(raw);
        if (parsed.success) {
          this.options.onEvent(parsed.data);
        }
      } catch {
        // Ignore malformed non-JSON frames
      }
    });

    socket.addEventListener('close', () => {
      if (this.ws !== socket) return;
      this.ws = null;
      if (this.closedManually) {
        this.options.onStateChange('disconnected');
        return;
      }
      this.scheduleReconnect();
    });

    socket.addEventListener('error', () => {
      // Close event handles reconnect scheduling
    });
  }

  private scheduleReconnect(): void {
    if (this.closedManually) return;
    this.reconnectAttempt += 1;
    const delayMs = Math.min(8000, 1000 * 2 ** (this.reconnectAttempt - 1));
    this.options.onStateChange('reconnecting');
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delayMs);
  }

  public send(event: ClientEvent): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.ws.send(JSON.stringify(event));
    return true;
  }

  public disconnect(): void {
    this.closedManually = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.options.onStateChange('disconnected');
  }
}
