import { readFile } from 'node:fs/promises';

export const psnPropId = 'E3000000-0000-4000-8000-000000000001';

export async function psnShow() {
  const original = new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url);
  const show = JSON.parse(await readFile(original, 'utf8'));
  show.version = 19;
  show.$schema = show.$schema.replace('show-v3', 'show-v19');
  const { props, hangs, trusses } = show.stage.layout;
  [props[0], ...hangs, ...trusses].forEach((item, index) => {
    item.id = `E3000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`;
  });
  props[0].type = 'scenic';
  return show;
}
