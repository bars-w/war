import { describe, expect, it } from 'vitest';

import type { OnlineTransportCloseEvent, OnlineTransportErrorEvent } from '../../features/online/transport';
import { WebSocketTransport, webSocketTransportFactory, type WebSocketLike } from './web-socket-transport';

type MessageHandler = ((event?: { readonly data?: unknown }) => void) | null;
type CloseHandler =
  | ((event?: { readonly code?: unknown; readonly reason?: unknown; readonly wasClean?: unknown }) => void)
  | null;
type ErrorHandler = ((event: unknown) => void) | null;
type OpenHandler = ((event: unknown) => void) | null;

class FakeWebSocket implements WebSocketLike {
  static instances: FakeWebSocket[] = [];
  readonly url: string;
  readyState = 0;
  onopen: OpenHandler = null;
  onmessage: MessageHandler = null;
  onclose: CloseHandler = null;
  onerror: ErrorHandler = null;
  readonly sent: string[] = [];
  readonly closeCalls: Array<{ readonly code: number | undefined; readonly reason: string | undefined }> = [];
  throwOnSend = false;
  throwOnClose = false;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(data: string): void {
    if (this.throwOnSend) throw new Error('send failed');
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.closeCalls.push({ code, reason });
    if (this.throwOnClose) throw new Error('close failed');
    if (this.readyState === 0 || this.readyState === 1) this.readyState = 2;
  }

  emitOpen(): void {
    this.readyState = 1;
    this.onopen?.({ type: 'open' });
  }

  emitMessage(data: unknown): void {
    this.onmessage?.({ data });
  }

  emitError(): void {
    this.onerror?.({ type: 'error' });
  }

  emitClose(code = 1000, reason = '', wasClean = true): void {
    this.readyState = 3;
    this.onclose?.({ code, reason, wasClean });
  }
}

FakeWebSocket.instances = [];
const FakeConstructor = FakeWebSocket as unknown as new (url: string) => unknown;

function create(): { socket: FakeWebSocket; transport: WebSocketTransport } {
  FakeWebSocket.instances = [];
  const transport = new WebSocketTransport('ws://127.0.0.1:8787/ws', {
    WebSocketCtor: FakeConstructor,
  });
  const socket = FakeWebSocket.instances[0];
  if (socket === undefined) throw new Error('fake socket was not constructed');
  return { socket, transport };
}

describe('WebSocketTransport', () => {
  it('constructs the injected socket with the URL and maps lifecycle status', () => {
    const { socket, transport } = create();
    expect(socket.url).toBe('ws://127.0.0.1:8787/ws');
    expect(transport.status).toBe('connecting');
    socket.emitOpen();
    expect(transport.status).toBe('open');
    socket.emitClose(1000, 'done', true);
    expect(transport.status).toBe('closed');
  });

  it('delivers open, text messages, error and close through subscriptions', () => {
    const { socket, transport } = create();
    const events: string[] = [];
    let errorEvent: OnlineTransportErrorEvent | null = null;
    let closeEvent: OnlineTransportCloseEvent | null = null;
    transport.onOpen(() => events.push('open'));
    transport.onMessage((data) => events.push(`message:${data}`));
    transport.onError((event) => {
      errorEvent = event;
      events.push('error');
    });
    transport.onClose((event) => {
      closeEvent = event;
      events.push('close');
    });

    socket.emitOpen();
    socket.emitMessage('{"type":"pong"}');
    socket.emitMessage('plain text');
    socket.emitError();
    socket.emitClose(1008, 'auth_failed', true);

    expect(events).toEqual(['open', 'message:{"type":"pong"}', 'message:plain text', 'error', 'close']);
    expect(errorEvent).toEqual({ message: 'WebSocket transport error' });
    expect(closeEvent).toEqual({ code: 1008, reason: 'auth_failed', wasClean: true });
  });

  it('ignores binary/non-text frames without crashing', () => {
    const { socket, transport } = create();
    const messages: string[] = [];
    transport.onMessage((data) => messages.push(data));
    socket.emitOpen();
    socket.emitMessage(new Uint8Array([1, 2, 3]));
    socket.emitMessage(new ArrayBuffer(4));
    socket.emitMessage(undefined);
    socket.emitMessage({ data: 'nested' });
    expect(messages).toEqual([]);
    socket.emitMessage('text');
    expect(messages).toEqual(['text']);
  });

  it('sends only open text frames and catches socket send failures', () => {
    const { socket, transport } = create();
    expect(transport.send('before-open')).toBe(false);
    expect(socket.sent).toEqual([]);

    socket.emitOpen();
    expect(transport.send('frame-1')).toBe(true);
    expect(socket.sent).toEqual(['frame-1']);

    expect(transport.send(42 as unknown as string)).toBe(false);
    socket.throwOnSend = true;
    expect(transport.send('throws')).toBe(false);
    socket.throwOnSend = false;
    expect(socket.sent).toEqual(['frame-1']);
  });

  it('unsubscribes individual listeners without affecting others', () => {
    const { socket, transport } = create();
    const a: string[] = [];
    const b: string[] = [];
    const offA = transport.onMessage((data) => a.push(data));
    const offB = transport.onMessage((data) => b.push(data));
    socket.emitOpen();
    offA();
    socket.emitMessage('one');
    offB();
    socket.emitMessage('two');
    expect(a).toEqual([]);
    expect(b).toEqual(['one']);
  });

  it('isolates a throwing listener from socket callbacks and other listeners', () => {
    const { socket, transport } = create();
    const seen: string[] = [];
    transport.onMessage(() => {
      throw new Error('listener failure');
    });
    transport.onMessage((data) => seen.push(data));
    socket.emitOpen();
    expect(() => {
      socket.emitMessage('still-delivered');
    }).not.toThrow();
    expect(seen).toEqual(['still-delivered']);
  });

  it('closes once, reports closing until the close event and tolerates close errors', () => {
    const { socket, transport } = create();
    socket.emitOpen();
    transport.close(1000, 'client_leave');
    expect(socket.closeCalls).toEqual([{ code: 1000, reason: 'client_leave' }]);
    expect(transport.status).toBe('closing');
    transport.close(1001, 'second');
    expect(socket.closeCalls).toHaveLength(1);
    expect(transport.send('during-close')).toBe(false);
    socket.emitClose(1000, 'client_leave', true);
    expect(transport.status).toBe('closed');
    transport.close();
    expect(socket.closeCalls).toHaveLength(1);

    const second = create();
    second.socket.throwOnClose = true;
    expect(() => second.transport.close()).not.toThrow();
    expect(second.socket.closeCalls).toHaveLength(1);
  });

  it('closes a connecting socket and falls back to a default close reason safely', () => {
    const { socket, transport } = create();
    transport.close();
    expect(socket.closeCalls).toEqual([{ code: 1000, reason: '' }]);
    expect(transport.status).toBe('closing');
  });

  it('delivers close only once and clears subscriptions after close', () => {
    const { socket, transport } = create();
    const closes: OnlineTransportCloseEvent[] = [];
    const messages: string[] = [];
    transport.onClose((event) => closes.push(event));
    transport.onMessage((data) => messages.push(data));
    socket.emitOpen();
    socket.emitClose(1006, '', false);
    socket.emitClose(1006, '', false);
    socket.emitMessage('late');
    expect(closes).toEqual([{ code: 1006, reason: '', wasClean: false }]);
    expect(messages).toEqual([]);
    expect(socket.onclose).toBeNull();
    expect(transport.send('after-close')).toBe(false);
  });

  it('dispose is idempotent, closes an open socket, detaches handlers and clears listeners', () => {
    const { socket, transport } = create();
    const events: string[] = [];
    transport.onOpen(() => events.push('open'));
    transport.onMessage(() => events.push('message'));
    transport.onClose(() => events.push('close'));
    transport.onError(() => events.push('error'));
    socket.emitOpen();

    transport.dispose();
    expect(socket.closeCalls).toEqual([{ code: 1000, reason: 'client_dispose' }]);
    expect(socket.onopen).toBeNull();
    expect(socket.onmessage).toBeNull();
    expect(socket.onclose).toBeNull();
    expect(socket.onerror).toBeNull();
    expect(transport.status).toBe('closed');
    socket.emitMessage('after-dispose');
    socket.emitError();
    socket.emitClose();
    expect(events).toEqual(['open']);

    transport.dispose();
    expect(socket.closeCalls).toHaveLength(1);
  });

  it('dispose after a remote close does not call close again and handles a closing socket', () => {
    const first = create();
    first.socket.emitOpen();
    first.socket.emitClose(1000, '', true);
    first.transport.dispose();
    expect(first.socket.closeCalls).toHaveLength(0);

    const second = create();
    second.socket.emitOpen();
    second.transport.close();
    second.transport.dispose();
    expect(second.socket.closeCalls).toHaveLength(1);
    expect(second.socket.onclose).toBeNull();
  });

  it('provided factory creates a fresh wrapper per call', () => {
    FakeWebSocket.instances = [];
    const factory = webSocketTransportFactory({ WebSocketCtor: FakeConstructor });
    const first = factory('ws://one.test/ws');
    const second = factory('ws://two.test/ws');
    expect(first).not.toBe(second);
    expect(FakeWebSocket.instances.map((socket) => socket.url)).toEqual([
      'ws://one.test/ws',
      'ws://two.test/ws',
    ]);
    first.dispose();
    second.dispose();
  });
});
