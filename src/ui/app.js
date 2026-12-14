const params = new URLSearchParams(location.search);
const DEMO = params.has('demo');
const MINIMAL_DEMO = DEMO && params.get('minimal') === '1';
const HAS_HOST = !!(window.chrome && window.chrome.webview);

const $ = (id) => document.getElementById(id);
const post = (msg) => window.chrome?.webview?.postMessage(msg);

setTimeout(() => {
  try {
    post({
      action: 'jsError',
      text: 'vp ' + window.innerWidth + 'x' + window.innerHeight + ' dpr ' + (window.devicePixelRatio || 1) + ' scroll ' + document.documentElement.scrollWidth
    });
  } catch (_) {}
}, 1200);

window.onerror = (m, s, l, c) => {
  try { post({ action: 'jsError', text: String(m) + ' @' + l + ':' + c }); } catch (_) {}
};

/* ==================== Material You Color Engine ==================== */
function hexToRgb(hex) {
  const m = String(hex || '').trim().match(/^#?([0-9a-f]{6})$/i);
  if (!m) return { r: 124, g: 93, b: 255 };
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function rgbToHex(r, g, b) {
  const clamp = (x) => Math.max(0, Math.min(255, Math.round(x)));
  return '#' + [clamp(r), clamp(g), clamp(b)].map((v) => v.toString(16).padStart(2, '0')).join('');
}

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0, l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
  }
  return { h: h * 360, s: s * 100, l: l * 100 };
}

function hslToHex(h, s, l) {
  h = ((h % 360) + 360) % 360;
  s = Math.max(0, Math.min(100, s)) / 100;
  l = Math.max(0, Math.min(100, l)) / 100;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => {
    const k = (n + h / 30) % 12;
    return l - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
  };
  return rgbToHex(f(0) * 255, f(8) * 255, f(4) * 255);
}

function mixRgb(hexA, hexB, t) {
  const a = hexToRgb(hexA), b = hexToRgb(hexB);
  return rgbToHex(a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t);
}

function rgba(hex, alpha) {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r},${g},${b},${alpha})`;
}

let systemAccentHex = '#6669cc';
let themeMode = params.get('theme') || localStorage.getItem('jx-theme-mode') || 'auto';
let seedChoice = localStorage.getItem('jx-seed') || '#7c5dff';
let customSeedHex = localStorage.getItem('jx-custom-seed') || '#7c5dff';
let pureBlack = localStorage.getItem('jx-pure-black') === '1';
let compactMode = localStorage.getItem('jx-compact') === '1';
let railDefaultOpen = params.get('rail') === '1' || localStorage.getItem('jx-rail-open') === '1';
let ambientMotion = localStorage.getItem('jx-ambient') !== '0';
let hostHidden = false;

const AMBIENT_PRESET_SCENE = {
  '#7c5dff': 'violet',
  '#3b82f6': 'ocean',
  '#0ea5a0': 'jade',
  '#e05375': 'sakura',
  '#e59824': 'amber',
  '#3ba55d': 'forest',
};
const AMBIENT_SCENE_META = {
  violet: { label: '星云极光' },
  ocean:  { label: '深海涌波' },
  jade:   { label: '翡翠极光帘' },
  sakura: { label: '樱吹雪' },
  amber:  { label: '鎏金日曜' },
  forest: { label: '流萤秘境' },
};

function resolveAmbientScene(choice, hex) {
  const key = String(choice || '').trim().toLowerCase();
  if (AMBIENT_PRESET_SCENE[key]) return AMBIENT_PRESET_SCENE[key];
  const { r, g, b } = hexToRgb(hex);
  const { h, s } = rgbToHsl(r, g, b);
  if (s < 8) return 'violet';
  if (h >= 325 || h < 20) return 'sakura';
  if (h < 68) return 'amber';
  if (h < 155) return 'forest';
  if (h < 195) return 'jade';
  if (h < 248) return 'ocean';
  return 'violet';
}

/* ==================== Theme Ambient FX Engine v3 ==================== */
// 2026-12-08 v3：
//  · 质感：所有发光粒子改用预渲染精灵贴图（不再每帧每粒子 new 渐变），暗色下用 'lighter' 加色混合，光是真的会叠亮
//  · 层次：每个粒子带景深 z（远小暗慢 / 近大亮快），远的先画，配合指针视差
//  · 活力：鼠标视差、悬停 Hero 卡片能量上扬、流萤会被指针吸引、日曜镜头光晕跟随指针、切换主题时能量爆发
//  · 省电：聚焦 ~45fps、失焦 ~20fps；托盘 / 隐藏 / 关闭动效 / 系统减少动画时 0 帧
const ambientEngine = (() => {
  const TAU = Math.PI * 2;
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const bell = (p) => Math.sin(clamp(p, 0, 1) * Math.PI);
  const pick = (arr) => arr[(Math.random() * arr.length) | 0];

  // 每个场景一套手调 HSL 色板；自定义/系统色按与锚点色相的偏差整体旋转（±26°），保证配色和谐
  const SCENES = {
    violet: { anchor: 256,
      dark:  { a: [258, 92, 70], b: [292, 86, 70], c: [222, 92, 70], s: [265, 100, 93], w: [250, 70, 97] },
      light: { a: [258, 70, 56], b: [292, 62, 58], c: [222, 70, 56], s: [262, 78, 52], w: [258, 60, 46] } },
    ocean: { anchor: 214,
      dark:  { a: [206, 94, 62], b: [188, 92, 60], c: [228, 88, 66], s: [195, 100, 88], w: [200, 80, 96] },
      light: { a: [210, 80, 50], b: [192, 78, 44], c: [226, 72, 56], s: [200, 88, 44], w: [210, 70, 40] } },
    jade: { anchor: 174,
      dark:  { a: [160, 88, 58], b: [182, 90, 60], c: [282, 68, 68], s: [156, 100, 84], w: [170, 70, 95] },
      light: { a: [164, 74, 38], b: [184, 72, 40], c: [280, 48, 56], s: [164, 80, 34], w: [170, 60, 32] } },
    sakura: { anchor: 344,
      dark:  { a: [340, 92, 80], b: [350, 84, 68], c: [318, 70, 76], s: [345, 100, 92], w: [330, 85, 97] },
      light: { a: [342, 80, 70], b: [350, 72, 56], c: [320, 56, 64], s: [345, 82, 56], w: [340, 90, 95] } },
    amber: { anchor: 36,
      dark:  { a: [40, 98, 62], b: [24, 96, 58], c: [48, 100, 72], s: [46, 100, 86], w: [44, 100, 95] },
      light: { a: [36, 92, 48], b: [22, 88, 46], c: [44, 96, 50], s: [38, 96, 44], w: [32, 80, 40] } },
    forest: { anchor: 138,
      dark:  { a: [92, 88, 62], b: [142, 66, 50], c: [60, 94, 64], s: [78, 100, 84], w: [88, 90, 94] },
      light: { a: [100, 70, 38], b: [142, 58, 32], c: [56, 80, 40], s: [90, 80, 34], w: [100, 60, 28] } },
  };

  let stageEl = null, heroEl = null, clickEl = null, stageCtx = null, heroCtx = null, clickCtx = null, heroCard = null, workspaceEl = null;
  let stageW = 0, stageH = 0, heroW = 0, heroH = 0, clickW = 0, clickH = 0, clickDirty = false;
  let needsResize = true, rectDirty = true, stageRect = null, heroRect = null;
  let scene = '', seedHex = '#7c5dff', isLight = false, pal = {};
  let rafId = 0, lastDraw = 0, time = 0, energy = 0, hoverEnergy = 0;
  let runLevel = 0, runInited = false, prevRunTarget = false, wakeSurge = 0, pendingWakeStage = false, pendingWakeHero = false;
  let stageState = null, heroState = null;
  const clickBursts = [];
  const MAX_CLICKS = 12;
  const ptr = { sx: 0.5, sy: 0.5, tsx: 0.5, tsy: 0.5, hx: 0.5, hy: 0.5, thx: 0.5, thy: 0.5, inHero: false, active: false };
  const sprites = new Map();
  const rmq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

  /* ---------- 色板 ---------- */
  function rgbStr(h, s, l) { const { r, g, b } = hexToRgb(hslToHex(h, s, l)); return r + ',' + g + ',' + b; }
  function buildPalette() {
    const def = SCENES[scene] || SCENES.violet;
    const { r, g, b } = hexToRgb(seedHex);
    const { h } = rgbToHsl(r, g, b);
    const d = clamp(((h - def.anchor + 540) % 360) - 180, -26, 26);
    const src = isLight ? def.light : def.dark;
    const out = {};
    for (const k of Object.keys(src)) { const [hh, ss, ll] = src[k]; out[k] = rgbStr(hh + d, ss, ll); }
    return out;
  }

  /* ---------- 精灵贴图（一次绘制，反复 drawImage） ---------- */
  function makeCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  function sprite(kind, rgb, rgb2) {
    const key = kind + '|' + rgb + '|' + (rgb2 || '');
    let c = sprites.get(key);
    if (c) return c;
    if (sprites.size > 160) sprites.clear();
    if (kind === 'strip') c = buildStrip(rgb, rgb2);
    else if (kind === 'petal') c = buildPetal(rgb, rgb2);
    else if (kind === 'leaf') c = buildLeaf(rgb);
    else if (kind === 'flare') c = buildFlare(rgb);
    else {
      const S = kind === 'haze' ? 128 : 64, hs = S / 2;
      c = makeCanvas(S, S);
      const g = c.getContext('2d');
      const gr = g.createRadialGradient(hs, hs, 0, hs, hs, hs);
      if (kind === 'core') {
        gr.addColorStop(0, 'rgba(255,255,255,1)');
        gr.addColorStop(0.1, `rgba(${rgb},1)`);
        gr.addColorStop(0.3, `rgba(${rgb},0.34)`);
        gr.addColorStop(0.62, `rgba(${rgb},0.08)`);
        gr.addColorStop(1, `rgba(${rgb},0)`);
      } else if (kind === 'bokeh') {
        gr.addColorStop(0, `rgba(${rgb},0.30)`);
        gr.addColorStop(0.72, `rgba(${rgb},0.36)`);
        gr.addColorStop(0.9, `rgba(${rgb},0.58)`);
        gr.addColorStop(1, `rgba(${rgb},0)`);
      } else if (kind === 'haze') {
        gr.addColorStop(0, `rgba(${rgb},1)`);
        gr.addColorStop(0.3, `rgba(${rgb},0.5)`);
        gr.addColorStop(0.62, `rgba(${rgb},0.14)`);
        gr.addColorStop(1, `rgba(${rgb},0)`);
      } else {
        gr.addColorStop(0, `rgba(${rgb},1)`);
        gr.addColorStop(0.22, `rgba(${rgb},0.6)`);
        gr.addColorStop(0.55, `rgba(${rgb},0.16)`);
        gr.addColorStop(1, `rgba(${rgb},0)`);
      }
      g.fillStyle = gr;
      g.fillRect(0, 0, S, S);
    }
    sprites.set(key, c);
    return c;
  }
  function buildStrip(edge, tint) {
    // 竖向极光条：下缘最亮、向上渐隐，顶端带一抹异色（真实极光上缘的紫粉）
    const c = makeCanvas(4, 256), g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0, `rgba(${tint},0)`);
    gr.addColorStop(0.3, `rgba(${tint},0.22)`);
    gr.addColorStop(0.64, `rgba(${edge},0.45)`);
    gr.addColorStop(0.91, `rgba(${edge},1)`);
    gr.addColorStop(1, `rgba(${edge},0)`);
    g.fillStyle = gr;
    g.fillRect(0, 0, 4, 256);
    return c;
  }
  function buildPetal(tip, base) {
    const S = 64, c = makeCanvas(S, S), g = c.getContext('2d');
    g.translate(S / 2, S / 2);
    const s = 26;
    g.beginPath();
    g.moveTo(0, s);
    g.bezierCurveTo(-s * 0.95, s * 0.45, -s * 0.9, -s * 0.62, -s * 0.2, -s * 0.92);
    g.quadraticCurveTo(-s * 0.06, -s * 0.7, 0, -s * 0.64);
    g.quadraticCurveTo(s * 0.06, -s * 0.7, s * 0.2, -s * 0.92);
    g.bezierCurveTo(s * 0.9, -s * 0.62, s * 0.95, s * 0.45, 0, s);
    g.closePath();
    const lg = g.createLinearGradient(0, s, 0, -s);
    lg.addColorStop(0, `rgba(${base},1)`);
    lg.addColorStop(0.55, `rgba(${tip},0.96)`);
    lg.addColorStop(1, `rgba(${tip},0.9)`);
    g.fillStyle = lg;
    g.fill();
    const hg = g.createRadialGradient(-s * 0.22, -s * 0.15, 0, -s * 0.22, -s * 0.15, s * 0.75);
    hg.addColorStop(0, 'rgba(255,255,255,0.5)');
    hg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = hg;
    g.fill();
    g.strokeStyle = `rgba(${base},0.5)`;
    g.lineWidth = 1.1;
    g.beginPath();
    g.moveTo(0, s * 0.85);
    g.quadraticCurveTo(s * 0.06, 0, 0, -s * 0.52);
    g.stroke();
    return c;
  }
  function buildLeaf(rgb) {
    const S = 48, c = makeCanvas(S, S), g = c.getContext('2d');
    g.translate(S / 2, S / 2);
    const s = 20;
    g.beginPath();
    g.moveTo(0, -s);
    g.quadraticCurveTo(s * 0.78, -s * 0.2, 0, s);
    g.quadraticCurveTo(-s * 0.78, -s * 0.2, 0, -s);
    g.closePath();
    g.fillStyle = `rgba(${rgb},0.92)`;
    g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.22)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, -s * 0.85);
    g.lineTo(0, s * 0.9);
    g.stroke();
    return c;
  }
  function buildFlare(rgb) {
    const S = 128, hs = S / 2, c = makeCanvas(S, S), g = c.getContext('2d');
    const hz = g.createLinearGradient(0, 0, S, 0);
    hz.addColorStop(0, `rgba(${rgb},0)`); hz.addColorStop(0.5, `rgba(${rgb},1)`); hz.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = hz; g.fillRect(0, hs - 1, S, 2);
    const vt = g.createLinearGradient(0, 0, 0, S);
    vt.addColorStop(0, `rgba(${rgb},0)`); vt.addColorStop(0.5, `rgba(${rgb},1)`); vt.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = vt; g.fillRect(hs - 1, 0, 2, S);
    return c;
  }
  function blit(ctx, spr, x, y, r, a) {
    if (a <= 0.004 || r <= 0.25) return;
    ctx.globalAlpha = a > 1 ? 1 : a;
    ctx.drawImage(spr, x - r, y - r, r * 2, r * 2);
  }
  function blitE(ctx, spr, x, y, rx, ry, a) {
    if (a <= 0.004) return;
    ctx.globalAlpha = a > 1 ? 1 : a;
    ctx.drawImage(spr, x - rx, y - ry, rx * 2, ry * 2);
  }

  /* ---------- 粒子工厂 ---------- */
  function newMeteor(w, h, hero) {
    const ang = rand(2.42, 2.72);
    const spd = hero ? rand(260, 380) : rand(380, 620);
    return {
      x: rand(w * 0.35, w * 1.08), y: rand(-h * 0.05, h * 0.38),
      vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd,
      len: hero ? rand(55, 95) : rand(90, 170), wd: hero ? rand(1.2, 1.8) : rand(1.4, 2.2),
      age: 0, life: hero ? rand(0.6, 0.9) : rand(0.75, 1.15),
    };
  }
  function newBubble(hero, scatter, z = Math.pow(Math.random(), 1.3)) {
    return {
      x: Math.random(), y: scatter ? Math.random() * 1.1 : 1.05, z,
      r: lerp(1.2, hero ? 4.4 : 6.8, z), vy: lerp(12, 42, z),
      wob: rand(1.2, 2.6), ph: rand(0, TAU), drift: rand(3, 12),
    };
  }
  function newPetal(hero, scatter, z = Math.pow(Math.random(), 1.2)) {
    const fromLeft = !scatter && Math.random() < 0.35;
    return {
      x: scatter ? rand(-0.05, 1.05) : fromLeft ? -0.06 : rand(-0.1, 0.9),
      y: scatter ? rand(-0.05, 1.05) : fromLeft ? rand(-0.05, 0.7) : -0.08,
      z, size: lerp(3.6, hero ? 8.5 : 11.5, z),
      vx: lerp(8, 22, z), vy: lerp(12, 34, z),
      rot: rand(0, TAU), vr: rand(-1.3, 1.3), tum: rand(0, TAU), vt: rand(1.4, 3.0),
      sway: rand(8, 24), ph: rand(0, TAU), deep: Math.random() < 0.45,
    };
  }
  function newEmber(scatter) {
    return {
      x: rand(0.05, 0.95), y: scatter ? rand(0.3, 1.05) : 1.04,
      vy: rand(0.03, 0.07), r: rand(0.8, 1.8),
      age: scatter ? rand(0, 4) : 0, life: rand(4, 8), ph: rand(0, TAU),
    };
  }
  function newFly(hero) {
    const z = Math.random();
    return {
      x: rand(0.05, 0.95), y: rand(0.1, 0.92), vx: 0, vy: 0,
      tx: rand(0.05, 0.95), ty: rand(0.1, 0.92), z,
      period: rand(2.4, 4.6), phase: Math.random(),
      r: lerp(1.1, hero ? 2.2 : 2.7, z), k: Math.random() < 0.6 ? 'a' : 'c', vmax: rand(0.02, 0.05),
    };
  }
  function newLeaf(scatter) {
    return {
      x: Math.random(), y: scatter ? Math.random() : -0.06,
      vy: rand(0.02, 0.045), vx: rand(0.005, 0.018),
      rot: rand(0, TAU), vr: rand(-0.8, 0.8), tum: rand(0, TAU), vt: rand(1, 2.2),
      size: rand(5, 9), ph: rand(0, TAU),
    };
  }
  function slotVis(idx, total, minCnt, r) {
    const active = lerp(minCnt, total, clamp(r, 0, 1));
    return clamp(active - idx, 0, 1);
  }
  function drawBubbles(ctx, arr, w, h, f, recycle, minCnt = 0) {
    for (let i = arr.length - 1; i >= 0; i--) {
      const b = arr[i];
      b.y -= (b.vy * f.dt) / Math.max(120, h);
      if (b.y < -0.05) {
        if (recycle) Object.assign(b, newBubble(f.hero, false, b.z));
        else arr.splice(i, 1);
        continue;
      }
      const vis = recycle ? slotVis(i, arr.length, minCnt, f.r) : 1;
      if (vis <= 0.01) continue;
      const edge = clamp((1.05 - b.y) / 0.14, 0, 1) * clamp((b.y + 0.02) / 0.16, 0, 1);
      const x = (b.x - f.px * 0.04 * b.z) * w + Math.sin(f.t * b.wob + b.ph) * b.drift;
      const y = (b.y - f.py * 0.04 * b.z) * h;
      const wob = Math.sin(f.t * b.wob * 2.2 + b.ph) * 0.09;
      const rx = b.r * (1 + wob), ry = b.r * (1 - wob);
      const a = edge * lerp(0.35, 0.85, b.z) * f.m * vis;
      ctx.globalAlpha = a * 0.16;
      ctx.fillStyle = `rgb(${pal.a})`;
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = a * 0.62;
      ctx.strokeStyle = `rgb(${pal.s})`;
      ctx.lineWidth = b.z > 0.6 ? 1.1 : 0.8;
      ctx.stroke();
      blit(ctx, sprite('core', pal.w), x - rx * 0.38, y - ry * 0.4, Math.max(1.2, b.r * 0.55), a * 0.85);
    }
  }

  /* ---------- 六个场景 ---------- */
  const IMPL = {
    // 紫罗兰 · 星云极光：关闭时静谧深空微星；开启后星云铺开、划过流星
    violet: {
      init(hero) {
        return {
          nebula: ['a', 'b', 'c'].map((k) => ({ k, ox: rand(0.18, 0.82), oy: rand(0.15, 0.85), ax: rand(0.08, 0.16), ay: rand(0.06, 0.12), fx: rand(0.05, 0.1), fy: rand(0.04, 0.08), ph: rand(0, TAU), r: rand(0.42, 0.6) })),
          stars: Array.from({ length: hero ? 28 : 72 }, () => {
            const z = Math.pow(Math.random(), 1.7);
            return { x: Math.random(), y: Math.random(), z, r: lerp(0.45, hero ? 1.5 : 1.9, z), tw: rand(0.5, 2.0), ph: rand(0, TAU), flare: z > 0.78 && Math.random() < 0.55, tint: Math.random() < 0.28 };
          }),
          meteors: [],
          next: rand(0.8, 2.6),
        };
      },
      onWake(st, w, h, hero) {
        const cnt = hero ? 2 : 3;
        for (let i = 0; i < cnt; i++) {
          const m = newMeteor(w, h, hero);
          m.age = -i * 0.18;
          st.meteors.push(m);
        }
        st.next = rand(1.6, 3.2);
      },
      draw(ctx, st, w, h, f) {
        const M = Math.max(w, h);
        const nebVis = lerp(0.06, 1.0 + f.w * 0.45, f.r);
        const nebRad = lerp(0.60, 1.0 + f.w * 0.18, f.r);
        ctx.globalCompositeOperation = f.A;
        const hz = f.L ? 0.1 : 0.15;
        for (const n of st.nebula) {
          const x = (n.ox + Math.sin(f.t * n.fx + n.ph) * n.ax - f.px * 0.05) * w;
          const y = (n.oy + Math.cos(f.t * n.fy + n.ph) * n.ay - f.py * 0.05) * h;
          blit(ctx, sprite('haze', pal[n.k]), x, y, n.r * M * nebRad, hz * nebVis * (0.82 + 0.18 * Math.sin(f.t * 0.27 + n.ph)) * (1 + f.e * 0.4));
        }
        const drift = f.dt * 0.006;
        const starVis = lerp(0.58, 1.0, f.r);
        const flareVis = lerp(0.16, 1.0 + f.w * 0.4, f.r);
        for (const s of st.stars) {
          s.x -= drift * (0.25 + s.z);
          if (s.x < -0.03) { s.x = 1.03; s.y = Math.random(); }
          const x = (s.x - f.px * 0.035 * s.z) * w;
          const y = (s.y - f.py * 0.035 * s.z) * h;
          const tw = Math.pow(0.5 + 0.5 * Math.sin(f.t * s.tw * 1.6 + s.ph), 2.4);
          const a = (0.22 + 0.78 * tw) * lerp(0.32, 1, s.z) * f.m * starVis * (1 + f.e * 0.3);
          blit(ctx, sprite('core', s.tint ? pal.b : pal.s), x, y, s.r * 4.4, a);
          if (s.flare && tw > 0.3) blit(ctx, sprite('flare', pal.w), x, y, s.r * (8 + 12 * tw), a * 0.7 * flareVis);
        }
        if (f.r >= 0.45) {
          st.next -= f.dt * (1 + f.e * 5);
          if (st.next <= 0) {
            st.meteors.push(newMeteor(w, h, f.hero));
            st.next = f.hero ? rand(2.8, 5.5) : rand(2.0, 4.6);
          }
        }
        for (let i = st.meteors.length - 1; i >= 0; i--) {
          const m = st.meteors[i];
          m.age += f.dt;
          if (m.age < 0) continue;
          const p = m.age / m.life;
          if (p >= 1) { st.meteors.splice(i, 1); continue; }
          m.x += m.vx * f.dt;
          m.y += m.vy * f.dt;
          const fade = bell(p) * f.m * clamp(lerp(0.25, 1.15, f.r), 0, 1);
          const sp = Math.hypot(m.vx, m.vy) || 1;
          const tl = m.len * (0.4 + 0.6 * Math.min(1, p * 3));
          const tx = m.x - (m.vx / sp) * tl, ty = m.y - (m.vy / sp) * tl;
          const gr = ctx.createLinearGradient(m.x, m.y, tx, ty);
          gr.addColorStop(0, `rgba(${pal.w},${0.95 * fade})`);
          gr.addColorStop(0.25, `rgba(${pal.s},${0.55 * fade})`);
          gr.addColorStop(1, `rgba(${pal.a},0)`);
          ctx.globalAlpha = 1;
          ctx.strokeStyle = gr;
          ctx.lineWidth = m.wd;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(m.x, m.y);
          ctx.lineTo(tx, ty);
          ctx.stroke();
          blit(ctx, sprite('core', pal.s), m.x, m.y, m.wd * 5, fade);
        }
      },
    },

    // 海鲸蓝 · 深海涌波：关闭时浪幅压平如镜面、水柱收暗、只剩零星微泡；开启瞬间浪涌抬升、丁达尔光束亮起、气泡成群上浮
    ocean: {
      init(hero) {
        const ns = hero ? 3 : 5;
        return {
          shafts: Array.from({ length: ns }, (_, i) => ({ x: (i + 0.5) / ns + rand(-0.05, 0.05), wd: rand(0.04, 0.09), skew: rand(0.12, 0.24), ph: rand(0, TAU), sp: rand(0.16, 0.34), k: i % 2 ? 'a' : 'b' })),
          bubbles: Array.from({ length: hero ? 16 : 34 }, () => newBubble(hero, true)),
          snow: Array.from({ length: hero ? 14 : 34 }, () => ({ x: Math.random(), y: Math.random(), z: Math.random(), ph: rand(0, TAU), vy: rand(0.004, 0.014) })),
          stream: [],
          nextStream: rand(1.5, 4),
        };
      },
      onWake(st, w, h, hero) {
        const clusters = hero ? 2 : 3;
        for (let c = 0; c < clusters; c++) {
          const sx = lerp(0.18, 0.84, (c + Math.random() * 0.5) / clusters);
          const cnt = hero ? 5 : 7;
          for (let i = 0; i < cnt; i++) {
            const b = newBubble(hero, false, rand(0.55, 0.96));
            b.x = sx + rand(-0.016, 0.016);
            b.y = 1.03 + i * 0.04 + c * 0.05;
            b.r = rand(1.4, hero ? 3.2 : 4.0);
            b.vy = rand(65, 105);
            st.stream.push(b);
          }
        }
        st.nextStream = rand(1.8, 3.6);
      },
      draw(ctx, st, w, h, f) {
        const shaftVis = lerp(0.06, 1.0 + f.w * 0.55, f.r);
        const surfVis = lerp(0.28, 1.0 + f.w * 0.45, f.r);
        ctx.globalCompositeOperation = f.A;
        blitE(ctx, sprite('haze', pal.b), w * (0.5 - f.px * 0.06), -h * 0.06, w * 0.75, h * (f.hero ? 0.5 : 0.36), (f.L ? 0.12 : 0.17) * surfVis * (0.9 + 0.1 * Math.sin(f.t * 0.4)) * (1 + f.e * 0.3));
        const grads = {};
        for (const k of ['a', 'b']) {
          const g = ctx.createLinearGradient(0, 0, 0, h);
          g.addColorStop(0, `rgba(${pal[k]},0.9)`);
          g.addColorStop(0.5, `rgba(${pal[k]},0.22)`);
          g.addColorStop(1, `rgba(${pal[k]},0)`);
          grads[k] = g;
        }
        for (const s of st.shafts) {
          const sway = Math.sin(f.t * s.sp + s.ph) * 0.035 - f.px * 0.04;
          const xt = (s.x + sway) * w, xb = xt + s.skew * w, hw = s.wd * w;
          ctx.globalAlpha = (f.L ? 0.07 : 0.085) * shaftVis * (0.45 + 0.55 * (0.5 + 0.5 * Math.sin(f.t * s.sp * 1.7 + s.ph * 2))) * (1 + f.e * 0.45);
          ctx.fillStyle = grads[s.k];
          ctx.beginPath();
          ctx.moveTo(xt - hw * 0.35, 0);
          ctx.lineTo(xt + hw * 0.35, 0);
          ctx.lineTo(xb + hw * 1.2, h);
          ctx.lineTo(xb - hw * 1.2, h);
          ctx.closePath();
          ctx.fill();
        }
        ctx.lineWidth = 1.1;
        ctx.strokeStyle = `rgb(${pal.s})`;
        const lines = f.hero ? 3 : 5, depth = f.hero ? 0.4 : 0.3;
        const cAmp = lerp(0.15, 1.0, f.r);
        const cVis = lerp(0.20, 1.0, f.r);
        for (let i = 0; i < lines; i++) {
          const y0 = (h * depth * (i + 0.6)) / lines;
          ctx.globalAlpha = (f.L ? 0.05 : 0.075) * cVis * (1 - (i / lines) * 0.6);
          ctx.beginPath();
          for (let x = 0; x <= w + 16; x += 16) {
            const n = x / w;
            const y = y0 + (Math.sin(n * 11 + f.t * 0.9 + i * 1.7) * 6 + Math.sin(n * 23 - f.t * 1.3 + i) * 3.5) * cAmp;
            if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
        const snowVis = lerp(0.25, 1.0, f.r);
        for (const p of st.snow) {
          p.y += p.vy * f.dt * (0.4 + p.z);
          if (p.y > 1.02) { p.y = -0.02; p.x = Math.random(); }
          const x = (p.x + Math.sin(f.t * 0.5 + p.ph) * 0.006 - f.px * 0.03 * p.z) * w;
          const y = (p.y - f.py * 0.03 * p.z) * h;
          blit(ctx, sprite('core', pal.s), x, y, lerp(1.4, 3.6, p.z), (0.18 + 0.32 * p.z) * f.m * snowVis * (0.6 + 0.4 * Math.sin(f.t * 1.4 + p.ph)));
        }
        if (f.r >= 0.45) {
          st.nextStream -= f.dt * (1 + f.e * 4);
          if (st.nextStream <= 0) {
            const sx = rand(0.1, 0.9), cnt = f.hero ? 5 : 7;
            for (let i = 0; i < cnt; i++) {
              const b = newBubble(f.hero, false, rand(0.55, 0.95));
              b.x = sx + rand(-0.01, 0.01); b.y = 1.04 + i * 0.035; b.r = rand(1.2, f.hero ? 2.8 : 3.6); b.vy = rand(60, 95);
              st.stream.push(b);
            }
            st.nextStream = f.hero ? rand(3, 6) : rand(2.2, 5);
          }
        }
        drawBubbles(ctx, st.bubbles, w, h, f, true, f.hero ? 2 : 5);
        drawBubbles(ctx, st.stream, w, h, f, false);
        if (f.hero) {
          ctx.globalCompositeOperation = 'source-over';
          const ampScale = lerp(0.10, 1.0 + f.w * 0.48, f.r);
          const waveVis = lerp(0.45, 1.0, f.r);
          for (let L = 0; L < 3; L++) {
            const yb = h * (0.8 + L * 0.055 + (1 - f.r) * 0.055);
            const amp = (7 - L * 1.6) * ampScale, fr = 0.014 + L * 0.006;
            const ph = f.t * (0.9 + L * 0.35) * (L % 2 ? -1 : 1) + L;
            const waveY = (x) => yb + Math.sin(x * fr + ph) * amp + Math.sin(x * fr * 2.3 - ph * 0.7) * amp * 0.35;
            const g = ctx.createLinearGradient(0, yb - amp, 0, h);
            g.addColorStop(0, `rgba(${pal[L === 1 ? 'b' : 'a']},${((f.L ? 0.1 : 0.13) + L * 0.03) * waveVis})`);
            g.addColorStop(1, `rgba(${pal.c},0)`);
            ctx.globalAlpha = 1;
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.moveTo(0, h);
            for (let x = 0; x <= w + 10; x += 10) ctx.lineTo(x, waveY(x));
            ctx.lineTo(w, h);
            ctx.closePath();
            ctx.fill();
            if (L === 0) {
              ctx.strokeStyle = `rgba(${pal.s},${(f.L ? 0.25 : 0.35) * lerp(0.55, 1.0 + f.w * 0.25, f.r)})`;
              ctx.lineWidth = 1.2;
              ctx.beginPath();
              for (let x = 0; x <= w + 10; x += 10) { if (x === 0) ctx.moveTo(x, waveY(x)); else ctx.lineTo(x, waveY(x)); }
              ctx.stroke();
            }
          }
        }
      },
    },

    // 青碧玉 · 翡翠极光帘：关闭时低伏冷雾；开启后翡翠极光帘垂落摇曳
    jade: {
      init(hero) {
        const nc = hero ? 2 : 3;
        return {
          curtains: Array.from({ length: nc }, (_, i) => ({
            y: hero ? 0.58 + i * 0.16 : 0.4 + i * 0.13,
            amp: rand(0.035, 0.075), f1: rand(1.1, 2.2), f2: rand(3.2, 5.6),
            sp: rand(0.1, 0.22) * (i % 2 ? -1 : 1), ph: rand(0, TAU),
            hgt: hero ? rand(0.42, 0.6) : rand(0.3, 0.46), k: i === 1 ? 'b' : 'a',
          })),
          stars: Array.from({ length: hero ? 10 : 30 }, () => ({ x: Math.random(), y: Math.random() * 0.5, z: Math.random(), ph: rand(0, TAU), tw: rand(0.6, 1.8) })),
          motes: Array.from({ length: hero ? 14 : 30 }, () => ({ x: Math.random(), y: Math.random(), z: Math.random(), vy: rand(0.01, 0.035), ph: rand(0, TAU) })),
        };
      },
      draw(ctx, st, w, h, f) {
        ctx.globalCompositeOperation = f.A;
        blitE(ctx, sprite('haze', pal.b), w * (0.5 - f.px * 0.03), h * 0.93, w * 0.76, h * (f.hero ? 0.24 : 0.17), (f.L ? 0.09 : 0.12) * lerp(1.0, 0.35, f.r));
        const starVis = lerp(0.42, 1.0, f.r);
        for (const s of st.stars) {
          const tw = Math.pow(0.5 + 0.5 * Math.sin(f.t * s.tw * 1.5 + s.ph), 2);
          blit(ctx, sprite('core', pal.w), (s.x - f.px * 0.02 * s.z) * w, (s.y - f.py * 0.02 * s.z) * h, lerp(1.2, 3, s.z), (0.12 + 0.4 * tw) * f.m * starVis);
        }
        const step = f.hero ? 6 : 9;
        const boost = 1 + f.e * 0.7;
        const cVis = lerp(0.08, 1.0 + f.w * 0.45, f.r);
        const cDrop = lerp(0.18, 1.0 + f.w * 0.22, f.r);
        const cAmp = lerp(0.18, boost, f.r);
        for (const c of st.curtains) {
          const spr = sprite('strip', pal[c.k], pal.c);
          blitE(ctx, sprite('haze', pal[c.k]), w * (0.5 - f.px * 0.04), h * c.y, w * 0.6, h * 0.16, (f.L ? 0.05 : 0.07) * boost * cVis);
          const base = (f.L ? 0.16 : 0.22) * boost * cVis;
          const ph = f.t * c.sp;
          const dir = c.sp < 0 ? -1 : 1;
          for (let x = -step; x <= w + step; x += step) {
            const n = x / w;
            const ey = h * (c.y + c.amp * cAmp * (Math.sin(n * c.f1 * TAU + ph * 2 + c.ph) + 0.45 * Math.sin(n * c.f2 * TAU - ph * 3.1)));
            const ch = h * c.hgt * cDrop * (0.55 + 0.45 * (0.5 + 0.5 * Math.sin(n * 7.3 + f.t * 0.7 + c.ph)));
            const ray = Math.pow(0.5 + 0.5 * Math.sin(n * c.f2 * 9 + f.t * 1.1 * dir + c.ph * 3), 1.8);
            const env = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(n * 2.1 - f.t * 0.18 + c.ph));
            ctx.globalAlpha = Math.min(1, base * (0.25 + 0.75 * ray) * env);
            ctx.drawImage(spr, x - f.px * 0.05 * w, ey - ch, step + 1.5, ch * 1.06);
          }
        }
        const minMote = f.hero ? 2 : 5;
        for (let i = 0; i < st.motes.length; i++) {
          const m = st.motes[i];
          m.y -= m.vy * f.dt * (0.5 + m.z);
          if (m.y < -0.03) { m.y = 1.03; m.x = Math.random(); }
          const vis = slotVis(i, st.motes.length, minMote, f.r);
          if (vis <= 0.01) continue;
          const x = (m.x + Math.sin(f.t * 0.6 + m.ph) * 0.01 - f.px * 0.04 * m.z) * w;
          const y = (m.y - f.py * 0.04 * m.z) * h;
          blit(ctx, sprite('core', pal.s), x, y, lerp(1.6, 4.2, m.z), (0.2 + 0.5 * (0.5 + 0.5 * Math.sin(f.t * 2 + m.ph))) * lerp(0.4, 1, m.z) * f.m * vis);
        }
      },
    },

    // 樱绯红 · 樱吹雪：关闭时偶飘一两片落瓣；开启时一阵清风卷起樱吹雪
    sakura: {
      init(hero) {
        return {
          bokeh: Array.from({ length: hero ? 4 : 9 }, () => ({ x: Math.random(), y: Math.random(), r: rand(0.04, 0.11), k: pick(['a', 'c', 'b']), ph: rand(0, TAU), sp: rand(0.15, 0.35) })),
          petals: Array.from({ length: hero ? 14 : 32 }, () => newPetal(hero, true)),
          flecks: Array.from({ length: hero ? 8 : 18 }, () => ({ x: Math.random(), y: Math.random(), ph: rand(0, TAU), tw: rand(0.8, 2) })),
          gust: 0,
          nextGust: rand(3, 7),
        };
      },
      onWake(st) {
        st.gust = 1.45;
        st.nextGust = rand(4, 7);
      },
      draw(ctx, st, w, h, f) {
        const M = Math.max(w, h);
        const hazeVis = lerp(0.16, 1.0 + f.w * 0.38, f.r);
        ctx.globalCompositeOperation = f.A;
        blit(ctx, sprite('haze', pal.a), w * (0.86 - f.px * 0.04), h * (0.12 - f.py * 0.04), M * 0.5, (f.L ? 0.1 : 0.13) * hazeVis * (1 + f.e * 0.3));
        for (const b of st.bokeh) {
          const x = (b.x + Math.sin(f.t * b.sp + b.ph) * 0.02 - f.px * 0.02) * w;
          const y = (b.y + Math.cos(f.t * b.sp * 0.8 + b.ph) * 0.02 - f.py * 0.02) * h;
          blit(ctx, sprite('bokeh', pal[b.k]), x, y, b.r * M, (f.L ? 0.1 : 0.12) * hazeVis * (0.6 + 0.4 * Math.sin(f.t * b.sp * 2 + b.ph)));
        }
        for (const fl of st.flecks) {
          const tw = Math.pow(0.5 + 0.5 * Math.sin(f.t * fl.tw * 1.7 + fl.ph), 3);
          blit(ctx, sprite('core', pal.w), fl.x * w, fl.y * h, 2.6, tw * 0.6 * f.m * hazeVis);
        }
        if (f.r >= 0.45) {
          st.nextGust -= f.dt;
          if (st.nextGust <= 0 || (f.e > 0.85 && st.gust < 0.4)) { st.gust = 1; st.nextGust = rand(5, 10); }
        }
        st.gust *= Math.exp(-f.dt * 0.9);
        const wind = lerp(0.55, 1, f.r) + st.gust * 2.4;
        ctx.globalCompositeOperation = 'source-over';
        const sprDeep = sprite('petal', pal.a, pal.b);
        const sprLight = sprite('petal', pal.w, pal.a);
        const minPetal = f.hero ? 2 : 4;
        for (let i = 0; i < st.petals.length; i++) {
          const p = st.petals[i];
          p.x += ((p.vx * wind + Math.sin(f.t * 1.1 + p.ph) * p.sway) * f.dt) / Math.max(240, w);
          p.y += (p.vy * (1 - st.gust * 0.25) * f.dt) / Math.max(180, h);
          p.rot += p.vr * f.dt * (1 + st.gust);
          p.tum += p.vt * f.dt * (1 + st.gust * 0.8);
          if (p.y > 1.08 || p.x > 1.1) Object.assign(p, newPetal(f.hero, false, p.z));
          const vis = slotVis(i, st.petals.length, minPetal, f.r);
          if (vis <= 0.01) continue;
          const x = (p.x - f.px * 0.05 * p.z) * w, y = (p.y - f.py * 0.05 * p.z) * h;
          const s = p.size / 26;
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(p.rot);
          ctx.scale(s * (0.82 + 0.18 * Math.sin(p.tum * 0.7 + p.ph)), s * Math.max(0.14, Math.abs(Math.cos(p.tum))));
          ctx.globalAlpha = lerp(0.35, 0.92, p.z) * (f.L ? 0.85 : 0.9) * vis;
          ctx.drawImage(p.deep ? sprDeep : sprLight, -32, -32, 64, 64);
          ctx.restore();
        }
      },
    },

    // 琥珀金 · 鎏金日曜：关闭时微弱余晖；开启时日曜绽光、暖金火星上涌
    amber: {
      init(hero) {
        const nr = hero ? 6 : 9;
        return {
          sun: { x: hero ? 0.94 : 0.92, y: hero ? 0.02 : 0.03 },
          rays: Array.from({ length: nr }, (_, i) => ({ ang: lerp(1.78, 2.98, i / (nr - 1)) + rand(-0.05, 0.05), wd: rand(0.03, 0.075), ph: rand(0, TAU), sp: rand(0.22, 0.5) })),
          dust: Array.from({ length: hero ? 24 : 52 }, () => ({ x: Math.random(), y: Math.random(), z: Math.pow(Math.random(), 1.4), vx: 0, vy: 0, ph: rand(0, TAU), tw: rand(0.6, 1.8) })),
          embers: Array.from({ length: hero ? 8 : 16 }, () => newEmber(true)),
          ghosts: [
            { d: 0.42, r: 0.045, k: 'c', a: 0.1, ring: false },
            { d: 0.62, r: 0.022, k: 'a', a: 0.16, ring: false },
            { d: 0.86, r: 0.085, k: 'b', a: 0.06, ring: true },
            { d: 1.12, r: 0.036, k: 'c', a: 0.11, ring: false },
            { d: 1.34, r: 0.06, k: 'a', a: 0.05, ring: true },
          ],
        };
      },
      onWake(st) {
        for (let i = 0; i < st.embers.length; i += 2) {
          const e = st.embers[i];
          e.x = rand(0.08, 0.92);
          e.y = rand(0.75, 1.02);
          e.age = 0;
        }
      },
      draw(ctx, st, w, h, f) {
        const M = Math.max(w, h);
        ctx.globalCompositeOperation = f.A;
        const sx = st.sun.x * w - f.px * 0.03 * w, sy = st.sun.y * h - f.py * 0.03 * h;
        const sunVis = lerp(0.18, 1.0 + f.w * 0.50, f.r);
        const rayVis = lerp(0.04, 1.0 + f.w * 0.65, f.r);
        const pulse = (0.85 + 0.15 * Math.sin(f.t * 0.6) + f.e * 0.4) * sunVis;
        blit(ctx, sprite('haze', pal.b), sx, sy, M * 0.62, (f.L ? 0.14 : 0.2) * pulse);
        blit(ctx, sprite('glow', pal.w), sx, sy, M * 0.12, (f.L ? 0.16 : 0.3) * pulse);
        const len = Math.hypot(w, h) * 1.25;
        const rg = ctx.createRadialGradient(sx, sy, 0, sx, sy, len);
        rg.addColorStop(0, `rgba(${pal.w},0.9)`);
        rg.addColorStop(0.25, `rgba(${pal.c},0.42)`);
        rg.addColorStop(0.7, `rgba(${pal.a},0.08)`);
        rg.addColorStop(1, `rgba(${pal.a},0)`);
        ctx.fillStyle = rg;
        for (const r of st.rays) {
          const a0 = r.ang + Math.sin(f.t * 0.06 + r.ph) * 0.05;
          const hw = r.wd * (0.8 + 0.2 * Math.sin(f.t * r.sp + r.ph));
          ctx.globalAlpha = (f.L ? 0.08 : 0.11) * rayVis * (0.4 + 0.6 * (0.5 + 0.5 * Math.sin(f.t * r.sp * 1.3 + r.ph))) * (1 + f.e * 0.5);
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx + Math.cos(a0 - hw) * len, sy + Math.sin(a0 - hw) * len);
          ctx.lineTo(sx + Math.cos(a0 + hw) * len, sy + Math.sin(a0 + hw) * len);
          ctx.closePath();
          ctx.fill();
        }
        const tx = lerp(0.5, f.ax, 0.55) * w, ty = lerp(0.55, f.ay, 0.55) * h;
        for (const g of st.ghosts) {
          const gx = sx + (tx - sx) * g.d * 1.15, gy = sy + (ty - sy) * g.d * 1.15;
          const gr = g.r * M;
          const ga = g.a * rayVis * (f.L ? 0.6 : 1) * (1 + f.e * 0.6);
          if (g.ring) {
            ctx.globalAlpha = Math.min(1, ga * 0.9);
            ctx.strokeStyle = `rgb(${pal[g.k]})`;
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.arc(gx, gy, gr, 0, TAU);
            ctx.stroke();
            blit(ctx, sprite('glow', pal[g.k]), gx, gy, gr * 1.1, ga * 0.35);
          } else {
            blit(ctx, sprite('bokeh', pal[g.k]), gx, gy, gr, ga);
          }
        }
        const dustVis = lerp(0.20, 1.0, f.r);
        const damp = Math.pow(0.97, f.dt * 45);
        for (const d of st.dust) {
          d.vx = (d.vx + (Math.random() - 0.5) * f.dt * 0.02) * damp;
          d.vy = (d.vy + (Math.random() - 0.5) * f.dt * 0.02 - f.dt * 0.0012) * damp;
          d.x += d.vx * f.dt;
          d.y += d.vy * f.dt;
          if (d.x < -0.02) d.x = 1.02; else if (d.x > 1.02) d.x = -0.02;
          if (d.y < -0.02) d.y = 1.02; else if (d.y > 1.02) d.y = -0.02;
          const x = (d.x - f.px * 0.04 * d.z) * w, y = (d.y - f.py * 0.04 * d.z) * h;
          const near = 1 - clamp(Math.hypot((x - sx) / w, (y - sy) / h) / 1.2, 0, 1);
          const tw = Math.pow(0.5 + 0.5 * Math.sin(f.t * d.tw * 2 + d.ph), 2.6);
          blit(ctx, sprite('core', pal.c), x, y, lerp(1.2, 3.4, d.z), (0.12 + 0.6 * tw) * (0.45 + 0.55 * near) * lerp(0.4, 1, d.z) * f.m * dustVis);
        }
        const emberSpd = lerp(0.45, 1.0 + f.w * 1.05, f.r);
        for (let i = 0; i < st.embers.length; i++) {
          const e = st.embers[i];
          e.age += f.dt;
          e.y -= e.vy * f.dt * emberSpd;
          e.x += Math.sin(f.t * 1.3 + e.ph) * 0.0006;
          if (e.age > e.life || e.y < -0.03) Object.assign(e, newEmber(false));
          const vis = slotVis(i, st.embers.length, 1, f.r);
          if (vis <= 0.01) continue;
          const flick = 0.7 + 0.3 * Math.sin(f.t * 9 + e.ph);
          blit(ctx, sprite('core', pal.b), (e.x - f.px * 0.05) * w, (e.y - f.py * 0.05) * h, e.r * 3.4, bell(e.age / e.life) * flick * 0.85 * f.m * vis);
        }
      },
    },

    // 森翠绿 · 流萤秘境：关闭时静谧林影偶有微光；开启后流萤成群苏醒同步闪烁
    forest: {
      init(hero) {
        return {
          canopy: Array.from({ length: hero ? 5 : 11 }, () => ({ x: Math.random(), y: rand(0, 0.5), r: rand(0.04, 0.1), k: pick(['a', 'c', 'b']), ph: rand(0, TAU), sp: rand(0.2, 0.45) })),
          flies: Array.from({ length: hero ? 12 : 30 }, () => newFly(hero)),
          leaves: Array.from({ length: hero ? 3 : 6 }, () => newLeaf(true)),
          nextSync: rand(7, 13),
        };
      },
      onWake(st) {
        for (const fl of st.flies) {
          fl.phase = (((-(time + fl.x * 0.9) / fl.period) % 1) + 1) % 1;
        }
        st.nextSync = rand(8, 14);
      },
      draw(ctx, st, w, h, f) {
        const M = Math.max(w, h);
        const canopyVis = lerp(0.22, 1.0, f.r);
        ctx.globalCompositeOperation = f.A;
        blitE(ctx, sprite('haze', pal.b), w * 0.5, h * 1.02, w * 0.75, h * 0.22, (f.L ? 0.08 : 0.1) * lerp(0.55, 1.0, f.r) * (0.85 + 0.15 * Math.sin(f.t * 0.25)));
        for (const c of st.canopy) {
          const br = Math.pow(0.5 + 0.5 * Math.sin(f.t * c.sp + c.ph), 1.5);
          blit(ctx, sprite('bokeh', pal[c.k]), (c.x - f.px * 0.02) * w, (c.y - f.py * 0.02) * h, c.r * M, (f.L ? 0.07 : 0.09) * canopyVis * (0.35 + 0.65 * br));
        }
        if (f.r >= 0.45) {
          st.nextSync -= f.dt * (1 + f.e * 6);
          if (st.nextSync <= 0) {
            for (const fl of st.flies) fl.phase = (((-(f.t + fl.x * 1.1) / fl.period) % 1) + 1) % 1;
            st.nextSync = rand(9, 16);
          }
        }
        const aspect = w / Math.max(1, h);
        const damp = Math.pow(0.985, f.dt * 45);
        const minFlies = f.hero ? 2 : 4;
        const flyGlowGain = lerp(0.55, 1.0 + f.w * 0.35, f.r);
        for (let i = 0; i < st.flies.length; i++) {
          const fl = st.flies[i];
          const dx = fl.tx - fl.x, dy = fl.ty - fl.y;
          const dd = Math.hypot(dx, dy) || 1;
          if (dd < 0.03 || Math.random() < f.dt * 0.15) { fl.tx = rand(0.04, 0.96); fl.ty = rand(0.08, 0.94); }
          let ax = (dx / dd) * 0.02, ay = (dy / dd) * 0.02;
          let vmax = fl.vmax;
          if (f.pin) {
            const qx = f.ax - fl.x, qy = f.ay - fl.y;
            const pd = Math.hypot(qx * aspect, qy);
            if (pd < 0.24 && pd > 0.015) {
              const pull = (1 - pd / 0.24) * 0.07;
              ax += (qx / pd) * pull;
              ay += (qy / pd) * pull;
              vmax *= 1.6;
            }
          }
          fl.vx = (fl.vx + ax * f.dt) * damp;
          fl.vy = (fl.vy + ay * f.dt) * damp;
          const vv = Math.hypot(fl.vx, fl.vy);
          if (vv > vmax) { fl.vx *= vmax / vv; fl.vy *= vmax / vv; }
          fl.x = clamp(fl.x + fl.vx * f.dt, 0.01, 0.99);
          fl.y = clamp(fl.y + fl.vy * f.dt, 0.02, 0.98);
          const vis = slotVis(i, st.flies.length, minFlies, f.r);
          if (vis <= 0.01) continue;
          const p = (((f.t / fl.period + fl.phase) % 1) + 1) % 1;
          const flash = p < 0.07 ? p / 0.07 : Math.exp(-(p - 0.07) * 6.5);
          const glow = (0.14 + 0.86 * flash) * vis * flyGlowGain;
          const x = (fl.x - f.px * 0.03 * fl.z) * w, y = (fl.y - f.py * 0.03 * fl.z) * h;
          blit(ctx, sprite('glow', pal[fl.k]), x, y, fl.r * (6 + 6 * flash), glow * 0.55 * lerp(0.5, 1, fl.z) * (f.L ? 0.8 : 1) * (1 + f.e * 0.3));
          blit(ctx, sprite('core', pal.s), x, y, fl.r * 2.2, glow * lerp(0.55, 1, fl.z) * f.m);
        }
        ctx.globalCompositeOperation = 'source-over';
        const lspr = sprite('leaf', pal.b);
        for (let i = 0; i < st.leaves.length; i++) {
          const lf = st.leaves[i];
          lf.y += lf.vy * f.dt;
          lf.x += (lf.vx + Math.sin(f.t * 0.8 + lf.ph) * 0.012) * f.dt;
          lf.rot += lf.vr * f.dt;
          lf.tum += lf.vt * f.dt;
          if (lf.y > 1.08 || lf.x > 1.08) Object.assign(lf, newLeaf(false));
          const vis = slotVis(i, st.leaves.length, 1, f.r);
          if (vis <= 0.01) continue;
          const s = lf.size / 20;
          ctx.save();
          ctx.translate((lf.x - f.px * 0.05) * w, (lf.y - f.py * 0.05) * h);
          ctx.rotate(lf.rot);
          ctx.scale(s * (0.8 + 0.2 * Math.sin(lf.tum)), s * Math.max(0.2, Math.abs(Math.cos(lf.tum))));
          ctx.globalAlpha = (f.L ? 0.45 : 0.32) * vis;
          ctx.drawImage(lspr, -24, -24, 48, 48);
          ctx.restore();
        }
      },
    },
  };

  /* ---------- 主题专属点击特效 ---------- */
  function drawRing(ctx, x, y, r, rgb, a, lw) {
    if (a <= 0.004 || r <= 0.5) return;
    ctx.globalAlpha = a > 1 ? 1 : a;
    ctx.strokeStyle = `rgb(${rgb})`;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.stroke();
  }
  function makeClickBurst(sc, x, y, p, L) {
    if (sc === 'ocean') {
      return {
        scene: sc, x, y, p, L, age: 0, life: 0.86, rot: rand(0, TAU),
        items: Array.from({ length: 7 }, (_, i) => {
          const ang = (i / 7) * TAU + rand(-0.35, 0.35);
          return { ang, spd: rand(28, 56), r: rand(1.7, 3.6), ph: rand(0, TAU), wob: rand(5, 8.5), lift: rand(26, 46) };
        }),
      };
    }
    if (sc === 'jade') {
      return {
        scene: sc, x, y, p, L, age: 0, life: 0.80, rot: rand(-0.35, 0.35),
        items: Array.from({ length: 7 }, (_, i) => ({
          ang: (i / 7) * TAU + rand(-0.28, 0.28), dist: rand(24, 48), r: rand(1.4, 2.5),
          lift: rand(10, 22), tint: i % 3 === 0, ph: rand(0, TAU),
        })),
      };
    }
    if (sc === 'sakura') {
      return {
        scene: sc, x, y, p, L, age: 0, life: 0.92, rot: rand(0, TAU),
        items: Array.from({ length: 7 }, (_, i) => ({
          ang: (i / 7) * TAU + rand(-0.3, 0.3), spd: rand(34, 68), size: rand(4.5, 7.6),
          rot: rand(0, TAU), vr: rand(-4.2, 4.2), tum: rand(0, TAU), vt: rand(4, 7),
          deep: i % 2 === 0, driftX: rand(10, 24), sinkY: rand(18, 34),
        })),
        pollen: Array.from({ length: 5 }, () => ({
          ang: rand(0, TAU), dist: rand(16, 38), r: rand(1.1, 2.0), ph: rand(0, TAU),
        })),
      };
    }
    if (sc === 'amber') {
      return {
        scene: sc, x, y, p, L, age: 0, life: 0.76, rot: rand(0, TAU),
        rays: Array.from({ length: 8 }, (_, i) => ({
          ang: (i / 8) * TAU + rand(-0.08, 0.08), len: rand(26, 44), w: rand(1.4, 2.4),
        })),
        items: Array.from({ length: 8 }, (_, i) => ({
          ang: (i / 8) * TAU + rand(-0.3, 0.3), dist: rand(24, 52), r: rand(1.4, 2.7),
          lift: rand(14, 28), warm: i % 2 === 0,
        })),
      };
    }
    if (sc === 'forest') {
      return {
        scene: sc, x, y, p, L, age: 0, life: 0.94, rot: rand(0, TAU),
        items: Array.from({ length: 7 }, (_, i) => ({
          x, y, ang: (i / 7) * TAU + rand(-0.35, 0.35), angVel: rand(-2.8, 2.8),
          spd: rand(46, 78), r: rand(1.6, 2.6), ph: rand(0, TAU), alt: i % 3 === 0,
        })),
        leaves: Array.from({ length: 3 }, (_, i) => ({
          ang: (i / 3) * TAU + rand(-0.4, 0.4), dist: rand(20, 38), size: rand(4.5, 6.8),
          rot: rand(0, TAU), vr: rand(-3.2, 3.2), tum: rand(0, TAU), vt: rand(3, 5.5),
        })),
      };
    }
    // violet 默认：星云极光 · 星芒微爆
    return {
      scene: 'violet', x, y, p, L, age: 0, life: 0.78, rot: rand(-0.4, 0.4),
      items: Array.from({ length: 9 }, (_, i) => ({
        ang: (i / 9) * TAU + rand(-0.26, 0.26), dist: rand(26, 52), r: lerp(1.3, 2.4, i % 3 === 0 ? 1 : Math.random()),
        tint: i % 3 === 0, lead: i < 3, ph: rand(0, TAU),
      })),
    };
  }
  function drawClickBursts(ctx, w, h, dt) {
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, w, h);
    for (let i = clickBursts.length - 1; i >= 0; i--) {
      const b = clickBursts[i];
      b.age += dt;
      if (b.age >= b.life) { clickBursts.splice(i, 1); continue; }
      const t = b.age / b.life;
      const ease = 1 - Math.pow(1 - t, 3);
      const fade = (1 - t) * (1 - t);
      const { p, L } = b;
      const m = L ? 0.8 : 1;
      ctx.globalCompositeOperation = L ? 'source-over' : 'lighter';

      if (b.scene === 'ocean') {
        drawRing(ctx, b.x, b.y, lerp(5, 44, ease), p.s, fade * 0.58 * m, 1.45 * (1 - t * 0.4));
        if (t > 0.14) {
          const t2 = (t - 0.14) / 0.86;
          const e2 = 1 - Math.pow(1 - t2, 2.5);
          drawRing(ctx, b.x, b.y, lerp(4, 30, e2), p.a, (1 - t2) * (1 - t2) * 0.48 * m, 1.1);
        }
        ctx.globalCompositeOperation = 'source-over';
        for (const it of b.items) {
          const d = it.spd * Math.pow(t, 0.65);
          const bx = b.x + Math.cos(it.ang) * d + Math.sin(b.age * it.wob + it.ph) * 4.5;
          const by = b.y + Math.sin(it.ang) * d - it.lift * t * t;
          const a = bell(t) * 0.86 * m;
          ctx.globalAlpha = a * 0.18;
          ctx.fillStyle = `rgb(${p.a})`;
          ctx.beginPath(); ctx.arc(bx, by, it.r, 0, TAU); ctx.fill();
          ctx.globalAlpha = a * 0.68;
          ctx.strokeStyle = `rgb(${p.s})`;
          ctx.lineWidth = 0.95;
          ctx.stroke();
          blit(ctx, sprite('core', p.w), bx - it.r * 0.35, by - it.r * 0.35, Math.max(1.2, it.r * 0.55), a * 0.88);
        }
      } else if (b.scene === 'jade') {
        const rr = lerp(6, 34, ease);
        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(b.rot + ease * 0.45);
        ctx.globalAlpha = fade * 0.68 * m;
        ctx.strokeStyle = `rgb(${p.s})`;
        ctx.lineWidth = 1.4 * (1 - t * 0.35);
        ctx.beginPath();
        ctx.moveTo(0, -rr); ctx.lineTo(rr, 0); ctx.lineTo(0, rr); ctx.lineTo(-rr, 0); ctx.closePath();
        ctx.stroke();
        ctx.restore();
        const arcR = lerp(8, 40, ease);
        ctx.globalAlpha = fade * 0.56 * m;
        ctx.lineCap = 'round';
        ctx.lineWidth = 2.0 * (1 - t * 0.45);
        ctx.strokeStyle = `rgb(${p.a})`;
        ctx.beginPath(); ctx.arc(b.x, b.y, arcR, b.rot - 0.55, b.rot + 0.55); ctx.stroke();
        ctx.strokeStyle = `rgb(${p.c})`;
        ctx.beginPath(); ctx.arc(b.x, b.y, arcR, b.rot + Math.PI - 0.55, b.rot + Math.PI + 0.55); ctx.stroke();
        ctx.lineCap = 'butt';
        blit(ctx, sprite('glow', p.s), b.x, b.y, lerp(10, 26, ease), (1 - t) * 0.34 * m);
        for (const it of b.items) {
          const d = it.dist * ease;
          const x = b.x + Math.cos(it.ang) * d;
          const y = b.y + Math.sin(it.ang) * d - it.lift * t;
          const tw = 0.55 + 0.45 * Math.sin(b.age * 16 + it.ph);
          blit(ctx, sprite('core', it.tint ? p.c : p.s), x, y, it.r * 3.8, fade * tw * 0.85 * m);
        }
      } else if (b.scene === 'sakura') {
        blit(ctx, sprite('glow', p.a), b.x, b.y, lerp(10, 32, ease), Math.max(0, 1 - t * 1.8) * 0.34 * m);
        ctx.globalCompositeOperation = 'source-over';
        for (const it of b.items) {
          const d = it.spd * (1 - Math.pow(1 - t, 2.2));
          const x = b.x + Math.cos(it.ang) * d + it.driftX * t * t;
          const y = b.y + Math.sin(it.ang) * d + it.sinkY * t * t;
          const sc = (it.size / 26) * (0.7 + 0.3 * bell(t));
          const pspr = sprite('petal', it.deep ? p.b : p.a, p.c);
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(it.rot + it.vr * b.age);
          ctx.scale(sc, sc * (0.28 + 0.72 * Math.abs(Math.cos(it.tum + it.vt * b.age))));
          ctx.globalAlpha = clamp(t * 7, 0, 1) * (1 - Math.pow(t, 2.1)) * (L ? 0.92 : 0.88);
          ctx.drawImage(pspr, -32, -32, 64, 64);
          ctx.restore();
        }
        ctx.globalCompositeOperation = L ? 'source-over' : 'lighter';
        for (const pl of b.pollen) {
          const d = pl.dist * ease;
          const tw = 0.5 + 0.5 * Math.sin(b.age * 14 + pl.ph);
          blit(ctx, sprite('core', p.w), b.x + Math.cos(pl.ang) * d, b.y + Math.sin(pl.ang) * d, pl.r * 3.4, fade * tw * 0.75 * m);
        }
      } else if (b.scene === 'amber') {
        drawRing(ctx, b.x, b.y, lerp(6, 36, ease), p.s, fade * 0.45 * m, 1.2);
        const fSz = lerp(12, 34, ease);
        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(b.rot + ease * 0.42);
        blit(ctx, sprite('flare', p.w), 0, 0, fSz, fade * 0.78 * m);
        ctx.globalAlpha = fade * 0.74 * m;
        for (const ry of b.rays) {
          const len = ry.len * ease;
          const inner = 5 + ease * 10;
          if (len > inner) {
            ctx.save();
            ctx.rotate(ry.ang);
            const lg = ctx.createLinearGradient(inner, 0, len, 0);
            lg.addColorStop(0, `rgba(${p.w},0)`);
            lg.addColorStop(0.35, `rgba(${p.s},0.92)`);
            lg.addColorStop(1, `rgba(${p.a},0)`);
            ctx.strokeStyle = lg;
            ctx.lineWidth = ry.w * (1 - t * 0.45);
            ctx.beginPath(); ctx.moveTo(inner, 0); ctx.lineTo(len, 0); ctx.stroke();
            ctx.restore();
          }
        }
        ctx.restore();
        for (const it of b.items) {
          const d = it.dist * ease;
          const x = b.x + Math.cos(it.ang) * d;
          const y = b.y + Math.sin(it.ang) * d - it.lift * t * t;
          blit(ctx, sprite('core', it.warm ? p.a : p.c), x, y, it.r * 3.8, fade * 0.9 * m);
        }
      } else if (b.scene === 'forest') {
        drawRing(ctx, b.x, b.y, lerp(6, 36, ease), p.s, fade * 0.44 * m, 1.25);
        ctx.globalCompositeOperation = 'source-over';
        const lspr = sprite('leaf', p.b);
        for (const lf of b.leaves) {
          const d = lf.dist * ease;
          const sc = lf.size / 20;
          ctx.save();
          ctx.translate(b.x + Math.cos(lf.ang) * d, b.y + Math.sin(lf.ang) * d + 12 * t * t);
          ctx.rotate(lf.rot + lf.vr * b.age);
          ctx.scale(sc * (0.78 + 0.22 * Math.sin(lf.tum + lf.vt * b.age)), sc * Math.max(0.25, Math.abs(Math.cos(lf.tum + lf.vt * b.age))));
          ctx.globalAlpha = bell(t) * (L ? 0.85 : 0.72);
          ctx.drawImage(lspr, -24, -24, 48, 48);
          ctx.restore();
        }
        ctx.globalCompositeOperation = L ? 'source-over' : 'lighter';
        for (const fl of b.items) {
          fl.ang += fl.angVel * dt;
          const sp = fl.spd * (1 - t * 0.65);
          fl.x += Math.cos(fl.ang) * sp * dt;
          fl.y += Math.sin(fl.ang) * sp * dt - 8 * dt;
          const gl = 0.48 + 0.52 * Math.sin(b.age * 11 + fl.ph);
          blit(ctx, sprite('core', fl.alt ? p.c : p.s), fl.x, fl.y, fl.r * 4.4, bell(t) * gl * 0.94 * m);
        }
      } else {
        drawRing(ctx, b.x, b.y, lerp(6, 38, ease), p.a, fade * 0.48 * m, 1.3);
        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(b.rot + ease * 0.55);
        blit(ctx, sprite('flare', p.s), 0, 0, lerp(14, 34, ease), fade * 0.85 * m);
        ctx.restore();
        blit(ctx, sprite('glow', p.a), b.x, b.y, lerp(8, 22, ease), (1 - t) * 0.38 * m);
        for (const it of b.items) {
          const d = it.dist * ease;
          const x = b.x + Math.cos(it.ang) * d;
          const y = b.y + Math.sin(it.ang) * d;
          const tw = 0.5 + 0.5 * Math.sin(b.age * 16 + it.ph);
          const col = it.tint ? p.b : p.s;
          blit(ctx, sprite('core', col), x, y, it.r * 4.0, fade * tw * 0.92 * m);
          if (it.lead) blit(ctx, sprite('flare', col), x, y, it.r * 3.6, fade * tw * 0.68 * m);
        }
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  /* ---------- 尺寸 / 指针 ---------- */
  function ensureEls() {
    if (!stageEl) { stageEl = $('ambient-stage'); stageCtx = stageEl ? stageEl.getContext('2d') : null; }
    if (!heroEl) { heroEl = $('hero-fx-canvas'); heroCtx = heroEl ? heroEl.getContext('2d') : null; }
    if (!clickEl) { clickEl = $('click-fx-canvas'); clickCtx = clickEl ? clickEl.getContext('2d') : null; }
    if (!heroCard) heroCard = $('hero-card');
    if (!workspaceEl) workspaceEl = document.querySelector('.workspace');
  }
  function fitCanvas(el, ctx, w, h, dpr) {
    el.width = Math.round(w * dpr);
    el.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function doResize() {
    ensureEls();
    needsResize = false;
    rectDirty = true;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    if (stageEl && stageCtx && workspaceEl) {
      const w = workspaceEl.clientWidth, h = workspaceEl.clientHeight;
      if (w > 0 && h > 0 && (w !== stageW || h !== stageH || stageEl.width !== Math.round(w * dpr))) {
        stageW = w; stageH = h;
        fitCanvas(stageEl, stageCtx, w, h, dpr);
      }
    }
    if (heroEl && heroCtx && heroCard) {
      const w = heroCard.clientWidth, h = heroCard.clientHeight;
      if (w > 0 && h > 0 && (w !== heroW || h !== heroH || heroEl.width !== Math.round(w * dpr))) {
        heroW = w; heroH = h;
        fitCanvas(heroEl, heroCtx, w, h, dpr);
      }
    }
    if (clickEl && clickCtx) {
      const w = window.innerWidth, h = window.innerHeight;
      if (w > 0 && h > 0 && (w !== clickW || h !== clickH || clickEl.width !== Math.round(w * dpr))) {
        clickW = w; clickH = h;
        fitCanvas(clickEl, clickCtx, w, h, dpr);
      }
    }
  }
  function refreshRects() {
    rectDirty = false;
    stageRect = workspaceEl ? workspaceEl.getBoundingClientRect() : null;
    heroRect = heroCard ? heroCard.getBoundingClientRect() : null;
  }
  window.addEventListener('pointermove', (e) => {
    if (!rafId) return;
    if (rectDirty) refreshRects();
    if (stageRect && stageRect.width > 0) {
      ptr.tsx = clamp((e.clientX - stageRect.left) / stageRect.width, 0, 1);
      ptr.tsy = clamp((e.clientY - stageRect.top) / stageRect.height, 0, 1);
    }
    if (heroRect && heroRect.width > 0) {
      const hx = (e.clientX - heroRect.left) / heroRect.width;
      const hy = (e.clientY - heroRect.top) / heroRect.height;
      ptr.inHero = activePage === 'dash' && hx >= 0 && hx <= 1 && hy >= 0 && hy <= 1;
      ptr.thx = clamp(hx, -0.3, 1.3);
      ptr.thy = clamp(hy, -0.3, 1.3);
    }
    ptr.active = true;
  }, { passive: true });
  document.documentElement.addEventListener('pointerleave', () => {
    ptr.tsx = ptr.tsy = 0.5;
    ptr.inHero = false;
    ptr.active = false;
  });
  $('main-scroll')?.addEventListener('scroll', () => { rectDirty = true; }, { passive: true });

  /* ---------- 主循环 ---------- */
  function shouldRun() {
    return ambientMotion && !document.hidden && !hostHidden && !(rmq && rmq.matches);
  }
  function frameInfo(dt, hero) {
    const ax = hero ? ptr.hx : ptr.sx, ay = hero ? ptr.hy : ptr.sy;
    return {
      t: time, dt, hero, ax, ay, px: ax - 0.5, py: ay - 0.5,
      pin: hero ? ptr.inHero : ptr.active,
      e: clamp(energy + hoverEnergy * (hero ? 0.55 : 0.18), 0, 1.5),
      r: runLevel, w: wakeSurge,
      L: isLight, A: isLight ? 'source-over' : 'lighter', m: isLight ? 0.72 : 1,
    };
  }
  function paint(ctx, w, h, impl, st, f) {
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, w, h);
    impl.draw(ctx, st, w, h, f);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }
  function clearAll() {
    if (stageCtx && stageW) stageCtx.clearRect(0, 0, stageW, stageH);
    if (heroCtx && heroW) heroCtx.clearRect(0, 0, heroW, heroH);
    if (clickCtx && clickW) clickCtx.clearRect(0, 0, clickW, clickH);
    clickBursts.length = 0;
    clickDirty = false;
  }
  function loop(now) {
    rafId = 0;
    if (!shouldRun()) { clearAll(); return; }
    rafId = requestAnimationFrame(loop);
    const interval = clickBursts.length > 0 ? 16 : (document.hasFocus() ? 21 : 48);
    if (lastDraw && now - lastDraw < interval) return;
    const dt = lastDraw ? Math.min(0.06, (now - lastDraw) / 1000) : 0.033;
    lastDraw = now;
    if (needsResize) doResize();

    const rTarget = heroRunning ? 1 : 0;
    if (!runInited) {
      runLevel = rTarget;
      prevRunTarget = !!heroRunning;
      runInited = true;
    } else if (heroRunning && !prevRunTarget) {
      wakeSurge = 1;
      energy = Math.max(energy, 1.0);
      pendingWakeStage = true;
      pendingWakeHero = true;
      prevRunTarget = true;
    } else if (!heroRunning && prevRunTarget) {
      prevRunTarget = false;
    }
    const rRate = rTarget > runLevel ? 2.2 : 1.4;
    runLevel += (rTarget - runLevel) * (1 - Math.exp(-dt * rRate));
    wakeSurge *= Math.exp(-dt * 1.15);

    const asleep = !!(heroCard && heroCard.classList.contains('is-asleep'));
    const tempo = lerp(0.32, 1.0, runLevel) * (asleep ? 0.55 : 1);
    const sdt = dt * tempo;
    time += sdt;
    energy *= Math.exp(-dt * 1.5);
    hoverEnergy += ((ptr.inHero ? 1 : 0) - hoverEnergy) * (1 - Math.exp(-dt * 3.5));
    const k = 1 - Math.exp(-dt * 3);
    ptr.sx += (ptr.tsx - ptr.sx) * k;
    ptr.sy += (ptr.tsy - ptr.sy) * k;
    ptr.hx += ((ptr.inHero ? ptr.thx : 0.5) - ptr.hx) * k;
    ptr.hy += ((ptr.inHero ? ptr.thy : 0.5) - ptr.hy) * k;

    const impl = IMPL[scene] || IMPL.violet;
    if (stageCtx && stageW > 0 && stageH > 0 && stageState) {
      if (pendingWakeStage) { pendingWakeStage = false; impl.onWake?.(stageState, stageW, stageH, false); }
      paint(stageCtx, stageW, stageH, impl, stageState, frameInfo(sdt, false));
    }
    if (heroCtx && heroW > 0 && heroH > 0 && heroState && activePage === 'dash') {
      if (pendingWakeHero) { pendingWakeHero = false; impl.onWake?.(heroState, heroW, heroH, true); }
      paint(heroCtx, heroW, heroH, impl, heroState, frameInfo(sdt, true));
    }
    if (clickCtx && clickW > 0 && clickH > 0) {
      if (clickBursts.length > 0) {
        drawClickBursts(clickCtx, clickW, clickH, dt);
        clickDirty = true;
      } else if (clickDirty) {
        clickCtx.clearRect(0, 0, clickW, clickH);
        clickDirty = false;
      }
    }
  }
  function syncRunning() {
    if (shouldRun()) {
      if (!rafId) { lastDraw = 0; rafId = requestAnimationFrame(loop); }
    } else {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      clearAll();
    }
  }
  function sortByDepth(st) {
    for (const key of Object.keys(st)) {
      const arr = st[key];
      if (Array.isArray(arr) && arr.length && typeof arr[0].z === 'number') arr.sort((a, b) => a.z - b.z);
    }
  }
  function setScene(next, hex, light, burst = false) {
    ensureEls();
    const nextScene = IMPL[next] ? next : 'violet';
    const sceneChanged = nextScene !== scene || !stageState;
    scene = nextScene;
    seedHex = /^#[0-9a-f]{6}$/i.test(hex || '') ? hex : '#7c5dff';
    isLight = !!light;
    pal = buildPalette();
    if (sceneChanged) {
      stageState = IMPL[scene].init(false);
      heroState = IMPL[scene].init(true);
      sortByDepth(stageState);
      sortByDepth(heroState);
    }
    if (burst) energy = 1;
    needsResize = true;
    syncRunning();
  }
  function setRunning(running, immediate = false) {
    const on = !!running;
    if (!runInited || immediate) {
      runLevel = on ? 1 : 0;
      prevRunTarget = on;
      runInited = true;
      if (immediate) {
        wakeSurge = 0;
        pendingWakeStage = false;
        pendingWakeHero = false;
      }
      return;
    }
    if (on && !prevRunTarget) {
      wakeSurge = 1;
      energy = Math.max(energy, 1.0);
      pendingWakeStage = true;
      pendingWakeHero = true;
    }
    prevRunTarget = on;
  }
  function resize() {
    needsResize = true;
    if (!rafId) doResize();
  }
  function burstAt(x, y) {
    if (!shouldRun()) return;
    ensureEls();
    if (needsResize || !clickW) doResize();
    if (!clickCtx || clickW <= 0 || clickH <= 0) return;
    if (clickBursts.length >= MAX_CLICKS) clickBursts.shift();
    clickBursts.push(makeClickBurst(scene || 'violet', x, y, { ...pal }, isLight));
    clickDirty = true;
    syncRunning();
  }

  return { setScene, setRunning, resize, syncRunning, burstAt };
})();

function activeSeedHex() {
  if (seedChoice === 'system') return systemAccentHex || '#6669cc';
  return /^#[0-9a-f]{6}$/i.test(seedChoice) ? seedChoice : '#7c5dff';
}

function isDarkResolved(mode = themeMode) {
  return mode === 'dark' || (mode === 'auto' && !window.matchMedia('(prefers-color-scheme: light)').matches);
}

function applyMaterialPalette(syncImmediate = false) {
  const dark = isDarkResolved();
  const seed = activeSeedHex();
  const { h, s } = rgbToHsl(...Object.values(hexToRgb(seed)));
  const sat = Math.max(36, Math.min(82, s || 58));

  let tokens;
  if (dark) {
    const primary = hslToHex(h, Math.min(90, sat + 10), 82);
    const onPrimary = hslToHex(h, Math.min(72, sat), 22);
    const priCont = hslToHex(h, Math.min(62, sat), 32);
    const onPriCont = hslToHex(h, Math.min(85, sat + 8), 90);
    const secCont = hslToHex(h, Math.max(14, sat * 0.28), 28);
    const onSecCont = hslToHex(h, Math.max(18, sat * 0.35), 90);
    const bg = pureBlack ? '#000000' : hslToHex(h, 14, 8.2);
    const surf = pureBlack ? '#09090b' : hslToHex(h, 14, 10.8);
    const s1 = pureBlack ? '#111115' : hslToHex(h, 14, 13.5);
    const s2 = pureBlack ? '#1a1a20' : hslToHex(h, 13, 17.5);
    const s3 = pureBlack ? '#24242c' : hslToHex(h, 12, 22.0);
    const fabBg = hslToHex(h, Math.min(72, sat + 6), 62);
    const heroWave = pureBlack ? mixRgb('#0d0c14', seed, 0.22) : hslToHex(h, Math.max(18, sat * 0.34), 19.5);
    tokens = {
      '--md-bg': bg, '--md-surface': surf, '--md-surface-1': s1, '--md-surface-2': s2, '--md-surface-3': s3,
      '--md-on-surface': '#e6e0e9', '--md-on-surface-var': '#c8c2ce', '--md-outline': '#8d8795',
      '--md-outline-variant': 'rgba(202,196,208,0.11)',
      '--md-primary': primary, '--md-on-primary': onPrimary,
      '--md-primary-container': priCont, '--md-on-primary-container': onPriCont,
      '--md-secondary-container': secCont, '--md-on-secondary-container': onSecCont,
      '--md-seg-border': 'rgba(255,255,255,0.06)',
      '--md-primary-tint': rgba(primary, 0.13), '--md-primary-glow': rgba(primary, 0.22),
      '--md-fab-bg': fabBg, '--md-fab-fg': '#ffffff', '--md-fab-aura': rgba(fabBg, 0.44),
      '--md-hero-wave': heroWave,
      '--md-run-bg': 'rgba(34,197,94,0.20)', '--md-run-fg': '#4ade80',
      '--md-ok': '#7ee787', '--md-ok-bg': 'rgba(126,231,135,0.14)',
      '--md-warn': '#f2c97d', '--md-warn-bg': 'rgba(242,201,125,0.15)',
      '--md-err': '#f2b8b5', '--md-err-bg': 'rgba(242,184,181,0.16)',
    };
  } else {
    const primary = hslToHex(h, Math.min(76, sat + 4), 42);
    const onPrimary = '#ffffff';
    const priCont = hslToHex(h, Math.min(82, sat + 6), 90);
    const onPriCont = hslToHex(h, Math.min(76, sat), 18);
    const secCont = hslToHex(h, Math.max(36, sat * 0.58), 82);
    const onSecCont = hslToHex(h, Math.min(78, sat * 0.8), 15);
    const bg = mixRgb('#faf8fc', seed, 0.035);
    const surf = mixRgb('#f3eff8', seed, 0.055);
    const s1 = '#ffffff';
    const s2 = mixRgb('#f1ecf7', seed, 0.05);
    const s3 = mixRgb('#e7dff1', seed, 0.07);
    const fabBg = hslToHex(h, Math.min(76, sat + 5), 48);
    const heroWave = hslToHex(h, Math.min(62, sat * 0.68), 91.5);
    tokens = {
      '--md-bg': bg, '--md-surface': surf, '--md-surface-1': s1, '--md-surface-2': s2, '--md-surface-3': s3,
      '--md-on-surface': '#1d1b20', '--md-on-surface-var': '#49454f', '--md-outline': '#76707d',
      '--md-outline-variant': 'rgba(29,27,32,0.10)',
      '--md-primary': primary, '--md-on-primary': onPrimary,
      '--md-primary-container': priCont, '--md-on-primary-container': onPriCont,
      '--md-secondary-container': secCont, '--md-on-secondary-container': onSecCont,
      '--md-seg-border': rgba(primary, 0.32),
      '--md-primary-tint': rgba(primary, 0.11), '--md-primary-glow': rgba(primary, 0.18),
      '--md-fab-bg': fabBg, '--md-fab-fg': '#ffffff', '--md-fab-aura': rgba(fabBg, 0.30),
      '--md-hero-wave': heroWave,
      '--md-run-bg': 'rgba(22,163,74,0.14)', '--md-run-fg': '#15803d',
      '--md-ok': '#1a7f37', '--md-ok-bg': 'rgba(26,127,55,0.12)',
      '--md-warn': '#9a6700', '--md-warn-bg': 'rgba(154,103,0,0.12)',
      '--md-err': '#b3261e', '--md-err-bg': 'rgba(179,38,30,0.11)',
    };
  }

  const root = document.documentElement;
  root.style.colorScheme = dark ? 'dark' : 'light';
  for (const [k, v] of Object.entries(tokens)) root.style.setProperty(k, v);

  document.body.classList.toggle('light', !dark);
  document.body.classList.toggle('pure-black', dark && pureBlack);
  document.body.classList.toggle('compact', compactMode);
  document.body.classList.toggle('ambient-off', !ambientMotion);

  const ambientScene = resolveAmbientScene(seedChoice, seed);
  document.body.dataset.ambientScene = ambientScene;
  setText('ambient-scene-chip', AMBIENT_SCENE_META[ambientScene]?.label || '星云极光');
  ambientEngine.setScene(ambientScene, seed, !dark, !document.body.classList.contains('no-trans'));
  syncFabTheme(ambientScene);

  const META = {
    auto: ['brightness_auto', '跟随系统'],
    light: ['light_mode', '浅色'],
    dark: ['dark_mode', '深色']
  };
  const [ico, txt] = META[themeMode] || META.auto;
  if ($('theme-icon')) $('theme-icon').textContent = ico;
  if ($('theme-label')) $('theme-label').textContent = txt;
  if ($('theme-btn')) $('theme-btn').dataset.tip = '主题：' + txt;
  if ($('seed-hex-label')) $('seed-hex-label').textContent = seed.toUpperCase();
  if ($('sys-accent-dot')) $('sys-accent-dot').style.background = systemAccentHex;
  if ($('custom-dot')) $('custom-dot').style.background = customSeedHex;

  document.querySelectorAll('#theme-seg .seg').forEach((b) => {
    b.classList.toggle('active', b.dataset.themeMode === themeMode);
  });
  if (typeof activePage !== 'undefined' && activePage === 'theme') {
    syncSegThumb('theme-seg', syncImmediate);
  }
  document.querySelectorAll('#swatch-grid .swatch-card').forEach((c) => {
    const ds = c.dataset.seed;
    const isCustom = !ds;
    const active = isCustom
      ? (seedChoice !== 'system' && !['#7c5dff', '#3b82f6', '#0ea5a0', '#e05375', '#e59824', '#3ba55d'].includes(seedChoice.toLowerCase()))
      : ds.toLowerCase() === seedChoice.toLowerCase();
    c.classList.toggle('active', active);
  });
  if ($('sw-pure-black')) $('sw-pure-black').classList.toggle('on', pureBlack);
  if ($('sw-compact')) $('sw-compact').classList.toggle('on', compactMode);
  if ($('sw-rail-expand')) $('sw-rail-expand').classList.toggle('on', railDefaultOpen);
  if ($('sw-ambient')) $('sw-ambient').classList.toggle('on', ambientMotion);

  post({ action: 'theme', dark, bg: tokens['--md-bg'] });
}

function runViewRipple(originEl, applyFn) {
  const el = originEl || $('theme-btn');
  const r = el ? el.getBoundingClientRect() : { left: 40, top: innerHeight - 40, width: 0, height: 0 };
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  const rad = Math.hypot(Math.max(cx, innerWidth - cx), Math.max(cy, innerHeight - cy));
  document.documentElement.style.setProperty('--ripple-x', cx + 'px');
  document.documentElement.style.setProperty('--ripple-y', cy + 'px');
  document.documentElement.style.setProperty('--ripple-r', rad + 'px');

  if (!document.startViewTransition || document.body.classList.contains('no-trans')) {
    applyFn();
    return;
  }
  const vt = document.startViewTransition(() => applyFn());
  vt.finished.catch(() => {});
}

function setThemeWithRipple(nextMode, originEl) {
  const prevDark = !document.body.classList.contains('light');
  const nextDark = isDarkResolved(nextMode);
  themeMode = nextMode;
  localStorage.setItem('jx-theme-mode', themeMode);
  if (prevDark !== nextDark) {
    runViewRipple(originEl, () => applyMaterialPalette(true));
  } else {
    applyMaterialPalette(false);
  }
}

window.applyThemeFromHost = (t) => setThemeWithRipple(t, $('theme-btn'));

/* ==================== Helpers & Formatting ==================== */
const setText = (id, v) => { const e = $(id); if (e) e.textContent = v; };
function setDot(el, state) {
  if (!el) return;
  el.className = 'dot ' + (state === 'green' ? 'dot-green' : state === 'warn' ? 'dot-warn' : state === 'gray' ? 'dot-gray' : 'dot-red');
}
function fmtTime(ms) {
  if (!ms) return '—';
  return new Date(ms).toLocaleTimeString('zh-CN', { hour12: false }).slice(0, 5);
}
function fmtDur(min) {
  if (min == null || isNaN(min)) return '—';
  const m = Math.max(0, Math.round(min));
  if (m < 60) return m + 'm';
  return Math.floor(m / 60) + 'h' + String(m % 60).padStart(2, '0') + 'm';
}

function setPillContent(pill, msg, spin = false) {
  if (!pill) return;
  pill.textContent = '';
  if (spin) {
    const ic = document.createElement('span');
    ic.className = 'ms spin';
    ic.textContent = 'sync';
    pill.appendChild(ic);
  }
  const sp = document.createElement('span');
  sp.textContent = msg;
  pill.appendChild(sp);
}

function schedulePillDismiss(pill, delay = 1500) {
  if (!pill) return;
  clearTimeout(pill._hideTimer);
  pill._hideTimer = setTimeout(() => {
    pill.classList.remove('show');
    setTimeout(() => pill.remove(), 260);
  }, delay);
}

function createToastPill(msg, opts = {}) {
  const stack = $('toast-stack');
  if (!stack || !msg) return null;
  const pill = document.createElement('div');
  pill.className = 'toast-pill';
  setPillContent(pill, msg, !!opts.spin);
  stack.appendChild(pill);
  requestAnimationFrame(() => pill.classList.add('show'));
  if (!opts.sticky) {
    schedulePillDismiss(pill, opts.duration ?? 2400);
  }
  return pill;
}

function toast(msg, opts = {}) {
  return createToastPill(msg, opts);
}

/* ==================== Sparklines ==================== */
const vramHist = DEMO || !HAS_HOST ? [1.8, 1.9, 2.3, 2.3, 3.8, 4.9, 4.9, 3.2, 2.5, 2.4, 2.4, 2.6] : [];
const memHist = DEMO || !HAS_HOST ? [10.1, 10.2, 10.3, 10.2, 10.4, 10.4, 10.5, 10.4, 10.4] : [];

function pushHist(arr, val, maxLen = 22) {
  if (val == null || isNaN(val)) return;
  arr.push(Number(val));
  if (arr.length > maxLen) arr.shift();
}

function drawSpark(arr, lineId, areaId, w, h, fixedMax) {
  const line = $(lineId);
  const area = areaId ? $(areaId) : null;
  if (!line) return;
  if (!arr.length) {
    line.setAttribute('d', '');
    if (area) area.setAttribute('d', '');
    if (lineId === 'vram-line') {
      if ($('vram-tip')) $('vram-tip').style.opacity = '0';
    }
    return;
  }
  const pts = arr.length === 1 ? [arr[0], arr[0]] : arr;
  const max = fixedMax > 0 ? fixedMax : Math.max(...pts, 1);
  const min = fixedMax > 0 ? 0 : Math.min(...pts) * 0.85;
  const span = Math.max(max - min, 0.1);
  const coords = pts.map((v, i) => {
    const x = 3 + (i / (pts.length - 1)) * (w - 6);
    const y = h - 3 - ((v - min) / span) * (h - 6);
    return [Number(x.toFixed(1)), Number(y.toFixed(1))];
  });
  const d = coords.map(([x, y], i) => (i === 0 ? `M${x},${y}` : `L${x},${y}`)).join(' ');
  line.setAttribute('d', d);
  const last = coords[coords.length - 1];
  if (area) {
    area.setAttribute('d', `${d} L${last[0]},${h} L${coords[0][0]},${h} Z`);
  }
  if (lineId === 'vram-line') {
    const tip = $('vram-tip');
    if (tip) {
      tip.style.left = ((last[0] / w) * 100).toFixed(2) + '%';
      tip.style.top = ((last[1] / h) * 100).toFixed(2) + '%';
      tip.style.opacity = '1';
    }
  }
}

/* ==================== Expressive Polar Curves & Hero Anim ==================== */
function polarWavePath(lobes, rBase, amp, phase = 0, steps = 144) {
  const pts = [];
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const r = rBase + amp * Math.cos(lobes * (a - phase));
    const x = 50 + r * Math.cos(a);
    const y = 50 + r * Math.sin(a);
    pts.push((i === 0 ? 'M' : 'L') + x.toFixed(2) + ',' + y.toFixed(2));
  }
  return pts.join(' ') + ' Z';
}

let currentFabScene = 'violet';
let currentFabRatio = 0;
let fabTargetRatio = -1;
let fabMorphRaf = 0;

function setFabPathD(d) {
  const fab = $('hero-fab-path');
  const clip = $('hero-fab-clip-path');
  const rim = $('hero-fab-rim');
  if (fab) fab.setAttribute('d', d);
  if (clip) clip.setAttribute('d', d);
  if (rim) rim.setAttribute('d', d);
}

function fabShapePath(sc, ratio) {
  const t = Math.max(0, ratio);
  const steps = sc === 'amber' ? 192 : sc === 'sakura' ? 160 : sc === 'ocean' ? 96 : 128;
  const pts = [];
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    let r;
    if (sc === 'violet') {
      r = (38.2 - 0.6 * t) + (5.6 - 0.2 * t) * Math.cos(4 * a) + (1.4 + 4.4 * t) * Math.cos(8 * a);
    } else if (sc === 'jade') {
      const rot = (Math.PI / 4) * t;
      const u = a - rot;
      const s = 38.5 + 0.7 * t;
      const dSide = 43.2 + 3.6 * t;
      const cu = Math.abs(Math.cos(u));
      const su = Math.abs(Math.sin(u));
      const dAxis = Math.max(cu, su);
      const dDiag = (cu + su) / Math.SQRT2;
      r = 1 / Math.pow(Math.pow(dAxis / s, 14) + Math.pow(dDiag / dSide, 14), 1 / 14);
    } else if (sc === 'sakura') {
      const sector = (Math.PI * 2) / 5;
      const ang = ((a + Math.PI / 2 + sector / 2) % sector + sector) % sector;
      const d = Math.abs(ang / sector - 0.5) * 2;
      const petal = Math.pow(Math.max(0, 1 - d * d), 0.58);
      const notch = Math.exp(-Math.pow(d / 0.145, 2)) * (0.20 + 0.10 * t);
      r = (34.8 - 4.2 * t) + (9.8 + 9.2 * t) * Math.max(0, petal - notch);
    } else if (sc === 'amber') {
      const c12 = Math.max(-1, Math.min(1, Math.cos(12 * a)));
      const tri12 = 1 - (2 / Math.PI) * Math.acos(c12);
      const alt = 0.5 + 0.5 * Math.cos(6 * a);
      r = (40.5 - 4.2 * t) + (2.6 + 6.4 * t) * Math.pow(tri12, 1.35) + (0.5 + 3.4 * t) * alt * Math.pow(tri12, 1.1);
    } else if (sc === 'forest') {
      const b = a + Math.PI / 4;
      const leafBody = Math.pow(Math.abs(Math.cos(b)), 1.65);
      r = (35.5 - 1.5 * t) + (10.5 + 4.8 * t) * leafBody + (1.4 * t) * Math.cos(6 * b);
    } else {
      r = (43.0 + 0.6 * t) + (2.6 * t) * Math.cos(3 * a - 0.4) + (1.7 * t) * Math.sin(5 * a + 0.8);
    }
    r = Math.max(26, Math.min(49.6, r));
    const x = 50 + r * Math.cos(a);
    const y = 50 + r * Math.sin(a);
    pts.push((i === 0 ? 'M' : 'L') + x.toFixed(2) + ',' + y.toFixed(2));
  }
  return pts.join(' ') + ' Z';
}

function buildThemeFabDefs(sc) {
  const playGrad = '<linearGradient id="fab-grad-play" x1="15%" y1="10%" x2="88%" y2="92%">'
    + '<stop offset="0%" stop-color="color-mix(in srgb, var(--md-primary-container) 86%, #ffffff 14%)"/>'
    + '<stop offset="58%" stop-color="var(--md-primary-container)"/>'
    + '<stop offset="100%" stop-color="var(--md-secondary-container)"/>'
    + '</linearGradient>';
  if (sc === 'sakura' || sc === 'amber') {
    const cx = sc === 'sakura' ? '44%' : '50%';
    const cy = sc === 'sakura' ? '40%' : '50%';
    return playGrad
      + `<radialGradient id="fab-grad-stop" cx="${cx}" cy="${cy}" r="62%">`
      + '<stop offset="0%" stop-color="color-mix(in srgb, var(--md-fab-bg) 72%, #ffffff 28%)"/>'
      + '<stop offset="55%" stop-color="var(--md-fab-bg)"/>'
      + '<stop offset="100%" stop-color="color-mix(in srgb, var(--md-fab-bg) 76%, #000000 24%)"/>'
      + '</radialGradient>';
  }
  return playGrad
    + '<linearGradient id="fab-grad-stop" x1="14%" y1="12%" x2="88%" y2="90%">'
    + '<stop offset="0%" stop-color="color-mix(in srgb, var(--md-fab-bg) 76%, #ffffff 24%)"/>'
    + '<stop offset="52%" stop-color="var(--md-fab-bg)"/>'
    + '<stop offset="100%" stop-color="color-mix(in srgb, var(--md-fab-bg) 78%, #000000 22%)"/>'
    + '</linearGradient>';
}

function buildThemeFabArt(sc) {
  if (sc === 'violet') {
    let ticks = '';
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const x1 = (50 + 28 * Math.cos(a)).toFixed(1), y1 = (50 + 28 * Math.sin(a)).toFixed(1);
      const x2 = (50 + 36 * Math.cos(a)).toFixed(1), y2 = (50 + 36 * Math.sin(a)).toFixed(1);
      ticks += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="rgba(255,255,255,0.42)" stroke-width="1.2" stroke-linecap="round"/>`;
    }
    return '<circle cx="50" cy="50" r="29" fill="none" stroke="rgba(255,255,255,0.32)" stroke-width="1" stroke-dasharray="3 4"/>'
      + '<path d="M50,23 L57,43 L77,50 L57,57 L50,77 L43,57 L23,50 L43,43 Z" fill="rgba(255,255,255,0.10)" stroke="rgba(255,255,255,0.34)" stroke-width="0.9"/>'
      + ticks;
  }
  if (sc === 'ocean') {
    return '<g class="fab-ocean-level">'
      + '<g class="fab-ocean-wave-back"><path d="M-20,54 Q5,44 30,54 T80,54 T130,54 T180,54 T230,54 T280,54 L280,115 L-20,115 Z" fill="var(--md-primary)" fill-opacity="0.28"/></g>'
      + '<g class="fab-ocean-wave-front"><path d="M-20,60 Q5,50 30,60 T80,60 T130,60 T180,60 T230,60 T280,60 L280,115 L-20,115 Z" fill="rgba(255,255,255,0.24)"/></g>'
      + '</g>'
      + '<ellipse cx="36" cy="24" rx="16" ry="7" transform="rotate(-24 36 24)" fill="rgba(255,255,255,0.22)"/>';
  }
  if (sc === 'jade') {
    const oct = (r, rot) => {
      const pts = [];
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + rot;
        pts.push((50 + r * Math.cos(a)).toFixed(1) + ',' + (50 + r * Math.sin(a)).toFixed(1));
      }
      return 'M' + pts.join(' L') + ' Z';
    };
    return `<path d="${oct(33, Math.PI / 8)}" fill="rgba(255,255,255,0.08)" stroke="rgba(255,255,255,0.36)" stroke-width="1"/>`
      + `<path d="${oct(24, 0)}" fill="none" stroke="rgba(255,255,255,0.24)" stroke-width="0.9"/>`
      + '<line x1="20" y1="20" x2="34" y2="34" stroke="rgba(255,255,255,0.34)" stroke-width="1.1"/>'
      + '<line x1="80" y1="20" x2="66" y2="34" stroke="rgba(255,255,255,0.34)" stroke-width="1.1"/>'
      + '<line x1="20" y1="80" x2="34" y2="66" stroke="rgba(255,255,255,0.34)" stroke-width="1.1"/>'
      + '<line x1="80" y1="80" x2="66" y2="66" stroke="rgba(255,255,255,0.34)" stroke-width="1.1"/>';
  }
  if (sc === 'sakura') {
    let veins = '';
    let stamens = '';
    for (let i = 0; i < 5; i++) {
      const a = -Math.PI / 2 + (i / 5) * Math.PI * 2;
      const x1 = (50 + 13 * Math.cos(a)).toFixed(1), y1 = (50 + 13 * Math.sin(a)).toFixed(1);
      const x2 = (50 + 34 * Math.cos(a)).toFixed(1), y2 = (50 + 34 * Math.sin(a)).toFixed(1);
      veins += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="rgba(255,255,255,0.40)" stroke-width="1.25" stroke-linecap="round"/>`;
      const sa = a + Math.PI / 5;
      const sx = (50 + 19.5 * Math.cos(sa)).toFixed(1), sy = (50 + 19.5 * Math.sin(sa)).toFixed(1);
      stamens += `<circle cx="${sx}" cy="${sy}" r="1.8" fill="#fde68a" opacity="0.9"/>`;
    }
    return '<circle cx="50" cy="50" r="15" fill="rgba(255,255,255,0.14)"/>' + veins + stamens;
  }
  if (sc === 'amber') {
    let ticks = '';
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const r1 = i % 2 === 0 ? 24 : 26.5;
      const x1 = (50 + r1 * Math.cos(a)).toFixed(1), y1 = (50 + r1 * Math.sin(a)).toFixed(1);
      const x2 = (50 + 32.5 * Math.cos(a)).toFixed(1), y2 = (50 + 32.5 * Math.sin(a)).toFixed(1);
      ticks += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="rgba(255,255,255,0.46)" stroke-width="${i % 2 === 0 ? '1.35' : '0.9'}" stroke-linecap="round"/>`;
    }
    return '<circle cx="50" cy="50" r="32.5" fill="none" stroke="rgba(255,255,255,0.34)" stroke-width="1"/>'
      + '<circle cx="50" cy="50" r="22" fill="rgba(255,255,255,0.10)" stroke="rgba(255,255,255,0.24)" stroke-width="0.9"/>'
      + ticks;
  }
  if (sc === 'forest') {
    return '<line x1="21" y1="79" x2="79" y2="21" stroke="rgba(255,255,255,0.44)" stroke-width="1.5" stroke-linecap="round"/>'
      + '<path d="M34,66 Q33,52 44,44 M34,66 Q48,67 56,56" fill="none" stroke="rgba(255,255,255,0.34)" stroke-width="1.15" stroke-linecap="round"/>'
      + '<path d="M47,53 Q46,40 56,33 M47,53 Q60,54 67,44" fill="none" stroke="rgba(255,255,255,0.34)" stroke-width="1.15" stroke-linecap="round"/>'
      + '<path d="M60,40 Q59,30 67,25 M60,40 Q70,41 75,33" fill="none" stroke="rgba(255,255,255,0.30)" stroke-width="1.1" stroke-linecap="round"/>';
  }
  return '';
}

function buildThemeRingSvg(sc) {
  if (sc === 'violet') {
    const star = (cx, cy, r) => `M${cx},${(cy - r).toFixed(1)} L${(cx + r * 0.34).toFixed(1)},${(cy - r * 0.34).toFixed(1)} L${(cx + r).toFixed(1)},${cy} L${(cx + r * 0.34).toFixed(1)},${(cy + r * 0.34).toFixed(1)} L${cx},${(cy + r).toFixed(1)} L${(cx - r * 0.34).toFixed(1)},${(cy + r * 0.34).toFixed(1)} L${(cx - r).toFixed(1)},${cy} L${(cx - r * 0.34).toFixed(1)},${(cy - r * 0.34).toFixed(1)} Z`;
    return '<ellipse cx="50" cy="50" rx="48.5" ry="26" transform="rotate(-26 50 50)" fill="none" stroke="var(--md-primary)" stroke-width="1.45" stroke-opacity="0.78"/>'
      + '<ellipse cx="50" cy="50" rx="47.5" ry="22" transform="rotate(32 50 50)" fill="none" stroke="var(--md-primary)" stroke-width="1.05" stroke-dasharray="4 4" stroke-opacity="0.54"/>'
      + `<path d="${star(93.6, 28.8, 4.4)}" fill="var(--md-primary)" opacity="0.96"/>`
      + `<path d="${star(6.4, 71.2, 3.6)}" fill="var(--md-primary)" opacity="0.86"/>`;
  }
  if (sc === 'ocean') {
    return '<circle cx="50" cy="50" r="42" fill="none" stroke="var(--md-primary)" stroke-width="1.15" stroke-dasharray="5 5" stroke-opacity="0.46"/>'
      + '<circle class="fab-ocean-r1" cx="50" cy="50" r="44" fill="none" stroke="var(--md-primary)" stroke-width="1.85" stroke-opacity="0.82"/>'
      + '<circle class="fab-ocean-r2" cx="50" cy="50" r="44" fill="none" stroke="var(--md-primary)" stroke-width="1.45" stroke-opacity="0.70"/>';
  }
  if (sc === 'jade') {
    return '<polygon points="50,3 97,50 50,97 3,50" fill="none" stroke="var(--md-primary)" stroke-width="0.95" stroke-opacity="0.34"/>'
      + '<path d="M40,12 L50,2 L60,12 M88,40 L98,50 L88,60 M60,88 L50,98 L40,88 M12,60 L2,50 L12,40" fill="none" stroke="var(--md-primary)" stroke-width="2.1" stroke-linecap="square" stroke-opacity="0.86"/>'
      + '<circle cx="50" cy="8.5" r="2.1" fill="var(--md-primary)" opacity="0.92"/>'
      + '<circle cx="91.5" cy="50" r="2.1" fill="var(--md-primary)" opacity="0.92"/>'
      + '<circle cx="50" cy="91.5" r="2.1" fill="var(--md-primary)" opacity="0.92"/>'
      + '<circle cx="8.5" cy="50" r="2.1" fill="var(--md-primary)" opacity="0.92"/>';
  }
  if (sc === 'sakura') {
    const miniPetal = (cx, cy, ang, s) =>
      `<path d="M0,${(-5.5 * s).toFixed(1)} C${(3.8 * s).toFixed(1)},${(-4.2 * s).toFixed(1)} ${(4.6 * s).toFixed(1)},${(1.8 * s).toFixed(1)} 0,${(5.6 * s).toFixed(1)} C${(-4.6 * s).toFixed(1)},${(1.8 * s).toFixed(1)} ${(-3.8 * s).toFixed(1)},${(-4.2 * s).toFixed(1)} 0,${(-5.5 * s).toFixed(1)} M${(-1.2 * s).toFixed(1)},${(-4.8 * s).toFixed(1)} L0,${(-2.6 * s).toFixed(1)} L${(1.2 * s).toFixed(1)},${(-4.8 * s).toFixed(1)}" transform="translate(${cx} ${cy}) rotate(${ang})" fill="var(--md-primary)" fill-opacity="0.88"/>`;
    return '<circle cx="50" cy="50" r="44.5" fill="none" stroke="var(--md-primary)" stroke-width="1.05" stroke-dasharray="2 6" stroke-linecap="round" stroke-opacity="0.46"/>'
      + miniPetal(89.5, 29, 42, 1.05)
      + miniPetal(21, 84, 165, 0.92)
      + miniPetal(19, 17, -48, 0.85);
  }
  if (sc === 'amber') {
    return '<circle cx="50" cy="50" r="44.8" fill="none" stroke="var(--md-primary)" stroke-width="1.7" stroke-dasharray="3.2 5.4" stroke-linecap="round" stroke-opacity="0.84"/>'
      + '<polygon points="50,1.2 46.8,7.6 53.2,7.6" fill="var(--md-primary)" opacity="0.95"/>'
      + '<polygon points="98.8,50 92.4,46.8 92.4,53.2" fill="var(--md-primary)" opacity="0.95"/>'
      + '<polygon points="50,98.8 46.8,92.4 53.2,92.4" fill="var(--md-primary)" opacity="0.95"/>'
      + '<polygon points="1.2,50 7.6,46.8 7.6,53.2" fill="var(--md-primary)" opacity="0.95"/>'
      + '<circle cx="82.2" cy="17.8" r="2.1" fill="var(--md-primary)" opacity="0.85"/>'
      + '<circle cx="82.2" cy="82.2" r="2.1" fill="var(--md-primary)" opacity="0.85"/>'
      + '<circle cx="17.8" cy="82.2" r="2.1" fill="var(--md-primary)" opacity="0.85"/>'
      + '<circle cx="17.8" cy="17.8" r="2.1" fill="var(--md-primary)" opacity="0.85"/>';
  }
  if (sc === 'forest') {
    const ff = (cls, cx, cy, r) =>
      `<g class="${cls}"><circle cx="${cx}" cy="${cy}" r="${(r * 2.5).toFixed(1)}" fill="#facc15" opacity="0.28"/><circle cx="${cx}" cy="${cy}" r="${r}" fill="#fef08a" opacity="0.98"/></g>`;
    return '<path d="M16,22 A43.5,43.5 0 0 1 83,24" fill="none" stroke="var(--md-primary)" stroke-width="1.35" stroke-linecap="round" stroke-opacity="0.58"/>'
      + '<path d="M84,78 A43.5,43.5 0 0 1 17,76" fill="none" stroke="var(--md-primary)" stroke-width="1.35" stroke-linecap="round" stroke-opacity="0.58"/>'
      + ff('fab-ff-a', 91, 44, 2.5)
      + ff('fab-ff-b', 22, 84, 2.2)
      + ff('fab-ff-a', 28, 12, 1.9)
      + ff('fab-ff-b', 76, 86, 2.0);
  }
  return '';
}

function buildThemeGlyphs(sc) {
  let playHtml = '<path d="M8.5 6.3c0-1.1 1.2-1.8 2.2-1.2l9.2 5.7c.9.6.9 1.9 0 2.4l-9.2 5.7c-1 .6-2.2-.1-2.2-1.2V6.3Z" fill="currentColor"/>';
  let pauseHtml = '<rect x="6.5" y="5.5" width="3.8" height="13" rx="1.9" fill="currentColor"/><rect x="13.7" y="5.5" width="3.8" height="13" rx="1.9" fill="currentColor"/>';
  if (sc === 'violet') {
    playHtml = '<path d="M7.6 5.2L20 12L7.6 18.8L10.2 12Z" fill="currentColor"/>';
    pauseHtml = '<rect x="6.6" y="5.4" width="3.6" height="13.2" rx="0.9" fill="currentColor"/><rect x="13.8" y="5.4" width="3.6" height="13.2" rx="0.9" fill="currentColor"/>';
  } else if (sc === 'ocean') {
    playHtml = '<path d="M8.4 6.6c0-1.3 1.4-2.1 2.5-1.4l8.6 5.4c1.1.7 1.1 2.1 0 2.8l-8.6 5.4c-1.1.7-2.5-.1-2.5-1.4V6.6Z" fill="currentColor"/>';
    pauseHtml = '<rect x="6.2" y="5.4" width="4.4" height="13.2" rx="2.2" fill="currentColor"/><rect x="13.4" y="5.4" width="4.4" height="13.2" rx="2.2" fill="currentColor"/>';
  } else if (sc === 'jade') {
    playHtml = '<polygon points="8,5.4 19.6,12 8,18.6" fill="currentColor"/>';
    pauseHtml = '<rect x="7" y="5.2" width="3.2" height="13.6" rx="0.5" fill="currentColor"/><rect x="13.8" y="5.2" width="3.2" height="13.6" rx="0.5" fill="currentColor"/>';
  } else if (sc === 'sakura') {
    playHtml = '<path d="M8.6 6.8C8.6 5.5 10.1 4.8 11.2 5.5Q16.2 8.4 19.2 11.1C19.8 11.6 19.8 12.4 19.2 12.9Q16.2 15.6 11.2 18.5C10.1 19.2 8.6 18.5 8.6 17.2Z" fill="currentColor"/>';
    pauseHtml = '<rect x="7" y="5.6" width="3.2" height="12.8" rx="1.6" fill="currentColor"/><rect x="13.8" y="5.6" width="3.2" height="12.8" rx="1.6" fill="currentColor"/>';
  } else if (sc === 'amber') {
    playHtml = '<path d="M7.8 5.2L20.2 12L7.8 18.8L9.6 12Z" fill="currentColor"/>';
    pauseHtml = '<rect x="6.2" y="5.2" width="4.1" height="13.6" rx="1.1" fill="currentColor"/><rect x="13.7" y="5.2" width="4.1" height="13.6" rx="1.1" fill="currentColor"/>';
  } else if (sc === 'forest') {
    playHtml = '<path d="M8.4 6.5c0-1.1 1.2-1.8 2.2-1.2C14.8 7.4 18.2 9.8 19.6 11.3c.5.5.5 1 0 1.4-1.4 1.5-4.8 3.9-9 6-1 .5-2.2-.2-2.2-1.3V6.5Z" fill="currentColor"/>';
    pauseHtml = '<rect x="6.6" y="5.5" width="3.8" height="13" rx="1.9" fill="currentColor"/><rect x="13.6" y="5.5" width="3.8" height="13" rx="1.9" fill="currentColor"/>';
  }
  const gp = $('hero-glyph-play');
  const gs = $('hero-glyph-pause');
  if (gp) gp.innerHTML = playHtml;
  if (gs) gs.innerHTML = pauseHtml;
}

function syncFabTheme(scene) {
  currentFabScene = scene || 'violet';
  setFabPathD(fabShapePath(currentFabScene, currentFabRatio));
  const svg = $('hero-fab-svg');
  if (svg && svg.dataset.scene !== currentFabScene) {
    svg.dataset.scene = currentFabScene;
    const defs = $('hero-fab-defs');
    const art = $('hero-fab-art');
    if (defs) defs.innerHTML = buildThemeFabDefs(currentFabScene);
    if (art) art.innerHTML = buildThemeFabArt(currentFabScene);
    buildThemeGlyphs(currentFabScene);
  }
  const ring = $('hero-fab-ring-svg');
  if (ring && ring.dataset.scene !== currentFabScene) {
    ring.dataset.scene = currentFabScene;
    ring.innerHTML = buildThemeRingSvg(currentFabScene);
  }
}

function initExpressiveShapes() {
  const wave = $('hero-wave-path');
  const clover = $('hero-clover-path');
  if (wave) wave.setAttribute('d', polarWavePath(10, 45.4, 3.2, 0, 96));
  if (clover) clover.setAttribute('d', polarWavePath(4, 41.5, 6.8, Math.PI / 4, 72));
  setFabPathD(fabShapePath(currentFabScene, currentFabRatio));
}

function morphFabRatio(targetRatio, immediate = false) {
  if (!$('hero-fab-path')) return;
  if (Math.abs(targetRatio - fabTargetRatio) < 0.01 && !immediate) return;
  fabTargetRatio = targetRatio;
  if (fabMorphRaf) cancelAnimationFrame(fabMorphRaf);
  if (immediate || document.body.classList.contains('no-trans')) {
    currentFabRatio = targetRatio;
    setFabPathD(fabShapePath(currentFabScene, currentFabRatio));
    return;
  }
  const startRatio = currentFabRatio;
  const startT = performance.now();
  const dur = 460;
  const easeOutBack = (t) => {
    const c1 = 1.45, c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  };
  function step(now) {
    const raw = Math.min(1, (now - startT) / dur);
    const k = easeOutBack(raw);
    currentFabRatio = Math.max(0, startRatio + (targetRatio - startRatio) * k);
    setFabPathD(fabShapePath(currentFabScene, currentFabRatio));
    if (raw < 1) fabMorphRaf = requestAnimationFrame(step);
    else {
      currentFabRatio = targetRatio;
      setFabPathD(fabShapePath(currentFabScene, currentFabRatio));
      fabMorphRaf = 0;
    }
  }
  fabMorphRaf = requestAnimationFrame(step);
}

let bridgeStartMs = null;
function fmtHms(ms) {
  if (!ms || ms < 0) return '00:00:00';
  const sec = Math.floor(ms / 1000);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':');
}
function tickUptime() {
  if (!bridgeUp || !bridgeStartMs) {
    setText('hero-uptime-hms', '00:00:00');
    return;
  }
  setText('hero-uptime-hms', fmtHms(Date.now() - bridgeStartMs));
}
setInterval(tickUptime, 1000);

/* ==================== Adaptive Feature Layout ==================== */
let lastFeatures = MINIMAL_DEMO
  ? { comfyui: false, tts: false, sleep: false, backup: false }
  : { comfyui: true, tts: true, sleep: true, backup: true };

function setSpanClass(el, span) {
  if (!el) return;
  el.classList.remove('col-3', 'col-4', 'col-6', 'col-8', 'col-12');
  el.classList.add('col-' + span);
}

function applyFeatureVisibility(features, ttsUp = false) {
  const f = features || lastFeatures;
  lastFeatures = {
    comfyui: f.comfyui !== false,
    tts: f.tts !== false,
    sleep: f.sleep !== false,
    backup: f.backup !== false,
  };
  const showComfy = lastFeatures.comfyui;
  const showTts = lastFeatures.tts;
  const showSleep = lastFeatures.sleep;
  const showBackup = lastFeatures.backup;
  const showFourthNode = showComfy || showTts;

  $('vram-card')?.classList.toggle('hidden', !showComfy);
  $('sleep-card')?.classList.toggle('hidden', !showSleep);
  $('comfy-card')?.classList.toggle('hidden', !showFourthNode);
  $('btn-backup')?.classList.toggle('hidden', !showBackup);
  $('comfy-restart')?.classList.toggle('hidden', !showComfy);
  $('tile-draws')?.classList.toggle('hidden', !showComfy);
  $('tile-debt')?.classList.toggle('hidden', !showSleep);
  $('tts-line')?.classList.toggle('hidden', !showTts);

  // Row 1 spans: 6+3+3, or 8+4, or 12
  if (showComfy && showSleep) {
    setSpanClass($('hero-card'), 6);
    setSpanClass($('vram-card'), 3);
    setSpanClass($('sleep-card'), 3);
  } else if (showComfy || showSleep) {
    setSpanClass($('hero-card'), 8);
    if (showComfy) setSpanClass($('vram-card'), 4);
    if (showSleep) setSpanClass($('sleep-card'), 4);
  } else {
    setSpanClass($('hero-card'), 12);
  }

  // Row 2 service nodes: 3+3+3+3 or 4+4+4
  const nodeSpan = showFourthNode ? 3 : 4;
  setSpanClass($('node-bridge'), nodeSpan);
  setSpanClass($('node-dsh'), nodeSpan);
  setSpanClass($('node-sl'), nodeSpan);

  // Fourth service node adaptation (ComfyUI vs TTS-only)
  const comfyCard = $('comfy-card');
  const comfySw = $('comfy-switch');
  if (comfyCard) {
    if (showComfy) {
      setText('comfy-node-title', showTts ? '画图 / 语音' : 'ComfyUI');
      comfyCard.title = '点击切换 ComfyUI 启停';
      comfyCard.classList.add('clickable');
      if (comfySw) comfySw.classList.remove('hidden');
    } else if (showTts) {
      setText('comfy-node-title', 'TTS 语音');
      comfyCard.title = '本地语音合成状态';
      comfyCard.classList.remove('clickable');
      if (comfySw) comfySw.classList.add('hidden');
      setText('m-comfy', ttsUp ? '在线' : '离线');
      setDot($('m-dot-comfy'), ttsUp ? 'green' : 'gray');
      setText('comfy-sub', '本地服务');
    }
  }

  // Metric grid columns (2 or 3 or 4 visible tiles -> never leave orphan cell)
  const visibleMetrics = 2 + (showComfy ? 1 : 0) + (showSleep ? 1 : 0);
  $('metric-grid')?.classList.toggle('cols-3', visibleMetrics === 3);
}

/* ==================== Status Renderer ==================== */
let heroRunning = false;
let heroDegraded = false;
let heroMissingText = '';
let heroBusy = false;
let bridgeUp = false;
let dshUp = false;
let slUp = false;
let comfyUp = false;
let currentDshPort = 3080;
let dshOpenMode = localStorage.getItem('jx-dsh-open') === 'web' ? 'web' : 'app';
let prevBeatAgoSec = null;
let demoToggleOverride = params.get('state') === 'stopped' ? false : null;

const tweenState = new Map();
function tweenNumber(elId, target, fmtFn, dur = 380) {
  const el = $(elId);
  if (!el) return;
  if (target == null || isNaN(target)) {
    tweenState.delete(elId);
    el.textContent = '—';
    return;
  }
  const to = Number(target);
  const st = tweenState.get(elId);
  if (!st || document.body.classList.contains('no-trans') || Math.abs(st.val - to) < 0.001) {
    if (st?.raf) cancelAnimationFrame(st.raf);
    tweenState.set(elId, { val: to, raf: 0 });
    el.textContent = fmtFn(to);
    return;
  }
  if (st.raf) cancelAnimationFrame(st.raf);
  const from = st.val;
  const t0 = performance.now();
  const entry = { val: from, raf: 0 };
  tweenState.set(elId, entry);
  function step(now) {
    const p = Math.min(1, (now - t0) / dur);
    const e = 1 - Math.pow(1 - p, 3);
    entry.val = from + (to - from) * e;
    el.textContent = fmtFn(p >= 1 ? to : entry.val);
    if (p < 1) entry.raf = requestAnimationFrame(step);
    else { entry.val = to; entry.raf = 0; }
  }
  entry.raf = requestAnimationFrame(step);
}

let heroStateInited = false;
let prevHeroRunning = false;

function syncHeroBtn(immediate = false) {
  const btn = $('hero-toggle');
  const card = $('hero-card');
  if (!btn) return;
  const active = heroRunning || heroBusy;
  const initialSync = !heroStateInited;
  if (card) card.classList.toggle('is-running', active);
  if (heroStateInited && prevHeroRunning !== heroRunning && !immediate) {
    const clover = document.querySelector('.clover-badge');
    if (clover) {
      clover.classList.remove('spin-pop');
      void clover.offsetWidth;
      clover.classList.add('spin-pop');
      setTimeout(() => clover.classList.remove('spin-pop'), 560);
    }
  }
  heroStateInited = true;
  prevHeroRunning = heroRunning;
  ambientEngine.setRunning(heroRunning, initialSync || immediate);

  if (heroBusy) {
    btn.className = 'hero-toggle busy';
    btn.title = '正在执行操作…';
    morphFabRatio(1, immediate);
    return;
  }
  btn.className = 'hero-toggle ' + (heroRunning ? 'stop' : 'play');
  btn.title = heroRunning
    ? '核心服务均运行中 · 点击全部停止'
    : heroDegraded
      ? `服务异常（缺 ${heroMissingText}）· 点击重启全部恢复`
      : '服务已停止 · 点击全部启动';
  morphFabRatio(heroRunning ? 1 : 0, immediate);
}

function updatePortLabels(ports, appName, companionName) {
  const p = ports || {};
  const bPort = p.bridge || 3100;
  const dPort = p.dsh || 3080;
  const slPort = p.snowluma || 3000;
  currentDshPort = dPort;
  setText('port-bridge-num', String(bPort));
  setText('port-dsh-num', String(dPort));
  setText('port-sl-num', String(slPort));
  setText('dsh-open-desc', `点击 DSH 卡片或快速入口时，选择拉起桌面应用还是浏览器网页版（127.0.0.1:${dPort}）`);
  syncDshOpenMode();

  if (appName) {
    setText('doc-title', appName);
    setText('brand-text', appName);
    if ($('brand-mark')) $('brand-mark').title = appName;
    setText('about-app-title', `${appName} · 通用伴聊状态与服务面板`);
  }
  if (companionName) {
    setText('hero-name', companionName);
  }
  const ad = $('about-desc');
  if (ad && p.bridge) {
    ad.innerHTML = `仅以只读方式读取本地状态文件（<code>mode.json</code> / <code>night-rhythm.json</code> / <code>rest.json</code> / <code>token-usage.jsonl</code>）并探测本机服务端口（${bPort} / ${dPort} / ${slPort}），全程不经过模型，也不会写入或改动记忆与对话上下文。`;
  }
}

function render(s) {
  if (!s) return;
  if (s.systemAccent && /^#[0-9a-f]{6}$/i.test(s.systemAccent) && s.systemAccent.toLowerCase() !== systemAccentHex.toLowerCase()) {
    systemAccentHex = s.systemAccent;
    if (seedChoice === 'system') applyMaterialPalette();
    else if ($('sys-accent-dot')) $('sys-accent-dot').style.background = systemAccentHex;
  }

  updatePortLabels(s.ports, s.meta?.appName, s.meta?.companionName);

  const effFeatures = MINIMAL_DEMO
    ? { comfyui: false, tts: false, sleep: false, backup: false }
    : (s.features || lastFeatures);
  const ttsUp = !!s.tts?.up;
  applyFeatureVisibility(effFeatures, ttsUp);

  $('setup-banner')?.classList.toggle('hidden', DEMO || !HAS_HOST || !s.meta || s.meta.configured !== false);

  const upBridge = demoToggleOverride === false ? false : !!s.bridge?.up;
  const upDsh = demoToggleOverride === false ? false : !!s.dsh?.up;
  const upSl = demoToggleOverride === false ? false : !!s.snowluma?.up;
  const allCoreUp = upBridge && upDsh && upSl;
  const anyCoreUp = upBridge || upDsh || upSl;
  const missingCore = [];
  if (!upBridge) missingCore.push('桥接');
  if (!upDsh) missingCore.push('DSH');
  if (!upSl) missingCore.push('SnowLuma');

  heroRunning = allCoreUp;
  heroDegraded = anyCoreUp && !allCoreUp;
  heroMissingText = missingCore.join('、');
  bridgeUp = upBridge;
  dshUp = upDsh;
  slUp = upSl;
  syncHeroBtn();

  if (upBridge) {
    if (s.bridgeStartMs) bridgeStartMs = s.bridgeStartMs;
    else if (s.bridgeUptimeMin != null && !bridgeStartMs) bridgeStartMs = Date.now() - s.bridgeUptimeMin * 60000;
  } else {
    bridgeStartMs = null;
  }
  tickUptime();

  const asleep = effFeatures.sleep && s.sleep?.asleep === true;
  const napping = effFeatures.sleep && s.sleep?.napping === true;
  const sleeping = allCoreUp && (asleep || napping);
  const recentTalk = s.activityAgoMin != null && s.activityAgoMin < 15;

  if ($('hero-card')) $('hero-card').classList.toggle('is-asleep', sleeping);
  if ($('sleep-card')) {
    $('sleep-card').classList.toggle('is-asleep', sleeping);
    $('sleep-card').classList.toggle('is-live', allCoreUp);
  }

  const pillStateText = allCoreUp
    ? (napping ? '运行中 · 小睡' : asleep ? '运行中 · 在睡' : '运行中')
    : heroDegraded
      ? ('未就绪 · 缺 ' + missingCore.join('/'))
      : '已停止';
  const topStateText = allCoreUp
    ? (napping ? '小睡中' : asleep ? '在睡' : recentTalk ? '在线 · 刚说过话' : '在线')
    : heroDegraded
      ? ('异常 · 缺 ' + missingCore.join('/'))
      : '服务离线';
  const railStateText = heroDegraded ? '服务异常' : topStateText;
  const dotType = allCoreUp ? (asleep || napping ? 'gray' : 'green') : heroDegraded ? 'warn' : 'red';
  setDot($('hero-dot'), dotType);
  setDot($('tb-pill-dot'), dotType);
  setDot($('rail-dot'), dotType);

  const heroPill = $('hero-state-pill');
  if (heroPill) {
    heroPill.classList.toggle('running', allCoreUp);
    heroPill.classList.toggle('degraded', heroDegraded);
    heroPill.classList.toggle('stopped', !anyCoreUp);
  }
  setText('hero-state', pillStateText);
  setText('tb-pill-text', (DEMO ? '演示 · ' : '') + topStateText + (s.mode && s.mode !== 'unknown' && s.mode !== 'unconfigured' ? ' · ' + s.mode : ''));
  setText('rail-status-text', railStateText);
  if ($('rail-status')) $('rail-status').dataset.tip = '当前：' + topStateText;

  setText('hero-mode', s.mode && s.mode !== 'unknown' && s.mode !== 'unconfigured' ? s.mode : (s.meta?.configured === false ? '未配置' : '未知模式'));
  const talkStr = s.lastTalkAgoMin != null ? (s.lastTalkAgoMin < 1 ? '刚刚' : fmtDur(s.lastTalkAgoMin) + '前') : '—';
  const beatStr = s.bridge?.beatAgoSec != null ? Math.round(s.bridge.beatAgoSec) + ' 秒前' : '—';
  setText('hero-talk-chip', recentTalk ? '刚说过话' : ('对话 ' + talkStr));
  setText('hero-sub', `${beatStr} · ${talkStr}`);
  setText('k-talk-meta', `上次对话 ${talkStr}`);

  // VRAM Telemetry
  comfyUp = !!s.comfy?.up;
  const qCount = s.comfy?.queue ?? 0;
  if (effFeatures.comfyui) {
    const vUsed = s.comfy?.vramUsedGB;
    const vTot = s.comfy?.vramTotalGB;
    tweenNumber('stat-vram', vUsed, (v) => v.toFixed(1));
    setText('vram-sub', vTot ? `共 ${vTot} GB` : comfyUp ? '已连接' : '未启动');
    const vPct = vTot ? Math.min(100, (vUsed / vTot) * 100) : 0;
    if ($('bar-vram')) $('bar-vram').style.width = vPct + '%';
    pushHist(vramHist, vUsed != null ? vUsed : 0);
    drawSpark(vramHist, 'vram-line', 'vram-area', 180, 38, vTot || 8);
    setText('comfy-foot', effFeatures.tts ? `队列 ${qCount} · TTS ${ttsUp ? '在线' : '离线'}` : `队列 ${qCount}`);
    if ($('vram-card')) $('vram-card').classList.toggle('is-live', upBridge && comfyUp);
  } else if ($('vram-card')) {
    $('vram-card').classList.remove('is-live');
  }
  setText('tts-line', `TTS ${ttsUp ? '在线' : '离线'}`);

  // Sleep Card
  if (effFeatures.sleep && s.sleep) {
    setText('sleep-bed', fmtTime(s.sleep.bedAt));
    setText('sleep-wake', fmtTime(s.sleep.wakeAt));
    const bedMs = s.sleep.bedAt || 0;
    const baseBedMs = s.sleep.baseBedAt || bedMs;
    const nowMs = Date.now();
    const stillIn = !s.sleep.wakeAt || nowMs < s.sleep.wakeAt;
    const over = !asleep && !napping && baseBedMs && nowMs > baseBedMs && stillIn;
    const napRemain = napping && s.sleep.napUntil ? Math.max(0, Math.floor((s.sleep.napUntil - nowMs) / 60000)) : null;
    const nap = s.nap || {};
    const showNap = !asleep && !over && s.sleep.bedSource !== 'plan' && nap.inWindow;

    const sc = $('sleep-count');
    const srcChip = $('sleep-src');
    if (showNap) {
      setText('sleep-cap', '小睡概率');
      setText('sleep-src', `${nap.startHour}:00-${nap.endHour}:00`);
      setText('sleep-count', (nap.chancePct || 0) + '%');
      if (sc) sc.classList.remove('over');
      if (srcChip) srcChip.classList.remove('over');
      if ($('bar-sleep')) $('bar-sleep').style.width = Math.min(100, nap.chancePct || 0) + '%';
    } else {
      setText('sleep-cap', napping ? '小睡结束' : asleep ? '距离起床' : over ? '已熬夜' : '距离睡觉');
      setText('sleep-src', over ? '已过入睡点' : (s.sleep.bedSource === 'plan' ? '今晚计划' : '基准估时'));
      if (sc) sc.classList.toggle('over', !!over);
      if (srcChip) srcChip.classList.toggle('over', !!over);
      const val = napping ? (napRemain == null ? '—' : fmtDur(napRemain)) : over ? (Math.floor((nowMs - baseBedMs) / 60000) + 'm') : fmtDur(s.sleep.remainMin);
      setText('sleep-count', val);
      let sleepPct = 20;
      if (s.sleep.bedAt && s.sleep.wakeAt && asleep) {
        const span = Math.max(1, s.sleep.wakeAt - s.sleep.bedAt);
        sleepPct = Math.max(5, Math.min(100, ((nowMs - s.sleep.bedAt) / span) * 100));
      } else if (!asleep && s.sleep.remainMin != null) {
        sleepPct = Math.max(8, Math.min(100, 100 - (s.sleep.remainMin / (16 * 60)) * 100));
      }
      if ($('bar-sleep')) $('bar-sleep').style.width = sleepPct + '%';
    }

    const bell = document.querySelector('.bell-btn');
    if (bell) {
      bell.classList.toggle('idle', !asleep);
      bell.disabled = !asleep;
      bell.title = asleep ? '叫醒（立刻检查未读）' : '醒着，不用叫';
    }
  } else if (effFeatures.sleep) {
    setText('sleep-bed', '—');
    setText('sleep-wake', '—');
    setText('sleep-count', '—');
    setText('sleep-src', '暂无数据');
  }

  // Service Nodes
  bridgeUp = upBridge;
  dshUp = upDsh;
  slUp = upSl;
  syncServiceNodeUI('bridge');
  syncServiceNodeUI('dsh');
  syncServiceNodeUI('sl');
  if (effFeatures.comfyui) {
    syncServiceNodeUI('comfy', qCount);
  } else if ($('comfy-card')) {
    $('comfy-card').classList.remove('node-online', 'node-busy');
  }

  // Metrics
  tweenNumber('k-turns', s.todayTurns ?? 0, (v) => Math.round(v) + ' 轮');
  if (effFeatures.comfyui) setText('k-draws', (s.todayDraws ?? 0) + ' 张');
  if (effFeatures.sleep) setText('k-debt', fmtDur(s.sleep?.debtMin ?? 0));
  tweenNumber('k-mem', s.memMB, (v) => v.toFixed(1) + ' MB');
  setText('k-beat', beatStr);
  const beatAgo = s.bridge?.beatAgoSec;
  const beatWarn = upBridge && (beatAgo ?? 0) > 120;
  setDot($('hb-dot'), upBridge ? (beatWarn ? 'warn' : 'green') : 'red');
  const hbBar = $('heartbeat-bar');
  if (hbBar) {
    hbBar.classList.toggle('is-alive', upBridge && !beatWarn);
    hbBar.classList.toggle('is-warn', beatWarn);
    hbBar.classList.toggle('is-offline', !upBridge);
    if (upBridge && beatAgo != null && prevBeatAgoSec != null && beatAgo < prevBeatAgoSec) {
      hbBar.classList.remove('beat-flash');
      void hbBar.offsetWidth;
      hbBar.classList.add('beat-flash');
      setTimeout(() => hbBar.classList.remove('beat-flash'), 700);
    }
  }
  prevBeatAgoSec = beatAgo != null ? beatAgo : null;
  pushHist(memHist, s.memMB);
  drawSpark(memHist, 'mem-line', null, 64, 20, 0);
}

/* ==================== Navigation & Rail ==================== */
const PAGE_TITLES = { dash: '仪表盘', schedule: '日程', log: '日志', theme: '外观', settings: '环境配置', about: '关于' };
let activePage = 'dash';
let logPollTimer = null;

function syncRailIndicator() {
  const ind = $('rail-indicator');
  const activeBtn = document.querySelector('.rail-btn[data-page].active');
  if (!ind || !activeBtn) return;
  ind.style.setProperty('--ind-y', activeBtn.offsetTop + 'px');
}

function syncSegThumb(groupId, immediate = false) {
  const grp = $(groupId);
  if (!grp) return;
  const thumb = grp.querySelector('.seg-thumb');
  const active = grp.querySelector('.seg.active');
  if (!thumb || !active || active.offsetWidth === 0) return;
  if (immediate) thumb.style.transition = 'none';
  thumb.style.width = active.offsetWidth + 'px';
  thumb.style.transform = `translateX(${active.offsetLeft}px)`;
  if (immediate) {
    void thumb.offsetWidth;
    thumb.style.transition = '';
  }
}

function switchPage(page) {
  if (!PAGE_TITLES[page]) page = 'dash';
  const changed = activePage !== page;
  activePage = page;
  document.querySelectorAll('.rail-btn[data-page]').forEach((b) => {
    b.classList.toggle('active', b.dataset.page === page);
  });
  syncRailIndicator();

  Object.keys(PAGE_TITLES).forEach((p) => {
    const sec = $('page-' + p);
    if (sec) sec.classList.toggle('active', p === page);
  });
  const titleEl = $('page-title');
  if (titleEl) {
    titleEl.textContent = PAGE_TITLES[page];
    if (changed) {
      titleEl.classList.remove('title-swap');
      void titleEl.offsetWidth;
      titleEl.classList.add('title-swap');
    }
  }
  $('main-scroll')?.scrollTo({ top: 0, behavior: 'auto' });

  if (page === 'log') {
    syncSegThumb('log-filters', true);
    if (HAS_HOST && !DEMO) post({ action: 'log' });
    else renderLogs(DEMO_LOG_TEXT);
    syncLogPolling();
  } else {
    stopLogPolling();
  }
  if (page === 'theme') {
    syncSegThumb('theme-seg', true);
  }
  if (page === 'dash') {
    requestAnimationFrame(() => ambientEngine.resize());
  }
  if (page === 'schedule') {
    syncSegThumb('sched-filters', true);
    syncSegThumb('sched-view-seg', true);
    if (HAS_HOST && !DEMO) {
      if (!scheduleData) renderSchedule();
      post({ action: 'getSchedule' });
    } else {
      if (!scheduleData) scheduleData = buildDemoSchedule();
      renderSchedule();
    }
    requestAnimationFrame(() => syncSchedMiniPills(true));
    if (schedView === 'agenda') animateSchedAgenda();
    else animateSchedEvents();
    if (schedAutoFollow) {
      const firstVisit = !schedDidScroll;
      schedDidScroll = true;
      clearSchedFollowPause();
      requestAnimationFrame(() => scrollSchedToNow(!firstVisit));
    } else if (!schedDidScroll) {
      schedDidScroll = true;
      requestAnimationFrame(() => scrollSchedToNow());
    }
  }
  if (page === 'settings') {
    ['mod-comfyui', 'mod-sleep', 'mod-tts', 'mod-backup'].forEach((id) => syncSegThumb(id, true));
    if (HAS_HOST) post({ action: 'getConfig' });
  }
}

document.querySelectorAll('.rail-btn[data-page]').forEach((b) => {
  b.addEventListener('click', () => switchPage(b.dataset.page));
});

const rail = $('rail');
const railToggle = $('rail-toggle');
function setRailExpanded(open) {
  if (!rail) return;
  rail.classList.toggle('expanded', !!open);
  if (railToggle) railToggle.dataset.tip = open ? '收起侧栏' : '展开侧栏';
  if ($('tip')) $('tip').style.display = 'none';
  syncRailIndicator();
}
setRailExpanded(railDefaultOpen);

railToggle?.addEventListener('click', () => {
  const next = !rail.classList.contains('expanded');
  setRailExpanded(next);
  post({ action: 'railWidth', width: next ? 208 : 72 });
});

// Rail Hover Tooltip (only when collapsed)
const tip = $('tip');
document.addEventListener('mouseover', (e) => {
  const el = e.target.closest?.('[data-tip]');
  if (!el || !tip) { if (tip) tip.style.display = 'none'; return; }
  if (rail?.classList.contains('expanded') && el.closest('#rail') && !el.classList.contains('rail-toggle')) {
    tip.style.display = 'none';
    return;
  }
  const r = el.getBoundingClientRect();
  tip.textContent = el.dataset.tip;
  tip.style.display = 'block';
  tip.style.top = (r.top + r.height / 2 - 13) + 'px';
  tip.style.left = (r.right + 10) + 'px';
});
document.addEventListener('mouseout', (e) => {
  if (e.target.closest?.('[data-tip]') && tip) tip.style.display = 'none';
});

$('main-scroll')?.addEventListener('scroll', (e) => {
  document.querySelector('.titlebar')?.classList.toggle('scrolled', e.target.scrollTop > 4);
});

/* ==================== Structured Log Viewer ==================== */
let rawLogText = '';
let logFilter = 'all';
let logAutoRefresh = false;
let logFollow = true;

function parseLogLine(line) {
  const m = line.match(/^(\d{2}:\d{2}:\d{2}(?:\.\d+)?)\s+(.*)$/);
  const ts = m ? m[1] : '';
  let rest = m ? m[2] : line;
  const tags = [];
  while (rest.startsWith('[')) {
    const end = rest.indexOf(']');
    if (end <= 1 || end > 28) break;
    tags.push(rest.slice(1, end));
    rest = rest.slice(end + 1).trimStart();
  }
  const low = line.toLowerCase();
  const isWarn = /失败|异常|error|err|warn|超限|阻塞|超时|断开/.test(low);
  const isUnread = /unread|wake|唤醒|未读|merge|合并/.test(low);
  const isChat = /reserved2|发送|role|注入|reply|引用/.test(low);
  return { ts, tags, msg: rest, isWarn, isUnread, isChat, raw: line };
}

function renderLogs(text) {
  rawLogText = text || '';
  const box = $('log-box');
  if (!box) return;
  const q = ($('log-search')?.value || '').trim().toLowerCase();
  const lines = rawLogText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const items = lines.map(parseLogLine).filter((item) => {
    if (logFilter === 'warn' && !item.isWarn) return false;
    if (logFilter === 'unread' && !item.isUnread) return false;
    if (logFilter === 'chat' && !item.isChat) return false;
    if (q && !item.raw.toLowerCase().includes(q)) return false;
    return true;
  });

  setText('log-count', items.length + ' 行');
  if (!items.length) {
    box.innerHTML = '<div class="log-empty">没有匹配的日志记录</div>';
    return;
  }

  const frag = document.createDocumentFragment();
  for (const it of items) {
    const row = document.createElement('div');
    row.className = 'log-row';
    if (it.ts) {
      const s = document.createElement('span');
      s.className = 'log-ts';
      s.textContent = it.ts;
      row.appendChild(s);
    }
    for (const tg of it.tags.slice(0, 3)) {
      const span = document.createElement('span');
      const tLow = tg.toLowerCase();
      const cls = /warn|err|fail/.test(tLow) ? 'tag-warn'
        : /unread|merge|wake/.test(tLow) ? 'tag-unread'
        : /reserved|role|reply/.test(tLow) ? 'tag-chat' : '';
      span.className = 'log-tag ' + cls;
      span.textContent = tg;
      row.appendChild(span);
    }
    const msg = document.createElement('span');
    msg.className = 'log-msg';
    msg.textContent = it.msg;
    row.appendChild(msg);
    frag.appendChild(row);
  }
  box.textContent = '';
  box.appendChild(frag);
  if (logFollow) box.scrollTop = box.scrollHeight;
}

function stopLogPolling() {
  if (logPollTimer) { clearInterval(logPollTimer); logPollTimer = null; }
}
function syncLogPolling() {
  stopLogPolling();
  if (logAutoRefresh && activePage === 'log' && HAS_HOST && !DEMO) {
    logPollTimer = setInterval(() => post({ action: 'log' }), 3000);
  }
}

$('log-search')?.addEventListener('input', () => renderLogs(rawLogText));
document.querySelectorAll('#log-filters .seg').forEach((b) => {
  b.addEventListener('click', () => {
    logFilter = b.dataset.filter || 'all';
    document.querySelectorAll('#log-filters .seg').forEach((x) => x.classList.toggle('active', x === b));
    syncSegThumb('log-filters');
    renderLogs(rawLogText);
  });
});
$('log-auto')?.closest('.switch-chip')?.addEventListener('click', () => {
  logAutoRefresh = !logAutoRefresh;
  $('log-auto').classList.toggle('on', logAutoRefresh);
  syncLogPolling();
});
$('log-follow')?.closest('.switch-chip')?.addEventListener('click', () => {
  logFollow = !logFollow;
  $('log-follow').classList.toggle('on', logFollow);
  if (logFollow && $('log-box')) $('log-box').scrollTop = $('log-box').scrollHeight;
});
let copyResetTimer = null;
$('log-copy')?.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(rawLogText || '');
    const btn = $('log-copy');
    if (btn) {
      btn.innerHTML = '<span class="ms">check</span>已复制';
      clearTimeout(copyResetTimer);
      copyResetTimer = setTimeout(() => {
        btn.innerHTML = '<span class="ms">content_copy</span>复制';
      }, 1400);
    }
    toast('已复制当前日志到剪贴板');
  } catch (_) {
    toast('复制失败，请手动选中复制');
  }
});

/* ==================== Environment Settings & Auto-Sniffer ==================== */
const SOURCE_LABELS = {
  process: '运行进程',
  'bridge-config': 'bridge 配置',
  env: '环境变量',
  registry: '注册表',
  scan: '目录扫描',
  manual: '手动配置',
  missing: '未配置',
};
let currentConfig = null;
let currentReport = null;

function setModSeg(groupId, val) {
  const grp = $(groupId);
  if (!grp) return;
  grp.querySelectorAll('.seg').forEach((b) => b.classList.toggle('active', b.dataset.val === (val || 'auto')));
  syncSegThumb(groupId, activePage !== 'settings');
}

function getModSeg(groupId) {
  const active = document.querySelector(`#${groupId} .seg.active`);
  return active ? active.dataset.val : 'auto';
}

function renderConfig(cfg, rep, demoFeatures) {
  if (!cfg) return;
  currentConfig = cfg;
  currentReport = rep || currentReport;

  const textFields = [
    'bridgeDir', 'dshHome', 'dshDesktopExe', 'snowlumaDir', 'qqExe', 'nodeExe',
    'backupScript', 'ownerQQ', 'companionName', 'appName', 'guardianTaskName'
  ];
  for (const key of textFields) {
    const inp = $('cfg-' + key);
    if (inp) inp.value = cfg[key] ?? '';
  }

  const p = cfg.ports || {};
  for (const pk of ['bridge', 'dsh', 'snowluma', 'snowlumaWeb', 'comfyui', 'tts']) {
    const inp = $('port-' + pk);
    if (inp && p[pk] != null) inp.value = p[pk];
  }

  const f = cfg.features || {};
  setModSeg('mod-comfyui', f.comfyui || 'auto');
  setModSeg('mod-sleep', f.sleep || 'auto');
  setModSeg('mod-tts', f.tts || 'auto');
  setModSeg('mod-backup', f.backup || 'auto');

  const fields = rep?.fields || {};
  for (const fk of ['bridgeDir', 'dshHome', 'dshDesktopExe', 'snowlumaDir', 'qqExe', 'nodeExe', 'backupScript', 'ownerQQ']) {
    const badge = $('badge-' + fk);
    const info = fields[fk];
    if (!badge) continue;
    if (info) {
      badge.className = 'cfg-badge ' + (info.found ? 'ok' : 'warn');
      badge.textContent = info.found ? `已识别 · ${SOURCE_LABELS[info.source] || info.source}` : '未找到';
      badge.title = info.detail || '';
    }
  }

  // Clickable DSH pack chips
  const chipsWrap = $('dsh-pack-chips');
  if (chipsWrap) {
    const cands = rep?.dshPackCandidates || [];
    chipsWrap.textContent = '';
    if (cands.length > 0) {
      chipsWrap.classList.remove('hidden');
      for (const pathStr of cands) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pack-chip' + (pathStr.toLowerCase() === (cfg.dshHome || '').toLowerCase() ? ' active' : '');
        const parts = pathStr.replace(/[\\/]+$/, '').split(/[\\/]/);
        btn.textContent = parts[parts.length - 1] || pathStr;
        btn.title = pathStr;
        btn.addEventListener('click', () => {
          if ($('cfg-dshHome')) $('cfg-dshHome').value = pathStr;
          chipsWrap.querySelectorAll('.pack-chip').forEach((c) => c.classList.toggle('active', c === btn));
        });
        chipsWrap.appendChild(btn);
      }
    } else {
      chipsWrap.classList.add('hidden');
    }
  }

  if (DEMO && demoFeatures) {
    DEMO_STATUS.features = demoFeatures;
    DEMO_STATUS.ports = cfg.ports || DEMO_STATUS.ports;
    DEMO_STATUS.meta = {
      appName: cfg.appName || '鲸醒',
      companionName: cfg.companionName || 'AI 伙伴',
      configured: true,
    };
    render(DEMO_STATUS);
  }
}

function collectConfigFromForm() {
  const num = (id, def) => {
    const v = Number($(id)?.value || def);
    return Number.isFinite(v) && v >= 1 && v <= 65535 ? Math.round(v) : def;
  };
  return {
    appName: ($('cfg-appName')?.value || '').trim() || '鲸醒',
    companionName: ($('cfg-companionName')?.value || '').trim() || 'AI 伙伴',
    bridgeDir: ($('cfg-bridgeDir')?.value || '').trim(),
    dshHome: ($('cfg-dshHome')?.value || '').trim(),
    dshDesktopExe: ($('cfg-dshDesktopExe')?.value || '').trim(),
    snowlumaDir: ($('cfg-snowlumaDir')?.value || '').trim(),
    qqExe: ($('cfg-qqExe')?.value || '').trim(),
    nodeExe: ($('cfg-nodeExe')?.value || '').trim(),
    ownerQQ: ($('cfg-ownerQQ')?.value || '').trim(),
    backupScript: ($('cfg-backupScript')?.value || '').trim(),
    guardianTaskName: ($('cfg-guardianTaskName')?.value || '').trim(),
    ports: {
      bridge: num('port-bridge', 3100),
      dsh: num('port-dsh', 3080),
      snowluma: num('port-snowluma', 3000),
      snowlumaWeb: num('port-snowlumaWeb', 5099),
      comfyui: num('port-comfyui', 8188),
      tts: num('port-tts', 7860),
    },
    features: {
      comfyui: getModSeg('mod-comfyui'),
      sleep: getModSeg('mod-sleep'),
      tts: getModSeg('mod-tts'),
      backup: getModSeg('mod-backup'),
    },
  };
}

document.querySelectorAll('.mod-seg .seg').forEach((b) => {
  b.addEventListener('click', () => {
    const grp = b.closest('.mod-seg');
    if (!grp) return;
    grp.querySelectorAll('.seg').forEach((x) => x.classList.toggle('active', x === b));
    syncSegThumb(grp.id);
  });
});

$('btn-redetect')?.addEventListener('click', () => {
  if (HAS_HOST) {
    post({ action: 'redetectConfig' });
  } else {
    renderConfig(DEMO_CONFIG, DEMO_REPORT, DEMO_STATUS.features);
    toast('演示预览：已模拟完成环境嗅探');
  }
});

$('btn-save-cfg')?.addEventListener('click', () => {
  const cfg = collectConfigFromForm();
  if (HAS_HOST) {
    post({ action: 'saveConfig', config: cfg });
  } else {
    const resolve = (mode, def) => (mode === 'show' ? true : mode === 'hide' ? false : def);
    const resolved = {
      comfyui: resolve(cfg.features.comfyui, !MINIMAL_DEMO),
      sleep: resolve(cfg.features.sleep, !MINIMAL_DEMO),
      tts: resolve(cfg.features.tts, !MINIMAL_DEMO),
      backup: resolve(cfg.features.backup, !!cfg.backupScript),
    };
    renderConfig(cfg, DEMO_REPORT, resolved);
    toast('演示预览：配置已应用（纯页面模式不写磁盘）');
  }
});

document.querySelectorAll('[data-browse-folder]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const field = btn.dataset.browseFolder;
    const initial = $('cfg-' + field)?.value || '';
    if (HAS_HOST) post({ action: 'browseFolder', field, initial });
    else toast('桌面客户端中点击可打开文件夹选择框');
  });
});

document.querySelectorAll('[data-browse-file]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const field = btn.dataset.browseFile;
    const initial = $('cfg-' + field)?.value || '';
    const filter = field.endsWith('Exe') ? '可执行文件 (*.exe)|*.exe|所有文件 (*.*)|*.*' : '脚本文件 (*.mjs;*.js;*.ps1;*.bat;*.cmd)|*.mjs;*.js;*.ps1;*.bat;*.cmd|所有文件 (*.*)|*.*';
    if (HAS_HOST) post({ action: 'browseFile', field, initial, filter });
    else toast('桌面客户端中点击可打开文件选择框');
  });
});

/* ==================== Progress & Actions ==================== */
const OP_META = {
  restartAll: { idle: '重启全部服务', loading: '重启中…', toastTitle: '正在重启全部服务', hero: true },
  stopAll: { idle: '停止全部服务', loading: '停止中…', toastTitle: '正在停止全部服务', hero: true },
  restartBridge: { idle: '重启桥接', loading: '重启中…', toastTitle: '正在重启桥接核心', hero: false },
  bridgeStart: { idle: '启动桥接', loading: '启动中…', toastTitle: '正在启动桥接核心', hero: false },
  bridgeStop: { idle: '停止桥接', loading: '停止中…', toastTitle: '正在停止桥接核心', hero: false },
  dshStart: { idle: '启动 DSH', loading: '启动中…', toastTitle: '正在启动 DSH 桌面端', hero: false },
  dshStop: { idle: '停止 DSH', loading: '停止中…', toastTitle: '正在关闭 DSH 桌面端', hero: false },
  dshRestart: { idle: '重启 DSH', loading: '重启中…', toastTitle: '正在重启 DSH 桌面端', hero: false },
  slStart: { idle: '启动 SnowLuma', loading: '启动中…', toastTitle: '正在启动 SnowLuma', hero: false },
  slStop: { idle: '停止 SnowLuma', loading: '停止中…', toastTitle: '正在停止 SnowLuma', hero: false },
  slRestart: { idle: '重启 SnowLuma', loading: '重启中…', toastTitle: '正在重启 SnowLuma', hero: false },
  comfyStart: { idle: '启动 ComfyUI', loading: '启动中…', toastTitle: '正在启动 ComfyUI', hero: false },
  comfyStop: { idle: '停止 ComfyUI', loading: '停止中…', toastTitle: '正在停止 ComfyUI', hero: false },
  comfyRestart: { idle: '重启 ComfyUI', loading: '重启中…', toastTitle: '正在重启 ComfyUI', hero: false },
  backup: { idle: '立即备份', loading: '备份中…', toastTitle: '正在备份数据', hero: false },
};
const pendingOps = new Map();
let opTickTimer = null;
let lastComfyQueue = 0;

function syncServiceNodeUI(kind, qCount = lastComfyQueue) {
  if (kind === 'comfy') lastComfyQueue = qCount;
  const spec = {
    bridge: { cardId: 'node-bridge', swId: 'bridge-switch', restartBtnId: 'bridge-restart', dotId: 'm-dot-bridge', txtId: 'm-bridge', startOp: 'bridgeStart', stopOp: 'bridgeStop', restartOp: 'restartBridge', up: bridgeUp, onText: '在线', offText: '离线', offDot: 'red' },
    dsh:    { cardId: 'node-dsh',    swId: 'dsh-switch',    restartBtnId: 'dsh-restart',    dotId: 'm-dot-dsh',    txtId: 'm-dsh',    startOp: 'dshStart',    stopOp: 'dshStop',    restartOp: 'dshRestart',    up: dshUp,    onText: '在线', offText: '离线', offDot: 'red' },
    sl:     { cardId: 'node-sl',     swId: 'sl-switch',     restartBtnId: 'sl-restart',     dotId: 'm-dot-sl',     txtId: 'm-sl',     startOp: 'slStart',     stopOp: 'slStop',     restartOp: 'slRestart',     up: slUp,     onText: '在线', offText: '离线', offDot: 'red' },
    comfy:  { cardId: 'comfy-card',  swId: 'comfy-switch',  restartBtnId: 'comfy-restart',  dotId: 'm-dot-comfy',  txtId: 'm-comfy',  startOp: 'comfyStart',  stopOp: 'comfyStop',  restartOp: 'comfyRestart',  up: comfyUp,  onText: '运行中', offText: '已休眠', offDot: 'gray' },
  }[kind];
  if (!spec) return;
  const starting = pendingOps.has(spec.startOp);
  const stopping = pendingOps.has(spec.stopOp);
  const restarting = pendingOps.has(spec.restartOp);
  const busy = starting || stopping || restarting;
  const card = $(spec.cardId);
  const sw = $(spec.swId);
  const rBtn = $(spec.restartBtnId);
  const dot = $(spec.dotId);

  setText(spec.txtId, restarting ? '重启中…' : starting ? '启动中…' : stopping ? '停止中…' : (spec.up ? spec.onText : spec.offText));
  if (dot) {
    if (busy) dot.className = 'dot dot-warn pulse';
    else setDot(dot, spec.up ? 'green' : spec.offDot);
  }
  if (card) {
    card.classList.toggle('node-online', spec.up);
    card.classList.toggle('is-pending', busy);
    if (kind === 'comfy') card.classList.toggle('node-busy', spec.up && qCount > 0);
  }
  if (kind === 'comfy') setText('comfy-sub', `队列 ${qCount}`);
  if (sw) {
    sw.classList.toggle('on', spec.up);
    sw.classList.toggle('is-busy', busy);
    sw.setAttribute('aria-checked', String(!!spec.up));
  }
  if (rBtn) {
    rBtn.classList.toggle('is-spinning', restarting);
    rBtn.disabled = busy;
  }
}

function formatActionText(raw) {
  const txt = String(raw || '').trim();
  if (!txt) return '';
  if (!txt.startsWith('{')) return txt;
  try {
    const j = JSON.parse(txt);
    if (j.ok === false) return j.error ? ('操作失败：' + j.error) : '操作失败';
    if (j.note) return String(j.note);
    if (j.message) return String(j.message);
    if (j.running === true) return '已启动';
    if (j.running === false) return '已停止';
    return '操作完成';
  } catch {
    return txt;
  }
}

function renderPendingPills() {
  if (pendingOps.size === 0) {
    clearInterval(opTickTimer);
    opTickTimer = null;
    return;
  }
  for (const [act, entry] of pendingOps.entries()) {
    const meta = OP_META[act];
    if (!meta || !entry.pill) continue;
    const sec = Math.max(0, Math.floor((Date.now() - entry.startedAt) / 1000));
    setPillContent(entry.pill, `${meta.toastTitle}  ${sec} 秒`, true);
  }
}

function setActionPending(act, on) {
  const meta = OP_META[act];
  if (!meta) return;
  if (on) {
    const pill = createToastPill(`${meta.toastTitle}  0 秒`, { sticky: true, spin: true });
    pendingOps.set(act, { startedAt: Date.now(), pill });
  } else {
    pendingOps.delete(act);
  }

  if (meta.hero) {
    heroBusy = pendingOps.has('restartAll') || pendingOps.has('stopAll');
    syncHeroBtn();
  }

  document.querySelectorAll(`[data-act="${act}"]`).forEach((b) => {
    b.classList.toggle('is-loading', on);
    b.disabled = on;
    const lbl = b.querySelector('.btn-lbl') || b.querySelector('.act-txt b');
    const idleLabel = b.dataset.idleLabel || meta.idle;
    const loadLabel = b.dataset.loadingLabel || meta.loading;
    if (lbl) lbl.textContent = on ? loadLabel : idleLabel;
    const ico = b.querySelector('.ms');
    if (ico) {
      if (on) {
        if (!ico.dataset.idleIcon) ico.dataset.idleIcon = ico.textContent;
        ico.textContent = 'sync';
        ico.classList.add('spin');
      } else {
        if (ico.dataset.idleIcon) ico.textContent = ico.dataset.idleIcon;
        ico.classList.remove('spin');
      }
    }
  });

  if (act === 'bridgeStart' || act === 'bridgeStop' || act === 'restartBridge') syncServiceNodeUI('bridge');
  else if (act === 'dshStart' || act === 'dshStop' || act === 'dshRestart') syncServiceNodeUI('dsh');
  else if (act === 'slStart' || act === 'slStop' || act === 'slRestart') syncServiceNodeUI('sl');
  else if (act === 'comfyStart' || act === 'comfyStop' || act === 'comfyRestart') syncServiceNodeUI('comfy');
}

function startOpPending(act) {
  const meta = OP_META[act];
  if (!meta) return false;
  if (pendingOps.has(act)) {
    renderPendingPills();
    return true;
  }
  const groups = [
    ['comfyStart', 'comfyStop', 'comfyRestart'],
    ['bridgeStart', 'bridgeStop', 'restartBridge'],
    ['dshStart', 'dshStop', 'dshRestart'],
    ['slStart', 'slStop', 'slRestart'],
  ];
  for (const grp of groups) {
    if (grp.includes(act) && grp.some((op) => pendingOps.has(op))) return true;
  }
  setActionPending(act, true);
  if (!opTickTimer) opTickTimer = setInterval(renderPendingPills, 1000);
  return false;
}

function finishOpPending(act, text) {
  const meta = OP_META[act];
  if (!meta) return;
  const entry = pendingOps.get(act);
  setActionPending(act, false);
  if (pendingOps.size === 0) {
    clearInterval(opTickTimer);
    opTickTimer = null;
  }
  if (entry?.pill) {
    const clean = formatActionText(text);
    if (clean) {
      const isErr = /失败|超时|异常|未就绪|未配置/.test(clean);
      setPillContent(entry.pill, clean.slice(0, 80), false);
      schedulePillDismiss(entry.pill, isErr ? 3200 : 1500);
    } else {
      schedulePillDismiss(entry.pill, 0);
    }
  }
}

const demoProgTimers = new Map();
function runDemoProgress(targetRunning, title, action = 'restartAll', extra = {}) {
  if (startOpPending(action)) return;
  if (demoProgTimers.has(action)) clearTimeout(demoProgTimers.get(action));
  const tid = setTimeout(() => {
    demoProgTimers.delete(action);
    if (action === 'comfyStart' || action === 'comfyStop' || action === 'comfyRestart') {
      DEMO_STATUS.comfy.up = targetRunning;
      DEMO_STATUS.comfy.vramUsedGB = targetRunning ? 2.6 : null;
    } else if (action === 'bridgeStart' || action === 'bridgeStop' || action === 'restartBridge') {
      demoToggleOverride = null;
      DEMO_STATUS.bridge.up = targetRunning;
      DEMO_STATUS.bridgeStartMs = targetRunning ? Date.now() - (5 * 3600 + 15 * 60 + 18) * 1000 : null;
    } else if (action === 'dshStart' || action === 'dshStop' || action === 'dshRestart') {
      demoToggleOverride = null;
      DEMO_STATUS.dsh.up = targetRunning;
    } else if (action === 'slStart' || action === 'slStop' || action === 'slRestart') {
      demoToggleOverride = null;
      DEMO_STATUS.snowluma.up = targetRunning;
    } else if (action === 'restartAll' || action === 'stopAll') {
      demoToggleOverride = null;
      DEMO_STATUS.bridge.up = targetRunning;
      DEMO_STATUS.snowluma.up = targetRunning;
      if (action === 'restartAll') DEMO_STATUS.dsh.up = true;
      else if (extra.closeDsh) DEMO_STATUS.dsh.up = false;
      DEMO_STATUS.bridgeStartMs = targetRunning ? Date.now() - (5 * 3600 + 15 * 60 + 18) * 1000 : null;
    }
    finishOpPending(action, `测试版：已完成${title}`);
    render(DEMO_STATUS);
  }, 2200);
  demoProgTimers.set(action, tid);
}

function syncDshOpenMode() {
  const isWeb = dshOpenMode === 'web';
  document.querySelectorAll('[data-dsh-open]').forEach((b) => {
    b.classList.toggle('active', b.dataset.dshOpen === dshOpenMode);
  });
  setText('about-open-dsh-lbl', isWeb ? '打开 DSH Web GUI' : '打开 DSH 桌面端');
  if ($('node-dsh')) $('node-dsh').title = isWeb ? `打开 DSH 网页控制台 (127.0.0.1:${currentDshPort})` : '打开 DSH 桌面端';
}

document.querySelectorAll('[data-dsh-open]').forEach((b) => {
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    const next = b.dataset.dshOpen === 'web' ? 'web' : 'app';
    dshOpenMode = next;
    localStorage.setItem('jx-dsh-open', next);
    syncDshOpenMode();
    toast(next === 'web' ? '已设为打开 DSH 网页版' : '已设为打开 DSH 桌面应用');
  });
});

function openStopModal() {
  const bd = $('stop-modal-backdrop');
  if (!bd) { executeStopAll(false); return; }
  bd.hidden = false;
  bd.setAttribute('aria-hidden', 'false');
  requestAnimationFrame(() => bd.classList.add('open'));
}
function closeStopModal() {
  const bd = $('stop-modal-backdrop');
  if (!bd) return;
  bd.classList.remove('open');
  bd.setAttribute('aria-hidden', 'true');
  setTimeout(() => { if (!bd.classList.contains('open')) bd.hidden = true; }, 220);
}
function executeStopAll(closeDsh) {
  closeStopModal();
  if (DEMO) {
    runDemoProgress(false, closeDsh ? '模拟停止服务与 DSH' : '模拟停止服务', 'stopAll', { closeDsh: !!closeDsh });
    return;
  }
  if (startOpPending('stopAll')) return;
  post({ action: 'stopAll', closeDsh: !!closeDsh });
}
function requestStopAll() {
  if (pendingOps.has('stopAll') || pendingOps.has('restartAll')) {
    renderPendingPills();
    return;
  }
  if (dshUp) openStopModal();
  else executeStopAll(false);
}

$('stop-modal-cancel')?.addEventListener('click', closeStopModal);
$('stop-modal-keep')?.addEventListener('click', () => executeStopAll(false));
$('stop-modal-close-dsh')?.addEventListener('click', () => executeStopAll(true));
$('stop-modal-backdrop')?.addEventListener('click', (e) => {
  if (e.target === $('stop-modal-backdrop')) closeStopModal();
});

document.querySelectorAll('[data-act]').forEach((b) => {
  b.addEventListener('click', (e) => {
    if (e.target.closest?.('.md-switch, .m3e-group, .node-restart-btn')) return;
    const act = b.dataset.act;
    if (!act) return;
    if (act === 'stopAll') {
      requestStopAll();
      return;
    }
    if (DEMO) {
      if (['min', 'max', 'close', 'refresh'].includes(act)) {
        if (act === 'refresh') {
          render(DEMO_STATUS);
          toast('测试版：已刷新演示视图');
        }
        post({ action: act });
        return;
      }
      if (act === 'wake') {
        b.classList.remove('ringing');
        void b.offsetWidth;
        b.classList.add('ringing');
        setTimeout(() => b.classList.remove('ringing'), 700);
        toast('测试版：已触发模拟叫醒震铃（点睡眠卡空白处可切换睡/醒）');
        return;
      }
      if (act === 'restartAll') { runDemoProgress(true, '模拟重启服务', 'restartAll'); return; }
      if (act === 'restartBridge') { runDemoProgress(true, '模拟重启桥接', 'restartBridge'); return; }
      if (act === 'backup') { runDemoProgress(true, '模拟备份数据', 'backup'); return; }
      if (act === 'comfyStart' || act === 'comfyStop') {
        runDemoProgress(act === 'comfyStart', act === 'comfyStart' ? '启动 ComfyUI' : '停止 ComfyUI', act);
        return;
      }
      if (act === 'log') {
        renderLogs(DEMO_LOG_TEXT);
        toast('测试版：已刷新模拟日志');
        return;
      }
      if (act === 'openDsh') {
        toast(dshOpenMode === 'web' ? '测试版：将打开 DSH 网页版' : '测试版：将打开 DSH 桌面应用');
        return;
      }
      toast('测试版：仅演示界面交互，未执行真实功能');
      return;
    }
    if (!HAS_HOST && act === 'log') { renderLogs(DEMO_LOG_TEXT); toast('已刷新演示日志'); return; }
    if (!HAS_HOST && act === 'refresh') { toast('已刷新状态'); return; }
    if (OP_META[act] && startOpPending(act)) return;
    if (act === 'openDsh') {
      post({ action: 'openDsh', target: dshOpenMode });
      return;
    }
    post({ action: act });
  });
});

function bindNodeSwitch(swId, getUp, startAct, stopAct, startTitle, stopTitle) {
  $(swId)?.addEventListener('click', (e) => {
    e.stopPropagation();
    const isUp = getUp();
    const act = isUp ? stopAct : startAct;
    if (DEMO) {
      runDemoProgress(!isUp, isUp ? stopTitle : startTitle, act);
      return;
    }
    if (startOpPending(act)) return;
    post({ action: act });
  });
}
function bindNodeRestart(btnId, act, title) {
  $(btnId)?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (DEMO) {
      runDemoProgress(true, title, act);
      return;
    }
    if (startOpPending(act)) return;
    post({ action: act });
  });
}
bindNodeSwitch('bridge-switch', () => bridgeUp, 'bridgeStart', 'bridgeStop', '启动桥接核心', '停止桥接核心');
bindNodeSwitch('dsh-switch', () => dshUp, 'dshStart', 'dshStop', '启动 DSH 桌面端', '关闭 DSH 桌面端');
bindNodeSwitch('sl-switch', () => slUp, 'slStart', 'slStop', '启动 SnowLuma', '停止 SnowLuma');
bindNodeSwitch('comfy-switch', () => comfyUp, 'comfyStart', 'comfyStop', '启动 ComfyUI', '停止 ComfyUI');
bindNodeRestart('bridge-restart', 'restartBridge', '重启桥接核心');
bindNodeRestart('dsh-restart', 'dshRestart', '重启 DSH 代理');
bindNodeRestart('sl-restart', 'slRestart', '重启 SnowLuma');
bindNodeRestart('comfy-restart', 'comfyRestart', '重启 ComfyUI');

$('btn-refresh')?.addEventListener('click', () => {
  const b = $('btn-refresh');
  if (b) {
    b.classList.remove('spinning');
    void b.offsetWidth;
    b.classList.add('spinning');
    setTimeout(() => b.classList.remove('spinning'), 560);
  }
  if (activePage === 'schedule') {
    if (HAS_HOST && !DEMO) post({ action: 'getSchedule' });
    else { scheduleData = buildDemoSchedule(); renderSchedule(); }
  }
});

$('sleep-card')?.addEventListener('click', (e) => {
  if (!DEMO || e.target.closest('.bell-btn')) return;
  DEMO_STATUS.sleep.asleep = !DEMO_STATUS.sleep.asleep;
  render(DEMO_STATUS);
  toast(DEMO_STATUS.sleep.asleep ? '测试版：已切换为「在睡」（可点右上角小铃铛）' : '测试版：已切换为「醒着」');
});

$('btn-palette')?.addEventListener('click', () => switchPage('theme'));
$('btn-goto-log')?.addEventListener('click', () => switchPage('log'));
$('btn-goto-settings')?.addEventListener('click', () => switchPage('settings'));

$('comfy-card')?.addEventListener('click', (e) => {
  if (e.target.closest?.('.md-switch, .node-restart-btn')) return;
  if (!lastFeatures.comfyui) return;
  const act = comfyUp ? 'comfyStop' : 'comfyStart';
  if (DEMO) {
    runDemoProgress(act === 'comfyStart', act === 'comfyStart' ? '启动 ComfyUI' : '停止 ComfyUI', act);
    return;
  }
  if (startOpPending(act)) return;
  post({ action: act });
});

$('hero-toggle')?.addEventListener('click', () => {
  if (heroBusy) return;
  if (heroRunning) {
    requestStopAll();
    return;
  }
  if (DEMO) {
    demoToggleOverride = null;
    DEMO_STATUS.bridge.up = true;
    DEMO_STATUS.snowluma.up = true;
    DEMO_STATUS.dsh.up = true;
    DEMO_STATUS.bridgeStartMs = Date.now() - (5 * 3600 + 15 * 60 + 18) * 1000;
    render(DEMO_STATUS);
    toast('测试版：已启动花瓣波浪动效');
    return;
  }
  if (startOpPending('restartAll')) return;
  post({ action: 'restartAll' });
});

/* ==================== Theme & Settings Bindings ==================== */
const THEME_CYCLE = ['auto', 'light', 'dark'];
$('theme-btn')?.addEventListener('click', () => {
  const next = THEME_CYCLE[(THEME_CYCLE.indexOf(themeMode) + 1) % THEME_CYCLE.length];
  setThemeWithRipple(next, $('theme-btn'));
});

document.querySelectorAll('#theme-seg .seg').forEach((b) => {
  b.addEventListener('click', () => setThemeWithRipple(b.dataset.themeMode, b));
});

document.querySelectorAll('#swatch-grid .swatch-card[data-seed]').forEach((c) => {
  c.addEventListener('click', (e) => {
    const r = c.getBoundingClientRect();
    const cx = e.clientX || (r.left + r.width / 2);
    const cy = e.clientY || (r.top + r.height / 2);
    seedChoice = c.dataset.seed;
    localStorage.setItem('jx-seed', seedChoice);
    runViewRipple(c, applyMaterialPalette);
    setTimeout(() => ambientEngine.burstAt(cx, cy), 45);
  });
});

$('seed-picker')?.addEventListener('input', (e) => {
  customSeedHex = e.target.value;
  seedChoice = customSeedHex;
  localStorage.setItem('jx-custom-seed', customSeedHex);
  localStorage.setItem('jx-seed', seedChoice);
  applyMaterialPalette();
});

$('opt-pure-black')?.addEventListener('click', (e) => {
  pureBlack = !pureBlack;
  localStorage.setItem('jx-pure-black', pureBlack ? '1' : '0');
  runViewRipple($('sw-pure-black') || e.currentTarget, applyMaterialPalette);
});
$('opt-compact')?.addEventListener('click', () => {
  compactMode = !compactMode;
  localStorage.setItem('jx-compact', compactMode ? '1' : '0');
  applyMaterialPalette();
});
$('opt-rail-expand')?.addEventListener('click', () => {
  railDefaultOpen = !railDefaultOpen;
  localStorage.setItem('jx-rail-open', railDefaultOpen ? '1' : '0');
  setRailExpanded(railDefaultOpen);
  applyMaterialPalette();
});
$('opt-ambient')?.addEventListener('click', () => {
  ambientMotion = !ambientMotion;
  localStorage.setItem('jx-ambient', ambientMotion ? '1' : '0');
  applyMaterialPalette();
  ambientEngine.syncRunning();
  toast(ambientMotion ? '已开启主题环境动效' : '已切换为安静静态模式');
});

let appVersion = '1.7.0';
let appIsOfficial = true;
let updateBusy = false;

function setVersionText(ver, isOfficial) {
  if (typeof isOfficial === 'boolean') appIsOfficial = isOfficial;
  if (ver) appVersion = String(ver).replace(/^v/i, '');
  if ($('about-ver-chip')) $('about-ver-chip').textContent = appIsOfficial ? ('v' + appVersion) : (`v${appVersion} · 定制构建`);
  if ($('upd-badge') && !$('upd-badge').classList.contains('upd-new')) {
    $('upd-badge').textContent = '当前 v' + appVersion;
  }
}

function setCheckBtnBusy(busy) {
  const b = $('btn-check-update');
  if (!b) return;
  b.disabled = busy;
  b.classList.toggle('is-loading', busy);
  const lbl = b.querySelector('.btn-lbl');
  const ico = b.querySelector('.ms');
  if (lbl) lbl.textContent = busy ? '检查中…' : '检查更新';
  if (ico) {
    ico.textContent = busy ? 'sync' : 'update';
    ico.classList.toggle('spin', busy);
  }
}

function renderUpdateInfo(info, silent) {
  updateBusy = false;
  setCheckBtnBusy(false);
  if ($('btn-apply-update')) $('btn-apply-update').disabled = false;
  if ($('upd-bar')) $('upd-bar').classList.add('hidden');
  if (info?.currentVersion) setVersionText(info.currentVersion, info.buildFlavor ? info.buildFlavor === 'Official' : undefined);

  const badge = $('upd-badge');
  const status = $('upd-status');
  const sub = $('upd-sub');
  const notes = $('upd-notes');
  const applyBtn = $('btn-apply-update');
  const dot = $('rail-update-dot');

  if (!info || !info.ok) {
    if (dot) dot.classList.add('hidden');
    if (applyBtn) applyBtn.classList.add('hidden');
    if (badge) { badge.classList.remove('upd-new'); badge.textContent = '当前 v' + appVersion; }
    const msg = '检查更新失败：' + (info?.error || '网络不可达');
    if (status) status.textContent = msg;
    if (sub) sub.textContent = '可点击右侧 Releases 按钮手动下载更新';
    if (!silent) toast(msg);
    return;
  }

  if (info.demo) {
    if (dot) dot.classList.add('hidden');
    if (applyBtn) applyBtn.classList.add('hidden');
    if (badge) { badge.classList.remove('upd-new'); badge.textContent = '当前 v' + appVersion; }
    if (status) status.textContent = `演示模式（v${appVersion}）：已禁用联网更新`;
    if (sub) sub.textContent = '正式版本可在「关于」页一键检查并更新';
    if (!silent) toast(`演示模式：当前 v${appVersion}，已禁用联网更新`);
    return;
  }

  if (info.hasUpdate) {
    const canApply = info.canApply !== false && appIsOfficial;
    if (dot) dot.classList.remove('hidden');
    if (badge) {
      badge.classList.add('upd-new');
      badge.textContent = canApply ? ('有新版本 v' + info.latestVersion) : ('上游新版 v' + info.latestVersion);
    }
    const mb = info.assetSize > 0 ? `（约 ${(info.assetSize / 1048576).toFixed(1)} MB）` : '';
    if (status) {
      status.textContent = canApply
        ? `发现新版本 v${info.latestVersion}${mb}`
        : `发现上游新版本 v${info.latestVersion}（当前为定制构建，已禁止一键覆盖）`;
    }
    if (sub) {
      sub.textContent = canApply
        ? (info.title || '点击「立即更新并重启」即可自动替换，不中断后台服务')
        : '请参考仓库 AGENTS.md 使用 Git 合并上游源码后重新编译，以保留你的客制化改动';
    }
    if (applyBtn) applyBtn.classList.toggle('hidden', !canApply);
    if (notes) {
      notes.textContent = info.notes || '';
      notes.classList.toggle('hidden', !info.notes);
    }
    if (canApply || !silent) {
      toast(canApply
        ? (silent ? `发现新版本 v${info.latestVersion}，可在「关于」页一键更新` : `发现新版本 v${info.latestVersion}`)
        : `发现上游新版本 v${info.latestVersion}（定制构建请通过源码合并升级）`);
    }
  } else {
    if (dot) dot.classList.add('hidden');
    if (applyBtn) applyBtn.classList.add('hidden');
    if (notes) notes.classList.add('hidden');
    if (badge) { badge.classList.remove('upd-new'); badge.textContent = '已是最新 v' + appVersion; }
    if (status) status.textContent = `当前已是最新版本（v${appVersion}）`;
    if (sub) sub.textContent = '更新源：GitHub Releases · LT5SS/jingxing-panel';
    if (!silent) toast('当前已是最新版本');
  }
}

$('btn-check-update')?.addEventListener('click', () => {
  if (updateBusy) return;
  if (!HAS_HOST) {
    toast('请在桌面客户端内检查更新');
    return;
  }
  updateBusy = true;
  setCheckBtnBusy(true);
  if ($('upd-status')) $('upd-status').textContent = '正在连接 GitHub 检查最新版本…';
  post({ action: 'checkUpdate', silent: false });
});

$('btn-apply-update')?.addEventListener('click', () => {
  if (updateBusy) return;
  if (!HAS_HOST) {
    toast('请在桌面客户端内执行更新');
    return;
  }
  updateBusy = true;
  setCheckBtnBusy(true);
  if ($('btn-check-update')) $('btn-check-update').disabled = true;
  if ($('btn-apply-update')) $('btn-apply-update').disabled = true;
  if ($('upd-bar')) $('upd-bar').classList.remove('hidden');
  if ($('bar-upd')) $('bar-upd').style.width = '4%';
  if ($('upd-status')) $('upd-status').textContent = '正在准备下载更新…';
  post({ action: 'applyUpdate' });
});

/* ==================== WebView2 Messages ==================== */
window.chrome?.webview?.addEventListener('message', (e) => {
  const m = e.data || {};
  if (m.type === 'status') {
    render(m.data || {});
  } else if (m.type === 'schedule') {
    scheduleData = m.data || null;
    if (activePage === 'schedule') renderSchedule();
  } else if (m.type === 'schedResult') {
    if (m.message) toast(m.message);
    if (m.ok) {
      if (m.focusUid) {
        schedSelectedUid = m.focusUid;
        schedSelectedGroupUids = [];
      } else if (m.action === 'schedDeleteTodo' || m.action === 'schedDeleteHistory') {
        schedSelectedUid = '';
        schedSelectedGroupUids = [];
      }
      if (activePage === 'schedule') renderSchedule();
    }
  } else if (m.type === 'appVersion') {
    setVersionText(m.version, m.isOfficial);
  } else if (m.type === 'hostNotice' && m.text) {
    toast(m.text);
  } else if (m.type === 'updateInfo') {
    renderUpdateInfo(m.data, !!m.silent);
  } else if (m.type === 'updateProgress') {
    if ($('upd-bar')) $('upd-bar').classList.remove('hidden');
    if ($('bar-upd')) $('bar-upd').style.width = Math.max(2, Math.min(100, Number(m.pct) || 0)) + '%';
    if ($('upd-status') && m.text) $('upd-status').textContent = m.text;
  } else if (m.type === 'updateError') {
    updateBusy = false;
    setCheckBtnBusy(false);
    if ($('btn-apply-update')) $('btn-apply-update').disabled = false;
    if ($('upd-bar')) $('upd-bar').classList.add('hidden');
    if ($('upd-status') && m.text) $('upd-status').textContent = m.text;
    if (m.text) toast(m.text);
  } else if (m.type === 'config') {
    renderConfig(m.data, m.report, m.features);
  } else if (m.type === 'pickedPath' && m.field && m.path) {
    const inp = $('cfg-' + m.field);
    if (inp) inp.value = m.path;
  } else if (m.type === 'hostAccent' && m.systemAccent) {
    systemAccentHex = m.systemAccent;
    applyMaterialPalette();
  } else if (m.type === 'windowState') {
    const ic = $('max-icon');
    if (ic) ic.textContent = m.maximized ? 'filter_none' : 'crop_square';
  } else if (m.type === 'visibility') {
    hostHidden = !!m.hidden;
    syncAnimVisibility();
  } else if (m.type === 'progress') {
    if (m.action && OP_META[m.action] && !pendingOps.has(m.action)) {
      startOpPending(m.action);
    }
  } else if (m.type === 'result') {
    if (m.action === 'log') { renderLogs(m.text || ''); return; }
    if (m.action === 'refresh' || m.action === 'railWidth' || m.action === 'theme') return;
    const txt = formatActionText(m.text);
    const wasPending = pendingOps.has(m.action);
    finishOpPending(m.action, txt);
    if (!wasPending && txt && txt !== 'ok') {
      toast(txt.slice(0, 80));
    }
  }
});

/* ==================== MD3 Ink Ripple & Edge Resize ==================== */
document.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const m = 6;
  const onEdge = e.clientX <= m || e.clientX >= window.innerWidth - m || e.clientY >= window.innerHeight - m || (!e.target.closest?.('.titlebar, .rail-head') && e.clientY <= m);
  if (!onEdge && !e.target.closest?.('#swatch-grid .swatch-card[data-seed]')) {
    ambientEngine.burstAt(e.clientX, e.clientY);
  }
  if (e.target.closest?.('.md-switch, .m3e-group')) return;
  const host = e.target.closest?.('.act-btn, .pill-btn, .card.clickable, .rail-btn, .swatch-card');
  if (!host) return;
  const r = host.getBoundingClientRect();
  const sz = Math.max(r.width, r.height);
  const ink = document.createElement('span');
  ink.className = 'md-ripple-ink';
  ink.style.width = ink.style.height = sz + 'px';
  ink.style.left = (e.clientX - r.left - sz / 2) + 'px';
  ink.style.top = (e.clientY - r.top - sz / 2) + 'px';
  host.appendChild(ink);
  setTimeout(() => ink.remove(), 550);
});

document.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  const m = 6;
  const w = window.innerWidth, h = window.innerHeight;
  const x = e.clientX, y = e.clientY;
  const inTitle = !!e.target.closest?.('.titlebar, .rail-head');
  const l = x <= m, r = x >= w - m, b = y >= h - m;
  const t = !inTitle && y <= m;
  if (l || r || t || b) {
    const edge = (t ? 't' : '') + (b ? 'b' : '') + (l ? 'l' : '') + (r ? 'r' : '') || 'br';
    e.preventDefault();
    post({ action: 'resizeStart', edge });
    return;
  }
  if (inTitle && e.detail === 1 && !e.target.closest?.('.no-drag, button, input, select, textarea, label, a')) {
    e.preventDefault();
    post({ action: 'dragStart' });
  }
});
document.addEventListener('dblclick', (e) => {
  if (e.button !== 0) return;
  if (e.target.closest?.('.titlebar, .rail-head') && !e.target.closest?.('.no-drag, button, input, select, textarea, label, a')) {
    post({ action: 'max' });
  }
});

/* ==================== Keyboard Shortcuts & Live Theme Sync ==================== */
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey && ['1', '2', '3', '4', '5'].includes(e.key)) {
    e.preventDefault();
    switchPage(['dash', 'log', 'theme', 'settings', 'about'][Number(e.key) - 1]);
  } else if (e.key === 'F5' || (e.ctrlKey && e.key.toLowerCase() === 'r')) {
    e.preventDefault();
    post({ action: 'refresh' });
    toast('已刷新状态');
  } else if (e.key === 'Escape') {
    if (!$('todo-date-pop')?.hidden || !$('todo-time-pop')?.hidden) {
      closeTodoPickers();
    } else if ($('sched-del-backdrop')?.classList.contains('open')) {
      closeSchedDelModal();
    } else if ($('todo-modal-backdrop')?.classList.contains('open')) {
      closeTodoModal();
    } else if ($('stop-modal-backdrop')?.classList.contains('open')) {
      closeStopModal();
    } else if ($('log-search') === document.activeElement) {
      $('log-search').value = '';
      renderLogs(rawLogText);
    }
  }
});

try {
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
    if (themeMode === 'auto') applyMaterialPalette();
  });
} catch (_) {}

/* ==================== Demo Data & Init ==================== */
const DEMO_STATUS = {
  ts: Date.now(),
  systemAccent: '#6669cc',
  meta: { appName: '鲸醒', companionName: 'AI 伙伴', configured: true },
  ports: { bridge: 3100, dsh: 3080, snowluma: 3000, snowlumaWeb: 5099, tts: 7860, comfyui: 8188 },
  features: MINIMAL_DEMO
    ? { comfyui: false, tts: false, sleep: false, backup: false }
    : { comfyui: true, tts: true, sleep: true, backup: true },
  bridge: { up: true, port: 3100, beatAgoSec: 18 },
  dsh: { up: true, port: 3080 },
  snowluma: { up: true, port: 3000 },
  tts: { up: true, port: 7860 },
  comfy: { up: true, port: 8188, vramUsedGB: 2.6, vramTotalGB: 8.0, queue: 1 },
  mode: 'reserved2',
  activityAgoMin: 2,
  sleep: {
    bedAt: new Date().setHours(25, 0, 0, 0),
    baseBedAt: new Date().setHours(25, 0, 0, 0),
    wakeAt: new Date().setHours(32, 42, 0, 0),
    asleep: false, napping: false, napUntil: 0,
    phase: 'awake', remainMin: 181,
    bedSource: 'plan', kind: 'normal', debtMin: 15
  },
  nap: { inWindow: false, chancePct: 0, debtThresholdMin: 60, startHour: 12, endHour: 17 },
  todayDraws: 3,
  bridgeUptimeMin: 315,
  bridgeStartMs: Date.now() - (5 * 3600 + 15 * 60 + 18) * 1000,
  lastTalkAgoMin: 2,
  todayTurns: 42,
  memMB: 10.4
};

const DEMO_CONFIG = {
  appName: '鲸醒',
  companionName: 'AI 伙伴',
  bridgeDir: 'D:\\AI_Companion\\qq-bridge',
  dshHome: 'C:\\Users\\Demo\\AppData\\Roaming\\dsh-launcher\\dsh-packs\\default',
  dshDesktopExe: '',
  snowlumaDir: 'D:\\AI_Companion\\SnowLuma',
  qqExe: 'C:\\Program Files\\Tencent\\QQNT\\QQ.exe',
  nodeExe: 'C:\\Program Files\\nodejs\\node.exe',
  ownerQQ: '10000001',
  backupScript: '',
  guardianTaskName: '',
  ports: { bridge: 3100, dsh: 3080, snowluma: 3000, snowlumaWeb: 5099, tts: 7860, comfyui: 8188 },
  features: { comfyui: 'auto', tts: 'auto', sleep: 'auto', backup: 'auto' },
};

const DEMO_REPORT = {
  dshPackCandidates: [
    'C:\\Users\\Demo\\AppData\\Roaming\\dsh-launcher\\dsh-packs\\default',
    'C:\\Users\\Demo\\AppData\\Roaming\\dsh-launcher\\dsh-packs\\custom-role',
  ],
  fields: {
    bridgeDir: { found: true, source: 'process' },
    dshHome: { found: true, source: 'env' },
    dshDesktopExe: { found: false, source: 'missing' },
    snowlumaDir: { found: true, source: 'bridge-config' },
    qqExe: { found: true, source: 'registry' },
    nodeExe: { found: true, source: 'env' },
    backupScript: { found: false, source: 'missing' },
    ownerQQ: { found: true, source: 'bridge-config' },
  },
};

const DEMO_LOG_TEXT = [
  '22:43:10 [bridge] token 账本明细裁剪至最近 20000 条（仅修剪旧日志，不影响上下文）',
  '22:43:48 [bridge] [reserved2] 工具统一发送 private:10000001: 成功 2/2 条',
  '22:43:48 [bridge] [reserved2] 已安排防重复唤醒 private:10000001，30s 后检',
  '22:43:58 [bridge] [reserved2] private:10000001 思考中检测到新消息 private@seq4150，合并进当前轮',
  '22:44:13 [bridge] [unread] +seq=4155 游标=4155 队列=0',
  '22:44:16 [bridge] [merge] 状态同步 ok，已合并连续发言',
  '22:44:33 [bridge] [role] 注入角色卡 8922 字（限制 10500）',
  '22:45:02 [bridge] [warn] 示例告警：端口探活重连 1/2'
].join('\n');

/* ==================== Schedule / Calendar View ==================== */
const SCHED_ZOOM_LEVELS = [
  { px: 48, label: '紧凑', icon: 'unfold_less' },
  { px: 60, label: '标准', icon: 'unfold_more' },
  { px: 90, label: '展开', icon: 'expand' },
];
let schedHourPx = (() => {
  const saved = Number(localStorage.getItem('jx-sched-zoom'));
  return SCHED_ZOOM_LEVELS.some((z) => z.px === saved) ? saved : 60;
})();
const SCHED_FOLLOW_ANCHOR = 0.34;
const SCHED_FOLLOW_PAUSE_MS = 8000;
let schedAutoFollow = localStorage.getItem('jx-sched-follow') === '1';
let schedFollowPausedUntil = 0;
let schedFollowResumeTimer = null;
let schedProgScrollUntil = 0;
const SCHED_WD_SHORT = ['日', '一', '二', '三', '四', '五', '六'];
const SCHED_KIND_META = {
  sleep:      { label: '夜间睡眠', cat: 'sleep',    icon: 'bedtime' },
  sleep_plan: { label: '睡眠计划', cat: 'sleep',    icon: 'bedtime' },
  nap:        { label: '小睡',     cat: 'sleep',    icon: 'hotel' },
  light_rest: { label: '闭眼休息', cat: 'sleep',    icon: 'visibility_off' },
  stay_up:    { label: '熬夜延迟', cat: 'sleep',    icon: 'schedule' },
  activity:   { label: '独处时光', cat: 'activity', icon: 'spa' },
  task:       { label: '交代任务', cat: 'task',     icon: 'assignment' },
  todo:       { label: '待办提醒', cat: 'todo',     icon: 'notifications_active' },
};

let scheduleData = null;
const __initSchedView = params.get('view');
let schedView = (__initSchedView === 'day' || __initSchedView === 'agenda' || __initSchedView === 'week') ? __initSchedView : 'week';
let schedFilter = 'all';
let schedCursor = startOfLocalDay(new Date());
let schedMiniMonth = new Date(schedCursor.getFullYear(), schedCursor.getMonth(), 1);
let schedMiniMonthKey = '';
let schedMiniExpanded = localStorage.getItem('jx-sched-mini-open') === '1';
let schedSelectedUid = '';
let schedSelectedGroupUids = [];
let schedDidScroll = false;
let schedPaneMode = 'overview';
let schedLastDetailKey = '';
let schedLastGlanceDay = '';
if (schedView !== 'week') {
  document.querySelectorAll('#sched-view-seg .seg').forEach((x) => x.classList.toggle('active', x.dataset.view === schedView));
}

function escHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
function startOfLocalDay(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}
function addDays(d, n) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}
function startOfWeekMon(d) {
  const wd = d.getDay();
  const diff = wd === 0 ? -6 : 1 - wd;
  return addDays(d, diff);
}
function dayKeyOf(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function fmtClock(ms) {
  if (!ms) return '--:--';
  const d = new Date(ms);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
function fmtDur(min) {
  const m = Math.max(0, Math.round(Number(min) || 0));
  if (m < 60) return m + ' 分钟';
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? (h + ' 小时 ' + r + ' 分') : (h + ' 小时');
}
function fmtRelTime(ms, nowMs = Date.now()) {
  const diff = ms - nowMs;
  const absMin = Math.round(Math.abs(diff) / 60000);
  if (absMin < 1) return diff >= 0 ? '马上' : '刚刚';
  if (absMin < 60) return absMin + (diff >= 0 ? ' 分钟后' : ' 分钟前');
  const h = Math.floor(absMin / 60);
  if (h < 24) return h + (diff >= 0 ? ' 小时后' : ' 小时前');
  const d = Math.round(h / 24);
  return d + (diff >= 0 ? ' 天后' : ' 天前');
}

function buildDemoSchedule() {
  const now = Date.now();
  const base = startOfLocalDay(new Date());
  const at = (dayOff, h, m) => new Date(base.getFullYear(), base.getMonth(), base.getDate() + dayOff, h, m, 0, 0).getTime();
  const inAfternoon = now >= at(0, 14, 40) && now <= at(0, 22, 40);
  const taskSt = inAfternoon ? (now - 25 * 60e3) : at(0, 15, 20);
  const taskEd = inAfternoon ? now : at(0, 16, 15);
  const taskDur = inAfternoon ? 25 : 55;
  const todo3At = (now >= at(0, 17, 15) && now < at(0, 20, 30)) ? (now + 45 * 60e3) : at(0, 18, 0);
  return {
    outfit: { text: '米色针织开衫、浅灰百褶裙、同色长袜、低马尾', updatedAt: at(0, 9, 40), stale: false },
    meta: { companionName: '演示伙伴', nowMs: now, hasActivityLog: true, sleepDebtMin: 0 },
    sleeps: [
      { kind: 'sleep', text: '晚安，好梦', startedAt: at(-2, 23, 50), endedAt: at(-1, 8, 25), durationMin: 515, planned: false, live: false, deletable: true },
      { kind: 'sleep', text: '早点睡啦', startedAt: at(-1, 24 + 0, 40), endedAt: at(0, 9, 15), durationMin: 515, planned: false, live: false, deletable: true },
      { kind: 'sleep_plan', text: '今晚预计睡眠', startedAt: at(0, 24 + 0, 35), endedAt: at(1, 8, 55), durationMin: 500, planned: true, live: false, custom: false, deletable: false },
      { kind: 'stay_up', text: '陪你多聊了会儿天', fromMs: at(0, 23, 55), toMs: at(0, 24 + 0, 35), startedAt: at(0, 24 + 0, 35), endedAt: at(0, 24 + 0, 35), durationMin: 0, planned: false, live: false, deletable: true },
    ],
    activities: [
      { kind: 'activity', text: '在逛 Pixiv 日榜', progress: '挑了 3 张软萌插画存着', reportToOwner: false, startedAt: at(-1, 14, 15), endedAt: at(-1, 15, 25), durationMin: 70, reason: 'wake:private', source: 'agent', live: false, deletable: true },
      { kind: 'nap', text: '小睡', progress: '', reportToOwner: false, startedAt: at(-1, 16, 10), endedAt: at(-1, 16, 55), durationMin: 45, reason: 'settled', relieved: 11, live: false, deletable: true },
      { kind: 'activity', text: '在窝着听歌写日记', progress: '顺手整理今天心情', reportToOwner: false, startedAt: at(-1, 20, 30), endedAt: at(-1, 21, 15), durationMin: 45, reason: 'clear', source: 'agent', live: false, deletable: true },
      { kind: 'activity', text: '在刷 B 站收藏夹', progress: '看了两个手工测评', reportToOwner: false, startedAt: at(0, 10, 20), endedAt: at(0, 11, 5), durationMin: 45, reason: 'wake:private', source: 'auto', live: false, deletable: true },
      { kind: 'light_rest', text: '闭眼休息', progress: '', reportToOwner: false, startedAt: at(0, 13, 30), endedAt: at(0, 14, 5), durationMin: 35, reason: 'settled', relieved: 4, live: false, deletable: true },
      { kind: 'task', text: '整理本周图库精选', progress: '已挑出 6 张准备拼页汇报', reportToOwner: true, startedAt: taskSt, endedAt: taskEd, durationMin: taskDur, reason: '', source: 'agent', live: inAfternoon, deletable: !inAfternoon },
    ],
    todos: [
      { id: 'Tdemo1', text: '提醒早上喝温水', atMs: at(-1, 9, 30), done: true, fired: true, wakeMe: false },
      { id: 'Tdemo2', text: '起床闹钟 · 准备出门', atMs: at(0, 9, 10), done: true, fired: true, wakeMe: true },
      { id: 'Tdemo3', text: '傍晚提醒休息一下眼睛', atMs: todo3At, done: false, fired: false, wakeMe: false },
      { id: 'Tdemo4', text: '晚饭后发今日日记摘要', atMs: at(0, 21, 30), done: false, fired: false, wakeMe: false },
      { id: 'Tdemo5', text: '明早 08:50 闹钟', atMs: at(1, 8, 50), done: false, fired: false, wakeMe: true },
    ],
  };
}

function normalizeScheduleEvents(data) {
  if (!data) return [];
  const out = [];
  let seq = 0;

  const sleepEvents = [];
  const rawSleeps = Array.isArray(data.sleeps) ? data.sleeps : [];
  for (const s of rawSleeps) {
    if (!s || s.kind === 'stay_up') continue;
    const kind = s.kind === 'sleep_plan' ? 'sleep_plan' : 'sleep';
    const st = Number(s.startedAt) || 0;
    const ed = Math.max(st + 15 * 60e3, Number(s.endedAt) || st);
    if (!st) continue;
    sleepEvents.push({
      uid: 'sl-' + (++seq),
      subKind: kind,
      cat: 'sleep',
      title: s.text || (kind === 'sleep_plan' ? '今晚预计睡眠' : '夜间睡眠'),
      sub: fmtDur(s.durationMin || Math.round((ed - st) / 60e3)),
      startMs: st,
      endMs: ed,
      isPoint: false,
      planned: !!s.planned,
      live: !!s.live,
      deletable: s.deletable !== undefined ? !!s.deletable : (kind === 'sleep' && !s.live && !s.planned),
      done: false,
      wakeMe: false,
      reportToOwner: false,
      delays: [],
      raw: s,
    });
  }
  for (const s of rawSleeps) {
    if (!s || s.kind !== 'stay_up') continue;
    const toMs = Number(s.toMs || s.startedAt) || 0;
    const fromMs = Number(s.fromMs) || 0;
    if (!toMs && !fromMs) continue;
    let best = null;
    let bestDiff = Infinity;
    for (const ev of sleepEvents) {
      const diff = Math.abs(ev.startMs - toMs);
      if (toMs > 0 && diff <= 35 * 60e3 && diff < bestDiff) {
        best = ev;
        bestDiff = diff;
      }
    }
    if (best) {
      best.delays.push({
        text: s.text || '推迟入睡',
        fromMs,
        toMs: toMs || best.startMs,
        deletable: s.deletable !== false,
        raw: s,
      });
    } else {
      const anchor = fromMs > 0 ? fromMs : toMs;
      sleepEvents.push({
        uid: 'sl-' + (++seq),
        subKind: 'stay_up',
        cat: 'sleep',
        title: s.text || '推迟入睡',
        sub: '延后至 ' + fmtClock(toMs || anchor),
        startMs: anchor,
        endMs: anchor + 20 * 60e3,
        isPoint: true,
        planned: false,
        live: false,
        deletable: s.deletable !== false,
        done: false,
        wakeMe: false,
        reportToOwner: false,
        delays: [],
        raw: s,
      });
    }
  }
  for (const ev of sleepEvents) out.push(ev);

  const actSorted = (Array.isArray(data.activities) ? data.activities : [])
    .filter((a) => Number(a?.startedAt) > 0)
    .sort((a, b) => Number(a.startedAt) - Number(b.startedAt));
  let prevTask = null;
  for (const a of actSorted) {
    const kind = SCHED_KIND_META[a.kind] ? a.kind : (a.reportToOwner ? 'task' : 'activity');
    const meta = SCHED_KIND_META[kind];
    const st = Number(a.startedAt) || 0;
    const ed = Math.max(st + 60e3, Number(a.endedAt) || st);
    if (!st) continue;
    const step = {
      kind,
      text: a.text || meta.label,
      progress: a.progress || '',
      startedAt: st,
      endedAt: ed,
      rawStartedAt: Number(a.startedAt) || st,
      rawEndedAt: Number(a.endedAt) || ed,
      durationMin: Number(a.durationMin || Math.round((ed - st) / 60e3)),
      live: !!a.live,
      deletable: a.deletable !== undefined ? !!a.deletable : !a.live,
    };
    if (
      prevTask
      && kind === 'task'
      && prevTask.raw?.reason === 'replaced'
      && st - prevTask.endMs <= 2 * 60e3
      && st >= prevTask.startMs
    ) {
      prevTask.steps.push(step);
      prevTask.endMs = Math.max(prevTask.endMs, ed);
      prevTask.title = a.text || prevTask.title;
      prevTask.sub = a.progress || fmtDur(Math.round((prevTask.endMs - prevTask.startMs) / 60e3));
      prevTask.live = prevTask.live || !!a.live;
      prevTask.deletable = prevTask.steps.some((s) => s.deletable && !s.live);
      prevTask.raw = a;
      continue;
    }
    const ev = {
      uid: 'act-' + (++seq),
      subKind: kind,
      cat: meta.cat,
      title: a.text || meta.label,
      sub: a.progress || fmtDur(a.durationMin || Math.round((Number(a.endedAt || ed) - st) / 60e3)),
      startMs: st,
      endMs: ed,
      isPoint: false,
      planned: false,
      live: !!a.live,
      deletable: a.deletable !== undefined ? !!a.deletable : !a.live,
      done: false,
      wakeMe: false,
      reportToOwner: !!a.reportToOwner,
      steps: kind === 'task' ? [step] : null,
      raw: a,
    };
    out.push(ev);
    prevTask = kind === 'task' ? ev : null;
  }

  for (const t of (Array.isArray(data.todos) ? data.todos : [])) {
    const st = Number(t.atMs) || 0;
    if (!st) continue;
    out.push({
      uid: 'td-' + (t.id || (++seq)),
      subKind: 'todo',
      cat: 'todo',
      title: t.text || '待办事项',
      sub: (t.wakeMe ? '闹钟提醒 · ' : '') + fmtClock(st),
      startMs: st,
      endMs: st + 20 * 60e3,
      isPoint: true,
      planned: !t.done && !t.fired && st > Date.now(),
      live: false,
      done: !!t.done,
      wakeMe: !!t.wakeMe,
      reportToOwner: false,
      raw: t,
    });
  }

  return out.sort((a, b) => a.startMs - b.startMs);
}

function splitEventsByDay(events) {
  const byDay = new Map();
  for (const ev of events) {
    let cur = startOfLocalDay(new Date(ev.startMs));
    const endDay = startOfLocalDay(new Date(Math.max(ev.startMs, ev.endMs - 1)));
    let guard = 0;
    while (cur <= endDay && guard++ < 7) {
      const ds = cur.getTime();
      const de = addDays(cur, 1).getTime();
      const segStart = Math.max(ev.startMs, ds);
      const segEnd = Math.min(ev.endMs, de);
      if (segEnd > segStart || ev.isPoint) {
        const k = dayKeyOf(cur);
        if (!byDay.has(k)) byDay.set(k, []);
        byDay.get(k).push({
          ev,
          dayStart: ds,
          segStart,
          segEnd: Math.max(segStart + 60e3, segEnd),
        });
      }
      cur = addDays(cur, 1);
    }
  }
  return byDay;
}

function layoutLaneGroup(segs) {
  if (!segs.length) return [];
  const sorted = [...segs].sort((a, b) => a.segStart - b.segStart || (b.segEnd - b.segStart) - (a.segEnd - a.segStart));
  const placed = [];
  let cluster = [];
  let clusterEnd = -1;

  const flushCluster = () => {
    if (!cluster.length) return;
    const cols = [];
    for (const item of cluster) {
      let cIdx = cols.findIndex((endMs) => endMs <= item.segStart);
      if (cIdx === -1) {
        cIdx = cols.length;
        cols.push(item.segEnd);
      } else {
        cols[cIdx] = item.segEnd;
      }
      item.col = cIdx;
    }
    const totalCols = cols.length;
    for (const item of cluster) {
      item.totalCols = totalCols;
      placed.push(item);
    }
    cluster = [];
  };

  for (const s of sorted) {
    if (cluster.length && s.segStart >= clusterEnd) flushCluster();
    cluster.push({ ...s, col: 0, totalCols: 1, overlay: false });
    if (s.segEnd > clusterEnd) clusterEnd = s.segEnd;
  }
  flushCluster();
  return placed;
}

function layoutDaySegments(segs, isDay = false) {
  if (!segs.length) return [];
  const durSegs = segs.filter((s) => !s.ev.isPoint);
  const ptSegs = segs.filter((s) => s.ev.isPoint);
  const placedDur = layoutLaneGroup(durSegs);
  let placedPt;
  if (!isDay) {
    const ptSorted = [...ptSegs].sort((a, b) => a.segStart - b.segStart);
    placedPt = [];
    for (const s of ptSorted) {
      const last = placedPt[placedPt.length - 1];
      if (last && s.segStart - last.segStart <= 18 * 60e3) {
        last.groupEvs.push(s.ev);
        last.segEnd = Math.max(last.segEnd, s.segEnd);
      } else {
        placedPt.push({ ...s, groupEvs: [s.ev], col: 0, totalCols: 1, overlay: false });
      }
    }
  } else {
    placedPt = layoutLaneGroup(ptSegs).map((p) => ({ ...p, groupEvs: [p.ev] }));
  }
  for (const p of placedPt) {
    p.overlay = durSegs.some((d) => p.segStart < d.segEnd && p.segEnd > d.segStart);
  }
  return [...placedDur, ...placedPt];
}

function getSchedNowTop(n = new Date()) {
  return (n.getHours() + n.getMinutes() / 60 + n.getSeconds() / 3600) * schedHourPx;
}

function getSchedFollowTarget(box, nowTop = getSchedNowTop()) {
  const anchorY = box.clientHeight * SCHED_FOLLOW_ANCHOR;
  const maxScroll = Math.max(0, box.scrollHeight - box.clientHeight);
  return Math.max(0, Math.min(maxScroll, nowTop - anchorY));
}

function syncSchedFollowUI() {
  const paused = schedFollowPausedUntil > Date.now();
  const btn = $('sched-follow');
  const box = $('sched-grid-scroll');
  const back = $('sched-follow-back');
  const hasLine = !!$('sched-now-line') && schedView !== 'agenda';
  if (btn) {
    btn.classList.toggle('is-on', schedAutoFollow);
    btn.classList.toggle('is-paused', schedAutoFollow && paused);
    btn.setAttribute('aria-pressed', schedAutoFollow ? 'true' : 'false');
    btn.title = schedAutoFollow
      ? (paused ? '跟随当前时间：手动浏览暂停中（点击立即回位）' : '跟随当前时间：已开启（时间线随当前时刻自动滚动）')
      : '开启歌词式自动跟随当前时间';
  }
  if (box) box.classList.toggle('is-following', schedAutoFollow && hasLine && !paused);
  if (back) back.classList.toggle('show', schedAutoFollow && paused && hasLine);
}

function clearSchedFollowPause() {
  schedFollowPausedUntil = 0;
  if (schedFollowResumeTimer) {
    clearTimeout(schedFollowResumeTimer);
    schedFollowResumeTimer = null;
  }
  syncSchedFollowUI();
}

function resumeSchedFollowIfReady() {
  if (!schedAutoFollow || activePage !== 'schedule' || schedView === 'agenda' || !$('sched-now-line')) {
    clearSchedFollowPause();
    return;
  }
  if (!$('todo-modal-backdrop')?.hidden || !$('sched-del-backdrop')?.hidden) {
    schedFollowPausedUntil = Date.now() + SCHED_FOLLOW_PAUSE_MS;
    if (schedFollowResumeTimer) clearTimeout(schedFollowResumeTimer);
    schedFollowResumeTimer = setTimeout(() => resumeSchedFollowIfReady(), SCHED_FOLLOW_PAUSE_MS + 60);
    return;
  }
  clearSchedFollowPause();
  updateSchedNowLine({ smoothScroll: true });
}

function pauseSchedFollowTemporarily() {
  schedFollowPausedUntil = Date.now() + SCHED_FOLLOW_PAUSE_MS;
  syncSchedFollowUI();
  if (schedFollowResumeTimer) clearTimeout(schedFollowResumeTimer);
  schedFollowResumeTimer = setTimeout(() => resumeSchedFollowIfReady(), SCHED_FOLLOW_PAUSE_MS + 60);
}

function scrollSchedToNow(smooth = false, nowTopOverride = null) {
  const box = $('sched-grid-scroll');
  if (!box) return;
  const nowTop = nowTopOverride !== null ? nowTopOverride : getSchedNowTop();
  const target = schedAutoFollow
    ? getSchedFollowTarget(box, nowTop)
    : Math.max(0, (new Date().getHours() - 2) * schedHourPx);
  const reduced = !!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  const useSmooth = !!smooth && !reduced;
  schedProgScrollUntil = performance.now() + (useSmooth ? 720 : 120);
  box.scrollTo({ top: target, behavior: useSmooth ? 'smooth' : 'auto' });
}

function syncSchedOccludedHours(nowTop, active) {
  document.querySelectorAll('#sched-grid .sched-hr-lbl[data-hr]').forEach((el) => {
    const oc = !!active && Math.abs(Number(el.dataset.hr) * schedHourPx - nowTop) < 13;
    el.classList.toggle('is-occluded', oc);
  });
}

function updateSchedNowLine(opts = {}) {
  const n = opts.now || new Date();
  const line = $('sched-now-line');
  const badge = $('sched-now-badge');
  const box = $('sched-grid-scroll');
  const nowTop = getSchedNowTop(n);
  const topCss = nowTop.toFixed(1) + 'px';
  if (line) line.style.top = topCss;
  if (badge) {
    badge.style.top = topCss;
    badge.textContent = fmtClock(n.getTime());
  }
  syncSchedOccludedHours(nowTop, !!line);
  if (schedAutoFollow && schedView !== 'agenda' && line && box && box.clientHeight > 0) {
    if (schedFollowPausedUntil > 0) {
      if (Date.now() >= schedFollowPausedUntil) resumeSchedFollowIfReady();
    } else {
      const target = getSchedFollowTarget(box, nowTop);
      if (opts.instant) {
        schedProgScrollUntil = performance.now() + 120;
        box.scrollTop = target;
      } else if (opts.smoothScroll || Math.abs(box.scrollTop - target) > 24) {
        scrollSchedToNow(true, nowTop);
      } else if (Math.abs(box.scrollTop - target) >= 0.4) {
        schedProgScrollUntil = performance.now() + 120;
        box.scrollTop = target;
      }
    }
  }
  syncSchedFollowUI();
}

function renderSchedSidebars(opts = {}) {
  const raw = scheduleData || { todos: [], activities: [], sleeps: [], outfit: null, meta: {} };
  const allEvents = normalizeScheduleEvents(raw);
  const byDayAll = splitEventsByDay(allEvents);
  renderSchedMiniCal(byDayAll, opts);
  renderSchedDetail(allEvents, byDayAll, raw);
  renderSchedUpcoming(allEvents);
  syncSchedFollowUI();
}

function renderSchedule(opts = {}) {
  const raw = scheduleData || { todos: [], activities: [], sleeps: [], outfit: null, meta: {} };
  const allEvents = normalizeScheduleEvents(raw);
  const events = schedFilter === 'all' ? allEvents : allEvents.filter((e) => e.cat === schedFilter);
  const byDayAll = splitEventsByDay(allEvents);
  const byDay = splitEventsByDay(events);

  // Period title
  const titleEl = $('sched-title');
  if (titleEl) {
    let nextTitle = '';
    if (schedView === 'week') {
      const ws = startOfWeekMon(schedCursor);
      const we = addDays(ws, 6);
      const sameMonth = ws.getMonth() === we.getMonth();
      nextTitle = sameMonth
        ? `${ws.getFullYear()} 年 ${ws.getMonth() + 1} 月 · 第 ${ws.getDate()}–${we.getDate()} 日`
        : `${ws.getMonth() + 1}月${ws.getDate()}日 – ${we.getMonth() + 1}月${we.getDate()}日`;
    } else if (schedView === 'day') {
      nextTitle = `${schedCursor.getFullYear()} 年 ${schedCursor.getMonth() + 1} 月 ${schedCursor.getDate()} 日（周${SCHED_WD_SHORT[schedCursor.getDay()]}）`;
    } else {
      nextTitle = `${schedCursor.getFullYear()} 年 ${schedCursor.getMonth() + 1} 月 · 日程列表`;
    }
    if (nextTitle !== titleEl.textContent) {
      titleEl.textContent = nextTitle;
      replayClass(titleEl, ['title-swap'], 'title-swap');
    }
  }

  // Outfit badge & hover popover
  const outWrap = $('sched-outfit-wrap');
  const outLbl = $('sched-outfit-label');
  const outTitle = $('sched-outfit-pop-title');
  const outTime = $('sched-outfit-pop-time');
  const outTxt = $('sched-outfit-text');
  if (outWrap && outTxt) {
    if (raw.outfit && raw.outfit.text) {
      outWrap.classList.remove('hidden');
      if (outLbl) outLbl.textContent = raw.outfit.stale ? '上次穿搭' : '今日穿搭';
      if (outTitle) outTitle.textContent = raw.outfit.stale ? '上次穿搭（待更新）' : '今日穿搭';
      if (outTime) outTime.textContent = raw.outfit.updatedAt ? (fmtClock(raw.outfit.updatedAt) + ' 更新') : '';
      outTxt.textContent = raw.outfit.text;
    } else {
      outWrap.classList.add('hidden');
    }
  }

  const calWrap = $('sched-cal-wrap');
  const agWrap = $('sched-agenda');
  if (schedView === 'agenda') {
    calWrap?.classList.add('hidden');
    agWrap?.classList.remove('hidden');
    renderSchedAgenda(events, byDay);
  } else {
    calWrap?.classList.remove('hidden');
    agWrap?.classList.add('hidden');
    renderSchedWeekOrDay(byDay);
  }

  renderSchedMiniCal(byDayAll, opts);
  renderSchedDetail(allEvents, byDayAll, raw);
  renderSchedUpcoming(allEvents);
  syncSchedFollowUI();
}

function renderSchedWeekOrDay(byDay) {
  const headEl = $('sched-col-head');
  const gridEl = $('sched-grid');
  if (!headEl || !gridEl) return;

  const isDay = schedView === 'day';
  headEl.classList.toggle('is-day', isDay);
  gridEl.classList.toggle('is-day', isDay);
  gridEl.style.height = (24 * schedHourPx) + 'px';
  gridEl.style.setProperty('--sched-hr-px', schedHourPx + 'px');

  const days = isDay ? [schedCursor] : Array.from({ length: 7 }, (_, i) => addDays(startOfWeekMon(schedCursor), i));
  const todayKey = dayKeyOf(new Date());
  const selKey = dayKeyOf(schedCursor);

  let headHtml = '<div class="sched-tz">GMT+8</div>';
  for (const d of days) {
    const k = dayKeyOf(d);
    const cls = ['sched-day-hd'];
    if (k === todayKey) cls.push('is-today');
    if (k === selKey) cls.push('is-sel');
    headHtml += `<div class="${cls.join(' ')}" data-day="${k}"><span class="sched-day-wd">周${SCHED_WD_SHORT[d.getDay()]}</span><span class="sched-day-num">${d.getDate()}</span></div>`;
  }
  headEl.innerHTML = headHtml;

  const now = new Date();
  const nowTop = getSchedNowTop(now);
  const hasTodayInView = days.some((d) => dayKeyOf(d) === todayKey);

  let hoursHtml = '<div class="sched-hours">';
  for (let h = 1; h < 24; h++) {
    const occ = hasTodayInView && Math.abs(h * schedHourPx - nowTop) < 13 ? ' is-occluded' : '';
    hoursHtml += `<div class="sched-hr-lbl${occ}" data-hr="${h}" style="top:${h * schedHourPx}px">${String(h).padStart(2, '0')}:00</div>`;
  }
  if (hasTodayInView) {
    hoursHtml += `<div class="sched-now-badge" id="sched-now-badge" style="top:${nowTop.toFixed(1)}px">${escHtml(fmtClock(now.getTime()))}</div>`;
  }
  hoursHtml += '</div>';

  let evIdx = 0;
  let colsHtml = '';
  for (const d of days) {
    const k = dayKeyOf(d);
    const isToday = k === todayKey;
    colsHtml += `<div class="sched-day-col${isToday ? ' is-today' : ''}" data-day="${k}">`;
    for (let h = 1; h < 24; h++) {
      colsHtml += `<div class="sched-hr-line" style="top:${h * schedHourPx}px"></div>`;
    }
    if (isToday) {
      colsHtml += `<div class="sched-now-line" id="sched-now-line" style="top:${nowTop.toFixed(1)}px"></div>`;
    }
    const rawSegs = layoutDaySegments(byDay.get(k) || [], isDay);
    const segs = rawSegs.map((seg) => {
      const topMin = (seg.segStart - seg.dayStart) / 60000;
      const durMin = (seg.segEnd - seg.segStart) / 60000;
      const topPx = Math.max(0, (topMin / 60) * schedHourPx);
      const rawHeightPx = Math.max(20, (durMin / 60) * schedHourPx - 2);
      return { ...seg, topPx, rawHeightPx, visualTop: topPx, visualHeight: rawHeightPx, headerPushPx: 0 };
    });
    const laneGroups = new Map();
    for (const seg of segs) {
      const laneKey = (seg.ev.isPoint ? 'pt:' : 'dur:') + seg.col;
      if (!laneGroups.has(laneKey)) laneGroups.set(laneKey, []);
      laneGroups.get(laneKey).push(seg);
    }
    for (const laneItems of laneGroups.values()) {
      laneItems.sort((a, b) => a.topPx - b.topPx);
      let prevBottom = -999;
      for (const cur of laneItems) {
        if (cur.visualTop < prevBottom + 2) {
          cur.visualTop = prevBottom + 2;
          cur.visualHeight = Math.max(20, (cur.topPx + cur.rawHeightPx) - cur.visualTop);
        }
        prevBottom = cur.visualTop + cur.visualHeight;
      }
    }
    const overlayPts = segs.filter((s) => s.overlay && s.ev.isPoint);
    if (overlayPts.length) {
      for (const seg of segs) {
        if (seg.ev.isPoint) continue;
        const dLeft = (seg.col / seg.totalCols) * 100;
        const dRight = ((seg.col + 1) / seg.totalCols) * 100;
        let maxOverlayBottom = -1;
        for (const p of overlayPts) {
          const pLeft = (p.col / p.totalCols) * 100;
          const pRight = ((p.col + 1) / p.totalCols) * 100;
          if (pLeft < dRight && dLeft < pRight && p.visualTop < seg.visualTop + 36 && (p.visualTop + p.visualHeight) > seg.visualTop) {
            maxOverlayBottom = Math.max(maxOverlayBottom, p.visualTop + p.visualHeight);
          }
        }
        if (maxOverlayBottom > seg.visualTop) {
          seg.headerPushPx = Math.max(0, Math.min(maxOverlayBottom + 4 - seg.visualTop, Math.max(0, seg.visualHeight - 24)));
        }
      }
    }
    for (const seg of segs) {
      const ev = seg.ev;
      const grp = Array.isArray(seg.groupEvs) && seg.groupEvs.length ? seg.groupEvs : [ev];
      const isGrouped = grp.length > 1;
      const topPx = seg.visualTop;
      const heightPx = seg.visualHeight;
      const widthPct = 100 / seg.totalCols;
      const leftPct = seg.col * widthPct;
      const cls = ['sched-ev', 'ev-' + ev.subKind];
      const isNarrow = seg.totalCols >= 2;
      if (isNarrow) cls.push('is-narrow');
      if (seg.overlay) cls.push('is-overlay');
      if (ev.planned) cls.push('is-planned');
      if (isGrouped ? grp.every((g) => g.done) : ev.done) cls.push('is-done');
      const hasWake = isGrouped ? grp.some((g) => g.wakeMe) : ev.wakeMe;
      if (hasWake) cls.push('wake-me');
      const groupUids = grp.map((g) => g.uid);
      const isSel = isGrouped
        ? (schedSelectedGroupUids.length === groupUids.length && groupUids.every((id, idx) => schedSelectedGroupUids[idx] === id))
        : (schedSelectedGroupUids.length <= 1 && ev.uid === schedSelectedUid);
      if (isSel) cls.push('is-sel');
      const hasDelay = Array.isArray(ev.delays) && ev.delays.length > 0;
      const timeTxt = ev.isPoint
        ? fmtClock(ev.startMs)
        : `${fmtClock(ev.startMs)}–${fmtClock(ev.endMs)}` + (ev.steps && ev.steps.length > 1 ? ` · ${ev.steps.length} 段` : '');
      const liveDot = ev.live ? '<i class="sched-ev-live" title="进行中"></i>' : '';
      const evIco = !ev.live && (hasWake || (!isNarrow && ev.subKind === 'sleep_plan'))
        ? `<span class="ms sched-ev-ico">${hasWake ? 'alarm' : 'bedtime'}</span>`
        : '';
      const badge = isGrouped
        ? `<span class="sched-ev-badge">+${grp.length - 1}</span>`
        : (ev.steps && ev.steps.length > 1
            ? `<span class="sched-ev-badge">${ev.steps.length}步</span>`
            : (hasDelay ? `<span class="sched-ev-badge is-delay">${ev.delays.length > 1 ? '延后×' + ev.delays.length : '延后'}</span>` : ''));
      const tipText = isGrouped
        ? `${fmtClock(ev.startMs)} · ${grp.length} 条待办：${grp.map((g) => g.title).join(' / ')}`
        : `${timeTxt} · ${ev.title}${hasDelay ? '（已延后）' : ''}`;
      const grpAttr = isGrouped ? ` data-group-uids="${escHtml(groupUids.join(','))}"` : '';
      const padStyle = seg.headerPushPx > 0 ? `padding-top:${(3 + seg.headerPushPx).toFixed(1)}px;` : '';
      const evDelay = `--ev-d:${Math.min(evIdx++ * 14, 154)}ms;`;
      const availH = heightPx - seg.headerPushPx;
      const inlineBadge = isNarrow ? '' : badge;
      const belowBadge = (seg.totalCols === 2 && badge && availH >= 56) ? `<div class="sched-ev-badges">${badge}</div>` : '';
      colsHtml += `<div class="${cls.join(' ')}" data-uid="${escHtml(ev.uid)}"${grpAttr} style="${evDelay}top:${topPx.toFixed(1)}px;height:${heightPx.toFixed(1)}px;left:calc(${leftPct.toFixed(2)}% + 2px);width:calc(${widthPct.toFixed(2)}% - 4px);${padStyle}" title="${escHtml(tipText)}">`
        + `<div class="sched-ev-t">${liveDot}${evIco}<span class="sched-ev-title">${escHtml(ev.title)}</span>${inlineBadge}</div>`
        + (availH >= 36 ? `<div class="sched-ev-time">${escHtml(timeTxt)}</div>` : '')
        + belowBadge
        + `</div>`;
    }
    colsHtml += '</div>';
  }
  gridEl.innerHTML = hoursHtml + colsHtml;

  headEl.querySelectorAll('.sched-day-hd').forEach((el) => {
    el.addEventListener('click', () => {
      const [y, m, dd] = el.dataset.day.split('-').map(Number);
      const nextDate = new Date(y, m - 1, dd);
      const sameWeek = schedView === 'week' && dayKeyOf(startOfWeekMon(nextDate)) === dayKeyOf(startOfWeekMon(schedCursor));
      const prevMs = schedCursor.getTime();
      schedCursor = nextDate;
      schedMiniMonth = new Date(y, m - 1, 1);
      schedSelectedUid = '';
      schedSelectedGroupUids = [];
      if (sameWeek) {
        const sk = dayKeyOf(schedCursor);
        headEl.querySelectorAll('.sched-day-hd').forEach((h) => h.classList.toggle('is-sel', h.dataset.day === sk));
        gridEl.querySelectorAll('.sched-ev.is-sel').forEach((evEl) => evEl.classList.remove('is-sel'));
        renderSchedSidebars();
      } else {
        renderSchedule();
        animateSchedSwap(nextDate.getTime() >= prevMs ? 'right' : 'left');
      }
    });
  });
  gridEl.querySelectorAll('.sched-ev').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const grpStr = el.dataset.groupUids || '';
      schedSelectedGroupUids = grpStr ? grpStr.split(',').filter(Boolean) : [];
      schedSelectedUid = el.dataset.uid || '';
      gridEl.querySelectorAll('.sched-ev').forEach((node) => node.classList.toggle('is-sel', node === el));
      renderSchedSidebars();
    });
  });
  gridEl.querySelectorAll('.sched-day-col').forEach((el) => {
    el.addEventListener('click', () => {
      const [y, m, dd] = el.dataset.day.split('-').map(Number);
      schedCursor = new Date(y, m - 1, dd);
      schedSelectedUid = '';
      schedSelectedGroupUids = [];
      const selKey = dayKeyOf(schedCursor);
      headEl.querySelectorAll('.sched-day-hd').forEach((h) => h.classList.toggle('is-sel', h.dataset.day === selKey));
      gridEl.querySelectorAll('.sched-ev.is-sel').forEach((evEl) => evEl.classList.remove('is-sel'));
      renderSchedSidebars();
    });
    el.addEventListener('dblclick', (e) => {
      if (e.target.closest?.('.sched-ev')) return;
      const [y, m, dd] = el.dataset.day.split('-').map(Number);
      const rect = el.getBoundingClientRect();
      const relY = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
      const rawMin = (relY / schedHourPx) * 60;
      const snappedMin = Math.max(0, Math.min(23 * 60 + 45, Math.round(rawMin / 15) * 15));
      const slotDate = new Date(y, m - 1, dd, Math.floor(snappedMin / 60), snappedMin % 60, 0, 0);
      schedCursor = new Date(y, m - 1, dd);
      openTodoModal({ mode: 'add', defaultMs: slotDate.getTime() });
    });
  });
}

function renderSchedAgenda(events, byDay) {
  const box = $('sched-agenda');
  if (!box) return;
  const centerStart = addDays(schedCursor, -14).getTime();
  const centerEnd = addDays(schedCursor, 21).getTime();
  const keys = [...byDay.keys()].sort().filter((k) => {
    const [y, m, d] = k.split('-').map(Number);
    const ms = new Date(y, m - 1, d).getTime();
    return ms >= centerStart && ms <= centerEnd;
  });
  if (!keys.length) {
    box.innerHTML = '<div class="sched-empty">前后两周内暂无匹配的日程记录<br><small>独处时光、睡眠块和待办会自动汇总到这里</small></div>';
    return;
  }
  const todayKey = dayKeyOf(new Date());
  let html = '';
  let agIdx = 0;
  for (const k of keys) {
    const [y, m, d] = k.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const isToday = k === todayKey;
    const seenUids = new Set();
    const items = (byDay.get(k) || []).filter((s) => {
      if (seenUids.has(s.ev.uid)) return false;
      seenUids.add(s.ev.uid);
      return true;
    }).sort((a, b) => a.segStart - b.segStart);
    const hdDelay = `style="--ag-d:${Math.min(agIdx++ * 16, 200)}ms"`;
    html += `<div class="sched-ag-day"><div class="sched-ag-head${isToday ? ' is-today' : ''}" ${hdDelay}><span>${m} 月 ${d} 日 · 周${SCHED_WD_SHORT[dt.getDay()]}</span>${isToday ? '<span class="sched-ag-today-pill">今天</span>' : ''}<span style="margin-left:auto;font-weight:500">${items.length} 项</span></div>`;
    for (const s of items) {
      const ev = s.ev;
      const meta = SCHED_KIND_META[ev.subKind] || { label: '日程' };
      const segEndTxt = s.segEnd >= s.dayStart + 86400e3 ? '24:00' : fmtClock(s.segEnd);
      const tStr = ev.isPoint ? fmtClock(ev.startMs) : `${fmtClock(s.segStart)}–${segEndTxt}`;
      const cls = ['sched-ag-row', 'ev-' + ev.subKind];
      if (ev.wakeMe) cls.push('wake-me');
      if (ev.uid === schedSelectedUid) cls.push('is-sel');
      const rowDelay = `style="--ag-d:${Math.min(agIdx++ * 16, 200)}ms"`;
      const todoActs = ev.subKind === 'todo'
        ? `<span class="sched-mini-acts">`
          + `<button type="button" class="sched-mini-act${ev.done ? ' is-done' : ''}" data-ag-act="toggle" data-uid="${escHtml(ev.uid)}" title="${ev.done ? '恢复未完成' : '标为完成'}"><span class="ms">${ev.done ? 'check_circle' : 'radio_button_unchecked'}</span></button>`
          + `<button type="button" class="sched-mini-act" data-ag-act="edit" data-uid="${escHtml(ev.uid)}" title="编辑待办"><span class="ms">edit</span></button>`
          + `<button type="button" class="sched-mini-act is-danger" data-ag-act="del" data-uid="${escHtml(ev.uid)}" title="删除待办"><span class="ms">delete_outline</span></button>`
          + `</span>`
        : `<span class="sched-mini-acts"></span>`;
      html += `<div class="${cls.join(' ')}" ${rowDelay} data-uid="${escHtml(ev.uid)}">`
        + `<span class="sched-ag-time">${escHtml(tStr)}</span>`
        + `<i class="sched-ag-dot"></i>`
        + `<span class="sched-ag-txt${ev.done ? ' is-done' : ''}">${escHtml(ev.title)}</span>`
        + `<span class="sched-ag-tag">${escHtml(ev.live ? '进行中' : (ev.planned ? '计划中' : (ev.wakeMe ? '起床闹钟' : meta.label)))}</span>`
        + todoActs
        + `</div>`;
    }
    html += '</div>';
  }
  box.innerHTML = html;
  box.querySelectorAll('.sched-ag-row').forEach((row) => {
    row.addEventListener('click', (e) => {
      if (e.target.closest?.('[data-ag-act]')) return;
      schedSelectedUid = row.dataset.uid || '';
      schedSelectedGroupUids = [];
      box.querySelectorAll('.sched-ag-row').forEach((r) => r.classList.toggle('is-sel', r === row));
      renderSchedSidebars();
    });
  });
  box.querySelectorAll('[data-ag-act]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const ev = events.find((x) => x.uid === btn.dataset.uid);
      if (!ev) return;
      handleTodoQuickAct(btn.dataset.agAct, ev);
    });
  });
}

function syncSchedMiniCollapse() {
  const card = $('sched-mini-card');
  const toggle = $('sched-mini-toggle');
  const body = $('sched-mini-body');
  if (card) card.classList.toggle('is-collapsed', !schedMiniExpanded);
  if (toggle) {
    toggle.setAttribute('aria-expanded', schedMiniExpanded ? 'true' : 'false');
    toggle.title = schedMiniExpanded ? '收起月历' : '展开月历';
  }
  if (body) body.setAttribute('aria-hidden', schedMiniExpanded ? 'false' : 'true');
  if (schedMiniExpanded) requestAnimationFrame(() => syncSchedMiniPills(true));
}

function syncSchedMiniPills(instant = false) {
  if (!schedMiniExpanded) return;
  const gridEl = $('sched-mini-grid');
  const weekPill = $('sched-mini-week-pill');
  const selPill = $('sched-mini-sel-pill');
  if (!gridEl || gridEl.offsetWidth === 0) return;

  const placePill = (pill, x, y, w, h, visible, forceInstant) => {
    if (!pill) return;
    if (!visible) {
      pill.style.opacity = '0';
      return;
    }
    const snap = forceInstant || !pill.classList.contains('ready');
    if (snap) pill.classList.add('no-anim');
    pill.style.width = w + 'px';
    pill.style.height = h + 'px';
    pill.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    pill.style.opacity = '1';
    pill.classList.add('ready');
    if (snap) {
      void pill.offsetWidth;
      requestAnimationFrame(() => pill.classList.remove('no-anim'));
    }
  };

  const wkCells = gridEl.querySelectorAll('.sched-mini-cell.is-week');
  if (schedView === 'week' && wkCells.length) {
    const first = wkCells[0];
    const last = wkCells[wkCells.length - 1];
    const wx = first.offsetLeft;
    const wy = first.offsetTop;
    const ww = (last.offsetLeft + last.offsetWidth) - wx;
    const wh = first.offsetHeight;
    placePill(weekPill, wx, wy, ww, wh, true, instant);
  } else {
    placePill(weekPill, 0, 0, 0, 0, false, instant);
  }

  const selKey = dayKeyOf(schedCursor);
  const selCell = gridEl.querySelector(`.sched-mini-cell[data-day="${selKey}"]`);
  if (selCell) {
    placePill(selPill, selCell.offsetLeft, selCell.offsetTop, selCell.offsetWidth, selCell.offsetHeight, true, instant);
  } else {
    placePill(selPill, 0, 0, 0, 0, false, instant);
  }
}

function renderSchedMiniCal(byDayAll, opts = {}) {
  const titleEl = $('sched-mini-title');
  const gridEl = $('sched-mini-grid');
  if (!titleEl || !gridEl) return;
  const y = schedMiniMonth.getFullYear();
  const m = schedMiniMonth.getMonth();
  const monthKey = `${y}-${m}`;
  const titleTxt = `${y} 年 ${m + 1} 月`;
  if (titleEl.textContent !== titleTxt) {
    titleEl.textContent = titleTxt;
    if (schedMiniMonthKey) replayClass(titleEl, ['title-swap'], 'title-swap');
  }

  const first = new Date(y, m, 1);
  const start = startOfWeekMon(first);
  const todayKey = dayKeyOf(new Date());
  const selKey = dayKeyOf(schedCursor);
  const weekStart = startOfWeekMon(schedCursor).getTime();
  const weekEnd = addDays(startOfWeekMon(schedCursor), 6).getTime();
  const catOrder = ['todo', 'task', 'activity', 'sleep'];
  const dotsHtmlFor = (cats) => (cats.length
    ? `<span class="sched-mini-dots">${cats.map((c) => `<i class="sched-mini-dot c-${c}"></i>`).join('')}</span>`
    : '');

  if (gridEl.children.length === 42 && schedMiniMonthKey === monthKey) {
    let todayBtn = null;
    for (let i = 0; i < 42; i++) {
      const btn = gridEl.children[i];
      const d = addDays(start, i);
      const k = dayKeyOf(d);
      const ms = d.getTime();
      const isOut = d.getMonth() !== m;
      const isWeek = schedView === 'week' && ms >= weekStart && ms <= weekEnd;
      const isToday = k === todayKey;
      const isSel = !isToday && k === selKey;
      btn.classList.toggle('is-out', isOut);
      btn.classList.toggle('is-week', isWeek);
      btn.classList.toggle('is-today', isToday);
      btn.classList.toggle('is-sel', isSel);
      if (isToday) todayBtn = btn;

      const daySegs = byDayAll.get(k) || [];
      const cats = catOrder.filter((c) => daySegs.some((s) => s.ev.cat === c)).slice(0, 3);
      const sig = cats.join(',');
      if (btn.dataset.cats !== sig) {
        btn.dataset.cats = sig;
        const oldDots = btn.querySelector('.sched-mini-dots');
        if (oldDots) oldDots.remove();
        if (cats.length) btn.insertAdjacentHTML('beforeend', dotsHtmlFor(cats));
      }
    }
    syncSchedMiniPills(!!opts.instant);
    if (opts.fromMiniClick && selKey === todayKey && todayBtn) {
      replayClass(todayBtn, ['is-pulse'], 'is-pulse');
    }
    return;
  }

  const prevKey = schedMiniMonthKey;
  let dir = 'right';
  if (prevKey && prevKey !== monthKey) {
    const [py, pm] = prevKey.split('-').map(Number);
    dir = (y * 12 + m) < (py * 12 + pm) ? 'left' : 'right';
  }

  let html = '';
  for (let i = 0; i < 42; i++) {
    const d = addDays(start, i);
    const k = dayKeyOf(d);
    const ms = d.getTime();
    const cls = ['sched-mini-cell'];
    if (d.getMonth() !== m) cls.push('is-out');
    if (schedView === 'week' && ms >= weekStart && ms <= weekEnd) cls.push('is-week');
    if (k === todayKey) cls.push('is-today');
    else if (k === selKey) cls.push('is-sel');
    const daySegs = byDayAll.get(k) || [];
    const cats = catOrder.filter((c) => daySegs.some((s) => s.ev.cat === c)).slice(0, 3);
    html += `<button type="button" class="${cls.join(' ')}" data-day="${k}" data-cats="${cats.join(',')}">${d.getDate()}${dotsHtmlFor(cats)}</button>`;
  }
  gridEl.innerHTML = html;
  schedMiniMonthKey = monthKey;
  syncSchedMiniPills(true);
  if (prevKey && prevKey !== monthKey) {
    replayClass(gridEl, ['sched-swap-left', 'sched-swap-right'], dir === 'left' ? 'sched-swap-left' : 'sched-swap-right');
  }
}

function renderSchedDetail(allEvents, byDayAll, raw) {
  const overviewPane = $('sched-overview-pane');
  const cardEl = $('sched-detail');
  const icoEl = $('sched-detail-ico');
  const headEl = $('sched-detail-head');
  const metaEl = $('sched-detail-meta');
  const bodyEl = $('sched-detail-body');

  // Always update Day Glance bar in overview pane for current schedCursor
  const k = dayKeyOf(schedCursor);
  const segs = byDayAll.get(k) || [];
  const seen = new Set();
  let soloCnt = 0, taskCnt = 0, todoCnt = 0, todoDone = 0;
  for (const s of segs) {
    const ev = s.ev;
    if (seen.has(ev.uid)) continue;
    seen.add(ev.uid);
    if (ev.cat === 'activity') soloCnt++;
    if (ev.cat === 'task') taskCnt++;
    if (ev.cat === 'todo') { todoCnt++; if (ev.done) todoDone++; }
  }
  const gHead = $('sched-glance-head');
  const gMeta = $('sched-glance-meta');
  const gBar = $('sched-glance-bar');
  if (gHead) gHead.textContent = k === dayKeyOf(new Date()) ? '今日概览' : `${schedCursor.getMonth() + 1}月${schedCursor.getDate()}日概览`;
  if (gMeta) gMeta.textContent = `${seen.size} 条记录`;
  if (gBar) {
    gBar.innerHTML = `<div class="sched-glance-col"><small>独处</small><strong>${soloCnt} 段</strong></div>`
      + `<div class="sched-glance-col"><small>任务</small><strong>${taskCnt} 项</strong></div>`
      + `<div class="sched-glance-col"><small>待办</small><strong>${todoCnt ? (todoDone + '/' + todoCnt) : '0 项'}</strong></div>`;
  }
  if (k !== schedLastGlanceDay) {
    const firstGlance = !schedLastGlanceDay;
    schedLastGlanceDay = k;
    if (!firstGlance) {
      replayClass(gHead, ['sched-fade-up'], 'sched-fade-up');
      replayClass(gBar, ['sched-fade-up'], 'sched-fade-up');
    }
  }

  if (!headEl || !metaEl || !bodyEl) return;

  const setDetAccent = (cls, ico) => {
    if (cardEl) cardEl.className = 'sched-detail-pane ' + cls;
    if (icoEl) icoEl.innerHTML = `<span class="ms">${ico}</span>`;
  };
  const showDetailPane = (detKey) => {
    const switchingPane = schedPaneMode !== 'detail';
    const switchingEvent = !switchingPane && detKey !== schedLastDetailKey;
    schedPaneMode = 'detail';
    schedLastDetailKey = detKey;
    overviewPane?.classList.add('hidden');
    cardEl?.classList.remove('hidden');
    if (switchingPane) {
      replayClass(cardEl, ['sched-pane-enter', 'sched-pane-back'], 'sched-pane-enter');
      replayClass(icoEl, ['pop'], 'pop');
    } else if (switchingEvent) {
      replayClass(bodyEl, ['sched-fade-up'], 'sched-fade-up');
      replayClass(icoEl, ['pop'], 'pop');
    }
  };
  const showOverviewPane = () => {
    const wasDetail = schedPaneMode === 'detail';
    schedPaneMode = 'overview';
    schedLastDetailKey = '';
    cardEl?.classList.add('hidden');
    overviewPane?.classList.remove('hidden');
    if (wasDetail) {
      replayClass(overviewPane, ['sched-pane-enter', 'sched-pane-back'], 'sched-pane-back');
    }
  };

  const grpItems = schedSelectedGroupUids.length > 1
    ? schedSelectedGroupUids.map((id) => allEvents.find((e) => e.uid === id)).filter(Boolean)
    : [];
  if (grpItems.length > 1) {
    setDetAccent(grpItems.some((x) => x.wakeMe) ? 'ev-todo wake-me' : 'ev-todo', 'checklist');
    showDetailPane('grp:' + grpItems.map((x) => x.uid).join(','));
    headEl.textContent = `同刻待办（${grpItems.length} 条）`;
    const first = grpItems[0];
    const dObj = new Date(first.startMs);
    metaEl.textContent = `${dObj.getMonth() + 1}月${dObj.getDate()}日 ${fmtClock(first.startMs)}`;
    bodyEl.innerHTML = `<div class="sched-steps-list">${grpItems.map((it) => {
      const tag = it.done ? '已完成' : (it.wakeMe ? '闹钟' : '待办');
      return `<div class="sched-group-item is-clickable" data-grp-uid="${escHtml(it.uid)}">`
        + `<div class="sched-step-top"><span>${escHtml(fmtClock(it.startMs) + ' · ' + tag)}</span>`
        + `<span class="sched-mini-acts">`
        + `<button type="button" class="sched-mini-act${it.done ? ' is-done' : ''}" data-td-act="toggle" data-uid="${escHtml(it.uid)}" title="${it.done ? '恢复未完成' : '标为完成'}"><span class="ms">${it.done ? 'check_circle' : 'radio_button_unchecked'}</span></button>`
        + `<button type="button" class="sched-mini-act" data-td-act="edit" data-uid="${escHtml(it.uid)}" title="编辑待办"><span class="ms">edit</span></button>`
        + `<button type="button" class="sched-mini-act is-danger" data-td-act="del" data-uid="${escHtml(it.uid)}" title="删除待办"><span class="ms">delete_outline</span></button>`
        + `</span></div>`
        + `<div class="sched-step-note${it.done ? ' is-done' : ''}">${escHtml(it.title)}</div>`
        + `</div>`;
    }).join('')}</div>`;
    bodyEl.querySelectorAll('.sched-group-item[data-grp-uid]').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (e.target.closest?.('[data-td-act]')) return;
        schedSelectedUid = card.dataset.grpUid || '';
        schedSelectedGroupUids = [];
        renderSchedule();
      });
    });
    bodyEl.querySelectorAll('[data-td-act]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const ev = grpItems.find((x) => x.uid === btn.dataset.uid);
        if (!ev) return;
        handleTodoQuickAct(btn.dataset.tdAct, ev);
      });
    });
    return;
  }

  const sel = schedSelectedUid ? allEvents.find((e) => e.uid === schedSelectedUid) : null;
  if (sel) {
    const meta = SCHED_KIND_META[sel.subKind] || { label: '日程', icon: 'event' };
    setDetAccent('ev-' + sel.subKind + (sel.wakeMe ? ' wake-me' : ''), sel.wakeMe ? 'alarm' : meta.icon);
    showDetailPane('ev:' + sel.uid);
    headEl.textContent = sel.wakeMe ? '起床闹钟' : meta.label;
    const stepCount = Array.isArray(sel.steps) ? sel.steps.length : 0;
    const delayCount = Array.isArray(sel.delays) ? sel.delays.length : 0;
    const baseStatus = stepCount > 1
      ? `${sel.live ? '进行中 · ' : ''}${stepCount} 段进展`
      : (sel.live ? '进行中' : (sel.done ? '已完成' : (sel.planned ? '未到点' : '已记录')));
    metaEl.textContent = delayCount > 0
      ? `已延后${delayCount > 1 ? '×' + delayCount : ''} · ${baseStatus}`
      : baseStatus;
    const dObj = new Date(sel.startMs);
    const dateTxt = `${dObj.getMonth() + 1}月${dObj.getDate()}日 周${SCHED_WD_SHORT[dObj.getDay()]}`;
    const timeTxt = sel.isPoint ? fmtClock(sel.startMs) : `${fmtClock(sel.startMs)} → ${fmtClock(sel.endMs)}（${fmtDur(Math.round((sel.endMs - sel.startMs) / 60e3))}）`;
    let rows = `<div class="sched-det-title">${escHtml(sel.title)}</div>`;
    rows += `<div class="sched-det-row"><span class="ms">schedule</span><span>${escHtml(dateTxt + ' · ' + timeTxt)}</span></div>`;
    if (delayCount > 0) {
      if (delayCount === 1) {
        const dl = sel.delays[0];
        const span = dl.fromMs > 0 ? `（${fmtClock(dl.fromMs)} → ${fmtClock(dl.toMs)}）` : `（推迟至 ${fmtClock(dl.toMs)}）`;
        rows += `<div class="sched-det-row"><span class="ms">update</span><span style="flex:1">延后原因：${escHtml(dl.text + span)}</span>`
          + (dl.deletable ? `<button type="button" class="sched-mini-act is-danger" data-del-delay="0" title="移除此延后记录"><span class="ms">delete_outline</span></button>` : '')
          + `</div>`;
      } else {
        rows += `<div class="sched-steps-list">${sel.delays.map((dl, idx) => {
          const span = dl.fromMs > 0 ? `${fmtClock(dl.fromMs)} → ${fmtClock(dl.toMs)}` : `→ ${fmtClock(dl.toMs)}`;
          return `<div class="sched-step-item">`
            + `<div class="sched-step-top"><span>推迟入睡</span><span class="sched-mini-acts"><small>${escHtml(span)}</small>`
            + (dl.deletable ? `<button type="button" class="sched-mini-act is-danger" data-del-delay="${idx}" title="移除此延后记录"><span class="ms">delete_outline</span></button>` : '')
            + `</span></div>`
            + `<div class="sched-step-note">${escHtml(dl.text)}</div>`
            + `</div>`;
        }).join('')}</div>`;
      }
    }
    if (stepCount > 1) {
      rows += `<div class="sched-steps-list">${sel.steps.map((stItem, idx) => {
        const spanTxt = `${fmtClock(stItem.startedAt)}–${fmtClock(stItem.endedAt)}`;
        const canDelStep = stItem.deletable && !stItem.live;
        return `<div class="sched-step-item">`
          + `<div class="sched-step-top"><span>${escHtml(stItem.text)}</span><span class="sched-mini-acts"><small>${escHtml(spanTxt)}</small>`
          + (canDelStep ? `<button type="button" class="sched-mini-act is-danger" data-del-step="${idx}" title="移除此段进展"><span class="ms">delete_outline</span></button>` : '')
          + `</span></div>`
          + (stItem.progress ? `<div class="sched-step-note">${escHtml(stItem.progress)}</div>` : '')
          + `</div>`;
      }).join('')}</div>`;
    } else if (sel.raw?.progress) {
      rows += `<div class="sched-det-row"><span class="ms">pending_actions</span><span>进展：${escHtml(sel.raw.progress)}</span></div>`;
    }
    if (sel.wakeMe) {
      rows += `<div class="sched-det-row"><span class="ms">alarm</span><span>起床闹钟（睡眠期间到点会直接唤醒）</span></div>`;
    }
    if (sel.reportToOwner) {
      rows += `<div class="sched-det-row"><span class="ms">assignment_ind</span><span>你交代的持续跟进任务（聊天不打断）</span></div>`;
    }
    if (Number(sel.raw?.relieved || 0) > 0) {
      rows += `<div class="sched-det-row"><span class="ms">battery_charging_full</span><span>已抵扣睡眠债 ${Number(sel.raw.relieved)} 分钟</span></div>`;
    }
    if (sel.raw?.reason) {
      rows += `<div class="sched-det-row"><span class="ms">info</span><span>收尾原因：${escHtml(sel.raw.reason)}</span></div>`;
    }

    if (sel.subKind === 'todo') {
      rows += `<div class="sched-det-actions">`
        + `<button type="button" class="pill-btn small ${sel.done ? '' : 'tonal'}" id="sched-det-toggle"><span class="ms">${sel.done ? 'undo' : 'check'}</span>${sel.done ? '恢复未完成' : '标为完成'}</button>`
        + `<button type="button" class="pill-btn small" id="sched-det-edit"><span class="ms">edit</span>编辑</button>`
        + `<button type="button" class="pill-btn small danger-tonal" id="sched-det-del"><span class="ms">delete_outline</span>删除</button>`
        + `</div>`;
    } else if (sel.subKind === 'sleep_plan') {
      rows += `<div class="sched-det-readonly">由夜间节律自动维护，预计计划暂不支持在此直接删除</div>`;
    } else if (sel.live && !(stepCount > 1 && sel.steps.some((s) => s.deletable && !s.live))) {
      rows += `<div class="sched-det-readonly">进行中的状态由桥接实时维持，结束并写入日志后可清理</div>`;
    } else if (sel.deletable) {
      const delSteps = stepCount > 1 ? sel.steps.filter((s) => s.deletable && !s.live) : [];
      const btnLbl = stepCount > 1
        ? (sel.live ? `移除已结束的 ${delSteps.length} 段` : '移除整段记录')
        : '从日程移除';
      rows += `<div class="sched-det-actions">`
        + `<button type="button" class="pill-btn small danger-tonal" id="sched-det-del-hist"><span class="ms">delete_outline</span>${btnLbl}</button>`
        + `</div>`;
    }

    bodyEl.innerHTML = rows;
    $('sched-det-toggle')?.addEventListener('click', () => handleTodoQuickAct('toggle', sel));
    $('sched-det-edit')?.addEventListener('click', () => handleTodoQuickAct('edit', sel));
    $('sched-det-del')?.addEventListener('click', () => handleTodoQuickAct('del', sel));
    $('sched-det-del-hist')?.addEventListener('click', () => confirmDeleteHistoryEvent(sel));
    bodyEl.querySelectorAll('[data-del-step]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.delStep);
        const stItem = sel.steps?.[idx];
        if (!stItem) return;
        openSchedDelModal({
          title: '移除此段进展？',
          desc: `将从历史记录中移除「${stItem.text}」（${fmtClock(stItem.startedAt)}–${fmtClock(stItem.endedAt)}），不影响对话与记忆。`,
          onConfirm: () => dispatchSchedAction('schedDeleteHistory', {
            source: 'activity',
            items: [{ kind: stItem.kind, startedAt: stItem.rawStartedAt, endedAt: stItem.rawEndedAt, text: stItem.text }],
          }),
        });
      });
    });
    bodyEl.querySelectorAll('[data-del-delay]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.delDelay);
        const dl = sel.delays?.[idx];
        if (!dl) return;
        openSchedDelModal({
          title: '移除延后睡眠记录？',
          desc: `将从睡眠日志移除「${dl.text}」（推迟至 ${fmtClock(dl.toMs)}），不影响对话与记忆。`,
          onConfirm: () => dispatchSchedAction('schedDeleteHistory', {
            source: 'sleep',
            items: [{ kind: 'stay_up', fromMs: dl.fromMs || 0, toMs: dl.toMs || 0, text: dl.text }],
          }),
        });
      });
    });
    return;
  }

  showOverviewPane();
  bodyEl.innerHTML = '';
}

function renderSchedUpcoming(allEvents) {
  const metaEl = $('sched-up-meta');
  const listEl = $('sched-up-list');
  if (!metaEl || !listEl) return;
  const now = Date.now();
  const pending = allEvents
    .filter((e) => e.cat === 'todo' && !e.done)
    .sort((a, b) => a.startMs - b.startMs);
  metaEl.textContent = pending.length + ' 项待办';
  if (!pending.length) {
    listEl.innerHTML = '<div class="sched-empty" style="padding:14px 8px">当前没有未完成的待办或闹钟<br><small>点右上角 + 号即可新建</small></div>';
    return;
  }
  listEl.innerHTML = pending.slice(0, 12).map((ev) => {
    const dt = new Date(ev.startMs);
    const when = `${dt.getMonth() + 1}/${dt.getDate()} ${fmtClock(ev.startMs)}`;
    const rel = fmtRelTime(ev.startMs, now);
    const cls = ['sched-up-item'];
    if (ev.wakeMe) cls.push('is-wake');
    if (ev.uid === schedSelectedUid) cls.push('is-sel');
    return `<div class="${cls.join(' ')}" data-uid="${escHtml(ev.uid)}" data-ms="${ev.startMs}">`
      + `<div class="sched-up-top"><span class="sched-up-when"><span class="ms">${ev.wakeMe ? 'alarm' : 'notifications_active'}</span>${escHtml(when)}</span>`
      + `<span class="sched-up-rel">${escHtml(rel)}</span>`
      + `<span class="sched-mini-acts">`
      + `<button type="button" class="sched-mini-act" data-up-act="toggle" data-uid="${escHtml(ev.uid)}" title="标为完成"><span class="ms">check</span></button>`
      + `<button type="button" class="sched-mini-act" data-up-act="edit" data-uid="${escHtml(ev.uid)}" title="编辑待办"><span class="ms">edit</span></button>`
      + `<button type="button" class="sched-mini-act is-danger" data-up-act="del" data-uid="${escHtml(ev.uid)}" title="删除待办"><span class="ms">delete_outline</span></button>`
      + `</span></div>`
      + `<div class="sched-up-txt">${escHtml(ev.title)}</div>`
      + `</div>`;
  }).join('');
  listEl.querySelectorAll('.sched-up-item').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest?.('[data-up-act]')) return;
      const ms = Number(el.dataset.ms) || Date.now();
      schedCursor = startOfLocalDay(new Date(ms));
      schedMiniMonth = new Date(schedCursor.getFullYear(), schedCursor.getMonth(), 1);
      schedSelectedUid = el.dataset.uid || '';
      schedSelectedGroupUids = [];
      renderSchedule();
    });
  });
  listEl.querySelectorAll('[data-up-act]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const ev = pending.find((x) => x.uid === btn.dataset.uid);
      if (!ev) return;
      handleTodoQuickAct(btn.dataset.upAct, ev);
    });
  });
}

let todoModalState = null;
let todoModalWakeMe = false;
let todoPickMonth = null;
let schedDelConfirmFn = null;

function syncTodoWakeSwitch() {
  const sw = $('todo-inp-wakeme');
  const row = $('todo-wakeme-row');
  if (sw) sw.classList.toggle('on', !!todoModalWakeMe);
  if (row) row.setAttribute('aria-checked', todoModalWakeMe ? 'true' : 'false');
}

function syncTodoDateTimeDisplay() {
  const dStr = $('todo-inp-date')?.value || '';
  const tStr = $('todo-inp-time')?.value || '';
  const dTxt = $('todo-date-txt');
  const tTxt = $('todo-time-txt');
  if (dTxt) {
    const dp = dStr.split('-').map(Number);
    if (dp.length === 3 && !dp.some(Number.isNaN)) {
      const dt = new Date(dp[0], dp[1] - 1, dp[2]);
      const todayKey = dayKeyOf(new Date());
      const tomKey = dayKeyOf(addDays(new Date(), 1));
      const suf = dStr === todayKey ? '（今天）' : (dStr === tomKey ? '（明天）' : '');
      dTxt.textContent = `${dp[1]}月${dp[2]}日 周${SCHED_WD_SHORT[dt.getDay()]}${suf}`;
    } else {
      dTxt.textContent = '选择日期';
    }
  }
  if (tTxt) {
    tTxt.textContent = /^\d{2}:\d{2}$/.test(tStr) ? tStr : '选择时间';
  }
}

function closeTodoPickers() {
  const dp = $('todo-date-pop');
  const tp = $('todo-time-pop');
  if (dp) dp.hidden = true;
  if (tp) tp.hidden = true;
  $('todo-date-btn')?.classList.remove('is-open');
  $('todo-time-btn')?.classList.remove('is-open');
}

function renderTodoDatePop() {
  const grid = $('todo-date-grid');
  const mEl = $('todo-date-month');
  if (!grid || !mEl) return;
  const base = todoPickMonth || new Date();
  const y = base.getFullYear();
  const m = base.getMonth();
  mEl.textContent = `${y} 年 ${m + 1} 月`;

  const first = new Date(y, m, 1);
  const start = startOfWeekMon(first);
  const todayStart = startOfLocalDay(new Date());
  const todayKey = dayKeyOf(todayStart);
  const todayMs = todayStart.getTime();
  const selKey = $('todo-inp-date')?.value || '';

  let html = '';
  for (let i = 0; i < 42; i++) {
    const d = addDays(start, i);
    const k = dayKeyOf(d);
    const cls = ['sched-pop-day'];
    if (d.getMonth() !== m) cls.push('is-out');
    if (d.getTime() < todayMs) cls.push('is-past');
    if (k === todayKey) cls.push('is-today');
    if (k === selKey) cls.push('is-sel');
    html += `<button type="button" class="${cls.join(' ')}" data-day="${k}">${d.getDate()}</button>`;
  }
  grid.innerHTML = html;
  grid.querySelectorAll('.sched-pop-day').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if ($('todo-inp-date')) $('todo-inp-date').value = btn.dataset.day || '';
      syncTodoDateTimeDisplay();
      closeTodoPickers();
    });
  });
}

function renderTodoTimePop() {
  const hList = $('todo-time-hours');
  const mList = $('todo-time-mins');
  if (!hList || !mList) return;
  const parts = ($('todo-inp-time')?.value || '09:00').split(':').map(Number);
  let curH = Number.isFinite(parts[0]) ? Math.max(0, Math.min(23, parts[0])) : 9;
  let curM = Number.isFinite(parts[1]) ? Math.max(0, Math.min(59, parts[1])) : 0;

  let hHtml = '';
  for (let h = 0; h < 24; h++) {
    const hh = String(h).padStart(2, '0');
    hHtml += `<button type="button" class="sched-time-opt${h === curH ? ' is-sel' : ''}" data-h="${h}">${hh}</button>`;
  }
  hList.innerHTML = hHtml;

  const mins = [];
  for (let mm = 0; mm < 60; mm += 5) mins.push(mm);
  if (!mins.includes(curM)) {
    mins.push(curM);
    mins.sort((a, b) => a - b);
  }
  mList.innerHTML = mins.map((mm) => {
    const ms = String(mm).padStart(2, '0');
    return `<button type="button" class="sched-time-opt${mm === curM ? ' is-sel' : ''}" data-m="${mm}">${ms}</button>`;
  }).join('');

  hList.querySelectorAll('.sched-time-opt').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      curH = Number(btn.dataset.h) || 0;
      if ($('todo-inp-time')) $('todo-inp-time').value = `${String(curH).padStart(2, '0')}:${String(curM).padStart(2, '0')}`;
      syncTodoDateTimeDisplay();
      renderTodoTimePop();
    });
  });
  mList.querySelectorAll('.sched-time-opt').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      curM = Number(btn.dataset.m) || 0;
      if ($('todo-inp-time')) $('todo-inp-time').value = `${String(curH).padStart(2, '0')}:${String(curM).padStart(2, '0')}`;
      syncTodoDateTimeDisplay();
      closeTodoPickers();
    });
  });

  requestAnimationFrame(() => {
    for (const list of [hList, mList]) {
      const sel = list.querySelector('.sched-time-opt.is-sel');
      if (sel) {
        list.scrollTop = Math.max(0, sel.offsetTop - list.clientHeight / 2 + sel.offsetHeight / 2);
      }
    }
  });
}

function toLocalDateInput(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function toLocalTimeInput(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function parseLocalDateTimeInput(dateStr, timeStr) {
  if (!dateStr || !timeStr) return 0;
  const dp = dateStr.split('-').map(Number);
  const tp = timeStr.split(':').map(Number);
  if (dp.length !== 3 || tp.length < 2 || dp.some(Number.isNaN) || tp.some(Number.isNaN)) return 0;
  return new Date(dp[0], dp[1] - 1, dp[2], tp[0], tp[1], 0, 0).getTime();
}

function openTodoModal(opts = {}) {
  const bd = $('todo-modal-backdrop');
  if (!bd) return;
  const isEdit = opts.mode === 'edit' && opts.todo;
  const td = opts.todo || null;
  todoModalState = { mode: isEdit ? 'edit' : 'add', todo: td };

  let initMs = Number(opts.defaultMs) || 0;
  if (isEdit) {
    initMs = Number(td.startMs || td.raw?.atMs) || Date.now();
  } else if (!initMs) {
    const base = new Date();
    base.setSeconds(0, 0);
    if (dayKeyOf(schedCursor) !== dayKeyOf(base)) {
      initMs = new Date(schedCursor.getFullYear(), schedCursor.getMonth(), schedCursor.getDate(), 10, 0, 0, 0).getTime();
    } else {
      base.setMinutes(0);
      base.setHours(base.getHours() + 1);
      initMs = base.getTime();
    }
  }

  $('todo-modal-ico-ms').textContent = isEdit ? 'edit_calendar' : 'event_note';
  $('todo-modal-title').textContent = isEdit ? '编辑待办' : '新建待办';
  $('todo-modal-save').textContent = isEdit ? '保存修改' : '创建待办';
  $('todo-inp-text').value = isEdit ? (td.title || td.raw?.text || '') : '';
  $('todo-inp-date').value = toLocalDateInput(initMs);
  $('todo-inp-time').value = toLocalTimeInput(initMs);
  syncTodoDateTimeDisplay();
  closeTodoPickers();
  todoModalWakeMe = isEdit ? !!td.wakeMe : false;
  syncTodoWakeSwitch();
  $('todo-modal-del').hidden = !isEdit;
  const errEl = $('todo-modal-err');
  if (errEl) { errEl.textContent = ''; errEl.hidden = true; }

  bd.hidden = false;
  bd.setAttribute('aria-hidden', 'false');
  requestAnimationFrame(() => {
    bd.classList.add('open');
    setTimeout(() => $('todo-inp-text')?.focus(), 60);
  });
}

function closeTodoModal() {
  closeTodoPickers();
  const bd = $('todo-modal-backdrop');
  if (!bd) return;
  bd.classList.remove('open');
  bd.setAttribute('aria-hidden', 'true');
  setTimeout(() => { if (!bd.classList.contains('open')) bd.hidden = true; }, 220);
}

function submitTodoModal() {
  const text = ($('todo-inp-text')?.value || '').trim();
  const dateStr = $('todo-inp-date')?.value || '';
  const timeStr = $('todo-inp-time')?.value || '';
  const wakeMe = !!todoModalWakeMe;
  const errEl = $('todo-modal-err');
  const showErr = (m) => { if (errEl) { errEl.textContent = m; errEl.hidden = false; } };

  if (!text) { showErr('请填写提醒内容'); $('todo-inp-text')?.focus(); return; }
  const atMs = parseLocalDateTimeInput(dateStr, timeStr);
  if (!atMs) { showErr('请选择有效的日期与时间'); return; }
  if (errEl) { errEl.textContent = ''; errEl.hidden = true; }

  const isEdit = todoModalState?.mode === 'edit' && todoModalState.todo;
  const td = todoModalState?.todo;
  closeTodoModal();
  if (isEdit) {
    dispatchSchedAction('schedUpdateTodo', {
      id: td.raw?.id || '',
      text,
      atMs,
      wakeMe,
    });
  } else {
    dispatchSchedAction('schedAddTodo', { text, atMs, wakeMe });
  }
}

function openSchedDelModal({ title, desc, onConfirm }) {
  const bd = $('sched-del-backdrop');
  if (!bd) { onConfirm?.(); return; }
  schedDelConfirmFn = typeof onConfirm === 'function' ? onConfirm : null;
  if ($('sched-del-title')) $('sched-del-title').textContent = title || '确认移除日程？';
  if ($('sched-del-desc')) $('sched-del-desc').textContent = desc || '移除后无法自动恢复。';
  bd.hidden = false;
  bd.setAttribute('aria-hidden', 'false');
  requestAnimationFrame(() => bd.classList.add('open'));
}

function closeSchedDelModal() {
  const bd = $('sched-del-backdrop');
  if (!bd) return;
  bd.classList.remove('open');
  bd.setAttribute('aria-hidden', 'true');
  schedDelConfirmFn = null;
  setTimeout(() => { if (!bd.classList.contains('open')) bd.hidden = true; }, 220);
}

function handleTodoQuickAct(act, ev) {
  if (!ev) return;
  const todoId = ev.raw?.id || '';
  if (act === 'toggle') {
    dispatchSchedAction('schedToggleTodo', { id: todoId, done: !ev.done });
  } else if (act === 'edit') {
    openTodoModal({ mode: 'edit', todo: ev });
  } else if (act === 'del') {
    openSchedDelModal({
      title: '删除这条待办？',
      desc: `确认删除「${ev.title}」（${fmtClock(ev.startMs)}）？删除后桥接将不再到点提醒。`,
      onConfirm: () => dispatchSchedAction('schedDeleteTodo', { id: todoId, atMs: ev.startMs, text: ev.title }),
    });
  }
}

function confirmDeleteHistoryEvent(sel) {
  if (!sel) return;
  if (sel.cat === 'sleep') {
    const items = sel.subKind === 'stay_up'
      ? [{ kind: 'stay_up', fromMs: Number(sel.raw?.fromMs || 0), toMs: Number(sel.raw?.toMs || sel.startMs), text: sel.title }]
      : [{ kind: 'sleep', startedAt: Number(sel.raw?.startedAt || sel.startMs), endedAt: Number(sel.raw?.endedAt || sel.endMs), text: sel.title }];
    openSchedDelModal({
      title: '从日程移除睡眠记录？',
      desc: `将从历史日志中移除「${sel.title}」（${fmtClock(sel.startMs)}–${fmtClock(sel.endMs)}），不影响对话与记忆。`,
      onConfirm: () => dispatchSchedAction('schedDeleteHistory', { source: 'sleep', items }),
    });
    return;
  }
  const items = Array.isArray(sel.steps) && sel.steps.length
    ? sel.steps.filter((s) => s.deletable && !s.live).map((s) => ({
      kind: s.kind,
      startedAt: s.rawStartedAt,
      endedAt: s.rawEndedAt,
      text: s.text,
    }))
    : [{
      kind: sel.subKind,
      startedAt: Number(sel.raw?.startedAt || sel.startMs),
      endedAt: Number(sel.raw?.endedAt || sel.endMs),
      text: sel.title,
    }];
  if (!items.length) return;
  openSchedDelModal({
    title: items.length > 1 ? `移除 ${items.length} 段历史记录？` : '从日程移除这条记录？',
    desc: `将从历史日志中移除「${sel.title}」，不影响对话与记忆；进行中的状态会自动保留。`,
    onConfirm: () => dispatchSchedAction('schedDeleteHistory', { source: 'activity', items }),
  });
}

function applyDemoSchedAction(action, payload) {
  if (!scheduleData) scheduleData = buildDemoSchedule();
  const todos = Array.isArray(scheduleData.todos) ? scheduleData.todos : (scheduleData.todos = []);
  const acts = Array.isArray(scheduleData.activities) ? scheduleData.activities : (scheduleData.activities = []);
  const sleeps = Array.isArray(scheduleData.sleeps) ? scheduleData.sleeps : (scheduleData.sleeps = []);

  if (action === 'schedAddTodo') {
    const id = 'T' + Date.now().toString(36).slice(-5);
    todos.push({
      id,
      text: String(payload.text || '').slice(0, 200),
      atMs: Number(payload.atMs) || Date.now(),
      done: false,
      fired: false,
      createdAt: Date.now(),
      wakeMe: !!payload.wakeMe,
    });
    schedCursor = startOfLocalDay(new Date(Number(payload.atMs) || Date.now()));
    schedMiniMonth = new Date(schedCursor.getFullYear(), schedCursor.getMonth(), 1);
    schedSelectedUid = 'td-' + id;
    schedSelectedGroupUids = [];
    renderSchedule();
    toast(payload.wakeMe ? '已新建起床闹钟（演示）' : '已新建待办（演示）');
  } else if (action === 'schedUpdateTodo') {
    const it = todos.find((t) => t && t.id === payload.id);
    if (!it) { toast('未找到该待办'); return; }
    it.text = String(payload.text || '').slice(0, 200);
    it.atMs = Number(payload.atMs) || it.atMs;
    it.wakeMe = !!payload.wakeMe;
    if (it.atMs > Date.now()) it.fired = false;
    schedCursor = startOfLocalDay(new Date(it.atMs));
    schedMiniMonth = new Date(schedCursor.getFullYear(), schedCursor.getMonth(), 1);
    schedSelectedUid = 'td-' + it.id;
    schedSelectedGroupUids = [];
    renderSchedule();
    toast('已更新待办（演示）');
  } else if (action === 'schedToggleTodo') {
    const it = todos.find((t) => t && t.id === payload.id);
    if (!it) { toast('未找到该待办'); return; }
    it.done = !!payload.done;
    if (it.done) it.doneAt = Date.now();
    else { delete it.doneAt; it.fired = it.atMs <= Date.now(); }
    schedSelectedUid = 'td-' + it.id;
    schedSelectedGroupUids = [];
    renderSchedule();
    toast(it.done ? '已标为完成（演示）' : '已恢复为未完成（演示）');
  } else if (action === 'schedDeleteTodo') {
    const idx = todos.findIndex((t) => t && (payload.id ? t.id === payload.id : (Number(t.atMs) === Number(payload.atMs) && t.text === payload.text)));
    if (idx < 0) { toast('未找到该待办'); return; }
    todos.splice(idx, 1);
    schedSelectedUid = '';
    schedSelectedGroupUids = [];
    renderSchedule();
    toast('已删除待办（演示）');
  } else if (action === 'schedDeleteHistory') {
    const items = Array.isArray(payload.items) ? payload.items : [];
    let removed = 0;
    if (payload.source === 'activity') {
      for (const tgt of items) {
        const idx = acts.findIndex((a) => a && Number(a.startedAt) === Number(tgt.startedAt) && Number(a.endedAt) === Number(tgt.endedAt) && (!tgt.kind || a.kind === tgt.kind));
        if (idx >= 0) { acts.splice(idx, 1); removed++; }
      }
    } else if (payload.source === 'sleep') {
      for (const tgt of items) {
        const idx = sleeps.findIndex((s) => {
          if (!s) return false;
          if (tgt.kind === 'stay_up') {
            return s.kind === 'stay_up' && Number(s.toMs || s.startedAt) === Number(tgt.toMs) && (!tgt.fromMs || Number(s.fromMs) === Number(tgt.fromMs));
          }
          return s.kind === 'sleep' && Number(s.startedAt) === Number(tgt.startedAt) && Number(s.endedAt) === Number(tgt.endedAt);
        });
        if (idx >= 0) { sleeps.splice(idx, 1); removed++; }
      }
    }
    schedSelectedUid = '';
    schedSelectedGroupUids = [];
    renderSchedule();
    toast(removed > 1 ? `已移除 ${removed} 条记录（演示）` : (removed === 1 ? '已移除该记录（演示）' : '未找到对应记录'));
  }
}

function dispatchSchedAction(action, payload) {
  if (DEMO || !HAS_HOST) {
    applyDemoSchedAction(action, payload);
    return;
  }
  post({ action, ...payload });
}

$('todo-wakeme-row')?.addEventListener('click', () => {
  todoModalWakeMe = !todoModalWakeMe;
  syncTodoWakeSwitch();
});
$('todo-wakeme-row')?.addEventListener('keydown', (e) => {
  if (e.key === ' ' || e.key === 'Enter') {
    e.preventDefault();
    todoModalWakeMe = !todoModalWakeMe;
    syncTodoWakeSwitch();
  }
});
$('sched-detail-close')?.addEventListener('click', () => {
  schedSelectedUid = '';
  schedSelectedGroupUids = [];
  document.querySelectorAll('#sched-grid .sched-ev.is-sel, #sched-agenda .sched-ag-row.is-sel').forEach((x) => x.classList.remove('is-sel'));
  renderSchedSidebars();
});
$('sched-add-todo')?.addEventListener('click', () => openTodoModal({ mode: 'add' }));
$('sched-up-add')?.addEventListener('click', () => openTodoModal({ mode: 'add' }));
$('todo-modal-cancel')?.addEventListener('click', closeTodoModal);
$('todo-modal-save')?.addEventListener('click', submitTodoModal);
$('todo-modal-del')?.addEventListener('click', () => {
  const td = todoModalState?.todo;
  closeTodoModal();
  if (td) handleTodoQuickAct('del', td);
});
$('todo-modal-backdrop')?.addEventListener('click', (e) => {
  if (e.target === $('todo-modal-backdrop')) closeTodoModal();
});
$('todo-inp-text')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); submitTodoModal(); }
});
$('todo-quick-chips')?.addEventListener('click', (e) => {
  const btn = e.target.closest?.('.sched-qchip[data-preset]');
  if (!btn) return;
  const preset = btn.dataset.preset;
  const now = new Date();
  const ceil5 = (ms) => Math.ceil(ms / (5 * 60e3)) * (5 * 60e3);
  let targetMs = Date.now();
  if (preset === '30m') {
    targetMs = ceil5(Date.now() + 30 * 60e3);
  } else if (preset === '1h') {
    targetMs = ceil5(Date.now() + 60 * 60e3);
  } else if (preset === 'tonight') {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 21, 0, 0, 0);
    if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
    targetMs = d.getTime();
  } else if (preset === 'tomorrow') {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 8, 30, 0, 0);
    targetMs = d.getTime();
  }
  $('todo-inp-date').value = toLocalDateInput(targetMs);
  $('todo-inp-time').value = toLocalTimeInput(targetMs);
  syncTodoDateTimeDisplay();
  closeTodoPickers();
});
$('todo-date-btn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  const pop = $('todo-date-pop');
  if (!pop) return;
  const wasOpen = !pop.hidden;
  closeTodoPickers();
  if (wasOpen) return;
  const dp = ($('todo-inp-date')?.value || '').split('-').map(Number);
  todoPickMonth = (dp.length === 3 && !dp.some(Number.isNaN))
    ? new Date(dp[0], dp[1] - 1, 1)
    : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  renderTodoDatePop();
  pop.hidden = false;
  $('todo-date-btn')?.classList.add('is-open');
});
$('todo-time-btn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  const pop = $('todo-time-pop');
  if (!pop) return;
  const wasOpen = !pop.hidden;
  closeTodoPickers();
  if (wasOpen) return;
  pop.hidden = false;
  $('todo-time-btn')?.classList.add('is-open');
  renderTodoTimePop();
});
$('todo-date-prev')?.addEventListener('click', (e) => {
  e.stopPropagation();
  const cur = todoPickMonth || new Date();
  todoPickMonth = new Date(cur.getFullYear(), cur.getMonth() - 1, 1);
  renderTodoDatePop();
  replayClass($('todo-date-grid'), ['sched-swap-left', 'sched-swap-right'], 'sched-swap-left');
});
$('todo-date-next')?.addEventListener('click', (e) => {
  e.stopPropagation();
  const cur = todoPickMonth || new Date();
  todoPickMonth = new Date(cur.getFullYear(), cur.getMonth() + 1, 1);
  renderTodoDatePop();
  replayClass($('todo-date-grid'), ['sched-swap-left', 'sched-swap-right'], 'sched-swap-right');
});
$('todo-date-today')?.addEventListener('click', (e) => {
  e.stopPropagation();
  if ($('todo-inp-date')) $('todo-inp-date').value = toLocalDateInput(Date.now());
  syncTodoDateTimeDisplay();
  closeTodoPickers();
});
$('todo-date-tomorrow')?.addEventListener('click', (e) => {
  e.stopPropagation();
  if ($('todo-inp-date')) $('todo-inp-date').value = toLocalDateInput(addDays(new Date(), 1).getTime());
  syncTodoDateTimeDisplay();
  closeTodoPickers();
});
$('todo-date-pop')?.addEventListener('click', (e) => e.stopPropagation());
$('todo-time-pop')?.addEventListener('click', (e) => e.stopPropagation());
document.querySelector('.jx-modal.sched-modal')?.addEventListener('click', () => closeTodoPickers());
document.addEventListener('click', () => {
  if (!$('todo-date-pop')?.hidden || !$('todo-time-pop')?.hidden) closeTodoPickers();
});
$('sched-del-cancel')?.addEventListener('click', closeSchedDelModal);
$('sched-del-confirm')?.addEventListener('click', () => {
  const fn = schedDelConfirmFn;
  closeSchedDelModal();
  fn?.();
});
$('sched-del-backdrop')?.addEventListener('click', (e) => {
  if (e.target === $('sched-del-backdrop')) closeSchedDelModal();
});

function replayClass(el, clsList, addCls) {
  if (!el) return;
  for (const c of clsList) el.classList.remove(c);
  void el.offsetWidth;
  if (addCls) el.classList.add(addCls);
}
function animateSchedEvents() {
  replayClass($('sched-grid'), ['anim-evs'], 'anim-evs');
}
function animateSchedAgenda() {
  replayClass($('sched-agenda'), ['anim-ag'], 'anim-ag');
}
function animateSchedSwap(dir = 'in') {
  const el = schedView === 'agenda' ? $('sched-agenda') : $('sched-cal-wrap');
  const cls = (dir === 'left' || dir === 'right') ? ('sched-swap-' + dir) : 'sched-view-in';
  replayClass(el, ['sched-swap-in', 'sched-view-in', 'sched-swap-left', 'sched-swap-right'], cls);
  if (schedView === 'agenda') animateSchedAgenda();
  else animateSchedEvents();
}

$('sched-today')?.addEventListener('click', () => {
  schedCursor = startOfLocalDay(new Date());
  schedMiniMonth = new Date(schedCursor.getFullYear(), schedCursor.getMonth(), 1);
  schedSelectedUid = '';
  schedSelectedGroupUids = [];
  clearSchedFollowPause();
  renderSchedule();
  animateSchedSwap('view');
  scrollSchedToNow(schedAutoFollow);
});
$('sched-prev')?.addEventListener('click', () => {
  schedCursor = addDays(schedCursor, schedView === 'day' ? -1 : -7);
  schedMiniMonth = new Date(schedCursor.getFullYear(), schedCursor.getMonth(), 1);
  renderSchedule();
  animateSchedSwap('left');
});
$('sched-next')?.addEventListener('click', () => {
  schedCursor = addDays(schedCursor, schedView === 'day' ? 1 : 7);
  schedMiniMonth = new Date(schedCursor.getFullYear(), schedCursor.getMonth(), 1);
  renderSchedule();
  animateSchedSwap('right');
});
$('sched-mini-grid')?.addEventListener('click', (e) => {
  const btn = e.target.closest?.('.sched-mini-cell');
  if (!btn || !btn.dataset.day) return;
  const [yy, mm, dd] = btn.dataset.day.split('-').map(Number);
  const nextDate = new Date(yy, mm - 1, dd);
  const prevMs = schedCursor.getTime();
  const sameWeek = schedView === 'week'
    && dayKeyOf(startOfWeekMon(nextDate)) === dayKeyOf(startOfWeekMon(schedCursor))
    && schedMiniMonth.getMonth() === (mm - 1) && schedMiniMonth.getFullYear() === yy;
  schedCursor = nextDate;
  schedMiniMonth = new Date(yy, mm - 1, 1);
  schedSelectedUid = '';
  schedSelectedGroupUids = [];
  if (sameWeek) {
    const sk = dayKeyOf(schedCursor);
    $('sched-col-head')?.querySelectorAll('.sched-day-hd').forEach((h) => h.classList.toggle('is-sel', h.dataset.day === sk));
    $('sched-grid')?.querySelectorAll('.sched-ev.is-sel').forEach((evEl) => evEl.classList.remove('is-sel'));
    renderSchedSidebars({ fromMiniClick: true });
  } else {
    renderSchedule({ fromMiniClick: true });
    animateSchedSwap(nextDate.getTime() >= prevMs ? 'right' : 'left');
  }
});
$('sched-mini-toggle')?.addEventListener('click', () => {
  schedMiniExpanded = !schedMiniExpanded;
  localStorage.setItem('jx-sched-mini-open', schedMiniExpanded ? '1' : '0');
  syncSchedMiniCollapse();
});
$('sched-mini-body')?.addEventListener('transitionend', (e) => {
  if (e.propertyName === 'grid-template-rows' && schedMiniExpanded) syncSchedMiniPills(true);
});
$('sched-mini-prev')?.addEventListener('click', () => {
  schedMiniMonth = new Date(schedMiniMonth.getFullYear(), schedMiniMonth.getMonth() - 1, 1);
  renderSchedSidebars();
});
$('sched-mini-next')?.addEventListener('click', () => {
  schedMiniMonth = new Date(schedMiniMonth.getFullYear(), schedMiniMonth.getMonth() + 1, 1);
  renderSchedSidebars();
});
function syncSchedZoomBtn() {
  const btn = $('sched-zoom');
  if (!btn) return;
  const lvl = SCHED_ZOOM_LEVELS.find((z) => z.px === schedHourPx) || SCHED_ZOOM_LEVELS[1];
  const ico = btn.querySelector('.ms');
  if (ico) ico.textContent = lvl.icon;
  btn.title = `时间轴密度：${lvl.label}（点击切换）`;
}
syncSchedZoomBtn();
$('sched-follow')?.addEventListener('click', () => {
  schedAutoFollow = !schedAutoFollow;
  localStorage.setItem('jx-sched-follow', schedAutoFollow ? '1' : '0');
  clearSchedFollowPause();
  if (schedAutoFollow) {
    let rerendered = false;
    if (schedView === 'agenda') {
      schedView = 'week';
      $('sched-view-seg')?.querySelectorAll('.seg').forEach((x) => x.classList.toggle('active', x.dataset.view === 'week'));
      syncSegThumb('sched-view-seg');
      rerendered = true;
    }
    if (rerendered || !$('sched-now-line')) {
      if (!$('sched-now-line')) {
        schedCursor = startOfLocalDay(new Date());
        schedMiniMonth = new Date(schedCursor.getFullYear(), schedCursor.getMonth(), 1);
      }
      renderSchedule();
    }
    requestAnimationFrame(() => updateSchedNowLine({ smoothScroll: true }));
    toast('已开启自动跟随当前时间');
  } else {
    syncSchedFollowUI();
    toast('已关闭自动跟随');
  }
});
$('sched-follow-back')?.addEventListener('click', () => {
  clearSchedFollowPause();
  updateSchedNowLine({ smoothScroll: true });
});
$('sched-grid-scroll')?.addEventListener('scroll', () => {
  if (!schedAutoFollow || schedView === 'agenda' || !$('sched-now-line')) return;
  if (performance.now() < schedProgScrollUntil) return;
  const box = $('sched-grid-scroll');
  if (!box) return;
  const diff = Math.abs(box.scrollTop - getSchedFollowTarget(box));
  if (diff > 20) pauseSchedFollowTemporarily();
  else if (schedFollowPausedUntil > 0 && diff <= 12) clearSchedFollowPause();
}, { passive: true });
$('sched-zoom')?.addEventListener('click', () => {
  const curIdx = SCHED_ZOOM_LEVELS.findIndex((z) => z.px === schedHourPx);
  const next = SCHED_ZOOM_LEVELS[(curIdx + 1) % SCHED_ZOOM_LEVELS.length];
  schedHourPx = next.px;
  localStorage.setItem('jx-sched-zoom', String(schedHourPx));
  syncSchedZoomBtn();
  renderSchedule();
  animateSchedSwap('view');
  if (schedAutoFollow && !schedFollowPausedUntil) {
    requestAnimationFrame(() => updateSchedNowLine({ instant: true }));
  }
  toast(`时间轴密度：${next.label}`);
});
$('sched-refresh')?.addEventListener('click', () => {
  const b = $('sched-refresh');
  if (b) { b.classList.remove('spinning'); void b.offsetWidth; b.classList.add('spinning'); setTimeout(() => b.classList.remove('spinning'), 560); }
  if (HAS_HOST && !DEMO) post({ action: 'getSchedule' });
  else { scheduleData = buildDemoSchedule(); renderSchedule(); animateSchedEvents(); toast('演示日程已刷新'); }
});
$('sched-filters')?.addEventListener('click', (e) => {
  const btn = e.target.closest?.('.sched-fchip[data-cat]');
  if (!btn) return;
  const next = btn.dataset.cat || 'all';
  if (next === schedFilter) return;
  schedFilter = next;
  $('sched-filters').querySelectorAll('.sched-fchip').forEach((x) => x.classList.toggle('active', x === btn));
  syncSegThumb('sched-filters');
  renderSchedule();
  if (schedView === 'agenda') animateSchedAgenda();
  else animateSchedEvents();
});
$('sched-view-seg')?.addEventListener('click', (e) => {
  const btn = e.target.closest?.('.seg[data-view]');
  if (!btn) return;
  const next = btn.dataset.view || 'week';
  if (next === schedView) return;
  schedView = next;
  $('sched-view-seg').querySelectorAll('.seg').forEach((x) => x.classList.toggle('active', x === btn));
  syncSegThumb('sched-view-seg');
  renderSchedule();
  animateSchedSwap('view');
  if (schedView !== 'agenda') requestAnimationFrame(() => scrollSchedToNow());
});

setInterval(() => {
  if (activePage !== 'schedule' || hostHidden || document.hidden) return;
  updateSchedNowLine();
}, 5000);

initExpressiveShapes();
applyMaterialPalette();
syncRailIndicator();
if (DEMO || !HAS_HOST) {
  renderConfig(DEMO_CONFIG, DEMO_REPORT, DEMO_STATUS.features);
  render(DEMO_STATUS);
  renderLogs(DEMO_LOG_TEXT);
}
const initPage = params.get('page');
if (initPage && PAGE_TITLES[initPage]) switchPage(initPage);
if (typeof ResizeObserver !== 'undefined') {
  const segRO = new ResizeObserver((entries) => {
    for (const ent of entries) {
      if (ent.target.id) syncSegThumb(ent.target.id, true);
    }
  });
  ['theme-seg', 'log-filters', 'sched-filters', 'sched-view-seg', 'mod-comfyui', 'mod-sleep', 'mod-tts', 'mod-backup'].forEach((id) => {
    const el = $(id);
    if (el) segRO.observe(el);
  });
  const stageRO = new ResizeObserver(() => {
    ambientEngine.resize();
    if (activePage === 'schedule') syncSchedMiniPills(true);
  });
  const wsEl = document.querySelector('.workspace');
  const hcEl = $('hero-card');
  const miniEl = $('sched-mini-grid');
  if (wsEl) stageRO.observe(wsEl);
  if (hcEl) stageRO.observe(hcEl);
  if (miniEl) stageRO.observe(miniEl);
}
window.addEventListener('resize', () => {
  syncRailIndicator();
  if (activePage === 'log') syncSegThumb('log-filters', true);
  if (activePage === 'schedule') {
    syncSegThumb('sched-filters', true);
    syncSegThumb('sched-view-seg', true);
    syncSchedMiniPills(true);
    if (schedAutoFollow && !schedFollowPausedUntil) updateSchedNowLine({ instant: true });
  }
  if (activePage === 'theme') syncSegThumb('theme-seg', true);
  if (activePage === 'settings') ['mod-comfyui', 'mod-sleep', 'mod-tts', 'mod-backup'].forEach((id) => syncSegThumb(id, true));
  ambientEngine.resize();
});
function syncAnimVisibility() {
  document.body.classList.toggle('anim-paused', !!document.hidden || hostHidden);
  ambientEngine.syncRunning();
}
document.addEventListener('visibilitychange', syncAnimVisibility);
syncAnimVisibility();
syncDshOpenMode();
syncSchedMiniCollapse();
syncSchedFollowUI();

function scheduleWhaleBlink() {
  const delay = 5200 + Math.random() * 2400;
  setTimeout(() => {
    const hc = $('hero-card');
    if (hc && heroRunning && ambientMotion && !document.hidden && !hostHidden && !hc.classList.contains('is-asleep')) {
      hc.classList.add('is-blinking');
      setTimeout(() => hc.classList.remove('is-blinking'), 150);
    }
    scheduleWhaleBlink();
  }, delay);
}
scheduleWhaleBlink();

post({ action: 'refresh' });
requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove('no-trans')));
