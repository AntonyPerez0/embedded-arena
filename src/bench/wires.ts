import { BufferGeometry, DynamicDrawUsage, Float32BufferAttribute, Group, MeshPhysicalMaterial, MeshStandardMaterial, Path, Shape, Vector3 } from "three";
import type { WireColor } from "../circuit/board.ts";
import { PLUG, WIRE_RADIUS, type Pose, type Wire } from "../physics/wire.ts";
import { onBench } from "./light.ts";
import { block, group, mesh, outline, raise } from "./shapes.ts";
import { speckle } from "./textures.ts";

const COLORS: Record<WireColor, string> = {
  black: "#1b1b1c", brown: "#5d3420", red: "#b81d18", orange: "#dc5f12", yellow: "#e5b80f", green: "#23833a", blue: "#1c51a6", purple: "#643a93", grey: "#85878a", white: "#e4e3de",
};
const SIDES = 12;
const PER_LINK = 3;

// Nylon filled with glass fibre: black, with a fine sandy skin that is rubbed paler along the edges.
const housing = onBench(new MeshStandardMaterial({ color: "#26262a", roughness: 0.62, bumpMap: plugGrain(), bumpScale: 0.35, vertexColors: true }));
const metal = onBench(new MeshStandardMaterial({ color: "#d2b377", metalness: 1, roughness: 0.3 }));
const inside = onBench(new MeshStandardMaterial({ color: "#c2b38a", metalness: 0.9, roughness: 0.36 }));
const shade = onBench(new MeshStandardMaterial({ color: "#060607", roughness: 0.9 }));

function plugGrain() {
  const grain = speckle().clone();
  // The housing's texture coordinates are in millimetres.
  grain.repeat.set(1 / 7, 1 / 7);
  return grain;
}

const plugShape = (() => {
  let made: BufferGeometry | undefined;
  return () => {
    if (made) return made;
    const side = 2 * PLUG.radius - 0.06;
    // Cut the window through the housing, seen from the side.
    const shape = outline(new Shape(), 0, 0, side, PLUG.length, 0.22);
    shape.holes.push(outline(new Path(), 0, 0.6, 1.15, 3.1, 0.12));
    made = raise(shape, side, 0.14);
    const { normal, position } = made.attributes;
    const color = new Float32Array(position.count * 3);
    for (let i = 0; i < position.count; i++) {
      const flat = Math.max(Math.abs(normal.getX(i)), Math.abs(normal.getY(i)), Math.abs(normal.getZ(i)));
      color.fill(flat < 0.95 ? 1.9 : 0.92 + 0.16 * Math.sin(position.getZ(i) * 1.7 + position.getX(i)), 3 * i, 3 * i + 3);
    }
    made.setAttribute("color", new Float32BufferAttribute(color, 3));
    made.rotateX(Math.PI / 2);
    made.translate(0, PLUG.length / 2, -side / 2);
    return made;
  };
})();

/** A Dupont plug: a square black housing with a moulding line, a window that shows the crimp's latch, and a gilt pin. It stands on the pin's side. */
function buildPlug(): Group {
  const side = 2 * PLUG.radius - 0.06;
  const latch = mesh(block(0.8, 0.16, 2.1, 0.04, 0.06), inside, 0, 7.7, 0.82);
  latch.rotation.x = Math.PI / 2 - 0.16;
  const seam = [-1, 1].map((way) => mesh(block(0.05, PLUG.length - 0.8, 0.09, 0.015, 0.01), housingPlain, (way * side) / 2, 0.4));
  return group(
    mesh(plugShape(), housing),
    ...seam,
    mesh(block(1.12, 6.4, 1.1, 0.05), shade, 0, 4.2),
    // The box of the crimp, with its latch bent up and the edge that it catches on.
    mesh(block(0.92, 1.3, 1.5, 0.06, 0.12), inside, 0, 8),
    mesh(block(0.98, 0.5, 1.45, 0.06, 0.12), inside, 0, 6.05),
    latch,
    mesh(block(0.6, 6.2, 0.6, 0.12, 0.05), metal, 0, -6),
  );
}
const housingPlain = onBench(new MeshStandardMaterial({ color: "#3a3a3e", roughness: 0.6 }));

export type WireModel = { root: Group; plugs: [Group, Group]; update: (wire: Wire) => void };

/** `ends` are what sits at both ends of the wire, standing on the tip. Without one it is a plug. */
export function buildWire(color: string, wire: Wire, ends: [Group?, Group?] = []): WireModel {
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
  const insulation = mesh(geometry, onBench(new MeshPhysicalMaterial({ color: COLORS[color as WireColor] ?? color, roughness: 0.42, clearcoat: 0.15, clearcoatRoughness: 0.5 })));
  insulation.frustumCulled = false;
  const plugs: [Group, Group] = [ends[0] ?? buildPlug(), ends[1] ?? buildPlug()];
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
