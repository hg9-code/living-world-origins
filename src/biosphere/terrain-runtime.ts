// Terrain worker runtime (Phase 12A.1R.2-OPT.2).
//
// Handles the 'terrain' role of the worker protocol: answers ping, builds
// patches with the pure builder and (OPT.2R) prop instance matrices with the
// pure prop builder over the same flora rules as the main thread. Headless and Three-free, so it runs
// in a browser module worker, a Node worker thread and plain tests alike.
// It needs no Web Crypto: terrain must keep working on insecure LAN origins.
// Presentation only: nothing here is read by authority or collision.
import { buildPatch } from "./patch-build";
import { buildMorph } from "./patch-morph";
import { buildMaterial } from "./patch-material";
import type { ReliefSample } from "./relief";
import { buildProps } from "./prop-build";
import { sharedFlora, type LayerName } from "./flora";
import type { Lod } from "../assets/catalog";
import { geographies, type GeographyId } from "./geography";
import { relief } from "./relief";
import {
  validate,
  type Envelope,
  type PatchReply,
  type PatchRequest,
  type PropsReply,
  type PropsRequest,
} from "../workers/protocol";

/** Builds the reply envelope for one request envelope. */
export function terrainRuntime() {
  return (request: unknown): Envelope => {
    validate(request, "terrain", true);
    const start = performance.now();
    try {
      let payload: true | PatchReply | PropsReply = true;
      if (request.kind === "patch") {
        const q = request.payload as PatchRequest;
        if (!geographies.includes(q.geography as GeographyId))
          throw Error("Unknown geography " + q.geography);
        const ground = relief(q.seed, q.geography as GeographyId, q.terrain, q.radius);
        const input = {
          face: q.face as Parameters<typeof buildPatch>[1]["face"],
          a0: q.a0,
          a1: q.a1,
          b0: q.b0,
          b1: q.b1,
          res: q.res,
          radius: q.radius,
        };
        let samples: ReliefSample[] = [];
        const p = buildPatch(ground, input, undefined, (s) => (samples = s));
        const none = new Float32Array(0);
        if (q.render === "geomorph") {
          // Render data only: the builder's normal, colour and splats are
          // replaced by the seam normals and the packed material.
          const m = buildMorph(ground, input, p);
          payload = {
            key: q.key,
            epoch: q.epoch,
            res: q.res,
            position: p.position,
            normal: none,
            color: new Float32Array(0),
            splatA: new Float32Array(0),
            splatB: new Float32Array(0),
            index: p.index,
            water: p.water ?? null,
            shadeNormal: m.shadeNormal,
            morph: m.morph,
            morphNormal: m.morphNormal,
            material: buildMaterial(ground, input, samples),
            triangles: p.triangles,
            samples: p.samples,
          };
        } else
          payload = {
            key: q.key,
            epoch: q.epoch,
            res: q.res,
            position: p.position,
            normal: p.normal,
            color: p.color,
            splatA: p.splatA,
            splatB: p.splatB,
            index: p.index,
            water: p.water ?? null,
            shadeNormal: none,
            morph: new Float32Array(0),
            morphNormal: new Float32Array(0),
            material: null,
            triangles: p.triangles,
            samples: p.samples,
          };
      }
      if (request.kind === "props") {
        const q = request.payload as PropsRequest;
        if (!geographies.includes(q.geography as GeographyId))
          throw Error("Unknown geography " + q.geography);
        const f = sharedFlora(
          q.seed,
          q.radius,
          q.geography as GeographyId,
          q.terrain,
          q.collision === "trunks-3" ? "trunks-3" : q.collision === "trunks-2" ? "trunks-2" : "trunks-1",
        );
        const p = buildProps(f, {
          face: q.face as Parameters<typeof buildProps>[1]["face"],
          a0: q.a0,
          a1: q.a1,
          b0: q.b0,
          b1: q.b1,
          layers: q.layers as LayerName[],
          lod: q.lod as Lod,
          radius: q.radius,
        });
        payload = {
          key: q.key,
          epoch: q.epoch,
          assets: p.groups.map((g) => g.asset),
          lods: p.groups.map((g) => g.lod),
          counts: p.groups.map((g) => g.count),
          matrices: p.matrices,
          instances: p.instances,
        };
      }
      const reply: Envelope = {
        ...request,
        type: "result",
        payload,
        ms: performance.now() - start,
      };
      validate(reply, "terrain", false);
      return reply;
    } catch (error) {
      return {
        ...request,
        type: "error",
        payload: String(error).slice(0, 240),
        ms: performance.now() - start,
      };
    }
  };
}
