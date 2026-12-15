// The poster and the GLB come from the same Bench run. Keep the poster on
// devices without WebGL, and never capture the scroll wheel on the home page.
import * as T from 'three';
import { GLTFLoader } from './three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from './three/examples/jsm/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from './three/examples/jsm/environments/RoomEnvironment.js';

const stage = document.querySelector('.showcase');
const surface = stage.querySelector('.orbit');
const hint = stage.querySelector('.drag-hint');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
async function start() {
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = .92;
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const { scene: model } = await loader.loadAsync(stage.querySelector('a[download]').href);
  const world = new T.Scene();
  const camera = new T.PerspectiveCamera(32, 1, 0.1, 300);
  const studio = new RoomEnvironment();
  const generator = new T.PMREMGenerator(renderer);
  world.environment = generator.fromScene(studio, 0.04).texture;
  world.environmentIntensity = .55;
  studio.dispose();
  generator.dispose();
  const main = new T.DirectionalLight(0xfff0dc, 2.6);
  main.position.set(6,10,7);
  const edge = new T.DirectionalLight(0xb5dcff, 2.0);
  edge.position.set(-5,5,-4);
  world.add(model, main, edge, new T.HemisphereLight(0xfffffa, 0x827a84, .9));
  const box = new T.Box3().setFromObject(model);
  const center = box.getCenter(new T.Vector3());
  const span = box.getSize(new T.Vector3());
  let yaw = .52, pitch = .20, active, animation;
  function paint() {
    const d = 2.11 * Math.max(span.y, Math.hypot(span.x, span.z)/camera.aspect);
    camera.position.setFromSphericalCoords(d, Math.PI/2 - pitch, yaw).add(center);
    camera.lookAt(center);
    renderer.render(world, camera);
  }
  function resize() {
    const w=surface.clientWidth, h=surface.clientHeight;
    if(!w || !h) return;
    camera.aspect=w/h;
    camera.updateProjectionMatrix();
    renderer.setSize(w,h,false);
    paint();
  }
  function move(dx,dy) {
    cancelAnimationFrame(animation);
    yaw -= dx;
    pitch = T.MathUtils.clamp(pitch+dy, -1.34,1.34);
    paint();
  }
  surface.append(renderer.domElement);
  new ResizeObserver(resize).observe(surface);
  resize();
  surface.tabIndex=0;
  surface.setAttribute('role','group');
  surface.setAttribute('aria-label','Rotate the lighthouse with the arrow keys or drag. Home resets the view.');
  hint.textContent='Drag to rotate';
  stage.classList.add('ready');
  surface.onpointerdown=e=>{
    if(active || e.button !== 0) return;
    surface.setPointerCapture(e.pointerId);
    active={id:e.pointerId,x:e.clientX,y:e.clientY};
  };
  surface.onpointermove=e=>{
    if(active?.id!==e.pointerId) return;
    move((e.clientX-active.x)*.012,(e.clientY-active.y)*.009);
    active.x=e.clientX;
    active.y=e.clientY;
  };
  surface.onlostpointercapture=()=>{active=null;};
  surface.onkeydown=e=>{
    if(e.key==='Home') {yaw=.52;pitch=.20;move(0,0);}
    else if(e.key.startsWith('Arrow')) move(({ArrowRight:1,ArrowLeft:-1}[e.key]||0)*.20,({ArrowDown:1,ArrowUp:-1}[e.key]||0)*.11);
    else return;
    e.preventDefault();
  };
  renderer.domElement.onwebglcontextlost=()=>{
    stage.classList.remove('ready');
    hint.textContent='Lighthouse';
  };
  if(!reduced.matches) {
    const start=performance.now();
    const settle=now=>{
      const t=Math.min(1,(now-start)/1050);
      yaw=.52-.32*(1-t)**3;
      paint();
      if(t<1)animation=requestAnimationFrame(settle);
    };
    animation=requestAnimationFrame(settle);
  }
}
start().catch(()=>{hint.textContent='Lighthouse';});
