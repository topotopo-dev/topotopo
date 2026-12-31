// Loaded only when a visitor asks to inspect the selected GLB. The Library
// serves the same Three.js modules. No model code runs in the browser.
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

function release(group) {
  const resources = new Set();
  group.traverse(object => {
    if (object.isDirectionalLight) object.shadow.dispose();
    if (!object.isMesh) return;
    resources.add(object.geometry);
    for (const material of [object.material].flat()) {
      resources.add(material);
      for (const value of Object.values(material)) if (value?.isTexture) resources.add(value);
    }
  });
  for (const resource of resources) {
    if (resource.isTexture) resource.image?.close?.();
    resource.dispose();
  }
}

export async function inspect(dialog, kind, url, signal) {
  const stage = dialog.querySelector('.try-stage');
  const status = stage.querySelector('[role=status]');
  const reset = dialog.querySelector('[data-reset]');
  const lines = dialog.querySelector('[data-wire]');
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  const canvas = renderer.domElement;
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(36, 1, .003, 32);
  const orbit = new OrbitControls(camera, canvas);
  let frame = 0;
  let observer;
  signal.addEventListener('abort', () => {
    observer?.disconnect();
    cancelAnimationFrame(frame);
    orbit.dispose();
    release(scene);
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
  }, { once: true });
  const response = await fetch(url, { signal });
  if (!response.ok) throw Error('Mesh unavailable');
  const { scene: model } = await new GLTFLoader().parseAsync(await response.arrayBuffer(), '');
  if (signal.aborted) { release(model); return; }
  scene.add(model);

  // Normalise only the display transform so metre-scale furniture and a
  // kilometre-scale landscape can share the same orbit and lighting.
  const bounds = new T.Box3().setFromObject(model);
  const extent = bounds.getSize(new T.Vector3());
  const scale = 1 / Math.max(extent.x, extent.y, extent.z);
  model.scale.multiplyScalar(scale);
  model.position.sub(bounds.getCenter(new T.Vector3())).multiplyScalar(scale);
  const half = extent.multiplyScalar(scale / 2);
  const sun = new T.DirectionalLight('#fff0d9', 2.08);
  sun.position.set(-1.6, 2.8, 1.3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1536, 1536);
  Object.assign(sun.shadow.camera, { left: -.82, right: .82, top: .82, bottom: -.82, near: .1, far: 7 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -.00017;
  sun.shadow.normalBias = .00055;
  sun.shadow.radius = 3;
  const rim = new T.DirectionalLight('#deebff', .62);
  rim.position.set(1, .7, -1.4);
  const floor = new T.Mesh(new T.PlaneGeometry(6, 6), new T.ShadowMaterial({ opacity: .31 }));
  floor.position.y = -half.y - .0015;
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(sun, rim, floor, new T.HemisphereLight('#f0f7ff', '#f7d8b8', 1.42));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  model.traverse(o => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
  orbit.minDistance = .055;
  orbit.maxDistance = 10;
  orbit.zoomToCursor = true;

  // Render on demand. A motionless view has no active animation loop.
  function draw() {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; renderer.render(scene, camera); });
  }
  function home() {
    const portrait = camera.aspect < 1;
    const eye = kind === 'rail' ? (portrait ? [1, .52, .72] : [.24, .26, 1])
      : kind === 'sofa' ? (portrait ? [.85, .62, 1] : [.52, .45, 1]) : [.59, .73, 1];
    orbit.target.set(0, 0, 0);
    camera.position.set(...eye).normalize();
    camera.lookAt(orbit.target);
    const vertical = Math.tan(camera.fov * Math.PI / 360) / 1.14, horizontal = vertical * camera.aspect;
    const inverse = camera.quaternion.clone().invert();
    // Fit the near and far corners independently. A large valley otherwise
    // sits low in the frame because the near bank projects much larger.
    let left = Infinity, bottom = Infinity, right = -Infinity, top = -Infinity;
    for (const x of [-half.x, half.x]) for (const y of [-half.y, half.y]) for (const z of [-half.z, half.z]) {
      const p = new T.Vector3(x, y, z).applyQuaternion(inverse);
      left = Math.min(left, p.x - p.z * horizontal);
      right = Math.max(right, p.x + p.z * horizontal);
      bottom = Math.min(bottom, p.y - p.z * vertical);
      top = Math.max(top, p.y + p.z * vertical);
    }
    const distance = Math.max((right - left) / horizontal, (top - bottom) / vertical) / 2;
    orbit.target.set((left + right) / 2, (bottom + top) / 2, 0).applyQuaternion(camera.quaternion);
    camera.position.multiplyScalar(distance).add(orbit.target);
    orbit.update();
    draw();
  }
  function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2, 2200 / Math.max(w, h)));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    home();
  }
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', '3D model. Drag or use arrow keys to rotate, scroll or use plus and minus to zoom. Home resets the view.');
  canvas.addEventListener('keydown', event => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    switch (event.key) {
      case 'ArrowLeft': orbit.rotateLeft(.16); break;
      case 'ArrowRight': orbit.rotateLeft(-.16); break;
      case 'ArrowUp': orbit.rotateUp(.12); break;
      case 'ArrowDown': orbit.rotateUp(-.12); break;
      case '+': case '=': orbit.dollyIn(.84); break;
      case '-': orbit.dollyOut(.84); break;
      case 'Home': home(); break;
      default: return;
    }
    event.preventDefault();
  }, { signal });
  reset.addEventListener('click', home, { signal });
  lines.addEventListener('click', () => {
    const wire = lines.getAttribute('aria-pressed') !== 'true';
    lines.setAttribute('aria-pressed', String(wire));
    model.traverse(o => { if (o.isMesh) for (const material of [o.material].flat()) material.wireframe = wire; });
    floor.visible = !wire;
    draw();
  }, { signal });
  canvas.addEventListener('webglcontextlost', () => {
    canvas.hidden = true;
    reset.disabled = lines.disabled = true;
    status.textContent = 'The 3D view stopped. Close it and try again, or download the GLB.';
    status.hidden = false;
  }, { signal });
  orbit.addEventListener('change', draw);
  stage.append(canvas);
  resize();
  observer = new ResizeObserver(resize);
  observer.observe(stage);
  status.hidden = true;
  reset.disabled = lines.disabled = false;
}
