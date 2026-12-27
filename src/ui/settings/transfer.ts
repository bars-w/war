import { fmt, button, must, input } from '../components/dom';
import type { CareerImportSummary } from '../../features/career/career.store';
import type { CareerView } from '../../features/career/career.types';
import type { HangarPlatform, UiPop, UiToast } from '../components/ui.types';

export interface TransferDeps {
  readonly platform: HangarPlatform;
  readonly toast: UiToast;
  readonly panel: HTMLElement;
  readonly pop: UiPop;
  readonly close: () => void;
  readonly profile: () => CareerView;
  readonly preview: (raw: unknown) => CareerImportSummary | null;
  readonly replace: (raw: unknown) => boolean;
  /** Lets the import dialog stay honest when storage refused the accepted profile. */
  readonly persisted?: () => boolean;
}

export interface TransferController {
  /** Open the profile file picker; the chosen file is previewed before replacement. */
  chooseProfile(): void;
}

function saveAs(filename: string, content: string, type: string): void {
  const file = new Blob([content], { type });
  const link = document.createElement('a');
  link.download = filename;
  link.href = URL.createObjectURL(file);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 3000);
}

/** Download the current in-memory profile as a pretty-printed JSON backup. */
export function downloadProfile(profile: CareerView): void {
  saveAs('Sector-07-profile.json', JSON.stringify(profile, null, 2), 'application/json');
}

/** Download the exact unreadable bytes retained in storage, without modifying them. */
export function downloadCorruptSave(sourceKey: string, raw: string): void {
  const safeKey = sourceKey.replace(/[^a-z0-9.-]/gi, '_');
  saveAs('Sector-07-damaged-' + safeKey + '.txt', raw, 'text/plain;charset=utf-8');
}

export function bindTransfer({
  platform,
  toast,
  panel,
  pop,
  close,
  profile,
  preview,
  replace,
  persisted,
}: TransferDeps): TransferController {
  const full = must('full');
  const fileInput = input('file');

  async function toggleFullscreen(): Promise<void> {
    try {
      await platform.fullscreen.toggle();
    } catch {
      toast('Полноэкранный режим недоступен');
    }
  }
  full.onclick = () => {
    void toggleFullscreen();
  };
  platform.fullscreen.onChange((active) => {
    full.textContent = active ? 'В окно' : 'На весь экран';
  });
  must('save').onclick = () => {
    downloadProfile(profile());
  };
  const chooseProfile = (): void => {
    fileInput.click();
  };
  must('load').onclick = chooseProfile;
  async function importProfile(f: File): Promise<void> {
    try {
      if (f.size > 100000) throw new Error('Profile is too large');
      const parsed: unknown = JSON.parse(await f.text());
      const next = preview(parsed);
      if (!next) throw new Error('Invalid profile');
      pop(
        'import',
        'Загрузка профиля',
        '<p>Уровень ' +
          next.level +
          '\u3000 / \u3000 ' +
          fmt(next.credits) +
          ' кредитов\u3000 / \u3000 Матчей ' +
          next.matches +
          '</p><p class="guide">Текущий локальный профиль будет заменён.</p>',
      );
      panel.append(
        button(
          'commit',
          'Заменить профиль',
          () => {
            if (!replace(parsed)) {
              toast('Нужен JSON профиля «Сектора» в формате v4');
              return;
            }
            if (persisted && !persisted()) return;
            toast('Профиль загружен');
          },
          'primary',
        ),
        button('cancel', 'Отмена', close),
      );
    } catch {
      toast('Нужен JSON профиля «Сектора» в формате v4');
    }
  }
  fileInput.onchange = () => {
    const f = fileInput.files?.[0];
    fileInput.value = '';
    if (!f) return;
    void importProfile(f);
  };
  return { chooseProfile };
}
