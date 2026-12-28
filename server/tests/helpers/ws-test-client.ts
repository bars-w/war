import { WebSocket, type ClientOptions, type RawData } from 'ws';

export type JsonObject = Record<string, unknown>;

export interface CloseInfo {
  readonly code: number;
  readonly reason: string;
}

interface MessageWaiter {
  readonly predicate: (message: JsonObject) => boolean;
  readonly resolve: (message: JsonObject) => void;
  readonly reject: (error: Error) => void;
  readonly timer: NodeJS.Timeout;
}

interface CloseWaiter {
  readonly resolve: (info: CloseInfo) => void;
  readonly reject: (error: Error) => void;
  readonly timer: NodeJS.Timeout;
}

function rawDataToString(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');
  return data.toString('utf8');
}

/** Small real-ws client with an ordered inbox and predicates for integration tests. */
export class WsTestClient {
  readonly socket: WebSocket;
  private readonly inbox: JsonObject[] = [];
  private readonly messageWaiters: MessageWaiter[] = [];
  private readonly closeWaiters: CloseWaiter[] = [];
  private closeInfo: CloseInfo | null = null;

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.on('message', (data: RawData, isBinary: boolean) => {
      if (isBinary) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawDataToString(data));
      } catch {
        return;
      }
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return;
      this.deliver(parsed as JsonObject);
    });
    socket.on('close', (code: number, reason: Buffer) => {
      this.closeInfo = { code, reason: reason.toString('utf8') };
      const pendingMessages = this.messageWaiters.splice(0);
      for (const waiter of pendingMessages) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error(`socket closed (${code}) while waiting for a message`));
      }
      const pendingCloses = this.closeWaiters.splice(0);
      for (const waiter of pendingCloses) {
        clearTimeout(waiter.timer);
        waiter.resolve(this.closeInfo);
      }
    });
    socket.on('error', () => {
      // The observable result is the close event; tests assert close codes.
    });
  }

  static async connect(url: string, options?: ClientOptions): Promise<WsTestClient> {
    const socket = new WebSocket(url, options);
    const client = new WsTestClient(socket);
    await new Promise<void>((resolve, reject) => {
      const onOpen = (): void => {
        socket.off('error', onError);
        resolve();
      };
      const onError = (error: Error): void => {
        socket.off('open', onOpen);
        reject(error);
      };
      socket.once('open', onOpen);
      socket.once('error', onError);
    });
    return client;
  }

  private deliver(message: JsonObject): void {
    const index = this.messageWaiters.findIndex((waiter) => waiter.predicate(message));
    if (index >= 0) {
      const [waiter] = this.messageWaiters.splice(index, 1);
      if (waiter !== undefined) {
        clearTimeout(waiter.timer);
        waiter.resolve(message);
        return;
      }
    }
    this.inbox.push(message);
  }

  sendJson(payload: unknown): void {
    this.socket.send(JSON.stringify(payload));
  }

  sendRaw(payload: string | Buffer): void {
    this.socket.send(payload);
  }

  next(predicate: (message: JsonObject) => boolean, timeoutMs = 2000): Promise<JsonObject> {
    const index = this.inbox.findIndex(predicate);
    if (index >= 0) {
      const [message] = this.inbox.splice(index, 1);
      if (message !== undefined) return Promise.resolve(message);
    }
    if (this.closeInfo !== null) {
      return Promise.reject(new Error(`socket already closed (${this.closeInfo.code})`));
    }
    return new Promise<JsonObject>((resolve, reject) => {
      const timer = setTimeout(() => {
        const waiterIndex = this.messageWaiters.findIndex((waiter) => waiter.timer === timer);
        if (waiterIndex >= 0) this.messageWaiters.splice(waiterIndex, 1);
        reject(new Error(`timed out after ${timeoutMs}ms waiting for WebSocket message`));
      }, timeoutMs);
      this.messageWaiters.push({ predicate, resolve, reject, timer });
    });
  }

  nextType(type: string, timeoutMs = 2000): Promise<JsonObject> {
    return this.next((message) => message.type === type, timeoutMs);
  }

  /** Waits, then asserts that no queued message of this type arrived. */
  async expectNoType(type: string, waitMs = 80): Promise<void> {
    await new Promise<void>((resolve) => setTimeout(resolve, waitMs));
    const unexpected = this.inbox.find((message) => message.type === type);
    if (unexpected !== undefined) {
      throw new Error(`unexpected queued message of type ${type}: ${JSON.stringify(unexpected)}`);
    }
  }

  queuedTypes(): string[] {
    return this.inbox.map((message) => String(message.type));
  }

  async waitClose(timeoutMs = 2000): Promise<CloseInfo> {
    if (this.closeInfo !== null) return this.closeInfo;
    return new Promise<CloseInfo>((resolve, reject) => {
      const timer = setTimeout(() => {
        const waiterIndex = this.closeWaiters.findIndex((waiter) => waiter.timer === timer);
        if (waiterIndex >= 0) this.closeWaiters.splice(waiterIndex, 1);
        reject(new Error(`timed out after ${timeoutMs}ms waiting for WebSocket close`));
      }, timeoutMs);
      this.closeWaiters.push({ resolve, reject, timer });
    });
  }

  get closed(): boolean {
    return this.closeInfo !== null;
  }

  terminate(): void {
    this.socket.terminate();
  }
}
