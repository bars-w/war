import type { ResourceProgress } from '../assets/ResourceManager';
import { t } from '../i18n';

function element<T extends Element>(root: ParentNode, selector: string, kind: new () => T): T {
  const found = root.querySelector(selector);
  if (!(found instanceof kind)) throw new Error('Missing loading element: ' + selector);
  return found;
}

const panel = element(document, '#preparing', HTMLElement);
const retry = element(panel, '#retry', HTMLButtonElement);
const cancel = element(panel, '#cancelLoad', HTMLButtonElement);
const label = element(panel, 'span', HTMLElement);
const progress = element(panel, 'progress', HTMLProgressElement);

function main(): HTMLElement {
  return element(document, 'main', HTMLElement);
}

export function show(message: string): void {
  document.body.prepend(panel);
  main().inert = true;
  label.textContent = message;
  progress.value = 0;
  retry.hidden = cancel.hidden = true;
}

export function update({ done, total }: ResourceProgress): void {
  progress.max = total || 1;
  progress.value = done;
}

export function hide(): void {
  main().inert = false;
  panel.remove();
  retry.onclick = cancel.onclick = null;
}

export function failure(error: unknown, again: () => void, back?: (() => void) | null): void {
  console.warn(error);
  show(t('loading.failed'));
  retry.hidden = false;
  retry.onclick = again;
  cancel.hidden = !back;
  cancel.onclick = back ?? null;
}
