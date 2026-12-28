import { afterEach, describe, expect, it, vi } from 'vitest';

class FakeElement {
  hidden = false;
  inert = false;
  textContent = '';
  onclick: (() => void) | null = null;
}

class FakeButton extends FakeElement {}
class FakeProgress extends FakeElement {
  max = 0;
  value = 0;
}

class FakePanel extends FakeElement {
  readonly retry = new FakeButton();
  readonly cancel = new FakeButton();
  readonly label = new FakeElement();
  readonly progress = new FakeProgress();
  readonly remove = vi.fn();

  querySelector(selector: string): unknown {
    switch (selector) {
      case '#retry':
        return this.retry;
      case '#cancelLoad':
        return this.cancel;
      case 'span':
        return this.label;
      case 'progress':
        return this.progress;
      default:
        return null;
    }
  }
}

function installDom() {
  const panel = new FakePanel();
  const main = new FakeElement();
  const prepend = vi.fn();
  const document = {
    body: { prepend },
    querySelector(selector: string): unknown {
      if (selector === '#preparing') return panel;
      if (selector === 'main') return main;
      return null;
    },
  };
  vi.stubGlobal('HTMLElement', FakeElement);
  vi.stubGlobal('HTMLButtonElement', FakeButton);
  vi.stubGlobal('HTMLProgressElement', FakeProgress);
  vi.stubGlobal('document', document);
  return { panel, main, prepend };
}

async function loadModule() {
  vi.resetModules();
  const i18n = await import('../i18n');
  const loading = await import('./loading');
  return { loading, i18n };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

describe('loading screen localization', () => {
  it('shows the previous Russian failure text by default and wires retry/cancel', async () => {
    const dom = installDom();
    const { loading } = await loadModule();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const again = vi.fn();
    const back = vi.fn();
    loading.failure(new Error('network down'), again, back);

    expect(dom.prepend).toHaveBeenCalledWith(dom.panel);
    expect(dom.main.inert).toBe(true);
    expect(dom.panel.label.textContent).toBe('Загрузка не удалась. Проверьте подключение.');
    expect(dom.panel.progress.value).toBe(0);
    expect(dom.panel.retry.hidden).toBe(false);
    expect(dom.panel.retry.onclick).toBe(again);
    expect(dom.panel.cancel.hidden).toBe(false);
    expect(dom.panel.cancel.onclick).toBe(back);
    expect(warn).toHaveBeenCalledTimes(1);

    loading.update({ done: 3, total: 10 });
    expect(dom.panel.progress.max).toBe(10);
    expect(dom.panel.progress.value).toBe(3);
    loading.update({ done: 0, total: 0 });
    expect(dom.panel.progress.max).toBe(1);

    loading.hide();
    expect(dom.main.inert).toBe(false);
    expect(dom.panel.remove).toHaveBeenCalledTimes(1);
    expect(dom.panel.retry.onclick).toBeNull();
    expect(dom.panel.cancel.onclick).toBeNull();
  });

  it('renders the English failure message when the active locale is en and keeps explicit show() text', async () => {
    const dom = installDom();
    const { loading, i18n } = await loadModule();
    i18n.setLocale('en');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const again = vi.fn();
    loading.failure(new Error('offline'), again);
    expect(dom.panel.label.textContent).toBe('Loading failed. Check your connection.');
    expect(dom.panel.label.textContent).not.toMatch(/[\u0400-\u04FF]/);
    expect(dom.panel.retry.onclick).toBe(again);
    expect(dom.panel.cancel.hidden).toBe(true);
    loading.show('Preparing the match');
    expect(dom.panel.label.textContent).toBe('Preparing the match');
    expect(dom.panel.retry.hidden).toBe(true);
    expect(dom.panel.cancel.hidden).toBe(true);
  });

  it('follows locale changes made before failure() is called', async () => {
    const dom = installDom();
    const { loading, i18n } = await loadModule();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    i18n.setLocale('ru');
    loading.failure(new Error('x'), vi.fn());
    expect(dom.panel.label.textContent).toBe('Загрузка не удалась. Проверьте подключение.');
    i18n.setLocale('en-US');
    loading.failure(new Error('x'), vi.fn());
    expect(dom.panel.label.textContent).toBe('Loading failed. Check your connection.');
  });
});
