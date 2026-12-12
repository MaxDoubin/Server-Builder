/**
 * Fewer draw calls for the same picture.
 *
 * The rack parts are written for clarity: every drive bay, screw and outlet
 * is its own mesh with its own material. Drawn whole, one rack is about 1,700
 * draw calls a frame, and what they cost is not the GPU but the main thread
 * submitting them, on the same thread that handles the page's text box. On
 * the home page that is the price of a scene that takes itself apart as you
 * scroll. Here nothing comes apart, so most of those meshes never change
 * after they mount.
 *
 * This merges the ones that never change. Under a given group, every plain
 * lit surface is sorted by what its material looks like, and each set is
 * rewritten as a single mesh in the group's own space. The originals are
 * hidden, not removed, so React still owns them and can unmount them
 * normally. The geometry, the materials' values and the lighting are the
 * same, so the frame that comes out is the same frame.
 *
 * What is left alone is everything that might be animated or blended:
 * instanced meshes, anything transparent, anything unlit, and anything with
 * tone mapping switched off, which is how the parts mark a surface that
 * emits light. Every LED is one of those, so the blinking stays theirs.
 */
import {
  BufferAttribute,
  BufferGeometry,
  FrontSide,
  Matrix3,
  Matrix4,
  Mesh,
  Vector3,
  type InstancedMesh,
  type MeshStandardMaterial,
  type Object3D,
} from "three";

const TEXTURE_SLOTS = [
  "map",
  "alphaMap",
  "aoMap",
  "bumpMap",
  "displacementMap",
  "emissiveMap",
  "envMap",
  "lightMap",
  "metalnessMap",
  "normalMap",
  "roughnessMap",
] as const;

/** A key two materials share exactly when they shade a surface the same way. */
function lookOf(material: MeshStandardMaterial): string | null {
  if (
    !material.isMeshStandardMaterial ||
    material.type !== "MeshStandardMaterial" ||
    material.transparent ||
    material.opacity !== 1 ||
    material.toneMapped === false ||
    material.vertexColors ||
    material.wireframe ||
    material.side !== FrontSide ||
    !material.visible ||
    TEXTURE_SLOTS.some((slot) => material[slot] !== null)
  ) {
    return null;
  }
  return [
    material.color.getHex(),
    material.metalness,
    material.roughness,
    material.emissive.getHex(),
    material.emissiveIntensity,
    material.flatShading,
    material.fog,
  ].join("|");
}

function mergeable(mesh: Mesh): string | null {
  if (
    !mesh.isMesh ||
    (mesh as InstancedMesh).isInstancedMesh ||
    mesh.children.length > 0 ||
    mesh.userData.baked ||
    Array.isArray(mesh.material)
  ) {
    return null;
  }
  const geometry = mesh.geometry;
  if (
    !geometry.getAttribute("position") ||
    !geometry.getAttribute("normal") ||
    Object.keys(geometry.morphAttributes).length > 0
  ) {
    return null;
  }
  // A mirrored mesh would come out inside out.
  if (mesh.matrixWorld.determinant() <= 0) return null;
  return lookOf(mesh.material as MeshStandardMaterial);
}

const toRoot = new Matrix4();
const normalMatrix = new Matrix3();
const v = new Vector3();

function merge(root: Object3D, meshes: Mesh[]): Mesh {
  let vertexCount = 0;
  let indexCount = 0;
  for (const mesh of meshes) {
    const geometry = mesh.geometry;
    const count = geometry.getAttribute("position").count;
    vertexCount += count;
    indexCount += geometry.index ? geometry.index.count : count;
  }
  const position = new Float32Array(vertexCount * 3);
  const normal = new Float32Array(vertexCount * 3);
  const index = vertexCount > 65535 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);

  const rootInverse = new Matrix4().copy(root.matrixWorld).invert();
  let vertex = 0;
  let at = 0;
  for (const mesh of meshes) {
    const geometry = mesh.geometry;
    const p = geometry.getAttribute("position");
    const n = geometry.getAttribute("normal");
    toRoot.multiplyMatrices(rootInverse, mesh.matrixWorld);
    normalMatrix.getNormalMatrix(toRoot);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(toRoot).toArray(position, (vertex + i) * 3);
      v.fromBufferAttribute(n, i).applyMatrix3(normalMatrix).normalize().toArray(normal, (vertex + i) * 3);
    }
    if (geometry.index) {
      for (let i = 0; i < geometry.index.count; i++) index[at++] = vertex + geometry.index.getX(i);
    } else {
      for (let i = 0; i < p.count; i++) index[at++] = vertex + i;
    }
    vertex += p.count;
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  geometry.setAttribute("normal", new BufferAttribute(normal, 3));
  geometry.setIndex(new BufferAttribute(index, 1));
  const material = (meshes[0].material as MeshStandardMaterial).clone();
  // Several parts lay detail exactly in the plane of the panel behind it:
  // vent slots and cage-nut holes share a front face with the plate or post
  // they are cut into. Unmerged, which of the two wins a pixel is decided by
  // rounding, and comes out as speckle. The detail is instanced and stays
  // unmerged, so setting the merged panels back by a few of the smallest
  // steps the depth buffer has lets it win every time. No slope factor:
  // that would be tenths of a millimeter, and layers that are meant to be
  // a tenth of a millimeter apart (the door glass over the blades) would
  // swap.
  material.polygonOffset = true;
  material.polygonOffsetFactor = 0;
  material.polygonOffsetUnits = 4;
  const merged = new Mesh(geometry, material);
  merged.userData.baked = true;
  return merged;
}

/**
 * Merge the static surfaces under `root`. Returns the undo: it removes the
 * merged meshes and shows the originals again.
 */
export function bakeStatic(root: Object3D): () => void {
  root.updateMatrixWorld(true);
  const sets = new Map<string, Mesh[]>();
  root.traverseVisible((object) => {
    const mesh = object as Mesh;
    const look = mergeable(mesh);
    if (look === null) return;
    const set = sets.get(look);
    if (set) set.push(mesh);
    else sets.set(look, [mesh]);
  });

  const hidden: Mesh[] = [];
  const added: Mesh[] = [];
  for (const meshes of sets.values()) {
    // One mesh on its own is already one draw call.
    if (meshes.length < 2) continue;
    const merged = merge(root, meshes);
    root.add(merged);
    added.push(merged);
    for (const mesh of meshes) {
      mesh.visible = false;
      hidden.push(mesh);
    }
  }

  return () => {
    for (const mesh of hidden) mesh.visible = true;
    for (const merged of added) {
      merged.removeFromParent();
      merged.geometry.dispose();
      (merged.material as MeshStandardMaterial).dispose();
    }
  };
}
