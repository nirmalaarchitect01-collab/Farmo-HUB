import { useMemo, useState } from 'react';
import { Download, Edit3, Plus, Trash2 } from 'lucide-react';
import { motion } from 'motion/react';
import { deleteDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { useApp } from '../context/AppContext';
import { tenantDoc } from '../lib/tenantDb';
import { IOS_SPRING_SNAPPY } from '../lib/motion';
import { hasUserPermission } from '../lib/rbac';
import { getActiveCyclesList, resolveCycleForDate } from '../lib/masterOptions';
import { computeMushroomInventoryMetrics, evaluateBaglogQuality, formatNumber, isBaglogSaleProduct } from '../lib/accountingEngine';
import { exportRowsToExcel, exportTableToPdf } from '../lib/excelPdf';
import { makeId, writeAuditLog } from '../services/firestoreService';
import { SortDirection, SortOption, sortRowsByOption } from '../lib/sorting';
import { ConfirmModal, DataTable, Modal, SearchableSelect, StatCard, TableSortBar, useToast } from '../components/ui/UiPrimitives';
import { MasterSyncStrip } from '../components/ui/MasterSyncStrip';
import { BaglogBatch, ProductionRecord } from '../types/ims';

export function ProductionBaglogView() {
  const { userAccount, isOverviewReadOnly, production, sales, baglogs, cycles, settings, refreshAllData } = useApp();
  const { pushToast } = useToast();

  const canCreate = !isOverviewReadOnly && hasUserPermission(userAccount, 'production', 'create');
  const canEdit = !isOverviewReadOnly && hasUserPermission(userAccount, 'production', 'edit');
  const canDelete = !isOverviewReadOnly && hasUserPermission(userAccount, 'production', 'delete');
  const canExport = hasUserPermission(userAccount, 'production', 'export');

  const today = new Date().toISOString().slice(0, 10);
  const [reportTab, setReportTab] = useState<'harian' | 'mingguan' | 'bulanan' | 'siklus' | 'baglog'>('harian');
  const [cycleFilter, setCycleFilter] = useState('');
  const [groupSortKey, setGroupSortKey] = useState('');
  const [groupSortDir, setGroupSortDir] = useState<SortDirection>('desc');

  const [prodModalOpen, setProdModalOpen] = useState(false);
  const [editingProd, setEditingProd] = useState<ProductionRecord | null>(null);
  const [baglogModalOpen, setBaglogModalOpen] = useState(false);
  const [editingBaglog, setEditingBaglog] = useState<BaglogBatch | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProductionRecord | null>(null);
  const [deleteBaglogTarget, setDeleteBaglogTarget] = useState<BaglogBatch | null>(null);
  const [busy, setBusy] = useState(false);

  // Production form
  const [date, setDate] = useState(today);
  const [cycleId, setCycleId] = useState(cycles[0]?.code || 'SIKLUS_1');
  const [harvestKg, setHarvestKg] = useState<number>(0);
  const [soldKg, setSoldKg] = useState<number>(0);
  const [freeKg, setFreeKg] = useState<number>(0);
  const [baglogCount, setBaglogCount] = useState<number>(1000);
  const [notes, setNotes] = useState('');

  // Baglog Batch form
  const [batchCode, setBatchCode] = useState(`BL-${today.replace(/-/g, '').slice(2, 6)}`);
  const [bCycleId, setBCycleId] = useState(cycles[0]?.code || 'SIKLUS_1');
  const [bQty, setBQty] = useState<number>(1000);
  const [bWeightKg, setBWeightKg] = useState<number>(1.2);
  const [bPotentialKg, setBPotentialKg] = useState<number>(400);
  const [bDate, setBDate] = useState(today);
  const [bStatus, setBStatus] = useState('Aktif');

  const filteredProd = useMemo(() => {
    return production.filter((p) => !cycleFilter || p.cycleId === cycleFilter);
  }, [production, cycleFilter]);

  const filteredSales = useMemo(() => {
    return sales.filter((s) => !cycleFilter || (s.cycleId || 'SIKLUS_1') === cycleFilter);
  }, [sales, cycleFilter]);

  const inventory = useMemo(
    () => computeMushroomInventoryMetrics(filteredProd, filteredSales),
    [filteredProd, filteredSales]
  );

  // Cumulative stock & harvest per baglog sorted ascending by date (synced with sales & production)
  const enrichedProd = useMemo(() => {
    const dayKeysSorted = Array.from(inventory.byDayCycle.values()).sort(
      (a, b) => a.date.localeCompare(b.date) || a.cycleId.localeCompare(b.cycleId)
    );
    const cumByKey = new Map<string, { cumHarvest: number; cumStock: number }>();
    let runHarvest = 0;
    let runOut = 0;
    for (const dc of dayKeysSorted) {
      runHarvest += dc.harvestKg;
      runOut += dc.effectiveSoldKg + dc.effectiveFreeKg;
      cumByKey.set(dc.key, {
        cumHarvest: runHarvest,
        cumStock: Math.max(0, runHarvest - runOut),
      });
    }

    const sortedProd = [...filteredProd].sort((a, b) => a.date.localeCompare(b.date));
    const seenKeys = new Set<string>();
    return sortedProd
      .map((p) => {
        const key = `${p.date}::${p.cycleId || 'SIKLUS_1'}`;
        const dc = inventory.byDayCycle.get(key);
        const isFirstForKey = !seenKeys.has(key);
        seenKeys.add(key);

        const effectiveSoldKg =
          dc?.soldSource === 'sales'
            ? isFirstForKey
              ? dc.effectiveSoldKg
              : 0
            : Number(p.soldKg) || 0;
        const effectiveFreeKg =
          dc?.freeSource === 'sales'
            ? isFirstForKey
              ? dc.effectiveFreeKg
              : 0
            : Number(p.freeKg) || 0;

        const cumInfo = cumByKey.get(key);
        const cumHarvest = cumInfo ? cumInfo.cumHarvest : Number(p.harvestKg) || 0;
        const cumStock = cumInfo ? cumInfo.cumStock : 0;
        const cumPerBaglog = p.baglogCount > 0 ? cumHarvest / p.baglogCount : 0;

        return {
          ...p,
          effectiveSoldKg,
          effectiveFreeKg,
          soldSource: dc?.soldSource || 'none',
          freeSource: dc?.freeSource || 'none',
          cumHarvest,
          cumStock,
          cumPerBaglog,
        };
      })
      .reverse();
  }, [filteredProd, inventory]);

  const totalHarvest = inventory.totalHarvestKg;
  const totalSold = inventory.totalSoldTiramoKg;
  const totalFree = inventory.totalFreeTiramoKg;
  const availableStock = inventory.availableStockKg;

  const filteredBaglogs = useMemo(
    () => baglogs.filter((b) => !cycleFilter || b.cycleId === cycleFilter),
    [baglogs, cycleFilter]
  );
  const activeBaglogCount =
    filteredBaglogs.reduce((s, b) => s + (Number(b.quantity) || 0), 0) ||
    filteredProd.reduce((m, p) => Math.max(m, Number(p.baglogCount) || 0), 0);
  const potentialHarvest =
    filteredBaglogs.reduce((s, b) => s + (Number(b.potentialHarvestKg) || 0), 0) ||
    activeBaglogCount * 0.4;
  const realizationPct = potentialHarvest > 0 ? (totalHarvest / potentialHarvest) * 100 : 0;
  const harvestPerBaglog = activeBaglogCount > 0 ? totalHarvest / activeBaglogCount : 0;
  const baglogQuality = evaluateBaglogQuality(harvestPerBaglog, settings);

  const salesOnSelectedDateKg = useMemo(() => {
    return sales
      .filter((s) => {
        if (isBaglogSaleProduct(s.productName)) return false;
        if (s.date !== date) return false;
        if ((s.cycleId || 'SIKLUS_1') !== (cycleId || 'SIKLUS_1')) return false;
        const isConsignment =
          Boolean(s.isConsignment) || (Boolean(s.productOwner) && s.productOwner !== 'Tiramo Farm');
        return !isConsignment && !s.isFree;
      })
      .reduce((sum, s) => sum + (Number(s.volumeKg) || 0), 0);
  }, [sales, date, cycleId]);

  // Grouped reports (synced across production + sales)
  const groupedReport = useMemo(() => {
    if (reportTab === 'harian' || reportTab === 'baglog') return [];
    const prodCountByDayCycle = new Map<string, number>();
    for (const p of filteredProd) {
      const k = `${p.date}::${p.cycleId || 'SIKLUS_1'}`;
      prodCountByDayCycle.set(k, (prodCountByDayCycle.get(k) || 0) + 1);
    }
    const map = new Map<string, { period: string; harvest: number; sold: number; free: number; entries: number }>();
    for (const dc of inventory.byDayCycle.values()) {
      let key = dc.date;
      if (reportTab === 'bulanan') key = dc.date.slice(0, 7);
      else if (reportTab === 'siklus') key = dc.cycleId;
      else if (reportTab === 'mingguan') {
        const d = new Date(dc.date);
        const weekStart = new Date(d);
        weekStart.setDate(d.getDate() - d.getDay());
        key = `Minggu ${weekStart.toISOString().slice(0, 10)}`;
      }
      const prev = map.get(key) || { period: key, harvest: 0, sold: 0, free: 0, entries: 0 };
      prev.harvest += dc.harvestKg;
      prev.sold += dc.effectiveSoldKg;
      prev.free += dc.effectiveFreeKg;
      prev.entries += prodCountByDayCycle.get(dc.key) || 0;
      map.set(key, prev);
    }
    return Array.from(map.values()).sort((a, b) => b.period.localeCompare(a.period));
  }, [filteredProd, inventory, reportTab]);

  const groupSortOptions = useMemo<SortOption<(typeof groupedReport)[number]>[]>(
    () => [
      { key: 'period', label: 'Periode / Kelompok', defaultDirection: 'desc', getValue: (r) => r.period },
      { key: 'entries', label: 'Jumlah Catatan', defaultDirection: 'desc', getValue: (r) => r.entries },
      { key: 'harvest', label: 'Total Panen (KG)', defaultDirection: 'desc', getValue: (r) => r.harvest },
      { key: 'sold', label: 'Volume Terjual (KG)', defaultDirection: 'desc', getValue: (r) => r.sold },
      { key: 'free', label: 'Volume Gratis (KG)', defaultDirection: 'desc', getValue: (r) => r.free },
    ],
    []
  );

  const sortedGroupedReport = useMemo(
    () => sortRowsByOption(groupedReport, groupSortOptions.find((o) => o.key === groupSortKey), groupSortDir),
    [groupedReport, groupSortOptions, groupSortKey, groupSortDir]
  );

  const openNewProd = () => {
    setEditingProd(null);
    setDate(today);
    setCycleId(resolveCycleForDate(today, cycles, cycles[0]?.code || 'SIKLUS_1'));
    setHarvestKg(0);
    setSoldKg(0);
    setFreeKg(0);
    setBaglogCount(1000);
    setNotes('');
    setProdModalOpen(true);
  };

  const openEditProd = (r: ProductionRecord) => {
    setEditingProd(r);
    setDate(r.date);
    setCycleId(r.cycleId || cycles[0]?.code || 'SIKLUS_1');
    setHarvestKg(Number(r.harvestKg) || 0);
    setSoldKg(Number(r.soldKg) || 0);
    setFreeKg(Number(r.freeKg) || 0);
    setBaglogCount(Number(r.baglogCount) || 0);
    setNotes(r.notes || '');
    setProdModalOpen(true);
  };

  const openNewBaglog = () => {
    setEditingBaglog(null);
    setBatchCode(`BL-${today.replace(/-/g, '').slice(2, 6)}`);
    setBCycleId(resolveCycleForDate(today, cycles, cycles[0]?.code || 'SIKLUS_1'));
    setBQty(1000);
    setBWeightKg(1.2);
    setBPotentialKg(400);
    setBDate(today);
    setBStatus('Aktif');
    setBaglogModalOpen(true);
  };

  const openEditBaglog = (b: BaglogBatch) => {
    setEditingBaglog(b);
    setBatchCode(b.batchCode);
    setBCycleId(b.cycleId || cycles[0]?.code || 'SIKLUS_1');
    setBQty(Number(b.quantity) || 0);
    setBWeightKg(Number(b.weightPerBaglogKg) || 1);
    setBPotentialKg(Number(b.potentialHarvestKg) || 0);
    setBDate(b.entryDate);
    setBStatus(b.status || 'Aktif');
    setBaglogModalOpen(true);
  };

  const handleSaveProd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userAccount) return;
    setBusy(true);
    try {
      if (editingProd) {
        await updateDoc(tenantDoc(userAccount, 'production', editingProd.id), {
          date,
          cycleId,
          harvestKg: Number(harvestKg) || 0,
          soldKg: Number(soldKg) || 0,
          freeKg: Number(freeKg) || 0,
          baglogCount: Number(baglogCount) || 0,
          notes,
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog({
          user: userAccount,
          actionType: 'Edit Produksi',
          module: 'production',
          targetId: editingProd.id,
          afterSummary: `${date} · Panen ${harvestKg} KG`,
          description: `Memperbarui catatan panen tanggal ${date} (${harvestKg} KG).`,
        });
        pushToast('success', 'Data panen diperbarui');
      } else {
        const id = makeId('prd');
        await setDoc(tenantDoc(userAccount, 'production', id), {
          date,
          cycleId,
          harvestKg: Number(harvestKg) || 0,
          soldKg: Number(soldKg) || 0,
          freeKg: Number(freeKg) || 0,
          baglogCount: Number(baglogCount) || 0,
          notes,
          createdBy: userAccount.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog({
          user: userAccount,
          actionType: 'Input Produksi',
          module: 'production',
          targetId: id,
          afterSummary: `${date} · Panen ${harvestKg} KG`,
          description: `Mencatat panen harian tanggal ${date} sebesar ${harvestKg} KG (${cycleId}).`,
        });
        pushToast('success', 'Data panen tersimpan');
      }
      setProdModalOpen(false);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menyimpan produksi', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveBaglog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userAccount) return;
    setBusy(true);
    try {
      if (editingBaglog) {
        await updateDoc(tenantDoc(userAccount, 'baglogs', editingBaglog.id), {
          batchCode,
          cycleId: bCycleId,
          quantity: Number(bQty) || 0,
          weightPerBaglogKg: Number(bWeightKg) || 1,
          potentialHarvestKg: Number(bPotentialKg) || 0,
          entryDate: bDate,
          status: bStatus,
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog({
          user: userAccount,
          actionType: 'Edit Batch Baglog',
          module: 'production',
          targetId: editingBaglog.id,
          afterSummary: `${batchCode} · ${bQty} baglog`,
          description: `Memperbarui batch baglog ${batchCode}.`,
        });
        pushToast('success', 'Batch baglog diperbarui');
      } else {
        const id = makeId('bag');
        await setDoc(tenantDoc(userAccount, 'baglogs', id), {
          batchCode,
          cycleId: bCycleId,
          quantity: Number(bQty) || 0,
          weightPerBaglogKg: Number(bWeightKg) || 1,
          potentialHarvestKg: Number(bPotentialKg) || 0,
          entryDate: bDate,
          status: bStatus,
          createdBy: userAccount.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog({
          user: userAccount,
          actionType: 'Tambah Batch Baglog',
          module: 'production',
          targetId: id,
          afterSummary: `${batchCode} · ${bQty} baglog`,
          description: `Menambahkan batch baglog ${batchCode} sebanyak ${bQty} unit.`,
        });
        pushToast('success', 'Batch baglog tersimpan');
      }
      setBaglogModalOpen(false);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menyimpan baglog', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteProd = async () => {
    if (!deleteTarget || !userAccount) return;
    setBusy(true);
    try {
      await deleteDoc(tenantDoc(userAccount, 'production', deleteTarget.id));
      await writeAuditLog({
        user: userAccount,
        actionType: 'Hapus Produksi',
        module: 'production',
        targetId: deleteTarget.id,
        description: `Menghapus catatan produksi ${deleteTarget.date}.`,
      });
      setDeleteTarget(null);
      pushToast('success', 'Catatan produksi dihapus');
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menghapus catatan produksi', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteBaglog = async () => {
    if (!deleteBaglogTarget || !userAccount) return;
    setBusy(true);
    try {
      await deleteDoc(tenantDoc(userAccount, 'baglogs', deleteBaglogTarget.id));
      await writeAuditLog({
        user: userAccount,
        actionType: 'Hapus Batch Baglog',
        module: 'production',
        targetId: deleteBaglogTarget.id,
        description: `Menghapus batch baglog ${deleteBaglogTarget.batchCode}.`,
      });
      setDeleteBaglogTarget(null);
      pushToast('success', 'Batch baglog dihapus');
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menghapus batch baglog', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <MasterSyncStrip section="Operasional" compact />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Total Hasil Panen"
          value={`${formatNumber(totalHarvest, 2)} KG`}
          subtext={`Terjual (Sinkron): ${formatNumber(totalSold, 1)} KG · Gratis: ${formatNumber(totalFree, 1)} KG`}
          tone="positive"
        />
        <StatCard
          label="Stok Jamur Tersedia"
          value={`${formatNumber(availableStock, 2)} KG`}
          subtext={
            inventory.stockDeficitKg > 0
              ? `Penjualan melebihi panen -${formatNumber(inventory.stockDeficitKg, 2)} KG`
              : `Panen − penjualan & gratis (${formatNumber(inventory.salesModuleTiramoKg, 1)} KG dr Data Penjualan)`
          }
          tone={inventory.stockDeficitKg > 0 ? 'warning' : 'neutral'}
        />
        <StatCard
          label="Produktivitas Baglog"
          value={`${formatNumber(harvestPerBaglog, 3)} KG/log`}
          subtext={`${activeBaglogCount.toLocaleString('id-ID')} baglog · Kualitas: ${baglogQuality}`}
          tone="gold"
        />
        <StatCard
          label="Realisasi vs Potensi"
          value={`${formatNumber(realizationPct, 1)}%`}
          subtext={`Potensi: ${formatNumber(potentialHarvest, 1)} KG`}
        />
      </div>

      {/* Controls */}
      <div className="ios-glass-card border border-[#DCE5DE] dark:border-[#1E3D31] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-[#EDF2EE]/80 dark:bg-[#122A21]/80">
          {(
            [
              { id: 'harian', label: 'Harian' },
              { id: 'mingguan', label: 'Mingguan' },
              { id: 'bulanan', label: 'Bulanan' },
              { id: 'siklus', label: 'Per Siklus' },
              { id: 'baglog', label: 'Batch & Produktivitas Baglog' },
            ] as const
          ).map((t) => {
            const active = reportTab === t.id;
            return (
              <motion.button
                key={t.id}
                type="button"
                whileTap={{ scale: 0.96 }}
                transition={IOS_SPRING_SNAPPY}
                onClick={() => setReportTab(t.id)}
                className={`relative px-3 py-1.5 rounded-lg text-xs font-medium ${
                  active ? 'text-[#0C3B2E] dark:text-[#6D9773]' : 'text-[#4A6357] dark:text-[#98B4A6]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="prod-tab-pill"
                    transition={IOS_SPRING_SNAPPY}
                    className="absolute inset-0 rounded-lg bg-white dark:bg-[#0D1F18] shadow-xs"
                  />
                )}
                <span className="relative z-10">{t.label}</span>
              </motion.button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SearchableSelect
            ariaLabel="Filter siklus produksi"
            value={cycleFilter}
            onChange={(v) => setCycleFilter(v)}
            searchPlaceholder="Cari siklus..."
            options={[
              { value: '', label: 'Semua Siklus' },
              ...cycles.map((c) => ({ value: c.code, label: c.label, keywords: c.code })),
            ]}
            className="px-3 py-2 text-xs rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] min-w-[160px]"
          />
          {canExport && (
            <>
              <button
                type="button"
                onClick={() =>
                  exportRowsToExcel({
                    fileName: 'Produksi_Baglog_Tiramo.xlsx',
                    sheetName: 'Produksi',
                    columns: [
                      { key: 'date', header: 'Tanggal', width: 14 },
                      { key: 'cycleId', header: 'Siklus', width: 14 },
                      { key: 'harvestKg', header: 'Panen (KG)', width: 14, isNumber: true },
                      { key: 'effectiveSoldKg', header: 'Terjual Sinkron (KG)', width: 18, isNumber: true },
                      { key: 'effectiveFreeKg', header: 'Gratis (KG)', width: 14, isNumber: true },
                      { key: 'cumStock', header: 'Stok Kumulatif (KG)', width: 18, isNumber: true },
                      { key: 'baglogCount', header: 'Jumlah Baglog', width: 16, isNumber: true },
                      { key: 'cumPerBaglog', header: 'Panen Kumulatif/Baglog', width: 22, isNumber: true },
                    ],
                    rows: enrichedProd as unknown as Record<string, unknown>[],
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
                      title: 'Laporan Produksi & Produktivitas Baglog',
                      periodLabel: cycleFilter || 'Semua Siklus',
                      settings,
                      user: userAccount,
                      headers: ['Tanggal', 'Siklus', 'Panen KG', 'Terjual KG', 'Gratis KG', 'Stok KG', 'Baglog'],
                      rows: enrichedProd.map((p) => [
                        p.date,
                        p.cycleId,
                        formatNumber(p.harvestKg, 2),
                        formatNumber(p.effectiveSoldKg, 2),
                        formatNumber(p.effectiveFreeKg, 2),
                        formatNumber(p.cumStock, 2),
                        p.baglogCount,
                      ]),
                      totalsLine: `Total Panen: ${formatNumber(totalHarvest, 2)} KG | Terjual: ${formatNumber(totalSold, 2)} KG | Stok Tersedia: ${formatNumber(availableStock, 2)} KG`,
                      fileName: 'Laporan_Produksi_Tiramo.pdf',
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
          {canCreate && (
            <>
              <button
                type="button"
                onClick={openNewBaglog}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#0C3B2E] dark:border-[#6D9773] text-xs font-semibold"
              >
                <Plus className="w-3.5 h-3.5" />
                Batch Baglog
              </button>
              <button
                type="button"
                onClick={openNewProd}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold"
              >
                <Plus className="w-4 h-4" />
                Input Panen Harian
              </button>
            </>
          )}
        </div>
      </div>

      {reportTab === 'harian' && (
        <DataTable
          data={enrichedProd}
          searchPlaceholder="Cari tanggal, siklus, keterangan..."
          searchFilter={(r, q) =>
            [r.date, r.cycleId, r.notes].filter(Boolean).some((v) => String(v).toLowerCase().includes(q))
          }
          sortOptions={[
            { key: 'date', label: 'Tanggal Panen', defaultDirection: 'desc', getValue: (r) => r.date },
            { key: 'cyc', label: 'Siklus Produksi', getValue: (r) => r.cycleId },
            { key: 'harv', label: 'Hasil Panen (KG)', defaultDirection: 'desc', getValue: (r) => Number(r.harvestKg) || 0 },
            { key: 'sold', label: 'Terjual (KG)', defaultDirection: 'desc', getValue: (r) => r.effectiveSoldKg },
            { key: 'free', label: 'Gratis (KG)', defaultDirection: 'desc', getValue: (r) => r.effectiveFreeKg },
            { key: 'stk', label: 'Stok Kumulatif (KG)', defaultDirection: 'desc', getValue: (r) => r.cumStock },
            { key: 'bag', label: 'Jumlah Baglog', defaultDirection: 'desc', getValue: (r) => Number(r.baglogCount) || 0 },
            { key: 'cpb', label: 'Kumulatif / Baglog', defaultDirection: 'desc', getValue: (r) => r.cumPerBaglog },
            { key: 'notes', label: 'Keterangan', getValue: (r) => r.notes || '' },
          ]}
          columns={[
            { key: 'date', header: 'Tanggal', sortValue: (r) => r.date, defaultSortDirection: 'desc', render: (r) => <span className="tabular-nums text-xs">{r.date}</span> },
            { key: 'cyc', header: 'Siklus', sortValue: (r) => r.cycleId, render: (r) => <span className="text-xs font-medium">{r.cycleId}</span> },
            { key: 'harv', header: 'Panen (KG)', align: 'right', sortValue: (r) => Number(r.harvestKg) || 0, defaultSortDirection: 'desc', render: (r) => <span className="font-semibold">{formatNumber(r.harvestKg, 2)}</span> },
            {
              key: 'sold',
              header: 'Terjual (KG)',
              align: 'right',
              sortValue: (r) => r.effectiveSoldKg,
              defaultSortDirection: 'desc',
              render: (r) => (
                <span>
                  {formatNumber(r.effectiveSoldKg, 2)}
                  {r.soldSource === 'sales' && r.effectiveSoldKg > 0 && (
                    <span className="ml-1 text-[10px] text-[#0C3B2E] dark:text-[#6D9773]">· Penjualan</span>
                  )}
                </span>
              ),
            },
            {
              key: 'free',
              header: 'Gratis (KG)',
              align: 'right',
              sortValue: (r) => r.effectiveFreeKg,
              defaultSortDirection: 'desc',
              render: (r) => (
                <span>
                  {formatNumber(r.effectiveFreeKg, 2)}
                  {r.freeSource === 'sales' && r.effectiveFreeKg > 0 && (
                    <span className="ml-1 text-[10px] text-[#BB8A52]">· Penjualan</span>
                  )}
                </span>
              ),
            },
            { key: 'stk', header: 'Stok Kumulatif', align: 'right', sortValue: (r) => r.cumStock, defaultSortDirection: 'desc', render: (r) => <span className="font-semibold">{formatNumber(r.cumStock, 2)}</span> },
            { key: 'bag', header: 'Baglog', align: 'right', sortValue: (r) => Number(r.baglogCount) || 0, defaultSortDirection: 'desc', render: (r) => <span>{r.baglogCount.toLocaleString('id-ID')}</span> },
            { key: 'cpb', header: 'Kumulatif / Baglog', align: 'right', sortValue: (r) => r.cumPerBaglog, defaultSortDirection: 'desc', render: (r) => <span>{formatNumber(r.cumPerBaglog, 3)} KG</span> },
            { key: 'notes', header: 'Keterangan', sortValue: (r) => r.notes || '', render: (r) => <span className="text-xs text-[#4A6357] dark:text-[#98B4A6]">{r.notes || '-'}</span> },
            ...(canEdit || canDelete
              ? [
                  {
                    key: 'del',
                    header: 'Aksi',
                    align: 'right' as const,
                    render: (r: ProductionRecord) => (
                      <div className="inline-flex items-center gap-1">
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openEditProd(r)}
                            title="Edit"
                            className="p-1.5 rounded-lg hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(r)}
                            title="Hapus"
                            className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ),
                  },
                ]
              : []),
          ]}
        />
      )}

      {(reportTab === 'mingguan' || reportTab === 'bulanan' || reportTab === 'siklus') && (
        <div className="ios-glass-card rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-[#DCE5DE] dark:border-[#1E3D31] flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-[#10241C] dark:text-[#ECF3EE]">
              Rekap Produksi ({reportTab === 'mingguan' ? 'Mingguan' : reportTab === 'bulanan' ? 'Bulanan' : 'Per Siklus'})
            </h3>
            <TableSortBar
              sortOptions={groupSortOptions}
              sortKey={groupSortKey}
              sortDirection={groupSortDir}
              onChangeSort={(k, d) => {
                setGroupSortKey(k);
                setGroupSortDir(d);
              }}
            />
          </div>
          <table className="w-full text-xs">
            <thead className="bg-[#EDF2EE] dark:bg-[#122A21] text-[#4A6357] dark:text-[#98B4A6]">
              <tr>
                <th className="px-4 py-3 text-left">Periode / Kelompok</th>
                <th className="px-4 py-3 text-right">Jumlah Catatan</th>
                <th className="px-4 py-3 text-right">Total Panen (KG)</th>
                <th className="px-4 py-3 text-right">Volume Terjual (KG)</th>
                <th className="px-4 py-3 text-right">Volume Gratis (KG)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31]">
              {sortedGroupedReport.map((g) => (
                <tr key={g.period}>
                  <td className="px-4 py-2.5 font-medium">{g.period}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{g.entries}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums font-semibold">{formatNumber(g.harvest, 2)} KG</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{formatNumber(g.sold, 2)} KG</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{formatNumber(g.free, 2)} KG</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {reportTab === 'baglog' && (
        <DataTable
          data={filteredBaglogs}
          searchPlaceholder="Cari kode batch baglog..."
          searchFilter={(r, q) => [r.batchCode, r.cycleId, r.status].some((v) => String(v).toLowerCase().includes(q))}
          sortOptions={[
            { key: 'code', label: 'Kode Batch', getValue: (r) => r.batchCode },
            { key: 'date', label: 'Tanggal Masuk', defaultDirection: 'desc', getValue: (r) => r.entryDate },
            { key: 'cyc', label: 'Siklus', getValue: (r) => r.cycleId },
            { key: 'qty', label: 'Jumlah Baglog', defaultDirection: 'desc', getValue: (r) => Number(r.quantity) || 0 },
            { key: 'wt', label: 'Berat / Baglog (KG)', defaultDirection: 'desc', getValue: (r) => Number(r.weightPerBaglogKg) || 0 },
            { key: 'pot', label: 'Potensi Panen (KG)', defaultDirection: 'desc', getValue: (r) => Number(r.potentialHarvestKg) || 0 },
            { key: 'st', label: 'Status Batch', getValue: (r) => r.status },
          ]}
          columns={[
            { key: 'code', header: 'Kode Batch', sortValue: (r) => r.batchCode, render: (r) => <span className="tabular-nums text-xs font-semibold">{r.batchCode}</span> },
            { key: 'date', header: 'Tgl Masuk', sortValue: (r) => r.entryDate, defaultSortDirection: 'desc', render: (r) => <span className="tabular-nums text-xs">{r.entryDate}</span> },
            { key: 'cyc', header: 'Siklus', sortValue: (r) => r.cycleId, render: (r) => <span className="text-xs">{r.cycleId}</span> },
            { key: 'qty', header: 'Jumlah Baglog', align: 'right', sortValue: (r) => Number(r.quantity) || 0, defaultSortDirection: 'desc', render: (r) => <span>{r.quantity.toLocaleString('id-ID')}</span> },
            { key: 'wt', header: 'Berat / Baglog', align: 'right', sortValue: (r) => Number(r.weightPerBaglogKg) || 0, defaultSortDirection: 'desc', render: (r) => <span>{formatNumber(r.weightPerBaglogKg, 2)} KG</span> },
            { key: 'pot', header: 'Potensi Panen', align: 'right', sortValue: (r) => Number(r.potentialHarvestKg) || 0, defaultSortDirection: 'desc', render: (r) => <span className="font-semibold">{formatNumber(r.potentialHarvestKg, 1)} KG</span> },
            { key: 'st', header: 'Status', sortValue: (r) => r.status, render: (r) => <span className="text-xs">{r.status}</span> },
            ...(canEdit || canDelete
              ? [
                  {
                    key: 'actions',
                    header: 'Aksi',
                    align: 'right' as const,
                    render: (r: BaglogBatch) => (
                      <div className="inline-flex items-center gap-1">
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openEditBaglog(r)}
                            title="Edit Batch"
                            className="p-1.5 rounded-lg hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => setDeleteBaglogTarget(r)}
                            title="Hapus Batch"
                            className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ),
                  },
                ]
              : []),
          ]}
        />
      )}

      {/* Production Input Modal */}
      <Modal
        open={prodModalOpen}
        onClose={() => setProdModalOpen(false)}
        title={editingProd ? 'Edit Hasil Panen Harian' : 'Input Hasil Panen Harian'}
      >
        <form onSubmit={handleSaveProd} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Tanggal Panen</label>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => {
                  const nextDate = e.target.value;
                  setDate(nextDate);
                  if (!editingProd) {
                    setCycleId((prev) => resolveCycleForDate(nextDate, cycles, prev));
                  }
                }}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Siklus Produksi</label>
              <SearchableSelect
                ariaLabel="Siklus Produksi"
                value={cycleId}
                onChange={(v) => setCycleId(v)}
                searchPlaceholder="Cari siklus..."
                options={getActiveCyclesList(cycles, cycleId).map((c) => ({
                  value: c.code,
                  label: c.label,
                  keywords: c.code,
                }))}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Hasil Panen (KG)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={harvestKg}
                onChange={(e) => setHarvestKg(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Terjual (KG)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={soldKg}
                onChange={(e) => setSoldKg(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Gratis (KG)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={freeKg}
                onChange={(e) => setFreeKg(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Jumlah Baglog</label>
              <input
                type="number"
                min="0"
                required
                value={baglogCount}
                onChange={(e) => setBaglogCount(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Keterangan</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
            />
          </div>
          <div className="p-3 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] text-xs text-[#4A6357] dark:text-[#98B4A6]">
            {salesOnSelectedDateKg > 0 ? (
              <span>
                Tercatat di Data Penjualan pada {date} ({cycleId}):{' '}
                <strong className="text-[#0C3B2E] dark:text-[#6D9773] tabular-nums">
                  {formatNumber(salesOnSelectedDateKg, 2)} KG
                </strong>{' '}
                — otomatis tersinkron ke Stok &amp; Dashboard.
              </span>
            ) : (
              <span>
                Penjualan yang dicatat di menu Data Penjualan / Transaksi otomatis tersinkron ke Stok &amp; Dashboard.
              </span>
            )}
          </div>
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setProdModalOpen(false)} className="px-4 py-2 rounded-xl border text-sm">
              Batal
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-sm font-semibold"
            >
              {busy ? 'Menyimpan...' : 'Simpan Panen'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Baglog Batch Modal */}
      <Modal
        open={baglogModalOpen}
        onClose={() => setBaglogModalOpen(false)}
        title={editingBaglog ? 'Edit Batch Baglog' : 'Tambah Batch Baglog'}
      >
        <form onSubmit={handleSaveBaglog} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Kode Batch</label>
              <input
                type="text"
                required
                value={batchCode}
                onChange={(e) => setBatchCode(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Tanggal Masuk</label>
              <input
                type="date"
                required
                value={bDate}
                onChange={(e) => {
                  const nextDate = e.target.value;
                  setBDate(nextDate);
                  if (!editingBaglog) {
                    setBCycleId((prev) => resolveCycleForDate(nextDate, cycles, prev));
                  }
                }}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Siklus</label>
              <SearchableSelect
                ariaLabel="Siklus batch baglog"
                value={bCycleId}
                onChange={(v) => setBCycleId(v)}
                searchPlaceholder="Cari siklus..."
                options={getActiveCyclesList(cycles, bCycleId).map((c) => ({
                  value: c.code,
                  label: c.label,
                  keywords: c.code,
                }))}
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Jumlah Baglog</label>
              <input
                type="number"
                min="1"
                required
                value={bQty}
                onChange={(e) => {
                  const q = Number(e.target.value);
                  setBQty(q);
                  setBPotentialKg(Math.round(q * 0.4));
                }}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Berat/Baglog (KG)</label>
              <input
                type="number"
                step="0.1"
                value={bWeightKg}
                onChange={(e) => setBWeightKg(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Potensi Panen (KG)</label>
              <input
                type="number"
                step="0.1"
                value={bPotentialKg}
                onChange={(e) => setBPotentialKg(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Status</label>
              <SearchableSelect
                ariaLabel="Status batch baglog"
                value={bStatus}
                onChange={(v) => setBStatus(v)}
                searchPlaceholder="Cari status..."
                options={['Aktif', 'Inkubasi', 'Selesai']}
              />
            </div>
          </div>
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setBaglogModalOpen(false)} className="px-4 py-2 rounded-xl border text-sm">
              Batal
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-sm font-semibold"
            >
              {busy ? 'Menyimpan...' : 'Simpan Batch'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteProd}
        title="Hapus Catatan Produksi?"
        message={`Catatan panen tanggal ${deleteTarget?.date} akan dihapus.`}
        confirmLabel="Hapus"
        danger
        loading={busy}
      />

      <ConfirmModal
        open={Boolean(deleteBaglogTarget)}
        onClose={() => setDeleteBaglogTarget(null)}
        onConfirm={handleDeleteBaglog}
        title="Hapus Batch Baglog?"
        message={`Batch baglog ${deleteBaglogTarget?.batchCode} akan dihapus.`}
        confirmLabel="Hapus"
        danger
        loading={busy}
      />
    </div>
  );
}
