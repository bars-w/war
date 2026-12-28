/**
 * Transport port consumed by OnlineMatchClient. It is deliberately tiny and
 * DOM-free: browser/WebSocket or future Playgama adapters live in platform/**
 * and are injected by the composition root.
 */
export type OnlineTransportStatus = 'connecting' | 'open' | 'closing' | 'closed';

export interface OnlineTransportCloseEvent {
  readonly code: number;
  readonly reason: string;
  readonly wasClean: boolean;
}

export interface OnlineTransportErrorEvent {
  /** Generic transport-level description; never contains ticket/session tokens. */
  readonly message: string;
}

export interface OnlineTransport {
  readonly status: OnlineTransportStatus;
  onOpen(listener: () => void): () => void;
  onMessage(listener: (data: string) => void): () => void;
  onClose(listener: (event: OnlineTransportCloseEvent) => void): () => void;
  onError(listener: (event: OnlineTransportErrorEvent) => void): () => void;
  /** Sends one text frame. Returns false when not open or when the socket rejects it. */
  send(data: string): boolean;
  close(code?: number, reason?: string): void;
  /** Idempotent: removes socket handlers, clears listeners and closes the socket. */
  dispose(): void;
}

export type OnlineTransportFactory = (url: string) => OnlineTransport;
