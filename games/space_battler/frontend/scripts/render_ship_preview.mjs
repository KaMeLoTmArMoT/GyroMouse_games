#!/usr/bin/env node
// Headless multi-panel ship preview renderer for Space Battler rework hulls.
// Bundles reworkProfiles.ts + reworkHullRenderer.ts in memory with esbuild and
// screenshots an HTML Canvas using headless Edge or Chrome.
//
// Usage:
//   node games/space_battler/frontend/scripts/render_ship_preview.mjs --ship all --show-mounts --out preview.png

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as esbuild from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const FRONTEND_SRC = resolve(__dirname, "../src");

const VALID_SHIPS = [
  "mosquito",
  "torpedo_bomber",
  "corvette",
  "frigate",
  "cruiser",
  "human_obereg_giant",
  "alien_monolith_giant",
];

const BROWSER_CANDIDATES = [
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "msedge",
  "microsoft-edge",
  "google-chrome",
  "chromium",
  "chromium-browser",
];

function parseArgs(argv) {
  let shipArg = "all";
  let outPath = resolve(process.cwd(), "ship_preview.png");
  let showMounts = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--ship" || arg === "-s") {
      if (!argv[i + 1]) throw new Error(`Missing value for ${arg}`);
      shipArg = argv[++i];
    } else if (arg === "--out" || arg === "-o") {
      if (!argv[i + 1]) throw new Error(`Missing value for ${arg}`);
      outPath = resolve(process.cwd(), argv[++i]);
    } else if (arg === "--show-mounts") {
      showMounts = true;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node render_ship_preview.mjs [--ship <hullModel|all|a,b>] [--out <path>] [--show-mounts]",
      );
      console.log(`Ships: ${VALID_SHIPS.join(", ")}, all`);
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  const ships =
    shipArg === "all"
      ? [...VALID_SHIPS]
      : shipArg
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);

  if (ships.length === 0) throw new Error("No ships specified.");
  for (const s of ships) {
    if (!VALID_SHIPS.includes(s)) {
      throw new Error(`Unknown ship '${s}'. Valid: ${VALID_SHIPS.join(", ")}, all`);
    }
  }

  return { ships, outPath, showMounts };
}

function findBrowser() {
  for (const candidate of BROWSER_CANDIDATES) {
    if (candidate.includes("\\") || candidate.includes("/")) {
      if (existsSync(candidate)) return candidate;
      continue;
    }
    const cmd = process.platform === "win32" ? "where" : "which";
    const res = spawnSync(cmd, [candidate], { encoding: "utf8" });
    if (res.status === 0 && res.stdout.trim()) {
      return res.stdout.trim().split(/\r?\n/)[0];
    }
  }
  throw new Error(
    "Could not locate headless Edge or Chrome executable. Checked standard Windows paths and PATH.",
  );
}

function buildRendererSource() {
  const profilesPath = join(FRONTEND_SRC, "engine/reworkProfiles.ts").replaceAll("\\", "/");
  const rendererPath = join(FRONTEND_SRC, "canvas/reworkHullRenderer.ts").replaceAll("\\", "/");
  const corvettePath = join(FRONTEND_SRC, "canvas/corvetteHull.ts").replaceAll("\\", "/");
  const frigatePath = join(FRONTEND_SRC, "canvas/frigateHull.ts").replaceAll("\\", "/");
  const cruiserPath = join(FRONTEND_SRC, "canvas/cruiserHull.ts").replaceAll("\\", "/");

  return `
import {
	createAlienNoseSniperGiant,
	createHumanBroadsideGiant,
	createMosquito,
	createTorpedoBomber,
} from "${profilesPath}";
import { drawReworkHull } from "${rendererPath}";
import {
	getAlienCorvetteDeckPolygons,
	getHumanCorvetteDeckPolygons,
} from "${corvettePath}";
import {
	getAlienFrigateDeckPolygons,
	getHumanFrigateDeckPolygons,
} from "${frigatePath}";
import {
	getAlienCruiserDeckPolygons,
	getHumanCruiserDeckPolygons,
} from "${cruiserPath}";

const TACTICAL_ICON_PX = 5.5;

function makePreviewTurret(id, offset, weaponType, baseRadius, barrelLength) {
	return {
		id,
		offset,
		firingArc: [-Math.PI, Math.PI],
		currentLocalAngle: 0,
		baseRadius,
		barrelLength,
		weapon: { weaponType },
	};
}

function makeHumanCorvetteStub() {
	const s = 32;
	return {
		id: "prev_human_corvette",
		name: "Human Escort Gunship",
		team: 0,
		hullClass: "corvette",
		hullModel: "corvette",
		size: s,
		turrets: [
			makePreviewTurret("fwd", [0.18 * s, 0], "railgun", 3.6, 8),
			makePreviewTurret("port", [-0.22 * s, -0.42 * s], "point_defense", 3.1, 6),
			makePreviewTurret("stbd", [-0.22 * s, 0.42 * s], "point_defense", 3.1, 6),
		],
	};
}

function makeAlienCorvetteStub() {
	const s = 30;
	return {
		id: "prev_alien_corvette",
		name: "Alien Strike Corvette",
		team: 1,
		hullClass: "corvette",
		hullModel: "corvette",
		size: s,
		turrets: [
			makePreviewTurret("dorsal", [-0.10 * s, 0], "plasma", 3.4, 7),
			makePreviewTurret("port", [-0.18 * s, -0.46 * s], "point_defense", 2.9, 5.5),
			makePreviewTurret("stbd", [-0.18 * s, 0.46 * s], "point_defense", 2.9, 5.5),
		],
	};
}

function makeHumanFrigateStub() {
	const s = 78;
	return {
		id: "prev_human_frigate",
		name: "Human Frigate / Destroyer",
		team: 0,
		hullClass: "missile_frigate",
		hullModel: "frigate",
		size: s,
		turrets: [
			makePreviewTurret("rail", [-0.02 * s, 0], "railgun", 5.5, 16),
			makePreviewTurret("vls_port", [-0.155 * s, -0.295 * s], "missile", 3.5, 6),
			makePreviewTurret("vls_stbd", [-0.155 * s, 0.295 * s], "missile", 3.5, 6),
		],
	};
}

function makeAlienFrigateStub() {
	const s = 74;
	return {
		id: "prev_alien_frigate",
		name: "Alien Frigate / Destroyer",
		team: 1,
		hullClass: "missile_frigate",
		hullModel: "frigate",
		size: s,
		turrets: [
			makePreviewTurret("dorsal", [-0.14 * s, 0], "plasma", 5.0, 14),
			makePreviewTurret("torp_port", [-0.06 * s, -0.352 * s], "missile", 3.5, 7),
			makePreviewTurret("torp_stbd", [-0.06 * s, 0.352 * s], "missile", 3.5, 7),
			makePreviewTurret("lance", [0.45 * s, 0], "beam_laser", 3.2, 10),
		],
	};
}

function makeHumanCruiserStub() {
	const s = 160;
	return {
		id: "prev_human_cruiser",
		name: "Human Armored Cruiser",
		team: 0,
		hullClass: "cruiser",
		hullModel: "cruiser",
		size: s,
		turrets: [
			makePreviewTurret("rail_fore", [0.22 * s, 0], "railgun", 8.5, 26),
			makePreviewTurret("rail_aft", [-0.18 * s, 0], "railgun", 8.5, 26),
			makePreviewTurret("torp_port", [0.135 * s, -0.34 * s], "missile", 5.2, 9),
			makePreviewTurret("torp_stbd", [0.135 * s, 0.34 * s], "missile", 5.2, 9),
			makePreviewTurret("pd_wing_port", [-0.34 * s, -0.39 * s], "point_defense", 4.6, 8),
			makePreviewTurret("pd_wing_stbd", [-0.34 * s, 0.39 * s], "point_defense", 4.6, 8),
			makePreviewTurret("pd_fwd_port", [0.34 * s, -0.33 * s], "point_defense", 3.8, 6.5),
			makePreviewTurret("pd_fwd_stbd", [0.34 * s, 0.33 * s], "point_defense", 3.8, 6.5),
		],
	};
}

function makeAlienCruiserStub() {
	const s = 152;
	return {
		id: "prev_alien_cruiser",
		name: "Alien Predator Cruiser",
		team: 1,
		hullClass: "cruiser",
		hullModel: "cruiser",
		size: s,
		turrets: [
			makePreviewTurret("dorsal", [-0.18 * s, 0], "plasma", 8.0, 22),
			makePreviewTurret("pod_port", [-0.14 * s, -0.395 * s], "missile", 5.2, 10),
			makePreviewTurret("pod_stbd", [-0.14 * s, 0.395 * s], "missile", 5.2, 10),
			makePreviewTurret("wing_port", [0.2 * s, -0.5 * s], "plasma", 4.2, 11),
			makePreviewTurret("wing_stbd", [0.2 * s, 0.5 * s], "plasma", 4.2, 11),
			makePreviewTurret("lance", [0.46 * s, 0], "beam_laser", 4.6, 18),
		],
	};
}

const FACTORIES = {
	mosquito: [
		{
			hullModel: "mosquito",
			label: "Mosquito Interceptor",
			team: 0,
			create: () => createMosquito(0, [0, 0], 0, "prev_mosquito", true),
			icon: "dart",
		},
	],
	torpedo_bomber: [
		{
			hullModel: "torpedo_bomber",
			label: "Torpedo Bomber",
			team: 0,
			create: () => createTorpedoBomber(0, [0, 0], 0, "prev_bomber"),
			icon: "delta",
		},
	],
	corvette: [
		{
			hullModel: "corvette",
			label: "Human Escort Gunship",
			team: 0,
			create: () => makeHumanCorvetteStub(),
			deckPolygons: (s) => getHumanCorvetteDeckPolygons(s),
			icon: "arrow",
		},
		{
			hullModel: "corvette",
			label: "Alien Strike Corvette",
			team: 1,
			create: () => makeAlienCorvetteStub(),
			deckPolygons: (s) => getAlienCorvetteDeckPolygons(s),
			icon: "arrow",
		},
	],
	frigate: [
		{
			hullModel: "frigate",
			label: "Human Frigate / Destroyer",
			team: 0,
			create: () => makeHumanFrigateStub(),
			deckPolygons: (s) => getHumanFrigateDeckPolygons(s),
			icon: "arrow",
		},
		{
			hullModel: "frigate",
			label: "Alien Frigate / Destroyer",
			team: 1,
			create: () => makeAlienFrigateStub(),
			deckPolygons: (s) => getAlienFrigateDeckPolygons(s),
			icon: "arrow",
		},
	],
	cruiser: [
		{
			hullModel: "cruiser",
			label: "Human Armored Cruiser",
			team: 0,
			create: () => makeHumanCruiserStub(),
			deckPolygons: (s) => getHumanCruiserDeckPolygons(s),
			icon: "arrow",
		},
		{
			hullModel: "cruiser",
			label: "Alien Predator Cruiser",
			team: 1,
			create: () => makeAlienCruiserStub(),
			deckPolygons: (s) => getAlienCruiserDeckPolygons(s),
			icon: "arrow",
		},
	],
	human_obereg_giant: [
		{
			hullModel: "human_obereg_giant",
			label: "Human Obereg Giant",
			team: 0,
			create: () => createHumanBroadsideGiant(0, [0, 0], 0, "prev_human"),
			icon: "arrow",
		},
	],
	alien_monolith_giant: [
		{
			hullModel: "alien_monolith_giant",
			label: "Alien Monolith Giant",
			team: 1,
			create: () => createAlienNoseSniperGiant(1, [0, 0], 0, "prev_alien"),
			icon: "arrow",
		},
	],
};

function teamPalette(team) {
	const isBlue = team === 0;
	return {
		primary: isBlue ? "#38bdf8" : "#f87171",
		dark: isBlue ? "#0f172a" : "#450a0a",
		accent: isBlue ? "#0284c7" : "#dc2626",
	};
}

function mountColor(turret) {
	if (turret.weapon.weaponType === "point_defense") return "#facc15";
	if (turret.weapon.weaponType === "missile") return "#fb7185";
	if (turret.weapon.weaponType === "beam_laser") return "#38bdf8";
	if (turret.weapon.weaponType === "railgun") return "#22d3ee";
	return "#e879f9";
}

function drawGrid(ctx, x, y, w, h, step) {
	ctx.save();
	ctx.strokeStyle = "rgba(148, 163, 184, 0.08)";
	ctx.lineWidth = 1;
	ctx.beginPath();
	for (let gx = x; gx <= x + w; gx += step) {
		ctx.moveTo(gx + 0.5, y);
		ctx.lineTo(gx + 0.5, y + h);
	}
	for (let gy = y; gy <= y + h; gy += step) {
		ctx.moveTo(x, gy + 0.5);
		ctx.lineTo(x + w, gy + 0.5);
	}
	ctx.stroke();
	ctx.restore();
}

function drawCrosshair(ctx, cx, cy, halfW, halfH) {
	ctx.save();
	ctx.strokeStyle = "rgba(148, 163, 184, 0.2)";
	ctx.lineWidth = 1;
	ctx.setLineDash([4, 4]);
	ctx.beginPath();
	ctx.moveTo(cx - halfW, cy);
	ctx.lineTo(cx + halfW, cy);
	ctx.moveTo(cx, cy - halfH);
	ctx.lineTo(cx, cy + halfH);
	ctx.stroke();
	ctx.restore();
}

function drawTurretMounts(ctx, ship, scale) {
	ctx.save();
	for (const t of ship.turrets) {
		const [ox, oy] = t.offset;
		const color = mountColor(t);
		const r = Math.min(Math.max(t.baseRadius, 2.2 / scale), ship.size * 0.08);
		ctx.strokeStyle = color;
		ctx.fillStyle = color;
		ctx.lineWidth = Math.max(0.8 / scale, 0.6);
		ctx.globalAlpha = 0.85;
		ctx.beginPath();
		ctx.arc(ox, oy, r, 0, Math.PI * 2);
		ctx.fill();
		ctx.globalAlpha = 1;
		ctx.strokeStyle = "#020617";
		ctx.lineWidth = Math.max(0.6 / scale, 0.35);
		ctx.stroke();

		// Facing tick
		ctx.strokeStyle = color;
		ctx.lineWidth = Math.max(1 / scale, 0.5);
		ctx.beginPath();
		ctx.moveTo(ox, oy);
		const tick = r + Math.max(t.barrelLength * 0.45, 3 / scale);
		ctx.lineTo(
			ox + Math.cos(t.currentLocalAngle) * tick,
			oy + Math.sin(t.currentLocalAngle) * tick,
		);
		ctx.stroke();
	}
	ctx.restore();
}

function drawTacticalIcon(ctx, icon, primaryColor, r) {
	ctx.save();
	ctx.fillStyle = primaryColor;
	ctx.beginPath();
	if (icon === "dart") {
		ctx.moveTo(r * 1.3, 0);
		ctx.lineTo(-r * 0.8, -r * 0.28);
		ctx.lineTo(-r * 0.4, 0);
		ctx.lineTo(-r * 0.8, r * 0.28);
	} else if (icon === "delta") {
		ctx.moveTo(r * 1.1, 0);
		ctx.lineTo(-r * 0.6, -r * 1.0);
		ctx.lineTo(-r * 0.3, 0);
		ctx.lineTo(-r * 0.6, r * 1.0);
	} else {
		ctx.moveTo(r * 1.1, 0);
		ctx.lineTo(-r * 0.65, -r * 0.58);
		ctx.lineTo(-r * 0.35, 0);
		ctx.lineTo(-r * 0.65, r * 0.58);
	}
	ctx.closePath();
	ctx.fill();
	ctx.restore();
}

function drawDeckOutlines(ctx, polygons, scale) {
	if (!polygons || polygons.length === 0) return;
	ctx.save();
	ctx.strokeStyle = "rgba(52, 211, 153, 0.9)";
	ctx.lineWidth = Math.max(1.2 / scale, 0.4);
	ctx.setLineDash([5 / scale, 4 / scale]);
	for (const poly of polygons) {
		if (poly.length < 3) continue;
		ctx.beginPath();
		ctx.moveTo(poly[0][0], poly[0][1]);
		for (let i = 1; i < poly.length; i++) {
			ctx.lineTo(poly[i][0], poly[i][1]);
		}
		ctx.closePath();
		ctx.stroke();
	}
	ctx.restore();
}

function renderPanelFrame(ctx, x, y, w, h, title, subtitle) {
	ctx.save();
	ctx.fillStyle = "#0b1220";
	ctx.fillRect(x, y, w, h);
	drawGrid(ctx, x, y, w, h, 32);
	ctx.strokeStyle = "#1e293b";
	ctx.lineWidth = 1;
	ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);

	ctx.fillStyle = "#e2e8f0";
	ctx.font = "600 13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
	ctx.fillText(title, x + 12, y + 20);
	if (subtitle) {
		ctx.fillStyle = "#94a3b8";
		ctx.font = "11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
		ctx.fillText(subtitle, x + 12, y + 36);
	}
	ctx.restore();
}

window.__renderPreview = function ({ ships, showMounts }) {
	const canvas = document.getElementById("c");
	const ctx = canvas.getContext("2d");
	const W = canvas.width;
	const H = canvas.height;

	ctx.fillStyle = "#070b14";
	ctx.fillRect(0, 0, W, H);

	// Header
	ctx.fillStyle = "#f8fafc";
	ctx.font = "700 18px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
	ctx.fillText("Space Battler — Rework Ship Preview", 20, 32);
	ctx.fillStyle = "#94a3b8";
	ctx.font = "12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
	ctx.fillText(
		"Ships: " + ships.join(", ") + "  |  Mounts: " + (showMounts ? "ON" : "OFF") + "  |  Bow: +X (right)  |  TACTICAL_ICON_PX = " + TACTICAL_ICON_PX,
		20,
		52,
	);

	if (showMounts) {
		const legend = [
			["#22d3ee", "railgun"],
			["#38bdf8", "beam_laser"],
			["#e879f9", "plasma"],
			["#fb7185", "missile"],
			["#facc15", "point_defense"],
		];
		let lx = W - 20;
		ctx.font = "11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
		for (let i = legend.length - 1; i >= 0; i--) {
			const [col, label] = legend[i];
			const tw = ctx.measureText(label).width;
			lx -= tw;
			ctx.fillStyle = "#cbd5e1";
			ctx.fillText(label, lx, 32);
			lx -= 14;
			ctx.fillStyle = col;
			ctx.beginPath();
			ctx.arc(lx + 4, 28, 4.5, 0, Math.PI * 2);
			ctx.fill();
			lx -= 16;
		}
	}

	const pad = 20;
	const gap = 14;
	const headerH = 68;
	const rowH = 300;
	const heroW = 540;
	const closeW = 540;
	const tactW = W - pad * 2 - heroW - closeW - gap * 2;

	const entries = ships.flatMap((hullModel) => FACTORIES[hullModel]);
	entries.forEach((spec, idx) => {
		const hullModel = spec.hullModel;
		const ship = spec.create();
		const pal = teamPalette(spec.team);
		const y = headerH + idx * (rowH + gap);

		// Panel 1: 1.0x Hero view
		const x1 = pad;
		const contentTop = y + 46;
		const contentH = rowH - 46;
		renderPanelFrame(
			ctx,
			x1,
			y,
			heroW,
			rowH,
			spec.label + " (" + hullModel + ")",
			"size=" + ship.size + "  turrets=" + ship.turrets.length + "  team=" + spec.team,
		);
		ctx.save();
		ctx.beginPath();
		ctx.rect(x1 + 1, contentTop, heroW - 2, contentH - 1);
		ctx.clip();
		const heroScale = Math.min((heroW * 0.72) / (ship.size * 2.7), (contentH * 0.74) / (ship.size * 2.0));
		const cx1 = x1 + heroW / 2 + ship.size * heroScale * 0.14;
		const cy1 = contentTop + contentH / 2;
		drawCrosshair(ctx, cx1, cy1, heroW * 0.44, contentH * 0.4);
		ctx.translate(cx1, cy1);
		ctx.scale(heroScale, heroScale);
		drawReworkHull(ctx, ship, hullModel, pal.primary, pal.dark, pal.accent);
		if (showMounts) drawTurretMounts(ctx, ship, heroScale);
		ctx.restore();

		// Panel 2: Close-up / mount overlay (1.45x zoom)
		const x2 = x1 + heroW + gap;
		renderPanelFrame(
			ctx,
			x2,
			y,
			closeW,
			rowH,
			showMounts ? "Close-Up + Turret Mounts (1.45x)" : "Close-Up Detail (1.45x)",
			spec.deckPolygons ? "turret dots + dashed deck outline" : "turret dots show local offset + facing",
		);
		ctx.save();
		ctx.beginPath();
		ctx.rect(x2 + 1, contentTop, closeW - 2, contentH - 1);
		ctx.clip();
		const closeScale = heroScale * 1.45;
		const cx2 = x2 + closeW / 2 + ship.size * closeScale * 0.08;
		const cy2 = contentTop + contentH / 2;
		drawCrosshair(ctx, cx2, cy2, closeW * 0.44, contentH * 0.4);
		ctx.translate(cx2, cy2);
		ctx.scale(closeScale, closeScale);
		drawReworkHull(ctx, ship, hullModel, pal.primary, pal.dark, pal.accent);
		if (spec.deckPolygons) drawDeckOutlines(ctx, spec.deckPolygons(ship.size), closeScale);
		drawTurretMounts(ctx, ship, closeScale);
		ctx.restore();

		// Panel 3: Tactical zoomed-out scale
		const x3 = x2 + closeW + gap;
		renderPanelFrame(
			ctx,
			x3,
			y,
			tactW,
			rowH,
			"Tactical Scale",
			"hull @ 48px / 24px / 11px + icon",
		);
		const samples = [
			{ label: "48px hull", targetPx: 48, cy: y + 92, icon: false },
			{ label: "24px hull", targetPx: 24, cy: y + 156, icon: false },
			{ label: "11px hull", targetPx: 11, cy: y + 208, icon: false },
			{ label: "icon (" + spec.icon + ")", targetPx: TACTICAL_ICON_PX, cy: y + 258, icon: true },
		];
		for (const sample of samples) {
			const sx = x3 + tactW * 0.56;
			ctx.save();
			ctx.fillStyle = "#94a3b8";
			ctx.font = "11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
			ctx.fillText(sample.label, x3 + 16, sample.cy + 4);
			ctx.translate(sx, sample.cy);
			if (sample.icon) {
				const r = spec.icon === "delta" ? 7 : 5;
				drawTacticalIcon(ctx, spec.icon, pal.primary, r);
			} else {
				const s = sample.targetPx / (ship.size * 2);
				ctx.scale(s, s);
				drawReworkHull(ctx, ship, hullModel, pal.primary, pal.dark, pal.accent);
			}
			ctx.restore();
		}
	});
};
`;
}

async function main() {
  const { ships, outPath, showMounts } = parseArgs(process.argv.slice(2));
  const browser = findBrowser();

  const bundle = await esbuild.build({
    stdin: {
      contents: buildRendererSource(),
      resolveDir: FRONTEND_SRC,
      sourcefile: "preview_entry.ts",
      loader: "ts",
    },
    bundle: true,
    write: false,
    format: "iife",
    target: ["es2022"],
    platform: "browser",
    logLevel: "silent",
  });

  const jsCode = bundle.outputFiles[0].text;
  const rowCount = ships.reduce(
    (sum, s) => sum + (s === "corvette" || s === "frigate" || s === "cruiser" ? 2 : 1),
    0,
  );
  const width = 1400;
  const height = 68 + rowCount * 314 + 20;

  const tempDir = mkdtempSync(join(tmpdir(), "sb-ship-preview-"));
  try {
    const htmlPath = join(tempDir, "preview.html");
    const html = `<!doctype html>
<html>
<head><meta charset="utf-8"><style>html,body{margin:0;padding:0;overflow:hidden;background:#070b14;}</style></head>
<body>
<canvas id="c" width="${width}" height="${height}"></canvas>
<script>${jsCode}</script>
<script>window.__renderPreview(${JSON.stringify({ ships, showMounts })});</script>
</body>
</html>`;
    writeFileSync(htmlPath, html, "utf8");
    mkdirSync(dirname(outPath), { recursive: true });

    const args = [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--hide-scrollbars",
      `--window-size=${width},${height}`,
      `--screenshot=${outPath}`,
      pathToFileURL(htmlPath).href,
    ];
    const res = spawnSync(browser, args, {
      encoding: "utf8",
      timeout: 30_000,
    });
    if (res.status !== 0) {
      throw new Error(`Headless browser failed (exit ${res.status}):\n${res.stderr || res.stdout}`);
    }
    if (!existsSync(outPath)) {
      throw new Error(`Screenshot was not created at ${outPath}`);
    }
    console.log(`Wrote ${outPath} (${width}x${height}) via ${browser}`);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
