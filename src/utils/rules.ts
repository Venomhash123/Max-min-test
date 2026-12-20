export type SingleReadingBehavior = 'max_only' | 'both_same' | 'ignore';
export type UnknownTextBehavior = 'ignore' | 'blank';
export type MidnightFormat = '2400' | '0000';
export type TimeDisplayFormat = 'HHMM' | 'HH:MM';
export type RegisterColumnOrder = 'max_first' | 'min_first';
export type RulesDecimalMode = 'auto' | 'preserve' | 'two_decimals';
export type RulesScanMode = 'logsheet' | 'register';
export type RulesFeederType = 'voltage' | 'load';
export type RulesPhaseMode = 'single' | 'three_fast' | 'three_all';
export type ThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

export interface StatusTextRule {
  /** Case-insensitive substring or token alias to match (e.g. "lv open", "s/d", "trip"). */
  match: string;
  /** Clean display label shown when matched (e.g. "L.V Open", "S/D", "Trip"). */
  label: string;
}

export interface SelectionPresetRule {
  id: string;
  name: string;
  phaseCount: 1 | 2 | 3;
}

export interface AppRules {
  // 1. Min / Max & Zero-Load (U/R) Rules
  countUrAsZero: boolean;
  urNumericValue: number;
  urTokens: string[];
  singleReadingBehavior: SingleReadingBehavior;
  showAllDayStatusWhenNoNumbers: boolean;
  excludeZeroFromActiveMin: boolean;
  maxTieTimesShown: number;
  includeAverage: boolean;

  // 2. Status Text, Blank Tokens & Unit Suffixes
  statusTextRules: StatusTextRule[];
  blankTokens: string[];
  unknownTextBehavior: UnknownTextBehavior;
  stripUnits: string[];

  // 3. Time & Row Alignment Rules
  defaultStartHour: number;
  maxHoursPerSheet: number;
  midnightFormat: MidnightFormat;
  timeDisplayFormat: TimeDisplayFormat;
  keepEmptyMiddleRowsAligned: boolean;
  timeSeparatorsToStrip: string;

  // 4. Numbers, Decimals & Outlier Validation
  defaultDecimalMode: RulesDecimalMode;
  mixedIntegerAndDecimalMode: boolean;
  displayDecimals: number;
  convertDecimalComma: boolean;
  convertMiddleDot: boolean;
  voltageDecimalMinSamples: number;
  loadDecimalMinSamples: number;
  loadDecimalMinRatio: number;
  missingDecimalMinDigits: number;
  missingDecimalMaxDigits: number;
  missingDecimalDivisor: number;
  missingDecimalRangeMinFactor: number;
  missingDecimalRangeMaxFactor: number;
  warnWhenAllEqual: boolean;
  minValueClamp: number | null;
  maxValueClamp: number | null;

  // 5. Log Sheet Areas, Splitting, 3-Phase & Image Prep
  defaultThreePhase: boolean;
  defaultPhaseMode: RulesPhaseMode;
  autoLabelPrefix: string;
  selectionPresets: SelectionPresetRule[];
  defaultSplitCount: number;
  showAllFeedersMinMaxCards: boolean;
  showPartialSheetTimeWarning: boolean;
  threePhaseSliceRatio: number;
  targetColHeight: number;
  minDataColWidth: number;
  minTimeColWidth: number;
  maxColWidth: number;
  maxImageDimension: number;
  defaultBwContrast: boolean;
  verifyConsensusMinCount: number;
  verifyMaxTargets: number;

  // 6. Register & Scan Defaults
  defaultScanMode: RulesScanMode;
  defaultRegFeederName: string;
  defaultRegFeederType: RulesFeederType;
  maxRegisterEntries: number;
  registerColumnOrder: RegisterColumnOrder;
  scanTimeoutSec: number;

  // 7. AI Vision Prompt Instructions
  aiThinkingLevel: ThinkingLevel;
  customConfusionPairs: string;
  enableUnclearQuestionMark: boolean;
  stopAtLastFilledRow: boolean;
  extraLogSheetInstructions: string;
  extraRegisterInstructions: string;
  extraVerifyInstructions: string;
}

export const RULES_STORAGE_KEY = 'logsheet_scanner_rules_v1';

export const DEFAULT_RULES: AppRules = {
  // 1. Min / Max & Zero-Load (U/R) Rules
  countUrAsZero: true,
  urNumericValue: 0,
  urTokens: ['U/R', 'UR', 'U-R', 'U\\R'],
  singleReadingBehavior: 'max_only',
  showAllDayStatusWhenNoNumbers: true,
  excludeZeroFromActiveMin: true,
  maxTieTimesShown: 2,
  includeAverage: true,

  // 2. Status Text, Blank Tokens & Unit Suffixes
  statusTextRules: [
    { match: 'lv open', label: 'L.V Open' },
    { match: 'l.v open', label: 'L.V Open' },
    { match: 'l.v. open', label: 'L.V Open' },
    { match: 'line charg', label: 'Line Charge' },
    { match: 'l.c', label: 'Line Charge' },
    { match: 's/d', label: 'S/D' },
    { match: 'sd', label: 'S/D' },
    { match: 'b/d', label: 'B/D' },
    { match: 'bd', label: 'B/D' },
    { match: 't/d', label: 'T/D' },
    { match: 'td', label: 'T/D' },
    { match: 'trip', label: 'Trip' },
  ],
  blankTokens: ['-', '—', '–', '"', '""', "''", ',,', ',', '.', '/', ':', '\\', 'do', '"do"', "'do'", 'ditto'],
  unknownTextBehavior: 'ignore',
  stripUnits: ['kV', 'Amp', 'MW', 'MVA', 'kW', 'A'],

  // 3. Time & Row Alignment Rules
  defaultStartHour: 1,
  maxHoursPerSheet: 24,
  midnightFormat: '2400',
  timeDisplayFormat: 'HHMM',
  keepEmptyMiddleRowsAligned: true,
  timeSeparatorsToStrip: ':=-. ',

  // 4. Numbers, Decimals & Outlier Validation
  defaultDecimalMode: 'auto',
  mixedIntegerAndDecimalMode: true,
  displayDecimals: 4,
  convertDecimalComma: true,
  convertMiddleDot: true,
  voltageDecimalMinSamples: 1,
  loadDecimalMinSamples: 3,
  loadDecimalMinRatio: 0.7,
  missingDecimalMinDigits: 3,
  missingDecimalMaxDigits: 6,
  missingDecimalDivisor: 100,
  missingDecimalRangeMinFactor: 0.25,
  missingDecimalRangeMaxFactor: 4,
  warnWhenAllEqual: true,
  minValueClamp: null,
  maxValueClamp: null,

  // 5. Log Sheet Areas, Splitting, 3-Phase & Image Prep
  defaultThreePhase: false,
  defaultPhaseMode: 'single',
  autoLabelPrefix: 'Selection',
  selectionPresets: [],
  defaultSplitCount: 3,
  showAllFeedersMinMaxCards: true,
  showPartialSheetTimeWarning: true,
  threePhaseSliceRatio: 0.333,
  targetColHeight: 1100,
  minDataColWidth: 190,
  minTimeColWidth: 140,
  maxColWidth: 540,
  maxImageDimension: 2200,
  defaultBwContrast: false,
  verifyConsensusMinCount: 2,
  verifyMaxTargets: 20,

  // 6. Register & Scan Defaults
  defaultScanMode: 'logsheet',
  defaultRegFeederName: '33kV Volt',
  defaultRegFeederType: 'voltage',
  maxRegisterEntries: 0,
  registerColumnOrder: 'max_first',
  scanTimeoutSec: 35,

  // 7. AI Vision Prompt Instructions
  aiThinkingLevel: 'minimal',
  customConfusionPairs: '2 vs 3, 5 vs 8, 2 vs 8, 7 vs 2, 0 vs 6',
  enableUnclearQuestionMark: true,
  stopAtLastFilledRow: true,
  extraLogSheetInstructions: '',
  extraRegisterInstructions: '',
  extraVerifyInstructions: '',
};

function clampNum(val: unknown, fallback: number, min: number, max: number, round = false): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  const clamped = Math.max(min, Math.min(max, n));
  return round ? Math.round(clamped) : clamped;
}

function clampNullableNum(val: unknown, min = -1e9, max = 1e9): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return null;
  return Math.max(min, Math.min(max, n));
}

function sanitizeStringList(val: unknown, fallback: string[], maxItems = 40, maxLen = 24): string[] {
  if (!Array.isArray(val)) return [...fallback];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of val) {
    if (typeof item !== 'string') continue;
    const trimmed = item.replace(/[\r\n\t]+/g, ' ').trim().slice(0, maxLen);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= maxItems) break;
  }
  return out;
}

function sanitizeStatusRules(val: unknown, fallback: StatusTextRule[]): StatusTextRule[] {
  if (!Array.isArray(val)) return fallback.map((r) => ({ ...r }));
  const out: StatusTextRule[] = [];
  for (const item of val) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const match = typeof obj.match === 'string' ? obj.match.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 32) : '';
    const label = typeof obj.label === 'string' ? obj.label.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 32) : '';
    if (!match || !label) continue;
    out.push({ match, label });
    if (out.length >= 40) break;
  }
  return out;
}

function sanitizeSelectionPresets(val: unknown, fallback: SelectionPresetRule[]): SelectionPresetRule[] {
  if (!Array.isArray(val)) return fallback.map((p) => ({ ...p }));
  const out: SelectionPresetRule[] = [];
  for (let i = 0; i < val.length; i++) {
    const item = val[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const name = typeof obj.name === 'string' ? obj.name.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 28) : '';
    if (!name) continue;
    const rawPhase = Number(obj.phaseCount);
    const phaseCount: 1 | 2 | 3 = rawPhase === 2 ? 2 : rawPhase === 3 ? 3 : 1;
    const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 40) : `preset-${i + 1}`;
    out.push({ id, name, phaseCount });
    if (out.length >= 60) break;
  }
  return out;
}

function sanitizeText(val: unknown, fallback: string, maxLen = 800): string {
  if (typeof val !== 'string') return fallback;
  return val.slice(0, maxLen);
}

/**
 * Safely merges & clamps any partial rules object (from localStorage or API request body)
 * against DEFAULT_RULES so invalid values can never break OCR or calculations.
 */
export function sanitizeRules(input: unknown): AppRules {
  const src = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const d = DEFAULT_RULES;

  const singleReadingBehavior: SingleReadingBehavior =
    src.singleReadingBehavior === 'max_only' ||
    src.singleReadingBehavior === 'both_same' ||
    src.singleReadingBehavior === 'ignore'
      ? src.singleReadingBehavior
      : d.singleReadingBehavior;

  const unknownTextBehavior: UnknownTextBehavior =
    src.unknownTextBehavior === 'ignore' || src.unknownTextBehavior === 'blank'
      ? src.unknownTextBehavior
      : d.unknownTextBehavior;

  const midnightFormat: MidnightFormat =
    src.midnightFormat === '2400' || src.midnightFormat === '0000'
      ? src.midnightFormat
      : d.midnightFormat;

  const timeDisplayFormat: TimeDisplayFormat =
    src.timeDisplayFormat === 'HHMM' || src.timeDisplayFormat === 'HH:MM'
      ? src.timeDisplayFormat
      : d.timeDisplayFormat;

  const defaultDecimalMode: RulesDecimalMode =
    src.defaultDecimalMode === 'auto' ||
    src.defaultDecimalMode === 'preserve' ||
    src.defaultDecimalMode === 'two_decimals'
      ? src.defaultDecimalMode
      : d.defaultDecimalMode;

  const registerColumnOrder: RegisterColumnOrder =
    src.registerColumnOrder === 'max_first' || src.registerColumnOrder === 'min_first'
      ? src.registerColumnOrder
      : d.registerColumnOrder;

  const defaultScanMode: RulesScanMode =
    src.defaultScanMode === 'logsheet' || src.defaultScanMode === 'register'
      ? src.defaultScanMode
      : d.defaultScanMode;

  const defaultRegFeederType: RulesFeederType =
    src.defaultRegFeederType === 'voltage' || src.defaultRegFeederType === 'load'
      ? src.defaultRegFeederType
      : d.defaultRegFeederType;

  const defaultPhaseMode: RulesPhaseMode =
    src.defaultPhaseMode === 'single' ||
    src.defaultPhaseMode === 'three_fast' ||
    src.defaultPhaseMode === 'three_all'
      ? src.defaultPhaseMode
      : src.defaultThreePhase === true
        ? 'three_fast'
        : d.defaultPhaseMode;

  const divisorRaw = Number(src.missingDecimalDivisor);
  const missingDecimalDivisor =
    divisorRaw === 10 || divisorRaw === 100 || divisorRaw === 1000
      ? divisorRaw
      : d.missingDecimalDivisor;

  const minDigits = clampNum(src.missingDecimalMinDigits, d.missingDecimalMinDigits, 2, 6, true);
  const maxDigits = clampNum(src.missingDecimalMaxDigits, d.missingDecimalMaxDigits, minDigits, 8, true);

  return {
    // 1. Min / Max & U/R
    countUrAsZero: typeof src.countUrAsZero === 'boolean' ? src.countUrAsZero : d.countUrAsZero,
    urNumericValue: clampNum(src.urNumericValue, d.urNumericValue, -100000, 100000),
    urTokens: sanitizeStringList(src.urTokens, d.urTokens, 20, 16),
    singleReadingBehavior,
    showAllDayStatusWhenNoNumbers:
      typeof src.showAllDayStatusWhenNoNumbers === 'boolean'
        ? src.showAllDayStatusWhenNoNumbers
        : d.showAllDayStatusWhenNoNumbers,
    excludeZeroFromActiveMin:
      typeof src.excludeZeroFromActiveMin === 'boolean'
        ? src.excludeZeroFromActiveMin
        : d.excludeZeroFromActiveMin,
    maxTieTimesShown: clampNum(src.maxTieTimesShown, d.maxTieTimesShown, 1, 8, true),
    includeAverage: typeof src.includeAverage === 'boolean' ? src.includeAverage : d.includeAverage,

    // 2. Status / Blank / Units
    statusTextRules: sanitizeStatusRules(src.statusTextRules, d.statusTextRules),
    blankTokens: sanitizeStringList(src.blankTokens, d.blankTokens, 40, 16),
    unknownTextBehavior,
    stripUnits: sanitizeStringList(src.stripUnits, d.stripUnits, 20, 12),

    // 3. Time & Alignment
    defaultStartHour: clampNum(src.defaultStartHour, d.defaultStartHour, 0, 24, true),
    maxHoursPerSheet: clampNum(src.maxHoursPerSheet, d.maxHoursPerSheet, 1, 48, true),
    midnightFormat,
    timeDisplayFormat,
    keepEmptyMiddleRowsAligned:
      typeof src.keepEmptyMiddleRowsAligned === 'boolean'
        ? src.keepEmptyMiddleRowsAligned
        : d.keepEmptyMiddleRowsAligned,
    timeSeparatorsToStrip:
      typeof src.timeSeparatorsToStrip === 'string'
        ? src.timeSeparatorsToStrip.slice(0, 16)
        : d.timeSeparatorsToStrip,

    // 4. Numbers, Decimals & Validation
    defaultDecimalMode,
    mixedIntegerAndDecimalMode:
      typeof src.mixedIntegerAndDecimalMode === 'boolean'
        ? src.mixedIntegerAndDecimalMode
        : d.mixedIntegerAndDecimalMode,
    displayDecimals: clampNum(src.displayDecimals, d.displayDecimals, 0, 6, true),
    convertDecimalComma:
      typeof src.convertDecimalComma === 'boolean' ? src.convertDecimalComma : d.convertDecimalComma,
    convertMiddleDot:
      typeof src.convertMiddleDot === 'boolean' ? src.convertMiddleDot : d.convertMiddleDot,
    voltageDecimalMinSamples: clampNum(src.voltageDecimalMinSamples, d.voltageDecimalMinSamples, 1, 12, true),
    loadDecimalMinSamples: clampNum(src.loadDecimalMinSamples, d.loadDecimalMinSamples, 1, 12, true),
    loadDecimalMinRatio: clampNum(src.loadDecimalMinRatio, d.loadDecimalMinRatio, 0.1, 1),
    missingDecimalMinDigits: minDigits,
    missingDecimalMaxDigits: maxDigits,
    missingDecimalDivisor,
    missingDecimalRangeMinFactor: clampNum(src.missingDecimalRangeMinFactor, d.missingDecimalRangeMinFactor, 0.05, 1),
    missingDecimalRangeMaxFactor: clampNum(src.missingDecimalRangeMaxFactor, d.missingDecimalRangeMaxFactor, 1, 20),
    warnWhenAllEqual:
      typeof src.warnWhenAllEqual === 'boolean' ? src.warnWhenAllEqual : d.warnWhenAllEqual,
    minValueClamp: clampNullableNum(src.minValueClamp),
    maxValueClamp: clampNullableNum(src.maxValueClamp),

    // 5. Areas / Split / 3-Phase / Image Prep / Verification
    defaultThreePhase: defaultPhaseMode === 'three_fast',
    defaultPhaseMode,
    autoLabelPrefix: sanitizeText(src.autoLabelPrefix, d.autoLabelPrefix, 16).trim() || d.autoLabelPrefix,
    selectionPresets: sanitizeSelectionPresets(src.selectionPresets, d.selectionPresets),
    defaultSplitCount: clampNum(src.defaultSplitCount, d.defaultSplitCount, 2, 10, true),
    showAllFeedersMinMaxCards:
      typeof src.showAllFeedersMinMaxCards === 'boolean'
        ? src.showAllFeedersMinMaxCards
        : d.showAllFeedersMinMaxCards,
    showPartialSheetTimeWarning:
      typeof src.showPartialSheetTimeWarning === 'boolean'
        ? src.showPartialSheetTimeWarning
        : d.showPartialSheetTimeWarning,
    threePhaseSliceRatio: clampNum(src.threePhaseSliceRatio, d.threePhaseSliceRatio, 0.15, 1),
    targetColHeight: clampNum(src.targetColHeight, d.targetColHeight, 600, 1800, true),
    minDataColWidth: clampNum(src.minDataColWidth, d.minDataColWidth, 100, 400, true),
    minTimeColWidth: clampNum(src.minTimeColWidth, d.minTimeColWidth, 80, 300, true),
    maxColWidth: clampNum(src.maxColWidth, d.maxColWidth, 300, 900, true),
    maxImageDimension: clampNum(src.maxImageDimension, d.maxImageDimension, 1000, 3200, true),
    defaultBwContrast: typeof src.defaultBwContrast === 'boolean' ? src.defaultBwContrast : d.defaultBwContrast,
    verifyConsensusMinCount: clampNum(src.verifyConsensusMinCount, d.verifyConsensusMinCount, 1, 3, true),
    verifyMaxTargets: clampNum(src.verifyMaxTargets, d.verifyMaxTargets, 5, 30, true),

    // 6. Register & Scan Defaults
    defaultScanMode,
    defaultRegFeederName: sanitizeText(src.defaultRegFeederName, d.defaultRegFeederName, 28).trim() || d.defaultRegFeederName,
    defaultRegFeederType,
    maxRegisterEntries: clampNum(src.maxRegisterEntries, d.maxRegisterEntries, 0, 100000, true),
    registerColumnOrder,
    scanTimeoutSec: clampNum(src.scanTimeoutSec, d.scanTimeoutSec, 15, 120, true),

    // 7. AI Vision Prompt Rules
    aiThinkingLevel:
      src.aiThinkingLevel === 'minimal' ||
      src.aiThinkingLevel === 'low' ||
      src.aiThinkingLevel === 'medium' ||
      src.aiThinkingLevel === 'high'
        ? src.aiThinkingLevel
        : d.aiThinkingLevel,
    customConfusionPairs: sanitizeText(src.customConfusionPairs, d.customConfusionPairs, 160).replace(/[\r\n\t]+/g, ' ').trim(),
    enableUnclearQuestionMark:
      typeof src.enableUnclearQuestionMark === 'boolean'
        ? src.enableUnclearQuestionMark
        : d.enableUnclearQuestionMark,
    stopAtLastFilledRow:
      typeof src.stopAtLastFilledRow === 'boolean' ? src.stopAtLastFilledRow : d.stopAtLastFilledRow,
    extraLogSheetInstructions: sanitizeText(src.extraLogSheetInstructions, d.extraLogSheetInstructions, 600),
    extraRegisterInstructions: sanitizeText(src.extraRegisterInstructions, d.extraRegisterInstructions, 600),
    extraVerifyInstructions: sanitizeText(src.extraVerifyInstructions, d.extraVerifyInstructions, 400),
  };
}

export function loadRules(): AppRules {
  try {
    const raw = localStorage.getItem(RULES_STORAGE_KEY);
    if (!raw) return DEFAULT_RULES;
    return sanitizeRules(JSON.parse(raw));
  } catch {
    return DEFAULT_RULES;
  }
}

export function saveRules(rules: AppRules): void {
  try {
    localStorage.setItem(RULES_STORAGE_KEY, JSON.stringify(sanitizeRules(rules)));
  } catch {
    // Ignore storage quota errors
  }
}

export function isMatchingUrToken(raw: string, rules: AppRules): boolean {
  const compact = raw.replace(/\s+/g, '').toUpperCase();
  if (!compact) return false;
  return rules.urTokens.some((tok) => tok.replace(/\s+/g, '').toUpperCase() === compact);
}

export function isMatchingBlankToken(raw: string, rules: AppRules): boolean {
  const lower = raw.trim().toLowerCase();
  if (!lower) return true;
  return rules.blankTokens.some((tok) => tok.trim().toLowerCase() === lower);
}

/**
 * Matches a cell text against user-configured statusTextRules.
 * Supports exact short tokens (like "sd", "bd", "s/d") safely without matching inside unrelated words.
 */
export function matchStatusTextLabel(raw: string, rules: AppRules): string | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;
  const upper = cleaned.toUpperCase();
  const compactUpper = upper.replace(/[\s./\-\\]+/g, '');

  for (const rule of rules.statusTextRules) {
    const mTrim = rule.match.trim().toUpperCase();
    if (!mTrim) continue;
    const mCompact = mTrim.replace(/[\s./\-\\]+/g, '');
    if (upper === mTrim || (mCompact && compactUpper === mCompact)) {
      return rule.label;
    }
    // For longer phrases (4+ letters like "LV OPEN", "LINE CHARG", "TRIP"), allow substring match
    if (mCompact.length >= 4 && (upper.includes(mTrim) || compactUpper.includes(mCompact))) {
      return rule.label;
    }
  }
  return null;
}
