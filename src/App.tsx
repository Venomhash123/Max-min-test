import { useEffect, useRef, useState } from 'react';
import { Loader2, Moon, ScanLine, Sun } from 'lucide-react';
import { ImagePrepPanel, type ImagePrepHandle } from './components/ImagePrepPanel';
import { ExtractionPanel } from './components/ExtractionPanel';
import { RegisterScanPanel } from './components/RegisterScanPanel';
import { RegisterView } from './components/RegisterView';
import { RulesView } from './components/RulesView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { applyTheme, getInitialTheme, type ThemeMode } from './utils/theme';
import type {
  DecimalMode,
  ExtractedRegisterRow,
  ExtractedRow,
  ExtractionResponse,
  KeyPoolStatus,
  RegisterEntry,
  RegisterExtractionResponse,
  ScanErrorInfo,
  ScanMode,
  ScanZone,
  TokenUsage,
  VerifyResponseItem,
  VerifyTarget,
  ZoneMetaInput,
  ZoneType,
} from './types';
import {
  buildRegisterFeeders,
  getTodayIsoDate,
  loadRegister,
  normalizeFourDigitTime,
  saveRegister,
} from './utils/stats';
import {
  DEFAULT_RULES,
  isMatchingBlankToken,
  isMatchingUrToken,
  loadRules,
  matchStatusTextLabel,
  saveRules,
  type AppRules,
} from './utils/rules';

type PageView = 'scanner' | 'register' | 'rules' | 'privacy';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
const apiUrl = (path: string) => `${API_BASE_URL}${path}`;

const ALL_START_HOURS = Array.from({ length: 24 }, (_, i) => i + 1);

function formatHourOption(hr: number): string {
  return `${String(hr).padStart(2, '0')}00`;
}

function shiftRowTimeLabel(rawLabel: string, deltaHours: number, rules: AppRules): string {
  const digits = rawLabel.replace(/\D/g, '');
  const hRaw = digits.length >= 3 ? Number.parseInt(digits.slice(0, digits.length - 2), 10) : Number.parseInt(digits, 10);
  if (!Number.isFinite(hRaw)) return rawLabel;
  const mins = digits.length >= 3 ? digits.slice(-2) : '00';
  const normalizedZero = hRaw === 24 ? 0 : ((hRaw % 24) + 24) % 24;
  const shifted = ((normalizedZero + deltaHours) % 24 + 24) % 24;
  const candidate =
    shifted === 0 && rules.midnightFormat === '2400'
      ? `24${mins}`
      : `${String(shifted).padStart(2, '0')}${mins}`;
  return normalizeFourDigitTime(candidate, candidate, rules);
}

export default function App() {
  const prepRef = useRef<ImagePrepHandle | null>(null);

  const [theme, setTheme] = useState<ThemeMode>(() => getInitialTheme());
  const [rules, setRules] = useState<AppRules>(() => loadRules());

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const toggleTheme = () => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  const [view, setView] = useState<PageView>('scanner');
  const [scanMode, setScanMode] = useState<ScanMode>(() => loadRules().defaultScanMode);
  const [imageSrc, setImageSrc] = useState<string>('');
  const [imageName, setImageName] = useState<string>('No Photo Selected');
  const [zones, setZones] = useState<ScanZone[]>([]);

  const [sheetDate, setSheetDate] = useState<string>(getTodayIsoDate());
  const [startHour, setStartHour] = useState<number>(() => loadRules().defaultStartHour);
  const [decimalMode, setDecimalMode] = useState<DecimalMode>(() => loadRules().defaultDecimalMode);
  const [hintNote, setHintNote] = useState<string>('');

  // Register photo mode options
  const [regMonth, setRegMonth] = useState<string>(getTodayIsoDate().slice(0, 7));
  const [regFeederName, setRegFeederName] = useState<string>(() => loadRules().defaultRegFeederName);
  const [regFeederType, setRegFeederType] = useState<ZoneType>(() => loadRules().defaultRegFeederType);
  const [regResult, setRegResult] = useState<RegisterExtractionResponse | null>(null);
  const [regRows, setRegRows] = useState<ExtractedRegisterRow[]>([]);
  const [regJustSaved, setRegJustSaved] = useState<boolean>(false);

  const countUrAsZero = rules.countUrAsZero;

  const handleRulesChange = (next: AppRules) => {
    setRules(next);
    saveRules(next);
    setJustSaved(false);
  };

  const handleResetAllRules = () => {
    setRules(DEFAULT_RULES);
    saveRules(DEFAULT_RULES);
    setStartHour(DEFAULT_RULES.defaultStartHour);
    setDecimalMode(DEFAULT_RULES.defaultDecimalMode);
    setRegFeederName(DEFAULT_RULES.defaultRegFeederName);
    setRegFeederType(DEFAULT_RULES.defaultRegFeederType);
    setJustSaved(false);
  };

  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isVerifying, setIsVerifying] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [scanErrorInfo, setScanErrorInfo] = useState<ScanErrorInfo | null>(null);
  const [result, setResult] = useState<ExtractionResponse | null>(null);
  const [rows, setRows] = useState<ExtractedRow[]>([]);
  const [columns, setColumns] = useState<string[]>([]);
  const [columnMeta, setColumnMeta] = useState<ZoneMetaInput[]>([]);
  const [stitchedPreviewUrl, setStitchedPreviewUrl] = useState<string | null>(null);
  const [verifyPreviewUrl, setVerifyPreviewUrl] = useState<string | null>(null);
  const [lastScanHadTimeCol, setLastScanHadTimeCol] = useState<boolean>(false);

  const [registerEntries, setRegisterEntries] = useState<RegisterEntry[]>([]);
  const [justSaved, setJustSaved] = useState<boolean>(false);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const [keyStatus, setKeyStatus] = useState<KeyPoolStatus | null>(null);
  const [selectedKeyIndex, setSelectedKeyIndex] = useState<number | null>(null);

  const refreshKeyStatus = async () => {
    try {
      const r = await fetch(apiUrl('/api/key-status'));
      if (r.ok) {
        const data = (await r.json()) as KeyPoolStatus;
        setKeyStatus(data);
        setSelectedKeyIndex((prev) => (prev === null ? data.activeKeyIndex : prev));
      }
    } catch {
      // Ignore network errors cleanly
    }
  };

  const resetKeyUsage = async () => {
    try {
      const r = await fetch(apiUrl('/api/key-status/reset'), { method: 'POST' });
      if (r.ok) {
        setKeyStatus((await r.json()) as KeyPoolStatus);
      }
    } catch {
      // Ignore network errors cleanly
    }
  };

  const handleSelectKey = async (index: number): Promise<number | null> => {
    setSelectedKeyIndex(index);
    try {
      const r = await fetch(apiUrl('/api/key-status/select'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ index }),
      });
      if (r.ok) {
        const data = (await r.json()) as KeyPoolStatus;
        setKeyStatus(data);
        setSelectedKeyIndex(data.activeKeyIndex);
        return data.activeKeyIndex;
      }
    } catch {
      // Keep local selection fallback
    }
    return index;
  };

  const handleNextKey = async (): Promise<number | null> => {
    try {
      const r = await fetch(apiUrl('/api/key-status/next'), { method: 'POST' });
      if (r.ok) {
        const data = (await r.json()) as KeyPoolStatus;
        setKeyStatus(data);
        setSelectedKeyIndex(data.activeKeyIndex);
        return data.activeKeyIndex;
      }
    } catch {
      // Ignore network error
    }
    return null;
  };

  useEffect(() => {
    setRegisterEntries(loadRegister());
    void refreshKeyStatus();
  }, []);

  useEffect(() => {
    if (view === 'privacy') {
      void refreshKeyStatus();
    }
  }, [view]);

  const handleScanModeChange = (nextMode: ScanMode) => {
    if (nextMode === scanMode) return;
    setScanMode(nextMode);
    setError(null);
    setStitchedPreviewUrl(null);
    setVerifyPreviewUrl(null);
    if (nextMode === 'register') {
      setZones([]);
    }
  };

  const handleImageSelected = (src: string, name: string) => {
    setImageSrc(src);
    setImageName(name);
    setZones([]);
    setStitchedPreviewUrl(null);
    setVerifyPreviewUrl(null);
    setError(null);
    setScanErrorInfo(null);
    setJustSaved(false);
    setRegJustSaved(false);
  };

  const handleClearImage = () => {
    setImageSrc('');
    setImageName('No Photo Selected');
    setZones([]);
    setStitchedPreviewUrl(null);
    setVerifyPreviewUrl(null);
    setError(null);
    setScanErrorInfo(null);
  };

  const handleRunScan = async (overrideKeyIndex?: number) => {
    if (view !== 'scanner') {
      setView('scanner');
      return;
    }
    if (!imageSrc) {
      setError('Please upload or capture a photo first.');
      setScanErrorInfo({ message: 'Please upload or capture a photo first.' });
      return;
    }
    if (!prepRef.current) return;

    setIsLoading(true);
    setError(null);
    setScanErrorInfo(null);
    setJustSaved(false);
    setRegJustSaved(false);
    setVerifyPreviewUrl(null);
    setStorageWarning(null);

    const preferredKeyIndex =
      typeof overrideKeyIndex === 'number'
        ? overrideKeyIndex
        : selectedKeyIndex !== null
          ? selectedKeyIndex
          : undefined;

    const controller = new AbortController();
    const timeoutMs = Math.max(15, Math.min(120, rules.scanTimeoutSec || 35)) * 1000;
    const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);

    try {
      const prepared = prepRef.current.getPreparedExtraction();
      setStitchedPreviewUrl(prepared.previewDataUrl);

      if (scanMode === 'register') {
        const response = await fetch(apiUrl('/api/extract-register'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: prepared.base64,
            mimeType: prepared.mimeType,
            month: regMonth,
            feederName: regFeederName.trim() || rules.defaultRegFeederName,
            feederType: regFeederType,
            hintNote: hintNote.trim(),
            preferredKeyIndex,
            rules,
          }),
          signal: controller.signal,
        });

        const payload = (await response.json()) as RegisterExtractionResponse & {
          error?: string;
          status?: number;
          failedKeyLabel?: string;
          failedKeyIndex?: number;
          hasNextKey?: boolean;
          nextKeyLabel?: string;
        };
        if (!response.ok) {
          const msg = payload.error || 'Could not extract daily register rows.';
          setScanErrorInfo({
            message: msg,
            status: payload.status ?? response.status,
            failedKeyLabel: payload.failedKeyLabel,
            failedKeyIndex: payload.failedKeyIndex,
            hasNextKey: payload.hasNextKey,
            nextKeyLabel: payload.nextKeyLabel,
          });
          throw new Error(msg);
        }

        setRegResult(payload);
        setRegRows(payload.rows);
      } else {
        const response = await fetch(apiUrl('/api/extract'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: prepared.base64,
            mimeType: prepared.mimeType,
            decimalMode,
            hintNote: hintNote.trim(),
            zones: prepared.zoneMeta,
            startHour,
            usedStitchedZones: prepared.usedStitchedZones,
            preferredKeyIndex,
            rules,
          }),
          signal: controller.signal,
        });

        const payload = (await response.json()) as ExtractionResponse & {
          error?: string;
          status?: number;
          failedKeyLabel?: string;
          failedKeyIndex?: number;
          hasNextKey?: boolean;
          nextKeyLabel?: string;
        };

        if (!response.ok) {
          const msg = payload.error || 'Could not extract digits from the image.';
          setScanErrorInfo({
            message: msg,
            status: payload.status ?? response.status,
            failedKeyLabel: payload.failedKeyLabel,
            failedKeyIndex: payload.failedKeyIndex,
            hasNextKey: payload.hasNextKey,
            nextKeyLabel: payload.nextKeyLabel,
          });
          throw new Error(msg);
        }

        setResult(payload);
        setColumns(payload.columns);
        setColumnMeta(payload.columnMeta || []);
        setRows(payload.rows);
        setLastScanHadTimeCol(prepared.zoneMeta.some((z) => z.type === 'time'));
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        const timeoutMsg = `Scanning timed out after ${rules.scanTimeoutSec || 35} seconds. Try tightening your marked corners or switching to the next key.`;
        setError(timeoutMsg);
        setScanErrorInfo((prev) =>
          prev ?? {
            message: timeoutMsg,
            hasNextKey: Boolean(keyStatus && keyStatus.totalKeys > 1),
          },
        );
      } else {
        const msg = err instanceof Error ? err.message : 'Something went wrong while scanning.';
        setError(msg);
        setScanErrorInfo((prev) => prev ?? { message: msg });
      }
    } finally {
      window.clearTimeout(timeoutId);
      setIsLoading(false);
      void refreshKeyStatus();
    }
  };

  const handleNextKeyAndRetry = async () => {
    const nextIdx = await handleNextKey();
    if (nextIdx !== null) {
      void handleRunScan(nextIdx);
    } else {
      void handleRunScan();
    }
  };

  const handleVerifyDoubtful = async (targets: VerifyTarget[]) => {
    if (!prepRef.current || targets.length === 0) return;
    setIsVerifying(true);
    setError(null);

    try {
      const strip = prepRef.current.getVerificationStrip(targets, rows.length);
      setVerifyPreviewUrl(strip.previewDataUrl);

      const response = await fetch(apiUrl('/api/verify-cells'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: strip.base64,
          mimeType: strip.mimeType,
          targets,
          preferredKeyIndex: selectedKeyIndex !== null ? selectedKeyIndex : undefined,
          rules,
        }),
      });

      const payload = (await response.json()) as {
        results?: VerifyResponseItem[];
        tokenUsage?: TokenUsage;
        error?: string;
        status?: number;
        failedKeyLabel?: string;
        failedKeyIndex?: number;
        hasNextKey?: boolean;
        nextKeyLabel?: string;
      };

      if (!response.ok || !Array.isArray(payload.results)) {
        const msg = payload.error || 'Could not verify 3-phase backup columns.';
        setScanErrorInfo({
          message: msg,
          status: payload.status ?? response.status,
          failedKeyLabel: payload.failedKeyLabel,
          failedKeyIndex: payload.failedKeyIndex,
          hasNextKey: payload.hasNextKey,
          nextKeyLabel: payload.nextKeyLabel,
        });
        throw new Error(msg);
      }

      const byKey = new Map(payload.results.map((item) => [`${item.rowIdx}-${item.colIdx}`, item]));

      setRows((prev) =>
        prev.map((row, rIdx) => ({
          ...row,
          cells: row.cells.map((cell, cIdx) => {
            const verified = byKey.get(`${rIdx}-${cIdx}`);
            if (!verified) return cell;
            return {
              ...cell,
              rawText: verified.resolvedRaw || cell.rawText,
              kind: verified.kind,
              numericValue: verified.numericValue,
              suggestedValue: verified.numericValue,
              decimalMissing: false,
              confidence: 'high',
              note: verified.note,
              isVerified3Phase: true,
              phaseValues: verified.phases,
            };
          }),
        })),
      );
      if (payload.tokenUsage) {
        const verifyTok = payload.tokenUsage;
        setResult((prev) => {
          if (!prev) return prev;
          const prevTok = prev.tokenUsage ?? { inputTokens: 0, outputTokens: 0, thoughtTokens: 0, totalTokens: 0 };
          return {
            ...prev,
            tokenUsage: {
              inputTokens: prevTok.inputTokens + verifyTok.inputTokens,
              outputTokens: prevTok.outputTokens + verifyTok.outputTokens,
              thoughtTokens: prevTok.thoughtTokens + verifyTok.thoughtTokens,
              totalTokens: prevTok.totalTokens + verifyTok.totalTokens,
            },
          };
        });
      }
      setJustSaved(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setIsVerifying(false);
      void refreshKeyStatus();
    }
  };

  const handleUpdateCell = (rowIdx: number, colIdx: number, rawInput: string) => {
    const trimmed = rawInput.trim();

    setRows((prev) =>
      prev.map((row, rIdx) => {
        if (rIdx !== rowIdx) return row;
        const nextCells = [...row.cells];
        const existing = nextCells[colIdx] ?? {
          rawText: '',
          kind: 'blank' as const,
          numericValue: null,
          suggestedValue: null,
          decimalMissing: false,
          confidence: 'high' as const,
          note: '',
        };

        if (isMatchingBlankToken(trimmed, rules)) {
          nextCells[colIdx] = {
            ...existing,
            rawText: '',
            kind: 'blank',
            numericValue: null,
            isEdited: true,
            note: 'Cleared manually',
          };
        } else if (isMatchingUrToken(trimmed, rules)) {
          const urLabel = rules.urTokens[0] || 'U/R';
          nextCells[colIdx] = {
            ...existing,
            rawText: urLabel,
            kind: 'ur',
            numericValue: rules.urNumericValue,
            decimalMissing: false,
            isEdited: true,
            note: `${urLabel} (No load = ${rules.urNumericValue})`,
          };
        } else if (/^-?\d+(?:\.\d+)?$/.test(trimmed.replace(/,/g, ''))) {
          const num = Number(trimmed.replace(/,/g, ''));
          nextCells[colIdx] = {
            ...existing,
            rawText: trimmed,
            kind: 'number',
            numericValue: Number.isFinite(num) ? num : null,
            decimalMissing: false,
            isEdited: true,
            note: 'Edited manually',
          };
        } else {
          const statusLabel = matchStatusTextLabel(trimmed, rules) || trimmed.toUpperCase();
          nextCells[colIdx] = {
            ...existing,
            rawText: statusLabel,
            kind: 'ignored_text',
            numericValue: null,
            decimalMissing: false,
            isEdited: true,
            note: `Status text ignored: ${statusLabel}`,
          };
        }

        return { ...row, cells: nextCells };
      }),
    );
    setJustSaved(false);
  };

  const handleUpdateTimeLabel = (rowIdx: number, nextTime: string) => {
    const fallback = rows[rowIdx]?.timeLabel || '0100';
    const cleaned = normalizeFourDigitTime(nextTime, fallback, rules).slice(0, 8) || fallback;
    setRows((prev) => prev.map((r, idx) => (idx === rowIdx ? { ...r, timeLabel: cleaned } : r)));
    setJustSaved(false);
  };

  const handleShiftAllTimes = (deltaHours: number) => {
    setStartHour((prev) => {
      const zeroBased = prev === 24 ? 0 : ((prev % 24) + 24) % 24;
      const next = ((zeroBased + deltaHours) % 24 + 24) % 24;
      return next === 0 ? 24 : next;
    });
    setRows((prev) =>
      prev.map((r) => ({
        ...r,
        timeLabel: shiftRowTimeLabel(r.timeLabel, deltaHours, rules),
      })),
    );
    setJustSaved(false);
  };

  const handleRebaseStartHour = (nextStartHour: number) => {
    const safeStart = Math.max(1, Math.min(24, Math.round(nextStartHour)));
    setStartHour(safeStart);
    setRows((prev) =>
      prev.map((r, idx) => {
        const raw = ((safeStart + idx - 1) % 24) + 1;
        const label =
          raw === 24 && rules.midnightFormat === '0000'
            ? '0000'
            : `${String(raw).padStart(2, '0')}00`;
        return {
          ...r,
          timeLabel: normalizeFourDigitTime(label, label, rules),
        };
      }),
    );
    setJustSaved(false);
  };

  const handleApplySuggestion = (rowIdx: number, colIdx: number) => {
    setRows((prev) =>
      prev.map((row, rIdx) => {
        if (rIdx !== rowIdx) return row;
        const nextCells = [...row.cells];
        const cell = nextCells[colIdx];
        if (!cell || cell.suggestedValue === null) return row;
        nextCells[colIdx] = {
          ...cell,
          numericValue: cell.suggestedValue,
          isAppliedSuggestion: true,
        };
        return { ...row, cells: nextCells };
      }),
    );
    setJustSaved(false);
  };

  const handleApplyAllSuggestions = () => {
    setRows((prev) =>
      prev.map((row) => ({
        ...row,
        cells: row.cells.map((cell) => {
          if (
            cell.kind === 'number' &&
            cell.decimalMissing &&
            cell.suggestedValue !== null &&
            cell.suggestedValue !== cell.numericValue &&
            !cell.isEdited
          ) {
            return {
              ...cell,
              numericValue: cell.suggestedValue,
              isAppliedSuggestion: true,
            };
          }
          return cell;
        }),
      })),
    );
    setJustSaved(false);
  };

  const handleAddRow = () => {
    setRows((prev) => {
      const nextIdx = prev.length;
      const hr = ((startHour + nextIdx - 1) % 24) + 1;
      const nextRow: ExtractedRow = {
        id: `row-custom-${Date.now()}`,
        rowNumber: nextIdx + 1,
        timeLabel: `${String(hr).padStart(2, '0')}00`,
        cells: columns.map(() => ({
          rawText: '',
          kind: 'blank' as const,
          numericValue: null,
          suggestedValue: null,
          decimalMissing: false,
          confidence: 'high' as const,
          note: '',
          isEdited: true,
        })),
      };
      return [...prev, nextRow];
    });
    setJustSaved(false);
  };

  const handleDeleteRow = (rowIdx: number) => {
    setRows((prev) => prev.filter((_, idx) => idx !== rowIdx));
    setJustSaved(false);
  };

  const handleSaveToRegister = () => {
    if (!result) return;
    const feeders = buildRegisterFeeders(columns, columnMeta, rows, countUrAsZero, rules);
    const entry: RegisterEntry = {
      id: `reg-${Date.now()}`,
      date: sheetDate || getTodayIsoDate(),
      savedAt: new Date().toISOString(),
      sheetTitle: result.sheetTitle,
      feeders,
      columns,
      columnMeta,
      rows,
      rawSummary: result.rawSummary,
      detectedFormat: result.detectedFormat,
    };
    const next = [entry, ...registerEntries];
    setRegisterEntries(next);
    const savedOk = saveRegister(next, rules.maxRegisterEntries);
    setStorageWarning(
      savedOk ? null : 'Device storage is nearly full — delete old history entries to free space.',
    );
    setJustSaved(true);
  };

  const handleAddManualEntry = (entry: RegisterEntry) => {
    const next = [entry, ...registerEntries];
    setRegisterEntries(next);
    const savedOk = saveRegister(next, rules.maxRegisterEntries);
    setStorageWarning(
      savedOk ? null : 'Device storage is nearly full — delete old history entries to free space.',
    );
  };

  const handleUpdateRegRow = (rowIdx: number, patch: Partial<ExtractedRegisterRow>) => {
    setRegRows((prev) => prev.map((r, i) => (i === rowIdx ? { ...r, ...patch, isEdited: true } : r)));
    setRegJustSaved(false);
  };

  const handleUpdateRegValue = (rowIdx: number, field: 'max' | 'min', rawInput: string) => {
    const trimmed = rawInput.trim();
    setRegRows((prev) =>
      prev.map((r, i) => {
        if (i !== rowIdx) return r;
        if (isMatchingBlankToken(trimmed, rules)) {
          return field === 'max'
            ? { ...r, max: null, maxIsUr: false, statusText: null, isEdited: true }
            : { ...r, min: null, minIsUr: false, isEdited: true };
        }
        if (isMatchingUrToken(trimmed, rules)) {
          return field === 'max'
            ? { ...r, max: rules.urNumericValue, maxIsUr: true, statusText: null, isEdited: true }
            : { ...r, min: rules.urNumericValue, minIsUr: true, statusText: null, isEdited: true };
        }
        if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
          const num = Number(trimmed);
          return field === 'max'
            ? { ...r, max: num, maxIsUr: false, statusText: null, isEdited: true }
            : { ...r, min: num, minIsUr: false, statusText: null, isEdited: true };
        }
        const label = matchStatusTextLabel(trimmed, rules) || trimmed;
        return { ...r, statusText: label, max: null, min: null, maxIsUr: false, minIsUr: false, isEdited: true };
      }),
    );
    setRegJustSaved(false);
  };

  const handleAddRegRow = () => {
    const nextDay = String(Math.min(31, regRows.length + 1)).padStart(2, '0');
    setRegRows((prev) => [
      ...prev,
      {
        id: `reg-custom-${Date.now()}`,
        date: `${regMonth}-${nextDay}`,
        rawDate: nextDay,
        max: null,
        maxTime: '',
        min: null,
        minTime: '',
        statusText: null,
        confidence: 'high',
        isEdited: true,
      },
    ]);
    setRegJustSaved(false);
  };

  const handleDeleteRegRow = (rowIdx: number) => {
    setRegRows((prev) => prev.filter((_, i) => i !== rowIdx));
    setRegJustSaved(false);
  };

  const handleSaveScannedRegister = () => {
    if (!regResult || regRows.length === 0) return;
    const nowIso = new Date().toISOString();
    const newEntries: RegisterEntry[] = regRows.map((r, i) => ({
      id: `regscan-${Date.now()}-${i}`,
      date: r.date,
      savedAt: nowIso,
      sheetTitle: regResult.sheetTitle,
      feeders: [
        {
          id: `regscan-${Date.now()}-${i}-f`,
          name: regResult.feederName,
          type: regResult.feederType,
          max: r.statusText ? null : r.max,
          maxTime: r.maxTime,
          min: r.statusText ? null : r.min,
          minTime: r.minTime,
          minIsUr: Boolean(r.minIsUr),
          avg: null,
          urCount: r.minIsUr || r.maxIsUr ? 1 : 0,
          urTimes: r.minIsUr && r.minTime ? [r.minTime] : [],
          ignoredCount: 0,
          statusText: r.statusText,
          readingsCount: r.statusText ? 0 : r.max !== null && r.min !== null ? 2 : r.max !== null ? 1 : 0,
        },
      ],
    }));
    const next = [...newEntries, ...registerEntries];
    setRegisterEntries(next);
    const savedOk = saveRegister(next, rules.maxRegisterEntries);
    setStorageWarning(
      savedOk ? null : 'Device storage is nearly full — delete old history entries to free space.',
    );
    setRegJustSaved(true);
  };

  const handleLoadRegisterEntry = (entry: RegisterEntry) => {
    if (!entry.rows || !entry.columns) return;
    const safeMeta: ZoneMetaInput[] =
      entry.columnMeta ??
      entry.columns.map((label, i) => ({
        id: `saved-${i}`,
        label,
        type: 'load',
        isThreePhase: false,
      }));
    setResult({
      sheetTitle: `${entry.sheetTitle} (${entry.date})`,
      columns: entry.columns,
      columnMeta: safeMeta,
      rows: entry.rows,
      ignoredItems: [],
      rawSummary: entry.rawSummary || `Loaded from register (${entry.date}).`,
      rawTranscript: entry.rows
        .map(
          (r) =>
            `${r.timeLabel}: ${r.cells
              .map((c) => (c.kind === 'ur' ? 'U/R' : c.numericValue !== null ? c.numericValue : '-'))
              .join(' | ')}`,
        )
        .join('\n'),
      detectedFormat: entry.detectedFormat || 'Mixed',
      modelUsed: 'saved-register',
      durationMs: 0,
      usedStitchedZones: false,
      startHour: 1,
    });
    setSheetDate(entry.date);
    setColumns(entry.columns);
    setColumnMeta(safeMeta);
    setRows(entry.rows);
    setStitchedPreviewUrl(null);
    setVerifyPreviewUrl(null);
    setError(null);
    setJustSaved(true);
    setView('scanner');
  };

  const handleDeleteRegisterEntry = (id: string) => {
    const next = registerEntries.filter((item) => item.id !== id);
    setRegisterEntries(next);
    saveRegister(next, rules.maxRegisterEntries);
  };

  const handleClearRegister = () => {
    setRegisterEntries([]);
    saveRegister([]);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F3F6FB] dark:bg-[#0B1120] text-[#0F172A] dark:text-[#F1F5F9] overflow-x-clip transition-colors">
      {/* Decorated Bijlighar Header — auto-adjusts cleanly on Android 7 small screens & desktops */}
      <header className="sticky top-0 z-20 bg-white dark:bg-[#0F172A] border-b border-slate-200 dark:border-slate-800 shadow-xs">
        <div className="h-0.5 w-full bg-gradient-to-r from-blue-700 via-cyan-500 to-amber-500" />
        <div className="max-w-[1440px] mx-auto px-3 sm:px-6 py-2.5 sm:py-0 sm:h-16 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-6">
          {/* Row 1 on mobile: Brand Icon + Title + Theme/Install/Scan */}
          <div className="flex items-center justify-between gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setView('scanner')}
              className="flex items-center gap-2.5 min-w-0 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded-lg"
            >
              <img
                src="/bijlighar-icon.png"
                alt="Bijlighar icon"
                className="w-9 h-9 rounded-xl shadow-sm ring-1 ring-amber-400/40 shrink-0 object-cover"
              />
              <div className="text-left min-w-0">
                <div className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white leading-tight truncate">
                  LogSheet Scanner
                </div>
                <div className="text-[10px] font-medium text-blue-700 dark:text-amber-400 tracking-wide uppercase leading-none">
                  Bijlighar Edition
                </div>
              </div>
            </button>

            {/* Mobile right actions */}
            <div className="flex items-center gap-1.5 sm:hidden shrink-0">
              <PWAInstallButton />
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-amber-300 hover:bg-slate-100 dark:hover:bg-slate-700 shrink-0"
              >
                {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => void handleRunScan()}
                disabled={isLoading && view === 'scanner'}
                className="inline-flex items-center gap-1.5 px-3 h-9 text-xs font-semibold text-white bg-gradient-to-r from-blue-700 to-blue-600 hover:from-blue-800 hover:to-blue-700 rounded-lg disabled:opacity-60 shadow-xs whitespace-nowrap shrink-0"
              >
                {isLoading && view === 'scanner' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ScanLine className="w-3.5 h-3.5" />
                )}
                <span>{view === 'scanner' ? 'Scan' : 'Scanner'}</span>
              </button>
            </div>
          </div>

          {/* Nav — horizontal scrollable strip on compact mobile phones so nothing ever clips */}
          <nav className="flex items-center gap-1 sm:gap-5 text-xs sm:text-sm font-medium overflow-x-auto no-scrollbar border-t sm:border-t-0 border-slate-100 dark:border-slate-800 pt-2 sm:pt-0">
            {(
              [
                { id: 'scanner', label: 'Scanner' },
                { id: 'register', label: `History${registerEntries.length > 0 ? ` (${registerEntries.length})` : ''}` },
                { id: 'rules', label: 'Rules' },
                { id: 'privacy', label: 'Info' },
              ] as Array<{ id: PageView; label: string }>
            ).map((tab) => {
              const active = view === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setView(tab.id)}
                  className={`px-3 sm:px-1 py-1.5 sm:py-1 rounded-md sm:rounded-none whitespace-nowrap shrink-0 transition-colors sm:border-b-2 ${
                    active
                      ? 'bg-blue-50 text-blue-800 dark:bg-blue-950/70 dark:text-amber-300 sm:bg-transparent sm:dark:bg-transparent sm:text-slate-900 sm:dark:text-white sm:border-blue-700 sm:dark:border-amber-400 font-semibold'
                      : 'text-slate-600 dark:text-slate-400 sm:border-transparent hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          {/* Desktop right actions */}
          <div className="hidden sm:flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
              className="inline-flex items-center gap-1.5 px-3 h-10 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-amber-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              <span className="hidden md:inline">{theme === 'dark' ? 'Light' : 'Dark'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleRunScan()}
              disabled={isLoading && view === 'scanner'}
              className="inline-flex items-center gap-2 px-4 h-10 text-sm font-semibold text-white bg-gradient-to-r from-blue-700 to-blue-600 hover:from-blue-800 hover:to-blue-700 rounded-lg disabled:opacity-60 transition-colors shadow-sm whitespace-nowrap shrink-0"
            >
              {isLoading && view === 'scanner' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Scanning…</span>
                </>
              ) : (
                <>
                  <ScanLine className="w-4 h-4" />
                  <span>
                    {view === 'scanner'
                      ? scanMode === 'register'
                        ? 'Scan Register'
                        : zones.length > 0
                          ? `Scan ${zones.length} ${zones.length === 1 ? 'Area' : 'Areas'}`
                          : 'Extract Digits'
                      : 'Open Scanner'}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-[1440px] mx-auto px-3 sm:px-6 py-4 sm:py-6 min-w-0">
        {view === 'scanner' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2.5 p-3 sm:p-3.5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 shadow-xs">
              <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                {/* Explicit Photo Type Switcher: Log Sheet vs Daily Register */}
                <div
                  className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg shrink-0 border border-slate-200 dark:border-slate-700"
                  role="group"
                  aria-label="Photo type"
                >
                  <button
                    type="button"
                    onClick={() => handleScanModeChange('logsheet')}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                      scanMode === 'logsheet'
                        ? 'bg-white dark:bg-blue-700 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Log Sheet
                  </button>
                  <button
                    type="button"
                    onClick={() => handleScanModeChange('register')}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                      scanMode === 'register'
                        ? 'bg-white dark:bg-blue-700 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Register
                  </button>
                </div>

                {scanMode === 'logsheet' ? (
                  <>
                    <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                      <span className="whitespace-nowrap">Date</span>
                      <input
                        type="date"
                        value={sheetDate}
                        onChange={(e) => setSheetDate(e.target.value)}
                        className="h-9 px-2 text-xs font-mono font-medium text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </label>

                    <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                      <span className="whitespace-nowrap">Start</span>
                      <select
                        value={startHour === 0 ? 24 : startHour}
                        onChange={(e) => setStartHour(Number(e.target.value))}
                        className="h-9 px-2 text-xs font-mono font-medium text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                      >
                        {ALL_START_HOURS.map((hr) => (
                          <option key={hr} value={hr}>
                            {formatHourOption(hr)}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                      <span className="whitespace-nowrap">Decimals</span>
                      <select
                        value={decimalMode}
                        onChange={(e) => setDecimalMode(e.target.value as DecimalMode)}
                        className="h-9 px-2 text-xs font-medium text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                      >
                        <option value="auto">Auto (Int &amp; Decimal)</option>
                        <option value="two_decimals">Expect 2 decimals</option>
                        <option value="preserve">Keep exact text</option>
                      </select>
                    </label>
                  </>
                ) : (
                  <>
                    <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                      <span className="whitespace-nowrap">Month</span>
                      <input
                        type="month"
                        value={regMonth}
                        onChange={(e) => setRegMonth(e.target.value)}
                        className="h-9 px-2 text-xs font-mono font-medium text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </label>

                    <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                      <span className="whitespace-nowrap">Feeder</span>
                      <input
                        type="text"
                        value={regFeederName}
                        onChange={(e) => setRegFeederName(e.target.value)}
                        maxLength={24}
                        placeholder="33kV Volt"
                        className="h-9 w-28 sm:w-32 px-2 text-xs font-medium text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </label>

                    <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                      <span className="whitespace-nowrap">Type</span>
                      <select
                        value={regFeederType}
                        onChange={(e) => setRegFeederType(e.target.value as ZoneType)}
                        className="h-9 px-2 text-xs font-medium text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                      >
                        <option value="voltage">Voltage</option>
                        <option value="load">Load</option>
                      </select>
                    </label>
                  </>
                )}

                <input
                  type="text"
                  value={hintNote}
                  onChange={(e) => setHintNote(e.target.value)}
                  maxLength={180}
                  placeholder={scanMode === 'register' ? 'Optional hint (e.g. 33kV)' : 'Optional hint (e.g. ~33.2)'}
                  className="h-9 w-full sm:w-44 px-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />

                {keyStatus && keyStatus.slots.length > 0 && (
                  <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 max-w-full">
                    <span className="whitespace-nowrap">Key</span>
                    <select
                      value={selectedKeyIndex ?? keyStatus.activeKeyIndex}
                      onChange={(e) => void handleSelectKey(Number(e.target.value))}
                      aria-label="Choose active API key slot"
                      className="h-9 px-2 text-xs font-mono font-medium text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 max-w-[190px]"
                    >
                      {keyStatus.slots.map((slot) => (
                        <option key={slot.envName} value={slot.index}>
                          {slot.label}
                          {slot.maskedHint ? ` (${slot.maskedHint})` : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>

              <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                {scanMode === 'register'
                  ? rules.registerColumnOrder === 'min_first'
                    ? 'Date · Min · Time · Max · Time'
                    : 'Date · Max · Time · Min · Time'
                  : `Row 1 = ${String(startHour === 0 ? 24 : startHour).padStart(2, '0')}00 · ${rules.urTokens[0] || 'U/R'} = ${rules.countUrAsZero ? rules.urNumericValue : 'off'}`}
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
              <section className="lg:col-span-5 flex flex-col min-w-0">
                <ImagePrepPanel
                  ref={prepRef}
                  imageSrc={imageSrc}
                  imageName={imageName}
                  scanMode={scanMode}
                  zones={zones}
                  onZonesChange={setZones}
                  onImageSelected={handleImageSelected}
                  onClearImage={handleClearImage}
                  rules={rules}
                />
              </section>

              <section className="lg:col-span-7 flex flex-col min-w-0">
                {scanMode === 'register' ? (
                  <RegisterScanPanel
                    result={regResult}
                    rows={regRows}
                    stitchedPreviewUrl={stitchedPreviewUrl}
                    isLoading={isLoading}
                    error={error}
                    scanErrorInfo={scanErrorInfo}
                    justSaved={regJustSaved}
                    onRetry={() => void handleRunScan()}
                    onSwitchNextKeyAndRetry={() => void handleNextKeyAndRetry()}
                    onRunScan={() => void handleRunScan()}
                    onUpdateRow={handleUpdateRegRow}
                    onUpdateValue={handleUpdateRegValue}
                    onAddRow={handleAddRegRow}
                    onDeleteRow={handleDeleteRegRow}
                    onSaveAllToRegister={handleSaveScannedRegister}
                    rules={rules}
                  />
                ) : (
                  <ExtractionPanel
                    result={result}
                    rows={rows}
                    columns={columns}
                    columnMeta={columnMeta}
                    stitchedPreviewUrl={stitchedPreviewUrl}
                    verifyPreviewUrl={verifyPreviewUrl}
                    isLoading={isLoading}
                    isVerifying={isVerifying}
                    error={error}
                    scanErrorInfo={scanErrorInfo}
                    countUrAsZero={countUrAsZero}
                    onToggleCountUrAsZero={() => handleRulesChange({ ...rules, countUrAsZero: !rules.countUrAsZero })}
                    onRetry={() => void handleRunScan()}
                    onSwitchNextKeyAndRetry={() => void handleNextKeyAndRetry()}
                    onRunScan={() => void handleRunScan()}
                    onVerifyDoubtful={handleVerifyDoubtful}
                    onGenerateCheckCrops={() =>
                      prepRef.current?.getColumnCheckCrops(columnMeta, rows.length) ?? []
                    }
                    hasSourceZones={zones.length > 0 && columnMeta.length > 0}
                    onUpdateCell={handleUpdateCell}
                    onUpdateTimeLabel={handleUpdateTimeLabel}
                    onApplySuggestion={handleApplySuggestion}
                    onApplyAllSuggestions={handleApplyAllSuggestions}
                    onAddRow={handleAddRow}
                    onDeleteRow={handleDeleteRow}
                    sheetDate={sheetDate}
                    onSheetDateChange={setSheetDate}
                    onSaveToRegister={handleSaveToRegister}
                    justSaved={justSaved}
                    storageWarning={storageWarning}
                    startHour={startHour === 0 ? 24 : startHour}
                    hasExplicitTimeColumn={lastScanHadTimeCol}
                    onShiftAllTimes={handleShiftAllTimes}
                    onRebaseStartHour={handleRebaseStartHour}
                    rules={rules}
                  />
                )}
              </section>
            </div>
          </div>
        )}

        {view === 'register' && (
          <RegisterView
            entries={registerEntries}
            onLoadEntry={handleLoadRegisterEntry}
            onAddManualEntry={handleAddManualEntry}
            onDeleteEntry={handleDeleteRegisterEntry}
            onClearAll={handleClearRegister}
            onBackToScanner={() => setView('scanner')}
            rules={rules}
          />
        )}

        {view === 'rules' && (
          <RulesView
            rules={rules}
            onChange={handleRulesChange}
            onResetAll={handleResetAllRules}
          />
        )}

        {view === 'privacy' && (
          <div className="max-w-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-8 space-y-6 shadow-xs">
            <div className="flex items-center gap-3.5">
              <img
                src="/bijlighar-icon.png"
                alt="Bijlighar app icon"
                className="w-12 h-12 rounded-2xl shadow-md ring-1 ring-amber-400/40 shrink-0"
              />
              <div>
                <h1 className="text-lg sm:text-xl font-semibold text-slate-900 dark:text-white">
                  LogSheet Scanner — App &amp; Privacy Info
                </h1>
                <p className="mt-0.5 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  Only the straightened strips you mark are sent for scanning; your photos are never stored inside the app.
                </p>
              </div>
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800 text-sm">
              <div className="py-4">
                <h2 className="font-semibold text-slate-900 dark:text-white">1. Local 4-Corner Straightening &amp; 1-Column Speed</h2>
                <p className="mt-1 text-slate-600 dark:text-slate-300 leading-relaxed">
                  Tilted polygon straightening, area splitting, rotation, and B&amp;W contrast all run locally inside your browser before upload.
                </p>
              </div>
              <div className="py-4">
                <h2 className="font-semibold text-slate-900 dark:text-white">2. Stateless Server Processing</h2>
                <p className="mt-1 text-slate-600 dark:text-slate-300 leading-relaxed">
                  The stitched image is processed in memory with stateless handling (<span className="font-mono text-xs">store: false</span>) and never saved to Google Drive, Google Photos, or any database here.
                </p>
              </div>
              <div className="py-4">
                <h2 className="font-semibold text-slate-900 dark:text-white">3. Register Saved Locally in Your Browser</h2>
                <p className="mt-1 text-slate-600 dark:text-slate-300 leading-relaxed">
                  Your daily and monthly Min/Max register is stored in browser <span className="font-mono text-xs">localStorage</span> (numbers, dates, and times only) with one-click Delete and Clear All.
                </p>
              </div>
              <div className="py-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-semibold text-slate-900 dark:text-white">4. API Keys, Auto-Failover &amp; Live Token Usage</h2>
                  <div className="flex items-center gap-3">
                    {keyStatus && keyStatus.totalTokensUsed > 0 && (
                      <button
                        type="button"
                        onClick={() => void resetKeyUsage()}
                        className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                      >
                        Reset Counter
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void refreshKeyStatus()}
                      className="text-xs font-medium text-blue-700 dark:text-cyan-400 hover:underline"
                    >
                      Refresh
                    </button>
                  </div>
                </div>
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                  For security, API keys stay strictly on the server (never entered or saved in the browser). Add keys from separate Google accounts in <strong>Settings &gt; Secrets</strong> using{' '}
                  <span className="font-mono text-xs">GEMINI_API_KEY</span>,{' '}
                  <span className="font-mono text-xs">GEMINI_API_KEY_2</span>,{' '}
                  <span className="font-mono text-xs">GEMINI_API_KEY_3</span>, up to{' '}
                  <span className="font-mono text-xs">GEMINI_API_KEY_5</span> (or comma-separated{' '}
                  <span className="font-mono text-xs">GEMINI_API_KEYS</span>). If the active key hits its quota limit, the server automatically switches to the next available key.
                </p>
                {keyStatus && keyStatus.slots.length > 0 ? (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-3 gap-2 text-xs">
                      <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700">
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400">Active Key</span>
                        <span className="font-semibold text-slate-900 dark:text-white">{keyStatus.activeKeyLabel}</span>
                      </div>
                      <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700">
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400">Total Scans</span>
                        <span className="font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                          {keyStatus.totalCalls}
                        </span>
                      </div>
                      <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700">
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400">Tokens Used</span>
                        <span className="font-semibold font-mono tabular-nums text-blue-700 dark:text-cyan-300">
                          {keyStatus.totalTokensUsed.toLocaleString()}
                        </span>
                      </div>
                    </div>

                    <div className="border border-slate-200 dark:border-slate-700 rounded-lg divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                      {keyStatus.slots.map((slot) => (
                        <div key={slot.envName} className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="font-semibold text-slate-900 dark:text-slate-100">{slot.label}</span>
                              {slot.maskedHint && (
                                <span className="font-mono text-[11px] text-blue-700 dark:text-cyan-300">
                                  {slot.maskedHint}
                                </span>
                              )}
                              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{slot.envName}</span>
                            </div>
                            <div className="mt-0.5 text-[11px] font-mono text-slate-600 dark:text-slate-300">
                              {slot.calls} {slot.calls === 1 ? 'scan' : 'scans'} · {slot.totalTokens.toLocaleString()} tok
                              {slot.totalTokens > 0 && (
                                <span className="text-slate-500 dark:text-slate-400">
                                  {' '}(In {slot.inputTokens.toLocaleString()} / Out {slot.outputTokens.toLocaleString()}
                                  {slot.thoughtTokens > 0 ? ` / Think ${slot.thoughtTokens.toLocaleString()}` : ''})
                                </span>
                              )}
                              {slot.quotaHits > 0 && (
                                <span className="ml-1.5 text-amber-800 dark:text-amber-300">
                                  · {slot.quotaHits} quota hit{slot.quotaHits > 1 ? 's' : ''}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`font-medium ${
                                slot.status === 'active'
                                  ? 'text-teal-800 dark:text-emerald-300'
                                  : slot.status === 'cooldown'
                                    ? 'text-amber-800 dark:text-amber-300'
                                    : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {slot.status === 'active'
                                ? 'Active now'
                                : slot.status === 'cooldown'
                                  ? `Cooldown (${slot.cooldownRemainingSec}s)`
                                  : 'Backup ready'}
                            </span>
                            {slot.status !== 'active' && (
                              <button
                                type="button"
                                onClick={() => void handleSelectKey(slot.index)}
                                className="px-2 py-1 text-[11px] font-semibold text-blue-700 dark:text-cyan-300 bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 rounded hover:bg-blue-100 dark:hover:bg-blue-900/60"
                              >
                                Use
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>

                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                      Live counters above track exact tokens spent per scan &amp; per key on this server session. Google&apos;s API does not return remaining free quota inside responses — check each account&apos;s live remaining RPM/RPD meter in Google AI Studio (<span className="font-mono">aistudio.google.com/rate-limit</span>).
                    </p>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No server key slots detected yet. Add <span className="font-mono">GEMINI_API_KEY</span> in Settings &gt; Secrets.
                  </p>
                )}
              </div>
              <div className="py-4 space-y-1.5">
                <h2 className="font-semibold text-slate-900 dark:text-white">5. Android 7 APK Packaging Notes</h2>
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed text-xs">
                  This web app includes responsive mobile layouts (<span className="font-mono">viewport-fit=cover</span>), Bijlighar PNG icons (192px, 512px, maskable), and a PWA manifest. When packaging an APK via GitHub/Gradle for Android 7.0 (Nougat), set <span className="font-mono">minSdkVersion 24</span> along with <span className="font-mono">v1SigningEnabled true</span> and <span className="font-mono">v2SigningEnabled true</span> in your signing config.
                </p>
              </div>
            </div>
          </div>
        )}
      </main>
      <OfflineIndicator />
    </div>
  );
}
