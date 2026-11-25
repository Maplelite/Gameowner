import * as THREE from 'three';
import type { PlatformerMap } from '@mmorpg/shared';
import type { Renderer } from '@mmorpg/client-core';
import {
  Atmosphere,
  DEFAULT_ATMOSPHERE,
  DEFAULT_TILT_SHIFT,
  DEFAULT_CAMERA,
  P2DCamera,
  PLATFORMER_CAMERA,
  PostPipeline,
  SideMapView,
  type AtmosphereMap,
  type AtmosphereSettings,
  type BackgroundLayer,
  type SideMapArt,
  type TiltShiftSettings,
} from '@mmorpg/render-core';
import type { Resolution } from '../settings.js';
import { FramePacer, type FrameRate } from './pacing.js';
import { FrameProbe, type FrameSummary, type FrameTimes } from './probe.js';

export type { FrameTimes };

/** Past the map's edge, without fog. */
const BACKGROUND = new THREE.Color(0x0e1016);

/** Pixel art gains nothing above about 2 pixels per CSS pixel (the `capped` resolution). */
export const MAX_PIXEL_RATIO = 2;

/** How often the overlay's numbers are sent, in ms. */
const REPORT_MS = 500;

/** The frame-rate overlay's numbers (B2.19), sent twice a second. */
export interface FrameStats extends FrameSummary {
  /** Draw calls in the last frame, every pass (shadow map, scene, screen effects). */
  drawCalls: number;
  /** The rate asked for, and the one frames come at (no more than the screen shows). */
  rate: FrameRate;
  effectiveRate: FrameRate;
  /** The fastest rate this screen offers, and its measured refresh rate (0 until known). */
  maxRate: FrameRate;
  refreshHz: number;
  /** Pixels rendered per CSS pixel, and the screen's own ratio. */
  pixelRatio: number;
  devicePixelRatio: number;
}

/**
 * The browser Renderer (design 2.8): Three.js on WebGL2. Scenes are added by
 * render-core in later blocks; this owns the GL context, sizing, the frame loop and the
 * map's atmosphere (B2.17): every effect the map turns on draws on phones too (owner,
 * 30 October: no cut effects; the player picks a frame rate instead, B2.19).
 */
export class Stage implements Renderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly view = new P2DCamera();
  /** The side view of a platformer level, when one is on screen. */
  private sideView: SideMapView | undefined;
  /** The lane's tile art, set once at load and drawn by every side view after it. */
  private sideArt: SideMapArt | null = null;
  /** The map's fog, sun, shadows, glow and particles. */
  readonly atmosphere = new Atmosphere(1024, BACKGROUND);
  /** Depth of field (or tilt-shift), bloom and light shafts. */
  readonly post: PostPipeline;
  private frame = 0;
  private readonly onFrame: ((dtMs: number) => void)[] = [];
  /** Scales the time each frame advances: 0 freezes animation (tests, screenshots). */
  timeScale = 1;
  /** Which screen refreshes draw, for the chosen frame rate. */
  readonly pacer = new FramePacer();
  /** Recent frames: time between them, CPU time, the drawing part. */
  private readonly probe = new FrameProbe();
  private readonly stats: FrameStats = {
    fps: 0,
    low: 0,
    worstMs: 0,
    cpuMs: 0,
    cpuP95Ms: 0,
    frames: 0,
    drawCalls: 0,
    rate: 60,
    effectiveRate: 60,
    maxRate: 60,
    refreshHz: 0,
    pixelRatio: 1,
    devicePixelRatio: 1,
  };
  private reportedAt = -Infinity;
  /** Frames drawn since the page opened (tests tell drawn refreshes from skipped ones). */
  drawnFrames = 0;
  /** The frame being measured: its refresh, the gap before it, and when its parts ran. */
  private frameAt = 0;
  private frameGap = 0;
  private cpuStart = 0;
  private drawStart = 0;
  private drawEnd = 0;
  /**
   * Ends the frame's CPU time once the work it set off has run: the microtasks after the
   * frame callback (React draws the HUD again when the frame changed the store). Made once.
   */
  private readonly settle = (): void => {
    const end = performance.now();
    this.probe.record(
      this.frameAt,
      this.frameGap,
      end - this.cpuStart,
      this.drawEnd - this.drawStart,
    );
  };
  private resolution: Resolution = 'capped';
  private width = 0;
  private height = 0;
  /** The screen's pixel ratio at the last resize. */
  private screenRatio = 1;

  constructor(
    readonly canvas: HTMLCanvasElement,
    /** Receives the overlay's numbers twice a second. */
    private readonly report: (stats: Readonly<FrameStats>) => void,
  ) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(this.pixelRatio());
    // Count draw calls per frame across post-processing passes, not just the last pass.
    this.renderer.info.autoReset = false;
    this.scene.background = BACKGROUND;
    this.scene.add(this.atmosphere.group);
    this.post = new PostPipeline(this.renderer);
    this.post.setAtmosphere(this.atmosphere);
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.view.zoomBy(Math.sign(e.deltaY));
      },
      { passive: false },
    );
    // The browser stops calling back while the page is hidden (design 18.6: effects pause):
    // the first frame back starts a new rhythm instead of jumping by the whole pause.
    document.addEventListener('visibilitychange', () => this.pacer.reset());
  }

  /** The GL implementation, for diagnostics ("WebGL2 (SwiftShader)" in CI). */
  describe(): string {
    const gl = this.renderer.getContext();
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : 'unknown';
    return `${gl instanceof WebGL2RenderingContext ? 'WebGL2' : 'WebGL1'} (${name})`;
  }

  each(fn: (dtMs: number) => void): void {
    this.onFrame.push(fn);
  }

  /** Pixels rendered per CSS pixel: the screen's, or at most 2 with the capped resolution. */
  pixelRatio(): number {
    const screen = window.devicePixelRatio || 1;
    return this.resolution === 'native' ? screen : Math.min(screen, MAX_PIXEL_RATIO);
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.screenRatio = window.devicePixelRatio || 1;
    const ratio = this.pixelRatio();
    if (ratio !== this.renderer.getPixelRatio()) this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(width, height, false);
    this.view.setAspect(width, height);
    this.post.setSize(width, height, ratio);
  }

  /** The frame rate to draw at (30, 60 or 120), from the next refresh on. */
  setFrameRate(rate: FrameRate): void {
    this.pacer.rate = rate;
  }

  /** Renders at the capped or the screen's own resolution; the screen effects follow. */
  setResolution(resolution: Resolution): void {
    this.resolution = resolution;
    if (this.width > 0) this.resize(this.width, this.height);
  }

  /** Turns tilt-shift on with these settings, or off with null. */
  setTiltShift(settings: Partial<TiltShiftSettings> | null): void {
    this.post.setTiltShift(settings ? { ...DEFAULT_TILT_SHIFT, ...settings } : null);
  }

  /** Depth blur (depth of field and tilt-shift) on or off: the player's comfort switch. */
  setDepthBlur(on: boolean): void {
    this.post.setDepthBlur(on);
  }

  /**
   * A map's atmosphere; null (or every effect off) draws the map as before. The map (its
   * MapView) gives its tile size, base ground height, edges and regions.
   */
  setAtmosphere(settings: AtmosphereSettings | null, map?: AtmosphereMap): void {
    this.atmosphere.set(settings ?? DEFAULT_ATMOSPHERE, map);
  }

  /** Draws one frame: the shadow map, then the scene, through the screen effects if any. */
  render(dtMs = 0): void {
    this.atmosphere.update(this.scene, this.view, dtMs);
    this.atmosphere.renderShadows(this.renderer, this.scene);
    if (this.post.active) this.post.render(this.scene, this.view);
    else {
      // No screen effect on (a map without them): its targets go back to the GPU.
      this.post.release();
      this.renderer.render(this.scene, this.view.camera);
    }
  }

  /** Forgets the frames measured so far (a test measures from a settled scene). */
  resetFrameTimes(): void {
    this.probe.reset();
  }

  /**
   * Frames since the last reset: the CPU time of the whole frame (`all`: its callbacks,
   * such as moving characters and baking their looks, and its drawing), of the drawing
   * alone (`draw`), or the time between drawn frames (`frame`).
   */
  frameTimes(part: 'all' | 'draw' | 'frame' = 'all'): FrameTimes {
    return this.probe.times(part);
  }

  /**
   * Runs the frame loop: called back on every screen refresh, it draws on the refreshes
   * that keep the chosen frame rate (the pacer), and the world moves by the real time since
   * the last drawn frame.
   */
  start(): void {
    const loop = (now: number) => {
      this.frame = requestAnimationFrame(loop);
      const since = this.pacer.tick(now);
      if (since < 0) return;
      this.drawnFrames++;
      // The window moved to a screen of another pixel ratio (the window kept its size, so
      // no resize event says so): the canvas and the effects' targets follow.
      if ((window.devicePixelRatio || 1) !== this.screenRatio && this.width > 0)
        this.resize(this.width, this.height);
      this.frameAt = now;
      this.frameGap = this.pacer.restarted ? NaN : since;
      this.cpuStart = performance.now();
      const dt = since * this.timeScale;
      for (const fn of this.onFrame) fn(dt);
      this.view.update(dt / 1000);
      // The level's background scrolls slower than the camera looks (parallax).
      this.sideView?.update(this.view.focus.x, this.view.focus.z);
      // Draw calls are counted over the drawn frame's passes, so only drawn frames reset them.
      this.renderer.info.reset();
      this.drawStart = performance.now();
      this.render(dt);
      this.drawEnd = performance.now();
      // The overlay's numbers (of the frames before this one), so redrawing it counts too.
      if (now - this.reportedAt >= REPORT_MS) {
        this.reportedAt = now;
        this.sendStats(now);
      }
      // Microtasks run in order: this one after those the frame queued.
      queueMicrotask(this.settle);
    };
    this.frame = requestAnimationFrame(loop);
  }

  /**
   * Puts a platformer level on screen as its side view: the cross-section a body walks in
   * front of, seen by the low-offset camera. `undefined` takes it away and puts the camera
   * back to its map tilt.
   */
  /**
   * Sets the lane's tile art once, at load; every side view after it draws with it, so no
   * caller has to remember to carry the art around.
   */
  setLaneArt(art: SideMapArt | null): void {
    this.sideArt = art;
  }

  setSideView(
    level: PlatformerMap | undefined,
    art: SideMapArt | null = this.sideArt,
    background?: readonly BackgroundLayer[],
  ): SideMapView | undefined {
    if (this.sideView) {
      this.scene.remove(this.sideView.group);
      this.sideView.dispose();
      this.sideView = undefined;
    }
    if (!level) {
      this.view.setPitch(DEFAULT_CAMERA.pitch);
      return undefined;
    }
    this.sideView = new SideMapView(level, art, background ? { background } : {});
    this.scene.add(this.sideView.group);
    this.view.setPitch(PLATFORMER_CAMERA.pitch);
    this.view.bounds = { width: level.width, height: level.height };
    return this.sideView;
  }

  /** The level on screen's side view, while one is up. */
  get sideViewMap(): SideMapView | undefined {
    return this.sideView;
  }

  private sendStats(now: number): void {
    const s = this.probe.summary(now, this.stats) as FrameStats;
    s.drawCalls = this.renderer.info.render.calls;
    s.rate = this.pacer.rate;
    s.effectiveRate = this.pacer.effectiveRate;
    s.maxRate = this.pacer.maxRate;
    s.refreshHz = Number.isNaN(this.pacer.refreshMs) ? 0 : this.pacer.refreshHz;
    s.pixelRatio = this.renderer.getPixelRatio();
    s.devicePixelRatio = window.devicePixelRatio || 1;
    this.report(s);
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.atmosphere.dispose();
    this.post.dispose();
    this.renderer.dispose();
  }
}

export function hasWebGL2(canvas: HTMLCanvasElement): boolean {
  try {
    return canvas.getContext('webgl2') !== null;
  } catch {
    return false;
  }
}
