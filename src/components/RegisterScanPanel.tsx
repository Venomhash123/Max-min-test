import { memo, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookmarkCheck,
  Check,
  Copy,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { ExtractedRegisterRow, RegisterExtractionResponse, ScanErrorInfo } from '../types';
import {
  formatDateShort,
  formatNumber,
  normalizeFourDigitTime,
} from '../utils/stats';
import { DEFAULT_RULES, type AppRules } from '../utils/rules';

type RegTab = 'table' | 'raw';

interface RegisterScanPanelProps {
  result: RegisterExtractionResponse | null;
  rows: ExtractedRegisterRow[];
  stitchedPreviewUrl: string | null;
  isLoading: boolean;
  error: string | null;
  scanErrorInfo?: ScanErrorInfo | null;
  justSaved: boolean;
  onRetry: () => void;
  onSwitchNextKeyAndRetry?: () => void;
  onRunScan: () => void;
  onUpdateRow: (rowIdx: number, patch: Partial<ExtractedRegisterRow>) => void;
  onUpdateValue: (rowIdx: number, field: 'max' | 'min', rawInput: string) => void;
  onAddRow: () => void;
  onDeleteRow: (rowIdx: number) => void;
  onSaveAllToRegister: () => void;
  rules?: AppRules;
}

export const RegisterScanPanel = memo(function RegisterScanPanel({
  result,
  rows,
  stitchedPreviewUrl,
  isLoading,
  error,
  scanErrorInfo,
  justSaved,
  onRetry,
  onSwitchNextKeyAndRetry,
  onRunScan,
  onUpdateRow,
  onUpdateValue,
  onAddRow,
  onDeleteRow,
  onSaveAllToRegister,
  rules = DEFAULT_RULES,
}: RegisterScanPanelProps) {
  const [activeTab, setActiveTab] = useState<RegTab>('table');
  const [copied, setCopied] = useState(false);

  const monthlyCalc = useMemo(() => {
    let maxVal: number | null = null;
    let maxDate = '';
    let maxTime = '';
    let minVal: number | null = null;
    let minDate = '';
    let minTime = '';
    let minIsUr = false;
    let urDays = 0;

    for (const r of rows) {
      if (r.statusText) continue;
      if (r.minIsUr || r.maxIsUr) urDays += 1;

      if (r.max !== null && (maxVal === null || r.max > maxVal)) {
        maxVal = r.max;
        maxDate = r.date;
        maxTime = normalizeFourDigitTime(r.maxTime, r.maxTime, rules);
      }

      if (r.min !== null && (minVal === null || r.min < minVal)) {
        minVal = r.min;
        minDate = r.date;
        minTime = normalizeFourDigitTime(r.minTime, r.minTime, rules);
        minIsUr = Boolean(r.minIsUr);
      } else if (r.min !== null && minVal !== null && r.min === minVal && r.minIsUr) {
        minIsUr = true;
      }
    }

    return { maxVal, maxDate, maxTime, minVal, minDate, minTime, minIsUr, urDays };
  }, [rows, rules]);

  const handleCopyTsv = async () => {
    const header = ['Date', 'Max', 'Max Time', 'Min', 'Min Time'].join('\t');
    const body = rows.map((r) =>
      [
        r.date,
        r.statusText ? r.statusText : r.maxIsUr ? (rules.urTokens[0] || 'U/R') : formatNumber(r.max, rules.displayDecimals),
        r.maxTime ? normalizeFourDigitTime(r.maxTime, r.maxTime, rules) : '',
        r.statusText ? '' : r.minIsUr ? (rules.urTokens[0] || 'U/R') : r.min !== null ? formatNumber(r.min, rules.displayDecimals) : '',
        r.minTime ? normalizeFourDigitTime(r.minTime, r.minTime, rules) : '',
      ].join('\t'),
    );
    try {
      await navigator.clipboard.writeText([header, ...body].join('\n'));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  if (isLoading) {
    return (
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-xl overflow-hidden flex flex-col h-full min-h-[280px] sm:min-h-[420px]">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-700/80 flex items-center justify-between">
          <div className="h-4 w-44 rounded bg-slate-200 dark:bg-slate-700 animate-pulse" />
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 dark:text-cyan-400">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>Reading register rows…</span>
          </span>
        </div>
        <div className="p-4 space-y-2.5 flex-1">
          {Array.from({ length: 10 }).map((_, i) => (
            <div key={i} className="grid grid-cols-5 gap-3">
              <div className="h-8 rounded bg-slate-100 dark:bg-slate-800 animate-pulse" />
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
        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">Register scan failed</h3>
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
        <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Scan a Daily Min/Max Register page</h3>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 max-w-md leading-relaxed">
          Upload your register photo showing <strong>Date · Max · Time · Min · Time</strong> in each row. Drag the 4 corner dots around the table if tilted, then scan to pull all daily entries and calculate the monthly Max/Min automatically.
        </p>
        <button
          type="button"
          onClick={onRunScan}
          className="mt-6 inline-flex items-center gap-2 px-6 py-2.5 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 min-h-[44px]"
        >
          Scan Register Page
        </button>
        <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
          Reads 07:00, 07=00, or 0700 as 4-digit 0700 · Keeps U/R as 0 · Supports L.V Open &amp; Line Charge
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
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
            <span>{rows.length} daily {rows.length === 1 ? 'row' : 'rows'}</span>
            <span aria-hidden="true">·</span>
            <span>{result.feederName}</span>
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
          <button
            type="button"
            onClick={onSaveAllToRegister}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 min-h-[34px] ${
              justSaved
                ? 'border-teal-200 dark:border-teal-800/70 bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-emerald-300'
                : 'border-blue-200 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60'
            }`}
          >
            {justSaved ? <Check className="w-3.5 h-3.5" /> : <BookmarkCheck className="w-3.5 h-3.5" />}
            <span>{justSaved ? 'Saved to History' : `Save History (${rows.length})`}</span>
          </button>
          <button
            type="button"
            onClick={handleCopyTsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[34px]"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-teal-700 dark:text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
      </div>

      {/* Computed Monthly Max / Min KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 border-b border-slate-200 dark:border-slate-700/80 bg-slate-50/40 dark:bg-slate-900/40">
        <div className="px-4 py-3.5 border-r border-slate-200 dark:border-slate-700/80">
          <span className="block text-xs font-medium text-red-800 dark:text-rose-300">Monthly Max</span>
          <span className="mt-0.5 block text-xl font-semibold font-mono tabular-nums text-red-900 dark:text-rose-300">
            {monthlyCalc.maxVal !== null ? formatNumber(monthlyCalc.maxVal, rules.displayDecimals) : '—'}
          </span>
          <span className="block text-[11px] font-mono text-slate-600 dark:text-slate-300 mt-0.5">
            {monthlyCalc.maxDate
              ? `${formatDateShort(monthlyCalc.maxDate)} · ${monthlyCalc.maxTime || '—'}`
              : 'No readings'}
          </span>
        </div>
        <div className="px-4 py-3.5 sm:border-r border-slate-200 dark:border-slate-700/80">
          <span className="block text-xs font-medium text-teal-800 dark:text-emerald-300">Monthly Min</span>
          <span className="mt-0.5 block text-xl font-semibold font-mono tabular-nums text-teal-900 dark:text-emerald-300">
            {monthlyCalc.minVal !== null
              ? monthlyCalc.minIsUr
                ? `${formatNumber(rules.urNumericValue, rules.displayDecimals)} (${rules.urTokens[0] || 'U/R'})`
                : formatNumber(monthlyCalc.minVal, rules.displayDecimals)
              : '—'}
          </span>
          <span className="block text-[11px] font-mono text-slate-600 dark:text-slate-300 mt-0.5">
            {monthlyCalc.minDate
              ? `${formatDateShort(monthlyCalc.minDate)} · ${monthlyCalc.minTime || '—'}`
              : 'No readings'}
          </span>
        </div>
        <div className="col-span-2 sm:col-span-1 px-4 py-3.5 border-t sm:border-t-0 border-slate-200 dark:border-slate-700/80">
          <span className="block text-xs font-medium text-slate-600 dark:text-slate-300">Days Scanned</span>
          <span className="mt-0.5 block text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {rows.length}
          </span>
          <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            {monthlyCalc.urDays > 0 ? `${monthlyCalc.urDays} days with U/R` : result.month}
          </span>
        </div>
      </div>

      {/* Tabs */}
      <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-700/80 flex items-center justify-between gap-2 bg-slate-50/50 dark:bg-slate-900/50">
        <div className="inline-flex items-center p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => setActiveTab('table')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              activeTab === 'table' ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Daily Register Rows
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('raw')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              activeTab === 'raw' ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Raw AI &amp; Crop
          </button>
        </div>

        {activeTab === 'table' && (
          <button
            type="button"
            onClick={onAddRow}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Day</span>
          </button>
        )}
      </div>

      {activeTab === 'table' && (
        <div className="flex-1 overflow-auto max-h-[540px]">
          <table className="w-full border-collapse text-sm">
            <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700/80 text-xs font-semibold text-slate-600 dark:text-slate-300">
              <tr>
                <th className="py-2.5 pl-4 pr-2 text-left">Date</th>
                <th className="py-2.5 px-2 text-right text-red-800 dark:text-rose-300">Max</th>
                <th className="py-2.5 px-2 text-right">Time</th>
                <th className="py-2.5 px-2 text-right text-teal-800 dark:text-emerald-300 border-l border-slate-200 dark:border-slate-700/80">Min</th>
                <th className="py-2.5 px-2 text-right">Time</th>
                <th className="py-2.5 pr-3 pl-1 text-right w-10">
                  <span className="sr-only">Delete</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.map((row, idx) => (
                <tr key={row.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/60">
                  <td className="py-1.5 pl-4 pr-2 whitespace-nowrap">
                    <input
                      type="date"
                      value={row.date}
                      onChange={(e) => onUpdateRow(idx, { date: e.target.value })}
                      className="h-8 px-1.5 font-mono text-xs text-slate-900 dark:text-slate-100 bg-transparent border border-transparent hover:border-slate-200 dark:hover:border-slate-700 focus:border-blue-600 focus:bg-white dark:focus:bg-slate-800 rounded focus:outline-none"
                    />
                  </td>
                  <td className="py-1.5 px-2 text-right">
                    <input
                      type="text"
                      defaultValue={
                        row.statusText
                          ? row.statusText
                          : row.maxIsUr
                            ? 'U/R'
                            : row.max !== null
                              ? formatNumber(row.max, rules.displayDecimals)
                              : ''
                      }
                      key={`${row.id}-max-${row.max}-${row.maxIsUr}-${row.statusText}`}
                      onBlur={(e) => onUpdateValue(idx, 'max', e.target.value)}
                      className="w-20 h-8 px-1.5 text-right font-mono tabular-nums text-xs font-semibold text-red-900 dark:text-rose-300 bg-transparent border border-transparent hover:border-slate-200 dark:hover:border-slate-700 focus:border-blue-600 focus:bg-white dark:focus:bg-slate-800 rounded focus:outline-none"
                      placeholder="Max"
                    />
                  </td>
                  <td className="py-1.5 px-2 text-right">
                    <input
                      type="text"
                      defaultValue={row.maxTime}
                      key={`${row.id}-maxt-${row.maxTime}`}
                      onBlur={(e) =>
                        onUpdateRow(idx, {
                          maxTime: normalizeFourDigitTime(e.target.value, e.target.value.trim()),
                        })
                      }
                      className="w-16 h-8 px-1.5 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300 bg-transparent border border-transparent hover:border-slate-200 dark:hover:border-slate-700 focus:border-blue-600 focus:bg-white dark:focus:bg-slate-800 rounded focus:outline-none"
                      placeholder="0700"
                    />
                  </td>
                  <td className="py-1.5 px-2 text-right border-l border-slate-100 dark:border-slate-800">
                    <input
                      type="text"
                      defaultValue={
                        row.statusText
                          ? ''
                          : row.minIsUr
                            ? 'U/R'
                            : row.min !== null
                              ? formatNumber(row.min, rules.displayDecimals)
                              : ''
                      }
                      key={`${row.id}-min-${row.min}-${row.minIsUr}-${row.statusText}`}
                      onBlur={(e) => onUpdateValue(idx, 'min', e.target.value)}
                      className="w-20 h-8 px-1.5 text-right font-mono tabular-nums text-xs font-semibold text-teal-900 dark:text-emerald-300 bg-transparent border border-transparent hover:border-slate-200 dark:hover:border-slate-700 focus:border-blue-600 focus:bg-white dark:focus:bg-slate-800 rounded focus:outline-none"
                      placeholder="Min"
                    />
                  </td>
                  <td className="py-1.5 px-2 text-right">
                    <input
                      type="text"
                      defaultValue={row.minTime}
                      key={`${row.id}-mint-${row.minTime}`}
                      onBlur={(e) =>
                        onUpdateRow(idx, {
                          minTime: normalizeFourDigitTime(e.target.value, e.target.value.trim()),
                        })
                      }
                      className="w-16 h-8 px-1.5 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300 bg-transparent border border-transparent hover:border-slate-200 dark:hover:border-slate-700 focus:border-blue-600 focus:bg-white dark:focus:bg-slate-800 rounded focus:outline-none"
                      placeholder="1300"
                    />
                  </td>
                  <td className="py-1.5 pr-3 pl-1 text-right">
                    <button
                      type="button"
                      onClick={() => onDeleteRow(idx)}
                      className="p-1 text-slate-400 dark:text-slate-500 hover:text-red-700 dark:hover:text-rose-400 rounded"
                      aria-label={`Delete row ${row.date}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="px-4 py-2.5 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50/40 dark:bg-slate-900/40">
            Any field can be edited inline before saving. Time accepts <strong>0700</strong>, <strong>07:00</strong>, or <strong>07=00</strong> and saves as 4-digit <strong>0700</strong>.
          </div>
        </div>
      )}

      {activeTab === 'raw' && (
        <div className="flex-1 overflow-auto max-h-[540px] divide-y divide-slate-200 dark:divide-slate-800">
          {stitchedPreviewUrl && (
            <div className="p-4">
              <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                Image Sent to Vision AI
              </h3>
              <div className="bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700/80 rounded-lg p-3 overflow-auto max-h-64 flex justify-center">
                <img
                  src={stitchedPreviewUrl}
                  alt="Prepared register image sent to Vision AI"
                  className="max-h-56 w-auto rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-[#111827]"
                />
              </div>
            </div>
          )}
          <div className="p-4">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
              Raw Text Returned by Vision AI ({result.modelUsed})
            </h3>
            <pre className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 font-mono text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap overflow-x-auto leading-relaxed">
              {result.rawTranscript || 'No transcript returned.'}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
});
