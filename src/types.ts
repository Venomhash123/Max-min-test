export type ConfidenceLevel = 'high' | 'medium' | 'low';

export type DecimalMode = 'auto' | 'preserve' | 'two_decimals';

export type ZoneType = 'data' | 'voltage' | 'load' | 'time';

export type PhaseMode = 'single' | 'three_fast' | 'three_all';

export type CellKind = 'number' | 'ur' | 'ignored_text' | 'blank';

export interface NormPoint {
  x: number; // 0..1 relative to rotated image width
  y: number; // 0..1 relative to rotated image height
}

/** 4 free-form corners in clockwise order: [Top-Left, Top-Right, Bottom-Right, Bottom-Left] */
export type QuadCorners = [NormPoint, NormPoint, NormPoint, NormPoint];

export interface SelectionPreset {
  id: string;
  name: string;
  phaseCount: 1 | 2 | 3;
}

export interface ScanZone {
  id: string;
  label: string;
  type: ZoneType;
  corners: QuadCorners;
  /** Legacy flag synced with phaseMode === 'three_fast'. */
  isThreePhase: boolean;
  /** 'single' = exact 1 col, 'three_fast' = left phase slice + backup cols, 'three_all' = read all cols together. */
  phaseMode?: PhaseMode;
  /** Number of columns/phases covered by this selection (1, 2, or 3). */
  phaseCount?: 1 | 2 | 3;
}

export interface ZoneMetaInput {
  id: string;
  label: string;
  type: ZoneType;
  isThreePhase: boolean;
  phaseMode?: PhaseMode;
  phaseCount?: 1 | 2 | 3;
}

export interface ExtractedCell {
  rawText: string;
  kind: CellKind;
  numericValue: number | null;
  suggestedValue: number | null;
  decimalMissing: boolean;
  confidence: ConfidenceLevel;
  note: string;
  isEdited?: boolean;
  isAppliedSuggestion?: boolean;
  isVerified3Phase?: boolean;
  phaseValues?: string[];
}

export interface ExtractedRow {
  id: string;
  rowNumber: number;
  timeLabel: string; // e.g. "0100", "0200", ..., "2400"
  cells: ExtractedCell[];
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  totalTokens: number;
}

export interface ExtractionResponse {
  sheetTitle: string;
  columns: string[];
  columnMeta: ZoneMetaInput[];
  rows: ExtractedRow[];
  ignoredItems: string[];
  rawSummary: string;
  rawTranscript: string;
  detectedFormat: string;
  modelUsed: string;
  durationMs: number;
  usedStitchedZones: boolean;
  startHour: number;
  activeKeyLabel?: string;
  didFailover?: boolean;
  tokenUsage?: TokenUsage;
}

export interface VerifyTarget {
  rowIdx: number;
  colIdx: number;
  timeLabel: string;
  zoneId: string;
  zoneLabel: string;
  zoneType: ZoneType;
  currentRaw: string;
}

export interface VerifyResponseItem {
  rowIdx: number;
  colIdx: number;
  phases: [string, string, string];
  resolvedRaw: string;
  numericValue: number | null;
  kind: CellKind;
  note: string;
}

export interface CellCoord {
  rowIdx: number;
  colIdx: number;
  timeLabel: string;
  value: number;
}

export interface NumericStats {
  count: number;
  numericCount: number;
  urCount: number;
  urTimes: string[];
  ignoredTextCount: number;
  ignoredTexts: string[];
  /** Set only when there are 0 valid readings and status text (e.g. "L.V Open", "Line Charge", "S/D") spans the column. */
  allDayStatus: string | null;
  min: number | null;
  max: number | null;
  activeMin: number | null;
  avg: number | null;
  range: number | null;
  minCoords: CellCoord[];
  maxCoords: CellCoord[];
  activeMinCoords: CellCoord[];
  flaggedCount: number;
}

export interface RegisterFeederStat {
  id: string;
  name: string;
  type: ZoneType;
  phaseCount?: 1 | 2 | 3;
  max: number | null;
  maxTime: string;
  min: number | null;
  minTime: string;
  minIsUr: boolean;
  avg: number | null;
  urCount: number;
  urTimes: string[];
  ignoredCount: number;
  statusText?: string | null;
  readingsCount: number;
}

export interface RegisterEntry {
  id: string;
  date: string; // YYYY-MM-DD
  savedAt: string;
  sheetTitle: string;
  feeders: RegisterFeederStat[];
  /** Optional saved hourly snapshot so user can re-open the full table from the register */
  columns?: string[];
  columnMeta?: ZoneMetaInput[];
  rows?: ExtractedRow[];
  rawSummary?: string;
  detectedFormat?: string;
  isManual?: boolean;
}

export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type ScanMode = 'logsheet' | 'register';

export interface ExtractedRegisterRow {
  id: string;
  date: string; // YYYY-MM-DD
  rawDate: string;
  max: number | null;
  maxTime: string; // 4-digit HHMM
  maxIsUr?: boolean;
  min: number | null;
  minTime: string; // 4-digit HHMM
  minIsUr?: boolean;
  statusText: string | null; // e.g. "L.V Open", "Line Charge", "S/D"
  confidence: ConfidenceLevel;
  isEdited?: boolean;
}

export interface RegisterExtractionResponse {
  sheetTitle: string;
  feederName: string;
  feederType: ZoneType;
  month: string; // YYYY-MM
  rows: ExtractedRegisterRow[];
  rawSummary: string;
  rawTranscript: string;
  modelUsed: string;
  durationMs: number;
  activeKeyLabel?: string;
  didFailover?: boolean;
  tokenUsage?: TokenUsage;
}

export interface ScanErrorInfo {
  message: string;
  status?: number;
  failedKeyLabel?: string;
  failedKeyIndex?: number;
  hasNextKey?: boolean;
  nextKeyLabel?: string;
}

export interface ColumnCheckCropData {
  zoneId: string;
  label: string;
  phaseCount: 1 | 2 | 3;
  fullColumnUrl: string;
  rowStrips: string[];
}

export interface KeyPoolSlotStatus {
  index: number;
  label: string;
  envName: string;
  maskedHint?: string;
  status: 'active' | 'ready' | 'cooldown';
  cooldownRemainingSec: number;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  totalTokens: number;
  quotaHits: number;
  lastUsedAt: string | null;
}

export interface KeyPoolStatus {
  totalKeys: number;
  activeKeyIndex: number;
  activeKeyLabel: string;
  trackedSince: string;
  totalCalls: number;
  totalTokensUsed: number;
  slots: KeyPoolSlotStatus[];
}
