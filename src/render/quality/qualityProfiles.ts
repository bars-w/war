import profiles from '../../../config/quality/profiles.json';

export type ConcreteQuality = 'low' | 'medium' | 'high' | 'ultra';
export type QualityRequested = ConcreteQuality | 'auto';
export type QualityMode = QualityRequested;

export interface QualitySettings {
  readonly label: string;
  readonly maxPixelRatio: number;
  readonly renderScale: number;
  readonly shadowMapSize: number;
  readonly shadowRange: number;
  readonly particles: number;
  readonly anisotropy: number;
  readonly floraDetail: number;
  readonly glowScale: number;
  readonly starDensity: number;
}

export const QUALITY_ORDER: readonly ConcreteQuality[] = ['low', 'medium', 'high', 'ultra'];
export const QUALITY_REQUESTS: readonly QualityRequested[] = ['auto', 'low', 'medium', 'high', 'ultra'];
export const QUALITY_PROFILES: Readonly<Record<ConcreteQuality, QualitySettings>> = profiles;

export function isQualityRequested(value: unknown): value is QualityRequested {
  return typeof value === 'string' && (QUALITY_REQUESTS as readonly string[]).includes(value);
}

export function isConcreteQuality(value: unknown): value is ConcreteQuality {
  return typeof value === 'string' && (QUALITY_ORDER as readonly string[]).includes(value);
}

export function profileSettings(profile: ConcreteQuality): QualitySettings {
  return QUALITY_PROFILES[profile];
}

export function adjacentQuality(profile: ConcreteQuality, direction: -1 | 1): ConcreteQuality {
  const index = QUALITY_ORDER.indexOf(profile);
  const next = Math.min(QUALITY_ORDER.length - 1, Math.max(0, index + direction));
  return QUALITY_ORDER[next] ?? profile;
}
