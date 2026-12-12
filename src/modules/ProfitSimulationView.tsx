import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, Save, Trash2 } from 'lucide-react';
import { motion } from 'motion/react';
import { addDoc, deleteDoc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { useApp } from '../context/AppContext';
import { tenantCollection, tenantDoc } from '../lib/tenantDb';
import {
  computeAnnualSimulation,
  formatIDR,
  formatNumber,
  toIDR,
} from '../lib/accountingEngine';
import { exportRowsToExcel, exportTableToPdf } from '../lib/excelPdf';
import { IOS_SPRING_SNAPPY } from '../lib/motion';
import {
  getCycleCutoffDefaults,
  getCycleDateBounds,
  isDateWithinRange,
} from '../lib/masterOptions';
import { hasUserPermission } from '../lib/rbac';
import { writeAuditLog } from '../services/firestoreService';
import { MasterSyncStrip } from '../components/ui/MasterSyncStrip';
import { SearchableSelect, StatCard, TableSortBar, useToast } from '../components/ui/UiPrimitives';
import { SortDirection, SortOption, sortRowsByOption } from '../lib/sorting';

export function ProfitSimulationView() {
  const {
    userAccount,
    sales,
    opex,
    capex,
    investors,
    profitSharingSnapshots,
    profitSimulations,
    cycles,
    settings,
    refreshAllData,
    isOverviewReadOnly,
  } = useApp();
  const { pushToast } = useToast();

  const canCreate = hasUserPermission(userAccount, 'simulation', 'create') && !isOverviewReadOnly;
  const canEdit = hasUserPermission(userAccount, 'simulation', 'edit') && !isOverviewReadOnly;
  const canDelete = hasUserPermission(userAccount, 'simulation', 'delete') && !isOverviewReadOnly;
  const canExport = hasUserPermission(userAccount, 'simulation', 'export');

  const [baseCycleId, setBaseCycleId] = useState('');
  const [scenarioName, setScenarioName] = useState('Skenario Proyeksi 1 Tahun');
  const [editingSimId, setEditingSimId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [simSortKey, setSimSortKey] = useState('');
  const [simSortDir, setSimSortDir] = useState<SortDirection>('asc');

  const [factors, setFactors] = useState<{ revenueFactor: number; costFactor: number }[]>([
    { revenueFactor: 1, costFactor: 1 },
    { revenueFactor: 1.05, costFactor: 1 },
    { revenueFactor: 1.1, costFactor: 1.02 },
    { revenueFactor: 1.15, costFactor: 1.05 },
  ]);

  const hasRawAccess =
    hasUserPermission(userAccount, 'sales', 'view') &&
    hasUserPermission(userAccount, 'opex', 'view');

  const { baseRevenue, baseCost } = useMemo(() => {
    if (hasRawAccess) {
      const selectedCycle = cycles.find((c) => c.code === baseCycleId);
      const bounds = getCycleDateBounds(selectedCycle);
      const defaults = getCycleCutoffDefaults(selectedCycle);
      const months = Math.max(1, Number(selectedCycle?.numericValue) || 3);
      const fSales = sales.filter(
        (s) =>
          (!baseCycleId || s.cycleId === baseCycleId) &&
          isDateWithinRange(s.date, bounds.startDate, bounds.cutoffDate)
      );
      const fOpex = opex.filter(
        (o) =>
          (!baseCycleId || o.cycleId === baseCycleId) &&
          isDateWithinRange(o.date, bounds.startDate, bounds.cutoffDate)
      );
      const fCapex = capex.filter(
        (c) =>
          (!baseCycleId || c.cycleId === baseCycleId) &&
          isDateWithinRange(c.date, bounds.startDate, bounds.cutoffDate)
      );
      const rev = fSales
        .filter((s) => !s.isFree && !s.isConsignment && s.productOwner === 'Tiramo Farm')
        .reduce((s, r) => s + toIDR(r.total), 0);
      const opexSum = defaults.includeOpex ? fOpex.reduce((s, o) => s + toIDR(o.total), 0) : 0;
      const capexDep = defaults.includeCapex
        ? fCapex.reduce((s, c) => s + toIDR(c.monthlyDepreciation) * months, 0)
        : 0;
      return { baseRevenue: rev, baseCost: opexSum + capexDep };
    }
    const snap = profitSharingSnapshots[0];
    return {
      baseRevenue: snap?.revenueTiramo || 0,
      baseCost: snap?.totalCost || 0,
    };
  }, [hasRawAccess, baseCycleId, cycles, sales, opex, capex, profitSharingSnapshots]);

  const totalCapital = useMemo(
    () => investors.filter((i) => i.active).reduce((s, i) => s + toIDR(i.actualCapital), 0),
    [investors]
  );

  const sim = useMemo(
    () =>
      computeAnnualSimulation({
        baseRevenue,
        baseCost,
        totalCapital,
        factors,
        settings,
      }),
    [baseRevenue, baseCost, totalCapital, factors, settings]
  );

  const simCyclesWithIdx = useMemo(
    () => sim.cycles.map((c, originalIdx) => ({ ...c, originalIdx })),
    [sim.cycles]
  );

  type SimCycleRow = (typeof simCyclesWithIdx)[number];

  const simSortOptions = useMemo<SortOption<SimCycleRow>[]>(
    () => [
      { key: 'cycleIndex', label: 'Urutan Siklus', getValue: (c) => c.cycleIndex },
      { key: 'label', label: 'Nama Siklus', getValue: (c) => c.label },
      { key: 'revenueFactor', label: 'Faktor Omzet', getValue: (c) => c.revenueFactor, defaultDirection: 'desc' },
      { key: 'costFactor', label: 'Faktor Biaya', getValue: (c) => c.costFactor, defaultDirection: 'desc' },
      { key: 'revenue', label: 'Omzet', getValue: (c) => c.revenue, defaultDirection: 'desc' },
      { key: 'totalCost', label: 'Total Biaya', getValue: (c) => c.totalCost, defaultDirection: 'desc' },
      { key: 'netProfit', label: 'Laba Bersih', getValue: (c) => c.netProfit, defaultDirection: 'desc' },
      { key: 'zakat', label: 'Zakat', getValue: (c) => c.zakat, defaultDirection: 'desc' },
      { key: 'profitAfterZakat', label: 'Laba Setelah Zakat', getValue: (c) => c.profitAfterZakat, defaultDirection: 'desc' },
      { key: 'investorPool', label: 'Pool Investor', getValue: (c) => c.investorPool, defaultDirection: 'desc' },
    ],
    []
  );

  const sortedSimCycles = useMemo(
    () =>
      sortRowsByOption(
        simCyclesWithIdx,
        simSortOptions.find((o) => o.key === simSortKey),
        simSortDir
      ),
    [simCyclesWithIdx, simSortOptions, simSortKey, simSortDir]
  );

  const updateFactor = (idx: number, field: 'revenueFactor' | 'costFactor', val: number) => {
    setFactors((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, [field]: Math.max(0, val) } : item))
    );
  };

  const handleSaveScenario = async (asNew = false) => {
    if (!userAccount || (!canCreate && !canEdit)) return;
    if (!scenarioName.trim()) {
      pushToast('warning', 'Nama skenario wajib diisi.');
      return;
    }
    setSaving(true);
    try {
      if (editingSimId && !asNew && canEdit) {
        await updateDoc(tenantDoc(userAccount, 'profitSimulations', editingSimId), {
          name: scenarioName.trim(),
          baseCycleId: baseCycleId || 'ALL',
          cycles: sim.cycles,
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog({
          user: userAccount,
          actionType: 'Edit Simulasi',
          module: 'simulation',
          targetId: editingSimId,
          afterSummary: `${scenarioName} · Laba Tahunan ${formatIDR(sim.annualAfterZakat)}`,
          description: `Memperbarui skenario simulasi profit: ${scenarioName}.`,
        });
        pushToast('success', 'Skenario simulasi diperbarui.');
      } else if (canCreate) {
        const ref = await addDoc(tenantCollection(userAccount, 'profitSimulations'), {
          name: scenarioName.trim(),
          baseCycleId: baseCycleId || 'ALL',
          cycles: sim.cycles,
          createdBy: userAccount.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setEditingSimId(ref.id);
        await writeAuditLog({
          user: userAccount,
          actionType: 'Simpan Simulasi',
          module: 'simulation',
          targetId: ref.id,
          afterSummary: `${scenarioName} · Laba Tahunan ${formatIDR(sim.annualAfterZakat)}`,
          description: `Menyimpan skenario simulasi profit 4 siklus: ${scenarioName}.`,
        });
        pushToast('success', 'Skenario simulasi disimpan.');
      }
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menyimpan skenario simulasi', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteScenario = async (id: string) => {
    if (!userAccount || !canDelete) return;
    try {
      await deleteDoc(tenantDoc(userAccount, 'profitSimulations', id));
      if (editingSimId === id) setEditingSimId(null);
      pushToast('success', 'Skenario simulasi dihapus.');
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menghapus skenario simulasi', err instanceof Error ? err.message : undefined);
    }
  };

  return (
    <div className="space-y-6">
      <MasterSyncStrip section="Analisis" compact />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Proyeksi Omzet 1 Tahun (4 Siklus)"
          value={formatIDR(sim.annualRevenue)}
          subtext={`Total Biaya: ${formatIDR(sim.annualCost)}`}
        />
        <StatCard
          label="Laba Bersih Setelah Zakat"
          value={formatIDR(sim.annualAfterZakat)}
          subtext={`Zakat ${settings.zakatRate}%: ${formatIDR(sim.annualZakat)}`}
          tone={sim.annualAfterZakat >= 0 ? 'positive' : 'warning'}
        />
        <StatCard
          label="Modal + Laba Proyeksi"
          value={formatIDR(sim.capitalPlusProfit)}
          subtext={`Estimasi Laba / Bulan: ${formatIDR(sim.monthlyEstimatedProfit)}`}
          tone="gold"
        />
        <StatCard
          label="Proyeksi ROI Tahunan"
          value={`${formatNumber(sim.roiPct, 2)}%`}
          subtext={`Modal Aktual Pemodal: ${formatIDR(totalCapital)}`}
          tone="positive"
        />
      </div>

      {/* Interactive Simulator Controls */}
      <div className="ios-glass-card rounded-2xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold">Simulator 4 Siklus (1 Tahun)</h2>
            <p className="text-xs text-[#4A6357] dark:text-[#98B4A6]">
              Siklus 1 tersinkron otomatis dari realisasi Profit Sharing; atur faktor pengali Siklus 2–4.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <TableSortBar
              sortOptions={simSortOptions}
              sortKey={simSortKey}
              sortDirection={simSortDir}
              onChangeSort={(k, d) => {
                setSimSortKey(k);
                setSimSortDir(d);
              }}
            />
            {hasRawAccess && (
              <div className="min-w-[200px]">
                <SearchableSelect
                  ariaLabel="Siklus dasar simulasi"
                  value={baseCycleId}
                  onChange={(val) => setBaseCycleId(val)}
                  searchPlaceholder="Cari siklus dasar..."
                  options={[
                    { value: '', label: 'Dasar: Semua Siklus Aktual' },
                    ...cycles.map((c) => ({ value: c.code, label: `Dasar: ${c.label}` })),
                  ]}
                  className="w-full px-3 py-2 text-xs rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
                />
              </div>
            )}
            {canExport && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    exportRowsToExcel({
                      fileName: 'Simulasi_Profit_4_Siklus.xlsx',
                      sheetName: 'Simulasi',
                      columns: [
                        { key: 'label', header: 'Siklus', width: 22 },
                        { key: 'revenueFactor', header: 'Faktor Omzet', width: 14, isNumber: true },
                        { key: 'costFactor', header: 'Faktor Biaya', width: 14, isNumber: true },
                        { key: 'revenue', header: 'Omzet', width: 18, isCurrency: true },
                        { key: 'totalCost', header: 'Biaya', width: 18, isCurrency: true },
                        { key: 'netProfit', header: 'Laba Bersih', width: 18, isCurrency: true },
                        { key: 'zakat', header: 'Zakat', width: 16, isCurrency: true },
                        { key: 'profitAfterZakat', header: 'Laba Setelah Zakat', width: 18, isCurrency: true },
                        { key: 'investorPool', header: 'Bagian Investor', width: 18, isCurrency: true },
                      ],
                      rows: sim.cycles as unknown as Record<string, unknown>[],
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium"
                >
                  <Download className="w-3.5 h-3.5" />
                  Excel
                </button>
                {userAccount && (
                  <button
                    type="button"
                    onClick={() =>
                      exportTableToPdf({
                        title: 'Simulasi Proyeksi Profit 1 Tahun (4 Siklus)',
                        periodLabel: scenarioName,
                        settings,
                        user: userAccount,
                        headers: [
                          'Siklus',
                          'Faktor Omzet',
                          'Faktor Biaya',
                          'Omzet',
                          'Biaya',
                          'Laba Bersih',
                          'Laba Stlh Zakat',
                        ],
                        rows: sim.cycles.map((c) => [
                          c.label,
                          `${c.revenueFactor}x`,
                          `${c.costFactor}x`,
                          formatIDR(c.revenue),
                          formatIDR(c.totalCost),
                          formatIDR(c.netProfit),
                          formatIDR(c.profitAfterZakat),
                        ]),
                        totalsLine: `Total Laba Stlh Zakat: ${formatIDR(sim.annualAfterZakat)} · Proyeksi ROI: ${formatNumber(sim.roiPct, 2)}%`,
                        fileName: 'Simulasi_Profit_4_Siklus.pdf',
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium"
                  >
                    <Download className="w-3.5 h-3.5" />
                    PDF
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#EDF2EE] dark:bg-[#122A21] text-[#4A6357] dark:text-[#98B4A6]">
              <tr>
                <th className="px-3 py-2.5 text-left">Siklus</th>
                <th className="px-3 py-2.5 text-right">Faktor Omzet</th>
                <th className="px-3 py-2.5 text-right">Faktor Biaya</th>
                <th className="px-3 py-2.5 text-right">Omzet</th>
                <th className="px-3 py-2.5 text-right">Total Biaya</th>
                <th className="px-3 py-2.5 text-right">Laba Bersih</th>
                <th className="px-3 py-2.5 text-right">Zakat</th>
                <th className="px-3 py-2.5 text-right">Laba Setelah Zakat</th>
                <th className="px-3 py-2.5 text-right">Pool Investor</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31]">
              {sortedSimCycles.map((c) => {
                const idx = c.originalIdx;
                return (
                <tr key={c.cycleIndex}>
                  <td className="px-3 py-2.5 font-semibold">{c.label}</td>
                  <td className="px-3 py-2.5 text-right">
                    {idx === 0 ? (
                      <span className="tabular-nums text-[#4A6357] dark:text-[#98B4A6]">1.00x (Aktual)</span>
                    ) : (
                      <input
                        type="number"
                        step="0.05"
                        min={0}
                        max={5}
                        value={factors[idx].revenueFactor}
                        onChange={(e) => updateFactor(idx, 'revenueFactor', Number(e.target.value))}
                        className="w-20 px-2 py-1 rounded-lg bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] text-right tabular-nums"
                      />
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    {idx === 0 ? (
                      <span className="tabular-nums text-[#4A6357] dark:text-[#98B4A6]">1.00x (Aktual)</span>
                    ) : (
                      <input
                        type="number"
                        step="0.05"
                        min={0}
                        max={5}
                        value={factors[idx].costFactor}
                        onChange={(e) => updateFactor(idx, 'costFactor', Number(e.target.value))}
                        className="w-20 px-2 py-1 rounded-lg bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] text-right tabular-nums"
                      />
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatIDR(c.revenue)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatIDR(c.totalCost)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums font-medium">{formatIDR(c.netProfit)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatIDR(c.zakat)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums font-bold text-[#0C3B2E] dark:text-[#84B38B]">
                    {formatIDR(c.profitAfterZakat)}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatIDR(c.investorPool)}</td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Save Scenario Bar */}
        {(canCreate || canEdit) && (
          <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-[#DCE5DE] dark:border-[#1E3D31]">
            <input
              type="text"
              value={scenarioName}
              onChange={(e) => setScenarioName(e.target.value)}
              placeholder="Nama skenario proyeksi..."
              className="flex-1 min-w-[220px] max-w-sm px-3 py-2 text-xs rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
            />
            {editingSimId && canEdit && (
              <button
                type="button"
                onClick={() => handleSaveScenario(false)}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Menyimpan...' : 'Perbarui Skenario'}
              </button>
            )}
            {canCreate && (
              <button
                type="button"
                onClick={() => handleSaveScenario(true)}
                disabled={saving}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-50 ${
                  editingSimId && canEdit
                    ? 'border border-[#DCE5DE] dark:border-[#1E3D31]'
                    : 'bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F]'
                }`}
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Menyimpan...' : editingSimId ? 'Simpan Sebagai Baru' : 'Simpan Skenario ke Cloud'}
              </button>
            )}
            {editingSimId && (
              <button
                type="button"
                onClick={() => {
                  setEditingSimId(null);
                  setScenarioName('Skenario Proyeksi 1 Tahun');
                }}
                className="px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs"
              >
                Reset
              </button>
            )}
          </div>
        )}
      </div>

      {/* Chart */}
      <div className="ios-glass-card rounded-2xl p-5">
        <h3 className="text-sm font-bold mb-4">Grafik Proyeksi Omzet, Biaya, &amp; Laba per Siklus</h3>
        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={sim.cycles}>
              <CartesianGrid strokeDasharray="3 3" stroke="#DCE5DE" opacity={0.4} />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} />
              <Tooltip formatter={(val) => formatIDR(Number(val) || 0)} />
              <Legend />
              <Bar dataKey="revenue" name="Omzet" fill="#6D9773" radius={[6, 6, 0, 0]} />
              <Bar dataKey="totalCost" name="Total Biaya" fill="#BB8A52" radius={[6, 6, 0, 0]} />
              <Bar dataKey="profitAfterZakat" name="Laba Stlh Zakat" fill="#0C3B2E" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Saved Scenarios */}
      {profitSimulations.length > 0 && (
        <div className="ios-glass-card rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-bold">Skenario Simulasi Tersimpan</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {profitSimulations.map((ps) => {
              const totalLaba = ps.cycles.reduce((s, c) => s + toIDR(c.profitAfterZakat), 0);
              return (
                <div
                  key={ps.id}
                  className="p-4 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold truncate">{ps.name}</p>
                    <p className="text-xs text-[#4A6357] dark:text-[#98B4A6] mt-0.5 tabular-nums">
                      Proyeksi 4 Siklus: {formatIDR(totalLaba)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.96 }}
                      transition={IOS_SPRING_SNAPPY}
                      onClick={() => {
                        setEditingSimId(ps.id);
                        setScenarioName(ps.name);
                        setFactors(
                          ps.cycles.slice(0, 4).map((c) => ({
                            revenueFactor: c.revenueFactor,
                            costFactor: c.costFactor,
                          }))
                        );
                        pushToast('info', `Skenario "${ps.name}" dimuat ke simulator.`);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[#EDF2EE] dark:bg-[#122A21] text-xs font-semibold"
                    >
                      Muat
                    </motion.button>
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => handleDeleteScenario(ps.id)}
                        className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                        aria-label="Hapus skenario"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
