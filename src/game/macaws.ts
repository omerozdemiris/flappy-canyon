import * as THREE from 'three';
import { canyonCenterX, canyonSlopeX, lerp } from './constants';
import { mulberry32 } from './noise';
import type { ProceduralTextureSet } from './textures';

interface MacawPalette {
  coreHex: number;
  rootRgb: [number, number, number];
  midRgb: [number, number, number];
  tipRgb: [number, number, number];
  rimRgb: [number, number, number];
  primaryTint: number;
  secondaryTint: number;
  covertTint: number;
  tailOuterTint: number;
  tailCenterTint: number;
  beakHex: number;
}

interface AmbientBird {
  root: THREE.Group;
  bodyRig: THREE.Group;
  leftShoulder: THREE.Group;
  rightShoulder: THREE.Group;
  leftElbow: THREE.Group;
  rightElbow: THREE.Group;
  tailFan: THREE.Group;
  offsetZ: number;
  side: number;
  heightBase: number;
  radiusX: number;
  speed: number;
  phase: number;
  flapRate: number;
  glideBias: number;
  bobAmp: number;
}

// Vibrant linear RGB palettes tuned for ACES Filmic tone mapping
const PALETTES: MacawPalette[] = [
  {
    // Scarlet Macaw (crimson plush body, sapphire-blue wingtips, gold coverts!)
    coreHex: 0xc91b1d,
    rootRgb: [0.32, 0.015, 0.018],
    midRgb: [0.76, 0.045, 0.04],
    tipRgb: [0.98, 0.14, 0.08],
    rimRgb: [1.0, 0.44, 0.2],
    primaryTint: 0x2b7fff,
    secondaryTint: 0xf43a32,
    covertTint: 0xffd02a,
    tailOuterTint: 0x2278ff,
    tailCenterTint: 0xf2362a,
    beakHex: 0xf2e4c9,
  },
  {
    // Blue-and-Gold Macaw (cobalt plush body, vivid gold accents & turquoise!)
    coreHex: 0x1663d8,
    rootRgb: [0.015, 0.08, 0.34],
    midRgb: [0.035, 0.28, 0.82],
    tipRgb: [0.12, 0.56, 0.98],
    rimRgb: [0.42, 0.82, 1.0],
    primaryTint: 0x1c6eff,
    secondaryTint: 0x0eb5d8,
    covertTint: 0xffc624,
    tailOuterTint: 0xffbe1f,
    tailCenterTint: 0x1a98ee,
    beakHex: 0x262425,
  },
  {
    // Emerald & Coral Tropical Parrot
    coreHex: 0x1fa647,
    rootRgb: [0.02, 0.18, 0.04],
    midRgb: [0.06, 0.56, 0.12],
    tipRgb: [0.22, 0.82, 0.22],
    rimRgb: [0.74, 1.0, 0.38],
    primaryTint: 0xf4506a,
    secondaryTint: 0x28c754,
    covertTint: 0xffe03d,
    tailOuterTint: 0xff5a6e,
    tailCenterTint: 0x3ed868,
    beakHex: 0xf59a28,
  },
];

/** Fluffy volumetric shell-textured & individually feathered ambient tropical birds! */
export class FluffyMacawFlock {
  public readonly group = new THREE.Group();
  private readonly birds: AmbientBird[] = [];
  private readonly sharedShellMats: THREE.ShaderMaterial[] = [];
  private elapsed = 0;

  constructor(private readonly tex: ProceduralTextureSet, count = 14) {
    // Shared sculpted plump geometries (reused across all ambient birds for minimal GPU memory!)
    const bodyGeo = this.createBodyGeo();
    const headGeo = this.createHeadGeo();
    const bladeGeo = this.createFeatherBladeGeo();
    const eyeGeo = new THREE.SphereGeometry(0.055, 8, 7);
    const glintGeo = new THREE.SphereGeometry(0.015, 5, 5);
    const beakGeo = new THREE.ConeGeometry(0.085, 0.22, 7);
    beakGeo.rotateX(-Math.PI * 0.58);
    const lowerBeakGeo = new THREE.ConeGeometry(0.06, 0.14, 6);
    lowerBeakGeo.rotateX(-Math.PI * 0.42);
    const tuftGeo = new THREE.ConeGeometry(0.065, 0.18, 5);

    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x0b0a0a });
    const glintMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

    // Pre-build shared fluffy volumetric shell materials & feather materials per palette
    // 8 concentric shells = lush velvety silhouette matching our hero bird, super fast GPU cost!
    const shellCount = 8;
    const paletteResources = PALETTES.map((p) => {
      const coreMat = new THREE.MeshStandardMaterial({
        color: p.coreHex,
        roughness: 0.72,
        emissive: new THREE.Color(p.coreHex),
        emissiveIntensity: 0.2,
      });
      const beakMat = new THREE.MeshStandardMaterial({
        color: p.beakHex,
        roughness: 0.38,
      });
      const tuftMat = new THREE.MeshStandardMaterial({
        color: p.covertTint,
        roughness: 0.75,
      });
      const primMat = new THREE.MeshStandardMaterial({
        map: this.tex.featherMap,
        alphaMap: this.tex.featherAlpha,
        alphaTest: 0.22,
        color: p.primaryTint,
        side: THREE.DoubleSide,
        roughness: 0.56,
        emissive: new THREE.Color(p.primaryTint),
        emissiveIntensity: 0.22,
      });
      const secMat = new THREE.MeshStandardMaterial({
        map: this.tex.featherMap,
        alphaMap: this.tex.featherAlpha,
        alphaTest: 0.22,
        color: p.secondaryTint,
        side: THREE.DoubleSide,
        roughness: 0.56,
        emissive: new THREE.Color(p.secondaryTint),
        emissiveIntensity: 0.22,
      });
      const covMat = new THREE.MeshStandardMaterial({
        map: this.tex.featherMap,
        alphaMap: this.tex.featherAlpha,
        alphaTest: 0.22,
        color: p.covertTint,
        side: THREE.DoubleSide,
        roughness: 0.58,
        emissive: new THREE.Color(p.covertTint),
        emissiveIntensity: 0.2,
      });
      const tailOuterMat = primMat.clone();
      tailOuterMat.color.setHex(p.tailOuterTint);
      tailOuterMat.emissive.setHex(p.tailOuterTint);
      const tailCenterMat = primMat.clone();
      tailCenterMat.color.setHex(p.tailCenterTint);
      tailCenterMat.emissive.setHex(p.tailCenterTint);

      const shells: THREE.ShaderMaterial[] = [];
      for (let s = 1; s <= shellCount; s++) {
        const layer = s / shellCount;
        const sm = this.createShellMaterial(p, layer, 0.145);
        shells.push(sm);
        this.sharedShellMats.push(sm);
      }

      return { coreMat, beakMat, tuftMat, primMat, secMat, covMat, tailOuterMat, tailCenterMat, shells };
    });

    const rng = mulberry32(8219);
    for (let i = 0; i < count; i++) {
      const pal = paletteResources[i % paletteResources.length];
      const root = new THREE.Group();
      const bodyRig = new THREE.Group();
      root.add(bodyRig);

      // Plump fluffy body core + 8 volumetric fluff shells
      const bodyCore = new THREE.Mesh(bodyGeo, pal.coreMat);
      bodyRig.add(bodyCore);
      for (let s = 0; s < shellCount; s++) {
        const bs = new THREE.Mesh(bodyGeo, pal.shells[s]);
        bs.renderOrder = s + 1;
        bodyRig.add(bs);
      }

      // Cute plump head + fluffy shells + crown crest + glossy eyes + hooked beak
      const head = new THREE.Group();
      head.position.set(0, 0.24, -0.34);
      head.add(new THREE.Mesh(headGeo, pal.coreMat));
      for (let s = 0; s < shellCount; s += 2) {
        const hs = new THREE.Mesh(headGeo, pal.shells[s]);
        hs.renderOrder = s + 1;
        head.add(hs);
      }
      for (let c = 0; c < 3; c++) {
        const tuft = new THREE.Mesh(tuftGeo, pal.tuftMat);
        tuft.position.set((c - 1) * 0.048, 0.26, 0.02 + c * 0.02);
        tuft.rotation.set(-0.55 - c * 0.08, 0, (c - 1) * -0.26);
        head.add(tuft);
      }
      for (const side of [-1, 1]) {
        const eye = new THREE.Mesh(eyeGeo, eyeMat);
        eye.position.set(side * 0.16, 0.08, -0.22);
        const glint = new THREE.Mesh(glintGeo, glintMat);
        glint.position.set(side * 0.185, 0.1, -0.255);
        head.add(eye, glint);
      }
      const upperBeak = new THREE.Mesh(beakGeo, pal.beakMat);
      upperBeak.position.set(0, 0.02, -0.31);
      upperBeak.scale.set(1.05, 1.0, 0.72);
      const lowerBeak = new THREE.Mesh(lowerBeakGeo, pal.beakMat);
      lowerBeak.position.set(0, -0.04, -0.28);
      head.add(upperBeak, lowerBeak);
      bodyRig.add(head);

      // Articulated feathered wings (shoulder + elbow + 3 layered feather rows!)
      const leftShoulder = new THREE.Group();
      const rightShoulder = new THREE.Group();
      const leftElbow = new THREE.Group();
      const rightElbow = new THREE.Group();
      leftShoulder.position.set(-0.28, 0.09, -0.04);
      rightShoulder.position.set(0.28, 0.09, -0.04);
      this.buildWing(leftShoulder, leftElbow, -1, bladeGeo, pal.primMat, pal.secMat, pal.covMat, pal.coreMat);
      this.buildWing(rightShoulder, rightElbow, 1, bladeGeo, pal.primMat, pal.secMat, pal.covMat, pal.coreMat);
      bodyRig.add(leftShoulder, rightShoulder);

      // Fanned 7-feather graduated long tropical tail
      const tailFan = new THREE.Group();
      tailFan.position.set(0, -0.02, 0.44);
      const tailCount = 7;
      for (let tIdx = 0; tIdx < tailCount; tIdx++) {
        const u = tIdx / (tailCount - 1) - 0.5;
        const isCenter = Math.abs(u) < 0.2;
        const tf = new THREE.Mesh(bladeGeo, isCenter ? pal.tailCenterMat : pal.tailOuterMat);
        const len = 0.92 - Math.abs(u) * 0.46; // iconic long scarlet/gold macaw tail taper!
        tf.scale.set(0.26, len, 0.25);
        tf.rotation.order = 'YXZ';
        tf.rotation.x = Math.PI * 0.54;
        tf.rotation.z = -u * 0.72;
        tf.position.set(u * 0.2, -Math.abs(u) * 0.03, Math.abs(u) * 0.05);
        tailFan.add(tf);
      }
      bodyRig.add(tailFan);

      const scale = 0.68 + rng() * 0.44;
      root.scale.setScalar(scale);
      this.group.add(root);

      this.birds.push({
        root,
        bodyRig,
        leftShoulder,
        rightShoulder,
        leftElbow,
        rightElbow,
        tailFan,
        offsetZ: -10 - rng() * 125,
        side: rng() > 0.38 ? 1 : -1,
        heightBase: -3.8 + rng() * 14.5,
        radiusX: 6.2 + rng() * 4.2,
        speed: 4.0 + rng() * 6.8,
        phase: rng() * Math.PI * 2,
        flapRate: 8.5 + rng() * 4.2,
        glideBias: rng() * Math.PI * 2,
        bobAmp: 0.7 + rng() * 1.1,
      });
    }
  }

  private createBodyGeo(): THREE.BufferGeometry {
    const geo = new THREE.SphereGeometry(0.38, 16, 12);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);
      const rear = z > 0 ? 1 + z * 0.3 : 1;
      x *= 0.96 * rear;
      y *= 0.92;
      z *= 1.48;
      pos.setXYZ(i, x, y, z);
    }
    geo.computeVertexNormals();
    return geo;
  }

  private createHeadGeo(): THREE.BufferGeometry {
    const geo = new THREE.SphereGeometry(0.27, 14, 10);
    geo.scale(0.98, 0.96, 1.12);
    return geo;
  }

  private createFeatherBladeGeo(): THREE.BufferGeometry {
    const geo = new THREE.PlaneGeometry(0.52, 1.0, 1, 4);
    geo.translate(0, 0.5, 0);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = Math.max(0, Math.min(1, pos.getY(i)));
      pos.setZ(i, Math.sin(y * Math.PI) * 0.05 - Math.pow(y, 2.2) * 0.1);
    }
    geo.computeVertexNormals();
    return geo;
  }

  private createShellMaterial(
    p: MacawPalette,
    layer: number,
    thickness: number
  ): THREE.ShaderMaterial {
    // Precompute pow() scalars once on CPU for mobile/Safari GPU efficiency!
    const preFlex = Math.pow(Math.max(layer, 0.0001), 1.6);
    const preAlpha = 0.95 + (0.36 - 0.95) * Math.pow(Math.max(layer, 0.0001), 1.25);
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTex: { value: this.tex.fluffShellMap },
        uLayer: { value: layer },
        uFlex: { value: preFlex },
        uBaseAlpha: { value: preAlpha },
        uThickness: { value: thickness },
        uTime: { value: 0 },
        uRootCol: { value: new THREE.Color(...p.rootRgb) },
        uMidCol: { value: new THREE.Color(...p.midRgb) },
        uTipCol: { value: new THREE.Color(...p.tipRgb) },
        uRimCol: { value: new THREE.Color(...p.rimRgb) },
      },
      vertexShader: /* glsl */ `
        uniform float uLayer;
        uniform float uFlex;
        uniform float uThickness;
        uniform float uTime;
        varying vec2 vUv;
        varying vec3 vNormalW;
        varying vec3 vViewDir;

        void main() {
          vUv = uv;
          float ripple = sin(uTime * 14.0 + position.z * 11.0 + position.x * 8.0) * 0.012;
          vec3 p = position + normal * (uLayer * uThickness + ripple * uFlex);
          p.z += uFlex * 0.05;
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vNormalW = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uTex;
        uniform float uLayer;
        uniform float uBaseAlpha;
        uniform vec3 uRootCol;
        uniform vec3 uMidCol;
        uniform vec3 uTipCol;
        uniform vec3 uRimCol;
        varying vec2 vUv;
        varying vec3 vNormalW;
        varying vec3 vViewDir;

        void main() {
          vec4 s = texture2D(uTex, vUv * 0.85);
          float cutoff = uLayer * 0.92;
          float mask = smoothstep(cutoff - 0.16, cutoff + 0.08, s.r * (0.7 + s.g * 0.42));
          if (mask < 0.1) discard;

          vec3 N = normalize(vNormalW);
          vec3 V = normalize(vViewDir);
          vec3 L = normalize(vec3(-0.22, 0.68, -0.69));

          vec3 col = mix(uRootCol, uMidCol, smoothstep(0.0, 0.55, uLayer));
          col = mix(col, uTipCol, smoothstep(0.55, 1.0, uLayer));
          col *= 0.88 + s.b * 0.24;

          float ndl = dot(N, L) * 0.5 + 0.5;
          float lit = 0.52 + ndl * 0.46 + (N.y * 0.5 + 0.5) * 0.14;
          float rimBase = max(0.0, 1.0 - max(dot(N, V), 0.0));
          float rim = rimBase * rimBase;
          col = col * lit * mix(0.6, 1.08, uLayer) + uRimCol * rim * (0.34 + 0.44 * uLayer);

          gl_FragColor = vec4(col, mask * uBaseAlpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
  }

  private buildWing(
    shoulder: THREE.Group,
    elbow: THREE.Group,
    side: -1 | 1,
    bladeGeo: THREE.BufferGeometry,
    primMat: THREE.Material,
    secMat: THREE.Material,
    covMat: THREE.Material,
    coreMat: THREE.Material
  ): void {
    const pad = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), coreMat);
    pad.scale.set(1.9, 0.42, 0.85);
    pad.position.set(side * 0.24, 0, 0);
    shoulder.add(pad);

    // Secondary feathers (rich overlapping row)
    for (let i = 0; i < 6; i++) {
      const t = i / 5;
      const f = new THREE.Mesh(bladeGeo, secMat);
      f.position.set(side * (0.1 + t * 0.48), 0, 0.05 - t * 0.02);
      f.scale.set(0.32, 0.58 + t * 0.18, 0.28);
      f.rotation.order = 'YXZ';
      f.rotation.x = Math.PI * 0.51;
      f.rotation.z = side * -(0.34 + t * 0.62);
      shoulder.add(f);
    }

    // Golden/bright covert band
    for (let i = 0; i < 4; i++) {
      const t = i / 3;
      const f = new THREE.Mesh(bladeGeo, covMat);
      f.position.set(side * (0.06 + t * 0.38), 0.04, -0.02);
      f.scale.set(0.34, 0.34 + t * 0.06, 0.25);
      f.rotation.order = 'YXZ';
      f.rotation.x = Math.PI * 0.53;
      f.rotation.z = side * -(0.3 + t * 0.54);
      shoulder.add(f);
    }

    // Outer wrist/elbow sweeping wingtip with elongated primary blades!
    elbow.position.set(side * 0.58, 0.02, -0.04);
    shoulder.add(elbow);

    for (let i = 0; i < 6; i++) {
      const t = i / 5;
      const f = new THREE.Mesh(bladeGeo, primMat);
      f.position.set(side * (t * 0.38), 0, -0.03 + t * 0.02);
      f.scale.set(0.28 - t * 0.04, 0.66 + Math.sin(t * Math.PI * 0.85) * 0.32, 0.26);
      f.rotation.order = 'YXZ';
      f.rotation.x = Math.PI * 0.49;
      f.rotation.z = side * -(1.0 + t * 0.64);
      elbow.add(f);
    }
  }

  public update(dt: number, playerZ: number): void {
    this.elapsed += dt;
    for (const sm of this.sharedShellMats) {
      sm.uniforms.uTime.value = this.elapsed;
    }

    for (const b of this.birds) {
      b.offsetZ -= dt * b.speed * 0.34;
      if (b.offsetZ < -140) b.offsetZ += 148;
      if (b.offsetZ > 12) b.offsetZ -= 148;

      const wz = playerZ + b.offsetZ;
      const cx = canyonCenterX(wz);
      const sway = Math.sin(this.elapsed * 0.85 + b.phase) * 1.9;
      const wx = cx + b.side * (b.radiusX + sway);
      const wy = b.heightBase + Math.cos(this.elapsed * 1.2 + b.phase) * b.bobAmp;
      b.root.position.set(wx, wy, wz);

      const slope = canyonSlopeX(wz);
      b.bodyRig.rotation.order = 'YXZ';
      b.bodyRig.rotation.y = Math.atan2(slope, 1) + Math.sin(this.elapsed * 0.75 + b.phase) * 0.22;
      b.bodyRig.rotation.z = -b.side * (0.22 + Math.sin(this.elapsed * 1.2 + b.phase) * 0.16);
      b.bodyRig.rotation.x = Math.sin(this.elapsed * 1.2 + b.phase) * -0.14;

      // Alternate energetic wingbeats with silky canyon gliding!
      const glideCycle = Math.sin(this.elapsed * 0.9 + b.glideBias);
      const flapAmp = glideCycle > -0.25 ? 1.0 : 0.18;
      const rawFlap = Math.sin(this.elapsed * b.flapRate + b.phase);
      const elbowLag = Math.sin(this.elapsed * b.flapRate + b.phase - 0.8);
      const sAngle = lerp(0.14, rawFlap * 0.72 + 0.14, flapAmp);
      const eAngle = lerp(0.08, elbowLag * 0.44, flapAmp);

      b.leftShoulder.rotation.z = -sAngle;
      b.rightShoulder.rotation.z = sAngle;
      b.leftElbow.rotation.z = -eAngle;
      b.rightElbow.rotation.z = eAngle;

      // Subtle tail fan tilt during turns
      b.tailFan.rotation.x = Math.sin(this.elapsed * 1.8 + b.phase) * 0.08;
    }
  }
}
