import { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Download,
  Edit3,
  Plus,
  Printer,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { deleteDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { useApp } from '../context/AppContext';
import { tenantDoc } from '../lib/tenantDb';
import { hasUserPermission } from '../lib/rbac';
import { computeInvoiceStatusFromTransactions, formatIDR, toIDR } from '../lib/accountingEngine';
import { exportInvoiceA4Pdf } from '../lib/excelPdf';
import {
  getActiveMasterItems,
  getActiveMasterLabels,
  getInvoiceStatusOptions,
  mergeWithCurrentOption,
} from '../lib/masterOptions';
import {
  makeDocNumber,
  makeId,
  syncLinkedTransactionsFromInvoice,
  updateInvoiceStatusWithSync,
  writeAuditLog,
} from '../services/firestoreService';
import { ConfirmModal, DataTable, Modal, SearchableSelect, StatCard, useToast } from '../components/ui/UiPrimitives';
import { MasterSyncStrip } from '../components/ui/MasterSyncStrip';
import { InvoiceItem, InvoiceRecord } from '../types/ims';

export function InvoicesView() {
  const {
    userAccount,
    isOverviewReadOnly,
    invoices,
    transactions,
    sales,
    accounts,
    masterData,
    customers,
    products,
    settings,
    refreshAllData,
  } = useApp();
  const { pushToast } = useToast();

  const canCreate = !isOverviewReadOnly && hasUserPermission(userAccount, 'invoices', 'create');
  const canEdit = !isOverviewReadOnly && hasUserPermission(userAccount, 'invoices', 'edit');
  const canDelete = !isOverviewReadOnly && hasUserPermission(userAccount, 'invoices', 'delete');
  const canExport = hasUserPermission(userAccount, 'invoices', 'export');

  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 8)}01`;

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [previewInvoice, setPreviewInvoice] = useState<InvoiceRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<InvoiceRecord | null>(null);
  const [busy, setBusy] = useState(false);

  const [invoiceDate, setInvoiceDate] = useState(today);
  const [dueDate, setDueDate] = useState(today);
  const [periodStart, setPeriodStart] = useState(monthStart);
  const [periodEnd, setPeriodEnd] = useState(today);
  const [transactionId, setTransactionId] = useState('');
  const [transactionIds, setTransactionIds] = useState<string[]>([]);
  const [customerName, setCustomerName] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [customerWhatsapp, setCustomerWhatsapp] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('Transfer Bank');
  const [bankInfo, setBankInfo] = useState(settings.bankInfo);
  const [status, setStatus] = useState<'Lunas' | 'Piutang' | 'Sebagian'>('Piutang');
  const [paidAmount, setPaidAmount] = useState<number>(0);
  const [notes, setNotes] = useState('');
  const [autoSyncPeriod, setAutoSyncPeriod] = useState(true);
  const [itemGroupingMode, setItemGroupingMode] = useState<'detail' | 'grouped'>('detail');
  const [autoSyncMeta, setAutoSyncMeta] = useState<{ count: number; totalKg: number } | null>(null);
  const [items, setItems] = useState<InvoiceItem[]>([
    { product: 'Jamur Tiram Putih Segar', quantity: 10, unit: 'KG', unitPrice: 16000, subtotal: 160000 },
  ]);

  // Quick Status Change Modal state
  const [statusTarget, setStatusTarget] = useState<InvoiceRecord | null>(null);
  const [nextStatus, setNextStatus] = useState<'Lunas' | 'Piutang' | 'Sebagian'>('Lunas');
  const [nextPaymentMethod, setNextPaymentMethod] = useState('Transfer Bank');
  const [nextPartialPaid, setNextPartialPaid] = useState<number>(0);

  const salesTrxList = useMemo(
    () => transactions.filter((t) => t.trxType === 'Penjualan'),
    [transactions]
  );

  const activeCustomers = useMemo(() => getActiveMasterItems(customers, customerName), [customers, customerName]);
  const activeProducts = useMemo(() => getActiveMasterItems(products), [products]);
  const formPaymentMethods = useMemo(
    () =>
      mergeWithCurrentOption(
        getActiveMasterLabels(masterData, 'Metode Pembayaran', ['Transfer Bank', 'Tunai', 'QRIS']),
        paymentMethod
      ),
    [masterData, paymentMethod]
  );
  const quickPaymentMethods = useMemo(
    () =>
      mergeWithCurrentOption(
        getActiveMasterLabels(masterData, 'Metode Pembayaran', ['Transfer Bank', 'Tunai', 'QRIS']),
        nextPaymentMethod
      ),
    [masterData, nextPaymentMethod]
  );
  const invoiceStatusOptions = useMemo(() => getInvoiceStatusOptions(masterData), [masterData]);

  const customerSuggestionNames = useMemo(() => {
    const names = new Set<string>();
    activeCustomers.forEach((c) => {
      if (c.label?.trim()) names.add(c.label.trim());
    });
    sales.forEach((s) => {
      if (s.customerName?.trim()) names.add(s.customerName.trim());
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'id'));
  }, [activeCustomers, sales]);

  const periodCustomerSummaries = useMemo(() => {
    const map = new Map<string, { name: string; count: number; totalKg: number; totalAmount: number }>();
    sales
      .filter((s) => !s.isFree && s.date >= periodStart && s.date <= periodEnd && s.customerName?.trim())
      .forEach((s) => {
        const displayName = s.customerName.trim();
        const key = displayName.toLowerCase();
        const prev = map.get(key) || { name: displayName, count: 0, totalKg: 0, totalAmount: 0 };
        prev.count += 1;
        prev.totalKg += Number(s.volumeKg) || 0;
        prev.totalAmount += toIDR(s.total);
        map.set(key, prev);
      });
    return Array.from(map.values()).sort((a, b) => b.totalAmount - a.totalAmount);
  }, [sales, periodStart, periodEnd]);

  const invoiceTotal = useMemo(
    () => items.reduce((s, it) => s + toIDR(it.subtotal), 0),
    [items]
  );

  const productRangeSummary = useMemo(() => {
    const map = new Map<string, { product: string; unit: string; totalQty: number; totalAmount: number; lines: number }>();
    items.forEach((it) => {
      const name = it.product.trim() || 'Produk';
      const unit = it.unit || 'KG';
      const key = `${name.toLowerCase()}__${unit.toLowerCase()}`;
      const prev = map.get(key) || { product: name, unit, totalQty: 0, totalAmount: 0, lines: 0 };
      prev.totalQty = Math.round((prev.totalQty + (Number(it.quantity) || 0)) * 100) / 100;
      prev.totalAmount += toIDR(it.subtotal);
      prev.lines += 1;
      map.set(key, prev);
    });
    return Array.from(map.values()).sort((a, b) => b.totalAmount - a.totalAmount);
  }, [items]);

  const autofillCustomerMeta = useCallback(
    (name: string) => {
      const lower = name.trim().toLowerCase();
      const found = customers.find((c) => c.label.trim().toLowerCase() === lower);
      if (found) {
        if (found.value) setCustomerWhatsapp(found.value);
        const extraAddr = typeof found.extra?.address === 'string' ? found.extra.address : '';
        if (extraAddr) setCustomerAddress(extraAddr);
      }
    },
    [customers]
  );

  const openNew = () => {
    const firstProd = products.find((p) => p.active !== false) || products[0];
    const unitPrice = firstProd?.numericValue || 16000;
    const defaultMethod =
      getActiveMasterLabels(masterData, 'Metode Pembayaran', ['Transfer Bank'])[0] || 'Transfer Bank';
    setEditingId(null);
    setInvoiceDate(today);
    setDueDate(today);
    setPeriodStart(monthStart);
    setPeriodEnd(today);
    setTransactionId('');
    setTransactionIds([]);
    setCustomerName('');
    setCustomerAddress('');
    setCustomerWhatsapp('');
    setPaymentMethod(defaultMethod);
    setBankInfo(settings.bankInfo);
    setStatus('Piutang');
    setPaidAmount(0);
    setNotes('');
    setAutoSyncPeriod(true);
    setItemGroupingMode('detail');
    setAutoSyncMeta(null);
    setItems([
      {
        product: firstProd?.label || 'Jamur Tiram Putih Segar',
        quantity: 10,
        unit: firstProd?.value || 'KG',
        unitPrice,
        subtotal: 10 * unitPrice,
      },
    ]);
    setFormOpen(true);
  };

  const openEdit = (inv: InvoiceRecord) => {
    const linkedIds = inv.transactionIds || (inv.transactionId ? [inv.transactionId] : []);
    const linkedPaidSum = transactions
      .filter((t) => linkedIds.includes(t.id) && t.saleType !== 'Gratis' && t.paymentStatus !== 'Gratis')
      .reduce((s, t) => s + (t.paymentStatus === 'Lunas' ? toIDR(t.total) : Math.max(0, toIDR(t.paidAmount))), 0);
    const initialPaid =
      inv.paidAmount !== undefined
        ? toIDR(inv.paidAmount)
        : inv.status === 'Lunas'
        ? toIDR(inv.total)
        : inv.status === 'Piutang'
        ? 0
        : linkedPaidSum;

    setEditingId(inv.id);
    setInvoiceDate(inv.invoiceDate);
    setDueDate(inv.dueDate);
    setPeriodStart(inv.periodStart || inv.invoiceDate);
    setPeriodEnd(inv.periodEnd || inv.invoiceDate);
    setTransactionId(inv.transactionId || '');
    setTransactionIds(linkedIds);
    setCustomerName(inv.customerName);
    setCustomerAddress(inv.customerAddress || '');
    setCustomerWhatsapp(inv.customerWhatsapp || '');
    setPaymentMethod(inv.paymentMethod || 'Transfer Bank');
    setBankInfo(inv.bankInfo || settings.bankInfo);
    setStatus(inv.status);
    setPaidAmount(initialPaid);
    setNotes(inv.notes || '');
    setAutoSyncPeriod(false);
    setItemGroupingMode(inv.items.some((it) => Boolean(it.date)) ? 'detail' : 'grouped');
    setAutoSyncMeta(null);
    setItems(inv.items);
    setFormOpen(true);
  };

  const openStatusModal = (inv: InvoiceRecord) => {
    const invTotal = toIDR(inv.total);
    const linkedIds = inv.transactionIds || (inv.transactionId ? [inv.transactionId] : []);
    const linkedPaidSum = transactions
      .filter((t) => linkedIds.includes(t.id) && t.saleType !== 'Gratis' && t.paymentStatus !== 'Gratis')
      .reduce((s, t) => s + (t.paymentStatus === 'Lunas' ? toIDR(t.total) : Math.max(0, toIDR(t.paidAmount))), 0);
    const currentPaid =
      inv.paidAmount !== undefined
        ? toIDR(inv.paidAmount)
        : inv.status === 'Lunas'
        ? invTotal
        : inv.status === 'Sebagian'
        ? linkedPaidSum || Math.round(invTotal / 2)
        : Math.round(invTotal / 2);

    setStatusTarget(inv);
    setNextStatus(inv.status);
    setNextPaymentMethod(inv.paymentMethod || 'Transfer Bank');
    setNextPartialPaid(currentPaid);
  };

  const handleConfirmStatusChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!statusTarget || !userAccount) return;
    const invTotal = toIDR(statusTarget.total);
    if (nextStatus === 'Sebagian' && (toIDR(nextPartialPaid) <= 0 || toIDR(nextPartialPaid) >= invTotal)) {
      pushToast(
        'warning',
        'Nominal Pembayaran Sebagian Tidak Valid',
        'Masukkan nominal dibayar lebih dari Rp 0 dan kurang dari total tagihan, atau pilih Lunas/Piutang.'
      );
      return;
    }
    setBusy(true);
    try {
      const { syncedTransactions } = await updateInvoiceStatusWithSync({
        invoice: statusTarget,
        nextStatus,
        nextPaymentMethod,
        partialPaidAmount: toIDR(nextPartialPaid),
        user: userAccount,
        accounts,
      });

      const nextPaidVal =
        nextStatus === 'Lunas' ? invTotal : nextStatus === 'Piutang' ? 0 : toIDR(nextPartialPaid);
      if (previewInvoice?.id === statusTarget.id) {
        setPreviewInvoice({
          ...previewInvoice,
          status: nextStatus,
          paymentMethod: nextPaymentMethod,
          paidAmount: nextPaidVal,
        });
      }

      pushToast(
        'success',
        'Status Invoice Diperbarui',
        `${statusTarget.invoiceNumber} menjadi ${nextStatus}${
          syncedTransactions > 0
            ? ` · ${syncedTransactions} transaksi, penjualan, jurnal & dashboard otomatis disinkronkan.`
            : ''
        }`
      );
      setStatusTarget(null);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal mengubah status invoice', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const linkFromSalesTrx = (trxId: string) => {
    setAutoSyncPeriod(false);
    setAutoSyncMeta(null);
    setTransactionId(trxId);
    setTransactionIds(trxId ? [trxId] : []);
    const trx = salesTrxList.find((t) => t.id === trxId);
    if (!trx) return;
    const cust = trx.counterparty || '';
    setCustomerName(cust);
    autofillCustomerMeta(cust);
    setInvoiceDate(trx.date);
    setDueDate(trx.date);
    setPeriodStart(trx.date);
    setPeriodEnd(trx.date);
    setPaymentMethod(trx.paymentMethod);
    const mappedStatus = trx.paymentStatus === 'Lunas' ? 'Lunas' : trx.paymentStatus === 'Sebagian' ? 'Sebagian' : 'Piutang';
    setStatus(mappedStatus);
    setPaidAmount(
      mappedStatus === 'Lunas' ? toIDR(trx.total) : mappedStatus === 'Piutang' ? 0 : toIDR(trx.paidAmount)
    );
    const qty = Number(trx.quantity) || 1;
    const price = toIDR(trx.unitPrice || trx.total / qty);
    setItems([
      {
        date: trx.date,
        trxNumber: trx.trxNumber,
        product: trx.item || 'Jamur Tiram Putih Segar',
        quantity: qty,
        unit: trx.unit || 'KG',
        unitPrice: price,
        subtotal: toIDR(trx.total),
      },
    ]);
  };

  const buildAutoInvoicePayload = useCallback(
    (targetCustomer: string, start: string, end: string, mode: 'detail' | 'grouped') => {
      const cleanName = targetCustomer.trim();
      if (!cleanName || !start || !end || start > end) return null;
      const lowerTarget = cleanName.toLowerCase();

      const matchedSales = sales
        .filter(
          (s) =>
            !s.isFree &&
            s.date >= start &&
            s.date <= end &&
            s.customerName.trim().toLowerCase() === lowerTarget
        )
        .sort((a, b) => a.date.localeCompare(b.date));

      if (matchedSales.length > 0) {
        const linkedTxIds = new Set<string>();
        let allLunas = true;
        let allPiutang = true;
        let totalKg = 0;

        for (const s of matchedSales) {
          if (s.transactionId) linkedTxIds.add(s.transactionId);
          totalKg += Number(s.volumeKg) || 0;
          if (s.paymentStatus === 'Lunas') {
            allPiutang = false;
          } else if (s.paymentStatus === 'Piutang') {
            allLunas = false;
          } else {
            allLunas = false;
            allPiutang = false;
          }
        }

        const buildGrouped = (includeDate: boolean) => {
          const grouped = new Map<string, InvoiceItem>();
          for (const s of matchedSales) {
            const qty = Number(s.volumeKg) || 0;
            const unitPrice = toIDR(s.pricePerKg || (qty > 0 ? s.total / qty : s.total));
            const key = includeDate
              ? `${s.date}__${s.productName.trim().toLowerCase()}__${unitPrice}`
              : `${s.productName.trim().toLowerCase()}__${unitPrice}`;
            const existing = grouped.get(key);
            if (existing) {
              existing.quantity = Math.round((existing.quantity + qty) * 100) / 100;
              existing.subtotal = toIDR(existing.subtotal + toIDR(s.total));
            } else {
              grouped.set(key, {
                ...(includeDate ? { date: s.date } : {}),
                product: s.productName,
                quantity: Math.round(qty * 100) / 100,
                unit: 'KG',
                unitPrice,
                subtotal: toIDR(s.total),
              });
            }
          }
          return Array.from(grouped.values());
        };

        let nextItems: InvoiceItem[];
        if (mode === 'detail') {
          if (matchedSales.length <= 100) {
            nextItems = matchedSales.map((s) => {
              const qty = Math.round((Number(s.volumeKg) || 0) * 100) / 100;
              const unitPrice = toIDR(s.pricePerKg || (qty > 0 ? s.total / qty : s.total));
              return {
                date: s.date,
                ...(s.trxNumber ? { trxNumber: s.trxNumber } : {}),
                product: s.productName,
                quantity: qty,
                unit: 'KG',
                unitPrice,
                subtotal: toIDR(s.total),
              };
            });
          } else {
            const byDateAndProduct = buildGrouped(true);
            nextItems = byDateAndProduct.length <= 100 ? byDateAndProduct : buildGrouped(false).slice(0, 100);
          }
        } else {
          nextItems = buildGrouped(false).slice(0, 100);
        }

        const paidSum = matchedSales.reduce(
          (sum, s) => sum + (s.paymentStatus === 'Lunas' ? toIDR(s.total) : Math.max(0, toIDR(s.paidAmount))),
          0
        );
        const sumAmount = matchedSales.reduce((sum, s) => sum + toIDR(s.total), 0);
        const derivedStatus = (allLunas ? 'Lunas' : allPiutang ? 'Piutang' : 'Sebagian') as
          | 'Lunas'
          | 'Piutang'
          | 'Sebagian';

        return {
          items: nextItems,
          transactionIds: Array.from(linkedTxIds),
          status: derivedStatus,
          paidAmount: derivedStatus === 'Lunas' ? sumAmount : derivedStatus === 'Piutang' ? 0 : Math.min(sumAmount, paidSum),
          paymentMethod: matchedSales[0].paymentMethod || 'Transfer Bank',
          notes: `Periode Penagihan ${start} s.d. ${end} (${matchedSales.length} transaksi · ${Math.round(totalKg * 100) / 100} kg)`,
          matchedCount: matchedSales.length,
          totalKg: Math.round(totalKg * 100) / 100,
        };
      }

      const matchedTrx = salesTrxList
        .filter(
          (t) =>
            t.date >= start &&
            t.date <= end &&
            (t.counterparty || '').trim().toLowerCase() === lowerTarget
        )
        .sort((a, b) => a.date.localeCompare(b.date));

      if (matchedTrx.length === 0) return null;

      let totalKg = 0;
      const nextItems: InvoiceItem[] =
        mode === 'detail' && matchedTrx.length <= 100
          ? matchedTrx.map((t) => {
              const qty = Number(t.quantity) || 1;
              totalKg += qty;
              const unitPrice = toIDR(t.unitPrice || t.total / qty);
              return {
                date: t.date,
                trxNumber: t.trxNumber,
                product: t.item || 'Jamur Tiram Putih Segar',
                quantity: qty,
                unit: t.unit || 'KG',
                unitPrice,
                subtotal: toIDR(t.total),
              };
            })
          : (() => {
              const grouped = new Map<string, InvoiceItem>();
              for (const t of matchedTrx) {
                const qty = Number(t.quantity) || 1;
                totalKg += qty;
                const unitPrice = toIDR(t.unitPrice || t.total / qty);
                const prod = t.item || 'Jamur Tiram Putih Segar';
                const key = `${prod.toLowerCase()}__${unitPrice}`;
                const prev = grouped.get(key);
                if (prev) {
                  prev.quantity = Math.round((prev.quantity + qty) * 100) / 100;
                  prev.subtotal = toIDR(prev.subtotal + toIDR(t.total));
                } else {
                  grouped.set(key, {
                    product: prod,
                    quantity: qty,
                    unit: t.unit || 'KG',
                    unitPrice,
                    subtotal: toIDR(t.total),
                  });
                }
              }
              return Array.from(grouped.values()).slice(0, 100);
            })();

      const allLunas = matchedTrx.every((t) => t.paymentStatus === 'Lunas');
      const allPiutang = matchedTrx.every((t) => t.paymentStatus === 'Piutang');
      const sumTrxAmount = matchedTrx.reduce((sum, t) => sum + toIDR(t.total), 0);
      const paidTrxSum = matchedTrx.reduce(
        (sum, t) => sum + (t.paymentStatus === 'Lunas' ? toIDR(t.total) : Math.max(0, toIDR(t.paidAmount))),
        0
      );
      const derivedTrxStatus = (allLunas ? 'Lunas' : allPiutang ? 'Piutang' : 'Sebagian') as
        | 'Lunas'
        | 'Piutang'
        | 'Sebagian';

      return {
        items: nextItems,
        transactionIds: matchedTrx.map((t) => t.id),
        status: derivedTrxStatus,
        paidAmount:
          derivedTrxStatus === 'Lunas'
            ? sumTrxAmount
            : derivedTrxStatus === 'Piutang'
            ? 0
            : Math.min(sumTrxAmount, paidTrxSum),
        paymentMethod: matchedTrx[0].paymentMethod || 'Transfer Bank',
        notes: `Periode Penagihan ${start} s.d. ${end} (${matchedTrx.length} transaksi)`,
        matchedCount: matchedTrx.length,
        totalKg: Math.round(totalKg * 100) / 100,
      };
    },
    [sales, salesTrxList]
  );

  // Otomatis terintegrasi: perbarui rincian produk setiap kali rentang tanggal, pelanggan, atau mode rincian berubah
  useEffect(() => {
    if (!formOpen || !autoSyncPeriod) return;
    if (!customerName.trim() || !periodStart || !periodEnd || periodStart > periodEnd) {
      setAutoSyncMeta(null);
      return;
    }
    const payload = buildAutoInvoicePayload(customerName, periodStart, periodEnd, itemGroupingMode);
    if (!payload) {
      setAutoSyncMeta({ count: 0, totalKg: 0 });
      return;
    }
    setItems(payload.items);
    setTransactionIds(payload.transactionIds);
    setTransactionId(payload.transactionIds[0] || '');
    setStatus(payload.status);
    setPaidAmount(payload.paidAmount);
    setPaymentMethod(payload.paymentMethod);
    setNotes(payload.notes);
    setAutoSyncMeta({ count: payload.matchedCount, totalKg: payload.totalKg });
  }, [formOpen, autoSyncPeriod, customerName, periodStart, periodEnd, itemGroupingMode, buildAutoInvoicePayload]);

  const handleLoadAutoInvoice = (overrideCustomer?: string) => {
    const targetName = (overrideCustomer ?? customerName).trim();
    if (!targetName) {
      pushToast('info', 'Pilih Pelanggan', 'Isi atau pilih nama pelanggan terlebih dahulu untuk memuat tagihan otomatis.');
      return;
    }
    if (!periodStart || !periodEnd || periodStart > periodEnd) {
      pushToast('error', 'Rentang Tanggal Tidak Valid', 'Tanggal mulai harus lebih awal atau sama dengan tanggal akhir.');
      return;
    }

    setAutoSyncPeriod(true);
    setCustomerName(targetName);
    autofillCustomerMeta(targetName);

    const payload = buildAutoInvoicePayload(targetName, periodStart, periodEnd, itemGroupingMode);
    if (!payload) {
      setAutoSyncMeta({ count: 0, totalKg: 0 });
      pushToast(
        'info',
        'Tidak Ada Penjualan',
        `Tidak ditemukan penjualan untuk ${targetName} pada ${periodStart} s.d. ${periodEnd}.`
      );
      return;
    }

    setItems(payload.items);
    setTransactionIds(payload.transactionIds);
    setTransactionId(payload.transactionIds[0] || '');
    setStatus(payload.status);
    setPaidAmount(payload.paidAmount);
    setPaymentMethod(payload.paymentMethod);
    setNotes(payload.notes);
    setAutoSyncMeta({ count: payload.matchedCount, totalKg: payload.totalKg });

    const sumTotal = payload.items.reduce((s, it) => s + it.subtotal, 0);
    pushToast(
      'success',
      'Rincian Produk Otomatis Dimuat',
      `${payload.matchedCount} transaksi (${payload.totalKg} kg · ${formatIDR(sumTotal)})`
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userAccount) return;
    setBusy(true);
    try {
      const cleanItems: InvoiceItem[] = items.slice(0, 100).map((it) => ({
        ...(it.date ? { date: it.date } : {}),
        ...(it.trxNumber ? { trxNumber: it.trxNumber } : {}),
        product: it.product,
        quantity: Number(it.quantity) || 0,
        unit: it.unit || 'KG',
        unitPrice: toIDR(it.unitPrice),
        subtotal: toIDR((Number(it.quantity) || 0) * toIDR(it.unitPrice)),
      }));
      const total = cleanItems.reduce((s, it) => s + it.subtotal, 0);
      const effectivePaidAmount =
        status === 'Lunas'
          ? total
          : status === 'Piutang'
          ? 0
          : Math.min(total, Math.max(0, toIDR(paidAmount)));
      const normalizedTxIds = Array.from(
        new Set([...transactionIds, ...(transactionId ? [transactionId] : [])].filter(Boolean))
      ).slice(0, 200);

      const linkedTrxs = transactions.filter((t) => normalizedTxIds.includes(t.id));
      let syncedCount = 0;
      const shouldSyncLinkedTransactions = (() => {
        if (linkedTrxs.length === 0) return false;
        const derivedStatus = computeInvoiceStatusFromTransactions(linkedTrxs);
        const derivedPaidSum = linkedTrxs.reduce((s, t) => {
          if (t.saleType === 'Gratis' || t.paymentStatus === 'Gratis') return s;
          return s + (t.paymentStatus === 'Lunas' ? toIDR(t.total) : Math.max(0, toIDR(t.paidAmount)));
        }, 0);
        const nonFreeMethods = Array.from(
          new Set(linkedTrxs.filter((t) => t.saleType !== 'Gratis' && t.paymentMethod).map((t) => t.paymentMethod))
        );
        const methodChanged =
          nonFreeMethods.length > 0 && (nonFreeMethods.length > 1 || nonFreeMethods[0] !== paymentMethod);
        const statusChanged = derivedStatus !== status;
        const paidChanged = status === 'Sebagian' && Math.abs(derivedPaidSum - effectivePaidAmount) > 0;
        return statusChanged || paidChanged || methodChanged;
      })();

      if (editingId) {
        await updateDoc(tenantDoc(userAccount, 'invoices', editingId), {
          invoiceDate,
          dueDate,
          periodStart,
          periodEnd,
          transactionId: transactionId || normalizedTxIds[0] || '',
          transactionIds: normalizedTxIds,
          customerName,
          customerAddress,
          customerWhatsapp,
          items: cleanItems,
          total,
          paidAmount: effectivePaidAmount,
          notes,
          paymentMethod,
          bankInfo,
          status,
          updatedAt: serverTimestamp(),
        });
        if (shouldSyncLinkedTransactions) {
          syncedCount = await syncLinkedTransactionsFromInvoice({
            linkedTransactionIds: normalizedTxIds,
            nextStatus: status,
            nextPaymentMethod: paymentMethod,
            partialPaidAmount: effectivePaidAmount,
            user: userAccount,
            accounts,
          });
        }
        await writeAuditLog({
          user: userAccount,
          actionType: 'Edit Invoice',
          module: 'invoices',
          targetId: editingId,
          description: `Memperbarui invoice untuk ${customerName} senilai ${formatIDR(total)} (${status})${
            syncedCount > 0 ? ` dan menyinkronkan ${syncedCount} transaksi terkait` : ''
          }.`,
        });
        pushToast(
          'success',
          'Invoice diperbarui',
          syncedCount > 0 ? `${syncedCount} transaksi, penjualan & jurnal ikut disinkronkan.` : undefined
        );
      } else {
        const id = makeId('inv');
        const invoiceNumber = makeDocNumber('INV', invoiceDate);
        await setDoc(tenantDoc(userAccount, 'invoices', id), {
          invoiceNumber,
          invoiceDate,
          dueDate,
          periodStart,
          periodEnd,
          transactionId: transactionId || normalizedTxIds[0] || '',
          transactionIds: normalizedTxIds,
          customerName,
          customerAddress,
          customerWhatsapp,
          items: cleanItems,
          total,
          paidAmount: effectivePaidAmount,
          notes,
          paymentMethod,
          bankInfo,
          status,
          createdBy: userAccount.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        if (shouldSyncLinkedTransactions) {
          syncedCount = await syncLinkedTransactionsFromInvoice({
            linkedTransactionIds: normalizedTxIds,
            nextStatus: status,
            nextPaymentMethod: paymentMethod,
            partialPaidAmount: effectivePaidAmount,
            user: userAccount,
            accounts,
          });
        }
        await writeAuditLog({
          user: userAccount,
          actionType: 'Buat Invoice',
          module: 'invoices',
          targetId: id,
          afterSummary: `${invoiceNumber} · ${customerName} · ${formatIDR(total)}`,
          description: `Menerbitkan invoice ${invoiceNumber} untuk ${customerName} (${status})${
            syncedCount > 0 ? ` dan menyinkronkan ${syncedCount} transaksi terkait` : ''
          }.`,
        });
        pushToast(
          'success',
          'Invoice diterbitkan',
          syncedCount > 0 ? `${invoiceNumber} · ${syncedCount} transaksi disinkronkan.` : invoiceNumber
        );
      }
      setFormOpen(false);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menyimpan invoice', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget || !userAccount) return;
    setBusy(true);
    try {
      await deleteDoc(tenantDoc(userAccount, 'invoices', deleteTarget.id));
      await writeAuditLog({
        user: userAccount,
        actionType: 'Hapus Invoice',
        module: 'invoices',
        targetId: deleteTarget.id,
        description: `Menghapus invoice ${deleteTarget.invoiceNumber}.`,
      });
      setDeleteTarget(null);
      pushToast('success', 'Invoice dihapus');
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menghapus invoice', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const checkMatch = (inv: InvoiceRecord) => {
    const ids = inv.transactionIds && inv.transactionIds.length > 0
      ? inv.transactionIds
      : inv.transactionId
      ? [inv.transactionId]
      : [];

    if (ids.length === 0) return { status: 'Belum Terhubung', ok: false };
    const matchedTrx = transactions.filter((t) => ids.includes(t.id));
    if (matchedTrx.length === 0) return { status: 'Transaksi Tidak Ditemukan', ok: false };

    const matchedSum = matchedTrx.reduce((s, t) => s + toIDR(t.total), 0);
    if (matchedSum === toIDR(inv.total)) {
      return {
        status: matchedTrx.length > 1 ? `Cocok (${matchedTrx.length} Trx)` : `Cocok (${matchedTrx[0].trxNumber})`,
        ok: true,
      };
    }
    return { status: `Selisih ${formatIDR(inv.total - matchedSum)}`, ok: false };
  };

  const totalBilled = invoices.reduce((s, i) => s + toIDR(i.total), 0);
  const paidInvoices = invoices.filter((i) => i.status === 'Lunas');
  const totalPaidInvoices = paidInvoices.reduce((s, i) => s + toIDR(i.total), 0);
  const tiramoPaidSalesTotal = useMemo(
    () =>
      sales
        .filter(
          (s) =>
            !s.isFree &&
            !s.isConsignment &&
            s.productOwner === 'Tiramo Farm' &&
            s.paymentStatus === 'Lunas'
        )
        .reduce((sum, s) => sum + toIDR(s.total), 0),
    [sales]
  );
  const totalUnpaid = invoices
    .filter((i) => i.status !== 'Lunas')
    .reduce((s, i) => s + Math.max(0, toIDR(i.total) - (i.status === 'Sebagian' ? toIDR(i.paidAmount) : 0)), 0);

  return (
    <div className="space-y-6">
      <MasterSyncStrip section="Keuangan" compact />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Total Invoice Diterbitkan"
          value={`${invoices.length}`}
          subtext={`${paidInvoices.length} lunas · ${invoices.length - paidInvoices.length} belum lunas`}
        />
        <StatCard label="Total Nilai Tagihan" value={formatIDR(totalBilled)} />
        <StatCard
          label="Total Invoice Lunas"
          value={formatIDR(totalPaidInvoices)}
          subtext={`Lunas Tiramo (Transaksi): ${formatIDR(tiramoPaidSalesTotal)}`}
          tone="positive"
        />
        <StatCard label="Sisa Tagihan Piutang" value={formatIDR(totalUnpaid)} tone="gold" />
      </div>

      <DataTable
        data={invoices}
        searchPlaceholder="Cari nomor invoice atau pelanggan..."
        searchFilter={(r, q) =>
          [r.invoiceNumber, r.customerName, r.status, r.periodStart || '', r.periodEnd || ''].some((v) =>
            String(v).toLowerCase().includes(q)
          )
        }
        headerExtra={
          canCreate && (
            <button
              type="button"
              onClick={openNew}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold"
            >
              <Plus className="w-4 h-4" />
              Buat Invoice
            </button>
          )
        }
        sortOptions={[
          { key: 'num', label: 'No. Invoice', getValue: (r) => r.invoiceNumber },
          { key: 'date', label: 'Tanggal Invoice', getValue: (r) => r.invoiceDate, defaultDirection: 'desc' },
          { key: 'dueDate', label: 'Jatuh Tempo', getValue: (r) => r.dueDate },
          { key: 'periodStart', label: 'Periode Awal', getValue: (r) => r.periodStart || '' },
          { key: 'periodEnd', label: 'Periode Akhir', getValue: (r) => r.periodEnd || '' },
          { key: 'cust', label: 'Pelanggan', getValue: (r) => r.customerName },
          { key: 'customerWhatsapp', label: 'WhatsApp Pelanggan', getValue: (r) => r.customerWhatsapp || '' },
          { key: 'customerAddress', label: 'Alamat Pelanggan', getValue: (r) => r.customerAddress || '' },
          { key: 'itemCount', label: 'Jumlah Item Rincian', getValue: (r) => r.items?.length || 0, defaultDirection: 'desc' },
          { key: 'total', label: 'Total Tagihan', getValue: (r) => toIDR(r.total), defaultDirection: 'desc' },
          { key: 'paidAmount', label: 'Nominal Dibayar', getValue: (r) => toIDR(r.paidAmount), defaultDirection: 'desc' },
          {
            key: 'remaining',
            label: 'Sisa Tagihan',
            getValue: (r) => Math.max(0, toIDR(r.total) - (r.status === 'Lunas' ? toIDR(r.total) : toIDR(r.paidAmount))),
            defaultDirection: 'desc',
          },
          { key: 'status', label: 'Status Pembayaran', getValue: (r) => r.status },
          { key: 'paymentMethod', label: 'Metode Pembayaran', getValue: (r) => r.paymentMethod || '' },
          { key: 'bankInfo', label: 'Info Rekening Bank', getValue: (r) => r.bankInfo || '' },
          { key: 'sync', label: 'Kesesuaian Transaksi', getValue: (r) => checkMatch(r).status },
          { key: 'notes', label: 'Catatan', getValue: (r) => r.notes || '' },
        ]}
        columns={[
          { key: 'num', header: 'No. Invoice', sortValue: (r) => r.invoiceNumber, render: (r) => <span className="tabular-nums text-xs font-semibold">{r.invoiceNumber}</span> },
          {
            key: 'date',
            header: 'Tanggal / Jatuh Tempo',
            sortValue: (r) => r.invoiceDate,
            defaultSortDirection: 'desc',
            render: (r) => (
              <div>
                <span className="tabular-nums text-xs">{r.invoiceDate} · {r.dueDate}</span>
                {(r.periodStart || r.periodEnd) && (
                  <p className="text-[10px] text-[#4A6357] dark:text-[#98B4A6] tabular-nums">
                    Periode: {r.periodStart || '-'} s.d. {r.periodEnd || '-'}
                  </p>
                )}
              </div>
            ),
          },
          {
            key: 'cust',
            header: 'Pelanggan',
            sortValue: (r) => r.customerName,
            render: (r) => (
              <div>
                <p className="text-xs font-medium">{r.customerName}</p>
                <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">{r.customerWhatsapp || '-'}</p>
              </div>
            ),
          },
          {
            key: 'total',
            header: 'Total',
            align: 'right',
            sortValue: (r) => toIDR(r.total),
            defaultSortDirection: 'desc',
            render: (r) => (
              <div>
                <span className="font-semibold">{formatIDR(r.total)}</span>
                {r.status === 'Sebagian' && toIDR(r.paidAmount) > 0 && (
                  <p className="text-[10px] text-[#4A6357] dark:text-[#98B4A6]">
                    Dibayar: {formatIDR(r.paidAmount)}
                  </p>
                )}
              </div>
            ),
          },
          {
            key: 'status',
            header: 'Status',
            sortValue: (r) => r.status,
            render: (r) => {
              const badgeCls =
                r.status === 'Lunas'
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                  : r.status === 'Sebagian'
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
                  : 'bg-[#BB8A52]/15 text-[#8A5F2E] dark:text-[#E7C08E] border-[#BB8A52]/30';
              return canEdit ? (
                <button
                  type="button"
                  onClick={() => openStatusModal(r)}
                  title="Klik untuk ubah status invoice & sinkron transaksi"
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold hover:opacity-85 ${badgeCls}`}
                >
                  {r.status}
                  <ArrowRightLeft className="w-3 h-3 opacity-75" />
                </button>
              ) : (
                <span className={`inline-flex items-center px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${badgeCls}`}>
                  {r.status}
                </span>
              );
            },
          },
          {
            key: 'sync',
            header: 'Kesesuaian Transaksi',
            sortValue: (r) => checkMatch(r).status,
            render: (r) => {
              const m = checkMatch(r);
              return (
                <span className={`inline-flex items-center gap-1 text-xs ${m.ok ? 'text-[#6D9773]' : 'text-[#BB8A52]'}`}>
                  {m.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                  {m.status}
                </span>
              );
            },
          },
          {
            key: 'actions',
            header: 'Aksi',
            align: 'right',
            render: (r) => (
              <div className="inline-flex items-center gap-1">
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => openStatusModal(r)}
                    title="Ubah Status Invoice"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[#DCE5DE] dark:border-[#1E3D31] text-[11px] font-semibold text-[#0C3B2E] dark:text-[#6D9773] hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                  >
                    <ArrowRightLeft className="w-3 h-3" />
                    Ubah Status
                  </button>
                )}
                <motion.button
                  type="button"
                  layoutId={previewInvoice?.id === r.id ? undefined : `invoice-hero-${r.id}`}
                  onClick={() => setPreviewInvoice(r)}
                  title="Pratinjau & Cetak A4"
                  className="p-1.5 rounded-lg hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                >
                  <Printer className="w-3.5 h-3.5" />
                </motion.button>
                {canExport && userAccount && (
                  <button
                    type="button"
                    onClick={() => exportInvoiceA4Pdf(r, settings, userAccount)}
                    title="Download PDF"
                    className="p-1.5 rounded-lg hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                )}
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => openEdit(r)}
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

      {/* Invoice Create/Edit Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingId ? 'Edit Invoice' : 'Buat Invoice Penjualan'}
        maxWidthClass="max-w-3xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          {/* Auto-Invoice by Date Range & Customer */}
          <div className="rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] bg-[#F6F8F6] dark:bg-[#122A21]/70 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-[#0C3B2E] dark:text-[#6D9773]">
                  Rincian Produk Otomatis Berdasarkan Rentang Tanggal
                </p>
                <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
                  Pilih rentang tanggal dan pelanggan — rincian produk terisi otomatis dari data penjualan.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 text-[11px] font-medium cursor-pointer px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#0D211A] border border-[#DCE5DE] dark:border-[#1E3D31]">
                  <input
                    type="checkbox"
                    checked={autoSyncPeriod}
                    onChange={(e) => setAutoSyncPeriod(e.target.checked)}
                    className="accent-[#0C3B2E]"
                  />
                  Sinkron Otomatis
                </label>
                <button
                  type="button"
                  onClick={() => handleLoadAutoInvoice()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Muat Ulang
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium mb-1">Periode Mulai</label>
                <input
                  type="date"
                  value={periodStart}
                  onChange={(e) => setPeriodStart(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs rounded-lg bg-white dark:bg-[#0D211A] border border-[#DCE5DE] dark:border-[#1E3D31]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium mb-1">Periode Akhir</label>
                <input
                  type="date"
                  value={periodEnd}
                  onChange={(e) => setPeriodEnd(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs rounded-lg bg-white dark:bg-[#0D211A] border border-[#DCE5DE] dark:border-[#1E3D31]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium mb-1">Mode Rincian Produk</label>
                <SearchableSelect
                  value={itemGroupingMode}
                  onChange={(val) => setItemGroupingMode(val as 'detail' | 'grouped')}
                  options={[
                    { value: 'detail', label: 'Rinci per Tanggal Transaksi' },
                    { value: 'grouped', label: 'Gabung per Produk & Harga' },
                  ]}
                  ariaLabel="Mode Rincian Produk"
                />
              </div>
            </div>

            {autoSyncPeriod && customerName.trim() && (
              <div
                className={`rounded-lg px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                  autoSyncMeta && autoSyncMeta.count > 0
                    ? 'bg-[#6D9773]/15 text-[#0C3B2E] dark:text-[#A8D5B0]'
                    : 'bg-[#BB8A52]/15 text-[#8A5F2E] dark:text-[#E7C08E]'
                }`}
              >
                <span>
                  {autoSyncMeta && autoSyncMeta.count > 0
                    ? `Terintegrasi Otomatis: ${autoSyncMeta.count} penjualan (${autoSyncMeta.totalKg} kg) untuk ${customerName} pada ${periodStart} s.d. ${periodEnd}.`
                    : `Belum ada penjualan untuk ${customerName} pada rentang ${periodStart} s.d. ${periodEnd}.`}
                </span>
              </div>
            )}

            {periodCustomerSummaries.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
                  Pelanggan aktif pada rentang ini (klik untuk pilih & sinkron otomatis):
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {periodCustomerSummaries.slice(0, 8).map((c) => (
                    <button
                      key={c.name}
                      type="button"
                      onClick={() => handleLoadAutoInvoice(c.name)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] transition-colors ${
                        customerName.trim().toLowerCase() === c.name.toLowerCase()
                          ? 'bg-[#0C3B2E] text-white border-[#0C3B2E] dark:bg-[#6D9773] dark:text-[#07130F] dark:border-[#6D9773]'
                          : 'bg-white dark:bg-[#0D211A] border-[#DCE5DE] dark:border-[#1E3D31] hover:border-[#0C3B2E]'
                      }`}
                    >
                      {c.name} · {c.count}x ({c.totalKg.toFixed(1)} kg · {formatIDR(c.totalAmount)})
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Atau Hubungkan 1 Transaksi Penjualan Spesifik (Opsional)</label>
            <SearchableSelect
              value={transactionId}
              onChange={linkFromSalesTrx}
              options={[
                { value: '', label: '-- Buat Manual / Multi-Transaksi dari Periode --' },
                ...salesTrxList.map((t) => ({
                  value: t.id,
                  label: `${t.trxNumber} · ${t.date} · ${t.counterparty || 'Umum'} · ${formatIDR(t.total)}`,
                })),
              ]}
              ariaLabel="Hubungkan Transaksi Penjualan"
            />
            {transactionIds.length > 0 && (
              <p className="text-[11px] text-[#6D9773] mt-1">
                Terhubung dengan {transactionIds.length} transaksi penjualan.
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Tanggal Invoice</label>
              <input
                type="date"
                required
                value={invoiceDate}
                onChange={(e) => setInvoiceDate(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Jatuh Tempo</label>
              <input
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Status</label>
              <SearchableSelect
                value={status}
                onChange={(val) => {
                  const next = val as 'Lunas' | 'Piutang' | 'Sebagian';
                  setStatus(next);
                  if (next === 'Lunas') setPaidAmount(invoiceTotal);
                  else if (next === 'Piutang') setPaidAmount(0);
                  else if (paidAmount <= 0 || paidAmount >= invoiceTotal) {
                    setPaidAmount(Math.round(invoiceTotal / 2));
                  }
                }}
                options={invoiceStatusOptions}
                ariaLabel="Status Invoice"
              />
            </div>
          </div>

          {status === 'Sebagian' && (
            <div>
              <label className="block text-xs font-medium mb-1">Nominal Dibayar Sebagian (Rp)</label>
              <input
                type="number"
                min="0"
                max={invoiceTotal}
                value={paidAmount}
                onChange={(e) => setPaidAmount(toIDR(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Pelanggan / Tujuan Penagihan</label>
              <input
                list="inv-custs"
                required
                value={customerName}
                onChange={(e) => {
                  setCustomerName(e.target.value);
                  autofillCustomerMeta(e.target.value);
                }}
                placeholder="Nama pelanggan / toko"
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
              <datalist id="inv-custs">
                {customerSuggestionNames.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Nomor WhatsApp</label>
              <input
                type="text"
                value={customerWhatsapp}
                onChange={(e) => setCustomerWhatsapp(e.target.value)}
                placeholder="08xxxxxxxxxx"
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Metode Pembayaran</label>
              <SearchableSelect
                value={paymentMethod}
                onChange={setPaymentMethod}
                options={formPaymentMethods}
                ariaLabel="Metode Pembayaran Invoice"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Alamat Pelanggan</label>
            <input
              type="text"
              value={customerAddress}
              onChange={(e) => setCustomerAddress(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
            />
          </div>

          {/* Line Items */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <label className="text-xs font-semibold">
                  Rincian Produk ({items.length} baris · Periode {periodStart || '-'} s.d. {periodEnd || '-'})
                </label>
              </div>
              <button
                type="button"
                onClick={() => {
                  const defaultProd = activeProducts[0] || products[0];
                  const unitPrice = defaultProd?.numericValue || 16000;
                  setAutoSyncPeriod(false);
                  setItems((prev) => [
                    ...prev,
                    {
                      date: periodEnd || invoiceDate,
                      product: defaultProd?.label || 'Jamur Tiram',
                      quantity: 1,
                      unit: defaultProd?.value || 'KG',
                      unitPrice,
                      subtotal: unitPrice,
                    },
                  ]);
                }}
                className="text-xs font-semibold text-[#0C3B2E] dark:text-[#6D9773]"
              >
                + Tambah Baris Manual
              </button>
            </div>

            {productRangeSummary.length > 0 && (
              <div className="rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] bg-[#F6F8F6] dark:bg-[#122A21]/60 p-2.5">
                <p className="text-[11px] font-semibold text-[#4A6357] dark:text-[#98B4A6] mb-1.5">
                  Rekapitulasi Produk Rentang {periodStart || '-'} s.d. {periodEnd || '-'}:
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {productRangeSummary.map((sum) => (
                    <div
                      key={`${sum.product}-${sum.unit}`}
                      className="flex items-center justify-between text-[11px] px-2.5 py-1 rounded-lg bg-white dark:bg-[#0D211A] border border-[#DCE5DE] dark:border-[#1E3D31]"
                    >
                      <span className="font-medium truncate mr-2">
                        {sum.product} ({sum.lines}x)
                      </span>
                      <span className="tabular-nums whitespace-nowrap">
                        {sum.totalQty} {sum.unit} · <strong className="text-[#0C3B2E] dark:text-[#6D9773]">{formatIDR(sum.totalAmount)}</strong>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <datalist id="inv-products-list">
              {activeProducts.map((p) => (
                <option key={p.id} value={p.label} />
              ))}
            </datalist>

            <div className="grid grid-cols-12 gap-2 text-[11px] font-medium text-[#4A6357] dark:text-[#98B4A6] px-1">
              <span className="col-span-3">Tanggal</span>
              <span className="col-span-3">Produk</span>
              <span className="col-span-2">Qty</span>
              <span className="col-span-2">Harga</span>
              <span className="col-span-2 text-right">Subtotal</span>
            </div>

            <div className="max-h-60 overflow-y-auto space-y-2 pr-1">
              {items.map((it, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <input
                    type="date"
                    className="col-span-3 px-2 py-1.5 text-xs tabular-nums rounded-lg bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
                    value={it.date || ''}
                    onChange={(e) => {
                      setAutoSyncPeriod(false);
                      const next = [...items];
                      next[idx] = { ...next[idx], date: e.target.value };
                      setItems(next);
                    }}
                  />
                  <input
                    list="inv-products-list"
                    className="col-span-3 px-2 py-1.5 text-xs rounded-lg bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
                    value={it.product}
                    onChange={(e) => {
                      const val = e.target.value;
                      setAutoSyncPeriod(false);
                      const matchedProd = products.find(
                        (p) => p.label.trim().toLowerCase() === val.trim().toLowerCase()
                      );
                      const next = [...items];
                      const nextUnit = matchedProd?.value || next[idx].unit;
                      const nextPrice = matchedProd?.numericValue ? toIDR(matchedProd.numericValue) : next[idx].unitPrice;
                      next[idx] = {
                        ...next[idx],
                        product: val,
                        unit: nextUnit,
                        unitPrice: nextPrice,
                        subtotal: toIDR(next[idx].quantity * nextPrice),
                      };
                      setItems(next);
                    }}
                  />
                  <input
                    type="number"
                    step="0.1"
                    className="col-span-2 px-2 py-1.5 text-xs rounded-lg bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
                    value={it.quantity}
                    onChange={(e) => {
                      setAutoSyncPeriod(false);
                      const q = Number(e.target.value);
                      const next = [...items];
                      next[idx] = {
                        ...next[idx],
                        quantity: q,
                        subtotal: toIDR(q * next[idx].unitPrice),
                      };
                      setItems(next);
                    }}
                  />
                  <input
                    type="number"
                    className="col-span-2 px-2 py-1.5 text-xs rounded-lg bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
                    value={it.unitPrice}
                    onChange={(e) => {
                      setAutoSyncPeriod(false);
                      const p = toIDR(e.target.value);
                      const next = [...items];
                      next[idx] = {
                        ...next[idx],
                        unitPrice: p,
                        subtotal: toIDR(next[idx].quantity * p),
                      };
                      setItems(next);
                    }}
                  />
                  <div className="col-span-2 flex items-center justify-end gap-1.5">
                    <span className="text-xs tabular-nums font-semibold truncate">{formatIDR(it.subtotal)}</span>
                    <button
                      type="button"
                      disabled={items.length <= 1}
                      onClick={() => {
                        setAutoSyncPeriod(false);
                        setItems((prev) => prev.filter((_, i) => i !== idx));
                      }}
                      title="Hapus baris"
                      className="text-red-600 text-xs disabled:opacity-30 px-1"
                    >
                      ×
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <div className="text-right text-sm font-bold pt-2">Total Invoice: {formatIDR(invoiceTotal)}</div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Rekening Pembayaran</label>
              <input
                type="text"
                value={bankInfo}
                onChange={(e) => setBankInfo(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Catatan</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
          </div>

          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setFormOpen(false)} className="px-4 py-2 rounded-xl border text-sm">
              Batal
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-sm font-semibold"
            >
              {busy ? 'Menyimpan...' : 'Simpan Invoice'}
            </button>
          </div>
        </form>
      </Modal>

      {/* A4 Printable Invoice Preview Modal */}
      <Modal
        open={Boolean(previewInvoice)}
        onClose={() => setPreviewInvoice(null)}
        title="Pratinjau Invoice A4"
        maxWidthClass="max-w-3xl"
        layoutId={previewInvoice ? `invoice-hero-${previewInvoice.id}` : undefined}
      >
        {previewInvoice && (
          <div className="space-y-6">
            <div className="bg-white text-[#10241C] border border-[#DCE5DE] rounded-xl p-8 space-y-6">
              <div className="flex justify-between items-start border-b border-[#DCE5DE] pb-5">
                <div>
                  <h2 className="text-xl font-bold text-[#0C3B2E]">{settings.farmName}</h2>
                  <p className="text-xs text-[#4A6357] mt-1">{settings.farmAddress}</p>
                  <p className="text-xs text-[#4A6357]">WhatsApp: {settings.farmWhatsapp}</p>
                </div>
                <div className="text-right">
                  <p className="text-2xl font-extrabold text-[#0C3B2E]">INVOICE</p>
                  <p className="text-xs tabular-nums mt-1">{previewInvoice.invoiceNumber}</p>
                  <p className="text-xs font-semibold text-[#BB8A52] mt-0.5">Status: {previewInvoice.status}</p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 text-xs">
                <div>
                  <p className="text-[#4A6357]">Kepada Yth:</p>
                  <p className="text-sm font-bold mt-0.5">{previewInvoice.customerName}</p>
                  <p className="text-[#4A6357]">{previewInvoice.customerAddress || '-'}</p>
                  <p className="text-[#4A6357]">WA: {previewInvoice.customerWhatsapp || '-'}</p>
                </div>
                <div className="text-right space-y-1">
                  <p>Tanggal: <span className="tabular-nums">{previewInvoice.invoiceDate}</span></p>
                  <p>Jatuh Tempo: <span className="tabular-nums">{previewInvoice.dueDate}</span></p>
                  {(previewInvoice.periodStart || previewInvoice.periodEnd) && (
                    <p>
                      Periode Penagihan:{' '}
                      <span className="tabular-nums">
                        {previewInvoice.periodStart || '-'} s.d. {previewInvoice.periodEnd || '-'}
                      </span>
                    </p>
                  )}
                  <p>Metode: {previewInvoice.paymentMethod || '-'}</p>
                </div>
              </div>

              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-[#0C3B2E] text-white">
                    {previewInvoice.items.some((it) => Boolean(it.date)) && (
                      <th className="p-2 text-left">Tanggal</th>
                    )}
                    <th className="p-2 text-left">Produk</th>
                    <th className="p-2 text-right">Qty</th>
                    <th className="p-2 text-left">Satuan</th>
                    <th className="p-2 text-right">Harga</th>
                    <th className="p-2 text-right">Subtotal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE5DE]">
                  {previewInvoice.items.map((it, i) => (
                    <tr key={i}>
                      {previewInvoice.items.some((row) => Boolean(row.date)) && (
                        <td className="p-2 tabular-nums whitespace-nowrap">{it.date || '-'}</td>
                      )}
                      <td className="p-2">{it.product}</td>
                      <td className="p-2 text-right tabular-nums">{it.quantity}</td>
                      <td className="p-2">{it.unit}</td>
                      <td className="p-2 text-right tabular-nums">{formatIDR(it.unitPrice)}</td>
                      <td className="p-2 text-right tabular-nums font-semibold">{formatIDR(it.subtotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="flex justify-between items-end pt-4 border-t border-[#DCE5DE]">
                <div className="text-xs text-[#4A6357] space-y-1">
                  <p className="font-semibold text-[#10241C]">Pembayaran Transfer:</p>
                  <p>{previewInvoice.bankInfo || settings.bankInfo}</p>
                  {previewInvoice.notes && <p>Catatan: {previewInvoice.notes}</p>}
                </div>
                <div className="text-right">
                  <p className="text-xs text-[#4A6357]">Total Tagihan</p>
                  <p className="text-xl font-extrabold tabular-nums text-[#0C3B2E]">
                    {formatIDR(previewInvoice.total)}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 no-print">
              {canEdit && (
                <button
                  type="button"
                  onClick={() => openStatusModal(previewInvoice)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[#0C3B2E] dark:border-[#6D9773] text-[#0C3B2E] dark:text-[#6D9773] text-sm font-semibold"
                >
                  <ArrowRightLeft className="w-4 h-4" />
                  Ubah Status
                </button>
              )}
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-sm font-medium"
              >
                <Printer className="w-4 h-4" />
                Cetak A4
              </button>
              {userAccount && (
                <button
                  type="button"
                  onClick={() => exportInvoiceA4Pdf(previewInvoice, settings, userAccount)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-sm font-semibold"
                >
                  <Download className="w-4 h-4" />
                  Download PDF A4
                </button>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Ubah Status Invoice Modal */}
      <Modal
        open={Boolean(statusTarget)}
        onClose={() => setStatusTarget(null)}
        title="Ubah Status Invoice"
        subtitle="Status transaksi, data penjualan, jurnal double-entry & Dashboard ikut diperbarui otomatis."
        maxWidthClass="max-w-md"
      >
        {statusTarget && (
          <form onSubmit={handleConfirmStatusChange} className="space-y-4">
            <div className="rounded-xl p-3.5 bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] space-y-1 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="tabular-nums font-semibold">{statusTarget.invoiceNumber}</span>
                <span className="font-semibold text-[#0C3B2E] dark:text-[#6D9773]">
                  {formatIDR(statusTarget.total)}
                </span>
              </div>
              <p className="text-[#4A6357] dark:text-[#98B4A6]">Pelanggan: {statusTarget.customerName}</p>
              {(() => {
                const linkedIds = Array.from(
                  new Set(
                    [
                      ...(statusTarget.transactionIds || []),
                      ...(statusTarget.transactionId ? [statusTarget.transactionId] : []),
                    ].filter(Boolean)
                  )
                );
                const linkedNums = transactions
                  .filter((t) => linkedIds.includes(t.id))
                  .map((t) => t.trxNumber);
                return (
                  <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
                    {linkedNums.length > 0
                      ? `Tersambung ke ${linkedNums.length} transaksi (${linkedNums.slice(0, 3).join(', ')}${
                          linkedNums.length > 3 ? `, +${linkedNums.length - 3} lainnya` : ''
                        })`
                      : 'Belum terhubung ke transaksi (hanya memperbarui invoice).'}
                  </p>
                );
              })()}
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-medium">Pilih Status Pembayaran Baru</label>
              <div className="grid grid-cols-3 gap-2">
                {invoiceStatusOptions.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => {
                      setNextStatus(opt);
                      if (opt === 'Sebagian' && (nextPartialPaid <= 0 || nextPartialPaid >= toIDR(statusTarget.total))) {
                        setNextPartialPaid(Math.round(toIDR(statusTarget.total) / 2));
                      }
                    }}
                    className={`py-2 px-3 rounded-xl border text-xs font-semibold transition-colors ${
                      nextStatus === opt
                        ? 'bg-[#0C3B2E] text-white border-[#0C3B2E] dark:bg-[#6D9773] dark:text-[#07130F] dark:border-[#6D9773]'
                        : 'bg-[#F6F8F6] dark:bg-[#122A21] border-[#DCE5DE] dark:border-[#1E3D31]'
                    }`}
                  >
                    {opt}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">Metode Pembayaran</label>
              <SearchableSelect
                value={nextPaymentMethod}
                onChange={setNextPaymentMethod}
                options={quickPaymentMethods}
                ariaLabel="Ubah Metode Pembayaran Invoice"
              />
            </div>

            {nextStatus === 'Sebagian' && (
              <div>
                <label className="block text-xs font-medium mb-1">
                  Nominal Sudah Dibayar (Maks {formatIDR(Math.max(0, toIDR(statusTarget.total) - 1))})
                </label>
                <input
                  type="number"
                  min="1"
                  max={Math.max(1, toIDR(statusTarget.total) - 1)}
                  required
                  value={nextPartialPaid}
                  onChange={(e) => setNextPartialPaid(toIDR(e.target.value))}
                  className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
                />
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setStatusTarget(null)}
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

      <ConfirmModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="Hapus Invoice?"
        message={`Invoice ${deleteTarget?.invoiceNumber} akan dihapus permanen.`}
        confirmLabel="Hapus"
        danger
        loading={busy}
      />
    </div>
  );
}
