// Serialized by Playwright as an init script. All observations use the page's clock.
export function observeStudioStartup(show) {
  performance.setResourceTimingBufferSize(4096);
  const data = { marks: {}, longTasks: [], earlyFrameGapsMs: [], errors: [], timingBufferFull: false };
  const mark = (name, value = true) => { data.marks[name] ??= { ms: performance.now(), value }; };
  window.__startupReceipt = { data, mark };
  performance.addEventListener('resourcetimingbufferfull', () => { data.timingBufferFull = true; });
  const recordLongTasks = entries => {
    for (const { startTime, duration } of entries) {
      if (data.longTasks.length < 250) data.longTasks.push({ startTime, duration });
    }
  };
  const longTasks = new PerformanceObserver(list => recordLongTasks(list.getEntries()));
  if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
    longTasks.observe({ type: 'longtask', buffered: true });
  }

  const club = show === 'club';
  const wantedClub = rig => rig?.name === 'Easy Build stage' && rig.venue === 'club'
    && rig.ledWall?.width === 6 && rig.trussPods?.some(pod => pod.id === 'easy-row-0')
    && !rig.platforms?.some(platform => platform.id === 'easy-piece-1');
  const visible = element => !!element?.getClientRects().length
    && getComputedStyle(element).visibility === 'visible';
  const reportError = error => {
    if (data.errors.length < 8) data.errors.push(String(error));
  };
  function canvasView(canvas) {
    if (!visible(canvas)) return null;
    if ([...document.querySelectorAll('dialog[open], [aria-modal="true"]')].some(visible)) return null;
    const { x, y, width, height } = canvas.getBoundingClientRect();
    const unobstructed = [0.3, 0.5, 0.7].some(fraction =>
      document.elementFromPoint(x + width * fraction, y + height * 0.5) === canvas);
    return unobstructed && width > 0 && height > 0 ? { width, height } : null;
  }

  let host;
  let restore = () => {};
  let frameId;
  let lastFrame;
  let previousPoll = -Infinity;
  let previousSignature = '';
  let stableSamples = 0;

  function isTarget(probe) {
    const rig = host.currentRig;
    if (club) return wantedClub(rig);
    if (rig?.venue !== 'theatre') return false;
    const act = probe.concertState();
    return act.active && act.actIndex === 0 && act.rigName === rig.name;
  }

  function instrument(probe, engine) {
    const { renderer } = engine;
    const originalViewport = engine.renderViewport;
    const originalDraw = renderer.renderBufferDirect;
    const ownViewport = Object.hasOwn(engine, 'renderViewport');
    if (typeof originalViewport !== 'function' || typeof originalDraw !== 'function') {
      throw Error('The Studio viewport observation seam is unavailable.');
    }

    function measuredViewport(...args) {
      // An explicit delta distinguishes test captures from the ordinary render loop.
      if (args.length || engine.standby || !isTarget(probe)) return originalViewport.apply(this, args);
      const deck = engine.deckAssembly?.getObjectByName('Deck detail');
      if (data.marks.firstUsefulDraw && (!deck?.visible || data.marks.deckSubmitted)) {
        return originalViewport.apply(this, args);
      }
      const view = canvasView(renderer.domElement);
      if (!view) return originalViewport.apply(this, args);
      const stats = renderer.info.render;
      const batcher = engine.batcher;
      const stageBatches = new Map();
      const inside = (object, target) => {
        for (let root = object; root; root = root.parent) if (root === target) return true;
        return false;
      };
      for (const batches of [batcher?.batches ?? [], batcher?.venueMerges ?? []]) {
        for (const { mesh, sources } of batches) {
          if (sources.some(source => inside(source, engine.deckAssembly))) {
            stageBatches.set(mesh, Boolean(deck && sources.some(source => inside(source, deck))));
          }
        }
      }
      let stageObject;
      let deckObject;
      renderer.renderBufferDirect = function (camera, scene, geometry, material, object, group) {
        if (scene !== engine.scene || camera !== engine.viewportCamera || (stageObject && (!deck?.visible || deckObject))) {
          return originalDraw.call(this, camera, scene, geometry, material, object, group);
        }
        const before = stats.calls;
        const result = originalDraw.call(this, camera, scene, geometry, material, object, group);
        if (stats.calls <= before) return result;
        if (stageBatches.has(object) || inside(object, engine.deckAssembly)) {
          stageObject ??= object.name || 'unnamed stage deck mesh';
        }
        if (stageBatches.get(object) || inside(object, deck)) {
          deckObject ??= object.name || 'unnamed detailed deck mesh';
        }
        return result;
      };
      const startedMs = performance.now();
      try {
        const result = originalViewport.apply(this, args);
        const draw = { ...view, calls: stats.calls, triangles: stats.triangles, startedMs,
          rig: engine.currentRig.name, rebuild: engine.rigRebuildCount, tier: engine.renderTier };
        if (stageObject && draw.triangles > 0 && (data.marks.firstUsefulDraw || isTarget(probe))) {
          if (!data.marks.firstUsefulDraw) {
            draw.cue = probe.activeCueId();
            draw.camera = probe.cameraPose();
            if (!club) draw.previewTiming = probe.previewTiming();
            mark('firstUsefulDraw', { ...draw, stageObject });
          }
          if (deckObject) mark('deckSubmitted', { ...draw, deckObject });
        }
        return result;
      } finally {
        renderer.renderBufferDirect = originalDraw;
      }
    }

    engine.renderViewport = measuredViewport;
    restore = () => {
      if (engine.renderViewport !== measuredViewport) return;
      if (ownViewport) engine.renderViewport = originalViewport;
      else delete engine.renderViewport;
    };
  }

  function poll(frameTime) {
    frameId = requestAnimationFrame(poll);
    if (lastFrame !== undefined && frameTime <= 5000 && data.earlyFrameGapsMs.length < 500) {
      data.earlyFrameGapsMs.push(frameTime - lastFrame);
    }
    lastFrame = frameTime;
    try {
      const probe = window.stageforgeProbe;
      const engine = probe?.getOfflineSessionHost();
      if (!engine) return;
      if (engine !== host) {
        restore();
        instrument(probe, engine);
        host = engine;
        mark('probeObserved');
      }
      const consent = [...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Open it' && visible(button));
      if (consent) mark('savedDocumentConsent');
      if (probe.dmxLive()) mark('physicalOutputLive');
      if (host.standby || !isTarget(probe)) return;
      mark('targetRigInstalled', { rig: host.currentRig.name, rebuild: host.rigRebuildCount });
      const control = document.querySelector(club ? '[data-testid="cinema-build"][aria-label="Remix"]'
        : '[data-testid="studio-concert-bar"] .concert-dock-trigger');
      if (visible(control) && !control.disabled && !consent) mark(club ? 'remixAvailable' : 'concertDockAvailable');
      if (host.stageDetailPromise) mark('deckRequested');
      if (host.stageDetail) mark('deckModuleAvailable');
      if (host.deckAssembly?.getObjectByName('Deck detail')?.visible) {
        mark('deckInstalled', { rebuild: host.rigRebuildCount });
      }
      if (data.marks.crowdSettled || frameTime - previousPoll < 275) return;
      previousPoll = frameTime;
      const crowd = probe.crowd().detailedHumans;
      const sample = { rebuild: host.rigRebuildCount, manifest: crowd.manifest, requested: crowd.requested,
        warning: crowd.warning, suppression: crowd.suppression, promoted: crowd.promoted, fallback: crowd.fallback };
      data.lastCrowd = sample;
      if (crowd.promoted > 0) mark('crowdFirstPromoted', sample);
      const ready = crowd.requested && crowd.manifest === 'ready' && !crowd.suppression && !crowd.warning
        && crowd.promoted > 0 && !crowd.fallback.loading && !crowd.fallback['pending-frame']
        && Object.values(crowd.versions).every(status => status === 'ready' || status === 'unrequested');
      const signature = ready ? JSON.stringify([sample.rebuild, crowd.promotions]) : '';
      stableSamples = signature && signature === previousSignature ? stableSamples + 1 : 0;
      previousSignature = signature;
      if (stableSamples >= 2) mark('crowdSettled', sample);
    } catch (error) {
      reportError(error);
    }
  }

  frameId = requestAnimationFrame(poll);
  window.__startupReceipt.stop = () => {
    cancelAnimationFrame(frameId);
    restore();
    recordLongTasks(longTasks.takeRecords());
    longTasks.disconnect();
  };
}
