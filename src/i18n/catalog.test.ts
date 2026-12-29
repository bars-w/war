import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { EN_MESSAGES, RU_MESSAGES } from './index';
import { PLAYGAMA_EN_MESSAGES, PLAYGAMA_RU_MESSAGES } from './playgama-catalog';
import { OWN_SERVER_EN_MESSAGES, OWN_SERVER_RU_MESSAGES } from './own-server-catalog';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const CYRILLIC = /[\u0400-\u04FF]/;

/**
 * Production modules of the isolated online/commerce layer translated in this
 * slice. Static coverage below scans every string literal in them.
 */
const OWNED_LOCALIZED_MODULES = [
  'src/app/WarApp.ts',
  'src/app/online-controller.ts',
  'src/app/online-connection.ts',
  'src/app/commerce-controller.ts',
  'src/app/commerce-android.ts',
  'src/app/commerce-vk.ts',
  'src/app/playgama-online-driver.ts',
  'src/platform/vk/vk-payments-adapter.ts',
  'src/platform/vk/vk-payments-factory.ts',
  'src/ui/hangar/online-ui.ts',
  'src/ui/hangar/commerce-ui.ts',
  'src/features/campaign/campaign.data.ts',
  'src/features/campaign/campaign.ts',
  'src/features/campaign/director.ts',
  'src/ui/hangar/campaign-ui.ts',
  'src/ui/hangar/meta-ui.ts',
  'src/ui/hangar/reports.ts',
  'src/app/loading.ts',
  'src/i18n/game-terms.ts',
  'src/features/battle/modes/domination.ts',
  'src/features/roster/classes.ts',
  'src/features/arena/config.ts',
  'src/ui/hud/boss-hud.ts',
] as const;

/**
 * Base keys intentionally present before the rest of the shell is migrated
 * (shared actions and shop labels reserved for the next i18n round).
 */
const RESERVED_KEYS: readonly string[] = [
  'common.retry',
  'common.close',
  'common.back',
  'common.error',
  'common.loading',
  'commerce.restore.action',
];

type Pair = Readonly<Record<string, string>>;

const BASE_RU: Pair = RU_MESSAGES;
const BASE_EN: Pair = EN_MESSAGES;
const PLAYGAMA_RU: Pair = PLAYGAMA_RU_MESSAGES;
const PLAYGAMA_EN: Pair = PLAYGAMA_EN_MESSAGES;
const OWN_SERVER_RU: Pair = OWN_SERVER_RU_MESSAGES;
const OWN_SERVER_EN: Pair = OWN_SERVER_EN_MESSAGES;

/** All user-facing catalogs of the slice: shared base + lazy platform overlays. */
const ALL_RU: Pair = { ...BASE_RU, ...PLAYGAMA_RU, ...OWN_SERVER_RU };
const ALL_EN: Pair = { ...BASE_EN, ...PLAYGAMA_EN, ...OWN_SERVER_EN };
const ALL_KEYS = new Set<string>(Object.keys(ALL_RU));

interface CatalogFileSpec {
  readonly file: string;
  readonly ru: Pair;
  readonly en: Pair;
  readonly ruStart: string;
  readonly ruEnd: string;
  readonly enStart: string;
  readonly enEnd: string;
}

const CATALOG_FILES: readonly CatalogFileSpec[] = [
  {
    file: 'src/i18n/catalog.ts',
    ru: BASE_RU,
    en: BASE_EN,
    ruStart: 'export const RU_MESSAGES = {',
    ruEnd: 'export type MessageKey',
    enStart: 'export const EN_MESSAGES:',
    enEnd: 'export const MESSAGES:',
  },
  {
    file: 'src/i18n/playgama-catalog.ts',
    ru: PLAYGAMA_RU,
    en: PLAYGAMA_EN,
    ruStart: 'export const PLAYGAMA_RU_MESSAGES = {',
    ruEnd: 'export type PlaygamaMessageKey',
    enStart: 'export const PLAYGAMA_EN_MESSAGES:',
    enEnd: 'const PLAYGAMA_MESSAGES =',
  },
  {
    file: 'src/i18n/own-server-catalog.ts',
    ru: OWN_SERVER_RU,
    en: OWN_SERVER_EN,
    ruStart: 'export const OWN_SERVER_RU_MESSAGES = {',
    ruEnd: 'export type OwnServerMessageKey',
    enStart: 'export const OWN_SERVER_EN_MESSAGES:',
    enEnd: 'const OWN_SERVER_MESSAGES =',
  },
];

interface SourceLiteral {
  readonly text: string;
  readonly line: number;
}

function collectLiterals(file: string): { readonly literals: SourceLiteral[]; readonly tKeys: string[] } {
  const source = readFileSync(`${ROOT}${file}`, 'utf8');
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const literals: SourceLiteral[] = [];
  const tKeys: string[] = [];
  const push = (text: string, node: ts.Node): void => {
    literals.push({
      text,
      line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1,
    });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      push(node.text, node);
    } else if (ts.isTemplateExpression(node)) {
      push(node.head.text, node.head);
      for (const span of node.templateSpans) push(span.literal.text, span.literal);
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const callee = node.expression.text;
      // t(key) / playgamaT(key) / ownServerT(key) use argument 0;
      // translate(locale, key) / translatePlaygama(locale, key) use argument 1.
      const argIndex =
        callee === 't' || callee === 'playgamaT' || callee === 'ownServerT'
          ? 0
          : callee === 'translate' || callee === 'translatePlaygama' || callee === 'translateOwnServer'
            ? 1
            : -1;
      const arg = argIndex >= 0 ? node.arguments[argIndex] : undefined;
      if (arg !== undefined && ts.isStringLiteral(arg)) tKeys.push(arg.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return { literals, tKeys };
}

function keysInSourceBlock(source: string, startMarker: string, endMarker: string): string[] {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  expect(start, startMarker).toBeGreaterThanOrEqual(0);
  expect(end, endMarker).toBeGreaterThan(start);
  return [...source.slice(start, end).matchAll(/^ {2}'([^']+)':/gm)].map((match) => match[1] ?? '');
}

function placeholders(template: string): string[] {
  return [...template.matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g)].map((match) => match[1] ?? '').sort();
}

describe('i18n catalog integrity', () => {
  it('keeps the shared base catalog complete in RU and EN with no extras, misses or duplicates', () => {
    const ruKeys = Object.keys(BASE_RU);
    const enKeys = Object.keys(BASE_EN);
    expect(new Set(ruKeys).size).toBe(ruKeys.length);
    expect(enKeys).toHaveLength(ruKeys.length);
    expect([...enKeys].sort()).toEqual([...ruKeys].sort());
    const spec = CATALOG_FILES[0];
    const source = readFileSync(new URL('./catalog.ts', import.meta.url), 'utf8');
    const ruSourceKeys = keysInSourceBlock(source, spec?.ruStart ?? '', spec?.ruEnd ?? '');
    const enSourceKeys = keysInSourceBlock(source, spec?.enStart ?? '', spec?.enEnd ?? '');
    expect(ruSourceKeys).toHaveLength(ruKeys.length);
    expect(enSourceKeys).toHaveLength(enKeys.length);
    expect(new Set(ruSourceKeys).size).toBe(ruSourceKeys.length);
    expect(new Set(enSourceKeys).size).toBe(enSourceKeys.length);
    expect([...ruSourceKeys].sort()).toEqual([...ruKeys].sort());
    expect([...enSourceKeys].sort()).toEqual([...enKeys].sort());
  });

  it('keeps each lazy platform overlay complete in RU and EN with no duplicates and disjoint keys', () => {
    for (const spec of CATALOG_FILES.slice(1)) {
      const ruKeys = Object.keys(spec.ru);
      const enKeys = Object.keys(spec.en);
      expect(ruKeys.length, spec.file).toBeGreaterThan(0);
      expect(new Set(ruKeys).size, spec.file).toBe(ruKeys.length);
      expect(enKeys, spec.file).toHaveLength(ruKeys.length);
      expect([...enKeys].sort(), spec.file).toEqual([...ruKeys].sort());
      const source = readFileSync(`${ROOT}${spec.file}`, 'utf8');
      const ruSourceKeys = keysInSourceBlock(source, spec.ruStart, spec.ruEnd);
      const enSourceKeys = keysInSourceBlock(source, spec.enStart, spec.enEnd);
      expect(ruSourceKeys, spec.file).toHaveLength(ruKeys.length);
      expect(enSourceKeys, spec.file).toHaveLength(enKeys.length);
      expect(new Set(ruSourceKeys).size, spec.file).toBe(ruSourceKeys.length);
      expect(new Set(enSourceKeys).size, spec.file).toBe(enSourceKeys.length);
      expect([...ruSourceKeys].sort(), spec.file).toEqual([...ruKeys].sort());
      expect([...enSourceKeys].sort(), spec.file).toEqual([...enKeys].sort());
      for (const key of ruKeys) {
        expect(Object.prototype.hasOwnProperty.call(BASE_RU, key), `${spec.file}: ${key}`).toBe(false);
      }
    }
    expect(
      Object.keys(PLAYGAMA_RU).some(
        (key) => /playgama/i.test(key) || /playgama/i.test(PLAYGAMA_RU[key] ?? ''),
      ),
    ).toBe(true);
    // Brand isolation: the shared catalog bundled into web/VK artifacts and
    // the lazy overlays must not cross-leak platform markers.
    expect(JSON.stringify([BASE_RU, BASE_EN])).not.toMatch(/playgama/i);
    expect(JSON.stringify([BASE_RU, BASE_EN])).not.toContain('VITE_ONLINE_SERVER_URL');
    expect(JSON.stringify(PLAYGAMA_RU)).not.toContain('VITE_ONLINE_SERVER_URL');
    expect(JSON.stringify(OWN_SERVER_RU)).toContain('VITE_ONLINE_SERVER_URL');
  });

  it('keeps every RU and EN value non-empty with matching interpolation placeholders', () => {
    for (const spec of CATALOG_FILES) {
      for (const key of Object.keys(spec.ru)) {
        expect(spec.ru[key]?.trim().length, `${spec.file}: empty RU value for ${key}`).toBeGreaterThan(0);
        expect(spec.en[key]?.trim().length, `${spec.file}: empty EN value for ${key}`).toBeGreaterThan(0);
        expect(placeholders(spec.en[key] ?? ''), `${spec.file}: placeholder mismatch for ${key}`).toEqual(
          placeholders(spec.ru[key] ?? ''),
        );
        expect(
          CYRILLIC.test(spec.en[key] ?? ''),
          `${spec.file}: Cyrillic leaked into EN value for ${key}`,
        ).toBe(false);
      }
    }
  });

  it('groups keys by documented namespaces and covers required online/commerce semantics', () => {
    for (const key of Object.keys(ALL_RU)) {
      expect(key).toMatch(/^(common|app|online|commerce|campaign|meta|reports|loading|boss|arena|role|mode|order|hero|wrist|station|weapon)\./);
    }
    const required: readonly string[] = [
      'common.close',
      'common.back',
      'common.error',
      'common.loading',
      'online.mode.duel',
      'online.mode.siege',
      'online.actions.ready',
      'online.connection.selfReconnecting',
      'online.connection.selfReconnectingAttempt',
      'online.rating.failed',
      'online.result.title.victory',
      'online.result.title.defeat',
      'online.result.title.draw',
      'online.notice.hostMigrationUnsupported',
      'online.notice.hostNotHost',
      'online.notice.playgamaUnavailable',
      'online.rating.note.unavailable',
      'online.notice.playgamaLeaderboardLabel',
      'online.result.playgama.annulled',
      'online.notice.serverNotConfigured',
      'commerce.title',
      'commerce.product.buy',
      'commerce.product.owned',
      'commerce.catalog.loading',
      'commerce.catalog.empty',
      'commerce.catalog.error',
      'commerce.reward.watch',
      'commerce.reward.showing',
      'commerce.consent.title',
      'commerce.consent.copy',
      'commerce.consent.allow',
      'commerce.consent.decline',
      'commerce.consent.change',
      'commerce.consent.denied',
      'commerce.consent.granted',
      'commerce.notice.pending',
      'commerce.notice.cancelled',
      'commerce.notice.purchaseUnconfirmed',
      'commerce.notice.purchasesUnavailable',
      'commerce.notice.purchaseAlreadyCounted',
      'commerce.notice.restored',
      'commerce.notice.restoreFailed',
      'commerce.paint.polarNight',
      'commerce.benefit.paintNamed',
      'campaign.progress.shift',
      'campaign.progress.complete',
      'campaign.mission.first-watch.title',
      'campaign.mission.breach.debrief.victoryText',
      'campaign.mission.colossus.radio.last-wave.text',
      'campaign.mission.quiet-hour.lesson.data.body',
      'campaign.act.label',
      'campaign.mission.iron-tide.title',
      'campaign.mission.iron-tide.goal',
      'campaign.mission.iron-tide.opening.2.text',
      'campaign.mission.iron-tide.lesson.hold.body',
      'campaign.mission.iron-tide.radio.tide.text',
      'campaign.mission.iron-tide.debrief.victoryText',
      'campaign.mission.broken-signal.title',
      'campaign.mission.broken-signal.premise',
      'campaign.mission.broken-signal.opening.0.kicker',
      'campaign.mission.broken-signal.lesson.core.title',
      'campaign.mission.broken-signal.radio.second-wave.speaker',
      'campaign.mission.broken-signal.debrief.defeatTitle',
      'campaign.mission.white-heat.title',
      'campaign.mission.white-heat.premise',
      'campaign.mission.white-heat.goal',
      'campaign.mission.white-heat.opening.0.kicker',
      'campaign.mission.white-heat.lesson.hold.body',
      'campaign.mission.white-heat.radio.heat.text',
      'campaign.mission.white-heat.debrief.victoryTitle',
      'campaign.mission.reactor-loop.title',
      'campaign.mission.reactor-loop.premise',
      'campaign.mission.reactor-loop.opening.1.text',
      'campaign.mission.reactor-loop.lesson.heart.title',
      'campaign.mission.reactor-loop.radio.second-wave.speaker',
      'campaign.mission.reactor-loop.debrief.victoryText',
      'campaign.mission.casting-cores.title',
      'campaign.mission.casting-cores.premise',
      'campaign.mission.casting-cores.goal',
      'campaign.mission.casting-cores.opening.0.kicker',
      'campaign.mission.casting-cores.lesson.deliver.body',
      'campaign.mission.casting-cores.radio.almost.text',
      'campaign.mission.casting-cores.debrief.victoryTitle',
      'campaign.mission.core-echo.title',
      'campaign.mission.core-echo.premise',
      'campaign.mission.core-echo.goal',
      'campaign.mission.core-echo.opening.1.title',
      'campaign.mission.core-echo.lesson.echo.title',
      'campaign.mission.core-echo.radio.pressure.text',
      'campaign.mission.core-echo.debrief.defeatText',
      'campaign.mission.foundry-warden.title',
      'campaign.mission.foundry-warden.premise',
      'campaign.mission.foundry-warden.goal',
      'campaign.mission.foundry-warden.opening.1.title',
      'campaign.mission.foundry-warden.lesson.warden.body',
      'campaign.mission.foundry-warden.radio.last-wave.text',
      'campaign.mission.foundry-warden.debrief.victoryTitle',
      'campaign.mission.three-loops.title',
      'campaign.mission.three-loops.premise',
      'campaign.mission.three-loops.goal',
      'campaign.mission.three-loops.lesson.zone.title',
      'campaign.mission.three-loops.radio.first-point.text',
      'campaign.mission.three-loops.debrief.victoryText',
      'campaign.mission.heart-mold.title',
      'campaign.mission.heart-mold.premise',
      'campaign.mission.heart-mold.opening.1.title',
      'campaign.mission.heart-mold.lesson.mark.body',
      'campaign.mission.heart-mold.radio.almost.text',
      'campaign.mission.heart-mold.debrief.defeatTitle',
      'campaign.mission.cold-shutdown.title',
      'campaign.mission.cold-shutdown.premise',
      'campaign.mission.cold-shutdown.goal',
      'campaign.mission.cold-shutdown.lesson.last-shift.body',
      'campaign.mission.cold-shutdown.radio.half.text',
      'campaign.mission.cold-shutdown.debrief.victoryTitle',
      'campaign.mission.cold-shutdown.debrief.victoryText',
      'campaign.mission.cold-shutdown.debrief.defeatTitle',
      'campaign.archive.title',
      'meta.tab.armory',
      'meta.store.tryOn',
      'meta.awards.earned',
      'reports.outcome.victory',
      'reports.meta.ineligible',
      'loading.failed',
      'common.difficulty.normal',
      'common.toHangar',
    ];
    for (const key of required) expect(ALL_KEYS.has(key), key).toBe(true);
    expect(ALL_EN['online.mode.duel']).toBe('Duel 1×1');
    expect(ALL_EN['online.actions.ready']).toBe('Ready');
    expect(ALL_EN['commerce.product.buy']).toBe('Buy');
    expect(ALL_EN['commerce.title']).toBe('Premium currency');
    expect(ALL_EN['commerce.consent.allow']).toBe('Allow');
    expect(ALL_EN['commerce.consent.decline']).toBe('Decline');
    expect(ALL_EN['campaign.mode.domination']).toBe('Capture');
    expect(ALL_EN['campaign.act.label']).toBe('ACT {roman}');
    expect(ALL_EN['campaign.mission.iron-tide.title']).toBe('Iron Tide');
    expect(ALL_EN['campaign.mission.broken-signal.title']).toBe('Broken Signal');
    expect(ALL_EN['campaign.mission.white-heat.title']).toBe('White Heat');
    expect(ALL_EN['campaign.mission.reactor-loop.title']).toBe('Reactor Loop');
    expect(ALL_EN['campaign.mission.casting-cores.title']).toBe('Casting Cores');
    expect(ALL_EN['campaign.mission.core-echo.title']).toBe('Core Echo');
    expect(ALL_EN['campaign.mission.foundry-warden.title']).toBe('Furnace Warden');
    expect(ALL_EN['campaign.mission.three-loops.title']).toBe('Three Loops');
    expect(ALL_EN['campaign.mission.heart-mold.title']).toBe('Heart in the Mold');
    expect(ALL_EN['campaign.mission.cold-shutdown.title']).toBe('Cold Shutdown');
    expect(ALL_EN['meta.tab.armory']).toBe('Armory');
    expect(ALL_EN['reports.outcome.victory']).toBe('Victory');
    expect(ALL_EN['loading.failed']).toBe('Loading failed. Check your connection.');
    expect(ALL_EN['online.notice.serverNotConfigured']).toBe(
      'Online server is not configured. Set the server URL at build time (VITE_ONLINE_SERVER_URL).',
    );
  });
});

describe('i18n coverage of the owned online/commerce layer', () => {
  it('contains no Cyrillic string literals outside the catalogs in localized owned modules', () => {
    const violations: string[] = [];
    for (const file of OWNED_LOCALIZED_MODULES) {
      const { literals } = collectLiterals(file);
      for (const literal of literals) {
        if (CYRILLIC.test(literal.text)) {
          violations.push(`${file}:${literal.line}: ${JSON.stringify(literal.text)}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('references only existing catalog keys through typed t()/overlay translator calls', () => {
    const unknown: string[] = [];
    for (const file of OWNED_LOCALIZED_MODULES) {
      const { tKeys } = collectLiterals(file);
      for (const key of tKeys) {
        if (!ALL_KEYS.has(key)) unknown.push(`${file}: ${key}`);
      }
    }
    expect(unknown).toEqual([]);
  });

  it('uses every catalog key in owned modules (EN coverage of our layer is complete), except reserved common actions', () => {
    const used = new Set<string>();
    const overlayUsed = new Set<string>();
    for (const file of OWNED_LOCALIZED_MODULES) {
      for (const literal of collectLiterals(file).literals) {
        if (ALL_KEYS.has(literal.text)) {
          used.add(literal.text);
          if (literal.text in PLAYGAMA_RU || literal.text in OWN_SERVER_RU) overlayUsed.add(literal.text);
        }
      }
    }
    const reserved = new Set(RESERVED_KEYS);
    const uncovered = [...ALL_KEYS].filter((key) => !used.has(key) && !reserved.has(key)).sort();
    expect(uncovered).toEqual([]);
    expect([...reserved].every((key) => ALL_KEYS.has(key))).toBe(true);
    // Every platform-specific overlay key must be used by its owner module,
    // otherwise it would silently ship dead strings in that artifact.
    const unoverlaid = [...Object.keys(PLAYGAMA_RU), ...Object.keys(OWN_SERVER_RU)].filter(
      (key) => !used.has(key),
    );
    expect(unoverlaid).toEqual([]);
    expect(overlayUsed.size).toBeGreaterThan(0);
    // Measured coverage: used keys / all catalog keys (base + lazy overlays).
    const coverage = used.size / ALL_KEYS.size;
    expect(coverage).toBeGreaterThan(0.9);
    expect(used.size + reserved.size).toBeGreaterThanOrEqual(ALL_KEYS.size);
    expect(used.size).toBeGreaterThan(150);
  });
});
