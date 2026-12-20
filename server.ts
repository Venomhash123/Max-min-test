import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import {
  DEFAULT_RULES,
  isMatchingBlankToken,
  isMatchingUrToken,
  matchStatusTextLabel,
  sanitizeRules,
  type AppRules,
} from './src/utils/rules.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const MAX_BASE64_LENGTH = 12 * 1024 * 1024; // ~9 MB image
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_DECIMAL_MODES = new Set(['auto', 'preserve', 'two_decimals']);
const ALLOWED_ZONE_TYPES = new Set(['data', 'voltage', 'load', 'time']);
const MODEL_ID = 'gemini-3.5-flash-lite';

type ZoneType = 'data' | 'voltage' | 'load' | 'time';
type PhaseMode = 'single' | 'three_fast' | 'three_all';
type CellKind = 'number' | 'ur' | 'ignored_text' | 'blank';

interface ZoneMetaInput {
  id: string;
  label: string;
  type: ZoneType;
  isThreePhase: boolean;
  phaseMode?: PhaseMode;
  phaseCount?: 1 | 2 | 3;
}

interface ParsedCell {
  rawText: string;
  kind: CellKind;
  numericValue: number | null;
  suggestedValue: number | null;
  decimalMissing: boolean;
  confidence: 'high' | 'medium' | 'low';
  note: string;
}

interface VerifyTargetInput {
  rowIdx: number;
  colIdx: number;
  timeLabel: string;
  zoneLabel: string;
  zoneType: ZoneType;
  currentRaw: string;
}

interface KeySlotEntry {
  index: number; // 1-based slot index
  label: string; // e.g. "Key 1"
  envName: string; // e.g. "GEMINI_API_KEY", "GEMINI_API_KEY_2"
  value: string;
}

interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  totalTokens: number;
}

interface KeyUsageCounter {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  totalTokens: number;
  quotaHits: number;
  lastUsedAt: string | null;
}

const KEY_COOLDOWN_MS = 60_000;
const KEY_INVALID_COOLDOWN_MS = 5 * 60_000;
let activePoolIndex = 0; // 0-based index into current getKeyPool()
const keyCooldownUntil = new Map<string, number>();
const keyUsageStats = new Map<string, KeyUsageCounter>();
let usageTrackedSince = new Date().toISOString();

function recordKeySuccessUsage(envName: string, usage: TokenUsage) {
  const cur = keyUsageStats.get(envName) ?? {
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    thoughtTokens: 0,
    totalTokens: 0,
    quotaHits: 0,
    lastUsedAt: null,
  };
  cur.calls += 1;
  cur.inputTokens += usage.inputTokens;
  cur.outputTokens += usage.outputTokens;
  cur.thoughtTokens += usage.thoughtTokens;
  cur.totalTokens += usage.totalTokens;
  cur.lastUsedAt = new Date().toISOString();
  keyUsageStats.set(envName, cur);
}

function recordKeyQuotaHit(envName: string) {
  const cur = keyUsageStats.get(envName) ?? {
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    thoughtTokens: 0,
    totalTokens: 0,
    quotaHits: 0,
    lastUsedAt: null,
  };
  cur.quotaHits += 1;
  keyUsageStats.set(envName, cur);
}

function getKeyPool(): KeySlotEntry[] {
  const pool: KeySlotEntry[] = [];
  const seenValues = new Set<string>();

  const pushKey = (envName: string, rawVal: string | undefined) => {
    const cleaned = rawVal?.trim() || '';
    if (!cleaned || seenValues.has(cleaned)) return;
    seenValues.add(cleaned);
    const nextIdx = pool.length + 1;
    pool.push({
      index: nextIdx,
      label: `Key ${nextIdx}`,
      envName,
      value: cleaned,
    });
  };

  // Prioritize user-added keys first so they become Key 1 (default active),
  // keeping the built-in GEMINI_API_KEY last as an optional manual fallback.
  for (let i = 2; i <= 5; i++) {
    pushKey(`GEMINI_API_KEY_${i}`, process.env[`GEMINI_API_KEY_${i}`]);
  }
  const listRaw = process.env.GEMINI_API_KEYS?.trim();
  if (listRaw) {
    listRaw
      .split(',')
      .map((s) => s.trim())
      .forEach((val, idx) => pushKey(`GEMINI_API_KEYS[${idx + 1}]`, val));
  }
  pushKey('GEMINI_API_KEY', process.env.GEMINI_API_KEY);
  return pool;
}

function maskApiKeyHint(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '••••';
  if (trimmed.length <= 6) return '••••••';
  return `••••${trimmed.slice(-4)}`;
}

function getKeyPoolPublicStatus() {
  const pool = getKeyPool();
  const now = Date.now();
  if (pool.length === 0) {
    return {
      totalKeys: 0,
      activeKeyIndex: 0,
      activeKeyLabel: 'None',
      trackedSince: usageTrackedSince,
      totalCalls: 0,
      totalTokensUsed: 0,
      slots: [],
    };
  }
  const safeActiveIdx = activePoolIndex % pool.length;
  const activeSlot = pool[safeActiveIdx];
  let totalCalls = 0;
  let totalTokensUsed = 0;
  const slots = pool.map((slot, i) => {
    const cdUntil = keyCooldownUntil.get(slot.envName) ?? 0;
    const inCooldown = cdUntil > now;
    const cooldownRemainingSec = inCooldown ? Math.max(1, Math.ceil((cdUntil - now) / 1000)) : 0;
    const status: 'active' | 'ready' | 'cooldown' =
      i === safeActiveIdx && !inCooldown
        ? 'active'
        : inCooldown
          ? 'cooldown'
          : 'ready';
    const stats = keyUsageStats.get(slot.envName);
    const calls = stats?.calls ?? 0;
    const inputTokens = stats?.inputTokens ?? 0;
    const outputTokens = stats?.outputTokens ?? 0;
    const thoughtTokens = stats?.thoughtTokens ?? 0;
    const totalTokens = stats?.totalTokens ?? 0;
    totalCalls += calls;
    totalTokensUsed += totalTokens;
    return {
      index: slot.index,
      label: slot.label,
      envName: slot.envName,
      maskedHint: maskApiKeyHint(slot.value),
      status,
      cooldownRemainingSec,
      calls,
      inputTokens,
      outputTokens,
      thoughtTokens,
      totalTokens,
      quotaHits: stats?.quotaHits ?? 0,
      lastUsedAt: stats?.lastUsedAt ?? null,
    };
  });
  return {
    totalKeys: pool.length,
    activeKeyIndex: activeSlot.index,
    activeKeyLabel: activeSlot.label,
    trackedSince: usageTrackedSince,
    totalCalls,
    totalTokensUsed,
    slots,
  };
}

function createClientForKey(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function sanitizeHint(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 200);
}

function sanitizeZones(value: unknown): ZoneMetaInput[] {
  if (!Array.isArray(value)) return [];
  const out: ZoneMetaInput[] = [];
  for (let i = 0; i < Math.min(value.length, 16); i++) {
    const z = value[i] as Record<string, unknown> | null;
    if (!z || typeof z !== 'object') continue;
    const type = typeof z.type === 'string' && ALLOWED_ZONE_TYPES.has(z.type) ? (z.type as ZoneType) : 'data';
    const rawLabel = typeof z.label === 'string' ? z.label.replace(/[\r\n\t|]+/g, ' ').trim().slice(0, 24) : '';
    const id = typeof z.id === 'string' ? z.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) : `zone-${i + 1}`;
    const rawPm = z.phaseMode;
    const phaseMode: PhaseMode =
      rawPm === 'single' || rawPm === 'three_fast' || rawPm === 'three_all'
        ? rawPm
        : Boolean(z.isThreePhase) && type !== 'time'
          ? 'three_fast'
          : 'single';
    const rawPhaseCount = Number(z.phaseCount);
    const phaseCount: 1 | 2 | 3 =
      rawPhaseCount === 2
        ? 2
        : rawPhaseCount === 3
          ? 3
          : phaseMode === 'three_fast' || phaseMode === 'three_all'
            ? 3
            : 1;
    out.push({
      id: id || `zone-${i + 1}`,
      label: rawLabel || `${type === 'time' ? 'Time' : 'Selection'} ${i + 1}`,
      type,
      isThreePhase: phaseCount >= 2 && phaseMode !== 'three_all' && type !== 'time',
      phaseMode,
      phaseCount,
    });
  }
  return out;
}

function isValidBase64Image(str: string): boolean {
  if (!str || str.length > MAX_BASE64_LENGTH) return false;
  return /^[A-Za-z0-9+/]+={0,2}$/.test(str);
}

function formatHourLabel(hour24: number): string {
  const normalized = ((Math.round(hour24) - 1 + 24) % 24) + 1; // 1..24 -> 0100..2400
  return `${String(normalized).padStart(2, '0')}00`;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeTimeToken(
  token: string,
  fallbackHour: number,
  rules: AppRules = DEFAULT_RULES,
): string {
  let stripped = token;
  if (rules.timeSeparatorsToStrip) {
    for (const ch of rules.timeSeparatorsToStrip) {
      stripped = stripped.split(ch).join('');
    }
  }
  const digits = stripped.replace(/[^0-9]/g, '');
  const formatOut = (hh: number, mm: number): string => {
    const finalHh = hh === 0 && mm === 0 ? (rules.midnightFormat === '0000' ? 0 : 24) : hh;
    const hStr = String(finalHh).padStart(2, '0');
    const mStr = String(mm).padStart(2, '0');
    return rules.timeDisplayFormat === 'HH:MM' ? `${hStr}:${mStr}` : `${hStr}${mStr}`;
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
  const fb = formatHourLabel(fallbackHour);
  return rules.timeDisplayFormat === 'HH:MM' ? `${fb.slice(0, 2)}:${fb.slice(2, 4)}` : fb;
}

function isUrToken(token: string, rules: AppRules = DEFAULT_RULES): boolean {
  return isMatchingUrToken(token, rules);
}

function classifyCellToken(rawToken: string, rules: AppRules = DEFAULT_RULES): ParsedCell {
  const isFlaggedLow = rawToken.endsWith('?');
  let token = isFlaggedLow ? rawToken.slice(0, -1).trim() : rawToken.trim();

  if (!token || isMatchingBlankToken(token, rules)) {
    return {
      rawText: '',
      kind: 'blank',
      numericValue: null,
      suggestedValue: null,
      decimalMissing: false,
      confidence: 'high',
      note: '',
    };
  }

  if (isUrToken(token, rules)) {
    const urLabel = rules.urTokens[0] || 'U/R';
    return {
      rawText: urLabel,
      kind: 'ur',
      numericValue: rules.urNumericValue,
      suggestedValue: rules.urNumericValue,
      decimalMissing: false,
      confidence: isFlaggedLow ? 'medium' : 'high',
      note: `${urLabel} (No load = ${rules.urNumericValue})`,
    };
  }

  // Strip user-configured unit suffixes (e.g. kV, A, MW, MVA)
  if (rules.stripUnits.length > 0) {
    const sortedUnits = [...rules.stripUnits].sort((a, b) => b.length - a.length).map(escapeRegex);
    const unitRegex = new RegExp(`\\s*(?:${sortedUnits.join('|')})\\s*$`, 'iu');
    token = token.replace(unitRegex, '').trim();
  }

  // Normalize middle dots (· • ∙) between digits to decimal dot if enabled
  let normalizedNumStr = rules.convertMiddleDot
    ? token.replace(/(\d)\s*[·•∙]\s*(\d)/g, '$1.$2')
    : token;

  // Convert single decimal comma (e.g. "33,27" or "34,5") to dot if enabled
  if (rules.convertDecimalComma && /^-?\d{1,4},\d{1,2}$/.test(normalizedNumStr)) {
    normalizedNumStr = normalizedNumStr.replace(',', '.');
  } else {
    normalizedNumStr = normalizedNumStr.replace(/,/g, '');
  }

  if (/^-?\d+(?:\.\d+)?$/.test(normalizedNumStr)) {
    const parsed = Number(normalizedNumStr);
    if (Number.isFinite(parsed)) {
      const outOfBounds =
        (rules.minValueClamp !== null && parsed < rules.minValueClamp) ||
        (rules.maxValueClamp !== null && parsed > rules.maxValueClamp);
      return {
        rawText: normalizedNumStr,
        kind: 'number',
        numericValue: parsed,
        suggestedValue: parsed,
        decimalMissing: false,
        confidence: isFlaggedLow || outOfBounds ? 'low' : 'high',
        note: outOfBounds
          ? `Outside configured range (${rules.minValueClamp ?? '−∞'} to ${rules.maxValueClamp ?? '+∞'}) — please check.`
          : isFlaggedLow
            ? 'Handwriting looked slightly unclear — please double-check.'
            : '',
      };
    }
  }

  // Ignore stray punctuation-only tokens so they never appear as status text
  if (!/[A-Za-z0-9]/.test(token)) {
    return {
      rawText: '',
      kind: 'blank',
      numericValue: null,
      suggestedValue: null,
      decimalMissing: false,
      confidence: 'high',
      note: '',
    };
  }

  const matchedLabel = matchStatusTextLabel(token, rules);
  if (!matchedLabel && rules.unknownTextBehavior === 'blank') {
    return {
      rawText: '',
      kind: 'blank',
      numericValue: null,
      suggestedValue: null,
      decimalMissing: false,
      confidence: 'high',
      note: '',
    };
  }
  const label = matchedLabel || token;

  return {
    rawText: label,
    kind: 'ignored_text',
    numericValue: null,
    suggestedValue: null,
    decimalMissing: false,
    confidence: 'high',
    note: `Status text: ${label}`,
  };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function buildSystemInstruction(
  decimalMode: string,
  zones: ZoneMetaInput[],
  startHour: number,
  rules: AppRules,
): string {
  const hasZones = zones.length > 0;
  const colListing = hasZones
    ? zones.length === 1
      ? `The image contains ONLY 1 column strip: "${zones[0].label}"${zones[0].phaseMode === 'three_all' ? ' (contains 3 parallel phase columns — read the consensus/most consistent single value per row)' : ''}. Output EXACTLY 1 value per row with NO "|" separator (NEVER split a decimal like 33.27 into 33 | 27).`
      : `The image contains ${zones.length} side-by-side column strips in exact left-to-right order: ${zones
          .map((z, i) => `Col${i + 1}="${z.label}"${z.type === 'time' ? ' (TIME)' : z.phaseMode === 'three_all' ? ' (3-phase consensus)' : ''}`)
          .join(', ')}. Output EXACTLY ${zones.length} values per row separated by " | " in that same order. NEVER split a single cell's decimal value with "|".`
    : 'Skip purely text, ditto, or dash-only columns. Keep numeric columns that contain at least one reading or U/R.';

  const rowFormatExample = hasZones
    ? `R01: ${zones.map((_, i) => `<val${i + 1}>`).join(' | ')}`
    : 'R01: <val1> | <val2>';

  const decimalRule =
    decimalMode === 'preserve'
      ? '- Preserve EXACT raw characters written in each cell (if a decimal dot is missing, write 3435, do NOT add a dot).'
      : '- Both INTEGER readings (e.g. 45, 120, 0) and DECIMAL readings (e.g. 33.27, 32.70, 34.05) may appear. Keep visible decimal dots exact; never invent dots on normal integers.';

  const startLabel = formatHourLabel(startHour);
  const secondLabel = formatHourLabel(startHour + 1);
  const urExample = rules.urTokens[0] || 'U/R';
  const statusLabels = Array.from(new Set(rules.statusTextRules.map((s) => s.label))).slice(0, 12).join(', ');
  const endHourLabel = formatHourLabel(startHour + rules.maxHoursPerSheet - 1);

  const lines = [
    `You are a fast, accurate OCR engine for handwritten Indian power substation log sheets (hourly readings ${startLabel} to ${endHourLabel} hrs).`,
    'Output ONLY plain text lines in this exact format (no markdown, no code fences, no commentary):',
    'TITLE: <short 2-4 word title>',
    `IGNORED: <comma-separated skipped text/status like ${statusLabels || 'S/D, B/D, Trip'}, Hindi headers, dashes>`,
    rowFormatExample,
    'Rules:',
    `- ${colListing}`,
    `- Read strictly row by row from top to bottom. Row 1 is ${startLabel} hrs, Row 2 is ${secondLabel} hrs, ..., up to Row ${rules.maxHoursPerSheet} (${endHourLabel} hrs).`,
    rules.keepEmptyMiddleRowsAligned
      ? '- IMPORTANT: If a middle hour cell is empty/blank, STILL output "-" on that row so every following reading stays aligned to its exact hour.'
      : '- Skip empty/blank middle rows if no reading is written.',
    `- IMPORTANT: Keep "${urExample}" EXACTLY as "${urExample}" (it means no load = ${rules.urNumericValue} on the feeder).`,
    `- For status/outage text inside a cell (such as ${statusLabels || 'L.V Open, Line Charge, S/D, B/D, Trip'}), output the short text label.`,
    '- Use "-" for blank, dashed, or ditto ("do", ", \'\') cells.',
    `- For TIME columns, output ONLY the 4-digit hour without separators (e.g. ${startLabel}, ${secondLabel}, ... ${endHourLabel}).`,
    decimalRule,
  ];
  if (rules.customConfusionPairs) {
    lines.push(`- Watch carefully for handwritten confusions (${rules.customConfusionPairs}).`);
  }
  if (rules.enableUnclearQuestionMark) {
    lines.push('- If a digit/cell is unclear or overwritten, append "?" right after that value (e.g. 32.25? or 3435?).');
  }
  if (rules.stopAtLastFilledRow) {
    lines.push('- STOP immediately after the last visible handwritten row. Do NOT emit trailing blank rows.');
  }
  if (rules.extraLogSheetInstructions.trim()) {
    lines.push(`- Extra custom rules from user: ${rules.extraLogSheetInstructions.trim()}`);
  }
  return lines.join('\n');
}

function parsePlainOcrOutput(
  rawOutput: string,
  decimalMode: string,
  zones: ZoneMetaInput[],
  startHour: number,
  rules: AppRules = DEFAULT_RULES,
) {
  const cleanedLines = rawOutput
    .replace(/^```[a-zA-Z]*\s*/m, '')
    .replace(/```\s*$/m, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  let sheetTitle = zones.length > 0 ? 'Substation Log Sheet' : 'Scanned Log Sheet';
  const ignoredSet = new Set<string>();
  const rawRowEntries: Array<{ rowNumber: number; values: string[] }> = [];
  const transcriptLines: string[] = [];

  const normalizeRowParts = (rawParts: string[]): string[] => {
    if (zones.length === 1 && rawParts.length > 1) {
      const nonEmpty = rawParts.map((p) => p.trim()).filter((p) => p && p !== '-');
      // Guard against model accidentally splitting one decimal reading like "33 | 27"
      if (
        zones[0].type !== 'time' &&
        nonEmpty.length === 2 &&
        /^\d{1,3}$/.test(nonEmpty[0]) &&
        /^\d{1,2}\??$/.test(nonEmpty[1])
      ) {
        return [`${nonEmpty[0]}.${nonEmpty[1]}`];
      }
      return [nonEmpty[0] ?? rawParts[0] ?? '-'];
    }
    return rawParts;
  };

  for (const line of cleanedLines) {
    if (/^TITLE\s*:/i.test(line)) {
      const val = line.replace(/^TITLE\s*:/i, '').trim();
      if (val) sheetTitle = val.slice(0, 60);
      continue;
    }
    if (/^IGNORED\s*:/i.test(line)) {
      const val = line.replace(/^IGNORED\s*:/i, '').trim();
      if (val && val.toLowerCase() !== 'none') {
        val
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .forEach((item) => ignoredSet.add(item));
      }
      continue;
    }

    const rowMatch = line.match(/^R(?:ow)?\s*(\d+)\s*[:.)-]\s*(.+)$/i);
    if (rowMatch) {
      const rowNumber = Number.parseInt(rowMatch[1], 10);
      const parts = normalizeRowParts(rowMatch[2].split('|').map((p) => p.trim()));
      rawRowEntries.push({
        rowNumber: Number.isFinite(rowNumber) ? rowNumber : rawRowEntries.length + 1,
        values: parts,
      });
      transcriptLines.push(line);
      continue;
    }

    if (line.includes('|') && (/\d/.test(line) || /U\/R|S\/D|B\/D|TRIP|L\.?\s*V\.?\s*OPEN|LINE\s*CHARG/i.test(line))) {
      const parts = normalizeRowParts(line.split('|').map((p) => p.trim()));
      rawRowEntries.push({ rowNumber: rawRowEntries.length + 1, values: parts });
      transcriptLines.push(`R${String(rawRowEntries.length).padStart(2, '0')}: ${line}`);
    }
  }

  // Separate Time zone vs data zones
  const hasExplicitZones = zones.length > 0;
  const timeZoneIdx = hasExplicitZones ? zones.findIndex((z) => z.type === 'time') : -1;
  const dataZones: ZoneMetaInput[] = hasExplicitZones
    ? zones.filter((z) => z.type !== 'time')
    : [];

  const totalRawCols = hasExplicitZones
    ? zones.length
    : rawRowEntries.reduce((max, r) => Math.max(max, r.values.length), 0);

  const dataColIndices: number[] = [];
  for (let i = 0; i < totalRawCols; i++) {
    if (i !== timeZoneIdx) dataColIndices.push(i);
  }

  const columnMeta: ZoneMetaInput[] = dataColIndices.map((rawIdx, outIdx) => {
    if (hasExplicitZones) {
      const z = zones[rawIdx];
      if (z) return z;
    }
    return {
      id: `col-${outIdx + 1}`,
      label: `Col ${outIdx + 1}`,
      type: 'voltage',
      isThreePhase: false,
    };
  });
  const columns = columnMeta.map((m) => m.label);

  // Build rows with timeLabel + classified cells
  const rows = rawRowEntries.map((entry, idx) => {
    const fallbackHour = startHour + idx;
    const rawTimeToken = timeZoneIdx >= 0 ? (entry.values[timeZoneIdx] ?? '') : '';
    const timeLabel =
      timeZoneIdx >= 0 && rawTimeToken
        ? normalizeTimeToken(rawTimeToken, fallbackHour, rules)
        : normalizeTimeToken(formatHourLabel(fallbackHour), fallbackHour, rules);

    const cells: ParsedCell[] = dataColIndices.map((rawColIdx) => {
      const cell = classifyCellToken(entry.values[rawColIdx] ?? '', rules);
      if (cell.kind === 'ignored_text' && cell.rawText) {
        ignoredSet.add(cell.rawText);
      }
      return cell;
    });

    return {
      id: `row-${idx + 1}`,
      rowNumber: idx + 1,
      timeLabel,
      cells,
    };
  });

  // Safety guard: trim trailing completely blank rows
  while (
    rows.length > 0 &&
    rows[rows.length - 1].cells.every((c) => c.kind === 'blank')
  ) {
    rows.pop();
    transcriptLines.pop();
  }

  // Second pass: missing-decimal detection per column (especially important for 33kV Voltage!)
  let twoDecimalCols = 0;
  let flaggedDecimalCount = 0;
  let lowConfCount = 0;
  let urCount = 0;
  let ignoredTextCellCount = 0;

  for (let cIdx = 0; cIdx < columnMeta.length; cIdx++) {
    const meta = columnMeta[cIdx];
    const decimalCounts = new Map<number, number>();
    const decimalValues: number[] = [];

    for (const row of rows) {
      const cell = row.cells[cIdx];
      if (!cell) continue;
      if (cell.kind === 'ur') urCount += 1;
      if (cell.kind === 'ignored_text') ignoredTextCellCount += 1;
      if (cell.kind !== 'number' || cell.numericValue === null) continue;
      if (cell.rawText.includes('.')) {
        const decimals = cell.rawText.split('.')[1]?.length ?? 0;
        decimalCounts.set(decimals, (decimalCounts.get(decimals) ?? 0) + 1);
        if (decimals > 0) decimalValues.push(cell.numericValue);
      }
    }

    const twoDecCount = decimalCounts.get(2) ?? 0;
    const totalDecCells = decimalValues.length;
    const isVoltage = meta.type === 'voltage' && !rules.mixedIntegerAndDecimalMode;
    const isLoad = meta.type === 'load' && !rules.mixedIntegerAndDecimalMode;
    const isGenericMixed = meta.type === 'data' || rules.mixedIntegerAndDecimalMode;
    const isTwoDecimalColumn =
      decimalMode === 'two_decimals'
        ? !isLoad || (totalDecCells >= rules.loadDecimalMinSamples && twoDecCount / totalDecCells >= rules.loadDecimalMinRatio)
        : decimalMode === 'auto' &&
          (isGenericMixed
            ? (totalDecCells >= rules.loadDecimalMinSamples && twoDecCount / totalDecCells >= rules.loadDecimalMinRatio)
            : isVoltage
              ? (totalDecCells >= rules.voltageDecimalMinSamples && twoDecCount >= 1)
              : (totalDecCells >= rules.loadDecimalMinSamples && twoDecCount / totalDecCells >= rules.loadDecimalMinRatio));

    if (isTwoDecimalColumn) {
      twoDecimalCols += 1;
      const colMedian = decimalValues.length > 0 ? median(decimalValues) : null;
      const missingDigitRegex = new RegExp(`^\\d{${rules.missingDecimalMinDigits},${rules.missingDecimalMaxDigits}}$`);
      const divisor = rules.missingDecimalDivisor || 100;
      const decPlaces = divisor === 1000 ? 3 : divisor === 10 ? 1 : 2;

      for (const row of rows) {
        const cell = row.cells[cIdx];
        if (!cell) continue;
        if (cell.confidence === 'low') lowConfCount += 1;
        if (cell.kind !== 'number' || cell.numericValue === null) continue;

        if (!cell.rawText.includes('.') && missingDigitRegex.test(cell.rawText)) {
          const candidate = Number((cell.numericValue / divisor).toFixed(decPlaces));
          const fitsColumnRange =
            decimalMode === 'two_decimals' ||
            colMedian === null ||
            (colMedian > 0 &&
              candidate >= colMedian * rules.missingDecimalRangeMinFactor &&
              candidate <= colMedian * rules.missingDecimalRangeMaxFactor);

          if (fitsColumnRange) {
            cell.suggestedValue = candidate;
            cell.decimalMissing = true;
            if (cell.confidence === 'high') cell.confidence = 'medium';
            cell.note = cell.note
              ? `${cell.note} Missing decimal dot? (${cell.rawText} → ${candidate.toFixed(decPlaces)})`
              : `Missing decimal dot? (${cell.rawText} → ${candidate.toFixed(decPlaces)})`;
            flaggedDecimalCount += 1;
          }
        }
      }
    } else {
      for (const row of rows) {
        if (row.cells[cIdx]?.confidence === 'low') lowConfCount += 1;
      }
    }
  }

  const detectedFormat =
    twoDecimalCols > 0 ? 'XX.XX (2 decimals)' : columnMeta.length > 0 ? 'Integer / Mixed' : 'Unknown';

  const summaryParts: string[] = [
    `Extracted ${rows.length} hourly rows across ${columns.length} ${columns.length === 1 ? 'feeder' : 'feeders'}.`,
  ];
  if (urCount > 0) summaryParts.push(`Found ${urCount} U/R (no load = 0) ${urCount === 1 ? 'entry' : 'entries'}.`);
  if (ignoredTextCellCount > 0) {
    summaryParts.push(`Ignored ${ignoredTextCellCount} outage/status ${ignoredTextCellCount === 1 ? 'cell' : 'cells'} (S/D, B/D, Trip).`);
  }
  if (flaggedDecimalCount > 0) {
    summaryParts.push(`${flaggedDecimalCount} missing decimal ${flaggedDecimalCount === 1 ? 'hint' : 'hints'}.`);
  }
  if (lowConfCount > 0) {
    summaryParts.push(`${lowConfCount} unclear ${lowConfCount === 1 ? 'digit' : 'digits'} to verify.`);
  }
  if (dataZones.length > 0 && dataZones.some((z) => z.isThreePhase)) {
    summaryParts.push('Fast 1-column scan used for 3-phase zones.');
  }

  return {
    sheetTitle,
    columns,
    columnMeta,
    rows,
    ignoredItems: Array.from(ignoredSet),
    rawSummary: summaryParts.join(' '),
    rawTranscript: transcriptLines.join('\n') || rawOutput.trim(),
    detectedFormat,
  };
}

function parseVerifyOutput(
  rawOutput: string,
  targets: VerifyTargetInput[],
  rules: AppRules = DEFAULT_RULES,
) {
  const lines = rawOutput
    .replace(/^```[a-zA-Z]*\s*/m, '')
    .replace(/```\s*$/m, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const parsedMap = new Map<number, { phases: [string, string, string]; resolved: string }>();

  for (const line of lines) {
    const m = line.match(/^#?\s*(\d+)\s*[:.)-]\s*(.+)$/);
    if (!m) continue;
    const idx = Number.parseInt(m[1], 10) - 1;
    if (!Number.isFinite(idx) || idx < 0 || idx >= targets.length) continue;

    const rest = m[2];
    const [phaseSide, resolvedSide] = rest.split(/=>|->/).map((s) => s.trim());
    const phaseParts = (phaseSide || '').split('|').map((s) => s.trim());
    const phases: [string, string, string] = [
      phaseParts[0] || '-',
      phaseParts[1] || '-',
      phaseParts[2] || '-',
    ];
    parsedMap.set(idx, {
      phases,
      resolved: resolvedSide || phases.find((p) => p && p !== '-') || '-',
    });
  }

  return targets.map((target, idx) => {
    const item = parsedMap.get(idx);
    if (!item) {
      return {
        rowIdx: target.rowIdx,
        colIdx: target.colIdx,
        phases: ['-', '-', '-'] as [string, string, string],
        resolvedRaw: target.currentRaw,
        numericValue: null,
        kind: 'blank' as CellKind,
        note: 'Could not read verification strip.',
      };
    }

    const classifiedPhases = item.phases.map((p) => classifyCellToken(p, rules));
    const counts = new Map<string, number>();
    const urLabel = rules.urTokens[0] || 'U/R';
    for (const cp of classifiedPhases) {
      if (cp.kind === 'blank') continue;
      const key = cp.kind === 'ur' ? urLabel : cp.rawText;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    let bestToken = item.resolved;
    let bestCount = 0;
    for (const [key, count] of counts.entries()) {
      if (count > bestCount) {
        bestCount = count;
        bestToken = key;
      }
    }

    const resolvedCell = classifyCellToken(bestToken, rules);
    const note =
      bestCount >= rules.verifyConsensusMinCount
        ? `Verified across 3 phases (${item.phases.join(' | ')}) — ${bestCount}/3 match.`
        : `3 phases read: ${item.phases.join(' | ')}. Please review.`;

    return {
      rowIdx: target.rowIdx,
      colIdx: target.colIdx,
      phases: item.phases,
      resolvedRaw: resolvedCell.rawText,
      numericValue: resolvedCell.numericValue,
      kind: resolvedCell.kind,
      note,
    };
  });
}

function sanitizeErrorDetail(raw: string): string {
  return raw
    .replace(/AIza[A-Za-z0-9_-]{15,}/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 320);
}

function getHttpErrorInfo(err: unknown): {
  status: number;
  message: string;
  failedKeyLabel?: string;
  failedKeyIndex?: number;
  hasNextKey?: boolean;
  nextKeyLabel?: string;
} {
  const e = err as {
    status?: number;
    statusCode?: number;
    message?: string;
    failedKeyLabel?: string;
    failedKeyIndex?: number;
  } | undefined;
  const rawMessage = sanitizeErrorDetail(String(e?.message || 'Extraction failed'));
  const statusNum = Number(e?.status || e?.statusCode || 0);
  const pool = getKeyPool();
  const hasNextKey = pool.length > 1;
  let nextKeyLabel: string | undefined;
  if (hasNextKey) {
    const failedIdx = e?.failedKeyIndex ? (e.failedKeyIndex - 1) % pool.length : activePoolIndex % pool.length;
    nextKeyLabel = pool[(failedIdx + 1) % pool.length]?.label;
  }
  const keyPrefix = e?.failedKeyLabel ? `${e.failedKeyLabel} error: ` : '';

  let status = statusNum >= 400 && statusNum < 600 ? statusNum : 500;
  let message = `${keyPrefix}${rawMessage || 'Extraction failed.'}`;

  if (statusNum === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(rawMessage)) {
    status = 429;
    message = `${keyPrefix}[429 Quota/Limit] ${rawMessage}`;
  } else if (statusNum === 403 || /PERMISSION_DENIED|API_KEY_INVALID|invalid api key/i.test(rawMessage)) {
    status = 403;
    message = `${keyPrefix}[403 Key Error] ${rawMessage}`;
  } else if (statusNum === 404 || /NOT_FOUND/i.test(rawMessage)) {
    status = 404;
    message = `${keyPrefix}[404 Model Not Found] ${rawMessage}`;
  } else if (statusNum >= 400 && statusNum < 600) {
    message = `${keyPrefix}[${statusNum}] ${rawMessage}`;
  }

  return {
    status,
    message,
    failedKeyLabel: e?.failedKeyLabel,
    failedKeyIndex: e?.failedKeyIndex,
    hasNextKey,
    nextKeyLabel,
  };
}

function isQuotaOrKeyError(err: unknown): { isQuota: boolean; isInvalidKey: boolean } {
  const e = err as { status?: number; statusCode?: number; message?: string } | undefined;
  const statusNum = Number(e?.status || e?.statusCode || 0);
  const msg = String(e?.message || '');
  const isQuota = statusNum === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg);
  const isInvalidKey = statusNum === 403 || /PERMISSION_DENIED|API_KEY_INVALID|invalid api key/i.test(msg);
  return { isQuota, isInvalidKey };
}

async function callGeminiWithFailover(
  systemInstruction: string,
  imageBase64: string,
  mimeType: string,
  promptText: string,
  maxOutputTokens = 2048,
  thinkingLevel: AppRules['aiThinkingLevel'] = 'minimal',
  preferredKeyIndex?: number,
): Promise<{
  outputText: string;
  activeKeyLabel: string;
  activeKeyIndex: number;
  didFailover: boolean;
  tokenUsage: TokenUsage;
}> {
  const pool = getKeyPool();
  if (pool.length === 0) {
    const err = new Error('GEMINI_API_KEY is not configured. Please add it in Settings > Secrets.');
    (err as { status?: number }).status = 500;
    throw err;
  }

  const now = Date.now();
  // If user explicitly picked a key slot (1-based), honor it directly without silent fallback
  // so they see the actual error on that key and can tap "Move to Next Key" themselves.
  const hasExplicitKey =
    typeof preferredKeyIndex === 'number' &&
    Number.isInteger(preferredKeyIndex) &&
    preferredKeyIndex >= 1 &&
    preferredKeyIndex <= pool.length;

  let candidates: Array<{ slot: KeySlotEntry; poolIdx: number }> = [];
  if (hasExplicitKey) {
    const idx = preferredKeyIndex - 1;
    activePoolIndex = idx;
    candidates = [{ slot: pool[idx], poolIdx: idx }];
  } else {
    const hasCustomKeys = pool.some((slot) => slot.envName !== 'GEMINI_API_KEY');
    const startOffset = activePoolIndex % pool.length;
    const ordered: Array<{ slot: KeySlotEntry; poolIdx: number }> = [];
    const cooled: Array<{ slot: KeySlotEntry; poolIdx: number }> = [];
    for (let step = 0; step < pool.length; step++) {
      const idx = (startOffset + step) % pool.length;
      const slot = pool[idx];
      if (hasCustomKeys && slot.envName === 'GEMINI_API_KEY') continue;
      if ((keyCooldownUntil.get(slot.envName) ?? 0) > now) {
        cooled.push({ slot, poolIdx: idx });
      } else {
        ordered.push({ slot, poolIdx: idx });
      }
    }
    candidates = [...ordered, ...cooled];
  }

  let lastError: unknown;
  let didFailover = false;

  for (let cIdx = 0; cIdx < candidates.length; cIdx++) {
    const { slot, poolIdx } = candidates[cIdx];
    const ai = createClientForKey(slot.value);

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const interaction = await ai.interactions.create({
          model: MODEL_ID,
          system_instruction: systemInstruction,
          input: [
            {
              type: 'image',
              mime_type: mimeType,
              data: imageBase64,
            },
            {
              type: 'text',
              text: promptText,
            },
          ],
          generation_config: {
            thinking_level: thinkingLevel,
            max_output_tokens: maxOutputTokens,
          },
          store: false,
        });
        const inputTokens = Math.max(0, Number(interaction.usage?.total_input_tokens ?? 0));
        const outputTokens = Math.max(0, Number(interaction.usage?.total_output_tokens ?? 0));
        const thoughtTokens = Math.max(0, Number(interaction.usage?.total_thought_tokens ?? 0));
        const rawTotal = Number(interaction.usage?.total_tokens ?? 0);
        const totalTokens = rawTotal > 0 ? rawTotal : inputTokens + outputTokens + thoughtTokens;
        const tokenUsage: TokenUsage = {
          inputTokens,
          outputTokens,
          thoughtTokens,
          totalTokens,
        };
        recordKeySuccessUsage(slot.envName, tokenUsage);
        activePoolIndex = poolIdx;
        keyCooldownUntil.delete(slot.envName);
        return {
          outputText: (interaction.output_text ?? '').trim(),
          activeKeyLabel: slot.label,
          activeKeyIndex: slot.index,
          didFailover,
          tokenUsage,
        };
      } catch (err) {
        if (err && typeof err === 'object') {
          (err as { failedKeyLabel?: string; failedKeyIndex?: number }).failedKeyLabel = slot.label;
          (err as { failedKeyLabel?: string; failedKeyIndex?: number }).failedKeyIndex = slot.index;
        }
        lastError = err;
        const { isQuota, isInvalidKey } = isQuotaOrKeyError(err);
        if (isQuota || isInvalidKey) {
          if (isQuota) recordKeyQuotaHit(slot.envName);
          keyCooldownUntil.set(
            slot.envName,
            Date.now() + (isInvalidKey ? KEY_INVALID_COOLDOWN_MS : KEY_COOLDOWN_MS),
          );
          if (cIdx < candidates.length - 1) {
            didFailover = true;
            activePoolIndex = candidates[cIdx + 1].poolIdx;
            console.warn(`[key-pool] ${slot.label} hit ${isQuota ? 'quota' : 'auth error'}, failing over to ${candidates[cIdx + 1].slot.label}`);
            break; // Immediately move to next key slot
          }
          throw err;
        }

        const e = err as { status?: number; statusCode?: number; message?: string };
        const isTransient =
          e?.status === 503 ||
          e?.status === 502 ||
          e?.statusCode === 503 ||
          /ECONNRESET|ETIMEDOUT|fetch failed|overloaded/i.test(String(e?.message || ''));
        if (!isTransient || attempt === 1) throw err;
        await new Promise((resolve) => setTimeout(resolve, 450 * (attempt + 1)));
      }
    }
  }
  throw lastError;
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '15mb' }));
app.use((req, res, next) => {
  const origin = req.headers.origin;
  const configured = process.env.ALLOWED_ORIGIN?.trim();
  const isCapacitorOrigin =
    origin === 'https://localhost' ||
    origin === 'capacitor://localhost' ||
    origin === 'http://localhost' ||
    (configured && origin === configured);
  if (origin && isCapacitorOrigin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

app.get('/api/key-status', (_req: Request, res: Response) => {
  res.json(getKeyPoolPublicStatus());
});

app.post('/api/key-status/reset', (_req: Request, res: Response) => {
  keyUsageStats.clear();
  usageTrackedSince = new Date().toISOString();
  res.json(getKeyPoolPublicStatus());
});

app.post('/api/key-status/select', (req: Request, res: Response) => {
  const pool = getKeyPool();
  const reqIdx = Number((req.body as { index?: unknown })?.index);
  if (pool.length === 0 || !Number.isInteger(reqIdx) || reqIdx < 1 || reqIdx > pool.length) {
    res.status(400).json({ error: 'Invalid key slot index.' });
    return;
  }
  activePoolIndex = reqIdx - 1;
  keyCooldownUntil.delete(pool[activePoolIndex].envName);
  res.json(getKeyPoolPublicStatus());
});

app.post('/api/key-status/next', (_req: Request, res: Response) => {
  const pool = getKeyPool();
  if (pool.length === 0) {
    res.status(400).json({ error: 'No API keys configured on server.' });
    return;
  }
  activePoolIndex = (activePoolIndex + 1) % pool.length;
  keyCooldownUntil.delete(pool[activePoolIndex].envName);
  res.json(getKeyPoolPublicStatus());
});

app.post('/api/extract', async (req: Request, res: Response) => {
  const startedAt = Date.now();
  if (getKeyPool().length === 0) {
    res.status(500).json({
      error: 'GEMINI_API_KEY is not configured. Please add it in Settings > Secrets.',
    });
    return;
  }

  const body = (req.body ?? {}) as {
    imageBase64?: unknown;
    mimeType?: unknown;
    decimalMode?: unknown;
    hintNote?: unknown;
    zones?: unknown;
    startHour?: unknown;
    usedStitchedZones?: unknown;
    rules?: unknown;
    preferredKeyIndex?: unknown;
  };

  const rules = sanitizeRules(body.rules);
  const rawImage = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
  const cleanedBase64 = rawImage.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
  const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
  const decimalMode =
    typeof body.decimalMode === 'string' && ALLOWED_DECIMAL_MODES.has(body.decimalMode)
      ? body.decimalMode
      : rules.defaultDecimalMode;
  const hintNote = sanitizeHint(body.hintNote);
  const zones = sanitizeZones(body.zones);
  const rawStartHour = Number(body.startHour);
  const startHour =
    Number.isFinite(rawStartHour) && rawStartHour >= 0 && rawStartHour <= 24
      ? Math.round(rawStartHour)
      : rules.defaultStartHour;

  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    res.status(400).json({
      error: 'Unsupported image format. Please upload a JPG, PNG, or WebP photo.',
    });
    return;
  }

  if (!isValidBase64Image(cleanedBase64)) {
    res.status(400).json({
      error: 'Invalid or oversized image payload. Please keep images under 9 MB.',
    });
    return;
  }

  try {
    const promptText = hintNote
      ? `Extract all rows now and stop at the bottom row. User hint: ${hintNote}`
      : 'Extract all rows now and stop at the bottom row.';

    const preferredKeyIndex = Number.isInteger(Number(body.preferredKeyIndex))
      ? Number(body.preferredKeyIndex)
      : undefined;

    const { outputText: rawOutput, activeKeyLabel, didFailover, tokenUsage } = await callGeminiWithFailover(
      buildSystemInstruction(decimalMode, zones, startHour, rules),
      cleanedBase64,
      mimeType,
      promptText,
      rules.aiThinkingLevel === 'high' ? 4096 : 2048,
      rules.aiThinkingLevel,
      preferredKeyIndex,
    );

    if (!rawOutput) {
      res.status(502).json({
        error: 'The Vision model returned an empty response. Please try again.',
      });
      return;
    }

    const parsed = parsePlainOcrOutput(rawOutput, decimalMode, zones, startHour, rules);

    if (parsed.rows.length === 0) {
      res.status(422).json({
        error: 'No numeric rows were detected. Try adjusting your marked zones or rotating the photo.',
      });
      return;
    }

    res.json({
      ...parsed,
      modelUsed: MODEL_ID,
      durationMs: Date.now() - startedAt,
      usedStitchedZones: Boolean(body.usedStitchedZones),
      startHour,
      activeKeyLabel,
      didFailover,
      tokenUsage,
    });
  } catch (err) {
    const info = getHttpErrorInfo(err);
    console.error('[extract] error status:', info.status, info.failedKeyLabel || '');
    res.status(info.status).json({
      error: info.message,
      status: info.status,
      failedKeyLabel: info.failedKeyLabel,
      failedKeyIndex: info.failedKeyIndex,
      hasNextKey: info.hasNextKey,
      nextKeyLabel: info.nextKeyLabel,
    });
  }
});

app.post('/api/verify-cells', async (req: Request, res: Response) => {
  const startedAt = Date.now();
  if (getKeyPool().length === 0) {
    res.status(500).json({
      error: 'GEMINI_API_KEY is not configured. Please add it in Settings > Secrets.',
    });
    return;
  }

  const body = (req.body ?? {}) as {
    imageBase64?: unknown;
    mimeType?: unknown;
    targets?: unknown;
    rules?: unknown;
    preferredKeyIndex?: unknown;
  };

  const rules = sanitizeRules(body.rules);
  const rawImage = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
  const cleanedBase64 = rawImage.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
  const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
  const rawTargets = Array.isArray(body.targets) ? body.targets : [];

  const targets: VerifyTargetInput[] = rawTargets.slice(0, rules.verifyMaxTargets).map((t) => {
    const obj = (t ?? {}) as Record<string, unknown>;
    return {
      rowIdx: Number.isInteger(Number(obj.rowIdx)) ? Number(obj.rowIdx) : 0,
      colIdx: Number.isInteger(Number(obj.colIdx)) ? Number(obj.colIdx) : 0,
      timeLabel: typeof obj.timeLabel === 'string' ? obj.timeLabel.slice(0, 10) : '0100',
      zoneLabel: typeof obj.zoneLabel === 'string' ? obj.zoneLabel.slice(0, 24) : 'Feeder',
      zoneType:
        typeof obj.zoneType === 'string' && ALLOWED_ZONE_TYPES.has(obj.zoneType)
          ? (obj.zoneType as ZoneType)
          : 'voltage',
      currentRaw: typeof obj.currentRaw === 'string' ? obj.currentRaw.slice(0, 20) : '',
    };
  });

  if (!ALLOWED_MIME_TYPES.has(mimeType) || !isValidBase64Image(cleanedBase64) || targets.length === 0) {
    res.status(400).json({ error: 'Invalid verification request payload.' });
    return;
  }

  try {
    const urLabel = rules.urTokens[0] || 'U/R';
    const verifyLines = [
      'You are verifying handwritten 3-phase power log sheet cells.',
      'Each numbered horizontal band in the image shows 3 side-by-side phase cells (Phase 1 | Phase 2 | Phase 3) for the SAME hour.',
      `Usually all 3 cells contain the same reading, OR a status text like S/D, B/D, Trip, or ${urLabel} (written in the middle cell with dashes on the sides).`,
      'Output ONLY plain lines (no markdown):',
      '#1: <p1> | <p2> | <p3> => <most_likely_value>',
      `Keep "${urLabel}" exact. Keep S/D, B/D, Trip exact if written. Write exact decimal if visible.`,
      `There are exactly ${targets.length} numbered strips (#1 to #${targets.length}).`,
    ];
    if (rules.extraVerifyInstructions.trim()) {
      verifyLines.push(`Extra custom rules from user: ${rules.extraVerifyInstructions.trim()}`);
    }
    const systemInstruction = verifyLines.join('\n');

    const prefRaw = Number(body.preferredKeyIndex);
    const preferredKeyIndex = Number.isInteger(prefRaw) && prefRaw >= 1 ? prefRaw : undefined;

    const { outputText: rawOutput, activeKeyLabel, didFailover, tokenUsage } = await callGeminiWithFailover(
      systemInstruction,
      cleanedBase64,
      mimeType,
      `Read all 3 phase cells for strips #1 through #${targets.length} and output the verified consensus value.`,
      rules.aiThinkingLevel === 'high' ? 2048 : 1024,
      rules.aiThinkingLevel,
      preferredKeyIndex,
    );
    const results = parseVerifyOutput(rawOutput, targets, rules);

    res.json({
      results,
      rawTranscript: rawOutput,
      durationMs: Date.now() - startedAt,
      activeKeyLabel,
      didFailover,
      tokenUsage,
    });
  } catch (err) {
    const info = getHttpErrorInfo(err);
    console.error('[verify-cells] error status:', info.status, info.failedKeyLabel || '');
    res.status(info.status).json({
      error: info.message,
      status: info.status,
      failedKeyLabel: info.failedKeyLabel,
      failedKeyIndex: info.failedKeyIndex,
      hasNextKey: info.hasNextKey,
      nextKeyLabel: info.nextKeyLabel,
    });
  }
});

function normalizeRegisterDate(rawDate: string, monthYm: string, fallbackDay: number): string {
  const clean = rawDate.trim();
  const safeMonth = /^\d{4}-\d{2}$/.test(monthYm) ? monthYm : new Date().toISOString().slice(0, 7);
  const [yyStr, mmStr] = safeMonth.split('-');

  // Already YYYY-MM-DD
  const isoMatch = clean.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  }

  // DD/MM/YYYY or DD-MM-YY
  const dmyMatch = clean.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{2,4})$/);
  if (dmyMatch) {
    const day = dmyMatch[1].padStart(2, '0');
    const month = dmyMatch[2].padStart(2, '0');
    const yrRaw = dmyMatch[3];
    const year = yrRaw.length === 2 ? `20${yrRaw}` : yrRaw;
    return `${year}-${month}-${day}`;
  }

  // DD/MM
  const dmMatch = clean.match(/^(\d{1,2})[\/\-\.](\d{1,2})$/);
  if (dmMatch) {
    return `${yyStr}-${dmMatch[2].padStart(2, '0')}-${dmMatch[1].padStart(2, '0')}`;
  }

  // Day number only (e.g. "1", "05", "18")
  const dayOnly = clean.replace(/[^0-9]/g, '');
  if (dayOnly.length >= 1 && dayOnly.length <= 2) {
    const dayNum = Number.parseInt(dayOnly, 10);
    if (dayNum >= 1 && dayNum <= 31) {
      return `${yyStr}-${mmStr}-${String(dayNum).padStart(2, '0')}`;
    }
  }

  const fb = Math.max(1, Math.min(31, fallbackDay));
  return `${yyStr}-${mmStr}-${String(fb).padStart(2, '0')}`;
}

function parseRegisterOcrOutput(
  rawOutput: string,
  monthYm: string,
  feederName: string,
  feederType: ZoneType,
  rules: AppRules = DEFAULT_RULES,
) {
  const cleanedLines = rawOutput
    .replace(/^```[a-zA-Z]*\s*/m, '')
    .replace(/```\s*$/m, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let sheetTitle = `${feederName} Register`;
  const rows: Array<{
    id: string;
    date: string;
    rawDate: string;
    max: number | null;
    maxTime: string;
    maxIsUr: boolean;
    min: number | null;
    minTime: string;
    minIsUr: boolean;
    statusText: string | null;
    confidence: 'high' | 'medium' | 'low';
  }> = [];
  const transcriptLines: string[] = [];

  for (const line of cleanedLines) {
    if (/^TITLE\s*:/i.test(line)) {
      const val = line.replace(/^TITLE\s*:/i, '').trim();
      if (val) sheetTitle = val.slice(0, 60);
      continue;
    }

    const rowMatch = line.match(/^R(?:ow)?\s*(\d+)\s*[:.)-]\s*(.+)$/i);
    const body = rowMatch ? rowMatch[2] : line.includes('|') ? line : null;
    if (!body) continue;

    const parts = body.split('|').map((p) => p.trim());
    if (parts.length < 2) continue;

    const rawDate = parts[0] || '';
    const minFirst = rules.registerColumnOrder === 'min_first';
    const maxCell = classifyCellToken((minFirst ? parts[3] : parts[1]) || '', rules);
    const rawMaxTime = (minFirst ? parts[4] : parts[2]) || '';
    const minCell = classifyCellToken((minFirst ? parts[1] : parts[3]) || '', rules);
    const rawMinTime = (minFirst ? parts[2] : parts[4]) || '';

    // Skip completely empty rows
    if (maxCell.kind === 'blank' && minCell.kind === 'blank') continue;

    const rowIdx = rows.length + 1;
    const date = normalizeRegisterDate(rawDate, monthYm, rowIdx);

    const maxTime =
      rawMaxTime && /\d/.test(rawMaxTime) ? normalizeTimeToken(rawMaxTime, 0, rules) : '';
    const minTime =
      rawMinTime && /\d/.test(rawMinTime) ? normalizeTimeToken(rawMinTime, 0, rules) : '';

    const hasNumericOrUr =
      maxCell.kind === 'number' ||
      maxCell.kind === 'ur' ||
      minCell.kind === 'number' ||
      minCell.kind === 'ur';

    const statusText = !hasNumericOrUr
      ? (maxCell.kind === 'ignored_text' && maxCell.rawText) ||
        (minCell.kind === 'ignored_text' && minCell.rawText) ||
        null
      : null;

    const maxIsUr = maxCell.kind === 'ur';
    const minIsUr = minCell.kind === 'ur';
    const lowConf = maxCell.confidence === 'low' || minCell.confidence === 'low';

    rows.push({
      id: `reg-row-${rowIdx}`,
      date,
      rawDate,
      max: maxIsUr ? 0 : maxCell.kind === 'number' ? maxCell.numericValue : null,
      maxTime,
      maxIsUr,
      min: minIsUr ? 0 : minCell.kind === 'number' ? minCell.numericValue : null,
      minTime,
      minIsUr,
      statusText,
      confidence: lowConf ? 'low' : 'high',
    });
    transcriptLines.push(line);
  }

  return {
    sheetTitle,
    feederName,
    feederType,
    month: monthYm,
    rows,
    rawSummary: `Extracted ${rows.length} daily register ${rows.length === 1 ? 'row' : 'rows'} for ${feederName}.`,
    rawTranscript: transcriptLines.join('\n') || rawOutput.trim(),
  };
}

app.post('/api/extract-register', async (req: Request, res: Response) => {
  const startedAt = Date.now();
  if (getKeyPool().length === 0) {
    res.status(500).json({
      error: 'GEMINI_API_KEY is not configured. Please add it in Settings > Secrets.',
    });
    return;
  }

  const body = (req.body ?? {}) as {
    imageBase64?: unknown;
    mimeType?: unknown;
    month?: unknown;
    feederName?: unknown;
    feederType?: unknown;
    hintNote?: unknown;
    rules?: unknown;
    preferredKeyIndex?: unknown;
  };

  const rules = sanitizeRules(body.rules);
  const rawImage = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
  const cleanedBase64 = rawImage.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
  const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
  const monthYm =
    typeof body.month === 'string' && /^\d{4}-\d{2}$/.test(body.month.trim())
      ? body.month.trim()
      : new Date().toISOString().slice(0, 7);
  const feederName =
    typeof body.feederName === 'string' && body.feederName.trim()
      ? body.feederName.replace(/[\r\n\t|]+/g, ' ').trim().slice(0, 28)
      : rules.defaultRegFeederName;
  const feederType: ZoneType =
    body.feederType === 'load' || body.feederType === 'voltage'
      ? body.feederType
      : rules.defaultRegFeederType;
  const hintNote = sanitizeHint(body.hintNote);

  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    res.status(400).json({
      error: 'Unsupported image format. Please upload a JPG, PNG, or WebP photo.',
    });
    return;
  }

  if (!isValidBase64Image(cleanedBase64)) {
    res.status(400).json({
      error: 'Invalid or oversized image payload. Please keep images under 9 MB.',
    });
    return;
  }

  try {
    const minFirst = rules.registerColumnOrder === 'min_first';
    const colOrderLabel = minFirst
      ? 'DATE | MIN | MIN_TIME | MAX | MAX_TIME'
      : 'DATE | MAX | MAX_TIME | MIN | MIN_TIME';
    const rowFormat = minFirst
      ? 'R01: <date> | <min> | <min_time> | <max> | <max_time>'
      : 'R01: <date> | <max> | <max_time> | <min> | <min_time>';
    const urLabel = rules.urTokens[0] || 'U/R';
    const statusLabels = Array.from(new Set(rules.statusTextRules.map((s) => s.label))).slice(0, 12).join(', ');

    const regLines = [
      'You are an accurate OCR engine for handwritten Indian power substation DAILY MIN/MAX REGISTER pages.',
      `Each row represents ONE DAY with columns left-to-right: ${colOrderLabel}.`,
      'Output ONLY plain text lines in this exact format (no markdown, no code fences, no commentary):',
      'TITLE: <short 2-4 word title>',
      rowFormat,
      'Rules:',
      '- Read strictly row by row from top to bottom. Skip completely empty/unused date rows.',
      '- For <date>, write exactly what is written (e.g. 01, 2, 03/12/2026).',
      `- For time cells, output ONLY 4 digits without separators (e.g. 07:00 or 07=00 -> 0700, 14:00 -> 1400, 24:00 -> ${rules.midnightFormat}).`,
      `- Keep "${urLabel}" EXACTLY as "${urLabel}" (no load = ${rules.urNumericValue}).`,
      `- Keep full-day outage/status labels like ${statusLabels || '"L.V Open", "Line Charge", "S/D", "B/D", "Trip"'}.`,
      '- Keep decimal dots exact for Voltage (e.g. 33.27, 34.35). Keep integers exact for Load (e.g. 120, 45).',
      '- Use "-" for blank cells (for example if only Max exists and Min is empty).',
    ];
    if (rules.enableUnclearQuestionMark) {
      regLines.push('- Append "?" after an unclear digit (e.g. 34.25?).');
    }
    if (rules.stopAtLastFilledRow) {
      regLines.push('- STOP immediately after the last filled row.');
    }
    if (rules.extraRegisterInstructions.trim()) {
      regLines.push(`- Extra custom rules from user: ${rules.extraRegisterInstructions.trim()}`);
    }
    const systemInstruction = regLines.join('\n');

    const promptOrderLabel = minFirst ? 'Date | Min | Min Time | Max | Max Time' : 'Date | Max | Max Time | Min | Min Time';
    const promptText = hintNote
      ? `Extract all daily register rows (${promptOrderLabel}). Feeder: ${feederName} (${feederType}). Hint: ${hintNote}`
      : `Extract all daily register rows (${promptOrderLabel}). Feeder: ${feederName} (${feederType}).`;

    const prefRaw = Number(body.preferredKeyIndex);
    const preferredKeyIndex = Number.isInteger(prefRaw) && prefRaw >= 1 ? prefRaw : undefined;

    const { outputText: rawOutput, activeKeyLabel, didFailover, tokenUsage } = await callGeminiWithFailover(
      systemInstruction,
      cleanedBase64,
      mimeType,
      promptText,
      rules.aiThinkingLevel === 'high' ? 4096 : 2048,
      rules.aiThinkingLevel,
      preferredKeyIndex,
    );

    if (!rawOutput) {
      res.status(502).json({
        error: 'The Vision model returned an empty response. Please try again.',
      });
      return;
    }

    const parsed = parseRegisterOcrOutput(rawOutput, monthYm, feederName, feederType, rules);
    if (parsed.rows.length === 0) {
      res.status(422).json({
        error: 'No daily register rows were detected. Make sure the photo clearly shows Date, Max, Time, Min, and Time columns.',
      });
      return;
    }

    res.json({
      ...parsed,
      modelUsed: MODEL_ID,
      durationMs: Date.now() - startedAt,
      activeKeyLabel,
      didFailover,
      tokenUsage,
    });
  } catch (err) {
    const info = getHttpErrorInfo(err);
    console.error('[extract-register] error status:', info.status, info.failedKeyLabel || '');
    res.status(info.status).json({
      error: info.message,
      status: info.status,
      failedKeyLabel: info.failedKeyLabel,
      failedKeyIndex: info.failedKeyIndex,
      hasNextKey: info.hasNextKey,
      nextKeyLabel: info.nextKeyLabel,
    });
  }
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((req: Request, res: Response, next) => {
      if (req.path.startsWith('/api/')) return next();
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('App build not found');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`LogSheet Scanner server listening on port ${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
