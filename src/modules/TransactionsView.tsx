import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowRightLeft, Copy, Download, Eye, FileSpreadsheet, FileUp, Plus, Trash2, Edit3 } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { hasUserPermission } from '../lib/rbac';
import { formatIDR, mapTransactionAccounts, toIDR } from '../lib/accountingEngine';
import {
  getActiveCyclesList,
  getActiveMasterItems,
  getActiveMasterLabels,
  getProductOwnerOptions,
  mergeWithCurrentOption,
  resolveCycleForDate,
} from '../lib/masterOptions';
import {
  downloadExcelTemplate,
  exportRowsToExcel,
  exportTableToPdf,
  parseExcelFile,
  ParsedExcelWorkbook,
} from '../lib/excelPdf';
import {
  createCentralTransaction,
  deleteCentralTransaction,
  updateCentralTransaction,
  writeAuditLog,
} from '../services/firestoreService';
import { ConfirmModal, DataTable, Modal, SearchableSelect, StatCard, useToast } from '../components/ui/UiPrimitives';
import { MasterSyncStrip } from '../components/ui/MasterSyncStrip';
import { TransactionRecord, TransactionType } from '../types/ims';

const TRX_TYPES: TransactionType[] = [
  'Penjualan',
  'Penerimaan Modal',
  'Pengeluaran OPEX',
  'Pengeluaran CAPEX',
  'Pembayaran Utang',
  'Penerimaan Piutang',
  'Pengembalian Modal',
  'Pemberian Kasbon',
  'Penyesuaian Rekonsiliasi',
];

export function TransactionsView() {
  const {
    userAccount,
    isOverviewReadOnly,
    transactions,
    accounts,
    masterData,
    cycles,
    products,
    customers,
    vendors,
    investors,
    settings,
    refreshAllData,
  } = useApp();
  const { pushToast } = useToast();

  const canCreate = !isOverviewReadOnly && hasUserPermission(userAccount, 'transactions', 'create');
  const canEdit = !isOverviewReadOnly && hasUserPermission(userAccount, 'transactions', 'edit');
  const canDelete = !isOverviewReadOnly && hasUserPermission(userAccount, 'transactions', 'delete');
  const canExport = hasUserPermission(userAccount, 'transactions', 'export');
  const canImport = !isOverviewReadOnly && hasUserPermission(userAccount, 'transactions', 'import');

  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [cycleFilter, setCycleFilter] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editingTrx, setEditingTrx] = useState<TransactionRecord | null>(null);
  const editingId = editingTrx?.id || null;
  const [detailTrx, setDetailTrx] = useState<TransactionRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TransactionRecord | null>(null);
  const [statusModalTrx, setStatusModalTrx] = useState<TransactionRecord | null>(null);
  const [quickStatus, setQuickStatus] = useState('Lunas');
  const [quickMethod, setQuickMethod] = useState('Tunai');
  const [quickPaid, setQuickPaid] = useState<number>(0);
  const [busy, setBusy] = useState(false);

  // Import Wizard State
  const [importOpen, setImportOpen] = useState(false);
  const [parsedWb, setParsedWb] = useState<ParsedExcelWorkbook | null>(null);
  const [selectedSheetIdx, setSelectedSheetIdx] = useState(0);
  const [colMap, setColMap] = useState<Record<string, string>>({});

  // Form fields
  const today = new Date().toISOString().slice(0, 10);
  const [date, setDate] = useState(today);
  const [trxType, setTrxType] = useState<TransactionType>('Penjualan');
  const [category, setCategory] = useState('Reguler');
  const [ownerName, setOwnerName] = useState('Tiramo Farm');
  const [counterparty, setCounterparty] = useState('');
  const [buyerType, setBuyerType] = useState('Pasar / Pengepul');
  const [saleType, setSaleType] = useState('Reguler');
  const [item, setItem] = useState('Jamur Tiram Putih Segar');
  const [quantity, setQuantity] = useState<number>(1);
  const [unit, setUnit] = useState('KG');
  const [unitPrice, setUnitPrice] = useState<number>(16000);
  const [paidAmount, setPaidAmount] = useState<number>(0);
  const [paymentStatus, setPaymentStatus] = useState('Lunas');
  const [paymentMethod, setPaymentMethod] = useState('Tunai');
  const [cycleId, setCycleId] = useState('SIKLUS_1');
  const [description, setDescription] = useState('');
  const [notes, setNotes] = useState('');
  const [debitCode, setDebitCode] = useState('1101');
  const [creditCode, setCreditCode] = useState('3200');
  const [capexLife, setCapexLife] = useState(36);

  const mdOptions = (group: string, fallback: string[], ensureCurrent?: string) =>
    mergeWithCurrentOption(getActiveMasterLabels(masterData, group, fallback), ensureCurrent);

  const activeCustomers = useMemo(() => getActiveMasterItems(customers, counterparty), [customers, counterparty]);
  const activeVendors = useMemo(() => getActiveMasterItems(vendors, counterparty), [vendors, counterparty]);
  const activeProducts = useMemo(() => getActiveMasterItems(products, item), [products, item]);
  const activeCycles = useMemo(() => getActiveCyclesList(cycles, cycleId), [cycles, cycleId]);
  const ownerOptions = useMemo(
    () => getProductOwnerOptions(masterData, investors, ownerName),
    [masterData, investors, ownerName]
  );

  const categoryOptions = useMemo(() => {
    if (trxType === 'Penjualan') return mdOptions('Jenis Penjualan', ['Reguler', 'Titip Jual', 'Gratis'], category);
    if (trxType === 'Pengeluaran OPEX')
      return mdOptions('Kategori OPEX', ['Baglog', 'Pekerja', 'Operasional', 'Perawatan', 'Upah Pekerja'], category);
    if (trxType === 'Pengeluaran CAPEX')
      return mdOptions('Kategori CAPEX', ['Peralatan', 'Renovasi', 'Rak', 'Pekerja', 'Tanah'], category);
    if (trxType === 'Pembayaran Utang') return ['Utang Usaha', 'Utang Titip Jual'];
    if (trxType === 'Penerimaan Piutang') return ['Piutang Pelanggan', 'Kasbon Pemilik'];
    return ['Modal Investor', 'Operasional', 'Penyesuaian'];
  }, [trxType, masterData, category]);

  const computedTotal = useMemo(() => {
    if (trxType === 'Penjualan' && saleType === 'Gratis') return 0;
    return toIDR((Number(quantity) || 0) * (Number(unitPrice) || 0));
  }, [quantity, unitPrice, trxType, saleType]);

  const previewMapping = useMemo(() => {
    return mapTransactionAccounts(
      {
        trxType,
        category,
        ownerName,
        saleType,
        paymentStatus,
        paymentMethod,
        total: computedTotal,
        paidAmount,
        description: description || `${trxType} - ${category}`,
        debitAccountCode: debitCode,
        creditAccountCode: creditCode,
      },
      accounts,
      masterData
    );
  }, [
    trxType,
    category,
    ownerName,
    saleType,
    paymentStatus,
    paymentMethod,
    computedTotal,
    paidAmount,
    description,
    debitCode,
    creditCode,
    accounts,
    masterData,
  ]);

  const filtered = useMemo(() => {
    return transactions.filter((t) => {
      if (typeFilter && t.trxType !== typeFilter) return false;
      if (statusFilter && t.paymentStatus !== statusFilter) return false;
      if (cycleFilter && t.cycleId !== cycleFilter) return false;
      if (startDate && t.date < startDate) return false;
      if (endDate && t.date > endDate) return false;
      return true;
    });
  }, [transactions, typeFilter, statusFilter, cycleFilter, startDate, endDate]);

  const totalNominal = useMemo(() => filtered.reduce((s, t) => s + toIDR(t.total), 0), [filtered]);
  const paidSalesTiramo = useMemo(
    () =>
      filtered
        .filter(
          (t) =>
            t.trxType === 'Penjualan' &&
            t.saleType !== 'Gratis' &&
            t.saleType !== 'Titip Jual' &&
            (t.ownerName || 'Tiramo Farm') === 'Tiramo Farm' &&
            t.paymentStatus === 'Lunas'
        )
        .reduce((s, t) => s + toIDR(t.total), 0),
    [filtered]
  );
  const validCount = useMemo(
    () => filtered.filter((t) => t.validationStatus === 'Valid').length,
    [filtered]
  );

  const openCreateModal = () => {
    setEditingTrx(null);
    setDate(today);
    setTrxType('Penjualan');
    setCategory('Reguler');
    setOwnerName('Tiramo Farm');
    setCounterparty('');
    setBuyerType('Pasar / Pengepul');
    setSaleType('Reguler');
    setItem('Jamur Tiram Putih Segar');
    setQuantity(1);
    setUnit('KG');
    setUnitPrice(16000);
    setPaidAmount(16000);
    setPaymentStatus('Lunas');
    setPaymentMethod('Tunai');
    setCycleId(resolveCycleForDate(today, cycles, cycles[0]?.code || 'SIKLUS_1'));
    setDescription('');
    setNotes('');
    setFormOpen(true);
  };

  const openEditOrDuplicate = (trx: TransactionRecord, duplicate: boolean) => {
    setEditingTrx(duplicate ? null : trx);
    setDate(duplicate ? today : trx.date);
    setTrxType(trx.trxType as TransactionType);
    setCategory(trx.category);
    setOwnerName(trx.ownerName || 'Tiramo Farm');
    setCounterparty(trx.counterparty || '');
    setBuyerType(trx.buyerType || 'Pasar / Pengepul');
    setSaleType(trx.saleType || 'Reguler');
    setItem(trx.item || '');
    setQuantity(trx.quantity || 1);
    setUnit(trx.unit || 'KG');
    setUnitPrice(trx.unitPrice || trx.total);
    setPaidAmount(trx.paidAmount || 0);
    setPaymentStatus(trx.paymentStatus);
    setPaymentMethod(trx.paymentMethod);
    setCycleId(trx.cycleId || 'SIKLUS_1');
    setDescription(trx.description || '');
    setNotes(trx.notes || '');
    setDebitCode(trx.debitAccountCode);
    setCreditCode(trx.creditAccountCode);
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userAccount) return;
    if (computedTotal <= 0 && !(trxType === 'Penjualan' && saleType === 'Gratis')) {
      pushToast('warning', 'Nominal tidak valid', 'Total transaksi harus lebih dari Rp 0.');
      return;
    }
    setBusy(true);
    try {
      if (editingTrx) {
        const res = await updateCentralTransaction(
          editingTrx,
          {
            date,
            trxType,
            category,
            ownerName,
            counterparty,
            buyerType,
            saleType,
            description: description || `${trxType} - ${category}`,
            item,
            quantity: Number(quantity) || 1,
            unit,
            unitPrice: toIDR(unitPrice),
            total: computedTotal,
            paidAmount: toIDR(paymentStatus === 'Lunas' ? computedTotal : paidAmount),
            paymentStatus,
            paymentMethod,
            notes,
            cycleId,
            capexUsefulLifeMonths: capexLife,
          },
          userAccount,
          accounts
        );
        pushToast(
          'success',
          'Transaksi & data terkait diperbarui',
          res.syncedInvoices > 0
            ? `Jurnal, penjualan & ${res.syncedInvoices} invoice terkait otomatis disinkronkan.`
            : 'Penjualan, jurnal & dashboard otomatis disinkronkan.'
        );
      } else {
        await createCentralTransaction(
          {
            date,
            trxType,
            category,
            ownerName,
            counterparty,
            buyerType,
            saleType,
            description: description || `${trxType} - ${category}`,
            item,
            quantity: Number(quantity) || 1,
            unit,
            unitPrice: toIDR(unitPrice),
            total: computedTotal,
            paidAmount: toIDR(paymentStatus === 'Lunas' ? computedTotal : paidAmount),
            paymentStatus,
            paymentMethod,
            notes,
            cycleId,
            debitAccountCode: debitCode,
            creditAccountCode: creditCode,
            capexUsefulLifeMonths: capexLife,
          },
          userAccount,
          accounts
        );
        pushToast('success', 'Transaksi & Jurnal Otomatis tersimpan');
      }
      setFormOpen(false);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menyimpan transaksi', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget || !userAccount) return;
    setBusy(true);
    try {
      await deleteCentralTransaction(deleteTarget, userAccount);
      pushToast('success', 'Transaksi dihapus', `${deleteTarget.trxNumber} beserta jurnal dan invoice terkait telah disinkronkan.`);
      setDeleteTarget(null);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menghapus transaksi', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const openQuickStatusModal = (trx: TransactionRecord) => {
    setStatusModalTrx(trx);
    setQuickStatus(trx.paymentStatus || 'Lunas');
    setQuickMethod(trx.paymentMethod || 'Tunai');
    setQuickPaid(
      trx.paymentStatus === 'Lunas'
        ? toIDR(trx.total)
        : trx.paymentStatus === 'Sebagian'
        ? toIDR(trx.paidAmount) || Math.round(toIDR(trx.total) / 2)
        : Math.round(toIDR(trx.total) / 2)
    );
  };

  const handleSaveQuickStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!statusModalTrx || !userAccount) return;
    const totalVal = toIDR(statusModalTrx.total);
    if (quickStatus === 'Sebagian' && (toIDR(quickPaid) <= 0 || toIDR(quickPaid) >= totalVal)) {
      pushToast('warning', 'Nominal pembayaran sebagian tidak valid', 'Harus lebih dari Rp 0 dan kurang dari total transaksi.');
      return;
    }
    setBusy(true);
    try {
      const res = await updateCentralTransaction(
        statusModalTrx,
        {
          date: statusModalTrx.date,
          trxType: statusModalTrx.trxType,
          category: statusModalTrx.category,
          ownerName: statusModalTrx.ownerName,
          counterparty: statusModalTrx.counterparty,
          buyerType: statusModalTrx.buyerType,
          saleType: statusModalTrx.saleType,
          description: statusModalTrx.description,
          item: statusModalTrx.item,
          quantity: statusModalTrx.quantity,
          unit: statusModalTrx.unit,
          unitPrice: statusModalTrx.unitPrice,
          total: totalVal,
          paidAmount: quickStatus === 'Lunas' ? totalVal : quickStatus === 'Sebagian' ? toIDR(quickPaid) : 0,
          paymentStatus: quickStatus,
          paymentMethod: quickMethod,
          notes: statusModalTrx.notes,
          cycleId: statusModalTrx.cycleId,
        },
        userAccount,
        accounts
      );
      pushToast(
        'success',
        'Status Pembayaran Diperbarui',
        `${statusModalTrx.trxNumber} menjadi ${quickStatus}${
          res.syncedInvoices > 0 ? ` · ${res.syncedInvoices} invoice, jurnal & dashboard ikut disinkronkan.` : ' · jurnal & dashboard disinkronkan.'
        }`
      );
      setStatusModalTrx(null);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal memperbarui status pembayaran', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleExportExcel = async () => {
    if (!userAccount) return;
    await exportRowsToExcel({
      fileName: `Transaksi_Tiramo_${today}.xlsx`,
      sheetName: 'Transaksi',
      columns: [
        { key: 'trxNumber', header: 'ID Transaksi', width: 20 },
        { key: 'date', header: 'Tanggal', width: 14 },
        { key: 'trxType', header: 'Jenis Transaksi', width: 22 },
        { key: 'category', header: 'Kategori', width: 18 },
        { key: 'ownerName', header: 'Pemilik', width: 18 },
        { key: 'counterparty', header: 'Pelanggan / Vendor', width: 22 },
        { key: 'item', header: 'Produk / Item', width: 24 },
        { key: 'quantity', header: 'Qty', width: 10, isNumber: true },
        { key: 'unit', header: 'Satuan', width: 10 },
        { key: 'unitPrice', header: 'Harga Satuan', width: 16, isCurrency: true },
        { key: 'total', header: 'Total', width: 18, isCurrency: true },
        { key: 'paymentStatus', header: 'Status', width: 14 },
        { key: 'paymentMethod', header: 'Metode', width: 14 },
        { key: 'cycleId', header: 'Siklus', width: 14 },
        { key: 'debitAccountCode', header: 'Akun Debit', width: 12 },
        { key: 'creditAccountCode', header: 'Akun Kredit', width: 12 },
      ],
      rows: filtered as unknown as Record<string, unknown>[],
      summaryRow: { trxNumber: 'TOTAL', total: totalNominal },
    });
    await writeAuditLog({
      user: userAccount,
      actionType: 'Export Excel',
      module: 'transactions',
      description: `Export ${filtered.length} baris transaksi ke Excel.`,
    });
    pushToast('success', 'Export Excel berhasil');
  };

  const handleExportPdf = async () => {
    if (!userAccount) return;
    exportTableToPdf({
      title: 'Laporan Transaksi Keuangan',
      periodLabel: startDate || endDate ? `${startDate || 'Awal'} s.d. ${endDate || 'Sekarang'}` : 'Semua Periode',
      settings,
      user: userAccount,
      headers: ['ID', 'Tanggal', 'Jenis', 'Kategori', 'Pihak', 'Item', 'Total', 'Status', 'Jurnal'],
      rows: filtered.map((t) => [
        t.trxNumber,
        t.date,
        t.trxType,
        t.category,
        t.counterparty || '-',
        t.item || '-',
        formatIDR(t.total),
        t.paymentStatus,
        `${t.debitAccountCode}/${t.creditAccountCode}`,
      ]),
      totalsLine: `Total Transaksi (${filtered.length} baris): ${formatIDR(totalNominal)}`,
      fileName: `Transaksi_Tiramo_${today}.pdf`,
    });
    await writeAuditLog({
      user: userAccount,
      actionType: 'Export PDF',
      module: 'transactions',
      description: `Export ${filtered.length} baris transaksi ke PDF.`,
    });
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const wb = await parseExcelFile(file);
      setParsedWb(wb);
      setSelectedSheetIdx(0);
      const headers = wb.sheets[0]?.headers || [];
      const guess = (keys: string[]) =>
        headers.find((h) => keys.some((k) => h.toLowerCase().includes(k))) || '';
      setColMap({
        date: guess(['tanggal', 'date', 'tgl']),
        trxType: guess(['jenis', 'type']),
        category: guess(['kategori', 'category']),
        ownerName: guess(['pemilik', 'owner']),
        counterparty: guess(['pelanggan', 'vendor', 'pihak', 'customer']),
        item: guess(['produk', 'item', 'deskripsi']),
        quantity: guess(['qty', 'kuantitas', 'volume', 'jumlah']),
        unitPrice: guess(['harga', 'price']),
        total: guess(['total', 'nominal', 'nilai']),
        paymentStatus: guess(['status']),
        paymentMethod: guess(['metode', 'bayar']),
        cycleId: guess(['siklus', 'cycle']),
      });
      setImportOpen(true);
    } catch (err) {
      pushToast('error', 'Gagal membaca file Excel', err instanceof Error ? err.message : undefined);
    }
    e.target.value = '';
  };

  const activeSheet = parsedWb?.sheets[selectedSheetIdx];
  const importValidation = useMemo(() => {
    if (!activeSheet) return { validRows: [] as Record<string, unknown>[], errors: [] as string[] };
    const validRows: Record<string, unknown>[] = [];
    const errors: string[] = [];
    const existingSigs = new Set(
      transactions.map((t) => `${t.date}|${t.trxType}|${toIDR(t.total)}|${(t.counterparty || '').toLowerCase()}`)
    );

    activeSheet.rows.forEach((r, idx) => {
      const rowNum = idx + 2;
      const d = String(r[colMap.date] || '').slice(0, 10);
      const type = String(r[colMap.trxType] || 'Pengeluaran OPEX').trim();
      const qty = Number(r[colMap.quantity] || 1);
      const price = Number(r[colMap.unitPrice] || 0);
      const tot = toIDR(Number(r[colMap.total] || qty * price));
      const cp = String(r[colMap.counterparty] || '').trim();

      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) {
        errors.push(`Baris ${rowNum}: Format tanggal tidak valid (${d || 'kosong'}), gunakan YYYY-MM-DD.`);
        return;
      }
      if (!Number.isFinite(tot) || tot < 0) {
        errors.push(`Baris ${rowNum}: Nominal total tidak valid.`);
        return;
      }
      const sig = `${d}|${type}|${tot}|${cp.toLowerCase()}`;
      if (existingSigs.has(sig)) {
        errors.push(`Baris ${rowNum}: Terdeteksi duplikasi dengan transaksi yang sudah ada (${d}, ${type}, ${formatIDR(tot)}).`);
        return;
      }
      validRows.push({
        date: d,
        trxType: TRX_TYPES.includes(type as TransactionType) ? type : 'Pengeluaran OPEX',
        category: String(r[colMap.category] || 'Operasional').trim(),
        ownerName: String(r[colMap.ownerName] || 'Tiramo Farm').trim(),
        counterparty: cp,
        item: String(r[colMap.item] || 'Item Impor').trim(),
        quantity: Number.isFinite(qty) && qty > 0 ? qty : 1,
        unitPrice: price > 0 ? toIDR(price) : tot,
        total: tot,
        paymentStatus: String(r[colMap.paymentStatus] || 'Lunas').trim(),
        paymentMethod: String(r[colMap.paymentMethod] || 'Tunai').trim(),
        cycleId: String(r[colMap.cycleId] || 'SIKLUS_1').trim(),
      });
    });

    return { validRows, errors };
  }, [activeSheet, colMap, transactions]);

  const commitImport = async () => {
    if (!userAccount || importValidation.validRows.length === 0) return;
    setBusy(true);
    try {
      let imported = 0;
      for (const row of importValidation.validRows) {
        await createCentralTransaction(
          {
            date: String(row.date),
            trxType: row.trxType as TransactionType,
            category: String(row.category),
            ownerName: String(row.ownerName),
            counterparty: String(row.counterparty),
            description: `${row.trxType} - ${row.item}`,
            item: String(row.item),
            quantity: Number(row.quantity),
            unit: 'Unit',
            unitPrice: Number(row.unitPrice),
            total: Number(row.total),
            paymentStatus: String(row.paymentStatus),
            paymentMethod: String(row.paymentMethod),
            cycleId: String(row.cycleId),
          },
          userAccount,
          accounts
        );
        imported++;
      }
      await writeAuditLog({
        user: userAccount,
        actionType: 'Import Excel',
        module: 'transactions',
        afterSummary: `${imported} transaksi diimpor dari ${parsedWb?.fileName}`,
        description: `Mengimpor ${imported} transaksi valid dari file Excel ${parsedWb?.fileName}.`,
      });
      pushToast('success', 'Impor Excel Selesai', `${imported} transaksi berhasil disimpan beserta jurnal otomatis.`);
      setImportOpen(false);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal Impor Excel', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <MasterSyncStrip section="Keuangan" compact />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <StatCard label="Jumlah Transaksi (Filter)" value={`${filtered.length}`} subtext="Catatan pusat" />
        <StatCard label="Total Nilai Transaksi" value={formatIDR(totalNominal)} />
        <StatCard
          label="Total Lunas Penjualan (Tiramo)"
          value={formatIDR(paidSalesTiramo)}
          subtext="Terhubung ke Invoice & Dashboard"
          tone="positive"
        />
        <StatCard
          label="Data Valid"
          value={`${validCount} / ${filtered.length}`}
          subtext={`${filtered.length - validCount} perlu dilengkapi`}
        />
        <StatCard
          label="Jurnal Otomatis"
          value="Aktif · Double-Entry"
          subtext="Mapping Master Data"
          tone="gold"
        />
      </div>

      {/* Filters */}
      <div className="ios-glass-card rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
        <div>
          <label className="block text-xs font-medium text-[#4A6357] dark:text-[#98B4A6] mb-1">
            Jenis Transaksi
          </label>
          <SearchableSelect
            value={typeFilter}
            onChange={setTypeFilter}
            options={[{ value: '', label: 'Semua Jenis' }, ...TRX_TYPES.map((t) => ({ value: t, label: t }))]}
            ariaLabel="Filter Jenis Transaksi"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-[#4A6357] dark:text-[#98B4A6] mb-1">
            Status Pembayaran
          </label>
          <SearchableSelect
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: '', label: 'Semua Status' },
              ...getActiveMasterLabels(masterData, 'Status Pembayaran', ['Lunas', 'Piutang', 'Sebagian', 'Utang', 'Gratis']).map((s) => ({
                value: s,
                label: s,
              })),
            ]}
            ariaLabel="Filter Status Pembayaran"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-[#4A6357] dark:text-[#98B4A6] mb-1">
            Siklus
          </label>
          <SearchableSelect
            value={cycleFilter}
            onChange={setCycleFilter}
            options={[{ value: '', label: 'Semua Siklus' }, ...cycles.map((c) => ({ value: c.code, label: c.label }))]}
            ariaLabel="Filter Siklus Transaksi"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-[#4A6357] dark:text-[#98B4A6] mb-1">
            Dari Tanggal
          </label>
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="w-full px-3 py-2 text-xs rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-[#4A6357] dark:text-[#98B4A6] mb-1">
            Sampai Tanggal
          </label>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="w-full px-3 py-2 text-xs rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
          />
        </div>
        <button
          type="button"
          onClick={() => {
            setTypeFilter('');
            setStatusFilter('');
            setCycleFilter('');
            setStartDate('');
            setEndDate('');
          }}
          className="px-3 py-2 text-xs font-medium rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
        >
          Reset Filter
        </button>
      </div>

      <DataTable
        data={filtered}
        searchPlaceholder="Cari ID, deskripsi, item, pelanggan/vendor..."
        searchFilter={(r, q) =>
          [r.trxNumber, r.trxType, r.category, r.counterparty, r.item, r.description]
            .filter(Boolean)
            .some((v) => String(v).toLowerCase().includes(q))
        }
        headerExtra={
          <div className="flex flex-wrap items-center gap-2">
            {canImport && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    downloadExcelTemplate(
                      'Transaksi',
                      [
                        'Tanggal',
                        'Jenis Transaksi',
                        'Kategori',
                        'Pemilik',
                        'Pelanggan/Vendor',
                        'Item',
                        'Qty',
                        'Harga Satuan',
                        'Total',
                        'Status',
                        'Metode',
                        'Siklus',
                      ],
                      [today, 'Penjualan', 'Reguler', 'Tiramo Farm', 'Toko Segar', 'Jamur Tiram Putih Segar', 10, 16000, 160000, 'Lunas', 'Tunai', 'SIKLUS_1']
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Template
                </button>
                <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium cursor-pointer hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]">
                  <FileUp className="w-3.5 h-3.5" />
                  Import Excel
                  <input type="file" accept=".xlsx" onChange={handleFileUpload} className="hidden" />
                </label>
              </>
            )}
            {canExport && (
              <>
                <button
                  type="button"
                  onClick={handleExportExcel}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                >
                  <Download className="w-3.5 h-3.5" />
                  Excel
                </button>
                <button
                  type="button"
                  onClick={handleExportPdf}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                >
                  <Download className="w-3.5 h-3.5" />
                  PDF
                </button>
              </>
            )}
            {canCreate && (
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold hover:opacity-90"
              >
                <Plus className="w-4 h-4" />
                Tambah Transaksi
              </button>
            )}
          </div>
        }
        sortOptions={[
          { key: 'trxNumber', label: 'ID Transaksi', getValue: (r) => r.trxNumber },
          { key: 'date', label: 'Tanggal', getValue: (r) => r.date, defaultDirection: 'desc' },
          { key: 'trxType', label: 'Jenis Transaksi', getValue: (r) => r.trxType },
          { key: 'category', label: 'Kategori', getValue: (r) => r.category },
          { key: 'ownerName', label: 'Pemilik', getValue: (r) => r.ownerName || 'Tiramo Farm' },
          { key: 'counterparty', label: 'Pelanggan / Vendor', getValue: (r) => r.counterparty || '' },
          { key: 'buyerType', label: 'Jenis Pembeli', getValue: (r) => r.buyerType || '' },
          { key: 'saleType', label: 'Jenis Penjualan', getValue: (r) => r.saleType || 'Reguler' },
          { key: 'item', label: 'Item / Produk', getValue: (r) => r.item || r.description || '' },
          { key: 'description', label: 'Deskripsi', getValue: (r) => r.description || '' },
          { key: 'quantity', label: 'Qty / Volume', getValue: (r) => Number(r.quantity) || 0, defaultDirection: 'desc' },
          { key: 'unit', label: 'Satuan', getValue: (r) => r.unit || '' },
          { key: 'unitPrice', label: 'Harga Satuan', getValue: (r) => Number(r.unitPrice) || 0, defaultDirection: 'desc' },
          { key: 'total', label: 'Total', getValue: (r) => toIDR(r.total), defaultDirection: 'desc' },
          { key: 'paidAmount', label: 'Nominal Dibayar', getValue: (r) => toIDR(r.paidAmount), defaultDirection: 'desc' },
          { key: 'status', label: 'Status Pembayaran', getValue: (r) => r.paymentStatus },
          { key: 'paymentMethod', label: 'Metode Pembayaran', getValue: (r) => r.paymentMethod },
          { key: 'cycleId', label: 'Siklus Produksi', getValue: (r) => r.cycleId || '' },
          { key: 'accounts', label: 'Akun Jurnal (D/K)', getValue: (r) => `${r.debitAccountCode}/${r.creditAccountCode}` },
          { key: 'validationStatus', label: 'Status Validasi', getValue: (r) => r.validationStatus || '' },
          { key: 'notes', label: 'Catatan', getValue: (r) => r.notes || '' },
        ]}
        columns={[
          { key: 'trxNumber', header: 'ID Transaksi', sortValue: (r) => r.trxNumber, render: (r) => <span className="tabular-nums text-xs">{r.trxNumber}</span> },
          { key: 'date', header: 'Tanggal', sortValue: (r) => r.date, defaultSortDirection: 'desc', render: (r) => <span className="tabular-nums text-xs">{r.date}</span> },
          {
            key: 'trxType',
            header: 'Jenis & Kategori',
            sortValue: (r) => `${r.trxType} ${r.category}`,
            render: (r) => (
              <div>
                <p className="font-medium text-xs">{r.trxType}</p>
                <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">{r.category}</p>
              </div>
            ),
          },
          {
            key: 'counterparty',
            header: 'Pihak / Item',
            sortValue: (r) => r.counterparty || r.item || r.description || '',
            render: (r) => (
              <div>
                <p className="text-xs font-medium">{r.counterparty || '-'}</p>
                <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
                  {r.item || r.description} · {r.quantity || 0} {r.unit || ''}
                </p>
              </div>
            ),
          },
          { key: 'total', header: 'Total', align: 'right', sortValue: (r) => toIDR(r.total), defaultSortDirection: 'desc', render: (r) => <span className="font-semibold">{formatIDR(r.total)}</span> },
          {
            key: 'status',
            header: 'Pembayaran',
            sortValue: (r) => `${r.paymentStatus} ${r.paymentMethod}`,
            render: (r) => {
              const badgeCls =
                r.paymentStatus === 'Lunas'
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                  : r.paymentStatus === 'Sebagian'
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
                  : 'bg-[#BB8A52]/15 text-[#8A5F2E] dark:text-[#E7C08E] border-[#BB8A52]/30';
              return canEdit && r.saleType !== 'Gratis' ? (
                <button
                  type="button"
                  onClick={() => openQuickStatusModal(r)}
                  title="Ubah status pembayaran & sinkronkan invoice/jurnal/dashboard"
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-semibold hover:opacity-85 ${badgeCls}`}
                >
                  {r.paymentStatus} · {r.paymentMethod}
                  <ArrowRightLeft className="w-3 h-3 opacity-75" />
                </button>
              ) : (
                <span className="text-xs text-[#4A6357] dark:text-[#98B4A6]">
                  {r.paymentStatus} · {r.paymentMethod}
                </span>
              );
            },
          },
          {
            key: 'accounts',
            header: 'Jurnal D/K',
            sortValue: (r) => `${r.debitAccountCode}/${r.creditAccountCode}`,
            render: (r) => (
              <span className="tabular-nums text-xs text-[#4A6357] dark:text-[#98B4A6]">
                {r.debitAccountCode} / {r.creditAccountCode}
              </span>
            ),
          },
          {
            key: 'actions',
            header: 'Aksi',
            align: 'right',
            render: (r) => (
              <div className="inline-flex items-center gap-1">
                <motion.button
                  type="button"
                  layoutId={detailTrx?.id === r.id ? undefined : `trx-hero-${r.id}`}
                  onClick={() => setDetailTrx(r)}
                  title="Detail"
                  className="p-1.5 rounded-lg hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                >
                  <Eye className="w-3.5 h-3.5" />
                </motion.button>
                {canCreate && (
                  <button
                    type="button"
                    onClick={() => openEditOrDuplicate(r, true)}
                    title="Duplikasi"
                    className="p-1.5 rounded-lg hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                )}
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => openEditOrDuplicate(r, false)}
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

      {/* Transaction Form Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingId ? 'Edit Transaksi' : 'Tambah Transaksi Baru'}
        subtitle="Jurnal akuntansi Debit/Kredit terbentuk otomatis dari Master Data."
        maxWidthClass="max-w-3xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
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
                  if (!editingTrx) {
                    setCycleId((prev) => resolveCycleForDate(nextDate, cycles, prev));
                  }
                }}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Jenis Transaksi</label>
              <SearchableSelect
                value={trxType}
                onChange={(val) => {
                  const next = val as TransactionType;
                  setTrxType(next);
                  if (next === 'Penjualan') setCategory('Reguler');
                  else if (next === 'Pengeluaran OPEX') setCategory('Operasional');
                  else if (next === 'Pengeluaran CAPEX') setCategory('Peralatan');
                }}
                options={TRX_TYPES}
                ariaLabel="Jenis Transaksi"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Kategori</label>
              <SearchableSelect
                value={category}
                onChange={(val) => {
                  setCategory(val);
                  if (trxType === 'Penjualan') {
                    setSaleType(val);
                  }
                }}
                options={categoryOptions}
                ariaLabel="Kategori Transaksi"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Pemilik / Investor Terkait</label>
              <input
                list="owners-list"
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
              <datalist id="owners-list">
                {ownerOptions.map((o) => (
                  <option key={o} value={o} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Pelanggan / Vendor / Pihak</label>
              <input
                list="counterparty-list"
                value={counterparty}
                onChange={(e) => {
                  const val = e.target.value;
                  setCounterparty(val);
                  if (trxType === 'Penjualan') {
                    const matchedCust = customers.find(
                      (c) => c.label.trim().toLowerCase() === val.trim().toLowerCase()
                    );
                    const matchedBuyerType =
                      typeof matchedCust?.extra?.buyerType === 'string'
                        ? matchedCust.extra.buyerType
                        : '';
                    if (matchedBuyerType) {
                      setBuyerType(matchedBuyerType);
                    }
                  } else if (trxType === 'Pengeluaran OPEX' || trxType === 'Pengeluaran CAPEX') {
                    const matchedVnd = vendors.find(
                      (v) => v.label.trim().toLowerCase() === val.trim().toLowerCase()
                    );
                    const matchedCat =
                      typeof matchedVnd?.extra?.category === 'string'
                        ? matchedVnd.extra.category
                        : '';
                    if (matchedCat && categoryOptions.includes(matchedCat)) {
                      setCategory(matchedCat);
                    }
                  }
                }}
                placeholder="Nama pelanggan atau vendor"
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
              <datalist id="counterparty-list">
                {activeCustomers.map((c) => (
                  <option key={c.id} value={c.label} />
                ))}
                {activeVendors.map((v) => (
                  <option key={v.id} value={v.label} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Siklus Produksi</label>
              <SearchableSelect
                value={cycleId}
                onChange={setCycleId}
                options={activeCycles.map((c) => ({ value: c.code, label: c.label }))}
                ariaLabel="Siklus Produksi"
              />
            </div>
          </div>

          {trxType === 'Penjualan' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium mb-1">Jenis Pembeli</label>
                <SearchableSelect
                  value={buyerType}
                  onChange={setBuyerType}
                  options={mdOptions('Jenis Pembeli', ['Pasar / Pengepul', 'Retail / Konsumen', 'Reseller / Kemitraan'], buyerType)}
                  ariaLabel="Jenis Pembeli"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Skema Penjualan</label>
                <SearchableSelect
                  value={saleType}
                  onChange={setSaleType}
                  options={mdOptions('Jenis Penjualan', ['Reguler', 'Titip Jual', 'Gratis'], saleType)}
                  ariaLabel="Skema Penjualan"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium mb-1">Produk / Item</label>
              <input
                list="products-list"
                value={item}
                onChange={(e) => {
                  const val = e.target.value;
                  setItem(val);
                  const matched = activeProducts.find((p) => p.label === val);
                  if (matched?.numericValue) setUnitPrice(matched.numericValue);
                  if (matched?.value) setUnit(matched.value);
                }}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
              <datalist id="products-list">
                {activeProducts.map((p) => (
                  <option key={p.id} value={p.label} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Kuantitas</label>
              <input
                type="number"
                step="0.01"
                min="0"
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
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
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
              <label className="block text-xs font-medium mb-1">Total Otomatis</label>
              <div className="px-3 py-2 text-sm font-bold rounded-xl bg-[#EDF2EE] dark:bg-[#122A21] tabular-nums">
                {formatIDR(computedTotal)}
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Status Pembayaran</label>
              <SearchableSelect
                value={paymentStatus}
                onChange={setPaymentStatus}
                options={mdOptions('Status Pembayaran', ['Lunas', 'Piutang', 'Sebagian', 'Utang', 'Gratis'], paymentStatus)}
                ariaLabel="Status Pembayaran"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Metode Pembayaran</label>
              <SearchableSelect
                value={paymentMethod}
                onChange={setPaymentMethod}
                options={mdOptions('Metode Pembayaran', ['Tunai', 'Transfer Bank', 'QRIS'], paymentMethod)}
                ariaLabel="Metode Pembayaran"
              />
            </div>
          </div>

          {paymentStatus === 'Sebagian' && (
            <div>
              <label className="block text-xs font-medium mb-1">Nominal Dibayar Saat Ini (Rp)</label>
              <input
                type="number"
                min="0"
                max={computedTotal}
                value={paidAmount}
                onChange={(e) => setPaidAmount(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
          )}

          {trxType === 'Pengeluaran CAPEX' && (
            <div>
              <label className="block text-xs font-medium mb-1">Umur Ekonomis Aset (Bulan)</label>
              <input
                type="number"
                min="1"
                max="240"
                value={capexLife}
                onChange={(e) => setCapexLife(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
          )}

          {trxType === 'Penyesuaian Rekonsiliasi' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium mb-1">Akun Debit</label>
                <SearchableSelect
                  value={debitCode}
                  onChange={setDebitCode}
                  options={accounts.map((a) => ({ value: a.code, label: `${a.code} - ${a.name}` }))}
                  ariaLabel="Akun Debit"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Akun Kredit</label>
                <SearchableSelect
                  value={creditCode}
                  onChange={setCreditCode}
                  options={accounts.map((a) => ({ value: a.code, label: `${a.code} - ${a.name}` }))}
                  ariaLabel="Akun Kredit"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Deskripsi</label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Ringkasan transaksi"
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Keterangan Tambahan</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Opsional"
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
          </div>

          {/* Automatic Journal Preview */}
          <div className="p-4 rounded-2xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] space-y-2">
            <p className="text-xs font-semibold text-[#0C3B2E] dark:text-[#6D9773]">
              Pratinjau Jurnal Otomatis (Double-Entry)
            </p>
            {previewMapping.skipJournal ? (
              <p className="text-xs text-[#4A6357] dark:text-[#98B4A6]">
                Penjualan Gratis tidak membentuk jurnal pendapatan dan tidak dihitung ke omzet.
              </p>
            ) : (
              <div className="space-y-1 text-xs">
                {previewMapping.lines.map((l, i) => (
                  <div key={i} className="flex items-center justify-between gap-4">
                    <span className="tabular-nums">
                      {l.accountCode} · {l.accountName}
                    </span>
                    <span className="tabular-nums">
                      {l.debit > 0 ? `Debit ${formatIDR(l.debit)}` : `Kredit ${formatIDR(l.credit)}`}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="px-4 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-sm font-medium"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-sm font-semibold disabled:opacity-50"
            >
              {busy ? 'Menyimpan...' : editingId ? 'Simpan Perubahan' : 'Simpan Transaksi'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Detail Modal */}
      <Modal
        open={Boolean(detailTrx)}
        onClose={() => setDetailTrx(null)}
        title={detailTrx ? `Detail Transaksi ${detailTrx.trxNumber}` : ''}
        layoutId={detailTrx ? `trx-hero-${detailTrx.id}` : undefined}
      >
        {detailTrx && (
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div><span className="text-xs text-[#4A6357] dark:text-[#98B4A6]">Tanggal</span><p className="tabular-nums">{detailTrx.date}</p></div>
            <div><span className="text-xs text-[#4A6357] dark:text-[#98B4A6]">Jenis</span><p>{detailTrx.trxType}</p></div>
            <div><span className="text-xs text-[#4A6357] dark:text-[#98B4A6]">Kategori</span><p>{detailTrx.category}</p></div>
            <div><span className="text-xs text-[#4A6357] dark:text-[#98B4A6]">Pemilik</span><p>{detailTrx.ownerName || '-'}</p></div>
            <div><span className="text-xs text-[#4A6357] dark:text-[#98B4A6]">Pelanggan / Vendor</span><p>{detailTrx.counterparty || '-'}</p></div>
            <div><span className="text-xs text-[#4A6357] dark:text-[#98B4A6]">Siklus</span><p>{detailTrx.cycleId}</p></div>
            <div><span className="text-xs text-[#4A6357] dark:text-[#98B4A6]">Item</span><p>{detailTrx.item || '-'} ({detailTrx.quantity} {detailTrx.unit})</p></div>
            <div><span className="text-xs text-[#4A6357] dark:text-[#98B4A6]">Total</span><p className="font-bold tabular-nums">{formatIDR(detailTrx.total)}</p></div>
            <div><span className="text-xs text-[#4A6357] dark:text-[#98B4A6]">Status / Metode</span><p>{detailTrx.paymentStatus} · {detailTrx.paymentMethod}</p></div>
            <div><span className="text-xs text-[#4A6357] dark:text-[#98B4A6]">Jurnal Akun</span><p className="tabular-nums">D {detailTrx.debitAccountCode} / K {detailTrx.creditAccountCode}</p></div>
            <div className="col-span-2"><span className="text-xs text-[#4A6357] dark:text-[#98B4A6]">Deskripsi</span><p>{detailTrx.description || '-'}</p></div>
            <div className="col-span-2"><span className="text-xs text-[#4A6357] dark:text-[#98B4A6]">Validasi</span><p>{detailTrx.validationStatus}</p></div>
          </div>
        )}
      </Modal>

      {/* Import Excel Wizard Modal */}
      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Import Transaksi dari Excel"
        subtitle={parsedWb?.fileName}
        maxWidthClass="max-w-4xl"
      >
        {parsedWb && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium mb-1">Pilih Sheet Excel</label>
                <SearchableSelect
                  value={String(selectedSheetIdx)}
                  onChange={(val) => setSelectedSheetIdx(Number(val))}
                  options={parsedWb.sheets.map((s, idx) => ({
                    value: String(idx),
                    label: `${s.name} (${s.rows.length} baris)`,
                  }))}
                  ariaLabel="Pilih Sheet Excel"
                />
              </div>
              <div className="p-3 rounded-xl bg-[#EDF2EE] dark:bg-[#122A21] text-xs flex items-center justify-between">
                <span>Baris Valid: <strong>{importValidation.validRows.length}</strong></span>
                <span>Kesalahan / Duplikat: <strong className="text-red-600">{importValidation.errors.length}</strong></span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { key: 'date', label: 'Kolom Tanggal' },
                { key: 'trxType', label: 'Kolom Jenis' },
                { key: 'category', label: 'Kolom Kategori' },
                { key: 'counterparty', label: 'Kolom Pihak' },
                { key: 'item', label: 'Kolom Item' },
                { key: 'total', label: 'Kolom Total' },
                { key: 'paymentStatus', label: 'Kolom Status' },
                { key: 'paymentMethod', label: 'Kolom Metode' },
              ].map((m) => (
                <div key={m.key}>
                  <label className="block text-[11px] font-medium mb-1">{m.label}</label>
                  <SearchableSelect
                    value={colMap[m.key] || ''}
                    onChange={(val) => setColMap((p) => ({ ...p, [m.key]: val }))}
                    options={[
                      { value: '', label: '-- Abaikan --' },
                      ...(activeSheet?.headers.map((h) => ({ value: h, label: h })) || []),
                    ]}
                    ariaLabel={m.label}
                  />
                </div>
              ))}
            </div>

            {importValidation.errors.length > 0 && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 max-h-36 overflow-y-auto text-xs text-red-700 dark:text-red-300 space-y-1">
                {importValidation.errors.map((err, i) => (
                  <p key={i}>{err}</p>
                ))}
              </div>
            )}

            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="px-4 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-sm"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busy || importValidation.validRows.length === 0}
                onClick={commitImport}
                className="px-5 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-sm font-semibold disabled:opacity-50"
              >
                {busy ? 'Mengimpor...' : `Konfirmasi & Simpan (${importValidation.validRows.length} baris)`}
              </button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="Hapus Transaksi?"
        message={`Transaksi ${deleteTarget?.trxNumber} senilai ${formatIDR(deleteTarget?.total)} beserta jurnal dan catatan terkait akan dihapus.`}
        confirmLabel="Hapus Permanen"
        danger
        loading={busy}
      />

      <Modal
        open={Boolean(statusModalTrx)}
        onClose={() => setStatusModalTrx(null)}
        title="Ubah Status Pembayaran Transaksi"
        subtitle="Otomatis memperbarui Penjualan, Invoice terkait, Jurnal Double-Entry & Dashboard."
        maxWidthClass="max-w-md"
      >
        {statusModalTrx && (
          <form onSubmit={handleSaveQuickStatus} className="space-y-4">
            <div className="rounded-xl p-3.5 bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] text-xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="tabular-nums font-semibold">{statusModalTrx.trxNumber}</span>
                <span className="font-semibold text-[#0C3B2E] dark:text-[#6D9773]">
                  {formatIDR(statusModalTrx.total)}
                </span>
              </div>
              <p className="text-[#4A6357] dark:text-[#98B4A6]">
                {statusModalTrx.trxType} · {statusModalTrx.counterparty || statusModalTrx.ownerName || 'Umum'}
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">Status Pembayaran</label>
              <SearchableSelect
                value={quickStatus}
                onChange={(next) => {
                  setQuickStatus(next);
                  if (next === 'Sebagian' && (quickPaid <= 0 || quickPaid >= toIDR(statusModalTrx.total))) {
                    setQuickPaid(Math.round(toIDR(statusModalTrx.total) / 2));
                  }
                }}
                options={mdOptions('Status Pembayaran', ['Lunas', 'Piutang', 'Sebagian', 'Utang'], quickStatus)}
                ariaLabel="Ubah Status Pembayaran"
              />
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">Metode Pembayaran</label>
              <SearchableSelect
                value={quickMethod}
                onChange={setQuickMethod}
                options={mdOptions('Metode Pembayaran', ['Tunai', 'Transfer Bank', 'QRIS'], quickMethod)}
                ariaLabel="Ubah Metode Pembayaran"
              />
            </div>

            {quickStatus === 'Sebagian' && (
              <div>
                <label className="block text-xs font-medium mb-1">Nominal Dibayar (Rp)</label>
                <input
                  type="number"
                  min="1"
                  max={Math.max(1, toIDR(statusModalTrx.total) - 1)}
                  required
                  value={quickPaid}
                  onChange={(e) => setQuickPaid(toIDR(e.target.value))}
                  className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
                />
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setStatusModalTrx(null)}
                className="px-4 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-sm"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-sm font-semibold disabled:opacity-50"
              >
                {busy ? 'Menyimpan...' : 'Simpan & Sinkronkan'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
