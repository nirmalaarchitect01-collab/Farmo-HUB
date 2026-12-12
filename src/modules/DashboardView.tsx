import { useMemo, useState } from 'react';
import { ListChecks, ArrowRight } from 'lucide-react';
import { motion } from 'motion/react';
import { serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useApp } from '../context/AppContext';
import { IOS_SPRING_SNAPPY } from '../lib/motion';
import { tenantDoc } from '../lib/tenantDb';
import {
  computeDashboardMetrics,
  computeMushroomInventoryMetrics,
  computeProfitSharing,
  formatIDR,
  formatNumber,
  toIDR,
} from '../lib/accountingEngine';
import { ALL_MODULES, hasUserPermission } from '../lib/rbac';
import { getCycleCutoffDefaults, getCycleDateBounds } from '../lib/masterOptions';
import { InvoiceRecord, ModuleKey, RoleChecklistItem, RoleName, SaleRecord, TransactionRecord } from '../types/ims';
import { Modal, SearchableSelect, StatCard, TableSortBar, useToast } from '../components/ui/UiPrimitives';
import { MasterSyncStrip } from '../components/ui/MasterSyncStrip';
import { SortDirection, SortOption, sortRowsByOption } from '../lib/sorting';

type HeroKpiKey = 'omzet' | 'paid' | 'harvest' | 'sold' | 'stock' | 'opex' | 'capex' | 'profit';

export function DashboardView({ onNavigateModule }: { onNavigateModule?: (mod: ModuleKey) => void } = {}) {
  const {
    userAccount,
    isOverviewReadOnly,
    globalFilter,
    setGlobalFilter,
    cycles,
    transactions,
    sales,
    invoices,
    production,
    opex,
    capex,
    attendance,
    payroll,
    climate,
    journalLines,
    accounts,
    investors,
    profitSharingSnapshots,
    roleChecklists,
    settings,
    refreshAllData,
  } = useApp();
  const { pushToast } = useToast();

  const canSeeOpsFinance = hasUserPermission(userAccount, 'transactions', 'view');
  const isSuperAdmin = userAccount?.role === 'Super Admin';
  const [checklistRoleFilter, setChecklistRoleFilter] = useState<Exclude<RoleName, 'Super Admin'>>('Admin');
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [distSortKey, setDistSortKey] = useState('');
  const [distSortDir, setDistSortDir] = useState<SortDirection>('desc');
  const [heroKpi, setHeroKpi] = useState<HeroKpiKey | null>(null);

  const activeChecklistRole = isSuperAdmin
    ? checklistRoleFilter
    : ((userAccount?.role || 'Admin') as Exclude<RoleName, 'Super Admin'>);

  const visibleChecklists = useMemo(
    () =>
      roleChecklists
        .filter((c) => c.role === activeChecklistRole)
        .sort((a, b) => (a.sortOrder || 99) - (b.sortOrder || 99)),
    [roleChecklists, activeChecklistRole]
  );

  const handleToggleChecklist = async (item: RoleChecklistItem) => {
    if (!userAccount || isOverviewReadOnly) return;
    setTogglingId(item.id);
    const nextChecked = !item.checked;
    try {
      await updateDoc(tenantDoc(userAccount, 'roleChecklists', item.id), {
        checked: nextChecked,
        checkedBy: nextChecked ? userAccount.displayName || userAccount.email : '',
        checkedAt: nextChecked ? new Date().toISOString() : '',
        updatedAt: serverTimestamp(),
      });
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal memperbarui ceklis', err instanceof Error ? err.message : undefined);
    } finally {
      setTogglingId(null);
    }
  };

  const renderRoleChecklistCard = () => {
    const completed = visibleChecklists.filter((c) => c.checked).length;
    const total = visibleChecklists.length;
    const pct = total > 0 ? Math.round((completed / total) * 100) : 0;
    return (
      <div className="ios-glass-card border border-[#DCE5DE] dark:border-[#1E3D31] rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ListChecks className="w-4 h-4 text-[#0C3B2E] dark:text-[#6D9773]" />
            <div>
              <h3 className="text-sm font-semibold">
                Ceklis Item Role: {activeChecklistRole}
              </h3>
              <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
                {completed}/{total} tugas selesai ({pct}%)
              </p>
            </div>
          </div>
          {isSuperAdmin && (
            <SearchableSelect
              ariaLabel="Filter ceklis berdasarkan role"
              value={checklistRoleFilter}
              searchPlaceholder="Cari role..."
              options={[
                { value: 'Admin', label: 'Role: Admin' },
                { value: 'Finance', label: 'Role: Finance' },
                { value: 'Pengelola', label: 'Role: Pengelola' },
                { value: 'Investor', label: 'Role: Investor' },
              ]}
              onChange={(val) => setChecklistRoleFilter(val as Exclude<RoleName, 'Super Admin'>)}
              className="px-3 py-1.5 text-xs rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] min-w-[155px]"
            />
          )}
        </div>
        <div className="w-full h-1.5 rounded-full bg-[#EDF2EE] dark:bg-[#122A21] overflow-hidden">
          <div
            className="h-full bg-[#0C3B2E] dark:bg-[#6D9773] transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {visibleChecklists.map((item) => (
            <label
              key={item.id}
              className="flex items-start gap-2.5 p-3 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] cursor-pointer hover:opacity-95"
            >
              <input
                type="checkbox"
                disabled={togglingId === item.id || isOverviewReadOnly}
                checked={Boolean(item.checked)}
                onChange={() => handleToggleChecklist(item)}
                className="mt-0.5 w-4 h-4 accent-[#0C3B2E] cursor-pointer shrink-0 disabled:opacity-50"
              />
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className={`text-xs font-semibold ${item.checked ? 'line-through text-[#4A6357] dark:text-[#98B4A6]' : ''}`}>
                  {item.title}
                </p>
                <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
                  {item.category || 'Operasional'}
                  {item.moduleKey ? ` · ${ALL_MODULES.find((m) => m.key === item.moduleKey)?.label || item.moduleKey}` : ''}
                  {item.checked && item.checkedBy ? ` · Oleh ${item.checkedBy}` : ''}
                </p>
              </div>
            </label>
          ))}
          {visibleChecklists.length === 0 && (
            <p className="text-xs text-[#4A6357] dark:text-[#98B4A6] md:col-span-2">
              Belum ada item ceklis yang ditugaskan untuk role {activeChecklistRole}.
            </p>
          )}
        </div>
      </div>
    );
  };

  const matchFilter = (dateStr: string, cycleId?: string) => {
    if (globalFilter.year && !dateStr.startsWith(globalFilter.year)) return false;
    if (globalFilter.month && dateStr.slice(5, 7) !== globalFilter.month) return false;
    if (globalFilter.cycleId && cycleId !== globalFilter.cycleId) return false;
    if (globalFilter.startDate && dateStr < globalFilter.startDate) return false;
    if (globalFilter.endDate && dateStr > globalFilter.endDate) return false;
    return true;
  };

  const fTrx = useMemo(() => transactions.filter((t) => matchFilter(t.date, t.cycleId)), [transactions, globalFilter]);
  const fSales = useMemo(() => sales.filter((s) => matchFilter(s.date, s.cycleId)), [sales, globalFilter]);
  const fProd = useMemo(() => production.filter((p) => matchFilter(p.date, p.cycleId)), [production, globalFilter]);
  const fOpex = useMemo(() => opex.filter((o) => matchFilter(o.date, o.cycleId)), [opex, globalFilter]);
  const fCapex = useMemo(() => capex.filter((c) => matchFilter(c.date, c.cycleId)), [capex, globalFilter]);
  const fAtt = useMemo(() => attendance.filter((a) => matchFilter(a.date, a.cycleId)), [attendance, globalFilter]);
  const fPay = useMemo(() => payroll.filter((p) => matchFilter(p.date)), [payroll, globalFilter]);
  const fClim = useMemo(() => climate.filter((c) => matchFilter(c.date, c.cycleId)), [climate, globalFilter]);
  const fLines = useMemo(() => journalLines.filter((l) => matchFilter(l.date, l.cycleId)), [journalLines, globalFilter]);

  const fInvoices = useMemo(() => {
    const trxMap = new Map<string, TransactionRecord>();
    transactions.forEach((t) => trxMap.set(t.id, t));
    return invoices.filter((inv) => {
      if (globalFilter.year && !inv.invoiceDate.startsWith(globalFilter.year)) return false;
      if (globalFilter.month && inv.invoiceDate.slice(5, 7) !== globalFilter.month) return false;
      if (globalFilter.startDate && inv.invoiceDate < globalFilter.startDate) return false;
      if (globalFilter.endDate && inv.invoiceDate > globalFilter.endDate) return false;
      if (globalFilter.cycleId) {
        const ids = Array.from(
          new Set([...(inv.transactionIds || []), ...(inv.transactionId ? [inv.transactionId] : [])].filter(Boolean))
        );
        if (ids.length === 0) return false;
        const hasMatchingCycle = ids.some((id) => trxMap.get(id)?.cycleId === globalFilter.cycleId);
        if (!hasMatchingCycle) return false;
      }
      return true;
    });
  }, [invoices, transactions, globalFilter]);

  const invoiceSyncSummary = useMemo(() => {
    const trxMap = new Map<string, TransactionRecord>();
    transactions.forEach((t) => trxMap.set(t.id, t));
    const saleByTrx = new Map<string, SaleRecord>();
    sales.forEach((s) => {
      if (s.transactionId) saleByTrx.set(s.transactionId, s);
    });

    const isTiramoTx = (txId: string) => {
      const s = saleByTrx.get(txId);
      if (s) {
        return !s.isFree && !s.isConsignment && s.productOwner === 'Tiramo Farm';
      }
      const t = trxMap.get(txId);
      if (t) {
        const isFree = t.saleType === 'Gratis' || t.paymentStatus === 'Gratis';
        const isConsignment = t.saleType === 'Titip Jual' || (t.ownerName || 'Tiramo Farm') !== 'Tiramo Farm';
        return t.trxType === 'Penjualan' && !isFree && !isConsignment;
      }
      return false;
    };

    let paidInvoiceCount = 0;
    let paidInvoiceTotal = 0;
    let openInvoiceCount = 0;
    let openInvoiceRemaining = 0;
    let tiramoPaidInvoiceCount = 0;
    let tiramoPaidInvoiceTotal = 0;

    for (const inv of fInvoices as InvoiceRecord[]) {
      const ids = Array.from(
        new Set([...(inv.transactionIds || []), ...(inv.transactionId ? [inv.transactionId] : [])].filter(Boolean))
      );
      const tiramoIds = ids.filter(isTiramoTx);
      const hasTiramoLink = tiramoIds.length > 0;

      if (inv.status === 'Lunas') {
        paidInvoiceCount++;
        paidInvoiceTotal += toIDR(inv.total);
        if (hasTiramoLink) {
          tiramoPaidInvoiceCount++;
          const tiramoPart = tiramoIds.reduce((sum, id) => {
            const s = saleByTrx.get(id);
            if (s) return sum + toIDR(s.total);
            const t = trxMap.get(id);
            return sum + (t ? toIDR(t.total) : 0);
          }, 0);
          tiramoPaidInvoiceTotal += Math.min(toIDR(inv.total), tiramoPart || toIDR(inv.total));
        }
      } else {
        openInvoiceCount++;
        const paidPart = inv.status === 'Sebagian' ? toIDR(inv.paidAmount) : 0;
        openInvoiceRemaining += Math.max(0, toIDR(inv.total) - paidPart);
      }
    }

    return {
      totalInvoices: fInvoices.length,
      paidInvoiceCount,
      paidInvoiceTotal,
      openInvoiceCount,
      openInvoiceRemaining,
      tiramoPaidInvoiceCount,
      tiramoPaidInvoiceTotal,
    };
  }, [fInvoices, transactions, sales]);

  const metrics = useMemo(
    () =>
      computeDashboardMetrics({
        transactions: fTrx,
        sales: fSales,
        production: fProd,
        opex: fOpex,
        capex: fCapex,
        attendance: fAtt,
        payroll: fPay,
        climate: fClim,
        journalLines: fLines,
        accounts,
        investors,
      }),
    [fTrx, fSales, fProd, fOpex, fCapex, fAtt, fPay, fClim, fLines, accounts, investors]
  );

  const selectedDashCycle = useMemo(
    () => cycles.find((c) => c.code === globalFilter.cycleId) || null,
    [cycles, globalFilter.cycleId]
  );

  const profitCalc = useMemo(() => {
    const cycleMonths = Number(selectedDashCycle?.numericValue) || Number(selectedDashCycle?.value) || 3;
    const cutoffFlags = getCycleCutoffDefaults(selectedDashCycle);
    return computeProfitSharing({
      revenueTiramo: metrics.omzetTiramo,
      opexList: fOpex,
      capexList: fCapex,
      cycleMonths,
      investors,
      settings,
      includeOpex: cutoffFlags.includeOpex,
      includeCapex: cutoffFlags.includeCapex,
      includeZakat: cutoffFlags.includeZakat,
    });
  }, [metrics.omzetTiramo, fOpex, fCapex, investors, settings, selectedDashCycle]);

  const monthlyChart = useMemo(() => {
    const map = new Map<
      string,
      { month: string; omzet: number; opex: number; capex: number; laba: number; panenKg: number; penjualanKg: number }
    >();
    const touch = (m: string) => {
      if (!map.has(m)) map.set(m, { month: m, omzet: 0, opex: 0, capex: 0, laba: 0, panenKg: 0, penjualanKg: 0 });
      return map.get(m)!;
    };
    for (const s of fSales) {
      const row = touch(s.date.slice(0, 7));
      if (!s.isFree && !s.isConsignment && s.productOwner === 'Tiramo Farm') row.omzet += toIDR(s.total);
    }
    const monthlyInv = computeMushroomInventoryMetrics(fProd, fSales);
    for (const dc of monthlyInv.byDayCycle.values()) {
      const row = touch(dc.date.slice(0, 7));
      row.panenKg += dc.harvestKg;
      row.penjualanKg += dc.effectiveSoldKg;
    }
    for (const o of fOpex) touch(o.date.slice(0, 7)).opex += toIDR(o.total);
    for (const c of fCapex) touch(c.date.slice(0, 7)).capex += toIDR(c.total);

    return Array.from(map.values())
      .sort((a, b) => a.month.localeCompare(b.month))
      .map((r) => ({ ...r, laba: r.omzet - r.opex }));
  }, [fSales, fOpex, fCapex, fProd]);

  const years = Array.from(new Set(transactions.map((t) => t.date.slice(0, 4)))).sort().reverse();

  type LiveDistRow = (typeof profitCalc.distributions)[number];
  const distSortOptions = useMemo<SortOption<LiveDistRow>[]>(
    () => [
      { key: 'investorName', label: 'Nama Investor', getValue: (d) => d.investorName },
      { key: 'ownershipPct', label: 'Porsi Kepemilikan (%)', getValue: (d) => d.ownershipPct, defaultDirection: 'desc' },
      { key: 'actualCapital', label: 'Modal Aktual', getValue: (d) => d.actualCapital, defaultDirection: 'desc' },
      { key: 'profitShare', label: 'Bagian / Estimasi Laba', getValue: (d) => d.profitShare, defaultDirection: 'desc' },
      { key: 'roiPct', label: 'ROI (%)', getValue: (d) => d.roiPct, defaultDirection: 'desc' },
    ],
    []
  );

  const sortedLiveDistributions = useMemo(
    () =>
      sortRowsByOption(
        profitCalc.distributions,
        distSortOptions.find((o) => o.key === distSortKey),
        distSortDir
      ),
    [profitCalc.distributions, distSortOptions, distSortKey, distSortDir]
  );

  // Dedicated Investor view if user does not hold raw transaction permissions
  if (!canSeeOpsFinance) {
    const latestSnap = profitSharingSnapshots[0];
    const sortedSnapDistributions = latestSnap
      ? sortRowsByOption(
          latestSnap.investorDistributions,
          distSortOptions.find((o) => o.key === distSortKey),
          distSortDir
        )
      : [];
    return (
      <div className="space-y-6">
        <div className="bg-[#0C3B2E] text-white rounded-2xl p-6 space-y-2">
          <p className="text-xs text-[#BB8A52] font-semibold">Portal Investor · {settings.farmName}</p>
          <h2 className="text-xl font-bold">Ringkasan Investasi & Pembagian Hasil</h2>
          <p className="text-xs text-white/80">
            Menampilkan informasi modal investor aktif dan snapshot pembagian keuntungan yang telah disahkan.
          </p>
        </div>

        <MasterSyncStrip section="Ringkasan" compact />

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <StatCard label="Total Investor Aktif" value={`${investors.filter((i) => i.active).length}`} />
          <StatCard
            label="Total Modal Disepakati"
            value={formatIDR(investors.filter((i) => i.active).reduce((s, i) => s + toIDR(i.agreedCapital), 0))}
            tone="positive"
          />
          <StatCard
            label="Laba Setelah Zakat (Snapshot Terakhir)"
            value={latestSnap ? formatIDR(latestSnap.profitAfterZakat) : 'Belum Disahkan'}
            tone="gold"
          />
        </div>

        {hasUserPermission(userAccount, 'production', 'view') && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <StatCard
              label="Total Hasil Panen"
              value={`${formatNumber(metrics.totalHarvestKg, 2)} KG`}
              subtext={`${fProd.length} catatan panen harian`}
            />
            <StatCard
              label="Jamur Terjual (KG)"
              value={`${formatNumber(metrics.totalSoldKg, 2)} KG`}
              subtext={`Gratis: ${formatNumber(metrics.totalFreeKg, 1)} KG`}
              tone="positive"
            />
            <StatCard
              label="Stok Jamur Tersedia (KG)"
              value={`${formatNumber(metrics.availableStockKg, 2)} KG`}
              subtext={
                metrics.stockDeficitKg > 0
                  ? `Selisih panen belum dicatat: -${formatNumber(metrics.stockDeficitKg, 2)} KG`
                  : 'Panen harian − terjual & gratis'
              }
              tone={metrics.stockDeficitKg > 0 ? 'warning' : 'positive'}
            />
          </div>
        )}

        {latestSnap && (
          <div className="ios-glass-card border border-[#DCE5DE] dark:border-[#1E3D31] rounded-2xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Snapshot Terakhir: {latestSnap.cycleName}</h3>
              <TableSortBar
                sortOptions={distSortOptions}
                sortKey={distSortKey}
                sortDirection={distSortDir}
                onChangeSort={(k, d) => {
                  setDistSortKey(k);
                  setDistSortDir(d);
                }}
              />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#EDF2EE] dark:bg-[#122A21]">
                  <tr>
                    <th className="px-3 py-2 text-left">Investor</th>
                    <th className="px-3 py-2 text-right">Kepemilikan</th>
                    <th className="px-3 py-2 text-right">Modal Aktual</th>
                    <th className="px-3 py-2 text-right">Bagian Laba</th>
                    <th className="px-3 py-2 text-right">ROI</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31]">
                  {sortedSnapDistributions.map((d) => (
                    <tr key={d.investorId}>
                      <td className="px-3 py-2 font-medium">{d.investorName}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatNumber(d.ownershipPct, 2)}%</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatIDR(d.actualCapital)}</td>
                      <td className="px-3 py-2 text-right tabular-nums font-semibold text-[#0C3B2E] dark:text-[#6D9773]">
                        {formatIDR(d.profitShare)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatNumber(d.roiPct, 2)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {renderRoleChecklistCard()}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <MasterSyncStrip section="Ringkasan" compact />

      {/* Global Filter Bar */}
      <div className="ios-glass-card border border-[#DCE5DE] dark:border-[#1E3D31] rounded-2xl p-4 space-y-2.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
          <div>
            <label className="block text-xs font-medium text-[#4A6357] dark:text-[#98B4A6] mb-1">Tahun</label>
            <SearchableSelect
              ariaLabel="Filter tahun dashboard"
              value={globalFilter.year}
              searchPlaceholder="Cari tahun..."
              options={[
                { value: '', label: 'Semua Tahun' },
                ...years.map((y) => ({ value: y, label: y })),
              ]}
              onChange={(val) => setGlobalFilter((f) => ({ ...f, year: val }))}
              className="w-full px-3 py-2 text-xs rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#4A6357] dark:text-[#98B4A6] mb-1">Bulan</label>
            <SearchableSelect
              ariaLabel="Filter bulan dashboard"
              value={globalFilter.month}
              searchPlaceholder="Cari bulan..."
              options={[
                { value: '', label: 'Semua Bulan' },
                ...Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0')).map((m) => ({
                  value: m,
                  label: `Bulan ${m}`,
                })),
              ]}
              onChange={(val) => setGlobalFilter((f) => ({ ...f, month: val }))}
              className="w-full px-3 py-2 text-xs rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#4A6357] dark:text-[#98B4A6] mb-1">Siklus Produksi</label>
            <SearchableSelect
              ariaLabel="Filter siklus produksi dashboard"
              value={globalFilter.cycleId}
              searchPlaceholder="Cari siklus..."
              options={[
                { value: '', label: 'Semua Siklus' },
                ...cycles.map((c) => ({ value: c.code, label: c.label, keywords: c.code })),
              ]}
              onChange={(nextCycleId) => {
                if (!nextCycleId) {
                  setGlobalFilter((f) => ({ ...f, cycleId: '', startDate: '', endDate: '' }));
                  return;
                }
                const matched = cycles.find((c) => c.code === nextCycleId);
                const bounds = getCycleDateBounds(matched);
                setGlobalFilter((f) => ({
                  ...f,
                  cycleId: nextCycleId,
                  startDate: bounds.startDate || '',
                  endDate: bounds.cutoffDate || '',
                }));
              }}
              className="w-full px-3 py-2 text-xs rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#4A6357] dark:text-[#98B4A6] mb-1">Tanggal Mulai</label>
            <input
              type="date"
              value={globalFilter.startDate}
              onChange={(e) => setGlobalFilter((f) => ({ ...f, startDate: e.target.value }))}
              className="w-full px-3 py-2 text-xs rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#4A6357] dark:text-[#98B4A6] mb-1">Tanggal Akhir</label>
            <input
              type="date"
              value={globalFilter.endDate}
              onChange={(e) => setGlobalFilter((f) => ({ ...f, endDate: e.target.value }))}
              className="w-full px-3 py-2 text-xs rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
            />
          </div>
          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            transition={IOS_SPRING_SNAPPY}
            onClick={() => setGlobalFilter({ year: '', month: '', cycleId: '', startDate: '', endDate: '' })}
            className="px-3 py-2 text-xs font-medium rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
          >
            Reset Filter
          </motion.button>
        </div>
        {selectedDashCycle && (() => {
          const bounds = getCycleDateBounds(selectedDashCycle);
          const defs = getCycleCutoffDefaults(selectedDashCycle);
          return (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
              <span>
                Siklus Aktif: <strong className="text-[#10241C] dark:text-[#ECF3EE]">{selectedDashCycle.label}</strong>
                {(bounds.startDate || bounds.cutoffDate) && (
                  <> · Periode Start/Cutoff: <span className="tabular-nums">{bounds.startDate || '-'} s/d {bounds.cutoffDate || '-'}</span></>
                )}
              </span>
              <span>
                Cut Off Default: {defs.includeOpex ? 'OPEX ✓' : 'OPEX ✕'} · {defs.includeCapex ? 'CAPEX ✓' : 'CAPEX ✕'} · {defs.includeZakat ? 'Zakat ✓' : 'Zakat ✕'}
              </span>
            </div>
          );
        })()}
      </div>

      {/* Core KPIs including Total Lunas Penjualan (Tiramo), Jamur Terjual & Stok Jamur (Interactive Hero Drill-Down) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-4 gap-4">
        <StatCard
          label="Omzet Penjualan Tiramo"
          value={formatIDR(metrics.omzetTiramo)}
          tone="positive"
          layoutId={heroKpi === 'omzet' ? undefined : 'dash-kpi-omzet'}
          onClick={() => setHeroKpi('omzet')}
        />
        <StatCard
          label="Total Lunas Penjualan (Tiramo)"
          value={formatIDR(metrics.paidSalesTiramo)}
          subtext={`${metrics.paidSalesTiramoCount} trx lunas · ${invoiceSyncSummary.tiramoPaidInvoiceCount} invoice lunas`}
          tone="positive"
          layoutId={heroKpi === 'paid' ? undefined : 'dash-kpi-paid'}
          onClick={() => setHeroKpi('paid')}
        />
        <StatCard
          label="Total Hasil Panen"
          value={`${formatNumber(metrics.totalHarvestKg, 2)} KG`}
          subtext={`${fProd.length} catatan panen harian`}
          layoutId={heroKpi === 'harvest' ? undefined : 'dash-kpi-harvest'}
          onClick={() => setHeroKpi('harvest')}
        />
        <StatCard
          label="Jamur Terjual (KG)"
          value={`${formatNumber(metrics.totalSoldKg, 2)} KG`}
          subtext={`Tiramo · Gratis: ${formatNumber(metrics.totalFreeKg, 1)} KG${
            metrics.totalConsignmentSoldKg > 0
              ? ` · Titip Jual: ${formatNumber(metrics.totalConsignmentSoldKg, 1)} KG`
              : ''
          }`}
          tone="positive"
          layoutId={heroKpi === 'sold' ? undefined : 'dash-kpi-sold'}
          onClick={() => setHeroKpi('sold')}
        />
        <StatCard
          label="Stok Jamur Tersedia (KG)"
          value={`${formatNumber(metrics.availableStockKg, 2)} KG`}
          subtext={
            metrics.stockDeficitKg > 0
              ? `Selisih panen belum dicatat: -${formatNumber(metrics.stockDeficitKg, 2)} KG`
              : 'Tersinkronisasi panen & penjualan'
          }
          tone={metrics.stockDeficitKg > 0 ? 'warning' : metrics.availableStockKg > 0 ? 'positive' : 'neutral'}
          layoutId={heroKpi === 'stock' ? undefined : 'dash-kpi-stock'}
          onClick={() => setHeroKpi('stock')}
        />
        <StatCard
          label="Total Pengeluaran OPEX"
          value={formatIDR(metrics.totalOpex)}
          tone="gold"
          layoutId={heroKpi === 'opex' ? undefined : 'dash-kpi-opex'}
          onClick={() => setHeroKpi('opex')}
        />
        <StatCard
          label="Total Investasi CAPEX"
          value={formatIDR(metrics.totalCapex)}
          layoutId={heroKpi === 'capex' ? undefined : 'dash-kpi-capex'}
          onClick={() => setHeroKpi('capex')}
        />
        <StatCard label="Total Modal Neto" value={formatIDR(metrics.netCapital)} subtext={`Masuk: ${formatIDR(metrics.grossCapitalIn)}`} />

        <StatCard
          label="Keuntungan / Rugi Operasional"
          value={formatIDR(metrics.netProfit)}
          tone={metrics.netProfit >= 0 ? 'positive' : 'warning'}
          layoutId={heroKpi === 'profit' ? undefined : 'dash-kpi-profit'}
          onClick={() => setHeroKpi('profit')}
        />
        <StatCard label="Saldo Kas & Bank" value={formatIDR(metrics.cashAndBankBalance)} tone="positive" />
        <StatCard label="Piutang Pelanggan" value={formatIDR(metrics.customerReceivables)} />
        <StatCard label="Kasbon Pemilik" value={formatIDR(metrics.ownerKasbonReceivable)} />
        <StatCard label="Utang Usaha" value={formatIDR(metrics.tradePayables)} />

        <StatCard label="Utang Titip Jual" value={formatIDR(metrics.consignmentPayables)} tone="gold" />
        <StatCard label="Total Baglog Aktif" value={`${metrics.totalBaglogs.toLocaleString('id-ID')}`} />
        <StatCard label="Total Biaya Produksi (OPEX+Susut)" value={formatIDR(metrics.totalProductionCost)} />
        <StatCard label="Total Upah Pekerja" value={formatIDR(metrics.totalWorkerWages)} />
        <StatCard label="Sisa Upah Belum Dibayar" value={formatIDR(metrics.unpaidWorkerWages)} tone={metrics.unpaidWorkerWages > 0 ? 'warning' : 'neutral'} />
      </div>

      {/* Connected Penjualan Lunas Tiramo ↔ Transaksi ↔ Invoice ↔ Jurnal Strip */}
      <div className="ios-glass-card border border-[#DCE5DE] dark:border-[#1E3D31] rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">Sinkronisasi Penjualan Lunas Tiramo (Transaksi ↔ Invoice ↔ Jurnal)</h3>
            <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
              Otomatis diperbarui saat status invoice, transaksi penjualan, atau data penjualan diubah (hanya produk milik Tiramo Farm).
            </p>
          </div>
          <span className="px-2.5 py-1 rounded-lg bg-[#EDF2EE] dark:bg-[#122A21] text-[11px] font-semibold text-[#0C3B2E] dark:text-[#6D9773]">
            {metrics.isJournalBalanced ? 'Jurnal Seimbang (D=K)' : 'Perlu Cek Jurnal'}
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]">
            <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">Lunas Penjualan Tiramo (Transaksi)</p>
            <p className="text-base font-bold text-[#0C3B2E] dark:text-[#6D9773] tabular-nums mt-0.5">
              {formatIDR(metrics.paidSalesTiramo)}
            </p>
            <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] mt-0.5">
              {metrics.paidSalesTiramoCount} transaksi lunas (non-titip jual/gratis)
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]">
            <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">Invoice Lunas (Terkait Tiramo)</p>
            <p className="text-base font-bold text-[#0C3B2E] dark:text-[#6D9773] tabular-nums mt-0.5">
              {formatIDR(invoiceSyncSummary.tiramoPaidInvoiceTotal)}
            </p>
            <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] mt-0.5">
              {invoiceSyncSummary.tiramoPaidInvoiceCount} invoice Tiramo · Total {invoiceSyncSummary.paidInvoiceCount} invoice lunas
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]">
            <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">Sisa Tagihan Tiramo (Piutang/Sebagian)</p>
            <p className="text-base font-bold text-[#BB8A52] tabular-nums mt-0.5">
              {formatIDR(metrics.unpaidSalesTiramo)}
            </p>
            <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] mt-0.5">
              Dibayar sebagian: {formatIDR(metrics.partialPaidSalesTiramo)} · {invoiceSyncSummary.openInvoiceCount} invoice terbuka
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]">
            <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">Kas Masuk Penjualan Tiramo</p>
            <p className="text-base font-bold tabular-nums mt-0.5">
              {formatIDR(metrics.paidSalesTiramo + metrics.partialPaidSalesTiramo)}
            </p>
            <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] mt-0.5">
              Dari omzet Tiramo {formatIDR(metrics.omzetTiramo)}
            </p>
          </div>
        </div>
      </div>

      {/* Connected Stok Jamur ↔ Produksi Panen Harian ↔ Data Penjualan (KG) Strip */}
      <div className="ios-glass-card border border-[#DCE5DE] dark:border-[#1E3D31] rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">
              Sinkronisasi Stok Jamur, Panen Harian &amp; Penjualan (KG)
            </h3>
            <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
              Otomatis saling terintegrasi antara catatan Produksi Panen Harian dan Data Penjualan / Transaksi pada periode aktif.
            </p>
          </div>
          <span
            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold ${
              metrics.stockDeficitKg > 0
                ? 'bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                : 'bg-[#EDF2EE] dark:bg-[#122A21] text-[#0C3B2E] dark:text-[#6D9773]'
            }`}
          >
            {metrics.stockDeficitKg > 0 ? 'Perlu Input Panen Harian' : 'Stok & Penjualan Sinkron'}
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]">
            <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">Total Panen Harian (Produksi)</p>
            <p className="text-base font-bold text-[#10241C] dark:text-[#ECF3EE] tabular-nums mt-0.5">
              {formatNumber(metrics.totalHarvestKg, 2)} KG
            </p>
            <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] mt-0.5">
              {fProd.length} entri panen · {metrics.totalBaglogs.toLocaleString('id-ID')} baglog
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]">
            <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">Jamur Terjual Tiramo (KG)</p>
            <p className="text-base font-bold text-[#0C3B2E] dark:text-[#6D9773] tabular-nums mt-0.5">
              {formatNumber(metrics.totalSoldKg, 2)} KG
            </p>
            <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] mt-0.5">
              Data Penjualan: {formatNumber(metrics.salesModuleSoldKg, 2)} KG · Panen Harian: {formatNumber(metrics.productionModuleSoldKg, 2)} KG
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]">
            <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">Gratis / Sampel &amp; Titip Jual</p>
            <p className="text-base font-bold text-[#BB8A52] tabular-nums mt-0.5">
              {formatNumber(metrics.totalFreeKg, 2)} KG Gratis
            </p>
            <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] mt-0.5">
              Titip Jual Mitra: {formatNumber(metrics.totalConsignmentSoldKg, 2)} KG (non-stok Tiramo)
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]">
            <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">Stok Jamur Tersedia (KG)</p>
            <p
              className={`text-base font-bold tabular-nums mt-0.5 ${
                metrics.stockDeficitKg > 0
                  ? 'text-red-700 dark:text-red-400'
                  : 'text-[#0C3B2E] dark:text-[#6D9773]'
              }`}
            >
              {formatNumber(metrics.availableStockKg, 2)} KG
            </p>
            <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] mt-0.5">
              {metrics.stockDeficitKg > 0
                ? `Penjualan melebihi catatan panen sebesar ${formatNumber(metrics.stockDeficitKg, 2)} KG`
                : `Panen − Terjual − Gratis (Total semua terjual: ${formatNumber(metrics.totalSoldAllKg, 2)} KG)`}
            </p>
          </div>
        </div>
      </div>

      {/* Control & Integrity Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <StatCard
          label="Status Jurnal (Debit = Kredit)"
          value={metrics.isJournalBalanced ? 'SEIMBANG' : 'SELISIH'}
          subtext={`D ${formatIDR(metrics.journalDebitTotal)}`}
          tone={metrics.isJournalBalanced ? 'positive' : 'warning'}
        />
        <StatCard
          label="Status Alokasi OPEX"
          value={metrics.opexAllocationDiff === 0 ? 'COCOK' : formatIDR(metrics.opexAllocationDiff)}
          tone={metrics.opexAllocationDiff === 0 ? 'positive' : 'warning'}
        />
        <StatCard
          label="Status Alokasi CAPEX"
          value={metrics.capexAllocationDiff === 0 ? 'COCOK' : formatIDR(metrics.capexAllocationDiff)}
          tone={metrics.capexAllocationDiff === 0 ? 'positive' : 'warning'}
        />
        <StatCard
          label="Data Perlu Dilengkapi"
          value={`${metrics.incompleteDataCount}`}
          tone={metrics.incompleteDataCount > 0 ? 'gold' : 'positive'}
        />
        <StatCard
          label="Peringatan Kumbung (PERIKSA)"
          value={`${metrics.climateWarningCount} hari`}
          tone={metrics.climateWarningCount > 0 ? 'warning' : 'positive'}
        />
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="ios-glass-card border border-[#DCE5DE] dark:border-[#1E3D31] rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-semibold">Grafik Omzet, Pengeluaran & Keuntungan Bulanan</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={monthlyChart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#DCE5DE" opacity={0.4} />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(val) => formatIDR(Number(val) || 0)} />
                <Legend />
                <Area type="monotone" dataKey="omzet" name="Omzet" stroke="#0C3B2E" fill="#6D9773" fillOpacity={0.3} />
                <Area type="monotone" dataKey="opex" name="Pengeluaran OPEX" stroke="#BB8A52" fill="#BB8A52" fillOpacity={0.2} />
                <Area type="monotone" dataKey="laba" name="Keuntungan" stroke="#16A34A" fill="#16A34A" fillOpacity={0.15} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="ios-glass-card border border-[#DCE5DE] dark:border-[#1E3D31] rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-semibold">Grafik Hasil Panen vs Volume Penjualan (KG)</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={monthlyChart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#DCE5DE" opacity={0.4} />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Line type="monotone" dataKey="panenKg" name="Hasil Panen (KG)" stroke="#0C3B2E" strokeWidth={2.5} />
                <Line type="monotone" dataKey="penjualanKg" name="Penjualan (KG)" stroke="#BB8A52" strokeWidth={2.5} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="ios-glass-card border border-[#DCE5DE] dark:border-[#1E3D31] rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-semibold">Perbandingan OPEX vs CAPEX</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlyChart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#DCE5DE" opacity={0.4} />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(val) => formatIDR(Number(val) || 0)} />
                <Legend />
                <Bar dataKey="opex" name="OPEX" fill="#6D9773" radius={[6, 6, 0, 0]} />
                <Bar dataKey="capex" name="CAPEX" fill="#BB8A52" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="ios-glass-card border border-[#DCE5DE] dark:border-[#1E3D31] rounded-2xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Ringkasan Profit Sharing per Investor</h3>
            <TableSortBar
              sortOptions={distSortOptions}
              sortKey={distSortKey}
              sortDirection={distSortDir}
              onChangeSort={(k, d) => {
                setDistSortKey(k);
                setDistSortDir(d);
              }}
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#EDF2EE] dark:bg-[#122A21] text-[#4A6357] dark:text-[#98B4A6]">
                <tr>
                  <th className="px-3 py-2 text-left">Investor</th>
                  <th className="px-3 py-2 text-right">Porsi</th>
                  <th className="px-3 py-2 text-right">Estimasi Laba</th>
                  <th className="px-3 py-2 text-right">ROI</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31]">
                {sortedLiveDistributions.map((d) => (
                  <tr key={d.investorId}>
                    <td className="px-3 py-2 font-medium">{d.investorName}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatNumber(d.ownershipPct, 2)}%</td>
                    <td className="px-3 py-2 text-right tabular-nums font-semibold">{formatIDR(d.profitShare)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatNumber(d.roiPct, 2)}%</td>
                  </tr>
                ))}
                {profitCalc.distributions.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-3 py-6 text-center text-[#4A6357] dark:text-[#98B4A6]">
                      Belum ada investor aktif terdaftar.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {renderRoleChecklistCard()}

      {/* Hero Expanded KPI Detail Modal */}
      {(() => {
        const heroMeta: Record<
          HeroKpiKey,
          {
            title: string;
            subtitle: string;
            primaryValue: string;
            targetModule: ModuleKey;
            targetLabel: string;
            rows: { label: string; value: string }[];
          }
        > = {
          omzet: {
            title: 'Omzet Penjualan Tiramo',
            subtitle: 'Ringkasan pendapatan penjualan produk Tiramo Farm',
            primaryValue: formatIDR(metrics.omzetTiramo),
            targetModule: 'sales',
            targetLabel: 'Buka Data Penjualan',
            rows: [
              { label: 'Lunas Penjualan Tiramo', value: formatIDR(metrics.paidSalesTiramo) },
              { label: 'Dibayar Sebagian', value: formatIDR(metrics.partialPaidSalesTiramo) },
              { label: 'Sisa Piutang Penjualan', value: formatIDR(metrics.unpaidSalesTiramo) },
              { label: 'Total Penjualan Semua Pemilik', value: formatIDR(metrics.totalSalesAllOwners) },
            ],
          },
          paid: {
            title: 'Total Lunas Penjualan (Tiramo)',
            subtitle: 'Sinkronisasi transaksi lunas, invoice lunas, dan jurnal',
            primaryValue: formatIDR(metrics.paidSalesTiramo),
            targetModule: 'invoices',
            targetLabel: 'Kelola Invoice',
            rows: [
              { label: 'Transaksi Lunas Tiramo', value: `${metrics.paidSalesTiramoCount} transaksi` },
              { label: 'Invoice Lunas Tiramo', value: `${invoiceSyncSummary.tiramoPaidInvoiceCount} invoice (${formatIDR(invoiceSyncSummary.tiramoPaidInvoiceTotal)})` },
              { label: 'Invoice Terbuka', value: `${invoiceSyncSummary.openInvoiceCount} invoice (${formatIDR(invoiceSyncSummary.openInvoiceRemaining)})` },
              { label: 'Total Kas Masuk Penjualan', value: formatIDR(metrics.paidSalesTiramo + metrics.partialPaidSalesTiramo) },
            ],
          },
          harvest: {
            title: 'Total Hasil Panen',
            subtitle: 'Akumulasi catatan panen harian pada periode terpilih',
            primaryValue: `${formatNumber(metrics.totalHarvestKg, 2)} KG`,
            targetModule: 'production',
            targetLabel: 'Buka Produksi & Baglog',
            rows: [
              { label: 'Entri Panen Harian', value: `${fProd.length} catatan` },
              { label: 'Total Baglog Aktif', value: `${metrics.totalBaglogs.toLocaleString('id-ID')} baglog` },
              { label: 'Jamur Terjual Tiramo', value: `${formatNumber(metrics.totalSoldKg, 2)} KG` },
              { label: 'Stok Jamur Tersedia', value: `${formatNumber(metrics.availableStockKg, 2)} KG` },
            ],
          },
          sold: {
            title: 'Jamur Terjual (KG)',
            subtitle: 'Sinkronisasi Data Penjualan & Panen Harian',
            primaryValue: `${formatNumber(metrics.totalSoldKg, 2)} KG`,
            targetModule: 'sales',
            targetLabel: 'Lihat Data Penjualan',
            rows: [
              { label: 'Dari Data Penjualan', value: `${formatNumber(metrics.salesModuleSoldKg, 2)} KG` },
              { label: 'Dari Panen Harian', value: `${formatNumber(metrics.productionModuleSoldKg, 2)} KG` },
              { label: 'Gratis / Sampel', value: `${formatNumber(metrics.totalFreeKg, 2)} KG` },
              { label: 'Titip Jual Mitra', value: `${formatNumber(metrics.totalConsignmentSoldKg, 2)} KG` },
            ],
          },
          stock: {
            title: 'Stok Jamur Tersedia (KG)',
            subtitle: 'Sisa stok panen dikurangi penjualan & gratis Tiramo',
            primaryValue: `${formatNumber(metrics.availableStockKg, 2)} KG`,
            targetModule: 'production',
            targetLabel: 'Catat Panen Harian',
            rows: [
              { label: 'Total Panen Harian', value: `${formatNumber(metrics.totalHarvestKg, 2)} KG` },
              { label: 'Terjual Tiramo', value: `${formatNumber(metrics.totalSoldKg, 2)} KG` },
              { label: 'Gratis / Sampel', value: `${formatNumber(metrics.totalFreeKg, 2)} KG` },
              {
                label: 'Status Sinkronisasi',
                value: metrics.stockDeficitKg > 0 ? `Defisit -${formatNumber(metrics.stockDeficitKg, 2)} KG` : 'Sinkron',
              },
            ],
          },
          opex: {
            title: 'Total Pengeluaran OPEX',
            subtitle: 'Biaya operasional & produksi berjalan',
            primaryValue: formatIDR(metrics.totalOpex),
            targetModule: 'opex',
            targetLabel: 'Buka Modul OPEX',
            rows: [
              { label: 'Jumlah Catatan OPEX', value: `${fOpex.length} transaksi` },
              { label: 'Total Upah Pekerja', value: formatIDR(metrics.totalWorkerWages) },
              { label: 'Total Biaya Produksi (OPEX+Susut)', value: formatIDR(metrics.totalProductionCost) },
              { label: 'Alokasi Investor', value: metrics.opexAllocationDiff === 0 ? 'Cocok (Selisih 0)' : formatIDR(metrics.opexAllocationDiff) },
            ],
          },
          capex: {
            title: 'Total Investasi CAPEX',
            subtitle: 'Belanja modal aset & penyusutan bulanan',
            primaryValue: formatIDR(metrics.totalCapex),
            targetModule: 'capex',
            targetLabel: 'Buka Modul CAPEX',
            rows: [
              { label: 'Jumlah Catatan CAPEX', value: `${fCapex.length} item` },
              { label: 'Total Biaya Produksi (OPEX+Susut)', value: formatIDR(metrics.totalProductionCost) },
              { label: 'Alokasi Investor CAPEX', value: metrics.capexAllocationDiff === 0 ? 'Cocok (Selisih 0)' : formatIDR(metrics.capexAllocationDiff) },
              { label: 'Total Modal Neto', value: formatIDR(metrics.netCapital) },
            ],
          },
          profit: {
            title: 'Keuntungan / Rugi Operasional',
            subtitle: 'Estimasi kinerja bersih periode filter aktif',
            primaryValue: formatIDR(metrics.netProfit),
            targetModule: 'profitSharing',
            targetLabel: 'Buka Profit Sharing',
            rows: [
              { label: 'Omzet Penjualan Tiramo', value: formatIDR(metrics.omzetTiramo) },
              { label: 'Total Biaya Produksi', value: formatIDR(metrics.totalProductionCost) },
              { label: 'Saldo Kas & Bank', value: formatIDR(metrics.cashAndBankBalance) },
              { label: 'Status Jurnal', value: metrics.isJournalBalanced ? 'Seimbang (D=K)' : 'Perlu Cek' },
            ],
          },
        };
        const activeMeta = heroKpi ? heroMeta[heroKpi] : null;
        return (
          <Modal
            open={Boolean(activeMeta)}
            onClose={() => setHeroKpi(null)}
            title={activeMeta?.title || ''}
            subtitle={activeMeta?.subtitle}
            maxWidthClass="max-w-lg"
            layoutId={heroKpi ? `dash-kpi-${heroKpi}` : undefined}
          >
            {activeMeta && (
              <div className="space-y-4">
                <div className="p-4 rounded-2xl bg-[#F3F6F4]/90 dark:bg-[#122A21]/90 border border-[#DCE5DE] dark:border-[#1E3D31]">
                  <p className="text-xs text-[#435C50] dark:text-[#A1BDB0]">Nilai Utama Periode Aktif</p>
                  <p className="text-2xl font-bold tabular-nums text-[#0C3B2E] dark:text-[#84B38B] mt-1">
                    {activeMeta.primaryValue}
                  </p>
                </div>
                <div className="divide-y divide-[#DCE5DE]/70 dark:divide-[#1E3D31]/70 rounded-2xl border border-[#DCE5DE]/80 dark:border-[#1E3D31] overflow-hidden">
                  {activeMeta.rows.map((r) => (
                    <div key={r.label} className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
                      <span className="text-[#435C50] dark:text-[#A1BDB0]">{r.label}</span>
                      <span className="font-semibold tabular-nums text-[#10241C] dark:text-[#ECF3EE] text-right">
                        {r.value}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="flex items-center justify-end gap-2 pt-1">
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.96 }}
                    transition={IOS_SPRING_SNAPPY}
                    onClick={() => setHeroKpi(null)}
                    className="px-4 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium"
                  >
                    Tutup
                  </motion.button>
                  {onNavigateModule && hasUserPermission(userAccount, activeMeta.targetModule, 'view') && (
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.96 }}
                      transition={IOS_SPRING_SNAPPY}
                      onClick={() => {
                        const mod = activeMeta.targetModule;
                        setHeroKpi(null);
                        onNavigateModule(mod);
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold"
                    >
                      <span>{activeMeta.targetLabel}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </motion.button>
                  )}
                </div>
              </div>
            )}
          </Modal>
        );
      })()}
    </div>
  );
}
