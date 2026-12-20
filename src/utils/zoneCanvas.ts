import type {
  ColumnCheckCropData,
  CropRect,
  NormPoint,
  QuadCorners,
  ScanZone,
  VerifyTarget,
  ZoneMetaInput,
} from '../types';
import { DEFAULT_RULES, type AppRules } from './rules';

const MAX_FULL_DIMENSION = 1800;
const STITCH_HEADER_H = 36;
const STITCH_GAP = 22;
const TARGET_COL_HEIGHT = 1100;

export function rectToCorners(x: number, y: number, w: number, h: number): QuadCorners {
  return [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
}

/**
 * Ensures any 4 points are ordered clockwise as [TL, TR, BR, BL]
 * so dragging corners arbitrarily or drawing in reverse never twists the quad.
 */
export function normalizeQuadCorners(q: QuadCorners): QuadCorners {
  const byY = [...q].sort((a, b) => a.y - b.y);
  const topPair = byY.slice(0, 2).sort((a, b) => a.x - b.x);
  const botPair = byY.slice(2, 4).sort((a, b) => a.x - b.x);
  return [topPair[0], topPair[1], botPair[1], botPair[0]];
}

export function lerpPoint(a: NormPoint, b: NormPoint, t: number): NormPoint {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/** Sample a point inside a 4-corner quad [TL, TR, BR, BL] using bilinear coordinates (u, v) in [0..1]. */
export function bilerpQuad(q: QuadCorners, u: number, v: number): NormPoint {
  const top = lerpPoint(q[0], q[1], u);
  const bottom = lerpPoint(q[3], q[2], u);
  return lerpPoint(top, bottom, v);
}

/** Extract a sub-quad for u in [u0..u1] and v in [v0..v1]. */
export function getSubQuad(
  q: QuadCorners,
  u0: number,
  u1: number,
  v0: number,
  v1: number,
): QuadCorners {
  return [
    bilerpQuad(q, u0, v0),
    bilerpQuad(q, u1, v0),
    bilerpQuad(q, u1, v1),
    bilerpQuad(q, u0, v1),
  ];
}

export function getQuadCenter(q: QuadCorners): NormPoint {
  return {
    x: (q[0].x + q[1].x + q[2].x + q[3].x) / 4,
    y: (q[0].y + q[1].y + q[2].y + q[3].y) / 4,
  };
}

export function pointInQuad(pt: NormPoint, q: QuadCorners): boolean {
  let inside = false;
  for (let i = 0, j = 3; i < 4; j = i++) {
    const xi = q[i].x;
    const yi = q[i].y;
    const xj = q[j].x;
    const yj = q[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Projects a pointer point inside a tilted 4-corner quad onto its normalized horizontal axis u (0..1)
 * so one click inside a skewed full-sheet selection splits cleanly along the tilted column line.
 */
export function findSplitUInQuad(pt: NormPoint, q: QuadCorners): number | null {
  const topY = (q[0].y + q[1].y) / 2;
  const botY = (q[3].y + q[2].y) / 2;
  const spanY = botY - topY;
  const v = spanY > 1e-4 ? Math.max(0, Math.min(1, (pt.y - topY) / spanY)) : 0.5;

  const left = lerpPoint(q[0], q[3], v);
  const right = lerpPoint(q[1], q[2], v);
  const dx = right.x - left.x;
  const dy = right.y - left.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return null;

  const u = ((pt.x - left.x) * dx + (pt.y - left.y) * dy) / lenSq;
  if (u <= 0.05 || u >= 0.95) return null;
  return u;
}

export function formatHourLabel(hour24: number): string {
  const normalized = ((hour24 - 1 + 24) % 24) + 1; // 1..24
  return `${String(normalized).padStart(2, '0')}00`;
}

const MAX_MASTER_DIMENSION = 2200;

export function buildMasterCanvas(
  img: HTMLImageElement,
  rotation: number,
  enhanceContrast: boolean,
  fineTiltDeg = 0,
  maxDimension = MAX_MASTER_DIMENSION,
): HTMLCanvasElement {
  const swapDims = rotation === 90 || rotation === 270;
  const rawW = swapDims ? img.naturalHeight : img.naturalWidth;
  const rawH = swapDims ? img.naturalWidth : img.naturalHeight;
  const scale = Math.min(1, maxDimension / Math.max(rawW, rawH));
  const rotW = Math.max(1, Math.round(rawW * scale));
  const rotH = Math.max(1, Math.round(rawH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = rotW;
  canvas.height = rotH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable.');

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, rotW, rotH);
  if (enhanceContrast) {
    ctx.filter = 'grayscale(100%) contrast(1.45) brightness(1.06)';
  }
  ctx.translate(rotW / 2, rotH / 2);
  ctx.rotate(((rotation + fineTiltDeg) * Math.PI) / 180);
  ctx.drawImage(
    img,
    (-img.naturalWidth * scale) / 2,
    (-img.naturalHeight * scale) / 2,
    img.naturalWidth * scale,
    img.naturalHeight * scale,
  );
  return canvas;
}

/**
 * Straightens (rectifies) any tilted/skewed 4-corner quadrilateral from source canvas
 * into an upright destination canvas using fast bilinear pixel sampling.
 */
function warpQuadToCanvas(
  srcCanvas: HTMLCanvasElement,
  quad: QuadCorners,
  targetH: number,
  minW = 92,
  maxW = 680,
): HTMLCanvasElement {
  const srcW = srcCanvas.width;
  const srcH = srcCanvas.height;

  const dist = (a: NormPoint, b: NormPoint) =>
    Math.hypot((b.x - a.x) * srcW, (b.y - a.y) * srcH);

  const avgWidthPx = (dist(quad[0], quad[1]) + dist(quad[3], quad[2])) / 2;
  const avgHeightPx = Math.max(12, (dist(quad[0], quad[3]) + dist(quad[1], quad[2])) / 2);

  const aspect = avgWidthPx / avgHeightPx;
  const outH = Math.max(48, Math.round(targetH));
  const outW = Math.max(minW, Math.min(maxW, Math.round(outH * aspect)));

  const dstCanvas = document.createElement('canvas');
  dstCanvas.width = outW;
  dstCanvas.height = outH;

  const srcCtx = srcCanvas.getContext('2d');
  const dstCtx = dstCanvas.getContext('2d');
  if (!srcCtx || !dstCtx) return dstCanvas;

  // Compute source bounding box so we only read the pixels we need
  const xs = quad.map((p) => p.x * srcW);
  const ys = quad.map((p) => p.y * srcH);
  const bx0 = Math.max(0, Math.floor(Math.min(...xs)) - 2);
  const by0 = Math.max(0, Math.floor(Math.min(...ys)) - 2);
  const bx1 = Math.min(srcW, Math.ceil(Math.max(...xs)) + 2);
  const by1 = Math.min(srcH, Math.ceil(Math.max(...ys)) + 2);
  const bw = Math.max(1, bx1 - bx0);
  const bh = Math.max(1, by1 - by0);

  const srcData = srcCtx.getImageData(bx0, by0, bw, bh);
  const sPixels = srcData.data;
  const dstData = dstCtx.createImageData(outW, outH);
  const dPixels = dstData.data;

  // Pre-convert corners to local bounding-box pixel coords
  const p0x = quad[0].x * srcW - bx0;
  const p0y = quad[0].y * srcH - by0;
  const p1x = quad[1].x * srcW - bx0;
  const p1y = quad[1].y * srcH - by0;
  const p2x = quad[2].x * srcW - bx0;
  const p2y = quad[2].y * srcH - by0;
  const p3x = quad[3].x * srcW - bx0;
  const p3y = quad[3].y * srcH - by0;

  const invW = outW > 1 ? 1 / (outW - 1) : 0;
  const invH = outH > 1 ? 1 / (outH - 1) : 0;

  for (let y = 0; y < outH; y++) {
    const v = y * invH;
    const lx = p0x + (p3x - p0x) * v;
    const ly = p0y + (p3y - p0y) * v;
    const rx = p1x + (p2x - p1x) * v;
    const ry = p1y + (p2y - p1y) * v;
    const rowOffset = y * outW * 4;

    for (let x = 0; x < outW; x++) {
      const u = x * invW;
      const sx = lx + (rx - lx) * u;
      const sy = ly + (ry - ly) * u;

      const x0 = sx < 0 ? 0 : sx >= bw - 1 ? bw - 1 : sx | 0;
      const y0 = sy < 0 ? 0 : sy >= bh - 1 ? bh - 1 : sy | 0;
      const x1 = x0 < bw - 1 ? x0 + 1 : x0;
      const y1 = y0 < bh - 1 ? y0 + 1 : y0;
      const fx = Math.max(0, Math.min(1, sx - x0));
      const fy = Math.max(0, Math.min(1, sy - y0));

      const i00 = (y0 * bw + x0) * 4;
      const i10 = (y0 * bw + x1) * 4;
      const i01 = (y1 * bw + x0) * 4;
      const i11 = (y1 * bw + x1) * 4;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const di = rowOffset + x * 4;
      dPixels[di] = sPixels[i00] * w00 + sPixels[i10] * w10 + sPixels[i01] * w01 + sPixels[i11] * w11;
      dPixels[di + 1] =
        sPixels[i00 + 1] * w00 + sPixels[i10 + 1] * w10 + sPixels[i01 + 1] * w01 + sPixels[i11 + 1] * w11;
      dPixels[di + 2] =
        sPixels[i00 + 2] * w00 + sPixels[i10 + 2] * w10 + sPixels[i01 + 2] * w01 + sPixels[i11 + 2] * w11;
      dPixels[di + 3] = 255;
    }
  }

  dstCtx.putImageData(dstData, 0, 0);
  return dstCanvas;
}

/**
 * Straightens every tilted 4-corner zone (using only the left 1/3 phase column for 3-phase zones!)
 * and stitches them side-by-side into ONE lean upright composite image for a single fast API call.
 */
export function buildExtractionPayload(
  img: HTMLImageElement,
  rotation: number,
  enhanceContrast: boolean,
  zones: ScanZone[],
  fallbackCrop: CropRect,
  fineTiltDeg = 0,
  rules: Pick<
    AppRules,
    | 'maxImageDimension'
    | 'threePhaseSliceRatio'
    | 'targetColHeight'
    | 'minDataColWidth'
    | 'minTimeColWidth'
    | 'maxColWidth'
  > = DEFAULT_RULES,
): {
  base64: string;
  mimeType: 'image/jpeg';
  previewDataUrl: string;
  usedStitchedZones: boolean;
  zoneMeta: ZoneMetaInput[];
} {
  const master = buildMasterCanvas(img, rotation, enhanceContrast, fineTiltDeg, rules.maxImageDimension);

  if (zones.length === 0) {
    const sx = Math.round(fallbackCrop.x * master.width);
    const sy = Math.round(fallbackCrop.y * master.height);
    const sw = Math.max(10, Math.round(fallbackCrop.w * master.width));
    const sh = Math.max(10, Math.round(fallbackCrop.h * master.height));

    const outScale = Math.min(1, MAX_FULL_DIMENSION / Math.max(sw, sh));
    const outW = Math.max(10, Math.round(sw * outScale));
    const outH = Math.max(10, Math.round(sh * outScale));

    const outCanvas = document.createElement('canvas');
    outCanvas.width = outW;
    outCanvas.height = outH;
    const oCtx = outCanvas.getContext('2d');
    if (!oCtx) throw new Error('Canvas unavailable.');
    oCtx.fillStyle = '#FFFFFF';
    oCtx.fillRect(0, 0, outW, outH);
    oCtx.drawImage(master, sx, sy, sw, sh, 0, 0, outW, outH);

    const dataUrl = outCanvas.toDataURL('image/jpeg', 0.88);
    return {
      base64: dataUrl.replace(/^data:image\/jpeg;base64,/, ''),
      mimeType: 'image/jpeg',
      previewDataUrl: dataUrl,
      usedStitchedZones: false,
      zoneMeta: [],
    };
  }

  // Order zones cleanly: Time first (if marked), then Voltage / Load left-to-right by center X
  const orderedZones = [...zones].sort((a, b) => {
    if (a.type === 'time' && b.type !== 'time') return -1;
    if (b.type === 'time' && a.type !== 'time') return 1;
    return getQuadCenter(a.corners).x - getQuadCenter(b.corners).x;
  });

  const slices = orderedZones.map((zone) => {
    const cleanCorners = normalizeQuadCorners(zone.corners);
    const effectivePhaseMode = zone.phaseMode ?? (zone.isThreePhase ? 'three_fast' : 'single');
    const phaseCount: 1 | 2 | 3 =
      zone.type === 'time'
        ? 1
        : zone.phaseCount === 2
          ? 2
          : zone.phaseCount === 3
            ? 3
            : effectivePhaseMode === 'three_fast' || effectivePhaseMode === 'three_all'
              ? 3
              : 1;
    // Slice to the 1st column when multiple backup columns are selected (unless explicitly 'three_all')
    const defaultRatio = phaseCount === 2 ? 0.5 : Math.max(0.15, Math.min(1, rules.threePhaseSliceRatio || 1 / 3));
    const shouldSliceFirstCol =
      zone.type !== 'time' &&
      effectivePhaseMode !== 'three_all' &&
      (phaseCount >= 2 || effectivePhaseMode === 'three_fast');
    const targetQuad = shouldSliceFirstCol
      ? getSubQuad(cleanCorners, 0, defaultRatio, 0, 1)
      : cleanCorners;

    // Keep handwritten digits comfortably wide; give 'three_all' extra horizontal room for all cols
    const minWidth = zone.type === 'time' ? rules.minTimeColWidth : rules.minDataColWidth;
    const maxWidth =
      effectivePhaseMode === 'three_all' ? Math.max(rules.maxColWidth, 720) : rules.maxColWidth;
    const warped = warpQuadToCanvas(
      master,
      targetQuad,
      rules.targetColHeight || TARGET_COL_HEIGHT,
      minWidth,
      maxWidth,
    );
    return { zone, warped, phaseCount };
  });

  const maxH = Math.max(...slices.map((s) => s.warped.height));
  const totalW = slices.reduce((sum, s) => sum + s.warped.width, 0) + STITCH_GAP * (slices.length + 1);
  const totalH = maxH + STITCH_HEADER_H + STITCH_GAP;

  const stitchCanvas = document.createElement('canvas');
  stitchCanvas.width = totalW;
  stitchCanvas.height = totalH;
  const ctx = stitchCanvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable.');

  ctx.fillStyle = '#F1F5F9';
  ctx.fillRect(0, 0, totalW, totalH);

  let cursorX = STITCH_GAP;
  for (const s of slices) {
    const dw = s.warped.width;
    const dh = s.warped.height;

    ctx.fillStyle =
      s.zone.type === 'time'
        ? '#0F172A'
        : s.zone.type === 'load'
          ? '#0F766E'
          : '#1D4ED8';
    ctx.fillRect(cursorX, 8, dw, STITCH_HEADER_H - 12);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 13px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(s.zone.label.slice(0, 14), cursorX + dw / 2, 8 + (STITCH_HEADER_H - 12) / 2);

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(cursorX, STITCH_HEADER_H, dw, dh);
    ctx.drawImage(s.warped, cursorX, STITCH_HEADER_H);

    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1;
    ctx.strokeRect(cursorX, STITCH_HEADER_H, dw, dh);

    cursorX += dw + STITCH_GAP;
  }

  const finalScale = Math.min(1, MAX_FULL_DIMENSION / Math.max(totalW, totalH));
  let finalCanvas = stitchCanvas;
  if (finalScale < 1) {
    finalCanvas = document.createElement('canvas');
    finalCanvas.width = Math.round(totalW * finalScale);
    finalCanvas.height = Math.round(totalH * finalScale);
    const fCtx = finalCanvas.getContext('2d');
    if (fCtx) {
      fCtx.drawImage(stitchCanvas, 0, 0, finalCanvas.width, finalCanvas.height);
    }
  }

  const dataUrl = finalCanvas.toDataURL('image/jpeg', 0.9);
  return {
    base64: dataUrl.replace(/^data:image\/jpeg;base64,/, ''),
    mimeType: 'image/jpeg',
    previewDataUrl: dataUrl,
    usedStitchedZones: true,
    zoneMeta: orderedZones.map((z) => {
      const pm = z.phaseMode ?? (z.isThreePhase ? 'three_fast' : 'single');
      const phaseCount: 1 | 2 | 3 =
        z.type === 'time'
          ? 1
          : z.phaseCount === 2
            ? 2
            : z.phaseCount === 3
              ? 3
              : pm === 'three_fast' || pm === 'three_all'
                ? 3
                : 1;
      return {
        id: z.id,
        label: z.label,
        type: z.type,
        isThreePhase: phaseCount >= 2 && pm !== 'three_all' && z.type !== 'time',
        phaseMode: pm,
        phaseCount,
      };
    }),
  };
}

/**
 * Warps ONLY the doubtful row strips across all 3 tilted phase columns (R|Y|B)
 * into a clean straight horizontal verification strip for 1 fast backup check call.
 */
export function buildVerificationStrip(
  img: HTMLImageElement,
  rotation: number,
  enhanceContrast: boolean,
  zones: ScanZone[],
  targets: VerifyTarget[],
  totalRows: number,
  fineTiltDeg = 0,
  maxImageDimension = MAX_MASTER_DIMENSION,
): { base64: string; mimeType: 'image/jpeg'; previewDataUrl: string } {
  const master = buildMasterCanvas(img, rotation, enhanceContrast, fineTiltDeg, maxImageDimension);
  const zoneById = new Map(zones.map((z) => [z.id, z]));

  const STRIP_W = 520;
  const LABEL_W = 140;
  const BAND_H = 74;
  const PAD = 10;

  const validTargets = targets.filter((t) => zoneById.has(t.zoneId));
  if (validTargets.length === 0) {
    throw new Error('No matching 3-phase zones found for verification.');
  }

  const totalH = validTargets.length * (BAND_H + PAD) + PAD;
  const canvas = document.createElement('canvas');
  canvas.width = LABEL_W + STRIP_W + PAD * 2;
  canvas.height = totalH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable.');

  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  validTargets.forEach((target, idx) => {
    const zone = zoneById.get(target.zoneId)!;
    const rowCountSafe = Math.max(1, totalRows);
    const rowFrac = 1 / rowCountSafe;
    const padFrac = rowFrac * 0.28;
    const v0 = Math.max(0, target.rowIdx * rowFrac - padFrac);
    const v1 = Math.min(1, (target.rowIdx + 1) * rowFrac + padFrac);

    const cleanCorners = normalizeQuadCorners(zone.corners);
    const bandQuad = getSubQuad(cleanCorners, 0, 1, v0, v1);
    const warpedBand = warpQuadToCanvas(master, bandQuad, BAND_H, 160, STRIP_W);

    const destY = PAD + idx * (BAND_H + PAD);

    ctx.fillStyle = '#0F172A';
    ctx.fillRect(PAD, destY, LABEL_W - 6, BAND_H);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 14px ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`#${idx + 1} ${target.timeLabel}`, PAD + 10, destY + BAND_H * 0.36);
    ctx.fillStyle = '#CBD5E1';
    ctx.font = '12px ui-sans-serif, system-ui, sans-serif';
    ctx.fillText(target.zoneLabel.slice(0, 14), PAD + 10, destY + BAND_H * 0.68);

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(LABEL_W + PAD, destY, STRIP_W, BAND_H);
    ctx.drawImage(warpedBand, LABEL_W + PAD, destY, STRIP_W, BAND_H);
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1;
    ctx.strokeRect(LABEL_W + PAD, destY, STRIP_W, BAND_H);
  });

  const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
  return {
    base64: dataUrl.replace(/^data:image\/jpeg;base64,/, ''),
    mimeType: 'image/jpeg',
    previewDataUrl: dataUrl,
  };
}

/**
 * Generates FULL rectified column crops (including ALL 1, 2, or 3 accuracy columns!)
 * plus per-row horizontal strip crops so the user can manually compare every extracted value
 * side-by-side against the exact cells on the photo.
 */
export function buildColumnCheckCrops(
  img: HTMLImageElement,
  rotation: number,
  enhanceContrast: boolean,
  zones: ScanZone[],
  columnMeta: ZoneMetaInput[],
  totalRows: number,
  fineTiltDeg = 0,
  maxImageDimension = MAX_MASTER_DIMENSION,
): ColumnCheckCropData[] {
  const master = buildMasterCanvas(img, rotation, enhanceContrast, fineTiltDeg, maxImageDimension);
  const zoneById = new Map(zones.map((z) => [z.id, z]));
  const safeRows = Math.max(1, totalRows);

  return columnMeta
    .map((meta) => {
      const zone = zoneById.get(meta.id);
      if (!zone) return null;
      const cleanCorners = normalizeQuadCorners(zone.corners);
      const phaseCount: 1 | 2 | 3 =
        meta.phaseCount === 2
          ? 2
          : meta.phaseCount === 3
            ? 3
            : zone.phaseCount === 2
              ? 2
              : zone.phaseCount === 3
                ? 3
                : zone.isThreePhase
                  ? 3
                  : 1;

      const fullTargetH = Math.min(1400, Math.max(720, safeRows * 52));
      const fullMinW = phaseCount === 1 ? 160 : phaseCount === 2 ? 260 : 340;
      const fullMaxW = phaseCount === 1 ? 420 : phaseCount === 2 ? 580 : 720;
      const fullWarped = warpQuadToCanvas(master, cleanCorners, fullTargetH, fullMinW, fullMaxW);
      const fullColumnUrl = fullWarped.toDataURL('image/jpeg', 0.85);

      const rowStrips: string[] = [];
      const rowHeightSrc = fullWarped.height / safeRows;
      for (let rIdx = 0; rIdx < safeRows; rIdx++) {
        // Small vertical overlap gives context for tall handwritten digits
        const sy = Math.max(0, Math.floor(rIdx * rowHeightSrc - rowHeightSrc * 0.08));
        const sh = Math.min(
          fullWarped.height - sy,
          Math.max(18, Math.ceil(rowHeightSrc * 1.16)),
        );
        const stripCanvas = document.createElement('canvas');
        stripCanvas.width = fullWarped.width;
        stripCanvas.height = sh;
        const sCtx = stripCanvas.getContext('2d');
        if (sCtx) {
          sCtx.fillStyle = '#FFFFFF';
          sCtx.fillRect(0, 0, stripCanvas.width, stripCanvas.height);
          sCtx.drawImage(fullWarped, 0, sy, fullWarped.width, sh, 0, 0, fullWarped.width, sh);
        }
        rowStrips.push(stripCanvas.toDataURL('image/jpeg', 0.82));
      }

      return {
        zoneId: meta.id,
        label: meta.label,
        phaseCount,
        fullColumnUrl,
        rowStrips,
      };
    })
    .filter((item): item is ColumnCheckCropData => item !== null);
}
