// The embed page (src/web/pages.ts embedPage): a baked preview.glb under an orbit camera, made to sit in an iframe
// on a board or a package's folder page; and the 3D view of a model file on a folder page (modelPage: a .glb, or a
// .gltf whose buffers and textures load from beside it). Not the editor viewport: no panels, no diagnostic overlays,
// and three's OrbitControls (left drag orbits, right drag pans, wheel zooms, as model viewers do), slowly turning until
// touched. In a page that scrolls (data-wheel="click") the wheel scrolls that page until the view is clicked, and
// again once the pointer leaves it; with Ctrl held it zooms at once. The thumbnail behind the canvas, when there is
// one, stays visible until the model is in, and when it cannot load.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { parseGLB, createLights, fatSegments } from './scene.js';

const canvas = document.getElementById('gl');
const note = document.getElementById('note');
const output = canvas.hasAttribute('data-output');
const poster = document.getElementById('poster');
const unavailable = 'The 3D view could not be displayed.';
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
} catch (e) {
  if (output) note.textContent = unavailable;
  throw e;
}
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(0x2b2d31, 1);
const scene = new THREE.Scene();
// The thumbnail's grid is drawn behind the model, even where geometry extends below y = 0.
const backdrop = output ? new THREE.Scene() : null;
const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 1000);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.autoRotate = !output;
controls.autoRotateSpeed = 0.6;
controls.addEventListener('start', () => { controls.autoRotate = false; });
const lights = createLights(scene);

// the wheel: in a page that scrolls, the page's until the view is clicked
const hint = document.getElementById('hint');
if (canvas.dataset.wheel === 'click') {
  let armed = false;
  const arm = (on) => { armed = on; if (hint) hint.style.opacity = on ? '0' : '1'; };
  controls.enableZoom = false;
  canvas.addEventListener('pointerdown', () => arm(true));
  canvas.addEventListener('pointerleave', () => arm(false));
  // before OrbitControls sees the event: Ctrl zooms without a click (and keeps the browser's page zoom out of it)
  window.addEventListener('wheel', (e) => { controls.enableZoom = armed || e.ctrlKey; }, { capture: true, passive: true });
}

let dirty = true;
let thumbnail = null, viewport = null;
controls.addEventListener('change', () => { dirty = true; });
const resize = () => {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  if (thumbnail) {
    // The poster uses object-fit: contain. Use its visible rectangle for the live image too.
    const aspect = poster ? (poster.naturalWidth / poster.naturalHeight || 1) : w / h;
    const width = Math.min(w, h * aspect), height = Math.min(h, w / aspect);
    viewport = [(w - width) / 2, (h - height) / 2, width, height];
    const { fit, zoom, fov } = thumbnail;
    const lens = Math.min(width, height) / 2 / Math.tan(THREE.MathUtils.degToRad(16));
    const fitted = Math.min(
      fit.hx > 1e-9 ? width / 2 * 0.9 / fit.hx : Infinity,
      fit.hy > 1e-9 ? height / 2 * 0.84 / fit.hy : Infinity,
    );
    const focal = fov ? width / 2 / Math.tan(THREE.MathUtils.degToRad(fov / 2))
      : (Number.isFinite(fitted) ? Math.min(fitted, lens * 50) : lens) * zoom;
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(height / (2 * focal)));
    camera.setViewOffset(width, height, fit.x * focal, -fit.y * focal, width, height);
    const gridWidth = Math.max(1, width / (poster?.naturalWidth || width));
    for (const lines of backdrop.children) lines.material.linewidth = gridWidth;
  } else {
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  dirty = true;
};
new ResizeObserver(resize).observe(canvas);

/** Frame the bounding sphere from the thumbnail's angle (35° around, 25° up). */
function frame(root) {
  const box = new THREE.Box3().setFromObject(root);
  if (box.isEmpty()) return;
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const r = Math.max(sphere.radius, 1e-3);
  const dist = r / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.05;
  const az = THREE.MathUtils.degToRad(35), el = THREE.MathUtils.degToRad(25);
  camera.position.copy(sphere.center).add(new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(dist));
  camera.near = dist / 1000;
  camera.far = dist * 100;
  camera.updateProjectionMatrix();
  controls.target.copy(sphere.center);
  controls.minDistance = r * 0.05;
  controls.maxDistance = dist * 20;
  controls.update();
}

/** Output pages can supply the framing options used to bake the poster (src/render/raster.ts). */
function thumbnailOptions() {
  try { return JSON.parse(canvas.dataset.thumbnailFrame ?? '{}') ?? {}; }
  catch { return {}; }
}

function boxCorners(box, visit) {
  for (let i = 0; i < 8; i++) visit(
    i & 1 ? box.max.x : box.min.x,
    i & 2 ? box.max.y : box.min.y,
    i & 4 ? box.max.z : box.min.z,
  );
}

function projectedBounds(root, box, fixed, centred) {
  const point = new THREE.Vector3(), projection = new THREE.Box2(), pixel = new THREE.Vector2();
  const project = () => {
    point.applyMatrix4(camera.matrixWorldInverse);
    const z = Math.max(1e-9, -point.z);
    projection.expandByPoint(pixel.set(point.x / z, point.y / z));
  };
  const corners = (bounds, matrix) => boxCorners(bounds, (x, y, z) => {
    point.set(x, y, z);
    if (matrix) point.applyMatrix4(matrix);
    project();
  });
  if (!fixed) root.traverse((object) => {
    const positions = object.geometry?.attributes.position;
    if (!positions) return;
    if (object.isInstancedMesh) {
      // Fitting the batch bounds avoids stepping through every vertex of every instance.
      if (!object.boundingBox) object.computeBoundingBox();
      corners(object.boundingBox, object.matrixWorld);
      return;
    }
    const count = Math.min(positions.count, 200_000);
    for (let i = 0; i < count; i++) {
      point.fromBufferAttribute(positions, Math.floor(i * positions.count / count)).applyMatrix4(object.matrixWorld);
      project();
    }
  });
  if (fixed || projection.isEmpty()) corners(box);
  const { min, max } = projection;
  return centred
    ? { x: 0, y: 0, hx: Math.max(Math.abs(min.x), Math.abs(max.x)), hy: Math.max(Math.abs(min.y), Math.abs(max.y)) }
    : { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, hx: (max.x - min.x) / 2, hy: (max.y - min.y) / 2 };
}

function frameThumbnail(root) {
  const opts = thumbnailOptions();
  const box = opts.bounds
    ? new THREE.Box3(new THREE.Vector3(...opts.bounds[0]), new THREE.Vector3(...opts.bounds[1]))
    : new THREE.Box3().setFromObject(root, true);
  if (box.isEmpty()) box.setFromCenterAndSize(new THREE.Vector3(), new THREE.Vector3());
  const center = opts.target ? new THREE.Vector3(...opts.target) : box.getCenter(new THREE.Vector3());
  const radius = Math.max(1e-6, box.getSize(new THREE.Vector3()).length() / 2);
  const extent = Math.hypot(...['x', 'y', 'z'].map((axis) => Math.max(Math.abs(box.max[axis] - center[axis]), Math.abs(box.min[axis] - center[axis]))));
  // Older baked thumbnails use a 32° lens aimed at the box centre. Their zoom moves the eye.
  const sphereFit = opts.fit === 'sphere' && !opts.camera;
  const zoom = THREE.MathUtils.clamp(opts.zoom ?? 1, 0.05, sphereFit || opts.target ? 20 : 1);
  const deg = THREE.MathUtils.degToRad;
  const az = deg(opts.azimuth ?? 35), el = deg(opts.elevation ?? 25);
  const distance = (sphereFit ? radius / zoom : Math.max(1e-6, extent)) / Math.sin(deg(16)) * 1.05;
  if (opts.camera) {
    controls.target.fromArray(opts.camera.to);
    camera.position.fromArray(opts.camera.from);
  } else {
    controls.target.copy(center);
    camera.position.copy(center).addScaledVector(new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)), distance);
  }
  const orbitDistance = camera.position.distanceTo(controls.target);
  camera.near = Math.min(distance, orbitDistance) / 1000;
  camera.far = Math.max(distance, orbitDistance) * 100;
  controls.minDistance = Math.min(radius * 0.05, orbitDistance);
  controls.maxDistance = Math.max(distance, orbitDistance) * 20;
  controls.update();
  camera.updateMatrixWorld();
  thumbnail = {
    fov: opts.camera ? opts.camera.fov ?? 40 : null,
    fit: opts.camera || sphereFit ? { x: 0, y: 0, hx: 0, hy: 0 } : projectedBounds(root, box, !!opts.bounds, !!opts.target),
    zoom: sphereFit ? 1 : zoom,
  };
  if (opts.grid !== false) thumbnailGrid(controls.target, radius);
}

/** Match the raster thumbnail's gradient, grid spacing, and axis colours. */
function thumbnailBackground() {
  const height = 256, data = new Uint8Array(height * 4);
  for (let i = 0; i < height; i++) {
    const shade = (1 - (i + 0.5) / height) * 0.2;
    data.set([Math.round((0.44 - shade) * 255), Math.round((0.46 - shade) * 255), Math.round((0.5 - shade) * 255), 255], i * 4);
  }
  const texture = new THREE.DataTexture(data, 1, height);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function thumbnailGrid(center, radius) {
  const step = 10 ** Math.floor(Math.log10(radius * 0.5));
  const steps = Math.ceil(radius * 1.6 / step), extent = steps * step;
  const x = Math.round(center.x / step) * step, z = Math.round(center.z / step) * step;
  const minor = [], major = [], axisX = [], axisZ = [];
  for (let i = -steps; i <= steps; i++) {
    const dx = x + i * step, dz = z + i * step;
    const lines = i % 10 ? minor : major;
    (Math.abs(dx) < step * 1e-6 ? axisZ : lines).push(dx, 0, z - extent, dx, 0, z + extent);
    (Math.abs(dz) < step * 1e-6 ? axisX : lines).push(x - extent, 0, dz, x + extent, 0, dz);
  }
  for (const [points, rgb, opacity] of [
    [minor, [0.62, 0.64, 0.68], 0.16], [major, [0.62, 0.64, 0.68], 0.28],
    [axisX, [0.85, 0.35, 0.35], 0.55], [axisZ, [0.35, 0.45, 0.85], 0.55],
  ]) {
    if (!points.length) continue;
    const color = new THREE.Color().setRGB(...rgb, THREE.SRGBColorSpace);
    backdrop.add(fatSegments(points, { color, opacity, depthTest: false }));
  }
}

function draw() {
  if (backdrop) {
    if (!viewport) return;
    renderer.setScissorTest(false);
    renderer.clear();
    renderer.setViewport(...viewport);
    renderer.setScissor(...viewport);
    renderer.setScissorTest(true);
    renderer.render(backdrop, camera);
  }
  lights.follow(camera, controls.target);
  renderer.render(scene, camera);
  dirty = false;
}

async function load() {
  try {
    const src = new URL(canvas.dataset.src, location.href);
    const res = await fetch(src);
    if (!res.ok) {
      if (output && res.headers.get('content-type')?.startsWith('text/plain')) {
        note.textContent = await res.text();
        return;
      }
      throw new Error(`${res.status} ${res.statusText}`);
    }
    // a .gltf finds its buffers and textures beside it
    const root = await parseGLB(await res.arrayBuffer(), new URL('.', src).href);
    root.traverse((o) => {
      // a point's size in pixels, as in the editor, not in metres
      if (o.isPoints) { o.material.size = 3; o.material.sizeAttenuation = false; }
      if (o.isMesh) for (const m of [o.material].flat()) m.side = THREE.DoubleSide;
    });
    scene.add(root);
    if (output) {
      if (poster) await poster.decode().catch(() => {});
      renderer.autoClear = false;
      backdrop.background = thumbnailBackground();
      frameThumbnail(root);
      canvas.hidden = false;
      resize();
      draw();
    } else {
      canvas.hidden = false;
      resize();
      frame(root);
    }
    if (poster) poster.hidden = true;
    note.textContent = '';
    if (hint) hint.hidden = false;
  } catch (e) {
    canvas.hidden = true;
    note.textContent = output ? unavailable : `3D preview unavailable (${e.message})`;
  }
}

renderer.setAnimationLoop(() => {
  const moving = controls.update() || controls.autoRotate;
  if (!dirty && !moving) return;
  draw();
});
load();
