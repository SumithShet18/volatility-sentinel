import WebSocket from 'ws';
import type { Logger } from 'pino';
import { backoffDelay } from '@volsentry/messaging';
import { combinedStreamUrl } from './binance.js';

export interface StreamOptions {
  urls: readonly string[];
  symbols: readonly string[];
  rotateHours: number;
  log: Logger;
  onFrame: (raw: string, ingestTime: number) => void;
  onOpen: () => void;
  onDown: (reason: string) => void;
}

/**
 * Combined-stream WebSocket client with endpoint rotation, exponential
 * backoff and a periodic reconnect so a stale endpoint cannot pin the feed.
 */
export class BinanceStream {
  private socket: WebSocket | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private rotateTimer: NodeJS.Timeout | null = null;
  private stopped = false;
  private attempt = 0;
  private endpoint = 0;

  constructor(private readonly options: StreamOptions) {}

  start(): void {
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.clearTimers();
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.terminate();
      this.socket = null;
    }
  }

  get endpointIndex(): number {
    return this.endpoint;
  }

  private connect(): void {
    if (this.stopped) return;
    const base = this.options.urls[this.endpoint % this.options.urls.length];
    if (!base) return;

    const socket = new WebSocket(combinedStreamUrl(base, this.options.symbols));
    this.socket = socket;

    socket.on('open', () => {
      if (this.stopped || this.socket !== socket) return;
      this.attempt = 0;
      this.options.log.info({ endpoint: base }, 'binance websocket connected');
      this.options.onOpen();
      this.scheduleRotation(socket);
    });

    socket.on('message', (data) => {
      if (this.stopped || this.socket !== socket) return;
      this.options.onFrame(data.toString(), Date.now());
    });

    socket.on('error', (error) => {
      this.handleDown(socket, `error: ${error.message}`);
    });

    socket.on('close', (code) => {
      this.handleDown(socket, `close: ${code}`);
    });
  }

  private handleDown(socket: WebSocket, reason: string): void {
    if (this.socket !== socket) return;
    this.socket = null;
    this.clearRotation();
    this.options.onDown(reason);
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    const delay = backoffDelay(this.attempt, 500, 30_000);
    this.attempt += 1;
    this.options.log.warn({ delay, attempt: this.attempt }, 'binance websocket reconnecting');
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.endpoint = (this.endpoint + 1) % this.options.urls.length;
      this.connect();
    }, delay);
  }

  private scheduleRotation(socket: WebSocket): void {
    this.clearRotation();
    this.rotateTimer = setTimeout(() => {
      this.rotateTimer = null;
      this.options.log.info('rotating binance websocket endpoint');
      socket.terminate();
    }, this.options.rotateHours * 3_600_000);
  }

  private clearRotation(): void {
    if (this.rotateTimer) {
      clearTimeout(this.rotateTimer);
      this.rotateTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearRotation();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}
