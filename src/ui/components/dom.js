import { icon } from "./icons.js";
const $ = (id) => document.getElementById(id);
const fmt = (n) => n.toLocaleString("ru-RU");
const cost = (n) => icon("credit") + " " + fmt(n);
const meter = (n, d) =>
  '<span class="meter"><i style="width:' + (100 * n) / d + '%"></i></span>';
const outcome = (r) => (r.wins ? "Победа" : r.draws ? "Ничья" : "Поражение");
function button(id, txt, fn, cls = "") {
  const b = document.createElement("button");
  b.id = id;
  b.className = cls;
  b.innerHTML = txt;
  b.onclick = fn;
  return b;
}
export { $, fmt, cost, meter, outcome, button };
