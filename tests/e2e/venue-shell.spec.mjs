import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function openDesigner(page) {
  await page.getByRole('button', { name: 'Design stage', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Stage designer' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function openFilesDialog(page) {
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Show files' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function downloadText(page, dialog, buttonName) {
  const pending = page.waitForEvent('download');
  await dialog.getByRole('button', { name: buttonName }).click();
  return readFile(await (await pending).path(), 'utf8');
}

test('Venue V4 shell authors walls, doors and ceiling in Stage Designer, survives D2 Undo/Redo, v10 reload, v28 save/reopen, SVG/DXF export, and Pitch Viewer read-only', async ({ page, context }) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/?probe');
  const designer = await openDesigner(page);

  // Switch to Venue shell tool and create a 4-wall room shell with ceiling and rear doors.
  await designer.getByRole('button', { name: 'Venue shell', exact: true }).click();
  await expect(designer.getByTestId('venue-shell-editor')).toBeVisible();
  await designer.getByTestId('venue-create-room').click();

  await expect(designer.getByTestId('plan-venue-shell')).toBeVisible();
  await expect(designer.getByTestId('plan-venue-wall-0')).toHaveCount(1);
  await expect(designer.getByTestId('plan-venue-wall-3')).toHaveCount(1);
  await expect(designer.locator('[data-testid="plan-venue-shell"] line.sd-vw-solid')).toHaveCount(5); // 4 walls, rear wall split by double door into 2 segments

  // Add a door opening to the selected wall (Wall 0: Upstage wall).
  await expect(designer.getByTestId('venue-wall-inspector')).toBeVisible();
  await designer.getByTestId('venue-add-opening').click();
  await expect(designer.getByTestId('venue-opening-0')).toBeVisible();

  // Apply to 3D and verify live scene + authored document.
  await designer.getByRole('button', { name: 'Apply design', exact: true }).click();
  await expect(designer).toBeHidden();

  await expect.poll(async () => page.evaluate(() => {
    const doc = window.stageforgeProbe.authoredDocument();
    const host = window.stageforgeProbe.getOfflineSessionHost();
    const shell = host.venueRoot?.getObjectByName('Authored Venue Shell');
    return {
      walls: doc.stage?.venue?.shell?.walls?.length ?? 0,
      hasCeiling: Boolean(doc.stage?.venue?.shell?.ceiling),
      meshVisible: Boolean(shell && shell.children.length > 0),
    };
  }), { timeout: 10_000 }).toEqual({ walls: 4, hasCeiling: true, meshVisible: true });

  // D2 Undo removes stage.venue AND rebuilds 3D scene without Authored Venue Shell; Redo restores both.
  await page.getByRole('button', { name: 'Undo document edit', exact: true }).click();
  await expect.poll(async () => page.evaluate(() => {
    const doc = window.stageforgeProbe.authoredDocument();
    const host = window.stageforgeProbe.getOfflineSessionHost();
    return {
      hasVenue: Boolean(doc.stage?.venue),
      hasMesh: Boolean(host.venueRoot?.getObjectByName('Authored Venue Shell')),
    };
  })).toEqual({ hasVenue: false, hasMesh: false });

  await page.getByRole('button', { name: 'Redo document edit', exact: true }).click();
  await expect.poll(async () => page.evaluate(() => {
    const doc = window.stageforgeProbe.authoredDocument();
    const host = window.stageforgeProbe.getOfflineSessionHost();
    return {
      walls: doc.stage?.venue?.shell?.walls?.length ?? 0,
      hasMesh: Boolean(host.venueRoot?.getObjectByName('Authored Venue Shell')),
    };
  })).toEqual({ walls: 4, hasMesh: true });

  // Cold page reload restores the v10 local saved design with venue shell intact.
  await page.reload();
  await expect.poll(async () => page.evaluate(() => {
    if (!window.stageforgeProbe) return null;
    const doc = window.stageforgeProbe.authoredDocument();
    const host = window.stageforgeProbe.getOfflineSessionHost();
    return {
      walls: doc.stage?.venue?.shell?.walls?.length ?? 0,
      hasCeiling: Boolean(doc.stage?.venue?.shell?.ceiling),
      hasMesh: Boolean(host.venueRoot?.getObjectByName('Authored Venue Shell')),
    };
  }), { timeout: 10_000 }).toEqual({ walls: 4, hasCeiling: true, hasMesh: true });

  // Export v28 Show JSON, SVG plan, and DXF plan from Show Files.
  const files = await openFilesDialog(page);
  const showJsonText = await downloadText(page, files, 'Save show JSON');
  const parsedShow = JSON.parse(showJsonText);
  expect(parsedShow.version).toBe(28);
  expect(parsedShow.stage?.venue?.shell?.walls?.length).toBe(4);
  expect(parsedShow.stage?.venue?.shell?.ceiling).toBeTruthy();

  const svgText = await downloadText(page, files, /Stage plan SVG/);
  expect(svgText).toContain('data-object="venue:shell"');

  const dxfText = await downloadText(page, files, /DXF/i);
  expect(dxfText).toContain('VENUE_WALLS');

  // Reopen the v28 Show JSON in a clean Pitch Viewer tab (read-only boundary).
  const viewerPage = await context.newPage();
  const viewerErrors = [];
  viewerPage.on('pageerror', (err) => viewerErrors.push(err.message));
  await viewerPage.goto('/?view&probe');
  await expect(viewerPage.getByRole('button', { name: 'Design stage', exact: true })).toHaveCount(0);
  await viewerPage.getByLabel('Open show in viewer').setInputFiles({
    name: 'venue-v28.stageforge.show.json',
    mimeType: 'application/json',
    buffer: Buffer.from(showJsonText, 'utf8'),
  });
  await expect.poll(async () => viewerPage.evaluate(() => {
    if (!window.stageforgeProbe) return false;
    const host = window.stageforgeProbe.getOfflineSessionHost();
    const shell = host.venueRoot?.getObjectByName('Authored Venue Shell');
    return Boolean(shell && shell.children.length > 0);
  }), { timeout: 10_000 }).toBe(true);
  await viewerPage.close();

  expect(errors).toEqual([]);
  expect(viewerErrors).toEqual([]);
});

// The cyclorama is identified by its semantic role, never by a material colour (the muslin tint changes while PBR loads).
const readCycloramaZ = () => {
  const host = window.stageforgeProbe.getOfflineSessionHost();
  const cyc = host.venueRoot?.children.find((c) => c.isMesh && c.userData?.venueRole === 'cyclorama');
  if (!cyc) return null;
  // The venue is baked into shared-material meshes, so the plane's world position is its geometry centre in world space.
  cyc.updateWorldMatrix(true, false);
  cyc.geometry.computeBoundingBox();
  const world = cyc.geometry.boundingBox.getCenter(host.cameraTargetPos.clone()).applyMatrix4(cyc.matrixWorld);
  return { z: Number(world.z.toFixed(2)), name: cyc.name, count: host.venueRoot.children.filter((c) => c.userData?.venueRole === 'cyclorama').length };
};

test('Small Proscenium Theatre keeps cyclorama when LED wall is off and gives unobstructed FOH & Overhead LED sightlines when on', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/?probe');

  // Load Small Proscenium Theatre via Rig Builder.
  await page.getByRole('button', { name: 'Rig builder', exact: true }).click();
  await page.getByRole('button', { name: /Small Proscenium Theatre/ }).click();

  // Wait for theatre venue rebuild with screen OFF; confirm cyclorama stays at ~ -4.05 m.
  await expect.poll(async () => page.evaluate(readCycloramaZ), { timeout: 10_000 }).toEqual({ z: -4.05, name: 'Cyclorama', count: 1 });

  // Turn the optional Main LED Wall ON inside Rig Builder (ToggleChip button).
  await page.getByRole('button', { name: /^Main LED Wall/ }).click();

  // Confirm cyclorama recessed behind the LED wall (-4.10 m) to ~ -5.35 m.
  await expect.poll(async () => page.evaluate(readCycloramaZ), { timeout: 10_000 }).toEqual({ z: -5.35, name: 'Cyclorama', count: 1 });

  // Warm texture cache: the muslin PBR maps are now resident, so rebuild the venue through both LED states again.
  await page.getByRole('button', { name: /^Main LED Wall/ }).click();
  await expect.poll(async () => page.evaluate(readCycloramaZ), { timeout: 10_000 }).toEqual({ z: -4.05, name: 'Cyclorama', count: 1 });
  await page.getByRole('button', { name: /^Main LED Wall/ }).click();
  await expect.poll(async () => page.evaluate(readCycloramaZ), { timeout: 10_000 }).toEqual({ z: -5.35, name: 'Cyclorama', count: 1 });

  // Close Rig Builder so camera controls are clear.
  await page.keyboard.press('Escape');

  const checkCameraSightlines = async (preset) => {
    await page.getByLabel('Camera view', { exact: true }).selectOption(preset);
    await expect.poll(async () => page.evaluate(() => window.stageforgeProbe.camera())).toBe(preset);
    // Allow camera lerp to settle, then snap check directly from cameraTargetPos -> LED wall & deck!
    return page.evaluate(() => {
      const host = window.stageforgeProbe.getOfflineSessionHost();
      const eye = host.cameraTargetPos.clone();
      const ledMesh = host.overheadScreen;
      const deckObj = host.overheadDeck;
      if (!ledMesh || !deckObj) return { ok: false, reason: 'missing led or deck' };

      // Find the cyclorama mesh bounding Z to confirm it is strictly behind the LED wall.
      const cycZ = (() => {
        const cyc = host.venueRoot?.children.find((c) => c.isMesh && c.userData?.venueRole === 'cyclorama');
        if (!cyc) return -99;
        cyc.updateWorldMatrix(true, false);
        cyc.geometry.computeBoundingBox();
        return cyc.geometry.boundingBox.getCenter(eye.clone()).applyMatrix4(cyc.matrixWorld).z;
      })();

      ledMesh.updateWorldMatrix(true, true);
      const ledPos = ledMesh.getWorldPosition(eye.clone());
      // Verify eye is strictly downstage of proscenium valance & that the sightline to LED top passes below 6.6 m at z=2.58.
      const screenZ = ledPos.z;
      const screenTopY = ledPos.y + 2.25; // half of 4.5 m height
      const tValance = (2.58 - eye.z) / (screenZ - eye.z);
      const yAtValance = eye.y + tValance * (screenTopY - eye.y);
      return {
        ok: cycZ < screenZ - 0.5 && yAtValance < 6.6,
        cycZ: Number(cycZ.toFixed(2)),
        screenZ: Number(screenZ.toFixed(2)),
        yAtValance: Number(yAtValance.toFixed(2)),
        eyeY: Number(eye.y.toFixed(2)),
        eyeZ: Number(eye.z.toFixed(2)),
      };
    });
  };

  const foh = await checkCameraSightlines('foh');
  expect(foh.ok, `FOH sightline failed: ${JSON.stringify(foh)}`).toBe(true);

  const overhead = await checkCameraSightlines('overhead');
  expect(overhead.ok, `Overhead sightline failed: ${JSON.stringify(overhead)}`).toBe(true);

  expect(errors).toEqual([]);
});
