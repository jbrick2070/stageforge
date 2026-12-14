export async function waitForPosedCrowd(page) {
  await page.waitForFunction(() => window.stageforgeProbe.crowd().transforms.some(person => person.concertTemplate));
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}
