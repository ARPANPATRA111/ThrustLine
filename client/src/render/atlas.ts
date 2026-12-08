// Every sprite in the game is drawn here, in code, at load time. Each part is drawn with the
// Canvas 2D API into its own region of ONE atlas canvas (packed with a simple shelf packer),
// which becomes one GPU texture. All sprites then share a texture and batch together.
// The atlas is drawn at 2x resolution so it stays crisp on high-DPI screens.
import { CanvasSource, Rectangle, Texture } from 'pixi.js';

const RES = 2;
const ATLAS_SIZE = 1024; // logical px (2048 physical)
const PAD = 2;
const OUTLINE = '#0b1020';

type Draw = (g: CanvasRenderingContext2D, w: number, h: number) => void;
interface Part {
  name: string;
  w: number;
  h: number;
  draw: Draw;
}

// ---------- drawing helpers ----------
function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}
function fillStroke(g: CanvasRenderingContext2D, fill: string, lw = 2) {
  g.fillStyle = fill;
  g.fill();
  g.lineWidth = lw;
  g.strokeStyle = OUTLINE;
  g.stroke();
}
function radial(g: CanvasRenderingContext2D, w: number, h: number, stops: [number, string][]) {
  const grad = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.min(w, h) / 2);
  for (const [o, c] of stops) grad.addColorStop(o, c);
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
}

// ---------- weapon silhouettes (also reused for HUD icons) ----------
export const WEAPON_DRAW: Draw[] = [
  // Pistol
  (g) => { rr(g, 2, 1, 15, 5, 1.5); fillStroke(g, '#cfd8ff'); rr(g, 4, 4, 4, 6, 1); fillStroke(g, '#8e9ac8'); },
  // AR
  (g) => { rr(g, 1, 2, 31, 5, 1.5); fillStroke(g, '#cfd8ff'); rr(g, 10, 5, 4, 6, 1); fillStroke(g, '#8e9ac8'); rr(g, 17, 5, 4, 5, 1); fillStroke(g, '#8e9ac8'); rr(g, 0, 2, 6, 6, 1); fillStroke(g, '#8e9ac8'); },
  // Shotgun
  (g) => { rr(g, 1, 2, 30, 6, 2); fillStroke(g, '#cfd8ff'); rr(g, 12, 6, 12, 3, 1); fillStroke(g, '#ffb35c'); rr(g, 0, 3, 7, 6, 1.5); fillStroke(g, '#8e9ac8'); },
  // Sniper
  (g) => { rr(g, 1, 3, 44, 4, 1.5); fillStroke(g, '#cfd8ff'); rr(g, 14, 0, 12, 3, 1); fillStroke(g, '#22d3ee'); rr(g, 0, 3, 8, 5, 1.5); fillStroke(g, '#8e9ac8'); },
  // Knife
  (g) => { g.beginPath(); g.moveTo(6, 1); g.lineTo(17, 3); g.lineTo(6, 5); g.closePath(); fillStroke(g, '#e6ecff', 1.5); rr(g, 0, 1.5, 6, 3, 1); fillStroke(g, '#8e9ac8', 1.5); },
  // Frag
  (g, w, h) => { g.beginPath(); g.ellipse(w / 2, h / 2 + 1, 4, 5, 0, 0, Math.PI * 2); fillStroke(g, '#7cff4f'); rr(g, w / 2 - 2, 0, 4, 3, 1); fillStroke(g, '#8e9ac8', 1.5); },
  // SMG
  (g) => { rr(g, 1, 3, 27, 5, 2); fillStroke(g, '#cfd8ff'); rr(g, 9, 7, 5, 6, 1); fillStroke(g, '#8e9ac8'); rr(g, 0, 2, 6, 6, 1.5); fillStroke(g, '#8e9ac8'); rr(g, 25, 2, 7, 4, 1); fillStroke(g, '#22d3ee', 1.5); },
  // Railgun: twin rails either side of the barrel
  (g) => { rr(g, 8, 1, 38, 3, 1); fillStroke(g, '#67e8f9', 1.5); rr(g, 8, 9, 38, 3, 1); fillStroke(g, '#67e8f9', 1.5); rr(g, 1, 4, 34, 5, 1.5); fillStroke(g, '#cfd8ff'); rr(g, 0, 3, 8, 7, 1.5); fillStroke(g, '#8e9ac8'); },
  // Rocket launcher: a fat tube with a flared mouth and a grip underneath
  (g) => { rr(g, 2, 2, 36, 9, 3); fillStroke(g, '#56628f'); rr(g, 34, 0, 8, 13, 2); fillStroke(g, '#ff7a45'); rr(g, 0, 3, 5, 7, 1.5); fillStroke(g, '#8e9ac8'); rr(g, 12, 10, 4, 5, 1); fillStroke(g, '#8e9ac8', 1.5); g.fillStyle = '#ffd54a'; g.fillRect(20, 4, 6, 2); },
];
export const WEAPON_SIZE: [number, number][] = [[18, 11], [33, 12], [32, 10], [46, 9], [18, 6], [10, 13], [34, 14], [48, 13], [43, 16]];

const PARTS: Part[] = [
  // ---------- Soldier (white parts get tinted per player) ----------
  { name: 'torso', w: 20, h: 26, draw: (g) => { rr(g, 1, 1, 18, 24, 8); fillStroke(g, '#ffffff'); g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(3, 15, 14, 3); } },
  { name: 'helmet', w: 22, h: 20, draw: (g) => { rr(g, 1, 1, 20, 18, 8); fillStroke(g, '#ffffff'); } },
  { name: 'visor', w: 12, h: 7, draw: (g) => { rr(g, 1, 1, 10, 5, 2.5); fillStroke(g, '#bff6ff', 1.5); g.fillStyle = 'rgba(255,255,255,0.9)'; g.fillRect(3, 2, 3, 1.5); } },
  { name: 'leg', w: 9, h: 17, draw: (g) => { rr(g, 1, 1, 7, 15, 3); fillStroke(g, '#3a4570'); rr(g, 1, 11, 7, 5, 2); fillStroke(g, '#1f2745', 1.5); } },
  { name: 'arm', w: 14, h: 7, draw: (g) => { rr(g, 1, 1, 12, 5, 2.5); fillStroke(g, '#ffffff', 1.5); } },
  { name: 'jetpack', w: 13, h: 22, draw: (g) => { rr(g, 1, 1, 11, 17, 3); fillStroke(g, '#56628f'); rr(g, 3, 16, 7, 5, 1.5); fillStroke(g, '#2a3350', 1.5); g.fillStyle = '#ffb35c'; g.fillRect(4, 4, 5, 2); } },

  // ---------- Effects (white so they can be tinted) ----------
  { name: 'flash0', w: 26, h: 16, draw: (g, w, h) => { g.fillStyle = '#fff6c8'; g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w * 0.45, 1); g.lineTo(w * 0.55, h * 0.35); g.lineTo(w, h / 2); g.lineTo(w * 0.55, h * 0.65); g.lineTo(w * 0.45, h - 1); g.closePath(); g.fill(); } },
  { name: 'flash1', w: 26, h: 16, draw: (g, w, h) => { g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w * 0.3, 3); g.lineTo(w * 0.7, h * 0.4); g.lineTo(w, h / 2); g.lineTo(w * 0.7, h * 0.6); g.lineTo(w * 0.3, h - 3); g.closePath(); g.fill(); } },
  { name: 'tracer', w: 8, h: 4, draw: (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, '#ffffff'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); } },
  { name: 'spark', w: 8, h: 3, draw: (g) => { rr(g, 0, 0, 8, 3, 1.5); g.fillStyle = '#ffffff'; g.fill(); } },
  { name: 'dot', w: 32, h: 32, draw: (g, w, h) => radial(g, w, h, [[0, 'rgba(255,255,255,1)'], [0.35, 'rgba(255,255,255,0.6)'], [1, 'rgba(255,255,255,0)']]) },
  { name: 'smoke', w: 32, h: 32, draw: (g, w, h) => radial(g, w, h, [[0, 'rgba(255,255,255,0.7)'], [0.6, 'rgba(255,255,255,0.35)'], [1, 'rgba(255,255,255,0)']]) },
  { name: 'ring', w: 64, h: 64, draw: (g, w) => { g.beginPath(); g.arc(w / 2, w / 2, w / 2 - 5, 0, Math.PI * 2); g.lineWidth = 7; g.strokeStyle = '#ffffff'; g.stroke(); } },
  { name: 'shock', w: 64, h: 64, draw: (g, w) => { g.beginPath(); g.arc(w / 2, w / 2, w / 2 - 2, 0, Math.PI * 2); g.lineWidth = 2; g.strokeStyle = '#ffffff'; g.stroke(); } },
  { name: 'flame0', w: 12, h: 22, draw: flame(0) },
  { name: 'flame1', w: 12, h: 22, draw: flame(1) },
  { name: 'flame2', w: 12, h: 22, draw: flame(2) },
  { name: 'bubble', w: 56, h: 72, draw: (g, w, h) => { g.beginPath(); g.ellipse(w / 2, h / 2, w / 2 - 2, h / 2 - 2, 0, 0, Math.PI * 2); g.fillStyle = 'rgba(255,255,255,0.12)'; g.fill(); g.lineWidth = 2; g.strokeStyle = 'rgba(255,255,255,0.8)'; g.stroke(); } },
  { name: 'crown', w: 18, h: 12, draw: crown },
  { name: 'slash', w: 48, h: 48, draw: (g, w) => { g.beginPath(); g.arc(w / 2 - 8, w / 2, w / 2 - 4, -1.1, 1.1); g.lineWidth = 5; g.strokeStyle = '#ffffff'; g.lineCap = 'round'; g.stroke(); } },
  { name: 'square', w: 4, h: 4, draw: (g) => { g.fillStyle = '#ffffff'; g.fillRect(0, 0, 4, 4); } },
  { name: 'bubbleAcid', w: 8, h: 8, draw: (g) => { g.beginPath(); g.arc(4, 4, 3, 0, Math.PI * 2); g.lineWidth = 1.5; g.strokeStyle = '#ffffff'; g.stroke(); } },

  // ---------- Radar / team markers ----------
  { name: 'arrow', w: 28, h: 28, draw: (g) => { g.beginPath(); g.moveTo(26, 14); g.lineTo(4, 3); g.lineTo(10, 14); g.lineTo(4, 25); g.closePath(); g.fillStyle = '#ffffff'; g.fill(); g.lineWidth = 2; g.strokeStyle = 'rgba(11,16,32,0.8)'; g.stroke(); } },
  { name: 'pip', w: 10, h: 10, draw: (g) => { g.beginPath(); g.arc(5, 5, 4, 0, Math.PI * 2); g.fillStyle = '#ffffff'; g.fill(); g.lineWidth = 1.5; g.strokeStyle = '#0b1020'; g.stroke(); } },
  { name: 'chevron', w: 16, h: 11, draw: (g) => { g.beginPath(); g.moveTo(1, 1); g.lineTo(8, 9); g.lineTo(15, 1); g.lineTo(11, 1); g.lineTo(8, 4.5); g.lineTo(5, 1); g.closePath(); g.fillStyle = '#ffffff'; g.fill(); g.lineWidth = 1.2; g.strokeStyle = '#0b1020'; g.stroke(); } },

  // ---------- Capture the Flag (drawn white, tinted by team) ----------
  { name: 'flag', w: 40, h: 62, draw: (g) => { g.fillStyle = '#ffffff'; rr(g, 2, 2, 4, 58, 2); g.fill(); g.beginPath(); g.moveTo(6, 4); g.lineTo(38, 12); g.lineTo(26, 20); g.lineTo(38, 30); g.lineTo(6, 34); g.closePath(); g.fill(); g.strokeStyle = OUTLINE; g.lineWidth = 2; g.stroke(); } },

  // ---------- Grenade types (the frag is w5) ----------
  { name: 'nade1', w: 12, h: 14, draw: (g, w, h) => { g.beginPath(); g.ellipse(w / 2, h / 2 + 1, 5, 5.5, 0, 0, Math.PI * 2); fillStroke(g, '#ff7a45'); g.fillStyle = '#ffe2b8'; g.fillRect(w / 2 - 5, h / 2, 10, 2); rr(g, w / 2 - 2, 0, 4, 3, 1); fillStroke(g, '#8e9ac8', 1.5); } },
  { name: 'nade2', w: 14, h: 14, draw: (g, w, h) => { g.beginPath(); g.arc(w / 2, h / 2, 5.5, 0, Math.PI * 2); fillStroke(g, '#123a52'); g.strokeStyle = '#67e8f9'; g.lineWidth = 1.6; g.beginPath(); g.moveTo(w / 2 + 2, 2.5); g.lineTo(w / 2 - 2, h / 2 + 0.5); g.lineTo(w / 2 + 2, h / 2 - 0.5); g.lineTo(w / 2 - 2, h - 2.5); g.stroke(); } },

  // ---------- Pickups with baked glow halos ----------
  { name: 'pk0', w: 48, h: 48, draw: pickup('#ff4d6d', (g) => { g.fillStyle = '#ffffff'; g.fillRect(20, 13, 8, 22); g.fillRect(13, 20, 22, 8); }) },
  { name: 'pk1', w: 48, h: 48, draw: pickup('#fbbf24', (g) => { rr(g, 13, 16, 22, 16, 2); fillStroke(g, '#c8892a'); g.fillStyle = '#ffe9a8'; g.fillRect(15, 22, 18, 3); }) },
  { name: 'pk2', w: 48, h: 48, draw: pickup('#7cff4f', (g) => { g.beginPath(); g.ellipse(24, 26, 7, 9, 0, 0, Math.PI * 2); fillStroke(g, '#5fcf3a'); rr(g, 21, 14, 6, 4, 1); fillStroke(g, '#8e9ac8', 1.5); }) },
  { name: 'pk3', w: 48, h: 48, draw: pickup('#22d3ee', (g) => { g.beginPath(); g.moveTo(24, 11); g.lineTo(35, 15); g.lineTo(35, 25); g.quadraticCurveTo(34, 33, 24, 38); g.quadraticCurveTo(14, 33, 13, 25); g.lineTo(13, 15); g.closePath(); fillStroke(g, '#bff6ff'); g.beginPath(); g.moveTo(24, 15); g.lineTo(24, 34); g.lineWidth = 3; g.strokeStyle = '#22d3ee'; g.stroke(); }) },
  { name: 'pk4', w: 48, h: 48, draw: pickup('#ffd54a', (g) => { rr(g, 9, 12, 30, 26, 3); fillStroke(g, '#56628f'); g.fillStyle = '#ffd54a'; g.fillRect(10, 21, 28, 4); g.fillRect(21, 13, 6, 24); }) },
  // The rocket crate: same box, hazard orange.
  { name: 'pk4r', w: 48, h: 48, draw: pickup('#ff7a45', (g) => { rr(g, 9, 12, 30, 26, 3); fillStroke(g, '#56628f'); g.fillStyle = '#ff7a45'; g.fillRect(10, 21, 28, 4); g.fillRect(21, 13, 6, 24); }) },
  { name: 'rocket', w: 22, h: 10, draw: (g) => { rr(g, 4, 2, 14, 6, 2); fillStroke(g, '#e6ecff', 1.5); g.beginPath(); g.moveTo(18, 2); g.lineTo(22, 5); g.lineTo(18, 8); g.closePath(); fillStroke(g, '#ff4d6d', 1.5); g.beginPath(); g.moveTo(4, 2); g.lineTo(0, 0); g.lineTo(1, 5); g.lineTo(0, 10); g.lineTo(4, 8); g.closePath(); fillStroke(g, '#8e9ac8', 1.2); } },
  { name: 'chute', w: 64, h: 44, draw: (g, w) => { g.beginPath(); g.moveTo(3, 20); g.quadraticCurveTo(w / 2, -14, w - 3, 20); g.closePath(); fillStroke(g, '#ff7a45'); g.strokeStyle = 'rgba(238,242,255,0.75)'; g.lineWidth = 1; g.beginPath(); g.moveTo(3, 20); g.lineTo(w / 2, 43); g.lineTo(w - 3, 20); g.moveTo(w / 2, 6); g.lineTo(w / 2, 43); g.stroke(); } },

  // ---------- UI icons ----------
  { name: 'skull', w: 16, h: 16, draw: (g) => { g.beginPath(); g.arc(8, 7, 6, 0, Math.PI * 2); g.fillStyle = '#e6ecff'; g.fill(); g.fillRect(5, 11, 6, 4); g.fillStyle = OUTLINE; g.fillRect(4.5, 5, 3, 3); g.fillRect(8.5, 5, 3, 3); } },
  { name: 'crownIcon', w: 18, h: 12, draw: crown },
];
WEAPON_DRAW.forEach((draw, i) => PARTS.push({ name: `w${i}`, w: WEAPON_SIZE[i][0], h: WEAPON_SIZE[i][1], draw }));

// ---------- Wearables (see shared/cosmetics.ts; index 0 of each slot is the bare soldier) ----------
// Hats sit on the helmet (anchor bottom centre), glasses replace the visor, suits lie over the
// torso, boots hang from each leg and medals pin to the chest. All face right, like the body.
const HAT_W = 26;
const HAT_H = 20;
const HATS: Draw[] = [
  () => {},
  // Cap
  (g) => { g.beginPath(); g.moveTo(4, 17); g.quadraticCurveTo(5, 6, 13, 6); g.quadraticCurveTo(21, 6, 21, 17); g.closePath(); fillStroke(g, '#ff4d6d', 1.5); rr(g, 15, 14, 10, 4, 2); fillStroke(g, '#c2324e', 1.5); g.fillStyle = '#ffffff'; g.fillRect(11, 8, 4, 2); },
  // Beanie
  (g) => { g.beginPath(); g.moveTo(3, 17); g.quadraticCurveTo(3, 5, 13, 5); g.quadraticCurveTo(23, 5, 23, 17); g.closePath(); fillStroke(g, '#7c5cff', 1.5); rr(g, 2, 13, 22, 5, 2); fillStroke(g, '#5b3fd6', 1.5); g.beginPath(); g.arc(13, 4, 3, 0, Math.PI * 2); fillStroke(g, '#e6ecff', 1.2); },
  // Headphones: the band arcs over the helmet and the cups sit on its sides (see HAT_ANCHOR_Y)
  (g) => { g.beginPath(); g.arc(13, 13, 10, Math.PI, 0); g.lineWidth = 3; g.strokeStyle = OUTLINE; g.stroke(); g.lineWidth = 1.6; g.strokeStyle = '#cfd8ff'; g.stroke(); rr(g, 0, 10, 6, 9, 2); fillStroke(g, '#22d3ee', 1.4); rr(g, 20, 10, 6, 9, 2); fillStroke(g, '#22d3ee', 1.4); },
  (g) => { g.beginPath(); g.moveTo(6, 18); for (let i = 0; i < 5; i++) { g.lineTo(7 + i * 3.4, 4 + (i % 2) * 3); g.lineTo(9 + i * 3.4, 15); } g.lineTo(23, 18); g.closePath(); fillStroke(g, '#7cff4f', 1.4); },
  // Top hat
  (g) => { rr(g, 7, 1, 13, 15, 1.5); fillStroke(g, '#1b2033', 1.5); g.fillStyle = '#ff4d6d'; g.fillRect(8, 11, 11, 3); rr(g, 2, 15, 23, 4, 2); fillStroke(g, '#1b2033', 1.5); },
  // Horns
  (g) => { const horn = (dir: number, x: number) => { g.beginPath(); g.moveTo(x, 18); g.quadraticCurveTo(x + dir * 2, 6, x + dir * 9, 2); g.quadraticCurveTo(x + dir * 5, 10, x + dir * 6, 18); g.closePath(); fillStroke(g, '#f1e3c6', 1.4); }; horn(-1, 9); horn(1, 17); },
  // Antenna
  (g) => { g.strokeStyle = OUTLINE; g.lineWidth = 3; g.beginPath(); g.moveTo(13, 19); g.lineTo(15, 6); g.stroke(); g.strokeStyle = '#cfd8ff'; g.lineWidth = 1.4; g.stroke(); g.beginPath(); g.arc(15, 5, 4, 0, Math.PI * 2); fillStroke(g, '#ffd54a', 1.4); g.fillStyle = '#ffffff'; g.fillRect(13.5, 3, 2, 2); },
  // Halo
  (g) => { g.beginPath(); g.ellipse(13, 5, 10, 3.2, 0, 0, Math.PI * 2); g.lineWidth = 4.5; g.strokeStyle = OUTLINE; g.stroke(); g.lineWidth = 2.6; g.strokeStyle = '#ffe58a'; g.stroke(); },
  // Crest
  (g) => { g.beginPath(); g.moveTo(5, 19); g.quadraticCurveTo(2, 8, 10, 1); g.quadraticCurveTo(10, 8, 14, 9); g.quadraticCurveTo(16, 3, 21, 2); g.quadraticCurveTo(19, 10, 23, 19); g.closePath(); fillStroke(g, '#ff6fd8', 1.4); g.beginPath(); g.moveTo(9, 18); g.quadraticCurveTo(9, 11, 12, 8); g.quadraticCurveTo(14, 13, 19, 18); g.closePath(); g.fillStyle = '#ffd54a'; g.fill(); },
];
/** The visor is 12 wide; glasses stay inside the helmet's front the same way. */
const EYES_W = 12;
const EYES_H = 9;
const EYES: Draw[] = [
  () => {},
  // Round specs
  (g) => { for (const x of [3.2, 8.8]) { g.beginPath(); g.arc(x, 4.5, 2.6, 0, Math.PI * 2); g.fillStyle = 'rgba(191,246,255,0.75)'; g.fill(); g.lineWidth = 1.4; g.strokeStyle = OUTLINE; g.stroke(); } },
  // Goggles
  (g) => { rr(g, 0.5, 2, 11, 5.5, 2.6); fillStroke(g, '#ff9f45', 1.4); g.fillStyle = 'rgba(255,255,255,0.8)'; g.fillRect(2.5, 3.4, 2.5, 1.4); g.fillRect(7, 3.4, 2.5, 1.4); },
  // Cyclops
  (g) => { rr(g, 0.5, 1.5, 11, 6, 3); fillStroke(g, '#ff3b5c', 1.4); g.fillStyle = '#ffd1dc'; g.fillRect(3.5, 3, 5, 1.5); },
  // Shades
  (g) => { g.beginPath(); g.moveTo(0.5, 2); g.lineTo(11.5, 2); g.lineTo(10.5, 7); g.lineTo(1.5, 6.5); g.closePath(); fillStroke(g, '#11141f', 1.3); g.fillStyle = 'rgba(255,255,255,0.7)'; g.fillRect(7, 3, 2.5, 1.2); },
  // Star specs
  (g) => { for (const x of [3, 9]) { g.beginPath(); for (let i = 0; i < 10; i++) { const r = i % 2 ? 1.3 : 3; const a = -Math.PI / 2 + (i * Math.PI) / 5; g.lineTo(x + Math.cos(a) * r, 4.6 + Math.sin(a) * r); } g.closePath(); fillStroke(g, '#f472b6', 1.1); } },
  // Laser eye
  (g) => { rr(g, 0.5, 2.5, 8.5, 4, 2); fillStroke(g, '#2a0a12', 1.3); g.fillStyle = '#ff3b5c'; g.fillRect(2, 3.6, 5.5, 1.8); g.fillStyle = 'rgba(255,59,92,0.6)'; g.fillRect(9, 3.9, 3, 1.2); },
];
// The helmet covers the top of the torso and the arm its middle, so patterns sit low and bold.
const SUITS: Draw[] = [
  () => {},
  // Stripes
  (g) => { g.fillStyle = 'rgba(11,16,32,0.5)'; for (const y of [13, 18, 23]) g.fillRect(0, y, 20, 2.5); },
  // Chevron
  (g) => { g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 2.2; g.lineJoin = 'round'; for (const y of [13, 18]) { g.beginPath(); g.moveTo(3, y); g.lineTo(10, y + 4.5); g.lineTo(17, y); g.stroke(); } },
  // Camo
  (g) => { for (const [x, y, rx, ry, c] of [[5, 14, 4.5, 2.6, 'rgba(32,64,26,0.6)'], [14, 17, 5, 3, 'rgba(32,64,26,0.6)'], [6, 21, 4, 2.6, 'rgba(110,84,40,0.6)'], [13, 23, 4, 2.4, 'rgba(18,30,14,0.6)'], [11, 12, 3, 1.8, 'rgba(110,84,40,0.6)']] as [number, number, number, number, string][]) { g.fillStyle = c; g.beginPath(); g.ellipse(x, y, rx, ry, 0.35, 0, Math.PI * 2); g.fill(); } },
  // Circuit
  (g) => { g.strokeStyle = 'rgba(11,16,32,0.7)'; g.lineWidth = 1.6; g.beginPath(); g.moveTo(3, 12); g.lineTo(3, 18); g.lineTo(9, 18); g.lineTo(9, 24); g.moveTo(17, 13); g.lineTo(13, 13); g.lineTo(13, 21); g.lineTo(16, 21); g.stroke(); g.fillStyle = '#ffd54a'; for (const [x, y] of [[3, 12], [9, 24], [17, 13], [16, 21]]) { g.beginPath(); g.arc(x, y, 1.5, 0, Math.PI * 2); g.fill(); } },
  // Hazard
  (g) => { g.fillStyle = '#ffd54a'; g.fillRect(0, 14, 20, 7); g.fillStyle = '#11141f'; for (let x = -6; x < 22; x += 5) { g.beginPath(); g.moveTo(x, 21); g.lineTo(x + 2.5, 21); g.lineTo(x + 9.5, 14); g.lineTo(x + 7, 14); g.closePath(); g.fill(); } },
  // Gilded: a gold belt, buckle and hem
  (g) => { g.fillStyle = '#ffd54a'; g.fillRect(0, 16, 20, 3); g.fillRect(0, 23, 20, 2); g.fillStyle = '#fff1b0'; g.fillRect(8.5, 15.5, 3, 4); g.fillStyle = 'rgba(11,16,32,0.6)'; g.fillRect(9.4, 16.6, 1.2, 1.8); },
  // Starfield: night sky over the suit, the player's colour still showing through
  (g) => { g.fillStyle = 'rgba(14,18,48,0.62)'; g.fillRect(0, 0, 20, 26); g.fillStyle = '#ffffff'; for (const [x, y, r] of [[4, 14, 1], [15, 13, 1.1], [8, 18, 0.8], [13, 20, 1.2], [5, 23, 0.9], [16, 24, 0.8], [10, 24, 0.7]]) { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); } g.fillStyle = '#ff6fd8'; g.beginPath(); g.arc(11, 15.5, 1.3, 0, Math.PI * 2); g.fill(); },
];
const BOOTS: Draw[] = [
  () => {},
  // Sneakers
  (g) => { rr(g, 1, 1, 9, 5, 2); fillStroke(g, '#ff4d6d', 1.3); g.fillStyle = '#ffffff'; g.fillRect(1.5, 4.5, 8, 1.6); },
  // Hi-tops
  (g) => { rr(g, 1, 0, 8, 7, 2); fillStroke(g, '#2dd4bf', 1.3); g.fillStyle = '#ffffff'; g.fillRect(1.5, 5.4, 7, 1.4); },
  // Spurs
  (g) => { rr(g, 1, 0, 8, 6.5, 2); fillStroke(g, '#8b5a2b', 1.3); g.beginPath(); g.arc(1, 4, 1.8, 0, Math.PI * 2); g.fillStyle = '#ffd54a'; g.fill(); },
  // Gold boots
  (g) => { rr(g, 1, 0, 8, 7, 2); fillStroke(g, '#ffd54a', 1.3); g.fillStyle = '#fff1b0'; g.fillRect(3, 1.5, 2, 3); },
  // Jet boots
  (g) => { rr(g, 1, 0, 8, 6, 2); fillStroke(g, '#56628f', 1.3); g.fillStyle = '#ff9f45'; g.fillRect(2, 5.2, 6, 1.8); },
];
const MEDAL_COLORS = ['#d08b57', '#c5cde6', '#ffc94a', '#5ee8d0', '#7fb4ff', '#ff6fd8'];
const medal = (color: string): Draw => (g) => { g.fillStyle = '#3d8bff'; g.beginPath(); g.moveTo(2, 0); g.lineTo(9, 0); g.lineTo(7.5, 5.5); g.lineTo(3.5, 5.5); g.closePath(); g.fill(); g.lineWidth = 1; g.strokeStyle = OUTLINE; g.stroke(); g.beginPath(); g.arc(5.5, 9.5, 4, 0, Math.PI * 2); fillStroke(g, color, 1.3); g.fillStyle = 'rgba(255,255,255,0.7)'; g.fillRect(4, 7.6, 2, 1.4); };
HATS.forEach((draw, i) => i && PARTS.push({ name: `hat${i}`, w: HAT_W, h: HAT_H, draw }));
EYES.forEach((draw, i) => i && PARTS.push({ name: `eyes${i}`, w: EYES_W, h: EYES_H, draw }));
SUITS.forEach((draw, i) => i && PARTS.push({ name: `suit${i}`, w: 20, h: 26, draw: (g, w, h) => { rr(g, 1, 1, 18, 24, 8); g.save(); g.clip(); draw(g, w, h); g.restore(); } }));
BOOTS.forEach((draw, i) => i && PARTS.push({ name: `boot${i}`, w: 10, h: 7, draw }));
MEDAL_COLORS.forEach((c, i) => PARTS.push({ name: `medal${i + 1}`, w: 11, h: 14, draw: medal(c) }));

/** Where each hat hangs from its anchor: most sit on the helmet, headphones wrap round it. */
export const HAT_ANCHOR_Y = HATS.map((_, i) => (i === 3 ? 0.65 : 1));

/** Draw one atlas part into a 2D context (for DOM previews). */
export function drawPart(g: CanvasRenderingContext2D, name: string, x: number, y: number, ax = 0.5, ay = 0.5, flipX = false): void {
  const p = PARTS.find((q) => q.name === name);
  if (!p) return;
  g.save();
  g.translate(x, y);
  if (flipX) g.scale(-1, 1);
  g.translate(-p.w * ax, -p.h * ay);
  p.draw(g, p.w, p.h);
  g.restore();
}

function flame(variant: number): Draw {
  return (g, w, h) => {
    const len = h * (0.7 + variant * 0.15);
    const grad = g.createLinearGradient(0, 0, 0, len);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.35, '#ffd54a');
    grad.addColorStop(1, 'rgba(255,90,40,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(1, 0);
    g.quadraticCurveTo(w / 2 + (variant - 1) * 2, len * 1.1, w - 1, 0);
    g.closePath();
    g.fill();
  };
}
function crown(g: CanvasRenderingContext2D) {
  g.beginPath();
  g.moveTo(1, 11); g.lineTo(1, 3); g.lineTo(5, 7); g.lineTo(9, 1); g.lineTo(13, 7); g.lineTo(17, 3); g.lineTo(17, 11); g.closePath();
  g.fillStyle = '#ffd54a';
  g.fill();
  g.lineWidth = 1.5;
  g.strokeStyle = OUTLINE;
  g.stroke();
}
function pickup(glow: string, icon: (g: CanvasRenderingContext2D) => void): Draw {
  return (g, w, h) => {
    radial(g, w, h, [[0, glow + 'aa'], [0.5, glow + '44'], [1, glow + '00']]);
    icon(g);
  };
}

export interface Atlas {
  tex: Record<string, Texture>;
  /** PNG data URL of one part, for DOM icons (kill feed, HUD). */
  iconURL(name: string, scale?: number): string;
}

/** Draw and pack every part, upload once, and return named textures. */
export function buildAtlas(): Atlas {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_SIZE * RES;
  canvas.height = ATLAS_SIZE * RES;
  const g = canvas.getContext('2d')!;

  // Shelf packer: place parts left to right; start a new shelf when the row is full.
  const sorted = [...PARTS].sort((a, b) => b.h - a.h);
  const frames: Record<string, Rectangle> = {};
  let x = 0, y = 0, shelfH = 0;
  for (const p of sorted) {
    if (x + p.w + PAD > ATLAS_SIZE) { x = 0; y += shelfH + PAD; shelfH = 0; }
    if (y + p.h > ATLAS_SIZE) throw new Error('Atlas overflow');
    g.save();
    g.scale(RES, RES);
    g.translate(x, y);
    g.beginPath();
    g.rect(0, 0, p.w, p.h);
    g.clip();
    p.draw(g, p.w, p.h);
    g.restore();
    frames[p.name] = new Rectangle(x, y, p.w, p.h);
    x += p.w + PAD;
    shelfH = Math.max(shelfH, p.h);
  }

  const source = new CanvasSource({ resource: canvas, resolution: RES, scaleMode: 'linear' });
  const tex: Record<string, Texture> = {};
  for (const name in frames) tex[name] = new Texture({ source, frame: frames[name] });

  const urlCache = new Map<string, string>();
  return {
    tex,
    iconURL(name, scale = 2) {
      const key = `${name}@${scale}`;
      const cached = urlCache.get(key);
      if (cached) return cached;
      const p = PARTS.find((q) => q.name === name)!;
      const c = document.createElement('canvas');
      c.width = p.w * scale;
      c.height = p.h * scale;
      const cg = c.getContext('2d')!;
      cg.scale(scale, scale);
      p.draw(cg, p.w, p.h);
      const url = c.toDataURL();
      urlCache.set(key, url);
      return url;
    },
  };
}
