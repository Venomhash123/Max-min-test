import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronUp,
  Contrast,
  Layers,
  Plus,
  RotateCw,
  Scissors,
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
  const [zoom, setZoom] = useState<number>(1);
  const [scissorX, setScissorX] = useState<number>(0.5);
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(zones[0]?.id ?? null);
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const [draftRename, setDraftRename] = useState<string>('');
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Corner & scissor drag state
  const activeDragRef = useRef<
    | { kind: 'corner'; zoneId: string; cornerIdx: 0 | 1 | 2 | 3 }
    | { kind: 'scissor' }
    | null
  >(null);

  // 2-finger pinch tracking
  const touchPointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{ startDist: number; startZoom: number } | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((cur) => (cur === msg ? null : cur));
    }, 1800);
  }, []);

  // Load image into memory whenever opened or src changes
  useEffect(() => {
    if (!open) return;
    setImgReady(false);
    setOpenMenu(null);
    setZoom(1);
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
    const scale = Math.min(1, 1400 / Math.max(natW, natH));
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
  }, [open, imgReady, rotation]);

  // Keep selected zone valid and sync rename draft
  useEffect(() => {
    if (!open) return;
    if (zones.length === 0) {
      setSelectedZoneId(null);
      setDraftRename('');
      if (openMenu === 'name' || openMenu === 'phase') setOpenMenu(null);
      return;
    }
    const found = zones.find((z) => z.id === selectedZoneId) ?? zones[0];
    if (found.id !== selectedZoneId) setSelectedZoneId(found.id);
    setDraftRename(found.label);
  }, [open, zones, selectedZoneId, openMenu]);

  // Lock page scroll while full-screen editor is open
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  const activeZone = zones.find((z) => z.id === selectedZoneId) ?? zones[0] ?? null;
  const presets: SelectionPresetRule[] = rules.selectionPresets ?? [];
  const labelPrefix = rules.autoLabelPrefix?.trim() || 'Selection';

  const getStageNorm = (clientX: number, clientY: number): NormPoint => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return { x: 0.5, y: 0.5 };
    return {
      x: clamp((clientX - rect.left) / rect.width, 0, 1),
      y: clamp((clientY - rect.top) / rect.height, 0, 1),
    };
  };

  // Multi-touch pinch-to-zoom handler on the scrollable photo area
  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') {
      touchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchPointersRef.current.size === 2) {
        activeDragRef.current = null; // Cancel single-finger corner/scissor drag during pinch
        const pts = Array.from(touchPointersRef.current.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        pinchRef.current = { startDist: Math.max(12, dist), startZoom: zoom };
      }
    }
  };

  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch' && touchPointersRef.current.has(e.pointerId)) {
      touchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchPointersRef.current.size === 2 && pinchRef.current) {
        e.preventDefault();
        const pts = Array.from(touchPointersRef.current.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const nextZoom = clamp(pinchRef.current.startZoom * (dist / pinchRef.current.startDist), 1, 4);
        setZoom(Number(nextZoom.toFixed(2)));
        return;
      }
    }

    const drag = activeDragRef.current;
    if (!drag) return;
    e.preventDefault();
    const pt = getStageNorm(e.clientX, e.clientY);

    if (drag.kind === 'scissor') {
      setScissorX(clamp(pt.x, 0.03, 0.97));
      return;
    }

    if (drag.kind === 'corner') {
      onZonesChange(
        zones.map((z) => {
          if (z.id !== drag.zoneId) return z;
          const nextCorners = z.corners.map((c) => ({ ...c })) as QuadCorners;
          nextCorners[drag.cornerIdx] = pt;
          return { ...z, corners: nextCorners };
        }),
      );
    }
  };

  const handleViewportPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    touchPointersRef.current.delete(e.pointerId);
    if (touchPointersRef.current.size < 2) {
      pinchRef.current = null;
    }
    const drag = activeDragRef.current;
    if (drag?.kind === 'corner') {
      onZonesChange(
        zones.map((z) =>
          z.id === drag.zoneId ? { ...z, corners: normalizeQuadCorners(z.corners) } : z,
        ),
      );
    }
    activeDragRef.current = null;
  };

  const startScissorDrag = (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    setOpenMenu(null);
    activeDragRef.current = { kind: 'scissor' };
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture issues on older WebViews
    }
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
    activeDragRef.current = { kind: 'corner', zoneId, cornerIdx };
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture issues on older WebViews
    }
  };

  // Make Selection Left / Right relative to the draggable vertical scissors line
  const handleMakeSelection = (side: 'left' | 'right') => {
    setOpenMenu(null);
    const sx = clamp(scissorX, 0.04, 0.96);

    // Prefer splitting an existing selection that spans across the scissors line
    const spanning = [...zones].reverse().find((z) => {
      const r = getQuadXRange(normalizeQuadCorners(z.corners));
      return sx > r.minX + 0.03 && sx < r.maxX - 0.03;
    });

    if (spanning) {
      const clean = normalizeQuadCorners(spanning.corners);
      const midY = (clean[0].y + clean[1].y + clean[2].y + clean[3].y) / 4;
      const u = findSplitUInQuad({ x: sx, y: midY }, clean) ?? 0.5;
      const safeU = clamp(u, 0.06, 0.94);
      const now = Date.now();
      const newLabel = makeDefaultLabel(zones, labelPrefix);
      const basePhase = getZonePhaseCount(spanning);
      const defaultNewPhase: 1 | 2 | 3 = 1;

      if (side === 'left') {
        const leftZone: ScanZone = {
          id: `zone-${now}-l`,
          label: newLabel,
          type: 'data',
          corners: normalizeQuadCorners(getSubQuad(clean, 0, safeU, 0, 1)),
          isThreePhase: false,
          phaseMode: 'single',
          phaseCount: defaultNewPhase,
        };
        const rightZone: ScanZone = {
          ...spanning,
          corners: normalizeQuadCorners(getSubQuad(clean, safeU, 1, 0, 1)),
          phaseCount: basePhase,
        };
        const idx = zones.findIndex((z) => z.id === spanning.id);
        const next = [...zones.slice(0, idx), leftZone, rightZone, ...zones.slice(idx + 1)];
        onZonesChange(next);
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
          phaseCount: defaultNewPhase,
        };
        const idx = zones.findIndex((z) => z.id === spanning.id);
        const next = [...zones.slice(0, idx), leftZone, rightZone, ...zones.slice(idx + 1)];
        onZonesChange(next);
        setSelectedZoneId(rightZone.id);
        showToast(`${rightZone.label} created on Right`);
      }
      return;
    }

    // No spanning zone: create a fresh adjustable 4-corner selection to left or right of scissors
    const newLabel = makeDefaultLabel(zones, labelPrefix);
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
    onZonesChange([...zones, newZone]);
    setSelectedZoneId(newZone.id);
    showToast(`${newZone.label} created on ${side === 'left' ? 'Left' : 'Right'}`);
  };

  const handleAddFullSheetBox = () => {
    setOpenMenu(null);
    const newZone: ScanZone = {
      id: `zone-${Date.now()}`,
      label: makeDefaultLabel(zones, labelPrefix),
      type: 'data',
      corners: rectToCorners(0.03, 0.03, 0.94, 0.94),
      isThreePhase: false,
      phaseMode: 'single',
      phaseCount: 1,
    };
    onZonesChange([...zones, newZone]);
    setSelectedZoneId(newZone.id);
    showToast(`${newZone.label} added`);
  };

  const handleDeleteActive = () => {
    setOpenMenu(null);
    if (!activeZone) return;
    const next = zones.filter((z) => z.id !== activeZone.id);
    onZonesChange(next);
    setSelectedZoneId(next[0]?.id ?? null);
    showToast(`${activeZone.label} deleted`);
  };

  const handleRenameActive = (nextName: string) => {
    setDraftRename(nextName);
    if (!activeZone) return;
    onZonesChange(zones.map((z) => (z.id === activeZone.id ? { ...z, label: nextName } : z)));
  };

  const handleApplyPreset = (preset: SelectionPresetRule) => {
    if (!activeZone) return;
    const pm: PhaseMode = preset.phaseCount === 1 ? 'single' : 'three_fast';
    onZonesChange(
      zones.map((z) =>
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
    onZonesChange(
      zones.map((z) =>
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

  const imgAspect = imgSize.w / Math.max(1, imgSize.h);
  const stageWidthStyle = zoom === 1 ? '100%' : `${Math.round(zoom * 100)}%`;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950 text-white flex flex-col select-none"
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Full-screen photo selection editor"
    >
      {/* Compact minimal top overlay controls — keeps 90%+ screen for the photo */}
      <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-2 bg-slate-900/95 border-b border-slate-800">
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
              Pinch zoom · Drag scissors to split · {zones.length} sel
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setZoom((z) => clamp(Number((z - 0.5).toFixed(2)), 1, 4))}
            className="w-8 h-8 rounded-lg bg-slate-800 text-slate-200 flex items-center justify-center hover:bg-slate-700"
            aria-label="Zoom out"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            className="px-2 h-8 rounded-lg bg-slate-800 text-[11px] font-mono text-amber-300"
            title="Reset zoom"
          >
            {zoom.toFixed(1)}×
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => clamp(Number((z + 0.5).toFixed(2)), 1, 4))}
            className="w-8 h-8 rounded-lg bg-slate-800 text-slate-200 flex items-center justify-center hover:bg-slate-700"
            aria-label="Zoom in"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Full-Screen Pinch-Zoomable Photo Viewport */}
      <div
        ref={viewportRef}
        onPointerDown={handleViewportPointerDown}
        onPointerMove={handleViewportPointerMove}
        onPointerUp={handleViewportPointerUp}
        onPointerCancel={handleViewportPointerUp}
        onClick={() => {
          if (openMenu) setOpenMenu(null);
        }}
        className="relative flex-1 min-h-0 overflow-auto bg-black flex items-start justify-center p-1 sm:p-2"
        style={{ touchAction: zoom > 1 ? 'pan-x pan-y pinch-zoom' : 'pinch-zoom' }}
      >
        {!imgReady ? (
          <div className="m-auto text-xs text-slate-400">Loading full-screen photo…</div>
        ) : (
          <div
            ref={stageRef}
            className="relative shrink-0 mx-auto my-auto bg-white"
            style={{
              width: stageWidthStyle,
              maxWidth: zoom === 1 ? '100%' : 'none',
              aspectRatio: `${imgAspect}`,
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

            {/* SVG polygons + live backup-phase dividers + full-height vertical dotted scissor line */}
            <svg
              className="absolute inset-0 w-full h-full pointer-events-none overflow-visible"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
            >
              {zones.map((z) => {
                const isSelected = z.id === activeZone?.id;
                const pc = getZonePhaseCount(z);
                const showBackup = pc >= 2 && z.phaseMode !== 'three_all';
                const ratio = pc === 2 ? 0.5 : Math.max(0.15, Math.min(1, rules.threePhaseSliceRatio || 1 / 3));
                const backupQuad = showBackup ? getSubQuad(z.corners, ratio, 1, 0, 1) : null;
                const divTop = showBackup ? lerpPoint(z.corners[0], z.corners[1], ratio) : null;
                const divBot = showBackup ? lerpPoint(z.corners[3], z.corners[2], ratio) : null;
                const center = getQuadCenter(z.corners);

                return (
                  <g key={z.id}>
                    <polygon
                      points={pointsAttr(z.corners)}
                      fill={isSelected ? 'rgba(37, 99, 235, 0.16)' : 'rgba(15, 23, 42, 0.08)'}
                      stroke={isSelected ? '#38BDF8' : '#60A5FA'}
                      strokeWidth={isSelected ? '1.3' : '0.8'}
                      vectorEffect="non-scaling-stroke"
                    />
                    {backupQuad && divTop && divBot && (
                      <>
                        <polygon points={pointsAttr(backupQuad)} fill="rgba(245, 158, 11, 0.16)" />
                        <line
                          x1={divTop.x * 100}
                          y1={divTop.y * 100}
                          x2={divBot.x * 100}
                          y2={divBot.y * 100}
                          stroke="#F59E0B"
                          strokeWidth="1"
                          strokeDasharray="2 1.5"
                          vectorEffect="non-scaling-stroke"
                        />
                      </>
                    )}
                    {/* Subtle cross-hair label center hint */}
                    <circle
                      cx={center.x * 100}
                      cy={center.y * 100}
                      r="0.4"
                      fill={isSelected ? '#38BDF8' : '#60A5FA'}
                    />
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
                strokeWidth="2"
                strokeDasharray="3 2.2"
                vectorEffect="non-scaling-stroke"
              />
            </svg>

            {/* Selection badges (tap to activate) */}
            {zones.map((z) => {
              const isSelected = z.id === activeZone?.id;
              const lp = z.corners[0];
              return (
                <button
                  key={`lbl-${z.id}`}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedZoneId(z.id);
                  }}
                  style={{
                    left: `${clamp(lp.x, 0.02, 0.88) * 100}%`,
                    top: `${clamp(lp.y, 0.03, 0.94) * 100}%`,
                  }}
                  className={`absolute -translate-y-full px-1.5 py-0.5 text-[10px] font-semibold rounded-t shadow whitespace-nowrap z-10 ${
                    isSelected ? 'bg-blue-600 text-white' : 'bg-slate-900/85 text-slate-100'
                  }`}
                >
                  {z.label} ({getZonePhaseCount(z)}P)
                </button>
              );
            })}

            {/* 4 Corner Handles for Active Selection (generous 44px touch targets!) */}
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
                    }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center z-20 touch-none"
                  >
                    <span className="w-5 h-5 rounded-full bg-sky-500 border-2 border-white shadow-lg" />
                  </button>
                );
              })}

            {/* Draggable Scissors Handle sitting on top & bottom of the vertical dotted line */}
            <button
              type="button"
              onPointerDown={startScissorDrag}
              aria-label="Drag scissors split line left or right"
              style={{ left: `${scissorX * 100}%`, top: '12%' }}
              className="absolute -translate-x-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-amber-500 text-slate-950 border-2 border-white shadow-xl flex items-center justify-center z-30 touch-none cursor-ew-resize"
            >
              <Scissors className="w-5 h-5" />
            </button>
            <button
              type="button"
              onPointerDown={startScissorDrag}
              aria-label="Drag scissors split line left or right"
              style={{ left: `${scissorX * 100}%`, top: '88%' }}
              className="absolute -translate-x-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-amber-500/95 text-slate-950 border-2 border-white shadow-xl flex items-center justify-center z-30 touch-none cursor-ew-resize"
            >
              <Scissors className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Quick toast feedback */}
        {toastMsg && (
          <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 px-3 py-1.5 rounded-lg bg-slate-900/95 border border-amber-400/50 text-xs font-medium text-amber-200 shadow-lg pointer-events-none">
            {toastMsg}
          </div>
        )}
      </div>

      {/* Bottom Dropdown Toolbar — menus open UPWARD over the photo & scroll cleanly! */}
      <div className="relative shrink-0 bg-slate-900 border-t border-slate-700 px-2 py-2">
        {/* Menu A: Split / Actions Dropdown (renders upward over photo) */}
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
            {zones.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  onZonesChange([]);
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

        {/* Menu B: Selection Name & Saved Presets Dropdown (only when >= 1 selection) */}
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

            {zones.length > 1 && (
              <div>
                <div className="text-[11px] text-slate-400 mb-1">Switch active selection</div>
                <div className="space-y-1">
                  {zones.map((z) => (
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

        {/* Menu C: Phase Count (1 to 3) Dropdown (only when >= 1 selection) */}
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
          {/* a. Split / Make Left / Right dropdown */}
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

          {/* b. Name dropdown (shown only when >= 1 selection) */}
          {zones.length > 0 && activeZone && (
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

          {/* c. Phase dropdown (1 to 3, shown only when >= 1 selection) */}
          {zones.length > 0 && activeZone && (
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

          {/* d. Done button */}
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
