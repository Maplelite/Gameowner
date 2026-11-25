import * as THREE from 'three';
import type { Raster } from '../sprites/raster.js';
import type { AtlasUploader } from './atlas-pool.js';

/** What uploading needs of the renderer (tests pass a recorder). */
export type AtlasRenderer = Pick<THREE.WebGLRenderer, 'copyTextureToTexture'>;

/**
 * Atlas pages as Three.js textures. Baked frames are copied into the page data and only
 * they are uploaded, never the whole page: `upload` sends each frame written since the last
 * upload as one rectangle (one `texSubImage2D`), not one call per pixel row as texture
 * update ranges would. A 192-pixel frame is one call instead of 192; on a phone each call
 * costs about as much as the copy itself.
 *
 * Whoever draws the pages calls `upload` before a page is drawn (`CharacterLayer` does it
 * from each page's sprite batch, in `onBeforeRender`).
 */
export class TextureAtlas implements AtlasUploader {
  readonly textures: THREE.DataTexture[] = [];
  onPage?: (index: number, texture: THREE.DataTexture) => void;
  /**
   * Per page, a texture over the same pixels that is never drawn: the source of uploads.
   * Three.js copies from a data texture it has not uploaded with one `texSubImage2D` of the
   * rectangle, straight from its data.
   */
  private readonly sources: THREE.DataTexture[] = [];
  /** Per page, the rectangles written since the last upload: x, y, width, height. */
  private readonly dirty: number[][] = [];
  private readonly region = new THREE.Box2();
  private readonly position = new THREE.Vector2();
  /** Rectangles uploaded so far (tests). */
  uploads = 0;

  createPage(index: number, size: number): void {
    const data = new Uint8Array(size * size * 4);
    const t = new THREE.DataTexture(data, size, size);
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.colorSpace = THREE.SRGBColorSpace;
    // The first upload makes the page on the GPU, blank as its data is (WebGL clears every
    // new texture): one pixel's range, not the whole page (16 MB at 2048).
    t.addUpdateRange(0, 4);
    t.needsUpdate = true;
    this.textures[index] = t;
    this.sources[index] = new THREE.DataTexture(data, size, size);
    this.dirty[index] = [];
    this.onPage?.(index, t);
  }

  write(page: number, x: number, y: number, frame: Raster): void {
    const t = this.textures[page]!;
    const size = t.image.width;
    const data = t.image.data as Uint8Array;
    for (let row = 0; row < frame.height; row++) {
      const start = ((y + row) * size + x) * 4;
      data.set(frame.pixels.subarray(row * frame.width * 4, (row + 1) * frame.width * 4), start);
    }
    this.dirty[page]!.push(x, y, frame.width, frame.height);
  }

  /** Frames written to a page and not uploaded yet. */
  pending(page: number): number {
    return (this.dirty[page]?.length ?? 0) / 4;
  }

  /** Sends what was written to the page since its last upload, a rectangle per frame. */
  upload(renderer: AtlasRenderer, page: number): void {
    const rects = this.dirty[page];
    if (!rects || rects.length === 0) return;
    const source = this.sources[page]!;
    const target = this.textures[page]!;
    for (let i = 0; i < rects.length; i += 4) {
      const x = rects[i]!;
      const y = rects[i + 1]!;
      this.region.min.set(x, y);
      this.region.max.set(x + rects[i + 2]!, y + rects[i + 3]!);
      this.position.set(x, y);
      renderer.copyTextureToTexture(source, target, this.region, this.position);
      this.uploads++;
    }
    rects.length = 0;
  }
}
