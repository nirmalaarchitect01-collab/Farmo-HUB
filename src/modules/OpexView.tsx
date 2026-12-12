import { useMemo, useState } from 'react';
import { Download, Edit3, Plus, Trash2 } from 'lucide-react';
import { deleteDoc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { useApp } from '../context/AppContext';
import { tenantDoc } from '../lib/tenantDb';
import { allocateOpexToInvestors, formatIDR, toIDR } from '../lib/accountingEngine';
import { exportRowsToExcel, exportTableToPdf } from '../lib/excelPdf';
import {
  getActiveCyclesList,
  getActiveMasterItems,
  getActiveMasterLabels,
  getProductOwnerOptions,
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
import { OpexRecord } from '../types/ims';

export function OpexView() {
  const {
    userAccount,
    isOverviewReadOnly,
    opex,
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

  const canCreate = !isOverviewReadOnly && hasUserPermission(userAccount, 'opex', 'create');
  const canEdit = !isOverviewReadOnly && hasUserPermission(userAccount, 'opex', 'edit');
  const canDelete = !isOverviewReadOnly && hasUserPermission(userAccount, 'opex', 'delete');
  const canExport = hasUserPermission(userAccount, 'opex', 'export');

  const today = new Date().toISOString().slice(0, 10);
  const [catFilter, setCatFilter] = useState('');
  const [cycleFilter, setCycleFilter] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editingOpex, setEditingOpex] = useState<OpexRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<OpexRecord | null>(null);
  const [busy, setBusy] = useState(false);

  const [date, setDate] = useState(today);
  const [category, setCategory] = useState('Operasional');
  const [item, setItem] = useState('');
  const [description, setDescription] = useState('');
  const [quantity, setQuantity] = useState<number>(1);
  const [unit, setUnit] = useState('Unit');
  const [unitPrice, setUnitPrice] = useState<number>(0);
  const [ownerBearer, setOwnerBearer] = useState('Tiramo Farm');
  const [vendorName, setVendorName] = useState('');
  const [allocationScheme, setAllocationScheme] = useState<'Merata' | 'Bobot Baglog' | 'Khusus'>('Merata');
  const [cycleId, setCycleId] = useState(cycles[0]?.code || 'SIKLUS_1');
  const [paymentMethod, setPaymentMethod] = useState('Tunai');

  const filtered = useMemo(() => {
    return opex.filter((o) => {
      if (catFilter && o.category !== catFilter) return false;
      if (cycleFilter && o.cycleId !== cycleFilter) return false;
      return true;
    });
  }, [opex, catFilter, cycleFilter]);

  const alloc = useMemo(() => allocateOpexToInvestors(filtered, investors), [filtered, investors]);
  const activeInvestors = useMemo(() => investors.filter((i) => i.active), [investors]);

  const [catSortKey, setCatSortKey] = useState('');
  const [catSortDir, setCatSortDir] = useState<SortDirection>('desc');
  const [invSortKey, setInvSortKey] = useState('');
  const [invSortDir, setInvSortDir] = useState<SortDirection>('desc');

  const txById = useMemo(() => new Map(transactions.map((t) => [t.id, t])), [transactions]);

  const byCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const o of filtered) {
      map.set(o.category, (map.get(o.category) || 0) + toIDR(o.total));
    }
    return Array.from(map.entries()).map(([category, total]) => ({ category, total }));
  }, [filtered]);

  const catSortOptions = useMemo<SortOption<{ category: string; total: number }>[]>(
    () => [
      { key: 'category', label: 'Kategori', getValue: (r) => r.category },
      { key: 'total', label: 'Total Biaya', defaultDirection: 'desc', getValue: (r) => r.total },
    ],
    []
  );

  const sortedByCategory = useMemo(
    () => sortRowsByOption(byCategory, catSortOptions.find((o) => o.key === catSortKey), catSortDir),
    [byCategory, catSortOptions, catSortKey, catSortDir]
  );

  const invSortOptions = useMemo<SortOption<(typeof activeInvestors)[number]>[]>(
    () => [
      { key: 'name', label: 'Investor', getValue: (r) => r.name },
      { key: 'baglogCount', label: 'Baglog', defaultDirection: 'desc', getValue: (r) => Number(r.baglogCount) || 0 },
      { key: 'allocated', label: 'Beban OPEX', defaultDirection: 'desc', getValue: (r) => alloc.perInvestor[r.id] || 0 },
    ],
    [alloc.perInvestor]
  );

  const sortedActiveInvestors = useMemo(
    () => sortRowsByOption(activeInvestors, invSortOptions.find((o) => o.key === invSortKey), invSortDir),
    [activeInvestors, invSortOptions, invSortKey, invSortDir]
  );

  const categories = useMemo(() => {
    const fromMd = getActiveMasterLabels(masterData, 'Kategori OPEX', [
      'Baglog',
      'Operasional',
      'Perawatan',
      'Upah Pekerja',
    ]);
    const fromData = opex.map((o) => o.category).filter(Boolean);
    return mergeWithCurrentOption(Array.from(new Set([...fromMd, ...fromData])), category);
  }, [masterData, opex, category]);

  const activeCycles = useMemo(() => getActiveCyclesList(cycles, cycleId), [cycles, cycleId]);
  const activeVendors = useMemo(() => getActiveMasterItems(vendors, vendorName), [vendors, vendorName]);
  const ownerOptions = useMemo(
    () => getProductOwnerOptions(masterData, investors, ownerBearer),
    [masterData, investors, ownerBearer]
  );
  const paymentMethodOptions = useMemo(
    () =>
      mergeWithCurrentOption(
        getActiveMasterLabels(masterData, 'Metode Pembayaran', ['Tunai', 'Transfer Bank', 'QRIS']),
        paymentMethod
      ),
    [masterData, paymentMethod]
  );

  const computedTotal = toIDR((Number(quantity) || 1) * toIDR(unitPrice));

  const openNewOpex = () => {
    const firstCycle = cycles.find((c) => c.active !== false) || cycles[0];
    const defaultMethod =
      getActiveMasterLabels(masterData, 'Metode Pembayaran', ['Tunai'])[0] || 'Tunai';
    setEditingOpex(null);
    setDate(today);
    setCategory(categories[0] || 'Operasional');
    setItem('');
    setDescription('');
    setQuantity(1);
    setUnit('Unit');
    setUnitPrice(0);
    setOwnerBearer('Tiramo Farm');
    setVendorName('');
    setAllocationScheme('Merata');
    setCycleId(resolveCycleForDate(today, cycles, firstCycle?.code || 'SIKLUS_1'));
    setPaymentMethod(defaultMethod);
    setFormOpen(true);
  };

  const openEditOpex = (o: OpexRecord) => {
    const linkedTrx = o.transactionId ? transactions.find((t) => t.id === o.transactionId) : undefined;
    setEditingOpex(o);
    setDate(o.date);
    setCategory(o.category);
    setItem(o.item);
    setDescription(o.description || '');
    setQuantity(Number(o.quantity) || 1);
    setUnit(o.unit || 'Unit');
    setUnitPrice(toIDR(o.unitPrice || o.total));
    setOwnerBearer(o.ownerBearer || 'Tiramo Farm');
    setVendorName(
      linkedTrx?.counterparty && linkedTrx.counterparty !== (o.ownerBearer || 'Tiramo Farm')
        ? linkedTrx.counterparty
        : ''
    );
    setAllocationScheme(o.allocationScheme || 'Merata');
    setCycleId(o.cycleId || cycles[0]?.code || 'SIKLUS_1');
    setPaymentMethod(linkedTrx?.paymentMethod || 'Tunai');
    setFormOpen(true);
  };

  const handleSaveOpex = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userAccount) return;
    if (computedTotal <= 0) {
      pushToast('warning', 'Total biaya OPEX harus lebih dari Rp 0.');
      return;
    }
    setBusy(true);
    try {
      if (editingOpex) {
        const linkedTrx = editingOpex.transactionId
          ? transactions.find((t) => t.id === editingOpex.transactionId)
          : undefined;
        if (linkedTrx) {
          await updateCentralTransaction(
            linkedTrx,
            {
              date,
              trxType: 'Pengeluaran OPEX',
              category,
              ownerName: ownerBearer,
              counterparty: vendorName.trim() || ownerBearer,
              description: description || item || category,
              item: item || description || category,
              quantity: Number(quantity) || 1,
              unit,
              unitPrice: toIDR(unitPrice),
              total: computedTotal,
              paidAmount: computedTotal,
              paymentStatus: 'Lunas',
              paymentMethod,
              cycleId,
              opexAllocationScheme: allocationScheme,
            },
            userAccount,
            accounts
          );
        } else {
          await updateDoc(tenantDoc(userAccount, 'opex', editingOpex.id), {
            date,
            category,
            item: item || category,
            description,
            quantity: Number(quantity) || 1,
            unit,
            unitPrice: toIDR(unitPrice),
            total: computedTotal,
            ownerBearer,
            allocationScheme,
            cycleId,
            updatedAt: serverTimestamp(),
          });
          await writeAuditLog({
            user: userAccount,
            actionType: 'Edit OPEX',
            module: 'opex',
            targetId: editingOpex.id,
            afterSummary: `${category} · ${item} · ${formatIDR(computedTotal)}`,
            description: `Memperbarui biaya OPEX ${item || category}.`,
          });
        }
        pushToast('success', 'Data OPEX diperbarui');
      } else {
        await createCentralTransaction(
          {
            date,
            trxType: 'Pengeluaran OPEX',
            category,
            ownerName: ownerBearer,
            counterparty: vendorName.trim() || ownerBearer,
            description: description || item || category,
            item: item || description || category,
            quantity: Number(quantity) || 1,
            unit,
            unitPrice: toIDR(unitPrice),
            total: computedTotal,
            paidAmount: computedTotal,
            paymentStatus: 'Lunas',
            paymentMethod,
            cycleId,
            opexAllocationScheme: allocationScheme,
          },
          userAccount,
          accounts
        );
        pushToast('success', 'Biaya OPEX & jurnal otomatis tersimpan');
      }
      setFormOpen(false);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menyimpan OPEX', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteOpex = async () => {
    if (!deleteTarget || !userAccount) return;
    setBusy(true);
    try {
      const linkedTrx = deleteTarget.transactionId
        ? transactions.find((t) => t.id === deleteTarget.transactionId)
        : undefined;
      if (linkedTrx) {
        await deleteCentralTransaction(linkedTrx, userAccount);
      } else {
        await deleteDoc(tenantDoc(userAccount, 'opex', deleteTarget.id));
        await writeAuditLog({
          user: userAccount,
          actionType: 'Hapus OPEX',
          module: 'opex',
          targetId: deleteTarget.id,
          description: `Menghapus catatan OPEX ${deleteTarget.item} (${deleteTarget.date}).`,
        });
      }
      setDeleteTarget(null);
      pushToast('success', 'Catatan OPEX dihapus');
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menghapus OPEX', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <MasterSyncStrip section="Keuangan" compact />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Total Biaya OPEX" value={formatIDR(alloc.totalOpex)} tone="gold" />
        <StatCard label="Total Teralokasi ke Pemodal" value={formatIDR(alloc.totalAllocated)} tone="positive" />
        <StatCard
          label="Kontrol Kesesuaian Alokasi"
          value={alloc.diff === 0 ? 'COCOK (Rp 0)' : formatIDR(alloc.diff)}
          tone={alloc.diff === 0 ? 'positive' : 'warning'}
        />
        <StatCard label="Jumlah Item OPEX" value={`${filtered.length}`} subtext="Terhubung dengan Transaksi" />
      </div>

      {/* Category & Investor Allocation Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="ios-glass-card rounded-2xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Rekap OPEX per Kategori</h3>
            <TableSortBar
              sortOptions={catSortOptions}
              sortKey={catSortKey}
              sortDirection={catSortDir}
              onChangeSort={(k, d) => {
                setCatSortKey(k);
                setCatSortDir(d);
              }}
            />
          </div>
          <table className="w-full text-xs">
            <thead className="bg-[#EDF2EE] dark:bg-[#122A21] text-[#4A6357] dark:text-[#98B4A6]">
              <tr>
                <th className="px-3 py-2 text-left">Kategori</th>
                <th className="px-3 py-2 text-right">Total Biaya</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31]">
              {sortedByCategory.map((c) => (
                <tr key={c.category}>
                  <td className="px-3 py-2 font-medium">{c.category}</td>
                  <td className="px-3 py-2 text-right tabular-nums font-semibold">{formatIDR(c.total)}</td>
                </tr>
              ))}
              {sortedByCategory.length === 0 && (
                <tr>
                  <td colSpan={2} className="px-3 py-4 text-center text-[#4A6357] dark:text-[#98B4A6]">
                    Belum ada catatan OPEX.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="ios-glass-card rounded-2xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">Alokasi OPEX per Investor</h3>
              <p className="text-xs text-[#4A6357] dark:text-[#98B4A6]">
                OPEX Umum dibagi merata · OPEX Baglog dibagi sesuai bobot baglog pemodal.
              </p>
            </div>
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
          <table className="w-full text-xs">
            <thead className="bg-[#EDF2EE] dark:bg-[#122A21] text-[#4A6357] dark:text-[#98B4A6]">
              <tr>
                <th className="px-3 py-2 text-left">Investor</th>
                <th className="px-3 py-2 text-right">Baglog</th>
                <th className="px-3 py-2 text-right">Beban OPEX</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31]">
              {sortedActiveInvestors.map((inv) => (
                <tr key={inv.id}>
                  <td className="px-3 py-2 font-medium">{inv.name}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{inv.baglogCount}</td>
                  <td className="px-3 py-2 text-right tabular-nums font-semibold">
                    {formatIDR(alloc.perInvestor[inv.id] || 0)}
                  </td>
                </tr>
              ))}
              {sortedActiveInvestors.length === 0 && (
                <tr>
                  <td colSpan={3} className="px-3 py-4 text-center text-[#4A6357] dark:text-[#98B4A6]">
                    Tambahkan investor aktif di modul Profit Sharing untuk melihat alokasi.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <DataTable
        data={filtered}
        searchPlaceholder="Cari item, kategori, deskripsi..."
        searchFilter={(r, q) =>
          [r.category, r.item, r.description, r.ownerBearer]
            .filter(Boolean)
            .some((v) => String(v).toLowerCase().includes(q))
        }
        sortOptions={[
          { key: 'date', label: 'Tanggal', defaultDirection: 'desc', getValue: (r) => r.date },
          { key: 'cat', label: 'Kategori OPEX', getValue: (r) => r.category },
          { key: 'cycleId', label: 'Siklus', getValue: (r) => r.cycleId || '' },
          { key: 'item', label: 'Item Pengeluaran', getValue: (r) => r.item },
          { key: 'description', label: 'Deskripsi', getValue: (r) => r.description || '' },
          { key: 'qty', label: 'Kuantitas', defaultDirection: 'desc', getValue: (r) => Number(r.quantity) || 0 },
          { key: 'unit', label: 'Satuan', getValue: (r) => r.unit || '' },
          { key: 'unitPrice', label: 'Harga Satuan', defaultDirection: 'desc', getValue: (r) => toIDR(r.unitPrice || r.total) },
          { key: 'total', label: 'Total Biaya', defaultDirection: 'desc', getValue: (r) => toIDR(r.total) },
          { key: 'alloc', label: 'Skema Alokasi Investor', getValue: (r) => r.allocationScheme },
          { key: 'owner', label: 'Penanggung Biaya', getValue: (r) => r.ownerBearer || 'Tiramo Farm' },
          {
            key: 'vendor',
            label: 'Vendor / Pemasok',
            getValue: (r) => (r.transactionId ? txById.get(r.transactionId)?.counterparty || '' : ''),
          },
          {
            key: 'paymentMethod',
            label: 'Metode Pembayaran',
            getValue: (r) => (r.transactionId ? txById.get(r.transactionId)?.paymentMethod || '' : ''),
          },
        ]}
        headerExtra={
          <div className="flex flex-wrap items-center gap-2">
            <SearchableSelect
              value={catFilter}
              onChange={setCatFilter}
              options={[{ value: '', label: 'Semua Kategori' }, ...categories.map((c) => ({ value: c, label: c }))]}
              ariaLabel="Filter Kategori OPEX"
              className="min-w-[165px]"
            />
            <SearchableSelect
              value={cycleFilter}
              onChange={setCycleFilter}
              options={[{ value: '', label: 'Semua Siklus' }, ...cycles.map((c) => ({ value: c.code, label: c.label }))]}
              ariaLabel="Filter Siklus OPEX"
              className="min-w-[165px]"
            />
            {canExport && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    exportRowsToExcel({
                      fileName: 'Laporan_OPEX_Tiramo.xlsx',
                      sheetName: 'OPEX',
                      columns: [
                        { key: 'date', header: 'Tanggal', width: 14 },
                        { key: 'category', header: 'Kategori', width: 18 },
                        { key: 'item', header: 'Item', width: 24 },
                        { key: 'description', header: 'Deskripsi', width: 28 },
                        { key: 'quantity', header: 'Qty', width: 10, isNumber: true },
                        { key: 'unit', header: 'Satuan', width: 10 },
                        { key: 'unitPrice', header: 'Harga Satuan', width: 16, isCurrency: true },
                        { key: 'total', header: 'Total Biaya', width: 18, isCurrency: true },
                        { key: 'allocationScheme', header: 'Skema Alokasi', width: 16 },
                        { key: 'cycleId', header: 'Siklus', width: 14 },
                      ],
                      rows: filtered as unknown as Record<string, unknown>[],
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
                        title: 'Laporan Biaya Operasional (OPEX)',
                        periodLabel: cycleFilter || 'Semua Siklus',
                        settings,
                        user: userAccount,
                        headers: ['No', 'Tanggal', 'Kategori', 'Item', 'Qty', 'Total', 'Alokasi'],
                        rows: filtered.map((o, idx) => [
                          idx + 1,
                          o.date,
                          o.category,
                          o.item,
                          `${o.quantity || 1} ${o.unit || ''}`,
                          formatIDR(o.total),
                          o.allocationScheme,
                        ]),
                        totalsLine: `Total OPEX: ${formatIDR(alloc.totalOpex)}`,
                        fileName: 'Laporan_OPEX_Tiramo.pdf',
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
                onClick={openNewOpex}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold"
              >
                <Plus className="w-4 h-4" />
                Tambah OPEX
              </button>
            )}
          </div>
        }
        columns={[
          { key: 'no', header: 'No', render: (_, idx) => <span className="tabular-nums text-xs">{idx + 1}</span> },
          { key: 'date', header: 'Tanggal', sortValue: (r) => r.date, defaultSortDirection: 'desc', render: (r) => <span className="tabular-nums text-xs">{r.date}</span> },
          { key: 'cat', header: 'Kategori', sortValue: (r) => r.category, render: (r) => <span className="text-xs font-medium">{r.category}</span> },
          { key: 'item', header: 'Item & Deskripsi', sortValue: (r) => r.item, render: (r) => <span className="text-xs">{r.item}</span> },
          { key: 'qty', header: 'Qty', align: 'right', sortValue: (r) => Number(r.quantity) || 0, defaultSortDirection: 'desc', render: (r) => <span className="text-xs">{r.quantity || 1} {r.unit || ''}</span> },
          { key: 'total', header: 'Total Biaya', align: 'right', sortValue: (r) => toIDR(r.total), defaultSortDirection: 'desc', render: (r) => <span className="font-semibold">{formatIDR(r.total)}</span> },
          { key: 'alloc', header: 'Skema Alokasi', sortValue: (r) => r.allocationScheme, render: (r) => <span className="text-xs text-[#4A6357] dark:text-[#98B4A6]">{r.allocationScheme}</span> },
          { key: 'owner', header: 'Penanggung', sortValue: (r) => r.ownerBearer || 'Tiramo Farm', render: (r) => <span className="text-xs">{r.ownerBearer || 'Tiramo Farm'}</span> },
          ...(canEdit || canDelete
            ? [
                {
                  key: 'actions',
                  header: 'Aksi',
                  align: 'right' as const,
                  render: (r: OpexRecord) => (
                    <div className="inline-flex items-center gap-1">
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => openEditOpex(r)}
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

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingOpex ? 'Edit Biaya OPEX' : 'Tambah Biaya OPEX'}
        subtitle="Tersinkron langsung ke Transaksi Pusat & Jurnal Double-Entry."
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleSaveOpex} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Tanggal</label>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => {
                  const nextDate = e.target.value;
                  setDate(nextDate);
                  if (!editingOpex) {
                    setCycleId((prev) => resolveCycleForDate(nextDate, cycles, prev));
                  }
                }}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Kategori OPEX</label>
              <SearchableSelect
                value={category}
                onChange={(val) => {
                  setCategory(val);
                  if (val.toLowerCase().includes('baglog')) setAllocationScheme('Bobot Baglog');
                }}
                options={categories}
                ariaLabel="Kategori OPEX"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Siklus</label>
              <SearchableSelect
                value={cycleId}
                onChange={setCycleId}
                options={activeCycles.map((c) => ({ value: c.code, label: c.label }))}
                ariaLabel="Siklus OPEX"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Item Pengeluaran *</label>
              <input
                type="text"
                required
                value={item}
                onChange={(e) => setItem(e.target.value)}
                placeholder="Misal: Pembelian Baglog / Listrik"
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Deskripsi</label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Keterangan tambahan"
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Kuantitas</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={quantity}
                onChange={(e) => setQuantity(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Satuan</label>
              <input
                type="text"
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Harga Satuan (Rp)</label>
              <input
                type="number"
                min="0"
                required
                value={unitPrice}
                onChange={(e) => setUnitPrice(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Total Biaya</label>
              <div className="px-3 py-2 text-sm font-bold rounded-xl bg-[#EDF2EE] dark:bg-[#122A21] tabular-nums">
                {formatIDR(computedTotal)}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Skema Alokasi Investor</label>
              <SearchableSelect
                value={allocationScheme}
                onChange={(val) => setAllocationScheme(val as 'Merata' | 'Bobot Baglog' | 'Khusus')}
                options={['Merata', 'Bobot Baglog', 'Khusus']}
                ariaLabel="Skema Alokasi Investor"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Penanggung Biaya</label>
              <input
                list="opex-owners-list"
                value={ownerBearer}
                onChange={(e) => setOwnerBearer(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
              <datalist id="opex-owners-list">
                {ownerOptions.map((owner) => (
                  <option key={owner} value={owner} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Vendor / Pemasok (Opsional)</label>
              <input
                list="opex-vendors-list"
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
              <datalist id="opex-vendors-list">
                {activeVendors.map((v) => (
                  <option key={v.id} value={v.label} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Metode Pembayaran</label>
              <SearchableSelect
                value={paymentMethod}
                onChange={setPaymentMethod}
                options={paymentMethodOptions}
                ariaLabel="Metode Pembayaran OPEX"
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
              {busy ? 'Menyimpan...' : editingOpex ? 'Simpan Perubahan' : 'Simpan OPEX'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteOpex}
        title="Hapus Biaya OPEX?"
        message={`Catatan OPEX "${deleteTarget?.item}" senilai ${formatIDR(deleteTarget?.total)} beserta transaksi terkait akan dihapus.`}
        confirmLabel="Hapus"
        danger
        loading={busy}
      />
    </div>
  );
}
