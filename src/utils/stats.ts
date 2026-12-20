import type {
  CellCoord,
  ExtractedRow,
  NumericStats,
  RegisterEntry,
  RegisterFeederStat,
  ZoneMetaInput,
} from '../types';
import { DEFAULT_RULES, type AppRules } from './rules';

const REGISTER_STORAGE_KEY = 'logsheet_scanner_register_v2';

export function formatNumber(val: number | null, maxDecimals = DEFAULT_RULES.displayDecimals): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return Number(val.toFixed(maxDecimals)).toString();
}

export function normalizeFourDigitTime(
  raw: string,
  fallback = '',
  rules?: Pick<AppRules, 'midnightFormat' | 'timeDisplayFormat' | 'timeSeparatorsToStrip'>,
): string {
  const midnightFmt = rules?.midnightFormat ?? DEFAULT_RULES.midnightFormat;
  const displayFmt = rules?.timeDisplayFormat ?? DEFAULT_RULES.timeDisplayFormat;
  const seps = rules?.timeSeparatorsToStrip ?? DEFAULT_RULES.timeSeparatorsToStrip;

  let stripped = raw;
  if (seps) {
    for (const ch of seps) {
      stripped = stripped.split(ch).join('');
    }
  }
  const digits = stripped.replace(/[^0-9]/g, '');
  if (!digits) return fallback;

  const formatOut = (hh: number, mm: number): string => {
    const finalHh = hh === 0 && mm === 0 ? (midnightFmt === '0000' ? 0 : 24) : hh;
    const hStr = String(finalHh).padStart(2, '0');
    const mStr = String(mm).padStart(2, '0');
    return displayFmt === 'HH:MM' ? `${hStr}:${mStr}` : `${hStr}${mStr}`;
  };

  if (digits.length >= 3 && digits.length <= 4) {
    const padded = digits.padStart(4, '0');
    const hh = Number.parseInt(padded.slice(0, 2), 10);
    const mm = Number.parseInt(padded.slice(2, 4), 10);
    if (hh >= 0 && hh <= 24 && mm >= 0 && mm <= 59) {
      return formatOut(hh, mm);
    }
  }
  if (digits.length >= 1 && digits.length <= 2) {
    const hh = Number.parseInt(digits, 10);
    if (hh >= 0 && hh <= 24) {
      return formatOut(hh, 0);
    }
  }
  return raw.trim();
}

export function formatTimesPlain(
  coords: CellCoord[],
  maxShow = DEFAULT_RULES.maxTieTimesShown,
  rules?: Pick<AppRules, 'midnightFormat' | 'timeDisplayFormat' | 'timeSeparatorsToStrip'>,
): string {
  if (coords.length === 0) return '';
  const uniqueTimes = Array.from(
    new Set(coords.map((c) => normalizeFourDigitTime(c.timeLabel, c.timeLabel, rules))),
  );
  if (uniqueTimes.length <= maxShow) {
    return uniqueTimes.join(', ');
  }
  return `${uniqueTimes.slice(0, maxShow).join(', ')} +${uniqueTimes.length - maxShow}`;
}

export function formatTimesShort(
  coords: CellCoord[],
  maxShow = DEFAULT_RULES.maxTieTimesShown,
  rules?: Pick<AppRules, 'midnightFormat' | 'timeDisplayFormat' | 'timeSeparatorsToStrip'>,
): string {
  if (coords.length === 0) return 'No readings';
  const plain = formatTimesPlain(coords, maxShow, rules);
  return `${plain} hrs`;
}

export function formatDateShort(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString(undefined, { day: '2-digit', month: 'short' });
}

export function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-');
  const d = new Date(Number(y), Number(m) - 1, 1);
  if (Number.isNaN(d.getTime())) return ym;
  return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

export function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isValueOutOfRange(value: number | null, rules?: AppRules): boolean {
  if (value === null || !Number.isFinite(value) || !rules) return false;
  if (rules.minValueClamp !== null && value < rules.minValueClamp) return true;
  if (rules.maxValueClamp !== null && value > rules.maxValueClamp) return true;
  return false;
}

export function computeStats(
  rows: ExtractedRow[],
  options?: { columnIdx?: number | null; countUrAsZero?: boolean; rules?: AppRules },
): NumericStats {
  const r = options?.rules ?? DEFAULT_RULES;
  const columnIdx = options?.columnIdx ?? null;
  const countUrAsZero = options?.countUrAsZero ?? r.countUrAsZero;
  const urVal = r.urNumericValue;
  const singleMode = r.singleReadingBehavior;
  const showAllDayStatus = r.showAllDayStatusWhenNoNumbers;
  const excludeZeroActive = r.excludeZeroFromActiveMin;

  const coords: CellCoord[] = [];
  const activeCoords: CellCoord[] = [];
  const urTimes: string[] = [];
  const ignoredTextSet = new Set<string>();
  let urCount = 0;
  let ignoredTextCount = 0;
  let numericCount = 0;
  let flaggedCount = 0;

  rows.forEach((row, rowIdx) => {
    row.cells.forEach((cell, colIdx) => {
      if (columnIdx !== null && colIdx !== columnIdx) return;

      const outOfRange =
        cell.kind === 'number' && !cell.isEdited && isValueOutOfRange(cell.numericValue, options?.rules);

      if (
        (cell.decimalMissing && !cell.isAppliedSuggestion && !cell.isEdited) ||
        (cell.confidence === 'low' && !cell.isEdited && !cell.isVerified3Phase) ||
        outOfRange
      ) {
        flaggedCount += 1;
      }

      if (cell.kind === 'ignored_text') {
        ignoredTextCount += 1;
        if (cell.rawText.trim()) ignoredTextSet.add(cell.rawText.trim());
        return;
      }

      if (cell.kind === 'ur') {
        urCount += 1;
        urTimes.push(normalizeFourDigitTime(row.timeLabel, row.timeLabel, r));
        if (countUrAsZero) {
          coords.push({ rowIdx, colIdx, timeLabel: row.timeLabel, value: urVal });
          if (!excludeZeroActive) {
            activeCoords.push({ rowIdx, colIdx, timeLabel: row.timeLabel, value: urVal });
          }
        }
        return;
      }

      if (cell.kind === 'number' && cell.numericValue !== null && Number.isFinite(cell.numericValue)) {
        numericCount += 1;
        const coord: CellCoord = {
          rowIdx,
          colIdx,
          timeLabel: row.timeLabel,
          value: cell.numericValue,
        };
        coords.push(coord);
        if (!excludeZeroActive || cell.numericValue > 0) {
          activeCoords.push(coord);
        }
      }
    });
  });

  const ignoredTexts = Array.from(ignoredTextSet);

  // Case 1: No valid numeric or U/R readings — show all-day status text if enabled
  if (coords.length === 0) {
    return {
      count: 0,
      numericCount,
      urCount,
      urTimes,
      ignoredTextCount,
      ignoredTexts,
      allDayStatus: showAllDayStatus && ignoredTexts.length > 0 ? ignoredTexts.join(' / ') : null,
      min: null,
      max: null,
      activeMin: null,
      avg: null,
      range: null,
      minCoords: [],
      maxCoords: [],
      activeMinCoords: [],
      flaggedCount,
    };
  }

  // Case 2: Only 1 valid reading — controlled by rules.singleReadingBehavior
  if (coords.length === 1) {
    const only = coords[0];
    if (singleMode === 'ignore') {
      return {
        count: 1,
        numericCount,
        urCount,
        urTimes,
        ignoredTextCount,
        ignoredTexts,
        allDayStatus: showAllDayStatus && ignoredTexts.length > 0 ? ignoredTexts.join(' / ') : null,
        min: null,
        max: null,
        activeMin: null,
        avg: only.value,
        range: null,
        minCoords: [],
        maxCoords: [],
        activeMinCoords: [],
        flaggedCount,
      };
    }

    const includeAsMin = singleMode === 'both_same';
    return {
      count: 1,
      numericCount,
      urCount,
      urTimes,
      ignoredTextCount,
      ignoredTexts,
      allDayStatus: null,
      min: includeAsMin ? only.value : null,
      max: only.value,
      activeMin: !excludeZeroActive || only.value > 0 ? only.value : null,
      avg: only.value,
      range: includeAsMin ? 0 : null,
      minCoords: includeAsMin ? [only] : [],
      maxCoords: [only],
      activeMinCoords: !excludeZeroActive || only.value > 0 ? [only] : [],
      flaggedCount,
    };
  }

  // Case 3: 2+ valid readings — ignore status texts and compute Min & Max
  let min = coords[0].value;
  let max = coords[0].value;
  let sum = 0;

  for (const item of coords) {
    if (item.value < min) min = item.value;
    if (item.value > max) max = item.value;
    sum += item.value;
  }

  const minCoords = coords.filter((c) => c.value === min);
  const maxCoords = coords.filter((c) => c.value === max);
  const avg = sum / coords.length;

  let activeMin: number | null = null;
  let activeMinCoords: CellCoord[] = [];
  if (activeCoords.length > 0) {
    activeMin = activeCoords[0].value;
    for (const item of activeCoords) {
      if (item.value < activeMin) activeMin = item.value;
    }
    activeMinCoords = activeCoords.filter((c) => c.value === activeMin);
  }

  return {
    count: coords.length,
    numericCount,
    urCount,
    urTimes,
    ignoredTextCount,
    ignoredTexts,
    allDayStatus: null,
    min,
    max,
    activeMin,
    avg,
    range: max - min,
    minCoords,
    maxCoords,
    activeMinCoords,
    flaggedCount,
  };
}

export function buildRegisterFeeders(
  columns: string[],
  columnMeta: ZoneMetaInput[],
  rows: ExtractedRow[],
  countUrAsZero: boolean,
  rules: AppRules = DEFAULT_RULES,
): RegisterFeederStat[] {
  return columns.map((name, idx) => {
    const s = computeStats(rows, { columnIdx: idx, countUrAsZero, rules });
    const meta = columnMeta[idx];
    return {
      id: meta?.id || `feeder-${idx + 1}`,
      name,
      type: meta?.type || 'load',
      phaseCount: meta?.phaseCount ?? (meta?.isThreePhase ? 3 : 1),
      max: s.max,
      maxTime: s.maxCoords.length > 0 ? formatTimesPlain(s.maxCoords, rules.maxTieTimesShown, rules) : '',
      min: s.min,
      minTime: s.minCoords.length > 0 ? formatTimesPlain(s.minCoords, rules.maxTieTimesShown, rules) : '',
      minIsUr: countUrAsZero && s.urCount > 0 && s.min === rules.urNumericValue,
      avg: s.avg,
      urCount: s.urCount,
      urTimes: s.urTimes,
      ignoredCount: s.ignoredTextCount,
      statusText: s.allDayStatus,
      readingsCount: s.count,
    };
  });
}

export interface MonthlyFeederSummary {
  key: string;
  name: string;
  type: 'data' | 'voltage' | 'load' | 'time';
  daysLogged: number;
  monthlyMax: number | null;
  maxDate: string;
  maxTime: string;
  monthlyMin: number | null;
  minDate: string;
  minTime: string;
  minIsUr: boolean;
  totalUrHours: number;
  statusTexts: string[];
}

export function computeMonthlyRegisterSummary(entries: RegisterEntry[]): MonthlyFeederSummary[] {
  const map = new Map<string, MonthlyFeederSummary>();

  for (const entry of entries) {
    for (const f of entry.feeders) {
      const key = `${f.type}::${f.name.trim().toLowerCase()}`;
      let agg = map.get(key);
      if (!agg) {
        agg = {
          key,
          name: f.name.trim(),
          type: f.type,
          daysLogged: 0,
          monthlyMax: null,
          maxDate: '',
          maxTime: '',
          monthlyMin: null,
          minDate: '',
          minTime: '',
          minIsUr: false,
          totalUrHours: 0,
          statusTexts: [],
        };
        map.set(key, agg);
      }

      agg.daysLogged += 1;
      agg.totalUrHours += f.urCount;
      if (f.statusText && !agg.statusTexts.includes(f.statusText)) {
        agg.statusTexts.push(f.statusText);
      }

      if (f.max !== null && (agg.monthlyMax === null || f.max > agg.monthlyMax)) {
        agg.monthlyMax = f.max;
        agg.maxDate = entry.date;
        agg.maxTime = f.maxTime;
      }

      if (f.min !== null && (agg.monthlyMin === null || f.min < agg.monthlyMin)) {
        agg.monthlyMin = f.min;
        agg.minDate = entry.date;
        agg.minTime = f.minTime;
        agg.minIsUr = f.minIsUr;
      } else if (f.min !== null && agg.monthlyMin !== null && f.min === agg.monthlyMin && f.minIsUr) {
        agg.minIsUr = true;
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export function buildTsvContent(
  columns: string[],
  rows: ExtractedRow[],
  rules: AppRules = DEFAULT_RULES,
): string {
  const header = ['Time (hrs)', ...columns].join('\t');
  const body = rows.map((row) =>
    [
      normalizeFourDigitTime(row.timeLabel, row.timeLabel, rules),
      ...columns.map((_, cIdx) => {
        const cell = row.cells[cIdx];
        if (!cell) return '';
        if (cell.kind === 'ur') return rules.urTokens[0] || 'U/R';
        if (cell.kind === 'ignored_text') return cell.rawText;
        return cell.kind === 'number' && cell.numericValue !== null
          ? formatNumber(cell.numericValue, rules.displayDecimals)
          : '';
      }),
    ].join('\t'),
  );
  return [header, ...body].join('\n');
}

export function loadRegister(): RegisterEntry[] {
  try {
    const raw = localStorage.getItem(REGISTER_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveRegister(entries: RegisterEntry[], maxEntries = DEFAULT_RULES.maxRegisterEntries): boolean {
  try {
    const payload = maxEntries > 0 ? entries.slice(0, maxEntries) : entries;
    localStorage.setItem(REGISTER_STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    // Storage quota full — ignore gracefully
    return false;
  }
}
