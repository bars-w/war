#!/usr/bin/env node
// Original procedural composition for the Colossus encounter.
// Deterministic synthesis, no third-party samples. Stereo/mono 16-bit PCM WAV.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const out = resolve(root, 'public/assets/audio/iron-choir.wav');
const SR = 44100;
const BPM = 120;
const BEAT = 60 / BPM;
const SIXTEENTH = BEAT / 4;
const BAR = BEAT * 4;
const BARS = 16;
const LOOP = BAR * BARS;
const N = Math.round(SR * LOOP);
const mix = new Float32Array(N);
const TAU = Math.PI * 2;

function add(startSec, durationSec, render) {
  const start = Math.round(startSec * SR);
  const count = Math.round(durationSec * SR);
  for (let i = 0; i < count; i++) {
    mix[(start + i) % N] += render(i / SR, i);
  }
}
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const midi = (n) => 440 * 2 ** ((n - 69) / 12);
const hash = (n) => {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
};
const saw = (phase) => 2 * (phase - Math.floor(phase)) - 1;
const square = (phase) => (phase - Math.floor(phase) < 0.5 ? 1 : -1);

function kick(start, power = 1) {
  add(start, 0.36, (t) => {
    const freq = 44 + 105 * Math.exp(-t * 36);
    const phase = 44 * t + (105 / 36) * (1 - Math.exp(-36 * t));
    const click = Math.exp(-t * 240) * 0.12 * hash(Math.floor(t * SR) * 3.1 + 7);
    return (Math.sin(TAU * phase) * Math.exp(-t * 11) + click) * 0.92 * power;
  });
}
function snare(start, power = 1) {
  add(start, 0.25, (t, i) => {
    const noise = hash(i * 1.937 + start * 37) - 0.6 * hash((i - 1) * 1.937 + start * 37);
    const body = Math.sin(TAU * 176 * t) * 0.32 + Math.sin(TAU * 248 * t) * 0.12;
    return (noise * Math.exp(-t * 22) * 0.38 + body * Math.exp(-t * 35)) * power;
  });
}
function hat(start, power = 1, open = false) {
  add(start, open ? 0.22 : 0.08, (t, i) => {
    const noise = hash(i * 2.731 + start * 17) - hash((i - 1) * 2.731 + start * 17);
    return noise * Math.exp(-t * (open ? 22 : 85)) * (open ? 0.085 : 0.115) * power;
  });
}
function bassNote(start, beatLen, note, amp = 1) {
  const f = midi(note);
  const dur = Math.min(beatLen * BEAT * 0.94, 0.34);
  add(start, dur + 0.1, (t) => {
    const env = (1 - Math.exp(-t * 160)) * Math.exp(-t * 7.2) * Math.min(1, (dur + 0.08 - t) * 30);
    const ph = f * t;
    const raw = saw(ph) * 0.68 + square(ph) * 0.2 + Math.sin(TAU * ph) * 0.34;
    return raw * env * 0.24 * amp;
  });
}
function padChord(start, durationSec, notes, amp = 1) {
  add(start, durationSec + 0.9, (t) => {
    const attack = 1 - Math.exp(-t * 1.8);
    const release = Math.min(1, Math.max(0, (durationSec + 0.85 - t) * 1.6));
    const env = attack * release;
    let sum = 0;
    for (const note of notes) {
      for (const detune of [-0.006, 0, 0.007]) {
        const f = midi(note) * (1 + detune);
        sum += saw(f * t + detune * 13) * 0.21 + Math.sin(TAU * f * 0.5 * t) * 0.045;
      }
    }
    const tremolo = 0.86 + 0.14 * Math.sin(TAU * 0.22 * t + start);
    return Math.tanh(sum * 0.62) * env * tremolo * 0.25 * amp;
  });
}
function leadNote(start, beatLen, note, amp = 1) {
  const f = midi(note);
  const dur = beatLen * BEAT * 0.96;
  const voice = (t) => {
    const env = (1 - Math.exp(-t * 90)) * Math.exp(-t * 2.4) * Math.min(1, Math.max(0, (dur + 0.28 - t) * 16));
    const raw = saw(f * t) * 0.55 + square(f * t * 0.5) * 0.2 + Math.sin(TAU * f * 2 * t) * 0.06;
    const vibrato = 1 + 0.004 * Math.sin(TAU * 5.2 * t) * Math.min(1, t * 4);
    return raw * env * vibrato * 0.2 * amp;
  };
  add(start, dur + 0.34, voice);
  add(start + BEAT * 0.75, dur + 0.34, (t) => voice(t) * 0.33);
  add(start + BEAT * 1.5, dur + 0.34, (t) => voice(t) * 0.16);
}
function riser(start, length, amp = 1) {
  add(start, length, (t, i) => {
    const p = t / length;
    const env = p ** 2.4;
    const n = hash(i * 1.317 + start * 57.1) - 0.7 * hash((i - 1) * 1.317 + start * 57.1);
    return n * env * 0.16 * amp;
  });
}
function impact(start, amp = 1) {
  add(start, 1.5, (t) => {
    const boom = Math.sin(TAU * (37 * t + 32 * (1 - Math.exp(-t * 7)) / 7)) * Math.exp(-t * 3.1) * 0.6;
    const wash = hash(Math.floor(t * SR) * 0.371 + start * 7) * Math.exp(-t * 5.5) * 0.13;
    return (boom + wash) * amp;
  });
}

// Eight two-bar chords in D natural minor; the final Am keeps every lead note in D minor pentatonic.
const progression = [
  { root: 38, pad: [50, 57, 62, 65] }, // Dm
  { root: 38, pad: [50, 57, 62, 65] }, // Dm
  { root: 34, pad: [46, 53, 58, 62] }, // Bb
  { root: 36, pad: [48, 55, 60, 64] }, // C
  { root: 38, pad: [50, 57, 62, 65] }, // Dm
  { root: 41, pad: [53, 57, 60, 65] }, // F
  { root: 43, pad: [55, 58, 62, 67] }, // Gm
  { root: 45, pad: [57, 60, 64, 69] }, // Am
];
const motifA = [
  [74, 0.75], [77, 0.5], [79, 0.25], [74, 0.5], [69, 0.5], [72, 0.5], [74, 0.75], [77, 0.25],
];
const motifB = [
  [72, 0.75], [69, 0.5], [67, 0.25], [69, 0.5], [65, 0.5], [67, 0.5], [69, 0.75], [72, 0.25],
];
const bassOffsets = [0, 0, 12, 0, 7, 0, 12, 7];

for (let bar = 0; bar < BARS; bar++) {
  const tBar = bar * BAR;
  const chord = progression[Math.floor(bar / 2)];
  const secondHalf = bar >= 8;
  // Pad enters on every chord change and holds across two bars.
  if (bar % 2 === 0) padChord(tBar, BAR * 2, chord.pad, bar < 2 ? 0.8 : 1);
  // Drums.
  const kicks = secondHalf ? [0, 0.5, 1, 1.5, 2, 2.5, 3] : [0, 1, 2, 3];
  kicks.forEach((beat, i) => kick(tBar + beat * BEAT, secondHalf ? 0.86 : 0.78 + (i === 0 ? 0.06 : 0)));
  if (secondHalf) kick(tBar + 3.75 * BEAT, 0.55);
  snare(tBar + 1 * BEAT, secondHalf ? 0.9 : 0.72);
  snare(tBar + 3 * BEAT, secondHalf ? 1 : 0.8);
  if (secondHalf) snare(tBar + 2.75 * BEAT, 0.36);
  for (let step = 0; step < (secondHalf ? 16 : 8); step++) {
    const t = tBar + step * SIXTEENTH;
    const accent = step % 4 === 0 ? 1 : step % 2 === 0 ? 0.72 : 0.42;
    if (!secondHalf && step % 2 === 1) continue;
    hat(t, accent, secondHalf && step === 14);
  }
  // Driving bass: eighth notes, with 16th-note pickups in the second half.
  for (let step = 0; step < 8; step++) {
    const note = chord.root + bassOffsets[step];
    const midiNote = note < 36 ? note + 12 : note;
    bassNote(tBar + step * (BEAT / 2), 0.5, midiNote, step === 0 ? 1 : 0.84);
    if (secondHalf) bassNote(tBar + (step + 0.5) * (BEAT / 2), 0.25, midiNote + 12, 0.33);
  }
  // Lead motif: starts softly in bar 5, full in the second half.
  if (bar >= 4) {
    const motif = bar % 2 === 0 ? motifA : motifB;
    let beat = 0;
    const amp = bar < 8 ? 0.7 : 1;
    for (const [note, len] of motif) {
      leadNote(tBar + beat * BEAT, len, note, amp);
      beat += len;
    }
  }
  // Phrase lifts.
  if (bar === 6) riser(tBar + 2 * BEAT, 2 * BEAT, 0.75);
  if (bar === 7) riser(tBar, 2 * BEAT, 0.6);
  if (bar === 14) riser(tBar + 2 * BEAT, 2 * BEAT, 0.8);
  if (bar === 15) riser(tBar, 2 * BEAT, 0.65);
  if (bar === 0 || bar === 8) impact(tBar, bar === 0 ? 0.8 : 1);
}

// Gentle saturation and loudness normalisation. Tails wrap around the loop.
let peak = 0;
for (let i = 0; i < N; i++) {
  mix[i] = Math.tanh(mix[i] * 0.92);
  peak = Math.max(peak, Math.abs(mix[i]));
}
const gain = 0.92 / peak;
let sumSq = 0;
for (let i = 0; i < N; i++) {
  mix[i] *= gain;
  sumSq += mix[i] * mix[i];
}
let maxDelta = 0;
for (let i = 0; i < N; i++) maxDelta = Math.max(maxDelta, Math.abs(mix[(i + 1) % N] - mix[i]));
const seamDelta = Math.abs(mix[0] - mix[N - 1]);

const dataBytes = N * 2;
const wav = Buffer.alloc(44 + dataBytes);
wav.write('RIFF', 0);
wav.writeUInt32LE(36 + dataBytes, 4);
wav.write('WAVE', 8);
wav.write('fmt ', 12);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(SR, 24);
wav.writeUInt32LE(SR * 2, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write('data', 36);
wav.writeUInt32LE(dataBytes, 40);
for (let i = 0; i < N; i++) {
  const v = clamp(Math.round(mix[i] * 32767), -32768, 32767);
  wav.writeInt16LE(v, 44 + i * 2);
}
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, wav);
const sha = createHash('sha256').update(wav).digest('hex');
console.log(
  JSON.stringify(
    {
      out: 'public/assets/audio/iron-choir.wav',
      durationSec: LOOP,
      sampleRate: SR,
      channels: 1,
      bytes: wav.length,
      peak: Number((peak * gain).toFixed(4)),
      rmsDb: Number((10 * Math.log10(sumSq / N)).toFixed(2)),
      maxAdjacentDelta: Number(maxDelta.toFixed(4)),
      seamDelta: Number(seamDelta.toFixed(4)),
      sha256: sha.slice(0, 16),
    },
    null,
    2,
  ),
);