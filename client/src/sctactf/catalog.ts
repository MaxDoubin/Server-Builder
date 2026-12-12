/**
 * The three.js classes the CTF rack scene hands to react-three-fiber.
 *
 * On the home page `<Canvas>` registers the whole THREE namespace, which is
 * what lets a part write `<boxGeometry>` without importing anything, and is
 * also why that bundle carries all of three.js. The CTF scene mounts through
 * `createRoot` instead, which registers nothing by itself, so only the
 * classes named here are kept and the rest of three.js is tree-shaken out.
 *
 * The cost is that this list has to track the rack parts. A part that starts
 * using `<sphereGeometry>` works on the home page and would throw here at
 * render time, so script/buildCtfScene.ts reads the JSX of every bundled file
 * and fails the build if a tag is missing from this list.
 *
 * ColorManagement is not a JSX tag and still has to be here: fiber looks for
 * it in this registry, and when it is absent assumes an old three.js and
 * converts every color prop from sRGB a second time, which darkens the whole
 * rack.
 */
import {
  BoxGeometry,
  CircleGeometry,
  ColorManagement,
  CylinderGeometry,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  PointLight,
  TorusGeometry,
} from "three";

export const CATALOG = {
  BoxGeometry,
  CircleGeometry,
  ColorManagement,
  CylinderGeometry,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  PointLight,
  TorusGeometry,
};
