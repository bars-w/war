import { afterEach, describe, expect, it } from 'vitest';
import { freeBuild, roleInfo, roles, ASSAULT, INFILTRATOR, DESTROYER, DEFENDER, MEDIC } from './classes';
import { resetLocale, setLocale } from '../../i18n';

afterEach(() => resetLocale());

const RU_NAMES = ['Штурмовик', 'Диверсант', 'Разрушитель', 'Защитник', 'Медик'];
const EN_NAMES = ['Assault', 'Infiltrator', 'Destroyer', 'Defender', 'Medic'];

describe('role metadata localization', () => {
  it('keeps Russian role names and perks by default', () => {
    expect(roles.map((role) => role.name)).toEqual(RU_NAMES);
    expect(roleInfo(ASSAULT).perk).toBe('Ракета и турель для огневой поддержки');
    expect(roleInfo(MEDIC).name).toBe('Медик');
    expect(roleInfo(MEDIC).perk).toBe('Граната и станция восстанавливают щиты');
    expect(freeBuild.name).toBe('Без класса (архив)');
    expect(freeBuild.perk).toBe('Архивный комплект старой версии');
    expect(roleInfo(99)).toBe(freeBuild);
  });

  it('switches names and perks to English for roles and the archive fallback', () => {
    setLocale('en');
    expect(roles.map((role) => role.name)).toEqual(EN_NAMES);
    expect([ASSAULT, INFILTRATOR, DESTROYER, DEFENDER, MEDIC].map((id) => roleInfo(id).name)).toEqual(
      EN_NAMES,
    );
    expect(roleInfo(ASSAULT).perk).toBe('Rocket and turret for fire support');
    expect(roleInfo(INFILTRATOR).perk).toBe('Dart poisons; trap immobilizes');
    expect(roleInfo(DESTROYER).perk).toBe('Grenade and mine deal area damage');
    expect(roleInfo(DEFENDER).perk).toBe('Directional shield and protective dome');
    expect(roleInfo(MEDIC).perk).toBe('Grenade and station restore shields');
    expect(freeBuild.name).toBe('No class (archive)');
    expect(freeBuild.perk).toBe('Archived legacy loadout');
    expect(roleInfo(-1)).toBe(freeBuild);
  });

  it('keeps icons, tints, schools and weapons unchanged across languages', () => {
    const before = roles.map((role) => ({
      icon: role.icon,
      tint: role.tint,
      schools: [...role.schools],
      weapons: role.weapons.length,
    }));
    setLocale('en');
    const after = roles.map((role) => ({
      icon: role.icon,
      tint: role.tint,
      schools: [...role.schools],
      weapons: role.weapons.length,
    }));
    expect(after).toEqual(before);
    expect(before.map((role) => role.icon)).toEqual(['assault', 'aim', 'blast', 'shield', 'medic']);
    expect(before.map((role) => role.tint)).toEqual(['#ffc369', '#cfabff', '#ff9373', '#6edfff', '#62f4b2']);
    expect(freeBuild.icon).toBe('slots');
    expect(freeBuild.tint).toBe('#c0d5e9');
  });

  it('reflects the active locale immediately after switching back and forth', () => {
    expect(roleInfo(INFILTRATOR).name).toBe('Диверсант');
    setLocale('en');
    expect(roleInfo(INFILTRATOR).name).toBe('Infiltrator');
    expect(freeBuild.name).toBe('No class (archive)');
    setLocale('ru');
    expect(roleInfo(INFILTRATOR).name).toBe('Диверсант');
    expect(roleInfo(INFILTRATOR).perk).toBe('Дротик отравляет, ловушка обездвиживает');
    expect(freeBuild.name).toBe('Без класса (архив)');
  });
});
