import * as THREE from 'three';
import type { SurfaceMaterial } from '../game/types';

function makeSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

function createCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  isColorMap: boolean,
  repeatX = 1,
  repeatY = 1,
  maxAnisotropy = 4,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = maxAnisotropy;
  if (isColorMap) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

export interface PBRMaterialLibrary {
  surfaces: Record<SurfaceMaterial, THREE.MeshStandardMaterial>;
  hazardTrim: THREE.MeshStandardMaterial;
  podFrame: THREE.MeshStandardMaterial;
  podFluid: THREE.MeshStandardMaterial;
  pipeMetal: THREE.MeshStandardMaterial;
  rustMachinery: THREE.MeshStandardMaterial;
  darkChassis: THREE.MeshStandardMaterial;
  wetDecal: THREE.MeshStandardMaterial;
  getRepeatedSurface: (mat: SurfaceMaterial, repeatX: number, repeatY: number) => THREE.MeshStandardMaterial;
  createSignageMaterial: (text: string, accentHex: string) => THREE.MeshStandardMaterial;
  dispose: () => void;
}

export function createPBRMaterialLibrary(maxAnisotropy = 4): PBRMaterialLibrary {
  const textures: THREE.Texture[] = [];
  const materials: THREE.Material[] = [];

  const registerTex = (t: THREE.Texture): THREE.Texture => {
    textures.push(t);
    return t;
  };
  const registerMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const makeConcreteMaps = (rx = 2, ry = 2) => {
    const size = 256;
    const rng = makeSeededRng(104729);
    const [colC, colCtx] = createCanvas(size);
    const [bumpC, bumpCtx] = createCanvas(size);

    colCtx.fillStyle = '#333b44';
    colCtx.fillRect(0, 0, size, size);
    bumpCtx.fillStyle = '#808080';
    bumpCtx.fillRect(0, 0, size, size);

    for (let i = 0; i < 1600; i++) {
      const x = rng() * size;
      const y = rng() * size;
      const r = 1 + rng() * 3.5;
      const v = Math.floor(42 + rng() * 32);
      colCtx.fillStyle = `rgba(${v},${v + 4},${v + 8},0.22)`;
      colCtx.fillRect(x, y, r, r);
      const bv = Math.floor(108 + rng() * 44);
      bumpCtx.fillStyle = `rgba(${bv},${bv},${bv},0.3)`;
      bumpCtx.fillRect(x, y, r, r);
    }

    // Brutalist slab seams + bolt dimples
    colCtx.strokeStyle = 'rgba(12,16,20,0.75)';
    colCtx.lineWidth = 3;
    colCtx.strokeRect(2, 2, size - 4, size / 2 - 4);
    colCtx.strokeRect(2, size / 2 + 2, size - 4, size / 2 - 4);

    bumpCtx.strokeStyle = 'rgba(30,30,30,0.9)';
    bumpCtx.lineWidth = 3;
    bumpCtx.strokeRect(2, 2, size - 4, size / 2 - 4);
    bumpCtx.strokeRect(2, size / 2 + 2, size - 4, size / 2 - 4);

    // Subtle grime streak near bottom edge
    const grime = colCtx.createLinearGradient(0, size * 0.68, 0, size);
    grime.addColorStop(0, 'rgba(12,16,18,0)');
    grime.addColorStop(1, 'rgba(10,14,16,0.45)');
    colCtx.fillStyle = grime;
    colCtx.fillRect(0, size * 0.68, size, size * 0.32);

    return {
      map: registerTex(finalizeTexture(colC, true, rx, ry, maxAnisotropy)),
      bumpMap: registerTex(finalizeTexture(bumpC, false, rx, ry, maxAnisotropy)),
    };
  };

  const makeMetalGrateMaps = (rx = 2, ry = 2, isGrate = false) => {
    const size = 256;
    const rng = makeSeededRng(isGrate ? 8812 : 4401);
    const [colC, colCtx] = createCanvas(size);
    const [roughC, roughCtx] = createCanvas(size);

    colCtx.fillStyle = isGrate ? '#232b33' : '#2f3842';
    colCtx.fillRect(0, 0, size, size);
    roughCtx.fillStyle = isGrate ? '#909090' : '#707070';
    roughCtx.fillRect(0, 0, size, size);

    // Brushed streaks
    for (let i = 0; i < 240; i++) {
      const y = rng() * size;
      const shade = Math.floor(38 + rng() * 32);
      colCtx.fillStyle = `rgba(${shade},${shade + 6},${shade + 12},0.18)`;
      colCtx.fillRect(0, y, size, 1.5);
    }

    if (isGrate) {
      colCtx.fillStyle = '#0c1116';
      roughCtx.fillStyle = '#e0e0e0';
      const step = 32;
      for (let y = 6; y < size; y += step) {
        for (let x = 6; x < size; x += step) {
          colCtx.fillRect(x, y, 20, 20);
          roughCtx.fillRect(x, y, 20, 20);
        }
      }
      // Diagonal diamond ribs highlight
      colCtx.strokeStyle = 'rgba(115,135,155,0.35)';
      colCtx.lineWidth = 2;
      for (let i = 0; i < size; i += step) {
        colCtx.strokeRect(i, 0, step, size);
        colCtx.strokeRect(0, i, size, step);
      }
    } else {
      // Riveted deck plate
      colCtx.strokeStyle = 'rgba(10,14,19,0.85)';
      colCtx.lineWidth = 4;
      colCtx.strokeRect(4, 4, size - 8, size - 8);
      colCtx.fillStyle = '#4e5d6c';
      for (const px of [16, size - 16]) {
        for (const py of [16, size - 16, size / 2]) {
          colCtx.beginPath();
          colCtx.arc(px, py, 3.2, 0, Math.PI * 2);
          colCtx.fill();
        }
      }
    }

    return {
      map: registerTex(finalizeTexture(colC, true, rx, ry, maxAnisotropy)),
      roughMap: registerTex(finalizeTexture(roughC, false, rx, ry, maxAnisotropy)),
    };
  };

  const makeAsphaltMaps = (rx = 3, ry = 3) => {
    const size = 256;
    const rng = makeSeededRng(77211);
    const [colC, colCtx] = createCanvas(size);
    const [roughC, roughCtx] = createCanvas(size);

    colCtx.fillStyle = '#181c22';
    colCtx.fillRect(0, 0, size, size);
    roughCtx.fillStyle = '#b4b4b4';
    roughCtx.fillRect(0, 0, size, size);

    for (let i = 0; i < 2400; i++) {
      const x = rng() * size;
      const y = rng() * size;
      const c = Math.floor(20 + rng() * 30);
      colCtx.fillStyle = `rgb(${c},${c + 2},${c + 5})`;
      colCtx.fillRect(x, y, 2, 2);
    }

    // Wet specular puddle patches (low roughness in puddle spots!)
    for (let p = 0; p < 5; p++) {
      const px = 40 + rng() * (size - 80);
      const py = 40 + rng() * (size - 80);
      const rad = 28 + rng() * 34;
      const grad = roughCtx.createRadialGradient(px, py, 4, px, py, rad);
      grad.addColorStop(0, '#141414'); // very smooth wet reflection
      grad.addColorStop(0.7, '#343434');
      grad.addColorStop(1, 'rgba(180,180,180,0)');
      roughCtx.fillStyle = grad;
      roughCtx.beginPath();
      roughCtx.arc(px, py, rad, 0, Math.PI * 2);
      roughCtx.fill();

      colCtx.fillStyle = 'rgba(8,14,22,0.45)';
      colCtx.beginPath();
      colCtx.arc(px, py, rad * 0.9, 0, Math.PI * 2);
      colCtx.fill();
    }

    // Hairline cracks
    colCtx.strokeStyle = 'rgba(7,9,12,0.85)';
    colCtx.lineWidth = 1.5;
    colCtx.beginPath();
    colCtx.moveTo(20, 40);
    colCtx.lineTo(95, 110);
    colCtx.lineTo(145, 95);
    colCtx.lineTo(220, 195);
    colCtx.stroke();

    return {
      map: registerTex(finalizeTexture(colC, true, rx, ry, maxAnisotropy)),
      roughMap: registerTex(finalizeTexture(roughC, false, rx, ry, maxAnisotropy)),
    };
  };

  const makeRustMaps = (rx = 2, ry = 2) => {
    const size = 256;
    const rng = makeSeededRng(919);
    const [colC, colCtx] = createCanvas(size);
    const [bumpC, bumpCtx] = createCanvas(size);

    colCtx.fillStyle = '#3b2b24';
    colCtx.fillRect(0, 0, size, size);
    bumpCtx.fillStyle = '#787878';
    bumpCtx.fillRect(0, 0, size, size);

    for (let i = 0; i < 650; i++) {
      const x = rng() * size;
      const y = rng() * size;
      const w = 6 + rng() * 24;
      const h = 3 + rng() * 14;
      colCtx.fillStyle = rng() > 0.45 ? 'rgba(98,48,26,0.34)' : 'rgba(32,38,44,0.35)';
      colCtx.fillRect(x, y, w, h);
      const bv = Math.floor(80 + rng() * 80);
      bumpCtx.fillStyle = `rgba(${bv},${bv},${bv},0.3)`;
      bumpCtx.fillRect(x, y, w, h);
    }

    return {
      map: registerTex(finalizeTexture(colC, true, rx, ry, maxAnisotropy)),
      bumpMap: registerTex(finalizeTexture(bumpC, false, rx, ry, maxAnisotropy)),
    };
  };

  const makeHazardTex = () => {
    const size = 128;
    const [colC, colCtx] = createCanvas(size);
    colCtx.fillStyle = '#1f2329';
    colCtx.fillRect(0, 0, size, size);
    colCtx.fillStyle = '#c87f18';
    for (let x = -size; x < size * 2; x += 32) {
      colCtx.beginPath();
      colCtx.moveTo(x, 0);
      colCtx.lineTo(x + 16, 0);
      colCtx.lineTo(x - 48, size);
      colCtx.lineTo(x - 64, size);
      colCtx.closePath();
      colCtx.fill();
    }
    return registerTex(finalizeTexture(colC, true, 4, 1, maxAnisotropy));
  };

  const concrete = makeConcreteMaps(2, 2);
  const metal = makeMetalGrateMaps(2, 2, false);
  const grate = makeMetalGrateMaps(3, 3, true);
  const asphalt = makeAsphaltMaps(3, 3);
  const rust = makeRustMaps(2, 2);
  const hazardMap = makeHazardTex();

  const buildSurfaceMat = (mat: SurfaceMaterial, rx = 2, ry = 2): THREE.MeshStandardMaterial => {
    if (mat === 'concrete') {
      const m = registerMat(
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: concrete.map,
          bumpMap: concrete.bumpMap,
          bumpScale: 0.04,
          roughness: 0.88,
          metalness: 0.08,
        }),
      );
      void rx;
      void ry;
      return m;
    }
    if (mat === 'metal' || mat === 'vent') {
      return registerMat(
        new THREE.MeshStandardMaterial({
          color: mat === 'vent' ? 0xc0cad4 : 0xffffff,
          map: metal.map,
          roughnessMap: metal.roughMap,
          bumpMap: metal.roughMap,
          bumpScale: 0.025,
          roughness: 0.52,
          metalness: 0.65,
        }),
      );
    }
    if (mat === 'grate') {
      return registerMat(
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: grate.map,
          roughnessMap: grate.roughMap,
          bumpMap: grate.roughMap,
          bumpScale: 0.04,
          roughness: 0.45,
          metalness: 0.72,
        }),
      );
    }
    if (mat === 'asphalt') {
      return registerMat(
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: asphalt.map,
          roughnessMap: asphalt.roughMap,
          bumpMap: asphalt.roughMap,
          bumpScale: 0.03,
          roughness: 0.65,
          metalness: 0.14,
        }),
      );
    }
    if (mat === 'rust') {
      return registerMat(
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: rust.map,
          bumpMap: rust.bumpMap,
          bumpScale: 0.05,
          roughness: 0.84,
          metalness: 0.35,
        }),
      );
    }
    if (mat === 'terrain') {
      const size = 256;
      const rng = makeSeededRng(5531);
      const [colC, colCtx] = createCanvas(size);
      colCtx.fillStyle = '#18241d';
      colCtx.fillRect(0, 0, size, size);
      for (let i = 0; i < 2200; i++) {
        const x = rng() * size;
        const y = rng() * size;
        const shade = Math.floor(20 + rng() * 32);
        colCtx.fillStyle = rng() > 0.3 ? `rgba(${shade},${shade + 16},${shade + 6},0.45)` : `rgba(${shade + 14},${shade + 8},${shade},0.35)`;
        colCtx.fillRect(x, y, 2 + rng() * 3, 2 + rng() * 4);
      }
      const terrainMap = registerTex(finalizeTexture(colC, true, rx, ry, maxAnisotropy));
      return registerMat(
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: terrainMap,
          roughness: 0.92,
          metalness: 0.04,
        }),
      );
    }
    return registerMat(
      new THREE.MeshStandardMaterial({
        color: 0x7ab8d9,
        roughness: 0.14,
        metalness: 0.12,
        transparent: true,
        opacity: 0.36,
      }),
    );
  };

  const surfaces: Record<SurfaceMaterial, THREE.MeshStandardMaterial> = {
    concrete: buildSurfaceMat('concrete'),
    metal: buildSurfaceMat('metal'),
    asphalt: buildSurfaceMat('asphalt'),
    grate: buildSurfaceMat('grate'),
    rust: buildSurfaceMat('rust'),
    vent: buildSurfaceMat('vent'),
    glass: buildSurfaceMat('glass'),
    terrain: buildSurfaceMat('terrain', 6, 6),
  };

  const repeatedCache = new Map<string, THREE.MeshStandardMaterial>();
  const getRepeatedSurface = (
    mat: SurfaceMaterial,
    repeatX: number,
    repeatY: number,
  ): THREE.MeshStandardMaterial => {
    const rx = Math.max(1, Math.round(repeatX));
    const ry = Math.max(1, Math.round(repeatY));
    const key = `${mat}:${rx}:${ry}`;
    const existing = repeatedCache.get(key);
    if (existing) return existing;
    if (mat === 'glass' || (rx === 2 && ry === 2)) return surfaces[mat];

    const base = surfaces[mat];
    const cloned = registerMat(base.clone());
    if (cloned.map) {
      const mTex = registerTex(cloned.map.clone());
      mTex.repeat.set(rx, ry);
      mTex.needsUpdate = true;
      cloned.map = mTex;
    }
    if (cloned.bumpMap) {
      const bTex = registerTex(cloned.bumpMap.clone());
      bTex.repeat.set(rx, ry);
      bTex.needsUpdate = true;
      cloned.bumpMap = bTex;
    }
    if (cloned.roughnessMap) {
      const rTex = registerTex(cloned.roughnessMap.clone());
      rTex.repeat.set(rx, ry);
      rTex.needsUpdate = true;
      cloned.roughnessMap = rTex;
    }
    repeatedCache.set(key, cloned);
    return cloned;
  };

  const createSignageMaterial = (text: string, accentHex: string): THREE.MeshStandardMaterial => {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 160;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#0e1318';
    ctx.fillRect(0, 0, 512, 160);
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, 496, 144);
    ctx.fillStyle = '#d7e2ec';
    ctx.font = 'bold 34px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text.slice(0, 26), 256, 82);

    const map = registerTex(finalizeTexture(canvas, true, 1, 1, maxAnisotropy));
    return registerMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map,
        emissive: new THREE.Color(accentHex),
        emissiveIntensity: 0.25,
        roughness: 0.45,
        metalness: 0.2,
      }),
    );
  };

  const hazardTrim = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: hazardMap,
      roughness: 0.55,
      metalness: 0.25,
    }),
  );

  const podFrame = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0x26313c,
      roughness: 0.36,
      metalness: 0.78,
    }),
  );

  const podFluid = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0x2b8db8,
      emissive: new THREE.Color('#0c4c6e'),
      emissiveIntensity: 0.85,
      roughness: 0.12,
      metalness: 0.1,
      transparent: true,
      opacity: 0.56,
    }),
  );

  const pipeMetal = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0x454f59,
      roughness: 0.42,
      metalness: 0.74,
    }),
  );

  const rustMachinery = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: rust.map,
      bumpMap: rust.bumpMap,
      bumpScale: 0.04,
      roughness: 0.78,
      metalness: 0.42,
    }),
  );

  const darkChassis = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0x1a1f26,
      roughness: 0.48,
      metalness: 0.68,
    }),
  );

  const wetDecal = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0x0b151e,
      roughness: 0.08,
      metalness: 0.25,
      transparent: true,
      opacity: 0.72,
    }),
  );

  return {
    surfaces,
    hazardTrim,
    podFrame,
    podFluid,
    pipeMetal,
    rustMachinery,
    darkChassis,
    wetDecal,
    getRepeatedSurface,
    createSignageMaterial,
    dispose: () => {
      textures.forEach((t) => t.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}

/**
 * Generates an updatable CRT monitor face texture for "The Terminal" enemy head.
 */
export function createOscilloscopeScreenTexture(): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  redraw: (time: number, awareness: number, stateColor: string) => void;
} {
  const canvas = document.createElement('canvas');
  canvas.width = 192;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;

  const redraw = (time: number, awareness: number, stateColor: string) => {
    ctx.fillStyle = '#05080a';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle scanlines
    ctx.fillStyle = 'rgba(255,255,255,0.035)';
    for (let y = 0; y < canvas.height; y += 4) {
      ctx.fillRect(0, y, canvas.width, 1);
    }

    // Phosphor oscilloscope waveform
    ctx.strokeStyle = stateColor;
    ctx.lineWidth = 3;
    ctx.beginPath();
    const amp = 10 + awareness * 36;
    const freq = 0.09 + awareness * 0.24;
    for (let x = 8; x < canvas.width - 8; x += 4) {
      const n = Math.sin(x * freq + time * (4 + awareness * 12)) * Math.cos(x * 0.03 - time * 2);
      const y = canvas.height * 0.52 + n * amp;
      if (x === 8) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Inner optical pupil reticle when suspicious or chasing
    if (awareness > 0.22) {
      ctx.strokeStyle = stateColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(canvas.width * 0.5, canvas.height * 0.52, 16 + awareness * 10, 0, Math.PI * 2);
      ctx.stroke();
    }

    texture.needsUpdate = true;
  };

  redraw(0, 0, '#f59e0b');
  return { canvas, ctx, texture, redraw };
}
