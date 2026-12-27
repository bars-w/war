export interface LocalizationPort {
  getLocale(): string;
  translate(key: string, params?: Readonly<Record<string, string | number>>): string;
}

export interface AnalyticsPort {
  track(eventName: string, properties?: Readonly<Record<string, string | number | boolean>>): void;
}

export type ShareOutcome = 'shared' | 'cancelled' | 'unavailable' | 'failed';

export interface SharingPort {
  share(payload: {
    readonly title: string;
    readonly text: string;
    readonly url?: string;
  }): Promise<ShareOutcome>;
}
