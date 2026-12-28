import { afterEach, describe, expect, it, vi } from 'vitest';
import { campaignViews, type CampaignActions } from './campaign-ui';
import { CareerStore } from '../../features/career/career.store';
import type { CareerStorage } from '../../features/career/career.store';
import type { MatchReport } from '../../features/career/career.types';
import { resetLocale, setLocale } from '../../i18n';

const CYRILLIC = /[\u0400-\u04FF]/;

class MemoryStorage implements CareerStorage {
  readonly data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
}

class FakeElement {
  innerHTML = '';
  hidden = false;
  readonly classList = { toggle: vi.fn() };
  focus = vi.fn();
  setAttribute = vi.fn();
}
class FakeButton extends FakeElement {
  id = '';
  className = '';
  onclick: (() => void) | null = null;
}

function installDom() {
  const staticButtons = new Map<string, FakeButton>();
  for (const id of ['campaignStart', 'stagingBegin', 'stagingSkip']) {
    staticButtons.set(id, new FakeButton());
  }
  const created: FakeButton[] = [];
  const byId = (id: string): FakeButton | null => {
    for (let index = created.length - 1; index >= 0; index -= 1) {
      const candidate = created[index];
      if (candidate?.id === id) return candidate;
    }
    return staticButtons.get(id) ?? null;
  };
  vi.stubGlobal('HTMLElement', FakeElement);
  vi.stubGlobal('HTMLButtonElement', FakeButton);
  vi.stubGlobal('document', {
    baseURI: 'http://localhost/',
    getElementById(id: string): FakeButton | null {
      return byId(id);
    },
    createElement(): FakeButton {
      const element = new FakeButton();
      created.push(element);
      return element;
    },
    querySelector(): null {
      return null;
    },
  });
  return { staticButtons, created, byId };
}

function harness() {
  const dom = installDom();
  const storage = new MemoryStorage();
  const career = new CareerStore(storage, { now: () => 1_800_000_000_000, random: () => 0.5 });
  const popCalls: Array<{ type: string; title: string; html: string | undefined }> = [];
  const appended: FakeButton[] = [];
  const panel = {
    append(...nodes: FakeButton[]): void {
      appended.push(...nodes);
    },
    querySelectorAll(): never[] {
      return [];
    },
    insertAdjacentHTML(): void {},
  };
  const play = vi.fn();
  const close = vi.fn();
  const actions = {
    career,
    panel,
    pop: (type: string, title: string, html?: string) => {
      popCalls.push({ type, title, html });
    },
    close,
    play,
    portrait: [],
    syncStorage: vi.fn(),
    refresh: vi.fn(),
    switchTab: vi.fn(),
    toast: vi.fn(),
  } as unknown as CampaignActions;
  const view = campaignViews(actions);
  const click = (id: string): void => {
    const button = dom.byId(id);
    if (!button) throw new Error('Missing fake button ' + id);
    button.onclick?.();
  };
  return { view, dom, career, popCalls, appended, play, close, click };
}

function sampleReport(): MatchReport {
  return {
    score: [300, 120],
    kills: 12,
    damage: 12345,
    xp: 120,
    credits: 1500,
  } as unknown as MatchReport;
}

function completeAll(career: CareerStore): void {
  for (const id of ['first-watch', 'breach', 'colossus', 'quiet-hour']) {
    expect(career.completeCampaignMission(id)).toBe(true);
  }
}

afterEach(() => {
  resetLocale();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('campaign UI localization', () => {
  it('keeps the Russian launcher, opening scene, briefing, debrief and archive wording by default', () => {
    const h = harness();
    h.view.drawLauncher();
    const host = h.dom.staticButtons.get('campaignStart') ?? new FakeButton();
    expect(host.innerHTML).toContain('СМЕНА 01 / 04');
    expect(host.innerHTML).toContain('НАЧАТЬ СМЕНУ');
    expect(host.innerHTML).toContain('Первая смена');
    expect(host.setAttribute).toHaveBeenCalledWith('aria-label', 'Смена 1: Первая смена. Открыть брифинг');

    h.view.open();
    let last = h.popCalls.at(-1);
    expect(last?.type).toBe('campaignScene');
    expect(last?.title).toBe('Смена 01 / 04 · Первая смена');
    expect(last?.html).toContain('СЕКТОР 07 · НЕБЕСНЫЙ РУБЕЖ · 05:40');
    expect(last?.html).toContain('Первая смена');
    expect(last?.html).toContain('Высотная обсерватория просыпается в тумане.');
    expect(last?.html).toContain('Высотная обсерватория');
    expect(last?.html).toContain('01 / 03');
    expect(h.appended.at(-2)?.innerHTML).toBe('Пропустить');
    expect(h.appended.at(-1)?.innerHTML).toBe('Далее');
    h.click('campaignNext');
    expect(h.popCalls.at(-1)?.html).toContain('«Сначала осмотрись»');
    expect(h.appended.at(-1)?.innerHTML).toBe('Далее');
    h.click('campaignNext');
    expect(h.popCalls.at(-1)?.html).toContain('Удержать рубеж');
    expect(h.appended.at(-1)?.innerHTML).toBe('К брифингу');
    h.click('campaignNext');

    last = h.popCalls.at(-1);
    expect(last?.type).toBe('campaignBriefing');
    expect(last?.title).toBe('Смена 01 / 04');
    for (const label of [
      'ОПЕРАЦИЯ «ВАХТА» · НЕБЕСНЫЙ РУБЕЖ',
      'Первая смена',
      'Захватите и удерживайте узлы, пока счёт отряда не достигнет 300 очков.',
      'ЗАДАЧА',
      'Захват',
      '6 мин',
      'Обычная',
      'ВХОДЯЩИЕ ДАННЫЕ',
      'В бою подсказки появляются по одной. Полная справка — в паузе.',
      'aria-label="Прогресс смены"',
    ]) {
      expect(last?.html, label).toContain(label);
    }
    expect(h.appended.at(-2)?.innerHTML).toBe('Начать смену');
    expect(h.appended.at(-1)?.innerHTML).toBe('В ангар');

    const victory = harness();
    victory.view.debrief('first-watch', sampleReport(), true);
    last = victory.popCalls.at(-1);
    expect(last?.type).toBe('campaignVictory');
    expect(last?.title).toBe('Смена 01 / 04 · Первая смена');
    for (const label of [
      'ОТЧЁТ ПРИНЯТ',
      'СМЕНА ПРИНЯТА',
      'Узлы под контролем.',
      'Счёт',
      'Устранения',
      'Урон',
      'Награда',
      '+120 XP · +1500 К',
    ]) {
      expect(last?.html, label).toContain(label);
    }
    expect(victory.appended.map((button) => button.innerHTML)).toEqual(['Следующая смена', 'В ангар']);

    const defeat = harness();
    defeat.view.debrief('breach', null, false);
    last = defeat.popCalls.at(-1);
    expect(last?.type).toBe('campaignDefeat');
    expect(last?.html).toContain('СВЯЗЬ ПРЕРВАНА');
    expect(last?.html).toContain('МЕТКА УПУЩЕНА');
    expect(defeat.appended.map((button) => button.innerHTML)).toEqual(['Повторить смену', 'В ангар']);

    const archive = harness();
    completeAll(archive.career);
    archive.view.drawLauncher();
    expect(archive.dom.staticButtons.get('campaignStart')?.innerHTML).toContain('СЮЖЕТНАЯ АРКА · 04 / 04');
    expect(archive.dom.staticButtons.get('campaignStart')?.innerHTML).toContain('СМЕНЫ ПРОЙДЕНЫ');
    expect(archive.dom.staticButtons.get('campaignStart')?.innerHTML).toContain('Архив операций');
    expect(archive.dom.staticButtons.get('campaignStart')?.setAttribute).toHaveBeenLastCalledWith(
      'aria-label',
      'Все смены пройдены. Открыть архив операций',
    );
    archive.view.open();
    last = archive.popCalls.at(-1);
    expect(last?.type).toBe('campaignArchive');
    expect(last?.title).toBe('Архив операций');
    for (const label of [
      'ОПЕРАЦИЯ «ВАХТА» · ИТОГИ',
      'Сектор 07',
      'Все смены первого акта пройдены.',
      'СМЕНА 01 · Захват',
      'ПРОЙДЕНО',
      'Брифинг и повтор',
    ]) {
      expect(last?.html, label).toContain(label);
    }
    expect(archive.appended.at(-1)?.innerHTML).toBe('В ангар');
  });

  it('renders every campaign screen in English without Cyrillic and follows locale changes before render', () => {
    const h = harness();
    h.view.drawLauncher();
    expect(h.dom.staticButtons.get('campaignStart')?.innerHTML).toContain('СМЕНА 01 / 04');

    setLocale('en-US');
    h.view.drawLauncher();
    let host = h.dom.staticButtons.get('campaignStart');
    expect(host?.innerHTML).toContain('SHIFT 01 / 04');
    expect(host?.innerHTML).toContain('START SHIFT');
    expect(host?.innerHTML).toContain('First Shift');
    expect(CYRILLIC.test(host?.innerHTML ?? '')).toBe(false);
    expect(host?.setAttribute).toHaveBeenLastCalledWith('aria-label', 'Shift 1: First Shift. Open briefing');

    h.view.open();
    let last = h.popCalls.at(-1);
    expect(last?.type).toBe('campaignScene');
    expect(last?.title).toBe('Shift 01 / 04 · First Shift');
    expect(CYRILLIC.test(last?.html ?? '')).toBe(false);
    for (const label of [
      'SECTOR 07 · SKYLINE · 05:40',
      'First Shift',
      'The high-altitude observatory wakes in fog.',
      '01 / 03',
    ]) {
      expect(last?.html, label).toContain(label);
    }
    expect(h.appended.at(-2)?.innerHTML).toBe('Skip');
    expect(h.appended.at(-1)?.innerHTML).toBe('Next');
    h.click('campaignNext');
    expect(CYRILLIC.test(h.popCalls.at(-1)?.html ?? '')).toBe(false);
    expect(h.popCalls.at(-1)?.html).toContain('“Look Around First”');
    h.click('campaignNext');
    expect(CYRILLIC.test(h.popCalls.at(-1)?.html ?? '')).toBe(false);
    expect(h.popCalls.at(-1)?.html).toContain('Hold the Line');
    expect(h.appended.at(-1)?.innerHTML).toBe('To briefing');
    h.click('campaignNext');

    last = h.popCalls.at(-1);
    expect(last?.type).toBe('campaignBriefing');
    expect(last?.title).toBe('Shift 01 / 04');
    expect(CYRILLIC.test(last?.html ?? '')).toBe(false);
    for (const label of [
      'OPERATION WATCH · SKYLINE',
      'First Shift',
      "Capture and hold the nodes until the squad's score reaches 300 points.",
      'OBJECTIVE',
      'Capture',
      '6 min',
      'Normal',
      'INCOMING DATA',
      'During combat, hints appear one at a time. The full reference is in the pause menu.',
      'aria-label="Shift progress"',
    ]) {
      expect(last?.html, label).toContain(label);
    }
    expect(h.appended.at(-2)?.innerHTML).toBe('Start shift');
    expect(h.appended.at(-1)?.innerHTML).toBe('To hangar');

    const victory = harness();
    setLocale('en');
    victory.view.debrief('first-watch', sampleReport(), true);
    last = victory.popCalls.at(-1);
    expect(last?.type).toBe('campaignVictory');
    expect(last?.title).toBe('Shift 01 / 04 · First Shift');
    expect(CYRILLIC.test(last?.html ?? '')).toBe(false);
    for (const label of [
      'REPORT ACCEPTED',
      'SHIFT ACCEPTED',
      'The nodes are under control.',
      'Score',
      'Eliminations',
      'Damage',
      'Reward',
      '+120 XP · +1500 cr',
    ]) {
      expect(last?.html, label).toContain(label);
    }
    expect(victory.appended.map((button) => button.innerHTML)).toEqual(['Next shift', 'To hangar']);

    const defeat = harness();
    defeat.view.debrief('quiet-hour', null, false);
    last = defeat.popCalls.at(-1);
    expect(last?.title).toBe('Shift 04 / 04 · Quiet Hour');
    expect(CYRILLIC.test(last?.html ?? '')).toBe(false);
    expect(last?.html).toContain('SIGNAL LOST');
    expect(last?.html).toContain('ROTATION STARTED');
    expect(defeat.appended.map((button) => button.innerHTML)).toEqual(['Replay shift', 'To hangar']);

    const archive = harness();
    completeAll(archive.career);
    archive.view.drawLauncher();
    host = archive.dom.staticButtons.get('campaignStart');
    expect(host?.innerHTML).toContain('STORY ARC · 04 / 04');
    expect(host?.innerHTML).toContain('ALL SHIFTS COMPLETE');
    expect(host?.innerHTML).toContain('Operations archive');
    expect(CYRILLIC.test(host?.innerHTML ?? '')).toBe(false);
    expect(host?.setAttribute).toHaveBeenLastCalledWith(
      'aria-label',
      'All shifts complete. Open the operations archive',
    );
    archive.view.open();
    last = archive.popCalls.at(-1);
    expect(last?.type).toBe('campaignArchive');
    expect(last?.title).toBe('Operations archive');
    expect(CYRILLIC.test(last?.html ?? '')).toBe(false);
    for (const label of [
      'OPERATION WATCH · RESULTS',
      'Sector 07',
      'All shifts of the first act are complete.',
      'SHIFT 01 · Capture',
      'COMPLETED',
      'Briefing & replay',
    ]) {
      expect(last?.html, label).toContain(label);
    }
    expect(archive.appended.at(-1)?.innerHTML).toBe('To hangar');
    expect(CYRILLIC.test(archive.appended.map((button) => button.innerHTML).join(' '))).toBe(false);
  });
});
