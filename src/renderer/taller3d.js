// Taller 3D: cada sesión de Claude Code de la PC es un robot Vex que trabaja en una manzana con
// cuatro edificios (taller, concesionario, distribuidor de repuestos, terminal automotriz).
// Llegan caminando por la vereda, van a la estación según la herramienta que usan, toman mate
// cuando terminan, se duermen si están quietos mucho tiempo y se van caminando al cerrarse.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const root = document.getElementById('taller');
const tip = root.querySelector('.taller-tip');
const cv = root.querySelector('canvas');

// ======================================================================================
// renderer, cámara, post
// ======================================================================================
const renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.8;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false;

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;
scene.fog = new THREE.Fog(0x0a1220, 80, 190);

const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 400);
const HOME = { target: new THREE.Vector3(0, 0, 0.5), pos: new THREE.Vector3(0, 32.5, 35.5) };
camera.position.copy(HOME.pos);

const labels = new CSS2DRenderer();
labels.domElement.className = 'taller-labels';
root.appendChild(labels.domElement);

const controls = new OrbitControls(camera, labels.domElement);
controls.target.copy(HOME.target);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.enablePan = false;
controls.minDistance = 10;
controls.maxDistance = 60;
controls.minPolarAngle = 0.35;
controls.maxPolarAngle = 1.12;
controls.minAzimuthAngle = -0.6;
controls.maxAzimuthAngle = 0.6;
controls.rotateSpeed = 0.5;
controls.zoomSpeed = 0.7;

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.3, 0.4, 1.6);
composer.addPass(bloom);
composer.addPass(new OutputPass());

// ======================================================================================
// materiales y utilidades
// ======================================================================================
const M = {
  white: new THREE.MeshPhysicalMaterial({ color: 0xf1f4f9, roughness: 0.28, clearcoat: 0.8, clearcoatRoughness: 0.15 }),
  whiteDim: new THREE.MeshPhysicalMaterial({ color: 0xc9d2df, roughness: 0.35, clearcoat: 0.5 }),
  joint: new THREE.MeshStandardMaterial({ color: 0x2a3344, metalness: 0.85, roughness: 0.32 }),
  blue: new THREE.MeshPhysicalMaterial({ color: 0x2f6fd6, roughness: 0.3, clearcoat: 0.8, metalness: 0.1 }),
  visor: new THREE.MeshPhysicalMaterial({ color: 0x03060c, roughness: 0.05, metalness: 0.4, clearcoat: 1 }),
  concrete: new THREE.MeshStandardMaterial({ color: 0x6c727b, roughness: 0.92 }),
  wall: new THREE.MeshStandardMaterial({ color: 0x9aa1ab, roughness: 0.8 }),
  wallDark: new THREE.MeshStandardMaterial({ color: 0x2c3441, roughness: 0.7, metalness: 0.2 }),
  steel: new THREE.MeshStandardMaterial({ color: 0x9aa4b2, metalness: 0.9, roughness: 0.3 }),
  rackBlue: new THREE.MeshStandardMaterial({ color: 0x1f4fa3, metalness: 0.4, roughness: 0.45 }),
  rackOrange: new THREE.MeshStandardMaterial({ color: 0xe07b1f, metalness: 0.3, roughness: 0.5 }),
  yellow: new THREE.MeshStandardMaterial({ color: 0xf0b323, metalness: 0.2, roughness: 0.45 }),
  wood: new THREE.MeshStandardMaterial({ color: 0x7a5232, roughness: 0.75 }),
  rubber: new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.9 }),
  rim: new THREE.MeshStandardMaterial({ color: 0xc5ccd6, metalness: 1, roughness: 0.22 }),
  glass: new THREE.MeshPhysicalMaterial({ color: 0x0b1420, metalness: 0.6, roughness: 0.05, clearcoat: 1 }),
  cardboard: [0xb5824a, 0xa67540, 0xc4945a].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.9 })),
  grass: new THREE.MeshStandardMaterial({ color: 0x2c3b2a, roughness: 1 }),
  leaf: new THREE.MeshStandardMaterial({ color: 0x35603a, roughness: 0.9, flatShading: true }),
  bark: new THREE.MeshStandardMaterial({ color: 0x4a3626, roughness: 1 }),
};
const glow = (color, intensity = 2) =>
  new THREE.MeshStandardMaterial({ color: 0x000000, emissive: color, emissiveIntensity: intensity, roughness: 0.4 });

function mesh(geo, mat, x = 0, y = 0, z = 0, parent) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  if (parent) parent.add(m);
  return m;
}
const crates = []; // cajas de cartón: se reemplazan por el modelo PBR cuando carga
let toCrate = null;
const box = (w, h, d, mat, x, y, z, p) => {
  const m = mesh(new THREE.BoxGeometry(w, h, d), mat, x, y, z, p);
  if (M.cardboard?.includes(mat)) {
    crates.push(m);
    toCrate?.(m);
  }
  return m;
};
const rbox = (w, h, d, r, mat, x, y, z, p) => mesh(new RoundedBoxGeometry(w, h, d, 3, r), mat, x, y, z, p);
const cyl = (rt, rb, h, mat, x, y, z, p, seg = 20) => mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat, x, y, z, p);
const sph = (r, mat, x, y, z, p) => mesh(new THREE.SphereGeometry(r, 20, 14), mat, x, y, z, p);
const cap = (r, len, mat, x, y, z, p) => mesh(new THREE.CapsuleGeometry(r, len, 6, 14), mat, x, y, z, p);

function canvasTex(w, h, draw, opts = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (opts.repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(...opts.repeat);
  }
  return t;
}
const rand = (() => {
  let s = 12345;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
})();
const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const lerp = (a, b, k) => a + (b - a) * k;

// ======================================================================================
// cielo, luces, suelo, calle
// ======================================================================================
const skyUniforms = { top: { value: new THREE.Color() }, bottom: { value: new THREE.Color() } };
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(200, 32, 16),
  new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: skyUniforms,
    vertexShader: 'varying vec3 vp; void main(){ vp = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader:
      'uniform vec3 top; uniform vec3 bottom; varying vec3 vp; void main(){ float h = clamp(normalize(vp).y*1.6+0.15,0.0,1.0); gl_FragColor = vec4(mix(bottom, top, h),1.0); }',
  }),
);
scene.add(sky);

const hemi = new THREE.HemisphereLight(0xbcd4ff, 0x2a2a30, 0.6);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 120 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);

// suelo exterior
const ground = mesh(new THREE.PlaneGeometry(300, 300), M.grass, 0, -0.02, 0, scene);
ground.rotation.x = -Math.PI / 2;
ground.castShadow = false;

// calle: dos manos al medio (norte hacia -x, sur hacia +x) y contra cada vereda una franja para
// estacionar, con dársenas de carga frente a los edificios. Nada que circula pisa esa franja.
const ROAD_HALF = 4.75;
const FRONT_Z = 5.95; // frente de los edificios (termina la vereda)
const WALK_Z = 5.35;
const LANE_Z = 1.1;
const PARK_Z = 3.45;
const HEADING = { n: -1, s: 1 };
const ROW_Z = { n: -1, s: 1 };
// separadas 14 m: un camión entra y sale de su dársena sin tocar al de al lado
const DOCKS = { n: [-7, 7, 21], s: [7, -7, -21] };
const asphaltTex = canvasTex(1024, 128, (c, w, h) => {
  c.clearRect(0, 0, w, h);
  c.fillStyle = '#e8e2c8';
  for (let x = 0; x < w; x += 64) c.fillRect(x, h / 2 - 2, 36, 4);
  c.fillStyle = '#d8d8d8';
  c.fillRect(0, 6, w, 3);
  c.fillRect(0, h - 9, w, 3);
}, { repeat: [6, 1] });
const roadMat = new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.9 });
const road = mesh(new THREE.PlaneGeometry(120, ROAD_HALF * 2), roadMat, 0, 0, 0, scene);
const marks = new THREE.Mesh(new THREE.PlaneGeometry(120, ROAD_HALF * 2), new THREE.MeshStandardMaterial({ map: asphaltTex, transparent: true, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2 }));
marks.rotation.x = -Math.PI / 2;
marks.position.y = 0.005;
marks.receiveShadow = true;
scene.add(marks);
road.rotation.x = -Math.PI / 2;
road.castShadow = false;
// dársenas de carga (amarillas) y senda peatonal entre los edificios
{
  const yellow = new THREE.MeshStandardMaterial({ color: 0xd9a520, roughness: 0.8 });
  const white = new THREE.MeshStandardMaterial({ color: 0xd8d8d8, roughness: 0.8 });
  const line = (w, d, mat, x, z) => {
    const m = box(w, 0.01, d, mat, x, 0.012, z, scene);
    m.castShadow = false;
  };
  for (const row of ['n', 's']) {
    for (const x of DOCKS[row]) {
      const z = ROW_Z[row];
      line(7.6, 0.08, yellow, x, z * 2.3);
      for (const sx of [-3.8, 3.8]) line(0.08, 2.2, yellow, x + sx, z * PARK_Z);
    }
  }
  for (let z = -4; z <= 4.01; z += 0.8) line(2.2, 0.42, white, 0, z);
}
// veredas
for (const z of [-WALK_Z, WALK_Z]) {
  box(120, 0.12, 1.2, M.concrete, 0, 0.06, z, scene);
  box(120, 0.14, 0.12, M.wall, 0, 0.07, z + (z < 0 ? 0.6 : -0.6), scene);
}

// faroles
const lamps = [];
// entre edificios, para no tapar los puestos de trabajo
for (const x of [-28, -14, 0, 14, 28]) {
  for (const z of [-5.7, 5.7]) {
    const pole = cyl(0.06, 0.08, 4.2, M.wallDark, x, 2.1, z, scene);
    pole.castShadow = true;
    const arm = box(0.8, 0.06, 0.06, M.wallDark, x, 4.15, z + (z < 0 ? 0.35 : -0.35), scene);
    arm.rotation.y = Math.PI / 2;
    const head = glow(0xffd9a0, 0);
    box(0.5, 0.08, 0.22, head, x, 4.1, z + (z < 0 ? 0.7 : -0.7), scene);
    lamps.push({ head });
  }
}
const lampLights = [-14, 14].map((x) => {
  const l = new THREE.PointLight(0xffc98a, 0, 26, 1.6);
  l.position.set(x, 4, 0);
  scene.add(l);
  return l;
});

// árboles y ciudad de fondo
function tree(x, z, s = 1) {
  cyl(0.12 * s, 0.16 * s, 1.6 * s, M.bark, x, 0.8 * s, z, scene);
  const f = mesh(new THREE.IcosahedronGeometry(1.1 * s, 0), M.leaf, x, 2.2 * s, z, scene);
  f.rotation.set(rand(), rand(), rand());
}
for (let i = 0; i < 26; i++) {
  const side = i % 2 ? 1 : -1;
  tree(-36 + rand() * 72, side * (16.5 + rand() * 6), 0.8 + rand() * 0.6);
}
const windowsTex = canvasTex(256, 512, (c, w, h) => {
  c.fillStyle = '#10161f';
  c.fillRect(0, 0, w, h);
  for (let y = 8; y < h; y += 22) {
    for (let x = 8; x < w; x += 20) {
      const on = rand() < 0.38;
      c.fillStyle = on ? `rgba(255,${200 + rand() * 40},${130 + rand() * 60},${0.6 + rand() * 0.4})` : '#1a2230';
      c.fillRect(x, y, 12, 14);
    }
  }
});
const cityMat = new THREE.MeshStandardMaterial({ color: 0x1a222e, emissive: 0xffffff, emissiveMap: windowsTex, emissiveIntensity: 0.6, roughness: 0.8 });
for (let i = 0; i < 40; i++) {
  const w = 4 + rand() * 6;
  const h = 8 + rand() * 26;
  const x = -70 + i * 3.6 + rand() * 2;
  const z = -42 - rand() * 18;
  const b = box(w, h, w, cityMat, x, h / 2, z, scene);
  b.castShadow = false;
}

// ======================================================================================
// autos
// ======================================================================================
const carSlots = []; // { g, model, paint }: el auto procedural se reemplaza por el modelo .glb al cargar
function makeCar(color, { glassy = true, model = null, paint: repaint = null } = {}) {
  const g = new THREE.Group();
  if (model) carSlots.push({ g, model, color, paint: repaint });
  const paint = new THREE.MeshPhysicalMaterial({ color, metalness: 0.6, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.06 });
  const side = new THREE.Shape();
  side.moveTo(-2.2, 0.28);
  side.lineTo(-2.25, 0.62);
  side.quadraticCurveTo(-2.2, 0.82, -1.9, 0.86);
  side.lineTo(1.6, 0.9);
  side.quadraticCurveTo(2.15, 0.82, 2.2, 0.6);
  side.lineTo(2.18, 0.28);
  side.closePath();
  const bodyGeo = new THREE.ExtrudeGeometry(side, { depth: 1.7, bevelEnabled: true, bevelSize: 0.07, bevelThickness: 0.08, bevelSegments: 4, curveSegments: 10 });
  bodyGeo.translate(0, 0, -0.85);
  mesh(bodyGeo, paint, 0, 0, 0, g);
  const cabin = new THREE.Shape();
  cabin.moveTo(-1.55, 0.86);
  cabin.quadraticCurveTo(-0.9, 1.38, -0.4, 1.4);
  cabin.lineTo(0.55, 1.4);
  cabin.quadraticCurveTo(1.0, 1.36, 1.45, 0.9);
  cabin.closePath();
  const cabGeo = new THREE.ExtrudeGeometry(cabin, { depth: 1.44, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 3 });
  cabGeo.translate(0, 0, -0.72);
  mesh(cabGeo, glassy ? M.glass : paint, 0, 0, 0, g);
  // luces
  box(0.04, 0.06, 1.3, glow(0xdff1ff, 3), 2.27, 0.68, 0, g);
  box(0.04, 0.06, 1.4, glow(0xff2a3a, 2.2), -2.31, 0.7, 0, g);
  // ruedas
  for (const x of [-1.38, 1.38]) {
    for (const z of [-0.86, 0.86]) {
      const w = cyl(0.36, 0.36, 0.26, M.rubber, x, 0.36, z, g, 24);
      w.rotation.x = Math.PI / 2;
      const r = cyl(0.22, 0.22, 0.27, M.rim, x, 0.36, z, g, 12);
      r.rotation.x = Math.PI / 2;
    }
  }
  return g;
}

// ======================================================================================
// edificios
// ======================================================================================
const BW = 12; // ancho (x)
const BD = 8; // profundidad (z)
const BUILDINGS = [
  { key: 'taller', name: 'TALLER', sub: 'bugs · backend · infra', cx: -7, row: 'n' },
  { key: 'concesionario', name: 'CONCESIONARIO', sub: 'fronts · partscope · consola', cx: 7, row: 'n' },
  { key: 'distribuidor', name: 'DISTRIBUIDOR', sub: 'productos · cotizaciones · pedidos', cx: -7, row: 's' },
  { key: 'terminal', name: 'TERMINAL AUTOMOTRIZ', sub: 'fitment · catálogos · vehículos', cx: 7, row: 's' },
];
// estaciones en x local; z = distancia desde la pared del fondo
const STATIONS = {
  shelf: { x: -4.5, d: 1.6 },
  phone: { x: -2.6, d: 1.1 },
  work: { x: 0.2, d: 4.6 },
  pc: { x: 2.9, d: 1.6 },
  bench: { x: 4.8, d: 1.3 },
};
// distancia desde el fondo del puesto de trabajo, fuera de lo que se mueve en cada edificio
const WORK_D = { taller: 4.6, concesionario: 5.9, distribuidor: 5.5, terminal: 5.3 };
const AISLE_D = 7.0; // pasillo de adelante para moverse adentro sin atravesar los autos
const BENCH_SEAT_D = 0.42; // distancia del fondo al centro del asiento (banco y sillón)
const STATION_LABEL = { shelf: 'buscando repuestos', phone: 'al teléfono', work: 'trabajando', pc: 'en el scanner', bench: 'tomando mate' };

const animated = []; // funciones (t, dt) de decorado animado
const propSlots = []; // mallas provisorias que se cambian por un modelo (userData.prop)
const floorMats = [];
const wallMats = [];
const interiorLights = [];
const screens = [];

// isologo real de Vectrix (assets/vectrix-isologo.svg, en negro): se tiñe de azul y se redibujan los carteles
const isoImg = new Image();
const isoSigns = [];
let isoTinted = null;
isoImg.onload = () => {
  const c = document.createElement('canvas');
  c.width = 330;
  c.height = 264;
  const x = c.getContext('2d');
  x.drawImage(isoImg, 0, 0, c.width, c.height);
  x.globalCompositeOperation = 'source-in';
  const gr = x.createLinearGradient(0, 0, c.width, c.height);
  gr.addColorStop(0, '#7cc4ff');
  gr.addColorStop(1, '#2f6fd6');
  x.fillStyle = gr;
  x.fillRect(0, 0, c.width, c.height);
  isoTinted = c;
  for (const f of isoSigns) f();
};
isoImg.src = '../../assets/vectrix-isologo.svg';
function signTexture(name, sub) {
  const tex = canvasTex(1024, 192, (c, w, h) => drawSign(c, w, h, name, sub));
  isoSigns.push(() => {
    drawSign(tex.image.getContext('2d'), 1024, 192, name, sub);
    tex.needsUpdate = true;
  });
  return tex;
}
function drawSign(c, w, h, name, sub) {
  {
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#0d1a33');
    g.addColorStop(1, '#081022');
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    c.strokeStyle = '#2f6fd6';
    c.lineWidth = 6;
    c.strokeRect(3, 3, w - 6, h - 6);
    // isologo V (el real cuando carga; mientras, un trazo provisorio)
    if (isoTinted) c.drawImage(isoTinted, 34, 40, 125, 100);
    else {
      c.strokeStyle = '#5fb4ff';
      c.lineWidth = 16;
      c.lineJoin = 'round';
      c.beginPath();
      c.moveTo(48, 56);
      c.lineTo(92, 136);
      c.lineTo(136, 56);
      c.stroke();
    }
    c.fillStyle = '#eaf2ff';
    c.font = '800 70px Roboto, sans-serif';
    c.textBaseline = 'middle';
    c.fillText(name, 170, 82);
    c.fillStyle = '#8fb4e6';
    c.font = '500 34px "JetBrains Mono Variable", monospace';
    c.fillText(sub, 172, 148);
  }
}

function floorTexture(seed) {
  return canvasTex(512, 512, (c, w, h) => {
    c.clearRect(0, 0, w, h);
    c.strokeStyle = 'rgba(20,24,30,0.35)';
    c.lineWidth = 2;
    for (let x = 0; x <= w; x += w / 6) {
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x, h);
      c.stroke();
    }
    for (let y = 0; y <= h; y += h / 4) {
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(w, y);
      c.stroke();
    }
    // zona de trabajo demarcada
    c.strokeStyle = '#e8b923';
    c.lineWidth = 8;
    c.setLineDash([26, 16]);
    c.strokeRect(w * 0.27, h * 0.18, w * 0.42, h * 0.5);
    c.setLineDash([]);
    void seed;
  });
}

function codeTexture() {
  const t = canvasTex(256, 512, (c, w, h) => {
    c.fillStyle = '#04101f';
    c.fillRect(0, 0, w, h);
    const cols = ['#5fd4ff', '#7fe0a8', '#f2b84b', '#c9d6ea', '#8fa6c8'];
    for (let y = 10; y < h; y += 14) {
      let x = 8 + Math.floor(rand() * 3) * 14;
      while (x < w - 20 && rand() < 0.85) {
        const len = 12 + rand() * 50;
        c.fillStyle = cols[Math.floor(rand() * cols.length)];
        c.fillRect(x, y, len, 6);
        x += len + 8;
      }
    }
  }, { repeat: [1, 0.45] });
  screens.push(t);
  return t;
}

// --- salón del concesionario ---
function tileTexture() {
  return canvasTex(512, 512, (c, w, h) => {
    c.fillStyle = '#eceae6';
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) {
      const v = 225 + rand() * 25;
      c.fillStyle = `rgba(${v},${v - 2},${v - 6},0.35)`;
      c.fillRect(rand() * w, rand() * h, 6, 6);
    }
    c.strokeStyle = 'rgba(150,150,150,0.35)';
    c.lineWidth = 2;
    for (let k = 0; k <= 4; k++) {
      c.beginPath();
      c.moveTo((k * w) / 4, 0);
      c.lineTo((k * w) / 4, h);
      c.moveTo(0, (k * h) / 4);
      c.lineTo(w, (k * h) / 4);
      c.stroke();
    }
  }, { repeat: [3, 2] });
}
function panelTexture() {
  return canvasTex(512, 256, (c, w, h) => {
    c.fillStyle = '#f3f5f8';
    c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(120,130,145,0.18)';
    for (let x = 0; x < w; x += 128) c.fillRect(x, 0, 2, h);
    c.fillStyle = '#2f6fd6';
    c.fillRect(0, h - 22, w, 6);
  }, { repeat: [2, 1] });
}
function sofa(x, z, p, faceZ) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = faceZ > 0 ? 0 : Math.PI;
  p.add(g);
  const fab = new THREE.MeshStandardMaterial({ color: 0x2d3a4f, roughness: 0.85 });
  rbox(1.7, 0.3, 0.7, 0.08, fab, 0, 0.3, 0, g);
  rbox(1.7, 0.45, 0.16, 0.07, fab, 0, 0.6, -0.28, g);
  for (const sx of [-0.85, 0.85]) rbox(0.16, 0.42, 0.7, 0.06, fab, sx, 0.4, 0, g);
  for (const sx of [-0.4, 0.4]) rbox(0.76, 0.1, 0.56, 0.05, new THREE.MeshStandardMaterial({ color: 0x3a4a63, roughness: 0.8 }), sx, 0.5, 0.05, g);
  // mesita con revistas
  rbox(0.7, 0.04, 0.4, 0.02, M.white, 0, 0.36, 0.75, g);
  for (const sx of [-0.25, 0.25]) cyl(0.025, 0.025, 0.34, M.steel, sx, 0.17, 0.75, g);
  box(0.24, 0.015, 0.17, glow(0x5fb4ff, 0.4), -0.1, 0.39, 0.75, g);
  return g;
}
function plant(x, z, p) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  p.add(g);
  cyl(0.22, 0.17, 0.5, M.white, 0, 0.37, 0, g, 24);
  const leaf = new THREE.MeshStandardMaterial({ color: 0x2f7a43, roughness: 0.7 });
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const l = sph(0.17, leaf, Math.cos(a) * 0.12, 0.85 + (i % 3) * 0.13, Math.sin(a) * 0.12, g);
    l.scale.set(0.7, 1.6, 0.7);
    l.rotation.set(Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5);
  }
  return g;
}
// exhibidor de llantas (en el puesto "estante" del concesionario)
function rimDisplay(x, z, p, faceZ) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = faceZ > 0 ? 0 : Math.PI;
  p.add(g);
  rbox(1.9, 2.2, 0.25, 0.04, M.white, 0, 1.1, -0.1, g);
  box(1.8, 0.03, 0.05, glow(0x5fb4ff, 1.5), 0, 2.15, 0.04, g);
  for (const [rx, ry] of [[-0.5, 1.55], [0.5, 1.55], [-0.5, 0.65], [0.5, 0.65]]) {
    const tire = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.1, 12, 32), M.rubber);
    tire.position.set(rx, ry, 0.12);
    tire.castShadow = true;
    g.add(tire);
    const rim = cyl(0.22, 0.22, 0.08, M.steel, rx, ry, 0.12, g, 10);
    rim.rotation.x = Math.PI / 2;
  }
  return g;
}

function shelfUnit(x, z, p, rot = 0) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = rot;
  p.add(g);
  for (const sx of [-0.9, 0.9]) for (const sz of [-0.3, 0.3]) box(0.07, 2.6, 0.07, M.rackBlue, sx, 1.3, sz, g);
  for (let k = 0; k < 4; k++) {
    const y = 0.25 + k * 0.72;
    box(1.9, 0.05, 0.7, M.rackOrange, 0, y, 0, g);
    let bx = -0.8;
    while (bx < 0.75) {
      const w = 0.25 + rand() * 0.25;
      const h = 0.2 + rand() * 0.3;
      box(w, h, 0.45, M.cardboard[Math.floor(rand() * 3)], bx + w / 2, y + h / 2 + 0.03, 0, g);
      bx += w + 0.05;
    }
  }
  return g;
}

function pcDesk(x, z, p, faceZ) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = faceZ > 0 ? 0 : Math.PI;
  p.add(g);
  box(1.4, 0.06, 0.7, M.wallDark, 0, 0.78, 0, g);
  for (const sx of [-0.62, 0.62]) box(0.06, 0.78, 0.6, M.steel, sx, 0.39, 0, g);
  const scr = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: codeTexture(), emissiveIntensity: 1.1 });
  box(1.0, 0.6, 0.04, M.wallDark, 0, 1.25, -0.22, g);
  const s = box(0.92, 0.52, 0.01, scr, 0, 1.25, -0.195, g);
  s.castShadow = false;
  box(0.06, 0.18, 0.06, M.steel, 0, 0.9, -0.22, g);
  box(0.5, 0.02, 0.18, M.wallDark, 0, 0.82, 0.05, g);
  // scanner OBD
  rbox(0.22, 0.12, 0.08, 0.02, M.yellow, 0.5, 0.86, 0.05, g);
  return g;
}

function bench(x, z, p, faceZ) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = faceZ > 0 ? 0 : Math.PI;
  p.add(g);
  box(1.6, 0.07, 0.45, M.wood, 0, 0.46, 0, g);
  for (const sx of [-0.7, 0.7]) box(0.07, 0.43, 0.4, M.wallDark, sx, 0.215, 0, g);
  // termo
  cyl(0.06, 0.06, 0.32, M.steel, 0.6, 0.66, 0.05, g);
  cyl(0.04, 0.05, 0.05, M.wallDark, 0.6, 0.845, 0.05, g);
  return g;
}

function wallPhone(x, z, p, faceZ) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = faceZ > 0 ? 0 : Math.PI;
  p.add(g);
  rbox(0.28, 0.4, 0.08, 0.03, M.whiteDim, 0, 1.55, 0, g);
  box(0.18, 0.08, 0.01, glow(0x5fb4ff, 1.4), 0, 1.66, 0.045, g);
  return g;
}

function liftWithCar(p, x, z, color) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  p.add(g);
  for (const sx of [-1.9, 1.9]) {
    box(0.28, 2.6, 0.28, M.rackBlue, sx, 1.3, 0, g);
    box(0.3, 0.05, 2.2, M.steel, sx * 0.86, 1.18, 0, g);
  }
  const car = makeCar(color, { model: 'ford-focus' });
  car.userData.dyn = true;
  car.position.y = 1.22;
  g.add(car);
  // caja de herramientas roja
  const tb = rbox(0.6, 0.9, 0.45, 0.03, new THREE.MeshPhysicalMaterial({ color: 0xc8262c, roughness: 0.3, clearcoat: 0.8 }), 2.8, 0.45, 1.2, g);
  tb.userData.prop = 'metal_tool_chest';
  propSlots.push(tb);
  animated.push((t) => {
    car.position.y = 1.22 + Math.sin(t * 0.25) * 0.05;
  });
}

function showroom(p, x, z) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  p.add(g);
  const disk = cyl(2.6, 2.6, 0.1, new THREE.MeshPhysicalMaterial({ color: 0x1a2232, metalness: 0.7, roughness: 0.18, clearcoat: 1 }), 0, 0.05, 0, g, 48);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.03, 8, 64), glow(0x5fb4ff, 2.5));
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.1;
  g.add(ring);
  const car = makeCar(0xe9edf3, { model: 'ford-mustang' });
  car.userData.dyn = true;
  car.position.y = 0.1;
  g.add(car);
  const spot = new THREE.SpotLight(0xdde9ff, 22, 12, 0.5, 0.6, 1.4);
  spot.position.set(0, 5.5, 1);
  spot.target = car;
  g.add(spot);
  animated.push((t) => {
    car.rotation.y = t * 0.25;
  });
  void disk;
  // auto en exhibición secundario
  const c2 = makeCar(0x2f6fd6);
  c2.position.set(-3.6, 0, 1.4);
  c2.rotation.y = 0.5;
  c2.scale.setScalar(0.0001); // reservado; se muestra solo si entra
}

// Vex de PartScope: la cabeza-chip flotante con visor, ojos que parpadean, antena con chispa, la V en
// la frente, bornes y su mate de aceite. Ayudan a los robots grandes (una por robot trabajando + una
// por subagente) y manejan el autoelevador.
const VM = {
  head: new THREE.MeshPhysicalMaterial({ color: 0x3a4454, metalness: 0.55, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.12 }),
  visor: new THREE.MeshPhysicalMaterial({ color: 0x05080e, roughness: 0.06, metalness: 0.3, clearcoat: 1 }),
  silver: new THREE.MeshStandardMaterial({ color: 0xc9d1dc, metalness: 0.85, roughness: 0.25 }),
  eye: glow(0xe6edf7, 2.2),
  spark: glow(0xe6edf7, 3),
  drop: glow(0xf2b84b, 1.6),
  thrust: glow(0x5fd4ff, 2),
};
function makeMiniVex() {
  const g = new THREE.Group();
  const body = new THREE.Group();
  g.add(body);
  rbox(0.4, 0.35, 0.3, 0.1, VM.head, 0, 0, 0, body);
  rbox(0.32, 0.13, 0.04, 0.06, VM.visor, 0, -0.03, 0.15, body);
  const eyes = [-0.065, 0.065].map((x) => rbox(0.045, 0.07, 0.02, 0.02, VM.eye, x, -0.03, 0.172, body));
  for (const sd of [-1, 1]) box(0.012, 0.06, 0.01, VM.silver, sd * 0.017, 0.1, 0.152, body).rotation.z = sd * 0.38;
  cyl(0.008, 0.008, 0.1, VM.silver, 0, 0.22, 0, body);
  const spark = sph(0.022, VM.spark, 0, 0.28, 0, body);
  for (const sd of [-1, 1]) rbox(0.04, 0.12, 0.08, 0.018, VM.silver, sd * 0.215, -0.02, 0, body);
  box(0.06, 0.012, 0.01, VM.silver, 0, -0.125, 0.152, body);
  const hand = rbox(0.07, 0.07, 0.07, 0.03, VM.silver, 0.26, -0.12, 0.08, body);
  const mate = new THREE.Group();
  mate.position.set(-0.26, -0.14, 0.06);
  body.add(mate);
  cyl(0.045, 0.035, 0.08, VM.silver, 0, 0, 0, mate);
  sph(0.016, VM.drop, 0, -0.005, 0.045, mate);
  cyl(0.004, 0.004, 0.1, VM.silver, 0.02, 0.06, 0, mate).rotation.z = -0.4;
  const thrust = sph(0.03, VM.thrust, 0, -0.19, 0, body);
  return { g, body, eyes, spark, hand, mate, thrust, seed: Math.random() * 10, s: 0, dying: false };
}
function animMini(m, t, work, float = true) {
  m.body.position.y = float ? Math.sin(t * 2.2 + m.seed) * 0.04 : 0;
  const blink = (t + m.seed) % 4 < 0.12;
  for (const e of m.eyes) e.scale.y = blink ? 0.15 : 1;
  m.spark.scale.setScalar(0.8 + 0.4 * Math.abs(Math.sin(t * 5 + m.seed)));
  m.thrust.visible = float;
  // trabajando: la mano martilla; si no, toma mate (sube derecho, nunca se inclina)
  m.hand.position.y = -0.12 + (work ? Math.abs(Math.sin(t * 7 + m.seed)) * 0.07 : Math.sin(t * 2 + m.seed) * 0.02);
  m.hand.position.z = work ? 0.14 : 0.08;
  const sip = !work && Math.sin(t * 0.7 + m.seed) > 0.85;
  m.mate.position.y += ((sip ? -0.06 : -0.14) - m.mate.position.y) * 0.1;
  m.mate.position.x += ((sip ? -0.04 : -0.26) - m.mate.position.x) * 0.1;
  m.mate.position.z += ((sip ? 0.2 : 0.06) - m.mate.position.z) * 0.1;
}

function makeForklift() {
  const fl = new THREE.Group(); // +x = horquillas
  const Y = M.yellow;
  const D = M.wallDark;
  rbox(1.45, 0.32, 0.92, 0.06, Y, -0.08, 0.42, 0, fl); // chasis
  rbox(0.42, 0.62, 0.94, 0.14, D, -0.62, 0.72, 0, fl); // contrapeso
  rbox(0.55, 0.3, 0.82, 0.08, Y, -0.32, 0.72, 0, fl); // capó del motor
  rbox(0.3, 0.08, 0.38, 0.03, M.rubber, -0.1, 0.92, 0, fl); // asiento
  rbox(0.07, 0.34, 0.38, 0.03, M.rubber, -0.26, 1.08, 0, fl); // respaldo
  const col = cyl(0.025, 0.025, 0.5, D, 0.28, 0.82, 0, fl);
  col.rotation.z = 0.45;
  const sw = cyl(0.12, 0.12, 0.025, M.rubber, 0.18, 1.04, 0, fl, 24);
  sw.rotation.z = 0.45 + Math.PI / 2;
  // techo de protección
  for (const px of [-0.55, 0.42]) for (const pz of [-0.42, 0.42]) box(0.05, 1.45, 0.05, D, px, 1.28, pz, fl);
  for (const pz of [-0.42, -0.14, 0.14, 0.42]) box(1.02, 0.04, 0.04, D, -0.065, 2.02, pz, fl);
  box(1.02, 0.04, 0.9, new THREE.MeshStandardMaterial({ color: 0x1b2028, transparent: true, opacity: 0.25 }), -0.065, 2.02, 0, fl);
  const beacon = sph(0.05, glow(0xff8a1f, 3), -0.5, 2.09, 0, fl);
  // ruedas (motrices adelante, más grandes)
  const wheels = [];
  for (const [wx, r] of [[-0.5, 0.21], [0.4, 0.27]]) {
    for (const wz of [-0.47, 0.47]) {
      const wg = new THREE.Group();
      wg.position.set(wx, r, wz);
      fl.add(wg);
      cyl(r, r, 0.18, M.rubber, 0, 0, 0, wg, 24).rotation.x = Math.PI / 2;
      cyl(r * 0.55, r * 0.55, 0.19, M.steel, 0, 0, 0, wg, 6).rotation.x = Math.PI / 2;
      wheels.push({ wg, r });
    }
  }
  // mástil: dos rieles, travesaños y cilindro hidráulico
  for (const pz of [-0.3, 0.3]) box(0.08, 2.1, 0.1, D, 0.72, 1.12, pz, fl);
  for (const py of [0.2, 2.12]) box(0.08, 0.08, 0.7, D, 0.72, py, 0, fl);
  cyl(0.04, 0.04, 1.6, M.steel, 0.68, 0.95, 0, fl);
  // carro que sube por el mástil, con las horquillas
  const carriage = new THREE.Group();
  carriage.position.set(0.8, 0.05, 0);
  fl.add(carriage);
  box(0.05, 0.42, 0.78, D, 0, 0.24, 0, carriage);
  for (const pz of [-0.3, -0.1, 0.1, 0.3]) box(0.03, 0.5, 0.03, D, 0, 0.7, pz, carriage); // respaldo de carga
  box(0.03, 0.03, 0.78, D, 0, 0.94, 0, carriage);
  for (const pz of [-0.24, 0.24]) {
    box(0.05, 0.45, 0.1, M.steel, 0.03, 0.22, pz, carriage);
    box(1.0, 0.045, 0.1, M.steel, 0.52, 0.02, pz, carriage);
  }
  const driver = makeMiniVex();
  driver.g.scale.setScalar(0.9);
  driver.g.position.set(-0.1, 1.15, 0);
  driver.g.rotation.y = Math.PI / 2;
  fl.add(driver.g);
  return { fl, carriage, wheels, beacon, driver };
}

// depósito: el autoelevador mueve pallets de verdad entre posiciones libres
function warehouse(p, x, z, dir) {
  const g = new THREE.Group();
  g.userData.dyn = true; // pallets y autoelevador se mueven
  g.position.set(x, 0, z);
  p.add(g);
  const ROW = dir * 0.4; // fila de pallets (hacia el fondo)
  const AISLE = -dir * 1.6; // pasillo del autoelevador
  const REACH = 1.32; // del centro del autoelevador al centro de las horquillas
  const SLOTS = [-3.2, -1.6, 0, 1.6];
  const slot = SLOTS.map(() => null);
  for (let k = 1; k < 4; k++) {
    const pg = new THREE.Group();
    pg.position.set(SLOTS[k], 0, ROW);
    g.add(pg);
    box(1.2, 0.14, 1.0, M.wood, 0, 0.07, 0, pg);
    for (let i = 0; i < 4; i++) box(0.5, 0.4, 0.42, M.cardboard[(k + i) % 3], -0.28 + (i % 2) * 0.56, 0.35 + Math.floor(i / 2) * 0.41, 0, pg);
    slot[k] = pg;
  }
  // líneas de piso de cada posición
  for (const sx of SLOTS) {
    for (const sd of [-1, 1]) box(0.05, 0.005, 1.1, M.yellow, sx + sd * 0.68, 0.125, ROW, g);
  }
  const F = makeForklift();
  g.add(F.fl);
  F.fl.position.set(0, 0, AISLE);
  const lift = (h) => ({ lift: h });
  const go = (gx, gz, rev = false) => ({ go: [gx, gz], rev });
  let queue = [];
  let speed = 0;
  let cargo = null;
  const pickZ = ROW - dir * REACH;
  function plan() {
    const full = slot.map((s, i) => (s ? i : -1)).filter((i) => i >= 0);
    const empty = slot.map((s, i) => (s ? -1 : i)).filter((i) => i >= 0);
    const src = full[Math.floor(Math.random() * full.length)];
    const dst = empty[Math.floor(Math.random() * empty.length)];
    const sx = SLOTS[src];
    const dx = SLOTS[dst];
    queue = [
      lift(0.05), go(sx, AISLE), go(sx, pickZ), lift(0.32), { take: src }, { wait: 0.4 }, go(sx, AISLE, true),
      go(dx, AISLE), go(dx, pickZ), lift(0.05), { drop: dst }, { wait: 0.4 }, go(dx, AISLE, true), { wait: 2 + Math.random() * 3 },
    ];
  }
  const angTo = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
  const pos = F.fl.position;
  let waitT = 0;
  animated.push((t, dt) => {
    F.beacon.visible = Math.sin(t * 8) > 0;
    animMini(F.driver, t, speed > 0.05, false);
    if (!queue.length) plan();
    const q = queue[0];
    if (q.wait != null) {
      if ((waitT += dt) >= q.wait) {
        waitT = 0;
        queue.shift();
      }
    } else if (q.lift != null) {
      const c = F.carriage.position;
      const d = q.lift - c.y;
      c.y += Math.sign(d) * Math.min(Math.abs(d), dt * 0.35);
      if (Math.abs(d) < 0.002) queue.shift();
    } else if (q.take != null) {
      cargo = slot[q.take];
      slot[q.take] = null;
      F.carriage.attach(cargo);
      queue.shift();
    } else if (q.drop != null) {
      g.attach(cargo);
      cargo.position.set(SLOTS[q.drop], 0, ROW);
      cargo.rotation.set(0, 0, 0);
      slot[q.drop] = cargo;
      cargo = null;
      queue.shift();
    } else if (q.go) {
      const ddx = q.go[0] - pos.x;
      const ddz = q.go[1] - pos.z;
      const dist = Math.hypot(ddx, ddz);
      if (dist < 0.01) {
        speed = 0;
        queue.shift();
        return;
      }
      let want = Math.atan2(-ddz, ddx) + (q.rev ? Math.PI : 0);
      const turn = angTo(F.fl.rotation.y, want);
      if (Math.abs(turn) > 0.01) {
        // gira en el lugar (dirección trasera)
        speed = 0;
        F.fl.rotation.y += Math.sign(turn) * Math.min(Math.abs(turn), dt * 1.3);
        return;
      }
      F.fl.rotation.y = want;
      const vmax = (q.rev ? 0.7 : 1.1) * (cargo ? 0.8 : 1);
      speed = Math.min(speed + dt * 0.9, vmax, Math.sqrt(2 * 0.9 * dist) + 0.04);
      const stepD = Math.min(dist, speed * dt);
      pos.x += (ddx / dist) * stepD;
      pos.z += (ddz / dist) * stepD;
      for (const w of F.wheels) w.wg.rotation.z -= ((q.rev ? -1 : 1) * stepD) / w.r;
    }
  });
}

function assemblyLine(p, x, z) {
  const g = new THREE.Group();
  g.userData.dyn = true;
  g.position.set(x, 0, z);
  p.add(g);
  box(9, 0.5, 1.8, M.wallDark, 0, 0.25, 0, g);
  const beltTex = canvasTex(256, 32, (c, w, h) => {
    c.fillStyle = '#15181d';
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#2a2f37';
    for (let i = 0; i < w; i += 16) c.fillRect(i, 0, 6, h);
  }, { repeat: [8, 1] });
  const belt = box(9, 0.02, 1.6, new THREE.MeshStandardMaterial({ map: beltTex, roughness: 0.7 }), 0, 0.51, 0, g);
  void belt;
  // carrocerías: entran por la cabina de la izquierda, paran a soldar en el medio y salen por la
  // cabina de pintura de la derecha. El salto del final al principio pasa con las dos tapadas.
  const bodies = [];
  for (let k = 0; k < 2; k++) {
    // Focus real recién salido de chapa, uno plata y otro blanco (el del elevador es el azul)
    const c = makeCar(0x9aa6b6, { model: 'ford-focus', paint: { mats: ['Focus_RS_Paint'], hex: k ? '#e6e9ed' : '#9aa3ad' } });
    c.userData.dyn = true; // se funde por dentro (bakeLocal): se mueve entero
    c.scale.setScalar(0.5);
    c.rotation.y = Math.PI; // de trompa hacia donde avanza la cinta
    c.position.y = 0.52;
    g.add(c);
    bodies.push(c);
  }
  const BOOTH = 3.2; // centro de cada cabina
  const curtains = [];
  const curtainMat = new THREE.MeshStandardMaterial({ color: 0x5d6b7c, transparent: true, opacity: 0.82, roughness: 0.4 });
  for (const sd of [-1, 1]) {
    const bg = new THREE.Group();
    bg.position.set(sd * BOOTH, 0.5, 0);
    g.add(bg);
    for (const pz of [-1.02, 1.02]) box(2.6, 1.6, 0.08, M.wallDark, 0, 0.8, pz, bg);
    box(2.7, 0.1, 2.16, M.wallDark, 0, 1.65, 0, bg);
    box(0.08, 1.6, 2.0, M.wallDark, sd * 1.3, 0.8, 0, bg);
    box(2.5, 0.04, 0.08, sd < 0 ? glow(0x5fd4ff, 2) : glow(0xff8a1f, 2), 0, 1.4, 1.07, bg); // luz de la cabina
    const lamp = sph(0.07, glow(sd < 0 ? 0x5fd4ff : 0xff8a1f, 3), sd * 0.9, 1.75, 0.6, bg);
    // cortina de tiras en la boca de la cabina
    for (let i = 0; i < 9; i++) {
      const st = new THREE.Group();
      st.position.set(-sd * 1.3, 1.55, -0.88 + i * 0.22);
      bg.add(st);
      box(0.015, 1.5, 0.2, curtainMat, 0, -0.75, 0, st);
      curtains.push({ st, sd, lamp });
    }
  }
  // brazos robóticos
  const arms = [-1.2, 1.2].map((ax, i) => {
    const base = new THREE.Group();
    base.position.set(ax, 0, i ? 1.6 : -1.6);
    g.add(base);
    cyl(0.32, 0.38, 0.35, M.wallDark, 0, 0.17, 0, base);
    const yaw = new THREE.Group();
    yaw.position.y = 0.35;
    base.add(yaw);
    cyl(0.2, 0.25, 0.3, M.yellow, 0, 0.15, 0, yaw);
    const sh = new THREE.Group();
    sh.position.y = 0.35;
    yaw.add(sh);
    sph(0.17, M.wallDark, 0, 0, 0, sh);
    box(0.2, 1.2, 0.2, M.yellow, 0, 0.6, 0, sh);
    const el = new THREE.Group();
    el.position.y = 1.2;
    sh.add(el);
    sph(0.14, M.wallDark, 0, 0, 0, el);
    box(0.15, 0.95, 0.15, M.yellow, 0, 0.47, 0, el);
    const tool = cyl(0.05, 0.02, 0.22, M.steel, 0, 1.03, 0, el);
    const tipGlow = sph(0.05, glow(0x9fdcff, 4), 0, 1.15, 0, el);
    return { yaw, sh, el, tool, tipGlow, ax, side: i ? -1 : 1 };
  });
  const ARM1 = 1.2; // hombro → codo
  const ARM2 = 1.15; // codo → punta
  const WELD_Z = 1.12; // del eje del brazo al costado del auto
  const tmp = new THREE.Vector3();
  animated.push((t, dt) => {
    const CYCLE = 6;
    const step = Math.floor(t / CYCLE);
    const fr = t / CYCLE - step;
    const u = THREE.MathUtils.smoothstep(fr, 0.6, 1); // avanza al final de cada ciclo
    const moving = fr > 0.6;
    bodies.forEach((c, k) => {
      const ph = (step + u + k) % 2;
      c.position.x = -BOOTH + BOOTH * ph;
      c.visible = Math.abs(c.position.x) < BOOTH - 0.05; // adentro de la cabina no se ve
    });
    beltTex.offset.x = -((step + u) * BOOTH) / (9 / 8);
    // las tiras se abren al paso del auto
    for (const cu of curtains) {
      const push = moving ? Math.sin(((fr - 0.6) / 0.4) * Math.PI) : 0;
      cu.st.rotation.z = cu.sd * push * 0.5 + Math.sin(t * 2 + cu.st.position.z * 5) * 0.02;
      cu.lamp.visible = !moving || Math.sin(t * 10) > 0;
    }
    const welding = fr > 0.08 && fr < 0.52;
    arms.forEach((a, i) => {
      // la punta recorre el costado del auto: el giro y los dos codos salen de dónde tiene que apoyar
      let yaw = 0;
      let sh = 0.1;
      let el = 1.2;
      if (welding) {
        const dx = a.ax * 0.45 + Math.sin(t * 1.1 + i * 2) * 0.4 - a.ax;
        const reach = Math.hypot(dx, WELD_Z);
        const h = 0.2 + Math.sin(t * 1.7 + i) * 0.08;
        const d = Math.hypot(reach, h);
        yaw = Math.atan2(dx * a.side, WELD_Z);
        sh = Math.atan2(reach, h) - Math.acos((ARM1 * ARM1 + d * d - ARM2 * ARM2) / (2 * ARM1 * d));
        el = Math.PI - Math.acos((ARM1 * ARM1 + ARM2 * ARM2 - d * d) / (2 * ARM1 * ARM2));
      }
      a.yaw.rotation.y += (yaw - a.yaw.rotation.y) * 0.12;
      a.sh.rotation.x += (a.side * sh - a.sh.rotation.x) * 0.12;
      a.el.rotation.x += (a.side * el - a.el.rotation.x) * 0.12;
      const weld = welding && fr > 0.16 && Math.sin(t * 3 + i * 1.7) > -0.2;
      a.tipGlow.visible = weld;
      if (weld && Math.random() < 0.7) {
        a.tipGlow.getWorldPosition(tmp);
        emitSparks(tmp, 2);
      }
    });
    void dt;
  });
}

// cartel: solo la cara de adelante lleva el texto
function signPanel(b, g, x, y, z, w, h) {
  const st = signTexture(b.name, b.sub);
  box(w + 0.1, h + 0.1, 0.1, M.wallDark, x, y, z, g);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: st, emissive: 0xffffff, emissiveMap: st, emissiveIntensity: 0.35 }));
  face.position.set(x, y, z + 0.06);
  g.add(face);
}
const buildingByKey = {};
for (const b of BUILDINGS) {
  const north = b.row === 'n';
  const front = north ? -FRONT_Z : FRONT_Z; // borde hacia la calle
  const back = north ? -FRONT_Z - BD : FRONT_Z + BD;
  const dir = north ? -1 : 1; // hacia el fondo
  const cz = (front + back) / 2;
  const g = new THREE.Group();
  scene.add(g);
  b.front = front;
  b.back = back;
  b.dir = dir;
  buildingByKey[b.key] = b;

  const fancy = b.key === 'concesionario'; // salón de ventas: claro, limpio y brillante
  // piso
  const floorMat = fancy
    ? new THREE.MeshPhysicalMaterial({ map: tileTexture(), color: 0xffffff, roughness: 0.14, clearcoat: 0.7, clearcoatRoughness: 0.08 })
    : new THREE.MeshStandardMaterial({ color: 0x6a7079, roughness: 0.7, metalness: 0.05 });
  if (!fancy) floorMats.push(floorMat);
  const floor = box(BW, 0.12, BD, floorMat, b.cx, 0.06, cz, g);
  // demarcación pintada encima del hormigón
  const lines = new THREE.Mesh(new THREE.PlaneGeometry(BW, BD), new THREE.MeshStandardMaterial({ map: floorTexture(b.key), transparent: true, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 }));
  lines.rotation.x = -Math.PI / 2;
  lines.position.set(b.cx, 0.122, cz);
  lines.receiveShadow = true;
  if (!north) lines.rotation.z = Math.PI;
  if (!fancy) g.add(lines);
  floor.castShadow = false;
  if (!north) floor.rotation.y = Math.PI;
  // paredes: la del norte alta, la del sur baja (corte para ver adentro desde la cámara)
  const wallH = north ? 4.2 : 0.9;
  const ribs = canvasTex(512, 256, (c, w, h) => {
    c.fillStyle = '#aeb5bf';
    c.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 24) {
      c.fillStyle = 'rgba(0,0,0,0.08)';
      c.fillRect(x, 0, 4, h);
      c.fillStyle = 'rgba(255,255,255,0.25)';
      c.fillRect(x + 4, 0, 2, h);
    }
    c.fillStyle = '#2f6fd6';
    c.fillRect(0, h - 26, w, 10);
  }, { repeat: [2, 1] });
  const wallMat = fancy
    ? new THREE.MeshPhysicalMaterial({ map: panelTexture(), roughness: 0.3, clearcoat: 0.4 })
    : new THREE.MeshStandardMaterial({ map: ribs, roughness: 0.75 });
  if (!fancy) wallMats.push(wallMat);
  const trim = fancy ? M.white : M.wallDark;
  box(BW, wallH, 0.2, wallMat, b.cx, wallH / 2, back, g);
  for (const sx of [-BW / 2, BW / 2]) {
    const sideH = north ? wallH : 0.9;
    box(0.2, sideH, BD, wallMat, b.cx + sx, sideH / 2, cz, g);
  }
  if (north) {
    // columnas del frente, viga y cartel
    for (const sx of [-BW / 2, BW / 2]) box(0.3, 4.4, 0.3, trim, b.cx + sx, 2.2, front, g);
    box(BW + 0.3, 0.3, 0.3, trim, b.cx, 4.3, front, g);
    signPanel(b, g, b.cx, 5.0, back + 0.12, 7, 1.3);
    // cabriadas del techo (sin techo, se ve desde arriba)
    for (let k = -2; k <= 2; k++) box(0.12, 0.25, BD, fancy ? M.white : M.steel, b.cx + k * 2.4, 4.3, cz, g);
  } else {
    signPanel(b, g, b.cx, 0.5, back + 0.2, 5.4, 1.0);
    // portón del frente (laterales)
    for (const sx of [-BW / 2, BW / 2]) box(0.3, 0.9, 0.3, M.wallDark, b.cx + sx, 0.45, front, g);
  }
  // luminarias de techo
  if (fancy) {
    // spots redondos empotrados en las cabriadas
    for (let k = -2; k <= 2; k++) {
      for (const dz of [-2.4, 0, 2.4]) {
        const sp = cyl(0.16, 0.16, 0.04, glow(0xfff6e8, 2.2), b.cx + k * 2.4, 4.16, cz + dz, g, 20);
        sp.castShadow = false;
      }
    }
  } else {
    for (const sx of [-3.5, 3.5]) {
      const lp = box(2.2, 0.06, 0.3, glow(0xeaf2ff, 1.8), b.cx + sx, north ? 3.9 : 3.2, cz, g);
      lp.castShadow = false;
      if (!north) lp.visible = false;
    }
  }
  const il = new THREE.PointLight(fancy ? 0xfff4e4 : 0xe6efff, 30, 16, 1.4);
  il.userData.k = fancy ? 1.7 : 1;
  il.position.set(b.cx, north ? 3.7 : 3.4, cz);
  g.add(il);
  interiorLights.push(il);

  // estaciones fijas
  const zAt = (d) => back - dir * d;
  const faceIn = -dir; // hacia la calle
  if (fancy) rimDisplay(b.cx + STATIONS.shelf.x, zAt(0.45), g, faceIn);
  else shelfUnit(b.cx + STATIONS.shelf.x, zAt(0.5), g, 0);
  wallPhone(b.cx + STATIONS.phone.x, zAt(0.12), g, faceIn);
  pcDesk(b.cx + STATIONS.pc.x, zAt(0.5), g, faceIn);
  if (fancy) {
    sofa(b.cx + STATIONS.bench.x, zAt(0.45), g, faceIn);
    for (const [px, d] of [[-BW / 2 + 0.6, BD - 0.6], [BW / 2 - 0.6, BD - 0.6], [-BW / 2 + 0.6, 0.6], [BW / 2 - 0.6, 0.6]]) plant(b.cx + px, zAt(d), g);
    // logo grande en la pared del fondo
    const logo = new THREE.Mesh(new THREE.PlaneGeometry(3.3, 0.62), new THREE.MeshBasicMaterial({ map: signTexture('VECTRIX', 'concesionario oficial'), transparent: true }));
    logo.position.set(b.cx - 0.6, 3.25, back - dir * 0.12);
    logo.rotation.y = north ? 0 : Math.PI;
    g.add(logo);
  } else bench(b.cx + STATIONS.bench.x, zAt(0.4), g, faceIn);
  const wz = zAt(2.6);
  if (b.key === 'taller') liftWithCar(g, b.cx + STATIONS.work.x, wz, 0x2f6fd6);
  else if (b.key === 'concesionario') showroom(g, b.cx + STATIONS.work.x, wz);
  else if (b.key === 'distribuidor') warehouse(g, b.cx + STATIONS.work.x, wz, dir);
  else assemblyLine(g, b.cx + STATIONS.work.x, wz);
}

// autos estacionados contra la vereda, pasando las dársenas
[[-19.2, -3.6, 0xb8242b, 0], [19.2, 3.6, 0xe9edf3, Math.PI], [-25, -3.6, 0x24364f, 0], [25, 3.6, 0x6d7785, Math.PI]].forEach(([x, z, c, r], i) => {
  const car = makeCar(c, { model: ['chevrolet-astra', 'renault-duster', 'ford-focus', 'chevrolet-astra'][i] });
  car.position.set(x, 0, z);
  car.rotation.y = r;
  scene.add(car);
});

// ======================================================================================
// chispas
// ======================================================================================
const MAX_SPARKS = 600;
const sparkGeo = new THREE.BufferGeometry();
const sparkPos = new Float32Array(MAX_SPARKS * 3);
const sparkVel = new Float32Array(MAX_SPARKS * 3);
const sparkLife = new Float32Array(MAX_SPARKS);
sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
const sparkPts = new THREE.Points(
  sparkGeo,
  new THREE.PointsMaterial({ color: 0xffc070, size: 0.06, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
);
sparkPts.frustumCulled = false;
scene.add(sparkPts);
let sparkHead = 0;
function emitSparks(p, n) {
  for (let i = 0; i < n; i++) {
    const k = sparkHead++ % MAX_SPARKS;
    sparkPos.set([p.x, p.y, p.z], k * 3);
    sparkVel.set([(Math.random() - 0.5) * 2.4, Math.random() * 2, (Math.random() - 0.5) * 2.4], k * 3);
    sparkLife[k] = 0.3 + Math.random() * 0.4;
  }
}
function updateSparks(dt) {
  for (let k = 0; k < MAX_SPARKS; k++) {
    if (sparkLife[k] <= 0) {
      sparkPos[k * 3 + 1] = -10;
      continue;
    }
    sparkLife[k] -= dt;
    sparkVel[k * 3 + 1] -= 9 * dt;
    sparkPos[k * 3] += sparkVel[k * 3] * dt;
    sparkPos[k * 3 + 1] = Math.max(0.12, sparkPos[k * 3 + 1] + sparkVel[k * 3 + 1] * dt);
    sparkPos[k * 3 + 2] += sparkVel[k * 3 + 2] * dt;
  }
  sparkGeo.attributes.position.needsUpdate = true;
}

// ======================================================================================
// robot Vex
// ======================================================================================
function makeVex(hue) {
  const r = new THREE.Group();
  const accent = new THREE.MeshPhysicalMaterial({ color: new THREE.Color().setHSL(0.6 + ((hue % 20) - 10) / 360, 0.75, 0.38), roughness: 0.35, clearcoat: 0.4 });
  const coreMat = glow(0x5fd4ff, 3);
  const eyeMat = glow(0x7fe0ff, 4);
  const ledMat = glow(0x5fd4ff, 3);

  const hips = new THREE.Group();
  hips.position.y = 0.92;
  r.add(hips);
  rbox(0.34, 0.14, 0.22, 0.05, M.joint, 0, 0, 0, hips);

  const torso = new THREE.Group();
  torso.position.y = 0.06;
  hips.add(torso);
  cyl(0.1, 0.12, 0.14, M.joint, 0, 0.08, 0, torso);
  rbox(0.46, 0.42, 0.28, 0.09, M.white, 0, 0.34, 0, torso);
  rbox(0.4, 0.1, 0.3, 0.04, accent, 0, 0.2, 0, torso); // cintura azul
  for (const sx of [-0.235, 0.235]) rbox(0.03, 0.3, 0.2, 0.012, accent, sx, 0.36, 0, torso);
  const core = cyl(0.055, 0.055, 0.02, coreMat, 0.06, 0.4, 0.145, torso);
  core.rotation.x = Math.PI / 2;
  rbox(0.3, 0.3, 0.1, 0.04, M.whiteDim, 0, 0.36, -0.17, torso); // mochila
  box(0.2, 0.02, 0.01, glow(0x5fd4ff, 1.5), 0, 0.44, -0.222, torso);

  const neck = cyl(0.05, 0.06, 0.08, M.joint, 0, 0.58, 0, torso);
  void neck;
  const head = new THREE.Group();
  head.position.y = 0.62;
  torso.add(head);
  rbox(0.32, 0.27, 0.29, 0.1, M.white, 0, 0.13, 0, head);
  const visor = rbox(0.26, 0.13, 0.05, 0.05, M.visor, 0, 0.13, 0.13, head);
  void visor;
  // la V de Vectrix como mirada
  const vL = box(0.012, 0.075, 0.01, eyeMat, -0.019, 0.135, 0.158, head);
  const vR = box(0.012, 0.075, 0.01, eyeMat, 0.019, 0.135, 0.158, head);
  vL.rotation.z = 0.5;
  vR.rotation.z = -0.5;
  for (const sx of [-0.165, 0.165]) {
    const ear = cyl(0.055, 0.055, 0.04, accent, sx, 0.13, 0, head);
    ear.rotation.z = Math.PI / 2;
  }
  cyl(0.008, 0.008, 0.14, M.joint, -0.08, 0.33, -0.04, head);
  const led = sph(0.022, ledMat, -0.08, 0.41, -0.04, head);
  void led;

  const mkArm = (side) => {
    const sh = new THREE.Group();
    sh.position.set(side * 0.29, 0.48, 0);
    torso.add(sh);
    sph(0.075, accent, 0, 0, 0, sh);
    cap(0.05, 0.16, M.white, 0, -0.14, 0, sh);
    const el = new THREE.Group();
    el.position.y = -0.28;
    sh.add(el);
    sph(0.05, M.joint, 0, 0, 0, el);
    cap(0.045, 0.15, M.white, 0, -0.13, 0, el);
    const hand = new THREE.Group();
    hand.position.y = -0.27;
    el.add(hand);
    rbox(0.08, 0.1, 0.07, 0.025, M.joint, 0, -0.03, 0, hand);
    return { sh, el, hand };
  };
  const mkLeg = (side) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.1, -0.04, 0);
    hips.add(hip);
    sph(0.07, M.joint, 0, 0, 0, hip);
    cap(0.065, 0.26, M.white, 0, -0.2, 0, hip);
    const knee = new THREE.Group();
    knee.position.y = -0.41;
    hip.add(knee);
    sph(0.06, accent, 0, 0, 0, knee);
    cap(0.055, 0.26, M.whiteDim, 0, -0.2, 0, knee);
    const ankle = new THREE.Group();
    ankle.position.y = -0.41;
    knee.add(ankle);
    rbox(0.13, 0.08, 0.24, 0.035, M.joint, 0, -0.04, 0.04, ankle);
    return { hip, knee, ankle };
  };
  const armL = mkArm(1);
  const armR = mkArm(-1);
  const legL = mkLeg(1);
  const legR = mkLeg(-1);

  // utilería en la mano derecha
  const wrench = new THREE.Group();
  box(0.025, 0.025, 0.28, M.steel, 0, 0, 0.12, wrench);
  const wh = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.012, 6, 12, Math.PI * 1.5), M.steel);
  wh.position.z = 0.27;
  wh.rotation.x = Math.PI / 2;
  wrench.add(wh);
  wrench.position.y = -0.05;
  armR.hand.add(wrench);
  const mate = new THREE.Group();
  sph(0.06, new THREE.MeshStandardMaterial({ color: 0x6b4a22, roughness: 0.6 }), 0, 0, 0, mate);
  cyl(0.045, 0.05, 0.04, M.steel, 0, 0.05, 0, mate);
  const bomb = cyl(0.006, 0.006, 0.14, M.steel, 0.02, 0.12, 0, mate);
  bomb.rotation.z = -0.3;
  mate.position.set(0, -0.08, 0.04);
  armR.hand.add(mate);
  const phone = rbox(0.05, 0.12, 0.015, 0.01, M.joint, 0, -0.06, 0.04, armR.hand);
  const crate = box(0.42, 0.34, 0.36, M.cardboard[0], 0, 0.28, 0.42, torso);
  box(0.43, 0.05, 0.37, new THREE.MeshStandardMaterial({ color: 0xd9c9a0, roughness: 0.8 }), 0, 0.1, 0, crate); // cinta
  crate.visible = false;

  r.traverse((o) => {
    if (o.isMesh) o.castShadow = true;
  });
  return { root: r, hips, torso, head, armL, armR, legL, legR, coreMat, eyeMat, ledMat, wrench, mate, phone, crate };
}

// pose objetivo: ángulos en radianes. x>0 en caderas/hombros = hacia atrás.
const POSE_KEYS = ['hipsY', 'torsoX', 'headX', 'headY', 'shLx', 'shLz', 'elL', 'shRx', 'shRz', 'elR', 'hipL', 'hipR', 'knL', 'knR', 'anL', 'anR'];
const STAND = { hipsY: 0.92, torsoX: 0, headX: 0, headY: 0, shLx: 0.05, shLz: 0.08, elL: -0.15, shRx: 0.05, shRz: -0.08, elR: -0.15, hipL: 0, hipR: 0, knL: 0.04, knR: 0.04, anL: -0.04, anR: -0.04 };

function poseFor(v, st, t, a) {
  const p = { ...STAND };
  const ph = v.walkT;
  const breathe = Math.sin(t * 1.6 + v.seed) * 0.015;
  p.torsoX = breathe;
  if (st === 'walk') {
    const s = Math.sin(ph);
    p.hipL = -s * 0.5;
    p.hipR = s * 0.5;
    p.knL = Math.max(0, Math.sin(ph + 1.4)) * 0.85 + 0.05;
    p.knR = Math.max(0, Math.sin(ph + Math.PI + 1.4)) * 0.85 + 0.05;
    p.anL = -p.hipL * 0.3 - p.knL * 0.4;
    p.anR = -p.hipR * 0.3 - p.knR * 0.4;
    p.shLx = s * 0.45;
    p.shRx = -s * 0.45;
    p.elL = -0.35;
    p.elR = -0.35;
    p.hipsY = 0.92 + Math.abs(Math.cos(ph)) * 0.035 - 0.02;
    p.torsoX = 0.06;
  } else if (st === 'work') {
    const busy = a.status === 'busy';
    const k = busy ? Math.sin(t * 9 + v.seed) : 0;
    p.torsoX = 0.28;
    p.hipL = -0.15;
    p.hipR = 0.1;
    p.knL = 0.3;
    p.knR = 0.15;
    p.shRx = -1.35 + k * 0.12;
    p.elR = -0.55 + k * 0.35;
    p.shLx = -1.0;
    p.elL = -0.7;
    p.shLz = 0.2;
    p.headX = 0.25;
  } else if (st === 'shelf') {
    const up = Math.sin(t * 1.4 + v.seed) > 0;
    p.shRx = up ? -2.7 : -1.3;
    p.elR = up ? -0.2 : -0.6;
    p.shLx = -0.6;
    p.elL = -1.2;
    p.headX = up ? -0.35 : -0.05;
    p.headY = Math.sin(t * 0.7 + v.seed) * 0.4;
  } else if (st === 'pc') {
    const k = Math.sin(t * 14 + v.seed) * 0.06;
    p.shLx = -0.75 + k;
    p.shRx = -0.75 - k;
    p.elL = -1.0;
    p.elR = -1.0;
    p.shLz = -0.15;
    p.shRz = 0.15;
    p.headX = 0.12;
  }
  if (v.carrying) {
    p.shLx = -1.2;
    p.shRx = -1.2;
    p.elL = -0.7;
    p.elR = -0.7;
    p.shLz = -0.12;
    p.shRz = 0.12;
    p.torsoX = -0.05;
  }
  if (st === 'phone') {
    p.shRx = -0.5;
    p.shRz = 0.35;
    p.elR = -2.5;
    p.shLx = 0.1;
    p.elL = -1.4;
    p.shLz = -0.3;
    p.headY = Math.sin(t * 0.9 + v.seed) * 0.2;
    p.headX = -0.05;
  } else if (st === 'bench' && !v.seated) {
    // sin lugar en el banco: mate de parado
    const sip = Math.sin(t * 0.7 + v.seed) > 0.5;
    p.shLx = -0.5;
    p.elL = -0.9;
    p.shRx = sip ? -0.9 : -0.6;
    p.shRz = sip ? 0.25 : 0;
    p.elR = sip ? -2.2 : -1.0;
    p.headX = sip ? -0.15 : 0.05;
    p.headY = sip ? 0 : Math.sin(t * 0.3 + v.seed) * 0.5;
  } else if (st === 'bench' || st === 'sleep') {
    p.hipsY = 0.58;
    p.hipL = -1.5;
    p.hipR = -1.5;
    p.knL = 1.5;
    p.knR = 1.5;
    p.anL = 0;
    p.anR = 0;
    p.shLx = -0.5;
    p.elL = -0.9;
    p.shLz = 0.1;
    if (st === 'sleep') {
      p.headX = 0.55;
      p.torsoX = 0.2 + breathe * 2;
      p.shRx = -0.4;
      p.elR = -0.8;
    } else {
      const sip = Math.sin(t * 0.7 + v.seed) > 0.5;
      p.shRx = sip ? -0.9 : -0.6;
      p.shRz = sip ? 0.25 : 0;
      p.elR = sip ? -2.2 : -1.0;
      p.headX = sip ? -0.15 : 0.05;
      p.headY = sip ? 0 : Math.sin(t * 0.3 + v.seed) * 0.5;
    }
  }
  return p;
}

function applyPose(v, dt) {
  const k = 1 - Math.exp(-dt * (v.moving ? 18 : 7));
  const c = v.pose;
  for (const key of POSE_KEYS) c[key] = lerp(c[key], v.target[key], k);
  const r = v.rig;
  r.hips.position.y = c.hipsY;
  r.torso.rotation.x = c.torsoX;
  r.head.rotation.x = c.headX;
  r.head.rotation.y = c.headY;
  r.armL.sh.rotation.set(c.shLx, 0, c.shLz);
  r.armR.sh.rotation.set(c.shRx, 0, c.shRz);
  r.armL.el.rotation.x = c.elL;
  r.armR.el.rotation.x = c.elR;
  r.legL.hip.rotation.x = c.hipL;
  r.legR.hip.rotation.x = c.hipR;
  r.legL.knee.rotation.x = c.knL;
  r.legR.knee.rotation.x = c.knR;
  r.legL.ankle.rotation.x = c.anL;
  r.legR.ankle.rotation.x = c.anR;
}


// ======================================================================================
// lógica de agentes
// ======================================================================================
const agents = new Map();
const SIDEWALK = { n: -WALK_Z, s: WALK_Z };
const SPAWN_X = -26;
const EXIT_X = 36;

// edificio según el tema de la tarea (título de la conversación) y, si no alcanza, la carpeta.
// Sin pistas: reparto estable por id para que no caigan todos en el mismo lugar.
const BUILDING_RULES = [
  ['taller', /\b(error|bug|fix|falla|arregl|crash|rompe|deploy|infra|docker|migraci|base de datos|db\b|backend|api\b|log|monitor)/],
  ['terminal', /(fitment|cat[aá]log|epc\b|\bvin\b|veh[ií]cul|l[aá]mina|oem\b|modelo|versi[oó]n de auto|motor)/],
  ['distribuidor', /(repuest|producto|stock|precio|cotiz|pedido|orden|venta|meli|mercado ?libre|env[ií]o|\boca\b|factur|proveedor|rpa|bidflow|importa)/],
  ['concesionario', /(front|partscope|garage|pantalla|dise[ñn]o|\bui\b|ux\b|usuario|login|consola|terminal|landing|web|vista|branding|intro)/],
];
function buildingFor(a) {
  const title = (a.title || '').toLowerCase();
  const cwd = (a.cwd || '').toLowerCase();
  for (const text of [title, cwd]) {
    if (!text) continue;
    for (const [key, re] of BUILDING_RULES) if (re.test(text)) return key;
  }
  if (/fitment-engine/.test(cwd)) return 'terminal';
  if (/backend-automation|rpa-core|bidflow|orion/.test(cwd)) return 'distribuidor';
  if (/frontend|partscope|garage|mcp|vectrix-console|storefront/.test(cwd)) return 'concesionario';
  return BUILDINGS[hash(a.id || cwd) % BUILDINGS.length].key;
}
function stationFor(a, now) {
  const act = a.activity;
  if (act && now - act.at < 120000 && act.tool) {
    const t = act.tool;
    if (t === 'Stop' || t === 'Compact') return 'bench';
    if (/^(Read|Grep|Glob|LS)$/.test(t)) return 'shelf';
    if (/^(Edit|Write|MultiEdit|NotebookEdit|Agent|Task)$/.test(t)) return 'work';
    if (/^(Bash|Prompt|Start)$/.test(t)) return 'pc';
    if (/^Web/.test(t)) return 'phone';
  }
  return a.status === 'busy' ? 'work' : 'bench';
}

function makeLabel(v) {
  const el = document.createElement('div');
  el.className = 'vx-tag';
  // .vx-tag-in se desplaza aparte (declutter) porque CSS2DRenderer pisa el transform de .vx-tag
  el.innerHTML = '<div class="vx-tag-in"><div class="vx-bubble" hidden></div><div class="vx-name"><i></i><span></span></div></div>';
  el.addEventListener('click', () => openTerminal(v));
  const obj = new CSS2DObject(el);
  obj.position.set(0, 2.05, 0);
  v.root.add(obj);
  return { el, inner: el.querySelector('.vx-tag-in'), off: 0, name: el.querySelector('.vx-name span'), dot: el.querySelector('.vx-name i'), bubble: el.querySelector('.vx-bubble') };
}

// instant: al abrir la vista, los que ya estaban aparecen en su puesto; los nuevos llegan caminando
function update(list, instant = false) {
  const now = Date.now();
  const ids = new Set(list.map((a) => a.id));
  const fresh = [];
  for (const a of list) {
    let v = agents.get(a.id);
    if (!v) {
      const seed = hash(a.id);
      const rig = makeVex(seed);
      v = {
        id: a.id,
        seed: (seed % 1000) / 100,
        rig,
        root: rig.root,
        pose: { ...STAND },
        target: { ...STAND },
        walkT: 0,
        heading: Math.PI / 2,
        route: [],
        lastAct: 0,
        bubbleUntil: 0,
        drones: [],
      };
      const b = buildingByKey[buildingFor(a)];
      v.root.position.set(SPAWN_X - Math.random() * 4, 0.06, SIDEWALK[b.row]);
      v.root.userData.dyn = true; // si entra antes de bakeStatic, no se funde con el piso
      scene.add(v.root);
      v.label = makeLabel(v);
      agents.set(a.id, v);
      fresh.push(v);
    }
    v.leaving = false;
    v.data = a;
    if (a.activity && a.activity.at !== v.lastAct) {
      v.lastAct = a.activity.at;
      v.bubbleUntil = now + 6000;
    }
  }
  for (const [id, v] of agents) if (!ids.has(id) && !v.leaving) v.leaving = true;
  assign();
  if (instant) {
    for (const v of fresh) {
      v.root.position.set(v.tx, 0.06, v.tz);
      v.route = [];
      v.heading = v.faceAt > 0 ? 0 : Math.PI;
    }
  }
}

// ruta: si cambia de edificio sale a la vereda, camina por la vereda (cruza la calle si hace falta) y entra
function routeTo(v, b, tx, tz) {
  const p = v.root.position;
  const route = [];
  const cur = v.building ? buildingByKey[v.building] : null;
  const inside = cur && Math.abs(p.z) > FRONT_Z;
  if (inside && cur === b) {
    const aisle = b.back - b.dir * AISLE_D;
    v.route = [[p.x, aisle], [tx, aisle], [tx, tz]];
    return;
  }
  if (inside && cur !== b) route.push([p.x, SIDEWALK[cur.row]]);
  const onWalk = !inside || cur !== b;
  if (onWalk) {
    const fromRow = cur && inside ? cur.row : Math.abs(p.z - SIDEWALK.n) < Math.abs(p.z - SIDEWALK.s) ? 'n' : 's';
    if (b && fromRow !== b.row) {
      const x = route.length ? route[route.length - 1][0] : p.x;
      // se cruza sólo por la senda peatonal
      route.push([x, SIDEWALK[fromRow]], [0, SIDEWALK[fromRow]], [0, SIDEWALK[b.row]]);
    }
    if (b) route.push([tx, SIDEWALK[b.row]]);
  }
  route.push([tx, tz]);
  v.route = route;
}

function assign() {
  const now = Date.now();
  const slots = new Map();
  for (const v of agents.values()) {
    if (v.leaving) {
      if (!v.exiting) {
        v.exiting = true;
        const cur = v.building ? buildingByKey[v.building] : null;
        const p = v.root.position;
        v.route = cur ? [[p.x, SIDEWALK[cur.row]], [EXIT_X, SIDEWALK[cur.row]]] : [[EXIT_X, p.z]];
      }
      continue;
    }
    v.exiting = false;
    const b = buildingByKey[buildingFor(v.data)];
    const sh = ships.get(v.id);
    if (sh && sh.state !== 'leave') {
      if (v.station !== 'load') {
        v.station = 'load';
        v.building = b.key;
        v.loadLeg = 'pickup';
        v.carrying = false;
        routeTo(v, b, b.cx + STATIONS.shelf.x + 0.6, b.back - b.dir * 1.7);
      }
      continue;
    }
    if (v.station === 'load') {
      v.station = null; // terminó la carga: vuelve a su puesto
      v.carrying = false;
    }
    const st = stationFor(v.data, now);
    const key = b.key + st;
    const k = slots.get(key) || 0;
    slots.set(key, k + 1);
    const S = STATIONS[st];
    const spread = st === 'work' ? 1.1 : 0.95;
    let tx = b.cx + S.x + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * spread;
    let tz = b.back - b.dir * (st === 'work' ? WORK_D[b.key] : S.d + Math.floor(k / 3) * 0.6);
    // banco: dos lugares sentados sobre el asiento; los demás toman mate parados al lado
    v.seated = st === 'bench' && k < 2;
    if (st === 'bench') {
      if (v.seated) {
        tx = b.cx + S.x + (k ? 0.42 : -0.42);
        tz = b.back - b.dir * BENCH_SEAT_D;
      } else {
        tx = b.cx + S.x - 1.25 - (k - 2) * 0.8;
        tz = b.back - b.dir * S.d;
      }
    }
    if (v.station !== st || v.building !== b.key || v.tx !== tx || v.tz !== tz) {
      routeTo(v, b, tx, tz);
      v.station = st;
      v.building = b.key;
      v.tx = tx;
      v.tz = tz;
    }
    // frente: hacia la estación (fondo) salvo en la estación de trabajo, que mira al auto
    v.faceAt = st === 'work' ? b.dir * 1 : st === 'bench' ? -b.dir : b.dir;
  }
}

const tmpV = new THREE.Vector3();
function tickAgent(v, t, dt, now) {
  const p = v.root.position;
  const a = v.data;
  v.moving = false;
  v.waitCross = false;
  if (v.route.length) {
    const [rx, rz] = v.route[0];
    const dx = rx - p.x;
    const dz = rz - p.z;
    const d = Math.hypot(dx, dz);
    const sp = (Math.abs(p.z) < FRONT_Z + 0.1 ? 2.6 : 1.4) * dt;
    if (Math.abs(p.z) >= ROAD_HALF && rz * p.z < 0 && truckNear(p.x)) {
      v.waitCross = true; // espera en la vereda a que pase el camión
    } else if (d <= sp) {
      p.x = rx;
      p.z = rz;
      v.route.shift();
    } else {
      p.x += (dx / d) * sp;
      p.z += (dz / d) * sp;
      v.moving = true;
      v.walkT += dt * 7.2;
      const want = Math.atan2(dx, dz);
      let diff = want - v.heading;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      v.heading += diff * Math.min(1, dt * 10);
    }
  }
  if (v.exiting && !v.route.length) return false;
  if (v.station === 'load' && !v.route.length && !v.exiting) {
    const sh = ships.get(v.id);
    if (sh) {
      if (v.loadLeg === 'pickup') {
        v.carrying = true;
        v.loadLeg = 'drop';
        loadLeg(v, sh);
      } else if (sh.state === 'park') {
        sh.boxes++;
        v.carrying = false;
        v.loadLeg = 'pickup';
        loadLeg(v, sh);
      } else {
        v.faceAt = buildingByKey[v.building].dir; // espera el camión mirando a la calle
      }
    }
  }
  if (!v.moving && !v.exiting) {
    const want = v.faceAt > 0 ? 0 : Math.PI;
    let diff = want - v.heading;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    v.heading += diff * Math.min(1, dt * 5);
  }
  v.root.rotation.y = v.heading;

  const idleFor = now - (a.updatedAt || now);
  const sleeping = !v.moving && v.station === 'bench' && v.seated && a.status !== 'busy' && idleFor > 10 * 60000;
  const st = v.waitCross ? 'load' : v.moving || v.exiting ? 'walk' : sleeping ? 'sleep' : v.station;
  v.target = poseFor(v, st, t, a);
  applyPose(v, dt);
  v.rig.wrench.visible = st === 'work';
  v.rig.mate.visible = st === 'bench';
  v.rig.phone.visible = st === 'phone';
  v.rig.crate.visible = !!v.carrying;

  // luces de estado
  const waiting = !!a.activity?.waiting;
  const busy = a.status === 'busy';
  const col = sleeping ? 0x1b2a40 : waiting ? 0xf2b84b : busy ? 0x5fd4ff : 0x6f9bd8;
  v.rig.coreMat.emissive.setHex(col);
  v.rig.coreMat.emissiveIntensity = busy && !sleeping ? 2.5 + Math.sin(t * 6 + v.seed) * 1.5 : 1.6;
  v.rig.eyeMat.emissive.setHex(waiting ? 0xf2b84b : 0x7fe0ff);
  v.rig.eyeMat.emissiveIntensity = sleeping ? 0.15 : 4;
  v.rig.ledMat.emissiveIntensity = Math.sin(t * 3 + v.seed) > 0.2 && !sleeping ? 3 : 0.2;
  if (st === 'work' && busy && Math.random() < 0.5) {
    v.rig.wrench.children[1].getWorldPosition(tmpV);
    emitSparks(tmpV, 2);
  }

  // Vex ayudantes: una mientras el robot trabaja + una por subagente. Entran y salen achicándose.
  const want = v.leaving ? 0 : Math.min(4, Math.max(busy ? 1 : 0, a.activity?.helpers || 0));
  const live = v.drones.filter((m) => !m.dying);
  while (live.length < want) {
    const m = makeMiniVex();
    m.g.position.set(p.x, 2.6, p.z);
    m.g.scale.setScalar(0.001);
    m.g.userData.dyn = true;
    scene.add(m.g);
    v.drones.push(m);
    live.push(m);
  }
  while (live.length > want) live.pop().dying = true;
  const yaw = v.root.rotation.y;
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  live.forEach((m, i) => {
    const side = i % 2 ? 1 : -1;
    const rank = Math.floor(i / 2);
    const lx = side * (0.6 + rank * 0.4) + Math.sin(t * 0.6 + m.seed) * 0.06;
    const lz = 0.3 + rank * 0.15;
    tmpV.set(p.x + lx * cy + lz * sy, 1.55 + rank * 0.25, p.z - lx * sy + lz * cy);
    m.g.position.lerp(tmpV, Math.min(1, dt * 3));
    m.g.rotation.y += (yaw - side * 0.35 - m.g.rotation.y) * Math.min(1, dt * 4);
  });
  for (const m of [...v.drones]) {
    m.s += ((m.dying ? 0 : 1) - m.s) * Math.min(1, dt * 5);
    m.g.scale.setScalar(Math.max(0.001, m.s));
    if (m.dying && m.s < 0.03) {
      scene.remove(m.g);
      v.drones.splice(v.drones.indexOf(m), 1);
    } else animMini(m, t, busy && !v.moving);
  }

  // etiqueta
  const L = v.label;
  const label = a.title || a.name || 'claude';
  if (L.name.textContent !== label) L.name.textContent = label;
  L.dot.className = waiting ? 'wait' : busy ? 'busy' : '';
  L.el.classList.toggle('hover', hover === v);
  L.el.style.opacity = v.exiting ? '0.5' : '1';
  let text = '';
  let cls = '';
  if (v.station === 'load' && ships.get(v.id)) {
    text = `cargando pedidos · ${(SHIP_KIND[ships.get(v.id).kind] || SHIP_KIND.push).label}`;
  } else if (waiting) {
    text = '? permiso';
    cls = 'warn';
  } else if (sleeping) {
    text = 'Zzz';
    cls = 'soft';
  } else if (!v.moving && (now < v.bubbleUntil || (busy && now - (a.activity?.at || 0) < 30000)) && a.activity?.tool && !/^(Stop|Start)$/.test(a.activity.tool)) {
    text = (a.activity.tool + (a.activity.detail ? ` · ${a.activity.detail}` : '')).slice(0, 38);
  }
  L.bubble.hidden = !text;
  if (text && L.bubble.textContent !== text) L.bubble.textContent = text;
  L.bubble.className = `vx-bubble ${cls}`;
  L.el.parentElement && (L.el.style.zIndex = String(Math.round(1000 + p.z * 10)));
  return true;
}

function removeAgent(v) {
  scene.remove(v.root);
  v.label.el.remove();
  v.root.traverse((o) => o.element?.remove?.());
  for (const d of v.drones) scene.remove(d.g);
  agents.delete(v.id);
}

// ======================================================================================
// despacho: cuando una sesión sube a testing/prod llega un camión, el agente carga los pedidos
// y el camión se va cuando la sesión termina (hook Stop)
// ======================================================================================
const SHIP_KIND = {
  prod: { label: 'PROD', color: 0xe0483e, css: '#e0483e' },
  test: { label: 'TESTING', color: 0xf0b323, css: '#f0b323' },
  push: { label: 'PUSH', color: 0x2f6fd6, css: '#2f6fd6' },
};
const ships = new Map(); // sessionId → despacho
const CURB = { n: -5.15, s: 5.15 };
const BOX = 0.5;
const MAX_BOXES = 7 * 3 * 2;
const cargoMat = M.cardboard;

function makeTruck(kind) {
  const K = SHIP_KIND[kind] || SHIP_KIND.push;
  const g = new THREE.Group();
  const side = canvasTex(1024, 192, (c, w, h) => {
    c.fillStyle = '#f2f5fa';
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#2f6fd6';
    c.fillRect(0, h - 26, w, 12);
    c.strokeStyle = '#2f6fd6';
    c.lineWidth = 18;
    c.lineJoin = 'round';
    c.beginPath();
    c.moveTo(40, 40);
    c.lineTo(90, 130);
    c.lineTo(140, 40);
    c.stroke();
    c.fillStyle = '#0d1a33';
    c.font = '800 86px Roboto, sans-serif';
    c.textBaseline = 'middle';
    c.fillText('VECTRIX', 170, 84);
    c.fillStyle = K.css;
    c.beginPath();
    c.roundRect(w - 300, 40, 260, 90, 14);
    c.fill();
    c.fillStyle = '#ffffff';
    c.font = '800 56px Roboto, sans-serif';
    c.textAlign = 'center';
    c.fillText(K.label, w - 170, 86);
  });
  const sideMat = new THREE.MeshStandardMaterial({ map: side, roughness: 0.45 });
  // chasis, cabina y caja abierta (se ven los pedidos)
  box(6.6, 0.3, 1.7, M.wallDark, 0, 0.55, 0, g);
  rbox(1.7, 1.8, 2.1, 0.18, M.blue, 2.55, 1.45, 0, g);
  box(0.05, 0.75, 1.8, M.glass, 3.41, 1.85, 0, g);
  for (const z of [-1.06, 1.06]) box(1.0, 0.6, 0.03, M.glass, 2.75, 1.9, z, g);
  box(0.04, 0.12, 1.5, glow(0xeaf4ff, 4), 3.42, 0.85, 0, g);
  box(0.6, 0.08, 1.8, glow(K.color, 3), 2.45, 2.4, 0, g); // baliza con el color del entorno
  box(4.5, 0.08, 2.1, M.steel, -0.65, 0.76, 0, g);
  for (const z of [-1.04, 1.04]) {
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(4.5, 0.84), sideMat);
    panel.position.set(-0.65, 1.22, z + (z > 0 ? 0.02 : -0.02));
    if (z < 0) panel.rotation.y = Math.PI;
    g.add(panel);
    box(4.5, 0.84, 0.04, M.whiteDim, -0.65, 1.22, z, g);
  }
  box(0.04, 0.84, 2.1, M.whiteDim, -2.9, 1.22, 0, g);
  const wheels = [];
  for (const x of [-2.4, -1.4, 2.5]) {
    for (const z of [-0.9, 0.9]) {
      const w = cyl(0.42, 0.42, 0.3, M.rubber, x, 0.42, z, g, 20);
      w.rotation.x = Math.PI / 2;
      wheels.push(w);
    }
  }
  const cargo = new THREE.Group();
  cargo.position.set(-0.65, 0.8, 0);
  g.add(cargo);
  return { g, cargo, wheels };
}

function setBoxes(sh, n) {
  n = Math.min(MAX_BOXES, n);
  while (sh.cargo.children.length < n) {
    const i = sh.cargo.children.length;
    const layer = Math.floor(i / 21);
    const k = i % 21;
    const bx = box(BOX * 0.95, BOX * 0.85, BOX * 0.95, cargoMat[i % 3], -1.8 + (k % 7) * 0.6, 0.22 + layer * 0.44, -0.6 + Math.floor(k / 7) * 0.6, sh.cargo);
    bx.scale.setScalar(0.01);
    bx.userData.pop = 0;
  }
}

// dársena libre más cercana al edificio. Sigue ocupada hasta que el camión que sale termina la maniobra.
function takeDock(sh) {
  const taken = [...ships.values()].filter((o) => o !== sh && o.row === sh.row && o.dock !== null && o.u < o.dock + 12).map((o) => o.dock);
  const free = DOCKS[sh.row].filter((x) => !taken.includes(x * sh.dir)).sort((p, q) => Math.abs(p - sh.b.cx) - Math.abs(q - sh.b.cx));
  if (!free.length) return;
  sh.dock = free[0] * sh.dir;
  // el que ya esperaba con una caja va a la dársena que tocó
  const v = agents.get(sh.id);
  if (v && v.station === 'load' && v.loadLeg === 'drop') loadLeg(v, sh);
}
const smooth = (k) => {
  k = Math.min(1, Math.max(0, k));
  return k * k * (3 - 2 * k);
};
// recorrido: por el carril, entra a la dársena antes de llegar y vuelve al carril al salir
const AXLE_F = 2.5;
const AXLE_R = 1.9;
const TURN = 6;
function pathZ(sh, u) {
  if (sh.dock === null) return LANE_Z;
  const inn = smooth((u - (sh.dock - AXLE_R - TURN)) / TURN);
  const out = smooth((u - (sh.dock + AXLE_F)) / TURN);
  return LANE_Z + (PARK_Z - LANE_Z) * inn * (1 - out);
}
// los dos ejes van sobre el recorrido: el camión dobla sin barrer la vereda con la cola
function placeTruck(sh) {
  const side = ROW_Z[sh.row];
  const zf = pathZ(sh, sh.u + AXLE_F) * side;
  const zr = pathZ(sh, sh.u - AXLE_R) * side;
  sh.g.position.set(sh.u * sh.dir, 0, zr + ((zf - zr) * AXLE_R) / (AXLE_F + AXLE_R));
  sh.g.rotation.y = Math.atan2(zr - zf, (AXLE_F + AXLE_R) * sh.dir);
}
const TRUCK_HALF = 3.45;
// velocidad máxima para no tocar al camión de adelante ni a un robot que está cruzando
function clearSpeed(sh) {
  let gap = Infinity;
  for (const o of ships.values()) {
    if (o !== sh && o.row === sh.row && o.state !== 'park' && !(o.state === 'leave' && !o.out) && o.u > sh.u) gap = Math.min(gap, o.u - sh.u - TRUCK_HALF * 2 - 1);
  }
  for (const v of agents.values()) {
    const p = v.root.position;
    const du = p.x * sh.dir - sh.u;
    if (Math.abs(p.z) < ROAD_HALF && du > TRUCK_HALF) gap = Math.min(gap, du - TRUCK_HALF - 1.6);
  }
  return Math.max(0, gap * 1.5);
}
// ¿viene alguien por el carril? El que sale de la dársena cede el paso
function laneBusy(sh) {
  for (const o of ships.values()) {
    if (o === sh || o.row !== sh.row || o.state === 'park' || (o.state === 'leave' && !o.out)) continue;
    if (o.state === 'arrive' && (o.dock === null || o.dock < sh.u)) continue;
    if (o.u > sh.u - 18 && o.u < sh.u + 10) return true;
  }
  return false;
}
// ¿hay un camión encima de la senda o por llegar?
function truckNear(x) {
  for (const o of ships.values()) {
    if (o.state === 'park' || (o.state === 'leave' && !o.out)) continue;
    const du = x * o.dir - o.u;
    if (du > -TRUCK_HALF - 0.6 && du < TRUCK_HALF + 1.2 + o.v * 0.8) return true;
  }
  return false;
}

function shipFor(id, kind, detail) {
  const a = agents.get(id)?.data || null;
  const bKey = a ? buildingFor(a) : BUILDINGS[hash(id) % BUILDINGS.length].key;
  const b = buildingByKey[bKey];
  let sh = ships.get(id);
  if (sh && sh.state !== 'leave') {
    // un despacho más fuerte (prod) reemplaza la etiqueta
    if (kind === 'prod' && sh.kind !== 'prod') sh.kind = 'prod';
    sh.detail = detail || sh.detail;
    sh.done = false;
    return sh;
  }
  // el anterior de esta sesión todavía se está yendo: sigue su salida con otra clave
  if (sh) {
    ships.delete(id);
    ships.set(`${id}#${performance.now()}`, sh);
  }
  const t = makeTruck(kind);
  const u = Math.min(-48, ...[...ships.values()].filter((o) => o.row === b.row).map((o) => o.u - 9));
  // u: avance sobre su mano (x * sentido). dock: dársena, también en u; null = todas ocupadas, espera lejos
  sh = { id, kind, detail, b, row: b.row, dir: HEADING[b.row], ...t, u, v: 0, dock: null, state: 'arrive', boxes: 0, since: performance.now(), done: false, auto: 0 };
  takeDock(sh);
  placeTruck(sh);
  t.g.userData.dyn = true;
  scene.add(t.g);
  // etiqueta sobre el camión
  const el = document.createElement('div');
  el.className = `vx-truck vx-truck-${kind}`;
  el.textContent = `${(SHIP_KIND[kind] || SHIP_KIND.push).label}${detail ? ' · ' + detail.slice(0, 40) : ''}`;
  const lab = new CSS2DObject(el);
  lab.position.set(0, 3.0, 0);
  t.g.add(lab);
  sh.labelEl = el;
  ships.set(id, sh);
  assign();
  return sh;
}

function updateShips(t, dt) {
  for (const [id, sh] of ships) {
    let want = 0;
    if (sh.state === 'arrive') {
      if (sh.dock === null) takeDock(sh);
      if (sh.dock !== null) want = Math.min(12, Math.max(0.8, (sh.dock - sh.u) * 1.1), clearSpeed(sh));
      if (sh.dock !== null && sh.dock - sh.u < 0.02) {
        want = 0;
        sh.state = 'park';
        sh.parkedAt = performance.now();
        assign();
      }
    } else if (sh.state === 'park') {
      const loader = agents.get(id);
      // sin agente a la vista (sesión fuera de la manzana) los pedidos suben solos
      if (!loader || loader.leaving) {
        sh.auto += dt;
        if (sh.auto > 0.9) {
          sh.auto = 0;
          sh.boxes++;
        }
      }
      const enough = sh.boxes >= 3 || performance.now() - sh.parkedAt > 8000;
      if ((sh.done && enough) || performance.now() - sh.since > 20 * 60000) {
        sh.state = 'leave';
        sh.out = false;
        assign();
      }
    } else {
      if (!sh.out && !laneBusy(sh)) sh.out = true;
      if (sh.out) want = Math.min(16, clearSpeed(sh));
      if (sh.u > 70) {
        scene.remove(sh.g);
        sh.labelEl.remove();
        ships.delete(id);
      }
    }
    // acelera de a poco; para frenar ya viene suavizado por la distancia
    sh.v = Math.min(want, sh.v + dt * 5);
    sh.u += sh.v * dt;
    if (sh.state === 'arrive' && sh.dock !== null) sh.u = Math.min(sh.dock, sh.u);
    placeTruck(sh);
    for (const w of sh.wheels) w.rotation.y -= (sh.v * dt) / 0.42;
    setBoxes(sh, sh.boxes);
    for (const c of sh.cargo.children) {
      if (c.userData.pop < 1) {
        c.userData.pop = Math.min(1, c.userData.pop + dt * 5);
        c.scale.setScalar(0.4 + 0.6 * c.userData.pop);
      }
    }
  }
}

// ruta del agente que carga: estantería ↔ cordón de la vereda junto al camión
function loadLeg(v, sh) {
  const b = buildingByKey[v.building];
  const pickX = b.cx + STATIONS.shelf.x + 0.6;
  const pickZ = b.back - b.dir * 1.7;
  const walk = SIDEWALK[b.row];
  const p = v.root.position;
  const inside = Math.abs(p.z) > FRONT_Z;
  if (v.loadLeg === 'pickup') {
    v.route = inside ? [[pickX, pickZ]] : [[p.x, walk], [pickX, walk], [pickX, pickZ]];
    return;
  }
  // la dársena, no dónde está ahora el camión: puede estar llegando
  const dockX = sh.dock === null ? b.cx : sh.dock * sh.dir;
  const dropX = dockX - 0.6 * sh.dir + ((v.seed * 7) % 1.4) - 0.7;
  v.route = [[inside ? pickX : p.x, walk], [dropX, walk], [dropX, CURB[b.row]]];
}

// ======================================================================================
// día / noche
// ======================================================================================
const C = (h) => new THREE.Color(h);
const SKY = {
  day: [C(0x5a9ae0), C(0xc9dcef)],
  dusk: [C(0x24305a), C(0xe89a6a)],
  night: [C(0x03060f), C(0x0e1a30)],
};
let hourOverride = null;
function lighting() {
  const d = new Date();
  const h = hourOverride ?? d.getHours() + d.getMinutes() / 60;
  const elev = Math.sin(((h - 6) / 24) * Math.PI * 2); // 1 al mediodía, -1 a medianoche
  const day = THREE.MathUtils.smoothstep(elev, -0.15, 0.35);
  const dusk = Math.max(0, 1 - Math.abs(elev) / 0.3) * (1 - day * 0.4);
  const top = SKY.night[0].clone().lerp(SKY.day[0], day).lerp(SKY.dusk[0], dusk * 0.5);
  const bot = SKY.night[1].clone().lerp(SKY.day[1], day).lerp(SKY.dusk[1], dusk * 0.7);
  skyUniforms.top.value.copy(top);
  skyUniforms.bottom.value.copy(bot);
  scene.fog.color.copy(bot).multiplyScalar(0.8);
  const az = ((h - 6) / 12) * Math.PI;
  const sunDir = new THREE.Vector3(-Math.cos(az) * 30, Math.max(8, elev * 40 + 12), 18);
  sun.position.copy(sunDir);
  sun.color.set(day > 0.5 ? 0xfff4e6 : 0xa8c0ff);
  sun.intensity = lerp(0.25, 1.7, day);
  hemi.intensity = lerp(0.12, 0.45, day);
  scene.environmentIntensity = lerp(0.12, 0.35, day);
  const night = 1 - day;
  lampLights.forEach((l) => (l.intensity = night * 35));
  lamps.forEach((l) => (l.head.emissiveIntensity = night * 4 + 0.2));
  interiorLights.forEach((l) => (l.intensity = (4 + night * 16) * (l.userData.k || 1)));
  cityMat.emissiveIntensity = 0.15 + night * 0.9;
  renderer.toneMappingExposure = lerp(0.95, 0.8, day);
}

// ======================================================================================
// assets reales (assets/agentes): autos .glb (CC BY 4.0), props y texturas PBR de Poly Haven (CC0),
// HDRI para reflejos. Mientras cargan se ve la versión procedural.
// ======================================================================================
const ASSET = '../../assets/agentes/';
// materiales de carrocería de cada modelo (del garage de PartScope) y el color de fábrica elegido
const PAINT = {
  'renault-duster': { mats: ['Matte__FFCC0000__env_4_spec'], hex: '#a01d22' }, // Rojo Fuego
};
const gltfLoader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder); // los autos vienen comprimidos
const texLoader = new THREE.TextureLoader();
const loadGLTF = (url) => new Promise((res, rej) => gltfLoader.load(url, res, undefined, rej));
const modelCache = new Map();
const model = (url) => {
  if (!modelCache.has(url)) modelCache.set(url, loadGLTF(url).then((g) => g.scene));
  return modelCache.get(url);
};

// copia del modelo con el lado largo en X, apoyada en el piso y centrada
function normalized(src, length, { alongX = true } = {}) {
  const inner = src.clone(true);
  const wrap = new THREE.Group();
  wrap.add(inner);
  let b3 = new THREE.Box3().setFromObject(inner);
  let size = b3.getSize(new THREE.Vector3());
  if (alongX && size.z > size.x) inner.rotation.y = Math.PI / 2;
  inner.updateMatrixWorld(true);
  b3 = new THREE.Box3().setFromObject(inner);
  size = b3.getSize(new THREE.Vector3());
  const c = b3.getCenter(new THREE.Vector3());
  const k = length / Math.max(size.x, size.z);
  inner.scale.multiplyScalar(k);
  inner.position.set(-c.x * k, -b3.min.y * k, -c.z * k);
  inner.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  return wrap;
}

function pbr(name, { repeat = [1, 1], normal = true } = {}) {
  const t = (suffix, srgb) => {
    const x = texLoader.load(`${ASSET}tex/${name}_${suffix}.jpg`);
    x.wrapS = x.wrapT = THREE.RepeatWrapping;
    x.repeat.set(...repeat);
    x.anisotropy = 8;
    if (srgb) x.colorSpace = THREE.SRGBColorSpace;
    return x;
  };
  return { map: t('diff', true), normalMap: normal ? t('nor', false) : null, roughnessMap: name.includes('corrugated') ? null : t('arm', false) };
}

function loadAssets() {
  // HDRI de estudio para reflejos de pintura y metal
  new HDRLoader().load(`${ASSET}env/studio_small_09_1k.hdr`, (hdr) => {
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = pmrem.fromEquirectangular(hdr).texture;
    hdr.dispose();
    lighting();
  });
  // pisos, calle y paredes con texturas reales
  const conc = pbr('concrete_floor_02', { repeat: [3, 2] });
  for (const m of floorMats) Object.assign(m, conc, { color: new THREE.Color(0xe2e5ea), roughness: 1, needsUpdate: true });
  const asph = pbr('asphalt_02', { repeat: [30, 2.3], normal: false });
  Object.assign(roadMat, asph, { color: new THREE.Color(0x8a8e94), roughness: 1, needsUpdate: true });
  const iron = pbr('corrugated_iron_02', { repeat: [4, 1.4] });
  for (const m of wallMats) Object.assign(m, iron, { color: new THREE.Color(0xc4cad2), roughness: 0.55, metalness: 0.35, needsUpdate: true });

  const pending = [];
  // autos
  for (const slot of carSlots) {
    const pr = model(`${ASSET}cars/${slot.model}.glb`)
      .then((src) => {
        const car = normalized(src, 4.4);
        const paint = slot.paint || PAINT[slot.model];
        if (paint) {
          // la carrocería trae una textura blanca de base: se saca y se pinta como el garage de PartScope
          car.traverse((o) => {
            if (o.isMesh && paint.dark?.includes(o.material?.name)) {
              // gomas: la textura viene casi blanca
              o.material = o.material.clone();
              o.material.color.set(0x1c1d20);
              o.material.roughness = 0.85;
              return;
            }
            if (!o.isMesh || !paint.mats.includes(o.material?.name)) return;
            const m = o.material.clone();
            m.map = null;
            m.color.set(paint.hex);
            m.metalness = 0.45;
            m.roughness = 0.22;
            m.needsUpdate = true;
            o.material = m;
          });
        }
        for (const c of slot.g.children) c.visible = false;
        slot.g.add(car);
      })
      .catch((e) => console.warn('[agentes] auto', slot.model, e?.message || e));
    pending.push(pr);
  }
  // cajas de cartón: misma malla PBR escalada a cada caja
  const crateP = model(`${ASSET}props/cardboard_box_01/cardboard_box_01.gltf`)
    .then(async (src) => {
      let srcMesh = null;
      src.traverse((o) => o.isMesh && !srcMesh && (srcMesh = o));
      if (!srcMesh) return;
      const g0 = srcMesh.geometry.clone();
      // el modelo trae ~6000 triángulos por caja y hay cientos: se simplifica a ~2% (los bordes de UV quedan fijos)
      try {
        await MeshoptSimplifier.ready;
        const pos = g0.attributes.position;
        const flat = new Float32Array(pos.count * 3);
        for (let i = 0; i < pos.count; i++) {
          flat[i * 3] = pos.getX(i);
          flat[i * 3 + 1] = pos.getY(i);
          flat[i * 3 + 2] = pos.getZ(i);
        }
        const idx = new Uint32Array(g0.index.array);
        const target = Math.max(36, Math.floor((idx.length * 0.02) / 3) * 3);
        const [ni] = MeshoptSimplifier.simplify(idx, flat, 3, target, 0.02, ['LockBorder']);
        g0.setIndex(new THREE.BufferAttribute(ni, 1));
      } catch (e) {
        console.warn('[agentes] no se pudo simplificar la caja', e?.message || e);
      }
      g0.computeBoundingBox();
      const bb = g0.boundingBox;
      const sz = bb.getSize(new THREE.Vector3());
      const c = bb.getCenter(new THREE.Vector3());
      g0.translate(-c.x, -c.y, -c.z);
      g0.scale(1 / sz.x, 1 / sz.y, 1 / sz.z);
      const cache = new Map();
      toCrate = (m) => {
        const p = m.geometry.parameters;
        if (!p?.width) return;
        const key = `${p.width.toFixed(2)}|${p.height.toFixed(2)}|${p.depth.toFixed(2)}`;
        if (!cache.has(key)) cache.set(key, g0.clone().scale(p.width, p.height, p.depth));
        m.geometry = cache.get(key);
        m.material = srcMesh.material;
      };
      for (const m of crates) toCrate(m);
    })
    .catch(() => {});
  pending.push(crateP);
  // props sueltos
  const place = (name, len, at, parent = scene, rotY = 0) =>
    model(`${ASSET}props/${name}/${name}.gltf`)
      .then((src) => {
        const o = normalized(src, len, { alongX: false });
        o.position.copy(at);
        o.rotation.y = rotY;
        parent.add(o);
        return o;
      })
      .catch(() => {});
  for (const slot of propSlots) {
    slot.updateMatrixWorld(true);
    const at = new THREE.Vector3();
    slot.getWorldPosition(at);
    at.y = 0.12;
    pending.push(place(slot.userData.prop, 0.75, at).then((o) => o && (slot.visible = false)));
  }
  for (const b of BUILDINGS) {
    if (b.key === 'concesionario') continue;
    const z = b.front + b.dir * 0.7;
    pending.push(place('barrel_03', 0.6, new THREE.Vector3(b.cx + BW / 2 - 0.6, 0.12, z)));
    pending.push(place('barrel_03', 0.6, new THREE.Vector3(b.cx + BW / 2 - 1.25, 0.12, z)));
  }
  Promise.allSettled(pending).then(() => {
    // los mapas de las texturas ya están: recién ahora se funde lo estático
    try {
      bakeStatic();
    } catch (e) {
      console.warn('[agentes] no se pudo fundir la escena', e?.message || e);
    }
  });
}

// Fusión de lo estático: miles de piezas sueltas (cajas, postes, estantes, autos estacionados) eran
// un draw call cada una (y otro para la sombra). Se funden por material en una malla por grupo.
// Queda afuera lo que se mueve (userData.dyn, incluidos robots, mini Vex y camiones, que pueden entrar
// antes de que termine la carga) y lo oculto.
function floatGeometry(src) {
  const g = new THREE.BufferGeometry();
  for (const name of Object.keys(src.attributes)) {
    const a = src.getAttribute(name);
    const arr = new Float32Array(a.count * a.itemSize);
    for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) arr[i * a.itemSize + c] = a.getComponent(i, c);
    g.setAttribute(name, new THREE.BufferAttribute(arr, a.itemSize));
  }
  if (src.index) g.setIndex(new THREE.BufferAttribute(new Uint32Array(src.index.array), 1));
  return g;
}
// lo mismo dentro de un grupo que se mueve entero (autos del elevador y la plataforma)
function bakeLocal(root) {
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert();
  const buckets = new Map();
  root.traverse((o) => {
    if (!o.isMesh || Array.isArray(o.material) || o.morphTargetInfluences) return;
    for (let p = o; p && p !== root; p = p.parent) if (!p.visible) return;
    const geo = o.geometry;
    const key = [o.material.uuid, o.castShadow, o.receiveShadow, geo.index ? 'i' : 'n', Object.keys(geo.attributes).sort().join(',')].join('|');
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(o);
  });
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    const merged = mergeGeometries(list.map((o) => floatGeometry(o.geometry).applyMatrix4(inv.clone().multiply(o.matrixWorld))), false);
    if (!merged) continue;
    const m = new THREE.Mesh(merged, list[0].material);
    m.castShadow = list[0].castShadow;
    m.receiveShadow = list[0].receiveShadow;
    root.add(m);
    for (const o of list) o.removeFromParent();
  }
}
function bakeStatic() {
  for (const slot of carSlots) if (slot.g.userData.dyn) bakeLocal(slot.g);
  scene.updateMatrixWorld(true);
  const skip = (o) => {
    for (let p = o; p; p = p.parent) if (p.userData.dyn || !p.visible) return true;
    return false;
  };
  const buckets = new Map();
  scene.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || Array.isArray(o.material) || o === sky || o === ground) return;
    if (o.morphTargetInfluences || skip(o)) return;
    const geo = o.geometry;
    const key = [o.material.uuid, o.castShadow, o.receiveShadow, geo.index ? 'i' : 'n', Object.keys(geo.attributes).sort().join(',')].join('|');
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(o);
  });
  let before = 0;
  let after = 0;
  for (const list of buckets.values()) {
    before += list.length;
    if (list.length < 2) {
      after++;
      continue;
    }
    const geos = list.map((o) => floatGeometry(o.geometry).applyMatrix4(o.matrixWorld));
    const merged = mergeGeometries(geos, false);
    if (!merged) {
      after += list.length;
      continue;
    }
    const m = new THREE.Mesh(merged, list[0].material);
    m.castShadow = list[0].castShadow;
    m.receiveShadow = list[0].receiveShadow;
    m.userData.baked = true;
    scene.add(m);
    for (const o of list) o.removeFromParent();
    after++;
  }
  console.log(`[agentes] escena fundida: ${before} piezas → ${after}`);
}
loadAssets();

// ======================================================================================
// loop, vista, interacción
// ======================================================================================
let visible = false;
let raf = 0;
let last = 0;
let hover = null;
let lightT = 0;
let assignT = 0;
let focus = null; // { target, pos } para animar la cámara

function resize() {
  const r = root.getBoundingClientRect();
  if (!r.width || !r.height) return;
  renderer.setSize(r.width, r.height, false);
  composer.setSize(r.width, r.height);
  labels.setSize(r.width, r.height);
  camera.aspect = r.width / r.height;
  // en ventanas angostas, alejar la cámara para que entre la manzana entera
  const fit = Math.max(1, 1.75 / camera.aspect);
  HOME.pos.set(0, 32.5 * fit, 35.5 * fit);
  camera.updateProjectionMatrix();
}

let shadowTick = 0;
let declutterTick = 0;
function frame(ms) {
  raf = 0;
  if (!visible) return;
  const t = ms / 1000;
  const dt = Math.min(0.05, last ? (ms - last) / 1000 : 0.016);
  last = ms;
  const now = Date.now();
  if (t - lightT > 5) {
    lightT = t;
    lighting();
  }
  // el puesto de cada robot depende del tiempo (a los 2 min sin herramienta vuelve a su lugar) y la
  // consola ya no manda el estado cuando no cambió nada: se reparte cada tanto desde acá
  if (t - assignT > 2) {
    assignT = t;
    assign();
  }
  if (focus) {
    const k = 1 - Math.exp(-dt * 3);
    controls.target.lerp(focus.target, k);
    camera.position.lerp(focus.pos, k);
    if (camera.position.distanceTo(focus.pos) < 0.05) focus = null;
  }
  controls.update();
  for (const f of animated) f(t, dt);
  for (const s of screens) s.offset.y = (s.offset.y - dt * 0.03) % 1;
  for (const v of [...agents.values()]) if (!tickAgent(v, t, dt, now)) removeAgent(v);
  updateShips(t, dt);
  updateSparks(dt);
  // sombras a la mitad de cuadros: casi no se nota y ahorra una pasada entera de la escena
  if ((shadowTick = (shadowTick + 1) % 2) === 0) renderer.shadowMap.needsUpdate = true;
  composer.render();
  labels.render(scene, camera);
  // medir las etiquetas fuerza un layout: uno de cada dos cuadros alcanza
  if ((declutterTick ^= 1)) declutter(dt * 2);
  checkTip();
  if (tipCheck % 15 === 1) updateCounter();
  raf = requestAnimationFrame(frame);
}

// Etiquetas que se pisan en pantalla: se apilan hacia arriba. La del robot más cercano (más abajo
// en pantalla) queda en su lugar; las de atrás suben lo justo para no tocarla.
function declutter(dt) {
  const items = [];
  for (const v of agents.values()) {
    const L = v.label;
    if (!L || L.el.style.display === 'none') continue;
    const r = L.el.getBoundingClientRect();
    if (!r.width) continue;
    items.push({ L, l: r.left, r: r.right, t: r.top, b: r.bottom });
  }
  items.sort((a, b) => b.b - a.b);
  const placed = [];
  const GAP = 3;
  for (const it of items) {
    let off = 0;
    for (let moved = true, n = 0; moved && n < 12; n++) {
      moved = false;
      for (const p of placed) {
        if (it.r + GAP <= p.l || it.l - GAP >= p.r) continue;
        const top = it.t - off;
        const bot = it.b - off;
        if (bot + GAP <= p.t || top - GAP >= p.b) continue;
        off = it.b - p.t + GAP;
        moved = true;
      }
    }
    placed.push({ l: it.l, r: it.r, t: it.t - off, b: it.b - off });
    const L = it.L;
    L.off += (off - L.off) * (1 - Math.exp(-dt * 12));
    if (Math.abs(L.off - off) < 0.5) L.off = off;
    const y = Math.round(L.off);
    if (L.y !== y) {
      L.y = y;
      L.inner.style.transform = y ? `translateY(${-y}px)` : '';
      L.inner.style.setProperty('--stem', `${y}px`);
      L.el.classList.toggle('stacked', y > 0);
    }
  }
}

const counter = document.createElement('div');
counter.className = 'taller-counter';
root.appendChild(counter);
const hint = document.createElement('div');
hint.className = 'taller-hint';
hint.textContent = 'click en un agente abre su terminal · arrastrá para girar · rueda para acercar · doble click en un edificio para entrar · Esc vuelve';
root.appendChild(hint);
let lastCounter = '';
function updateCounter() {
  const live = [...agents.values()].filter((v) => !v.leaving);
  const busy = live.filter((v) => v.data.status === 'busy').length;
  const wait = live.filter((v) => v.data.activity?.waiting).length;
  const s = `<b>${live.length}</b> agentes · <b class="busy">${busy}</b> trabajando${wait ? ` · <b class="wait">${wait}</b> esperando` : ''}`;
  if (s !== lastCounter) counter.innerHTML = lastCounter = s;
}

function show(on) {
  visible = on;
  root.hidden = !on;
  if (on) {
    resize();
    lighting();
    vx.tallerState().then((list) => update(list, true));
    if (!raf) raf = requestAnimationFrame(frame);
  } else {
    hideTip();
  }
}

// --- tooltip y apertura de terminal
const consoleSession = (v) => [...S.values()].find((s) => s.meta.claudeSessionId === v.id);
function showTip(v) {
  hover = v;
  const a = v.data;
  const cs = consoleSession(v);
  const act = a.activity?.tool ? `${a.activity.tool}${a.activity.detail ? ' · ' + a.activity.detail : ''}` : '—';
  tip.innerHTML = '';
  for (const [tag, text] of [
    ['b', a.title || a.name],
    ['span', a.title ? `sesión ${a.name}` : ''],
    ['span', shortPath(a.cwd)],
    ['span', `${a.status === 'busy' ? 'trabajando' : 'libre'} · ${STATION_LABEL[v.station] || ''}`],
    ['span', `última: ${act}`],
    ['em', cs ? 'click para abrir su terminal' : 'sesión de fuera de la consola'],
  ]) {
    if (!text) continue;
    const el = document.createElement(tag);
    el.textContent = text;
    tip.appendChild(el);
  }
  const r = v.label.el.getBoundingClientRect();
  const rr = root.getBoundingClientRect();
  tip.style.left = `${Math.min(r.right - rr.left + 10, rr.width - 280)}px`;
  tip.style.top = `${Math.max(8, r.top - rr.top - 20)}px`;
  tip.hidden = false;
}
// qué robot hay bajo el puntero, mirado en cada cuadro: si el robot camina o el mouse se va, se cierra
let tipCheck = 0;
function checkTip() {
  if (++tipCheck % 3) return;
  const v = mouseAt ? pickAgent(mouseAt) : null;
  if (v !== hover) v ? showTip(v) : hideTip();
  labels.domElement.style.cursor = v ? 'pointer' : 'grab';
}
function hideTip() {
  hover = null;
  tip.hidden = true;
}
function openTerminal(v) {
  const cs = consoleSession(v);
  if (!cs) return;
  setView('sesiones');
  select(cs.meta.id);
}

// --- picking 3D de robots y edificios
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
function pickAgent(e) {
  const r = labels.domElement.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const roots = [...agents.values()].filter((v) => !v.leaving).map((v) => v.root);
  // el raycaster no mira la visibilidad: piezas ocultas (caja, teléfono) no cuentan
  const shown = (o) => {
    for (; o; o = o.parent) if (!o.visible) return false;
    return true;
  };
  const hit = ray.intersectObjects(roots, true).find((h) => shown(h.object));
  if (!hit) return null;
  let o = hit.object;
  while (o && !roots.includes(o)) o = o.parent;
  return [...agents.values()].find((v) => v.root === o) || null;
}
let downAt = null;
labels.domElement.addEventListener('pointerdown', (e) => (downAt = [e.clientX, e.clientY]));
// el detalle sale solo con el puntero sobre un robot; se recalcula en cada cuadro (ver checkTip)
let mouseAt = null;
addEventListener('pointermove', (e) => {
  const inside = labels.domElement.contains(e.target) && !e.buttons;
  mouseAt = inside ? { clientX: e.clientX, clientY: e.clientY } : null;
});
labels.domElement.addEventListener('pointerleave', () => (mouseAt = null));
addEventListener('blur', () => (mouseAt = null));
labels.domElement.addEventListener('click', (e) => {
  if (downAt && Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 4) return;
  const v = pickAgent(e);
  if (v) openTerminal(v);
});
labels.domElement.addEventListener('dblclick', (e) => {
  const r = labels.domElement.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hit = ray.intersectObject(ground, false)[0] || ray.intersectObjects(scene.children, true)[0];
  if (!hit) return;
  const b = BUILDINGS.find((b) => Math.abs(hit.point.x - b.cx) < BW / 2 && hit.point.z > Math.min(b.front, b.back) && hit.point.z < Math.max(b.front, b.back));
  if (!b) return goHome();
  const cz = (b.front + b.back) / 2;
  focus = { target: new THREE.Vector3(b.cx, 0.8, cz), pos: new THREE.Vector3(b.cx, 10, cz + (b.row === 'n' ? 12 : 9)) };
});
function goHome() {
  focus = { target: HOME.target.clone(), pos: HOME.pos.clone() };
}
window.addEventListener('keydown', (e) => {
  if (visible && e.key === 'Escape') goHome();
});

vx.on('taller:state', (list) => visible && update(list));
vx.on('taller:ship', ({ id, kind, detail }) => shipFor(id, kind || 'push', detail || ''));
vx.on('taller:ship-done', ({ id }) => {
  const sh = ships.get(id);
  if (!sh) return;
  sh.done = true;
  // con la vista oculta no tiene sentido que llegue para irse: se descarta
  if (!visible) {
    scene.remove(sh.g);
    sh.labelEl.remove();
    ships.delete(id);
    assign();
  }
});
new ResizeObserver(() => visible && resize()).observe(root);

// ---------- selector de vista ----------
// app.js importa este módulo recién la primera vez que se abre Agentes y lo prende/apaga con show().
export { show };
window.vxTaller = {
  // avanza la simulación sin dibujar (pruebas): n pasos de dt segundos
  step: (n, dt = 0.033) => {
    for (let i = 0; i < n; i++) {
      for (const v of [...agents.values()]) if (!tickAgent(v, i * dt, dt, Date.now())) removeAgent(v);
      updateShips(i * dt, dt);
    }
  },
  walkers: () => [...agents.values()].map((v) => ({ id: v.id, x: v.root.position.x, z: v.root.position.z, st: v.station, leg: v.loadLeg, route: v.route.length })),
  shipDone: (id) => ships.has(id) && (ships.get(id).done = true),
  ship: (id, kind = 'test', detail = '') => shipFor(id, kind, detail),
  ships: () => [...ships.values()].map((x) => ({ x: +x.g.position.x.toFixed(3), z: x.g.position.z, yaw: x.g.rotation.y, dock: x.dock, state: x.state, boxes: x.boxes, vis: x.g.visible, inScene: !!x.g.parent })),
  screen: (id) => {
    const v = agents.get(id);
    if (!v) return null;
    const w = v.root.position.clone().add(new THREE.Vector3(0, 1.1, 0)).project(camera);
    const r = labels.domElement.getBoundingClientRect();
    return [Math.round(r.left + ((w.x + 1) / 2) * r.width), Math.round(r.top + ((1 - w.y) / 2) * r.height)];
  },
  perf: () =>
    new Promise((res) => {
      let n = 0;
      let tr = 0;
      let calls = 0;
      const t0 = performance.now();
      const tick = () => {
        n++;
        tr += renderer.info.render.triangles;
        calls += renderer.info.render.calls;
        if (performance.now() - t0 < 3000) requestAnimationFrame(tick);
        else {
          let lights = 0;
          let meshes = 0;
          let shadowCasters = 0;
          scene.traverse((o) => {
            if (o.isLight) lights++;
            if (o.isMesh) {
              meshes++;
              if (o.castShadow) shadowCasters++;
            }
          });
          res({ fps: +((n * 1000) / (performance.now() - t0)).toFixed(1), tris: Math.round(tr / n), calls: Math.round(calls / n), lights, meshes, shadowCasters, px: renderer.getPixelRatio(), size: [cv.width, cv.height], programs: renderer.info.programs.length });
        }
      };
      requestAnimationFrame(tick);
    }),
  shipDone: (id) => ships.get(id) && (ships.get(id).done = true),
  debug: () => [...agents.values()].map((v) => ({ id: v.id, x: +v.root.position.x.toFixed(2), z: +v.root.position.z.toFixed(2), route: v.route, st: v.station, b: v.building, leaving: v.leaving, exiting: v.exiting })),
  setHour: (h) => {
    hourOverride = h;
    lighting();
  },
  focus: (key) => {
    const b = buildingByKey[key];
    if (!b) return goHome();
    const cz = (b.front + b.back) / 2;
    focus = { target: new THREE.Vector3(b.cx, 0.8, cz), pos: new THREE.Vector3(b.cx, 10, cz + (b.row === 'n' ? 12 : 9)) };
  },
};

// ======================================================================================
// estudio: renders de referencia (auto con branding Vectrix + Vex copiloto)
// uso en pruebas: vxTaller.studio('car' | 'invite' | 'vex' | 'rear')
// ======================================================================================
function vexLivery() {
  return canvasTex(1024, 256, (c, w, h) => {
    c.clearRect(0, 0, w, h);
    // franja azul con degradé
    const g = c.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, 'rgba(47,111,214,0)');
    g.addColorStop(0.25, 'rgba(47,111,214,0.95)');
    g.addColorStop(1, 'rgba(95,180,255,0.95)');
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(0, h * 0.82);
    c.lineTo(w, h * 0.55);
    c.lineTo(w, h * 0.72);
    c.lineTo(0, h * 0.95);
    c.fill();
    // isologo + marca
    c.strokeStyle = '#2f6fd6';
    c.lineWidth = 26;
    c.lineJoin = 'round';
    c.beginPath();
    c.moveTo(300, 40);
    c.lineTo(360, 150);
    c.lineTo(420, 40);
    c.stroke();
    c.fillStyle = '#0d1a33';
    c.font = '800 96px Roboto, sans-serif';
    c.textBaseline = 'middle';
    c.fillText('VECTRIX', 450, 96);
  });
}
function hoodLogo() {
  return canvasTex(256, 256, (c, w, h) => {
    c.clearRect(0, 0, w, h);
    c.strokeStyle = '#2f6fd6';
    c.lineWidth = 34;
    c.lineJoin = 'round';
    c.beginPath();
    c.moveTo(48, 60);
    c.lineTo(128, 200);
    c.lineTo(208, 60);
    c.stroke();
  });
}

function makeVectrixCar({ doorOpen = 0, clearGlass = false } = {}) {
  const g = makeCar(0xf3f5f9);
  const [body, cabin] = g.children;
  body.material = new THREE.MeshPhysicalMaterial({ color: 0xf3f5f9, metalness: 0.35, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.04, sheen: 0.4, sheenColor: new THREE.Color(0x9fc4ff) });
  cabin.material = clearGlass
    ? new THREE.MeshPhysicalMaterial({ color: 0x9ab8d8, metalness: 0, roughness: 0.02, transparent: true, opacity: 0.18, clearcoat: 1, depthWrite: false })
    : new THREE.MeshPhysicalMaterial({ color: 0x0a1424, metalness: 0.7, roughness: 0.04, clearcoat: 1 });
  // ploteo lateral en ambos lados
  const liv = vexLivery();
  for (const side of [1, -1]) {
    const d = new THREE.Mesh(new THREE.PlaneGeometry(3.9, 0.98), new THREE.MeshStandardMaterial({ map: liv, transparent: true, roughness: 0.3, polygonOffset: true, polygonOffsetFactor: -2 }));
    d.position.set(0.05, 0.6, side * 0.936);
    if (side < 0) d.rotation.y = Math.PI;
    g.add(d);
  }
  // logo en el capó
  const hl = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 0.55), new THREE.MeshStandardMaterial({ map: hoodLogo(), transparent: true, polygonOffset: true, polygonOffsetFactor: -2 }));
  hl.rotation.set(-Math.PI / 2, 0, -Math.PI / 2);
  hl.position.set(1.75, 0.985, 0);
  g.add(hl);
  // barra LED frontal azul y llantas azules
  box(0.05, 0.035, 1.6, glow(0x5fb4ff, 5), 2.29, 0.78, 0, g);
  g.children.forEach((c) => {
    if (c.material === M.rim) c.material = new THREE.MeshStandardMaterial({ color: 0x2f6fd6, metalness: 0.9, roughness: 0.25 });
  });
  // butacas
  for (const z of [-0.42, 0.42]) {
    rbox(0.55, 0.14, 0.5, 0.05, M.wallDark, -0.25, 0.55, z, g);
    rbox(0.14, 0.62, 0.5, 0.05, M.wallDark, -0.55, 0.88, z, g);
  }
  // puerta ala de gaviota del lado del conductor (-z)
  if (doorOpen) {
    const hinge = new THREE.Group();
    hinge.position.set(-0.1, 1.4, -0.35);
    g.add(hinge);
    const door = rbox(1.7, 0.08, 0.95, 0.03, body.material, 0, 0, -0.45, hinge);
    rbox(1.2, 0.02, 0.55, 0.02, cabin.material, 0, 0.05, -0.3, door);
    box(1.5, 0.02, 0.03, glow(0x5fb4ff, 3), 0, -0.05, -0.9, door);
    hinge.rotation.x = doorOpen;
  }
  return g;
}

let studioEl = null;
function studio(kind = 'car') {
  studioEl?.remove();
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#05080f';
  document.body.appendChild(el);
  studioEl = el;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const r = new THREE.WebGLRenderer({ antialias: true });
  r.setPixelRatio(1);
  r.setSize(w, h);
  r.toneMapping = THREE.ACESFilmicToneMapping;
  r.toneMappingExposure = 0.9;
  r.shadowMap.enabled = true;
  el.appendChild(r.domElement);
  const sc = new THREE.Scene();
  sc.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture;
  sc.environmentIntensity = 0.5;
  // fondo degradé + piso brillante
  const bg = new THREE.Mesh(
    new THREE.SphereGeometry(60, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: 'varying vec3 vp; void main(){ vp = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'varying vec3 vp; void main(){ float h = clamp(normalize(vp).y*2.0+0.3,0.0,1.0); gl_FragColor = vec4(mix(vec3(0.06,0.12,0.24), vec3(0.01,0.02,0.05), h),1.0); }',
    }),
  );
  sc.add(bg);
  const grid = canvasTex(512, 512, (c, cw, ch) => {
    c.fillStyle = '#070b14';
    c.fillRect(0, 0, cw, ch);
    c.strokeStyle = 'rgba(95,160,255,0.22)';
    c.lineWidth = 2;
    for (let i = 0; i <= cw; i += 64) {
      c.beginPath();
      c.moveTo(i, 0);
      c.lineTo(i, ch);
      c.moveTo(0, i);
      c.lineTo(cw, i);
      c.stroke();
    }
  }, { repeat: [12, 12] });
  const fl = new THREE.Mesh(new THREE.CircleGeometry(30, 64), new THREE.MeshPhysicalMaterial({ map: grid, roughness: 0.25, metalness: 0.4, clearcoat: 1, clearcoatRoughness: 0.1 }));
  fl.rotation.x = -Math.PI / 2;
  fl.receiveShadow = true;
  sc.add(fl);
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(4, 8, 6);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  sc.add(key);
  const rim = new THREE.DirectionalLight(0x5fb4ff, 2.5);
  rim.position.set(-6, 3, -6);
  sc.add(rim);
  sc.add(new THREE.HemisphereLight(0xbcd4ff, 0x10141c, 0.35));
  const cam = new THREE.PerspectiveCamera(30, w / h, 0.1, 200);

  const pose = (rig, p) => applyPose({ pose: { ...p }, target: p, rig, moving: false }, 10);
  const vexAt = (x, z, heading, p, scale = 1) => {
    const v = makeVex(7);
    v.root.position.set(x, 0, z);
    v.root.rotation.y = heading;
    v.root.scale.setScalar(scale);
    pose(v, p);
    v.wrench.visible = v.mate.visible = v.phone.visible = false;
    return v;
  };
  const WAVE = { ...STAND, shLx: -2.6, shLz: 0.25, elL: -0.9, headY: 0.25, headX: -0.08 };

  if (kind === 'vex') {
    // hoja de personaje: frente, 3/4, perfil, saludando
    [[-1.7, 0, STAND], [-0.55, Math.PI / 4, STAND], [0.6, Math.PI / 2, STAND], [1.75, -0.25, WAVE]].forEach(([x, hd, p]) => sc.add(vexAt(x, 0, hd, p).root));
    cam.position.set(0, 1.25, 6.4);
    cam.lookAt(0, 0.9, 0);
  } else {
    const invite = kind === 'invite';
    const car = makeVectrixCar({ doorOpen: invite ? 1.75 : 0, clearGlass: invite });
    sc.add(car);
    if (invite) {
      // Vex sentado de copiloto (+z), mirando al conductor (-z) y haciendo seña de "subí"
      const SEAT = { ...STAND, hipsY: 0.58, hipL: -1.5, hipR: -1.5, knL: 1.5, knR: 1.5, anL: 0, anR: 0, shRx: -0.4, elR: -0.9, shLx: -0.9, shLz: 1.1, elL: -1.5, headY: 1.0, headX: -0.1, torsoX: -0.05 };
      const v = vexAt(-0.3, 0.42, Math.PI / 2, SEAT, 0.8);
      v.root.position.y = 0.62 - 0.58 * 0.8;
      car.add(v.root);
      const inner = new THREE.PointLight(0x9fd0ff, 4, 3, 1.5);
      inner.position.set(0, 1.2, 0);
      car.add(inner);
      cam.position.set(0.5, 1.3, -3.0);
      cam.lookAt(-0.3, 1.0, 0.35);
      cam.fov = 34;
    } else if (kind === 'rear') {
      cam.position.set(-6.4, 2.0, 4.4);
      cam.lookAt(0, 0.6, 0);
    } else {
      cam.position.set(6.2, 2.1, 4.8);
      cam.lookAt(0, 0.6, 0);
      // Vex al lado del auto, saludando
      sc.add(vexAt(1.2, 2.0, 0.6, { ...WAVE, shLz: 0.4 }).root);
    }
  }
  cam.updateProjectionMatrix();
  r.render(sc, cam);
  return 'ok';
}
window.vxTaller.studio = studio;
