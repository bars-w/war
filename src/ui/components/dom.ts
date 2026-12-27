import { icon } from './icons';

export type ButtonAction = () => void;

const $ = (id: string): HTMLElement | null => document.getElementById(id);
const fmt = (n: number): string => n.toLocaleString('ru-RU');
const cost = (n: number): string => icon('credit') + ' ' + fmt(n);
const meter = (n: number, d: number): string =>
  '<span class="meter"><i style="width:' + (100 * n) / d + '%"></i></span>';
const outcome = (r: { readonly wins: number; readonly draws: number }): string =>
  r.wins ? 'Победа' : r.draws ? 'Ничья' : 'Поражение';
function button(id: string, txt: string, fn: ButtonAction, cls = ''): HTMLButtonElement {
  const b = document.createElement('button');
  b.id = id;
  b.className = cls;
  b.innerHTML = txt;
  b.onclick = fn;
  return b;
}

/** Resolve a required element; UI screens assume the static markup is present. */
const must = (id: string): HTMLElement => {
  const found = $(id);
  if (!found) throw new Error('Missing UI element #' + id);
  return found;
};
const element = <T extends HTMLElement>(id: string, kind: new () => T): T => {
  const found = $(id);
  if (!(found instanceof kind)) throw new Error('UI element #' + id + ' has an unexpected type');
  return found;
};
const input = (id: string): HTMLInputElement => element(id, HTMLInputElement);
const select = (id: string): HTMLSelectElement => element(id, HTMLSelectElement);
const buttonById = (id: string): HTMLButtonElement => element(id, HTMLButtonElement);

export { $, fmt, cost, meter, outcome, button, must, input, select, buttonById };
