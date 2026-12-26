import web from "./web.js";
const memory = new Map();
/** @type {import("./contract").PlatformAdapter} */
const test = {
  ...web,
  storage: {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => {
      memory.set(key, String(value));
    },
  },
  async init() {
    document.documentElement.dataset.platform = "test";
  },
  ready() {
    document.documentElement.dataset.ready = "true";
  },
};
export default test;
