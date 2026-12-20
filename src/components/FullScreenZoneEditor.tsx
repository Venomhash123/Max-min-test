import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronUp,
  Contrast,
  Layers,
  Move,
  Plus,
  RotateCw,
  Scissors,
  Square,
  Tag,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { NormPoint, PhaseMode, QuadCorners, ScanZone } from '../types';
import {
  findSplitUInQuad,
  getQuadCenter,
  getSubQuad,
  lerpPoint,
  normalizeQuadCorners,
  rectToCorners,
} from '../utils/zoneCanvas';
import { DEFAULT_RULES, type AppRules, type SelectionPresetRule } from '../utils/rules';

interface FullScreenZoneEditorProps {
  open: boolean;
  imageSrc: string;
  rotation: number;
  fineTilt: number;
  enhanceContrast: boolean;
  zones: ScanZone[];
  rules?: AppRules;
  onZonesChange: (zones: ScanZone[]) => void;
  onRotationChange: (nextRotation: number) => void;
  onEnhanceContrastChange: (next: boolean) => void;
  onClose: () => void;
}

type OpenMenu = 'split' | 'name' | 'phase' | null;
type EdgeSide = 'top' | 'right' | 'bottom' | 'left';

interface ViewState {
  zoom: number;
  panX: number;
  panY: number;
}

type ActiveDrag =
  | { kind: 'corner'; zoneId: string; cornerIdx: 0 | 1 | 2 | 3; pointerId: number }
  | {
      kind: 'edge';
      zoneId: string;
      side: EdgeSide;
      startPt: NormPoint;
      startCorners: QuadCorners;
      pointerId: number;
    }
  | {
      kind: 'move';
      zoneId: string;
      startPt: NormPoint;
      startCorners: QuadCorners;
      pointerId: number;
    }
  | { kind: 'scissor'; pointerId: number }
  | {
      kind: 'pan';
      startX: number;
      startY: number;
      startPanX: number;
      startPanY: number;
      pointerId: number;
    }
  | null;

const MIN_ZOOM = 1;
const MAX_ZOOM = 6;
const FIT_PAD = 10;
const EDGE_OVERSCROLL = 32; // Breathing room so edge/corner dots remain easy to grab at max scroll
const MIN_SPAN = 0.03;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function getZonePhaseCount(z: ScanZone): 1 | 2 | 3 {
  if (z.phaseCount === 2) return 2;
  if (z.phaseCount === 3) return 3;
  if (z.phaseMode === 'three_fast' || z.phaseMode === 'three_all' || z.isThreePhase) return 3;
  return 1;
}

function getZonePhaseLabel(z: ScanZone): string {
  const pc = getZonePhaseCount(z);
  if (pc === 1) return '1 Phase';
  if (pc === 2) return '2 Phase';
  return z.phaseMode === 'three_all' ? '3 Ph All' : '3 Phase';
}

function makeDefaultLabel(zones: ScanZone[], prefix = 'Selection'): string {
  const cleanPrefix = prefix.trim() || 'Selection';
  const existingNums = new Set<number>();
  const re = new RegExp(`^${cleanPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+(\\d+)$`, 'i');
  for (const z of zones) {
    const m = z.label.trim().match(re);
    if (m) existingNums.add(Number(m[1]));
  }
  let n = 1;
  while (existingNums.has(n)) n += 1;
  return `${cleanPrefix} ${n}`;
}

function pointsAttr(q: QuadCorners): string {
  return q.map((p) => `${(p.x * 100).toFixed(2)},${(p.y * 100).toFixed(2)}`).join(' ');
}

function getQuadXRange(q: QuadCorners): { minX: number; maxX: number; minY: number; maxY: number } {
  const xs = q.map((c) => c.x);
  const ys = q.map((c) => c.y);
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  };
}

function midpoint(a: NormPoint, b: NormPoint): NormPoint {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function computeBaseSize(
  vpW: number,
  vpH: number,
  imgW: number,
  imgH: number,
): { w: number; h: number } {
  const safeVpW = Math.max(120, vpW - FIT_PAD * 2);
  const safeVpH = Math.max(120, vpH - FIT_PAD * 2);
  const aspect = Math.max(0.05, imgW / Math.max(1, imgH));
  let w = safeVpW;
  let h = w / aspect;
  if (h > safeVpH) {
    h = safeVpH;
    w = h * aspect;
  }
  return { w: Math.max(80, w), h: Math.max(80, h) };
}

function clampViewState(
  nextZoom: number,
  rawPanX: number,
  rawPanY: number,
  baseW: number,
  baseH: number,
  vpW: number,
  vpH: number,
): ViewState {
  const zoom = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM);
  const sw = baseW * zoom;
  const sh = baseH * zoom;

  const panX =
    sw <= vpW
      ? (vpW - sw) / 2
      : clamp(rawPanX, vpW - sw - EDGE_OVERSCROLL, EDGE_OVERSCROLL);

  const panY =
    sh <= vpH
      ? (vpH - sh) / 2
      : clamp(rawPanY, vpH - sh - EDGE_OVERSCROLL, EDGE_OVERSCROLL);

  return { zoom, panX, panY };
}

function cloneZones(list: ScanZone[]): ScanZone[] {
  return list.map((z) => ({
    ...z,
    corners: z.corners.map((c) => ({ ...c })) as QuadCorners,
  }));
}

export function FullScreenZoneEditor({
  open,
  imageSrc,
  rotation,
  fineTilt,
  enhanceContrast,
  zones,
  rules = DEFAULT_RULES,
  onZonesChange,
  onRotationChange,
  onEnhanceContrastChange,
  onClose,
}: FullScreenZoneEditorProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  const [imgReady, setImgReady] = useState(false);
  const [imgSize, setImgSize] = useState<{ w: number; h: number }>({ w: 800, h: 1100 });
  const [vpSize, setVpSize] = useState<{ w: number; h: number }>({ w: 360, h: 640 });
  const [view, setView] = useState<ViewState>({ zoom: 1, panX: 0, panY: 0 });
  const [scissorX, setScissorX] = useState<number>(0.5);
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(zones[0]?.id ?? null);
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const [draftRename, setDraftRename] = useState<string>('');
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Local zones buffer for zero-lag 60fps dragging; committed to parent on pointerup
  const [localZones, setLocalZones] = useState<ScanZone[]>(zones);
  const localZonesRef = useRef<ScanZone[]>(zones);
  const isDraggingZoneRef = useRef(false);

  // Keep latest layout/view in refs for smooth multi-touch event handlers
  const viewRef = useRef<ViewState>(view);
  const vpSizeRef = useRef(vpSize);
  const baseSize = computeBaseSize(vpSize.w, vpSize.h, imgSize.w, imgSize.h);
  const baseSizeRef = useRef(baseSize);

  viewRef.current = view;
  vpSizeRef.current = vpSize;
  baseSizeRef.current = baseSize;

  // Sync local zones from parent when NOT actively dragging
  useEffect(() => {
    if (!isDraggingZoneRef.current) {
      localZonesRef.current = zones;
      setLocalZones(zones);
    }
  }, [zones]);

  const activeDragRef = useRef<ActiveDrag>(null);
  const touchPointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{
    startDist: number;
    startZoom: number;
    anchorImgX: number;
    anchorImgY: number;
  } | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((cur) => (cur === msg ? null : cur));
    }, 1800);
  }, []);

  const commitView = useCallback((next: ViewState) => {
    viewRef.current = next;
    setView(next);
  }, []);

  const resetViewToFit = useCallback(
    (vpW: number, vpH: number, iW: number, iH: number) => {
      const b = computeBaseSize(vpW, vpH, iW, iH);
      const fitted = clampViewState(1, (vpW - b.w) / 2, (vpH - b.h) / 2, b.w, b.h, vpW, vpH);
      commitView(fitted);
    },
    [commitView],
  );

  // Observe viewport size (handles rotation, resize, mobile chrome toolbar hide/show)
  useEffect(() => {
    if (!open) return;
    const el = viewportRef.current;
    if (!el) return;

    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setVpSize({ w: rect.width, h: rect.height });
      }
    };
    measure();

    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('orientationchange', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('orientationchange', measure);
    };
  }, [open]);

  // Re-clamp pan cleanly whenever viewport size or image dimensions change
  useEffect(() => {
    if (!open || !imgReady) return;
    const b = computeBaseSize(vpSize.w, vpSize.h, imgSize.w, imgSize.h);
    const cur = viewRef.current;
    if (cur.zoom <= 1.001) {
      resetViewToFit(vpSize.w, vpSize.h, imgSize.w, imgSize.h);
    } else {
      commitView(clampViewState(cur.zoom, cur.panX, cur.panY, b.w, b.h, vpSize.w, vpSize.h));
    }
  }, [open, imgReady, vpSize.w, vpSize.h, imgSize.w, imgSize.h, commitView, resetViewToFit]);

  // Load image whenever opened or src changes
  useEffect(() => {
    if (!open) return;
    setImgReady(false);
    setOpenMenu(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      imgRef.current = img;
      setImgReady(true);
    };
    img.src = imageSrc;
  }, [open, imageSrc]);

  // Draw crisp preview bitmap onto canvas respecting 90° rotation
  useEffect(() => {
    if (!open || !imgReady || !imgRef.current || !canvasRef.current) return;
    const img = imgRef.current;
    const swap = rotation === 90 || rotation === 270;
    const natW = swap ? img.naturalHeight : img.naturalWidth;
    const natH = swap ? img.naturalWidth : img.naturalHeight;
    const scale = Math.min(1, 1600 / Math.max(natW, natH));
    const drawW = Math.max(1, Math.round(natW * scale));
    const drawH = Math.max(1, Math.round(natH * scale));
    setImgSize({ w: drawW, h: drawH });

    const canvas = canvasRef.current;
    canvas.width = drawW;
    canvas.height = drawH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, drawW, drawH);
    ctx.translate(drawW / 2, drawH / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    const imgW = swap ? drawH : drawW;
    const imgH = swap ? drawW : drawH;
    ctx.drawImage(img, -imgW / 2, -imgH / 2, imgW, imgH);
    ctx.restore();

    const vp = viewportRef.current?.getBoundingClientRect();
    if (vp && vp.width > 0 && vp.height > 0) {
      resetViewToFit(vp.width, vp.height, drawW, drawH);
    }
  }, [open, imgReady, rotation, resetViewToFit]);

  // Keep selected zone valid and sync rename draft
  useEffect(() => {
    if (!open) return;
    if (localZones.length === 0) {
      setSelectedZoneId(null);
      setDraftRename('');
      if (openMenu === 'name' || openMenu === 'phase') setOpenMenu(null);
      return;
    }
    const found = localZones.find((z) => z.id === selectedZoneId) ?? localZones[0];
    if (found.id !== selectedZoneId) setSelectedZoneId(found.id);
    setDraftRename(found.label);
  }, [open, localZones, selectedZoneId, openMenu]);

  // Lock page scroll while full-screen editor is open
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  // Zoom keeping a specific viewport-client coordinate anchored directly under cursor/fingers
  const zoomAtClientPoint = useCallback(
    (clientX: number, clientY: number, targetZoom: number) => {
      const vpRect = viewportRef.current?.getBoundingClientRect();
      if (!vpRect) return;
      const cur = viewRef.current;
      const b = baseSizeRef.current;
      const focusX = clientX - vpRect.left;
      const focusY = clientY - vpRect.top;
      const imgX = (focusX - cur.panX) / cur.zoom;
      const imgY = (focusY - cur.panY) / cur.zoom;
      const nextZoom = clamp(targetZoom, MIN_ZOOM, MAX_ZOOM);
      const rawPanX = focusX - imgX * nextZoom;
      const rawPanY = focusY - imgY * nextZoom;
      commitView(clampViewState(nextZoom, rawPanX, rawPanY, b.w, b.h, vpRect.width, vpRect.height));
    },
    [commitView],
  );

  // Desktop mouse wheel zoom centered on cursor
  useEffect(() => {
    if (!open) return;
    const el = viewportRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
      zoomAtClientPoint(e.clientX, e.clientY, viewRef.current.zoom * factor);
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [open, zoomAtClientPoint]);

  const activeZone = localZones.find((z) => z.id === selectedZoneId) ?? localZones[0] ?? null;
  const presets: SelectionPresetRule[] = rules.selectionPresets ?? [];
  const labelPrefix = rules.autoLabelPrefix?.trim() || 'Selection';

  // Exact analytical inverse from screen client coords to normalized [0..1] image coords
  const getStageNorm = (clientX: number, clientY: number): NormPoint => {
    const vpRect = viewportRef.current?.getBoundingClientRect();
    const cur = viewRef.current;
    const b = baseSizeRef.current;
    if (vpRect && b.w > 0 && b.h > 0 && cur.zoom > 0) {
      const x = (clientX - vpRect.left - cur.panX) / (b.w * cur.zoom);
      const y = (clientY - vpRect.top - cur.panY) / (b.h * cur.zoom);
      return { x: clamp(x, 0, 1), y: clamp(y, 0, 1) };
    }
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return { x: 0.5, y: 0.5 };
    return {
      x: clamp((clientX - rect.left) / rect.width, 0, 1),
      y: clamp((clientY - rect.top) / rect.height, 0, 1),
    };
  };

  const updateLocalZones = (next: ScanZone[]) => {
    localZonesRef.current = next;
    setLocalZones(next);
  };

  const commitZonesToParent = (next: ScanZone[]) => {
    const normalized = next.map((z) => ({ ...z, corners: normalizeQuadCorners(z.corners) }));
    localZonesRef.current = normalized;
    setLocalZones(normalized);
    onZonesChange(normalized);
  };

  // Capture-phase touch tracking ensures 2-finger pinch ALWAYS works even if finger 1 landed on a dot/scissor
  const handleViewportPointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'touch') return;
    touchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touchPointersRef.current.size === 2) {
      // Cancel any single-finger drag cleanly and lock onto exact midpoint under fingers
      if (isDraggingZoneRef.current) {
        isDraggingZoneRef.current = false;
        commitZonesToParent(localZonesRef.current);
      }
      activeDragRef.current = null;
      const vpRect = viewportRef.current?.getBoundingClientRect();
      if (!vpRect) return;
      const pts = Array.from(touchPointersRef.current.values());
      const dist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const midX = (pts[0].x + pts[1].x) / 2 - vpRect.left;
      const midY = (pts[0].y + pts[1].y) / 2 - vpRect.top;
      const cur = viewRef.current;
      pinchRef.current = {
        startDist: dist,
        startZoom: cur.zoom,
        anchorImgX: (midX - cur.panX) / cur.zoom,
        anchorImgY: (midY - cur.panY) / cur.zoom,
      };
    }
  };

  // Start 1-finger pan when user drags empty photo area
  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (openMenu) setOpenMenu(null);
    if (touchPointersRef.current.size >= 2) return;
    if (activeDragRef.current) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    const cur = viewRef.current;
    activeDragRef.current = {
      kind: 'pan',
      startX: e.clientX,
      startY: e.clientY,
      startPanX: cur.panX,
      startPanY: cur.panY,
      pointerId: e.pointerId,
    };
  };

  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch' && touchPointersRef.current.has(e.pointerId)) {
      touchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      // TRUE focal-point 2-finger pinch zoom + simultaneous 2-finger pan
      if (touchPointersRef.current.size === 2 && pinchRef.current) {
        e.preventDefault();
        const vpRect = viewportRef.current?.getBoundingClientRect();
        if (!vpRect) return;
        const pts = Array.from(touchPointersRef.current.values());
        const dist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        const curMidX = (pts[0].x + pts[1].x) / 2 - vpRect.left;
        const curMidY = (pts[0].y + pts[1].y) / 2 - vpRect.top;

        const nextZoom = clamp(
          pinchRef.current.startZoom * (dist / pinchRef.current.startDist),
          MIN_ZOOM,
          MAX_ZOOM,
        );
        const rawPanX = curMidX - pinchRef.current.anchorImgX * nextZoom;
        const rawPanY = curMidY - pinchRef.current.anchorImgY * nextZoom;
        const b = baseSizeRef.current;
        commitView(clampViewState(nextZoom, rawPanX, rawPanY, b.w, b.h, vpRect.width, vpRect.height));
        return;
      }
    }

    const drag = activeDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.preventDefault();

    if (drag.kind === 'pan') {
      const vp = vpSizeRef.current;
      const b = baseSizeRef.current;
      const cur = viewRef.current;
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      commitView(
        clampViewState(
          cur.zoom,
          drag.startPanX + dx,
          drag.startPanY + dy,
          b.w,
          b.h,
          vp.w,
          vp.h,
        ),
      );
      return;
    }

    const pt = getStageNorm(e.clientX, e.clientY);

    if (drag.kind === 'scissor') {
      setScissorX(clamp(pt.x, 0.02, 0.98));
      return;
    }

    if (drag.kind === 'corner') {
      updateLocalZones(
        localZonesRef.current.map((z) => {
          if (z.id !== drag.zoneId) return z;
          const nextCorners = z.corners.map((c) => ({ ...c })) as QuadCorners;
          nextCorners[drag.cornerIdx] = pt;
          return { ...z, corners: nextCorners };
        }),
      );
      return;
    }

    if (drag.kind === 'edge') {
      const sc = drag.startCorners;
      const dx = pt.x - drag.startPt.x;
      const dy = pt.y - drag.startPt.y;
      const nextCorners = sc.map((c) => ({ ...c })) as QuadCorners;

      if (drag.side === 'top') {
        const minDy = Math.max(-sc[0].y, -sc[1].y);
        const maxDy = Math.min(
          1 - sc[0].y,
          1 - sc[1].y,
          sc[3].y - sc[0].y - MIN_SPAN,
          sc[2].y - sc[1].y - MIN_SPAN,
        );
        const sdy = clamp(dy, minDy, Math.max(minDy, maxDy));
        nextCorners[0] = { x: sc[0].x, y: sc[0].y + sdy };
        nextCorners[1] = { x: sc[1].x, y: sc[1].y + sdy };
      } else if (drag.side === 'bottom') {
        const minDy = Math.max(
          -sc[3].y,
          -sc[2].y,
          sc[0].y - sc[3].y + MIN_SPAN,
          sc[1].y - sc[2].y + MIN_SPAN,
        );
        const maxDy = Math.min(1 - sc[3].y, 1 - sc[2].y);
        const sdy = clamp(dy, Math.min(minDy, maxDy), maxDy);
        nextCorners[2] = { x: sc[2].x, y: sc[2].y + sdy };
        nextCorners[3] = { x: sc[3].x, y: sc[3].y + sdy };
      } else if (drag.side === 'left') {
        const minDx = Math.max(-sc[0].x, -sc[3].x);
        const maxDx = Math.min(
          1 - sc[0].x,
          1 - sc[3].x,
          sc[1].x - sc[0].x - MIN_SPAN,
          sc[2].x - sc[3].x - MIN_SPAN,
        );
        const sdx = clamp(dx, minDx, Math.max(minDx, maxDx));
        nextCorners[0] = { x: sc[0].x + sdx, y: sc[0].y };
        nextCorners[3] = { x: sc[3].x + sdx, y: sc[3].y };
      } else if (drag.side === 'right') {
        const minDx = Math.max(
          -sc[1].x,
          -sc[2].x,
          sc[0].x - sc[1].x + MIN_SPAN,
          sc[3].x - sc[2].x + MIN_SPAN,
        );
        const maxDx = Math.min(1 - sc[1].x, 1 - sc[2].x);
        const sdx = clamp(dx, Math.min(minDx, maxDx), maxDx);
        nextCorners[1] = { x: sc[1].x + sdx, y: sc[1].y };
        nextCorners[2] = { x: sc[2].x + sdx, y: sc[2].y };
      }

      updateLocalZones(
        localZonesRef.current.map((z) =>
          z.id === drag.zoneId ? { ...z, corners: nextCorners } : z,
        ),
      );
      return;
    }

    if (drag.kind === 'move') {
      const sc = drag.startCorners;
      const dx = pt.x - drag.startPt.x;
      const dy = pt.y - drag.startPt.y;
      const minDx = -Math.min(...sc.map((c) => c.x));
      const maxDx = 1 - Math.max(...sc.map((c) => c.x));
      const minDy = -Math.min(...sc.map((c) => c.y));
      const maxDy = 1 - Math.max(...sc.map((c) => c.y));
      const sdx = clamp(dx, minDx, maxDx);
      const sdy = clamp(dy, minDy, maxDy);
      const nextCorners = sc.map((c) => ({ x: c.x + sdx, y: c.y + sdy })) as QuadCorners;
      updateLocalZones(
        localZonesRef.current.map((z) =>
          z.id === drag.zoneId ? { ...z, corners: nextCorners } : z,
        ),
      );
    }
  };

  const handleViewportPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const wasPinching = touchPointersRef.current.size === 2;
    touchPointersRef.current.delete(e.pointerId);

    // If one finger lifts after pinch, smoothly transition the remaining finger into 1-finger pan
    if (wasPinching && touchPointersRef.current.size === 1) {
      pinchRef.current = null;
      const [remainId, remainPt] = Array.from(touchPointersRef.current.entries())[0];
      const cur = viewRef.current;
      activeDragRef.current = {
        kind: 'pan',
        startX: remainPt.x,
        startY: remainPt.y,
        startPanX: cur.panX,
        startPanY: cur.panY,
        pointerId: remainId,
      };
      return;
    }

    if (touchPointersRef.current.size < 2) {
      pinchRef.current = null;
    }

    const drag = activeDragRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      if (drag.kind === 'corner' || drag.kind === 'edge' || drag.kind === 'move') {
        isDraggingZoneRef.current = false;
        commitZonesToParent(localZonesRef.current);
      }
      activeDragRef.current = null;
    }
  };

  const startScissorDrag = (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    setOpenMenu(null);
    activeDragRef.current = { kind: 'scissor', pointerId: e.pointerId };
  };

  const startCornerDrag = (
    e: React.PointerEvent,
    zoneId: string,
    cornerIdx: 0 | 1 | 2 | 3,
  ) => {
    e.stopPropagation();
    e.preventDefault();
    setOpenMenu(null);
    setSelectedZoneId(zoneId);
    isDraggingZoneRef.current = true;
    activeDragRef.current = { kind: 'corner', zoneId, cornerIdx, pointerId: e.pointerId };
  };

  const startEdgeDrag = (e: React.PointerEvent, zone: ScanZone, side: EdgeSide) => {
    e.stopPropagation();
    e.preventDefault();
    setOpenMenu(null);
    setSelectedZoneId(zone.id);
    isDraggingZoneRef.current = true;
    activeDragRef.current = {
      kind: 'edge',
      zoneId: zone.id,
      side,
      startPt: getStageNorm(e.clientX, e.clientY),
      startCorners: cloneZones([zone])[0].corners,
      pointerId: e.pointerId,
    };
  };

  const startMoveDrag = (e: React.PointerEvent, zone: ScanZone) => {
    e.stopPropagation();
    e.preventDefault();
    setOpenMenu(null);
    setSelectedZoneId(zone.id);
    isDraggingZoneRef.current = true;
    activeDragRef.current = {
      kind: 'move',
      zoneId: zone.id,
      startPt: getStageNorm(e.clientX, e.clientY),
      startCorners: cloneZones([zone])[0].corners,
      pointerId: e.pointerId,
    };
  };

  // Make Selection Left / Right relative to the draggable vertical scissors line
  const handleMakeSelection = (side: 'left' | 'right') => {
    setOpenMenu(null);
    const sx = clamp(scissorX, 0.04, 0.96);
    const current = localZonesRef.current;

    const spanning = [...current].reverse().find((z) => {
      const r = getQuadXRange(normalizeQuadCorners(z.corners));
      return sx > r.minX + 0.03 && sx < r.maxX - 0.03;
    });

    if (spanning) {
      const clean = normalizeQuadCorners(spanning.corners);
      const midY = (clean[0].y + clean[1].y + clean[2].y + clean[3].y) / 4;
      const u = findSplitUInQuad({ x: sx, y: midY }, clean) ?? 0.5;
      const safeU = clamp(u, 0.06, 0.94);
      const now = Date.now();
      const newLabel = makeDefaultLabel(current, labelPrefix);
      const basePhase = getZonePhaseCount(spanning);

      if (side === 'left') {
        const leftZone: ScanZone = {
          id: `zone-${now}-l`,
          label: newLabel,
          type: 'data',
          corners: normalizeQuadCorners(getSubQuad(clean, 0, safeU, 0, 1)),
          isThreePhase: false,
          phaseMode: 'single',
          phaseCount: 1,
        };
        const rightZone: ScanZone = {
          ...spanning,
          corners: normalizeQuadCorners(getSubQuad(clean, safeU, 1, 0, 1)),
          phaseCount: basePhase,
        };
        const idx = current.findIndex((z) => z.id === spanning.id);
        const next = [...current.slice(0, idx), leftZone, rightZone, ...current.slice(idx + 1)];
        commitZonesToParent(next);
        setSelectedZoneId(leftZone.id);
        showToast(`${leftZone.label} created on Left`);
      } else {
        const leftZone: ScanZone = {
          ...spanning,
          corners: normalizeQuadCorners(getSubQuad(clean, 0, safeU, 0, 1)),
          phaseCount: basePhase,
        };
        const rightZone: ScanZone = {
          id: `zone-${now}-r`,
          label: newLabel,
          type: 'data',
          corners: normalizeQuadCorners(getSubQuad(clean, safeU, 1, 0, 1)),
          isThreePhase: false,
          phaseMode: 'single',
          phaseCount: 1,
        };
        const idx = current.findIndex((z) => z.id === spanning.id);
        const next = [...current.slice(0, idx), leftZone, rightZone, ...current.slice(idx + 1)];
        commitZonesToParent(next);
        setSelectedZoneId(rightZone.id);
        showToast(`${rightZone.label} created on Right`);
      }
      return;
    }

    const newLabel = makeDefaultLabel(current, labelPrefix);
    const x0 = side === 'left' ? 0.03 : sx;
    const w = side === 'left' ? Math.max(0.08, sx - 0.03) : Math.max(0.08, 0.97 - sx);
    const newZone: ScanZone = {
      id: `zone-${Date.now()}`,
      label: newLabel,
      type: 'data',
      corners: rectToCorners(x0, 0.04, Math.min(w, 0.97 - x0), 0.92),
      isThreePhase: false,
      phaseMode: 'single',
      phaseCount: 1,
    };
    commitZonesToParent([...current, newZone]);
    setSelectedZoneId(newZone.id);
    showToast(`${newZone.label} created on ${side === 'left' ? 'Left' : 'Right'}`);
  };

  const handleAddFullSheetBox = () => {
    setOpenMenu(null);
    const current = localZonesRef.current;
    const newZone: ScanZone = {
      id: `zone-${Date.now()}`,
      label: makeDefaultLabel(current, labelPrefix),
      type: 'data',
      corners: rectToCorners(0.04, 0.04, 0.92, 0.92),
      isThreePhase: false,
      phaseMode: 'single',
      phaseCount: 1,
    };
    commitZonesToParent([...current, newZone]);
    setSelectedZoneId(newZone.id);
    showToast(`${newZone.label} added`);
  };

  const handleStraightenActive = () => {
    setOpenMenu(null);
    if (!activeZone) return;
    const r = getQuadXRange(activeZone.corners);
    const nextCorners = rectToCorners(
      r.minX,
      r.minY,
      Math.max(MIN_SPAN, r.maxX - r.minX),
      Math.max(MIN_SPAN, r.maxY - r.minY),
    );
    commitZonesToParent(
      localZonesRef.current.map((z) =>
        z.id === activeZone.id ? { ...z, corners: nextCorners } : z,
      ),
    );
    showToast(`${activeZone.label} straightened`);
  };

  const handleDeleteActive = () => {
    setOpenMenu(null);
    if (!activeZone) return;
    const next = localZonesRef.current.filter((z) => z.id !== activeZone.id);
    commitZonesToParent(next);
    setSelectedZoneId(next[0]?.id ?? null);
    showToast(`${activeZone.label} deleted`);
  };

  const handleRenameActive = (nextName: string) => {
    setDraftRename(nextName);
    if (!activeZone) return;
    commitZonesToParent(
      localZonesRef.current.map((z) => (z.id === activeZone.id ? { ...z, label: nextName } : z)),
    );
  };

  const handleApplyPreset = (preset: SelectionPresetRule) => {
    if (!activeZone) return;
    const pm: PhaseMode = preset.phaseCount === 1 ? 'single' : 'three_fast';
    commitZonesToParent(
      localZonesRef.current.map((z) =>
        z.id === activeZone.id
          ? {
              ...z,
              label: preset.name,
              phaseCount: preset.phaseCount,
              phaseMode: pm,
              isThreePhase: preset.phaseCount >= 2,
            }
          : z,
      ),
    );
    setDraftRename(preset.name);
    setOpenMenu(null);
    showToast(`${preset.name} (${preset.phaseCount} Ph) applied`);
  };

  const handleSetPhase = (phaseCount: 1 | 2 | 3, allThree = false) => {
    if (!activeZone) return;
    const pm: PhaseMode =
      phaseCount === 1 ? 'single' : allThree ? 'three_all' : 'three_fast';
    commitZonesToParent(
      localZonesRef.current.map((z) =>
        z.id === activeZone.id
          ? {
              ...z,
              phaseCount,
              phaseMode: pm,
              isThreePhase: phaseCount >= 2 && !allThree,
            }
          : z,
      ),
    );
    setOpenMenu(null);
    showToast(`${activeZone.label}: ${allThree ? '3 Ph All' : `${phaseCount} Phase`}`);
  };

  if (!open) return null;

  // Constant screen-size multiplier so dots, edges, badges & scissors stay crisp at any zoom (1x–6x)
  const invScale = 1 / Math.max(1, view.zoom);
  const scaledHeight = baseSize.h * view.zoom;
  const visibleCenterY = clamp(
    (vpSize.h / 2 - view.panY) / Math.max(1, scaledHeight),
    0.08,
    0.92,
  );

  // Active zone 8-point + center handle geometry
  const activeEdges: Array<{ side: EdgeSide; pt: NormPoint; label: string; isHorizontal: boolean }> =
    activeZone
      ? [
          {
            side: 'top',
            pt: midpoint(activeZone.corners[0], activeZone.corners[1]),
            label: 'Drag top edge',
            isHorizontal: true,
          },
          {
            side: 'right',
            pt: midpoint(activeZone.corners[1], activeZone.corners[2]),
            label: 'Drag right edge',
            isHorizontal: false,
          },
          {
            side: 'bottom',
            pt: midpoint(activeZone.corners[2], activeZone.corners[3]),
            label: 'Drag bottom edge',
            isHorizontal: true,
          },
          {
            side: 'left',
            pt: midpoint(activeZone.corners[3], activeZone.corners[0]),
            label: 'Drag left edge',
            isHorizontal: false,
          },
        ]
      : [];

  const activeCenter = activeZone ? getQuadCenter(activeZone.corners) : null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950 text-white flex flex-col select-none overflow-hidden"
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Full-screen photo selection editor"
    >
      {/* Compact minimal top overlay controls — keeps ~90% screen for the photo */}
      <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-2 bg-slate-900/95 border-b border-slate-800 z-20">
        <div className="min-w-0 flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-slate-800 text-slate-200 hover:bg-slate-700 shrink-0"
            aria-label="Close full-screen editor"
          >
            <X className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <div className="text-xs font-semibold truncate">
              {activeZone ? `${activeZone.label} · ${getZonePhaseLabel(activeZone)}` : 'Photo Selection'}
            </div>
            <div className="text-[10px] text-slate-400 truncate">
              Pinch zoom · Drag photo · 4 corners + 4 sides + move
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              const vp = viewportRef.current?.getBoundingClientRect();
              if (!vp) return;
              zoomAtClientPoint(vp.left + vp.width / 2, vp.top + vp.height / 2, view.zoom - 0.6);
            }}
            className="w-8 h-8 rounded-lg bg-slate-800 text-slate-200 flex items-center justify-center hover:bg-slate-700"
            aria-label="Zoom out"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => resetViewToFit(vpSize.w, vpSize.h, imgSize.w, imgSize.h)}
            className="px-2 h-8 rounded-lg bg-slate-800 text-[11px] font-mono text-amber-300"
            title="Reset zoom & pan"
          >
            {view.zoom.toFixed(1)}×
          </button>
          <button
            type="button"
            onClick={() => {
              const vp = viewportRef.current?.getBoundingClientRect();
              if (!vp) return;
              zoomAtClientPoint(vp.left + vp.width / 2, vp.top + vp.height / 2, view.zoom + 0.6);
            }}
            className="w-8 h-8 rounded-lg bg-slate-800 text-slate-200 flex items-center justify-center hover:bg-slate-700"
            aria-label="Zoom in"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* True Focal-Point Pinch-Zoom & Edge-to-Edge Pannable Photo Viewport */}
      <div
        ref={viewportRef}
        onPointerDownCapture={handleViewportPointerDownCapture}
        onPointerDown={handleViewportPointerDown}
        onPointerMove={handleViewportPointerMove}
        onPointerUp={handleViewportPointerUp}
        onPointerCancel={handleViewportPointerUp}
        className="relative flex-1 min-h-0 overflow-hidden bg-black touch-none cursor-grab active:cursor-grabbing"
        style={{ touchAction: 'none' }}
      >
        {!imgReady ? (
          <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-400">
            Loading full-screen photo…
          </div>
        ) : (
          <div
            ref={stageRef}
            className="absolute top-0 left-0 bg-white will-change-transform"
            style={{
              width: `${baseSize.w}px`,
              height: `${baseSize.h}px`,
              transformOrigin: '0 0',
              transform: `translate3d(${view.panX}px, ${view.panY}px, 0) scale(${view.zoom})`,
              touchAction: 'none',
            }}
          >
            <canvas
              ref={canvasRef}
              className="block w-full h-full pointer-events-none"
              style={{
                transform: fineTilt !== 0 ? `rotate(${fineTilt}deg)` : undefined,
                filter: enhanceContrast ? 'grayscale(100%) contrast(1.45) brightness(1.06)' : undefined,
              }}
            />

            {/* SVG polygons + live backup-phase dividers + vertical dotted scissor line */}
            <svg
              className="absolute inset-0 w-full h-full pointer-events-none overflow-visible"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
            >
              {localZones.map((z) => {
                const isSelected = z.id === activeZone?.id;
                const pc = getZonePhaseCount(z);
                const showBackup = pc >= 2 && z.phaseMode !== 'three_all';
                const ratio =
                  pc === 2 ? 0.5 : Math.max(0.15, Math.min(1, rules.threePhaseSliceRatio || 1 / 3));
                const backupQuad = showBackup ? getSubQuad(z.corners, ratio, 1, 0, 1) : null;
                const divTop = showBackup ? lerpPoint(z.corners[0], z.corners[1], ratio) : null;
                const divBot = showBackup ? lerpPoint(z.corners[3], z.corners[2], ratio) : null;

                return (
                  <g key={z.id}>
                    <polygon
                      points={pointsAttr(z.corners)}
                      fill={isSelected ? 'rgba(14, 165, 233, 0.14)' : 'rgba(15, 23, 42, 0.08)'}
                      stroke={isSelected ? '#38BDF8' : '#60A5FA'}
                      strokeWidth={isSelected ? '2.2' : '1.4'}
                      strokeDasharray={isSelected ? undefined : '4 3'}
                      vectorEffect="non-scaling-stroke"
                    />
                    {backupQuad && divTop && divBot && (
                      <>
                        <polygon points={pointsAttr(backupQuad)} fill="rgba(245, 158, 11, 0.15)" />
                        <line
                          x1={divTop.x * 100}
                          y1={divTop.y * 100}
                          x2={divBot.x * 100}
                          y2={divBot.y * 100}
                          stroke="#F59E0B"
                          strokeWidth="1.5"
                          strokeDasharray="3 2"
                          vectorEffect="non-scaling-stroke"
                        />
                      </>
                    )}
                  </g>
                );
              })}

              {/* Full-photo vertical dotted split line attached to scissors */}
              <line
                x1={scissorX * 100}
                y1={0}
                x2={scissorX * 100}
                y2={100}
                stroke="#F59E0B"
                strokeWidth="2.2"
                strokeDasharray="4 3"
                vectorEffect="non-scaling-stroke"
              />
            </svg>

            {/* Selection name badges (tap to activate that selection; constant screen size) */}
            {localZones.map((z) => {
              const isSelected = z.id === activeZone?.id;
              const lp = z.corners[0];
              return (
                <button
                  key={`lbl-${z.id}`}
                  type="button"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setSelectedZoneId(z.id);
                    setOpenMenu(null);
                  }}
                  style={{
                    left: `${clamp(lp.x, 0.01, 0.92) * 100}%`,
                    top: `${clamp(lp.y, 0.02, 0.96) * 100}%`,
                    transform: `translate(0, -100%) scale(${invScale})`,
                    transformOrigin: 'left bottom',
                  }}
                  className={`absolute px-2 py-0.5 text-[11px] font-semibold rounded-t shadow-md whitespace-nowrap z-10 ${
                    isSelected ? 'bg-sky-500 text-slate-950' : 'bg-slate-900/90 text-slate-100 border border-slate-600'
                  }`}
                >
                  {z.label} · {getZonePhaseCount(z)}P
                </button>
              );
            })}

            {/* Inactive zone subtle corner dots (tap any to switch active selection) */}
            {localZones
              .filter((z) => z.id !== activeZone?.id)
              .map((z) =>
                ([0, 1, 2, 3] as const).map((idx) => {
                  const pt = z.corners[idx];
                  return (
                    <button
                      key={`ic-${z.id}-${idx}`}
                      type="button"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setSelectedZoneId(z.id);
                      }}
                      aria-label={`Select ${z.label}`}
                      style={{
                        left: `${pt.x * 100}%`,
                        top: `${pt.y * 100}%`,
                        transform: `translate(-50%, -50%) scale(${invScale})`,
                      }}
                      className="absolute w-7 h-7 flex items-center justify-center z-10 touch-none"
                    >
                      <span className="w-3 h-3 rounded-full bg-blue-400/75 border border-white/80 shadow" />
                    </button>
                  );
                }),
              )}

            {/* ACTIVE SELECTION: 4 Corner Dots (TL, TR, BR, BL) — crisp constant size at any zoom */}
            {activeZone &&
              ([0, 1, 2, 3] as const).map((cornerIdx) => {
                const pt = activeZone.corners[cornerIdx];
                return (
                  <button
                    key={`c-${activeZone.id}-${cornerIdx}`}
                    type="button"
                    onPointerDown={(e) => startCornerDrag(e, activeZone.id, cornerIdx)}
                    aria-label={`Adjust corner ${cornerIdx + 1} of ${activeZone.label}`}
                    style={{
                      left: `${pt.x * 100}%`,
                      top: `${pt.y * 100}%`,
                      transform: `translate(-50%, -50%) scale(${invScale})`,
                    }}
                    className="absolute w-11 h-11 flex items-center justify-center z-30 touch-none cursor-move"
                  >
                    <span className="w-5 h-5 rounded-full bg-sky-400 border-[2.5px] border-white shadow-[0_0_0_2px_rgba(2,6,23,0.75)] flex items-center justify-center">
                      <span className="w-1.5 h-1.5 rounded-full bg-slate-950" />
                    </span>
                  </button>
                );
              })}

            {/* ACTIVE SELECTION: 4 Edge Midpoint Handles (Top, Right, Bottom, Left) */}
            {activeZone &&
              activeEdges.map((edge) => (
                <button
                  key={`e-${activeZone.id}-${edge.side}`}
                  type="button"
                  onPointerDown={(e) => startEdgeDrag(e, activeZone, edge.side)}
                  aria-label={`${edge.label} of ${activeZone.label}`}
                  style={{
                    left: `${edge.pt.x * 100}%`,
                    top: `${edge.pt.y * 100}%`,
                    transform: `translate(-50%, -50%) scale(${invScale})`,
                  }}
                  className={`absolute w-11 h-11 flex items-center justify-center z-20 touch-none ${
                    edge.isHorizontal ? 'cursor-ns-resize' : 'cursor-ew-resize'
                  }`}
                >
                  <span
                    className={`rounded-full bg-amber-400 border-2 border-white shadow-[0_0_0_1.5px_rgba(2,6,23,0.7)] ${
                      edge.isHorizontal ? 'w-7 h-3' : 'w-3 h-7'
                    }`}
                  />
                </button>
              ))}

            {/* ACTIVE SELECTION: Center Move Grip (shift entire selection smoothly) */}
            {activeZone && activeCenter && (
              <button
                type="button"
                onPointerDown={(e) => startMoveDrag(e, activeZone)}
                aria-label={`Move entire ${activeZone.label} selection`}
                style={{
                  left: `${activeCenter.x * 100}%`,
                  top: `${activeCenter.y * 100}%`,
                  transform: `translate(-50%, -50%) scale(${invScale})`,
                }}
                className="absolute w-10 h-10 rounded-full bg-slate-950/75 border-2 border-sky-300 text-sky-200 shadow-lg flex items-center justify-center z-20 touch-none cursor-grab active:cursor-grabbing"
              >
                <Move className="w-4 h-4" />
              </button>
            )}

            {/* Draggable Scissors Handle — tracks visible vertical center when zoomed so it's ALWAYS grabbable */}
            <button
              type="button"
              onPointerDown={startScissorDrag}
              aria-label="Drag scissors split line left or right"
              style={{
                left: `${scissorX * 100}%`,
                top: `${(view.zoom > 1.25 ? visibleCenterY : 0.14) * 100}%`,
                transform: `translate(-50%, -50%) scale(${invScale})`,
              }}
              className="absolute w-11 h-11 rounded-full bg-amber-500 text-slate-950 border-2 border-white shadow-xl flex items-center justify-center z-40 touch-none cursor-ew-resize"
            >
              <Scissors className="w-5 h-5" />
            </button>
            {view.zoom <= 1.25 && (
              <button
                type="button"
                onPointerDown={startScissorDrag}
                aria-label="Drag scissors split line left or right"
                style={{
                  left: `${scissorX * 100}%`,
                  top: '86%',
                  transform: `translate(-50%, -50%) scale(${invScale})`,
                }}
                className="absolute w-9 h-9 rounded-full bg-amber-500/95 text-slate-950 border-2 border-white shadow-xl flex items-center justify-center z-40 touch-none cursor-ew-resize"
              >
                <Scissors className="w-4 h-4" />
              </button>
            )}
          </div>
        )}

        {/* Quick toast feedback */}
        {toastMsg && (
          <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 px-3 py-1.5 rounded-lg bg-slate-900/95 border border-amber-400/50 text-xs font-medium text-amber-200 shadow-lg pointer-events-none">
            {toastMsg}
          </div>
        )}
      </div>

      {/* Bottom Dropdown Toolbar — menus open UPWARD over the photo & scroll cleanly */}
      <div className="relative shrink-0 bg-slate-900 border-t border-slate-700 px-2 py-2 z-20">
        {/* Menu A: Split / Actions Dropdown */}
        {openMenu === 'split' && (
          <div className="absolute left-2 right-2 sm:right-auto sm:w-72 bottom-full mb-2 bg-slate-900 border border-slate-700 rounded-xl shadow-2xl overflow-y-auto max-h-64 z-50 p-1.5 space-y-1 text-xs">
            <button
              type="button"
              onClick={() => handleMakeSelection('left')}
              className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 font-semibold text-left"
            >
              <Scissors className="w-4 h-4 shrink-0" />
              <span>Make selection left</span>
            </button>
            <button
              type="button"
              onClick={() => handleMakeSelection('right')}
              className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 font-semibold text-left"
            >
              <Scissors className="w-4 h-4 shrink-0 scale-x-[-1]" />
              <span>Make selection right</span>
            </button>
            <div className="border-t border-slate-800 my-1" />
            <button
              type="button"
              onClick={handleAddFullSheetBox}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg hover:bg-slate-800 text-slate-100 text-left"
            >
              <Plus className="w-4 h-4 shrink-0 text-sky-400" />
              <span>Add full-photo selection</span>
            </button>
            {activeZone && (
              <button
                type="button"
                onClick={handleStraightenActive}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg hover:bg-slate-800 text-slate-100 text-left"
              >
                <Square className="w-4 h-4 shrink-0 text-emerald-400" />
                <span>Straighten box (Square {activeZone.label})</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onEnhanceContrastChange(!enhanceContrast);
                setOpenMenu(null);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg hover:bg-slate-800 text-slate-100 text-left"
            >
              <Contrast className="w-4 h-4 shrink-0 text-slate-300" />
              <span>B&amp;W High Contrast: {enhanceContrast ? 'ON' : 'OFF'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onRotationChange((rotation + 90) % 360);
                setOpenMenu(null);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg hover:bg-slate-800 text-slate-100 text-left"
            >
              <RotateCw className="w-4 h-4 shrink-0 text-slate-300" />
              <span>Rotate photo 90°</span>
            </button>
            {activeZone && (
              <button
                type="button"
                onClick={handleDeleteActive}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg hover:bg-rose-950/70 text-rose-300 text-left"
              >
                <Trash2 className="w-4 h-4 shrink-0" />
                <span>Delete {activeZone.label}</span>
              </button>
            )}
            {localZones.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  commitZonesToParent([]);
                  setSelectedZoneId(null);
                  setOpenMenu(null);
                  showToast('All selections cleared');
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg hover:bg-rose-950/70 text-rose-300 text-left"
              >
                <X className="w-4 h-4 shrink-0" />
                <span>Clear all selections</span>
              </button>
            )}
          </div>
        )}

        {/* Menu B: Selection Name & Saved Presets Dropdown */}
        {openMenu === 'name' && activeZone && (
          <div className="absolute left-2 right-2 sm:left-1/4 sm:right-auto sm:w-80 bottom-full mb-2 bg-slate-900 border border-slate-700 rounded-xl shadow-2xl overflow-y-auto max-h-72 z-50 p-2.5 space-y-2.5 text-xs">
            <div>
              <div className="text-[11px] text-slate-400 mb-1">Edit selected name</div>
              <input
                type="text"
                value={draftRename}
                maxLength={24}
                onChange={(e) => handleRenameActive(e.target.value)}
                placeholder="Selection 1"
                className="w-full h-9 px-2.5 rounded-lg bg-slate-800 border border-slate-600 text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            {localZones.length > 1 && (
              <div>
                <div className="text-[11px] text-slate-400 mb-1">Switch active selection</div>
                <div className="space-y-1">
                  {localZones.map((z) => (
                    <button
                      key={z.id}
                      type="button"
                      onClick={() => {
                        setSelectedZoneId(z.id);
                        setOpenMenu(null);
                      }}
                      className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-left ${
                        z.id === activeZone.id
                          ? 'bg-blue-700 text-white font-semibold'
                          : 'bg-slate-800/80 text-slate-200 hover:bg-slate-700'
                      }`}
                    >
                      <span className="truncate">{z.label}</span>
                      <span className="text-[10px] font-mono opacity-85 ml-2 shrink-0">
                        {getZonePhaseLabel(z)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <div className="text-[11px] text-slate-400 mb-1">
                Saved Custom Names (Rules tab)
              </div>
              {presets.length === 0 ? (
                <p className="text-[11px] text-slate-500 leading-snug">
                  No custom presets saved yet. Add them in <strong>Rules &gt; Areas, 3-Phase &amp; Image</strong> to pick name + phase in 1 tap.
                </p>
              ) : (
                <div className="space-y-1">
                  {presets.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleApplyPreset(p)}
                      className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-left"
                    >
                      <span className="truncate font-medium">{p.name}</span>
                      <span className="text-[10px] font-mono text-amber-300 ml-2 shrink-0">
                        {p.phaseCount} Phase
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Menu C: Phase Count (1 to 3) Dropdown */}
        {openMenu === 'phase' && activeZone && (
          <div className="absolute left-2 right-2 sm:left-auto sm:right-20 sm:w-64 bottom-full mb-2 bg-slate-900 border border-slate-700 rounded-xl shadow-2xl overflow-y-auto max-h-64 z-50 p-1.5 space-y-1 text-xs">
            <div className="px-2.5 py-1 text-[11px] text-slate-400">
              Columns inside <strong className="text-white">{activeZone.label}</strong>
            </div>
            {(
              [
                { count: 1 as const, title: '1 Phase (1 Column)', sub: 'Reads entire box directly', allThree: false },
                { count: 2 as const, title: '2 Phase (1st + 2nd Backup)', sub: 'OCR 1st col · 2nd kept for check', allThree: false },
                { count: 3 as const, title: '3 Phase (1st + 2 Backup)', sub: 'OCR 1st col · 2 & 3 kept for check', allThree: false },
                { count: 3 as const, title: '3 Phase (Read All 3)', sub: 'Sends all 3 cols together', allThree: true },
              ]
            ).map((opt) => {
              const isActive =
                getZonePhaseCount(activeZone) === opt.count &&
                Boolean(activeZone.phaseMode === 'three_all') === opt.allThree;
              return (
                <button
                  key={opt.title}
                  type="button"
                  onClick={() => handleSetPhase(opt.count, opt.allThree)}
                  className={`w-full px-3 py-2 rounded-lg text-left transition-colors ${
                    isActive
                      ? 'bg-blue-700 text-white'
                      : 'hover:bg-slate-800 text-slate-100'
                  }`}
                >
                  <div className="font-semibold">{opt.title}</div>
                  <div className="text-[10px] opacity-80">{opt.sub}</div>
                </button>
              );
            })}
          </div>
        )}

        {/* Single-row mobile-friendly bottom button bar */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setOpenMenu((m) => (m === 'split' ? null : 'split'))}
            className={`inline-flex items-center justify-center gap-1.5 px-3 min-h-[42px] rounded-lg text-xs font-semibold border whitespace-nowrap shrink-0 transition-colors ${
              openMenu === 'split'
                ? 'bg-amber-500 text-slate-950 border-amber-400'
                : 'bg-slate-800 text-amber-200 border-slate-700 hover:bg-slate-700'
            }`}
          >
            <Scissors className="w-3.5 h-3.5 shrink-0" />
            <span>Split</span>
            <ChevronUp className={`w-3.5 h-3.5 transition-transform ${openMenu === 'split' ? 'rotate-180' : ''}`} />
          </button>

          {localZones.length > 0 && activeZone && (
            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'name' ? null : 'name'))}
              className={`inline-flex items-center justify-center gap-1.5 px-3 min-h-[42px] rounded-lg text-xs font-semibold border max-w-[140px] shrink-0 transition-colors ${
                openMenu === 'name'
                  ? 'bg-blue-600 text-white border-blue-400'
                  : 'bg-slate-800 text-slate-100 border-slate-700 hover:bg-slate-700'
              }`}
            >
              <Tag className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{activeZone.label}</span>
              <ChevronUp className={`w-3.5 h-3.5 shrink-0 transition-transform ${openMenu === 'name' ? 'rotate-180' : ''}`} />
            </button>
          )}

          {localZones.length > 0 && activeZone && (
            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'phase' ? null : 'phase'))}
              className={`inline-flex items-center justify-center gap-1.5 px-3 min-h-[42px] rounded-lg text-xs font-semibold border whitespace-nowrap shrink-0 transition-colors ${
                openMenu === 'phase'
                  ? 'bg-blue-600 text-white border-blue-400'
                  : 'bg-slate-800 text-sky-200 border-slate-700 hover:bg-slate-700'
              }`}
            >
              <Layers className="w-3.5 h-3.5 shrink-0" />
              <span>{getZonePhaseCount(activeZone)} Ph</span>
              <ChevronUp className={`w-3.5 h-3.5 transition-transform ${openMenu === 'phase' ? 'rotate-180' : ''}`} />
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            className="ml-auto inline-flex items-center justify-center gap-1.5 px-4 min-h-[42px] rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold whitespace-nowrap shrink-0 shadow"
          >
            <Check className="w-4 h-4" />
            <span>Done</span>
          </button>
        </div>
      </div>
    </div>
  );
}
