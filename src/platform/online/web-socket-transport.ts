/**
 * Standard WebSocket adapter implementing the pure OnlineTransport port.
 * Works with the browser/Node global WebSocket or an injected constructor
 * (unit tests, alternative runtimes); production code never imports `ws`.
 */
import type {
  OnlineTransport,
  OnlineTransportCloseEvent,
  OnlineTransportErrorEvent,
  OnlineTransportFactory,
  OnlineTransportStatus,
} from '../../features/online/transport';

export interface WebSocketLike {
  readonly readyState: number;
  onopen: ((event?: unknown) => void) | null;
  onmessage: ((event?: { readonly data?: unknown }) => void) | null;
  onclose:
    | ((event?: { readonly code?: unknown; readonly reason?: unknown; readonly wasClean?: unknown }) => void)
    | null;
  onerror: ((event?: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

/** Constructor shape kept DOM-free; any standard-compatible WebSocket class fits. */
export type WebSocketConstructor = new (url: string) => unknown;

export interface WebSocketTransportOptions {
  /** Injected WebSocket class; defaults to the platform global constructor. */
  readonly WebSocketCtor?: WebSocketConstructor;
}

function defaultWebSocketConstructor(): WebSocketConstructor {
  const candidate: unknown = Reflect.get(globalThis, 'WebSocket');
  if (typeof candidate !== 'function') {
    throw new Error('WebSocket is not available in this runtime');
  }
  return candidate as unknown as WebSocketConstructor;
}

function mapReadyState(readyState: number): OnlineTransportStatus {
  switch (readyState) {
    case 0:
      return 'connecting';
    case 1:
      return 'open';
    case 2:
      return 'closing';
    case 3:
      return 'closed';
    default:
      return 'closed';
  }
}

interface TransportListeners {
  readonly open: Set<() => void>;
  readonly message: Set<(data: string) => void>;
  readonly close: Set<(event: OnlineTransportCloseEvent) => void>;
  readonly error: Set<(event: OnlineTransportErrorEvent) => void>;
}

/** Thin, defensive wrapper over one standard WebSocket instance. */
export class WebSocketTransport implements OnlineTransport {
  private readonly socket: WebSocketLike;
  private readonly listeners: TransportListeners = {
    open: new Set(),
    message: new Set(),
    close: new Set(),
    error: new Set(),
  };
  private handlerDetached = false;
  private disposed = false;
  private closeRequested = false;
  private closeDelivered = false;

  constructor(url: string, options: WebSocketTransportOptions = {}) {
    const WebSocketImpl = options.WebSocketCtor ?? defaultWebSocketConstructor();
    const candidate = new WebSocketImpl(url);
    if (typeof candidate !== 'object' || candidate === null) {
      throw new Error('WebSocket constructor did not return an object');
    }
    this.socket = candidate as WebSocketLike;
    this.attachSocketHandlers();
  }

  get status(): OnlineTransportStatus {
    if (this.disposed || this.closeDelivered) return 'closed';
    const mapped = mapReadyState(this.socket.readyState);
    if (this.closeRequested && mapped !== 'closed') return 'closing';
    return mapped;
  }

  onOpen(listener: () => void): () => void {
    this.listeners.open.add(listener);
    return () => {
      this.listeners.open.delete(listener);
    };
  }

  onMessage(listener: (data: string) => void): () => void {
    this.listeners.message.add(listener);
    return () => {
      this.listeners.message.delete(listener);
    };
  }

  onClose(listener: (event: OnlineTransportCloseEvent) => void): () => void {
    this.listeners.close.add(listener);
    return () => {
      this.listeners.close.delete(listener);
    };
  }

  onError(listener: (event: OnlineTransportErrorEvent) => void): () => void {
    this.listeners.error.add(listener);
    return () => {
      this.listeners.error.delete(listener);
    };
  }

  send(data: string): boolean {
    if (
      this.disposed ||
      this.closeDelivered ||
      this.handlerDetached ||
      this.status !== 'open' ||
      typeof data !== 'string'
    ) {
      return false;
    }
    try {
      this.socket.send(data);
      return true;
    } catch {
      return false;
    }
  }

  close(code = 1000, reason = ''): void {
    if (this.disposed || this.closeDelivered) return;
    const readyState = this.socket.readyState;
    if (readyState === 2 || readyState === 3) return;
    this.closeRequested = true;
    try {
      this.socket.close(code, reason);
    } catch {
      // The close event (or dispose) owns final cleanup; never throw to the UI.
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.detachSocketHandlers();
    this.clearListeners();
    if (!this.closeDelivered) {
      const readyState = this.socket.readyState;
      if (readyState === 0 || readyState === 1) {
        this.closeRequested = true;
        try {
          this.socket.close(1000, 'client_dispose');
        } catch {
          // Already unusable; handlers are detached and the wrapper is closed.
        }
      }
    }
  }

  private attachSocketHandlers(): void {
    this.socket.onopen = () => {
      if (this.handlerDetached || this.closeDelivered) return;
      this.emitOpen();
    };
    this.socket.onmessage = (event) => {
      if (this.handlerDetached || this.closeDelivered) return;
      const data = event?.data;
      if (typeof data !== 'string') return;
      this.emitMessage(data);
    };
    this.socket.onerror = () => {
      if (this.handlerDetached || this.closeDelivered) return;
      this.emitError({ message: 'WebSocket transport error' });
    };
    this.socket.onclose = (event) => {
      if (this.handlerDetached || this.closeDelivered) return;
      this.closeDelivered = true;
      const code = typeof event?.code === 'number' && Number.isFinite(event.code) ? event.code : 1006;
      const reason = typeof event?.reason === 'string' ? event.reason.slice(0, 123) : '';
      const wasClean = event?.wasClean === true;
      this.detachSocketHandlers();
      this.emitClose({ code, reason, wasClean });
      this.clearListeners();
    };
  }

  private detachSocketHandlers(): void {
    this.handlerDetached = true;
    this.socket.onopen = null;
    this.socket.onmessage = null;
    this.socket.onclose = null;
    this.socket.onerror = null;
  }

  private clearListeners(): void {
    this.listeners.open.clear();
    this.listeners.message.clear();
    this.listeners.close.clear();
    this.listeners.error.clear();
  }

  private emitOpen(): void {
    for (const listener of [...this.listeners.open]) {
      try {
        listener();
      } catch {
        // Isolate UI/listener failures from the socket callback.
      }
    }
  }

  private emitMessage(data: string): void {
    for (const listener of [...this.listeners.message]) {
      try {
        listener(data);
      } catch {
        // Isolate UI/listener failures from the socket callback.
      }
    }
  }

  private emitError(event: OnlineTransportErrorEvent): void {
    for (const listener of [...this.listeners.error]) {
      try {
        listener(event);
      } catch {
        // Isolate UI/listener failures from the socket callback.
      }
    }
  }

  private emitClose(event: OnlineTransportCloseEvent): void {
    for (const listener of [...this.listeners.close]) {
      try {
        listener(event);
      } catch {
        // Isolate UI/listener failures from the socket callback.
      }
    }
  }
}

export function webSocketTransportFactory(options: WebSocketTransportOptions = {}): OnlineTransportFactory {
  return (url: string) => new WebSocketTransport(url, options);
}
