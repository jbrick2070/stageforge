import { STAGE_FIELD_KEY, type StageMembership, type StageOrganization } from './stageOrganization';

export const FIXTURE_LABEL_STORAGE_KEY = 'stageforge.fixtureLabel';
export const FIXTURE_LABEL_TOKENS = [
  ['label', 'Authored fixture label'],
  ['model', 'Fixture model'],
  ['fixtureId', 'Original FixtureID'],
] as const;
export type FixtureLabelToken = (typeof FIXTURE_LABEL_TOKENS)[number][0] | `field:${string}`;
export const DEFAULT_FIXTURE_LABEL_TOKEN: FixtureLabelToken = 'label';

export function parseFixtureLabelToken(value: unknown): FixtureLabelToken {
  if (typeof value === 'string' && value.length <= 38 &&
    (FIXTURE_LABEL_TOKENS.some(([token]) => token === value) ||
      (value.startsWith('field:') && STAGE_FIELD_KEY.test(value.slice(6))))) {
    return value as FixtureLabelToken;
  }
  return DEFAULT_FIXTURE_LABEL_TOKEN;
}

export function loadFixtureLabelToken(): FixtureLabelToken {
  try {
    return parseFixtureLabelToken(localStorage.getItem(FIXTURE_LABEL_STORAGE_KEY));
  } catch {
    return DEFAULT_FIXTURE_LABEL_TOKEN;
  }
}

export function saveFixtureLabelToken(token: FixtureLabelToken): void {
  try {
    localStorage.setItem(FIXTURE_LABEL_STORAGE_KEY, token);
  } catch {
    // The current session can still use the setting when storage is unavailable.
  }
}

export function fixtureLabelFieldKeys(organization?: StageOrganization): string[] {
  const keys = new Set<string>();
  for (const member of organization?.members ?? []) {
    if (!member.object.startsWith('fixture:') || !member.fields) continue;
    for (const key of Object.keys(member.fields)) {
      if (STAGE_FIELD_KEY.test(key)) keys.add(key);
    }
  }
  return [...keys].sort();
}

export function resolveFixtureLabel(
  token: FixtureLabelToken,
  fixture: { label?: string; modelName: string; fixtureId?: string },
  fields?: StageMembership['fields'],
): string | undefined {
  if (token === 'label') return fixture.label;
  const key = token.startsWith('field:') ? token.slice(6) : undefined;
  let value: string | number | boolean | undefined;
  if (token === 'model') value = fixture.modelName;
  if (token === 'fixtureId') value = fixture.fixtureId;
  if (key && fields && Object.hasOwn(fields, key)) value = fields[key];
  const text = value === undefined ? '' : String(value).replace(/\s+/g, ' ').trim();
  return text || fixture.label;
}
