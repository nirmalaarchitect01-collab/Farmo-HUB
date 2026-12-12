import { AppSettings, InvestorRecord, MasterDataItem } from '../types/ims';

export const OPERATIONAL_PARAM_GROUP = 'Parameter Operasional';
export const CUSTOM_SUBMENU_GROUP = '__MASTER_SUBMENU__';

export type OperationalSettingKey =
  | 'tempMin'
  | 'tempMax'
  | 'rhMin'
  | 'rhMax'
  | 'harvestWageRatePerKg'
  | 'baglogExcellentMin'
  | 'baglogGoodMin'
  | 'baglogFairMin';

export interface OperationalParamDef {
  code: string;
  settingKey: OperationalSettingKey;
  label: string;
  unit: string;
  step: string;
  defaultValue: number;
  syncedModules: string;
}

export const OPERATIONAL_PARAM_DEFS: OperationalParamDef[] = [
  {
    code: 'OP_TEMP_MIN',
    settingKey: 'tempMin',
    label: 'Suhu Aman Minimum (°C)',
    unit: '°C',
    step: '0.1',
    defaultValue: 22,
    syncedModules: 'Monitoring Suhu & RH, Ringkasan Dashboard, Audit',
  },
  {
    code: 'OP_TEMP_MAX',
    settingKey: 'tempMax',
    label: 'Suhu Aman Maksimum (°C)',
    unit: '°C',
    step: '0.1',
    defaultValue: 29,
    syncedModules: 'Monitoring Suhu & RH, Ringkasan Dashboard, Audit',
  },
  {
    code: 'OP_RH_MIN',
    settingKey: 'rhMin',
    label: 'Kelembapan Aman Minimum (%)',
    unit: '%',
    step: '0.1',
    defaultValue: 75,
    syncedModules: 'Monitoring Suhu & RH, Ringkasan Dashboard, Audit',
  },
  {
    code: 'OP_RH_MAX',
    settingKey: 'rhMax',
    label: 'Kelembapan Aman Maksimum (%)',
    unit: '%',
    step: '0.1',
    defaultValue: 92,
    syncedModules: 'Monitoring Suhu & RH, Ringkasan Dashboard, Audit',
  },
  {
    code: 'OP_WAGE_KG',
    settingKey: 'harvestWageRatePerKg',
    label: 'Tarif Upah Panen Default (Rp / KG)',
    unit: 'Rp/KG',
    step: '100',
    defaultValue: 1500,
    syncedModules: 'Absensi & Upah, Keuangan OPEX, Statistik',
  },
  {
    code: 'OP_BAGLOG_EXC',
    settingKey: 'baglogExcellentMin',
    label: 'Ambang Baglog Sangat Baik (KG/Baglog)',
    unit: 'KG/Baglog',
    step: '0.01',
    defaultValue: 0.45,
    syncedModules: 'Produksi & Baglog, Ringkasan, Analisis',
  },
  {
    code: 'OP_BAGLOG_GOOD',
    settingKey: 'baglogGoodMin',
    label: 'Ambang Baglog Baik (KG/Baglog)',
    unit: 'KG/Baglog',
    step: '0.01',
    defaultValue: 0.3,
    syncedModules: 'Produksi & Baglog, Ringkasan, Analisis',
  },
  {
    code: 'OP_BAGLOG_FAIR',
    settingKey: 'baglogFairMin',
    label: 'Ambang Baglog Cukup (KG/Baglog)',
    unit: 'KG/Baglog',
    step: '0.01',
    defaultValue: 0.18,
    syncedModules: 'Produksi & Baglog, Ringkasan, Analisis',
  },
];

export function mergeMasterOperationalParamsIntoSettings(
  settings: AppSettings,
  masterData: MasterDataItem[]
): AppSettings {
  const opItems = masterData.filter(
    (m) => m.group === OPERATIONAL_PARAM_GROUP && m.active !== false
  );
  if (opItems.length === 0) return settings;
  const next: AppSettings = { ...settings };
  for (const def of OPERATIONAL_PARAM_DEFS) {
    const matched = opItems.find(
      (m) => m.code === def.code || m.extra?.settingKey === def.settingKey
    );
    if (matched && typeof matched.numericValue === 'number' && Number.isFinite(matched.numericValue)) {
      next[def.settingKey] = matched.numericValue;
    }
  }
  return next;
}

export function getSharePercentages(settings: {
  investorSharePct?: number | null;
  managementSharePct?: number | null;
  anjarSharePct?: number | null;
  mulkanSharePct?: number | null;
}): { investorSharePct: number; managementSharePct: number } {
  const investorSharePct = Number(settings.investorSharePct ?? settings.anjarSharePct ?? 0) || 0;
  const managementSharePct = Number(settings.managementSharePct ?? settings.mulkanSharePct ?? 0) || 0;
  return { investorSharePct, managementSharePct };
}

export interface CustomMasterSubmenuDef {
  id: string;
  code: string;
  label: string;
  itemGroup: string;
  linkedSections: string[];
  description: string;
  active: boolean;
}

export const SYSTEM_SYNC_SECTIONS = [
  'Ringkasan',
  'Keuangan',
  'Operasional',
  'Analisis',
  'Audit & Sistem',
] as const;

export function parseCustomSubmenus(masterData: MasterDataItem[]): CustomMasterSubmenuDef[] {
  return masterData
    .filter((m) => m.group === CUSTOM_SUBMENU_GROUP)
    .map((m) => {
      const extra = (m.extra || {}) as Record<string, unknown>;
      const itemGroup =
        typeof extra.itemGroup === 'string' && extra.itemGroup.trim()
          ? extra.itemGroup.trim()
          : m.label.trim();
      const linkedSections = Array.isArray(extra.linkedSections)
        ? extra.linkedSections.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        : ['Ringkasan', 'Keuangan', 'Operasional', 'Analisis', 'Audit & Sistem'];
      const description =
        typeof extra.description === 'string' ? extra.description : m.value || 'Sub-menu kustom terintegrasi.';
      return {
        id: m.id,
        code: m.code,
        label: m.label,
        itemGroup,
        linkedSections,
        description,
        active: m.active !== false,
      };
    });
}

export function getActiveMasterLabels(
  masterData: MasterDataItem[],
  group: string,
  fallbacks: string[]
): string[] {
  const allInGroup = masterData.filter((m) => m.group === group);
  if (allInGroup.length === 0) return fallbacks;
  const activeLabels = Array.from(
    new Set(allInGroup.filter((m) => m.active !== false).map((m) => m.label.trim()).filter(Boolean))
  );
  return activeLabels.length > 0 ? activeLabels : fallbacks;
}

export function mergeWithCurrentOption(options: string[], currentValue?: string): string[] {
  const clean = (currentValue || '').trim();
  if (!clean || options.includes(clean)) return options;
  return [clean, ...options];
}

export function getActiveMasterItems(items: MasterDataItem[], ensureLabelOrCode?: string): MasterDataItem[] {
  const active = items.filter((item) => item.active !== false);
  const clean = (ensureLabelOrCode || '').trim();
  if (!clean) return active;
  const alreadyIncluded = active.some((i) => i.code === clean || i.label === clean);
  if (alreadyIncluded) return active;
  const matched = items.find((i) => i.code === clean || i.label === clean);
  return matched ? [matched, ...active] : active;
}

export function getActiveCyclesList(cycles: MasterDataItem[], ensureCode?: string): MasterDataItem[] {
  const list = getActiveMasterItems(cycles, ensureCode);
  if (list.length > 0) return list;
  return [
    {
      id: 'default_siklus_1',
      group: 'Siklus Produksi',
      code: 'SIKLUS_1',
      label: 'Siklus 1',
      value: '3',
      numericValue: 3,
      active: true,
      createdBy: 'system',
    },
  ];
}

export function getProductOwnerOptions(
  masterData: MasterDataItem[],
  investors: InvestorRecord[],
  ensureValue?: string
): string[] {
  const fromMaster = masterData
    .filter((m) => m.group === 'Pemilik Produk' && m.active !== false)
    .map((m) => m.label.trim())
    .filter(Boolean);
  const fromInvestors = investors
    .filter((inv) => inv.active !== false)
    .map((inv) => inv.name.trim())
    .filter(Boolean);
  const merged = Array.from(new Set(['Tiramo Farm', ...fromMaster, ...fromInvestors]));
  return mergeWithCurrentOption(merged, ensureValue);
}

export function getInvoiceStatusOptions(
  masterData: MasterDataItem[]
): ('Lunas' | 'Piutang' | 'Sebagian')[] {
  const valid: ('Lunas' | 'Piutang' | 'Sebagian')[] = ['Lunas', 'Piutang', 'Sebagian'];
  const configured = masterData
    .filter((m) => m.group === 'Status Pembayaran' && m.active !== false)
    .map((m) => m.label.trim())
    .filter((lbl): lbl is 'Lunas' | 'Piutang' | 'Sebagian' =>
      valid.includes(lbl as 'Lunas' | 'Piutang' | 'Sebagian')
    );
  const unique = Array.from(new Set(configured));
  return unique.length > 0 ? unique : valid;
}

export function getCycleDateBounds(cycle?: MasterDataItem | null): {
  startDate: string;
  cutoffDate: string;
} {
  const extra = (cycle?.extra || {}) as Record<string, unknown>;
  const rawStart = typeof extra.startDate === 'string' ? extra.startDate.trim() : '';
  const rawCutoff = typeof extra.cutoffDate === 'string' ? extra.cutoffDate.trim() : '';
  return {
    startDate: rawStart,
    cutoffDate: rawCutoff,
  };
}

export function getCycleCutoffDefaults(cycle?: MasterDataItem | null): {
  includeOpex: boolean;
  includeCapex: boolean;
  includeZakat: boolean;
} {
  const extra = (cycle?.extra || {}) as Record<string, unknown>;
  return {
    includeOpex: extra.includeOpex === undefined ? true : extra.includeOpex !== false,
    includeCapex: extra.includeCapex === undefined ? true : extra.includeCapex !== false,
    includeZakat: extra.includeZakat === undefined ? true : extra.includeZakat !== false,
  };
}

export function isDateWithinRange(
  dateStr?: string | null,
  startDate?: string | null,
  cutoffDate?: string | null
): boolean {
  const cleanDate = (dateStr || '').trim().slice(0, 10);
  const start = (startDate || '').trim().slice(0, 10);
  const end = (cutoffDate || '').trim().slice(0, 10);
  if (!start && !end) return true;
  if (!cleanDate) return false;
  if (start && cleanDate < start) return false;
  if (end && cleanDate > end) return false;
  return true;
}

export function computeCycleDaysCount(startDate?: string | null, cutoffDate?: string | null): number {
  const start = (startDate || '').trim().slice(0, 10);
  const end = (cutoffDate || '').trim().slice(0, 10);
  if (!start || !end) return 0;
  const sMs = Date.parse(`${start}T00:00:00Z`);
  const eMs = Date.parse(`${end}T00:00:00Z`);
  if (!Number.isFinite(sMs) || !Number.isFinite(eMs) || eMs < sMs) return 0;
  return Math.round((eMs - sMs) / 86400000) + 1;
}

export function resolveCycleForDate(
  dateStr: string | undefined | null,
  cycles: MasterDataItem[],
  fallbackCode?: string
): string {
  const activeCycles = getActiveCyclesList(cycles, fallbackCode);
  const cleanDate = (dateStr || '').trim().slice(0, 10);
  if (cleanDate) {
    const exactMatch = activeCycles.find((cycle) => {
      const { startDate, cutoffDate } = getCycleDateBounds(cycle);
      if (!startDate && !cutoffDate) return false;
      return isDateWithinRange(cleanDate, startDate, cutoffDate);
    });
    if (exactMatch) return exactMatch.code;
  }
  if (fallbackCode && activeCycles.some((c) => c.code === fallbackCode)) {
    return fallbackCode;
  }
  return activeCycles[0]?.code || 'SIKLUS_1';
}

