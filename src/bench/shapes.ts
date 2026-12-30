import {
  BufferGeometry, CatmullRomCurve3, ExtrudeGeometry, Float32BufferAttribute, Group, Mesh, Path, Shape, TubeGeometry, Vector3, type Material,
} from "three";

export function mesh(geometry: BufferGeometry, material: Material, x = 0, y = 0, z = 0): Mesh {
  const made = new Mesh(geometry, material);
  made.position.set(x, y, z);
  made.castShadow = made.receiveShadow = true;
  return made;
}

export function group(...children: (Mesh | Group)[]): Group {
  const made = new Group();
  made.add(...children);
  return made;
}

/** A rectangle with round corners around a centre, for a shape that is drawn on the ground. */
export function outline<P extends Path>(path: P, x: number, y: number, width: number, height: number, radius: number): P {
  const [l, r, b, t] = [x - width / 2, x + width / 2, y - height / 2, y + height / 2];
  path.moveTo(l + radius, b);
  path.lineTo(r - radius, b);
  path.absarc(r - radius, b + radius, radius, -Math.PI / 2, 0);
  path.lineTo(r, t - radius);
  path.absarc(r - radius, t - radius, radius, 0, Math.PI / 2);
  path.lineTo(l + radius, t);
  path.absarc(l + radius, t - radius, radius, Math.PI / 2, Math.PI);
  path.lineTo(l, b + radius);
  path.absarc(l + radius, b + radius, radius, Math.PI, 1.5 * Math.PI);
  return path;
}

/** Stand a shape up from the ground: its x stays x, its y points away from the learner. */
export function raise(shape: Shape, height: number, bevel = 0, curveSegments = 6): BufferGeometry {
  const geometry = new ExtrudeGeometry(shape, { depth: height - 2 * bevel, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 3, curveSegments });
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, bevel, 0);
  return geometry;
}

/** A box with its edges taken off, standing on y = 0. */
export const block = (width: number, height: number, depth: number, bevel = 0.1, corner = 0.15) =>
  raise(outline(new Shape(), 0, 0, width, depth, corner), height, bevel, 3);

/** A round wire through some points, closed at both ends. */
export function rod(points: [number, number, number][], radius: number, sides = 10, tension = 0.5): BufferGeometry {
  const curve = new CatmullRomCurve3(points.map((p) => new Vector3(...p)), false, "catmullrom", tension);
  const pieces = points.length * 8;
  const tube = new TubeGeometry(curve, pieces, radius, sides);
  const [position, normal, uv] = ["position", "normal", "uv"].map((name) => [...tube.attributes[name].array]);
  const index = [...tube.index!.array];
  for (const end of [0, 1]) {
    const [middle, ring] = [position.length / 3, end * pieces * (sides + 1)];
    position.push(...curve.getPointAt(end).toArray());
    normal.push(...curve.getTangentAt(end).multiplyScalar(2 * end - 1).toArray());
    uv.push(end, 0);
    for (let i = 0; i < sides; i++) index.push(middle, ring + i + end, ring + i + 1 - end);
  }
  tube.setIndex(index);
  tube.setAttribute("position", new Float32BufferAttribute(position, 3));
  tube.setAttribute("normal", new Float32BufferAttribute(normal, 3));
  tube.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  return tube;
}

/** Set texture coordinates from the position seen from above, for a print that covers this rectangle. */
export function printOnto(geometry: BufferGeometry, left: number, back: number, width: number, depth: number): BufferGeometry {
  const { position } = geometry.attributes;
  const uv = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i++) {
    uv[2 * i] = (position.getX(i) - left) / width;
    uv[2 * i + 1] = 1 - (position.getZ(i) - back) / depth;
  }
  geometry.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  return geometry;
}
