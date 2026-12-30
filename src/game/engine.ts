import * as THREE from 'three';
import { SoundEngine } from './audio';
import { FluffyBird } from './bird';
import { CanyonWorld, type CanyonMood, type SegmentBiome } from './canyon';
import {
  PHYSICS,
  PROGRESSION,
  WORLD,
  canyonCenterX,
  canyonSlopeX,
  clamp,
  getFlowSpeed,
  getPipeGap,
  lerp,
} from './constants';
import { PipeManager } from './pipes';
import { createProceduralTextures, type ProceduralTextureSet } from './textures';
import { GameUI, type GameMode } from './ui';

interface SparkParticle {
  mesh: THREE.Sprite;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  baseScale: number;
}

const BEST_SCORE_KEY = 'flappy_canyon_best_v1';

export class FlappyCanyonEngine {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly vignetteEl: HTMLDivElement;
  private readonly fog: THREE.Fog;
  private readonly tex: ProceduralTextureSet;
  private readonly canyon: CanyonWorld;
  private readonly pipes: PipeManager;
  private readonly bird: FluffyBird;
  private readonly sound: SoundEngine;
  private readonly ui: GameUI;

  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly bounceLight: THREE.DirectionalLight;
  private readonly fxGroup = new THREE.Group();
  private readonly sparks: SparkParticle[] = [];
  private readonly sparkPool: THREE.Sprite[] = [];
  private readonly sparkMatWhite: THREE.SpriteMaterial;
  private readonly sparkMatGold: THREE.SpriteMaterial;
  private readonly sparkMatSplash: THREE.SpriteMaterial;

  // Dynamic adaptive resolution scaling (keeps crisp Retina AND locked 60fps on mobile/Safari!)
  private readonly isMobileDevice: boolean;
  private readonly maxDpr: number;
  private currentDpr: number;
  private perfSampleSum = 0;
  private perfSampleCount = 0;

  // Runtime state
  private mode: GameMode = 'title';
  private score = 0;
  private bestScore = 0;
  private isNewBest = false;
  private maxSpeedMult = 1;
  private tightestGap: number = PROGRESSION.INITIAL_GAP;
  private currentSpeed: number = PROGRESSION.BASE_SPEED;
  private birdZ = 0;
  private birdY = 0.6;
  private birdVelY = 0;
  private elapsed = 0;
  private hitstopTimer = 0;
  private shakeMag = 0;
  private gameOverLockedUntil = 0;
  private lastRafTime = 0;
  private rafId = 0;
  private nearMissCooldown = 0;
  private titleFlapCooldown = 0;
  private biomeBlend = 0;
  private sewerBlend = 0;    // 1 = inside vaulted underground sewer tunnel, 0 = open sky
  private cityBlend = 0;     // 1 = urban construction skyscrapers
  private dayPhase = 0.08;   // 0..1 continuous Day -> Golden -> Night -> Dawn
  private fogWaveTime = 0;
  private lastStageAnnounced = '';
  private contextLost = false;
  private errorBanner: HTMLDivElement | null = null;
  private disposed = false;

  // Dynamic camera smoothing & zero-allocation scratch vectors
  private camPos = new THREE.Vector3(0, 2.2, 6.2);
  private camLook = new THREE.Vector3(0, 0.8, -18);
  private readonly tmpTargetCam = new THREE.Vector3();
  private readonly tmpTargetLook = new THREE.Vector3();
  private readonly tmpSplashPos = new THREE.Vector3();
  private pageHidden = false;

  // Reusable colors for smooth Day / Golden Hour / Moonlit Night / Dawn / Sakura transitions
  private readonly fogColorDay = new THREE.Color(0x9edbd6);
  private readonly fogColorSewer = new THREE.Color(0x283e38);
  private readonly fogColorSakura = new THREE.Color(0xebd2dc);
  private readonly fogColorCity = new THREE.Color(0x8898ab);
  private readonly fogColorGold = new THREE.Color(0xf0b280);
  private readonly fogColorNight = new THREE.Color(0x162844);
  private readonly fogColorDawn = new THREE.Color(0xe6b5c4);
  private readonly fogColorMist = new THREE.Color(0xd2e6e4);
  private readonly fogColorCurrent = new THREE.Color(0x9edbd6);
  private readonly sunDay = new THREE.Color(0xfff5dc);
  private readonly sunSewer = new THREE.Color(0xffd79e);
  private readonly sunGold = new THREE.Color(0xffa95c);
  private readonly sunNight = new THREE.Color(0x88b4ff);
  private readonly sunDawn = new THREE.Color(0xffc0b8);
  private readonly hemiSkyDay = new THREE.Color(0x9be2ff);
  private readonly hemiSkySewer = new THREE.Color(0x7ca294);
  private readonly hemiSkyNight = new THREE.Color(0x2d4e88);
  private readonly moodObj: CanyonMood = {
    golden: 0,
    night: 0,
    dawn: 0,
    biomeBlend: 0,
    sewerBlend: 0,
    cityBlend: 0,
    nextSegmentBiome: 'forest',
    fogNear: 48,
    fogFar: 225,
    fogColor: new THREE.Color(0x9edbd6),
  };

  constructor(container: HTMLElement) {
    const savedBest = Number(localStorage.getItem(BEST_SCORE_KEY) || '0');
    this.bestScore = Number.isFinite(savedBest) ? Math.max(0, Math.floor(savedBest)) : 0;

    this.isMobileDevice =
      /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
      (navigator.maxTouchPoints > 1 && window.innerWidth < 1100);
    const nativeDpr = window.devicePixelRatio || 1;
    this.maxDpr = Math.min(nativeDpr, this.isMobileDevice ? 1.5 : 1.75);
    this.currentDpr = this.maxDpr;

    // Renderer tuned for silky 60fps across desktop, mobile & iOS Safari TBDR GPUs!
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      stencil: false,
      depth: true,
    });
    this.renderer.setPixelRatio(this.currentDpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.shadowMap.enabled = true;
    // PCFShadowMap + radius avoids extra mobile TBDR texture fetches while staying identically soft!
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.setClearColor(0x74cdd4, 1);
    this.renderer.domElement.id = 'game-canvas';
    container.appendChild(this.renderer.domElement);

    // Scene + bright tropical fallback background + atmospheric canyon mist fog
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x74cdd4);
    this.fog = new THREE.Fog(this.fogColorDay.getHex(), 48, 225);
    this.scene.fog = this.fog;

    // Camera
    this.camera = new THREE.PerspectiveCamera(
      62,
      window.innerWidth / window.innerHeight,
      0.2,
      360
    );

    // 100% Procedural PBR Textures & Environment Map
    this.tex = createProceduralTextures(this.renderer);
    this.scene.environment = this.tex.envMap;

    // Soft diffused sunlit tropical canyon lighting (zero harsh black shadows!)
    this.hemiLight = new THREE.HemisphereLight(0xb2e8ff, 0x3b8a6c, 1.28);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff5e2, 1.98);
    this.sunLight.position.set(-14, 28, -22);
    this.sunLight.castShadow = true;
    const shadowRes = this.isMobileDevice ? 512 : 1024;
    this.sunLight.shadow.mapSize.set(shadowRes, shadowRes);
    this.sunLight.shadow.radius = this.isMobileDevice ? 3.2 : 4.2;
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 110;
    const sc = 28;
    this.sunLight.shadow.camera.left = -sc;
    this.sunLight.shadow.camera.right = sc;
    this.sunLight.shadow.camera.top = sc;
    this.sunLight.shadow.camera.bottom = -sc;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Soft turquoise river bounce fill illuminating undersides & deep rock crevices
    this.bounceLight = new THREE.DirectionalLight(0x52e0d8, 0.92);
    this.bounceLight.position.set(8, -14, 12);
    this.scene.add(this.bounceLight);

    // Worlds & Actors
    this.canyon = new CanyonWorld(this.tex);
    this.scene.add(this.canyon.group);

    this.pipes = new PipeManager(this.tex);
    this.pipes.reset();
    this.scene.add(this.pipes.group);

    this.bird = new FluffyBird(this.tex, this.scene);
    this.bird.root.position.set(canyonCenterX(0), this.birdY, 0);
    this.scene.add(this.bird.root);
    this.scene.add(this.fxGroup);

    // Pre-allocated shared particle sprite materials (zero GC/material thrash on flap/score/splash!)
    this.sparkMatWhite = new THREE.SpriteMaterial({
      map: this.tex.mistMap,
      color: 0xffffff,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
    });
    this.sparkMatGold = new THREE.SpriteMaterial({
      map: this.tex.mistMap,
      color: 0xffe985,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });
    this.sparkMatSplash = new THREE.SpriteMaterial({
      map: this.tex.mistMap,
      color: 0xdaf9ff,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });

    // Pre-compile WebGL programs once at boot to prevent first-flap/Safari shader stutter!
    this.renderer.compile(this.scene, this.camera);

    // Lightweight CSS radial vignette layer (zero GPU post-process overhead, native MSAA preserved!)
    this.vignetteEl = document.createElement('div');
    this.vignetteEl.className = 'canvas-vignette';
    container.appendChild(this.vignetteEl);

    // Audio & UI
    this.sound = new SoundEngine();
    this.ui = new GameUI(container, {
      onStart: () => this.startGame(),
      onRestart: () => this.startGame(),
      onMainMenu: () => this.returnToMenu(),
      onResume: () => this.togglePause(),
      onToggleMute: () => {
        this.sound.unlock();
        this.sound.toggleMute();
        this.syncUI();
      },
      onTogglePause: () => this.togglePause(),
    });
    this.syncUI();

    // Events
    window.addEventListener('resize', this.onResize);
    window.addEventListener('orientationchange', this.onResize);
    window.visualViewport?.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestored);

    this.lastRafTime = performance.now();
    this.loop(this.lastRafTime);
  }

  private onContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
    this.showRuntimeError('WebGL bağlamı kesildi, yeniden yükleniyor...');
  };

  private onContextRestored = (): void => {
    this.contextLost = false;
    if (this.errorBanner) {
      this.errorBanner.remove();
      this.errorBanner = null;
    }
    this.lastRafTime = performance.now();
  };

  private showRuntimeError(msg: string): void {
    if (!this.errorBanner) {
      this.errorBanner = document.createElement('div');
      this.errorBanner.style.cssText =
        'position:fixed;bottom:14px;left:50%;transform:translateX(-50%);z-index:99;padding:8px 16px;border-radius:10px;background:rgba(160,24,24,0.92);color:#fff;font:600 12px/1.4 monospace;max-width:92vw;word-break:break-word;';
      document.body.appendChild(this.errorBanner);
    }
    this.errorBanner.textContent = msg;
  }

  private onVisibilityChange = (): void => {
    this.pageHidden = document.hidden;
    if (!this.pageHidden) {
      this.lastRafTime = performance.now();
    }
  };

  private onResize = (): void => {
    const w = window.visualViewport?.width || window.innerWidth;
    const h = window.visualViewport?.height || window.innerHeight;
    if (w <= 0 || h <= 0) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(this.currentDpr);
    this.renderer.setSize(w, h);
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
      e.preventDefault();
      if (e.repeat) return;
      this.handlePrimaryAction();
    } else if (e.code === 'KeyM') {
      this.sound.unlock();
      this.sound.toggleMute();
      this.syncUI();
    } else if (e.code === 'KeyP' || e.code === 'Escape') {
      if (this.mode === 'playing' || this.mode === 'paused') {
        this.togglePause();
      }
    }
  };

  private onPointerDown = (e: PointerEvent): void => {
    // Only handle taps on the WebGL canvas itself
    if (e.target !== this.renderer.domElement) return;
    this.handlePrimaryAction();
  };

  private handlePrimaryAction(): void {
    this.sound.unlock();
    if (this.mode === 'title') {
      this.startGame();
      return;
    }
    if (this.mode === 'gameover') {
      if (performance.now() >= this.gameOverLockedUntil) {
        this.startGame();
      }
      return;
    }
    if (this.mode === 'paused') {
      this.togglePause();
      return;
    }
    if (this.mode === 'playing') {
      this.flap();
    }
  }

  private flap(): void {
    this.birdVelY = Math.min(PHYSICS.MAX_RISE_SPEED, PHYSICS.FLAP_VELOCITY);
    this.bird.triggerFlap();
    this.sound.playFlap();
    this.spawnAirPuff(this.bird.root.position, 4, 0xffffff, 0.55);
  }

  private startGame(): void {
    this.sound.unlock();
    this.mode = 'playing';
    this.score = 0;
    this.isNewBest = false;
    this.maxSpeedMult = 1.0;
    this.tightestGap = PROGRESSION.INITIAL_GAP;
    this.currentSpeed = PROGRESSION.BASE_SPEED;
    this.birdZ = 0;
    this.birdY = 0.85;
    this.birdVelY = 0;
    this.hitstopTimer = 0;
    this.shakeMag = 0;
    this.nearMissCooldown = 0;
    this.biomeBlend = 0;
    this.sewerBlend = 0;
    this.cityBlend = 0;
    this.lastStageAnnounced = 'forest';
    this.dayPhase = 0.08;
    this.fogWaveTime = 0;

    this.bird.reset();
    // Start in the exact same lush sunlit Emerald Forest / Canyon as the main menu!
    // Sewer tunnel arrives seamlessly ahead, then emerges back into dense forest & Sakura woods.
    this.canyon.reset(0, 'forest');
    this.pipes.reset();
    this.clearSparks();

    this.bird.root.position.set(canyonCenterX(0), this.birdY, 0);
    this.camPos.set(canyonCenterX(6.0), this.birdY + 1.5, 5.8);
    this.camLook.set(canyonCenterX(-18), this.birdY + 0.2, -18);

    // Give player an exhilarating opening wing beat right as the run begins!
    this.flap();
    this.syncUI();
  }

  private returnToMenu(): void {
    this.mode = 'title';
    this.score = 0;
    this.isNewBest = false;
    this.maxSpeedMult = 1.0;
    this.tightestGap = PROGRESSION.INITIAL_GAP;
    this.currentSpeed = PROGRESSION.BASE_SPEED * 0.68;
    this.birdZ = 0;
    this.birdY = 0.85;
    this.birdVelY = 0;
    this.hitstopTimer = 0;
    this.shakeMag = 0;
    this.nearMissCooldown = 0;
    this.titleFlapCooldown = 0.2;
    this.biomeBlend = 0;
    this.sewerBlend = 0;
    this.cityBlend = 0;
    this.lastStageAnnounced = 'forest';
    this.dayPhase = 0.08;
    this.fogWaveTime = 0;

    this.bird.reset();
    this.canyon.reset(0, 'forest');
    this.pipes.reset();
    this.clearSparks();

    this.bird.root.position.set(canyonCenterX(0), this.birdY, 0);
    this.camPos.set(canyonCenterX(5.45), this.birdY + 1.05, 5.45);
    this.camLook.set(canyonCenterX(-26), this.birdY + 0.05, -26);
    this.syncUI();
  }

  private togglePause(): void {
    if (this.mode === 'playing') {
      this.mode = 'paused';
    } else if (this.mode === 'paused') {
      this.mode = 'playing';
      this.lastRafTime = performance.now();
    }
    this.syncUI();
  }

  private triggerGameOver(hitWater: boolean): void {
    if (this.mode === 'gameover') return;
    this.mode = 'gameover';
    this.gameOverLockedUntil = performance.now() + 450;
    this.hitstopTimer = 0.085;
    this.shakeMag = hitWater ? 0.55 : 0.72;

    if (this.score > this.bestScore) {
      this.bestScore = this.score;
      this.isNewBest = true;
      localStorage.setItem(BEST_SCORE_KEY, String(this.bestScore));
    }

    this.bird.triggerCrash(hitWater);
    if (hitWater) {
      this.sound.playSplash();
      this.tmpSplashPos.set(this.bird.root.position.x, WORLD.WATER_Y + 0.6, this.birdZ);
      this.spawnAirPuff(this.tmpSplashPos, 18, 0xdaf9ff, 2.2);
      this.ui.flash('rgba(160, 240, 255, 0.9)', 0.28);
    } else {
      this.sound.playPipeCrash();
      this.spawnAirPuff(this.bird.root.position, 14, 0xffe885, 1.35);
      this.ui.flash('rgba(255, 210, 140, 0.95)', 0.3);
    }

    // Gentle bounce on pipe crash so bird tumbles dramatically downward
    this.birdVelY = hitWater ? 3.2 : 5.6;
    this.syncUI();
  }

  private spawnAirPuff(
    pos: THREE.Vector3,
    count: number,
    colorHex: number,
    scaleBase: number
  ): void {
    const sharedMat =
      colorHex === 0xffffff
        ? this.sparkMatWhite
        : colorHex === 0xdaf9ff
          ? this.sparkMatSplash
          : this.sparkMatGold;
    for (let i = 0; i < count; i++) {
      if (this.sparks.length >= 44) break;
      const sp = this.sparkPool.pop() ?? new THREE.Sprite(sharedMat);
      sp.material = sharedMat;
      sp.visible = true;
      const sc = scaleBase * (0.55 + Math.random() * 0.75);
      sp.scale.set(sc, sc, 1);
      sp.position.copy(pos);
      sp.position.x += (Math.random() - 0.5) * 0.9;
      sp.position.y += (Math.random() - 0.5) * 0.4;
      this.fxGroup.add(sp);

      this.sparks.push({
        mesh: sp,
        vel: new THREE.Vector3(
          (Math.random() - 0.5) * (scaleBase * 4.2),
          (Math.random() - 0.2) * (scaleBase * 3.8),
          (Math.random() - 0.5) * 3.5 + 1.5
        ),
        life: 0,
        maxLife: 0.45 + Math.random() * 0.45,
        baseScale: sc,
      });
    }
  }

  private clearSparks(): void {
    for (const s of this.sparks) {
      this.fxGroup.remove(s.mesh);
      this.sparkPool.push(s.mesh);
    }
    this.sparks.length = 0;
  }

  private syncUI(): void {
    const speedMult = this.currentSpeed / PROGRESSION.BASE_SPEED;
    const nextGap = getPipeGap(this.score);
    const speedNorm = clamp(
      (this.currentSpeed - PROGRESSION.BASE_SPEED) /
        (PROGRESSION.MAX_SPEED - PROGRESSION.BASE_SPEED),
      0,
      1
    );
    const gapTightNorm = clamp(
      (PROGRESSION.INITIAL_GAP - nextGap) /
        (PROGRESSION.INITIAL_GAP - PROGRESSION.MIN_GAP),
      0,
      1
    );
    this.ui.sync({
      mode: this.mode,
      score: this.score,
      bestScore: this.bestScore,
      speedMult,
      gapMeters: nextGap,
      speedNorm,
      gapTightNorm,
      isMuted: this.sound.isMuted(),
      isNewBest: this.isNewBest,
      maxSpeedMult: this.maxSpeedMult,
      tightestGap: this.tightestGap,
    });
  }

  private updateAtmosphere(dt: number): void {
    // Continuous automatic Day -> Golden Hour -> Moonlit Night -> Dawn cycle (~92s full loop!)
    const daySpeed = this.mode === 'playing' ? 1 / 92 : 1 / 120;
    this.dayPhase = (this.dayPhase + dt * daySpeed) % 1;

    const p = this.dayPhase;
    const golden = Math.exp(-Math.pow((p - 0.36) / 0.12, 2));
    const night = Math.exp(-Math.pow((p - 0.63) / 0.13, 2));
    const dawn = Math.exp(-Math.pow((p - 0.88) / 0.11, 2));

    // Punchy early transitions cycling seamlessly across ALL 4 worlds!
    // 0..5: Emerald Canyon (menu map!) -> 5..7: sewer_entry -> 7..12: Sewer Tunnel
    // -> 12..14: emergence -> 14..20: Open Pink Sakura Forest (cut tree trunks!)
    // -> 20..27: Urban Construction City -> 27..29: sewer_entry -> repeats back into Sewer!
    let nextSegmentBiome: SegmentBiome = 'forest';
    if (this.mode === 'playing') {
      const cyclePos = this.score < 7 ? this.score : 7 + ((this.score - 7) % 22);
      if (cyclePos >= 5 && cyclePos < 7) {
        nextSegmentBiome = 'sewer_entry';
      } else if (cyclePos >= 7 && cyclePos < 12) {
        nextSegmentBiome = 'sewer';
      } else if (cyclePos >= 12 && cyclePos < 14) {
        nextSegmentBiome = 'emergence';
      } else if (cyclePos >= 14 && cyclePos < 20) {
        nextSegmentBiome = 'sakura';
      } else if (cyclePos >= 20 && cyclePos < 27) {
        nextSegmentBiome = 'city';
      } else if (cyclePos >= 27) {
        nextSegmentBiome = 'sewer_entry';
      } else {
        nextSegmentBiome = 'forest';
      }

      const curSegBiome = this.canyon.getSegmentBiomeAt(this.birdZ);
      const targetSewer =
        curSegBiome === 'sewer'
          ? 1.0
          : curSegBiome === 'sewer_entry' || curSegBiome === 'emergence'
            ? 0.14
            : 0.0;
      const targetSakura = curSegBiome === 'sakura' ? 1.0 : 0.0;
      const targetCity = curSegBiome === 'city' ? 1.0 : 0.0;
      this.sewerBlend = lerp(this.sewerBlend, targetSewer, clamp(dt * 1.25, 0, 1));
      this.biomeBlend = lerp(this.biomeBlend, targetSakura, clamp(dt * 0.9, 0, 1));
      this.cityBlend = lerp(this.cityBlend, targetCity, clamp(dt * 0.9, 0, 1));

      if (curSegBiome !== this.lastStageAnnounced && this.score > 0) {
        if (curSegBiome === 'forest') {
          this.lastStageAnnounced = curSegBiome;
          this.ui.showToast('ZÜMRÜT KANYON', 1450);
        } else if (curSegBiome === 'sakura') {
          this.lastStageAnnounced = curSegBiome;
          this.ui.showToast('KİRAZ ÇİÇEĞİ ORMANI', 1450);
        } else if (curSegBiome === 'city') {
          this.lastStageAnnounced = curSegBiome;
          this.ui.showToast('ŞEHİR İNŞAAT ALANI', 1450);
        } else if (curSegBiome === 'sewer') {
          this.lastStageAnnounced = curSegBiome;
          this.ui.showToast('YERALTI TÜNELİ', 1450);
        }
      }
    } else if (this.mode === 'title') {
      nextSegmentBiome = 'forest';
      this.sewerBlend = lerp(this.sewerBlend, 0, clamp(dt * 1.5, 0, 1));
      this.biomeBlend = lerp(this.biomeBlend, 0, clamp(dt * 1.5, 0, 1));
      this.cityBlend = lerp(this.cityBlend, 0, clamp(dt * 1.5, 0, 1));
    }

    // Dynamic rolling canyon mist/fog wave after score >= 8 (rolls in -> clears back out!)
    let fogThick = 0;
    if (this.mode === 'playing' && this.score >= 8) {
      this.fogWaveTime += dt;
      const rawWave = Math.sin(this.fogWaveTime * 0.24 - Math.PI * 0.35) * 0.5 + 0.5;
      fogThick = Math.pow(rawWave, 2.2) * 0.85;
    }
    const baseNear = lerp(52, 26, this.sewerBlend);
    const baseFar = lerp(225, 138, this.sewerBlend);
    const fogNear = lerp(baseNear, 17, fogThick);
    const fogFar = lerp(baseFar, 76, fogThick);

    // Blend sky/fog seamlessly across Emerald Canyon -> Sewer -> Open Sakura Forest -> Construction City!
    this.fogColorCurrent.copy(this.fogColorDay).lerp(this.fogColorSakura, this.biomeBlend * 0.72);
    this.fogColorCurrent.lerp(this.fogColorCity, this.cityBlend * 0.78);
    this.fogColorCurrent.lerp(this.fogColorGold, golden * 0.82 * (1 - this.sewerBlend));
    this.fogColorCurrent.lerp(this.fogColorNight, night * 0.92 * (1 - this.sewerBlend * 0.65));
    this.fogColorCurrent.lerp(this.fogColorDawn, dawn * 0.72 * (1 - this.sewerBlend));
    this.fogColorCurrent.lerp(this.fogColorMist, fogThick * 0.38 * (1 - night * 0.6) * (1 - this.sewerBlend * 0.5));
    this.fogColorCurrent.lerp(this.fogColorSewer, this.sewerBlend * 0.88);

    this.fog.color.copy(this.fogColorCurrent);
    this.fog.near = fogNear;
    this.fog.far = fogFar;
    this.renderer.setClearColor(this.fogColorCurrent, 1);
    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.copy(this.fogColorCurrent);
    }

    const cx = canyonCenterX(this.birdZ);
    const sunX = lerp(cx - 16, cx + 16, night);
    this.sunLight.position.set(sunX, lerp(30, 22, golden), this.birdZ - 14);
    this.sunLight.target.position.set(cx, 0, this.birdZ - 26);

    this.sunLight.color.copy(this.sunDay)
      .lerp(this.sunGold, golden)
      .lerp(this.sunNight, night)
      .lerp(this.sunDawn, dawn)
      .lerp(this.sunSewer, this.sewerBlend * 0.75);
    // Keep soft readable illumination inside both underground sewer & moonlit night!
    this.sunLight.intensity = lerp(lerp(1.98, 1.32, night) + golden * 0.22, 1.35, this.sewerBlend);

    this.hemiLight.color.copy(this.hemiSkyDay)
      .lerp(this.hemiSkyNight, night)
      .lerp(this.hemiSkySewer, this.sewerBlend);
    this.hemiLight.intensity = lerp(lerp(1.28, 0.88, night), 1.08, this.sewerBlend);
    this.bounceLight.intensity = lerp(lerp(0.92, 0.68, night), 0.75, this.sewerBlend);

    this.moodObj.golden = golden;
    this.moodObj.night = night;
    this.moodObj.dawn = dawn;
    this.moodObj.biomeBlend = this.biomeBlend;
    this.moodObj.sewerBlend = this.sewerBlend;
    this.moodObj.cityBlend = this.cityBlend;
    this.moodObj.nextSegmentBiome = nextSegmentBiome;
    this.moodObj.fogNear = fogNear;
    this.moodObj.fogFar = fogFar;
    this.moodObj.fogColor.copy(this.fogColorCurrent);
  }

  private loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const rawDt = (now - this.lastRafTime) / 1000;
    this.lastRafTime = now;
    const dt = Math.min(rawDt, 0.05); // clamp large tab-switch spikes

    if (this.mode === 'paused' || this.pageHidden || this.contextLost) {
      if (!this.pageHidden && !this.contextLost) {
        this.renderer.render(this.scene, this.camera);
      }
      return;
    }

    if (this.hitstopTimer > 0) {
      this.hitstopTimer -= dt;
      this.shakeMag = Math.max(0, this.shakeMag - dt * 0.4);
      this.renderer.render(this.scene, this.camera);
      return;
    }

    this.elapsed += dt;
    this.nearMissCooldown = Math.max(0, this.nearMissCooldown - dt);

    const speedNorm = clamp(
      (this.currentSpeed - PROGRESSION.BASE_SPEED) /
        (PROGRESSION.MAX_SPEED - PROGRESSION.BASE_SPEED),
      0,
      1
    );

    if (this.mode === 'title') {
      // Seamless scenic autopilot loop — weaves gracefully RIGHT BETWEEN every cast-iron pipe gap!
      this.currentSpeed = PROGRESSION.BASE_SPEED * 0.68;
      this.birdZ -= dt * this.currentSpeed;
      const cx = canyonCenterX(this.birdZ);
      const slope = canyonSlopeX(this.birdZ);

      // Find the current/next pipe gate ahead (or currently crossing!)
      let targetGate = this.pipes.gates[0] ?? null;
      for (const g of this.pipes.gates) {
        if (g.z <= this.birdZ + 2.4) {
          targetGate = g;
          break;
        }
      }

      const targetGapY = targetGate ? targetGate.gapCenterY : 0.8;
      const distToGate = targetGate ? this.birdZ - targetGate.z : 14;
      // Gentle playful bob when far from gate; laser-accurate center alignment when slicing through!
      const bobScale = clamp((Math.abs(distToGate) - 3.5) / 10, 0, 1);
      const desiredY = targetGapY + Math.sin(this.elapsed * 2.4) * 0.45 * bobScale;
      const neededVelY = clamp((desiredY - this.birdY) * 4.4, -6.2, 6.6);
      this.birdVelY = lerp(this.birdVelY, neededVelY, clamp(dt * 8.5, 0, 1));
      this.birdY += this.birdVelY * dt;

      // Trigger expressive wingbeats whenever climbing gently in the loop showcase!
      this.titleFlapCooldown = Math.max(0, this.titleFlapCooldown - dt);
      if (this.birdVelY > 1.35 && this.titleFlapCooldown <= 0) {
        this.bird.triggerFlap();
        this.titleFlapCooldown = 0.56;
      }

      this.bird.root.position.set(cx, this.birdY, this.birdZ);
      const lookOffset = targetGate ? targetGate.gapCenterY - this.birdY : 0;
      this.bird.update(dt, this.birdVelY, slope, lookOffset, false, 0.22);

      // Clean framing behind the bird so pipes frame around it instead of blocking it!
      const orbitSway = Math.sin(this.elapsed * 0.42) * 0.52;
      this.tmpTargetCam.set(
        cx + orbitSway,
        this.birdY + 1.05 + Math.cos(this.elapsed * 0.5) * 0.16,
        this.birdZ + 5.45
      );
      this.camPos.lerp(this.tmpTargetCam, clamp(dt * 5.2, 0, 1));
      const lookZ = this.birdZ - 26;
      this.tmpTargetLook.set(canyonCenterX(lookZ), this.birdY + 0.05, lookZ);
      this.camLook.lerp(this.tmpTargetLook, clamp(dt * 5.8, 0, 1));
      if (Math.abs(this.camera.fov - 63) > 0.05) {
        this.camera.fov = lerp(this.camera.fov, 63, dt * 3);
        this.camera.updateProjectionMatrix();
      }
    } else if (this.mode === 'playing') {
      // Smoothly ramp flow speed as score increases
      const targetSpeed = getFlowSpeed(this.score);
      this.currentSpeed = lerp(this.currentSpeed, targetSpeed, clamp(dt * 2.8, 0, 1));
      const speedMult = this.currentSpeed / PROGRESSION.BASE_SPEED;
      if (speedMult > this.maxSpeedMult) this.maxSpeedMult = speedMult;

      // Advance forward along canyon centerline (-Z)
      this.birdZ -= dt * this.currentSpeed;
      const cx = canyonCenterX(this.birdZ);
      const slope = canyonSlopeX(this.birdZ);

      // Vertical Flappy Bird physics
      this.birdVelY = Math.max(PHYSICS.MAX_FALL_SPEED, this.birdVelY + PHYSICS.GRAVITY * dt);
      this.birdY += this.birdVelY * dt;

      // Ceiling gentle clamp (hitting upper rock canopy roof acts safely without unfair invisible ceiling death)
      if (this.birdY > WORLD.BIRD_MAX_Y) {
        this.birdY = WORLD.BIRD_MAX_Y;
        if (this.birdVelY > 0) this.birdVelY = -1.2;
      }

      this.bird.root.position.set(cx, this.birdY, this.birdZ);

      // River surface collision check
      if (this.birdY - WORLD.BIRD_HIT_RADIUS <= WORLD.WATER_Y + 0.25) {
        this.birdY = WORLD.WATER_Y + WORLD.BIRD_HIT_RADIUS + 0.25;
        this.bird.root.position.y = this.birdY;
        this.triggerGameOver(true);
      } else {
        // Pipe collision & near-miss checks
        const res = this.pipes.checkCollision(cx, this.birdY, this.birdZ);
        if (res.hit) {
          this.triggerGameOver(false);
        } else if (res.nearMiss && this.nearMissCooldown <= 0) {
          this.nearMissCooldown = 0.7;
          this.shakeMag = Math.max(this.shakeMag, 0.16);
          this.sound.playNearMiss();
          this.ui.showToast('DAR GEÇİŞ!', 820);
        }

        // Check passed gates for score increments & progression!
        for (const g of this.pipes.gates) {
          if (!g.passed && this.birdZ < g.z - 0.55) {
            g.passed = true;
            this.score++;
            if (g.gapHeight < this.tightestGap) {
              this.tightestGap = g.gapHeight;
            }
            this.sound.playScore(this.score);
            this.ui.popScore();
            this.tmpSplashPos.set(g.centerX, this.birdY, g.z);
            this.spawnAirPuff(this.tmpSplashPos, 7, 0xfff08a, 0.72);

            // Milestone callouts highlighting escalating speed & shrinking iron pipe gaps!
            if (this.score > 0 && this.score % 10 === 0) {
              this.ui.showToast(`HIZ ${speedMult.toFixed(2)}× • ARALIK ${getPipeGap(this.score).toFixed(1)}m`, 1450);
              this.ui.flash('rgba(160, 255, 210, 0.5)', 0.12);
            } else if (this.score === this.bestScore + 1 && this.bestScore > 0) {
              this.ui.showToast('YENİ REKOR!', 1200);
            }
            this.syncUI();
          }
        }
      }

      // Anticipate next gate center for bird head-look
      const nextGate = this.pipes.getNextGate(this.birdZ);
      const gapOffset = nextGate ? nextGate.gapCenterY - this.birdY : 0;
      this.bird.update(dt, this.birdVelY, slope, gapOffset, true, speedNorm);

      // Rear chase camera — matches iconic over-the-shoulder angle with crisp depth reading!
      const behindZ = this.birdZ + lerp(5.35, 6.05, speedNorm);
      const targetCamX = canyonCenterX(behindZ) + slope * 0.45;
      const targetCamY = this.birdY + 1.18 + clamp(-this.birdVelY * 0.03, -0.32, 0.36);
      this.camPos.x = lerp(this.camPos.x, targetCamX, clamp(dt * 8.5, 0, 1));
      this.camPos.y = lerp(this.camPos.y, targetCamY, clamp(dt * 6.5, 0, 1));
      this.camPos.z = behindZ;

      const lookZ = this.birdZ - 26;
      this.camLook.x = lerp(this.camLook.x, canyonCenterX(lookZ), clamp(dt * 7.5, 0, 1));
      this.camLook.y = lerp(this.camLook.y, this.birdY + 0.08, clamp(dt * 6.0, 0, 1));
      this.camLook.z = lookZ;

      // Dynamic FOV widens smoothly as canyon flow speed rockets up!
      const targetFov = lerp(62, 76, speedNorm);
      if (Math.abs(this.camera.fov - targetFov) > 0.02) {
        this.camera.fov = lerp(this.camera.fov, targetFov, clamp(dt * 3.5, 0, 1));
        this.camera.updateProjectionMatrix();
      }
    } else {
      // Game over tumbling fall down into river
      this.birdVelY = Math.max(-22, this.birdVelY + PHYSICS.GRAVITY * dt);
      if (this.birdY > WORLD.WATER_Y + 0.45) {
        this.birdY += this.birdVelY * dt;
        if (this.birdY <= WORLD.WATER_Y + 0.45) {
          this.birdY = WORLD.WATER_Y + 0.45;
          this.sound.playSplash();
          this.tmpSplashPos.set(this.bird.root.position.x, WORLD.WATER_Y + 0.5, this.birdZ);
          this.spawnAirPuff(this.tmpSplashPos, 12, 0xdaf9ff, 1.9);
        }
      }
      this.bird.root.position.y = this.birdY;
      this.bird.update(dt, this.birdVelY, 0, 0, false, 0);
      this.camPos.z += dt * 1.4;
      this.camLook.lerp(this.bird.root.position, clamp(dt * 4, 0, 1));
    }

    // Apply micro camera shake on impacts & tight passes
    let sx = 0, sy = 0;
    if (this.shakeMag > 0.005) {
      sx = (Math.random() - 0.5) * this.shakeMag * 1.4;
      sy = (Math.random() - 0.5) * this.shakeMag * 1.4;
      this.shakeMag = Math.max(0, this.shakeMag - dt * 2.4);
    }
    this.camera.position.set(this.camPos.x + sx, this.camPos.y + sy, this.camPos.z);
    this.camera.lookAt(this.camLook);

    // Update dynamic Day/Golden/Night/Dawn + Biome + Rolling Fog world systems!
    this.updateAtmosphere(dt);
    const speedMult = this.currentSpeed / PROGRESSION.BASE_SPEED;
    this.canyon.update(dt, this.birdZ, this.moodObj, this.pipes.gates, speedMult);
    const obstacleStyle =
      this.moodObj.nextSegmentBiome === 'city'
        ? 'crane'
        : this.moodObj.nextSegmentBiome === 'sakura'
          ? 'wood'
          : 'iron';
    this.pipes.update(dt, this.birdZ, this.score, obstacleStyle);

    // Adaptive resolution scaler keeps 60fps locked silently across mobile/Safari/older PCs!
    if (this.mode === 'playing' && rawDt > 0.002 && rawDt < 0.12) {
      this.perfSampleSum += rawDt;
      this.perfSampleCount++;
      if (this.perfSampleCount >= 36) {
        const avg = this.perfSampleSum / this.perfSampleCount;
        this.perfSampleSum = 0;
        this.perfSampleCount = 0;
        const minDpr = this.isMobileDevice ? 1.0 : 1.1;
        if (avg > 0.022 && this.currentDpr > minDpr) {
          this.currentDpr = Math.max(minDpr, Number((this.currentDpr - 0.15).toFixed(2)));
          this.renderer.setPixelRatio(this.currentDpr);
        } else if (avg < 0.0155 && this.currentDpr < this.maxDpr) {
          this.currentDpr = Math.min(this.maxDpr, Number((this.currentDpr + 0.1).toFixed(2)));
          this.renderer.setPixelRatio(this.currentDpr);
        }
      }
    }

    // Update sparks/splashes (pooled, zero per-frame dispose!)
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.life += dt;
      if (s.life >= s.maxLife) {
        this.fxGroup.remove(s.mesh);
        this.sparkPool.push(s.mesh);
        this.sparks.splice(i, 1);
        continue;
      }
      const t = s.life / s.maxLife;
      s.mesh.position.addScaledVector(s.vel, dt);
      s.vel.y -= dt * 3.5;
      const sc = s.baseScale * (1 + t * 1.15) * Math.max(0.05, 1 - t * 0.55);
      s.mesh.scale.set(sc, sc, 1);
    }

    // Update ultra-lightweight CSS speed vignette
    this.vignetteEl.style.opacity = String(this.mode === 'playing' ? 0.35 + speedNorm * 0.45 : 0.25);

    // Update ambient rushing river/wind audio
    const altNorm = clamp((this.birdY - WORLD.WATER_Y) / (WORLD.BIRD_MAX_Y - WORLD.WATER_Y), 0, 1);
    this.sound.updateAmbiance(dt, speedNorm, altNorm, this.mode === 'playing');

    try {
      this.renderer.render(this.scene, this.camera);
    } catch (err) {
      console.error('Render error:', err);
      this.showRuntimeError(`Render hatası: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('orientationchange', this.onResize);
    window.visualViewport?.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.vignetteEl.remove();
    this.errorBanner?.remove();
    this.clearSparks();
    this.sparkMatWhite.dispose();
    this.sparkMatGold.dispose();
    this.sparkMatSplash.dispose();
    this.tex.dispose();
    this.sound.dispose();
    this.renderer.dispose();
  }
}
