export type GpuTimerStatus = 'ok' | 'unsupported' | 'lost';

interface DisjointTimerQueryExt {
  readonly TIME_ELAPSED_EXT: number;
  readonly GPU_DISJOINT_EXT: number;
}

export const GPU_QUERY_RING_SIZE = 8;

/** WebGL2 permits only one active TIME_ELAPSED_EXT query per context at a time. */
export const activeGpuTimerContexts = new WeakSet<WebGL2RenderingContext>();

/**
 * Non-blocking WebGL2 GPU timer query ring using EXT_disjoint_timer_query_webgl2.
 * Rejects disjoint results, skips frames when the ring is full, and releases all queries on dispose or context loss.
 */
export class GpuTimerRing {
  private gl: WebGL2RenderingContext | null = null;
  private ext: DisjointTimerQueryExt | null = null;
  private status: GpuTimerStatus = 'unsupported';
  private pending: WebGLQuery[] = [];
  private active = false;
  private disposed = false;
  public discarded = 0;
  public disjointEvents = 0;
  public skipped = 0;

  constructor(gl: WebGLRenderingContext | WebGL2RenderingContext | null | undefined) {
    if (!gl || typeof (gl as WebGL2RenderingContext).createQuery !== 'function') {
      this.status = 'unsupported';
      return;
    }
    const gl2 = gl as WebGL2RenderingContext;
    const ext = gl2.getExtension('EXT_disjoint_timer_query_webgl2') as DisjointTimerQueryExt | null;
    if (!ext) {
      this.status = 'unsupported';
      return;
    }
    this.gl = gl2;
    this.ext = ext;
    this.status = 'ok';
  }

  public getStatus(): GpuTimerStatus {
    return this.status;
  }

  public pendingCount(): number {
    return this.pending.length;
  }

  /**
   * Poll completed earlier-frame queries without blocking. Invokes `onSample(durationMs)` for valid results.
   */
  public poll(onSample: (ms: number) => void): void {
    const gl = this.gl;
    const ext = this.ext;
    if (!gl || !ext || this.disposed || this.status !== 'ok') return;
    if (typeof gl.isContextLost === 'function' && gl.isContextLost()) {
      this.onContextLost();
      return;
    }

    const disjoint = Boolean(gl.getParameter(ext.GPU_DISJOINT_EXT));
    if (disjoint) {
      this.disjointEvents++;
      for (const q of this.pending) {
        gl.deleteQuery(q);
        this.discarded++;
      }
      this.pending.length = 0;
      if (!this.active) activeGpuTimerContexts.delete(gl);
      return;
    }

    while (this.pending.length > 0) {
      const q = this.pending[0];
      const available = Boolean(gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE));
      if (!available) break;
      this.pending.shift();
      const ns = Number(gl.getQueryParameter(q, gl.QUERY_RESULT));
      gl.deleteQuery(q);
      // Re-check disjoint after reading the result per EXT_disjoint_timer_query_webgl2 spec.
      if (gl.getParameter(ext.GPU_DISJOINT_EXT)) {
        this.disjointEvents++;
        this.discarded++;
        for (const rem of this.pending) {
          gl.deleteQuery(rem);
          this.discarded++;
        }
        this.pending.length = 0;
        break;
      }
      if (Number.isFinite(ns) && ns >= 0) {
        onSample(ns / 1e6);
      } else {
        this.discarded++;
      }
    }
    if (!this.active && this.pending.length === 0) {
      activeGpuTimerContexts.delete(gl);
    }
  }

  /** Begin timing the GPU work of the current frame. Returns true if a query was started. */
  public beginFrame(): boolean {
    const gl = this.gl;
    const ext = this.ext;
    if (!gl || !ext || this.disposed || this.status !== 'ok' || this.active) return false;
    if (typeof gl.isContextLost === 'function' && gl.isContextLost()) {
      this.onContextLost();
      return false;
    }
    if (this.pending.length >= GPU_QUERY_RING_SIZE) {
      this.skipped++;
      return false;
    }
    if (this.pending.length === 0 && activeGpuTimerContexts.has(gl)) {
      this.skipped++;
      return false;
    }
    const query = gl.createQuery();
    if (!query) {
      this.skipped++;
      return false;
    }
    // Keep context locked across active + pending queries so auxiliary pass timers never clear GPU_DISJOINT_EXT (L1).
    activeGpuTimerContexts.add(gl);
    gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
    this.pending.push(query);
    this.active = true;
    return true;
  }

  /** End timing the current frame. Safe no-op if beginFrame did not start a query. */
  public endFrame(): void {
    const gl = this.gl;
    const ext = this.ext;
    if (!this.active || !gl || !ext) return;
    this.active = false;
    if (this.pending.length === 0) activeGpuTimerContexts.delete(gl);
    if (typeof gl.isContextLost === 'function' && gl.isContextLost()) {
      this.onContextLost();
      return;
    }
    gl.endQuery(ext.TIME_ELAPSED_EXT);
  }

  public onContextLost(): void {
    this.active = false;
    if (this.gl) activeGpuTimerContexts.delete(this.gl);
    this.discarded += this.pending.length;
    this.pending.length = 0;
    if (this.status === 'ok') this.status = 'lost';
  }

  public onContextRestored(gl: WebGLRenderingContext | WebGL2RenderingContext | null | undefined): void {
    this.active = false;
    this.pending.length = 0;
    this.disposed = false;
    if (!gl || typeof (gl as WebGL2RenderingContext).createQuery !== 'function') {
      this.gl = null;
      this.ext = null;
      this.status = 'unsupported';
      return;
    }
    const gl2 = gl as WebGL2RenderingContext;
    const ext = gl2.getExtension('EXT_disjoint_timer_query_webgl2') as DisjointTimerQueryExt | null;
    if (!ext) {
      this.gl = null;
      this.ext = null;
      this.status = 'unsupported';
      return;
    }
    this.gl = gl2;
    this.ext = ext;
    this.status = 'ok';
  }

  /** Delete any in-flight queries when a measurement session completes so zero WebGLQuery handles linger. */
  public clearPending(): void {
    const gl = this.gl;
    const ext = this.ext;
    const lost = !gl || (typeof gl.isContextLost === 'function' && gl.isContextLost());
    if (this.active && gl && ext && !lost) {
      try { gl.endQuery(ext.TIME_ELAPSED_EXT); } catch { /* ignore */ }
    }
    this.active = false;
    if (gl) activeGpuTimerContexts.delete(gl);
    if (gl && !lost) {
      for (const q of this.pending) {
        try { gl.deleteQuery(q); } catch { /* ignore */ }
      }
    }
    this.pending.length = 0;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    const ext = this.ext;
    const lost = !gl || (typeof gl.isContextLost === 'function' && gl.isContextLost());
    if (this.active && gl && ext && !lost) {
      try { gl.endQuery(ext.TIME_ELAPSED_EXT); } catch { /* ignore on teardown */ }
    }
    this.active = false;
    if (gl) activeGpuTimerContexts.delete(gl);
    if (gl && !lost) {
      for (const q of this.pending) {
        try { gl.deleteQuery(q); } catch { /* ignore */ }
      }
    }
    this.pending.length = 0;
    this.gl = null;
    this.ext = null;
  }
}
