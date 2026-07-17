import * as THREE from 'three';
import { OrbitControls } from './lib/OrbitControls.js';

/* ================================================================
   DVD 光盘原理可视化
   阶段 0: 光盘分层结构(爆炸视图)
   阶段 1: 激光刻录 —— 数据比特 → 激光开关 → 凹坑/平面
   阶段 2: 激光读取 —— 盘旋转送轨道 + 三大伺服精确循迹
   阶段 3: 解码显示 —— 比特流逐行扫描成连续画面(电影)
   ================================================================ */

// ---------------- 基本参数 ----------------
const DISC_R_OUT = 6.0;
const DISC_R_IN  = 0.75;
const TRACK_R0   = 2.35;
const TRACK_R1   = 5.6;
const TURNS      = 26;       // 真实 DVD 约 2 万多圈
const BIT_LEN    = 0.26;     // 每个比特占的弧长
const SURF_Y     = 0.19;     // 数据面高度

// ---------------- 要刻录的"电影":8 帧弹跳小球动画(16×16) ----------------
const IMG_W = 16, IMG_H = 16, FRAME_BITS = IMG_W * IMG_H;
const N_FRAMES = 8;
const FRAMES = [];
for (let k = 0; k < N_FRAMES; k++) {
  const f = new Uint8Array(FRAME_BITS);
  // 地面
  for (let x = 0; x < IMG_W; x++) f[15 * IMG_W + x] = 1;
  // 小球:两次弹跳/循环,落地时压扁
  const ph = Math.abs(Math.sin(Math.PI * k / 4));   // 0(地) → 1(顶)
  const cy = 12.2 - 8.6 * ph;
  const cx = 7.5;
  const squash = ph < 0.15 ? 0.65 : 1.0;            // 落地压扁
  const rx = 2.6 / squash * (squash < 1 ? 1.25 : 1);
  const ry = 2.6 * squash;
  for (let y = 0; y < IMG_H; y++) {
    for (let x = 0; x < IMG_W; x++) {
      const dx = (x - cx) / rx, dy = (y - cy) / ry;
      if (dx * dx + dy * dy <= 1) f[y * IMG_W + x] = 1;
    }
  }
  FRAMES.push(f);
}
const IMAGE_BITS = [];
for (const f of FRAMES) IMAGE_BITS.push(...f);      // 8×256 = 2048 bit

// ---------------- 沿螺旋铺比特 ----------------
const bits = [], bitR = [], bitTheta = [];
{
  const k = (TRACK_R1 - TRACK_R0) / (TURNS * Math.PI * 2);
  let theta = 0, r = TRACK_R0, i = 0;
  while (r < TRACK_R1) {
    bits.push(IMAGE_BITS[i % IMAGE_BITS.length]);
    bitR.push(r);
    bitTheta.push(theta);
    theta += BIT_LEN / r;
    r = TRACK_R0 + k * theta;
    i++;
  }
  // 截断到整帧数,让循环读取时帧边界干净
  const n = Math.floor(bits.length / FRAME_BITS) * FRAME_BITS;
  bits.length = bitR.length = bitTheta.length = n;
}
const N_BITS = bits.length;

// 连续的 1 合并成长条凹坑
const pits = [];
{
  let i = 0;
  while (i < N_BITS) {
    if (bits[i] === 1) {
      let j = i;
      while (j + 1 < N_BITS && bits[j + 1] === 1) j++;
      const mid = (i + j) / 2;
      const m0 = Math.floor(mid), m1 = Math.ceil(mid), f = mid - m0;
      const r  = bitR[m0] + (bitR[m1] - bitR[m0]) * f;
      const th = bitTheta[m0] + (bitTheta[m1] - bitTheta[m0]) * f;
      pits.push({ startBit: i, endBit: j + 1, r, theta: th, len: (j - i + 1) * BIT_LEN * 0.82 });
      i = j + 1;
    } else i++;
  }
}

// ---------------- 渲染器 / 场景 ----------------
const canvas = document.getElementById('three-canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a0e17);
scene.fog = new THREE.Fog(0x0a0e17, 30, 70);

const camera = new THREE.PerspectiveCamera(45, 2, 0.1, 200);
camera.position.set(0, 9, 15);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxDistance = 40;
controls.minDistance = 2;

scene.add(new THREE.HemisphereLight(0x8fb4ff, 0x1a1408, 0.85));
const dirLight = new THREE.DirectionalLight(0xffffff, 1.6);
dirLight.position.set(6, 12, 8);
scene.add(dirLight);
const fillLight = new THREE.DirectionalLight(0x88aaff, 0.5);
fillLight.position.set(-8, 6, -6);
scene.add(fillLight);

const grid = new THREE.GridHelper(40, 40, 0x1c2740, 0x141c30);
grid.position.y = -3.0;
scene.add(grid);

// ---------------- 光盘(分层) ----------------
const discGroup = new THREE.Group();
scene.add(discGroup);
const spinGroup = new THREE.Group();
discGroup.add(spinGroup);

function ringMesh(rIn, rOut, h, y, material) {
  const pts = [
    new THREE.Vector2(rIn, -h / 2), new THREE.Vector2(rOut, -h / 2),
    new THREE.Vector2(rOut, h / 2), new THREE.Vector2(rIn, h / 2),
    new THREE.Vector2(rIn, -h / 2),
  ];
  const geo = new THREE.LatheGeometry(pts, 96);
  const m = new THREE.Mesh(geo, material);
  m.position.y = y;
  return m;
}

function makeRainbowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const ctx = c.getContext('2d');
  const cx = 256, cy = 256;
  for (let r = 256; r > 0; r -= 2) {
    const hue = (r * 2.2) % 360;
    if (ctx.createConicGradient) {
      const g = ctx.createConicGradient(r * 0.05, cx, cy);
      g.addColorStop(0.00, `hsl(${hue},65%,72%)`);
      g.addColorStop(0.25, `hsl(${(hue + 60) % 360},60%,68%)`);
      g.addColorStop(0.50, `hsl(${(hue + 140) % 360},60%,70%)`);
      g.addColorStop(0.75, `hsl(${(hue + 220) % 360},60%,68%)`);
      g.addColorStop(1.00, `hsl(${hue},65%,72%)`);
      ctx.fillStyle = g;
    } else {
      ctx.fillStyle = `hsl(${hue},55%,70%)`;
    }
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const layerPoly = ringMesh(DISC_R_IN, DISC_R_OUT, 0.30, 0,
  new THREE.MeshPhysicalMaterial({ color: 0x9fdcff, transparent: true, opacity: 0.35, roughness: 0.05, transmission: 0.6, thickness: 0.5 }));
const layerData = ringMesh(DISC_R_IN, DISC_R_OUT, 0.055, 0.18,
  new THREE.MeshStandardMaterial({ map: makeRainbowTexture(), metalness: 0.85, roughness: 0.25 }));
const layerReflect = ringMesh(DISC_R_IN, DISC_R_OUT, 0.04, 0.23,
  new THREE.MeshStandardMaterial({ color: 0xe8edf5, metalness: 1.0, roughness: 0.15 }));
const layerLabel = ringMesh(DISC_R_IN, DISC_R_OUT, 0.05, 0.28,
  new THREE.MeshStandardMaterial({ color: 0xc874e8, metalness: 0.1, roughness: 0.6 }));
spinGroup.add(layerPoly, layerData, layerReflect, layerLabel);

const hub = ringMesh(DISC_R_IN, 1.5, 0.32, 0.05,
  new THREE.MeshPhysicalMaterial({ color: 0xbfd8ff, transparent: true, opacity: 0.35, roughness: 0.1 }));
spinGroup.add(hub);

const layerInfo = [
  { mesh: layerPoly,    baseY: 0,    explodeY: -2.2, lbl: 'lbl-poly' },
  { mesh: layerData,    baseY: 0.18, explodeY: 0.0,  lbl: 'lbl-data' },
  { mesh: layerReflect, baseY: 0.23, explodeY: 2.0,  lbl: 'lbl-reflect' },
  { mesh: layerLabel,   baseY: 0.28, explodeY: 4.0,  lbl: 'lbl-label' },
];

// 螺旋轨道线
{
  const pts = [];
  for (let i = 0; i < N_BITS; i += 2) {
    pts.push(new THREE.Vector3(bitR[i] * Math.cos(bitTheta[i]), SURF_Y + 0.012, bitR[i] * Math.sin(bitTheta[i])));
  }
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  spinGroup.add(new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0x3a4a70, transparent: true, opacity: 0.5 })));
}

// ---------------- 凹坑(InstancedMesh) ----------------
const pitGeo = new THREE.BoxGeometry(1, 0.035, 0.085);
const pitMat = new THREE.MeshStandardMaterial({ color: 0x1a1005, metalness: 0.4, roughness: 0.5, emissive: 0x30180a, emissiveIntensity: 0.3 });
const pitMesh = new THREE.InstancedMesh(pitGeo, pitMat, pits.length);
pitMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
spinGroup.add(pitMesh);

const _m4 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _pos = new THREE.Vector3();
const _scl = new THREE.Vector3();
const _axisY = new THREE.Vector3(0, 1, 0);

function setPitInstance(idx, visibleScale) {
  const p = pits[idx];
  _pos.set(p.r * Math.cos(p.theta), SURF_Y + 0.02, p.r * Math.sin(p.theta));
  _q.setFromAxisAngle(_axisY, -p.theta - Math.PI / 2);
  _scl.set(p.len * visibleScale, visibleScale, visibleScale);
  if (visibleScale < 0.001) _scl.set(0.0001, 0.0001, 0.0001);
  _m4.compose(_pos, _q, _scl);
  pitMesh.setMatrixAt(idx, _m4);
}
function setAllPits(scale) {
  for (let i = 0; i < pits.length; i++) setPitInstance(i, scale);
  pitMesh.instanceMatrix.needsUpdate = true;
}
setAllPits(0);

// ---------------- 进给导轨 + 滑车(激光头怎么"走") ----------------
const sledGroup = new THREE.Group();
scene.add(sledGroup);
{
  const railMat = new THREE.MeshStandardMaterial({ color: 0x4a5470, metalness: 0.8, roughness: 0.3 });
  const railLen = TRACK_R1 - TRACK_R0 + 1.6;
  const railCx = (TRACK_R0 + TRACK_R1) / 2;
  for (const z of [-0.55, 0.55]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(railLen, 0.07, 0.07), railMat);
    rail.position.set(railCx, 3.15, z);
    sledGroup.add(rail);
  }
  // 丝杆(带螺纹感的细杆,读取时旋转)
  const screwMat = new THREE.MeshStandardMaterial({ color: 0x8a94b0, metalness: 0.9, roughness: 0.25 });
  const screw = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, railLen, 12), screwMat);
  screw.rotation.z = Math.PI / 2;
  screw.position.set(railCx, 3.4, 0);
  sledGroup.add(screw);
  sledGroup.userData.screw = screw;
  // 端座
  const endMat = new THREE.MeshStandardMaterial({ color: 0x2b3350, metalness: 0.5, roughness: 0.5 });
  for (const x of [railCx - railLen / 2, railCx + railLen / 2]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.7, 1.35), endMat);
    post.position.set(x, 3.2, 0);
    sledGroup.add(post);
  }
  // 步进马达(外端)
  const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.5, 20), endMat);
  motor.rotation.z = Math.PI / 2;
  motor.position.set(railCx + railLen / 2 + 0.35, 3.4, 0);
  sledGroup.add(motor);
}

// ---------------- 激光头组件(装在滑车上) ----------------
const headGroup = new THREE.Group();
scene.add(headGroup);

// 滑车底座(卡在导轨上)
const carriage = new THREE.Mesh(
  new THREE.BoxGeometry(0.9, 0.22, 1.35),
  new THREE.MeshStandardMaterial({ color: 0x323a58, metalness: 0.6, roughness: 0.4 }));
carriage.position.y = 3.15;
headGroup.add(carriage);
const carriageNut = new THREE.Mesh(
  new THREE.BoxGeometry(0.35, 0.2, 0.25),
  new THREE.MeshStandardMaterial({ color: 0x555f80, metalness: 0.7, roughness: 0.3 }));
carriageNut.position.set(0, 3.4, 0);
headGroup.add(carriageNut);

const lensBody = new THREE.Mesh(
  new THREE.CylinderGeometry(0.28, 0.36, 0.5, 32),
  new THREE.MeshStandardMaterial({ color: 0x39415c, metalness: 0.7, roughness: 0.35 }));
lensBody.position.y = 2.45;
headGroup.add(lensBody);
// 物镜(音圈马达悬浮,读取时上下微调 = 聚焦伺服)
const lensGlass = new THREE.Mesh(
  new THREE.SphereGeometry(0.22, 24, 16),
  new THREE.MeshPhysicalMaterial({ color: 0x99ccff, transparent: true, opacity: 0.7, roughness: 0 }));
lensGlass.position.y = 2.18;
headGroup.add(lensGlass);
// 连接杆
const stem = new THREE.Mesh(
  new THREE.BoxGeometry(0.14, 0.5, 0.14),
  new THREE.MeshStandardMaterial({ color: 0x39415c, metalness: 0.7, roughness: 0.35 }));
stem.position.y = 2.85;
headGroup.add(stem);

// 光电探测器
const detector = new THREE.Mesh(
  new THREE.BoxGeometry(0.5, 0.3, 0.5),
  new THREE.MeshStandardMaterial({ color: 0x2b7a4b, metalness: 0.4, roughness: 0.4, emissive: 0x0a3d1e, emissiveIntensity: 0.6 }));
detector.position.set(0.95, 2.45, 0);
headGroup.add(detector);

// 入射光束
const beamMat = new THREE.MeshBasicMaterial({ color: 0xff2211, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.02, 1, 12, 1, true), beamMat);
headGroup.add(beam);
// 反射光束
const reflBeamMat = new THREE.MeshBasicMaterial({ color: 0xff5533, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false });
const reflBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.045, 1, 12, 1, true), reflBeamMat);
headGroup.add(reflBeam);

// 光点纹理
const spotTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(255,80,60,1)');
  g.addColorStop(0.35, 'rgba(255,60,40,0.5)');
  g.addColorStop(1, 'rgba(255,40,20,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
})();
const spot = new THREE.Sprite(new THREE.SpriteMaterial({ map: spotTex, blending: THREE.AdditiveBlending, depthWrite: false }));
spot.scale.set(0.7, 0.7, 1);
spot.position.y = SURF_Y + 0.05;
headGroup.add(spot);

// 三光束循迹:主光束两侧的辅助光点(沿轨道切向 = Z 方向前后)
const sideSpotMat = new THREE.SpriteMaterial({ map: spotTex, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.45 });
const sideSpotA = new THREE.Sprite(sideSpotMat);
const sideSpotB = new THREE.Sprite(sideSpotMat.clone());
sideSpotA.scale.set(0.28, 0.28, 1);
sideSpotB.scale.set(0.28, 0.28, 1);
sideSpotA.position.set(-0.06, SURF_Y + 0.045, 0.38);   // 一前一后、微微偏轨内外
sideSpotB.position.set(0.06, SURF_Y + 0.045, -0.38);
headGroup.add(sideSpotA, sideSpotB);

const laserLight = new THREE.PointLight(0xff3322, 0, 6);
laserLight.position.y = 0.8;
headGroup.add(laserLight);

function setBeamPose(mode, signal) {
  const topY = 2.18, botY = SURF_Y + 0.02;
  beam.position.y = (topY + botY) / 2;
  if (mode === 'off') {
    beam.visible = reflBeam.visible = spot.visible = false;
    sideSpotA.visible = sideSpotB.visible = false;
    laserLight.intensity = 0;
    return;
  }
  beam.visible = spot.visible = true;
  beam.scale.set(1, topY - botY, 1);
  if (mode === 'burn') {
    beamMat.opacity = 0.95;
    beam.scale.x = beam.scale.z = 2.2;
    spot.scale.set(1.25, 1.25, 1);
    laserLight.intensity = 14;
    reflBeam.visible = false;
    sideSpotA.visible = sideSpotB.visible = false;
  } else {
    beamMat.opacity = 0.55;
    beam.scale.x = beam.scale.z = 1.0;
    spot.scale.set(0.6, 0.6, 1);
    laserLight.intensity = 4;
    sideSpotA.visible = sideSpotB.visible = true;
    reflBeam.visible = true;
    const from = new THREE.Vector3(0, botY, 0);
    const to = new THREE.Vector3(0.95, 2.3, 0);
    const mid = from.clone().add(to).multiplyScalar(0.5);
    reflBeam.position.copy(mid);
    const dir = to.clone().sub(from);
    reflBeam.scale.set(1, dir.length(), 1);
    reflBeam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    reflBeamMat.opacity = 0.08 + 0.55 * signal;
    detector.material.emissiveIntensity = 0.2 + 1.8 * signal;
  }
}

// ---------------- 状态机 ----------------
const state = {
  stage: 0,
  playing: true,
  progress: 0,
  burned: 0,
  speed: 70,
  explode: 0,
  explodeTarget: 1,
  camLerp: 0,
  camFrom: null, camTo: null, tgtFrom: null, tgtTo: null,
};

const STAGE_SPEED = [70, 70, 70, 320];   // 各阶段默认速度(bit/s)

const CAM_PRESETS = [
  { pos: [0, 6.5, 15.5], tgt: [0, 1.0, 0] },
  { pos: [7.5, 5.5, 8.5], tgt: [3.2, 0.6, 0] },
  { pos: [6.3, 4.2, 7.6], tgt: [3.4, 1.2, 0] },
  { pos: [2.5, 8.5, 12.5], tgt: [1.5, 0.3, 0] },
];

function goCamera(i) {
  state.camFrom = camera.position.clone();
  state.camTo = new THREE.Vector3(...CAM_PRESETS[i].pos);
  state.tgtFrom = controls.target.clone();
  state.tgtTo = new THREE.Vector3(...CAM_PRESETS[i].tgt);
  state.camLerp = 0.0001;
}

// ---------------- 阶段说明 ----------------
const EXPLAIN = [
`<h2>① 光盘是怎么"装下"信息的?</h2>
<p>DVD 是一块直径 12 cm 的"三明治"。把它拆开看(左侧动画),从下到上是:</p>
<ul>
<li><span class="term">聚碳酸酯透明基板</span>:0.6 mm 厚,激光从这一面射入,也保护数据不被划伤;</li>
<li><span class="term">数据记录层</span>:真正存信息的地方 —— 一条从内圈绕到外圈的<b>螺旋轨道</b>,轨道上刻着一个个微小的<span class="warn">凹坑(pit)</span>和<span class="term">平面(land)</span>;</li>
<li><span class="term">铝反射层</span>:约 50 纳米厚的"镜子",负责把激光反射回去;</li>
<li><span class="term">印刷标签层</span>:盘面的图案。</li>
</ul>
<p>轨道间距只有 <b>0.74 微米</b>(头发丝的 1/100),整条螺旋拉直有<b>约 12 公里</b>长!这就是一张盘能存 4.7 GB 的原因。</p>
<p class="note">盘面呈彩虹色,正是因为轨道间距和可见光波长相近,发生了衍射 —— 光盘本身就是一个光栅。</p>`,

`<h2>② 刻录:0 和 1 是怎么写上去的?</h2>
<p>秘密就一句话:<b>数据比特直接控制激光的开关</b>。看下方"刻录监视器"的三行:</p>
<ul>
<li><b>第 1 行 · 待写入的数据</b>:0/1 比特队列(来自要存的文件),正从右向左送入刻录头;</li>
<li><b>第 2 行 · 激光功率</b>:遇到 <span class="warn">1 → 功率拉满(红色脉冲)</span>,染料层被瞬间烧出深色凹坑;遇到 <span class="term">0 → 激光关小</span>,盘面保持原样(平面);</li>
<li><b>第 3 行 · 盘面结果</b>:连续的 1 烧成一条长坑,连续的 0 留下一段平面 —— 数据变成了"长短坑 + 间隔"的物理图案。</li>
</ul>
<p>盘匀速旋转、激光头缓缓外移,这串图案就沿螺旋轨道一路排下去(注意 3D 盘面上正在出现的黑色小坑)。</p>
<p class="note">真实 DVD 会先给数据加纠错码、再做 EFMPlus 调制(8 位变 16 位),让"1"以坑缘跳变表示、坑长保持在 3~14 个单位之间,便于伺服跟踪。本演示简化为 1=坑、0=平面,核心思想相同。</p>`,

`<h2>③ 读取:为什么盘要不停转?怎么读得准?</h2>
<p><b>为什么必须转:</b>激光头自己基本不动 —— 它唯一的动作是沿半径<b>极慢地</b>向外挪。要把轨道上几十亿个坑一个个送到激光点下面,只能靠<b>盘转</b>:轨道像传送带一样"流过"固定的光点,坑和平面依次经过,反射强弱才变成一串连续的电信号(下方示波器)。就像磁带机:磁头不动,带子走。</p>
<p><b>转多快?</b>DVD 用<span class="term">恒定线速度(CLV)</span>:无论读内圈还是外圈,轨道经过光点的线速度都一样。所以<b>读内圈时盘转得快、读外圈时转得慢</b> —— 盯着右上角的转速表,随着激光头外移,转速在实时下降。</p>
<p><b>怎么读得准?</b>轨道间距只有 0.74 微米,靠三套伺服系统闭环纠错:</p>
<ul>
<li><span class="term">进给伺服</span>:步进马达转动丝杆,推着滑车沿导轨外移(看 3D 中的双导轨+丝杆);</li>
<li><span class="term">循迹伺服</span>:主光束两侧还有<b>两束辅助光</b>(盘面上两个小光点)一前一后夹住轨道,一旦跑偏,两侧反射光强失衡,线圈马达立刻把物镜横向拉回 —— 纳米级纠偏;</li>
<li><span class="term">聚焦伺服</span>:物镜悬挂在音圈马达上(注意物镜在轻微浮动),上下微调保证约 1 微米的焦点始终落在数据层上,盘片轻微翘曲也不怕。</li>
</ul>
<p class="note">凹坑深度 ≈ 激光波长的 1/4:坑内反射光与坑缘反射光相差半个波长,相消干涉 → 反射变弱。探测器(绿盒子)亮=平面、暗=坑。</p>`,

`<h2>④ 显示:比特流变成"活的"画面</h2>
<p>右侧的小电视正在直播:读出的比特按顺序进入<b>帧缓冲区</b>,像老式电视的电子束一样<span class="term">逐行扫描</span> —— 1 点亮一个像素、0 熄灭一个像素,一行扫完跳下一行。</p>
<ul>
<li>一帧 = 16×16 = <b>256 bit</b>,扫满立刻开始下一帧;</li>
<li>盘上连续刻了 8 帧"弹跳小球",一帧接一帧读出来,画面就<b>动</b>了 —— 这就是电影的本质:快速连播的静止帧;</li>
<li>拉高上方"速度"滑块 → 读得快 → 帧率高 → 动画更流畅。这正是真实光驱"几倍速"的含义。</li>
</ul>
<p>真实 DVD 播放时每秒从盘上读出约 <b>1000 万比特</b>,经过纠错 → 解调 → <b>MPEG-2 视频解码</b>,还原成每秒 25~30 帧、几十万像素的画面,送往屏幕。</p>
<p class="note">整个链条:盘上的几何坑 → 反射光强弱 → 电信号 → 比特流 → 帧缓冲 → 屏幕像素。你看的每一帧电影,都是几百万个小坑排队"流"过一个激光点的结果。</p>`,
];

const SCOPE_CAPS = [
  '',
  '刻录监视器 —— 数据比特 ①<b style="color:#57e389">0/1 队列</b> 控制 ②<b style="color:#ff6b4a">激光功率</b>,在 ③<b style="color:#ffb26b">盘面</b>烧出坑/留下平面(中线 = 刻录点)',
  '轨道放大镜 & 光电探测器信号 —— 盘转动让坑"流过"激光点:<b style="color:#ffb26b">凹坑</b>反射弱、<b style="color:#6ee7ff">平面</b>反射强',
  '轨道放大镜 & 探测器信号 —— 反射强弱被整形成 0/1,源源不断送往右侧"电视"逐行扫描成画面',
];

// ---------------- UI 元素 ----------------
const explainEl = document.getElementById('explain');
const legendEl = document.getElementById('legend');
const bitboxEl = document.getElementById('bitbox');
const bitstreamEl = document.getElementById('bitstream');
const decodeboxEl = document.getElementById('decodebox');
const decodeCanvas = document.getElementById('decode-canvas');
const decodeCtx = decodeCanvas.getContext('2d');
const decodeStatus = document.getElementById('decode-status');
const scopeWrap = document.getElementById('scope-wrap');
const scopeCap = document.getElementById('scope-cap');
const scopeCanvas = document.getElementById('scope');
const scopeCtx = scopeCanvas.getContext('2d');
const btnPlay = document.getElementById('btn-play');
const speedSlider = document.getElementById('speed');
const rpmHud = document.getElementById('rpm-hud');
const hudRpm = document.getElementById('hud-rpm');
const hudR = document.getElementById('hud-r');

// ---------------- 电视(帧缓冲 + 逐行扫描) ----------------
const frameBuf = new Uint8Array(FRAME_BITS);
let scanPos = -1;          // 当前帧内扫描到的比特位置
let frameCount = 0;        // 已开始的帧序号
const CELL = 12;           // 电视像素格(192/16)

function resetTV() {
  frameBuf.fill(0);
  scanPos = -1;
  frameCount = 0;
  decodeCtx.fillStyle = '#05070d';
  decodeCtx.fillRect(0, 0, 192, 192);
  decodeStatus.textContent = '等待数据…';
}

function drawTV() {
  const ctx = decodeCtx;
  ctx.fillStyle = '#05070d';
  ctx.fillRect(0, 0, 192, 192);
  for (let i = 0; i < FRAME_BITS; i++) {
    if (!frameBuf[i]) continue;
    const x = (i % IMG_W) * CELL, y = Math.floor(i / IMG_W) * CELL;
    ctx.fillStyle = i <= scanPos ? '#e8f4ff' : '#3d4a66';   // 本帧已扫过=亮白,残留上一帧=暗
    ctx.fillRect(x + 1, y + 1, CELL - 2, CELL - 2);
  }
  // 扫描线:当前行高亮 + 扫描点
  if (scanPos >= 0) {
    const row = Math.floor(scanPos / IMG_W);
    ctx.fillStyle = 'rgba(110,231,255,0.14)';
    ctx.fillRect(0, row * CELL, 192, CELL);
    const cx = (scanPos % IMG_W) * CELL;
    ctx.fillStyle = 'rgba(110,231,255,0.85)';
    ctx.fillRect(cx, row * CELL, CELL, CELL * 0.16);
    ctx.fillRect(cx, (row + 1) * CELL - CELL * 0.16, CELL, CELL * 0.16);
  }
}

// ---------------- 阶段切换 ----------------
function setStage(s) {
  state.stage = s;
  for (let i = 0; i < 4; i++) document.getElementById('btn-' + i).classList.toggle('active', i === s);
  explainEl.innerHTML = EXPLAIN[s];
  legendEl.classList.toggle('show', s === 0);
  bitboxEl.classList.toggle('show', s === 2 || s === 3);
  decodeboxEl.classList.toggle('show', s === 3);
  scopeWrap.classList.toggle('show', s >= 1);
  scopeCap.innerHTML = SCOPE_CAPS[s];
  rpmHud.classList.toggle('show', s >= 1);
  state.explodeTarget = (s === 0) ? 1 : 0;
  state.speed = STAGE_SPEED[s];
  speedSlider.value = state.speed;
  goCamera(s);

  lastShownBit = -1; bitText = ''; bitstreamEl.textContent = '';
  signalHistory.length = 0; lastBurnUpdated = 0;

  if (s === 0) {
    setBeamPose('off', 0);
  } else if (s === 1) {
    state.burned = 0;
    state.progress = 0;
    setAllPits(0);
  } else {
    state.burned = N_BITS;
    state.progress = 0;
    setAllPits(1);
    if (s === 3) resetTV();
  }
  state.playing = true;
  btnPlay.textContent = '⏸ 暂停';
}
for (let i = 0; i < 4; i++) {
  document.getElementById('btn-' + i).addEventListener('click', () => setStage(i));
}
btnPlay.addEventListener('click', () => {
  state.playing = !state.playing;
  btnPlay.textContent = state.playing ? '⏸ 暂停' : '▶ 播放';
});
document.getElementById('btn-reset').addEventListener('click', () => setStage(state.stage));
speedSlider.addEventListener('input', (e) => { state.speed = +e.target.value; });

// ---------------- 示波器 ----------------
const signalHistory = [];
const HISTORY_LEN = 260;

function drawScope() {
  const w = scopeCanvas.clientWidth, h = scopeCanvas.clientHeight;
  if (scopeCanvas.width !== w * 2) { scopeCanvas.width = w * 2; scopeCanvas.height = h * 2; }
  const ctx = scopeCtx;
  ctx.setTransform(2, 0, 0, 2, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (state.stage === 1) drawScopeBurn(ctx, w, h);
  else drawScopeRead(ctx, w, h);
}

// 刻录监视器:① 数据比特 ② 激光功率 ③ 盘面轨道
function drawScopeBurn(ctx, w, h) {
  const win = 30;
  const cur = state.progress;
  const pxPerBit = w / win;
  const x0 = (b) => (b - (cur - win / 2)) * pxPerBit;
  const cx = w / 2;
  const bH = (h - 14) / 3;
  const y1 = 2, y2 = y1 + bH + 5, y3 = y2 + bH + 5;
  ctx.font = '10px sans-serif';

  const bitOf = (b) => {
    if (b < 0 || b >= N_BITS) return 0;
    return bits[b];
  };

  // ① 数据比特:数字方波
  ctx.fillStyle = '#5d6b8c';
  ctx.fillText('① 待写入数据(0/1 比特队列 →)', 4, y1 + 10);
  const hi1 = y1 + 16, lo1 = y1 + bH - 4;
  ctx.strokeStyle = '#57e389'; ctx.lineWidth = 1.6;
  ctx.beginPath();
  let first = true;
  for (let b = Math.floor(cur - win / 2); b <= cur + win / 2 + 1; b++) {
    const v = bitOf(b);
    const y = v ? hi1 : lo1;
    const xa = Math.max(0, x0(b)), xb = Math.min(w, x0(b + 1));
    if (xb < 0 || xa > w) continue;
    if (first) { ctx.moveTo(xa, y); first = false; }
    ctx.lineTo(xa, y); ctx.lineTo(xb, y);
  }
  ctx.stroke(); ctx.lineWidth = 1;
  // 每个比特标数值
  if (pxPerBit > 14) {
    ctx.fillStyle = '#57e389';
    for (let b = Math.floor(cur - win / 2); b <= cur + win / 2; b++) {
      const x = x0(b) + pxPerBit / 2 - 3;
      if (x < 0 || x > w - 6) continue;
      ctx.fillText(String(bitOf(b)), x, bitOf(b) ? hi1 - 4 : lo1 + 12);
    }
  }

  // ② 激光功率:1=高功率脉冲
  ctx.fillStyle = '#5d6b8c';
  ctx.fillText('② 激光功率(1→开·烧坑  0→关·留平面)', 4, y2 + 10);
  const base2 = y2 + bH - 4, top2 = y2 + 15;
  for (let b = Math.floor(cur - win / 2); b <= cur + win / 2 + 1; b++) {
    if (!bitOf(b)) continue;
    const xa = Math.max(0, x0(b)), xb = Math.min(w, x0(b + 1));
    if (xb <= xa) continue;
    const past = b <= cur;   // 已写过的实色,未来的半透明
    const g = ctx.createLinearGradient(0, top2, 0, base2);
    g.addColorStop(0, past ? 'rgba(255,90,50,0.95)' : 'rgba(255,90,50,0.28)');
    g.addColorStop(1, past ? 'rgba(160,30,10,0.85)' : 'rgba(160,30,10,0.22)');
    ctx.fillStyle = g;
    ctx.fillRect(xa + 1, top2, xb - xa - 2, base2 - top2);
  }
  ctx.strokeStyle = '#3a2530';
  ctx.beginPath(); ctx.moveTo(0, base2 + 0.5); ctx.lineTo(w, base2 + 0.5); ctx.stroke();

  // ③ 盘面轨道:只有已刻的位置有坑
  ctx.fillStyle = '#5d6b8c';
  ctx.fillText('③ 盘面结果(连续 1 = 一条长坑)', 4, y3 + 10);
  const tY = y3 + 14, tH = bH - 16;
  const grad = ctx.createLinearGradient(0, tY, 0, tY + tH);
  grad.addColorStop(0, '#4a4258'); grad.addColorStop(0.5, '#6a6178'); grad.addColorStop(1, '#4a4258');
  ctx.fillStyle = grad;
  ctx.fillRect(0, tY, w, tH);
  for (let b = Math.floor(cur - win / 2); b <= cur + win / 2 + 1; b++) {
    if (!bitOf(b) || b > state.burned) continue;
    const xa = Math.max(0, x0(b)), xb = Math.min(w, x0(b + 1));
    if (xb <= xa) continue;
    ctx.fillStyle = '#17100a';
    ctx.fillRect(xa, tY + 5, xb - xa + 0.5, tH - 10);
  }
  // 刻录点(中线)
  const burning = bitOf(Math.floor(cur)) === 1;
  const rg = ctx.createRadialGradient(cx, tY + tH / 2, 1, cx, tY + tH / 2, 13);
  rg.addColorStop(0, burning ? 'rgba(255,120,60,1)' : 'rgba(255,120,60,0.25)');
  rg.addColorStop(1, 'rgba(255,60,40,0)');
  ctx.fillStyle = rg;
  ctx.beginPath(); ctx.arc(cx, tY + tH / 2, 13, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(255,120,90,0.7)';
  ctx.beginPath(); ctx.moveTo(cx, y1); ctx.lineTo(cx, tY + tH + 2); ctx.stroke();
}

// 读取示波器:轨道放大镜 + 反射信号
function drawScopeRead(ctx, w, h) {
  const trackY0 = 6, trackH = 44;
  const sigY0 = 62, sigH = h - 66;
  const win = 34;
  const cur = state.progress;
  const pxPerBit = w / win;
  const grad = ctx.createLinearGradient(0, trackY0, 0, trackY0 + trackH);
  grad.addColorStop(0, '#4a4258'); grad.addColorStop(0.5, '#6a6178'); grad.addColorStop(1, '#4a4258');
  ctx.fillStyle = grad;
  ctx.fillRect(0, trackY0, w, trackH);
  for (let b = Math.floor(cur - win / 2); b < cur + win / 2 + 1; b++) {
    const bi = ((b % N_BITS) + N_BITS) % N_BITS;
    if (bits[bi] !== 1) continue;
    const x = (b - (cur - win / 2)) * pxPerBit;
    ctx.fillStyle = '#17100a';
    ctx.beginPath();
    ctx.roundRect(x + 1, trackY0 + 12, pxPerBit - 2, trackH - 24, 6);
    ctx.fill();
  }
  const cx = w / 2;
  const rg = ctx.createRadialGradient(cx, trackY0 + trackH / 2, 1, cx, trackY0 + trackH / 2, 14);
  rg.addColorStop(0, 'rgba(255,90,60,0.95)');
  rg.addColorStop(1, 'rgba(255,60,40,0)');
  ctx.fillStyle = rg;
  ctx.beginPath(); ctx.arc(cx, trackY0 + trackH / 2, 14, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(255,120,90,0.8)';
  ctx.beginPath(); ctx.moveTo(cx, trackY0 - 3); ctx.lineTo(cx, trackY0 + trackH + 3); ctx.stroke();
  // 转动方向箭头
  ctx.fillStyle = '#8fa3c8';
  ctx.font = '11px sans-serif';
  ctx.fillText('← 轨道随盘转动流过激光点', w - 172, trackY0 + trackH + 12);

  ctx.fillStyle = '#0d1322';
  ctx.fillRect(0, sigY0, w, sigH);
  ctx.strokeStyle = '#232c46';
  ctx.strokeRect(0.5, sigY0 + 0.5, w - 1, sigH - 1);
  ctx.font = '10px sans-serif';
  ctx.fillStyle = '#5d6b8c';
  ctx.fillText('强(land)', 4, sigY0 + 12);
  ctx.fillText('弱(pit)', 4, sigY0 + sigH - 4);

  if (signalHistory.length > 1) {
    ctx.strokeStyle = '#57e389';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    const n = signalHistory.length;
    for (let i = 0; i < n; i++) {
      const x = w - (n - 1 - i) * (w / HISTORY_LEN);
      const y = sigY0 + 8 + (1 - signalHistory[i]) * (sigH - 16);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.lineWidth = 1;
  }
}

// ---------------- 比特流 & 解码 ----------------
let lastShownBit = -1;
let bitText = '';
function pushBits(toBit) {
  const start = lastShownBit + 1;
  for (let b = start; b <= toBit; b++) {
    const bi = ((b % N_BITS) + N_BITS) % N_BITS;
    bitText += bits[bi];
    if (bitText.length > 48) bitText = bitText.slice(-48);
    if (state.stage === 3) {
      const pix = bi % FRAME_BITS;
      if (pix === 0) frameCount++;
      frameBuf[pix] = bits[bi];
      scanPos = pix;
    }
  }
  if (toBit >= start) {
    lastShownBit = toBit;
    bitstreamEl.textContent = bitText;
    if (state.stage === 3 && scanPos >= 0) {
      const row = Math.floor(scanPos / IMG_W) + 1;
      decodeStatus.textContent = `第 ${frameCount} 帧 · 正在扫描第 ${row}/16 行`;
    }
  }
}

// ---------------- 层标签投影 ----------------
const _v = new THREE.Vector3();
function updateLayerLabels() {
  const wrap = document.getElementById('canvas-wrap');
  const rect = wrap.getBoundingClientRect();
  for (const L of layerInfo) {
    const el = document.getElementById(L.lbl);
    if (state.explode < 0.25) { el.style.display = 'none'; continue; }
    _v.set(DISC_R_OUT * 0.55, L.mesh.position.y, 0).applyMatrix4(spinGroup.matrixWorld);
    _v.project(camera);
    if (_v.z > 1) { el.style.display = 'none'; continue; }
    el.style.display = 'block';
    el.style.opacity = Math.min(1, (state.explode - 0.25) / 0.5);
    el.style.left = ((_v.x * 0.5 + 0.5) * rect.width + 14) + 'px';
    el.style.top = ((-_v.y * 0.5 + 0.5) * rect.height) + 'px';
  }
}

// ---------------- 主循环 ----------------
let lastBurnUpdated = 0;
let elapsed = 0;
const clock = new THREE.Clock();

function resize() {
  const wrap = document.getElementById('canvas-wrap');
  const w = wrap.clientWidth, h = wrap.clientHeight;
  if (canvas.width !== w || canvas.height !== h) {
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
}
window.addEventListener('resize', resize);

function bitAt(p) {
  const bi = ((Math.floor(p) % N_BITS) + N_BITS) % N_BITS;
  return bits[bi];
}

function animate() {
  requestAnimationFrame(animate);
  tick(Math.min(clock.getDelta(), 0.05));
}

function tick(dt) {
  resize();
  elapsed += dt;

  if (state.camLerp > 0 && state.camLerp < 1) {
    state.camLerp = Math.min(1, state.camLerp + dt / 1.1);
    const e = state.camLerp < 0.5 ? 2 * state.camLerp * state.camLerp : 1 - Math.pow(-2 * state.camLerp + 2, 2) / 2;
    camera.position.lerpVectors(state.camFrom, state.camTo, e);
    controls.target.lerpVectors(state.tgtFrom, state.tgtTo, e);
  }

  state.explode += (state.explodeTarget - state.explode) * Math.min(1, dt * 3);
  for (const L of layerInfo) {
    L.mesh.position.y = L.baseY + L.explodeY * state.explode;
  }
  pitMesh.position.y = layerData.position.y - 0.18;
  updateLayerLabels();

  const s = state.stage;
  sledGroup.visible = headGroup.visible = (s !== 0) || state.explode < 0.3;

  if (s === 0) {
    if (state.playing) spinGroup.rotation.y += dt * 0.25;
    setBeamPose('off', 0);
    return void render();
  }

  if (state.playing) state.progress += state.speed * dt;
  if (s === 1 && state.progress > N_BITS) state.progress = N_BITS;
  if ((s === 2 || s === 3) && state.progress > N_BITS) {
    state.progress -= N_BITS;
    lastShownBit -= N_BITS;
  }

  const bi = Math.min(Math.floor(state.progress), N_BITS - 1);
  const f = state.progress - bi;
  const bj = Math.min(bi + 1, N_BITS - 1);
  const th = bitTheta[bi] + (bitTheta[bj] - bitTheta[bi]) * f;
  const r = bitR[bi] + (bitR[bj] - bitR[bi]) * f;
  spinGroup.rotation.y = -th;
  headGroup.position.set(r, 0, 0);

  // 丝杆随进给旋转
  const screw = sledGroup.userData.screw;
  if (screw && state.playing) screw.rotation.x += dt * 3.5;

  // 转速表:恒线速度 CLV → 转速 = v / (2πr),内圈快外圈慢
  const v = state.speed * BIT_LEN;
  const revPerSec = v / (2 * Math.PI * r);
  hudRpm.textContent = revPerSec.toFixed(2) + ' 转/秒' + (s >= 2 ? ' ↓' : '');
  hudR.textContent = r.toFixed(2) + '(向外移动)';

  const sig = bitAt(state.progress) === 1 ? 0.12 : 1.0;

  if (s === 1) {
    state.burned = Math.floor(state.progress);
    let dirty = false;
    for (let i = lastBurnUpdated; i < pits.length; i++) {
      const p = pits[i];
      if (p.startBit > state.burned) break;
      const frac = Math.min(1, (state.burned - p.startBit + 1) / (p.endBit - p.startBit));
      setPitInstance(i, frac);
      dirty = true;
      if (frac >= 1) lastBurnUpdated = i + 1;
    }
    if (dirty) pitMesh.instanceMatrix.needsUpdate = true;
    const burning = bitAt(state.progress) === 1;
    setBeamPose('burn', 0);
    beamMat.opacity = burning ? 0.95 : 0.18;
    spot.material.opacity = burning ? 1 : 0.25;
    laserLight.intensity = burning ? 14 : 2;
  } else {
    setBeamPose('read', sig);
    spot.material.opacity = 1;
    // 聚焦伺服:物镜音圈马达微微浮动;循迹伺服:极小的横向纠偏抖动
    lensGlass.position.y = 2.18 + Math.sin(elapsed * 7) * 0.035;
    lensGlass.position.x = Math.sin(elapsed * 13) * 0.012;
    if (state.playing) {
      signalHistory.push(sig);
      if (signalHistory.length > HISTORY_LEN) signalHistory.shift();
    }
    pushBits(Math.floor(state.progress));
    if (s === 3) drawTV();
  }
  drawScope();
  render();
}

function render() {
  controls.update();
  renderer.render(scene, camera);
}

setStage(0);
resize();
animate();

// 调试接口(供自动化测试;不影响正常使用)
window.__dvd = {
  renderer, scene, camera, state, setStage, N_BITS, FRAMES,
  stepFrame(dtMs = 33) { tick(dtMs / 1000); },
  readCenterPixels() {
    const gl = renderer.getContext();
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const px = new Uint8Array(4 * 9);
    gl.readPixels(w >> 1, h >> 1, 3, 3, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return Array.from(px.slice(0, 12));
  },
};
