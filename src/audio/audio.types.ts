// Narrow structural WebAudio and HTMLAudio contracts used by the legacy audio
// engine. Real browser nodes satisfy them; tests can inject small fakes.

export interface AudioParamLike {
  value: number;
  cancelScheduledValues(startTime: number): void;
  setTargetAtTime(target: number, startTime: number, timeConstant: number): void;
  setValueAtTime(value: number, startTime: number): void;
  exponentialRampToValueAtTime(value: number, endTime: number): void;
}

export interface AudioNodeLike {
  connect(destination: AudioNodeLike): void;
}

export interface GainLike extends AudioNodeLike {
  gain: AudioParamLike;
}

export interface BufferSourceLike extends AudioNodeLike {
  buffer: AudioBufferLike | null;
  loop: boolean;
  loopStart: number;
  loopEnd: number;
  playbackRate: AudioParamLike;
  start(when?: number, offset?: number, duration?: number): void;
  stop(when?: number): void;
}

export interface OscillatorLike extends AudioNodeLike {
  frequency: AudioParamLike;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface BiquadFilterLike extends AudioNodeLike {
  frequency: AudioParamLike;
  Q: AudioParamLike;
}

export interface StereoPannerLike extends AudioNodeLike {
  pan: AudioParamLike;
}

export interface CompressorLike extends AudioNodeLike {
  threshold: AudioParamLike;
  knee: AudioParamLike;
  ratio: AudioParamLike;
  attack: AudioParamLike;
  release: AudioParamLike;
}

export interface AudioBufferLike {
  getChannelData(channel: number): Float32Array;
}

export type MediaEventHandler = (this: GlobalEventHandlers, ev: Event) => unknown;

export interface MediaElementLike {
  src: string;
  readonly paused: boolean;
  readonly ended: boolean;
  readonly duration: number;
  readonly currentTime: number;
  ontimeupdate: MediaEventHandler | null;
  onended: MediaEventHandler | null;
  play(): Promise<void>;
  pause(): void;
}

export type MediaElementConstructor = new () => MediaElementLike;

export interface AudioContextLike {
  readonly currentTime: number;
  readonly state: AudioContextState;
  readonly destination: AudioNodeLike;
  createGain(): GainLike;
  createDynamicsCompressor(): CompressorLike;
  createBufferSource(): BufferSourceLike;
  createOscillator(): OscillatorLike;
  createBiquadFilter(): BiquadFilterLike;
  createStereoPanner?(): StereoPannerLike;
  createBuffer(numberOfChannels: number, length: number, sampleRate: number): AudioBufferLike;
  decodeAudioData(audioData: ArrayBuffer): Promise<AudioBufferLike>;
  createMediaElementSource(element: MediaElementLike): AudioNodeLike;
  resume(): Promise<void>;
  suspend(): Promise<void>;
  close?(): Promise<void>;
}

export interface PlayOptions {
  dx?: number;
  dy?: number;
  remote?: boolean;
  gain?: number;
  pan?: number;
  pitch?: number;
  menu?: boolean;
}

export interface Placement {
  pan: number;
  gain: number;
  cutoff: number;
}

export type MixerChannel = 'music' | 'sfx' | 'clicks';
export type MixerVolumes = Record<MixerChannel, number>;

/**
 * Independent reasons for temporarily silencing the whole mix without touching
 * the user's persisted mute preference: a fullscreen ad is running (`ad`) or
 * the host platform reported that game audio must be muted (`host`).
 */
export type AudioSuppressionReason = 'ad' | 'host';

export interface Mixer {
  readonly bus: Record<MixerChannel, GainLike>;
  readonly score: GainLike;
}

export interface EffectsMixer {
  readonly bus: Pick<Record<MixerChannel, GainLike>, 'clicks' | 'sfx'>;
  readonly score: GainLike;
}

export interface SoundEffects {
  play(name: string, options?: PlayOptions, time?: number): void;
  thrust(on: boolean, heavy?: boolean, time?: number): void;
}

export interface AudioSettingsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
