import * as THREE from 'three';
import {
  WORLD,
  canyonCenterX,
  clamp,
  lerp,
  smoothstep,
} from './constants';
import { FluffyMacawFlock } from './macaws';
import {
  MAX_RIVER_PIPES,
  createPlungePoolShaderMaterial,
  createRiverShaderMaterial,
  createWaterfallShaderMaterial,
} from './water';
import { fbm2, hash2, mulberry32, ridgedFbm2 } from './noise';
import type { ProceduralTextureSet } from './textures';

export type SegmentBiome = 'sewer_entry' | 'sewer' | 'emergence' | 'forest' | 'sakura' | 'city';

export interface CanyonMood {
  golden: number;     // 0..1 golden hour warmth
  night: number;      // 0..1 moonlit starry night
  dawn: number;       // 0..1 pastel rose dawn
  biomeBlend: number; // 0 = Emerald Canyon, 1 = Pink Sakura Open Forest
  sewerBlend: number; // 1 = inside underground brick sewer, 0 = open surface world!
  cityBlend: number;  // 1 = urban construction skyscraper corridor
  nextSegmentBiome: SegmentBiome;
  fogNear: number;
  fogFar: number;
  fogColor: THREE.Color;
}

interface CanyonSegment {
  group: THREE.Group;
  baseZ: number;
  biome: SegmentBiome;
  waterfalls: Array<{
    wfMat: THREE.ShaderMaterial;
    poolMat: THREE.ShaderMaterial;
    mistSprites: THREE.Sprite[];
    sprayDrops: THREE.Sprite[];
    phase: number;
    topY: number;
  }>;
  uniqueGeos: THREE.BufferGeometry[];
  instancedMeshes: THREE.InstancedMesh[];
}

export class CanyonWorld {
  public readonly group = new THREE.Group();
  public readonly skyMesh: THREE.Mesh;
  private readonly skyMat: THREE.ShaderMaterial;
  private readonly riverMat: THREE.ShaderMaterial;
  private readonly riverMesh: THREE.Mesh;
  private readonly rockMat: THREE.MeshStandardMaterial;
  private readonly soilMat: THREE.MeshStandardMaterial;
  private readonly brickMat: THREE.MeshStandardMaterial;
  private readonly tunnelIronMat: THREE.MeshStandardMaterial;
  private readonly lanternBulbMat: THREE.MeshBasicMaterial;
  private readonly lanternGlowMat: THREE.SpriteMaterial;
  private readonly lanternHousingGeo: THREE.BufferGeometry;
  private readonly lanternBulbGeo: THREE.BufferGeometry;
  private readonly concreteMat: THREE.MeshStandardMaterial;
  private readonly craneYellowMat: THREE.MeshStandardMaterial;
  private readonly safetyNetMat: THREE.MeshBasicMaterial;
  private readonly hazardCurbMat: THREE.MeshStandardMaterial;
  private readonly beaconMat: THREE.MeshBasicMaterial;
  private readonly beaconGlowMat: THREE.SpriteMaterial;
  private readonly beaconGeo: THREE.BufferGeometry;
  private readonly mossBushMat: THREE.MeshLambertMaterial;
  private readonly sakuraBushMat: THREE.MeshLambertMaterial;
  private readonly fernMat: THREE.MeshLambertMaterial;
  private readonly broadleafMat: THREE.MeshLambertMaterial;
  private readonly vineMat: THREE.MeshLambertMaterial;
  private readonly blossomMat: THREE.MeshLambertMaterial;
  private readonly palmTrunkMat: THREE.MeshStandardMaterial;
  private readonly sakuraTrunkMat: THREE.MeshStandardMaterial;
  private readonly boulderMat: THREE.MeshStandardMaterial;
  private readonly godRayMat: THREE.MeshBasicMaterial;
  private readonly motesMat: THREE.PointsMaterial;
  private readonly foliageUniforms = { uTime: { value: 0 } };

  private readonly segments: CanyonSegment[] = [];
  private readonly macawFlock: FluffyMacawFlock;
  private readonly motes: THREE.Points;
  private readonly motePositions: Float32Array;
  private readonly motePhases: Float32Array;
  private readonly cloudGroup = new THREE.Group();
  private readonly clouds: Array<{ sprite: THREE.Sprite; offsetX: number; offsetZ: number; y: number; speed: number }> = [];
  private nextRearZ: number;
  private nextFrontZ: number;
  private readonly segLen = WORLD.CANYON_SEGMENT_LEN;
  private readonly segCount = WORLD.CANYON_SEGMENT_COUNT;
  private elapsed = 0;

  // Shared procedural geometries reused across ALL segments via InstancedMesh!
  private readonly fernGeo: THREE.BufferGeometry;
  private readonly broadleafGeo: THREE.BufferGeometry;
  private readonly vineGeo: THREE.BufferGeometry;
  private readonly blossomGeo: THREE.BufferGeometry;
  private readonly bushGeo: THREE.BufferGeometry;
  private readonly boulderGeo: THREE.BufferGeometry;
  private readonly palmTrunkGeo: THREE.BufferGeometry;
  private readonly godRayGeo: THREE.PlaneGeometry;

  // Scratch transform helpers for zero-allocation segment creation
  private readonly tmpMat4 = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpColor = new THREE.Color();

  constructor(private readonly tex: ProceduralTextureSet) {
    // 1. Tropical azure sky dome with drifting cumulus clouds & dynamic sun warmth
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uGolden: { value: 0 },
        uNight: { value: 0 },
        uDawn: { value: 0 },
        uBiome: { value: 0 },
        uSunDir: { value: new THREE.Vector3(-0.26, 0.56, -0.78).normalize() },
        uMoonDir: { value: new THREE.Vector3(0.28, 0.48, -0.83).normalize() },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorldDir;
        void main() {
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uGolden;
        uniform float uNight;
        uniform float uDawn;
        uniform float uBiome;
        uniform vec3 uSunDir;
        uniform vec3 uMoonDir;
        varying vec3 vWorldDir;

        float hash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
            mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }
        float fbm(vec2 p) {
          float s = 0.0;
          float a = 0.5;
          for (int i = 0; i < 4; i++) {
            s += noise(p) * a;
            p *= 2.04;
            a *= 0.5;
          }
          return s;
        }

        void main() {
          vec3 d = normalize(vWorldDir);
          // Blend Day -> Golden Hour -> Moonlit Night -> Rose Dawn seamlessly!
          vec3 zenithDay    = mix(vec3(0.035, 0.24, 0.82), vec3(0.14, 0.22, 0.68), uBiome * 0.45);
          vec3 horizonDay   = mix(vec3(0.46, 0.80, 0.78), vec3(0.86, 0.68, 0.78), uBiome * 0.62);
          vec3 zenithGold   = vec3(0.14, 0.14, 0.46);
          vec3 horizonGold  = vec3(0.96, 0.44, 0.16);
          vec3 zenithNight  = vec3(0.012, 0.025, 0.09);
          vec3 horizonNight = vec3(0.055, 0.11, 0.22);
          vec3 zenithDawn   = vec3(0.16, 0.22, 0.58);
          vec3 horizonDawn  = vec3(0.95, 0.60, 0.66);

          vec3 zenith = zenithDay;
          vec3 horizon = horizonDay;
          zenith  = mix(zenith,  zenithGold,  uGolden);
          horizon = mix(horizon, horizonGold, uGolden);
          zenith  = mix(zenith,  zenithNight, uNight);
          horizon = mix(horizon, horizonNight, uNight);
          zenith  = mix(zenith,  zenithDawn,  uDawn);
          horizon = mix(horizon, horizonDawn, uDawn);

          vec3 col = mix(horizon, zenith, pow(clamp(d.y, 0.0001, 1.0), 0.52));
          if (d.y < 0.0) {
            vec3 groundTint = mix(vec3(0.03, 0.18, 0.17), vec3(0.02, 0.05, 0.09), uNight);
            col = mix(horizon, groundTint, clamp(-d.y * 2.5, 0.0, 1.0));
          }

          // Sun halo & disc (fades cleanly at night)
          float sunVis = 1.0 - uNight * 0.96;
          float sunDot = clamp(dot(d, normalize(uSunDir)), 0.0001, 1.0);
          vec3 sunTint = mix(vec3(1.0, 0.96, 0.85), vec3(1.0, 0.62, 0.24), clamp(uGolden + uDawn * 0.6, 0.0, 1.0));
          col += sunTint * (pow(sunDot, 12.0) * 0.42 + pow(sunDot, 220.0) * 1.4) * sunVis;

          // Silver-ivory full moon & soft halo during night!
          float moonDot = clamp(dot(d, normalize(uMoonDir)), 0.0001, 1.0);
          float moonDisc = smoothstep(0.9965, 0.9982, moonDot);
          vec3 moonCol = vec3(0.90, 0.94, 1.0);
          col += moonCol * (pow(moonDot, 16.0) * 0.34 + moonDisc * 2.4) * uNight;

          // Twinkling procedural stars across the night sky dome!
          if (uNight > 0.05 && d.y > 0.06) {
            vec2 starUv = d.xz / (d.y + 0.35) * 48.0;
            vec2 cell = floor(starUv);
            vec2 f = fract(starUv) - 0.5;
            float sh = hash(cell);
            if (sh > 0.94) {
              float dist = length(f);
              float twinkle = 0.6 + 0.4 * sin(uTime * (2.5 + sh * 4.0) + sh * 90.0);
              float star = smoothstep(0.16, 0.02, dist) * twinkle * smoothstep(0.06, 0.28, d.y);
              col += vec3(0.92, 0.96, 1.0) * star * uNight * 1.25;
            }
          }

          // Multi-layered volumetric 3D-lit cumulus + high wispy cirrus clouds (rich even right above horizon!)
          if (d.y > 0.005) {
            vec2 cuv1 = d.xz / (d.y + 0.18) * 1.15 + vec2(uTime * 0.011, uTime * 0.02);
            float cl1 = fbm(cuv1);
            float cl1Top = fbm(cuv1 + vec2(0.12, 0.08));
            float mask1 = smoothstep(0.41, 0.68, cl1) * smoothstep(0.005, 0.16, d.y);

            // High wispy cirrus streaks for genuine atmospheric altitude!
            vec2 cuv2 = d.xz / (d.y + 0.36) * 2.2 + vec2(-uTime * 0.006, uTime * 0.014);
            float cirrus = smoothstep(0.56, 0.82, fbm(cuv2)) * smoothstep(0.06, 0.32, d.y) * 0.42;

            // Lit ivory cloud tops vs soft cool blue-lavender shaded undersides
            float shade = clamp(0.5 + (cl1Top - cl1) * 3.4, 0.2, 1.0);
            vec3 clBright = vec3(1.0, 0.995, 0.98);
            vec3 clShade  = vec3(0.70, 0.80, 0.90);
            clBright = mix(clBright, vec3(1.0, 0.88, 0.93), uBiome * 0.5);
            clShade  = mix(clShade,  vec3(0.76, 0.64, 0.78), uBiome * 0.5);
            clBright = mix(clBright, vec3(1.0, 0.78, 0.52), uGolden);
            clShade  = mix(clShade,  vec3(0.58, 0.42, 0.54), uGolden);
            clBright = mix(clBright, vec3(0.24, 0.34, 0.52), uNight);
            clShade  = mix(clShade,  vec3(0.07, 0.11, 0.22), uNight);
            clBright = mix(clBright, vec3(1.0, 0.82, 0.86), uDawn);

            vec3 clCol = mix(clShade, clBright, shade);
            col = mix(col, clCol, mask1 * mix(0.86, 0.52, uNight));
            col = mix(col, clBright, cirrus * mix(0.62, 0.22, uNight));
          }

          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(260, 24, 16), this.skyMat);
    this.skyMesh.renderOrder = -10;
    this.group.add(this.skyMesh);

    // 2. Shared PBR materials with GPU wind-sway hook (ZERO JS CPU overhead for swaying vines/ferns!)
    this.rockMat = new THREE.MeshStandardMaterial({
      map: tex.rockMap,
      bumpMap: tex.rockBump,
      bumpScale: 0.85,
      roughnessMap: tex.rockRough,
      roughness: 0.82,
      metalness: 0.08,
      vertexColors: true,
      envMapIntensity: 0.88,
    });

    // High-detail wet organic forest floor soil / moss / fallen-leaf embankment material
    this.soilMat = new THREE.MeshStandardMaterial({
      map: tex.soilMap,
      bumpMap: tex.soilBump,
      bumpScale: 0.72,
      roughnessMap: tex.soilRough,
      roughness: 0.86,
      metalness: 0.04,
      vertexColors: true,
      envMapIntensity: 0.72,
    });

    this.boulderMat = new THREE.MeshStandardMaterial({
      map: tex.rockMap,
      bumpMap: tex.rockBump,
      bumpScale: 0.95,
      roughnessMap: tex.rockRough,
      roughness: 0.44,
      metalness: 0.08,
      vertexColors: true,
      envMapIntensity: 0.95,
    });

    // Restore rich natural botanical depth now that geometry normal NaN bug is eliminated!
    this.mossBushMat = this.attachWindSway(
      new THREE.MeshLambertMaterial({
        map: tex.bushClusterMap,
        alphaTest: 0.36,
        side: THREE.DoubleSide,
        emissive: new THREE.Color(0x163c14),
        emissiveIntensity: 0.28,
      }),
      0.11,
      1.35,
      true
    );

    this.sakuraBushMat = this.attachWindSway(
      new THREE.MeshLambertMaterial({
        map: tex.sakuraClusterMap,
        alphaTest: 0.34,
        side: THREE.DoubleSide,
        emissive: new THREE.Color(0x461528),
        emissiveIntensity: 0.32,
      }),
      0.13,
      1.45,
      true
    );

    this.palmTrunkMat = new THREE.MeshStandardMaterial({
      color: 0x4b3a25,
      roughness: 0.92,
      metalness: 0.02,
    });

    this.sakuraTrunkMat = new THREE.MeshStandardMaterial({
      map: tex.barkMap,
      bumpMap: tex.barkBump,
      bumpScale: 0.3,
      roughness: 0.88,
      metalness: 0.02,
    });

    this.fernMat = this.attachWindSway(
      new THREE.MeshLambertMaterial({
        map: tex.fernMap,
        alphaTest: 0.34,
        side: THREE.DoubleSide,
        emissive: new THREE.Color(0x184214),
        emissiveIntensity: 0.28,
      }),
      0.24,
      2.1,
      true
    );

    this.broadleafMat = this.attachWindSway(
      new THREE.MeshLambertMaterial({
        map: tex.broadleafMap,
        alphaTest: 0.36,
        side: THREE.DoubleSide,
        emissive: new THREE.Color(0x143c12),
        emissiveIntensity: 0.28,
      }),
      0.16,
      1.6,
      true
    );

    this.vineMat = this.attachWindSway(
      new THREE.MeshLambertMaterial({
        map: tex.vineMap,
        alphaTest: 0.32,
        side: THREE.DoubleSide,
        emissive: new THREE.Color(0x143812),
        emissiveIntensity: 0.26,
      }),
      0.34,
      1.45,
      false
    );

    this.blossomMat = new THREE.MeshLambertMaterial({
      map: tex.blossomMap,
      alphaTest: 0.32,
      side: THREE.DoubleSide,
      emissive: new THREE.Color(0x280812),
      emissiveIntensity: 0.28,
    });

    // Underground wet-brick sewer tunnel materials & warm amber caged wall lanterns!
    this.brickMat = new THREE.MeshStandardMaterial({
      map: tex.brickMap,
      bumpMap: tex.brickBump,
      bumpScale: 0.42,
      roughnessMap: tex.brickRough,
      roughness: 0.72,
      metalness: 0.08,
      vertexColors: true,
      side: THREE.DoubleSide,
      envMapIntensity: 0.75,
    });

    this.tunnelIronMat = new THREE.MeshStandardMaterial({
      map: tex.ironMap,
      bumpMap: tex.ironBump,
      bumpScale: 0.14,
      roughness: 0.56,
      metalness: 0.72,
    });

    this.lanternBulbMat = new THREE.MeshBasicMaterial({ color: 0xffd27a });
    this.lanternGlowMat = new THREE.SpriteMaterial({
      map: tex.mistMap,
      color: 0xffba5c,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.lanternHousingGeo = new THREE.CylinderGeometry(0.28, 0.34, 0.58, 8);
    this.lanternBulbGeo = new THREE.SphereGeometry(0.22, 10, 8);

    // Urban construction site skyscraper materials (unfinished concrete, steel yellow crane, warning beacons!)
    this.concreteMat = new THREE.MeshStandardMaterial({
      map: tex.concreteMap,
      bumpMap: tex.concreteBump,
      bumpScale: 0.24,
      roughness: 0.84,
      metalness: 0.14,
      envMapIntensity: 0.85,
    });
    this.craneYellowMat = new THREE.MeshStandardMaterial({
      color: 0xe6a818,
      roughness: 0.42,
      metalness: 0.62,
      envMapIntensity: 1.0,
    });
    this.safetyNetMat = new THREE.MeshBasicMaterial({
      color: 0xe66a22,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
    });
    this.hazardCurbMat = new THREE.MeshStandardMaterial({
      map: tex.hazardMap,
      roughness: 0.5,
      metalness: 0.25,
    });
    this.beaconMat = new THREE.MeshBasicMaterial({ color: 0xff6230 });
    this.beaconGlowMat = new THREE.SpriteMaterial({
      map: tex.mistMap,
      color: 0xff6a2b,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.beaconGeo = new THREE.SphereGeometry(0.26, 8, 6);

    // Soft edge-feathered volumetric god-ray light beam (ultra-soft hazy atmospheric glow!)
    this.godRayMat = new THREE.MeshBasicMaterial({
      map: tex.godRayMap,
      color: 0xfff8e2,
      transparent: true,
      opacity: 0.075,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    // Shared organic geometries
    this.fernGeo = this.createArchedFernGeometry();
    this.broadleafGeo = this.createBroadleafGeometry();
    this.vineGeo = this.createVineGeometry();
    this.blossomGeo = new THREE.PlaneGeometry(3.0, 3.0, 1, 1);
    this.bushGeo = this.createMossBushGeometry();
    this.boulderGeo = this.createRiverBoulderGeometry();
    this.palmTrunkGeo = this.createCurvedPalmTrunkGeometry();
    this.godRayGeo = new THREE.PlaneGeometry(14, 34);

    // 3. Next-Gen Gerstner Wave Hydrodynamic River Shader (with Voronoi caustics, SSS & pipe bow-wakes!)
    this.riverMat = createRiverShaderMaterial();
    const riverGeo = new THREE.PlaneGeometry(36, 360, 48, 128);
    riverGeo.rotateX(-Math.PI / 2);
    this.riverMesh = new THREE.Mesh(riverGeo, this.riverMat);
    this.riverMesh.position.set(0, WORLD.WATER_Y, -135);
    this.riverMesh.frustumCulled = false;
    this.group.add(this.riverMesh);

    // 4. Build initial lush sunlit canyon segments for the title showcase
    this.nextRearZ = this.segLen * 1.2;
    this.nextFrontZ = this.nextRearZ;
    for (let i = 0; i < this.segCount; i++) {
      const seg = this.createSegment(this.nextFrontZ, i, 'forest');
      this.segments.push(seg);
      this.group.add(seg.group);
      this.nextFrontZ -= this.segLen;
    }

    // 5. Ultra-fluffy volumetric feathered tropical bird flocks!
    this.macawFlock = new FluffyMacawFlock(tex, 14);
    this.group.add(this.macawFlock.group);

    // 6. Floating sunlit pollen / drifting pink sakura petals / night fireflies!
    const moteCount = 220;
    this.motePositions = new Float32Array(moteCount * 3);
    this.motePhases = new Float32Array(moteCount);
    const rng = mulberry32(4049);
    for (let i = 0; i < moteCount; i++) {
      this.motePositions[i * 3] = (rng() - 0.5) * 24;
      this.motePositions[i * 3 + 1] = -7 + rng() * 21;
      this.motePositions[i * 3 + 2] = -rng() * 145;
      this.motePhases[i] = rng() * Math.PI * 2;
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(this.motePositions, 3));
    this.motesMat = new THREE.PointsMaterial({
      color: 0xfff5c8,
      map: tex.mistMap,
      size: 0.44,
      transparent: true,
      opacity: 0.58,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.motes = new THREE.Points(moteGeo, this.motesMat);
    this.motes.frustumCulled = false;
    this.group.add(this.motes);

    // 7. 3D Parallax Drifting Overhead Cumulus Clouds (adds rich surface sky depth above sewer entry, forest & city!)
    const cRng = mulberry32(3091);
    for (let i = 0; i < 16; i++) {
      const cMat = new THREE.SpriteMaterial({
        map: tex.mistMap,
        color: 0xffffff,
        transparent: true,
        opacity: 0.48 + cRng() * 0.2,
        depthWrite: false,
      });
      const sp = new THREE.Sprite(cMat);
      const sx = 24 + cRng() * 26;
      const sy = 10 + cRng() * 9;
      sp.scale.set(sx, sy, 1);
      const offsetX = (cRng() - 0.5) * 44;
      const offsetZ = -20 - cRng() * 190;
      const y = 26 + cRng() * 16;
      sp.position.set(offsetX, y, offsetZ);
      this.cloudGroup.add(sp);
      this.clouds.push({
        sprite: sp,
        offsetX,
        offsetZ,
        y,
        speed: 1.4 + cRng() * 1.8,
      });
    }
    this.group.add(this.cloudGroup);
  }

  /** Inject zero-CPU-cost GPU wind sway into InstancedMesh foliage materials */
  private attachWindSway<T extends THREE.MeshLambertMaterial | THREE.MeshStandardMaterial>(
    mat: T,
    amp: number,
    freq: number,
    pivotBottom: boolean
  ): T {
    mat.customProgramCacheKey = () => `wind_${amp}_${freq}_${pivotBottom ? 'b' : 't'}`;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.foliageUniforms.uTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nuniform float uTime;`)
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float phase = 0.0;
          #ifdef USE_INSTANCING
            phase = instanceMatrix[3][2] * 0.19 + instanceMatrix[3][0] * 0.27;
          #endif
          float tipW = ${pivotBottom ? 'clamp(uv.y, 0.0, 1.0)' : 'clamp(1.0 - uv.y, 0.0, 1.0)'};
          float sway = sin(uTime * ${freq.toFixed(2)} + phase) * ${amp.toFixed(3)} * tipW * tipW;
          transformed.x += sway;
          transformed.z += sway * 0.55;`
        );
    };
    return mat;
  }

  private createArchedFernGeometry(): THREE.BufferGeometry {
    const geo = new THREE.PlaneGeometry(2.6, 5.2, 2, 5);
    geo.translate(0, 2.6, 0);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const t = clamp(y / 5.2, 0, 1); // clamp prevents float32 -0.0 => Math.pow NaN!
      const x = pos.getX(i);
      const droop = Math.pow(t, 1.85) * 2.8;
      const arch = Math.sin(t * Math.PI) * 0.45;
      const cup = Math.abs(x) * 0.14;
      pos.setZ(i, droop + cup);
      pos.setY(i, y * 0.72 + arch - Math.pow(t, 2.3) * 1.15);
    }
    geo.computeVertexNormals();
    return geo;
  }

  private createBroadleafGeometry(): THREE.BufferGeometry {
    const geo = new THREE.PlaneGeometry(2.7, 3.9, 2, 4);
    geo.translate(0, 1.95, 0);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const t = clamp(y / 3.9, 0, 1); // clamp prevents float32 -0.0 => Math.pow NaN!
      const x = pos.getX(i);
      pos.setZ(i, Math.pow(t, 1.6) * 1.55 + Math.abs(x) * 0.12);
      pos.setY(i, y * 0.85 - Math.pow(t, 2.1) * 0.65);
    }
    geo.computeVertexNormals();
    return geo;
  }

  private createVineGeometry(): THREE.BufferGeometry {
    const geo = new THREE.PlaneGeometry(2.6, 7.6, 1, 5);
    geo.translate(0, -3.8, 0);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const t = clamp(-y / 7.6, 0, 1);
      pos.setZ(i, Math.sin(t * 4.5) * 0.28);
    }
    geo.computeVertexNormals();
    return geo;
  }

  /** Build smooth multi-plane botanical leaf-cluster shrub (zero low-poly faceted blobs!) */
  private createMossBushGeometry(): THREE.BufferGeometry {
    const planes = [
      { rx: 0.12, ry: 0.0, rz: 0.0, sx: 3.1, sy: 2.55, oy: 0.0 },
      { rx: -0.1, ry: Math.PI * 0.34, rz: 0.08, sx: 2.95, sy: 2.45, oy: 0.15 },
      { rx: 0.08, ry: -Math.PI * 0.34, rz: -0.08, sx: 2.9, sy: 2.4, oy: -0.08 },
      { rx: -Math.PI * 0.36, ry: 0.4, rz: 0.0, sx: 2.75, sy: 2.5, oy: 0.62 },
    ];
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const m = new THREE.Matrix4();
    const e = new THREE.Euler();
    const q = new THREE.Quaternion();
    const t = new THREE.Vector3();
    const s = new THREE.Vector3();
    let vertexOffset = 0;

    for (const p of planes) {
      const g = new THREE.PlaneGeometry(1, 1, 2, 2);
      // Gentle outward dome curve on each botanical card for natural volume
      const gPos = g.attributes.position;
      for (let i = 0; i < gPos.count; i++) {
        const px = gPos.getX(i);
        const py = gPos.getY(i);
        gPos.setZ(i, -(px * px + py * py) * 0.28);
      }
      e.set(p.rx, p.ry, p.rz);
      q.setFromEuler(e);
      t.set(0, p.oy, 0);
      s.set(p.sx, p.sy, 1);
      m.compose(t, q, s);
      g.applyMatrix4(m);
      g.computeVertexNormals();

      const gp = g.attributes.position;
      const gn = g.attributes.normal;
      const gu = g.attributes.uv;
      for (let i = 0; i < gp.count; i++) {
        positions.push(gp.getX(i), gp.getY(i), gp.getZ(i));
        normals.push(gn.getX(i), gn.getY(i), gn.getZ(i));
        uvs.push(gu.getX(i), gu.getY(i));
      }
      const gi = g.index!;
      for (let i = 0; i < gi.count; i++) {
        indices.push(gi.getX(i) + vertexOffset);
      }
      vertexOffset += gp.count;
      g.dispose();
    }

    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    merged.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    merged.setIndex(indices);
    return merged;
  }

  private createRiverBoulderGeometry(): THREE.BufferGeometry {
    // Higher-resolution layered craggy wet riverbank boulder with mossy top & darkened waterline base
    const geo = new THREE.SphereGeometry(1.42, 22, 16);
    const pos = geo.attributes.position;
    const cols = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const macro = fbm2(vx * 1.15 + vz * 0.85 + 4.1, vy * 1.45 + 1.7, 4);
      const crag = ridgedFbm2(vx * 2.1 + vz * 1.7, vy * 2.2 + 3.4, 3);
      const strata = Math.sin(vy * 3.8 + macro * 2.5) * 0.08;
      const sc = 0.68 + macro * 0.44 + crag * 0.22 + strata;
      pos.setXYZ(i, vx * sc, vy * sc * 0.66, vz * sc);

      const wetBase = 1 - smoothstep(-0.75, 0.2, vy);
      const moss = clamp((vy + 0.15) * 1.15 * (0.4 + 0.7 * macro), 0, 1);
      let r = lerp(0.32, 0.2, moss) + macro * 0.1;
      let g = lerp(0.34, 0.56, moss) + macro * 0.12;
      let b = lerp(0.31, 0.18, moss) + crag * 0.04;
      // Wet darkened rock sheen at water level
      r *= lerp(1.0, 0.45, wetBase);
      g *= lerp(1.0, 0.52, wetBase);
      b *= lerp(1.0, 0.56, wetBase);
      c.setRGB(r, g, b);
      cols[i * 3] = c.r;
      cols[i * 3 + 1] = c.g;
      cols[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    geo.computeVertexNormals();
    return geo;
  }

  private createCurvedPalmTrunkGeometry(): THREE.BufferGeometry {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0.45, 2.5, 0.1),
      new THREE.Vector3(1.15, 5.2, 0.2),
      new THREE.Vector3(1.65, 7.6, 0.15),
    ]);
    const geo = new THREE.TubeGeometry(curve, 10, 0.26, 7, false);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const t = clamp(y / 7.6, 0, 1);
      const cx = curve.getPoint(t).x;
      const cz = curve.getPoint(t).z;
      const taper = lerp(1.5, 0.62, t);
      pos.setX(i, cx + (pos.getX(i) - cx) * taper);
      pos.setZ(i, cz + (pos.getZ(i) - cz) * taper);
    }
    geo.computeVertexNormals();
    return geo;
  }

  private pushInstance(
    mesh: THREE.InstancedMesh,
    index: number,
    px: number,
    py: number,
    pz: number,
    rx: number,
    ry: number,
    rz: number,
    sx: number,
    sy: number,
    sz: number,
    color?: THREE.Color
  ): void {
    this.tmpPos.set(px, py, pz);
    this.tmpEuler.set(rx, ry, rz);
    this.tmpQuat.setFromEuler(this.tmpEuler);
    this.tmpScale.set(sx, sy, sz);
    this.tmpMat4.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
    mesh.setMatrixAt(index, this.tmpMat4);
    if (color) mesh.setColorAt(index, color);
  }

  private buildCliffMesh(baseZ: number, side: -1 | 1): THREE.Mesh {
    const segZ = 14;
    const segY = 16;
    const geo = new THREE.BufferGeometry();
    const verts: number[] = [];
    const uvs: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    const col = new THREE.Color();

    const yBottom = WORLD.WATER_Y - 2.6;
    const yTop = WORLD.CEILING_Y + 9.5;

    for (let iz = 0; iz <= segZ; iz++) {
      const tz = iz / segZ;
      const wz = baseZ - tz * this.segLen;
      const cx = canyonCenterX(wz);

      for (let iy = 0; iy <= segY; iy++) {
        const ty = iy / segY;
        const wy = lerp(yBottom, yTop, ty);

        const strata = Math.sin(wy * 0.62 + fbm2(wz * 0.04, wy * 0.08, 3) * 3.8) * 0.5 + 0.5;
        const macro = fbm2(wz * 0.045 + side * 11.7, wy * 0.065 + 4.3, 4);
        const crag = ridgedFbm2(wz * 0.095 + side * 23.1, wy * 0.11, 3);

        const profileFlare =
          ty < 0.18
            ? lerp(-1.5, 0.0, ty / 0.18)
            : ty > 0.72
              ? lerp(0.0, 2.6, (ty - 0.72) / 0.28)
              : Math.sin(ty * Math.PI * 2.2) * 0.9;
        const overhang = Math.pow(Math.max(0, ty - 0.45) * 1.15, 2) * (macro - 0.35) * 3.2;

        const baseDist = WORLD.CANYON_HALF_WIDTH + profileFlare;
        const sculpt = (macro - 0.48) * 6.4 + (crag - 0.5) * 4.2 + (strata - 0.5) * 1.5 - overhang;
        const wx = cx + side * Math.max(9.2, baseDist + sculpt);

        verts.push(wx, wy, wz);
        uvs.push(wz * 0.065, wy * 0.085);

        const wetBand = 1 - smoothstep(WORLD.WATER_Y - 1.5, WORLD.WATER_Y + 3.8, wy);
        const mossPatch = clamp((fbm2(wz * 0.09 + 7.2, wy * 0.14 + side * 5.0, 3) - 0.38) * 3.0, 0, 1);
        const ledgeMoss = mossPatch * (0.4 + 0.6 * strata) * (1 - wetBand * 0.55);
        const rimSun = smoothstep(0.65, 0.96, ty);

        let r = lerp(0.48, 0.66, crag) * lerp(1.0, 0.42, wetBand);
        let g = lerp(0.48, 0.64, crag) * lerp(1.0, 0.48, wetBand);
        let b = lerp(0.45, 0.58, crag) * lerp(1.0, 0.52, wetBand);

        // Extra rich mossy lushness baked right into cliff vertices
        r = lerp(r, 0.17, ledgeMoss * 0.78);
        g = lerp(g, 0.50, ledgeMoss * 0.78);
        b = lerp(b, 0.13, ledgeMoss * 0.78);

        r = lerp(r, 0.32, rimSun * 0.62);
        g = lerp(g, 0.62, rimSun * 0.62);
        b = lerp(b, 0.22, rimSun * 0.62);

        const ao = 0.64 + 0.36 * (macro * 0.6 + strata * 0.4);
        col.setRGB(r * ao, g * ao, b * ao);
        colors.push(col.r, col.g, col.b);
      }
    }

    const row = segY + 1;
    for (let iz = 0; iz < segZ; iz++) {
      for (let iy = 0; iy < segY; iy++) {
        const a = iz * row + iy;
        const b = a + 1;
        const c = (iz + 1) * row + iy;
        const d = c + 1;
        if (side === -1) {
          indices.push(a, c, b, b, c, d);
        } else {
          indices.push(a, b, c, b, d, c);
        }
      }
    }

    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const mesh = new THREE.Mesh(geo, this.rockMat);
    mesh.receiveShadow = true;
    return mesh;
  }

  private buildStoneArch(
    wz: number,
    seed: number,
    extraBushes: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; ry: number }>,
    extraVines: Array<{ x: number; y: number; z: number; sx: number; sy: number; ry: number }>
  ): { mesh: THREE.Mesh; geo: THREE.BufferGeometry } {
    const rng = mulberry32(seed);
    const cx = canyonCenterX(wz);
    const span = WORLD.CANYON_HALF_WIDTH * 1.15;
    const archTopY = WORLD.CEILING_Y - 1.4 + (rng() - 0.5) * 3.0;
    const archBaseY = archTopY - 6.8;

    const pts: THREE.Vector3[] = [];
    const steps = 11;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const angle = t * Math.PI;
      pts.push(
        new THREE.Vector3(
          cx + Math.cos(angle) * span,
          archBaseY + Math.sin(angle) * (archTopY - archBaseY) + (rng() - 0.5) * 1.05,
          wz + (rng() - 0.5) * 3.2
        )
      );
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const radius = 1.9 + rng() * 1.0;
    const tubeGeo = new THREE.TubeGeometry(curve, 20, radius, 10, false);
    const pos = tubeGeo.attributes.position;
    const cols = new Float32Array(pos.count * 3);
    const col = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const n = fbm2(vx * 0.28 + vz * 0.17, vy * 0.34 + 3.2, 3);
      const disp = (n - 0.5) * 2.1;
      pos.setXYZ(i, vx + disp * 0.4, vy + disp * 0.72, vz + disp * 0.5);
      const topMoss = smoothstep(archTopY - 3.6, archTopY + 1.0, vy);
      col.setRGB(
        lerp(0.42, 0.2, topMoss) + n * 0.08,
        lerp(0.42, 0.54, topMoss) + n * 0.1,
        lerp(0.39, 0.16, topMoss)
      );
      cols[i * 3] = col.r;
      cols[i * 3 + 1] = col.g;
      cols[i * 3 + 2] = col.b;
    }
    tubeGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    tubeGeo.computeVertexNormals();

    for (let i = 1; i < steps; i++) {
      const p = curve.getPoint(i / steps);
      extraBushes.push({
        x: p.x,
        y: p.y + radius * 0.85,
        z: p.z + (rng() - 0.5) * 1.2,
        sx: 1.3 + rng() * 1.1,
        sy: 0.75 + rng() * 0.65,
        sz: 1.1 + rng() * 0.9,
        ry: rng() * Math.PI,
      });
      if (rng() > 0.22) {
        extraVines.push({
          x: p.x + (rng() - 0.5) * 1.8,
          y: p.y - radius * 0.42,
          z: p.z + (rng() - 0.5) * 1.5,
          sx: 0.85 + rng() * 0.7,
          sy: 0.6 + rng() * 0.95,
          ry: rng() * Math.PI,
        });
      }
    }

    const mesh = new THREE.Mesh(tubeGeo, this.rockMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return { mesh, geo: tubeGeo };
  }

  /** Next-gen gravitational free-fall physics waterfall (custom GLSL parabola + Bernoulli stretch + plunge pool!) */
  private buildWaterfall(wz: number, side: -1 | 1, seed: number) {
    const rng = mulberry32(seed);
    const obj = new THREE.Group();
    const cx = canyonCenterX(wz);
    const topY = WORLD.CEILING_Y - 1.2 - rng() * 4.5;
    const height = topY - WORLD.WATER_Y + 0.6;
    const width = 3.8 + rng() * 3.8;
    const wallX = cx + side * (WORLD.CANYON_HALF_WIDTH - 2.2);

    const wfMat = createWaterfallShaderMaterial(height, seed * 0.13);
    const wfGeo = new THREE.PlaneGeometry(width, height, 8, 22);
    const rotY = side === -1 ? Math.PI * 0.42 : -Math.PI * 0.42;
    const sheet = new THREE.Mesh(wfGeo, wfMat);
    sheet.position.set(wallX, WORLD.WATER_Y + height * 0.5, wz);
    sheet.rotation.y = rotY;
    obj.add(sheet);

    const mistSprites: THREE.Sprite[] = [];
    const lipMat = new THREE.SpriteMaterial({
      map: this.tex.mistMap,
      color: 0xf4ffff,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    });
    const lipSp = new THREE.Sprite(lipMat);
    lipSp.scale.set(width * 1.65, 3.2, 1);
    lipSp.position.set(wallX - side * 0.6, topY - 0.3, wz);
    lipSp.userData.baseY = lipSp.position.y;
    lipSp.userData.phase = rng() * Math.PI * 2;
    obj.add(lipSp);
    mistSprites.push(lipSp);

    for (let m = 0; m < 6; m++) {
      const sMat = new THREE.SpriteMaterial({
        map: this.tex.mistMap,
        color: 0xeefcff,
        transparent: true,
        opacity: 0.34 + rng() * 0.16,
        depthWrite: false,
      });
      const sp = new THREE.Sprite(sMat);
      const sc = 5.4 + rng() * 5.8;
      sp.scale.set(sc * 1.28, sc, 1);
      sp.position.set(
        wallX - side * (1.8 + rng() * 3.0),
        WORLD.WATER_Y + 1.2 + rng() * 4.8,
        wz + (rng() - 0.5) * 6.0
      );
      sp.userData.baseY = sp.position.y;
      sp.userData.phase = rng() * Math.PI * 2;
      obj.add(sp);
      mistSprites.push(sp);
    }

    const sprayDrops: THREE.Sprite[] = [];
    for (let d = 0; d < 8; d++) {
      const dMat = new THREE.SpriteMaterial({
        map: this.tex.mistMap,
        color: 0xe8fbff,
        transparent: true,
        opacity: 0.58,
        depthWrite: false,
      });
      const sp = new THREE.Sprite(dMat);
      const sc = 1.4 + rng() * 1.5;
      sp.scale.set(sc * 0.58, sc * 1.65, 1);
      sp.position.set(
        wallX - side * (1.1 + rng() * 2.1),
        topY,
        wz + (rng() - 0.5) * width * 0.65
      );
      sp.userData.phase = d / 8 + rng() * 0.12;
      obj.add(sp);
      sprayDrops.push(sp);
    }

    // Propagating concentric standing-wave boil pool shader!
    const poolMat = createPlungePoolShaderMaterial(seed * 0.19);
    const poolGeo = new THREE.PlaneGeometry(11.6, 11.6);
    const poolMesh = new THREE.Mesh(poolGeo, poolMat);
    poolMesh.rotation.x = -Math.PI / 2;
    poolMesh.position.set(wallX - side * 2.25, WORLD.WATER_Y + 0.34, wz);
    obj.add(poolMesh);

    return {
      obj,
      wfMat,
      poolMat,
      mistSprites,
      sprayDrops,
      phase: rng() * Math.PI * 2,
      topY,
      geos: [wfGeo, poolGeo],
    };
  }

  /** Wide sunlit rolling forest hillside (for Sakura open-air forest emergence — zero canyon rock walls!) */
  private buildOpenForestHillMesh(baseZ: number, side: -1 | 1): THREE.Mesh {
    const segZ = 14;
    const segX = 10;
    const geo = new THREE.BufferGeometry();
    const verts: number[] = [];
    const uvs: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    const col = new THREE.Color();

    for (let iz = 0; iz <= segZ; iz++) {
      const tz = iz / segZ;
      const wz = baseZ - tz * this.segLen;
      const cx = canyonCenterX(wz);

      for (let ix = 0; ix <= segX; ix++) {
        const tx = ix / segX; // 0 = stream edge -> 1 = wide rolling forested hillside horizon!
        const jitter = (fbm2(wz * 0.1 + side * 4.2, tx * 2.5, 3) - 0.5) * 1.8;
        const innerDist = WORLD.CANYON_HALF_WIDTH - 6.0 + jitter;
        const outerDist = WORLD.CANYON_HALF_WIDTH + 22.0; // WIDE open forest surface!
        const wx = cx + side * lerp(innerDist, outerDist, tx);

        const mound = fbm2(wz * 0.065 + side * 9.1, tx * 3.1 + 2.2, 4);
        const wy = WORLD.WATER_Y - 1.0 + Math.pow(tx, 0.85) * 13.5 + (mound - 0.3) * 4.8 * tx;
        verts.push(wx, wy, wz);
        uvs.push(wz * 0.09, tx * 3.2);

        const wet = 1 - smoothstep(0.0, 0.25, tx);
        const meadow = smoothstep(0.22, 0.85, tx);
        let r = lerp(0.54, 0.36, meadow) * lerp(1.0, 0.55, wet);
        let g = lerp(0.56, 0.78, meadow) * lerp(1.0, 0.58, wet);
        let b = lerp(0.46, 0.32, meadow) * lerp(1.0, 0.58, wet);
        col.setRGB(r, g, b);
        colors.push(col.r, col.g, col.b);
      }
    }

    const row = segX + 1;
    for (let iz = 0; iz < segZ; iz++) {
      for (let ix = 0; ix < segX; ix++) {
        const a = iz * row + ix;
        const b = a + 1;
        const c = (iz + 1) * row + ix;
        const d = c + 1;
        if (side === -1) indices.push(a, c, b, b, c, d);
        else indices.push(a, b, c, b, d, c);
      }
    }
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, this.soilMat);
    mesh.receiveShadow = true;
    return mesh;
  }

  /** Urban construction skyscraper corridor with protruding floor slabs, safety netting, distant skyline, cranes & beacons! */
  private buildCitySegment(baseZ: number, indexSeed: number): CanyonSegment {
    const group = new THREE.Group();
    const rng = mulberry32(Math.abs(Math.floor(baseZ * 23.1)) + indexSeed * 197 + 557);
    const uniqueGeos: THREE.BufferGeometry[] = [];
    const instancedMeshes: THREE.InstancedMesh[] = [];

    // Wet concrete urban canal embankments with yellow/black hazard bumper curbs!
    const wallGeo = new THREE.BoxGeometry(3.4, 4.4, this.segLen + 0.5);
    const curbGeo = new THREE.BoxGeometry(0.42, 0.55, this.segLen + 0.4);
    uniqueGeos.push(wallGeo, curbGeo);
    const midZ = baseZ - this.segLen * 0.5;
    for (const side of [-1, 1] as const) {
      const bank = new THREE.Mesh(wallGeo, this.tunnelIronMat);
      bank.position.set(canyonCenterX(midZ) + side * (WORLD.CANYON_HALF_WIDTH - 2.1), WORLD.WATER_Y + 0.8, midZ);
      const curb = new THREE.Mesh(curbGeo, this.hazardCurbMat);
      curb.position.set(canyonCenterX(midZ) + side * (WORLD.CANYON_HALF_WIDTH - 3.85), WORLD.WATER_Y + 2.85, midZ);
      group.add(bank, curb);
    }

    // Multi-layered realistic unfinished concrete skyscrapers with floor-slab ledges, rooftops & distant skyline!
    for (const side of [-1, 1] as const) {
      for (let b = 0; b < 2; b++) {
        const wz = baseZ - (b === 0 ? 0.25 : 0.75) * this.segLen + (rng() - 0.5) * 1.8;
        const cx = canyonCenterX(wz);
        const bw = 10.0 + rng() * 4.2;
        const bd = 10.2 + rng() * 3.0;
        const bh = 26 + rng() * 19;
        const bx = cx + side * (WORLD.CANYON_HALF_WIDTH - 0.8 + bw * 0.5 + rng() * 1.2);
        const facadeX = bx - side * (bw * 0.5);

        const bGeo = new THREE.BoxGeometry(bw, bh, bd);
        uniqueGeos.push(bGeo);
        const bMesh = new THREE.Mesh(bGeo, this.concreteMat);
        bMesh.position.set(bx, WORLD.WATER_Y + bh * 0.5 + 1.0, wz);
        bMesh.receiveShadow = true;
        group.add(bMesh);

        // Protruding 3D concrete floor-slab ledges along inner facade for authentic depth shadows!
        const slabGeo = new THREE.BoxGeometry(0.9, 0.34, bd + 0.45);
        uniqueGeos.push(slabGeo);
        const slabCount = Math.floor(bh / 5.4);
        for (let sl = 1; sl < slabCount; sl++) {
          const slab = new THREE.Mesh(slabGeo, this.concreteMat);
          slab.position.set(facadeX - side * 0.22, WORLD.WATER_Y + 1.0 + sl * 5.4, wz);
          group.add(slab);
        }

        // Rooftop elevator penthouse core
        const coreGeo = new THREE.BoxGeometry(bw * 0.42, 4.2 + rng() * 3.0, bd * 0.45);
        uniqueGeos.push(coreGeo);
        const core = new THREE.Mesh(coreGeo, this.concreteMat);
        core.position.set(bx, WORLD.WATER_Y + bh + 3.0, wz + (rng() - 0.5) * 2.0);
        group.add(core);

        // Vertical steel scaffolding lattice poles + translucent orange construction safety net!
        const scaffoldGeo = new THREE.BoxGeometry(0.26, bh + 2.2, 0.26);
        uniqueGeos.push(scaffoldGeo);
        for (let s = 0; s < 4; s++) {
          const pole = new THREE.Mesh(scaffoldGeo, this.tunnelIronMat);
          pole.position.set(
            facadeX - side * 0.72,
            WORLD.WATER_Y + (bh + 2.2) * 0.5,
            wz + (s - 1.5) * (bd * 0.3)
          );
          group.add(pole);
        }
        if (rng() > 0.35) {
          const netGeo = new THREE.PlaneGeometry(bd * 0.9, 8.5 + rng() * 4.5);
          uniqueGeos.push(netGeo);
          const net = new THREE.Mesh(netGeo, this.safetyNetMat);
          net.position.set(facadeX - side * 0.85, 1.5 + rng() * 6.5, wz);
          net.rotation.y = Math.PI * 0.5;
          group.add(net);
        }

        // Distant outer background skyline silhouette towers rising deep behind main row!
        const bgW = 11 + rng() * 6;
        const bgH = 38 + rng() * 24;
        const bgGeo = new THREE.BoxGeometry(bgW, bgH, bd * 1.15);
        uniqueGeos.push(bgGeo);
        const bgTower = new THREE.Mesh(bgGeo, this.concreteMat);
        bgTower.position.set(cx + side * (WORLD.CANYON_HALF_WIDTH + 18 + rng() * 9), WORLD.WATER_Y + bgH * 0.5, wz + (rng() - 0.5) * 6);
        group.add(bgTower);

        // Amber glowing construction aviation warning beacons
        const beacon = new THREE.Mesh(this.beaconGeo, this.beaconMat);
        const by = 2.0 + rng() * 9.5;
        const beaconX = facadeX - side * 0.82;
        beacon.position.set(beaconX, by, wz);
        const glow = new THREE.Sprite(this.beaconGlowMat);
        glow.scale.set(3.6, 3.6, 1);
        glow.position.set(beaconX - side * 0.25, by, wz);
        group.add(beacon, glow);
      }
    }

    // Yellow steel lattice tower crane with operator cab, jib & dangling hoist hook!
    if (indexSeed % 2 === 0) {
      const cz = baseZ - this.segLen * 0.5;
      const cx = canyonCenterX(cz);
      const mastSide = rng() > 0.5 ? 1 : -1;
      const mastX = cx + mastSide * (WORLD.CANYON_HALF_WIDTH - 1.2);

      const jibGeo = new THREE.BoxGeometry(30, 1.1, 1.1);
      const mastGeo = new THREE.BoxGeometry(1.25, 22, 1.25);
      const cabGeo = new THREE.BoxGeometry(2.2, 2.4, 2.1);
      const cableGeo = new THREE.CylinderGeometry(0.06, 0.06, 9.5, 5);
      uniqueGeos.push(jibGeo, mastGeo, cabGeo, cableGeo);

      const mast = new THREE.Mesh(mastGeo, this.craneYellowMat);
      mast.position.set(mastX, WORLD.CEILING_Y - 1.0, cz);
      const cab = new THREE.Mesh(cabGeo, this.craneYellowMat);
      cab.position.set(mastX - mastSide * 1.4, WORLD.CEILING_Y + 1.5, cz);
      const jib = new THREE.Mesh(jibGeo, this.craneYellowMat);
      jib.position.set(cx + mastSide * 1.5, WORLD.CEILING_Y + 3.0, cz);
      jib.rotation.y = (rng() - 0.5) * 0.45;
      const cable = new THREE.Mesh(cableGeo, this.tunnelIronMat);
      cable.position.set(cx - mastSide * 4.5, WORLD.CEILING_Y - 1.8, cz);
      group.add(mast, cab, jib, cable);
    }

    // Soft urban atmospheric sun haze beam
    const rayZ = baseZ - this.segLen * 0.5;
    const ray = new THREE.Mesh(this.godRayGeo, this.godRayMat);
    ray.position.set(canyonCenterX(rayZ), 5.0, rayZ);
    ray.rotation.z = -0.22;
    group.add(ray);

    return { group, baseZ, biome: 'city', waterfalls: [], uniqueGeos, instancedMeshes };
  }

  /** Rich sloped earthen riverbank / forest soil terrace with wet humus waterline & mossy roots! */
  private buildSoilBankMesh(baseZ: number, side: -1 | 1): THREE.Mesh {
    const segZ = 14;
    const segX = 6;
    const geo = new THREE.BufferGeometry();
    const verts: number[] = [];
    const uvs: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    const col = new THREE.Color();

    for (let iz = 0; iz <= segZ; iz++) {
      const tz = iz / segZ;
      const wz = baseZ - tz * this.segLen;
      const cx = canyonCenterX(wz);

      for (let ix = 0; ix <= segX; ix++) {
        const tx = ix / segX; // 0 = inner submerged river edge -> 1 = raised soil terrace into cliff
        const edgeJitter = (fbm2(wz * 0.14 + side * 6.3, tx * 2.4 + 1.9, 3) - 0.5) * 2.1;
        const innerDist = WORLD.CANYON_HALF_WIDTH - 6.8 + edgeJitter;
        const outerDist = WORLD.CANYON_HALF_WIDTH + 2.2;
        const wx = cx + side * lerp(innerDist, outerDist, tx);

        const bump = (fbm2(wz * 0.22 + side * 3.1, tx * 4.2 + 5.7, 3) - 0.5) * 0.95;
        const wy = WORLD.WATER_Y - 1.15 + Math.pow(tx, 0.72) * 3.9 + bump * (0.35 + tx * 0.65);

        verts.push(wx, wy, wz);
        uvs.push(wz * 0.11, tx * 1.8);

        const wet = 1 - smoothstep(0.0, 0.45, tx);
        const moss = smoothstep(0.42, 0.92, tx) * (0.45 + 0.55 * fbm2(wz * 0.15, tx * 3.0, 3));
        let r = lerp(0.88, 0.56, wet);
        let g = lerp(0.84, 0.52, wet);
        let b = lerp(0.76, 0.46, wet);
        r = lerp(r, 0.46, moss * 0.55);
        g = lerp(g, 0.86, moss * 0.55);
        b = lerp(b, 0.36, moss * 0.55);
        col.setRGB(r, g, b);
        colors.push(col.r, col.g, col.b);
      }
    }

    const row = segX + 1;
    for (let iz = 0; iz < segZ; iz++) {
      for (let ix = 0; ix < segX; ix++) {
        const a = iz * row + ix;
        const b = a + 1;
        const c = (iz + 1) * row + ix;
        const d = c + 1;
        if (side === -1) {
          indices.push(a, c, b, b, c, d);
        } else {
          indices.push(a, b, c, b, d, c);
        }
      }
    }
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const mesh = new THREE.Mesh(geo, this.soilMat);
    mesh.receiveShadow = true;
    return mesh;
  }

  /** Build enclosed vaulted wet-brick underground sewer tunnel arch (supports both entry closing & exit opening!) */
  private buildSewerVaultMesh(
    baseZ: number,
    mode: 'closed' | 'entry' | 'exit'
  ): { group: THREE.Group; geos: THREE.BufferGeometry[] } {
    const out = new THREE.Group();
    const geos: THREE.BufferGeometry[] = [];
    const segZ = 14;
    const segArc = 26;
    const geo = new THREE.BufferGeometry();
    const verts: number[] = [];
    const uvs: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    const col = new THREE.Color();

    const radiusX = WORLD.CANYON_HALF_WIDTH - 0.6;
    const baseWallY = WORLD.WATER_Y - 2.4;
    const springY = 2.6;
    const archRiseY = 12.2;

    for (let iz = 0; iz <= segZ; iz++) {
      const tz = iz / segZ;
      const wz = baseZ - tz * this.segLen;
      const cx = canyonCenterX(wz);
      // Exit smoothly opens skyward; entry smoothly closes overhead as you dive underground!
      const openFactor =
        mode === 'exit'
          ? smoothstep(0.18, 0.88, tz)
          : mode === 'entry'
            ? smoothstep(0.88, 0.18, tz)
            : 0.0;

      for (let ia = 0; ia <= segArc; ia++) {
        const ta = ia / segArc;
        const angSpan = Math.PI * (1 - openFactor * 0.48);
        let wx: number;
        let wy: number;
        if (ta < 0.22) {
          const lt = ta / 0.22;
          wx = cx - radiusX;
          wy = lerp(baseWallY, springY, lt);
        } else if (ta > 0.78) {
          const rt = (ta - 0.78) / 0.22;
          wx = cx + radiusX;
          wy = lerp(springY, baseWallY, rt);
        } else {
          const at = (ta - 0.22) / 0.56;
          const splitAngle =
            at < 0.5
              ? Math.PI - at * angSpan
              : (1 - at) * angSpan;
          const crag = (fbm2(wz * 0.14 + at * 3.0, 2.2, 3) - 0.5) * (mode !== 'closed' ? 1.8 : 0.55);
          wx = cx + Math.cos(splitAngle) * (radiusX + crag * 0.45);
          wy = springY + Math.sin(splitAngle) * (archRiseY + openFactor * 5.2 + crag);
        }

        const brickBump = (fbm2(wz * 0.09, wy * 0.12, 3) - 0.5) * 0.65;
        wx += (wx < cx ? 1 : -1) * brickBump * 0.35;
        verts.push(wx, wy, wz);
        uvs.push(wz * 0.11, ta * 3.2);

        const wetBand = 1 - smoothstep(WORLD.WATER_Y - 1.0, WORLD.WATER_Y + 3.6, wy);
        const topDark = smoothstep(springY, springY + archRiseY, wy) * (1 - openFactor * 0.85);
        const dampMoss = clamp((fbm2(wz * 0.11 + 4.0, wy * 0.15, 3) - 0.48) * 2.6, 0, 1);
        let r = lerp(0.84, 0.48, topDark) * lerp(1.0, 0.48, wetBand);
        let g = lerp(0.82, 0.50, topDark) * lerp(1.0, 0.54, wetBand);
        let b = lerp(0.78, 0.50, topDark) * lerp(1.0, 0.52, wetBand);
        r = lerp(r, 0.24, dampMoss * 0.48);
        g = lerp(g, 0.46, dampMoss * 0.48);
        b = lerp(b, 0.24, dampMoss * 0.48);
        col.setRGB(r, g, b);
        colors.push(col.r, col.g, col.b);
      }
    }

    const row = segArc + 1;
    for (let iz = 0; iz < segZ; iz++) {
      for (let ia = 0; ia < segArc; ia++) {
        if (mode === 'exit' && iz > 4 && ia >= 9 && ia <= 16) continue;
        if (mode === 'entry' && iz < 9 && ia >= 9 && ia <= 16) continue;
        const a = iz * row + ia;
        const b = a + 1;
        const c = (iz + 1) * row + ia;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    geos.push(geo);

    const vaultMesh = new THREE.Mesh(geo, this.brickMat);
    vaultMesh.receiveShadow = true;
    out.add(vaultMesh);

    const ribGeo = new THREE.TorusGeometry(radiusX - 0.15, 0.36, 8, 28, Math.PI);
    geos.push(ribGeo);
    const ribCount = mode !== 'closed' ? 1 : 2;
    for (let r = 0; r < ribCount; r++) {
      const rz = baseZ - this.segLen * (mode === 'entry' ? 0.78 : r === 0 ? 0.22 : 0.72);
      const rib = new THREE.Mesh(ribGeo, this.tunnelIronMat);
      rib.position.set(canyonCenterX(rz), springY - 0.2, rz);
      rib.scale.set(1, archRiseY / radiusX, 1);
      out.add(rib);

      for (const side of [-1, 1] as const) {
        const lx = canyonCenterX(rz) + side * (radiusX - 0.55);
        const ly = 0.6;
        const housing = new THREE.Mesh(this.lanternHousingGeo, this.tunnelIronMat);
        housing.position.set(lx, ly + 0.28, rz);
        const bulb = new THREE.Mesh(this.lanternBulbGeo, this.lanternBulbMat);
        bulb.position.set(lx - side * 0.18, ly, rz);
        const glow = new THREE.Sprite(this.lanternGlowMat);
        glow.scale.set(3.8, 3.8, 1);
        glow.position.set(lx - side * 0.3, ly, rz);
        out.add(housing, bulb, glow);
      }
    }

    const ledgeGeo = new THREE.BoxGeometry(1.6, 0.85, this.segLen + 0.4);
    geos.push(ledgeGeo);
    for (const side of [-1, 1] as const) {
      const midZ = baseZ - this.segLen * 0.5;
      const ledge = new THREE.Mesh(ledgeGeo, this.brickMat);
      ledge.position.set(canyonCenterX(midZ) + side * (radiusX - 0.75), WORLD.WATER_Y + 0.9, midZ);
      out.add(ledge);
    }

    // Monumental exterior earth-and-brick headwall portal ring framing tunnel entry/exit against open sky!
    if (mode === 'entry' || mode === 'exit') {
      const portalZ = mode === 'entry' ? baseZ - this.segLen * 0.52 : baseZ - this.segLen * 0.48;
      const portalGeo = new THREE.TorusGeometry(radiusX + 0.4, 1.35, 10, 32, Math.PI);
      geos.push(portalGeo);
      const portalArch = new THREE.Mesh(portalGeo, this.brickMat);
      portalArch.position.set(canyonCenterX(portalZ), springY - 0.2, portalZ);
      portalArch.scale.set(1, (archRiseY + 0.8) / radiusX, 1.35);
      out.add(portalArch);

      // Earthen grass-and-soil hillside turf crowning the surface portal so it feels embedded in real ground!
      const turfGeo = new THREE.SphereGeometry(radiusX * 0.9, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.45);
      geos.push(turfGeo);
      for (const side of [-1, 1] as const) {
        const turf = new THREE.Mesh(turfGeo, this.soilMat);
        turf.position.set(
          canyonCenterX(portalZ) + side * (radiusX * 0.95),
          springY + archRiseY * 0.42,
          portalZ - (mode === 'entry' ? 3.5 : -3.5)
        );
        turf.scale.set(1.25, 0.78, 1.45);
        out.add(turf);
      }
    }

    return { group: out, geos };
  }

  private createSegment(baseZ: number, indexSeed: number, biome: SegmentBiome): CanyonSegment {
    const group = new THREE.Group();
    const rng = mulberry32(Math.abs(Math.floor(baseZ * 17.3)) + indexSeed * 131 + 911);
    const uniqueGeos: THREE.BufferGeometry[] = [];
    const instancedMeshes: THREE.InstancedMesh[] = [];
    const waterfalls: CanyonSegment['waterfalls'] = [];

    const isSakura = biome === 'sakura';
    const isSewer = biome === 'sewer';
    const isEmergence = biome === 'emergence';
    const isSewerEntry = biome === 'sewer_entry';

    if (biome === 'city') {
      return this.buildCitySegment(baseZ, indexSeed);
    }

    if (isSewer || isEmergence || isSewerEntry) {
      const vault = this.buildSewerVaultMesh(
        baseZ,
        isEmergence ? 'exit' : isSewerEntry ? 'entry' : 'closed'
      );
      uniqueGeos.push(...vault.geos);
      group.add(vault.group);

      // Soft dreamy light shaft streaming through ceiling grate / tunnel exit or entry mouth!
      const rayZ = baseZ - this.segLen * (isEmergence ? 0.62 : isSewerEntry ? 0.38 : 0.48);
      const ray = new THREE.Mesh(this.godRayGeo, this.godRayMat);
      ray.position.set(canyonCenterX(rayZ), isEmergence || isSewerEntry ? 4.2 : 5.6, rayZ);
      ray.scale.set(isEmergence || isSewerEntry ? 1.35 : 0.82, isEmergence || isSewerEntry ? 1.1 : 0.85, 1);
      ray.rotation.z = -0.18;
      group.add(ray);

      // Damp creeping vines, ferns & river cobbles + lush surface trees & bushes crowning sewer entrance/exit!
      const isPortal = isEmergence || isSewerEntry;
      const dampScale = isPortal ? 1.0 : 0.38;
      const fernCount = Math.round(16 * dampScale) * 2;
      const vineCount = Math.round(10 * dampScale) * 2;
      const bushCount = isPortal ? 22 : 1;
      const boulderCount = 14;

      const fernIM = new THREE.InstancedMesh(this.fernGeo, this.fernMat, Math.max(1, fernCount));
      const vineIM = new THREE.InstancedMesh(this.vineGeo, this.vineMat, Math.max(1, vineCount));
      const bushIM = new THREE.InstancedMesh(this.bushGeo, this.mossBushMat, bushCount);
      const boulderIM = new THREE.InstancedMesh(this.boulderGeo, this.boulderMat, boulderCount);
      let fi = 0, vi = 0, bi = 0, boi = 0;

      for (const side of [-1, 1] as const) {
        for (let i = 0; i < fernCount / 2; i++) {
          const wz = baseZ - rng() * this.segLen;
          const wy = WORLD.WATER_Y + 1.0 + rng() * (isPortal ? 15.0 : 4.2);
          const wx = canyonCenterX(wz) + side * (WORLD.CANYON_HALF_WIDTH - 2.0 + rng() * 0.8);
          const sc = 0.52 + rng() * 0.65;
          this.tmpColor.setHSL(0.28 + rng() * 0.05, 0.14, 0.72 + rng() * 0.16);
          this.pushInstance(
            fernIM, fi++, wx, wy, wz,
            0.28, (side === -1 ? Math.PI * 0.5 : -Math.PI * 0.5) + (rng() - 0.5) * 0.9, 0,
            sc, sc, sc, this.tmpColor
          );
        }
        for (let i = 0; i < vineCount / 2; i++) {
          const wz = baseZ - rng() * this.segLen;
          const wy = WORLD.CEILING_Y - (isPortal ? 1.8 : 3.2) + rng() * 2.5;
          const wx = canyonCenterX(wz) + side * (WORLD.CANYON_HALF_WIDTH - (isPortal ? 3.2 : 2.4) + rng() * 1.4);
          this.tmpColor.setHSL(0.27, 0.16, 0.72 + rng() * 0.14);
          this.pushInstance(
            vineIM, vi++, wx, wy, wz,
            0, (side === -1 ? Math.PI * 0.48 : -Math.PI * 0.48), 0,
            0.75 + rng() * 0.55, 0.65 + rng() * 0.85, 1, this.tmpColor
          );
        }
        if (isPortal) {
          // Lush overhanging greenery crowning the real-world brick culvert mouth!
          for (let i = 0; i < 11; i++) {
            const wz = baseZ - (isSewerEntry ? 0.08 + rng() * 0.65 : 0.35 + rng() * 0.6) * this.segLen;
            const wy = i < 6 ? WORLD.CEILING_Y - 1.2 + rng() * 3.8 : WORLD.WATER_Y + 3.0 + rng() * 12.0;
            const wx = canyonCenterX(wz) + side * (i < 6 ? 4.5 + rng() * 9.5 : WORLD.CANYON_HALF_WIDTH - 2.6 + rng() * 1.2);
            this.tmpColor.setHSL(0.25 + rng() * 0.07, 0.16, 0.78 + rng() * 0.18);
            this.pushInstance(
              bushIM, bi++, wx, wy, wz,
              (rng() - 0.5) * 0.25, rng() * Math.PI * 2, (rng() - 0.5) * 0.25,
              1.6 + rng() * 1.3, 1.15 + rng() * 0.75, 1.5 + rng() * 1.1, this.tmpColor
            );
          }
        }
        for (let i = 0; i < boulderCount / 2; i++) {
          const wz = baseZ - rng() * this.segLen;
          const wx = canyonCenterX(wz) + side * (WORLD.CANYON_HALF_WIDTH - 2.8 + rng() * 1.5);
          const sc = 0.55 + rng() * 0.85;
          this.pushInstance(
            boulderIM, boi++, wx, WORLD.WATER_Y + 0.08 + rng() * 0.45, wz,
            rng() * 0.4, rng() * Math.PI * 2, rng() * 0.4,
            sc * 1.15, sc * 0.68, sc
          );
        }
      }
      fernIM.count = fi;
      vineIM.count = vi;
      bushIM.count = bi;
      for (const im of [fernIM, vineIM, bushIM, boulderIM]) {
        im.instanceMatrix.needsUpdate = true;
        if (im.instanceColor) im.instanceColor.needsUpdate = true;
        im.frustumCulled = false;
        group.add(im);
        instancedMeshes.push(im);
      }
      if (isEmergence) {
        const wf = this.buildWaterfall(baseZ - this.segLen * 0.7, -1, 711 + indexSeed * 19);
        uniqueGeos.push(...wf.geos);
        group.add(wf.obj);
        waterfalls.push({
          wfMat: wf.wfMat,
          poolMat: wf.poolMat,
          mistSprites: wf.mistSprites,
          sprayDrops: wf.sprayDrops,
          phase: wf.phase,
          topY: wf.topY,
        });
      }
      return { group, baseZ, biome, waterfalls, uniqueGeos, instancedMeshes };
    }

    if (isSakura) {
      // Wide-open sunlit surface hills instead of narrow rock canyon walls!
      const leftHill = this.buildOpenForestHillMesh(baseZ, -1);
      const rightHill = this.buildOpenForestHillMesh(baseZ, 1);
      uniqueGeos.push(leftHill.geometry, rightHill.geometry);
      group.add(leftHill, rightHill);
    } else {
      const leftCliff = this.buildCliffMesh(baseZ, -1);
      const rightCliff = this.buildCliffMesh(baseZ, 1);
      const leftSoil = this.buildSoilBankMesh(baseZ, -1);
      const rightSoil = this.buildSoilBankMesh(baseZ, 1);
      uniqueGeos.push(leftCliff.geometry, rightCliff.geometry, leftSoil.geometry, rightSoil.geometry);
      group.add(leftCliff, rightCliff, leftSoil, rightSoil);
    }

    const archExtraBushes: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; ry: number }> = [];
    const archExtraVines: Array<{ x: number; y: number; z: number; sx: number; sy: number; ry: number }> = [];

    const archIdx = Math.floor(Math.abs(baseZ) / this.segLen);
    if (!isSakura && archIdx % 2 === 1) {
      const archWz = baseZ - this.segLen * (0.35 + rng() * 0.35);
      const arch = this.buildStoneArch(archWz, archIdx * 997 + 13, archExtraBushes, archExtraVines);
      uniqueGeos.push(arch.geo);
      group.add(arch.mesh);
    }

    const fernPerSide = isSakura ? 40 : 36;
    const leafPerSide = 24;
    const bushPerSide = isSakura ? 46 : 30; // dense forest understory covering entire rolling hillsides!
    const vinePerSide = 14;
    const blossomPerSide = isSakura ? 26 : 18;
    const boulderPerSide = 16;
    const palmPerSide = isSakura ? 24 : 4; // FULL dense multi-row woodland wrapping edge-to-edge in open forest!

    const totalFerns = fernPerSide * 2 + palmPerSide * 2 * (isSakura ? 0 : 7) + 12;
    const totalLeaves = leafPerSide * 2;
    const totalBushes = bushPerSide * 2 + archExtraBushes.length + (isSakura ? palmPerSide * 2 * 2 : 0) + 12;
    const totalGreenCrowns = isSakura ? palmPerSide * 2 * 2 + bushPerSide : 1; // lush deep-green woodland trees + understory!
    const totalVines = vinePerSide * 2 + archExtraVines.length;
    const totalBlossoms = blossomPerSide * 2;
    const totalBoulders = boulderPerSide * 2;
    const totalPalms = palmPerSide * 2;

    const fernIM = new THREE.InstancedMesh(this.fernGeo, this.fernMat, totalFerns);
    const leafIM = new THREE.InstancedMesh(this.broadleafGeo, this.broadleafMat, totalLeaves);
    const bushIM = new THREE.InstancedMesh(
      this.bushGeo,
      isSakura ? this.sakuraBushMat : this.mossBushMat,
      totalBushes
    );
    const greenCrownIM = new THREE.InstancedMesh(this.bushGeo, this.mossBushMat, totalGreenCrowns);
    const vineIM = new THREE.InstancedMesh(this.vineGeo, this.vineMat, totalVines);
    const blossomIM = new THREE.InstancedMesh(this.blossomGeo, this.blossomMat, totalBlossoms);
    const boulderIM = new THREE.InstancedMesh(this.boulderGeo, this.boulderMat, totalBoulders);
    const palmIM = new THREE.InstancedMesh(
      this.palmTrunkGeo,
      isSakura ? this.sakuraTrunkMat : this.palmTrunkMat,
      totalPalms
    );

    let fi = 0, li = 0, bi = 0, gci = 0, vi = 0, fli = 0, boi = 0, pi = 0;

    for (const side of [-1, 1] as const) {
      for (let i = 0; i < fernPerSide; i++) {
        const wz = baseZ - rng() * this.segLen;
        const wy = WORLD.WATER_Y + 0.9 + rng() * 21.5;
        const wx = canyonCenterX(wz) + side * (WORLD.CANYON_HALF_WIDTH - 4.0 + rng() * 3.1);
        const sc = 0.62 + rng() * 1.1;
        this.tmpColor.setHSL(
          isSakura ? 0.28 + rng() * 0.06 : 0.24 + rng() * 0.08,
          isSakura ? 0.14 + rng() * 0.14 : 0.2 + rng() * 0.2,
          0.78 + rng() * 0.18
        );
        this.pushInstance(
          fernIM, fi++, wx, wy, wz,
          0.22 + (rng() - 0.5) * 0.55,
          (side === -1 ? Math.PI * 0.5 : -Math.PI * 0.5) + (rng() - 0.5) * 1.35,
          (rng() - 0.5) * 0.3,
          sc, sc, sc, this.tmpColor
        );
      }

      for (let i = 0; i < leafPerSide; i++) {
        const wz = baseZ - rng() * this.segLen;
        const wy = WORLD.WATER_Y + 1.2 + rng() * 18.0;
        const wx = canyonCenterX(wz) + side * (WORLD.CANYON_HALF_WIDTH - 4.1 + rng() * 2.8);
        const sc = 0.72 + rng() * 0.95;
        this.tmpColor.setHSL(0.27 + rng() * 0.07, 0.2 + rng() * 0.2, 0.78 + rng() * 0.18);
        this.pushInstance(
          leafIM, li++, wx, wy, wz,
          0.35 + (rng() - 0.5) * 0.45,
          (side === -1 ? Math.PI * 0.5 : -Math.PI * 0.5) + (rng() - 0.5) * 1.25,
          (rng() - 0.5) * 0.35,
          sc, sc, sc, this.tmpColor
        );
      }

      // Lush emerald shrubs OR dense woodland understory spanning all the way up the forest hillside!
      for (let i = 0; i < bushPerSide; i++) {
        const wz = baseZ - rng() * this.segLen;
        let wx: number;
        let wy: number;
        let sx: number;
        let sy: number;
        if (isSakura) {
          const hillT = rng(); // 0 = stream edge -> 1 = deep outer forest edge!
          const dist = lerp(WORLD.CANYON_HALF_WIDTH - 4.5, WORLD.CANYON_HALF_WIDTH + 20.5, hillT);
          wx = canyonCenterX(wz) + side * dist;
          wy = WORLD.WATER_Y + 0.8 + Math.pow(hillT, 0.85) * 14.5 + rng() * 2.5;
          sx = 1.65 + rng() * 2.1;
          sy = 1.25 + rng() * 1.45;
          if (i % 2 === 0 && gci < totalGreenCrowns) {
            this.tmpColor.setHSL(0.25 + rng() * 0.08, 0.16 + rng() * 0.16, 0.72 + rng() * 0.2);
            this.pushInstance(
              greenCrownIM, gci++, wx, wy, wz,
              (rng() - 0.5) * 0.25, rng() * Math.PI * 2, (rng() - 0.5) * 0.25,
              sx, sy, 1.4 + rng() * 1.4, this.tmpColor
            );
            continue;
          }
          this.tmpColor.setHSL(0.92 + rng() * 0.06, 0.24 + rng() * 0.22, 0.84 + rng() * 0.14);
        } else {
          const isRim = i < 16;
          wy = isRim ? WORLD.CEILING_Y - 1.2 + rng() * 4.8 : WORLD.WATER_Y + 1.4 + rng() * 19.5;
          const inward = isRim ? 3.8 + rng() * 3.8 : 3.7 - rng() * 2.5;
          wx = canyonCenterX(wz) + side * (WORLD.CANYON_HALF_WIDTH - inward);
          sx = 1.15 + rng() * (isRim ? 2.6 : 1.45);
          sy = 0.85 + rng() * (isRim ? 1.7 : 1.2);
          this.tmpColor.setHSL(0.25 + rng() * 0.08, 0.16 + rng() * 0.16, isRim ? 0.86 + rng() * 0.12 : 0.74 + rng() * 0.18);
        }
        this.pushInstance(
          bushIM, bi++, wx, wy, wz,
          (rng() - 0.5) * 0.25, rng() * Math.PI * 2, (rng() - 0.5) * 0.25,
          sx, sy, 1.05 + rng() * 1.35, this.tmpColor
        );
      }

      for (let i = 0; i < vinePerSide; i++) {
        const wz = baseZ - rng() * this.segLen;
        const wy = WORLD.CEILING_Y - 2.2 + rng() * 5.2;
        const wx = canyonCenterX(wz) + side * (WORLD.CANYON_HALF_WIDTH - 4.3 + rng() * 2.6);
        this.tmpColor.setHSL(0.27 + rng() * 0.06, 0.18 + rng() * 0.18, 0.8 + rng() * 0.16);
        this.pushInstance(
          vineIM, vi++, wx, wy, wz,
          0,
          (side === -1 ? Math.PI * 0.46 : -Math.PI * 0.46) + (rng() - 0.5) * 0.9,
          0,
          0.8 + rng() * 0.72, 0.75 + rng() * 1.15, 1.0, this.tmpColor
        );
      }

      for (let i = 0; i < blossomPerSide; i++) {
        const wz = baseZ - rng() * this.segLen;
        const wy = WORLD.WATER_Y + 1.8 + rng() * 19.5;
        const wx = canyonCenterX(wz) + side * (WORLD.CANYON_HALF_WIDTH - 4.1 + rng() * 2.3);
        const sc = 0.56 + rng() * 0.9;
        if (isSakura) {
          this.tmpColor.setRGB(1.0, 0.86 + rng() * 0.12, 0.92 + rng() * 0.08);
        } else {
          const tintRoll = rng();
          if (tintRoll > 0.68) this.tmpColor.setRGB(1.0, 0.92, 0.96);
          else if (tintRoll > 0.35) this.tmpColor.setRGB(1.0, 0.82, 0.68);
          else this.tmpColor.setRGB(0.95, 0.8, 1.0);
        }
        this.pushInstance(
          blossomIM, fli++, wx, wy, wz,
          0,
          (side === -1 ? Math.PI * 0.5 : -Math.PI * 0.5) + (rng() - 0.5) * 0.8,
          rng() * Math.PI * 2,
          sc, sc, sc, this.tmpColor
        );
      }

      for (let i = 0; i < boulderPerSide; i++) {
        const wz = baseZ - rng() * this.segLen;
        const isSmallCobble = i >= 10;
        const bankOffset = isSmallCobble ? 4.2 - rng() * 2.4 : 3.4 - rng() * 2.2;
        const wx = canyonCenterX(wz) + side * (WORLD.CANYON_HALF_WIDTH - bankOffset);
        const sc = isSmallCobble ? 0.38 + rng() * 0.48 : 0.92 + rng() * 1.45;
        this.pushInstance(
          boulderIM, boi++, wx, WORLD.WATER_Y + (isSmallCobble ? 0.05 : 0.18) + rng() * 0.65, wz,
          rng() * 0.45, rng() * Math.PI * 2, rng() * 0.45,
          sc * (1.1 + rng() * 0.35), sc * (0.68 + rng() * 0.38), sc * (1.0 + rng() * 0.35)
        );

        // Lush shoreline ferns & flowering tufts sprouting right out of riverbank boulders!
        if (!isSmallCobble && i < 6) {
          this.tmpColor.setHSL(0.25 + rng() * 0.06, 0.16, 0.8 + rng() * 0.16);
          this.pushInstance(
            fernIM, fi++, wx - side * 0.5, WORLD.WATER_Y + 0.55 + rng() * 0.4, wz,
            0.35, (side === -1 ? Math.PI * 0.5 : -Math.PI * 0.5) + (rng() - 0.5) * 1.1, 0,
            0.55 + rng() * 0.35, 0.55 + rng() * 0.35, 0.6, this.tmpColor
          );
        }
      }

      // Rim trees: tropical palms (canyon) OR 3 dense layered rows of full woodland & sakura trees wrapping ALL flanks!
      for (let p = 0; p < palmPerSide; p++) {
        const wz = baseZ - rng() * this.segLen;
        if (isSakura) {
          // 3 depth rows from stream bank (row 0) -> mid hillside (row 1) -> far horizon wall (row 2)!
          const rowIdx = p % 3;
          const hillT = rowIdx === 0 ? 0.08 + rng() * 0.2 : rowIdx === 1 ? 0.34 + rng() * 0.26 : 0.65 + rng() * 0.32;
          const dist = lerp(WORLD.CANYON_HALF_WIDTH - 4.2, WORLD.CANYON_HALF_WIDTH + 20.5, hillT);
          const wx = canyonCenterX(wz) + side * dist;
          const mound = fbm2(wz * 0.065 + side * 9.1, hillT * 3.1 + 2.2, 4);
          const wy = WORLD.WATER_Y - 0.8 + Math.pow(hillT, 0.85) * 13.5 + (mound - 0.3) * 4.5 * hillT;
          const pScale = 1.05 + rowIdx * 0.38 + rng() * 0.45;
          const yaw = (side === -1 ? 0 : Math.PI) + (rng() - 0.5) * 1.6;
          this.pushInstance(palmIM, pi++, wx, wy, wz, 0, yaw, 0, pScale, pScale * (1.1 + rng() * 0.35), pScale);

          const cosY = Math.cos(yaw);
          const sinY = Math.sin(yaw);
          const tx = wx + (1.65 * cosY + 0.15 * sinY) * pScale;
          const ty = wy + 8.0 * pScale;
          const tz = wz + (-1.65 * sinY + 0.15 * cosY) * pScale;

          // Rich alternating pink sakura & deep emerald forest crowns completely carpeting the hillsides!
          const isGreenTree = (p + (side > 0 ? 1 : 0)) % 3 === 0;
          for (let k = 0; k < 2; k++) {
            const ox = (k - 0.5) * 2.5 * pScale;
            const oy = k * 1.0 * pScale;
            const oz = (rng() - 0.5) * 1.8 * pScale;
            if (isGreenTree && gci < totalGreenCrowns) {
              this.tmpColor.setHSL(0.25 + rng() * 0.08, 0.16 + rng() * 0.14, 0.74 + rng() * 0.2);
              this.pushInstance(
                greenCrownIM, gci++, tx + ox, ty + oy, tz + oz,
                0, rng() * Math.PI * 2, 0,
                2.55 * pScale, 1.85 * pScale, 2.55 * pScale, this.tmpColor
              );
            } else if (bi < totalBushes) {
              this.tmpColor.setHSL(0.93 + rng() * 0.05, 0.22 + rng() * 0.2, 0.88 + rng() * 0.1);
              this.pushInstance(
                bushIM, bi++, tx + ox, ty + oy, tz + oz,
                0, rng() * Math.PI * 2, 0,
                2.55 * pScale, 1.85 * pScale, 2.55 * pScale, this.tmpColor
              );
            }
          }
        } else {
          const wx = canyonCenterX(wz) + side * (WORLD.CANYON_HALF_WIDTH + 0.4 + rng() * 2.4);
          const wy = WORLD.CEILING_Y + 0.3 + rng() * 2.6;
          const pScale = 0.85 + rng() * 0.48;
          const yaw = side === -1 ? (rng() - 0.5) * 0.7 : Math.PI + (rng() - 0.5) * 0.7;
          this.pushInstance(palmIM, pi++, wx, wy, wz, 0, yaw, 0, pScale, pScale, pScale);

          const cosY = Math.cos(yaw);
          const sinY = Math.sin(yaw);
          const tx = wx + (1.65 * cosY + 0.15 * sinY) * pScale;
          const ty = wy + 7.55 * pScale;
          const tz = wz + (-1.65 * sinY + 0.15 * cosY) * pScale;

          for (let f = 0; f < 7; f++) {
            const fsc = (1.1 + rng() * 0.45) * pScale;
            this.tmpColor.setHSL(0.24 + rng() * 0.06, 0.2 + rng() * 0.16, 0.82 + rng() * 0.14);
            this.pushInstance(
              fernIM, fi++, tx, ty, tz,
              0.55 + rng() * 0.28,
              (f / 7) * Math.PI * 2 + rng() * 0.25,
              0, fsc * 1.15, fsc, fsc, this.tmpColor
            );
          }
        }
      }
    }

    for (const eb of archExtraBushes) {
      if (isSakura) {
        this.tmpColor.setHSL(0.93 + rng() * 0.05, 0.26, 0.86 + rng() * 0.12);
      } else {
        this.tmpColor.setHSL(0.26 + rng() * 0.07, 0.28, 0.72 + rng() * 0.2);
      }
      this.pushInstance(bushIM, bi++, eb.x, eb.y, eb.z, 0, eb.ry, 0, eb.sx, eb.sy, eb.sz, this.tmpColor);
    }
    for (const ev of archExtraVines) {
      this.tmpColor.setHSL(0.27 + rng() * 0.06, 0.2, 0.82 + rng() * 0.14);
      this.pushInstance(vineIM, vi++, ev.x, ev.y, ev.z, 0, ev.ry, 0, ev.sx, ev.sy, 1, this.tmpColor);
    }

    // Thick overhead rainforest canopy boughs closing most of the sky so dappled blue light peeks through!
    for (let c = 0; c < 12; c++) {
      const wz = baseZ - rng() * this.segLen;
      const cx = canyonCenterX(wz);
      const sideBias = (c % 2 === 0 ? -1 : 1) * (3.2 + rng() * 4.8);
      const wy = WORLD.CEILING_Y + 0.8 + rng() * 2.8;
      if (isSakura) {
        this.tmpColor.setHSL(0.92 + rng() * 0.06, 0.24, 0.86 + rng() * 0.12);
      } else {
        this.tmpColor.setHSL(0.25 + rng() * 0.08, 0.16, 0.8 + rng() * 0.16);
      }
      this.pushInstance(
        bushIM, bi++,
        cx + sideBias, wy, wz,
        (rng() - 0.5) * 0.25, rng() * Math.PI * 2, (rng() - 0.5) * 0.25,
        2.6 + rng() * 1.4, 1.35 + rng() * 0.6, 2.4 + rng() * 1.2,
        this.tmpColor
      );
    }

    // Important: set actual used instance counts cleanly
    fernIM.count = fi;
    bushIM.count = bi;
    greenCrownIM.count = gci;

    const batch = [fernIM, leafIM, bushIM, vineIM, blossomIM, boulderIM, palmIM];
    if (isSakura && gci > 0) batch.push(greenCrownIM);
    else greenCrownIM.dispose();
    for (const im of batch) {
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.frustumCulled = false;
      im.castShadow = false;
      im.receiveShadow = false;
      group.add(im);
      instancedMeshes.push(im);
    }
    boulderIM.receiveShadow = true;

    // Richer twin / frequent multi-tiered cascading waterfalls (only in rock canyon — open forest uses natural meadow!)
    if (!isSakura && (hash2(archIdx * 1.7, 3.1) > 0.25 || indexSeed === 1)) {
      const wfSide: -1 | 1 = indexSeed === 1 || rng() > 0.35 ? -1 : 1;
      const wf = this.buildWaterfall(baseZ - this.segLen * (0.28 + rng() * 0.4), wfSide, archIdx * 571 + 29);
      uniqueGeos.push(...wf.geos);
      group.add(wf.obj);
      waterfalls.push({
        wfMat: wf.wfMat,
        poolMat: wf.poolMat,
        mistSprites: wf.mistSprites,
        sprayDrops: wf.sprayDrops,
        phase: wf.phase,
        topY: wf.topY,
      });

      if (archIdx % 3 === 2) {
        const wf2 = this.buildWaterfall(baseZ - this.segLen * 0.65, (wfSide * -1) as -1 | 1, archIdx * 811 + 41);
        uniqueGeos.push(...wf2.geos);
        group.add(wf2.obj);
        waterfalls.push({
          wfMat: wf2.wfMat,
          poolMat: wf2.poolMat,
          mistSprites: wf2.mistSprites,
          sprayDrops: wf2.sprayDrops,
          phase: wf2.phase,
          topY: wf2.topY,
        });
      }
    }

    if (archIdx % 2 === 0) {
      const rayZ = baseZ - this.segLen * 0.5;
      const ray = new THREE.Mesh(this.godRayGeo, this.godRayMat);
      ray.position.set(canyonCenterX(rayZ) - 1.5 + (rng() - 0.5) * 5, 4.2, rayZ);
      ray.rotation.z = -0.34;
      ray.rotation.y = 0.22;
      group.add(ray);
    }

    return { group, baseZ, biome, waterfalls, uniqueGeos, instancedMeshes };
  }

  private disposeSegment(seg: CanyonSegment): void {
    this.group.remove(seg.group);
    for (const g of seg.uniqueGeos) g.dispose();
    for (const im of seg.instancedMeshes) im.dispose();
    for (const wf of seg.waterfalls) {
      wf.wfMat.dispose();
      wf.poolMat.dispose();
      for (const sp of wf.mistSprites) sp.material.dispose();
      for (const dp of wf.sprayDrops) dp.material.dispose();
    }
  }

  public update(
    dt: number,
    playerZ: number,
    mood: CanyonMood,
    pipes?: ReadonlyArray<{ centerX: number; z: number }>,
    flowSpeedMult = 1.0
  ): void {
    this.elapsed += dt;
    this.foliageUniforms.uTime.value = this.elapsed;

    this.skyMesh.position.set(canyonCenterX(playerZ), 0, playerZ);
    this.skyMat.uniforms.uTime.value = this.elapsed;
    this.skyMat.uniforms.uGolden.value = mood.golden;
    this.skyMat.uniforms.uNight.value = mood.night;
    this.skyMat.uniforms.uDawn.value = mood.dawn;
    this.skyMat.uniforms.uBiome.value = mood.biomeBlend;

    this.riverMesh.position.z = playerZ - 125;
    this.riverMat.uniforms.uTime.value = this.elapsed;
    this.riverMat.uniforms.uPlayerZ.value = playerZ - 125;
    this.riverMat.uniforms.uGolden.value = mood.golden;
    this.riverMat.uniforms.uNight.value = mood.night;
    this.riverMat.uniforms.uDawn.value = mood.dawn;
    this.riverMat.uniforms.uBiome.value = mood.biomeBlend;
    this.riverMat.uniforms.uSewer.value = mood.sewerBlend;
    this.riverMat.uniforms.uCity.value = mood.cityBlend;
    this.riverMat.uniforms.uFlowSpeed.value = flowSpeedMult;
    this.riverMat.uniforms.uFogColor.value.copy(mood.fogColor);
    this.riverMat.uniforms.uFogNear.value = mood.fogNear;
    this.riverMat.uniforms.uFogFar.value = mood.fogFar;

    // Pass active submerged pipe/trunk/pier positions so water parts with real V-shaped Kelvin bow-wakes!
    const uPipes = this.riverMat.uniforms.uPipes.value as THREE.Vector2[];
    for (let i = 0; i < MAX_RIVER_PIPES; i++) {
      if (pipes && i < pipes.length) {
        uPipes[i].set(pipes[i].centerX, pipes[i].z);
      } else {
        uPipes[i].set(9999, 9999);
      }
    }

    // Extra ultra-soft diffused atmospheric light haze!
    this.godRayMat.opacity = lerp(0.072, 0.025, mood.night) + mood.golden * 0.032 + mood.sewerBlend * 0.025;
    this.godRayMat.color.setRGB(
      lerp(0.98, 1.0, mood.golden),
      lerp(lerp(0.97, 0.84, mood.golden), 0.88, mood.night),
      lerp(lerp(0.90, 0.56, mood.golden), 1.0, mood.night)
    );

    // Floating particles morph seamlessly: sewer mist motes -> golden pollen -> sakura petals -> fireflies!
    if (mood.sewerBlend > 0.45) {
      this.motesMat.color.setHex(0xd2e4dc);
      this.motesMat.size = 0.46;
      this.motesMat.opacity = 0.36;
    } else if (mood.night > 0.35) {
      this.motesMat.color.setHex(0xffe680);
      this.motesMat.size = 0.52;
      this.motesMat.opacity = 0.78;
    } else if (mood.biomeBlend > 0.45) {
      this.motesMat.color.setHex(0xffb2d2);
      this.motesMat.size = 0.58;
      this.motesMat.opacity = 0.75;
    } else {
      this.motesMat.color.setHex(0xfff5c8);
      this.motesMat.size = 0.44;
      this.motesMat.opacity = 0.58;
    }

    // Hide exterior macaws smoothly inside enclosed brick sewer or city construction towers
    this.macawFlock.group.visible = mood.sewerBlend < 0.72 && mood.cityBlend < 0.72;

    // Animate 3D drifting exterior cumulus clouds (visible in forest, sakura, city & right above sewer entry!)
    this.cloudGroup.visible = mood.sewerBlend < 0.78;
    if (this.cloudGroup.visible) {
      const cloudTintDay = 0xffffff;
      const cloudTintGold = 0xffcfa0;
      const cloudTintNight = 0x3b4d70;
      const cloudTintHex = mood.night > 0.4 ? cloudTintNight : mood.golden > 0.35 ? cloudTintGold : cloudTintDay;
      for (const cl of this.clouds) {
        cl.offsetZ -= dt * cl.speed;
        if (cl.offsetZ < -210) cl.offsetZ += 200;
        const wz = playerZ + cl.offsetZ;
        cl.sprite.position.set(canyonCenterX(wz) + cl.offsetX, cl.y, wz);
        cl.sprite.material.color.setHex(cloudTintHex);
      }
    }

    // Hide sky dome cleanly while fully sealed inside dark underground brick sewer
    this.skyMesh.visible = mood.sewerBlend < 0.88;
    // Recycle segments ahead seamlessly using nextSegmentBiome (sewer -> emergence -> forest -> sakura!)
    while (this.nextRearZ > playerZ + this.segLen * 1.45 && this.segments.length > 0) {
      this.disposeSegment(this.segments.shift()!);
      this.nextRearZ -= this.segLen;
      const fresh = this.createSegment(
        this.nextFrontZ,
        Math.round(Math.abs(this.nextFrontZ)),
        mood.nextSegmentBiome
      );
      this.freezeSegmentMatrices(fresh.group);
      this.segments.push(fresh);
      this.group.add(fresh.group);
      this.nextFrontZ -= this.segLen;
    }

    // Animate custom GLSL free-fall physics waterfalls, boil pools, mist & droplets!
    for (const seg of this.segments) {
      for (const wf of seg.waterfalls) {
        wf.wfMat.uniforms.uTime.value = this.elapsed;
        wf.wfMat.uniforms.uGolden.value = mood.golden;
        wf.wfMat.uniforms.uNight.value = mood.night;
        wf.wfMat.uniforms.uBiome.value = mood.biomeBlend;

        wf.poolMat.uniforms.uTime.value = this.elapsed;
        wf.poolMat.uniforms.uGolden.value = mood.golden;
        wf.poolMat.uniforms.uNight.value = mood.night;

        for (const sp of wf.mistSprites) {
          const ph = sp.userData.phase as number;
          sp.position.y = (sp.userData.baseY as number) + Math.sin(this.elapsed * 1.4 + ph) * 0.9;
        }
        for (const dp of wf.sprayDrops) {
          const ph = dp.userData.phase as number;
          const ft = (this.elapsed * 1.15 + ph) % 1.0;
          dp.position.y = lerp(wf.topY, WORLD.WATER_Y + 0.5, ft * ft);
          dp.material.opacity = Math.sin(ft * Math.PI) * 0.65;
        }
      }
    }

    if (this.macawFlock.group.visible) {
      this.macawFlock.update(dt, playerZ);
    }

    // Drift particles (sakura petals flutter sideways softly!)
    const attr = this.motes.geometry.attributes.position as THREE.BufferAttribute;
    const petalDrift = mood.biomeBlend > 0.45 ? 1.8 : 0.7;
    for (let i = 0; i < this.motePhases.length; i++) {
      const ph = this.motePhases[i];
      let z = this.motePositions[i * 3 + 2];
      let y = this.motePositions[i * 3 + 1] - dt * (mood.biomeBlend > 0.45 ? 0.65 : 0.0) + Math.sin(this.elapsed * 1.05 + ph) * dt * 0.55;
      if (y < -8) y = 14;
      if (z > playerZ + 12) {
        z -= 148;
        this.motePositions[i * 3] = Math.sin(ph * 17.3) * 11;
        y = -6 + (ph / (Math.PI * 2)) * 19;
      }
      if (z < playerZ - 140) z += 148;
      this.motePositions[i * 3 + 1] = y;
      this.motePositions[i * 3 + 2] = z;
      attr.setXYZ(
        i,
        canyonCenterX(z) + this.motePositions[i * 3] + Math.sin(this.elapsed * 0.9 + ph) * petalDrift,
        y,
        z
      );
    }
    attr.needsUpdate = true;
  }

  /** Query exact biome of the segment currently surrounding playerZ for butter-smooth atmospheric blending! */
  public getSegmentBiomeAt(playerZ: number): SegmentBiome {
    for (const seg of this.segments) {
      if (playerZ <= seg.baseZ && playerZ > seg.baseZ - this.segLen) {
        return seg.biome;
      }
    }
    return this.segments[0]?.biome ?? 'forest';
  }

  /** Freeze matrixAutoUpdate on static canyon geometry to slash CPU matrix traversal every frame! */
  private freezeSegmentMatrices(group: THREE.Group): void {
    group.traverse((obj) => {
      if (obj instanceof THREE.Sprite) return; // waterfall mist/droplets animate Y
      obj.updateMatrix();
      obj.matrixAutoUpdate = false;
    });
    group.updateMatrixWorld(true);
  }

  public reset(playerZ: number, startMode: 'sewer_journey' | 'forest' = 'forest'): void {
    for (const seg of this.segments) {
      this.disposeSegment(seg);
    }
    this.segments.length = 0;
    this.nextRearZ = playerZ + this.segLen * 1.2;
    this.nextFrontZ = this.nextRearZ;
    for (let i = 0; i < this.segCount; i++) {
      let b: SegmentBiome = 'forest';
      if (startMode === 'sewer_journey') {
        if (i < 5) b = 'sewer';
        else if (i === 5) b = 'emergence';
        else b = 'forest';
      }
      const seg = this.createSegment(this.nextFrontZ, i, b);
      this.freezeSegmentMatrices(seg.group);
      this.segments.push(seg);
      this.group.add(seg.group);
      this.nextFrontZ -= this.segLen;
    }
  }
}
