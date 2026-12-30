import * as THREE from 'three';
import { clamp, lerp } from './constants';
import type { ProceduralTextureSet } from './textures';

interface LooseFeather {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  life: number;
  maxLife: number;
}

export class FluffyBird {
  public readonly root = new THREE.Group();
  private readonly bodyRig = new THREE.Group();
  private readonly headGroup = new THREE.Group();
  private readonly leftWingShoulder = new THREE.Group();
  private readonly rightWingShoulder = new THREE.Group();
  private readonly leftWingElbow = new THREE.Group();
  private readonly rightWingElbow = new THREE.Group();
  private readonly tailFan = new THREE.Group();
  private readonly shellMaterials: THREE.ShaderMaterial[] = [];
  private readonly tailFeathers: Array<{ mesh: THREE.Object3D; baseAngle: number; phase: number }> = [];
  private readonly leftFeathers: Array<{ mesh: THREE.Object3D; baseX: number; baseZ: number; phase: number }> = [];
  private readonly rightFeathers: Array<{ mesh: THREE.Object3D; baseX: number; baseZ: number; phase: number }> = [];
  private readonly looseFeathers: LooseFeather[] = [];
  private readonly looseFeatherPool: THREE.Mesh[] = [];
  private readonly featherFXGroup = new THREE.Group();
  private readonly looseFeatherGeo: THREE.BufferGeometry;
  private readonly looseFeatherMat: THREE.MeshStandardMaterial;

  // Animation & secondary wind-physics state
  private flapPhase = 0;
  private isPowerFlapping = false;
  private idleHoverTime = 0;
  private squashY = 1;
  private squashVel = 0;
  private headLagY = 0;
  private headLagVel = 0;
  private slipFeatherTimer = 0;
  private velYSmoothed = 0;
  private bankCurrent = 0;
  private pitchCurrent = 0;
  private headLookYaw = 0;
  private tumbleSpin = new THREE.Vector3();
  private isCrashed = false;

  constructor(private readonly tex: ProceduralTextureSet, sceneRoot: THREE.Object3D) {
    this.root.add(this.bodyRig);
    sceneRoot.add(this.featherFXGroup);

    // Build shared sculpted curved feather blade geometry!
    const bladeGeo = this.createFeatherBladeGeo();
    this.looseFeatherGeo = bladeGeo;

    // 1. Sculpted plump body + head covered in 16-shell volumetric golden down!
    const bodyCoreGeo = this.createSculptedBodyGeo();
    const headCoreGeo = this.createSculptedHeadGeo();

    // Base warm amber-gold inner skin/down core so zero dark gaps show through
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0xf4a818,
      roughness: 0.72,
      metalness: 0.0,
      emissive: new THREE.Color(0x552a00),
      emissiveIntensity: 0.22,
    });
    const bodyCore = new THREE.Mesh(bodyCoreGeo, coreMat);
    bodyCore.castShadow = true;
    bodyCore.receiveShadow = true;
    this.bodyRig.add(bodyCore);

    this.headGroup.position.set(0, 0.44, -0.46);
    this.bodyRig.add(this.headGroup);
    const headCore = new THREE.Mesh(headCoreGeo, coreMat);
    headCore.castShadow = true;
    headCore.receiveShadow = true;
    this.headGroup.add(headCore);

    // 26 concentric volumetric fluff shells — plush, velvety, gap-free golden down!
    const shellCount = 26;
    const shellLengthBody = 0.34;
    const shellLengthHead = 0.21;

    for (let s = 1; s <= shellCount; s++) {
      const layer = s / shellCount;
      const bodyMat = this.createFluffShellMaterial(layer, shellLengthBody, false);
      const headMat = this.createFluffShellMaterial(layer, shellLengthHead, true);
      this.shellMaterials.push(bodyMat, headMat);

      const bShell = new THREE.Mesh(bodyCoreGeo, bodyMat);
      bShell.renderOrder = s;
      this.bodyRig.add(bShell);

      const hShell = new THREE.Mesh(headCoreGeo, headMat);
      hShell.renderOrder = s;
      this.headGroup.add(hShell);
    }

    // Extra cute tiny golden crown fluff tufts on top of head
    const tuftGeo = new THREE.ConeGeometry(0.11, 0.28, 7);
    const tuftMat = new THREE.MeshStandardMaterial({
      color: 0xffda3d,
      roughness: 0.78,
      emissive: new THREE.Color(0x4a2900),
      emissiveIntensity: 0.26,
    });
    for (let i = 0; i < 3; i++) {
      const tuft = new THREE.Mesh(tuftGeo, tuftMat);
      tuft.position.set((i - 1) * 0.08, 0.42 + (i === 1 ? 0.04 : 0), 0.02 + i * 0.03);
      tuft.rotation.set(-0.55 - i * 0.08, 0, (i - 1) * -0.28);
      this.headGroup.add(tuft);
    }

    // Glossy cute eyes & curved warm orange beak (visible on title orbit & Banking/Crash!)
    const eyeMat = new THREE.MeshPhysicalMaterial({
      color: 0x0b0a0a,
      roughness: 0.05,
      metalness: 0.05,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
    });
    const eyeGeo = new THREE.SphereGeometry(0.085, 14, 12);
    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(eyeGeo, eyeMat);
      eye.position.set(side * 0.25, 0.14, -0.34);
      this.headGroup.add(eye);
      // Crisp tiny glint dot inside eye
      const glint = new THREE.Mesh(
        new THREE.SphereGeometry(0.022, 6, 6),
        new THREE.MeshBasicMaterial({ color: 0xffffff })
      );
      glint.position.set(side * 0.29, 0.17, -0.40);
      this.headGroup.add(glint);
    }

    const beakMat = new THREE.MeshStandardMaterial({
      color: 0xf47a16,
      roughness: 0.34,
      metalness: 0.05,
    });
    const upperBeak = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.28, 12), beakMat);
    upperBeak.rotation.x = -Math.PI * 0.56;
    upperBeak.scale.set(1.15, 1.0, 0.68);
    upperBeak.position.set(0, 0.05, -0.5);
    this.headGroup.add(upperBeak);

    const lowerBeak = new THREE.Mesh(new THREE.ConeGeometry(0.105, 0.2, 10), beakMat);
    lowerBeak.rotation.x = -Math.PI * 0.44;
    lowerBeak.scale.set(1.0, 1.0, 0.55);
    lowerBeak.position.set(0, -0.02, -0.46);
    this.headGroup.add(lowerBeak);

    // Cute tucked orange feet beneath the fluffy belly
    const footGeo = new THREE.ConeGeometry(0.065, 0.22, 6);
    footGeo.rotateX(Math.PI * 0.62);
    for (const side of [-1, 1]) {
      const foot = new THREE.Mesh(footGeo, beakMat);
      foot.position.set(side * 0.19, -0.55, 0.28);
      this.bodyRig.add(foot);
    }

    // 2. Articulated Layered Feathered Wings (warm golden-amber tone matching plush volumetric body!)
    const wingFeatherMat = new THREE.MeshStandardMaterial({
      color: 0xffc83b,
      map: tex.featherMap,
      alphaMap: tex.featherAlpha,
      alphaTest: 0.22,
      side: THREE.DoubleSide,
      roughness: 0.66,
      metalness: 0.0,
      emissive: new THREE.Color(0x522e00),
      emissiveIntensity: 0.22,
    });
    this.looseFeatherMat = wingFeatherMat;

    const covertMat = wingFeatherMat.clone();
    covertMat.color = new THREE.Color(0xffbe28);
    covertMat.emissive = new THREE.Color(0x4f2a00);
    covertMat.emissiveIntensity = 0.24;

    this.leftWingShoulder.position.set(-0.56, 0.18, -0.06);
    this.rightWingShoulder.position.set(0.56, 0.18, -0.06);
    this.bodyRig.add(this.leftWingShoulder, this.rightWingShoulder);

    this.buildFeatheredWing(this.leftWingShoulder, this.leftWingElbow, -1, bladeGeo, wingFeatherMat, covertMat, this.leftFeathers);
    this.buildFeatheredWing(this.rightWingShoulder, this.rightWingElbow, 1, bladeGeo, wingFeatherMat, covertMat, this.rightFeathers);

    // 3. Fanned Articulated Tail Feathers (11 crisp overlapping golden feathers!)
    this.tailFan.position.set(0, -0.02, 0.72);
    this.bodyRig.add(this.tailFan);
    const tailCount = 11;
    for (let i = 0; i < tailCount; i++) {
      const t = i / (tailCount - 1) - 0.5;
      const fMesh = new THREE.Mesh(bladeGeo, wingFeatherMat);
      fMesh.castShadow = false; // tiny tail slivers skip shadow map pass for higher FPS
      const len = 0.66 - Math.abs(t) * 0.16;
      fMesh.scale.set(0.38, len, 0.34);
      // Fan backward along +Z and slightly downward!
      const yaw = t * 1.18;
      fMesh.rotation.order = 'YXZ';
      fMesh.rotation.x = Math.PI * 0.58;
      fMesh.rotation.z = -yaw;
      fMesh.position.set(t * 0.36, -Math.abs(t) * 0.05 + 0.04, Math.abs(t) * 0.06);
      this.tailFan.add(fMesh);
      this.tailFeathers.push({ mesh: fMesh, baseAngle: -yaw, phase: i * 0.73 });
    }
  }

  private createSculptedBodyGeo(): THREE.BufferGeometry {
    // Optimized smooth core sphere (identical silhouette under 26 fluff shells, ~40% fewer shell vertices!)
    const geo = new THREE.SphereGeometry(0.68, 22, 16);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);
      // Cute plump pear-shaped fluffy duckling/canary body!
      const rearPlump = z > 0 ? 1.0 + z * 0.24 : 1.0 - Math.abs(z) * 0.06;
      x *= 1.06 * rearPlump;
      y *= 0.94 * (y < 0 ? 1.08 : 0.96);
      z *= 1.24;
      // Gentle upward rump curve toward tail
      if (z > 0.25) y += (z - 0.25) * 0.14;
      pos.setXYZ(i, x, y, z);
    }
    geo.computeVertexNormals();
    return geo;
  }

  private createSculptedHeadGeo(): THREE.BufferGeometry {
    const geo = new THREE.SphereGeometry(0.45, 16, 12);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);
      // Slightly wider chubby cheeks
      const cheek = y < 0.05 ? 1.09 : 0.96;
      x *= cheek;
      y *= 0.98;
      z *= 1.06;
      pos.setXYZ(i, x, y, z);
    }
    geo.computeVertexNormals();
    return geo;
  }

  /** Curved, slightly cupped 3D feather blade pivoting at quill base (origin -> +Y) */
  private createFeatherBladeGeo(): THREE.BufferGeometry {
    const geo = new THREE.PlaneGeometry(0.55, 1.0, 2, 5);
    geo.translate(0, 0.5, 0);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = clamp(pos.getY(i), 0, 1); // prevent float32 -0.0 => Math.pow NaN
      const arch = Math.sin(y * Math.PI) * 0.06 - Math.pow(y, 2.2) * 0.12;
      const cup = -Math.abs(x) * 0.09;
      pos.setZ(i, arch + cup);
    }
    geo.computeVertexNormals();
    return geo;
  }

  private createFluffShellMaterial(
    layer: number,
    shellThickness: number,
    isHead: boolean
  ): THREE.ShaderMaterial {
    // Precompute pow() on CPU once instead of per-vertex/per-pixel on GPU!
    const preFlex = Math.pow(Math.max(layer, 0.0001), 1.55);
    const preAlpha = 0.96 + (0.34 - 0.96) * Math.pow(Math.max(layer, 0.0001), 1.28);
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
      uniforms: {
        uTex: { value: this.tex.fluffShellMap },
        uLayer: { value: layer },
        uFlex: { value: preFlex },
        uBaseAlpha: { value: preAlpha },
        uThickness: { value: shellThickness },
        uTime: { value: 0 },
        uWindVel: { value: new THREE.Vector3(0, 0, 1.0) },
        uSunDir: { value: new THREE.Vector3(-0.22, 0.68, -0.69).normalize() },
        uUvScale: { value: isHead ? 0.72 : 1.0 },
      },
      vertexShader: /* glsl */ `
        uniform float uLayer;
        uniform float uFlex;
        uniform float uThickness;
        uniform float uTime;
        uniform vec3 uWindVel;
        varying vec2 vUv;
        varying vec3 vNormalW;
        varying vec3 vViewDir;

        void main() {
          vUv = uv;
          vec3 p = position + normal * (uLayer * uThickness);
          float gust = sin(uTime * 3.8 + position.z * 2.5) * 0.5 + 0.5;
          float waveA = sin(uTime * 19.0 + position.z * 10.0 + position.x * 8.0);
          float waveB = cos(uTime * 27.0 + position.y * 12.0 - position.z * 7.0);
          vec3 flutter = vec3(waveA * 0.022 + waveB * 0.012, waveB * 0.016, waveA * 0.026) * (0.65 + gust * 0.85);
          p += uWindVel * (uFlex * 0.135);
          p.y -= uFlex * 0.048;
          p += flutter * uFlex;

          vec4 worldPos = modelMatrix * vec4(p, 1.0);
          vNormalW = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - worldPos.xyz);
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uTex;
        uniform float uLayer;
        uniform float uBaseAlpha;
        uniform float uUvScale;
        uniform vec3 uSunDir;
        varying vec2 vUv;
        varying vec3 vNormalW;
        varying vec3 vViewDir;

        void main() {
          vec4 sampleData = texture2D(uTex, vUv * uUvScale);
          float strandHeight = sampleData.r;
          float density = sampleData.g;
          float toneVar = sampleData.b;

          float cutoff = uLayer * 0.94;
          float mask = smoothstep(cutoff - 0.14, cutoff + 0.06, strandHeight * (0.68 + density * 0.42));
          if (mask < 0.08) discard;

          vec3 N = normalize(vNormalW);
          vec3 V = normalize(vViewDir);
          vec3 L = normalize(uSunDir);

          vec3 rootCol = vec3(0.62, 0.26, 0.008);
          vec3 midCol  = vec3(0.98, 0.56, 0.022);
          vec3 tipCol  = vec3(1.00, 0.80, 0.11);

          vec3 col = mix(rootCol, midCol, smoothstep(0.0, 0.56, uLayer));
          col = mix(col, tipCol, smoothstep(0.56, 1.0, uLayer));
          col *= 0.86 + toneVar * 0.26;

          float ndl = dot(N, L) * 0.5 + 0.5;
          float hemi = N.y * 0.5 + 0.5;
          float lit = 0.48 + ndl * 0.48 + hemi * 0.16;
          float furAO = mix(0.56, 1.08, uLayer);

          // Fast square rim approximation (replaces expensive pow() across 26 overlapping shells!)
          float rimBase = max(0.0, 1.0 - max(dot(N, V), 0.0));
          float rim = rimBase * rimBase;
          vec3 rimGlow = vec3(1.00, 0.82, 0.16) * rim * (0.36 + 0.48 * uLayer);

          vec3 finalCol = col * lit * furAO + rimGlow;
          float alpha = mask * uBaseAlpha;

          gl_FragColor = vec4(finalCol, alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
  }

  private buildFeatheredWing(
    shoulder: THREE.Group,
    elbow: THREE.Group,
    side: -1 | 1,
    bladeGeo: THREE.BufferGeometry,
    primaryMat: THREE.Material,
    covertMat: THREE.Material,
    featherList: Array<{ mesh: THREE.Object3D; baseX: number; baseZ: number; phase: number }>
  ): void {
    // Inner fleshy-fluffy leading wing bone block (hides feather roots cleanly)
    const rootBoneGeo = new THREE.SphereGeometry(0.28, 12, 10);
    rootBoneGeo.scale(1.65, 0.48, 0.92);
    const rootBoneMat = new THREE.MeshStandardMaterial({
      color: 0xffc624,
      roughness: 0.78,
      emissive: new THREE.Color(0x4c2800),
      emissiveIntensity: 0.2,
    });
    const innerPad = new THREE.Mesh(rootBoneGeo, rootBoneMat);
    innerPad.position.set(side * 0.34, 0.02, 0.02);
    shoulder.add(innerPad);

    // Extra soft fluffy shoulder blend tufts so wing roots melt into the downy body
    const shoulderTuftGeo = new THREE.SphereGeometry(0.18, 10, 8);
    for (let k = 0; k < 3; k++) {
      const tuft = new THREE.Mesh(shoulderTuftGeo, rootBoneMat);
      tuft.scale.set(1.25, 0.85, 1.0);
      tuft.position.set(side * (0.04 + k * 0.1), 0.06 - k * 0.02, (k - 1) * 0.12);
      shoulder.add(tuft);
    }

    // Secondary feathers (broader fuller overlapping canary wing blades!)
    const secCount = 8;
    for (let i = 0; i < secCount; i++) {
      const t = i / (secCount - 1);
      const f = new THREE.Mesh(bladeGeo, primaryMat);
      f.castShadow = true;
      f.position.set(side * (0.14 + t * 0.72), 0.0, 0.08 - t * 0.04);
      const len = 0.72 + t * 0.24;
      f.scale.set(0.46, len, 0.36);
      f.rotation.order = 'YXZ';
      f.rotation.x = Math.PI * 0.52;
      f.rotation.z = side * -(0.32 + t * 0.65);
      shoulder.add(f);
      featherList.push({ mesh: f, baseX: f.rotation.x, baseZ: f.rotation.z, phase: i * 0.6 });
    }

    // Upper fluffy covert feathers overlapping the base of the secondaries
    for (let i = 0; i < 6; i++) {
      const t = i / 5;
      const f = new THREE.Mesh(bladeGeo, covertMat);
      f.position.set(side * (0.08 + t * 0.58), 0.06, -0.02);
      f.scale.set(0.42, 0.46 + t * 0.08, 0.35);
      f.rotation.order = 'YXZ';
      f.rotation.x = Math.PI * 0.54;
      f.rotation.z = side * -(0.28 + t * 0.58);
      shoulder.add(f);
    }

    // Elbow / wrist outer wing joint for graceful articulated flapping!
    elbow.position.set(side * 0.84, 0.02, -0.06);
    shoulder.add(elbow);

    const outerPad = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8), rootBoneMat);
    outerPad.scale.set(1.9, 0.4, 0.82);
    outerPad.position.set(side * 0.28, 0, 0.03);
    elbow.add(outerPad);

    // Fuller, softer curved primary flight feathers fanning cleanly at wingtip!
    const primCount = 9;
    for (let i = 0; i < primCount; i++) {
      const t = i / (primCount - 1);
      const f = new THREE.Mesh(bladeGeo, primaryMat);
      f.castShadow = true;
      f.position.set(side * (t * 0.52), 0.01 - t * 0.02, -0.04 + t * 0.02);
      const len = 0.84 + Math.sin(t * Math.PI * 0.88) * 0.30;
      f.scale.set(0.41 - t * 0.04, len, 0.34);
      f.rotation.order = 'YXZ';
      f.rotation.x = Math.PI * 0.50;
      f.rotation.z = side * -(0.98 + t * 0.64);
      elbow.add(f);
      featherList.push({ mesh: f, baseX: f.rotation.x, baseZ: f.rotation.z, phase: 4.5 + i * 0.7 });
    }

    // Outer coverts blending elbow seam
    for (let i = 0; i < 4; i++) {
      const t = i / 3;
      const f = new THREE.Mesh(bladeGeo, covertMat);
      f.position.set(side * (t * 0.38), 0.06, -0.06);
      f.scale.set(0.36, 0.44, 0.3);
      f.rotation.order = 'YXZ';
      f.rotation.x = Math.PI * 0.52;
      f.rotation.z = side * -(0.92 + t * 0.42);
      elbow.add(f);
    }
  }

  public triggerFlap(): void {
    this.isPowerFlapping = true;
    this.flapPhase = 0;
    this.squashY = 0.86; // lively squash impulse on explosive downstroke
    this.spawnFeatherBurst(4, false);
  }

  public triggerCrash(impactNormalUp = false): void {
    this.isCrashed = true;
    this.tumbleSpin.set(
      (Math.random() - 0.5) * 6.5,
      (Math.random() - 0.5) * 5.0,
      (Math.random() > 0.5 ? 1 : -1) * (4.5 + Math.random() * 3.0)
    );
    this.spawnFeatherBurst(18, true);
    if (impactNormalUp) {
      this.squashY = 0.72;
    }
  }

  private spawnFeatherBurst(count: number, explosion: boolean): void {
    for (let i = 0; i < count; i++) {
      if (this.looseFeathers.length >= 36) break;
      const mesh = this.looseFeatherPool.pop() ?? new THREE.Mesh(this.looseFeatherGeo, this.looseFeatherMat);
      mesh.visible = true;
      const sc = explosion ? 0.28 + Math.random() * 0.22 : 0.16 + Math.random() * 0.14;
      mesh.scale.set(sc * 0.65, sc * 1.15, sc * 0.65);
      mesh.position.copy(this.root.position);
      mesh.position.x += (Math.random() - 0.5) * (explosion ? 0.9 : 1.5);
      mesh.position.y += (Math.random() - 0.5) * 0.5;
      mesh.position.z += (Math.random() - 0.5) * 0.5;
      mesh.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      this.featherFXGroup.add(mesh);

      const spread = explosion ? 8.5 : 3.2;
      this.looseFeathers.push({
        mesh,
        vel: new THREE.Vector3(
          (Math.random() - 0.5) * spread,
          (explosion ? 2.5 : -0.4) + Math.random() * (explosion ? 6.0 : 2.2),
          (explosion ? 2.5 : 5.5) + (Math.random() - 0.5) * 3.5
        ),
        rotVel: new THREE.Vector3(
          (Math.random() - 0.5) * 8,
          (Math.random() - 0.5) * 8,
          (Math.random() - 0.5) * 8
        ),
        life: 0,
        maxLife: explosion ? 1.4 + Math.random() * 1.1 : 0.75 + Math.random() * 0.55,
      });
    }
  }

  public update(
    dt: number,
    velY: number,
    slopeX: number,
    nextGapOffsetY: number,
    isPlaying: boolean,
    speedNorm: number
  ): void {
    this.idleHoverTime += dt;
    // Secondary spring-damped head lag & fluffy squash-and-stretch body jiggle!
    const prevVelY = this.velYSmoothed;
    this.velYSmoothed = lerp(this.velYSmoothed, velY, clamp(dt * 12, 0, 1));
    const accelY = (this.velYSmoothed - prevVelY) / Math.max(dt, 0.008);

    // Update fluff shell shader uniforms (turbulent canyon wind drag & velocity droop!)
    const windGust = Math.sin(this.idleHoverTime * 3.1) * 0.35 + Math.cos(this.idleHoverTime * 6.4) * 0.15;
    const windZ = 0.9 + speedNorm * 1.35 + windGust * 0.35;
    const windY = clamp(-this.velYSmoothed * 0.095 + windGust * 0.18, -1.35, 1.35);
    const windX = slopeX * 1.7 + Math.sin(this.idleHoverTime * 4.3) * (0.28 + speedNorm * 0.45);
    for (const mat of this.shellMaterials) {
      mat.uniforms.uTime.value = this.idleHoverTime;
      mat.uniforms.uWindVel.value.set(windX, windY, windZ);
    }

    if (this.isCrashed) {
      this.bodyRig.rotation.x += this.tumbleSpin.x * dt;
      this.bodyRig.rotation.y += this.tumbleSpin.y * dt;
      this.bodyRig.rotation.z += this.tumbleSpin.z * dt;
      this.leftWingShoulder.rotation.z = lerp(this.leftWingShoulder.rotation.z, 0.95, dt * 6);
      this.rightWingShoulder.rotation.z = lerp(this.rightWingShoulder.rotation.z, -0.95, dt * 6);
      this.updateLooseFeathers(dt);
      return;
    }

    // Dynamic pitch & banking following flight velocity & canyon curvature
    const targetPitch = isPlaying
      ? clamp(this.velYSmoothed * 0.052, -0.68, 0.44)
      : Math.sin(this.idleHoverTime * 2.4) * 0.06;
    const targetBank = clamp(-slopeX * 1.85, -0.45, 0.45) + Math.sin(this.idleHoverTime * 1.8) * 0.03;
    const targetYaw = Math.atan2(slopeX, 1); // points local -Z forward along canyon curve

    this.pitchCurrent = lerp(this.pitchCurrent, targetPitch, clamp(dt * 10.5, 0, 1));
    this.bankCurrent = lerp(this.bankCurrent, targetBank, clamp(dt * 6.5, 0, 1));
    this.headLookYaw = lerp(this.headLookYaw, clamp(nextGapOffsetY * 0.04, -0.22, 0.22), clamp(dt * 5, 0, 1));

    this.bodyRig.rotation.order = 'YXZ';
    this.bodyRig.rotation.y = targetYaw;
    this.bodyRig.rotation.x = this.pitchCurrent;
    this.bodyRig.rotation.z = this.bankCurrent;

    // Head lags springily behind torso acceleration & glances smoothly toward next pipe!
    const targetHeadY = clamp(-accelY * 0.0018, -0.09, 0.09);
    const hForce = (targetHeadY - this.headLagY) * 140 - this.headLagVel * 14;
    this.headLagVel += hForce * dt;
    this.headLagY += this.headLagVel * dt;
    this.headGroup.rotation.x = -this.pitchCurrent * 0.35 + this.headLookYaw;
    this.headGroup.position.y = 0.44 + this.headLagY + Math.sin(this.idleHoverTime * 4.5) * 0.018;

    // Spring-damper squash & stretch recovery (feels delightfully plump & alive!)
    const sForce = (1.0 - this.squashY) * 165 - this.squashVel * 13;
    this.squashVel += sForce * dt;
    this.squashY = clamp(this.squashY + this.squashVel * dt, 0.78, 1.22);
    const xzStretch = 1 / Math.sqrt(Math.max(0.75, this.squashY));
    this.bodyRig.scale.set(xzStretch, this.squashY, xzStretch);

    // Subtle spontaneous loose down feathers shedding in fast canyon slipstream!
    if (isPlaying) {
      this.slipFeatherTimer -= dt * (0.45 + speedNorm * 1.4);
      if (this.slipFeatherTimer <= 0) {
        this.slipFeatherTimer = 1.6 + Math.random() * 1.8;
        this.spawnFeatherBurst(1, false);
      }
    }

    // Real avian figure-8 wingbeat kinematics (pronated extended power downstroke -> tucked supinated upstroke!)
    let shoulderZ = 0;
    let shoulderX = 0.06; // pronation/supination pitch twist
    let elbowZ = 0;
    let sweepY = 0;
    let featherSplay = 1.0;
    let liftBobY = 0;

    if (this.isPowerFlapping) {
      this.flapPhase += dt * 4.4;
      if (this.flapPhase >= 1.0) {
        this.isPowerFlapping = false;
        this.flapPhase = 0;
      }
      if (this.flapPhase < 0.42) {
        // POWER DOWNSTROKE: wings fully extend forward-and-high, pronate, then drive forcefully down & back!
        const t = this.flapPhase / 0.42;
        const ease = 1 - Math.pow(1 - t, 2.8);
        shoulderZ = lerp(0.94, -0.84, ease);
        elbowZ = lerp(0.18, -0.34, ease); // snaps straight out for max lift area!
        shoulderX = lerp(-0.18, 0.24, Math.sin(t * Math.PI)); // pronated bite into air
        sweepY = lerp(-0.34, 0.28, ease); // forward-to-back figure-8 arc!
        featherSplay = lerp(1.02, 1.24, Math.sin(t * Math.PI));
        liftBobY = Math.sin(t * Math.PI) * 0.09; // visible Newton's 3rd-law body lift impulse!
      } else {
        // RECOVERY UPSTROKE: wrist folds tightly inward, wing supinates to slice upward with minimal drag!
        const t = (this.flapPhase - 0.42) / 0.58;
        const ease = t * t * (3 - 2 * t);
        shoulderZ = lerp(-0.84, 0.68, ease);
        elbowZ = lerp(-0.34, 0.62, Math.sin(t * Math.PI * 0.85)); // dramatic avian wrist tuck!
        shoulderX = lerp(0.08, -0.28, Math.sin(t * Math.PI)); // supinated low-drag lift recovery
        sweepY = lerp(0.28, -0.22, ease);
        featherSplay = lerp(0.86, 1.0, ease);
      }
    } else if (!isPlaying) {
      // Silky rhythmic figure-8 hover beat
      const raw = this.idleHoverTime * 10.6;
      const cycle = Math.sin(raw);
      shoulderZ = cycle * 0.66 + 0.14;
      elbowZ = Math.max(-0.22, Math.sin(raw - 0.9) * 0.48);
      shoulderX = Math.cos(raw) * 0.16;
      sweepY = Math.cos(raw) * 0.22;
      featherSplay = 1.0 + Math.max(0, -Math.cos(raw)) * 0.12;
      liftBobY = Math.sin(raw - 0.6) * 0.035;
    } else if (this.velYSmoothed < -3.5) {
      // Fast diving tuck: sleek swept-back dihedral glide with trembling tips!
      const diveT = clamp((-this.velYSmoothed - 3.5) / 10, 0, 1);
      shoulderZ = lerp(0.28, 0.64, diveT) + Math.sin(this.idleHoverTime * 20) * 0.035;
      elbowZ = lerp(0.14, 0.46, diveT);
      shoulderX = -0.14 * diveT;
      sweepY = lerp(0.0, 0.24, diveT);
      featherSplay = lerp(0.95, 0.78, diveT);
    } else {
      // Crisp cruising figure-8 wingbeat with smooth elbow lag
      const raw = this.idleHoverTime * 13.0;
      shoulderZ = Math.sin(raw) * 0.44 + 0.16;
      elbowZ = Math.sin(raw - 0.85) * 0.34;
      shoulderX = Math.cos(raw) * 0.12;
      sweepY = Math.cos(raw) * 0.16;
      featherSplay = 1.0 + Math.max(0, -Math.cos(raw)) * 0.1;
      liftBobY = Math.sin(raw - 0.5) * 0.025;
    }

    this.bodyRig.position.y = liftBobY;

    // Apply mirrored shoulder & elbow articulation + per-feather aero wind flutter & splay!
    const aeroFlex = 0.032 + speedNorm * 0.055;
    const liftBend = clamp(-this.velYSmoothed * 0.012, -0.14, 0.16);
    this.leftWingShoulder.rotation.set(shoulderX, sweepY, -shoulderZ);
    this.rightWingShoulder.rotation.set(shoulderX, -sweepY, shoulderZ);
    this.leftWingElbow.rotation.z = -elbowZ - liftBend;
    this.rightWingElbow.rotation.z = elbowZ + liftBend;

    for (const lf of this.leftFeathers) {
      const flutter = Math.sin(this.idleHoverTime * (21 + speedNorm * 12) + lf.phase) * aeroFlex;
      lf.mesh.rotation.x = lf.baseX + flutter + liftBend * 0.55;
      lf.mesh.rotation.z = lf.baseZ * featherSplay;
    }
    for (const rf of this.rightFeathers) {
      const flutter = Math.sin(this.idleHoverTime * (21 + speedNorm * 12) + rf.phase + 0.5) * aeroFlex;
      rf.mesh.rotation.x = rf.baseX + flutter + liftBend * 0.55;
      rf.mesh.rotation.z = rf.baseZ * featherSplay;
    }

    // Tail fan dynamically flares wide during climbs/flaps, dips counter-balancing downstroke & flutters in wind!
    const flare = clamp(1.0 + this.velYSmoothed * 0.032 + (this.isPowerFlapping ? 0.24 : 0), 0.72, 1.38);
    this.tailFan.rotation.x = clamp(-this.velYSmoothed * 0.028 - liftBobY * 1.4, -0.32, 0.25);
    for (const tf of this.tailFeathers) {
      const tFlutter = Math.sin(this.idleHoverTime * (18 + speedNorm * 10) + tf.phase) * (aeroFlex * 1.15);
      tf.mesh.rotation.z = tf.baseAngle * flare;
      tf.mesh.rotation.x = Math.PI * 0.58 + tFlutter;
    }

    this.updateLooseFeathers(dt);
  }

  private updateLooseFeathers(dt: number): void {
    for (let i = this.looseFeathers.length - 1; i >= 0; i--) {
      const f = this.looseFeathers[i];
      f.life += dt;
      if (f.life >= f.maxLife) {
        this.featherFXGroup.remove(f.mesh);
        this.looseFeatherPool.push(f.mesh);
        this.looseFeathers.splice(i, 1);
        continue;
      }
      // Air drag + gentle fluttering drift
      f.vel.multiplyScalar(1 - Math.min(0.95, dt * 1.9));
      f.vel.y -= dt * 2.8;
      f.mesh.position.addScaledVector(f.vel, dt);
      f.mesh.position.x += Math.sin(f.life * 9.5 + i) * dt * 1.4;
      f.mesh.rotation.x += f.rotVel.x * dt;
      f.mesh.rotation.y += f.rotVel.y * dt;
      f.mesh.rotation.z += f.rotVel.z * dt;
      const remain = 1 - f.life / f.maxLife;
      const fade = Math.min(1, remain * 2.2);
      f.mesh.scale.multiplyScalar(Math.max(0.92, 1 - dt * 0.48));
      if (fade < 0.2) f.mesh.visible = fade > 0.05;
    }
  }

  public reset(): void {
    this.isCrashed = false;
    this.isPowerFlapping = false;
    this.flapPhase = 0;
    this.squashY = 1;
    this.squashVel = 0;
    this.headLagY = 0;
    this.headLagVel = 0;
    this.velYSmoothed = 0;
    this.pitchCurrent = 0;
    this.bankCurrent = 0;
    this.bodyRig.rotation.set(0, 0, 0);
    this.bodyRig.position.y = 0;
    this.bodyRig.scale.set(1, 1, 1);
    for (const f of this.looseFeathers) {
      this.featherFXGroup.remove(f.mesh);
      this.looseFeatherPool.push(f.mesh);
    }
    this.looseFeathers.length = 0;
  }
}
