// Controlled shader preparation (Phase 12A.1R.2-OPT.2R).
//
// Before the draw loop starts, every material the exploration scene will
// use is prepared together, during start-up rather than at the moment props
// first stream in (the OPT.2 profiles show one 0.2–0.9 s render stall there):
// terrain and water, every GLB part as an InstancedMesh (the instancing
// shader variants), the skinned humanoid, plus their shadow-depth variants.
//
// Modes (?warmup=):
//   async (default) — renderer.compile() issues every compile and link at
//     once without querying their status, then a WebGL2 fence is awaited
//     with setTimeout polling, so the main thread stays free while the GPU
//     process compiles. One render of the scene plus the warm objects (to the
//     canvas, before the first visible frame) then performs the first use
//     (status queries, shadow-depth variants, driver pipelines), followed by
//     a second fence wait.
//   sync — the same objects rendered once, synchronously (blocking).
//   off  — no preparation (OPT.2 behaviour, for A/B measurement).
//
// The canvas render goes through the normal path (canvas target, same lights,
// fog and shadow state), so program cache keys are exactly those of the real
// frames. Warm objects share library geometry and materials and are removed
// afterwards; nothing is disposed and no world state is touched.
import * as T from 'three';
import type { Library } from '../biosphere/library';

export type WarmupMode = 'async' | 'sync' | 'off';
export type WarmupResult = {
  mode: WarmupMode;
  /** Wall time from start to completion. */
  ms: number;
  /** Main-thread time spent inside compile() and the warm render. */
  blockingMs: number;
  programsBefore: number;
  programsAfter: number;
  objects: number;
};

/** Resolves when the GPU process has executed every command issued so far. */
function fence(gl: WebGL2RenderingContext, limitMs: number) {
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  const started = performance.now();
  return new Promise<void>((resolve) => {
    const poll = () => {
      if (
        !sync ||
        gl.getSyncParameter(sync, gl.SYNC_STATUS) === gl.SIGNALED ||
        performance.now() - started > limitMs
      ) {
        if (sync) gl.deleteSync(sync);
        resolve();
      } else setTimeout(poll, 4);
    };
    setTimeout(poll, 0);
  });
}

export async function warmShaders(
  renderer: T.WebGLRenderer,
  scene: T.Scene,
  camera: T.Camera,
  sources: {
    library?: Library;
    terrain?: { terrain: T.Material; water: T.Material };
  },
  mode: WarmupMode,
): Promise<WarmupResult> {
  const started = performance.now();
  const programs = () => renderer.info.programs?.length ?? 0;
  const before = programs();
  if (mode === 'off')
    return { mode, ms: 0, blockingMs: 0, programsBefore: before, programsAfter: before, objects: 0 };
  const warm = new T.Group();
  const triangle = new T.BufferGeometry();
  const zeros = (n: number) => new T.Float32BufferAttribute(new Float32Array(3 * n), n);
  triangle.setAttribute('position', zeros(3));
  triangle.setAttribute('normal', zeros(3));
  triangle.setAttribute('color', zeros(3));
  if (sources.terrain) {
    const t = new T.Mesh(triangle, sources.terrain.terrain);
    t.receiveShadow = true;
    warm.add(t);
    const w = new T.Mesh(triangle, sources.terrain.water);
    w.receiveShadow = true;
    warm.add(w);
  }
  if (sources.library) {
    // One instanced object per distinct GLB part (grass casts no shadow,
    // exactly as streamed props).
    const seen = new Set<string>();
    for (const [asset, part] of sources.library.allParts()) {
      const shadow = !asset.startsWith('grass');
      const key = part.material.uuid + ':' + part.geometry.uuid + ':' + shadow;
      if (seen.has(key)) continue;
      seen.add(key);
      const mesh = new T.InstancedMesh(part.geometry, part.material, 1);
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      warm.add(mesh);
    }
    const human = sources.library.humanoid();
    warm.add(human.root);
  }
  warm.traverse((o) => {
    o.frustumCulled = false;
  });
  // Keep the warm render cheap: a 1×1 viewport, overwritten by frame one.
  const viewport = renderer.getViewport(new T.Vector4());
  let blocking = 0;
  const gl = renderer.getContext() as WebGL2RenderingContext;
  scene.add(warm);
  try {
    if (mode === 'async') {
      let t = performance.now();
      renderer.compile(scene, camera);
      blocking += performance.now() - t;
      await fence(gl, 20000);
      t = performance.now();
      renderer.setViewport(0, 0, 1, 1);
      renderer.render(scene, camera);
      renderer.setViewport(viewport);
      blocking += performance.now() - t;
      await fence(gl, 20000);
    } else {
      const t = performance.now();
      renderer.setViewport(0, 0, 1, 1);
      renderer.render(scene, camera);
      renderer.setViewport(viewport);
      gl.finish();
      blocking += performance.now() - t;
    }
  } finally {
    scene.remove(warm);
    triangle.dispose();
  }
  return {
    mode,
    ms: performance.now() - started,
    blockingMs: blocking,
    programsBefore: before,
    programsAfter: programs(),
    objects: warm.children.length,
  };
}
