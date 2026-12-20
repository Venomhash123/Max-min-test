import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  Camera,
  Contrast,
  Copy,
  Crosshair,
  Maximize2,
  Plus,
  RotateCcw,
  RotateCw,
  Scissors,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  ColumnCheckCropData,
  CropRect,
  NormPoint,
  PhaseMode,
  QuadCorners,
  ScanMode,
  ScanZone,
  VerifyTarget,
  ZoneMetaInput,
  ZoneType,
} from '../types';
import {
  buildColumnCheckCrops,
  buildExtractionPayload,
  buildVerificationStrip,
  findSplitUInQuad,
  getSubQuad,
  lerpPoint,
  normalizeQuadCorners,
  pointInQuad,
  rectToCorners,
} from '../utils/zoneCanvas';
import { DEFAULT_RULES, type AppRules } from '../utils/rules';
import { FullScreenZoneEditor } from './FullScreenZoneEditor';

export interface ImagePrepHandle {
  getPreparedExtraction: () => {
    base64: string;
    mimeType: 'image/jpeg';
    previewDataUrl: string;
    usedStitchedZones: boolean;
    zoneMeta: ZoneMetaInput[];
  };
  getVerificationStrip: (
    targets: VerifyTarget[],
    totalRows: number,
  ) => { base64: string; mimeType: 'image/jpeg'; previewDataUrl: string };
  getColumnCheckCrops: (
    columnMeta: ZoneMetaInput[],
    totalRows: number,
  ) => ColumnCheckCropData[];
}

interface ImagePrepPanelProps {
  imageSrc: string;
  imageName: string;
  scanMode?: ScanMode;
  zones: ScanZone[];
  onZonesChange: (zones: ScanZone[]) => void;
  onImageSelected: (src: string, name: string) => void;
  onClearImage?: () => void;
  rules?: AppRules;
}

const DEFAULT_CROP: CropRect = { x: 0, y: 0, w: 1, h: 1 };

type EdgeId = 'top' | 'right' | 'bottom' | 'left';

type DragInteraction =
  | { kind: 'draw'; type: ZoneType; start: NormPoint; tempId: string }
  | { kind: 'corner'; zoneId: string; cornerIdx: 0 | 1 | 2 | 3 }
  | { kind: 'edge'; zoneId: string; edge: EdgeId; start: NormPoint; origCorners: QuadCorners }
  | { kind: 'move'; zoneId: string; start: NormPoint; origCorners: QuadCorners };

const EDGE_CORNERS: Record<EdgeId, [0 | 1 | 2 | 3, 0 | 1 | 2 | 3]> = {
  top: [0, 1],
  right: [1, 2],
  bottom: [3, 2],
  left: [0, 3],
};

const ZONE_STYLE: Record<
  ZoneType,
  { stroke: string; fill: string; badgeBg: string; handle: string; chipActive: string; label: string }
> = {
  data: {
    stroke: '#1D4ED8',
    fill: 'rgba(29, 78, 216, 0.08)',
    badgeBg: 'bg-blue-700 text-white',
    handle: '#1D4ED8',
    chipActive: 'bg-blue-700 text-white',
    label: 'Area',
  },
  voltage: {
    stroke: '#1D4ED8',
    fill: 'rgba(29, 78, 216, 0.08)',
    badgeBg: 'bg-blue-700 text-white',
    handle: '#1D4ED8',
    chipActive: 'bg-blue-700 text-white',
    label: 'Voltage',
  },
  load: {
    stroke: '#0F766E',
    fill: 'rgba(15, 118, 110, 0.08)',
    badgeBg: 'bg-teal-700 text-white',
    handle: '#0F766E',
    chipActive: 'bg-teal-700 text-white',
    label: 'Load',
  },
  time: {
    stroke: '#0F172A',
    fill: 'rgba(15, 23, 42, 0.08)',
    badgeBg: 'bg-slate-800 text-white',
    handle: '#0F172A',
    chipActive: 'bg-slate-900 text-white',
    label: 'Time',
  },
};

function resolvePhaseMode(z: ScanZone): PhaseMode {
  if (z.type === 'time') return 'single';
  if (z.phaseMode === 'single' || z.phaseMode === 'three_fast' || z.phaseMode === 'three_all') {
    return z.phaseMode;
  }
  return z.isThreePhase ? 'three_fast' : 'single';
}

function resolvePhaseCount(z: ScanZone): 1 | 2 | 3 {
  if (z.type === 'time') return 1;
  if (z.phaseCount === 2) return 2;
  if (z.phaseCount === 3) return 3;
  const mode = resolvePhaseMode(z);
  return mode === 'three_fast' || mode === 'three_all' ? 3 : 1;
}

function formatPhaseBadge(z: ScanZone): string {
  const mode = resolvePhaseMode(z);
  const count = resolvePhaseCount(z);
  if (count === 1) return '1 Ph';
  if (count === 2) return '2 Ph';
  return mode === 'three_all' ? '3 Ph All' : '3 Ph';
}

function pointsAttr(q: QuadCorners): string {
  return q.map((p) => `${(p.x * 100).toFixed(2)},${(p.y * 100).toFixed(2)}`).join(' ');
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

export const ImagePrepPanel = React.forwardRef<ImagePrepHandle, ImagePrepPanelProps>(
  function ImagePrepPanel(
    {
      imageSrc,
      imageName,
      scanMode = 'logsheet',
      zones,
      onZonesChange,
      onImageSelected,
      onClearImage,
      rules = DEFAULT_RULES,
    },
    ref,
  ) {
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const cameraInputRef = useRef<HTMLInputElement | null>(null);
    const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const loupeCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const loupeWrapRef = useRef<HTMLDivElement | null>(null);
    const overlayRef = useRef<HTMLDivElement | null>(null);
    const loadedImgRef = useRef<HTMLImageElement | null>(null);
    const dragRef = useRef<DragInteraction | null>(null);
    const rafRef = useRef<number | null>(null);
    const pendingPtRef = useRef<NormPoint | null>(null);
    const latestZonesRef = useRef<ScanZone[]>(zones);

    const [imgLoaded, setImgLoaded] = useState(false);
    const [imgLoadError, setImgLoadError] = useState(false);
    const [rotation, setRotation] = useState<number>(0);
    const [fineTilt, setFineTilt] = useState<number>(0);
    const [enhanceContrast, setEnhanceContrast] = useState<boolean>(rules.defaultBwContrast);
    const [drawMode, setDrawMode] = useState<ZoneType | null>(null);
    const [tapMode, setTapMode] = useState<ZoneType | null>(null);
    const [tapPoints, setTapPoints] = useState<NormPoint[]>([]);
    const [splitMode, setSplitMode] = useState<boolean>(false);
    const [splitHover, setSplitHover] = useState<{
      zoneId: string;
      topPt: NormPoint;
      botPt: NormPoint;
    } | null>(null);
    const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
    const [zoom, setZoom] = useState<number>(1);
    const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);
    const [draftZones, setDraftZones] = useState<ScanZone[] | null>(null);
    const [fullScreenOpen, setFullScreenOpen] = useState<boolean>(false);
    const pendingAutoOpenRef = useRef<boolean>(false);

    const renderedZones = draftZones ?? zones;
    latestZonesRef.current = renderedZones;

    useEffect(() => {
      return () => {
        if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      };
    }, []);

    useEffect(() => {
      setImgLoaded(false);
      setImgLoadError(false);
      setRotation(0);
      setFineTilt(0);
      setDrawMode(null);
      setTapMode(null);
      setTapPoints([]);
      setSplitMode(false);
      setSplitHover(null);
      setSelectedZoneId(null);
      setZoom(1);
      setDraftZones(null);

      if (!imageSrc) {
        loadedImgRef.current = null;
        pendingAutoOpenRef.current = false;
        return;
      }

      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        loadedImgRef.current = img;
        setImgLoaded(true);
        if (pendingAutoOpenRef.current) {
          pendingAutoOpenRef.current = false;
          if (scanMode === 'logsheet') {
            const prefix = (rules.autoLabelPrefix || 'Selection').trim() || 'Selection';
            onZonesChange([
              {
                id: `zone-${Date.now()}`,
                label: `${prefix} 1`,
                type: 'data',
                corners: rectToCorners(0.04, 0.04, 0.92, 0.92),
                isThreePhase: false,
                phaseMode: 'single',
                phaseCount: 1,
              },
            ]);
            setFullScreenOpen(true);
          }
        }
      };
      img.onerror = () => {
        loadedImgRef.current = null;
        pendingAutoOpenRef.current = false;
        setImgLoadError(true);
      };
      img.src = imageSrc;
    }, [imageSrc]);

    // Cancel draw/tap/split mode if scanMode changes
    useEffect(() => {
      setDrawMode(null);
      setTapMode(null);
      setTapPoints([]);
      setSplitMode(false);
      setSplitHover(null);
      setDraftZones(null);
      if (loupeWrapRef.current) loupeWrapRef.current.style.display = 'none';
    }, [scanMode]);

    // Only redraw the preview bitmap when the image loads or 90-deg rotation changes.
    // Fine Tilt and B&W contrast run purely on the GPU via CSS transform/filter at 60fps!
    const renderPreviewCanvas = useCallback(() => {
      const canvas = displayCanvasRef.current;
      const img = loadedImgRef.current;
      if (!canvas || !img) return;

      const swapDims = rotation === 90 || rotation === 270;
      const natW = swapDims ? img.naturalHeight : img.naturalWidth;
      const natH = swapDims ? img.naturalWidth : img.naturalHeight;

      const scale = Math.min(1, 1100 / Math.max(natW, natH));
      const drawW = Math.max(1, Math.round(natW * scale));
      const drawH = Math.max(1, Math.round(natH * scale));

      if (canvas.width !== drawW || canvas.height !== drawH) {
        canvas.width = drawW;
        canvas.height = drawH;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, drawW, drawH);
      ctx.translate(drawW / 2, drawH / 2);
      ctx.rotate((rotation * Math.PI) / 180);

      const imgDrawW = swapDims ? drawH : drawW;
      const imgDrawH = swapDims ? drawW : drawH;
      ctx.drawImage(img, -imgDrawW / 2, -imgDrawH / 2, imgDrawW, imgDrawH);
      ctx.restore();
    }, [rotation]);

    useEffect(() => {
      if (imgLoaded) renderPreviewCanvas();
    }, [imgLoaded, renderPreviewCanvas]);

    // Imperative 60fps magnifier loupe update (zero React state churn during drag)
    const paintLoupe = useCallback(
      (pt: NormPoint | null) => {
        const wrap = loupeWrapRef.current;
        const src = displayCanvasRef.current;
        const dst = loupeCanvasRef.current;
        if (!wrap || !src || !dst) return;
        if (!pt) {
          wrap.style.display = 'none';
          return;
        }
        wrap.style.display = 'block';
        wrap.style.left = `${Math.max(14, Math.min(86, pt.x * 100))}%`;
        wrap.style.top = `${pt.y > 0.25 ? pt.y * 100 - 18 : pt.y * 100 + 8}%`;
        wrap.style.transform = pt.y > 0.25 ? 'translate(-50%, -100%)' : 'translate(-50%, 0%)';

        const LOUPE_SIZE = 104;
        if (dst.width !== LOUPE_SIZE || dst.height !== LOUPE_SIZE) {
          dst.width = LOUPE_SIZE;
          dst.height = LOUPE_SIZE;
        }
        const dCtx = dst.getContext('2d');
        if (!dCtx) return;

        const sampleSpan = Math.max(40, Math.min(src.width, src.height) * 0.14);
        dCtx.save();
        dCtx.fillStyle = '#FFFFFF';
        dCtx.fillRect(0, 0, LOUPE_SIZE, LOUPE_SIZE);
        dCtx.translate(LOUPE_SIZE / 2, LOUPE_SIZE / 2);
        if (fineTilt !== 0) {
          dCtx.rotate((fineTilt * Math.PI) / 180);
        }
        const zoomRatio = LOUPE_SIZE / sampleSpan;
        // Sample around cursor accounting for preview CSS tilt around image center
        const dx = (pt.x - 0.5) * src.width;
        const dy = (pt.y - 0.5) * src.height;
        const rad = (-fineTilt * Math.PI) / 180;
        const rx = dx * Math.cos(rad) - dy * Math.sin(rad) + src.width / 2;
        const ry = dx * Math.sin(rad) + dy * Math.cos(rad) + src.height / 2;
        dCtx.drawImage(src, -rx * zoomRatio, -ry * zoomRatio, src.width * zoomRatio, src.height * zoomRatio);
        dCtx.restore();

        const mid = LOUPE_SIZE / 2;
        dCtx.strokeStyle = 'rgba(29, 78, 216, 0.9)';
        dCtx.lineWidth = 1.5;
        dCtx.beginPath();
        dCtx.moveTo(mid - 14, mid);
        dCtx.lineTo(mid + 14, mid);
        dCtx.moveTo(mid, mid - 14);
        dCtx.lineTo(mid, mid + 14);
        dCtx.stroke();
      },
      [fineTilt],
    );

    useImperativeHandle(ref, () => ({
      getPreparedExtraction: () => {
        const img = loadedImgRef.current;
        if (!img) throw new Error('Please upload or capture a photo first.');
        return buildExtractionPayload(img, rotation, enhanceContrast, zones, DEFAULT_CROP, fineTilt, rules);
      },
      getVerificationStrip: (targets: VerifyTarget[], totalRows: number) => {
        const img = loadedImgRef.current;
        if (!img) throw new Error('Image not loaded.');
        return buildVerificationStrip(
          img,
          rotation,
          enhanceContrast,
          zones,
          targets,
          totalRows,
          fineTilt,
          rules.maxImageDimension,
        );
      },
      getColumnCheckCrops: (columnMeta: ZoneMetaInput[], totalRows: number) => {
        const img = loadedImgRef.current;
        if (!img) return [];
        return buildColumnCheckCrops(
          img,
          rotation,
          enhanceContrast,
          zones,
          columnMeta,
          totalRows,
          fineTilt,
          rules.maxImageDimension,
        );
      },
    }));

    const handleFile = (file: File | undefined) => {
      if (!file || !file.type.startsWith('image/')) return;
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          pendingAutoOpenRef.current = scanMode === 'logsheet';
          onImageSelected(reader.result, file.name);
        }
      };
      reader.readAsDataURL(file);
    };

    const getPointerNorm = (e: React.PointerEvent): NormPoint => {
      const rect = overlayRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: clamp01((e.clientX - rect.left) / rect.width),
        y: clamp01((e.clientY - rect.top) / rect.height),
      };
    };

    const makeZoneLabel = (type: ZoneType, list: ScanZone[] = zones): string => {
      if (type === 'time') return 'Time';
      const prefix = (rules.autoLabelPrefix || 'Area').trim() || 'Area';
      const dataCount = list.filter((z) => z.type !== 'time').length + 1;
      return `${prefix} ${dataCount}`;
    };

    const relabelDataZonesSequentially = (list: ScanZone[]): ScanZone[] => {
      const prefix = (rules.autoLabelPrefix || 'Area').trim() || 'Area';
      let n = 0;
      return list.map((z) => {
        if (z.type === 'time') return z;
        n += 1;
        return { ...z, label: `${prefix} ${n}` };
      });
    };

    const startNewZoneMode = (type: ZoneType) => {
      setTapMode(null);
      setTapPoints([]);
      setSplitMode(false);
      setSplitHover(null);
      setDrawMode((prev) => (prev === type ? null : type));
    };

    const startTapMode = (type: ZoneType) => {
      setDrawMode(null);
      setSplitMode(false);
      setSplitHover(null);
      setTapPoints([]);
      setTapMode((prev) => (prev === type ? null : type));
    };

    const toggleSplitMode = () => {
      setDrawMode(null);
      setTapMode(null);
      setTapPoints([]);
      setSplitHover(null);
      setSplitMode((prev) => !prev);
    };

    const splitZoneAt = (zone: ScanZone, u: number) => {
      const clean = normalizeQuadCorners(zone.corners);
      const leftQuad = normalizeQuadCorners(getSubQuad(clean, 0, u, 0, 1));
      const rightQuad = normalizeQuadCorners(getSubQuad(clean, u, 1, 0, 1));
      const now = Date.now();
      const leftZone: ScanZone = {
        ...zone,
        id: `zone-${now}-a`,
        type: zone.type === 'time' ? 'time' : 'data',
        corners: leftQuad,
        isThreePhase: false,
        phaseMode: 'single',
      };
      const rightZone: ScanZone = {
        ...zone,
        id: `zone-${now}-b`,
        type: 'data',
        corners: rightQuad,
        isThreePhase: false,
        phaseMode: 'single',
      };
      const idx = zones.findIndex((z) => z.id === zone.id);
      if (idx === -1) return;
      const inserted = [...zones.slice(0, idx), leftZone, rightZone, ...zones.slice(idx + 1)];
      onZonesChange(relabelDataZonesSequentially(inserted));
      setSelectedZoneId(rightZone.id);
      setSplitHover(null);
    };

    const splitZoneEqual = (zone: ScanZone, rawCount: number) => {
      const count = Math.max(2, Math.min(10, Math.round(rawCount)));
      const clean = normalizeQuadCorners(zone.corners);
      const now = Date.now();
      const slices: ScanZone[] = Array.from({ length: count }, (_, i) => ({
        id: `zone-${now}-${i}`,
        label: zone.label,
        type: 'data',
        corners: normalizeQuadCorners(getSubQuad(clean, i / count, (i + 1) / count, 0, 1)),
        isThreePhase: false,
        phaseMode: 'single',
      }));
      const idx = zones.findIndex((z) => z.id === zone.id);
      if (idx === -1) return;
      const inserted = [...zones.slice(0, idx), ...slices, ...zones.slice(idx + 1)];
      onZonesChange(relabelDataZonesSequentially(inserted));
      setSelectedZoneId(slices[0].id);
      setSplitHover(null);
    };

    const handleOverlayPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!overlayRef.current) return;
      const pt = getPointerNorm(e);

      // 1-Click Split Mode: click inside any area (even tilted!) to split it cleanly into 2
      if (splitMode) {
        e.preventDefault();
        for (let i = zones.length - 1; i >= 0; i--) {
          const z = zones[i];
          const clean = normalizeQuadCorners(z.corners);
          if (pointInQuad(pt, clean)) {
            const u = findSplitUInQuad(pt, clean);
            if (u !== null) {
              splitZoneAt(z, u);
            }
            return;
          }
        }
        return;
      }

      // 4-Tap Corner mode: super easy on mobile — tap 4 corners directly without dragging!
      if (tapMode) {
        e.preventDefault();
        const nextPts = [...tapPoints, pt];
        if (nextPts.length < 4) {
          setTapPoints(nextPts);
          return;
        }
        const isRegMode = scanMode === 'register';
        const quad = normalizeQuadCorners(nextPts as QuadCorners);
        const defaultPhase: PhaseMode = isRegMode || tapMode === 'time' ? 'single' : rules.defaultPhaseMode;
        const newZone: ScanZone = {
          id: `zone-${Date.now()}`,
          label: isRegMode ? 'Register Table' : makeZoneLabel(tapMode),
          type: isRegMode ? 'load' : tapMode,
          corners: quad,
          isThreePhase: defaultPhase === 'three_fast',
          phaseMode: defaultPhase,
        };
        onZonesChange(isRegMode ? [newZone] : [...zones, newZone]);
        setSelectedZoneId(newZone.id);
        setTapMode(null);
        setTapPoints([]);
        return;
      }

      if (drawMode) {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        const tempId = `zone-${Date.now()}`;
        const isRegMode = scanMode === 'register';
        const defaultPhase: PhaseMode = isRegMode || drawMode === 'time' ? 'single' : rules.defaultPhaseMode;
        const newZone: ScanZone = {
          id: tempId,
          label: isRegMode ? 'Register Table' : makeZoneLabel(drawMode),
          type: isRegMode ? 'load' : drawMode,
          corners: rectToCorners(pt.x, pt.y, 0.04, 0.06),
          isThreePhase: defaultPhase === 'three_fast',
          phaseMode: defaultPhase,
        };
        dragRef.current = { kind: 'draw', type: isRegMode ? 'load' : drawMode, start: pt, tempId };
        const nextList = isRegMode ? [newZone] : [...zones, newZone];
        latestZonesRef.current = nextList;
        setDraftZones(nextList);
        setSelectedZoneId(tempId);
        return;
      }

      // Move an existing polygon if tapped inside
      for (let i = zones.length - 1; i >= 0; i--) {
        const z = zones[i];
        if (pointInQuad(pt, z.corners)) {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          setSelectedZoneId(z.id);
          dragRef.current = {
            kind: 'move',
            zoneId: z.id,
            start: pt,
            origCorners: z.corners.map((c) => ({ ...c })) as QuadCorners,
          };
          latestZonesRef.current = zones;
          setDraftZones(zones);
          return;
        }
      }

      setSelectedZoneId(null);
    };

    const handleCornerPointerDown = (
      e: React.PointerEvent,
      zoneId: string,
      cornerIdx: 0 | 1 | 2 | 3,
    ) => {
      if (drawMode || tapMode || splitMode) return;
      e.stopPropagation();
      e.preventDefault();
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      setSelectedZoneId(zoneId);
      dragRef.current = { kind: 'corner', zoneId, cornerIdx };
      latestZonesRef.current = zones;
      setDraftZones(zones);
      paintLoupe(getPointerNorm(e));
    };

    const handleEdgePointerDown = (e: React.PointerEvent, zoneId: string, edge: EdgeId) => {
      if (drawMode || tapMode || splitMode) return;
      const zone = zones.find((z) => z.id === zoneId);
      if (!zone) return;
      e.stopPropagation();
      e.preventDefault();
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      setSelectedZoneId(zoneId);
      dragRef.current = {
        kind: 'edge',
        zoneId,
        edge,
        start: getPointerNorm(e),
        origCorners: zone.corners.map((c) => ({ ...c })) as QuadCorners,
      };
      latestZonesRef.current = zones;
      setDraftZones(zones);
    };

    const flushPointerMove = useCallback(() => {
      rafRef.current = null;
      const drag = dragRef.current;
      const pt = pendingPtRef.current;
      if (!drag || !pt) return;

      const base = latestZonesRef.current;
      let nextList = base;

      if (drag.kind === 'draw') {
        const x = Math.min(drag.start.x, pt.x);
        const y = Math.min(drag.start.y, pt.y);
        const w = Math.max(0.04, Math.abs(pt.x - drag.start.x));
        const h = Math.max(0.05, Math.abs(pt.y - drag.start.y));
        nextList = base.map((z) => (z.id === drag.tempId ? { ...z, corners: rectToCorners(x, y, w, h) } : z));
      } else if (drag.kind === 'corner') {
        paintLoupe(pt);
        nextList = base.map((z) => {
          if (z.id !== drag.zoneId) return z;
          const next = z.corners.map((c) => ({ ...c })) as QuadCorners;
          next[drag.cornerIdx] = pt;
          return { ...z, corners: next };
        });
      } else if (drag.kind === 'edge') {
        const dx = pt.x - drag.start.x;
        const dy = pt.y - drag.start.y;
        const [iA, iB] = EDGE_CORNERS[drag.edge];
        nextList = base.map((z) => {
          if (z.id !== drag.zoneId) return z;
          const next = drag.origCorners.map((c) => ({ ...c })) as QuadCorners;
          if (drag.edge === 'left' || drag.edge === 'right') {
            next[iA] = { x: clamp01(drag.origCorners[iA].x + dx), y: drag.origCorners[iA].y };
            next[iB] = { x: clamp01(drag.origCorners[iB].x + dx), y: drag.origCorners[iB].y };
          } else {
            next[iA] = { x: drag.origCorners[iA].x, y: clamp01(drag.origCorners[iA].y + dy) };
            next[iB] = { x: drag.origCorners[iB].x, y: clamp01(drag.origCorners[iB].y + dy) };
          }
          return { ...z, corners: next };
        });
      } else if (drag.kind === 'move') {
        const dx = pt.x - drag.start.x;
        const dy = pt.y - drag.start.y;
        const minX = Math.min(...drag.origCorners.map((c) => c.x));
        const maxX = Math.max(...drag.origCorners.map((c) => c.x));
        const minY = Math.min(...drag.origCorners.map((c) => c.y));
        const maxY = Math.max(...drag.origCorners.map((c) => c.y));
        const clampedDx = Math.max(-minX, Math.min(1 - maxX, dx));
        const clampedDy = Math.max(-minY, Math.min(1 - maxY, dy));

        nextList = base.map((z) => {
          if (z.id !== drag.zoneId) return z;
          const next = drag.origCorners.map((c) => ({
            x: c.x + clampedDx,
            y: c.y + clampedDy,
          })) as QuadCorners;
          return { ...z, corners: next };
        });
      }

      latestZonesRef.current = nextList;
      setDraftZones(nextList);
    }, [paintLoupe]);

    const handlePointerMove = (e: React.PointerEvent) => {
      if (splitMode && !dragRef.current) {
        const pt = getPointerNorm(e);
        for (let i = zones.length - 1; i >= 0; i--) {
          const z = zones[i];
          const clean = normalizeQuadCorners(z.corners);
          if (pointInQuad(pt, clean)) {
            const u = findSplitUInQuad(pt, clean);
            if (u !== null) {
              setSplitHover({
                zoneId: z.id,
                topPt: lerpPoint(clean[0], clean[1], u),
                botPt: lerpPoint(clean[3], clean[2], u),
              });
              return;
            }
          }
        }
        if (splitHover) setSplitHover(null);
        return;
      }
      if (!dragRef.current) return;
      pendingPtRef.current = getPointerNorm(e);
      if (rafRef.current === null) {
        rafRef.current = requestAnimationFrame(flushPointerMove);
      }
    };

    const handlePointerUp = () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        flushPointerMove();
      }
      const drag = dragRef.current;
      if (drag) {
        let finalZones = latestZonesRef.current;
        if (drag.kind === 'draw') {
          setDrawMode(null);
        } else if (drag.kind === 'corner' || drag.kind === 'edge') {
          finalZones = finalZones.map((z) =>
            z.id === drag.zoneId ? { ...z, corners: normalizeQuadCorners(z.corners) } : z,
          );
        }
        onZonesChange(finalZones);
        setDraftZones(null);
      }
      paintLoupe(null);
      pendingPtRef.current = null;
      dragRef.current = null;
    };

    const removeZone = (id: string) => {
      onZonesChange(zones.filter((z) => z.id !== id));
      if (selectedZoneId === id) setSelectedZoneId(null);
    };

    const duplicateZoneRight = (zone: ScanZone) => {
      const avgW =
        (zone.corners[1].x - zone.corners[0].x + (zone.corners[2].x - zone.corners[3].x)) / 2;
      const shiftX = Math.max(0.06, avgW + 0.015);
      const maxX = Math.max(...zone.corners.map((c) => c.x));
      // Shift right if room, otherwise nudge slightly left so it stays inside the photo
      const deltaX = maxX + shiftX <= 0.99 ? shiftX : -Math.min(shiftX, Math.min(...zone.corners.map((c) => c.x)) - 0.01);
      const nextCorners = zone.corners.map((c) => ({
        x: clamp01(c.x + deltaX),
        y: c.y,
      })) as QuadCorners;

      const copy: ScanZone = {
        ...zone,
        id: `zone-${Date.now()}`,
        label: makeZoneLabel(zone.type),
        corners: normalizeQuadCorners(nextCorners),
      };
      onZonesChange([...zones, copy]);
      setSelectedZoneId(copy.id);
    };

    const cyclePhaseMode = (id: string) => {
      const order: Array<{ phaseCount: 1 | 2 | 3; phaseMode: PhaseMode }> = [
        { phaseCount: 1, phaseMode: 'single' },
        { phaseCount: 2, phaseMode: 'three_fast' },
        { phaseCount: 3, phaseMode: 'three_fast' },
        { phaseCount: 3, phaseMode: 'three_all' },
      ];
      onZonesChange(
        zones.map((z) => {
          if (z.id !== id || z.type === 'time') return z;
          const curCount = resolvePhaseCount(z);
          const curMode = resolvePhaseMode(z);
          const curIdx = order.findIndex(
            (item) =>
              item.phaseCount === curCount &&
              (curCount !== 3 || item.phaseMode === curMode),
          );
          const next = order[(curIdx + 1) % order.length];
          return {
            ...z,
            phaseCount: next.phaseCount,
            phaseMode: next.phaseMode,
            isThreePhase: next.phaseCount >= 2 && next.phaseMode !== 'three_all',
          };
        }),
      );
    };

    const toggleZoneTimeType = (id: string) => {
      onZonesChange(
        zones.map((z) => {
          if (z.id !== id) return z;
          if (z.type === 'time') {
            const p = rules.defaultPhaseMode;
            return {
              ...z,
              type: 'data',
              label: makeZoneLabel('data', zones.filter((x) => x.id !== id)),
              phaseMode: p,
              isThreePhase: p === 'three_fast',
            };
          }
          return {
            ...z,
            type: 'time',
            label: 'Time',
            phaseMode: 'single',
            isThreePhase: false,
          };
        }),
      );
    };

    const renameZone = (id: string, label: string) => {
      onZonesChange(zones.map((z) => (z.id === id ? { ...z, label } : z)));
    };

    const equalSplitOptions = Array.from(
      new Set([2, 3, 4, Math.max(2, Math.min(10, Math.round(rules.defaultSplitCount || 3)))]),
    ).sort((a, b) => a - b);

    return (
      <div className="flex flex-col bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-xl overflow-hidden h-full">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/70">
          <div className="min-w-0 flex items-center gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">{imageName}</h2>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0 max-w-full">
            {scanMode === 'logsheet' && imageSrc && imgLoaded && (
              <button
                type="button"
                onClick={() => setFullScreenOpen(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 whitespace-nowrap shrink-0 min-h-[34px]"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Full-Screen</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 min-h-[34px]"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Upload</span>
            </button>
            <button
              type="button"
              onClick={() => cameraInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 min-h-[34px]"
            >
              <Camera className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Camera</span>
            </button>
            {imageSrc && onClearImage && (
              <button
                type="button"
                onClick={onClearImage}
                className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-red-700 dark:hover:text-rose-400 min-h-[34px]"
                title="Remove current photo"
              >
                <X className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            )}
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/*"
            className="hidden"
            onChange={(e) => {
              handleFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              handleFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </div>

        {/* Fast Selection + Tilt Straightening Toolbar */}
        <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-700/80 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-1">
              {scanMode === 'register' ? (
                <>
                  <button
                    type="button"
                    onClick={() => startNewZoneMode('load')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 min-h-[32px] ${
                      drawMode
                        ? 'bg-slate-900 text-white border-transparent'
                        : 'border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Plus className="w-3 h-3" />
                    <span>Drag Box</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => startTapMode('load')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 min-h-[32px] ${
                      tapMode
                        ? 'bg-blue-700 text-white border-transparent'
                        : 'border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                    title="Just tap the 4 corners of your tilted register table — no dragging needed!"
                  >
                    <Crosshair className="w-3 h-3" />
                    <span>{tapMode ? `Tap ${tapPoints.length}/4` : 'Tap 4 Corners'}</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => startNewZoneMode('data')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 min-h-[32px] ${
                      drawMode === 'data'
                        ? 'bg-blue-700 text-white border-transparent'
                        : 'border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                    title="Drag to select any area (reads both integers and decimals)"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Area</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => startTapMode('data')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 min-h-[32px] ${
                      tapMode
                        ? 'bg-blue-700 text-white border-transparent'
                        : 'border-blue-200 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60'
                    }`}
                    title="Tap 4 corners directly (TL -> TR -> BR -> BL) — fastest on tilted phone photos"
                  >
                    <Crosshair className="w-3 h-3" />
                    <span>{tapMode ? `Tap ${tapPoints.length}/4` : '4-Tap'}</span>
                  </button>
                  {zones.length > 0 && (
                    <button
                      type="button"
                      onClick={toggleSplitMode}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 min-h-[32px] ${
                        splitMode
                          ? 'bg-amber-600 text-white border-transparent'
                          : 'border-amber-200 dark:border-amber-700/70 bg-amber-50 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/60'
                      }`}
                      title="Click anywhere inside a selected area to split it into separate feeders"
                    >
                      <Scissors className="w-3 h-3" />
                      <span>{splitMode ? 'Splitting…' : 'Split'}</span>
                    </button>
                  )}
                </>
              )}
              {zones.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onZonesChange([]);
                    setDrawMode(null);
                    setTapMode(null);
                    setTapPoints([]);
                    setSplitMode(false);
                    setSplitHover(null);
                    setSelectedZoneId(null);
                  }}
                  className="px-2 py-1.5 text-slate-500 dark:text-slate-400 hover:text-red-700 dark:hover:text-rose-400 font-medium whitespace-nowrap shrink-0 min-h-[32px]"
                >
                  Clear
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setEnhanceContrast((prev) => !prev)}
                className={`inline-flex items-center gap-1 px-2 py-1.5 font-medium rounded-md whitespace-nowrap shrink-0 min-h-[32px] ${
                  enhanceContrast ? 'bg-slate-900 text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/80'
                }`}
                title="High-contrast B&W filter for faint ink"
              >
                <Contrast className="w-3.5 h-3.5" />
                <span>B&amp;W</span>
              </button>
              <button
                type="button"
                onClick={() => setRotation((r) => (r + 270) % 360)}
                className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-700/80 rounded-md min-w-[30px] min-h-[30px] flex items-center justify-center"
                aria-label="Rotate left 90 degrees"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setRotation((r) => (r + 90) % 360)}
                className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-700/80 rounded-md min-w-[30px] min-h-[30px] flex items-center justify-center"
                aria-label="Rotate right 90 degrees"
              >
                <RotateCw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.75, Number((z - 0.25).toFixed(2))))}
                className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-700/80 rounded-md min-w-[30px] min-h-[30px] flex items-center justify-center"
                aria-label="Zoom out"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.25, Number((z + 0.25).toFixed(2))))}
                className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-700/80 rounded-md min-w-[30px] min-h-[30px] flex items-center justify-center"
                aria-label="Zoom in"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Smooth photo tilt straighten slider */}
          <div className="flex items-center gap-2.5 text-[11px] text-slate-600 dark:text-slate-300">
            <span className="font-medium whitespace-nowrap">Tilt</span>
            <input
              type="range"
              min={-15}
              max={15}
              step={0.5}
              value={fineTilt}
              onChange={(e) => setFineTilt(Number(e.target.value))}
              aria-label="Straighten tilted photo angle"
              className="flex-1 h-1.5 accent-blue-700 cursor-pointer"
            />
            <span className="w-10 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
              {fineTilt > 0 ? `+${fineTilt}°` : `${fineTilt}°`}
            </span>
            {fineTilt !== 0 && (
              <button
                type="button"
                onClick={() => setFineTilt(0)}
                className="px-1.5 py-0.5 text-[10px] font-medium text-blue-700 dark:text-cyan-400 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 rounded"
              >
                Reset
              </button>
            )}
          </div>

          {zones.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {zones.map((z) => {
                const st = ZONE_STYLE[z.type];
                const isSelected = selectedZoneId === z.id;
                const phase = resolvePhaseMode(z);
                const phaseCount = resolvePhaseCount(z);
                const phaseLabel = formatPhaseBadge(z);
                return (
                  <div
                    key={z.id}
                    onClick={() => setSelectedZoneId(z.id)}
                    className={`inline-flex items-center gap-1 pl-1.5 pr-1 py-1 rounded-md border text-[11px] transition-colors cursor-pointer ${
                      isSelected ? 'border-slate-400 dark:border-slate-500 bg-slate-50 dark:bg-slate-800/80' : 'border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#111827]'
                    }`}
                  >
                    <span className={`px-1.5 py-0.5 rounded font-semibold text-[10px] ${st.badgeBg}`}>
                      {z.type === 'time' ? 'T' : z.type === 'voltage' ? 'V' : z.type === 'load' ? 'L' : 'A'}
                    </span>
                    <input
                      type="text"
                      value={z.label}
                      maxLength={18}
                      onChange={(e) => renameZone(z.id, e.target.value)}
                      className="w-20 bg-transparent text-slate-900 dark:text-slate-100 font-medium focus:outline-none focus:underline"
                      aria-label={`Zone name ${z.label}`}
                    />
                    {scanMode === 'logsheet' && z.type !== 'time' && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          cyclePhaseMode(z.id);
                        }}
                        className={`px-1.5 py-0.5 rounded font-medium transition-colors whitespace-nowrap ${
                          phaseCount >= 2 && phase !== 'three_all'
                            ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 border border-amber-200 dark:border-amber-700/70'
                            : phase === 'three_all'
                              ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-900 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-800/70'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/80'
                        }`}
                        title="Tap to cycle: 1 Ph → 2 Ph → 3 Ph → 3 Ph All"
                      >
                        {phaseLabel}
                      </button>
                    )}
                    {scanMode === 'logsheet' && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleZoneTimeType(z.id);
                        }}
                        className={`px-1 py-0.5 rounded font-mono text-[10px] font-semibold transition-colors ${
                          z.type === 'time'
                            ? 'bg-slate-800 text-white'
                            : 'text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700/80 hover:text-slate-700 dark:hover:text-slate-200'
                        }`}
                        title={z.type === 'time' ? 'Marked as Time column (click to make Area)' : 'Optional: mark as explicit Time column'}
                      >
                        T
                      </button>
                    )}
                    {scanMode === 'logsheet' && isSelected && (
                      <div className="inline-flex items-center gap-0.5 border-l border-slate-200 dark:border-slate-700/80 pl-1">
                        {equalSplitOptions.map((n) => (
                          <button
                            key={n}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              splitZoneEqual(z, n);
                            }}
                            className="px-1 py-0.5 rounded text-[10px] font-mono font-medium text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/60"
                            title={`Split ${z.label} equally into ${n} separate columns`}
                          >
                            ÷{n}
                          </button>
                        ))}
                      </div>
                    )}
                    {scanMode === 'logsheet' && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          duplicateZoneRight(z);
                        }}
                        className="p-0.5 text-slate-500 dark:text-slate-400 hover:text-blue-700 dark:hover:text-cyan-300"
                        title="Copy this zone next to it with the EXACT same tilt & height"
                        aria-label={`Duplicate zone ${z.label}`}
                      >
                        <Copy className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        removeZone(z.id);
                      }}
                      className="p-0.5 text-slate-400 dark:text-slate-500 hover:text-red-700 dark:hover:text-rose-400"
                      aria-label={`Remove zone ${z.label}`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Canvas + Easy Free-form 4-Corner & Edge-Slide Overlay + Live Loupe */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingFile(true);
          }}
          onDragLeave={() => setIsDraggingFile(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDraggingFile(false);
            handleFile(e.dataTransfer.files?.[0]);
          }}
          className={`relative flex-1 overflow-auto p-2.5 sm:p-4 bg-slate-100/70 dark:bg-slate-950/70 flex items-start justify-center min-h-[280px] sm:min-h-[380px] max-h-[650px] transition-colors ${
            isDraggingFile ? 'ring-2 ring-inset ring-blue-600 bg-blue-50/50 dark:bg-blue-950/40' : ''
          }`}
        >
          {!imageSrc ? (
            <div className="my-auto text-center max-w-xs py-12 px-4 space-y-4">
              <div className="space-y-1">
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                  No log sheet photo yet
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Upload or capture a photo to open the full-screen pinch-zoom selector automatically.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 min-h-[42px]"
                >
                  <Upload className="w-4 h-4" />
                  <span>Upload Photo</span>
                </button>
                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-white dark:bg-[#111827] border border-slate-300 dark:border-slate-600 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[42px]"
                >
                  <Camera className="w-4 h-4" />
                  <span>Camera</span>
                </button>
              </div>
            </div>
          ) : imgLoadError ? (
            <div className="my-auto text-center max-w-xs py-12 px-4">
              <p className="text-sm font-medium text-slate-800 dark:text-slate-200">Could not load this image</p>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800"
              >
                <Upload className="w-3.5 h-3.5" />
                Choose Photo
              </button>
            </div>
          ) : !imgLoaded ? (
            <div className="my-auto text-center py-12">
              <div className="w-44 h-64 rounded-lg bg-slate-200 dark:bg-slate-700 animate-pulse mx-auto" />
              <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">Loading photo…</p>
            </div>
          ) : (
            <div
              className="relative inline-block shadow-sm border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#111827] select-none overflow-hidden"
              style={{
                width: zoom === 1 ? 'auto' : `${zoom * 100}%`,
                maxWidth: zoom === 1 ? '100%' : 'none',
              }}
            >
              <canvas
                ref={displayCanvasRef}
                className="block max-w-full h-auto mx-auto will-change-transform"
                style={{
                  maxHeight: zoom === 1 ? '590px' : 'none',
                  transform: fineTilt !== 0 ? `rotate(${fineTilt}deg)` : undefined,
                  transformOrigin: 'center center',
                  filter: enhanceContrast ? 'grayscale(100%) contrast(1.45) brightness(1.06)' : undefined,
                }}
              />

              <div
                ref={overlayRef}
                onPointerDown={handleOverlayPointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                onPointerLeave={() => {
                  if (splitHover) setSplitHover(null);
                }}
                className={`absolute inset-0 touch-none ${
                  drawMode || tapMode ? 'cursor-crosshair' : splitMode ? 'cursor-col-resize' : ''
                }`}
              >
                <svg
                  className="absolute inset-0 w-full h-full pointer-events-none overflow-visible"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                >
                  {renderedZones.map((z) => {
                    const st = ZONE_STYLE[z.type];
                    const isSelected = selectedZoneId === z.id;
                    const phase = resolvePhaseMode(z);
                    const show3Ph = scanMode === 'logsheet' && phase === 'three_fast' && z.type !== 'time';
                    const sliceRatio = Math.max(0.15, Math.min(1, rules.threePhaseSliceRatio || 1 / 3));
                    const backupQuad = show3Ph && sliceRatio < 0.99 ? getSubQuad(z.corners, sliceRatio, 1, 0, 1) : null;
                    const divTop = show3Ph && sliceRatio < 0.99 ? lerpPoint(z.corners[0], z.corners[1], sliceRatio) : null;
                    const divBot = show3Ph && sliceRatio < 0.99 ? lerpPoint(z.corners[3], z.corners[2], sliceRatio) : null;

                    return (
                      <g key={z.id}>
                        <polygon
                          points={pointsAttr(z.corners)}
                          fill={st.fill}
                          stroke={st.stroke}
                          strokeWidth={isSelected ? '1.1' : '0.8'}
                          vectorEffect="non-scaling-stroke"
                        />

                        {/* Subtle horizontal alignment guides inside selected zone so you can match row slant instantly */}
                        {isSelected &&
                          [0.25, 0.5, 0.75].map((t) => {
                            const leftPt = lerpPoint(z.corners[0], z.corners[3], t);
                            const rightPt = lerpPoint(z.corners[1], z.corners[2], t);
                            return (
                              <line
                                key={t}
                                x1={leftPt.x * 100}
                                y1={leftPt.y * 100}
                                x2={rightPt.x * 100}
                                y2={rightPt.y * 100}
                                stroke={st.stroke}
                                strokeOpacity="0.45"
                                strokeWidth="0.5"
                                strokeDasharray="1.5 1.5"
                                vectorEffect="non-scaling-stroke"
                              />
                            );
                          })}

                        {backupQuad && divTop && divBot && (
                          <>
                            <polygon points={pointsAttr(backupQuad)} fill="rgba(15, 23, 42, 0.22)" />
                            <line
                              x1={divTop.x * 100}
                              y1={divTop.y * 100}
                              x2={divBot.x * 100}
                              y2={divBot.y * 100}
                              stroke="#F59E0B"
                              strokeWidth="0.8"
                              strokeDasharray="2 1.5"
                              vectorEffect="non-scaling-stroke"
                            />
                          </>
                        )}
                      </g>
                    );
                  })}

                  {/* Live 1-click split preview line aligned to tilted column */}
                  {splitMode && splitHover && (
                    <line
                      x1={splitHover.topPt.x * 100}
                      y1={splitHover.topPt.y * 100}
                      x2={splitHover.botPt.x * 100}
                      y2={splitHover.botPt.y * 100}
                      stroke="#D97706"
                      strokeWidth="1.5"
                      strokeDasharray="3 2"
                      vectorEffect="non-scaling-stroke"
                    />
                  )}

                  {/* 4-Tap preview polyline */}
                  {tapPoints.length > 1 && (
                    <polyline
                      points={tapPoints.map((p) => `${(p.x * 100).toFixed(2)},${(p.y * 100).toFixed(2)}`).join(' ')}
                      fill="none"
                      stroke="#1D4ED8"
                      strokeWidth="1"
                      strokeDasharray="2 1.5"
                      vectorEffect="non-scaling-stroke"
                    />
                  )}
                </svg>

                {/* Live 4-Tap numbered dots */}
                {tapPoints.map((p, idx) => (
                  <div
                    key={idx}
                    className="absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-blue-700 text-white text-[10px] font-bold flex items-center justify-center border-2 border-white shadow pointer-events-none"
                    style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
                  >
                    {idx + 1}
                  </div>
                ))}

                {/* Labels, Big-Touch 4 Corner Handles & 4 Edge Slide Handles */}
                {renderedZones.map((z) => {
                  const st = ZONE_STYLE[z.type];
                  const isSelected = selectedZoneId === z.id;
                  const labelPos = z.corners[0];

                  const edgeMids: Array<{ edge: EdgeId; pt: NormPoint; horizontal: boolean }> = [
                    { edge: 'top', pt: lerpPoint(z.corners[0], z.corners[1], 0.5), horizontal: true },
                    { edge: 'bottom', pt: lerpPoint(z.corners[3], z.corners[2], 0.5), horizontal: true },
                    { edge: 'left', pt: lerpPoint(z.corners[0], z.corners[3], 0.5), horizontal: false },
                    { edge: 'right', pt: lerpPoint(z.corners[1], z.corners[2], 0.5), horizontal: false },
                  ];

                  const phase = resolvePhaseMode(z);
                  const phaseBadgeSuffix =
                    scanMode === 'logsheet' && z.type !== 'time'
                      ? phase === 'three_fast'
                        ? ' (1st)'
                        : phase === 'three_all'
                          ? ' (3-Ph)'
                          : ''
                      : '';

                  return (
                    <React.Fragment key={z.id}>
                      <div
                        className={`absolute -translate-y-full inline-flex items-center gap-1 pl-1.5 pr-1 py-0.5 text-[10px] font-semibold rounded-t whitespace-nowrap shadow-xs z-10 ${st.badgeBg}`}
                        style={{
                          left: `${labelPos.x * 100}%`,
                          top: `${labelPos.y * 100}%`,
                        }}
                        onPointerDown={(e) => e.stopPropagation()}
                      >
                        <span className="pointer-events-none">
                          {z.label}
                          {phaseBadgeSuffix}
                        </span>
                        <button
                          type="button"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            removeZone(z.id);
                          }}
                          aria-label={`Delete ${z.label}`}
                          title={`Remove ${z.label}`}
                          className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-sm hover:bg-white/25 text-white/90 hover:text-white leading-none"
                        >
                          <X className="w-2.5 h-2.5" />
                        </button>
                      </div>

                      {/* 4 Edge-slide midpoint pills — pull an entire side in 1 quick drag */}
                      {!drawMode &&
                        !tapMode &&
                        !splitMode &&
                        edgeMids.map(({ edge, pt, horizontal }) => (
                          <button
                            key={edge}
                            type="button"
                            onPointerDown={(e) => handleEdgePointerDown(e, z.id, edge)}
                            aria-label={`Slide ${z.label} ${edge} edge`}
                            title={`Slide entire ${edge} edge`}
                            className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full bg-white dark:bg-[#111827] border shadow-xs touch-none flex items-center justify-center ${
                              horizontal ? 'w-7 h-3.5 cursor-ns-resize' : 'w-3.5 h-7 cursor-ew-resize'
                            }`}
                            style={{
                              left: `${pt.x * 100}%`,
                              top: `${pt.y * 100}%`,
                              borderColor: st.handle,
                            }}
                          >
                            <span
                              className={`rounded-full ${horizontal ? 'w-3.5 h-0.5' : 'w-0.5 h-3.5'}`}
                              style={{ backgroundColor: st.handle }}
                            />
                          </button>
                        ))}

                      {/* 4 Independent Corner Handles with generous 32px invisible touch area */}
                      {!drawMode &&
                        !tapMode &&
                        !splitMode &&
                        ([0, 1, 2, 3] as const).map((cornerIdx) => {
                          const pt = z.corners[cornerIdx];
                          const cornerNames = ['Top-Left', 'Top-Right', 'Bottom-Right', 'Bottom-Left'];
                          return (
                            <button
                              key={cornerIdx}
                              type="button"
                              onPointerDown={(e) => handleCornerPointerDown(e, z.id, cornerIdx)}
                              aria-label={`${z.label} corner ${cornerNames[cornerIdx]}`}
                              title={`Drag ${cornerNames[cornerIdx]} corner freely`}
                              className="absolute -translate-x-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center cursor-grab active:cursor-grabbing touch-none"
                              style={{
                                left: `${pt.x * 100}%`,
                                top: `${pt.y * 100}%`,
                              }}
                            >
                              <span
                                className={`rounded-full border-2 border-white shadow-sm ${
                                  isSelected ? 'w-4 h-4' : 'w-3.5 h-3.5'
                                }`}
                                style={{ backgroundColor: st.handle }}
                              />
                            </button>
                          );
                        })}
                    </React.Fragment>
                  );
                })}

                {/* Live magnified loupe updated imperatively at 60fps during corner drags */}
                <div
                  ref={loupeWrapRef}
                  className="pointer-events-none absolute z-30 rounded-full overflow-hidden border-2 border-blue-700 shadow-lg bg-white dark:bg-[#111827]"
                  style={{ display: 'none', width: 104, height: 104 }}
                >
                  <canvas ref={loupeCanvasRef} className="block w-full h-full" />
                </div>
              </div>
            </div>
          )}

          {isDraggingFile && (
            <div className="absolute inset-0 bg-blue-600/10 flex items-center justify-center pointer-events-none">
              <span className="px-4 py-2 text-sm font-semibold text-blue-900 dark:text-blue-200 bg-white dark:bg-[#111827] border border-blue-200 dark:border-blue-800/70 rounded-lg shadow-sm">
                Drop full log sheet photo here
              </span>
            </div>
          )}
        </div>

        {/* Ready-to-extract selections summary directly below the photo */}
        {scanMode === 'logsheet' && zones.length > 0 && (
          <div className="px-3.5 sm:px-4 py-2.5 border-t border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/60 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                Selections Ready ({zones.length})
              </span>
              <button
                type="button"
                onClick={() => setFullScreenOpen(true)}
                className="font-semibold text-blue-700 dark:text-cyan-400 hover:underline whitespace-nowrap"
              >
                Edit Full-Screen
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {zones.map((z) => (
                <button
                  key={z.id}
                  type="button"
                  onClick={() => setFullScreenOpen(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 hover:border-blue-400 dark:hover:border-cyan-500 max-w-full"
                >
                  <span className="font-semibold truncate max-w-[140px]">{z.label}</span>
                  <span className="text-[10px] font-mono text-blue-700 dark:text-cyan-300 shrink-0">
                    {z.type === 'time' ? 'Time' : formatPhaseBadge(z)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="px-4 py-2.5 border-t border-slate-100 dark:border-slate-800 bg-white dark:bg-[#111827] text-xs text-slate-500 dark:text-slate-400">
          {splitMode ? (
            <span className="text-amber-800 dark:text-amber-300 font-medium">
              Click anywhere inside a selected area to split it along the tilted column line into 2 separate areas. Click <strong>Split</strong> again when done.
            </span>
          ) : tapMode ? (
            <span className="text-blue-700 dark:text-cyan-400 font-medium">
              Tap corner {tapPoints.length + 1} of 4 directly on the photo (1: Top-Left → 2: Top-Right → 3: Bottom-Right → 4: Bottom-Left).
            </span>
          ) : drawMode ? (
            <span className="text-blue-700 dark:text-cyan-400 font-medium">
              Drag over the area — afterwards split it into separate feeders or delete any unwanted column using ×.
            </span>
          ) : (
            <span>
              Tap <strong>Full-Screen</strong> (or upload a photo) to pinch-zoom, slide the scissors line to split left/right, rename selections &amp; choose 1–3 phases.
            </span>
          )}
        </div>

        {imageSrc && (
          <FullScreenZoneEditor
            open={fullScreenOpen}
            imageSrc={imageSrc}
            rotation={rotation}
            fineTilt={fineTilt}
            enhanceContrast={enhanceContrast}
            zones={zones}
            rules={rules}
            onZonesChange={onZonesChange}
            onRotationChange={setRotation}
            onEnhanceContrastChange={setEnhanceContrast}
            onClose={() => setFullScreenOpen(false)}
          />
        )}
      </div>
    );
  },
);
