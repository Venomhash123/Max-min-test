import { memo, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookmarkCheck,
  Check,
  CheckCheck,
  Clock,
  Copy,
  Eye,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  Wand2,
} from 'lucide-react';
import type {
  ColumnCheckCropData,
  ExtractedRow,
  ExtractionResponse,
  ScanErrorInfo,
  VerifyTarget,
  ZoneMetaInput,
} from '../types';
import {
  buildTsvContent,
  computeStats,
  formatNumber,
  formatTimesPlain,
  formatTimesShort,
  isValueOutOfRange,
  normalizeFourDigitTime,
} from '../utils/stats';
import { DEFAULT_RULES, type AppRules } from '../utils/rules';

type ResultTab = 'grid' | 'feeders' | 'check' | 'raw';

function formatMetaPhase(meta?: ZoneMetaInput): string {
  if (!meta) return '';
  if (meta.type === 'time') return 'Time';
  if (meta.phaseMode === 'three_all') return '3 Ph All';
  if (meta.phaseCount === 2) return '2 Phase';
  if (meta.phaseCount === 3 || meta.isThreePhase) return '3 Phase';
  return '1 Phase';
}

interface ExtractionPanelProps {
  result: ExtractionResponse | null;
  rows: ExtractedRow[];
  columns: string[];
  columnMeta: ZoneMetaInput[];
  stitchedPreviewUrl: string | null;
  verifyPreviewUrl: string | null;
  isLoading: boolean;
  isVerifying: boolean;
  error: string | null;
  scanErrorInfo?: ScanErrorInfo | null;
  countUrAsZero: boolean;
  onToggleCountUrAsZero: () => void;
  onRetry: () => void;
  onSwitchNextKeyAndRetry?: () => void;
  onRunScan: () => void;
  onVerifyDoubtful: (targets: VerifyTarget[]) => void;
  onGenerateCheckCrops?: () => ColumnCheckCropData[];
  hasSourceZones?: boolean;
  onUpdateCell: (rowIdx: number, colIdx: number, rawInput: string) => void;
  onUpdateTimeLabel: (rowIdx: number, nextTime: string) => void;
  onApplySuggestion: (rowIdx: number, colIdx: number) => void;
  onApplyAllSuggestions: () => void;
  onAddRow: () => void;
  onDeleteRow: (rowIdx: number) => void;
  sheetDate: string;
  onSheetDateChange: (date: string) => void;
  onSaveToRegister: () => void;
  justSaved: boolean;
  storageWarning?: string | null;
  startHour?: number;
  hasExplicitTimeColumn?: boolean;
  onShiftAllTimes?: (deltaHours: number) => void;
  onRebaseStartHour?: (nextStartHour: number) => void;
  rules?: AppRules;
}

const ALL_HOURS_24 = Array.from({ length: 24 }, (_, i) => i + 1);

export const ExtractionPanel = memo(function ExtractionPanel({
  result,
  rows,
  columns,
  columnMeta,
  stitchedPreviewUrl,
  verifyPreviewUrl,
  isLoading,
  isVerifying,
  error,
  scanErrorInfo,
  countUrAsZero,
  onToggleCountUrAsZero,
  onRetry,
  onSwitchNextKeyAndRetry,
  onRunScan,
  onVerifyDoubtful,
  onGenerateCheckCrops,
  hasSourceZones = false,
  onUpdateCell,
  onUpdateTimeLabel,
  onApplySuggestion,
  onApplyAllSuggestions,
  onAddRow,
  onDeleteRow,
  sheetDate,
  onSheetDateChange,
  onSaveToRegister,
  justSaved,
  storageWarning,
  startHour = 1,
  hasExplicitTimeColumn = false,
  onShiftAllTimes,
  onRebaseStartHour,
  rules = DEFAULT_RULES,
}: ExtractionPanelProps) {
  const [activeTab, setActiveTab] = useState<ResultTab>('grid');
  const [focusTarget, setFocusTarget] = useState<'min' | 'max' | null>(null);
  const [copiedKey, setCopiedKey] = useState<'tsv' | 'raw' | null>(null);
  const [editingCell, setEditingCell] = useState<{ rowIdx: number; colIdx: number; draft: string } | null>(null);
  const [editingTime, setEditingTime] = useState<{ rowIdx: number; draft: string } | null>(null);
  const [selectedKpiIdx, setSelectedKpiIdx] = useState<number>(0);
  const [checkCrops, setCheckCrops] = useState<ColumnCheckCropData[] | null>(null);
  const [checkZoneIdx, setCheckZoneIdx] = useState<number>(0);
  const [showFullCropZoom, setShowFullCropZoom] = useState<boolean>(false);

  const openCheckCropTab = (preferredColIdx?: number) => {
    setActiveTab('check');
    if (typeof preferredColIdx === 'number') setCheckZoneIdx(preferredColIdx);
    if (onGenerateCheckCrops) {
      try {
        const generated = onGenerateCheckCrops();
        setCheckCrops(generated);
      } catch {
        setCheckCrops([]);
      }
    }
  };

  const overallStats = useMemo(
    () => computeStats(rows, { countUrAsZero, rules }),
    [rows, countUrAsZero, rules],
  );
  const perColumnStats = useMemo(
    () => columns.map((_, colIdx) => computeStats(rows, { columnIdx: colIdx, countUrAsZero, rules })),
    [rows, columns, countUrAsZero, rules],
  );

  const safeKpiIdx = selectedKpiIdx < columns.length ? selectedKpiIdx : 0;
  const activeStats = perColumnStats[safeKpiIdx] ?? overallStats;
  const activeColumnName = columns[safeKpiIdx] ?? '';
  const activeColumnMeta = columnMeta[safeKpiIdx];

  const pendingDecimalSuggestions = useMemo(() => {
    let count = 0;
    rows.forEach((r) =>
      r.cells.forEach((c) => {
        if (
          c.kind === 'number' &&
          c.decimalMissing &&
          c.suggestedValue !== null &&
          c.suggestedValue !== c.numericValue &&
          !c.isEdited &&
          !c.isAppliedSuggestion
        ) {
          count += 1;
        }
      }),
    );
    return count;
  }, [rows]);

  // Doubtful cells inside 3-phase zones eligible for targeted 3-phase verification
  const verifyTargets = useMemo<VerifyTarget[]>(() => {
    const targets: VerifyTarget[] = [];
    rows.forEach((row, rowIdx) => {
      row.cells.forEach((cell, colIdx) => {
        const meta = columnMeta[colIdx];
        if (!meta?.isThreePhase) return;
        const isDoubtful =
          (cell.decimalMissing && !cell.isEdited && !cell.isAppliedSuggestion && !cell.isVerified3Phase) ||
          (cell.confidence === 'low' && !cell.isEdited && !cell.isVerified3Phase);
        if (isDoubtful) {
          targets.push({
            rowIdx,
            colIdx,
            timeLabel: row.timeLabel,
            zoneId: meta.id,
            zoneLabel: meta.label,
            zoneType: meta.type,
            currentRaw: cell.rawText,
          });
        }
      });
    });
    return targets;
  }, [rows, columnMeta]);

  // Highlight each feeder's OWN true Min and Max inside the Hourly Grid
  const minKeySet = useMemo(() => {
    const s = new Set<string>();
    perColumnStats.forEach((colStat) => {
      colStat.minCoords.forEach((c) => s.add(`${c.rowIdx}-${c.colIdx}`));
    });
    return s;
  }, [perColumnStats]);
  const maxKeySet = useMemo(() => {
    const s = new Set<string>();
    perColumnStats.forEach((colStat) => {
      colStat.maxCoords.forEach((c) => s.add(`${c.rowIdx}-${c.colIdx}`));
    });
    return s;
  }, [perColumnStats]);

  const handleCopy = async (key: 'tsv' | 'raw', text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  const jumpToTarget = (kind: 'min' | 'max') => {
    setActiveTab('grid');
    setFocusTarget((prev) => (prev === kind ? null : kind));
    const list = kind === 'min' ? activeStats.minCoords : activeStats.maxCoords;
    if (list.length > 0) {
      const el = document.getElementById(`cell-${list[0].rowIdx}-${list[0].colIdx}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  if (isLoading) {
    return (
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-xl overflow-hidden flex flex-col h-full min-h-[280px] sm:min-h-[420px]">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-700/80 flex items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="h-4 w-44 rounded bg-slate-200 dark:bg-slate-700 animate-pulse" />
            <div className="h-3 w-64 rounded bg-slate-100 dark:bg-slate-800 animate-pulse" />
          </div>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 dark:text-cyan-400 whitespace-nowrap">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>Scanning zones…</span>
          </span>
        </div>
        <div className="grid grid-cols-4 border-b border-slate-200 dark:border-slate-700/80">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="px-4 py-4 border-r last:border-r-0 border-slate-100 dark:border-slate-800 space-y-2">
              <div className="h-3 w-14 rounded bg-slate-100 dark:bg-slate-800 animate-pulse" />
              <div className="h-6 w-20 rounded bg-slate-200 dark:bg-slate-700 animate-pulse" />
            </div>
          ))}
        </div>
        <div className="p-4 space-y-2.5 flex-1">
          {Array.from({ length: 10 }).map((_, i) => (
            <div key={i} className="grid grid-cols-4 gap-3">
              <div className="h-8 rounded bg-slate-100 dark:bg-slate-800 animate-pulse" />
              <div className="h-8 rounded bg-slate-100 dark:bg-slate-800 animate-pulse" />
              <div className="h-8 rounded bg-slate-100 dark:bg-slate-800 animate-pulse" />
              <div className="h-8 rounded bg-slate-100 dark:bg-slate-800 animate-pulse" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-xl p-5 sm:p-8 flex flex-col items-center justify-center text-center min-h-[280px] sm:min-h-[420px] min-w-0">
        <div className="w-10 h-10 rounded-full bg-red-50 dark:bg-rose-950/60 text-red-700 dark:text-rose-400 flex items-center justify-center mb-3 shrink-0">
          <AlertCircle className="w-5 h-5" />
        </div>
        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">Extraction failed</h3>
        {(scanErrorInfo?.failedKeyLabel || scanErrorInfo?.status) && (
          <p className="mt-1 text-xs font-mono text-slate-500 dark:text-slate-400 break-words max-w-full">
            {scanErrorInfo.failedKeyLabel ? `Key: ${scanErrorInfo.failedKeyLabel}` : ''}
            {scanErrorInfo.failedKeyLabel && scanErrorInfo.status ? ' · ' : ''}
            {scanErrorInfo.status ? `HTTP ${scanErrorInfo.status}` : ''}
          </p>
        )}
        <p className="mt-2 text-xs sm:text-sm text-red-800 dark:text-rose-300 bg-red-50/70 dark:bg-rose-950/40 border border-red-200 dark:border-rose-900/60 rounded-lg px-3 py-2 max-w-full break-words font-mono text-left leading-relaxed">
          {scanErrorInfo?.message || error}
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          {scanErrorInfo?.hasNextKey && onSwitchNextKeyAndRetry && (
            <button
              type="button"
              onClick={onSwitchNextKeyAndRetry}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-amber-600 rounded-lg hover:bg-amber-700 min-h-[42px]"
            >
              <span>
                Move to Next Key{scanErrorInfo.nextKeyLabel ? ` (${scanErrorInfo.nextKeyLabel})` : ''} &amp; Retry
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 min-h-[42px]"
          >
            <RefreshCw className="w-4 h-4" />
            Try Again
          </button>
        </div>
      </div>
    );
  }

  if (!result) {
    return (
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-xl p-6 sm:p-10 flex flex-col items-center justify-center text-center min-h-[280px] sm:min-h-[420px]">
        <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Ready for fast zone-based extraction</h3>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 max-w-md leading-relaxed">
          Select one or more areas on your photo (or select the whole sheet and use <strong>Split</strong>). Both <strong>integers and decimals</strong> are read together, and each area gets its own Min &amp; Max with time.
        </p>
        <button
          type="button"
          onClick={onRunScan}
          className="mt-6 inline-flex items-center gap-2 px-6 py-2.5 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 min-h-[44px]"
        >
          Extract Selected Areas
        </button>
        <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
          Keeps U/R as No Load (0) · Ignores S/D, B/D, Trip · Links Min/Max with 0100–2400 hrs
        </p>
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-xl overflow-hidden flex flex-col h-full">
      {/* Header */}
      <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-700/80 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">{result.sheetTitle}</h2>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
            <span>{rows.length} hrs</span>
            <span aria-hidden="true">·</span>
            <span>{columns.length} {columns.length === 1 ? 'feeder' : 'feeders'}</span>
            <span aria-hidden="true">·</span>
            <span>{result.usedStitchedZones ? '1-col zone stitch' : 'Full frame'}</span>
            <span aria-hidden="true">·</span>
            <span>{(result.durationMs / 1000).toFixed(1)}s</span>
            {result.activeKeyLabel && (
              <>
                <span aria-hidden="true">·</span>
                <span className={result.didFailover ? 'text-amber-800 dark:text-amber-300 font-medium' : ''}>
                  {result.activeKeyLabel}
                  {result.didFailover ? ' (switched)' : ''}
                </span>
              </>
            )}
            {result.tokenUsage && result.tokenUsage.totalTokens > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span
                  className="font-mono text-blue-700 dark:text-cyan-300"
                  title={`Input: ${result.tokenUsage.inputTokens.toLocaleString()} | Output: ${result.tokenUsage.outputTokens.toLocaleString()}${
                    result.tokenUsage.thoughtTokens > 0
                      ? ` | Thinking: ${result.tokenUsage.thoughtTokens.toLocaleString()}`
                      : ''
                  }`}
                >
                  {result.tokenUsage.totalTokens.toLocaleString()} tok (In{' '}
                  {result.tokenUsage.inputTokens.toLocaleString()} · Out{' '}
                  {result.tokenUsage.outputTokens.toLocaleString()}
                  {result.tokenUsage.thoughtTokens > 0
                    ? ` · Think ${result.tokenUsage.thoughtTokens.toLocaleString()}`
                    : ''}
                  )
                </span>
              </>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <input
            type="date"
            value={sheetDate}
            onChange={(e) => onSheetDateChange(e.target.value)}
            aria-label="Register sheet date"
            className="h-[34px] px-2 text-xs font-mono text-slate-800 dark:text-slate-200 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
          <button
            type="button"
            onClick={onSaveToRegister}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 min-h-[34px] ${
              justSaved
                ? 'border-teal-200 dark:border-teal-800/70 bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-emerald-300'
                : 'border-blue-200 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60'
            }`}
          >
            {justSaved ? <Check className="w-3.5 h-3.5" /> : <BookmarkCheck className="w-3.5 h-3.5" />}
            <span>{justSaved ? 'Saved History' : 'Save History'}</span>
          </button>
          <button
            type="button"
            onClick={() => handleCopy('tsv', buildTsvContent(columns, rows, rules))}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 min-h-[34px]"
          >
            {copiedKey === 'tsv' ? <Check className="w-3.5 h-3.5 text-teal-700 dark:text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedKey === 'tsv' ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
      </div>

      {storageWarning && (
        <div className="px-4 py-2 border-b border-amber-200 dark:border-amber-700/70 bg-amber-50 dark:bg-amber-950/60 text-xs text-amber-900 dark:text-amber-200">
          {storageWarning}
        </div>
      )}

      {/* Subtle partial-sheet time warning with instant Start/Shift controls (no re-scan needed) */}
      {rules.showPartialSheetTimeWarning &&
        !hasExplicitTimeColumn &&
        rows.length > 0 &&
        rows.length < rules.maxHoursPerSheet && (
          <div className="px-4 py-2.5 border-b border-amber-200 dark:border-amber-700/70 bg-amber-50/80 dark:bg-amber-950/60 text-xs text-amber-950 dark:text-amber-100 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <Clock className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400 shrink-0" />
              <span>
                Only <strong>{rows.length}</strong> rows found without a Time column — times start from{' '}
                <strong className="font-mono">{String(startHour).padStart(2, '0')}00</strong>. Adjust below without re-scanning:
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {onRebaseStartHour && (
                <select
                  value={startHour}
                  onChange={(e) => onRebaseStartHour(Number(e.target.value))}
                  aria-label="Set Row 1 start hour"
                  className="h-7 px-2 text-xs font-mono font-medium text-slate-900 dark:text-slate-100 bg-white dark:bg-[#111827] border border-amber-300 dark:border-amber-600/70 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  {ALL_HOURS_24.map((hr) => (
                    <option key={hr} value={hr}>
                      Start {String(hr).padStart(2, '0')}00
                    </option>
                  ))}
                </select>
              )}
              {onShiftAllTimes && (
                <div className="inline-flex items-center rounded border border-amber-300 dark:border-amber-600/70 bg-white dark:bg-[#111827] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => onShiftAllTimes(-1)}
                    className="px-2 h-7 text-[11px] font-mono font-semibold text-slate-700 dark:text-slate-300 hover:bg-amber-100 dark:hover:bg-amber-900/60 border-r border-amber-200 dark:border-amber-700/70"
                    title="Shift all row times 1 hour earlier"
                  >
                    -1h
                  </button>
                  <button
                    type="button"
                    onClick={() => onShiftAllTimes(1)}
                    className="px-2 h-7 text-[11px] font-mono font-semibold text-slate-700 dark:text-slate-300 hover:bg-amber-100 dark:hover:bg-amber-900/60"
                    title="Shift all row times 1 hour later"
                  >
                    +1h
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

      {/* All Areas Min/Max Summary Cards — see every split area's own Min & Max simultaneously */}
      {rules.showAllFeedersMinMaxCards && columns.length > 1 && (
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-700/80 bg-slate-50/60 dark:bg-slate-900/60">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wide">
              All Areas Min / Max ({columns.length})
            </span>
            <div className="flex items-center gap-2">
              {hasSourceZones && onGenerateCheckCrops && (
                <button
                  type="button"
                  onClick={() => openCheckCropTab(safeKpiIdx)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 dark:text-cyan-400 hover:underline whitespace-nowrap"
                >
                  <Eye className="w-3 h-3" />
                  <span>Check Crop</span>
                </button>
              )}
              <span className="text-[11px] text-slate-500 dark:text-slate-400 hidden sm:inline">Tap a card to inspect</span>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
            {columns.map((col, idx) => {
              const s = perColumnStats[idx];
              const meta = columnMeta[idx];
              const phaseLabel = formatMetaPhase(meta);
              const isActive = idx === safeKpiIdx;
              const urTok = rules.urTokens[0] || 'U/R';
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    setSelectedKpiIdx(idx);
                    setFocusTarget(null);
                  }}
                  className={`text-left px-3 py-2.5 rounded-lg border transition-colors min-w-0 ${
                    isActive
                      ? 'bg-blue-50/70 dark:bg-blue-950/60 border-blue-600 ring-1 ring-blue-600'
                      : 'bg-white dark:bg-[#111827] border-slate-200 dark:border-slate-700/80 hover:border-slate-300 dark:hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5 min-w-0">
                    <div className="min-w-0 flex items-center gap-1.5">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">{col}</span>
                      {phaseLabel && (
                        <span className="text-[10px] font-mono text-blue-700 dark:text-cyan-300 shrink-0">
                          {phaseLabel}
                        </span>
                      )}
                    </div>
                    {s.urCount > 0 && (
                      <span className="text-[10px] font-mono text-indigo-700 dark:text-indigo-300 shrink-0">
                        {urTok}: {s.urCount}
                      </span>
                    )}
                  </div>
                  {s.allDayStatus ? (
                    <div className="text-xs font-mono font-semibold text-slate-700 dark:text-slate-300 truncate">
                      {s.allDayStatus}
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <div className="min-w-0">
                        <span className="block text-[10px] font-medium text-red-700 dark:text-rose-400">MAX</span>
                        <span className="block font-mono tabular-nums font-semibold text-red-900 dark:text-rose-300 truncate">
                          {s.max === null
                            ? '—'
                            : s.count === 1 && countUrAsZero && s.urCount === 1
                              ? `${formatNumber(rules.urNumericValue, rules.displayDecimals)} (${urTok})`
                              : formatNumber(s.max, rules.displayDecimals)}
                        </span>
                        <span className="block font-mono text-[10px] text-slate-500 dark:text-slate-400 truncate">
                          {s.maxCoords.length > 0 ? `@ ${formatTimesShort(s.maxCoords, rules.maxTieTimesShown, rules)}` : '—'}
                        </span>
                      </div>
                      <div className="min-w-0 border-l border-slate-100 dark:border-slate-800 pl-2">
                        <span className="block text-[10px] font-medium text-teal-700 dark:text-emerald-400">MIN</span>
                        <span className="block font-mono tabular-nums font-semibold text-teal-900 dark:text-emerald-300 truncate">
                          {s.min === null
                            ? '—'
                            : countUrAsZero && s.urCount > 0 && s.min === rules.urNumericValue
                              ? `${formatNumber(rules.urNumericValue, rules.displayDecimals)} (${urTok})`
                              : formatNumber(s.min, rules.displayDecimals)}
                        </span>
                        <span className="block font-mono text-[10px] text-slate-500 dark:text-slate-400 truncate">
                          {s.min === null
                            ? s.count === 1
                              ? '1 hr only'
                              : '—'
                            : `@ ${formatTimesShort(s.minCoords, rules.maxTieTimesShown, rules)}`}
                        </span>
                      </div>
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Compact selector pill row when All Areas Cards are hidden */}
      {!rules.showAllFeedersMinMaxCards && columns.length > 1 && (
        <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#111827] flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-1">Area:</span>
          {columns.map((col, idx) => {
            const meta = columnMeta[idx];
            const isActive = idx === safeKpiIdx;
            return (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  setSelectedKpiIdx(idx);
                  setFocusTarget(null);
                }}
                className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-blue-700 text-white border-blue-700'
                    : 'bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700/80 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {col}
                {meta?.type === 'voltage' ? ' (V)' : meta?.type === 'load' ? ' (L)' : ''}
              </button>
            );
          })}
        </div>
      )}

      {/* Time-Linked KPI Strip */}
      <div
        className={`grid border-b border-slate-200 dark:border-slate-700/80 bg-slate-50/40 dark:bg-slate-900/40 ${
          rules.includeAverage ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2 sm:grid-cols-3'
        }`}
      >
        {activeStats.allDayStatus ? (
          <div className="col-span-2 px-4 py-3.5 border-b sm:border-b-0 sm:border-r border-slate-200 dark:border-slate-700/80 flex flex-col justify-center">
            <span className="block text-xs font-medium text-slate-600 dark:text-slate-300">
              {activeColumnName ? `${activeColumnName} · Full Day Status` : 'Full Day Status'}
            </span>
            <span className="mt-0.5 block text-xl font-semibold font-mono text-slate-900 dark:text-slate-100 truncate">
              {activeStats.allDayStatus}
            </span>
            <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              No numeric load readings in this column (2400 hrs status)
            </span>
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={() => jumpToTarget('min')}
              className={`px-4 py-3.5 text-left border-b sm:border-b-0 border-r border-slate-200 dark:border-slate-700/80 transition-colors hover:bg-teal-50/60 dark:hover:bg-teal-950/60 ${
                focusTarget === 'min' ? 'bg-teal-50 dark:bg-teal-950/60' : ''
              }`}
            >
              <span className="block text-xs font-medium text-teal-800 dark:text-emerald-300 truncate">
                Min{activeColumnName ? ` · ${activeColumnName}` : ''}
                {activeColumnMeta ? ` (${formatMetaPhase(activeColumnMeta)})` : ''}
              </span>
              <span className="mt-0.5 block text-xl font-semibold font-mono tabular-nums text-teal-900 dark:text-emerald-300 truncate">
                {activeStats.min === null
                  ? '—'
                  : countUrAsZero && activeStats.urCount > 0 && activeStats.min === rules.urNumericValue
                    ? `${formatNumber(rules.urNumericValue, rules.displayDecimals)} (${rules.urTokens[0] || 'U/R'})`
                    : formatNumber(activeStats.min, rules.displayDecimals)}
              </span>
              <span className="block text-[11px] font-mono text-slate-600 dark:text-slate-300 mt-0.5 truncate">
                {activeStats.min === null
                  ? activeStats.count === 1
                    ? 'Only 1 hr (no Min)'
                    : 'No readings'
                  : `@ ${formatTimesShort(activeStats.minCoords, rules.maxTieTimesShown, rules)}`}
              </span>
            </button>

            <button
              type="button"
              onClick={() => jumpToTarget('max')}
              className={`px-4 py-3.5 text-left border-b sm:border-b-0 sm:border-r border-slate-200 dark:border-slate-700/80 transition-colors hover:bg-red-50/60 dark:hover:bg-rose-950/60 ${
                focusTarget === 'max' ? 'bg-red-50 dark:bg-rose-950/60' : ''
              }`}
            >
              <span className="block text-xs font-medium text-red-800 dark:text-rose-300 truncate">
                Max{activeColumnName ? ` · ${activeColumnName}` : ''}
                {activeColumnMeta ? ` (${formatMetaPhase(activeColumnMeta)})` : ''}
              </span>
              <span className="mt-0.5 block text-xl font-semibold font-mono tabular-nums text-red-900 dark:text-rose-300 truncate">
                {activeStats.max === null
                  ? '—'
                  : activeStats.count === 1 && countUrAsZero && activeStats.urCount === 1
                    ? `${formatNumber(rules.urNumericValue, rules.displayDecimals)} (${rules.urTokens[0] || 'U/R'})`
                    : formatNumber(activeStats.max, rules.displayDecimals)}
              </span>
              <span className="block text-[11px] font-mono text-slate-600 dark:text-slate-300 mt-0.5 truncate">
                @ {formatTimesShort(activeStats.maxCoords, rules.maxTieTimesShown, rules)}
              </span>
            </button>
          </>
        )}

        <div className={`px-4 py-3.5 ${rules.includeAverage ? 'border-r border-slate-200 dark:border-slate-700/80' : ''}`}>
          <span className="block text-xs font-medium text-slate-600 dark:text-slate-300">{rules.urTokens[0] || 'U/R'} (No Load)</span>
          <span className="mt-0.5 block text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {activeStats.urCount}
          </span>
          <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
            {activeStats.urCount > 0
              ? `${activeStats.urTimes.slice(0, rules.maxTieTimesShown).join(', ')} hrs`
              : `${activeStats.ignoredTextCount} status ignored`}
          </span>
        </div>

        {rules.includeAverage && (
          <div className="px-4 py-3.5">
            <span className="block text-xs font-medium text-slate-600 dark:text-slate-300">Average</span>
            <span className="mt-0.5 block text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {formatNumber(activeStats.avg, Math.min(2, rules.displayDecimals))}
            </span>
            <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
              {activeStats.urCount > 0 && activeStats.activeMin !== null
                ? `Active min: ${formatNumber(activeStats.activeMin, rules.displayDecimals)}`
                : `${activeStats.count} valid ${activeColumnMeta?.type === 'voltage' ? 'volt' : 'readings'}`}
            </span>
          </div>
        )}
      </div>

      {rules.warnWhenAllEqual &&
        activeStats.count >= 2 &&
        activeStats.min !== null &&
        activeStats.min === activeStats.max && (
          <div className="px-5 py-2 border-b border-amber-200 dark:border-amber-700/70 bg-amber-50/70 dark:bg-amber-950/60 text-xs text-amber-900 dark:text-amber-200">
            All {activeStats.count} valid readings for <strong>{activeColumnName || 'this feeder'}</strong> are equal ({formatNumber(activeStats.min, rules.displayDecimals)}). Check the <strong>Raw AI &amp; Crop</strong> tab to confirm your marked corners aligned cleanly with the column.
          </div>
        )}

      {/* Actionable summary & smart verification bar */}
      <div className="px-5 py-2.5 border-b border-slate-100 dark:border-slate-800 bg-white dark:bg-[#111827] text-xs text-slate-600 dark:text-slate-300 flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-xl leading-relaxed">{result.rawSummary}</p>
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {verifyTargets.length > 0 && (
            <button
              type="button"
              disabled={isVerifying}
              onClick={() => onVerifyDoubtful(verifyTargets)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap shrink-0"
              title="Checks the other 2 backup phase columns ONLY for these doubtful hours"
            >
              {isVerifying ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Verifying…</span>
                </>
              ) : (
                <>
                  <CheckCheck className="w-3.5 h-3.5" />
                  <span>Verify {verifyTargets.length} (3-Phase)</span>
                </>
              )}
            </button>
          )}
          {pendingDecimalSuggestions > 0 && (
            <button
              type="button"
              onClick={onApplyAllSuggestions}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-700/70 rounded-lg hover:bg-amber-100 dark:hover:bg-amber-900/60 whitespace-nowrap shrink-0"
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span>Fix {pendingDecimalSuggestions} decimals</span>
            </button>
          )}
        </div>
      </div>

      {/* View Switcher & U/R rule toggle */}
      <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-700/80 flex flex-wrap items-center justify-between gap-2 bg-slate-50/50 dark:bg-slate-900/50">
        <div className="inline-flex items-center p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-lg max-w-full overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setActiveTab('grid')}
            className={`px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'grid' ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Hourly Grid
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('feeders')}
            className={`px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'feeders' ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            By Feeder
          </button>
          {hasSourceZones && onGenerateCheckCrops && (
            <button
              type="button"
              onClick={() => openCheckCropTab(safeKpiIdx)}
              className={`inline-flex items-center gap-1 px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'check' ? 'bg-white dark:bg-[#111827] text-blue-700 dark:text-cyan-300 shadow-xs font-semibold' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Check Crop</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveTab('raw')}
            className={`px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'raw' ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Raw AI
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none whitespace-nowrap">
            <input
              type="checkbox"
              checked={countUrAsZero}
              onChange={onToggleCountUrAsZero}
              className="rounded border-slate-300 dark:border-slate-600 text-blue-700 dark:text-cyan-400 focus:ring-blue-600"
            />
            <span>U/R = 0 in Min</span>
          </label>
          {activeTab === 'grid' && onShiftAllTimes && rows.length > 0 && (
            <div className="inline-flex items-center rounded-md border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#111827] overflow-hidden">
              <button
                type="button"
                onClick={() => onShiftAllTimes(-1)}
                className="px-2 py-1.5 text-[11px] font-mono font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 border-r border-slate-200 dark:border-slate-700/80"
                title="Shift all row times 1 hour earlier"
              >
                -1h
              </button>
              <button
                type="button"
                onClick={() => onShiftAllTimes(1)}
                className="px-2 py-1.5 text-[11px] font-mono font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                title="Shift all row times 1 hour later"
              >
                +1h
              </button>
            </div>
          )}
          {activeTab === 'grid' && (
            <button
              type="button"
              onClick={onAddRow}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Hour</span>
            </button>
          )}
        </div>
      </div>

      {/* Hourly Editable Grid */}
      {activeTab === 'grid' && (
        <div className="flex-1 overflow-auto max-h-[540px]">
          <table className="w-full border-collapse text-sm">
            <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700/80 text-xs font-semibold text-slate-600 dark:text-slate-300">
              <tr>
                <th className="py-2.5 pl-4 pr-2 text-left w-28 whitespace-nowrap">Time (0100–2400)</th>
                {columns.map((col, idx) => {
                  const meta = columnMeta[idx];
                  return (
                    <th key={idx} className="py-2.5 px-3 text-right whitespace-nowrap">
                      <span className="text-slate-900 dark:text-slate-100">{col}</span>
                      {meta?.type && meta.type !== 'data' && (
                        <span className="ml-1.5 text-[10px] font-normal text-slate-500 dark:text-slate-400">
                          {meta.type === 'voltage' ? 'Volt' : 'Load'}
                        </span>
                      )}
                    </th>
                  );
                })}
                <th className="py-2.5 pl-2 pr-3 text-right w-10">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.map((row, rowIdx) => (
                <tr key={row.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/60 transition-colors">
                  <td className="py-2 pl-4 pr-2 font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap align-top">
                    {editingTime?.rowIdx === rowIdx ? (
                      <input
                        type="text"
                        autoFocus
                        value={editingTime.draft}
                        onChange={(e) => setEditingTime({ rowIdx, draft: e.target.value })}
                        onBlur={() => {
                          onUpdateTimeLabel(rowIdx, editingTime.draft);
                          setEditingTime(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            onUpdateTimeLabel(rowIdx, editingTime.draft);
                            setEditingTime(null);
                          } else if (e.key === 'Escape') {
                            setEditingTime(null);
                          }
                        }}
                        className="w-16 px-1.5 py-0.5 font-mono text-xs bg-white dark:bg-[#111827] border border-blue-600 rounded focus:outline-none"
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => setEditingTime({ rowIdx, draft: row.timeLabel })}
                        className="font-semibold hover:text-blue-700 dark:hover:text-cyan-300 hover:underline rounded px-1 -ml-1"
                        title="Click to edit hour (e.g. 0100..2400)"
                      >
                        {normalizeFourDigitTime(row.timeLabel, row.timeLabel, rules)}
                      </button>
                    )}
                  </td>
                  {columns.map((_, colIdx) => {
                    const cell = row.cells[colIdx] ?? {
                      rawText: '',
                      kind: 'blank' as const,
                      numericValue: null,
                      suggestedValue: null,
                      decimalMissing: false,
                      confidence: 'high' as const,
                      note: '',
                    };
                    const key = `${rowIdx}-${colIdx}`;
                    const isMin = minKeySet.has(key);
                    const isMax = maxKeySet.has(key);
                    const hasPendingDecimal =
                      cell.kind === 'number' &&
                      cell.decimalMissing &&
                      cell.suggestedValue !== null &&
                      cell.suggestedValue !== cell.numericValue &&
                      !cell.isEdited &&
                      !cell.isAppliedSuggestion;
                    const isLowConf =
                      (cell.confidence === 'low' && !cell.isEdited && !cell.isVerified3Phase) ||
                      (cell.kind === 'number' && !cell.isEdited && isValueOutOfRange(cell.numericValue, rules));
                    const isEditing =
                      editingCell?.rowIdx === rowIdx && editingCell?.colIdx === colIdx;
                    const isFocused =
                      (focusTarget === 'min' && isMin) || (focusTarget === 'max' && isMax);

                    let cellBg = '';
                    if (isMin) cellBg = 'bg-teal-50/70 dark:bg-teal-950/50';
                    else if (isMax) cellBg = 'bg-red-50/70 dark:bg-rose-950/50';
                    else if (cell.kind === 'ur') cellBg = 'bg-indigo-50/50 dark:bg-indigo-950/50';
                    else if (hasPendingDecimal || isLowConf) cellBg = 'bg-amber-50/60 dark:bg-amber-950/50';

                    const displayLabel =
                      cell.kind === 'ur'
                        ? rules.urTokens[0] || 'U/R'
                        : cell.kind === 'ignored_text'
                          ? cell.rawText || 'S/D'
                          : cell.kind === 'number' && cell.numericValue !== null
                            ? formatNumber(cell.numericValue, rules.displayDecimals)
                            : '—';

                    return (
                      <td
                        key={colIdx}
                        id={`cell-${rowIdx}-${colIdx}`}
                        className={`py-1.5 px-3 text-right align-top transition-colors ${cellBg} ${
                          isFocused ? 'ring-2 ring-inset ring-blue-600' : ''
                        }`}
                      >
                        {isEditing ? (
                          <input
                            type="text"
                            autoFocus
                            value={editingCell.draft}
                            onChange={(e) =>
                              setEditingCell({ rowIdx, colIdx, draft: e.target.value })
                            }
                            onBlur={() => {
                              onUpdateCell(rowIdx, colIdx, editingCell.draft);
                              setEditingCell(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                onUpdateCell(rowIdx, colIdx, editingCell.draft);
                                setEditingCell(null);
                              } else if (e.key === 'Escape') {
                                setEditingCell(null);
                              }
                            }}
                            className="w-full max-w-[100px] ml-auto px-2 py-1 text-right font-mono tabular-nums text-sm bg-white dark:bg-[#111827] border border-blue-600 rounded focus:outline-none"
                            placeholder="num / U/R / S/D"
                          />
                        ) : (
                          <div className="flex flex-col items-end">
                            <button
                              type="button"
                              onClick={() =>
                                setEditingCell({
                                  rowIdx,
                                  colIdx,
                                  draft:
                                    cell.kind === 'ur'
                                      ? 'U/R'
                                      : cell.kind === 'ignored_text'
                                        ? cell.rawText
                                        : cell.numericValue !== null
                                          ? formatNumber(cell.numericValue)
                                          : '',
                                })
                              }
                              className={`font-mono tabular-nums text-sm rounded px-1 -mr-1 min-h-[26px] inline-flex items-center hover:underline ${
                                cell.kind === 'ignored_text'
                                  ? 'text-slate-400 dark:text-slate-500 line-through'
                                  : cell.kind === 'ur'
                                    ? 'text-indigo-800 dark:text-indigo-300 font-semibold'
                                    : 'text-slate-900 dark:text-slate-100 hover:text-blue-700 dark:hover:text-cyan-300'
                              }`}
                              title={cell.note || `Raw: "${cell.rawText || 'blank'}" — click to edit (type number, U/R, or S/D)`}
                            >
                              {displayLabel}
                            </button>

                            <div className="flex flex-wrap items-center justify-end gap-1.5 text-[10px] leading-tight">
                              {isMin && <span className="font-semibold text-teal-800 dark:text-emerald-300">MIN</span>}
                              {isMax && <span className="font-semibold text-red-800 dark:text-rose-300">MAX</span>}
                              {cell.kind === 'ur' && (
                                <span className="text-indigo-700 dark:text-indigo-300">No load</span>
                              )}
                              {cell.kind === 'ignored_text' && (
                                <span className="text-slate-400 dark:text-slate-500">Ignored</span>
                              )}
                              {hasPendingDecimal && (
                                <button
                                  type="button"
                                  onClick={() => onApplySuggestion(rowIdx, colIdx)}
                                  className="font-medium text-amber-800 dark:text-amber-300 underline underline-offset-2 hover:text-amber-950 dark:hover:text-amber-100"
                                >
                                  Use {formatNumber(cell.suggestedValue, rules.displayDecimals)}?
                                </button>
                              )}
                              {!hasPendingDecimal && isLowConf && (
                                <span className="font-medium text-amber-800 dark:text-amber-300">Check</span>
                              )}
                              {cell.isVerified3Phase && cell.phaseValues && (
                                <span className="text-teal-700 dark:text-emerald-400 font-mono">
                                  3-Ph: {cell.phaseValues.join('|')}
                                </span>
                              )}
                              {cell.isEdited && <span className="text-slate-400 dark:text-slate-500">Edited</span>}
                            </div>
                          </div>
                        )}
                      </td>
                    );
                  })}
                  <td className="py-2 pl-2 pr-3 text-right align-top">
                    <button
                      type="button"
                      onClick={() => onDeleteRow(rowIdx)}
                      className="p-1 text-slate-400 dark:text-slate-500 hover:text-red-700 dark:hover:text-rose-400 rounded"
                      aria-label={`Delete hour ${row.timeLabel}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="px-4 py-2.5 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50/40 dark:bg-slate-900/40">
            Click any cell to edit (type a number, <strong>U/R</strong> for no load, or <strong>S/D</strong> / <strong>B/D</strong> / <strong>Trip</strong> to ignore). Click any Time label to adjust hours.
          </div>
        </div>
      )}

      {/* Per-Feeder Min/Max with Time */}
      {activeTab === 'feeders' && (
        <div className="flex-1 overflow-auto max-h-[540px]">
            <table className="w-full border-collapse text-sm">
              <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700/80 text-xs font-semibold text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="py-2.5 px-4 text-left">Feeder / Column</th>
                  <th className="py-2.5 px-3 text-right text-red-800 dark:text-rose-300">Max</th>
                  <th className="py-2.5 px-3 text-right">Time</th>
                  <th className="py-2.5 px-3 text-right text-teal-800 dark:text-emerald-300 border-l border-slate-200 dark:border-slate-700/80">Min</th>
                  <th className="py-2.5 px-3 text-right">Time</th>
                  <th className="py-2.5 px-3 text-right border-l border-slate-200 dark:border-slate-700/80">{rules.urTokens[0] || 'U/R'}</th>
                  <th className="py-2.5 px-3 text-right">Ignored</th>
                  {rules.includeAverage && <th className="py-2.5 px-4 text-right">Avg</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {columns.map((col, idx) => {
                  const s = perColumnStats[idx];
                  const meta = columnMeta[idx];
                  return (
                    <tr key={idx} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/60 align-top">
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900 dark:text-slate-100">{col}</div>
                        <div className="text-[11px] font-mono text-blue-700 dark:text-cyan-300">
                          {formatMetaPhase(meta) || (meta?.type === 'voltage' ? 'Voltage' : meta?.type === 'load' ? 'Load' : 'Area')}
                        </div>
                      </td>
                      {s.allDayStatus ? (
                        <td colSpan={4} className="py-3 px-3 text-center">
                          <div className="font-semibold text-slate-700 dark:text-slate-300">{s.allDayStatus}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">All day status (no load)</div>
                        </td>
                      ) : (
                        <>
                          <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-red-900 dark:text-rose-300 whitespace-nowrap">
                            {s.max === null
                              ? '—'
                              : s.count === 1 && countUrAsZero && s.urCount === 1
                                ? `${formatNumber(rules.urNumericValue, rules.displayDecimals)} (${rules.urTokens[0] || 'U/R'})`
                                : formatNumber(s.max, rules.displayDecimals)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {s.maxCoords.length > 0 ? formatTimesPlain(s.maxCoords, rules.maxTieTimesShown, rules) : '—'}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-teal-900 dark:text-emerald-300 border-l border-slate-100 dark:border-slate-800 whitespace-nowrap">
                            {s.min === null
                              ? '—'
                              : countUrAsZero && s.urCount > 0 && s.min === rules.urNumericValue
                                ? `${formatNumber(rules.urNumericValue, rules.displayDecimals)} (${rules.urTokens[0] || 'U/R'})`
                                : formatNumber(s.min, rules.displayDecimals)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {s.min === null
                              ? s.count === 1
                                ? '1 hr only'
                                : '—'
                              : s.minCoords.length > 0
                                ? formatTimesPlain(s.minCoords, rules.maxTieTimesShown, rules)
                                : '—'}
                          </td>
                        </>
                      )}
                      <td className="py-3 px-3 text-right border-l border-slate-100 dark:border-slate-800">
                        <div className="font-mono tabular-nums text-indigo-800 dark:text-indigo-300 font-medium">
                          {s.urCount}
                        </div>
                        {s.urCount > 0 && (
                          <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                            {s.urTimes.slice(0, rules.maxTieTimesShown).join(', ')}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {s.ignoredTextCount}
                      </td>
                      {rules.includeAverage && (
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                          {formatNumber(s.avg, Math.min(2, rules.displayDecimals))}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
        </div>
      )}

      {/* Manual Side-by-Side Crop Verification View (ALL 1, 2, or 3 accuracy cols + inline edit!) */}
      {activeTab === 'check' && (() => {
        const list = checkCrops ?? [];
        const safeIdx = checkZoneIdx < list.length ? checkZoneIdx : 0;
        const activeCrop = list[safeIdx];
        const colIdx = activeCrop
          ? columnMeta.findIndex((m) => m.id === activeCrop.zoneId)
          : -1;
        const effectiveColIdx = colIdx >= 0 ? colIdx : safeIdx;
        const colStat = perColumnStats[effectiveColIdx];

        return (
          <div className="flex-1 overflow-auto max-h-[680px] p-3 sm:p-4 space-y-4 min-w-0">
            {list.length === 0 ? (
              <div className="py-10 text-center space-y-2">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  No column crop available yet.
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Keep the original photo loaded on the Scanner screen, then tap <strong>Refresh Crop</strong>.
                </p>
                {onGenerateCheckCrops && (
                  <button
                    type="button"
                    onClick={() => openCheckCropTab(safeKpiIdx)}
                    className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Refresh Crop</span>
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full">
                    {list.map((item, idx) => (
                      <button
                        key={item.zoneId}
                        type="button"
                        onClick={() => setCheckZoneIdx(idx)}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap shrink-0 transition-colors ${
                          idx === safeIdx
                            ? 'bg-blue-700 text-white border-blue-700'
                            : 'bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {item.label} ({item.phaseCount} Ph)
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowFullCropZoom((v) => !v)}
                      className="px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      {showFullCropZoom ? 'Fit Column' : 'Full Zoom'}
                    </button>
                    <button
                      type="button"
                      onClick={() => openCheckCropTab(safeIdx)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 dark:text-cyan-400 border border-blue-200 dark:border-blue-800 rounded-md hover:bg-blue-50 dark:hover:bg-blue-950/60 whitespace-nowrap"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Refresh</span>
                    </button>
                  </div>
                </div>

                {activeCrop && (
                  <>
                    {/* Mini Max/Min readout for the inspected column */}
                    {colStat && !colStat.allDayStatus && (
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700/80">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {activeCrop.label} · {activeCrop.phaseCount} Phase{activeCrop.phaseCount > 1 ? 's (all cols shown below)' : ''}
                        </span>
                        <span className="font-mono text-red-800 dark:text-rose-300">
                          MAX {colStat.max !== null ? formatNumber(colStat.max, rules.displayDecimals) : '—'}
                        </span>
                        <span className="font-mono text-teal-800 dark:text-emerald-300">
                          MIN {colStat.min !== null ? formatNumber(colStat.min, rules.displayDecimals) : '—'}
                        </span>
                      </div>
                    )}

                    {/* Row-by-row aligned verification table: Time | Photo Strip (all 1/2/3 cols) | Editable Value */}
                    <div className="border border-slate-200 dark:border-slate-700/80 rounded-lg overflow-x-auto">
                      <table className="w-full border-collapse text-xs">
                        <thead className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700/80 text-slate-600 dark:text-slate-300 font-semibold">
                          <tr>
                            <th className="py-2 px-2.5 text-left w-16 whitespace-nowrap">Time</th>
                            <th className="py-2 px-2.5 text-left">
                              Photo Cell Strip ({activeCrop.phaseCount} {activeCrop.phaseCount === 1 ? 'Col' : 'Cols'})
                            </th>
                            <th className="py-2 px-2.5 text-right w-28 whitespace-nowrap">Extracted</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {rows.map((row, rIdx) => {
                            const cell = row.cells[effectiveColIdx];
                            const cellKey = `${rIdx}-${effectiveColIdx}`;
                            const isMin = minKeySet.has(cellKey);
                            const isMax = maxKeySet.has(cellKey);
                            const stripUrl = activeCrop.rowStrips[rIdx];
                            const rawDisplay =
                              cell?.kind === 'ur'
                                ? rules.urTokens[0] || 'U/R'
                                : cell?.kind === 'ignored_text'
                                  ? cell.rawText || 'S/D'
                                  : cell?.kind === 'number' && cell.numericValue !== null
                                    ? formatNumber(cell.numericValue, rules.displayDecimals)
                                    : '';

                            return (
                              <tr
                                key={row.id}
                                className={
                                  isMin
                                    ? 'bg-teal-50/70 dark:bg-teal-950/40'
                                    : isMax
                                      ? 'bg-red-50/70 dark:bg-rose-950/40'
                                      : 'bg-white dark:bg-[#111827]'
                                }
                              >
                                <td className="py-1.5 px-2.5 font-mono font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap align-middle">
                                  <div>{normalizeFourDigitTime(row.timeLabel, row.timeLabel, rules)}</div>
                                  {isMax && (
                                    <span className="inline-block text-[9px] font-bold text-red-700 dark:text-rose-400">
                                      MAX
                                    </span>
                                  )}
                                  {isMin && (
                                    <span className="inline-block text-[9px] font-bold text-teal-700 dark:text-emerald-400">
                                      MIN
                                    </span>
                                  )}
                                </td>
                                <td className="py-1 px-2 align-middle">
                                  {stripUrl ? (
                                    <img
                                      src={stripUrl}
                                      alt={`${activeCrop.label} row ${row.timeLabel}`}
                                      className="block w-full max-w-[320px] min-w-[120px] h-auto rounded border border-slate-300 dark:border-slate-600 bg-white"
                                      loading="lazy"
                                    />
                                  ) : (
                                    <span className="text-slate-400">—</span>
                                  )}
                                </td>
                                <td className="py-1.5 px-2.5 text-right align-middle">
                                  <input
                                    type="text"
                                    key={`chk-${row.id}-${effectiveColIdx}-${rawDisplay}`}
                                    defaultValue={rawDisplay}
                                    onBlur={(e) => {
                                      if (e.target.value.trim() !== rawDisplay.trim()) {
                                        onUpdateCell(rIdx, effectiveColIdx, e.target.value);
                                      }
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        (e.currentTarget as HTMLInputElement).blur();
                                      }
                                    }}
                                    placeholder="—"
                                    className="w-20 sm:w-24 h-8 px-2 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                                    aria-label={`${activeCrop.label} value at ${row.timeLabel}`}
                                  />
                                  {cell?.kind === 'ur' && (
                                    <div className="text-[9px] font-mono text-indigo-700 dark:text-indigo-300 mt-0.5">
                                      No Load
                                    </div>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Full rectified column photo (all 1/2/3 accuracy columns together) */}
                    <div className="space-y-1.5">
                      <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Full Column Photo — {activeCrop.label} ({activeCrop.phaseCount} {activeCrop.phaseCount === 1 ? 'Column' : 'Columns incl. accuracy backup'})
                      </div>
                      <div className="bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700/80 rounded-lg p-2 overflow-auto max-h-[460px] flex justify-center">
                        <img
                          src={activeCrop.fullColumnUrl}
                          alt={`Full rectified column crop for ${activeCrop.label}`}
                          className={`rounded border border-slate-300 dark:border-slate-600 bg-white ${
                            showFullCropZoom ? 'max-w-none w-auto' : 'max-w-full h-auto'
                          }`}
                        />
                      </div>
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        );
      })()}

      {/* Raw AI Output + Actual Stitched Crop Preview */}
      {activeTab === 'raw' && (
        <div className="flex-1 overflow-auto max-h-[540px] divide-y divide-slate-200 dark:divide-slate-800">
          {stitchedPreviewUrl && (
            <div className="p-4">
              <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                Exact Lean Image Sent to Vision AI ({result.usedStitchedZones ? 'Selected 1-col zones stitched' : 'Full crop'})
              </h3>
              <div className="bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700/80 rounded-lg p-3 overflow-auto max-h-64 flex justify-center">
                <img
                  src={stitchedPreviewUrl}
                  alt="Prepared crop image sent to Vision AI"
                  className="max-h-56 w-auto rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-[#111827]"
                />
              </div>
            </div>
          )}

          {verifyPreviewUrl && (
            <div className="p-4">
              <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                3-Phase Verification Strip (Only Doubtful Hours)
              </h3>
              <div className="bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700/80 rounded-lg p-3 overflow-auto">
                <img
                  src={verifyPreviewUrl}
                  alt="3-phase backup verification bands for doubtful rows"
                  className="max-w-full h-auto rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-[#111827]"
                />
              </div>
            </div>
          )}

          <div className="p-4">
            <div className="flex items-center justify-between gap-2 mb-2">
              <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Raw Text Returned by Vision AI ({result.modelUsed})
              </h3>
              <button
                type="button"
                onClick={() => handleCopy('raw', result.rawTranscript)}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
              >
                {copiedKey === 'raw' ? <Check className="w-3.5 h-3.5 text-teal-700 dark:text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedKey === 'raw' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <pre className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 font-mono text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap overflow-x-auto leading-relaxed">
              {result.rawTranscript || 'No transcript returned.'}
            </pre>
          </div>

          <div className="p-4">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Ignored Text &amp; Outage Marks</h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {result.ignoredItems.length > 0 ? result.ignoredItems.join(' · ') : 'None detected.'}
            </p>
          </div>
        </div>
      )}
    </div>
  );
});
