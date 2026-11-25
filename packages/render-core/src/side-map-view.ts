import * as THREE from 'three';
import { footholdMax, footholdMin, isWall, type PlatformerMap } from '@mmorpg/shared';

/**
 * The side view of a platformer map (design 3.1, side view): the cross-section a body walks
 * in front of. A map's footholds are its ground; this draws each one as the face of a
 * platform at the lane's front edge — the strip of tiles a player sees — with the band of
 * earth under it, the walls as their faces, ropes as lines, and a background behind it all
 * that scrolls slower than the level (parallax), so depth reads without a 3D map.
 *
 * Everything is in map pixels: x along the level, z up. The lane is the map's depth (y), and
 * the art is drawn just in front of it.
 */

/** One cell of the tile atlas, as `tileUv` gives it. */
export interface Cell {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

export interface SideMapArt {
  /** The tile atlas. */
  texture: THREE.Texture;
  /** The cell drawn for a platform's walking surface. */
  surface: Cell;
  /** The cell drawn for a one-way plate; the surface's when the sheet has none. */
  plate?: Cell;
  /** The cell drawn under a surface (the earth below it). */
  under?: Cell;
  /** The cell drawn on a wall face. */
  wall?: Cell;
}

export interface BackgroundLayer {
  /** A flat colour, or art drawn over the whole view. */
  color?: number;
  texture?: THREE.Texture;
  /** 0 stays nailed to the screen, 1 moves with the level; a far hill is about 0.2. */
  parallax: number;
  /** Depth behind the lane; further is smaller. */
  distance: number;
}

/** A layer of a map's sky, as the map row keeps it: a hex colour. */
export interface MapSkyLayer {
  color: string;
  parallax: number;
  distance: number;
}

/**
 * A map's sky as the side view draws it: the row's hex colours turned into render colours.
 * Undefined for a map with no layers, so the side view draws its own flat sky.
 */
export function skyLayers(sky: readonly MapSkyLayer[] | undefined): BackgroundLayer[] | undefined {
  if (!sky || sky.length === 0) return undefined;
  return sky.map((layer) => ({
    color: Number.parseInt(layer.color.replace('#', ''), 16) || 0x8fb8d8,
    parallax: layer.parallax,
    distance: layer.distance,
  }));
}

export interface SideMapViewOptions {
  /** The walkable lane's depth in pixels (the map's y extent): 64, two tiles. */
  lane?: number;
  /** Art tile size in pixels. */
  tile?: number;
  /** How far a platform's face reaches below its surface. */
  depth?: number;
  /** Layers drawn behind the level, furthest first. */
  background?: readonly BackgroundLayer[];
  /** Also draw the lane's back edge, a shade darker, so the lane reads as a strip. */
  back?: boolean;
}

const LANE = 64;
const TILE = 32;
const DEPTH = 64;

/** A quad written into one geometry's buffers. */
interface Quad {
  x: number;
  z: number;
  w: number;
  h: number;
  /** Where the quad is in depth: 0 at the lane's front, `lane` at its back. */
  y: number;
  cell: Cell | undefined;
  shade: number;
}

/**
 * One flat mesh's worth of quads, as a single geometry: a platform's faces are many quads
 * but they share a texture and a material, so they are one draw call.
 */
function geometryOf(quads: readonly Quad[]): THREE.BufferGeometry {
  const positions = new Float32Array(quads.length * 4 * 3);
  const uvs = new Float32Array(quads.length * 4 * 2);
  const colors = new Float32Array(quads.length * 4 * 3);
  const index = new Uint32Array(quads.length * 6);
  quads.forEach((q, i) => {
    const v = i * 4;
    const x1 = q.x;
    const x2 = q.x + q.w;
    const z1 = q.z;
    const z2 = q.z - q.h;
    // Corners: bottom left, bottom right, top right, top left (seen from the lane's front).
    positions.set([x1, q.y, z2, x2, q.y, z2, x2, q.y, z1, x1, q.y, z1], v * 3);
    const c = q.cell;
    uvs.set(
      [
        c?.u0 ?? 0,
        c?.v0 ?? 0,
        c?.u1 ?? 1,
        c?.v0 ?? 0,
        c?.u1 ?? 1,
        c?.v1 ?? 1,
        c?.u0 ?? 0,
        c?.v1 ?? 1,
      ],
      v * 2,
    );
    const s = q.shade;
    colors.set([s, s, s, s, s, s, s, s, s, s, s, s], v * 3);
    index.set([v, v + 1, v + 2, v, v + 2, v + 3], i * 6);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

/** The planes a level's footholds are drawn as, back to front. */
export class SideMapView {
  readonly group = new THREE.Group();
  /** The map this draws. */
  readonly level: PlatformerMap;
  /** The lane's depth in pixels. */
  readonly lane: number;
  private readonly tile: number;
  private readonly depth: number;
  private readonly background: THREE.Mesh | undefined;
  private readonly parallax: number;
  private readonly canvas: { mesh: THREE.Mesh; parallax: number }[] = [];
  private readonly disposables: (THREE.BufferGeometry | THREE.Material)[] = [];
  /** How many quads the level drew, per plane (tests and the debug readout). */
  readonly quads: { front: number; back: number; walls: number; plates: number };
  /**
   * The top-left corner of every surface tile drawn, in map pixels: the ground as the eye sees
   * it. The physics stands a body on the same points, and the tests hold the two together.
   */
  readonly edges: { x: number; z: number; oneWay: boolean }[] = [];

  constructor(level: PlatformerMap, art: SideMapArt | null, options: SideMapViewOptions = {}) {
    this.level = level;
    this.lane = options.lane ?? LANE;
    this.tile = options.tile ?? TILE;
    this.depth = options.depth ?? DEPTH;
    const back = options.back ?? true;

    const front: Quad[] = [];
    const walls: Quad[] = [];
    let plates = 0;
    for (const f of level.footholds) {
      const lo = footholdMin(f);
      const hi = footholdMax(f);
      if (isWall(f)) {
        // A wall's face: as tall as the segment, one tile wide.
        walls.push({
          x: f.x1 - this.tile / 2,
          z: Math.max(f.z1, f.z2),
          w: this.tile,
          h: Math.abs(f.z2 - f.z1),
          y: 0,
          cell: art?.wall ?? art?.surface,
          shade: 0.75,
        });
        continue;
      }
      // One quad a tile across, its top edge following the surface (a slope steps down). The
      // surface is one tile of art tall, the earth under it fills the rest of the face.
      const face = Math.min(this.tile, this.depth);
      for (let x = lo; x < hi; x += this.tile) {
        const w = Math.min(this.tile, hi - x);
        const z = f.z1 + ((f.z2 - f.z1) * (x - f.x1)) / (f.x2 - f.x1 || 1);
        this.edges.push({ x, z, oneWay: f.oneWay });
        front.push({
          x,
          z,
          w,
          h: face,
          y: 0,
          cell: f.oneWay ? (art?.plate ?? art?.surface) : art?.surface,
          shade: f.oneWay ? 1.1 : 1,
        });
        if (f.oneWay) plates++;
        const under = this.depth - face;
        if (art?.under && under > 0) {
          front.push({
            x,
            z: z - face,
            w,
            h: under,
            y: 0,
            cell: art.under,
            shade: 0.85,
          });
        }
      }
    }

    const backQuads: Quad[] = back
      ? front.map((q) => ({ ...q, y: this.lane, shade: q.shade * 0.62 }))
      : [];

    const material = new THREE.MeshBasicMaterial({
      map: art?.texture,
      vertexColors: true,
      transparent: true,
      alphaTest: art ? 0.35 : 0,
      side: THREE.DoubleSide,
      ...(art ? {} : { color: 0x6b8f4e }),
    });
    this.disposables.push(material);

    const add = (quads: Quad[], shade = 1) => {
      if (quads.length === 0) return;
      const geometry = geometryOf(
        shade === 1 ? quads : quads.map((q) => ({ ...q, shade: q.shade * shade })),
      );
      this.disposables.push(geometry);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      this.group.add(mesh);
    };
    // The lane's back edge first, so the front edge draws over it.
    add(backQuads);
    add(walls);
    add(front);

    // Ropes and ladders: a line up the lane at their x.
    if (level.ropes.length > 0) {
      const ropeMaterial = new THREE.LineBasicMaterial({ color: 0xc8a165 });
      this.disposables.push(ropeMaterial);
      for (const rope of level.ropes) {
        const low = Math.min(rope.z1, rope.z2);
        const high = Math.max(rope.z1, rope.z2);
        const geometry = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(rope.x, 0, low),
          new THREE.Vector3(rope.x, 0, high),
        ]);
        this.disposables.push(geometry);
        this.group.add(new THREE.Line(geometry, ropeMaterial));
      }
    }

    // Background layers, furthest first; a level with none gets a flat sky.
    const layers: readonly BackgroundLayer[] = options.background ?? [
      { color: 0x8fb8d8, parallax: 0, distance: 0 },
    ];
    for (const layer of layers) {
      const geometry = new THREE.PlaneGeometry(1, 1);
      this.disposables.push(geometry);
      const layerMaterial = new THREE.MeshBasicMaterial({
        ...(layer.texture !== undefined
          ? { map: layer.texture }
          : { color: layer.color ?? 0x8fb8d8 }),
        // Facing the camera whichever way the layer is turned, so a sky can never be lost.
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      this.disposables.push(layerMaterial);
      const mesh = new THREE.Mesh(geometry, layerMaterial);
      // Behind the lane, so the map's front face is drawn over it: the camera looks from
      // negative y, so further away is further up. At least a pixel back, so a layer at
      // distance 0 does not fight the ground for the same depth.
      mesh.position.set(level.width / 2, Math.max(1, layer.distance), level.height / 2);
      // Big enough to cover the view whatever the screen shape.
      mesh.scale.set(level.width * 2, level.height * 2, 1);
      mesh.rotation.x = Math.PI / 2;
      mesh.frustumCulled = false;
      // The layers write no depth, so they are painted in draw order: the nearest last, or a
      // far layer would cover the sky in front of it. Nearer is higher.
      mesh.renderOrder = -layer.distance;
      this.group.add(mesh);
      this.canvas.push({ mesh, parallax: layer.parallax });
    }
    this.background = this.canvas[0]?.mesh;
    this.parallax = this.canvas[0]?.parallax ?? 0;

    this.quads = { front: front.length, back: backQuads.length, walls: walls.length, plates };
  }

  /**
   * Scrolls the background so it moves slower than the level: a layer at parallax 0 is
   * nailed to the screen, at 1 it moves with the level. Call it each frame with where the
   * camera looks.
   */
  update(cameraX: number, cameraZ: number): void {
    for (const layer of this.canvas) {
      layer.mesh.position.x =
        this.level.width / 2 + (cameraX - this.level.width / 2) * layer.parallax;
      layer.mesh.position.z =
        this.level.height / 2 + (cameraZ - this.level.height / 2) * layer.parallax;
    }
  }

  /** The background mesh (tests and the debug readout). */
  get backgroundMesh(): THREE.Mesh | undefined {
    return this.background;
  }

  /** The background's parallax factor. */
  get backgroundParallax(): number {
    return this.parallax;
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.group.clear();
  }
}
