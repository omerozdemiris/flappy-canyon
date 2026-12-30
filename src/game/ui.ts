export type GameMode = 'title' | 'playing' | 'paused' | 'gameover';

export interface HudState {
  mode: GameMode;
  score: number;
  bestScore: number;
  speedMult: number;
  gapMeters: number;
  speedNorm: number;
  gapTightNorm: number;
  isMuted: boolean;
  isNewBest: boolean;
  maxSpeedMult: number;
  tightestGap: number;
}

export interface UIHandlers {
  onStart: () => void;
  onRestart: () => void;
  onMainMenu: () => void;
  onResume: () => void;
  onToggleMute: () => void;
  onTogglePause: () => void;
}

const SOUND_ON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
const SOUND_OFF_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`;
const PAUSE_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>`;
const PLAY_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 4 20 12 6 20 6 4"/></svg>`;

export class GameUI {
  private readonly root: HTMLDivElement;
  private readonly scoreEl: HTMLDivElement;
  private readonly bestBadgeEl: HTMLDivElement;
  private readonly bestBadgeValEl: HTMLSpanElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly pauseBtn: HTMLButtonElement;
  private readonly toastEl: HTMLDivElement;
  private readonly playHintEl: HTMLDivElement;
  private readonly titleOverlay: HTMLDivElement;
  private readonly pauseOverlay: HTMLDivElement;
  private readonly gameOverOverlay: HTMLDivElement;
  private readonly resultEyebrow: HTMLDivElement;
  private readonly resultScore: HTMLDivElement;
  private readonly statBest: HTMLDivElement;
  private readonly statSpeed: HTMLDivElement;
  private readonly statGap: HTMLDivElement;
  private readonly flashEl: HTMLDivElement;

  private toastTimer = 0;
  private popTimer = 0;

  constructor(container: HTMLElement, handlers: UIHandlers) {
    this.flashEl = document.createElement('div');
    this.flashEl.className = 'screen-flash';
    container.appendChild(this.flashEl);

    this.root = document.createElement('div');
    this.root.className = 'hud-root';
    this.root.innerHTML = `
      <div class="score-top" id="score-top">0</div>

      <div class="controls-right">
        <div class="best-badge" id="best-badge">★ <span id="best-badge-val">0</span></div>
        <button class="icon-btn" id="btn-pause" aria-label="Duraklat" style="display:none">${PAUSE_SVG}</button>
        <button class="icon-btn" id="btn-mute" aria-label="Ses">${SOUND_ON_SVG}</button>
      </div>

      <div class="toast" id="toast"></div>
      <div class="play-hint" id="play-hint"><span class="kbd">SPACE</span> veya tıkla → kanat çırp</div>

      <div class="overlay visible" id="overlay-title">
        <div class="title-lockup">
          <svg class="title-wordmark" viewBox="0 0 820 156" role="img" aria-label="Flappy Canyon" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <filter id="fluff-glow" x="-12%" y="-25%" width="124%" height="155%">
                <feDropShadow dx="0" dy="8" stdDeviation="7" flood-color="#051c12" flood-opacity="0.48" />
              </filter>
            </defs>
            <!-- Playful floating golden crest feathers above F (outer translate avoids CSS transform override!) -->
            <g transform="translate(96 26)">
              <g class="title-crest">
                <path d="M0 16 C-8 2 -2 -14 14 -20 C14 -6 12 8 0 16 Z" fill="#ffe156" stroke="#b57104" stroke-width="2" />
                <path d="M0 16 Q5 -2 12 -16" stroke="#fff4b3" stroke-width="1.6" fill="none" stroke-linecap="round" />
              </g>
            </g>
            <g transform="translate(116 24)">
              <g class="title-crest delay">
                <path d="M0 14 C-6 2 -2 -10 10 -15 C11 -4 9 7 0 14 Z" fill="#fff8d6" stroke="#c89312" stroke-width="1.8" />
              </g>
            </g>
            <!-- Lush tiny tropical leaves tucked beside Canyon -->
            <g transform="translate(744 38) rotate(24)">
              <path d="M0 24 C-14 8 -10 -16 14 -22 C16 -2 14 14 0 24 Z" fill="#52d45a" stroke="#1d6d22" stroke-width="2" />
              <path d="M0 22 Q4 0 12 -18" stroke="#c5ff9a" stroke-width="1.8" fill="none" stroke-linecap="round" />
            </g>
            <g transform="translate(758 60) rotate(58)">
              <path d="M0 18 C-10 6 -8 -12 10 -16 C12 -2 10 10 0 18 Z" fill="#2ea83f" stroke="#14501a" stroke-width="1.8" />
            </g>
            <!-- Razor-sharp plump exotic rounded lettering: paint-order="stroke fill" keeps letter counters crisp! -->
            <g filter="url(#fluff-glow)" text-anchor="middle" font-family="'Fredoka', 'SF Pro Rounded', 'Arial Rounded MT Bold', 'Nunito', ui-rounded, sans-serif" font-weight="900">
              <!-- Flappy: bright warm ivory with deep tropical emerald stroke behind fill -->
              <text x="234" y="114" font-size="90" letter-spacing="2" fill="#0f3d21" stroke="#0f3d21" stroke-width="13" stroke-linejoin="round" paint-order="stroke fill">Flappy</text>
              <text x="234" y="107" font-size="90" letter-spacing="2" fill="#fffdf6" stroke="#185a32" stroke-width="11" stroke-linejoin="round" paint-order="stroke fill">Flappy</text>
              <!-- Canyon: sunny canary gold with rich amber-chocolate stroke behind fill -->
              <text x="564" y="116" font-size="90" letter-spacing="2" fill="#5a2e00" stroke="#5a2e00" stroke-width="13" stroke-linejoin="round" paint-order="stroke fill">Canyon</text>
              <text x="564" y="109" font-size="90" letter-spacing="2" fill="#ffd838" stroke="#7c4200" stroke-width="11" stroke-linejoin="round" paint-order="stroke fill">Canyon</text>
              <!-- Subtle cute fluff puffs resting lightly above letters -->
              <circle cx="104" cy="48" r="5.5" fill="#fffdf6" stroke="#185a32" stroke-width="2.5" />
              <circle cx="114" cy="43" r="4.2" fill="#fffdf6" stroke="#185a32" stroke-width="2" />
              <circle cx="452" cy="50" r="5" fill="#ffe675" stroke="#7c4200" stroke-width="2.4" />
              <circle cx="462" cy="45" r="3.8" fill="#ffe675" stroke="#7c4200" stroke-width="2" />
            </g>
            <!-- Cute playful pink jungle blossom accent tucked at bottom-left -->
            <g transform="translate(76 112)">
              <circle cx="0" cy="-9" r="6" fill="#ff74a4" />
              <circle cx="8" cy="-2" r="6" fill="#ff74a4" />
              <circle cx="5" cy="8" r="6" fill="#ff74a4" />
              <circle cx="-5" cy="8" r="6" fill="#ff74a4" />
              <circle cx="-8" cy="-2" r="6" fill="#ff74a4" />
              <circle cx="0" cy="0" r="4.5" fill="#ffe259" />
            </g>
          </svg>
        </div>
        <div class="cta-group">
          <div class="btn-feather-wrap">
            <!-- Delicate white bird feathers hugging left side -->
            <svg class="btn-feather f-left-1" viewBox="0 0 64 36" aria-hidden="true">
              <path d="M62 20 C44 6 20 2 2 14 C14 28 38 30 62 20 Z" fill="#ffffff" stroke="#e4ecea" stroke-width="1.2" />
              <path d="M60 20 Q34 15 6 14" stroke="#d5e2df" stroke-width="1.4" fill="none" stroke-linecap="round" />
            </svg>
            <svg class="btn-feather f-left-2" viewBox="0 0 54 30" aria-hidden="true">
              <path d="M52 10 C34 2 14 4 2 18 C16 26 36 22 52 10 Z" fill="#f7fbfa" stroke="#dce6e4" stroke-width="1.2" />
              <path d="M50 11 Q28 11 6 17" stroke="#cfdcd9" stroke-width="1.2" fill="none" stroke-linecap="round" />
            </svg>
            <svg class="btn-feather f-left-3" viewBox="0 0 44 24" aria-hidden="true">
              <path d="M42 18 C28 2 12 0 2 10 C12 20 28 22 42 18 Z" fill="#ffffff" stroke="#e4ecea" stroke-width="1" />
            </svg>
            <!-- Delicate white bird feathers hugging right side -->
            <svg class="btn-feather f-right-1" viewBox="0 0 64 36" aria-hidden="true">
              <path d="M2 20 C20 6 44 2 62 14 C50 28 26 30 2 20 Z" fill="#ffffff" stroke="#e4ecea" stroke-width="1.2" />
              <path d="M4 20 Q30 15 58 14" stroke="#d5e2df" stroke-width="1.4" fill="none" stroke-linecap="round" />
            </svg>
            <svg class="btn-feather f-right-2" viewBox="0 0 54 30" aria-hidden="true">
              <path d="M2 10 C20 2 40 4 52 18 C38 26 18 22 2 10 Z" fill="#f7fbfa" stroke="#dce6e4" stroke-width="1.2" />
              <path d="M4 11 Q26 11 48 17" stroke="#cfdcd9" stroke-width="1.2" fill="none" stroke-linecap="round" />
            </svg>
            <svg class="btn-feather f-right-3" viewBox="0 0 44 24" aria-hidden="true">
              <path d="M2 18 C16 2 32 0 42 10 C32 20 16 22 2 18 Z" fill="#ffffff" stroke="#e4ecea" stroke-width="1" />
            </svg>
            <button class="btn-primary" id="btn-start">BAŞLA</button>
          </div>
          <div class="key-hint"><span class="kbd">SPACE</span> / <span class="kbd">↑</span> / Dokun — Kanat Çırp</div>
        </div>
      </div>

      <div class="overlay pause-overlay" id="overlay-pause">
        <div class="pause-title">DURAKLATILDI</div>
        <button class="btn-primary" id="btn-resume">DEVAM ET</button>
      </div>

      <div class="overlay gameover-overlay" id="overlay-gameover">
        <div class="result-minimal">
          <div class="result-eyebrow" id="result-eyebrow">SONUÇ</div>
          <div class="result-score" id="result-score">0</div>
          <div class="result-divider"></div>
          <div class="result-metrics">
            <div class="metric-item">
              <div class="metric-label">REKOR</div>
              <div class="metric-value gold" id="stat-best">0</div>
            </div>
            <div class="metric-sep"></div>
            <div class="metric-item">
              <div class="metric-label">HIZ</div>
              <div class="metric-value" id="stat-speed">1.00×</div>
            </div>
            <div class="metric-sep"></div>
            <div class="metric-item">
              <div class="metric-label">EN DAR</div>
              <div class="metric-value" id="stat-gap">6.4m</div>
            </div>
          </div>
          <div class="gameover-actions">
            <button class="btn-replay" id="btn-restart">TEKRAR OYNA</button>
            <button class="btn-menu-ghost" id="btn-menu">ANA MENÜ</button>
          </div>
          <div class="replay-hint">SPACE</div>
        </div>
      </div>
    `;
    container.appendChild(this.root);

    this.scoreEl = this.root.querySelector('#score-top')!;
    this.bestBadgeEl = this.root.querySelector('#best-badge')!;
    this.bestBadgeValEl = this.root.querySelector('#best-badge-val')!;
    this.muteBtn = this.root.querySelector('#btn-mute')!;
    this.pauseBtn = this.root.querySelector('#btn-pause')!;
    this.toastEl = this.root.querySelector('#toast')!;
    this.playHintEl = this.root.querySelector('#play-hint')!;
    this.titleOverlay = this.root.querySelector('#overlay-title')!;
    this.pauseOverlay = this.root.querySelector('#overlay-pause')!;
    this.gameOverOverlay = this.root.querySelector('#overlay-gameover')!;
    this.resultEyebrow = this.root.querySelector('#result-eyebrow')!;
    this.resultScore = this.root.querySelector('#result-score')!;
    this.statBest = this.root.querySelector('#stat-best')!;
    this.statSpeed = this.root.querySelector('#stat-speed')!;
    this.statGap = this.root.querySelector('#stat-gap')!;

    this.root.querySelector('#btn-start')!.addEventListener('click', (e) => {
      e.stopPropagation();
      handlers.onStart();
    });
    this.root.querySelector('#btn-restart')!.addEventListener('click', (e) => {
      e.stopPropagation();
      handlers.onRestart();
    });
    this.root.querySelector('#btn-menu')!.addEventListener('click', (e) => {
      e.stopPropagation();
      handlers.onMainMenu();
    });
    this.root.querySelector('#btn-resume')!.addEventListener('click', (e) => {
      e.stopPropagation();
      handlers.onResume();
    });
    this.muteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      handlers.onToggleMute();
    });
    this.pauseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      handlers.onTogglePause();
    });
  }

  public sync(state: HudState): void {
    this.scoreEl.textContent = String(state.score);
    this.scoreEl.classList.toggle('visible', state.mode === 'playing' || state.mode === 'paused');

    this.bestBadgeEl.classList.toggle('visible', state.bestScore > 0);
    this.bestBadgeValEl.textContent = String(state.bestScore);

    this.muteBtn.innerHTML = state.isMuted ? SOUND_OFF_SVG : SOUND_ON_SVG;
    const showPause = state.mode === 'playing' || state.mode === 'paused';
    this.pauseBtn.style.display = showPause ? 'grid' : 'none';
    this.pauseBtn.innerHTML = state.mode === 'paused' ? PLAY_SVG : PAUSE_SVG;

    this.titleOverlay.classList.toggle('visible', state.mode === 'title');
    this.pauseOverlay.classList.toggle('visible', state.mode === 'paused');
    this.gameOverOverlay.classList.toggle('visible', state.mode === 'gameover');
    this.playHintEl.classList.toggle('visible', state.mode === 'playing' && state.score < 2);

    if (state.mode === 'gameover') {
      this.resultEyebrow.textContent = state.isNewBest ? '★ YENİ REKOR' : 'SONUÇ';
      this.resultEyebrow.classList.toggle('record', state.isNewBest);
      this.resultScore.textContent = String(state.score);
      this.statBest.textContent = String(state.bestScore);
      this.statSpeed.textContent = `${state.maxSpeedMult.toFixed(2)}×`;
      this.statGap.textContent = `${state.tightestGap.toFixed(1)}m`;
    }
  }

  public popScore(): void {
    this.scoreEl.classList.remove('pop');
    // Trigger reflow for crisp repeated bounce
    void this.scoreEl.offsetWidth;
    this.scoreEl.classList.add('pop');
    clearTimeout(this.popTimer);
    this.popTimer = window.setTimeout(() => {
      this.scoreEl.classList.remove('pop');
    }, 150);
  }

  public showToast(text: string, durationMs = 1150): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('show');
    }, durationMs);
  }

  public flash(colorCss: string, peakOpacity = 0.25): void {
    this.flashEl.style.transition = 'none';
    this.flashEl.style.background = colorCss;
    this.flashEl.style.opacity = String(peakOpacity);
    void this.flashEl.offsetWidth;
    this.flashEl.style.transition = 'opacity 0.34s ease-out';
    this.flashEl.style.opacity = '0';
  }
}
