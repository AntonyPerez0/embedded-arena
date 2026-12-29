import { BufferGeometry, DynamicDrawUsage, Float32BufferAttribute, Group, MeshPhysicalMaterial, MeshStandardMaterial, Path, Shape, Vector3 } from "three";
import type { WireColor } from "../circuit/board.ts";
import { PLUG, WIRE_RADIUS, type Pose, type Wire } from "../physics/wire.ts";
import { onBench } from "./light.ts";
import { block, group, mesh, outline, raise } from "./shapes.ts";

const COLORS: Record<WireColor, string> = {
  black: "#1b1b1c", brown: "#5d3420", red: "#b81d18", orange: "#dc5f12", yellow: "#e5b80f", green: "#23833a", blue: "#1c51a6", purple: "#643a93", grey: "#85878a", white: "#e4e3de",
};
const SIDES = 12;
const PER_LINK = 3;

const housing = onBench(new MeshStandardMaterial({ color: "#1c1c1e", roughness: 0.48 }));
const metal = onBench(new MeshStandardMaterial({ color: "#d2b377", metalness: 1, roughness: 0.3 }));
const inside = onBench(new MeshStandardMaterial({ color: "#b9b7b0", metalness: 1, roughness: 0.42 }));

/** A Dupont plug: a square black housing, a small window that shows the crimp's latch, and a gilt pin. It stands on the pin's side. */
function buildPlug(): Group {
  const side = 2 * PLUG.radius - 0.06;
  // Cut the window through the housing, seen from the side.
  const shape = outline(new Shape(), 0, 0, side, PLUG.length, 0.22);
  shape.holes.push(outline(new Path(), 0, 0.6, 1.15, 3.1, 0.12));
  const body = raise(shape, side, 0.12);
  body.rotateX(Math.PI / 2);
  body.translate(0, PLUG.length / 2, -side / 2);
  return group(
    mesh(body, housing),
    mesh(block(1.3, 7, 1.25, 0.05), inside, 0, 4),
    mesh(block(0.6, 6.2, 0.6, 0.12, 0.05), metal, 0, -6),
  );
}

export type WireModel = { root: Group; plugs: [Group, Group]; update: (wire: Wire) => void };

export function buildWire(color: WireColor, wire: Wire): WireModel {
  const nodes = wire.points.length / 3 - 2;
  const rings = (nodes - 1) * PER_LINK + 1;
  const position = new Float32BufferAttribute(new Float32Array(rings * SIDES * 3), 3).setUsage(DynamicDrawUsage);
  const normal = new Float32BufferAttribute(new Float32Array(rings * SIDES * 3), 3).setUsage(DynamicDrawUsage);
  const index: number[] = [];
  for (let r = 0; r < rings - 1; r++) {
    for (let s = 0; s < SIDES; s++) {
      const [a, b] = [r * SIDES + s, r * SIDES + ((s + 1) % SIDES)];
      index.push(a, a + SIDES, b, b, a + SIDES, b + SIDES);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setIndex(index);
  geometry.setAttribute("position", position);
  geometry.setAttribute("normal", normal);
  const insulation = mesh(geometry, onBench(new MeshPhysicalMaterial({ color: COLORS[color], roughness: 0.42, clearcoat: 0.15, clearcoatRoughness: 0.5 })));
  insulation.frustumCulled = false;
  const plugs: [Group, Group] = [buildPlug(), buildPlug()];
  const root = group(insulation, ...plugs);

  const at = new Vector3();
  const tangent = new Vector3();
  const across = new Vector3();
  const around = new Vector3();
  const up = new Vector3(0, 1, 0);
  const seat = (plug: Group, { at: tip, up: way }: Pose) => {
    plug.position.set(...tip);
    plug.quaternion.setFromUnitVectors(up, tangent.set(...way).normalize());
  };

  const update = (state: Wire) => {
    const { points } = state;
    across.set(1, 0, 0);
    // The wire proper runs between the two plugs: point 1 to the last but one. Between points it follows a smooth curve.
    const p = (i: number, c: number) => points[3 * Math.max(0, Math.min(nodes + 1, i)) + c];
    for (let r = 0; r < rings; r++) {
      const i = Math.min(nodes - 2, Math.floor(r / PER_LINK));
      const t = r / PER_LINK - i;
      const spline = (c: number, slope: boolean) => {
        // The plug's far end is much further away than a link, so it is not used to steer the curve.
        const p1 = p(i + 1, c);
        const p2 = p(i + 2, c);
        const p0 = i === 0 ? p1 - (p(1, c) - p(0, c)) * 0.28 : p(i, c);
        const p3 = i === nodes - 2 ? p2 + (p(nodes + 1, c) - p(nodes, c)) * 0.28 : p(i + 3, c);
        const [k1, k2, k3] = [(p2 - p0) / 2, p0 - 2.5 * p1 + 2 * p2 - p3 / 2, (p3 - p0) / 2 + 1.5 * (p1 - p2)];
        return slope ? k1 + 2 * k2 * t + 3 * k3 * t * t : p1 + k1 * t + k2 * t * t + k3 * t * t * t;
      };
      at.set(spline(0, false), spline(1, false), spline(2, false));
      tangent.set(spline(0, true), spline(1, true), spline(2, true)).normalize();
      // Carry the ring along without twisting it.
      across.addScaledVector(tangent, -across.dot(tangent));
      if (across.lengthSq() < 1e-4) across.set(0, 0, 1).addScaledVector(tangent, -tangent.z);
      across.normalize();
      around.crossVectors(tangent, across);
      for (let s = 0; s < SIDES; s++) {
        const angle = (s / SIDES) * 2 * Math.PI;
        const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
        const k = r * SIDES + s;
        const [nx, ny, nz] = [across.x * cos + around.x * sin, across.y * cos + around.y * sin, across.z * cos + around.z * sin];
        normal.setXYZ(k, nx, ny, nz);
        position.setXYZ(k, at.x + nx * WIRE_RADIUS, at.y + ny * WIRE_RADIUS, at.z + nz * WIRE_RADIUS);
      }
    }
    position.needsUpdate = normal.needsUpdate = true;
    seat(plugs[0], state.pose(0));
    seat(plugs[1], state.pose(1));
  };
  update(wire);
  return { root, plugs, update };
}
