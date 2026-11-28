import { BufferAttribute, CircleGeometry, Mesh, MeshBasicMaterial, Vector3 } from 'three';

// Follow the dark lip contact line in the skin albedo, sampled using the neutral mesh UVs.
const nora = [417, 469, 4903, 470, 471, 472, 473, 474, 6908, 6907, 6906, 6905, 11208, 6904, 6856];
const lenaAndSam = [417, 469, 4835, 470, 471, 472, 473, 474, 6821, 6820, 6819, 6818, 11051, 6817, 6769];

function duplicateVertices(attribute, vertices) {
  const { array, itemSize, normalized } = attribute;
  const result = new array.constructor(array.length + vertices.length * itemSize);
  result.set(array);
  vertices.forEach((vertex, index) => {
    result.set(array.subarray(vertex * itemSize, (vertex + 1) * itemSize), array.length + index * itemSize);
  });
  const copy = new BufferAttribute(result, itemSize, normalized);
  copy.name = attribute.name;
  return copy;
}

export function splitPatientMouth(skin, model, scale, expectedHeight) {
  const geometry = skin.geometry;
  const positions = geometry.attributes.position;
  const seam = positions.count === 12758 ? nora : positions.count === 12582 ? lenaAndSam : undefined;
  if (!seam || !geometry.index) return undefined;
  const points = seam.map(i => new Vector3().fromBufferAttribute(positions, i));
  const center = points[points.length >> 1];
  if (Math.abs(center.x) > .001 || Math.abs(center.y - expectedHeight) > .021 ||
      points.some((point, i) => i > 0 && point.x <= points[i - 1].x)) return undefined;

  const heightAt = x => {
    const right = points.findIndex(point => point.x >= x);
    if (right <= 0) return points[right === 0 ? 0 : points.length - 1].y;
    const a = points[right - 1], b = points[right];
    return a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x);
  };
  // Split only the seam. Keep the corners connected and keep the neutral surface and triangle order.
  const split = seam.slice(1, -1);
  const lower = new Map(split.map((vertex, i) => [vertex, positions.count + i]));
  const lowerRim = new Set(lower.values());
  const indices = Array.from(geometry.index.array);
  for (let i = 0; i < indices.length; i += 3) {
    const triangle = indices.slice(i, i + 3);
    if (!triangle.some(vertex => lower.has(vertex))) continue;
    const offset = triangle.reduce((sum, vertex) => sum + positions.getY(vertex) - heightAt(positions.getX(vertex)), 0);
    if (offset < -.0001) for (let j = 0; j < 3; j++) {
      const vertex = lower.get(triangle[j]) ?? triangle[j];
      indices[i + j] = vertex;
      if (vertex !== seam[0] && vertex !== seam.at(-1)) lowerRim.add(vertex);
    }
  }
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    geometry.setAttribute(name, duplicateVertices(attribute, split));
  }
  for (const [name, targets] of Object.entries(geometry.morphAttributes)) {
    geometry.morphAttributes[name] = targets.map(attribute => duplicateVertices(attribute, split));
  }
  geometry.setIndex(indices);

  const lining = new CircleGeometry(1, 24);
  const liningVertices = lining.attributes.position;
  for (let i = 0; i < liningVertices.count; i++) {
    liningVertices.setZ(i, -.014 * scale * liningVertices.getX(i) ** 2);
  }
  const cavity = new Mesh(lining, new MeshBasicMaterial({ color: 0x361d22 }));
  cavity.position.set(0, center.y - .0075 * scale, center.z - .001 * scale);
  cavity.scale.set(.020 * scale, .009 * scale, 1);
  model.add(cavity);
  return { upper: new Set(split), lower: lowerRim, halfWidth: points.at(-1).x, height: center.y };
}
