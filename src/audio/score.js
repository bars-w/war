export const music = {
  lobby: { lanterns: "Фонари в тумане", aurora: "Полярное сияние" },
  match: {
    slipstream: "Кильватер",
    furnace: "Линия огня",
    parallax: "Параллакс",
    azimuth: "Азимут",
  },
};

// Stream through two reusable media elements. Fade only once the incoming
// element is playing. Keep menu and match rotation independent of pausing.
export function soundtrack(ac, output, url, selected, Media = Audio) {
  function player() {
    const el = new Media();
    const gain = ac.createGain();
    ac.createMediaElementSource(el).connect(gain);
    gain.connect(output);
    return { el, gain: gain.gain };
  }
  const decks = [player(), player()];
  const positions = { lobby: 0, match: 0 };
  let scene = "lobby",
    enabled = false,
    live = null,
    pending = null,
    target;
  function fade(slot, level) {
    const t = ac.currentTime;
    slot.gain.cancelScheduledValues(t);
    slot.gain.setTargetAtTime(level, t, 0.28);
    clearTimeout(slot.timer);
    slot.timer = null;
    if (!level) slot.timer = setTimeout(() => slot.el.pause(), 1450);
  }
  function cancel() {
    if (!pending) return;
    pending.el.pause();
    pending = null;
  }
  function next() {
    const keys = Object.keys(music[scene]);
    const pos = positions[scene]++ % keys.length;
    return keys[pos] === live?.key
      ? keys[positions[scene]++ % keys.length]
      : keys[pos];
  }
  function play(key, attempts = 0) {
    target = key;
    selected(key);
    cancel();
    if (!enabled) return;
    if (live?.key === key && !live.el.ended) {
      fade(live, 1);
      live.el.play().catch(() => {});
      return;
    }
    const slot = decks[live === decks[0] ? 1 : 0];
    const { el, gain } = slot;
    clearTimeout(slot.timer);
    slot.timer = null;
    gain.cancelScheduledValues(ac.currentTime);
    gain.setValueAtTime(0, ac.currentTime);
    pending = slot;
    const token = (slot.token = {});
    slot.key = key;
    el.src = url("audio/" + key);
    el.play()
      .then(() => {
        if (slot.token !== token || pending !== slot) return;
        if (live) fade(live, 0);
        live = slot;
        pending = null;
        fade(slot, 1);
      })
      .catch((error) => {
        if (slot.token !== token || pending !== slot) return;
        pending = null;
        if (error.name === "NotAllowedError") return;
        if (attempts + 1 < Object.keys(music[scene]).length)
          play(next(), attempts + 1);
        else if (live) fade(live, 0);
      });
  }
  for (const slot of decks) {
    const el = slot.el;
    el.ontimeupdate = el.onended = () => {
      if (
        enabled &&
        live === slot &&
        !pending &&
        (el.ended || el.duration - el.currentTime < 3.6)
      )
        play(next());
    };
  }
  return {
    sync(group, audible) {
      if (group !== scene) {
        scene = group;
        target = undefined;
      }
      enabled = audible;
      if (!enabled) {
        cancel();
        if (live) fade(live, 0);
      } else if (
        !pending &&
        (live?.key !== target ||
          !live ||
          live.el.paused ||
          live.el.ended ||
          live.timer)
      ) {
        play(target ?? next());
      } else if (pending && pending.key !== target) play(target ?? next());
    },
    select(key) {
      if (Object.hasOwn(music.lobby, key) || Object.hasOwn(music.match, key))
        play(key);
    },
  };
}
