import * as THREE from 'three';
import {
  PROGRESSION,
  WORLD,
  canyonCenterX,
  clamp,
  getFlowSpeed,
  getPipeGap,
  getPipeSpacing,
} from './constants';
import { fbm2, mulberry32 } from './noise';
import type { ProceduralTextureSet } from './textures';

export type ObstacleStyle = 'iron' | 'wood' | 'crane';

export interface PipeGate {
  id: number;
  group: THREE.Group;
  z: number;
  centerX: number;
  gapCenterY: number;
  gapHeight: number;
  upperMouthY: number;
  lowerMouthY: number;
  passed: boolean;
  dripMesh: THREE.Mesh;
  dripPhase: number;
  foamMesh: THREE.Mesh;
  elbowSide: -1 | 1;
  style: ObstacleStyle;
}

export class PipeManager {
  public readonly group = new THREE.Group();
  public readonly gates: PipeGate[] = [];

  private readonly pipeMat: THREE.MeshPhysicalMaterial;
  private readonly innerBoreMat: THREE.MeshStandardMaterial;
  private readonly boreCapMat: THREE.MeshBasicMaterial;
  private readonly ironMat: THREE.MeshStandardMaterial;
  private readonly boltMat: THREE.MeshStandardMaterial;
  private readonly boulderMat: THREE.MeshStandardMaterial;
  private readonly barkMat: THREE.MeshStandardMaterial;
  private readonly woodRingMat: THREE.MeshStandardMaterial;
  private readonly sakuraSprigMat: THREE.MeshStandardMaterial;
  private readonly shelfFungusMat: THREE.MeshStandardMaterial;
  private readonly craneYellowMat: THREE.MeshStandardMaterial;
  private readonly hazardPlateMat: THREE.MeshStandardMaterial;
  private readonly concretePierMat: THREE.MeshStandardMaterial;
  private readonly dripMat: THREE.MeshBasicMaterial;
  private readonly foamMat: THREE.MeshBasicMaterial;

  // Shared procedural high-detail geometries
  private readonly rimLatheGeo: THREE.BufferGeometry;
  private readonly barrelGeo: THREE.BufferGeometry;
  private readonly flangeGeo: THREE.BufferGeometry;
  private readonly boltGeo: THREE.BufferGeometry;
  private readonly elbowGeo: THREE.BufferGeometry;
  private readonly elbowArmGeo: THREE.BufferGeometry;
  private readonly wallPlateGeo: THREE.BufferGeometry;
  private readonly boulderGeo: THREE.BufferGeometry;
  private readonly dripGeo: THREE.BufferGeometry;
  private readonly foamGeo: THREE.BufferGeometry;
  private readonly boreCylGeo: THREE.BufferGeometry;
  private readonly boreCapGeo: THREE.BufferGeometry;
  private readonly gasketGeo: THREE.BufferGeometry;
  private readonly braceGeo: THREE.BufferGeometry;
  private readonly cutCapGeo: THREE.BufferGeometry;
  private readonly logRimGeo: THREE.BufferGeometry;
  private readonly sprigGeo: THREE.BufferGeometry;
  private readonly fungusGeo: THREE.BufferGeometry;
  private readonly craneChordGeo: THREE.BufferGeometry;
  private readonly craneCrossGeo: THREE.BufferGeometry;
  private readonly cranePlateGeo: THREE.BufferGeometry;
  private readonly cranePierGeo: THREE.BufferGeometry;

  private readonly tmpMat4 = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler();
  private readonly tmpScale = new THREE.Vector3(1, 1, 1);

  private lastGapCenterY = 0.6;
  private spawnCounter = 0;
  private rng = mulberry32(20261230);
  private elapsed = 0;

  constructor(private readonly tex: ProceduralTextureSet) {
    // Rich glossy painted cast-iron industrial emerald green enamel!
    this.pipeMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: tex.pipeMap,
      bumpMap: tex.pipeBump,
      bumpScale: 0.085,
      roughnessMap: tex.pipeRough,
      roughness: 0.25,
      metalness: 0.42,
      clearcoat: 0.88,
      clearcoatRoughness: 0.14,
      envMapIntensity: 1.45,
    });

    // Dark wet interior bore inside the flared pipe mouths
    this.innerBoreMat = new THREE.MeshStandardMaterial({
      color: 0x052414,
      roughness: 0.82,
      metalness: 0.28,
      side: THREE.BackSide,
    });
    this.boreCapMat = new THREE.MeshBasicMaterial({
      color: 0x02120a,
      side: THREE.DoubleSide,
    });

    // Exposed weathered dark cast iron for wall brackets & seam gaskets
    this.ironMat = new THREE.MeshStandardMaterial({
      map: tex.ironMap,
      bumpMap: tex.ironBump,
      bumpScale: 0.12,
      roughness: 0.52,
      metalness: 0.78,
      envMapIntensity: 1.1,
    });

    // Machined dark steel hex bolts around flange collars (clear metallic cast-iron contrast!)
    this.boltMat = new THREE.MeshStandardMaterial({
      color: 0x3b4d44,
      roughness: 0.34,
      metalness: 0.86,
      envMapIntensity: 1.35,
    });

    // Wet mossy boulders anchoring lower pipe bases in the turquoise river
    this.boulderMat = new THREE.MeshStandardMaterial({
      map: tex.rockMap,
      bumpMap: tex.rockBump,
      bumpScale: 0.6,
      roughness: 0.48,
      metalness: 0.08,
      vertexColors: true,
    });

    this.dripMat = new THREE.MeshBasicMaterial({
      color: 0xdffbff,
      transparent: true,
      opacity: 0.7,
    });
    this.foamMat = new THREE.MeshBasicMaterial({
      map: this.tex.foamMap,
      transparent: true,
      opacity: 0.76,
      depthWrite: false,
    });

    // Ancient sakura forest cut tree-trunk materials!
    this.barkMat = new THREE.MeshStandardMaterial({
      map: tex.barkMap,
      bumpMap: tex.barkBump,
      bumpScale: 0.28,
      roughness: 0.9,
      metalness: 0.02,
      envMapIntensity: 0.55,
    });

    this.woodRingMat = new THREE.MeshStandardMaterial({
      map: tex.woodRingMap,
      roughness: 0.72,
      metalness: 0.0,
      envMapIntensity: 0.65,
    });

    this.sakuraSprigMat = new THREE.MeshStandardMaterial({
      map: tex.sakuraClusterMap,
      alphaTest: 0.34,
      side: THREE.DoubleSide,
      roughness: 0.54,
      metalness: 0.0,
    });

    this.shelfFungusMat = new THREE.MeshStandardMaterial({
      color: 0xe6d2b5,
      roughness: 0.78,
    });

    // Industrial yellow steel tower-crane lattice girder materials (City biome obstacles!)
    this.craneYellowMat = new THREE.MeshStandardMaterial({
      color: 0xf2b018,
      roughness: 0.36,
      metalness: 0.64,
      envMapIntensity: 1.25,
    });
    this.hazardPlateMat = new THREE.MeshStandardMaterial({
      map: tex.hazardMap,
      roughness: 0.42,
      metalness: 0.35,
      envMapIntensity: 1.0,
    });
    this.concretePierMat = new THREE.MeshStandardMaterial({
      map: tex.concreteMap,
      bumpMap: tex.concreteBump,
      bumpScale: 0.2,
      roughness: 0.88,
      metalness: 0.08,
    });

    // 1. Sculpted beveled flared cast-iron mouth rim using LatheGeometry!
    const R = WORLD.PIPE_BARREL_RADIUS;
    const RR = WORLD.PIPE_RIM_RADIUS;
    const RH = WORLD.PIPE_RIM_HEIGHT;
    const lathePts: THREE.Vector2[] = [
      new THREE.Vector2(R - 0.16, 0.24), // deep inside bore
      new THREE.Vector2(R - 0.12, 0.02),
      new THREE.Vector2(R + 0.08, 0.0), // rounded front lip
      new THREE.Vector2(RR - 0.08, 0.0),
      new THREE.Vector2(RR, 0.08),
      new THREE.Vector2(RR, RH - 0.09),
      new THREE.Vector2(RR - 0.07, RH),
      new THREE.Vector2(R + 0.14, RH),
      new THREE.Vector2(R, RH + 0.12),
    ];
    this.rimLatheGeo = new THREE.LatheGeometry(lathePts, 32);

    this.barrelGeo = new THREE.CylinderGeometry(R, R, 1, 28, 1, false);
    this.flangeGeo = new THREE.CylinderGeometry(RR * 0.91, RR * 0.91, 0.36, 28);
    this.boltGeo = new THREE.CylinderGeometry(0.085, 0.085, 0.15, 6);
    this.elbowGeo = new THREE.TorusGeometry(2.3, R, 18, 22, Math.PI * 0.5);
    this.elbowArmGeo = new THREE.CylinderGeometry(R, R, 14.5, 24);
    this.elbowArmGeo.rotateZ(Math.PI / 2);
    this.wallPlateGeo = new THREE.CylinderGeometry(RR * 1.18, RR * 1.24, 0.45, 20);
    this.wallPlateGeo.rotateZ(Math.PI / 2);

    // Smooth sculpted mossy boulder for lower river pipe base (indexed SphereGeometry = zero flat facets!)
    this.boulderGeo = new THREE.SphereGeometry(1.15, 14, 10);
    const bPos = this.boulderGeo.attributes.position;
    const bCols = new Float32Array(bPos.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < bPos.count; i++) {
      const vx = bPos.getX(i);
      const vy = bPos.getY(i);
      const vz = bPos.getZ(i);
      const n = fbm2(vx * 1.4 + vz * 1.2 + 2.1, vy * 1.6 + 5.7, 3);
      const sc = 0.72 + n * 0.58;
      bPos.setXYZ(i, vx * sc, vy * sc * 0.68, vz * sc);
      const moss = clamp((vy + 0.3) * 0.9, 0, 1);
      c.setRGB(
        0.22 * (1 - moss) + 0.18 * moss + n * 0.1,
        0.24 * (1 - moss) + 0.44 * moss + n * 0.1,
        0.22 * (1 - moss) + 0.16 * moss
      );
      bCols[i * 3] = c.r;
      bCols[i * 3 + 1] = c.g;
      bCols[i * 3 + 2] = c.b;
    }
    this.boulderGeo.setAttribute('color', new THREE.BufferAttribute(bCols, 3));
    this.boulderGeo.computeVertexNormals();

    this.dripGeo = new THREE.ConeGeometry(0.055, 0.28, 6);
    this.dripGeo.rotateX(Math.PI);
    this.foamGeo = new THREE.PlaneGeometry(6.8, 6.8);
    // Fix inner bore z-fighting sawtooth rim: inset bore cleanly inside flared lip!
    this.boreCylGeo = new THREE.CylinderGeometry(
      WORLD.PIPE_BARREL_RADIUS - 0.25,
      WORLD.PIPE_BARREL_RADIUS - 0.25,
      1.3,
      24,
      1,
      true
    );
    this.boreCapGeo = new THREE.CircleGeometry(WORLD.PIPE_BARREL_RADIUS - 0.24, 24);
    this.gasketGeo = new THREE.CylinderGeometry(
      WORLD.PIPE_RIM_RADIUS * 0.925,
      WORLD.PIPE_RIM_RADIUS * 0.925,
      0.06,
      28
    );
    this.braceGeo = new THREE.CylinderGeometry(0.18, 0.22, 8.5, 10);
    // Cut ancient tree-trunk cap & flared bark collar matching EXACT iron pipe collision envelope!
    this.cutCapGeo = new THREE.CircleGeometry(WORLD.PIPE_RIM_RADIUS - 0.06, 26);
    this.logRimGeo = new THREE.CylinderGeometry(
      WORLD.PIPE_BARREL_RADIUS + 0.04,
      WORLD.PIPE_RIM_RADIUS,
      WORLD.PIPE_RIM_HEIGHT + 0.14,
      24
    );
    this.sprigGeo = new THREE.PlaneGeometry(2.5, 2.5);
    this.fungusGeo = new THREE.CylinderGeometry(0.45, 0.3, 0.12, 10, 1, false, 0, Math.PI * 1.15);
    // Yellow steel lattice tower-crane truss geometries (aligned to exact collision envelope!)
    this.craneChordGeo = new THREE.BoxGeometry(0.28, 1, 0.28);
    this.craneCrossGeo = new THREE.BoxGeometry(WORLD.PIPE_BARREL_RADIUS * 1.9, 0.16, 0.16);
    this.cranePlateGeo = new THREE.BoxGeometry(WORLD.PIPE_RIM_RADIUS * 1.88, WORLD.PIPE_RIM_HEIGHT, WORLD.PIPE_RIM_RADIUS * 1.88);
    this.cranePierGeo = new THREE.BoxGeometry(WORLD.PIPE_RIM_RADIUS * 2.1, 2.2, WORLD.PIPE_RIM_RADIUS * 2.1);
  }

  /** Build vertical yellow painted steel tower-crane truss shaft with X-bracing & horizontal collars! */
  private buildCraneMast(length: number): THREE.Group {
    const mast = new THREE.Group();
    const half = WORLD.PIPE_BARREL_RADIUS * 0.86;
    const corners: Array<[number, number]> = [
      [-half, -half],
      [half, -half],
      [half, half],
      [-half, half],
    ];
    for (const [cx, cz] of corners) {
      const chord = new THREE.Mesh(this.craneChordGeo, this.craneYellowMat);
      chord.scale.set(1, length, 1);
      chord.position.set(cx, length * 0.5, cz);
      chord.castShadow = true;
      chord.receiveShadow = true;
      mast.add(chord);
    }

    const bayH = 2.05;
    const bays = Math.max(1, Math.floor(length / bayH));
    const stepH = length / bays;
    const diagLen = Math.hypot(half * 2, stepH);
    const diagAngle = Math.atan2(stepH, half * 2);

    // Batch all horizontal rings & diagonal X-bracing bars into ONE InstancedMesh per mast!
    const totalBars = (bays + 1) * 4 + bays * 8;
    const struts = new THREE.InstancedMesh(this.craneCrossGeo, this.craneYellowMat, totalBars);
    let idx = 0;

    for (let i = 0; i <= bays; i++) {
      const y = i * stepH;
      for (let side = 0; side < 4; side++) {
        this.tmpEuler.set(0, side * Math.PI * 0.5, 0);
        this.tmpQuat.setFromEuler(this.tmpEuler);
        const fx = side === 1 ? half : side === 3 ? -half : 0;
        const fz = side === 0 ? half : side === 2 ? -half : 0;
        this.tmpPos.set(fx, y, fz);
        this.tmpScale.set(0.95, 1, 1);
        this.tmpMat4.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
        struts.setMatrixAt(idx++, this.tmpMat4);
      }
      if (i < bays) {
        const my = y + stepH * 0.5;
        for (let side = 0; side < 4; side++) {
          const fx = side === 1 ? half : side === 3 ? -half : 0;
          const fz = side === 0 ? half : side === 2 ? -half : 0;
          for (const sign of [-1, 1]) {
            this.tmpEuler.set(0, side * Math.PI * 0.5, sign * diagAngle);
            this.tmpQuat.setFromEuler(this.tmpEuler);
            this.tmpPos.set(fx, my, fz);
            this.tmpScale.set(diagLen / (WORLD.PIPE_BARREL_RADIUS * 1.9), 0.8, 0.8);
            this.tmpMat4.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
            struts.setMatrixAt(idx++, this.tmpMat4);
          }
        }
      }
    }
    struts.instanceMatrix.needsUpdate = true;
    mast.add(struts);
    return mast;
  }

  /** Build a flanged collar ring studded with 12 steel hex bolts in a single InstancedMesh draw call! */
  private makeBoltedFlange(y: number): THREE.Group {
    const fg = new THREE.Group();
    fg.position.y = y;
    const ring = new THREE.Mesh(this.flangeGeo, this.pipeMat);
    ring.castShadow = true;
    ring.receiveShadow = true;
    fg.add(ring);

    // Thin dark iron gasket seam bisecting flange
    const gasket = new THREE.Mesh(this.gasketGeo, this.ironMat);
    fg.add(gasket);

    const bolts = new THREE.InstancedMesh(this.boltGeo, this.boltMat, 24);
    const boltRingR = WORLD.PIPE_RIM_RADIUS * 0.81;
    this.tmpEuler.set(0, 0, 0);
    this.tmpQuat.setFromEuler(this.tmpEuler);
    this.tmpScale.set(1, 1, 1);
    let idx = 0;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const bx = Math.cos(a) * boltRingR;
      const bz = Math.sin(a) * boltRingR;
      this.tmpPos.set(bx, 0.19, bz);
      this.tmpMat4.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      bolts.setMatrixAt(idx++, this.tmpMat4);
      this.tmpPos.set(bx, -0.19, bz);
      this.tmpMat4.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      bolts.setMatrixAt(idx++, this.tmpMat4);
    }
    bolts.instanceMatrix.needsUpdate = true;
    fg.add(bolts);
    return fg;
  }

  private buildGate(z: number, scoreForDifficulty: number, style: ObstacleStyle): PipeGate {
    const id = this.spawnCounter++;
    const gapHeight = getPipeGap(scoreForDifficulty);

    // Constrain vertical gap center within reachable bounds + smooth maximum jump step
    const safeMin = Math.max(
      WORLD.BIRD_MIN_Y + gapHeight * 0.5 + 1.0,
      PROGRESSION.GAP_CENTER_MIN
    );
    const safeMax = Math.min(
      WORLD.BIRD_MAX_Y - gapHeight * 0.5 - 0.8,
      PROGRESSION.GAP_CENTER_MAX
    );

    let gapCenterY: number;
    if (id === 0) {
      gapCenterY = 0.8;
    } else if (id === 1) {
      gapCenterY = 2.0;
    } else {
      const step = (this.rng() * 2 - 1) * PROGRESSION.MAX_GAP_STEP;
      gapCenterY = clamp(this.lastGapCenterY + step, safeMin, safeMax);
    }
    this.lastGapCenterY = gapCenterY;

    const upperMouthY = gapCenterY + gapHeight * 0.5;
    const lowerMouthY = gapCenterY - gapHeight * 0.5;
    const centerX = canyonCenterX(z);
    const elbowSide: -1 | 1 = id % 3 === 1 ? -1 : 1;

    const group = new THREE.Group();
    group.position.set(centerX, 0, z);

    const upperGroup = new THREE.Group();
    const lowerGroup = new THREE.Group();
    group.add(upperGroup, lowerGroup);

    const elbowTurnY = Math.max(upperMouthY + 4.8, 9.6);
    const uBarrelLen = Math.max(2.0, elbowTurnY - (upperMouthY + WORLD.PIPE_RIM_HEIGHT));
    const armY = elbowTurnY + 2.3;
    const lBottomY = WORLD.WATER_Y - 2.5;
    const lBarrelTopY = lowerMouthY - WORLD.PIPE_RIM_HEIGHT;
    const lBarrelLen = Math.max(1.5, lBarrelTopY - lBottomY);

    if (style === 'crane') {
      // ------------------------------------------------------------------
      // YELLOW STEEL TOWER-CRANE LATTICE GIRDERS (City construction biome!)
      // ------------------------------------------------------------------
      const uPlate = new THREE.Mesh(this.cranePlateGeo, this.hazardPlateMat);
      uPlate.position.y = upperMouthY + WORLD.PIPE_RIM_HEIGHT * 0.5;
      uPlate.castShadow = true;
      uPlate.receiveShadow = true;
      upperGroup.add(uPlate);

      const uMastLen = uBarrelLen + 10.5;
      const uMast = this.buildCraneMast(uMastLen);
      uMast.position.y = upperMouthY + WORLD.PIPE_RIM_HEIGHT;
      upperGroup.add(uMast);

      // Horizontal yellow steel crane jib arm tying straight into the skyscraper facade!
      const hJib = this.buildCraneMast(12.5);
      hJib.rotation.z = elbowSide === 1 ? -Math.PI * 0.5 : Math.PI * 0.5;
      hJib.position.set(elbowSide * 1.2, elbowTurnY + 2.0, 0);
      upperGroup.add(hJib);

      // Lower rising steel crane mast anchored to a heavy concrete canal pier!
      const lPlate = new THREE.Mesh(this.cranePlateGeo, this.hazardPlateMat);
      lPlate.position.y = lowerMouthY - WORLD.PIPE_RIM_HEIGHT * 0.5;
      lPlate.castShadow = true;
      lPlate.receiveShadow = true;
      lowerGroup.add(lPlate);

      const lMast = this.buildCraneMast(lBarrelLen + 0.4);
      lMast.position.y = lBottomY;
      lowerGroup.add(lMast);

      const pier = new THREE.Mesh(this.cranePierGeo, this.concretePierMat);
      pier.position.y = WORLD.WATER_Y + 0.25;
      lowerGroup.add(pier);
    } else if (style === 'wood') {
      // -------------------------------------------------------------
      // ANCIENT CUT TREE TRUNKS (Sakura Forest biome — exact hitbox!)
      // -------------------------------------------------------------
      // Upper hanging cut log with concentric wood-ring sawn cross-section facing down
      const uCollar = new THREE.Mesh(this.logRimGeo, this.barkMat);
      uCollar.position.y = upperMouthY + WORLD.PIPE_RIM_HEIGHT * 0.5;
      uCollar.castShadow = true;
      uCollar.receiveShadow = true;
      const uWoodCap = new THREE.Mesh(this.cutCapGeo, this.woodRingMat);
      uWoodCap.rotation.x = Math.PI / 2;
      uWoodCap.position.y = upperMouthY - 0.06;
      upperGroup.add(uCollar, uWoodCap);

      const uTrunk = new THREE.Mesh(this.barrelGeo, this.barkMat);
      uTrunk.scale.set(1.02, uBarrelLen + 0.5, 1.02);
      uTrunk.position.y = upperMouthY + WORLD.PIPE_RIM_HEIGHT + uBarrelLen * 0.5;
      uTrunk.castShadow = true;
      uTrunk.receiveShadow = true;
      upperGroup.add(uTrunk);

      // Curved gnarled tree branch sweeping out into forest cliff wall
      const elbowWrap = new THREE.Group();
      elbowWrap.position.set(elbowSide * 2.3, elbowTurnY, 0);
      elbowWrap.rotation.y = elbowSide === 1 ? Math.PI : 0;
      const bough = new THREE.Mesh(this.elbowGeo, this.barkMat);
      bough.castShadow = true;
      elbowWrap.add(bough);
      upperGroup.add(elbowWrap);

      const arm = new THREE.Mesh(this.elbowArmGeo, this.barkMat);
      arm.position.set(elbowSide * (2.3 + 7.25), armY, 0);
      arm.castShadow = true;
      upperGroup.add(arm);

      // Sprouting pink sakura blossom sprigs & forest shelf mushrooms on the upper trunk!
      for (let s = 0; s < 3; s++) {
        const sprig = new THREE.Mesh(this.sprigGeo, this.sakuraSprigMat);
        const a = (s / 3) * Math.PI * 2 + this.rng() * 0.8;
        sprig.position.set(
          Math.cos(a) * (WORLD.PIPE_BARREL_RADIUS + 0.55),
          upperMouthY + 2.2 + s * 1.4,
          Math.sin(a) * (WORLD.PIPE_BARREL_RADIUS + 0.55)
        );
        sprig.rotation.y = a + Math.PI * 0.5;
        const sc = 0.8 + this.rng() * 0.5;
        sprig.scale.setScalar(sc);
        upperGroup.add(sprig);
      }

      // Lower rising sawn ancient tree stump with creamy annual wood rings facing up!
      const lCollar = new THREE.Mesh(this.logRimGeo, this.barkMat);
      lCollar.rotation.x = Math.PI;
      lCollar.position.y = lowerMouthY - WORLD.PIPE_RIM_HEIGHT * 0.5;
      lCollar.castShadow = true;
      lCollar.receiveShadow = true;
      const lWoodCap = new THREE.Mesh(this.cutCapGeo, this.woodRingMat);
      lWoodCap.rotation.x = -Math.PI / 2;
      lWoodCap.position.y = lowerMouthY + 0.06;
      lowerGroup.add(lCollar, lWoodCap);

      const lTrunk = new THREE.Mesh(this.barrelGeo, this.barkMat);
      lTrunk.scale.set(1.04, lBarrelLen + 0.5, 1.04);
      lTrunk.position.y = lBottomY + lBarrelLen * 0.5;
      lTrunk.castShadow = true;
      lTrunk.receiveShadow = true;
      lowerGroup.add(lTrunk);

      // Cute forest shelf fungi & cherry blossom tufts sprouting off the lower trunk bark
      for (let m = 0; m < 2; m++) {
        const fungi = new THREE.Mesh(this.fungusGeo, this.shelfFungusMat);
        const a = m * Math.PI * 0.9 + this.rng() * 0.8;
        fungi.position.set(
          Math.cos(a) * (WORLD.PIPE_BARREL_RADIUS + 0.14),
          lowerMouthY - 2.0 - m * 1.6,
          Math.sin(a) * (WORLD.PIPE_BARREL_RADIUS + 0.14)
        );
        fungi.rotation.y = -a;
        lowerGroup.add(fungi);
      }
      if (lBarrelLen > 2.2) {
        const sprig = new THREE.Mesh(this.sprigGeo, this.sakuraSprigMat);
        sprig.position.set(-elbowSide * (WORLD.PIPE_BARREL_RADIUS + 0.65), lowerMouthY - 2.3, 0.5);
        sprig.rotation.y = this.rng() * Math.PI;
        sprig.scale.setScalar(0.95);
        lowerGroup.add(sprig);
      }
    } else {
      // -----------------------------------------
      // UPPER HANGING CAST-IRON PIPE + 90° ELBOW!
      // -----------------------------------------
      const uRim = new THREE.Mesh(this.rimLatheGeo, this.pipeMat);
      uRim.position.y = upperMouthY;
      uRim.castShadow = true;
      uRim.receiveShadow = true;
      upperGroup.add(uRim);

      const uBore = new THREE.Mesh(this.boreCylGeo, this.innerBoreMat);
      uBore.position.y = upperMouthY + 0.72;
      const uCap = new THREE.Mesh(this.boreCapGeo, this.boreCapMat);
      uCap.rotation.x = Math.PI / 2;
      uCap.position.y = upperMouthY + 1.24;
      upperGroup.add(uBore, uCap);

      const uBarrel = new THREE.Mesh(this.barrelGeo, this.pipeMat);
      uBarrel.scale.set(1, uBarrelLen + 0.3, 1);
      uBarrel.position.y = upperMouthY + WORLD.PIPE_RIM_HEIGHT + uBarrelLen * 0.5;
      uBarrel.castShadow = true;
      uBarrel.receiveShadow = true;
      upperGroup.add(uBarrel);

      upperGroup.add(this.makeBoltedFlange(upperMouthY + WORLD.PIPE_RIM_HEIGHT + 1.55));
      if (uBarrelLen > 4.6) {
        upperGroup.add(this.makeBoltedFlange(upperMouthY + WORLD.PIPE_RIM_HEIGHT + 4.1));
      }

      const elbowWrap = new THREE.Group();
      elbowWrap.position.set(elbowSide * 2.3, elbowTurnY, 0);
      elbowWrap.rotation.y = elbowSide === 1 ? Math.PI : 0;
      const elbowMesh = new THREE.Mesh(this.elbowGeo, this.pipeMat);
      elbowMesh.castShadow = true;
      elbowMesh.receiveShadow = true;
      elbowWrap.add(elbowMesh);
      upperGroup.add(elbowWrap);

      const arm = new THREE.Mesh(this.elbowArmGeo, this.pipeMat);
      arm.position.set(elbowSide * (2.3 + 7.25), armY, 0);
      arm.castShadow = true;
      arm.receiveShadow = true;
      upperGroup.add(arm);

      const plate = new THREE.Mesh(this.wallPlateGeo, this.ironMat);
      plate.position.set(elbowSide * 8.4, armY, 0);
      upperGroup.add(plate);
      const outerAnchor = new THREE.Mesh(this.wallPlateGeo, this.ironMat);
      outerAnchor.position.set(elbowSide * 13.0, armY, 0);
      upperGroup.add(outerAnchor);

      const hFlange = this.makeBoltedFlange(0);
      hFlange.rotation.z = Math.PI / 2;
      hFlange.position.set(elbowSide * 4.4, armY, 0);
      upperGroup.add(hFlange);

      if (id % 2 === 0) {
        const brace = new THREE.Mesh(this.braceGeo, this.ironMat);
        brace.position.set(elbowSide * 1.15, armY + 4.2, 0);
        upperGroup.add(brace);
      }

      // -----------------------------------------
      // LOWER RISING CAST-IRON PIPE + RIVER ROCKS
      // -----------------------------------------
      const lRim = new THREE.Mesh(this.rimLatheGeo, this.pipeMat);
      lRim.rotation.x = Math.PI;
      lRim.position.y = lowerMouthY;
      lRim.castShadow = true;
      lRim.receiveShadow = true;
      lowerGroup.add(lRim);

      const lBore = new THREE.Mesh(this.boreCylGeo, this.innerBoreMat);
      lBore.position.y = lowerMouthY - 0.72;
      const lCap = new THREE.Mesh(this.boreCapGeo, this.boreCapMat);
      lCap.rotation.x = Math.PI / 2;
      lCap.position.y = lowerMouthY - 1.24;
      lowerGroup.add(lBore, lCap);

      const lBarrel = new THREE.Mesh(this.barrelGeo, this.pipeMat);
      lBarrel.scale.set(1, lBarrelLen + 0.3, 1);
      lBarrel.position.y = lBottomY + lBarrelLen * 0.5;
      lBarrel.castShadow = true;
      lBarrel.receiveShadow = true;
      lowerGroup.add(lBarrel);

      if (lBarrelLen > 2.4) {
        lowerGroup.add(this.makeBoltedFlange(lBarrelTopY - 1.5));
      }
      if (lBarrelLen > 5.8) {
        lowerGroup.add(this.makeBoltedFlange(lBarrelTopY - 4.7));
      }
    }

    // Wet mossy boulders hugging pipe/trunk where it pierces the river!
    for (let b = 0; b < 5; b++) {
      const a = (b / 5) * Math.PI * 2 + this.rng() * 0.6;
      const dist = WORLD.PIPE_BARREL_RADIUS + 0.45 + this.rng() * 0.75;
      const rock = new THREE.Mesh(this.boulderGeo, this.boulderMat);
      rock.position.set(
        Math.cos(a) * dist,
        WORLD.WATER_Y + 0.05 + this.rng() * 0.55,
        Math.sin(a) * dist
      );
      rock.scale.set(0.75 + this.rng() * 0.65, 0.7 + this.rng() * 0.5, 0.8 + this.rng() * 0.55);
      rock.rotation.set(this.rng() * 0.5, this.rng() * Math.PI * 2, this.rng() * 0.5);
      rock.receiveShadow = true;
      lowerGroup.add(rock);
    }

    // Frothy swirling white water foam ring around base (shared material — zero GC/shader churn!)
    const foamMesh = new THREE.Mesh(this.foamGeo, this.foamMat);
    foamMesh.rotation.x = -Math.PI / 2;
    foamMesh.position.y = WORLD.WATER_Y + 0.36;
    lowerGroup.add(foamMesh);

    // Falling condensation water drip from upper mouth
    const dripMesh = new THREE.Mesh(this.dripGeo, this.dripMat);
    dripMesh.position.set(WORLD.PIPE_RIM_RADIUS * 0.72, upperMouthY - 0.1, 0.4);
    group.add(dripMesh);

    this.group.add(group);
    // Freeze static sub-part matrices on pipe/trunk/crane gate for lower CPU overhead every frame!
    group.traverse((obj) => {
      if (obj === dripMesh || obj === foamMesh) return;
      obj.updateMatrix();
      obj.matrixAutoUpdate = false;
    });
    group.updateMatrixWorld(true);
    return {
      id,
      group,
      z,
      centerX,
      gapCenterY,
      gapHeight,
      upperMouthY,
      lowerMouthY,
      passed: false,
      dripMesh,
      dripPhase: this.rng() * Math.PI * 2,
      foamMesh,
      elbowSide,
      style,
    };
  }

  public reset(): void {
    for (const g of this.gates) {
      this.group.remove(g.group);
    }
    this.gates.length = 0;
    this.lastGapCenterY = 0.8;
    this.spawnCounter = 0;
    this.rng = mulberry32(Math.floor(Math.random() * 999999) + 17);

    // Seed initial row of receding green cast-iron pipes down the sunlit canyon!
    let cursorZ = -28;
    for (let i = 0; i < WORLD.PIPE_COUNT; i++) {
      const gate = this.buildGate(cursorZ, i, 'iron');
      this.gates.push(gate);
      cursorZ -= getPipeSpacing(getFlowSpeed(i));
    }
  }

  /** Recycle passed gates behind camera & spawn matching biome obstacles (iron pipes / cut wood trunks / yellow crane trusses!) */
  public update(
    dt: number,
    playerZ: number,
    currentScore: number,
    style: ObstacleStyle = 'iron'
  ): void {
    this.elapsed += dt;

    // Recycle gates behind camera
    while (this.gates.length > 0 && this.gates[0].z > playerZ + 18) {
      const old = this.gates.shift()!;
      this.group.remove(old.group);

      const last = this.gates[this.gates.length - 1];
      const nextDifficultyScore = currentScore + this.gates.length + 1;
      const spacing = getPipeSpacing(getFlowSpeed(nextDifficultyScore));
      const fresh = this.buildGate(last.z - spacing, nextDifficultyScore, style);
      this.gates.push(fresh);
    }

    for (const g of this.gates) {
      // Animate falling water drip under upper rim
      const fallT = ((this.elapsed * 0.95 + g.dripPhase) % 2.4) / 2.4;
      g.dripMesh.position.y = g.upperMouthY - Math.pow(fallT, 1.8) * 6.5;
      g.dripMesh.visible = g.dripMesh.position.y > g.lowerMouthY;

      // Animate river foam ring gently swirling
      const pulse = 1 + Math.sin(this.elapsed * 2.4 + g.dripPhase) * 0.06;
      g.foamMesh.scale.set(pulse, pulse, 1);
      g.foamMesh.rotation.z = this.elapsed * 0.28 + g.dripPhase;
    }
  }

  /** Accurate fair collision test against flared rims + barrels (strictly synced to rendered pipe!) */
  public checkCollision(
    birdX: number,
    birdY: number,
    birdZ: number
  ): { hit: boolean; hitType: 'pipe' | 'none'; nearMiss: boolean; nearGate: PipeGate | null } {
    const birdR = WORLD.BIRD_HIT_RADIUS;
    let nearMiss = false;
    let nearGate: PipeGate | null = null;

    for (const g of this.gates) {
      const dz = Math.abs(birdZ - g.z);
      if (dz > WORLD.PIPE_RIM_RADIUS + birdR + 0.35) continue;
      const dx = birdX - g.centerX;
      const horizDist = Math.hypot(dx, dz);

      // Barrel radius vs flared rim mouth radius with tiny player-friendly forgiveness
      const rimR = WORLD.PIPE_RIM_RADIUS - WORLD.PIPE_HIT_FORGIVENESS;
      const barrelR = WORLD.PIPE_BARREL_RADIUS - WORLD.PIPE_HIT_FORGIVENESS;

      // Upper pipe check
      if (birdY + birdR > g.upperMouthY) {
        const inRimZone = birdY - birdR < g.upperMouthY + WORLD.PIPE_RIM_HEIGHT;
        const targetR = inRimZone ? rimR : barrelR;
        if (horizDist < targetR + birdR) {
          return { hit: true, hitType: 'pipe', nearMiss: false, nearGate: g };
        }
      }

      // Lower pipe check
      if (birdY - birdR < g.lowerMouthY) {
        const inRimZone = birdY + birdR > g.lowerMouthY - WORLD.PIPE_RIM_HEIGHT;
        const targetR = inRimZone ? rimR : barrelR;
        if (horizDist < targetR + birdR) {
          return { hit: true, hitType: 'pipe', nearMiss: false, nearGate: g };
        }
      }

      // Check close scrape margin when slicing straight through!
      if (dz < 0.7 && !g.passed) {
        const clearanceTop = g.upperMouthY - (birdY + birdR);
        const clearanceBot = birdY - birdR - g.lowerMouthY;
        const minClear = Math.min(clearanceTop, clearanceBot);
        if (minClear >= 0 && minClear < 0.58) {
          nearMiss = true;
          nearGate = g;
        }
      }
    }

    return { hit: false, hitType: 'none', nearMiss, nearGate };
  }

  public getNextGate(playerZ: number): PipeGate | null {
    for (const g of this.gates) {
      if (!g.passed && g.z < playerZ + 0.5) return g;
    }
    return null;
  }
}
