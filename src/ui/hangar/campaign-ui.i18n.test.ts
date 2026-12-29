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
  for (const id of [
    'first-watch',
    'breach',
    'colossus',
    'quiet-hour',
    'iron-tide',
    'broken-signal',
    'white-heat',
    'reactor-loop',
    'casting-cores',
    'core-echo',
    'foundry-warden',
    'three-loops',
    'heart-mold',
    'cold-shutdown',
  ]) {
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
    expect(host.innerHTML).toContain('Акт I · Смена 01 / 14');
    expect(host.innerHTML).toContain('НАЧАТЬ СМЕНУ');
    expect(host.innerHTML).toContain('Первая смена');
    expect(host.setAttribute).toHaveBeenCalledWith(
      'aria-label',
      'Акт I, смена 1: Первая смена. Открыть брифинг',
    );

    h.view.open();
    let last = h.popCalls.at(-1);
    expect(last?.type).toBe('campaignScene');
    expect(last?.title).toBe('Акт I · Смена 01 / 14 · Первая смена');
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
    expect(last?.title).toBe('Акт I · Смена 01 / 14');
    for (const label of [
      'ОПЕРАЦИЯ «ВАХТА» · Акт I · НЕБЕСНЫЙ РУБЕЖ',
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
    expect(last?.title).toBe('Акт I · Смена 01 / 14 · Первая смена');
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
    expect(archive.dom.staticButtons.get('campaignStart')?.innerHTML).toContain('СЮЖЕТНАЯ АРКА · 14 / 14');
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
      'ОПЕРАЦИЯ «ВАХТА» · АКТЫ I–III · ИТОГИ',
      'Сектор 07',
      'Все смены первого, второго и третьего актов пройдены.',
      'Акт I · СМЕНА 01 · Захват',
      'Акт II · СМЕНА 05 · Артефакт',
      'Акт II · СМЕНА 06 · Осада',
      'Акт II · СМЕНА 07 · Захват',
      'Акт III · СМЕНА 08 · Осада',
      'Акт III · СМЕНА 09 · Сбор ресурсов',
      'Акт III · СМЕНА 10 · Артефакт',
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
    expect(h.dom.staticButtons.get('campaignStart')?.innerHTML).toContain('Акт I · Смена 01 / 14');

    setLocale('en-US');
    h.view.drawLauncher();
    let host = h.dom.staticButtons.get('campaignStart');
    expect(host?.innerHTML).toContain('ACT I · Shift 01 / 14');
    expect(host?.innerHTML).toContain('START SHIFT');
    expect(host?.innerHTML).toContain('First Shift');
    expect(CYRILLIC.test(host?.innerHTML ?? '')).toBe(false);
    expect(host?.setAttribute).toHaveBeenLastCalledWith(
      'aria-label',
      'ACT I, shift 1: First Shift. Open briefing',
    );

    h.view.open();
    let last = h.popCalls.at(-1);
    expect(last?.type).toBe('campaignScene');
    expect(last?.title).toBe('ACT I · Shift 01 / 14 · First Shift');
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
    expect(last?.title).toBe('ACT I · Shift 01 / 14');
    expect(CYRILLIC.test(last?.html ?? '')).toBe(false);
    for (const label of [
      'OPERATION WATCH · ACT I · SKYLINE',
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
    expect(last?.title).toBe('ACT I · Shift 01 / 14 · First Shift');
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
    expect(last?.title).toBe('ACT I · Shift 04 / 14 · Quiet Hour');
    expect(CYRILLIC.test(last?.html ?? '')).toBe(false);
    expect(last?.html).toContain('SIGNAL LOST');
    expect(last?.html).toContain('ROTATION STARTED');
    expect(defeat.appended.map((button) => button.innerHTML)).toEqual(['Replay shift', 'To hangar']);

    const archive = harness();
    completeAll(archive.career);
    archive.view.drawLauncher();
    host = archive.dom.staticButtons.get('campaignStart');
    expect(host?.innerHTML).toContain('STORY ARC · 14 / 14');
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
      'OPERATION WATCH · ACTS I–III · RESULTS',
      'Sector 07',
      'All shifts of the first, second and third acts are complete.',
      'ACT I · SHIFT 01 · Capture',
      'ACT II · SHIFT 05 · Artifact',
      'ACT II · SHIFT 06 · Siege',
      'ACT II · SHIFT 07 · Capture',
      'ACT III · SHIFT 08 · Siege',
      'ACT III · SHIFT 09 · Resource Run',
      'ACT III · SHIFT 10 · Artifact',
      'COMPLETED',
      'Briefing & replay',
    ]) {
      expect(last?.html, label).toContain(label);
    }
    expect(archive.appended.at(-1)?.innerHTML).toBe('To hangar');
    expect(CYRILLIC.test(archive.appended.map((button) => button.innerHTML).join(' '))).toBe(false);
  });

  it('presents Act II missions in launcher, scenes, briefings and archive in both locales', () => {
    const completeActOne = (career: CareerStore): void => {
      for (const id of ['first-watch', 'breach', 'colossus', 'quiet-hour']) {
        expect(career.completeCampaignMission(id)).toBe(true);
      }
    };

    const ru = harness();
    completeActOne(ru.career);
    ru.view.drawLauncher();
    let host = ru.dom.staticButtons.get('campaignStart');
    expect(host?.innerHTML).toContain('Акт II · Смена 05 / 14');
    expect(host?.innerHTML).toContain('ПРОДОЛЖИТЬ СМЕНУ');
    expect(host?.innerHTML).toContain('Железный прилив');
    expect(host?.setAttribute).toHaveBeenLastCalledWith(
      'aria-label',
      'Акт II, смена 5: Железный прилив. Открыть брифинг',
    );
    ru.view.open();
    let last = ru.popCalls.at(-1);
    expect(last?.type).toBe('campaignScene');
    expect(last?.title).toBe('Акт II · Смена 05 / 14 · Железный прилив');
    expect(last?.html).toContain('ЗАТОПЛЕННЫЙ ЯРУС · 06:45');
    expect(last?.html).toContain('Железный прилив');
    expect(last?.html).toContain('01 / 03');
    ru.click('campaignSkip');
    last = ru.popCalls.at(-1);
    expect(last?.type).toBe('campaignBriefing');
    expect(last?.title).toBe('Акт II · Смена 05 / 14');
    for (const label of [
      'ОПЕРАЦИЯ «ВАХТА» · Акт II · НЕБЕСНЫЙ РУБЕЖ',
      '45 очков',
      'Артефакт',
      '6 мин',
      'Тяжёлая',
    ]) {
      expect(last?.html, label).toContain(label);
    }
    expect(ru.career.completeCampaignMission('iron-tide')).toBe(true);
    ru.view.open();
    last = ru.popCalls.at(-1);
    expect(last?.type).toBe('campaignScene');
    expect(last?.title).toBe('Акт II · Смена 06 / 14 · Сбитый сигнал');
    expect(last?.html).toContain('ЖИЛОЙ ЯРУС · 07:10');
    ru.click('campaignSkip');
    last = ru.popCalls.at(-1);
    expect(last?.type).toBe('campaignBriefing');
    for (const label of ['Осада', '7 мин', 'Тяжёлая', 'пять волн']) {
      expect(last?.html, label).toContain(label);
    }
    expect(ru.career.completeCampaignMission('broken-signal')).toBe(true);
    expect(ru.career.completeCampaignMission('white-heat')).toBe(true);
    expect(ru.career.completeCampaignMission('reactor-loop')).toBe(true);
    expect(ru.career.completeCampaignMission('casting-cores')).toBe(true);
    expect(ru.career.completeCampaignMission('core-echo')).toBe(true);
    expect(ru.career.completeCampaignMission('foundry-warden')).toBe(true);
    expect(ru.career.completeCampaignMission('three-loops')).toBe(true);
    expect(ru.career.completeCampaignMission('heart-mold')).toBe(true);
    expect(ru.career.completeCampaignMission('cold-shutdown')).toBe(true);
    ru.view.open();
    last = ru.popCalls.at(-1);
    expect(last?.type).toBe('campaignArchive');
    expect(last?.html).toContain('Акт II · СМЕНА 05 · Артефакт');
    expect(last?.html).toContain('Акт II · СМЕНА 06 · Осада');
    expect(last?.html).toContain('Железный прилив');
    expect(last?.html).toContain('Сбитый сигнал');
    expect((last?.html ?? '').match(/<article /g)).toHaveLength(14);
    expect((last?.html ?? '').match(/data-act="2"/g)?.length).toBeGreaterThanOrEqual(2);

    const en = harness();
    completeActOne(en.career);
    setLocale('en-US');
    en.view.drawLauncher();
    host = en.dom.staticButtons.get('campaignStart');
    expect(host?.innerHTML).toContain('ACT II · Shift 05 / 14');
    expect(host?.innerHTML).toContain('CONTINUE SHIFT');
    expect(host?.innerHTML).toContain('Iron Tide');
    expect(host?.setAttribute).toHaveBeenLastCalledWith(
      'aria-label',
      'ACT II, shift 5: Iron Tide. Open briefing',
    );
    en.view.open();
    last = en.popCalls.at(-1);
    expect(last?.type).toBe('campaignScene');
    expect(last?.title).toBe('ACT II · Shift 05 / 14 · Iron Tide');
    expect(CYRILLIC.test(last?.html ?? '')).toBe(false);
    expect(last?.html).toContain('FLOODED TIER · 06:45');
    expect(last?.html).toContain('01 / 03');
    en.click('campaignSkip');
    last = en.popCalls.at(-1);
    expect(last?.type).toBe('campaignBriefing');
    expect(CYRILLIC.test(last?.html ?? '')).toBe(false);
    for (const label of ['OPERATION WATCH · ACT II · SKYLINE', '45 points', 'Artifact', '6 min', 'Hard']) {
      expect(last?.html, label).toContain(label);
    }
    expect(en.career.completeCampaignMission('iron-tide')).toBe(true);
    en.view.open();
    last = en.popCalls.at(-1);
    expect(last?.type).toBe('campaignScene');
    expect(last?.title).toBe('ACT II · Shift 06 / 14 · Broken Signal');
    expect(CYRILLIC.test(last?.html ?? '')).toBe(false);
    expect(last?.html).toContain('HABITATION TIER · 07:10');
    en.click('campaignSkip');
    last = en.popCalls.at(-1);
    expect(last?.type).toBe('campaignBriefing');
    expect(CYRILLIC.test(last?.html ?? '')).toBe(false);
    for (const label of ['Siege', '7 min', 'Hard', 'five waves']) {
      expect(last?.html, label).toContain(label);
    }
    expect(en.career.completeCampaignMission('broken-signal')).toBe(true);
    expect(en.career.completeCampaignMission('white-heat')).toBe(true);
    expect(en.career.completeCampaignMission('reactor-loop')).toBe(true);
    expect(en.career.completeCampaignMission('casting-cores')).toBe(true);
    expect(en.career.completeCampaignMission('core-echo')).toBe(true);
    expect(en.career.completeCampaignMission('foundry-warden')).toBe(true);
    expect(en.career.completeCampaignMission('three-loops')).toBe(true);
    expect(en.career.completeCampaignMission('heart-mold')).toBe(true);
    expect(en.career.completeCampaignMission('cold-shutdown')).toBe(true);
    en.view.open();
    last = en.popCalls.at(-1);
    expect(last?.type).toBe('campaignArchive');
    expect(CYRILLIC.test(last?.html ?? '')).toBe(false);
    for (const label of [
      'OPERATION WATCH · ACTS I–III · RESULTS',
      'ACT II · SHIFT 05 · Artifact',
      'ACT II · SHIFT 06 · Siege',
      'Iron Tide',
      'Broken Signal',
    ]) {
      expect(last?.html, label).toContain(label);
    }
    expect((last?.html ?? '').match(/<article /g)).toHaveLength(14);
  });

  it('presents the foundry finale and the Act III reactor opener in launcher, scenes, briefings and archive', () => {
    const completeIds = ['first-watch', 'breach', 'colossus', 'quiet-hour', 'iron-tide', 'broken-signal'];
    const ru = harness();
    for (const id of completeIds) expect(ru.career.completeCampaignMission(id)).toBe(true);
    ru.view.drawLauncher();
    let host = ru.dom.staticButtons.get('campaignStart');
    expect(host?.innerHTML).toContain('Акт II · Смена 07 / 14');
    expect(host?.innerHTML).toContain('ПРОДОЛЖИТЬ СМЕНУ');
    expect(host?.innerHTML).toContain('Белое каление');
    expect(host?.setAttribute).toHaveBeenLastCalledWith(
      'aria-label',
      'Акт II, смена 7: Белое каление. Открыть брифинг',
    );
    ru.view.open();
    let last = ru.popCalls.at(-1);
    expect(last?.type).toBe('campaignScene');
    expect(last?.title).toBe('Акт II · Смена 07 / 14 · Белое каление');
    expect(last?.html).toContain('ЛИТЕЙНЫЙ ДВОР · 07:40');
    expect(last?.html).toContain('Белое каление');
    expect(last?.html).toContain('01 / 03');
    ru.click('campaignSkip');
    last = ru.popCalls.at(-1);
    expect(last?.type).toBe('campaignBriefing');
    expect(last?.title).toBe('Акт II · Смена 07 / 14');
    for (const label of [
      'ОПЕРАЦИЯ «ВАХТА» · Акт II · НЕБЕСНЫЙ РУБЕЖ',
      '240 очков',
      'Захват',
      '5 мин',
      'Тяжёлая',
    ]) {
      expect(last?.html, label).toContain(label);
    }
    expect(ru.career.completeCampaignMission('white-heat')).toBe(true);
    ru.view.drawLauncher();
    host = ru.dom.staticButtons.get('campaignStart');
    expect(host?.innerHTML).toContain('Акт III · Смена 08 / 14');
    expect(host?.innerHTML).toContain('Реакторный контур');
    expect(host?.setAttribute).toHaveBeenLastCalledWith(
      'aria-label',
      'Акт III, смена 8: Реакторный контур. Открыть брифинг',
    );
    ru.view.open();
    last = ru.popCalls.at(-1);
    expect(last?.type).toBe('campaignScene');
    expect(last?.title).toBe('Акт III · Смена 08 / 14 · Реакторный контур');
    expect(last?.html).toContain('РЕАКТОРНЫЙ КОНТУР · 08:05');
    ru.click('campaignSkip');
    last = ru.popCalls.at(-1);
    expect(last?.type).toBe('campaignBriefing');
    expect(last?.title).toBe('Акт III · Смена 08 / 14');
    for (const label of [
      'ОПЕРАЦИЯ «ВАХТА» · Акт III · НЕБЕСНЫЙ РУБЕЖ',
      'пять волн',
      'Осада',
      '9 мин',
      'Кошмар',
    ]) {
      expect(last?.html, label).toContain(label);
    }
    expect(ru.career.completeCampaignMission('reactor-loop')).toBe(true);
    expect(ru.career.completeCampaignMission('casting-cores')).toBe(true);
    expect(ru.career.completeCampaignMission('core-echo')).toBe(true);
    expect(ru.career.completeCampaignMission('foundry-warden')).toBe(true);
    expect(ru.career.completeCampaignMission('three-loops')).toBe(true);
    expect(ru.career.completeCampaignMission('heart-mold')).toBe(true);
    expect(ru.career.completeCampaignMission('cold-shutdown')).toBe(true);
    ru.view.open();
    last = ru.popCalls.at(-1);
    expect(last?.type).toBe('campaignArchive');
    expect(last?.html).toContain('ОПЕРАЦИЯ «ВАХТА» · АКТЫ I–III · ИТОГИ');
    expect(last?.html).toContain('Все смены первого, второго и третьего актов пройдены.');
    expect(last?.html).toContain('Акт II · СМЕНА 07 · Захват');
    expect(last?.html).toContain('Акт III · СМЕНА 08 · Осада');
    expect(last?.html).toContain('Белое каление');
    expect(last?.html).toContain('Реакторный контур');
    expect((last?.html ?? '').match(/<article /g)).toHaveLength(14);
    expect((last?.html ?? '').match(/data-act="3"/g)?.length).toBeGreaterThanOrEqual(2);

    const en = harness();
    for (const id of completeIds) expect(en.career.completeCampaignMission(id)).toBe(true);
    setLocale('en-US');
    en.view.drawLauncher();
    host = en.dom.staticButtons.get('campaignStart');
    expect(host?.innerHTML).toContain('ACT II · Shift 07 / 14');
    expect(host?.innerHTML).toContain('CONTINUE SHIFT');
    expect(host?.innerHTML).toContain('White Heat');
    expect(host?.setAttribute).toHaveBeenLastCalledWith(
      'aria-label',
      'ACT II, shift 7: White Heat. Open briefing',
    );
    en.view.open();
    last = en.popCalls.at(-1);
    expect(last?.type).toBe('campaignScene');
    expect(last?.title).toBe('ACT II · Shift 07 / 14 · White Heat');
    expect(CYRILLIC.test(last?.html ?? '')).toBe(false);
    expect(last?.html).toContain('FOUNDRY FLOOR · 07:40');
    expect(last?.html).toContain('01 / 03');
    en.click('campaignSkip');
    last = en.popCalls.at(-1);
    expect(last?.type).toBe('campaignBriefing');
    expect(CYRILLIC.test(last?.html ?? '')).toBe(false);
    for (const label of ['OPERATION WATCH · ACT II · SKYLINE', '240 points', 'Capture', '5 min', 'Hard']) {
      expect(last?.html, label).toContain(label);
    }
    expect(en.career.completeCampaignMission('white-heat')).toBe(true);
    en.view.drawLauncher();
    host = en.dom.staticButtons.get('campaignStart');
    expect(host?.innerHTML).toContain('ACT III · Shift 08 / 14');
    expect(host?.innerHTML).toContain('Reactor Loop');
    expect(host?.setAttribute).toHaveBeenLastCalledWith(
      'aria-label',
      'ACT III, shift 8: Reactor Loop. Open briefing',
    );
    en.view.open();
    last = en.popCalls.at(-1);
    expect(last?.type).toBe('campaignScene');
    expect(last?.title).toBe('ACT III · Shift 08 / 14 · Reactor Loop');
    expect(CYRILLIC.test(last?.html ?? '')).toBe(false);
    expect(last?.html).toContain('REACTOR LOOP · 08:05');
    en.click('campaignSkip');
    last = en.popCalls.at(-1);
    expect(last?.type).toBe('campaignBriefing');
    expect(CYRILLIC.test(last?.html ?? '')).toBe(false);
    for (const label of [
      'OPERATION WATCH · ACT III · SKYLINE',
      'five waves',
      'Siege',
      '9 min',
      'Nightmare',
    ]) {
      expect(last?.html, label).toContain(label);
    }
    expect(en.career.completeCampaignMission('reactor-loop')).toBe(true);
    expect(en.career.completeCampaignMission('casting-cores')).toBe(true);
    expect(en.career.completeCampaignMission('core-echo')).toBe(true);
    expect(en.career.completeCampaignMission('foundry-warden')).toBe(true);
    expect(en.career.completeCampaignMission('three-loops')).toBe(true);
    expect(en.career.completeCampaignMission('heart-mold')).toBe(true);
    expect(en.career.completeCampaignMission('cold-shutdown')).toBe(true);
    en.view.open();
    last = en.popCalls.at(-1);
    expect(last?.type).toBe('campaignArchive');
    expect(CYRILLIC.test(last?.html ?? '')).toBe(false);
    for (const label of [
      'OPERATION WATCH · ACTS I–III · RESULTS',
      'All shifts of the first, second and third acts are complete.',
      'ACT II · SHIFT 07 · Capture',
      'ACT III · SHIFT 08 · Siege',
      'White Heat',
      'Reactor Loop',
    ]) {
      expect(last?.html, label).toContain(label);
    }
    expect((last?.html ?? '').match(/<article /g)).toHaveLength(14);
  });

  it('presents casting-cores and core-echo as Act III missions 9 and 10 of 14 in both locales', () => {
    const firstEight = [
      'first-watch',
      'breach',
      'colossus',
      'quiet-hour',
      'iron-tide',
      'broken-signal',
      'white-heat',
      'reactor-loop',
    ];
    const ru = harness();
    for (const id of firstEight) expect(ru.career.completeCampaignMission(id)).toBe(true);
    ru.view.drawLauncher();
    let host = ru.dom.staticButtons.get('campaignStart');
    expect(host?.innerHTML).toContain('Акт III · Смена 09 / 14');
    expect(host?.innerHTML).toContain('ПРОДОЛЖИТЬ СМЕНУ');
    expect(host?.innerHTML).toContain('Литейные ядра');
    expect(host?.setAttribute).toHaveBeenLastCalledWith(
      'aria-label',
      'Акт III, смена 9: Литейные ядра. Открыть брифинг',
    );
    ru.view.open();
    let last = ru.popCalls.at(-1);
    expect(last?.type).toBe('campaignScene');
    expect(last?.title).toBe('Акт III · Смена 09 / 14 · Литейные ядра');
    expect(last?.html).toContain('ЛИТЕЙНЫЙ ДВОР · 07:55');
    expect(last?.html).toContain('Литейные ядра');
    expect(last?.html).toContain('01 / 03');
    ru.click('campaignSkip');
    last = ru.popCalls.at(-1);
    expect(last?.type).toBe('campaignBriefing');
    expect(last?.title).toBe('Акт III · Смена 09 / 14');
    for (const label of [
      'ОПЕРАЦИЯ «ВАХТА» · Акт III · НЕБЕСНЫЙ РУБЕЖ',
      '45 очков',
      'Сбор ресурсов',
      '6 мин',
      'Кошмар',
    ]) {
      expect(last?.html, label).toContain(label);
    }
    expect(ru.career.completeCampaignMission('casting-cores')).toBe(true);
    ru.view.drawLauncher();
    host = ru.dom.staticButtons.get('campaignStart');
    expect(host?.innerHTML).toContain('Акт III · Смена 10 / 14');
    expect(host?.innerHTML).toContain('Эхо ядра');
    expect(host?.setAttribute).toHaveBeenLastCalledWith(
      'aria-label',
      'Акт III, смена 10: Эхо ядра. Открыть брифинг',
    );
    ru.view.open();
    last = ru.popCalls.at(-1);
    expect(last?.type).toBe('campaignScene');
    expect(last?.title).toBe('Акт III · Смена 10 / 14 · Эхо ядра');
    expect(last?.html).toContain('РЕАКТОРНЫЙ КОНТУР · 08:20');
    ru.click('campaignSkip');
    last = ru.popCalls.at(-1);
    expect(last?.type).toBe('campaignBriefing');
    expect(last?.title).toBe('Акт III · Смена 10 / 14');
    for (const label of [
      'ОПЕРАЦИЯ «ВАХТА» · Акт III · НЕБЕСНЫЙ РУБЕЖ',
      '32 очка',
      'Артефакт',
      '5 мин',
      'Кошмар',
    ]) {
      expect(last?.html, label).toContain(label);
    }
    expect(ru.career.completeCampaignMission('core-echo')).toBe(true);
    expect(ru.career.completeCampaignMission('foundry-warden')).toBe(true);
    expect(ru.career.completeCampaignMission('three-loops')).toBe(true);
    expect(ru.career.completeCampaignMission('heart-mold')).toBe(true);
    expect(ru.career.completeCampaignMission('cold-shutdown')).toBe(true);
    ru.view.open();
    last = ru.popCalls.at(-1);
    expect(last?.type).toBe('campaignArchive');
    expect(last?.html).toContain('Акт III · СМЕНА 09 · Сбор ресурсов');
    expect(last?.html).toContain('Акт III · СМЕНА 10 · Артефакт');
    expect(last?.html).toContain('Литейные ядра');
    expect(last?.html).toContain('Эхо ядра');
    expect((last?.html ?? '').match(/<article /g)).toHaveLength(14);

    const en = harness();
    for (const id of firstEight) expect(en.career.completeCampaignMission(id)).toBe(true);
    setLocale('en-US');
    en.view.drawLauncher();
    host = en.dom.staticButtons.get('campaignStart');
    expect(host?.innerHTML).toContain('ACT III · Shift 09 / 14');
    expect(host?.innerHTML).toContain('Casting Cores');
    expect(host?.setAttribute).toHaveBeenLastCalledWith(
      'aria-label',
      'ACT III, shift 9: Casting Cores. Open briefing',
    );
    en.view.open();
    last = en.popCalls.at(-1);
    expect(last?.type).toBe('campaignScene');
    expect(last?.title).toBe('ACT III · Shift 09 / 14 · Casting Cores');
    expect(CYRILLIC.test(last?.html ?? '')).toBe(false);
    expect(last?.html).toContain('FOUNDRY FLOOR · 07:55');
    en.click('campaignSkip');
    last = en.popCalls.at(-1);
    expect(last?.type).toBe('campaignBriefing');
    expect(CYRILLIC.test(last?.html ?? '')).toBe(false);
    for (const label of [
      'OPERATION WATCH · ACT III · SKYLINE',
      '45 points',
      'Resource Run',
      '6 min',
      'Nightmare',
    ]) {
      expect(last?.html, label).toContain(label);
    }
    expect(en.career.completeCampaignMission('casting-cores')).toBe(true);
    en.view.drawLauncher();
    host = en.dom.staticButtons.get('campaignStart');
    expect(host?.innerHTML).toContain('ACT III · Shift 10 / 14');
    expect(host?.innerHTML).toContain('Core Echo');
    expect(host?.setAttribute).toHaveBeenLastCalledWith(
      'aria-label',
      'ACT III, shift 10: Core Echo. Open briefing',
    );
    en.view.open();
    last = en.popCalls.at(-1);
    expect(last?.type).toBe('campaignScene');
    expect(last?.title).toBe('ACT III · Shift 10 / 14 · Core Echo');
    expect(CYRILLIC.test(last?.html ?? '')).toBe(false);
    expect(last?.html).toContain('REACTOR LOOP · 08:20');
    en.click('campaignSkip');
    last = en.popCalls.at(-1);
    expect(last?.type).toBe('campaignBriefing');
    expect(CYRILLIC.test(last?.html ?? '')).toBe(false);
    for (const label of [
      'OPERATION WATCH · ACT III · SKYLINE',
      '32 points',
      'Artifact',
      '5 min',
      'Nightmare',
    ]) {
      expect(last?.html, label).toContain(label);
    }
    expect(en.career.completeCampaignMission('core-echo')).toBe(true);
    expect(en.career.completeCampaignMission('foundry-warden')).toBe(true);
    expect(en.career.completeCampaignMission('three-loops')).toBe(true);
    expect(en.career.completeCampaignMission('heart-mold')).toBe(true);
    expect(en.career.completeCampaignMission('cold-shutdown')).toBe(true);
    en.view.open();
    last = en.popCalls.at(-1);
    expect(last?.type).toBe('campaignArchive');
    expect(CYRILLIC.test(last?.html ?? '')).toBe(false);
    for (const label of [
      'ACT III · SHIFT 09 · Resource Run',
      'ACT III · SHIFT 10 · Artifact',
      'Casting Cores',
      'Core Echo',
    ]) {
      expect(last?.html, label).toContain(label);
    }
    expect((last?.html ?? '').match(/<article /g)).toHaveLength(14);
  });

  it('presents the final four Act III missions and the fourteen-card campaign archive in both locales', () => {
    const firstTen = [
      'first-watch',
      'breach',
      'colossus',
      'quiet-hour',
      'iron-tide',
      'broken-signal',
      'white-heat',
      'reactor-loop',
      'casting-cores',
      'core-echo',
    ];
    const finale = [
      {
        id: 'foundry-warden',
        progress: 'Акт III · Смена 11 / 14',
        title: 'Страж горна',
        aria: 'Акт III, смена 11: Страж горна. Открыть брифинг',
        sceneTitle: 'Акт III · Смена 11 / 14 · Страж горна',
        sceneKicker: 'ЛИТЕЙНЫЙ ДВОР · 07:40',
        briefing: ['Осада', '9 мин', 'Кошмар', 'Стража'],
        card: 'Акт III · СМЕНА 11 · Осада',
      },
      {
        id: 'three-loops',
        progress: 'Акт III · Смена 12 / 14',
        title: 'Три контура',
        aria: 'Акт III, смена 12: Три контура. Открыть брифинг',
        sceneTitle: 'Акт III · Смена 12 / 14 · Три контура',
        sceneKicker: 'РЕАКТОРНЫЙ КОНТУР · 08:45',
        briefing: ['Захват', '5 мин', 'Кошмар', '220 очков'],
        card: 'Акт III · СМЕНА 12 · Захват',
      },
      {
        id: 'heart-mold',
        progress: 'Акт III · Смена 13 / 14',
        title: 'Сердце в форме',
        aria: 'Акт III, смена 13: Сердце в форме. Открыть брифинг',
        sceneTitle: 'Акт III · Смена 13 / 14 · Сердце в форме',
        sceneKicker: 'ЛИТЕЙНЫЙ ДВОР · 09:05',
        briefing: ['Артефакт', '5 мин', 'Кошмар', 'эхо-сердце'],
        card: 'Акт III · СМЕНА 13 · Артефакт',
      },
      {
        id: 'cold-shutdown',
        progress: 'Акт III · Смена 14 / 14',
        title: 'Холодный останов',
        aria: 'Акт III, смена 14: Холодный останов. Открыть брифинг',
        sceneTitle: 'Акт III · Смена 14 / 14 · Холодный останов',
        sceneKicker: 'РЕАКТОРНЫЙ КОНТУР · 09:20',
        briefing: ['Сбор ресурсов', '8 мин', 'Кошмар', '70 очков'],
        card: 'Акт III · СМЕНА 14 · Сбор ресурсов',
      },
    ];
    const ru = harness();
    for (const id of firstTen) expect(ru.career.completeCampaignMission(id)).toBe(true);
    for (const entry of finale) {
      ru.view.drawLauncher();
      const host = ru.dom.staticButtons.get('campaignStart');
      expect(host?.innerHTML, entry.id).toContain(entry.progress);
      expect(host?.innerHTML, entry.id).toContain(entry.title);
      expect(host?.setAttribute).toHaveBeenLastCalledWith('aria-label', entry.aria);
      ru.view.open();
      let last = ru.popCalls.at(-1);
      expect(last?.type).toBe('campaignScene');
      expect(last?.title).toBe(entry.sceneTitle);
      expect(last?.html).toContain(entry.sceneKicker);
      ru.click('campaignSkip');
      last = ru.popCalls.at(-1);
      expect(last?.type).toBe('campaignBriefing');
      expect(last?.title).toBe(entry.progress);
      expect(last?.html).toContain('ОПЕРАЦИЯ «ВАХТА» · Акт III · НЕБЕСНЫЙ РУБЕЖ');
      for (const label of entry.briefing) expect(last?.html, `${entry.id}: ${label}`).toContain(label);
      expect(ru.career.completeCampaignMission(entry.id)).toBe(true);
    }
    ru.view.drawLauncher();
    expect(ru.dom.staticButtons.get('campaignStart')?.innerHTML).toContain('СМЕНЫ ПРОЙДЕНЫ');
    expect(ru.dom.staticButtons.get('campaignStart')?.innerHTML).toContain('14 / 14');
    ru.view.open();
    let last = ru.popCalls.at(-1);
    expect(last?.type).toBe('campaignArchive');
    expect(last?.html).toContain('ОПЕРАЦИЯ «ВАХТА» · АКТЫ I–III · ИТОГИ');
    expect(last?.html).toContain('Все смены первого, второго и третьего актов пройдены.');
    for (const entry of finale) {
      expect(last?.html, entry.id).toContain(entry.card);
      expect(last?.html, entry.id).toContain(entry.title);
    }
    expect((last?.html ?? '').match(/<article /g)).toHaveLength(14);

    const enFinale = [
      {
        id: 'foundry-warden',
        progress: 'ACT III · Shift 11 / 14',
        title: 'Furnace Warden',
        aria: 'ACT III, shift 11: Furnace Warden. Open briefing',
        sceneTitle: 'ACT III · Shift 11 / 14 · Furnace Warden',
        sceneKicker: 'FOUNDRY FLOOR · 07:40',
        briefing: ['Siege', '9 min', 'Nightmare', 'Warden'],
        card: 'ACT III · SHIFT 11 · Siege',
      },
      {
        id: 'three-loops',
        progress: 'ACT III · Shift 12 / 14',
        title: 'Three Loops',
        aria: 'ACT III, shift 12: Three Loops. Open briefing',
        sceneTitle: 'ACT III · Shift 12 / 14 · Three Loops',
        sceneKicker: 'REACTOR LOOP · 08:45',
        briefing: ['Capture', '5 min', 'Nightmare', '220 points'],
        card: 'ACT III · SHIFT 12 · Capture',
      },
      {
        id: 'heart-mold',
        progress: 'ACT III · Shift 13 / 14',
        title: 'Heart in the Mold',
        aria: 'ACT III, shift 13: Heart in the Mold. Open briefing',
        sceneTitle: 'ACT III · Shift 13 / 14 · Heart in the Mold',
        sceneKicker: 'FOUNDRY FLOOR · 09:05',
        briefing: ['Artifact', '5 min', 'Nightmare', 'echo heart'],
        card: 'ACT III · SHIFT 13 · Artifact',
      },
      {
        id: 'cold-shutdown',
        progress: 'ACT III · Shift 14 / 14',
        title: 'Cold Shutdown',
        aria: 'ACT III, shift 14: Cold Shutdown. Open briefing',
        sceneTitle: 'ACT III · Shift 14 / 14 · Cold Shutdown',
        sceneKicker: 'REACTOR LOOP · 09:20',
        briefing: ['Resource Run', '8 min', 'Nightmare', '70 points'],
        card: 'ACT III · SHIFT 14 · Resource Run',
      },
    ];
    const en = harness();
    for (const id of firstTen) expect(en.career.completeCampaignMission(id)).toBe(true);
    setLocale('en-US');
    for (const entry of enFinale) {
      en.view.drawLauncher();
      const host = en.dom.staticButtons.get('campaignStart');
      expect(host?.innerHTML, entry.id).toContain(entry.progress);
      expect(host?.innerHTML, entry.id).toContain(entry.title);
      expect(host?.setAttribute).toHaveBeenLastCalledWith('aria-label', entry.aria);
      en.view.open();
      const scene = en.popCalls.at(-1);
      expect(scene?.type).toBe('campaignScene');
      expect(scene?.title).toBe(entry.sceneTitle);
      expect(CYRILLIC.test(scene?.html ?? '')).toBe(false);
      expect(scene?.html).toContain(entry.sceneKicker);
      en.click('campaignSkip');
      const briefing = en.popCalls.at(-1);
      expect(briefing?.type).toBe('campaignBriefing');
      expect(briefing?.title).toBe(entry.progress);
      expect(CYRILLIC.test(briefing?.html ?? '')).toBe(false);
      expect(briefing?.html).toContain('OPERATION WATCH · ACT III · SKYLINE');
      for (const label of entry.briefing) expect(briefing?.html, `${entry.id}: ${label}`).toContain(label);
      expect(en.career.completeCampaignMission(entry.id)).toBe(true);
    }
    en.view.drawLauncher();
    expect(en.dom.staticButtons.get('campaignStart')?.innerHTML).toContain('ALL SHIFTS COMPLETE');
    expect(en.dom.staticButtons.get('campaignStart')?.innerHTML).toContain('14 / 14');
    en.view.open();
    last = en.popCalls.at(-1);
    expect(last?.type).toBe('campaignArchive');
    expect(CYRILLIC.test(last?.html ?? '')).toBe(false);
    expect(last?.html).toContain('OPERATION WATCH · ACTS I–III · RESULTS');
    expect(last?.html).toContain('All shifts of the first, second and third acts are complete.');
    for (const entry of enFinale) {
      expect(last?.html, entry.id).toContain(entry.card);
      expect(last?.html, entry.id).toContain(entry.title);
    }
    expect((last?.html ?? '').match(/<article /g)).toHaveLength(14);
  });
});
