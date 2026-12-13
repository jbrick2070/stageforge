export async function dragApcFaderTo(page, slider, edge) {
  await slider.scrollIntoViewIfNeeded();
  const box = await slider.boundingBox();
  if (!box) throw new Error('The APC40 fader is offscreen.');
  const x = box.x + box.width / 2;
  const bottom = box.y + box.height - 3;
  const top = box.y + 3;
  const start = edge === 'top' ? bottom : top;
  const end = edge === 'top' ? top : bottom;
  await page.mouse.move(x, start);
  await page.mouse.down();
  try {
    // Give the native range input a frame to apply each controlled value during the drag.
    for (let step = 1; step <= 8; step++) {
      await page.mouse.move(x, start + (end - start) * step / 8);
      await slider.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
    }
  } finally {
    await page.mouse.up();
  }
}
