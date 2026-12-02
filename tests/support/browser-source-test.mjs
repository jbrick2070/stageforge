import { basename, join } from 'node:path';
import { expect, test as base } from '@playwright/test';

export { expect };

const bundlePath = '/__stageforge-test-source/';

export const test = base.extend({
  context: async ({ context }, use) => {
    const directory = process.env.PW_BROWSER_SOURCE_DIR;
    if (process.env.PW_PRODUCTION === '1' && directory) {
      // Give each module and shared chunk a single URL, even across source directories.
      await context.route('**/src/**/*.ts', route => {
        const filename = basename(new URL(route.request().url()).pathname);
        const entry = bundlePath + filename.replace(/\.ts$/, '.js');
        return route.fulfill({
          contentType: 'text/javascript',
          body: `export * from ${JSON.stringify(entry)};`,
        });
      });
      await context.route(`**${bundlePath}**`, route => {
        const pathname = new URL(route.request().url()).pathname;
        const file = pathname.slice(bundlePath.length);
        return route.fulfill({ path: join(directory, file) });
      });
    }
    await use(context);
  },
});
