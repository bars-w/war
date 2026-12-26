export interface PlatformAdapter {
  init(): Promise<void>;
  ready(): void;
  storage: Pick<Storage, "getItem" | "setItem">;
  lifecycle: { onPause(handler: () => void): () => void };
  fullscreen: {
    toggle(): Promise<void>;
    onChange(handler: (active: boolean) => void): void;
  };
  capabilities: {
    ads: boolean;
    payments: boolean;
    auth: boolean;
    fullscreen: boolean;
  };
  ads?: { show(): Promise<void> };
  payments?: { purchase(id: string): Promise<boolean> };
  auth?: { login(): Promise<string> };
}
