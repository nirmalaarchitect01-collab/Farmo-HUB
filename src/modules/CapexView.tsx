import { useMemo, useState } from 'react';
import { Calendar, Download, Edit3, Plus, Trash2 } from 'lucide-react';
import { deleteDoc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { useApp } from '../context/AppContext';
import { tenantDoc } from '../lib/tenantDb';
import {
  allocateCapexToInvestors,
  computeDepreciationSchedule,
  formatIDR,
  toIDR,
} from '../lib/accountingEngine';
import { exportRowsToExcel, exportTableToPdf } from '../lib/excelPdf';
import {
  getActiveCyclesList,
  getActiveMasterItems,
  getActiveMasterLabels,
  mergeWithCurrentOption,
  resolveCycleForDate,
} from '../lib/masterOptions';
import { hasUserPermission } from '../lib/rbac';
import {
  createCentralTransaction,
  deleteCentralTransaction,
  updateCentralTransaction,
  writeAuditLog,
} from '../services/firestoreService';
import { SortDirection, SortOption, sortRowsByOption } from '../lib/sorting';
import { ConfirmModal, DataTable, Modal, SearchableSelect, StatCard, TableSortBar, useToast } from '../components/ui/UiPrimitives';
import { MasterSyncStrip } from '../components/ui/MasterSyncStrip';
import { AssetRecord } from '../types/ims';

export function CapexView() {
  const {
    userAccount,
    isOverviewReadOnly,
    capex,
    assets,
    transactions,
    accounts,
    investors,
    vendors,
    cycles,
    masterData,
    settings,
    refreshAllData,
  } = useApp();
  const { pushToast } = useToast();

  const canCreate = !isOverviewReadOnly && hasUserPermission(userAccount, 'capex', 'create');
  const canEdit = !isOverviewReadOnly && hasUserPermission(userAccount, 'capex', 'edit');
  const canDelete = !isOverviewReadOnly && hasUserPermission(userAccount, 'capex', 'delete');
  const canExport = hasUserPermission(userAccount, 'capex', 'export');

  const today = new Date().toISOString().slice(0, 10);
  const [catFilter, setCatFilter] = useState('');
  const [scheduleAsset, setScheduleAsset] = useState<AssetRecord | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editingAsset, setEditingAsset] = useState<AssetRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AssetRecord | null>(null);
  const [busy, setBusy] = useState(false);

  const [acquisitionDate, setAcquisitionDate] = useState(today);
  const [category, setCategory] = useState('Peralatan');
  const [assetName, setAssetName] = useState('');
  const [acquisitionCost, setAcquisitionCost] = useState<number>(0);
  const [usefulLifeMonths, setUsefulLifeMonths] = useState<number>(36);
  const [allocationScheme, setAllocationScheme] = useState<'CAPEX Umum' | 'CAPEX Rak'>('CAPEX Umum');
  const [vendorName, setVendorName] = useState('');
  const [cycleId, setCycleId] = useState(cycles[0]?.code || 'SIKLUS_1');
  const [paymentMethod, setPaymentMethod] = useState('Transfer Bank');

  const filteredCapex = useMemo(() => {
    return capex.filter((c) => !catFilter || c.category === catFilter);
  }, [capex, catFilter]);

  const alloc = useMemo(
    () => allocateCapexToInvestors(filteredCapex, investors),
    [filteredCapex, investors]
  );

  const totalMonthlyDep = useMemo(
    () => filteredCapex.reduce((s, c) => s + toIDR(c.monthlyDepreciation), 0),
    [filteredCapex]
  );

  // Accumulated depreciation computed from acquisitionDate up to today
  const enrichedAssets = useMemo(() => {
    const now = new Date();
    return assets
      .filter((a) => !catFilter || a.category === catFilter)
      .map((a) => {
        const acq = new Date(a.acquisitionDate);
        const monthsElapsed = Math.max(
          0,
          Math.min(
            a.usefulLifeMonths,
            (now.getFullYear() - acq.getFullYear()) * 12 + (now.getMonth() - acq.getMonth()) + 1
          )
        );
        const accumulatedDep = Math.min(toIDR(a.acquisitionCost), monthsElapsed * toIDR(a.monthlyDepreciation));
        const bookValue = Math.max(0, toIDR(a.acquisitionCost) - accumulatedDep);
        return { ...a, monthsElapsed, accumulatedDep, bookValue };
      });
  }, [assets, catFilter]);

  const [invSortKey, setInvSortKey] = useState('');
  const [invSortDir, setInvSortDir] = useState<SortDirection>('desc');

  const capexById = useMemo(() => new Map(capex.map((c) => [c.id, c])), [capex]);
  const txById = useMemo(() => new Map(transactions.map((t) => [t.id, t])), [transactions]);

  const activeInvestors = useMemo(() => investors.filter((i) => i.active), [investors]);
  const invSortOptions = useMemo<SortOption<(typeof activeInvestors)[number]>[]>(
    () => [
      { key: 'name', label: 'Investor', getValue: (r) => r.name },
      { key: 'weight', label: 'Bobot CAPEX (%)', defaultDirection: 'desc', getValue: (r) => Number(r.capexWeightPct) || 0 },
      { key: 'allocated', label: 'Alokasi CAPEX', defaultDirection: 'desc', getValue: (r) => alloc.perInvestor[r.id] || 0 },
    ],
    [alloc.perInvestor]
  );
  const sortedActiveInvestors = useMemo(
    () => sortRowsByOption(activeInvestors, invSortOptions.find((o) => o.key === invSortKey), invSortDir),
    [activeInvestors, invSortOptions, invSortKey, invSortDir]
  );

  const totalBookValue = enrichedAssets.reduce((s, a) => s + a.bookValue, 0);
  const categories = useMemo(() => {
    const fromMd = getActiveMasterLabels(masterData, 'Kategori CAPEX', ['Peralatan', 'Renovasi', 'Rak', 'Tanah']);
    const fromData = capex.map((c) => c.category).filter(Boolean);
    return mergeWithCurrentOption(Array.from(new Set([...fromMd, ...fromData])), category);
  }, [masterData, capex, category]);

  const activeCycles = useMemo(() => getActiveCyclesList(cycles, cycleId), [cycles, cycleId]);
  const activeVendors = useMemo(() => getActiveMasterItems(vendors, vendorName), [vendors, vendorName]);
  const paymentMethodOptions = useMemo(
    () =>
      mergeWithCurrentOption(
        getActiveMasterLabels(masterData, 'Metode Pembayaran', ['Transfer Bank', 'Tunai', 'QRIS']),
        paymentMethod
      ),
    [masterData, paymentMethod]
  );

  const monthlyDepPreview = Math.round(
    toIDR(acquisitionCost) / Math.max(1, Math.round(Number(usefulLifeMonths) || 1))
  );

  const openNewCapex = () => {
    const firstCycle = cycles.find((c) => c.active !== false) || cycles[0];
    const defaultMethod =
      getActiveMasterLabels(masterData, 'Metode Pembayaran', ['Transfer Bank', 'Tunai'])[0] || 'Transfer Bank';
    setEditingAsset(null);
    setAcquisitionDate(today);
    setCategory(categories[0] || 'Peralatan');
    setAssetName('');
    setVendorName('');
    setAcquisitionCost(0);
    setUsefulLifeMonths(36);
    setAllocationScheme('CAPEX Umum');
    setCycleId(resolveCycleForDate(today, cycles, firstCycle?.code || 'SIKLUS_1'));
    setPaymentMethod(defaultMethod);
    setFormOpen(true);
  };

  const openEditAsset = (a: AssetRecord) => {
    const linkedCapex = capex.find((c) => c.id === a.capexId);
    const linkedTrx = linkedCapex?.transactionId
      ? transactions.find((t) => t.id === linkedCapex.transactionId)
      : undefined;
    setEditingAsset(a);
    setAcquisitionDate(a.acquisitionDate);
    setCategory(a.category);
    setAssetName(a.assetName);
    setVendorName(
      linkedTrx?.counterparty && linkedTrx.counterparty !== 'Tiramo Farm' ? linkedTrx.counterparty : ''
    );
    setAcquisitionCost(toIDR(a.acquisitionCost));
    setUsefulLifeMonths(Number(a.usefulLifeMonths) || 36);
    setAllocationScheme(linkedCapex?.allocationScheme || (a.category.toLowerCase().includes('rak') ? 'CAPEX Rak' : 'CAPEX Umum'));
    setCycleId(linkedCapex?.cycleId || cycles[0]?.code || 'SIKLUS_1');
    setPaymentMethod(linkedTrx?.paymentMethod || 'Transfer Bank');
    setFormOpen(true);
  };

  const handleSaveCapex = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userAccount) return;
    const cost = toIDR(acquisitionCost);
    const life = Math.max(1, Math.round(Number(usefulLifeMonths) || 36));
    if (cost <= 0 || !assetName.trim()) {
      pushToast('warning', 'Nama aset dan nilai perolehan harus valid.');
      return;
    }
    setBusy(true);
    try {
      if (editingAsset) {
        const linkedCapex = capex.find((c) => c.id === editingAsset.capexId);
        const linkedTrx = linkedCapex?.transactionId
          ? transactions.find((t) => t.id === linkedCapex.transactionId)
          : undefined;

        if (linkedTrx) {
          await updateCentralTransaction(
            linkedTrx,
            {
              date: acquisitionDate,
              trxType: 'Pengeluaran CAPEX',
              category,
              ownerName: 'Tiramo Farm',
              counterparty: vendorName.trim() || 'Tiramo Farm',
              description: assetName.trim(),
              item: assetName.trim(),
              quantity: 1,
              unit: 'Unit',
              unitPrice: cost,
              total: cost,
              paidAmount: cost,
              paymentStatus: 'Lunas',
              paymentMethod,
              cycleId,
              capexUsefulLifeMonths: life,
              capexAllocationScheme: allocationScheme,
            },
            userAccount,
            accounts
          );
        } else {
          const monthlyDep = Math.round(cost / life);
          await updateDoc(tenantDoc(userAccount, 'assets', editingAsset.id), {
            assetName: assetName.trim(),
            category,
            acquisitionDate,
            acquisitionCost: cost,
            usefulLifeMonths: life,
            monthlyDepreciation: monthlyDep,
            active: true,
            updatedAt: serverTimestamp(),
          });
          if (linkedCapex) {
            await updateDoc(tenantDoc(userAccount, 'capex', linkedCapex.id), {
              date: acquisitionDate,
              category,
              assetName: assetName.trim(),
              unitPrice: cost,
              total: cost,
              usefulLifeMonths: life,
              monthlyDepreciation: monthlyDep,
              allocationScheme,
              cycleId,
              updatedAt: serverTimestamp(),
            });
          }
          await writeAuditLog({
            user: userAccount,
            actionType: 'Edit CAPEX & Aset',
            module: 'capex',
            targetId: editingAsset.id,
            afterSummary: `${assetName.trim()} · ${formatIDR(cost)}`,
            description: `Memperbarui aset CAPEX ${assetName.trim()}.`,
          });
        }
        pushToast('success', 'Data CAPEX & Aset diperbarui');
      } else {
        await createCentralTransaction(
          {
            date: acquisitionDate,
            trxType: 'Pengeluaran CAPEX',
            category,
            ownerName: 'Tiramo Farm',
            counterparty: vendorName.trim() || 'Tiramo Farm',
            description: assetName.trim(),
            item: assetName.trim(),
            quantity: 1,
            unit: 'Unit',
            unitPrice: cost,
            total: cost,
            paidAmount: cost,
            paymentStatus: 'Lunas',
            paymentMethod,
            cycleId,
            capexUsefulLifeMonths: life,
            capexAllocationScheme: allocationScheme,
          },
          userAccount,
          accounts
        );
        pushToast('success', 'Investasi CAPEX & jadwal penyusutan tersimpan');
      }
      setFormOpen(false);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menyimpan CAPEX', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAsset = async () => {
    if (!deleteTarget || !userAccount) return;
    setBusy(true);
    try {
      const linkedCapex = capex.find((c) => c.id === deleteTarget.capexId);
      const linkedTrx = linkedCapex?.transactionId
        ? transactions.find((t) => t.id === linkedCapex.transactionId)
        : undefined;
      if (linkedTrx) {
        await deleteCentralTransaction(linkedTrx, userAccount);
      } else {
        await deleteDoc(tenantDoc(userAccount, 'assets', deleteTarget.id));
        if (linkedCapex) {
          await deleteDoc(tenantDoc(userAccount, 'capex', linkedCapex.id));
        }
        await writeAuditLog({
          user: userAccount,
          actionType: 'Hapus CAPEX & Aset',
          module: 'capex',
          targetId: deleteTarget.id,
          description: `Menghapus aset CAPEX ${deleteTarget.assetName}.`,
        });
      }
      setDeleteTarget(null);
      pushToast('success', 'Aset CAPEX dihapus');
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menghapus aset CAPEX', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <MasterSyncStrip section="Keuangan" compact />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Total Investasi CAPEX" value={formatIDR(alloc.totalCapex)} tone="positive" />
        <StatCard label="Penyusutan per Bulan" value={formatIDR(totalMonthlyDep)} tone="gold" />
        <StatCard label="Total Nilai Buku Aset" value={formatIDR(totalBookValue)} />
        <StatCard
          label="Kontrol Alokasi CAPEX"
          value={alloc.diff === 0 ? 'COCOK (Rp 0)' : formatIDR(alloc.diff)}
          tone={alloc.diff === 0 ? 'positive' : 'warning'}
        />
      </div>

      {/* Investor Allocation Summary */}
      <div className="ios-glass-card rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Alokasi CAPEX per Investor (CAPEX Umum & CAPEX Rak)</h3>
          <TableSortBar
            sortOptions={invSortOptions}
            sortKey={invSortKey}
            sortDirection={invSortDir}
            onChangeSort={(k, d) => {
              setInvSortKey(k);
              setInvSortDir(d);
            }}
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#EDF2EE] dark:bg-[#122A21] text-[#4A6357] dark:text-[#98B4A6]">
              <tr>
                <th className="px-3 py-2 text-left">Investor</th>
                <th className="px-3 py-2 text-right">Bobot CAPEX (%)</th>
                <th className="px-3 py-2 text-right">Alokasi CAPEX</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31]">
              {sortedActiveInvestors.map((inv) => (
                <tr key={inv.id}>
                  <td className="px-3 py-2 font-medium">{inv.name}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{inv.capexWeightPct}%</td>
                  <td className="px-3 py-2 text-right tabular-nums font-semibold">
                    {formatIDR(alloc.perInvestor[inv.id] || 0)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <DataTable
        data={enrichedAssets}
        searchPlaceholder="Cari nama aset atau kategori..."
        searchFilter={(r, q) =>
          [r.assetName, r.category, r.acquisitionDate].some((v) =>
            String(v).toLowerCase().includes(q)
          )
        }
        sortOptions={[
          { key: 'date', label: 'Tanggal Perolehan', defaultDirection: 'desc', getValue: (r) => r.acquisitionDate },
          { key: 'cat', label: 'Kategori CAPEX', getValue: (r) => r.category },
          { key: 'name', label: 'Nama Aset', getValue: (r) => r.assetName },
          { key: 'cost', label: 'Nilai Perolehan', defaultDirection: 'desc', getValue: (r) => toIDR(r.acquisitionCost) },
          { key: 'life', label: 'Umur Ekonomis (Bulan)', defaultDirection: 'desc', getValue: (r) => Number(r.usefulLifeMonths) || 0 },
          { key: 'dep', label: 'Susut / Bulan', defaultDirection: 'desc', getValue: (r) => toIDR(r.monthlyDepreciation) },
          { key: 'acc', label: 'Akumulasi Penyusutan', defaultDirection: 'desc', getValue: (r) => r.accumulatedDep },
          { key: 'book', label: 'Nilai Buku', defaultDirection: 'desc', getValue: (r) => r.bookValue },
          {
            key: 'alloc',
            label: 'Skema Alokasi',
            getValue: (r) => capexById.get(r.capexId)?.allocationScheme || '',
          },
          {
            key: 'cycleId',
            label: 'Siklus',
            getValue: (r) => capexById.get(r.capexId)?.cycleId || '',
          },
          {
            key: 'vendor',
            label: 'Vendor / Pemasok',
            getValue: (r) => {
              const trxId = capexById.get(r.capexId)?.transactionId;
              return trxId ? txById.get(trxId)?.counterparty || '' : '';
            },
          },
          {
            key: 'paymentMethod',
            label: 'Metode Pembayaran',
            getValue: (r) => {
              const trxId = capexById.get(r.capexId)?.transactionId;
              return trxId ? txById.get(trxId)?.paymentMethod || '' : '';
            },
          },
          { key: 'active', label: 'Status Aset', getValue: (r) => Boolean(r.active) },
        ]}
        headerExtra={
          <div className="flex flex-wrap items-center gap-2">
            <SearchableSelect
              value={catFilter}
              onChange={setCatFilter}
              options={[{ value: '', label: 'Semua Kategori' }, ...categories.map((c) => ({ value: c, label: c }))]}
              ariaLabel="Filter Kategori CAPEX"
              className="min-w-[165px]"
            />
            {canExport && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    exportRowsToExcel({
                      fileName: 'Laporan_CAPEX_Aset_Tiramo.xlsx',
                      sheetName: 'CAPEX & Aset',
                      columns: [
                        { key: 'acquisitionDate', header: 'Tanggal Perolehan', width: 16 },
                        { key: 'category', header: 'Kategori', width: 16 },
                        { key: 'assetName', header: 'Nama Aset', width: 26 },
                        { key: 'acquisitionCost', header: 'Nilai Perolehan', width: 18, isCurrency: true },
                        { key: 'usefulLifeMonths', header: 'Umur (Bulan)', width: 14, isNumber: true },
                        { key: 'monthlyDepreciation', header: 'Penyusutan/Bulan', width: 18, isCurrency: true },
                        { key: 'accumulatedDep', header: 'Akumulasi Penyusutan', width: 20, isCurrency: true },
                        { key: 'bookValue', header: 'Nilai Buku', width: 18, isCurrency: true },
                      ],
                      rows: enrichedAssets as unknown as Record<string, unknown>[],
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
                        title: 'Daftar Aset & Penyusutan CAPEX',
                        periodLabel: 'Posisi Saat Ini',
                        settings,
                        user: userAccount,
                        headers: ['Tanggal', 'Kategori', 'Aset', 'Nilai Perolehan', 'Umur (Bln)', 'Susut/Bln', 'Nilai Buku'],
                        rows: enrichedAssets.map((a) => [
                          a.acquisitionDate,
                          a.category,
                          a.assetName,
                          formatIDR(a.acquisitionCost),
                          a.usefulLifeMonths,
                          formatIDR(a.monthlyDepreciation),
                          formatIDR(a.bookValue),
                        ]),
                        totalsLine: `Total Investasi CAPEX: ${formatIDR(alloc.totalCapex)} · Total Nilai Buku: ${formatIDR(totalBookValue)}`,
                        fileName: 'Laporan_CAPEX_Tiramo.pdf',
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
              <button
                type="button"
                onClick={openNewCapex}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold"
              >
                <Plus className="w-4 h-4" />
                Tambah CAPEX / Aset
              </button>
            )}
          </div>
        }
        columns={[
          { key: 'date', header: 'Tanggal', sortValue: (r) => r.acquisitionDate, defaultSortDirection: 'desc', render: (r) => <span className="tabular-nums text-xs">{r.acquisitionDate}</span> },
          { key: 'cat', header: 'Kategori', sortValue: (r) => r.category, render: (r) => <span className="text-xs">{r.category}</span> },
          { key: 'name', header: 'Nama Aset', sortValue: (r) => r.assetName, render: (r) => <span className="text-xs font-medium">{r.assetName}</span> },
          { key: 'cost', header: 'Investasi', align: 'right', sortValue: (r) => toIDR(r.acquisitionCost), defaultSortDirection: 'desc', render: (r) => <span className="font-semibold">{formatIDR(r.acquisitionCost)}</span> },
          { key: 'life', header: 'Umur (Bln)', align: 'right', sortValue: (r) => Number(r.usefulLifeMonths) || 0, defaultSortDirection: 'desc', render: (r) => <span>{r.usefulLifeMonths} bln</span> },
          { key: 'dep', header: 'Susut/Bln', align: 'right', sortValue: (r) => toIDR(r.monthlyDepreciation), defaultSortDirection: 'desc', render: (r) => <span>{formatIDR(r.monthlyDepreciation)}</span> },
          { key: 'acc', header: 'Akum. Susut', align: 'right', sortValue: (r) => r.accumulatedDep, defaultSortDirection: 'desc', render: (r) => <span>{formatIDR(r.accumulatedDep)}</span> },
          { key: 'book', header: 'Nilai Buku', align: 'right', sortValue: (r) => r.bookValue, defaultSortDirection: 'desc', render: (r) => <span className="font-semibold text-[#0C3B2E] dark:text-[#6D9773]">{formatIDR(r.bookValue)}</span> },
          {
            key: 'sched',
            header: 'Aksi',
            align: 'right',
            render: (r) => (
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setScheduleAsset(r)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium text-[#0C3B2E] dark:text-[#6D9773] hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                >
                  <Calendar className="w-3.5 h-3.5" />
                  Jadwal
                </button>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => openEditAsset(r)}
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
        ]}
      />

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingAsset ? 'Edit Aset & Investasi CAPEX' : 'Tambah Investasi CAPEX / Aset'}
        subtitle="Tersinkron langsung ke Transaksi Pusat, Jurnal, dan Jadwal Penyusutan."
        maxWidthClass="max-w-xl"
      >
        <form onSubmit={handleSaveCapex} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Tanggal Perolehan</label>
              <input
                type="date"
                required
                value={acquisitionDate}
                onChange={(e) => {
                  const nextDate = e.target.value;
                  setAcquisitionDate(nextDate);
                  if (!editingAsset) {
                    setCycleId((prev) => resolveCycleForDate(nextDate, cycles, prev));
                  }
                }}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Kategori CAPEX</label>
              <SearchableSelect
                value={category}
                onChange={(val) => {
                  setCategory(val);
                  if (val.toLowerCase().includes('rak')) setAllocationScheme('CAPEX Rak');
                }}
                options={categories}
                ariaLabel="Kategori CAPEX"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Nama Aset / Investasi *</label>
            <input
              type="text"
              required
              value={assetName}
              onChange={(e) => setAssetName(e.target.value)}
              placeholder="Misal: Rak Bambu Kumbung 2 / Mesin Boiler"
              className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Nilai Perolehan (Rp)</label>
              <input
                type="number"
                min="1"
                required
                value={acquisitionCost}
                onChange={(e) => setAcquisitionCost(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Umur Ekonomis (Bulan)</label>
              <input
                type="number"
                min="1"
                max="240"
                required
                value={usefulLifeMonths}
                onChange={(e) => setUsefulLifeMonths(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Susut / Bulan</label>
              <div className="px-3 py-2 text-sm font-bold rounded-xl bg-[#EDF2EE] dark:bg-[#122A21] tabular-nums">
                {formatIDR(monthlyDepPreview)}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Vendor / Pemasok (Opsional)</label>
              <input
                list="capex-vendors-list"
                value={vendorName}
                onChange={(e) => {
                  const val = e.target.value;
                  setVendorName(val);
                  const matched = vendors.find(
                    (v) => v.label.trim().toLowerCase() === val.trim().toLowerCase()
                  );
                  const matchedCat =
                    typeof matched?.extra?.category === 'string' ? matched.extra.category : '';
                  if (matchedCat && categories.includes(matchedCat)) {
                    setCategory(matchedCat);
                  }
                }}
                placeholder="Pilih atau ketik vendor"
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
              <datalist id="capex-vendors-list">
                {activeVendors.map((v) => (
                  <option key={v.id} value={v.label} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Skema Alokasi</label>
              <SearchableSelect
                value={allocationScheme}
                onChange={(val) => setAllocationScheme(val as 'CAPEX Umum' | 'CAPEX Rak')}
                options={['CAPEX Umum', 'CAPEX Rak']}
                ariaLabel="Skema Alokasi CAPEX"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Siklus</label>
              <SearchableSelect
                value={cycleId}
                onChange={setCycleId}
                options={activeCycles.map((c) => ({ value: c.code, label: c.label }))}
                ariaLabel="Siklus CAPEX"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Metode Pembayaran</label>
              <SearchableSelect
                value={paymentMethod}
                onChange={setPaymentMethod}
                options={paymentMethodOptions}
                ariaLabel="Metode Pembayaran CAPEX"
              />
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="px-4 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-sm"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-sm font-semibold disabled:opacity-50"
            >
              {busy ? 'Menyimpan...' : editingAsset ? 'Simpan Perubahan' : 'Simpan CAPEX'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(scheduleAsset)}
        onClose={() => setScheduleAsset(null)}
        title={scheduleAsset ? `Jadwal Penyusutan (Maks. 60 Bulan) — ${scheduleAsset.assetName}` : ''}
        maxWidthClass="max-w-2xl"
      >
        {scheduleAsset && (
          <div className="max-h-96 overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#EDF2EE] dark:bg-[#122A21] sticky top-0">
                <tr>
                  <th className="px-3 py-2 text-left">Bulan Ke-</th>
                  <th className="px-3 py-2 text-right">Beban Penyusutan</th>
                  <th className="px-3 py-2 text-right">Akumulasi</th>
                  <th className="px-3 py-2 text-right">Nilai Buku</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31]">
                {computeDepreciationSchedule(scheduleAsset, 60).map((row) => (
                  <tr key={row.monthIndex}>
                    <td className="px-3 py-2 tabular-nums">Bulan {row.monthIndex}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatIDR(row.depreciation)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatIDR(row.accumulated)}</td>
                    <td className="px-3 py-2 text-right tabular-nums font-semibold">{formatIDR(row.bookValue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteAsset}
        title="Hapus Aset CAPEX?"
        message={`Aset "${deleteTarget?.assetName}" senilai ${formatIDR(deleteTarget?.acquisitionCost)} beserta transaksi terkait akan dihapus.`}
        confirmLabel="Hapus"
        danger
        loading={busy}
      />
    </div>
  );
}
