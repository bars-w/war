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
}: TransferDeps): void {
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
    const file = new Blob([JSON.stringify(profile(), null, 2)], {
      type: 'application/json',
    });
    const link = document.createElement('a');
    link.download = 'Sector-07-profile.json';
    link.href = URL.createObjectURL(file);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 3000);
  };
  must('load').onclick = () => fileInput.click();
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
}
