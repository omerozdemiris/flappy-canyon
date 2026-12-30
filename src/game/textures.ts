import * as THREE from 'three';
import { fbm2, hash2, mulberry32, tileableFbm2 } from './noise';

export interface ProceduralTextureSet {
  rockMap: THREE.CanvasTexture;
  rockBump: THREE.CanvasTexture;
  rockRough: THREE.CanvasTexture;
  pipeMap: THREE.CanvasTexture;
  pipeBump: THREE.CanvasTexture;
  pipeRough: THREE.CanvasTexture;
  ironMap: THREE.CanvasTexture;
  ironBump: THREE.CanvasTexture;
  featherMap: THREE.CanvasTexture;
  featherAlpha: THREE.CanvasTexture;
  fluffShellMap: THREE.CanvasTexture;
  fernMap: THREE.CanvasTexture;
  broadleafMap: THREE.CanvasTexture;
  bushClusterMap: THREE.CanvasTexture;
  sakuraClusterMap: THREE.CanvasTexture;
  barkMap: THREE.CanvasTexture;
  barkBump: THREE.CanvasTexture;
  woodRingMap: THREE.CanvasTexture;
  brickMap: THREE.CanvasTexture;
  brickBump: THREE.CanvasTexture;
  brickRough: THREE.CanvasTexture;
  soilMap: THREE.CanvasTexture;
  soilBump: THREE.CanvasTexture;
  soilRough: THREE.CanvasTexture;
  concreteMap: THREE.CanvasTexture;
  concreteBump: THREE.CanvasTexture;
  hazardMap: THREE.CanvasTexture;
  vineMap: THREE.CanvasTexture;
  blossomMap: THREE.CanvasTexture;
  mistMap: THREE.CanvasTexture;
  waterfallMap: THREE.CanvasTexture;
  foamMap: THREE.CanvasTexture;
  godRayMap: THREE.CanvasTexture;
  envMap: THREE.Texture;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

let targetAnisotropy = 4;

function configureTex(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  srgb = true,
  wrap: THREE.Wrapping = THREE.RepeatWrapping
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = wrap;
  tex.wrapT = wrap;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = targetAnisotropy;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildRockTextures() {
  const size = 512;
  const [cMap, ctxMap] = makeCanvas(size, size);
  const [cBump, ctxBump] = makeCanvas(size, size);
  const [cRough, ctxRough] = makeCanvas(size, size);

  const imgMap = ctxMap.createImageData(size, size);
  const imgBump = ctxBump.createImageData(size, size);
  const imgRough = ctxRough.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Sedimentary horizontal strata warped by tileable fBM
      const warp = tileableFbm2(u, v, 4, 4) * 0.14;
      const strata = Math.sin((v + warp) * Math.PI * 18) * 0.5 + 0.5;
      const nBig = tileableFbm2(u, v, 5, 5);
      const nMid = tileableFbm2(u, v, 12, 4);
      const nFine = tileableFbm2(u, v, 32, 3);
      // Cracks / crevices
      const crackRaw = Math.abs(tileableFbm2(u, v, 8, 4) * 2 - 1);
      const crack = Math.pow(Math.min(1, crackRaw * 3.8), 0.45);
      // Moss patches on upper-facing micro-ledges
      const mossNoise = tileableFbm2(u + 0.37, v + 0.19, 6, 4);
      const mossMask = Math.max(0, Math.min(1, (mossNoise - 0.53) * 4.5 * (0.45 + 0.55 * strata)));
      // Wet vertical water streaks
      const streak = Math.max(
        0,
        Math.min(1, tileableFbm2(u * 2.5, v * 0.5, 6, 3) - 0.42) * 2.2
      );

      const h = (nBig * 0.48 + strata * 0.22 + nMid * 0.2 + nFine * 0.1) * (0.35 + 0.65 * crack);
      const rockTone = 62 + h * 112;
      const warm = (nMid - 0.5) * 24;

      // Base warm limestone / slate grey-brown rock
      let r = rockTone + warm * 0.7;
      let g = rockTone + 4 + warm * 0.35;
      let b = rockTone - 2 - warm * 0.25;

      // Crevice darkening
      const ao = 0.42 + 0.58 * crack;
      r *= ao;
      g *= ao;
      b *= ao;

      // Blend rich jungle moss & lichen
      r = r * (1 - mossMask) + (42 + nFine * 36) * mossMask;
      g = g * (1 - mossMask) + (96 + nMid * 58) * mossMask;
      b = b * (1 - mossMask) + (34 + nFine * 22) * mossMask;

      // Subtle wet darkening
      const wet = streak * 0.38;
      r *= 1 - wet * 0.55;
      g *= 1 - wet * 0.48;
      b *= 1 - wet * 0.42;

      const idx = (y * size + x) * 4;
      imgMap.data[idx] = Math.max(0, Math.min(255, r));
      imgMap.data[idx + 1] = Math.max(0, Math.min(255, g));
      imgMap.data[idx + 2] = Math.max(0, Math.min(255, b));
      imgMap.data[idx + 3] = 255;

      const bv = Math.max(0, Math.min(255, h * 255));
      imgBump.data[idx] = bv;
      imgBump.data[idx + 1] = bv;
      imgBump.data[idx + 2] = bv;
      imgBump.data[idx + 3] = 255;

      // Wet streaks gleam; dry limestone & moss stay matte
      const rough = Math.max(0.24, Math.min(0.96, 0.84 - streak * 0.46 + mossMask * 0.14 - crack * 0.08));
      const rv = Math.round(rough * 255);
      imgRough.data[idx] = rv;
      imgRough.data[idx + 1] = rv;
      imgRough.data[idx + 2] = rv;
      imgRough.data[idx + 3] = 255;
    }
  }
  ctxMap.putImageData(imgMap, 0, 0);
  ctxBump.putImageData(imgBump, 0, 0);
  ctxRough.putImageData(imgRough, 0, 0);

  return {
    rockMap: configureTex(cMap, 2, 2, true),
    rockBump: configureTex(cBump, 2, 2, false),
    rockRough: configureTex(cRough, 2, 2, false),
  };
}

function buildPipeTextures() {
  const size = 512;
  const [cMap, ctxMap] = makeCanvas(size, size);
  const [cBump, ctxBump] = makeCanvas(size, size);
  const [cRough, ctxRough] = makeCanvas(size, size);
  const rng = mulberry32(4217);

  const imgMap = ctxMap.createImageData(size, size);
  const imgBump = ctxBump.createImageData(size, size);
  const imgRough = ctxRough.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Cast-iron orange-peel grain & industrial enamel depth
      const pit = tileableFbm2(u, v, 24, 4);
      const grain = tileableFbm2(u, v, 64, 2);
      const macro = tileableFbm2(u, v, 5, 4);
      // Slight vertical water condensation streaks
      const streak = Math.max(0, tileableFbm2(u, v * 0.25, 10, 3) - 0.54) * 2.5;
      // Brushed micro-wear revealing faint iron patina
      const chip = Math.max(0, (tileableFbm2(u + 0.12, v + 0.61, 14, 4) - 0.72) * 5.2);
      const seam =
        Math.abs(u - 0.5) < 0.006 ? 1 - Math.abs(u - 0.5) / 0.006 : 0;

      // Iconic glossy deep emerald-green painted cast iron
      let r = 16 + macro * 18 + pit * 10;
      let g = 138 + macro * 42 + pit * 14 - seam * 18;
      let b = 48 + macro * 22 + pit * 8;

      // Subtle darker patina / exposed iron near tiny wear chips
      const chipMix = Math.min(0.65, chip * 0.85);
      r = r * (1 - chipMix) + 52 * chipMix;
      g = g * (1 - chipMix) + 60 * chipMix;
      b = b * (1 - chipMix) + 54 * chipMix;

      // Slight darkening along condensation streaks (wet enamel looks richer)
      r *= 1 - streak * 0.18;
      g *= 1 - streak * 0.14;
      b *= 1 - streak * 0.12;

      const idx = (y * size + x) * 4;
      imgMap.data[idx] = Math.max(0, Math.min(255, r));
      imgMap.data[idx + 1] = Math.max(0, Math.min(255, g));
      imgMap.data[idx + 2] = Math.max(0, Math.min(255, b));
      imgMap.data[idx + 3] = 255;

      const bump = 120 + (pit - 0.5) * 90 + (grain - 0.5) * 45 + seam * 55 - chipMix * 60;
      const bv = Math.max(0, Math.min(255, bump));
      imgBump.data[idx] = bv;
      imgBump.data[idx + 1] = bv;
      imgBump.data[idx + 2] = bv;
      imgBump.data[idx + 3] = 255;

      // Glossy enamel; even glossier along wet condensation streaks; rougher on worn iron chips
      const rough = Math.max(0.11, Math.min(0.75, 0.27 - streak * 0.15 + chipMix * 0.36 + (pit - 0.5) * 0.08));
      const rv = Math.round(rough * 255);
      imgRough.data[idx] = rv;
      imgRough.data[idx + 1] = rv;
      imgRough.data[idx + 2] = rv;
      imgRough.data[idx + 3] = 255;
    }
  }
  ctxMap.putImageData(imgMap, 0, 0);
  ctxBump.putImageData(imgBump, 0, 0);
  ctxRough.putImageData(imgRough, 0, 0);

  // Add sparkling condensation water droplets on bump & gloss map
  for (let i = 0; i < 160; i++) {
    const dx = rng() * size;
    const dy = rng() * size;
    const dr = 1.5 + rng() * 3.8;

    const grad = ctxBump.createRadialGradient(dx, dy, 0, dx, dy, dr);
    grad.addColorStop(0, 'rgba(255,255,255,0.85)');
    grad.addColorStop(1, 'rgba(128,128,128,0)');
    ctxBump.fillStyle = grad;
    ctxBump.beginPath();
    ctxBump.arc(dx, dy, dr, 0, Math.PI * 2);
    ctxBump.fill();

    ctxRough.fillStyle = 'rgba(20,20,20,0.9)';
    ctxRough.beginPath();
    ctxRough.arc(dx, dy, dr * 0.85, 0, Math.PI * 2);
    ctxRough.fill();

    // Subtle specular highlight tint on droplet
    ctxMap.fillStyle = 'rgba(220,255,235,0.16)';
    ctxMap.beginPath();
    ctxMap.arc(dx - dr * 0.2, dy - dr * 0.2, dr * 0.45, 0, Math.PI * 2);
    ctxMap.fill();
  }

  return {
    pipeMap: configureTex(cMap, 1, 2, true),
    pipeBump: configureTex(cBump, 1, 2, false),
    pipeRough: configureTex(cRough, 1, 2, false),
  };
}

function buildDarkIronTextures() {
  const size = 256;
  const [cMap, ctxMap] = makeCanvas(size, size);
  const [cBump, ctxBump] = makeCanvas(size, size);
  const imgMap = ctxMap.createImageData(size, size);
  const imgBump = ctxBump.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const n = tileableFbm2(u, v, 16, 4);
      const fine = tileableFbm2(u, v, 48, 2);
      const rust = Math.max(0, (tileableFbm2(u + 0.4, v + 0.2, 8, 4) - 0.62) * 3.2);
      const base = 46 + n * 42 + fine * 14;
      const idx = (y * size + x) * 4;
      imgMap.data[idx] = Math.min(255, base * (1 - rust) + 98 * rust);
      imgMap.data[idx + 1] = Math.min(255, base * (1 - rust) + 54 * rust);
      imgMap.data[idx + 2] = Math.min(255, (base + 5) * (1 - rust) + 36 * rust);
      imgMap.data[idx + 3] = 255;

      const bv = Math.min(255, Math.max(0, 110 + (n - 0.5) * 120 + (fine - 0.5) * 50));
      imgBump.data[idx] = bv;
      imgBump.data[idx + 1] = bv;
      imgBump.data[idx + 2] = bv;
      imgBump.data[idx + 3] = 255;
    }
  }
  ctxMap.putImageData(imgMap, 0, 0);
  ctxBump.putImageData(imgBump, 0, 0);

  return {
    ironMap: configureTex(cMap, 2, 2, true),
    ironBump: configureTex(cBump, 2, 2, false),
  };
}

function buildFeatherTextures() {
  const w = 256;
  const h = 512;
  const [cMap, ctxMap] = makeCanvas(w, h);
  const [cAlpha, ctxAlpha] = makeCanvas(w, h);

  ctxAlpha.fillStyle = '#000';
  ctxAlpha.fillRect(0, 0, w, h);

  // Warm golden feather color base
  const bgGrad = ctxMap.createLinearGradient(0, h, 0, 0);
  bgGrad.addColorStop(0, '#f3a414');
  bgGrad.addColorStop(0.28, '#ffc524');
  bgGrad.addColorStop(0.75, '#ffe04d');
  bgGrad.addColorStop(1, '#fff08a');
  ctxMap.fillStyle = bgGrad;
  ctxMap.fillRect(0, 0, w, h);

  const cx = w * 0.5;
  const rng = mulberry32(991);

  // Draw dense individual feathery barbs fanning out from central shaft (rachis)
  for (let i = 0; i < 480; i++) {
    const t = i / 480; // 0 = base (bottom), 1 = tip (top)
    const y0 = h * (0.97 - t * 0.90);
    // Fuller, rounder plush canary plume silhouette (soft rounded tips instead of sharp spikes!)
    const widthProfile =
      t < 0.16
        ? 0.36 + (t / 0.16) * 0.62
        : Math.pow(Math.sin(Math.pow((t - 0.04) / 0.96, 0.72) * Math.PI), 0.68);
    const maxLen = w * 0.49 * Math.max(0.12, widthProfile);

    for (const side of [-1, 1]) {
      const len = maxLen * (0.86 + rng() * 0.22);
      const lift = (0.38 + t * 0.28) * len;
      const x1 = cx + side * len;
      const y1 = y0 - lift;
      const cpx = cx + side * len * 0.55;
      const cpy = y0 - lift * 0.25;

      // Tiny barb splits for ultra-crisp feathered edge
      const gapSkip = t < 0.22 ? 0.5 : rng() > 0.12 ? 1.0 : 0.35;
      const lum = Math.floor(215 + rng() * 40);
      ctxAlpha.strokeStyle = `rgba(${lum},${lum},${lum},${0.78 * gapSkip})`;
      ctxAlpha.lineWidth = t < 0.22 ? 2.4 : 1.7 + rng() * 1.1;
      ctxAlpha.beginPath();
      ctxAlpha.moveTo(cx, y0);
      ctxAlpha.quadraticCurveTo(cpx, cpy, x1, y1);
      ctxAlpha.stroke();

      // Color shading across barbs: deeper golden near base/shaft, sunlit canary yellow outward
      const shade = rng();
      const r = Math.round(248 + shade * 7);
      const g = Math.round(176 + t * 48 + shade * 24);
      const b = Math.round(18 + t * 52 + shade * 30);
      ctxMap.strokeStyle = `rgba(${r},${g},${b},0.9)`;
      ctxMap.lineWidth = 2.0 + rng() * 1.2;
      ctxMap.beginPath();
      ctxMap.moveTo(cx, y0);
      ctxMap.quadraticCurveTo(cpx, cpy, x1, y1);
      ctxMap.stroke();
    }
  }

  // Soft downy central core opacity (fuller soft rounded tip!)
  const coreGrad = ctxAlpha.createLinearGradient(0, h, 0, 0);
  coreGrad.addColorStop(0, 'rgba(255,255,255,0.94)');
  coreGrad.addColorStop(0.76, 'rgba(255,255,255,0.96)');
  coreGrad.addColorStop(0.92, 'rgba(255,255,255,0.72)');
  coreGrad.addColorStop(1, 'rgba(255,255,255,0.0)');
  ctxAlpha.fillStyle = coreGrad;
  ctxAlpha.beginPath();
  ctxAlpha.ellipse(cx, h * 0.50, w * 0.29, h * 0.44, 0, 0, Math.PI * 2);
  ctxAlpha.fill();

  // Rachis (central golden-ivory quill shaft)
  const shaftGrad = ctxMap.createLinearGradient(0, h, 0, 0);
  shaftGrad.addColorStop(0, '#ffe9a8');
  shaftGrad.addColorStop(0.6, '#fff2b8');
  shaftGrad.addColorStop(1, '#ffd452');
  ctxMap.strokeStyle = shaftGrad;
  ctxMap.lineWidth = 6.5;
  ctxMap.lineCap = 'round';
  ctxMap.beginPath();
  ctxMap.moveTo(cx, h * 0.98);
  ctxMap.lineTo(cx, h * 0.08);
  ctxMap.stroke();

  return {
    featherMap: configureTex(cMap, 1, 1, true, THREE.ClampToEdgeWrapping),
    featherAlpha: configureTex(cAlpha, 1, 1, false, THREE.ClampToEdgeWrapping),
  };
}

/** High-density tileable texture for shell-based volumetric golden fluff on the bird! */
function buildFluffShellTexture() {
  const size = 256;
  const [c, ctx] = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const rng = mulberry32(314159);

  // R = strand height (0..255), G = strand density mask, B = color variation, A = alpha
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = 10;
    img.data[i + 1] = 20;
    img.data[i + 2] = 128;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);

  // Stamp hundreds of overlapping soft downy tuft hairs (toroidally wrapped for seamless UVs)
  const tufts = 2850;
  for (let i = 0; i < tufts; i++) {
    const x = rng() * size;
    const y = rng() * size;
    // Height value: varied so higher shells get wispy airy tufts instead of solid spheres
    const height = Math.pow(rng(), 0.68);
    const radius = 1.8 + rng() * 3.8 * (1.15 - height * 0.52);
    const tone = 90 + rng() * 165;
    const hByte = Math.round(60 + height * 195);
    const dByte = Math.round(140 + rng() * 115);

    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const px = x + ox * size;
        const py = y + oy * size;
        if (px < -10 || px > size + 10 || py < -10 || py > size + 10) continue;
        const g = ctx.createRadialGradient(px, py, 0, px, py, radius);
        g.addColorStop(0, `rgba(${hByte},${dByte},${Math.round(tone)},1)`);
        g.addColorStop(1, `rgba(${hByte},0,${Math.round(tone)},0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(px, py, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  const tex = configureTex(c, 5.5, 4.5, false, THREE.RepeatWrapping);
  return tex;
}

function buildFernTexture() {
  const w = 256;
  const h = 512;
  const [c, ctx] = makeCanvas(w, h);
  ctx.clearRect(0, 0, w, h);

  // Central stem
  ctx.strokeStyle = '#2d681c';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(w * 0.5, h);
  ctx.quadraticCurveTo(w * 0.48, h * 0.45, w * 0.5, h * 0.04);
  ctx.stroke();

  const rng = mulberry32(7721);
  const pairs = 22;
  for (let i = 0; i < pairs; i++) {
    const t = i / (pairs - 1);
    const y = h * (0.94 - t * 0.87);
    const taper = Math.sin(Math.pow(1 - t * 0.92, 0.85) * Math.PI * 0.86);
    const len = w * 0.46 * Math.max(0.16, taper);
    const bw = 11 + (1 - t) * 10;

    for (const side of [-1, 1]) {
      const tipX = w * 0.5 + side * len;
      const tipY = y - len * (0.28 + t * 0.14);
      const grad = ctx.createLinearGradient(w * 0.5, y, tipX, tipY);
      const gBase = 95 + Math.round(rng() * 35);
      grad.addColorStop(0, `rgb(32, ${gBase}, 20)`);
      grad.addColorStop(0.65, `rgb(68, ${gBase + 58}, 28)`);
      grad.addColorStop(1, `rgb(112, ${gBase + 82}, 38)`);
      ctx.fillStyle = grad;

      ctx.beginPath();
      ctx.moveTo(w * 0.5, y + bw * 0.2);
      ctx.quadraticCurveTo(w * 0.5 + side * len * 0.48, y - bw * 0.95, tipX, tipY);
      ctx.quadraticCurveTo(w * 0.5 + side * len * 0.48, y + bw * 0.35, w * 0.5, y + bw * 0.5);
      ctx.closePath();
      ctx.fill();

      // Delicate mid-vein highlight
      ctx.strokeStyle = 'rgba(170, 225, 92, 0.32)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(w * 0.5, y + bw * 0.25);
      ctx.lineTo(tipX * 0.92 + w * 0.04, tipY + 2);
      ctx.stroke();
    }
  }

  return configureTex(c, 1, 1, true, THREE.ClampToEdgeWrapping);
}

function buildBroadleafTexture() {
  const w = 256;
  const h = 384;
  const [c, ctx] = makeCanvas(w, h);
  ctx.clearRect(0, 0, w, h);

  // Stalk
  ctx.strokeStyle = '#255b18';
  ctx.lineWidth = 8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(w * 0.5, h);
  ctx.lineTo(w * 0.5, h * 0.72);
  ctx.stroke();

  // Lush glossy tropical heart/monstera leaf silhouette
  const grad = ctx.createLinearGradient(w * 0.15, h * 0.8, w * 0.85, h * 0.08);
  grad.addColorStop(0, '#185418');
  grad.addColorStop(0.45, '#2b8a24');
  grad.addColorStop(0.85, '#59b532');
  grad.addColorStop(1, '#79cc3e');
  ctx.fillStyle = grad;

  ctx.beginPath();
  ctx.moveTo(w * 0.5, h * 0.82);
  ctx.bezierCurveTo(w * 0.06, h * 0.78, w * 0.04, h * 0.3, w * 0.5, h * 0.04);
  ctx.bezierCurveTo(w * 0.96, h * 0.3, w * 0.94, h * 0.78, w * 0.5, h * 0.82);
  ctx.closePath();
  ctx.fill();

  // Subtle monstera fenestrations (cutout side splits) for authentic jungle silhouette
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 4; i++) {
    const y = h * (0.24 + i * 0.12);
    const depth = 36 + (i % 2) * 14;
    ctx.beginPath();
    ctx.ellipse(w * 0.1, y, depth, 6.5, 0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(w * 0.9, y + 12, depth, 6.5, -0.25, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Crisp light-lime midrib and arching lateral veins
  ctx.strokeStyle = 'rgba(182, 238, 102, 0.55)';
  ctx.lineWidth = 4.2;
  ctx.beginPath();
  ctx.moveTo(w * 0.5, h * 0.82);
  ctx.lineTo(w * 0.5, h * 0.07);
  ctx.stroke();

  ctx.lineWidth = 1.9;
  for (let i = 0; i < 7; i++) {
    const y = h * (0.72 - i * 0.088);
    const span = (1 - Math.abs(i - 2.6) / 4.2) * w * 0.34;
    ctx.beginPath();
    ctx.moveTo(w * 0.5, y);
    ctx.quadraticCurveTo(w * 0.5 - span * 0.5, y - 16, w * 0.5 - span, y - 34);
    ctx.moveTo(w * 0.5, y);
    ctx.quadraticCurveTo(w * 0.5 + span * 0.5, y - 16, w * 0.5 + span, y - 34);
    ctx.stroke();
  }

  return configureTex(c, 1, 1, true, THREE.ClampToEdgeWrapping);
}

function buildBushClusterTexture() {
  const size = 256;
  const [c, ctx] = makeCanvas(size, size);
  ctx.clearRect(0, 0, size, size);
  const rng = mulberry32(6142);

  // Build dense layered tropical leaf bouquet (dark interior AO -> vivid emerald mid -> sunlit lime tips!)
  const layers = 88;
  for (let i = 0; i < layers; i++) {
    const t = i / layers; // 0 = deep shaded inner leaves, 1 = sunlit outer leaves
    const angle = rng() * Math.PI * 2;
    const dist = Math.sqrt(rng()) * (size * 0.34);
    const lx = size * 0.5 + Math.cos(angle) * dist;
    const ly = size * 0.5 + Math.sin(angle) * dist - t * 14;
    const leafLen = 24 + rng() * 24 - t * 5;
    const leafWid = 11 + rng() * 10;

    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(angle + (rng() - 0.5) * 1.1);

    const r = Math.round(14 + t * 54 + rng() * 20);
    const g = Math.round(52 + t * 116 + rng() * 34);
    const b = Math.round(12 + t * 24 + rng() * 12);
    const lg = ctx.createLinearGradient(-leafLen * 0.5, 0, leafLen * 0.5, 0);
    lg.addColorStop(0, `rgb(${Math.max(8, r - 14)}, ${Math.max(28, g - 28)}, ${Math.max(6, b - 6)})`);
    lg.addColorStop(1, `rgb(${Math.min(200, r + 26)}, ${Math.min(235, g + 34)}, ${Math.min(100, b + 14)})`);
    ctx.fillStyle = lg;

    ctx.beginPath();
    ctx.moveTo(-leafLen * 0.55, 0);
    ctx.quadraticCurveTo(0, -leafWid, leafLen * 0.65, 0);
    ctx.quadraticCurveTo(0, leafWid, -leafLen * 0.55, 0);
    ctx.closePath();
    ctx.fill();

    // Crisp leaf mid-vein highlight on outer sunlit leaves
    if (t > 0.38) {
      ctx.strokeStyle = 'rgba(195, 245, 118, 0.36)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(-leafLen * 0.42, 0);
      ctx.lineTo(leafLen * 0.48, 0);
      ctx.stroke();
    }
    ctx.restore();
  }

  return configureTex(c, 1, 1, true, THREE.ClampToEdgeWrapping);
}

function buildSakuraClusterTexture() {
  const size = 256;
  const [c, ctx] = makeCanvas(size, size);
  ctx.clearRect(0, 0, size, size);
  const rng = mulberry32(9201);

  // Subtle dark gnarled cherry branch stems underneath blossoms
  ctx.strokeStyle = '#472a2a';
  ctx.lineWidth = 4.5;
  ctx.lineCap = 'round';
  for (let b = 0; b < 5; b++) {
    const a = (b / 5) * Math.PI * 2 + 0.3;
    ctx.beginPath();
    ctx.moveTo(size * 0.5, size * 0.55);
    ctx.quadraticCurveTo(
      size * 0.5 + Math.cos(a + 0.25) * 44,
      size * 0.5 + Math.sin(a + 0.25) * 44,
      size * 0.5 + Math.cos(a) * 86,
      size * 0.5 + Math.sin(a) * 86
    );
    ctx.stroke();
  }

  // Dense layered cherry blossoms (deep rose core -> sakura pink -> luminous sunlit blush white!)
  const count = 95;
  for (let i = 0; i < count; i++) {
    const t = i / count;
    const angle = rng() * Math.PI * 2;
    const dist = Math.sqrt(rng()) * (size * 0.36);
    const cx = size * 0.5 + Math.cos(angle) * dist;
    const cy = size * 0.5 + Math.sin(angle) * dist - t * 12;
    const pr = 9 + rng() * 10 - t * 1.5;

    const r = Math.round(218 + t * 37);
    const g = Math.round(86 + t * 126 + rng() * 18);
    const b = Math.round(136 + t * 88 + rng() * 16);
    const petalCol = `rgb(${Math.min(255, r)}, ${Math.min(242, g)}, ${Math.min(245, b)})`;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rng() * Math.PI);
    ctx.fillStyle = petalCol;
    for (let p = 0; p < 5; p++) {
      const pa = (p / 5) * Math.PI * 2;
      ctx.save();
      ctx.rotate(pa);
      ctx.beginPath();
      ctx.ellipse(pr * 0.55, 0, pr * 0.58, pr * 0.4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    if (t > 0.35) {
      ctx.fillStyle = t > 0.72 ? '#ffe994' : '#e04f7c';
      ctx.beginPath();
      ctx.arc(0, 0, pr * 0.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  return configureTex(c, 1, 1, true, THREE.ClampToEdgeWrapping);
}

function buildBarkTextures() {
  const size = 512;
  const [cMap, ctxMap] = makeCanvas(size, size);
  const [cBump, ctxBump] = makeCanvas(size, size);
  const imgMap = ctxMap.createImageData(size, size);
  const imgBump = ctxBump.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Deep vertical furrowed tree-bark plates warped organically
      const warp = tileableFbm2(u, v * 0.5, 5, 4) * 0.08;
      const furrow = Math.sin((u + warp) * Math.PI * 26) * 0.5 + 0.5;
      const ridge = Math.pow(furrow, 0.75);
      const fiber = tileableFbm2(u * 2.0, v * 0.4, 14, 4);
      const crack = tileableFbm2(u * 1.5 + 0.31, v * 0.35 + 0.14, 10, 3);
      const moss = Math.max(0, (tileableFbm2(u + 0.62, v + 0.28, 6, 4) - 0.58) * 3.2);

      const h = ridge * 0.52 + fiber * 0.34 + crack * 0.14;
      // Rich dark cedar-walnut ancient bark with mossy crevice hints
      let r = 46 + h * 68;
      let g = 30 + h * 46;
      let b = 22 + h * 30;
      const ao = 0.48 + 0.52 * ridge;
      r *= ao;
      g *= ao;
      b *= ao;

      // Subtle forest moss clinging in damp bark grooves
      const mm = Math.min(0.75, moss * (1 - ridge * 0.5));
      r = r * (1 - mm) + 46 * mm;
      g = g * (1 - mm) + 96 * mm;
      b = b * (1 - mm) + 32 * mm;

      const idx = (y * size + x) * 4;
      imgMap.data[idx] = Math.max(0, Math.min(255, r));
      imgMap.data[idx + 1] = Math.max(0, Math.min(255, g));
      imgMap.data[idx + 2] = Math.max(0, Math.min(255, b));
      imgMap.data[idx + 3] = 255;

      const bv = Math.max(0, Math.min(255, h * 255));
      imgBump.data[idx] = bv;
      imgBump.data[idx + 1] = bv;
      imgBump.data[idx + 2] = bv;
      imgBump.data[idx + 3] = 255;
    }
  }
  ctxMap.putImageData(imgMap, 0, 0);
  ctxBump.putImageData(imgBump, 0, 0);

  return {
    barkMap: configureTex(cMap, 1.5, 2, true),
    barkBump: configureTex(cBump, 1.5, 2, false),
  };
}

function buildWoodRingTexture() {
  const size = 512;
  const [c, ctx] = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x / size - 0.5) * 2;
      const dy = (y / size - 0.5) * 2;
      const rNorm = Math.sqrt(dx * dx + dy * dy);
      const ang = Math.atan2(dy, dx);
      const wobble = fbm2(dx * 2.4 + 4.1, dy * 2.4 + 1.9, 4) * 0.14;
      const ringVal = Math.sin((rNorm + wobble) * Math.PI * 22) * 0.5 + 0.5;
      const fine = fbm2(dx * 8.0 + 2.2, dy * 8.0 + 5.7, 3);
      const radialCrack = Math.pow(
        Math.max(0, Math.sin(ang * 5.0 + wobble * 4.0) * 0.5 + 0.5),
        28.0
      ) * Math.max(0, 1 - Math.abs(rNorm - 0.45) * 2.2);

      // Freshly sawn creamy honey sapwood -> deeper warm amber heartwood -> dark outer bark ring
      const heart = Math.max(0, 1 - rNorm * 1.45);
      const outerBark = Math.max(0, Math.min(1, (rNorm - 0.87) / 0.11));

      let r = 216 - ringVal * 46 - heart * 36 + (fine - 0.5) * 18;
      let g = 172 - ringVal * 44 - heart * 42 + (fine - 0.5) * 14;
      let b = 114 - ringVal * 34 - heart * 34 + (fine - 0.5) * 10;

      // Cracks & outer bark edge
      r *= 1 - radialCrack * 0.65;
      g *= 1 - radialCrack * 0.65;
      b *= 1 - radialCrack * 0.65;

      r = r * (1 - outerBark) + 52 * outerBark;
      g = g * (1 - outerBark) + 34 * outerBark;
      b = b * (1 - outerBark) + 22 * outerBark;

      const idx = (y * size + x) * 4;
      img.data[idx] = Math.max(0, Math.min(255, r));
      img.data[idx + 1] = Math.max(0, Math.min(255, g));
      img.data[idx + 2] = Math.max(0, Math.min(255, b));
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return configureTex(c, 1, 1, true, THREE.ClampToEdgeWrapping);
}

function buildVineTexture() {
  const w = 256;
  const h = 512;
  const [c, ctx] = makeCanvas(w, h);
  ctx.clearRect(0, 0, w, h);

  const rng = mulberry32(5512);
  // Three trailing botanical vines
  for (let v = 0; v < 3; v++) {
    const startX = w * (0.24 + v * 0.26);
    ctx.strokeStyle = '#255218';
    ctx.lineWidth = 4.2;
    ctx.beginPath();
    ctx.moveTo(startX, 0);
    const pts: Array<[number, number]> = [[startX, 0]];
    for (let s = 1; s <= 12; s++) {
      const sy = (s / 12) * h * (0.78 + rng() * 0.22);
      const sx = startX + Math.sin(s * 0.9 + v * 2.1) * 18;
      pts.push([sx, sy]);
      ctx.lineTo(sx, sy);
    }
    ctx.stroke();

    // Heart-shaped tropical leaves hanging from each vine node
    for (let s = 1; s < pts.length; s++) {
      const [lx, ly] = pts[s];
      for (let side of [-1, 1]) {
        if (rng() > 0.85) continue;
        const size = 18 + rng() * 20;
        const angle = side * (0.55 + rng() * 0.65) + 0.35;
        ctx.save();
        ctx.translate(lx, ly);
        ctx.rotate(angle);
        const lg = ctx.createLinearGradient(0, 0, 0, size);
        const g1 = 112 + Math.round(rng() * 44);
        lg.addColorStop(0, `rgb(36, ${g1}, 24)`);
        lg.addColorStop(1, `rgb(98, ${g1 + 64}, 34)`);
        ctx.fillStyle = lg;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.bezierCurveTo(size * 0.65, size * 0.2, size * 0.52, size * 0.85, 0, size * 1.15);
        ctx.bezierCurveTo(-size * 0.52, size * 0.85, -size * 0.65, size * 0.2, 0, 0);
        ctx.fill();
        ctx.restore();
      }
    }
  }
  return configureTex(c, 1, 1, true, THREE.ClampToEdgeWrapping);
}

function buildBlossomTexture() {
  const size = 256;
  const [c, ctx] = makeCanvas(size, size);
  ctx.clearRect(0, 0, size, size);
  const rng = mulberry32(8831);

  // Underlying leafy sprig
  for (let i = 0; i < 10; i++) {
    const a = rng() * Math.PI * 2;
    const d = 15 + rng() * 68;
    const x = size * 0.5 + Math.cos(a) * d;
    const y = size * 0.5 + Math.sin(a) * d;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.fillStyle = `rgb(${32 + Math.round(rng() * 35)}, ${110 + Math.round(rng() * 40)}, 28)`;
    ctx.beginPath();
    ctx.ellipse(0, 0, 26, 12, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Vivid tropical pink/coral/crimson flowers
  for (let f = 0; f < 16; f++) {
    const a = rng() * Math.PI * 2;
    const d = Math.sqrt(rng()) * 86;
    const cx = size * 0.5 + Math.cos(a) * d;
    const cy = size * 0.5 + Math.sin(a) * d;
    const petals = 5;
    const pr = 11 + rng() * 10;
    const pinkShift = rng();
    const color =
      pinkShift > 0.5
        ? `rgb(${235 + Math.round(rng() * 20)}, ${82 + Math.round(rng() * 48)}, ${138 + Math.round(rng() * 52)})`
        : `rgb(${235 + Math.round(rng() * 20)}, ${56 + Math.round(rng() * 42)}, ${78 + Math.round(rng() * 40)})`;
    for (let p = 0; p < petals; p++) {
      const pa = (p / petals) * Math.PI * 2 + rng() * 0.25;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(pa);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.ellipse(pr * 0.65, 0, pr * 0.65, pr * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = '#ffe159';
    ctx.beginPath();
    ctx.arc(cx, cy, pr * 0.24, 0, Math.PI * 2);
    ctx.fill();
  }

  return configureTex(c, 1, 1, true, THREE.ClampToEdgeWrapping);
}

function buildMistTexture() {
  const size = 256;
  const [c, ctx] = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x / size - 0.5) * 2;
      const dy = (y / size - 0.5) * 2;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const radial = Math.max(0, 1 - dist);
      const soft = radial * radial * (3 - 2 * radial);
      const n = fbm2((x / size) * 4.5 + 3.1, (y / size) * 4.5 + 1.7, 4);
      const a = Math.max(0, Math.min(1, soft * (0.45 + 0.78 * n)));
      const idx = (y * size + x) * 4;
      img.data[idx] = 242;
      img.data[idx + 1] = 250;
      img.data[idx + 2] = 252;
      img.data[idx + 3] = Math.round(a * 215);
    }
  }
  ctx.putImageData(img, 0, 0);
  return configureTex(c, 1, 1, true, THREE.ClampToEdgeWrapping);
}

function buildConcreteBuildingTextures() {
  const size = 512;
  const [cMap, ctxMap] = makeCanvas(size, size);
  const [cBump, ctxBump] = makeCanvas(size, size);
  const imgMap = ctxMap.createImageData(size, size);
  const imgBump = ctxBump.createImageData(size, size);

  const floors = 8;
  const bays = 6;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const fFrac = (v * floors) % 1;
    const fIdx = Math.floor(v * floors);
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const bFrac = (u * bays) % 1;
      const bIdx = Math.floor(u * bays);
      const grit = tileableFbm2(u, v, 20, 4);
      const grime = Math.max(0, tileableFbm2(u * 1.5, v * 0.4, 8, 3) - 0.5) * 1.8;

      // Open unfinished concrete floor slabs & structural columns vs dark recessed open bays!
      const isSlab = fFrac < 0.22;
      const isCol = bFrac < 0.14 || bFrac > 0.86;
      const isOpenBay = !isSlab && !isCol;

      let r: number;
      let g: number;
      let b: number;
      let bh: number;

      if (isOpenBay) {
        // Deep recessed unfinished interior with subtle concrete back columns & warm construction work lamps!
        const litRoll = hash2(bIdx * 5.3 + 2.1, fIdx * 9.7 + 1.4);
        const lit = litRoll > 0.80;
        const innerPillar = Math.abs(bFrac - 0.5) < 0.08;
        if (innerPillar) {
          r = 52 + grit * 20;
          g = 56 + grit * 20;
          b = 62 + grit * 18;
        } else if (lit) {
          const glowH = Math.exp(-Math.pow((fFrac - 0.62) / 0.28, 2));
          r = 46 + glowH * 195 + grit * 18;
          g = 42 + glowH * 145 + grit * 14;
          b = 38 + glowH * 72 + grit * 12;
        } else {
          r = 22 + grit * 14;
          g = 29 + grit * 16;
          b = 40 + grit * 18;
        }
        bh = innerPillar ? 95 : 28;
      } else {
        // Raw architectural poured concrete panels with tie-rod form holes & rainwater weathering
        const base = 122 + (grit - 0.5) * 32 - grime * 32;
        const seam = fFrac < 0.025 || Math.abs(bFrac - 0.5) < 0.01 ? 0.68 : 1.0;
        const tieRod =
          Math.abs((u * 24) % 1 - 0.5) < 0.06 && Math.abs((v * 24) % 1 - 0.5) < 0.06 ? 0.65 : 1.0;
        r = (base + 5) * seam * tieRod;
        g = (base + 2) * seam * tieRod;
        b = base * seam * tieRod;
        bh = 192 + (grit - 0.5) * 44;
      }

      const idx = (y * size + x) * 4;
      imgMap.data[idx] = Math.max(0, Math.min(255, r));
      imgMap.data[idx + 1] = Math.max(0, Math.min(255, g));
      imgMap.data[idx + 2] = Math.max(0, Math.min(255, b));
      imgMap.data[idx + 3] = 255;

      const bv = Math.max(0, Math.min(255, bh));
      imgBump.data[idx] = bv;
      imgBump.data[idx + 1] = bv;
      imgBump.data[idx + 2] = bv;
      imgBump.data[idx + 3] = 255;
    }
  }
  ctxMap.putImageData(imgMap, 0, 0);
  ctxBump.putImageData(imgBump, 0, 0);

  return {
    concreteMap: configureTex(cMap, 1, 2, true),
    concreteBump: configureTex(cBump, 1, 2, false),
  };
}

function buildHazardStripeTexture() {
  const size = 256;
  const [c, ctx] = makeCanvas(size, size);
  ctx.fillStyle = '#edb016';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#1f2226';
  const stripeW = 32;
  for (let i = -size; i < size * 2; i += stripeW * 2) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + stripeW, 0);
    ctx.lineTo(i + stripeW - size, size);
    ctx.lineTo(i - size, size);
    ctx.closePath();
    ctx.fill();
  }
  // Subtle industrial wear grit
  const rng = mulberry32(8421);
  for (let i = 0; i < 400; i++) {
    ctx.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.12)';
    ctx.fillRect(rng() * size, rng() * size, 2 + rng() * 3, 2 + rng() * 3);
  }
  return configureTex(c, 2, 1, true, THREE.RepeatWrapping);
}

function buildWaterfallTexture() {
  const size = 512;
  const [c, ctx] = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Rich multi-layered silk-and-foam cascade streaks (crisp rushing motion!)
      const edgeFade = Math.sin(u * Math.PI);
      const wide = tileableFbm2(u * 2.2, v * 0.45, 6, 4);
      const ribbons = tileableFbm2(u * 5.8 + 0.17, v * 0.85, 10, 4);
      const lace = tileableFbm2(u * 14.0 + 0.3, v * 2.2, 16, 3);
      const ridge = Math.pow(Math.max(0, 1 - Math.abs(ribbons - 0.5) * 3.0), 1.8);
      const foam = Math.pow(Math.max(0, wide * 0.42 + ribbons * 0.36 + lace * 0.24 + ridge * 0.28), 1.28);
      const alpha = Math.max(0, Math.min(1, (0.24 + foam * 0.96) * Math.pow(edgeFade, 0.48)));
      const idx = (y * size + x) * 4;
      // Crisp aquamarine translucency in thin streaks -> sparkling snowy white in dense froth!
      const whiteMix = Math.min(1, foam * 1.15);
      img.data[idx] = Math.round(135 + whiteMix * 120);
      img.data[idx + 1] = Math.round(215 + whiteMix * 40);
      img.data[idx + 2] = Math.round(230 + whiteMix * 25);
      img.data[idx + 3] = Math.round(alpha * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  return configureTex(c, 1, 2, true, THREE.RepeatWrapping);
}

function buildFoamRingTexture() {
  const size = 256;
  const [c, ctx] = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x / size - 0.5) * 2;
      const dy = (y / size - 0.5) * 2;
      const r = Math.sqrt(dx * dx + dy * dy);
      const n = fbm2((x / size) * 7.5 + 1.2, (y / size) * 7.5 + 4.3, 4);
      const ring = Math.exp(-Math.pow((r - 0.62) / (0.14 + n * 0.12), 2));
      const splash = Math.max(0, 1 - r) * Math.pow(n, 1.5) * 0.65;
      const a = Math.max(0, Math.min(1, ring * (0.65 + n * 0.6) + splash));
      const idx = (y * size + x) * 4;
      img.data[idx] = 235;
      img.data[idx + 1] = 252;
      img.data[idx + 2] = 255;
      img.data[idx + 3] = Math.round(a * 235);
    }
  }
  ctx.putImageData(img, 0, 0);
  return configureTex(c, 1, 1, true, THREE.ClampToEdgeWrapping);
}

function buildSewerBrickTextures() {
  const size = 512;
  const [cMap, ctxMap] = makeCanvas(size, size);
  const [cBump, ctxBump] = makeCanvas(size, size);
  const [cRough, ctxRough] = makeCanvas(size, size);

  const imgMap = ctxMap.createImageData(size, size);
  const imgBump = ctxBump.createImageData(size, size);
  const imgRough = ctxRough.createImageData(size, size);

  const rows = 12;
  const cols = 6;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const rowIdx = Math.floor(v * rows);
    const rv = (v * rows) % 1;
    const stagger = (rowIdx % 2) * 0.5;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const cu = ((u * cols + stagger) % 1 + 1) % 1;
      const colIdx = Math.floor(u * cols + stagger) % cols;

      // Recessed mortar joints
      const edgeU = Math.min(cu, 1 - cu);
      const edgeV = Math.min(rv, 1 - rv);
      const mortar = edgeU < 0.045 || edgeV < 0.095 ? 1.0 : 0.0;
      const bevel = Math.min(
        1,
        Math.min(Math.max(0, (edgeU - 0.045) / 0.04), Math.max(0, (edgeV - 0.095) / 0.07))
      );

      // Individual brick color & surface pitting variation
      const brickSeed = hash2(colIdx * 7.3 + 1.1, rowIdx * 13.7 + 2.9);
      const grit = tileableFbm2(u, v, 18, 4);
      const dampStreak = Math.max(0, tileableFbm2(u * 2.2, v * 0.4, 6, 3) - 0.46) * 2.1;
      const mossPatch = Math.max(0, (tileableFbm2(u + 0.25, v + 0.52, 7, 4) - 0.58) * 3.0);

      // Weathered slate-brown / muted brick masonry (clean contrast behind bright green pipes!)
      let r = 64 + brickSeed * 34 + (grit - 0.5) * 24;
      let g = 60 + brickSeed * 24 + (grit - 0.5) * 22;
      let b = 56 + brickSeed * 20 + (grit - 0.5) * 18;

      if (mortar > 0.5) {
        r = 34 + grit * 14;
        g = 38 + grit * 14;
        b = 34 + grit * 12;
      } else {
        const shade = 0.72 + 0.28 * bevel;
        r *= shade;
        g *= shade;
        b *= shade;
      }

      // Damp sewer moss & efflorescence streaks
      const mm = Math.min(0.75, mossPatch * (mortar > 0.5 ? 1.0 : 0.55));
      r = r * (1 - mm) + 34 * mm;
      g = g * (1 - mm) + 78 * mm;
      b = b * (1 - mm) + 36 * mm;

      const wet = Math.min(0.55, dampStreak * 0.45);
      r *= 1 - wet * 0.48;
      g *= 1 - wet * 0.42;
      b *= 1 - wet * 0.36;

      const idx = (y * size + x) * 4;
      imgMap.data[idx] = Math.max(0, Math.min(255, r));
      imgMap.data[idx + 1] = Math.max(0, Math.min(255, g));
      imgMap.data[idx + 2] = Math.max(0, Math.min(255, b));
      imgMap.data[idx + 3] = 255;

      const bh = mortar > 0.5 ? 25 + grit * 35 : 145 + bevel * 70 + (grit - 0.5) * 55;
      const bv = Math.max(0, Math.min(255, bh));
      imgBump.data[idx] = bv;
      imgBump.data[idx + 1] = bv;
      imgBump.data[idx + 2] = bv;
      imgBump.data[idx + 3] = 255;

      // Wet bricks gleam softly under tunnel lantern light!
      const rough = Math.max(0.22, Math.min(0.95, (mortar > 0.5 ? 0.92 : 0.68) - wet * 0.44 + mm * 0.14));
      const rByte = Math.round(rough * 255);
      imgRough.data[idx] = rByte;
      imgRough.data[idx + 1] = rByte;
      imgRough.data[idx + 2] = rByte;
      imgRough.data[idx + 3] = 255;
    }
  }
  ctxMap.putImageData(imgMap, 0, 0);
  ctxBump.putImageData(imgBump, 0, 0);
  ctxRough.putImageData(imgRough, 0, 0);

  return {
    brickMap: configureTex(cMap, 2, 2, true),
    brickBump: configureTex(cBump, 2, 2, false),
    brickRough: configureTex(cRough, 2, 2, false),
  };
}

function buildForestSoilTextures() {
  const size = 512;
  const [cMap, ctxMap] = makeCanvas(size, size);
  const [cBump, ctxBump] = makeCanvas(size, size);
  const [cRough, ctxRough] = makeCanvas(size, size);
  const rng = mulberry32(44881);

  const imgMap = ctxMap.createImageData(size, size);
  const imgBump = ctxBump.createImageData(size, size);
  const imgRough = ctxRough.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const macro = tileableFbm2(u, v, 5, 5);
      const clod = tileableFbm2(u, v, 14, 4);
      const grit = tileableFbm2(u, v, 36, 3);
      const mossMask = Math.max(0, Math.min(1, (tileableFbm2(u + 0.42, v + 0.17, 6, 4) - 0.48) * 3.1));
      const wetPatch = Math.max(0, Math.min(1, (tileableFbm2(u + 0.11, v + 0.71, 5, 3) - 0.46) * 2.5));

      // Rich organic dark forest loam & warm umber earth
      let r = 54 + macro * 42 + (clod - 0.5) * 28 + (grit - 0.5) * 18;
      let g = 38 + macro * 30 + (clod - 0.5) * 22 + (grit - 0.5) * 14;
      let b = 24 + macro * 18 + (clod - 0.5) * 14 + (grit - 0.5) * 10;

      // Soft mossy forest floor carpets
      r = r * (1 - mossMask * 0.78) + (34 + grit * 26) * (mossMask * 0.78);
      g = g * (1 - mossMask * 0.78) + (88 + clod * 42) * (mossMask * 0.78);
      b = b * (1 - mossMask * 0.78) + (28 + grit * 18) * (mossMask * 0.78);

      // Dark moist damp earth patches near river
      r *= 1 - wetPatch * 0.36;
      g *= 1 - wetPatch * 0.32;
      b *= 1 - wetPatch * 0.28;

      const idx = (y * size + x) * 4;
      imgMap.data[idx] = Math.max(0, Math.min(255, r));
      imgMap.data[idx + 1] = Math.max(0, Math.min(255, g));
      imgMap.data[idx + 2] = Math.max(0, Math.min(255, b));
      imgMap.data[idx + 3] = 255;

      const bh = 85 + macro * 70 + clod * 65 + grit * 35;
      const bv = Math.max(0, Math.min(255, bh));
      imgBump.data[idx] = bv;
      imgBump.data[idx + 1] = bv;
      imgBump.data[idx + 2] = bv;
      imgBump.data[idx + 3] = 255;

      const rough = Math.max(0.28, Math.min(0.98, 0.9 - wetPatch * 0.48 + mossMask * 0.1));
      const rv = Math.round(rough * 255);
      imgRough.data[idx] = rv;
      imgRough.data[idx + 1] = rv;
      imgRough.data[idx + 2] = rv;
      imgRough.data[idx + 3] = 255;
    }
  }
  ctxMap.putImageData(imgMap, 0, 0);
  ctxBump.putImageData(imgBump, 0, 0);
  ctxRough.putImageData(imgRough, 0, 0);

  // Scatter tiny pebbles, twigs, and fallen damp forest leaves across soil texture!
  for (let i = 0; i < 240; i++) {
    const px = rng() * size;
    const py = rng() * size;
    if (rng() > 0.42) {
      // Fallen tiny olive/amber/brown leaf
      ctxMap.save();
      ctxMap.translate(px, py);
      ctxMap.rotate(rng() * Math.PI * 2);
      const leafRoll = rng();
      ctxMap.fillStyle =
        leafRoll > 0.65
          ? 'rgba(116, 78, 34, 0.78)'
          : leafRoll > 0.3
            ? 'rgba(66, 98, 36, 0.72)'
            : 'rgba(148, 102, 46, 0.72)';
      ctxMap.beginPath();
      ctxMap.ellipse(0, 0, 4 + rng() * 6, 2 + rng() * 2.5, 0, 0, Math.PI * 2);
      ctxMap.fill();
      ctxMap.restore();
    } else {
      // Tiny damp river pebble
      const rad = 1.6 + rng() * 3.8;
      const gTone = 72 + Math.round(rng() * 58);
      ctxMap.fillStyle = `rgba(${gTone}, ${gTone - 4}, ${gTone - 8}, 0.85)`;
      ctxMap.beginPath();
      ctxMap.arc(px, py, rad, 0, Math.PI * 2);
      ctxMap.fill();
      ctxBump.fillStyle = 'rgba(225,225,225,0.72)';
      ctxBump.beginPath();
      ctxBump.arc(px, py, rad, 0, Math.PI * 2);
      ctxBump.fill();
    }
  }

  // Fine dark root tendrils weaving across forest humus
  ctxMap.strokeStyle = 'rgba(62, 40, 22, 0.75)';
  ctxBump.strokeStyle = 'rgba(210, 210, 210, 0.65)';
  for (let rIdx = 0; rIdx < 16; rIdx++) {
    let rx = rng() * size;
    let ry = rng() * size;
    const lw = 1.8 + rng() * 2.8;
    ctxMap.lineWidth = lw;
    ctxBump.lineWidth = lw;
    ctxMap.beginPath();
    ctxBump.beginPath();
    ctxMap.moveTo(rx, ry);
    ctxBump.moveTo(rx, ry);
    for (let s = 0; s < 5; s++) {
      rx += (rng() - 0.5) * 46;
      ry += (rng() - 0.5) * 46;
      ctxMap.lineTo(rx, ry);
      ctxBump.lineTo(rx, ry);
    }
    ctxMap.stroke();
    ctxBump.stroke();
  }

  return {
    soilMap: configureTex(cMap, 2.5, 3, true),
    soilBump: configureTex(cBump, 2.5, 3, false),
    soilRough: configureTex(cRough, 2.5, 3, false),
  };
}

function buildGodRayTexture() {
  const w = 256;
  const h = 512;
  const [c, ctx] = makeCanvas(w, h);
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    const v = y / h;
    // Ultra-soft smooth Gaussian falloff on ALL 4 edges — dreamy hazy airlight, zero hard strips!
    const vFade = Math.pow(Math.sin(v * Math.PI), 2.35) * (1 - v * 0.22);
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const hFade = Math.pow(Math.sin(u * Math.PI), 3.15);
      // Gentle diffused veil variation (no harsh streaks!)
      const softVeil = 0.84 + 0.16 * Math.sin(u * Math.PI * 3.0 + 0.4);
      const a = Math.max(0, Math.min(1, vFade * hFade * softVeil));
      const idx = (y * w + x) * 4;
      img.data[idx] = 255;
      img.data[idx + 1] = 249;
      img.data[idx + 2] = 232;
      img.data[idx + 3] = Math.round(a * 175);
    }
  }
  ctx.putImageData(img, 0, 0);
  return configureTex(c, 1, 1, true, THREE.ClampToEdgeWrapping);
}

/** Synthesize a sunlit tropical canyon equirectangular HDR-like environment for crisp glossy reflections */
function buildProceduralEnvMap(renderer: THREE.WebGLRenderer): THREE.Texture {
  const w = 512;
  const h = 256;
  const [c, ctx] = makeCanvas(w, h);

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, '#2a84e8'); // vivid zenith tropical sky
  grad.addColorStop(0.28, '#7ecbff'); // sunlit pale horizon blue
  grad.addColorStop(0.45, '#d8f6ec'); // bright canyon mist horizon
  grad.addColorStop(0.56, '#2e6b36'); // lush jungle canyon rim bounce
  grad.addColorStop(0.75, '#195f5b'); // emerald shadowed walls
  grad.addColorStop(1.0, '#1aa6a8'); // turquoise river upward bounce!
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Soft bright cumulus cloud bands
  const rng = mulberry32(2026);
  for (let i = 0; i < 36; i++) {
    const cx = rng() * w;
    const cy = h * (0.08 + rng() * 0.28);
    const rx = 20 + rng() * 58;
    const ry = 8 + rng() * 18;
    const cg = ctx.createRadialGradient(cx, cy, 0, cx, cy, rx);
    cg.addColorStop(0, 'rgba(255,255,250,0.62)');
    cg.addColorStop(1, 'rgba(255,255,250,0)');
    ctx.save();
    ctx.scale(1, ry / rx);
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.arc(cx, cy * (rx / ry), rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Intense bright golden sun spot for piercing specular gleams on glossy green iron pipes
  const sunX = w * 0.48;
  const sunY = h * 0.2;
  const sg = ctx.createRadialGradient(sunX, sunY, 2, sunX, sunY, 64);
  sg.addColorStop(0, 'rgba(255,255,240,1.0)');
  sg.addColorStop(0.2, 'rgba(255,240,190,0.85)');
  sg.addColorStop(1, 'rgba(255,220,140,0)');
  ctx.fillStyle = sg;
  ctx.beginPath();
  ctx.arc(sunX, sunY, 64, 0, Math.PI * 2);
  ctx.fill();

  // Secondary warm sky opening glint
  const bg2 = ctx.createRadialGradient(w * 0.14, h * 0.36, 4, w * 0.14, h * 0.36, 70);
  bg2.addColorStop(0, 'rgba(210,250,255,0.65)');
  bg2.addColorStop(1, 'rgba(180,235,245,0)');
  ctx.fillStyle = bg2;
  ctx.beginPath();
  ctx.arc(w * 0.14, h * 0.36, 70, 0, Math.PI * 2);
  ctx.fill();

  const equi = new THREE.CanvasTexture(c);
  equi.mapping = THREE.EquirectangularReflectionMapping;
  equi.colorSpace = THREE.SRGBColorSpace;
  equi.needsUpdate = true;

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envRT = pmrem.fromEquirectangular(equi);
  equi.dispose();
  pmrem.dispose();
  // Ensure hash2 stays referenced cleanly if ever needed
  void hash2(1, 1);
  return envRT.texture;
}

export function createProceduralTextures(renderer: THREE.WebGLRenderer): ProceduralTextureSet {
  // Clamp anisotropy safely for mobile GPUs & Safari WebKit!
  const maxAniso = renderer.capabilities.getMaxAnisotropy?.() || 4;
  const isTouch = window.matchMedia?.('(pointer: coarse)').matches;
  targetAnisotropy = Math.min(maxAniso, isTouch ? 4 : 8);

  const rock = buildRockTextures();
  const pipe = buildPipeTextures();
  const iron = buildDarkIronTextures();
  const feather = buildFeatherTextures();
  const fluffShellMap = buildFluffShellTexture();
  const fernMap = buildFernTexture();
  const broadleafMap = buildBroadleafTexture();
  const bushClusterMap = buildBushClusterTexture();
  const sakuraClusterMap = buildSakuraClusterTexture();
  const bark = buildBarkTextures();
  const woodRingMap = buildWoodRingTexture();
  const brick = buildSewerBrickTextures();
  const soil = buildForestSoilTextures();
  const concrete = buildConcreteBuildingTextures();
  const hazardMap = buildHazardStripeTexture();
  const vineMap = buildVineTexture();
  const blossomMap = buildBlossomTexture();
  const mistMap = buildMistTexture();
  const waterfallMap = buildWaterfallTexture();
  const foamMap = buildFoamRingTexture();
  const godRayMap = buildGodRayTexture();
  const envMap = buildProceduralEnvMap(renderer);

  const all: THREE.Texture[] = [
    rock.rockMap,
    rock.rockBump,
    rock.rockRough,
    pipe.pipeMap,
    pipe.pipeBump,
    pipe.pipeRough,
    iron.ironMap,
    iron.ironBump,
    feather.featherMap,
    feather.featherAlpha,
    fluffShellMap,
    fernMap,
    broadleafMap,
    bushClusterMap,
    sakuraClusterMap,
    bark.barkMap,
    bark.barkBump,
    woodRingMap,
    brick.brickMap,
    brick.brickBump,
    brick.brickRough,
    soil.soilMap,
    soil.soilBump,
    soil.soilRough,
    concrete.concreteMap,
    concrete.concreteBump,
    hazardMap,
    vineMap,
    blossomMap,
    mistMap,
    waterfallMap,
    foamMap,
    godRayMap,
    envMap,
  ];

  return {
    ...rock,
    ...pipe,
    ...iron,
    ...feather,
    fluffShellMap,
    fernMap,
    broadleafMap,
    bushClusterMap,
    sakuraClusterMap,
    ...bark,
    woodRingMap,
    ...brick,
    ...soil,
    ...concrete,
    hazardMap,
    vineMap,
    blossomMap,
    mistMap,
    waterfallMap,
    foamMap,
    godRayMap,
    envMap,
    dispose: () => {
      for (const t of all) t.dispose();
    },
  };
}
