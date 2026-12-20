import { useState } from 'react';
import {
  BookOpen,
  Clock,
  Cpu,
  Hash,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Trash2,
} from 'lucide-react';
import { DEFAULT_RULES, type AppRules, type SelectionPresetRule, type StatusTextRule } from '../utils/rules';

type SectionId =
  | 'minmax'
  | 'tokens'
  | 'time'
  | 'decimals'
  | 'image'
  | 'register'
  | 'prompt';

interface RulesViewProps {
  rules: AppRules;
  onChange: (next: AppRules) => void;
  onResetAll: () => void;
}

const SECTIONS: Array<{ id: SectionId; label: string; desc: string; icon: typeof SlidersHorizontal }> = [
  { id: 'minmax', label: 'Min / Max & U/R', desc: 'Single hour, U/R value, ties, average', icon: SlidersHorizontal },
  { id: 'tokens', label: 'Status & Text Rules', desc: 'L.V Open, Line Charge, S/D, blank, units', icon: Tag },
  { id: 'time', label: 'Time & Alignment', desc: 'Start hour, partial warning, HHMM format', icon: Clock },
  { id: 'decimals', label: 'Decimals & Limits', desc: 'Mixed int/decimal, dot fixing, bounds', icon: Hash },
  { id: 'image', label: 'Areas, 3-Phase & Image', desc: 'Phase mode, split, labels, crops', icon: Cpu },
  { id: 'register', label: 'Register & Defaults', desc: 'Column order, retention, timeout', icon: BookOpen },
  { id: 'prompt', label: 'AI Vision Rules', desc: 'Custom OCR instructions & hints', icon: Sparkles },
];

function countChangedKeys(rules: AppRules): number {
  let count = 0;
  for (const key of Object.keys(DEFAULT_RULES) as Array<keyof AppRules>) {
    if (JSON.stringify(rules[key]) !== JSON.stringify(DEFAULT_RULES[key])) {
      count += 1;
    }
  }
  return count;
}

function TokenListEditor({
  label,
  hint,
  items,
  placeholder,
  onChange,
}: {
  label: string;
  hint: string;
  items: string[];
  placeholder: string;
  onChange: (next: string[]) => void;
}) {
  const [draft, setDraft] = useState('');

  const addItem = () => {
    const clean = draft.trim();
    if (!clean) return;
    if (!items.some((x) => x.toLowerCase() === clean.toLowerCase())) {
      onChange([...items, clean]);
    }
    setDraft('');
  };

  return (
    <div className="space-y-2">
      <div>
        <div className="text-sm font-medium text-slate-900 dark:text-slate-100">{label}</div>
        <p className="text-xs text-slate-500 dark:text-slate-400">{hint}</p>
      </div>
      <div className="flex flex-wrap gap-1.5 min-h-[32px]">
        {items.map((item, idx) => (
          <span
            key={`${item}-${idx}`}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono text-slate-800 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700/80 rounded-md"
          >
            <span>{item}</span>
            <button
              type="button"
              onClick={() => onChange(items.filter((_, i) => i !== idx))}
              className="text-slate-400 dark:text-slate-500 hover:text-red-700 dark:hover:text-rose-400"
              aria-label={`Remove ${item}`}
            >
              ×
            </button>
          </span>
        ))}
        {items.length === 0 && <span className="text-xs text-slate-400 dark:text-slate-500 italic">None</span>}
      </div>
      <div className="flex gap-2 max-w-sm">
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addItem();
            }
          }}
          placeholder={placeholder}
          className="flex-1 h-9 px-2.5 text-xs font-mono text-slate-900 dark:text-slate-100 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
        />
        <button
          type="button"
          onClick={addItem}
          className="inline-flex items-center gap-1 px-3 h-9 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Add</span>
        </button>
      </div>
    </div>
  );
}

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <label className="flex items-start justify-between gap-4 py-3 cursor-pointer">
      <div className="min-w-0">
        <div className="text-sm font-medium text-slate-900 dark:text-slate-100">{label}</div>
        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">{description}</div>
      </div>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1 h-4 w-4 shrink-0 rounded border-slate-300 dark:border-slate-600 text-blue-700 dark:text-cyan-400 focus:ring-blue-600"
      />
    </label>
  );
}

function NumberField({
  label,
  description,
  value,
  min,
  max,
  step = 1,
  nullable = false,
  placeholder,
  onChange,
}: {
  label: string;
  description?: string;
  value: number | null;
  min?: number;
  max?: number;
  step?: number;
  nullable?: boolean;
  placeholder?: string;
  onChange: (val: number | null) => void;
}) {
  return (
    <div className="space-y-1">
      <label className="block text-sm font-medium text-slate-900 dark:text-slate-100">{label}</label>
      {description && <p className="text-xs text-slate-500 dark:text-slate-400">{description}</p>}
      <input
        type="number"
        value={value === null ? '' : value}
        min={min}
        max={max}
        step={step}
        placeholder={placeholder}
        onChange={(e) => {
          const raw = e.target.value;
          if (raw === '') {
            onChange(nullable ? null : (min ?? 0));
            return;
          }
          const num = Number(raw);
          if (Number.isFinite(num)) onChange(num);
        }}
        className="h-9 w-full max-w-[180px] px-2.5 text-sm font-mono text-slate-900 dark:text-slate-100 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
      />
    </div>
  );
}

export function RulesView({ rules, onChange, onResetAll }: RulesViewProps) {
  const [section, setSection] = useState<SectionId>('minmax');
  const [newMatch, setNewMatch] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newPresetName, setNewPresetName] = useState('');
  const [newPresetPhase, setNewPresetPhase] = useState<1 | 2 | 3>(1);
  const changedCount = countChangedKeys(rules);

  const patch = <K extends keyof AppRules>(key: K, value: AppRules[K]) => {
    onChange({ ...rules, [key]: value });
  };

  const resetSection = (id: SectionId) => {
    const d = DEFAULT_RULES;
    if (id === 'minmax') {
      onChange({
        ...rules,
        countUrAsZero: d.countUrAsZero,
        urNumericValue: d.urNumericValue,
        urTokens: [...d.urTokens],
        singleReadingBehavior: d.singleReadingBehavior,
        showAllDayStatusWhenNoNumbers: d.showAllDayStatusWhenNoNumbers,
        excludeZeroFromActiveMin: d.excludeZeroFromActiveMin,
        maxTieTimesShown: d.maxTieTimesShown,
        includeAverage: d.includeAverage,
      });
    } else if (id === 'tokens') {
      onChange({
        ...rules,
        statusTextRules: d.statusTextRules.map((s) => ({ ...s })),
        blankTokens: [...d.blankTokens],
        unknownTextBehavior: d.unknownTextBehavior,
        stripUnits: [...d.stripUnits],
      });
    } else if (id === 'time') {
      onChange({
        ...rules,
        defaultStartHour: d.defaultStartHour,
        maxHoursPerSheet: d.maxHoursPerSheet,
        midnightFormat: d.midnightFormat,
        timeDisplayFormat: d.timeDisplayFormat,
        keepEmptyMiddleRowsAligned: d.keepEmptyMiddleRowsAligned,
        timeSeparatorsToStrip: d.timeSeparatorsToStrip,
        showPartialSheetTimeWarning: d.showPartialSheetTimeWarning,
      });
    } else if (id === 'decimals') {
      onChange({
        ...rules,
        defaultDecimalMode: d.defaultDecimalMode,
        mixedIntegerAndDecimalMode: d.mixedIntegerAndDecimalMode,
        displayDecimals: d.displayDecimals,
        convertDecimalComma: d.convertDecimalComma,
        convertMiddleDot: d.convertMiddleDot,
        voltageDecimalMinSamples: d.voltageDecimalMinSamples,
        loadDecimalMinSamples: d.loadDecimalMinSamples,
        loadDecimalMinRatio: d.loadDecimalMinRatio,
        missingDecimalMinDigits: d.missingDecimalMinDigits,
        missingDecimalMaxDigits: d.missingDecimalMaxDigits,
        missingDecimalDivisor: d.missingDecimalDivisor,
        missingDecimalRangeMinFactor: d.missingDecimalRangeMinFactor,
        missingDecimalRangeMaxFactor: d.missingDecimalRangeMaxFactor,
        warnWhenAllEqual: d.warnWhenAllEqual,
        minValueClamp: d.minValueClamp,
        maxValueClamp: d.maxValueClamp,
      });
    } else if (id === 'image') {
      onChange({
        ...rules,
        defaultThreePhase: d.defaultThreePhase,
        defaultPhaseMode: d.defaultPhaseMode,
        autoLabelPrefix: d.autoLabelPrefix,
        selectionPresets: [...d.selectionPresets],
        defaultSplitCount: d.defaultSplitCount,
        showAllFeedersMinMaxCards: d.showAllFeedersMinMaxCards,
        threePhaseSliceRatio: d.threePhaseSliceRatio,
        targetColHeight: d.targetColHeight,
        minDataColWidth: d.minDataColWidth,
        minTimeColWidth: d.minTimeColWidth,
        maxColWidth: d.maxColWidth,
        maxImageDimension: d.maxImageDimension,
        defaultBwContrast: d.defaultBwContrast,
        verifyConsensusMinCount: d.verifyConsensusMinCount,
        verifyMaxTargets: d.verifyMaxTargets,
      });
    } else if (id === 'register') {
      onChange({
        ...rules,
        defaultScanMode: d.defaultScanMode,
        defaultRegFeederName: d.defaultRegFeederName,
        defaultRegFeederType: d.defaultRegFeederType,
        maxRegisterEntries: d.maxRegisterEntries,
        registerColumnOrder: d.registerColumnOrder,
        scanTimeoutSec: d.scanTimeoutSec,
      });
    } else if (id === 'prompt') {
      onChange({
        ...rules,
        aiThinkingLevel: d.aiThinkingLevel,
        customConfusionPairs: d.customConfusionPairs,
        enableUnclearQuestionMark: d.enableUnclearQuestionMark,
        stopAtLastFilledRow: d.stopAtLastFilledRow,
        extraLogSheetInstructions: d.extraLogSheetInstructions,
        extraRegisterInstructions: d.extraRegisterInstructions,
        extraVerifyInstructions: d.extraVerifyInstructions,
      });
    }
  };

  const addStatusRule = () => {
    const m = newMatch.trim();
    const l = newLabel.trim();
    if (!m || !l) return;
    const next: StatusTextRule[] = [...rules.statusTextRules, { match: m, label: l }];
    patch('statusTextRules', next);
    setNewMatch('');
    setNewLabel('');
  };

  const updateStatusRule = (idx: number, key: 'match' | 'label', value: string) => {
    const next = rules.statusTextRules.map((item, i) => (i === idx ? { ...item, [key]: value } : item));
    patch('statusTextRules', next);
  };

  const deleteStatusRule = (idx: number) => {
    patch(
      'statusTextRules',
      rules.statusTextRules.filter((_, i) => i !== idx),
    );
  };

  const addSelectionPreset = () => {
    const clean = newPresetName.trim();
    if (!clean) return;
    const next: SelectionPresetRule[] = [
      ...(rules.selectionPresets || []),
      { id: `preset-${Date.now()}`, name: clean.slice(0, 24), phaseCount: newPresetPhase },
    ];
    patch('selectionPresets', next);
    setNewPresetName('');
    setNewPresetPhase(1);
  };

  const updateSelectionPreset = (
    idx: number,
    patchItem: Partial<Pick<SelectionPresetRule, 'name' | 'phaseCount'>>,
  ) => {
    const next = (rules.selectionPresets || []).map((item, i) =>
      i === idx ? { ...item, ...patchItem } : item,
    );
    patch('selectionPresets', next);
  };

  const deleteSelectionPreset = (idx: number) => {
    patch(
      'selectionPresets',
      (rules.selectionPresets || []).filter((_, i) => i !== idx),
    );
  };

  const activeSectionMeta = SECTIONS.find((s) => s.id === section)!;

  return (
    <div className="space-y-4">
      {/* Top Banner */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Customize All App Rules</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Every change saves automatically in your browser and applies instantly to calculations and future scans.
            {changedCount > 0 ? ` · ${changedCount} customized ${changedCount === 1 ? 'rule' : 'rules'}` : ' · Using defaults'}
          </p>
        </div>

        <button
          type="button"
          onClick={onResetAll}
          disabled={changedCount === 0}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reset All Defaults</span>
        </button>
      </div>

      {/* Main Split Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Sidebar nav */}
        <aside className="lg:col-span-3 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-xl p-2 flex lg:flex-col gap-1 overflow-x-auto">
          {SECTIONS.map((s) => {
            const Icon = s.icon;
            const active = s.id === section;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setSection(s.id)}
                className={`flex items-start gap-2.5 px-3 py-2.5 rounded-lg text-left transition-colors shrink-0 lg:shrink lg:w-full ${
                  active
                    ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-900 dark:text-blue-200 border border-blue-200 dark:border-blue-800/70'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 border border-transparent'
                }`}
              >
                <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${active ? 'text-blue-700 dark:text-cyan-400' : 'text-slate-400 dark:text-slate-500'}`} />
                <div className="min-w-0">
                  <div className="text-xs font-semibold whitespace-nowrap">{s.label}</div>
                  <div className="hidden lg:block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">{s.desc}</div>
                </div>
              </button>
            );
          })}
        </aside>

        {/* Active Section Body */}
        <div className="lg:col-span-9 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/70 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{activeSectionMeta.label}</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">{activeSectionMeta.desc}</p>
            </div>
            <button
              type="button"
              onClick={() => resetSection(section)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset Section</span>
            </button>
          </div>

          <div className="p-5 space-y-5">
            {section === 'minmax' && (
              <div className="space-y-4">
                <div className="divide-y divide-slate-100 dark:divide-slate-800 border-b border-slate-100 dark:border-slate-800">
                  <ToggleRow
                    label="Count U/R (No Load) in Min calculation"
                    description="When ON, U/R hours count as the numeric value below (usually 0) when finding the day's Min."
                    checked={rules.countUrAsZero}
                    onChange={(v) => patch('countUrAsZero', v)}
                  />
                  <ToggleRow
                    label="Show full-day status text if 0 readings exist"
                    description="If a feeder has no numeric readings across 2400 hrs, display labels like L.V Open or Line Charge instead of blank."
                    checked={rules.showAllDayStatusWhenNoNumbers}
                    onChange={(v) => patch('showAllDayStatusWhenNoNumbers', v)}
                  />
                  <ToggleRow
                    label="Exclude 0 from Active Min"
                    description="Keeps 'Active Min' showing the lowest running load above zero."
                    checked={rules.excludeZeroFromActiveMin}
                    onChange={(v) => patch('excludeZeroFromActiveMin', v)}
                  />
                  <ToggleRow
                    label="Show Average KPI & column"
                    description="Hide this if you only want to see Max, Min, Time, and U/R counts."
                    checked={rules.includeAverage}
                    onChange={(v) => patch('includeAverage', v)}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1">
                    <label className="block text-sm font-medium text-slate-900 dark:text-slate-100">Single-Hour Reading Rule</label>
                    <p className="text-xs text-slate-500 dark:text-slate-400">When only 1 hour has a value</p>
                    <select
                      value={rules.singleReadingBehavior}
                      onChange={(e) => patch('singleReadingBehavior', e.target.value as AppRules['singleReadingBehavior'])}
                      className="h-9 w-full px-2.5 text-xs font-medium text-slate-900 dark:text-slate-100 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    >
                      <option value="max_only">Max only, Min blank (Default)</option>
                      <option value="both_same">Same value for Max &amp; Min</option>
                      <option value="ignore">Ignore single reading</option>
                    </select>
                  </div>

                  <NumberField
                    label="U/R Numeric Value"
                    description="Value assigned to U/R cells"
                    value={rules.urNumericValue}
                    min={-100000}
                    max={100000}
                    step={0.1}
                    onChange={(v) => patch('urNumericValue', v ?? 0)}
                  />

                  <NumberField
                    label="Max Tie Times Shown"
                    description="When Max/Min repeats (1–8)"
                    value={rules.maxTieTimesShown}
                    min={1}
                    max={8}
                    step={1}
                    onChange={(v) => patch('maxTieTimesShown', Math.round(v ?? 2))}
                  />
                </div>

                <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                  <TokenListEditor
                    label="U/R (No Load) Tokens"
                    hint="Any cell text matching these (case-insensitive) is treated as U/R."
                    items={rules.urTokens}
                    placeholder="e.g. N/L or ZERO"
                    onChange={(v) => patch('urTokens', v)}
                  />
                </div>
              </div>
            )}

            {section === 'tokens' && (
              <div className="space-y-6">
                <div className="space-y-2.5">
                  <div>
                    <h3 className="text-sm font-medium text-slate-900 dark:text-slate-100">Status / Outage Text Mappings</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Words matched here are ignored when numeric readings exist, or shown as the full-day status if the day has 0 readings.
                    </p>
                  </div>
                  <div className="border border-slate-200 dark:border-slate-700/80 rounded-lg overflow-hidden">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700/80 text-slate-600 dark:text-slate-300 font-semibold">
                        <tr>
                          <th className="py-2 px-3 text-left">Match text (OCR reads)</th>
                          <th className="py-2 px-3 text-left">Show label as</th>
                          <th className="py-2 px-3 w-12"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {rules.statusTextRules.map((item, idx) => (
                          <tr key={idx}>
                            <td className="py-1.5 px-2.5">
                              <input
                                type="text"
                                value={item.match}
                                onChange={(e) => updateStatusRule(idx, 'match', e.target.value)}
                                className="w-full h-8 px-2 font-mono text-xs border border-slate-200 dark:border-slate-700/80 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                              />
                            </td>
                            <td className="py-1.5 px-2.5">
                              <input
                                type="text"
                                value={item.label}
                                onChange={(e) => updateStatusRule(idx, 'label', e.target.value)}
                                className="w-full h-8 px-2 text-xs font-medium border border-slate-200 dark:border-slate-700/80 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                              />
                            </td>
                            <td className="py-1.5 px-2 text-right">
                              <button
                                type="button"
                                onClick={() => deleteStatusRule(idx)}
                                className="p-1 text-slate-400 dark:text-slate-500 hover:text-red-700 dark:hover:text-rose-400"
                                aria-label={`Delete ${item.match}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="p-2.5 bg-slate-50 dark:bg-slate-800/80 border-t border-slate-200 dark:border-slate-700/80 flex flex-wrap gap-2">
                      <input
                        type="text"
                        value={newMatch}
                        onChange={(e) => setNewMatch(e.target.value)}
                        placeholder="Match (e.g. f/o)"
                        className="flex-1 min-w-[120px] h-8 px-2.5 font-mono text-xs bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                      <input
                        type="text"
                        value={newLabel}
                        onChange={(e) => setNewLabel(e.target.value)}
                        placeholder="Label (e.g. Feeder Off)"
                        className="flex-1 min-w-[140px] h-8 px-2.5 text-xs bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                      <button
                        type="button"
                        onClick={addStatusRule}
                        className="inline-flex items-center gap-1 px-3 h-8 text-xs font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add Rule</span>
                      </button>
                    </div>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-sm font-medium text-slate-900 dark:text-slate-100">Unknown Word Behavior</label>
                  <p className="text-xs text-slate-500 dark:text-slate-400">What to do if a cell has text not listed above</p>
                  <select
                    value={rules.unknownTextBehavior}
                    onChange={(e) => patch('unknownTextBehavior', e.target.value as AppRules['unknownTextBehavior'])}
                    className="h-9 px-2.5 text-xs font-medium text-slate-900 dark:text-slate-100 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    <option value="ignore">Keep as ignored status text (Default)</option>
                    <option value="blank">Treat as blank cell</option>
                  </select>
                </div>

                <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                  <TokenListEditor
                    label="Blank / Ditto Tokens"
                    hint="Treated as empty cells (dashes, ditto marks, 'do', etc.)."
                    items={rules.blankTokens}
                    placeholder="e.g. nil"
                    onChange={(v) => patch('blankTokens', v)}
                  />
                </div>

                <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                  <TokenListEditor
                    label="Unit Suffixes to Strip Automatically"
                    hint="Removed from the end of readings so '33.27 kV' becomes 33.27."
                    items={rules.stripUnits}
                    placeholder="e.g. Hz or V"
                    onChange={(v) => patch('stripUnits', v)}
                  />
                </div>
              </div>
            )}

            {section === 'time' && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <NumberField
                    label="Default Start Hour (Row 1)"
                    description="0 = 0000, 1 = 0100, 6 = 0600, etc."
                    value={rules.defaultStartHour}
                    min={0}
                    max={24}
                    onChange={(v) => patch('defaultStartHour', Math.round(v ?? 1))}
                  />
                  <NumberField
                    label="Expected Hours per Sheet"
                    description="Usually 24 rows (0100 to 2400)"
                    value={rules.maxHoursPerSheet}
                    min={1}
                    max={48}
                    onChange={(v) => patch('maxHoursPerSheet', Math.round(v ?? 24))}
                  />

                  <div className="space-y-1">
                    <label className="block text-sm font-medium text-slate-900 dark:text-slate-100">Midnight Representation</label>
                    <p className="text-xs text-slate-500 dark:text-slate-400">How 00:00 / 24:00 is normalized</p>
                    <select
                      value={rules.midnightFormat}
                      onChange={(e) => patch('midnightFormat', e.target.value as AppRules['midnightFormat'])}
                      className="h-9 w-full max-w-[180px] px-2.5 text-xs font-mono font-medium text-slate-900 dark:text-slate-100 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    >
                      <option value="2400">2400</option>
                      <option value="0000">0000</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-sm font-medium text-slate-900 dark:text-slate-100">Time Display Format</label>
                    <p className="text-xs text-slate-500 dark:text-slate-400">Format shown in tables and Min/Max cards</p>
                    <select
                      value={rules.timeDisplayFormat}
                      onChange={(e) => patch('timeDisplayFormat', e.target.value as AppRules['timeDisplayFormat'])}
                      className="h-9 w-full max-w-[180px] px-2.5 text-xs font-mono font-medium text-slate-900 dark:text-slate-100 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    >
                      <option value="HHMM">0700 (4 digits)</option>
                      <option value="HH:MM">07:00 (with colon)</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-sm font-medium text-slate-900 dark:text-slate-100">Time Separators to Strip</label>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Characters removed when reading handwritten times like 07:00 or 07=00</p>
                  <input
                    type="text"
                    value={rules.timeSeparatorsToStrip}
                    onChange={(e) => patch('timeSeparatorsToStrip', e.target.value.slice(0, 16))}
                    className="h-9 w-full max-w-[180px] px-2.5 text-sm font-mono text-slate-900 dark:text-slate-100 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
                  <ToggleRow
                    label="Keep empty middle rows aligned as '-'"
                    description="Prevents blank hours in the middle of a sheet from shifting later readings upward."
                    checked={rules.keepEmptyMiddleRowsAligned}
                    onChange={(v) => patch('keepEmptyMiddleRowsAligned', v)}
                  />
                  <ToggleRow
                    label="Show partial-sheet time warning & shift bar"
                    description="When a photo has fewer rows than expected and no Time column, shows quick Start & -1h/+1h controls above the results."
                    checked={rules.showPartialSheetTimeWarning}
                    onChange={(v) => patch('showPartialSheetTimeWarning', v)}
                  />
                </div>
              </div>
            )}

            {section === 'decimals' && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="block text-sm font-medium text-slate-900 dark:text-slate-100">Default Decimal Mode</label>
                    <select
                      value={rules.defaultDecimalMode}
                      onChange={(e) => patch('defaultDecimalMode', e.target.value as AppRules['defaultDecimalMode'])}
                      className="h-9 w-full max-w-[260px] px-2.5 text-xs font-medium text-slate-900 dark:text-slate-100 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    >
                      <option value="auto">Auto (Integers &amp; Decimals)</option>
                      <option value="two_decimals">Expect 2 decimals</option>
                      <option value="preserve">Keep exact text</option>
                    </select>
                  </div>

                  <NumberField
                    label="Display Decimal Places"
                    description="Max decimals shown in tables (0–6)"
                    value={rules.displayDecimals}
                    min={0}
                    max={6}
                    onChange={(v) => patch('displayDecimals', Math.round(v ?? 4))}
                  />
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800 border-y border-slate-100 dark:border-slate-800">
                  <ToggleRow
                    label="Read integers & decimals uniformly (no Voltage/Load split)"
                    description="Any selected area can contain both whole numbers (e.g. 24) and decimals (e.g. 33.27) without choosing Voltage or Load first."
                    checked={rules.mixedIntegerAndDecimalMode}
                    onChange={(v) => patch('mixedIntegerAndDecimalMode', v)}
                  />
                  <ToggleRow
                    label="Convert decimal comma (33,27 → 33.27)"
                    description="Helpful when handwriting or OCR turns a decimal dot into a comma."
                    checked={rules.convertDecimalComma}
                    onChange={(v) => patch('convertDecimalComma', v)}
                  />
                  <ToggleRow
                    label="Convert middle dot (33·27 → 33.27)"
                    description="Treats centered dots between digits as decimal points."
                    checked={rules.convertMiddleDot}
                    onChange={(v) => patch('convertMiddleDot', v)}
                  />
                  <ToggleRow
                    label="Warn if all readings are equal"
                    description="Shows a check banner when Min and Max are identical across 2+ hours."
                    checked={rules.warnWhenAllEqual}
                    onChange={(v) => patch('warnWhenAllEqual', v)}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <NumberField
                    label="Missing-Dot Min Digits"
                    value={rules.missingDecimalMinDigits}
                    min={2}
                    max={6}
                    onChange={(v) => patch('missingDecimalMinDigits', Math.round(v ?? 3))}
                  />
                  <NumberField
                    label="Missing-Dot Max Digits"
                    value={rules.missingDecimalMaxDigits}
                    min={rules.missingDecimalMinDigits}
                    max={8}
                    onChange={(v) => patch('missingDecimalMaxDigits', Math.round(v ?? 6))}
                  />
                  <div className="space-y-1">
                    <label className="block text-sm font-medium text-slate-900 dark:text-slate-100">Missing-Dot Divisor</label>
                    <select
                      value={rules.missingDecimalDivisor}
                      onChange={(e) => patch('missingDecimalDivisor', Number(e.target.value))}
                      className="h-9 w-full max-w-[180px] px-2.5 text-xs font-mono font-medium text-slate-900 dark:text-slate-100 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    >
                      <option value={10}>÷ 10 (1 decimal)</option>
                      <option value={100}>÷ 100 (2 decimals)</option>
                      <option value={1000}>÷ 1000 (3 decimals)</option>
                    </select>
                  </div>

                  <NumberField
                    label="Volt Decimal Samples"
                    description="Min decimal rows for auto-detect"
                    value={rules.voltageDecimalMinSamples}
                    min={1}
                    max={12}
                    onChange={(v) => patch('voltageDecimalMinSamples', Math.round(v ?? 1))}
                  />
                  <NumberField
                    label="Load Decimal Samples"
                    description="Min decimal rows for Load"
                    value={rules.loadDecimalMinSamples}
                    min={1}
                    max={12}
                    onChange={(v) => patch('loadDecimalMinSamples', Math.round(v ?? 3))}
                  />
                  <NumberField
                    label="Load Decimal Ratio"
                    description="Fraction (0.1 to 1.0)"
                    value={rules.loadDecimalMinRatio}
                    min={0.1}
                    max={1}
                    step={0.05}
                    onChange={(v) => patch('loadDecimalMinRatio', v ?? 0.7)}
                  />

                  <NumberField
                    label="Median Lower Factor"
                    value={rules.missingDecimalRangeMinFactor}
                    min={0.05}
                    max={1}
                    step={0.05}
                    onChange={(v) => patch('missingDecimalRangeMinFactor', v ?? 0.25)}
                  />
                  <NumberField
                    label="Median Upper Factor"
                    value={rules.missingDecimalRangeMaxFactor}
                    min={1}
                    max={20}
                    step={0.5}
                    onChange={(v) => patch('missingDecimalRangeMaxFactor', v ?? 4)}
                  />
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <NumberField
                    label="Min Valid Reading (Optional)"
                    description="Leave blank for no lower limit; flags readings below this."
                    value={rules.minValueClamp}
                    nullable
                    placeholder="No limit"
                    step={0.1}
                    onChange={(v) => patch('minValueClamp', v)}
                  />
                  <NumberField
                    label="Max Valid Reading (Optional)"
                    description="Leave blank for no upper limit; flags readings above this."
                    value={rules.maxValueClamp}
                    nullable
                    placeholder="No limit"
                    step={0.1}
                    onChange={(v) => patch('maxValueClamp', v)}
                  />
                </div>
              </div>
            )}

            {section === 'image' && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pb-3 border-b border-slate-100 dark:border-slate-800">
                  <div className="space-y-1">
                    <label className="block text-sm font-medium text-slate-900 dark:text-slate-100">Default Phase Mode</label>
                    <p className="text-xs text-slate-500 dark:text-slate-400">Mode used for newly created areas</p>
                    <select
                      value={rules.defaultPhaseMode}
                      onChange={(e) => {
                        const mode = e.target.value as AppRules['defaultPhaseMode'];
                        onChange({
                          ...rules,
                          defaultPhaseMode: mode,
                          defaultThreePhase: mode === 'three_fast',
                        });
                      }}
                      className="h-9 w-full px-2.5 text-xs font-medium text-slate-900 dark:text-slate-100 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    >
                      <option value="single">1-Col (Single / Normal)</option>
                      <option value="three_fast">3-Ph Fast (Read 1st col + 2 backup)</option>
                      <option value="three_all">3-Ph All (Read all 3 cols together)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-sm font-medium text-slate-900 dark:text-slate-100">Auto Area Label Prefix</label>
                    <p className="text-xs text-slate-500 dark:text-slate-400">Used when adding or splitting areas</p>
                    <input
                      type="text"
                      value={rules.autoLabelPrefix}
                      maxLength={14}
                      onChange={(e) => patch('autoLabelPrefix', e.target.value)}
                      placeholder="Area"
                      className="h-9 w-full px-2.5 text-sm text-slate-900 dark:text-slate-100 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  <NumberField
                    label="Quick Split Default (÷N)"
                    description="Extra equal-split button (2–10)"
                    value={rules.defaultSplitCount}
                    min={2}
                    max={10}
                    onChange={(v) => patch('defaultSplitCount', Math.round(v ?? 3))}
                  />
                </div>

                {/* Custom Saved Selection Presets (used in full-screen editor Name dropdown) */}
                <div className="space-y-2.5 pb-4 border-b border-slate-100 dark:border-slate-800">
                  <div>
                    <h3 className="text-sm font-medium text-slate-900 dark:text-slate-100">Saved Custom Selection Presets</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Save feeder names &amp; phase counts (1–3) once so you can pick them in 1 tap from the full-screen editor&apos;s Name dropdown. If empty, selections default to &ldquo;{rules.autoLabelPrefix || 'Selection'} 1, 2, 3…&rdquo;.
                    </p>
                  </div>
                  <div className="border border-slate-200 dark:border-slate-700/80 rounded-lg overflow-hidden">
                    {(rules.selectionPresets || []).length > 0 ? (
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700/80 text-slate-600 dark:text-slate-300 font-semibold">
                            <tr>
                              <th className="py-2 px-3 text-left">Selection Name</th>
                              <th className="py-2 px-3 text-left w-32">Phase Count</th>
                              <th className="py-2 px-3 w-12"></th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {(rules.selectionPresets || []).map((preset, idx) => (
                              <tr key={preset.id || idx}>
                                <td className="py-1.5 px-2.5">
                                  <input
                                    type="text"
                                    value={preset.name}
                                    maxLength={24}
                                    onChange={(e) => updateSelectionPreset(idx, { name: e.target.value })}
                                    className="w-full min-w-[120px] h-8 px-2 text-xs font-medium bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                                  />
                                </td>
                                <td className="py-1.5 px-2.5">
                                  <select
                                    value={preset.phaseCount}
                                    onChange={(e) =>
                                      updateSelectionPreset(idx, {
                                        phaseCount: Number(e.target.value) as 1 | 2 | 3,
                                      })
                                    }
                                    className="w-full h-8 px-2 text-xs font-medium bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                                  >
                                    <option value={1}>1 Phase</option>
                                    <option value={2}>2 Phase</option>
                                    <option value={3}>3 Phase</option>
                                  </select>
                                </td>
                                <td className="py-1.5 px-2 text-right">
                                  <button
                                    type="button"
                                    onClick={() => deleteSelectionPreset(idx)}
                                    className="p-1.5 text-slate-400 dark:text-slate-500 hover:text-red-700 dark:hover:text-rose-400"
                                    aria-label={`Delete preset ${preset.name}`}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="px-3 py-3 text-xs text-slate-500 dark:text-slate-400 bg-white dark:bg-[#111827]">
                        No custom presets saved yet. Add one below (e.g. &ldquo;33kV Volt&rdquo; · 3 Phase).
                      </div>
                    )}
                    <div className="p-2.5 bg-slate-50 dark:bg-slate-800/80 border-t border-slate-200 dark:border-slate-700/80 flex flex-wrap gap-2">
                      <input
                        type="text"
                        value={newPresetName}
                        onChange={(e) => setNewPresetName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addSelectionPreset();
                          }
                        }}
                        maxLength={24}
                        placeholder="Preset name (e.g. 33kV Volt)"
                        className="flex-1 min-w-[140px] h-9 px-2.5 text-xs bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                      <select
                        value={newPresetPhase}
                        onChange={(e) => setNewPresetPhase(Number(e.target.value) as 1 | 2 | 3)}
                        aria-label="New preset phase count"
                        className="h-9 px-2.5 text-xs font-medium bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                      >
                        <option value={1}>1 Phase</option>
                        <option value={2}>2 Phase</option>
                        <option value={3}>3 Phase</option>
                      </select>
                      <button
                        type="button"
                        onClick={addSelectionPreset}
                        className="inline-flex items-center gap-1 px-3 h-9 text-xs font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add Preset</span>
                      </button>
                    </div>
                  </div>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800 border-b border-slate-100 dark:border-slate-800">
                  <ToggleRow
                    label="Show all areas' Min / Max cards together"
                    description="Displays a summary card for every split area at once so you see each feeder's Max & Min with exact times without clicking tabs."
                    checked={rules.showAllFeedersMinMaxCards}
                    onChange={(v) => patch('showAllFeedersMinMaxCards', v)}
                  />
                  <ToggleRow
                    label="Enable B&W contrast by default"
                    description="Starts new sessions with high-contrast black-and-white filter ON."
                    checked={rules.defaultBwContrast}
                    onChange={(v) => patch('defaultBwContrast', v)}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <NumberField
                    label="3-Phase Slice Ratio"
                    description="0.333 = 1/3 left col, 0.5 = 1/2"
                    value={rules.threePhaseSliceRatio}
                    min={0.15}
                    max={1}
                    step={0.01}
                    onChange={(v) => patch('threePhaseSliceRatio', v ?? 0.333)}
                  />
                  <NumberField
                    label="Max Image Resolution (px)"
                    description="Lower = faster, Higher = sharper"
                    value={rules.maxImageDimension}
                    min={1000}
                    max={3200}
                    step={100}
                    onChange={(v) => patch('maxImageDimension', Math.round(v ?? 2200))}
                  />
                  <NumberField
                    label="Column Height (px)"
                    description="Target rectified strip height"
                    value={rules.targetColHeight}
                    min={600}
                    max={1800}
                    step={50}
                    onChange={(v) => patch('targetColHeight', Math.round(v ?? 1100))}
                  />
                  <NumberField
                    label="Min Data Col Width (px)"
                    value={rules.minDataColWidth}
                    min={100}
                    max={400}
                    step={10}
                    onChange={(v) => patch('minDataColWidth', Math.round(v ?? 190))}
                  />
                  <NumberField
                    label="Min Time Col Width (px)"
                    value={rules.minTimeColWidth}
                    min={80}
                    max={300}
                    step={10}
                    onChange={(v) => patch('minTimeColWidth', Math.round(v ?? 140))}
                  />
                  <NumberField
                    label="Max Col Width (px)"
                    value={rules.maxColWidth}
                    min={300}
                    max={900}
                    step={20}
                    onChange={(v) => patch('maxColWidth', Math.round(v ?? 540))}
                  />
                  <NumberField
                    label="3-Phase Match Count"
                    description="Min matching phases (1–3)"
                    value={rules.verifyConsensusMinCount}
                    min={1}
                    max={3}
                    onChange={(v) => patch('verifyConsensusMinCount', Math.round(v ?? 2))}
                  />
                  <NumberField
                    label="Max Verify Cells / Click"
                    value={rules.verifyMaxTargets}
                    min={5}
                    max={30}
                    onChange={(v) => patch('verifyMaxTargets', Math.round(v ?? 20))}
                  />
                </div>
              </div>
            )}

            {section === 'register' && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="block text-sm font-medium text-slate-900 dark:text-slate-100">Default Photo Mode</label>
                    <select
                      value={rules.defaultScanMode}
                      onChange={(e) => patch('defaultScanMode', e.target.value as AppRules['defaultScanMode'])}
                      className="h-9 w-full max-w-[240px] px-2.5 text-xs font-medium text-slate-900 dark:text-slate-100 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    >
                      <option value="logsheet">Hourly Log Sheet (0100–2400)</option>
                      <option value="register">Daily Min/Max Register</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-sm font-medium text-slate-900 dark:text-slate-100">Register Photo Column Order</label>
                    <select
                      value={rules.registerColumnOrder}
                      onChange={(e) => patch('registerColumnOrder', e.target.value as AppRules['registerColumnOrder'])}
                      className="h-9 w-full max-w-[280px] px-2.5 text-xs font-medium text-slate-900 dark:text-slate-100 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    >
                      <option value="max_first">Date | Max | Time | Min | Time</option>
                      <option value="min_first">Date | Min | Time | Max | Time</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-sm font-medium text-slate-900 dark:text-slate-100">Default Register Feeder Name</label>
                    <input
                      type="text"
                      value={rules.defaultRegFeederName}
                      maxLength={28}
                      onChange={(e) => patch('defaultRegFeederName', e.target.value)}
                      className="h-9 w-full max-w-[240px] px-2.5 text-sm text-slate-900 dark:text-slate-100 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-sm font-medium text-slate-900 dark:text-slate-100">Default Register Feeder Type</label>
                    <select
                      value={rules.defaultRegFeederType}
                      onChange={(e) => patch('defaultRegFeederType', e.target.value as AppRules['defaultRegFeederType'])}
                      className="h-9 w-full max-w-[240px] px-2.5 text-xs font-medium text-slate-900 dark:text-slate-100 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    >
                      <option value="voltage">Voltage</option>
                      <option value="load">Load</option>
                    </select>
                  </div>

                  <NumberField
                    label="History Storage Limit"
                    description="0 = Unlimited History (No limit)"
                    value={rules.maxRegisterEntries}
                    min={0}
                    max={100000}
                    step={10}
                    onChange={(v) => patch('maxRegisterEntries', Math.max(0, Math.round(v ?? 0)))}
                  />
                  <NumberField
                    label="Scan Timeout (seconds)"
                    description="Abort if Vision AI takes too long"
                    value={rules.scanTimeoutSec}
                    min={15}
                    max={120}
                    step={5}
                    onChange={(v) => patch('scanTimeoutSec', Math.round(v ?? 35))}
                  />
                </div>
              </div>
            )}

            {section === 'prompt' && (
              <div className="space-y-5">
                <div className="space-y-1.5 pb-4 border-b border-slate-100 dark:border-slate-800">
                  <label className="block text-sm font-medium text-slate-900 dark:text-slate-100">
                    AI Reasoning / Thinking Level
                  </label>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    API call count stays the same (100 photos ≈ 100 calls) at every level. Higher levels only take slightly more time and thinking tokens — useful for very messy handwriting.
                  </p>
                  <select
                    value={rules.aiThinkingLevel}
                    onChange={(e) => patch('aiThinkingLevel', e.target.value as AppRules['aiThinkingLevel'])}
                    className="h-9 w-full max-w-[300px] px-2.5 text-xs font-medium text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    <option value="minimal">Minimal (Fastest · Recommended default)</option>
                    <option value="low">Low (Balanced speed &amp; accuracy)</option>
                    <option value="medium">Medium (Messy handwriting)</option>
                    <option value="high">High (Slowest · Max thinking tokens)</option>
                  </select>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800 border-b border-slate-100 dark:border-slate-800">
                  <ToggleRow
                    label="Flag unclear digits with '?'"
                    description="Asks Vision AI to append '?' on messy or overwritten numbers so they highlight for review."
                    checked={rules.enableUnclearQuestionMark}
                    onChange={(v) => patch('enableUnclearQuestionMark', v)}
                  />
                  <ToggleRow
                    label="Stop immediately at last handwritten row"
                    description="Keeps scans fast by skipping trailing empty lines."
                    checked={rules.stopAtLastFilledRow}
                    onChange={(v) => patch('stopAtLastFilledRow', v)}
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-sm font-medium text-slate-900 dark:text-slate-100">Handwriting Confusion Pairs</label>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Digit look-alikes the Vision AI should inspect extra carefully</p>
                  <input
                    type="text"
                    value={rules.customConfusionPairs}
                    maxLength={160}
                    onChange={(e) => patch('customConfusionPairs', e.target.value)}
                    placeholder="2 vs 3, 5 vs 8, 2 vs 8, 7 vs 2, 0 vs 6"
                    className="h-9 w-full px-2.5 text-sm text-slate-900 dark:text-slate-100 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-sm font-medium text-slate-900 dark:text-slate-100">Extra Log Sheet OCR Rules</label>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Appended directly to the AI instructions for Log Sheet scans (max 600 chars)</p>
                  <textarea
                    rows={3}
                    value={rules.extraLogSheetInstructions}
                    maxLength={600}
                    onChange={(e) => patch('extraLogSheetInstructions', e.target.value)}
                    placeholder="e.g. Ignore red-ink remarks in margins. 33kV voltage is always between 30.00 and 36.00."
                    className="w-full p-2.5 text-xs text-slate-900 dark:text-slate-100 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-sm font-medium text-slate-900 dark:text-slate-100">Extra Daily Register OCR Rules</label>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Appended directly to the AI instructions for Daily Min/Max Register scans</p>
                  <textarea
                    rows={3}
                    value={rules.extraRegisterInstructions}
                    maxLength={600}
                    onChange={(e) => patch('extraRegisterInstructions', e.target.value)}
                    placeholder="e.g. Date column uses Hindi numerals sometimes. Always write dates in English digits."
                    className="w-full p-2.5 text-xs text-slate-900 dark:text-slate-100 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-sm font-medium text-slate-900 dark:text-slate-100">Extra 3-Phase Verification Rules</label>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Appended when checking doubtful hours across all 3 phases</p>
                  <textarea
                    rows={2}
                    value={rules.extraVerifyInstructions}
                    maxLength={400}
                    onChange={(e) => patch('extraVerifyInstructions', e.target.value)}
                    placeholder="e.g. Trust the middle phase column if left column is smudged."
                    className="w-full p-2.5 text-xs text-slate-900 dark:text-slate-100 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
