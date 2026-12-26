const panel = document.getElementById("preparing");
const retry = panel.querySelector("#retry");
const cancel = panel.querySelector("#cancelLoad");
const label = panel.querySelector("span");
const progress = panel.querySelector("progress");
export function show(message) {
  document.body.prepend(panel);
  document.querySelector("main").inert = true;
  label.textContent = message;
  progress.value = 0;
  retry.hidden = cancel.hidden = true;
}
export function update({ done, total }) {
  progress.max = total || 1;
  progress.value = done;
}
export function hide() {
  document.querySelector("main").inert = false;
  panel.remove();
  retry.onclick = cancel.onclick = null;
}
export function failure(error, again, back) {
  console.warn(error);
  show("Загрузка не удалась. Проверьте подключение.");
  retry.hidden = false;
  retry.onclick = again;
  cancel.hidden = !back;
  cancel.onclick = back ?? null;
}
