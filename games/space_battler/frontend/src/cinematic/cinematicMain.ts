import { drawAlienMonolithGiant } from "../canvas/alienGiantHull";
import { VisualEffectsManager } from "../canvas/effects";
import { renderPostHullEffects, renderPreHullEffects } from "../canvas/effectsRenderer";
import { drawHumanOberegGiant } from "../canvas/humanGiantHull";
import { renderTurret } from "../canvas/turretRenderer";
import { assembleReworkPreset } from "../engine/reworkPresets";
import { ClientCombatSimulation } from "../engine/simulation";
import {
  type CinematicTimeline,
  evaluateBeatSync,
  GIANT_VS_GIANT_PUSH_UP_DEMO,
} from "./beatSyncPlugin";
import { evaluateDirector, GIANT_VS_GIANT_PUSH_UP_DIRECTOR } from "./directorMode";

const FIXED_STEP = 1 / 60;
const SIM_PREROLL_SECONDS = 61; // Verified via probe: firstProj=62.87s, active broadside 63s-90s

const STARS = Array.from({ length: 140 }, (_, i) => {
  const s1 = Math.sin(i * 12.9898) * 43758.5453;
  const s2 = Math.sin(i * 78.233) * 43758.5453;
  const s3 = Math.sin(i * 39.425) * 43758.5453;
  return {
    x: (s1 - Math.floor(s1)) * 2 - 1,
    y: (s2 - Math.floor(s2)) * 2 - 1,
    depth: 0.25 + (s3 - Math.floor(s3)) * 0.75,
  };
});

const AUDIO_PRESETS = [
  {
    label: "push_up_demo_10_44.wav (34s drop demo)",
    src: "../../../../scratch/cinematic_audio/push_up_demo_10_44.wav",
  },
  {
    label: "push_up_techno.wav (full 2:07)",
    src: "../../../../scratch/cinematic_audio/push_up_techno.wav",
  },
  {
    label: "the_chant_rekkt.wav (full 3:42)",
    src: "../../../../scratch/cinematic_audio/the_chant_rekkt.wav",
  },
  { label: "No audio (visual clock)", src: "" },
];

const CUE_COLORS = ["#38bdf8", "#f59e0b", "#fb7185", "#f43f5e", "#a78bfa"];

function createDemoSim(seed: number): ClientCombatSimulation {
  const sim = new ClientCombatSimulation("empty_void", { intelEnabled: false });
  for (const ship of assembleReworkPreset("giant_vs_giant", seed)) {
    sim.addShip(ship);
  }
  const prerollTicks = Math.round(SIM_PREROLL_SECONDS * 60);
  for (let t = 0; t < prerollTicks; t++) {
    sim.update(FIXED_STEP);
  }
  return sim;
}

function mountUI() {
  document.body.innerHTML = `
    <style>
      * { box-sizing: border-box; }
      html, body {
        margin: 0; height: 100%; background: #05080f; color: #e2e8f0;
        font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
        display: flex; flex-direction: column; overflow: hidden;
      }
      header {
        height: 56px; padding: 0 24px; display: flex; align-items: center;
        justify-content: space-between; gap: 16px; flex-shrink: 0;
        background: rgba(24, 24, 27, 0.4); border-bottom: 1px solid rgba(39, 39, 42, 0.8);
        backdrop-filter: blur(12px);
      }
      .hdr-left { display: flex; align-items: center; gap: 24px; min-width: 0; }
      .hub-link {
        padding: 6px 10px; border-radius: 8px; background: #18181b;
        border: 1px solid #27272a; color: #a1a1aa; text-decoration: none;
        font-size: 12px; font-weight: 500; display: inline-flex; align-items: center; gap: 6px;
        white-space: nowrap;
      }
      .hub-link:hover { color: #e4e4e7; border-color: #3f3f46; }
      .brand { display: flex; align-items: center; gap: 12px; white-space: nowrap; }
      .brand-icon {
        width: 36px; height: 36px; border-radius: 8px; display: flex; align-items: center;
        justify-content: center; background: rgba(6, 182, 212, 0.1);
        border: 1px solid rgba(6, 182, 212, 0.2); color: #22d3ee; font-size: 16px;
      }
      .brand-title {
        font-size: 14px; font-weight: 600; letter-spacing: 0.025em; color: #f4f4f5;
        display: flex; align-items: center; gap: 8px; line-height: 20px; margin: 0;
      }
      .brand-badge {
        font-size: 10px; line-height: 14px; padding: 2px 6px; border-radius: 4px;
        background: #083344; color: #22d3ee; border: 1px solid #155e75;
      }
      .brand-sub { font-size: 12px; line-height: 16px; color: #a1a1aa; margin: 0; }
      .nav-tabs {
        display: flex; align-items: center; background: #18181b;
        border: 1px solid #27272a; border-radius: 8px; padding: 4px;
      }
      .nav-tab {
        padding: 4px 12px; font-size: 12px; line-height: 16px; font-weight: 500;
        border-radius: 4px; color: #a1a1aa; text-decoration: none;
        display: inline-flex; align-items: center; gap: 6px; white-space: nowrap;
        transition: color 0.15s, background 0.15s;
      }
      .nav-tab:hover { color: #e4e4e7; }
      .nav-tab.active { background: #06b6d4; color: #09090b; font-weight: 600; }
      .hdr-right { display: flex; align-items: center; gap: 8px; flex-wrap: nowrap; }
      button, select, label.btn {
        background: #162033; color: #e2e8f0; border: 1px solid #1e293b;
        border-radius: 6px; padding: 6px 10px; font-size: 12px; cursor: pointer;
      }
      button:hover, label.btn:hover { background: #1e2c46; }
      button.primary { background: #0284c7; border-color: #0ea5e9; color: #fff; font-weight: 600; }
      input[type="file"] { display: none; }
      .toggle { display: flex; align-items: center; gap: 5px; font-size: 12px; color: #cbd5e1; cursor: pointer; }
      .meta { margin-left: auto; font-size: 12px; color: #94a3b8; display: flex; gap: 12px; font-variant-numeric: tabular-nums; }
      .stage { position: relative; flex: 1; min-height: 0; }
      canvas { display: block; width: 100%; height: 100%; }
      .hud {
        position: absolute; top: 12px; left: 12px; background: rgba(12,18,32,0.82);
        border: 1px solid rgba(56,189,248,0.25); border-radius: 8px; padding: 8px 12px;
        font-size: 12px; line-height: 1.45; pointer-events: none; backdrop-filter: blur(4px);
      }
      .hud .cue { color: #f59e0b; font-weight: 600; }
      .hud .sub { color: #94a3b8; font-size: 11px; }
      footer { background: #0c1220; border-top: 1px solid #1e293b; padding: 10px 14px; display: flex; flex-direction: column; gap: 6px; }
      .scrubber-wrap { display: flex; align-items: center; gap: 10px; }
      #scrubber { flex: 1; accent-color: #38bdf8; }
      .cues-bar { display: flex; height: 18px; border-radius: 4px; overflow: hidden; border: 1px solid #1e293b; }
      .cue-seg {
        display: flex; align-items: center; justify-content: center; font-size: 10px;
        color: #0b1120; font-weight: 600; white-space: nowrap; overflow: hidden;
        text-overflow: ellipsis; cursor: pointer; padding: 0 4px;
      }
    </style>
    <header>
      <div class="hdr-left">
        <a class="hub-link" href="../../../index.html" title="Return to GyroMouse Hub">← Hub</a>
        <div class="brand">
          <div class="brand-icon" aria-hidden="true">⚔</div>
          <div>
            <h1 class="brand-title">SPACE BATTLER <span class="brand-badge">2.5D SIM</span></h1>
            <p class="brand-sub">Tactical Fleet Auto-Battler</p>
          </div>
        </div>
        <nav class="nav-tabs" aria-label="Space Battler views">
          <a class="nav-tab" href="./index.html">🔧 Fleet Builder</a>
          <a class="nav-tab" href="./index.html">🧭 Tactical Grid</a>
          <span class="nav-tab active" aria-current="page">🎞 Cinematic</span>
        </nav>
      </div>
      <div class="hdr-right">
        <button id="playBtn" class="primary">Play</button>
        <button id="resetBtn">Reset</button>
        <select id="audioSelect"></select>
        <label class="btn">Custom WAV <input id="audioInput" type="file" accept="audio/*" /></label>
        <label class="toggle"><input id="directorToggle" type="checkbox" checked /> Director Mode</label>
        <div class="meta">
          <span id="clockTxt">10.00s / 44.00s</span>
          <span id="simTxt">tick 0 · 0 proj</span>
        </div>
      </div>
    </header>
    <div class="stage">
      <canvas id="view"></canvas>
      <div class="hud">
        <div>Cue: <span class="cue" id="cueName">approach_wide</span></div>
        <div class="sub" id="cueStats"></div>
        <div class="sub" id="dirStats"></div>
      </div>
    </div>
    <footer>
      <div class="scrubber-wrap">
        <span style="font-size:11px;color:#94a3b8;width:36px;">10s</span>
        <input id="scrubber" type="range" min="0" max="34" step="0.02" value="0" />
        <span style="font-size:11px;color:#94a3b8;width:36px;text-align:right;">44s</span>
      </div>
      <div class="cues-bar" id="cuesBar"></div>
    </footer>
    <audio id="audioEl"></audio>
  `;
}

function drawShield(ctx: CanvasRenderingContext2D, radius: number, ratio: number, isAlien: boolean, glow: number) {
  if (ratio <= 0.01) return;
  const alpha = (0.12 + glow * 0.22) * Math.min(1, ratio + 0.25);
  const grad = ctx.createRadialGradient(0, 0, radius * 0.55, 0, 0, radius);
  grad.addColorStop(0, "rgba(0,0,0,0)");
  grad.addColorStop(1, isAlien ? `rgba(251,113,133,${alpha})` : `rgba(56,189,248,${alpha})`);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = isAlien
    ? `rgba(251,113,133,${(0.28 + glow * 0.35) * ratio})`
    : `rgba(56,189,248,${(0.28 + glow * 0.35) * ratio})`;
  ctx.lineWidth = 3;
  ctx.stroke();
}

function applyDirectorToSim(
  sim: ClientCombatSimulation,
  reset0: boolean,
  reset1: boolean,
  hold0: boolean,
  hold1: boolean,
) {
  if (!reset0 && !reset1 && !hold0 && !hold1) return;
  for (const ship of sim.ships) {
    if (!ship.isAlive) continue;
    const isTeam0 = ship.team === 0;
    const shouldReset = isTeam0 ? reset0 : reset1;
    const shouldHold = isTeam0 ? hold0 : hold1;
    if (!shouldReset && !shouldHold) continue;
    for (const turret of ship.turrets) {
      if (shouldReset) turret.cooldownTimer = 0;
      else if (shouldHold && turret.cooldownTimer < 0.15) turret.cooldownTimer = 0.15;
    }
  }
}

function startPlayer(timeline: CinematicTimeline) {
  mountUI();

  const canvas = document.getElementById("view") as HTMLCanvasElement;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const playBtn = document.getElementById("playBtn") as HTMLButtonElement;
  const resetBtn = document.getElementById("resetBtn") as HTMLButtonElement;
  const audioSelect = document.getElementById("audioSelect") as HTMLSelectElement;
  const audioInput = document.getElementById("audioInput") as HTMLInputElement;
  const directorToggle = document.getElementById("directorToggle") as HTMLInputElement;
  const audioEl = document.getElementById("audioEl") as HTMLAudioElement;
  const scrubber = document.getElementById("scrubber") as HTMLInputElement;
  const clockTxt = document.getElementById("clockTxt") as HTMLSpanElement;
  const simTxt = document.getElementById("simTxt") as HTMLSpanElement;
  const cueName = document.getElementById("cueName") as HTMLSpanElement;
  const cueStats = document.getElementById("cueStats") as HTMLDivElement;
  const dirStats = document.getElementById("dirStats") as HTMLDivElement;
  const cuesBar = document.getElementById("cuesBar") as HTMLDivElement;

  const duration = timeline.windowEndSec - timeline.windowStartSec;
  scrubber.max = String(duration);

  for (const preset of AUDIO_PRESETS) {
    const opt = document.createElement("option");
    opt.value = preset.src;
    opt.textContent = preset.label;
    audioSelect.appendChild(opt);
  }

  let sim = createDemoSim(timeline.seed);
  let hasAudio = false;
  let playing = false;
  let localTime = 0;
  let lastTs = 0;
  let accumulator = 0;
  const cam = { x: 0, y: 0, zoom: 0.22 };

  const applyAudio = (src: string) => {
    if (!src) {
      audioEl.pause();
      audioEl.removeAttribute("src");
      hasAudio = false;
      return;
    }
    audioEl.src = src;
    audioEl.currentTime = localTime;
    hasAudio = true;
  };

  audioSelect.onchange = () => {
    applyAudio(audioSelect.value);
    if (playing && hasAudio) audioEl.play().catch(() => {});
  };
  applyAudio(AUDIO_PRESETS[0].src);

  let effects = new VisualEffectsManager();
  const resetSimTo = (sec: number) => {
    sim = createDemoSim(timeline.seed);
    effects = new VisualEffectsManager();
    accumulator = 0;
    const targetTicks = Math.max(0, Math.round(sec * 60));
    const windowStartTick = Math.round(timeline.windowStartSec * 60);
    for (let t = 0; t < targetTicks; t++) {
      const dir = evaluateDirector(
        GIANT_VS_GIANT_PUSH_UP_DIRECTOR,
        windowStartTick + t,
        directorToggle.checked,
      );
      applyDirectorToSim(
        sim,
        dir.resetCooldownTeam0,
        dir.resetCooldownTeam1,
        dir.holdHeavySalvoTeam0,
        dir.holdHeavySalvoTeam1,
      );
      sim.update(FIXED_STEP);
    }
    effects.syncBeams(sim.activeBeams);
  };

  const seek = (sec: number) => {
    localTime = Math.max(0, Math.min(duration, sec));
    scrubber.value = localTime.toFixed(2);
    if (hasAudio) audioEl.currentTime = localTime;
    resetSimTo(localTime);
  };

  timeline.cues.forEach((cue, i) => {
    const seg = document.createElement("div");
    seg.className = "cue-seg";
    seg.style.flex = String(cue.endSec - cue.startSec);
    seg.style.background = CUE_COLORS[i % CUE_COLORS.length];
    seg.textContent = cue.id.replace(/_/g, " ");
    seg.onclick = () => seek(cue.startSec - timeline.windowStartSec);
    cuesBar.appendChild(seg);
  });

  playBtn.onclick = () => {
    playing = !playing;
    playBtn.textContent = playing ? "Pause" : "Play";
    if (hasAudio) {
      if (playing) audioEl.play().catch(() => {});
      else audioEl.pause();
    }
    lastTs = performance.now();
  };
  resetBtn.onclick = () => {
    playing = false;
    playBtn.textContent = "Play";
    if (hasAudio) audioEl.pause();
    seek(0);
  };
  scrubber.oninput = () => seek(Number.parseFloat(scrubber.value));
  audioInput.onchange = () => {
    const file = audioInput.files?.[0];
    if (!file) return;
    applyAudio(URL.createObjectURL(file));
  };
  audioEl.onended = () => {
    playing = false;
    playBtn.textContent = "Play";
    seek(0);
  };

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const r = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.floor(r.width * dpr));
    canvas.height = Math.max(1, Math.floor(r.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  window.addEventListener("resize", resize);
  resize();

  const render = (ts: number) => {
    const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0;
    lastTs = ts;

    const trackSec = timeline.windowStartSec + localTime;
    const trackTick = Math.round(trackSec * 60);
    const dir = evaluateDirector(
      GIANT_VS_GIANT_PUSH_UP_DIRECTOR,
      trackTick,
      directorToggle.checked,
    );
    const fx = evaluateBeatSync(timeline, trackSec, true);

    if (playing) {
      if (hasAudio && !audioEl.paused) {
        localTime = Math.min(duration, audioEl.currentTime);
      } else {
        localTime += dt;
        if (localTime >= duration) {
          localTime = duration;
          playing = false;
          playBtn.textContent = "Play";
        }
      }
      scrubber.value = localTime.toFixed(2);

      accumulator += dt * dir.timeScale;
      let steps = 0;
      while (accumulator >= FIXED_STEP && steps < 4) {
        const stepDir = evaluateDirector(
          GIANT_VS_GIANT_PUSH_UP_DIRECTOR,
          trackTick,
          directorToggle.checked,
        );
        applyDirectorToSim(
          sim,
          stepDir.resetCooldownTeam0,
          stepDir.resetCooldownTeam1,
          stepDir.holdHeavySalvoTeam0,
          stepDir.holdHeavySalvoTeam1,
        );
        sim.update(FIXED_STEP);
        accumulator -= FIXED_STEP;
        steps++;
      }
    }

    const t0 = sim.ships.find((s) => s.team === 0);
    const t1 = sim.ships.find((s) => s.team === 1);

    let tx = 0;
    let ty = 0;
    if (fx.camera.mode === "focus_ship") {
      const target = fx.camera.target === "team1_flagship" ? t1 : t0;
      if (target) {
        tx = target.pos[0] + fx.camera.offsetX;
        ty = target.pos[1] + fx.camera.offsetY;
      }
    } else if (t0 && t1) {
      tx = (t0.pos[0] + t1.pos[0]) * 0.5;
      ty = (t0.pos[1] + t1.pos[1]) * 0.5;
    }

    const damp = 1 - Math.exp(-dt * 2.2);
    cam.x += (tx - cam.x) * damp;
    cam.y += (ty - cam.y) * damp;
    cam.zoom += (fx.camera.zoom - cam.zoom) * damp;

    const r = canvas.getBoundingClientRect();
    ctx.fillStyle = "#05080f";
    ctx.fillRect(0, 0, r.width, r.height);

    // Parallax starfield / speed illusion tied to camera motion and track time
    const starDriftX = cam.x * 0.12 + localTime * 18;
    const starDriftY = cam.y * 0.12;
    for (const star of STARS) {
      const sx =
        ((((star.x * 0.5 + 0.5) * r.width - starDriftX * star.depth) % r.width) + r.width) %
        r.width;
      const sy =
        ((((star.y * 0.5 + 0.5) * r.height - starDriftY * star.depth) % r.height) + r.height) %
        r.height;
      const alpha = 0.18 + star.depth * 0.45 + fx.beatFlash * 0.18;
      ctx.fillStyle = `rgba(186,230,253,${alpha})`;
      ctx.fillRect(sx, sy, 1 + star.depth * 1.4, 1 + star.depth * 1.4);
    }

    if (fx.dropFlash > 0) {
      ctx.fillStyle = `rgba(251,113,133,${fx.dropFlash})`;
      ctx.fillRect(0, 0, r.width, r.height);
    }

    ctx.save();
    ctx.translate(r.width / 2 + fx.shakeX, r.height / 2 + fx.shakeY);
    ctx.scale(cam.zoom, cam.zoom);
    ctx.translate(-cam.x, -cam.y);

    // Tactical grid
    ctx.strokeStyle = "rgba(30,41,59,0.45)";
    ctx.lineWidth = 4;
    for (let gx = -5000; gx <= 5000; gx += 500) {
      ctx.beginPath();
      ctx.moveTo(gx, -3500);
      ctx.lineTo(gx, 3500);
      ctx.stroke();
    }
    for (let gy = -3500; gy <= 3500; gy += 500) {
      ctx.beginPath();
      ctx.moveTo(-5000, gy);
      ctx.lineTo(5000, gy);
      ctx.stroke();
    }

    // Real pre-hull effects: projectiles, beams, flak bursts, explosions, trails
    const halfW = r.width / (2 * Math.max(0.05, cam.zoom));
    const halfH = r.height / (2 * Math.max(0.05, cam.zoom));
    const viewport = {
      minX: cam.x - halfW - 200,
      maxX: cam.x + halfW + 200,
      minY: cam.y - halfH - 200,
      maxY: cam.y + halfH + 200,
    };
    effects.syncBeams(sim.activeBeams);
    if (playing) {
      effects.update(dt * dir.timeScale);
    }
    renderPreHullEffects(ctx, effects, viewport, sim.projectiles, sim.timeElapsed, sim.ships);

    // Real simulation ships + real turrets with recoil & muzzle flashes
    for (const ship of sim.ships) {
      if (!ship.isAlive) continue;
      const isAlien = ship.team === 1;
      const primaryColor = isAlien ? "#27272a" : "#4b5563";
      const shieldRatio = ship.shieldMax > 0 ? ship.shieldCurrent / ship.shieldMax : 0;
      ctx.save();
      ctx.translate(ship.pos[0], ship.pos[1]);
      ctx.rotate(ship.heading);
      drawShield(ctx, ship.size * 0.78, shieldRatio, isAlien, fx.glowPulse);
      if (isAlien) {
        drawAlienMonolithGiant(ctx, ship.size * 1.1, primaryColor, "#0f172a", "#fb7185");
      } else {
        drawHumanOberegGiant(ctx, ship.size * 1.1, primaryColor, "#1e293b", "#38bdf8");
      }
      ctx.rotate(-ship.heading);
      for (const turret of ship.turrets) {
        renderTurret(ctx, ship, turret, primaryColor, undefined, sim.timeElapsed);
      }
      ctx.restore();
    }

    // Real post-hull effects: shield impact ripples
    renderPostHullEffects(ctx, effects, viewport, sim.ships, cam.zoom);

    ctx.restore();

    clockTxt.textContent = `${trackSec.toFixed(2)}s / ${timeline.windowEndSec.toFixed(2)}s`;
    simTxt.textContent = `tick ${sim.tickCount} · ${sim.projectiles.length} proj`;
    cueName.textContent = fx.cueId;
    cueStats.textContent = `zoom ${cam.zoom.toFixed(2)} · timeScale ${dir.timeScale.toFixed(2)}x · glow ${fx.glowPulse.toFixed(2)}`;
    dirStats.textContent =
      dir.activeIds.length > 0 ? `Director: ${dir.activeIds.join(", ")}` : "Director: idle";

    requestAnimationFrame(render);
  };

  requestAnimationFrame(render);
}

startPlayer(GIANT_VS_GIANT_PUSH_UP_DEMO);
