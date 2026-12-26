import { url } from "../resources/images.js";
import { mixer, effects } from "./effects.js";
import { ambience } from "./ambience.js";
import { music, soundtrack } from "./score.js";

const levels = { music: 29, sfx: 78, clicks: 45 };
let ac, mix, score, foley, wind, air, track, loading;
let mute = false,
  scene = "lobby",
  foot;
const silent = () => mute || document.hidden;

function apply() {
  if (!mix) return;
  for (const [k, v] of Object.entries(levels)) {
    const pause = scene === "pause" && k === "music" ? 0.32 : 1;
    mix.bus[k].gain.setTargetAtTime(
      silent() ? 0 : (pause * v) / 100,
      ac.currentTime,
      0.018,
    );
  }
  score?.sync(
    scene === "lobby" ? "lobby" : "match",
    !silent() && levels.music > 0,
  );
}
function loadEffects() {
  if (!ac || loading || foley || silent() || (!levels.clicks && !levels.sfx))
    return;
  loading = fetch(url("audio/foley"))
    .then((r) => {
      if (!r.ok) throw Error(r.statusText);
      return r.arrayBuffer();
    })
    .then((data) => ac.decodeAudioData(data))
    .then((buffer) => {
      foley = effects(ac, buffer, mix);
    })
    .catch(() => {
      /* Optional audio. Retry on the next interaction. */
    })
    .finally(() => {
      loading = null;
    });
}
export function enable() {
  if (!globalThis.AudioContext) return;
  if (!ac) {
    try {
      ac = new AudioContext({ latencyHint: "interactive" });
      mix = mixer(ac, levels);
    } catch {
      ac = null;
      return;
    }
    if (ac.createMediaElementSource)
      score = soundtrack(ac, mix.score, url, (key) => {
        track.value = key;
      });
  }
  if (!document.hidden && ac.state !== "running") ac.resume().catch(() => {});
  apply();
  loadEffects();
}

export function toggleMute() {
  mute = !mute;
  if (mute) apply();
  else enable();
  return mute;
}

export function snd(name, options) {
  if (silent() || !ac || !levels[options?.menu ? "clicks" : "sfx"]) return;
  if (foley) {
    foley.play(name, options);
    return;
  }
  // Immediate feedback for the first interaction, before the sprite is decoded.
  if (options?.menu) {
    const tone = ac.createOscillator(),
      level = ac.createGain(),
      t = ac.currentTime;
    tone.frequency.value = 690;
    tone.connect(level);
    level.connect(mix.bus.clicks);
    level.gain.setValueAtTime(0.121, t);
    level.gain.exponentialRampToValueAtTime(0.0001, t + 0.059);
    tone.start(t);
    tone.stop(t + 0.06);
  }
}

export function audioScene(next) {
  if (scene === next) return;
  scene = next;
  foot = undefined;
  apply();
  if (!ac) return;
  const t = ac.currentTime;
  if (scene !== "match") {
    foley?.thrust(false);
    if (air) {
      air.gain.gain.setTargetAtTime(0, t, 0.051);
      air.src.stop(t + 0.36);
      air = null;
    }
    return;
  }
  wind ??= ambience(ac);
  const src = ac.createBufferSource(),
    gain = ac.createGain();
  src.buffer = wind;
  src.loop = true;
  gain.gain.value = 0;
  gain.gain.setTargetAtTime(0.64, t, 0.31);
  src.connect(gain);
  gain.connect(mix.bus.sfx);
  src.start();
  air = { src, gain };
}

// Use the displayed rig's actual planted foot. No second animation clock.
export function movement(p, phase) {
  if (!foley) return;
  foley.thrust(
    !!(p.jet && !p.dead && !p.ground && !silent() && levels.sfx),
    p.h === 3,
  );
  const side = phase == null ? undefined : phase >= 0.5;
  if (
    side !== undefined &&
    side !== foot &&
    !p.dead &&
    p.ground &&
    p.land <= 0
  ) {
    snd(p.y > 925 ? "step" : "deck", {
      pan: side ? -0.12 : 0.12,
      gain: 1 - 0.63 * p.crouch,
      pitch: p.h === 3 ? 0.87 : 1,
    });
  }
  foot = side;
}

export function bindAudio(storage) {
  track = document.getElementById("track");
  for (const [group, tracks] of Object.entries(music)) {
    const section = document.createElement("optgroup");
    section.label = group === "match" ? "Бой" : "Ангар";
    for (const [key, name] of Object.entries(tracks))
      section.append(new Option(name, key));
    track.append(section);
  }
  track.onchange = () => {
    const key = track.value;
    enable();
    score?.select(key);
  };
  for (const k of Object.keys(levels)) {
    const input = document.getElementById(k);
    try {
      const v = storage.getItem("sector09." + k);
      if (v !== null && Number.isFinite(+v))
        levels[k] = Math.max(0, Math.min(100, +v));
    } catch {}
    input.value = levels[k];
    input.oninput = () => {
      levels[k] = +input.value;
      enable();
      try {
        storage.setItem("sector09." + k, levels[k]);
      } catch {}
    };
    if (k !== "music")
      input.onchange = () =>
        snd(k === "sfx" ? "rack" : "click", { menu: k === "clicks" });
  }
  document.addEventListener("visibilitychange", () => {
    if (!ac) return;
    if (document.hidden) {
      apply();
      ac.suspend().catch(() => {});
    } else enable();
  });
  document.addEventListener(
    "click",
    (e) => {
      const button = e.target.closest("button");
      if (!button || button.disabled) return;
      enable();
      const id = button.id;
      snd(
        ["close", "backDialog", "leave"].includes(id)
          ? "back"
          : ["go", "startRun", "resume"].includes(id)
            ? "begin"
            : "click",
        { menu: true },
      );
    },
    true,
  );
}
