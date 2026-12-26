/** @type {import("./contract").PlatformAdapter} */
const web = {
  async init() {},
  ready() {},
  storage: {
    getItem: (key) => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value),
  },
  lifecycle: {
    onPause(handler) {
      const onVisibility = () => {
        if (document.hidden) handler();
      };
      document.addEventListener("visibilitychange", onVisibility);
      window.addEventListener("pagehide", handler);
      return () => {
        document.removeEventListener("visibilitychange", onVisibility);
        window.removeEventListener("pagehide", handler);
      };
    },
  },
  fullscreen: {
    async toggle() {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    },
    onChange(handler) {
      document.addEventListener("fullscreenchange", () =>
        handler(Boolean(document.fullscreenElement)),
      );
    },
  },
  capabilities: {
    ads: false,
    payments: false,
    auth: false,
    get fullscreen() {
      return !!document.fullscreenEnabled;
    },
  },
};
export default web;
