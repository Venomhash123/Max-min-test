import { useMemo, useState } from 'react';
import { ArrowUpRight, Plus, Trash2 } from 'lucide-react';
import type { RegisterEntry, ZoneType } from '../types';
import {
  computeMonthlyRegisterSummary,
  formatDateShort,
  formatMonthLabel,
  formatNumber,
  getTodayIsoDate,
  normalizeFourDigitTime,
} from '../utils/stats';
import { DEFAULT_RULES, type AppRules } from '../utils/rules';

interface RegisterViewProps {
  entries: RegisterEntry[];
  onLoadEntry: (entry: RegisterEntry) => void;
  onAddManualEntry: (entry: RegisterEntry) => void;
  onDeleteEntry: (id: string) => void;
  onClearAll: () => void;
  onBackToScanner: () => void;
  rules?: AppRules;
}

export function RegisterView({
  entries,
  onLoadEntry,
  onAddManualEntry,
  onDeleteEntry,
  onClearAll,
  onBackToScanner,
  rules = DEFAULT_RULES,
}: RegisterViewProps) {
  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    entries.forEach((e) => {
      if (e.date.length >= 7) set.add(e.date.slice(0, 7));
    });
    return Array.from(set).sort().reverse();
  }, [entries]);

  const [selectedMonth, setSelectedMonth] = useState<string>('all');
  const [feederFilter, setFeederFilter] = useState<string>('all');
  const [showManualForm, setShowManualForm] = useState<boolean>(false);
  const [confirmClearAll, setConfirmClearAll] = useState<boolean>(false);

  // Manual day entry fields
  const [mDate, setMDate] = useState<string>(getTodayIsoDate());
  const [mFeeder, setMFeeder] = useState<string>('33kV Volt');
  const [mType, setMType] = useState<ZoneType>('voltage');
  const [mMax, setMMax] = useState<string>('');
  const [mMaxTime, setMMaxTime] = useState<string>('0700');
  const [mMin, setMMin] = useState<string>('');
  const [mMinTime, setMMinTime] = useState<string>('1500');
  const [mMinIsUr, setMMinIsUr] = useState<boolean>(false);
  const [mUrCount, setMUrCount] = useState<string>('0');

  const activeMonth =
    selectedMonth !== 'all' && availableMonths.includes(selectedMonth)
      ? selectedMonth
      : selectedMonth === 'all'
        ? 'all'
        : availableMonths[0] || 'all';

  const monthEntries = useMemo(() => {
    const base =
      activeMonth === 'all'
        ? entries
        : entries.filter((e) => e.date.startsWith(activeMonth));
    return [...base].sort((a, b) => b.date.localeCompare(a.date));
  }, [entries, activeMonth]);

  const feederNames = useMemo(() => {
    const names = new Set<string>();
    monthEntries.forEach((e) => e.feeders.forEach((f) => names.add(f.name)));
    return Array.from(names).sort();
  }, [monthEntries]);

  const filteredEntries = useMemo(() => {
    if (feederFilter === 'all') return monthEntries;
    return monthEntries
      .map((e) => ({
        ...e,
        feeders: e.feeders.filter((f) => f.name === feederFilter),
      }))
      .filter((e) => e.feeders.length > 0);
  }, [monthEntries, feederFilter]);

  const monthlySummary = useMemo(
    () => computeMonthlyRegisterSummary(filteredEntries),
    [filteredEntries],
  );

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const maxNum = mMax.trim() !== '' ? Number(mMax.trim()) : null;
    const minNum = mMinIsUr ? 0 : mMin.trim() !== '' ? Number(mMin.trim()) : null;
    if (!mDate || !mFeeder.trim() || (maxNum === null && minNum === null)) return;

    const cleanMaxTime = normalizeFourDigitTime(mMaxTime.trim(), mMaxTime.trim(), rules);
    const cleanMinTime = normalizeFourDigitTime(mMinTime.trim(), mMinTime.trim(), rules);
    const urNum = Math.max(0, Number.parseInt(mUrCount || '0', 10) || (mMinIsUr ? 1 : 0));
    const entry: RegisterEntry = {
      id: `manual-${Date.now()}`,
      date: mDate,
      savedAt: new Date().toISOString(),
      sheetTitle: 'Manual Register Entry',
      isManual: true,
      feeders: [
        {
          id: `manual-${Date.now()}-f`,
          name: mFeeder.trim(),
          type: mType,
          max: Number.isFinite(maxNum as number) ? maxNum : null,
          maxTime: cleanMaxTime,
          min: Number.isFinite(minNum as number) ? minNum : null,
          minTime: cleanMinTime,
          minIsUr: mMinIsUr,
          avg: null,
          urCount: urNum,
          urTimes: mMinIsUr && cleanMinTime ? [cleanMinTime] : [],
          ignoredCount: 0,
          readingsCount: maxNum !== null && minNum !== null ? 2 : maxNum !== null ? 1 : 0,
        },
      ],
    };
    onAddManualEntry(entry);
    setMMax('');
    setMMin('');
    setMMinIsUr(false);
    setMUrCount('0');
    setShowManualForm(false);
  };

  return (
    <div className="space-y-5">
      {/* Header & Month/Feeder filters */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3 sm:gap-4 min-w-0">
        <div className="min-w-0">
          <h1 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100">Saved History &amp; Min/Max Register</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
            {rules.maxRegisterEntries <= 0
              ? `Unlimited local history (${entries.length} saved)`
              : `${entries.length} saved (limit: ${rules.maxRegisterEntries})`}
            {' · '}Current mobile date is attached automatically · Monthly Max &amp; Min auto-calculated
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 max-w-full">
          <select
            value={activeMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="h-9 px-2.5 text-xs font-medium text-slate-900 dark:text-slate-100 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 max-w-full"
            aria-label="Select month"
          >
            <option value="all">All Months ({entries.length})</option>
            {availableMonths.map((ym) => (
              <option key={ym} value={ym}>
                {formatMonthLabel(ym)}
              </option>
            ))}
          </select>

          {feederNames.length > 1 && (
            <select
              value={feederFilter}
              onChange={(e) => setFeederFilter(e.target.value)}
              className="h-9 px-2.5 text-xs font-medium text-slate-900 dark:text-slate-100 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 max-w-full"
              aria-label="Filter feeder"
            >
              <option value="all">All Feeders</option>
              {feederNames.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => setShowManualForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 h-9 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Day</span>
          </button>

          {entries.length > 0 && !confirmClearAll && (
            <button
              type="button"
              onClick={() => setConfirmClearAll(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 h-9 text-xs font-medium text-red-700 dark:text-rose-400 bg-white dark:bg-[#111827] border border-red-200 dark:border-rose-800/70 rounded-lg hover:bg-red-50 dark:hover:bg-rose-950/60 whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear History</span>
            </button>
          )}

          {entries.length > 0 && confirmClearAll && (
            <div className="inline-flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  onClearAll();
                  setConfirmClearAll(false);
                }}
                className="inline-flex items-center gap-1 px-3 h-9 text-xs font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Confirm Clear</span>
              </button>
              <button
                type="button"
                onClick={() => setConfirmClearAll(false)}
                className="px-2.5 h-9 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Inline manual entry form — matches paper register order: Date | Max | Time | Min | Time */}
      {showManualForm && (
        <form
          onSubmit={handleManualSubmit}
          className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-xl p-5 space-y-3"
        >
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Add daily entry (Date · Max · Time · Min · Time)
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-slate-600 dark:text-slate-300 font-medium">Date</span>
              <input
                type="date"
                required
                value={mDate}
                onChange={(e) => setMDate(e.target.value)}
                className="w-full h-9 px-2 border border-slate-200 dark:border-slate-700/80 rounded-lg font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-red-800 dark:text-rose-300 font-medium">Max</span>
              <input
                type="number"
                step="any"
                value={mMax}
                onChange={(e) => setMMax(e.target.value)}
                placeholder="34.35"
                className="w-full h-9 px-2 border border-slate-200 dark:border-slate-700/80 rounded-lg font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 dark:text-slate-300 font-medium">Max Time</span>
              <input
                type="text"
                value={mMaxTime}
                onChange={(e) => setMMaxTime(e.target.value)}
                placeholder="0700"
                title="Accepts 0700, 07:00, or 07=00 — saved as 4-digit 0700"
                className="w-full h-9 px-2 border border-slate-200 dark:border-slate-700/80 rounded-lg font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-teal-800 dark:text-emerald-300 font-medium">Min</span>
              <input
                type="number"
                step="any"
                disabled={mMinIsUr}
                value={mMinIsUr ? '0' : mMin}
                onChange={(e) => setMMin(e.target.value)}
                placeholder="32.25"
                className="w-full h-9 px-2 border border-slate-200 dark:border-slate-700/80 rounded-lg font-mono disabled:bg-slate-100 dark:disabled:bg-slate-800/60"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 dark:text-slate-300 font-medium">Min Time</span>
              <input
                type="text"
                value={mMinTime}
                onChange={(e) => setMMinTime(e.target.value)}
                placeholder="1300"
                title="Accepts 1300, 13:00, or 13=00 — saved as 4-digit 1300"
                className="w-full h-9 px-2 border border-slate-200 dark:border-slate-700/80 rounded-lg font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 dark:text-slate-300 font-medium">Feeder</span>
              <input
                type="text"
                required
                value={mFeeder}
                onChange={(e) => setMFeeder(e.target.value)}
                placeholder="33kV Volt"
                className="w-full h-9 px-2 border border-slate-200 dark:border-slate-700/80 rounded-lg"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 dark:text-slate-300 font-medium">Type</span>
              <select
                value={mType}
                onChange={(e) => setMType(e.target.value as ZoneType)}
                className="w-full h-9 px-2 border border-slate-200 dark:border-slate-700/80 rounded-lg bg-white dark:bg-[#111827]"
              >
                <option value="voltage">Voltage</option>
                <option value="load">Load</option>
              </select>
            </label>
            <div className="flex flex-col justify-end gap-1">
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={mMinIsUr}
                  onChange={(e) => setMMinIsUr(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600"
                />
                <span>Min is U/R (0)</span>
              </label>
              <button
                type="submit"
                className="h-9 px-3 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800"
              >
                Save Day
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Monthly Summary per Feeder */}
      {monthlySummary.length > 0 && (
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/70 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Monthly Summary — {activeMonth === 'all' ? 'All Saved Months' : formatMonthLabel(activeMonth)}
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {filteredEntries.length} daily {filteredEntries.length === 1 ? 'record' : 'records'}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead className="bg-slate-50/40 dark:bg-slate-900/40 border-b border-slate-200 dark:border-slate-700/80 text-xs font-semibold text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="py-2.5 px-5 text-left">Feeder</th>
                  <th className="py-2.5 px-3 text-right text-red-800 dark:text-rose-300">Max</th>
                  <th className="py-2.5 px-3 text-right">Date</th>
                  <th className="py-2.5 px-3 text-right">Time</th>
                  <th className="py-2.5 px-3 text-right text-teal-800 dark:text-emerald-300 border-l border-slate-200 dark:border-slate-700/80">Min</th>
                  <th className="py-2.5 px-3 text-right">Date</th>
                  <th className="py-2.5 px-3 text-right">Time</th>
                  <th className="py-2.5 px-3 text-right border-l border-slate-200 dark:border-slate-700/80">Days</th>
                  <th className="py-2.5 px-5 text-right">U/R</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {monthlySummary.map((s) => (
                  <tr key={s.key} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/60">
                    <td className="py-3 px-5">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{s.name}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {s.type === 'voltage' ? 'Voltage' : s.type === 'load' ? 'Load' : 'Area'}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-base font-semibold text-red-900 dark:text-rose-300 whitespace-nowrap">
                      {s.monthlyMax !== null
                        ? formatNumber(s.monthlyMax, rules.displayDecimals)
                        : s.statusTexts.length > 0
                          ? s.statusTexts.join(' / ')
                          : '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {s.maxDate ? formatDateShort(s.maxDate) : '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-xs font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      {s.maxTime ? normalizeFourDigitTime(s.maxTime, s.maxTime, rules) : '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-base font-semibold text-teal-900 dark:text-emerald-300 border-l border-slate-100 dark:border-slate-800 whitespace-nowrap">
                      {s.monthlyMin !== null
                        ? s.minIsUr
                          ? `${formatNumber(rules.urNumericValue, rules.displayDecimals)} (${rules.urTokens[0] || 'U/R'})`
                          : formatNumber(s.monthlyMin, rules.displayDecimals)
                        : s.monthlyMax !== null
                          ? '—'
                          : s.statusTexts.length > 0
                            ? s.statusTexts.join(' / ')
                            : '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {s.minDate ? formatDateShort(s.minDate) : s.monthlyMax !== null ? '1 hr only' : '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-xs font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      {s.minTime ? normalizeFourDigitTime(s.minTime, s.minTime, rules) : '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 border-l border-slate-100 dark:border-slate-800">
                      {s.daysLogged}
                    </td>
                    <td className="py-3 px-5 text-right font-mono tabular-nums text-indigo-800 dark:text-indigo-300 font-medium">
                      {s.totalUrHours}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Daily Register Table */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/70">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Saved History Entries</h2>
        </div>

        {filteredEntries.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="text-sm font-medium text-slate-800 dark:text-slate-200">No history saved yet</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
              Scan a log sheet and click <strong>Save History</strong> (today&apos;s mobile date is attached automatically) — or click <strong>Add Day</strong> above. Storage has no limit by default.
            </p>
            <button
              type="button"
              onClick={onBackToScanner}
              className="mt-5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800"
            >
              Open Scanner
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead className="bg-slate-50/40 dark:bg-slate-900/40 border-b border-slate-200 dark:border-slate-700/80 text-xs font-semibold text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="py-2.5 px-5 text-left">Date</th>
                  <th className="py-2.5 px-3 text-right text-red-800 dark:text-rose-300">Max</th>
                  <th className="py-2.5 px-3 text-right">Time</th>
                  <th className="py-2.5 px-3 text-right text-teal-800 dark:text-emerald-300 border-l border-slate-200 dark:border-slate-700/80">Min</th>
                  <th className="py-2.5 px-3 text-right">Time</th>
                  <th className="py-2.5 px-3 text-left border-l border-slate-200 dark:border-slate-700/80">Feeder</th>
                  <th className="py-2.5 px-3 text-right">U/R</th>
                  <th className="py-2.5 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredEntries.map((entry) =>
                  entry.feeders.map((f, fIdx) => (
                    <tr key={`${entry.id}-${fIdx}`} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/60">
                      <td className="py-2.5 px-5 font-mono text-xs text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {fIdx === 0 ? (
                          <div>
                            <div className="font-semibold">{entry.date}</div>
                            <div className="font-sans text-[10px] text-slate-500 dark:text-slate-400">
                              {entry.isManual ? 'Manual' : formatDateShort(entry.date)}
                              {entry.savedAt && !Number.isNaN(Date.parse(entry.savedAt))
                                ? ` · ${new Date(entry.savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                                : ''}
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-300">″</span>
                        )}
                      </td>
                      {f.statusText ? (
                        <td colSpan={4} className="py-2.5 px-3 text-center">
                          <span className="font-semibold text-slate-700 dark:text-slate-300">{f.statusText}</span>
                          <span className="ml-1.5 text-[11px] text-slate-500 dark:text-slate-400">Full day (2400 hrs)</span>
                        </td>
                      ) : (
                        <>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-red-900 dark:text-rose-300 whitespace-nowrap">
                            {f.readingsCount === 1 && f.minIsUr
                              ? `${formatNumber(rules.urNumericValue, rules.displayDecimals)} (${rules.urTokens[0] || 'U/R'})`
                              : formatNumber(f.max, rules.displayDecimals)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {f.maxTime ? normalizeFourDigitTime(f.maxTime, f.maxTime, rules) : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-teal-900 dark:text-emerald-300 border-l border-slate-100 dark:border-slate-800 whitespace-nowrap">
                            {f.min === null
                              ? '—'
                              : f.minIsUr
                                ? `${formatNumber(rules.urNumericValue, rules.displayDecimals)} (${rules.urTokens[0] || 'U/R'})`
                                : formatNumber(f.min, rules.displayDecimals)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {f.min === null && f.readingsCount === 1
                              ? '1 hr only'
                              : f.minTime
                                ? normalizeFourDigitTime(f.minTime, f.minTime, rules)
                                : '—'}
                          </td>
                        </>
                      )}
                      <td className="py-2.5 px-3 border-l border-slate-100 dark:border-slate-800 whitespace-nowrap">
                        <span className="font-medium text-slate-900 dark:text-slate-100">{f.name}</span>
                        <span className="ml-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                          {f.phaseCount ? `${f.phaseCount} Ph` : f.type === 'voltage' ? 'Volt' : f.type === 'load' ? 'Load' : 'Area'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-indigo-800 dark:text-indigo-300">
                        {f.urCount}
                      </td>
                      <td className="py-2.5 px-5 text-right whitespace-nowrap">
                        {fIdx === 0 && (
                          <div className="inline-flex items-center gap-1.5">
                            {entry.rows && entry.rows.length > 0 && (
                              <button
                                type="button"
                                onClick={() => onLoadEntry(entry)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-blue-700 dark:text-cyan-400 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 rounded-md"
                              >
                                <span>Grid</span>
                                <ArrowUpRight className="w-3 h-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onDeleteEntry(entry.id)}
                              className="p-1.5 text-slate-400 dark:text-slate-500 hover:text-red-700 dark:hover:text-rose-400 rounded-md"
                              aria-label={`Delete register entry ${entry.date}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
