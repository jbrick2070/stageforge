export const SHOW_SCHEMA_VERSIONS = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
  11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24,
] as const;

export type ShowSchemaVersion = typeof SHOW_SCHEMA_VERSIONS[number];
export const LATEST_SHOW_SCHEMA_VERSION = 24 satisfies ShowSchemaVersion;
export const SHOW_SCHEMA_BASE_URL = 'https://jbrick2070.github.io/stageforge/schemas/';

export function showSchemaFile<Version extends ShowSchemaVersion>(version: Version) {
  return `show-v${version}.schema.json` as const;
}

export function showSchemaUrl<Version extends ShowSchemaVersion>(version: Version) {
  return `${SHOW_SCHEMA_BASE_URL}${showSchemaFile(version)}` as const;
}

export const SHOW_SCHEMA_FILES = SHOW_SCHEMA_VERSIONS.map(showSchemaFile);

export function formatShowSchemaRange() {
  return `v${SHOW_SCHEMA_VERSIONS[0]}–v${LATEST_SHOW_SCHEMA_VERSION}`;
}

export const SHOW_SCHEMA_VERSION_RANGE = formatShowSchemaRange();
