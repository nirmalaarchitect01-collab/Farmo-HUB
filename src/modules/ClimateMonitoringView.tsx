import { useMemo, useState } from 'react';
import { Download, Edit3, Plus, Trash2 } from 'lucide-react';
import { deleteDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useApp } from '../context/AppContext';
import { tenantDoc } from '../lib/tenantDb';
import { hasUserPermission } from '../lib/rbac';
import { getActiveCyclesList } from '../lib/masterOptions';
import { evaluateClimate, formatNumber } from '../lib/accountingEngine';
import { exportRowsToExcel, exportTableToPdf } from '../lib/excelPdf';
import { makeId, writeAuditLog } from '../services/firestoreService';
import { SortDirection, SortOption, sortRowsByOption } from '../lib/sorting';
import { ConfirmModal, DataTable, Modal, SearchableSelect, StatCard, TableSortBar, useToast } from '../components/ui/UiPrimitives';
import { MasterSyncStrip } from '../components/ui/MasterSyncStrip';
import { ClimateRecord } from '../types/ims';

export function ClimateMonitoringView() {
  const { userAccount, isOverviewReadOnly, climate, cycles, settings, refreshAllData } = useApp();
  const { pushToast } = useToast();

  const canCreate = !isOverviewReadOnly && hasUserPermission(userAccount, 'climate', 'create');
  const canEdit = !isOverviewReadOnly && hasUserPermission(userAccount, 'climate', 'edit');
  const canDelete = !isOverviewReadOnly && hasUserPermission(userAccount, 'climate', 'delete');
  const canExport = hasUserPermission(userAccount, 'climate', 'export');

  const today = new Date().toISOString().slice(0, 10);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingClimate, setEditingClimate] = useState<ClimateRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ClimateRecord | null>(null);
  const [busy, setBusy] = useState(false);

  const [date, setDate] = useState(today);
  const [cycleId, setCycleId] = useState(cycles[0]?.code || 'SIKLUS_1');
  const [temp07, setTemp07] = useState(24.5);
  const [rh07, setRh07] = useState(86);
  const [temp12, setTemp12] = useState(28.0);
  const [rh12, setRh12] = useState(78);
  const [temp15, setTemp15] = useState(26.5);
  const [rh15, setRh15] = useState(82);

  const previewEval = useMemo(
    () => evaluateClimate(temp07, rh07, temp12, rh12, temp15, rh15, settings),
    [temp07, rh07, temp12, rh12, temp15, rh15, settings]
  );

  const periksaDays = climate.filter((c) => c.tempStatus !== 'AMAN' || c.rhStatus !== 'AMAN').length;
  const hotDays = climate.filter((c) => c.tempStatus === 'Terlalu Panas').length;
  const humidDays = climate.filter((c) => c.rhStatus === 'Terlalu Lembap').length;
  const dryDays = climate.filter((c) => c.rhStatus === 'Terlalu Kering').length;

  const [monthSortKey, setMonthSortKey] = useState('');
  const [monthSortDir, setMonthSortDir] = useState<SortDirection>('desc');

  const monthlySummary = useMemo(() => {
    const map = new Map<string, { month: string; count: number; sumT: number; sumRh: number }>();
    for (const c of climate) {
      const m = c.date.slice(0, 7);
      const prev = map.get(m) || { month: m, count: 0, sumT: 0, sumRh: 0 };
      prev.count += 1;
      prev.sumT += Number(c.avgTemp) || 0;
      prev.sumRh += Number(c.avgRh) || 0;
      map.set(m, prev);
    }
    return Array.from(map.values()).map((r) => ({
      month: r.month,
      avgTemp: r.sumT / r.count,
      avgRh: r.sumRh / r.count,
      days: r.count,
    }));
  }, [climate]);

  const monthSortOptions = useMemo<SortOption<(typeof monthlySummary)[number]>[]>(
    () => [
      { key: 'month', label: 'Bulan', defaultDirection: 'desc', getValue: (r) => r.month },
      { key: 'days', label: 'Hari Tercatat', defaultDirection: 'desc', getValue: (r) => r.days },
      { key: 'avgTemp', label: 'Rata-rata Suhu (°C)', defaultDirection: 'desc', getValue: (r) => r.avgTemp },
      { key: 'avgRh', label: 'Rata-rata RH (%)', defaultDirection: 'desc', getValue: (r) => r.avgRh },
    ],
    []
  );

  const sortedMonthlySummary = useMemo(
    () => sortRowsByOption(monthlySummary, monthSortOptions.find((o) => o.key === monthSortKey), monthSortDir),
    [monthlySummary, monthSortOptions, monthSortKey, monthSortDir]
  );

  const chartData = useMemo(
    () =>
      [...climate]
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(-30)
        .map((c) => ({ date: c.date.slice(5), avgTemp: c.avgTemp, avgRh: c.avgRh })),
    [climate]
  );

  const openNew = () => {
    setEditingClimate(null);
    setDate(today);
    setCycleId(cycles[0]?.code || 'SIKLUS_1');
    setTemp07(24.5);
    setRh07(86);
    setTemp12(28.0);
    setRh12(78);
    setTemp15(26.5);
    setRh15(82);
    setModalOpen(true);
  };

  const openEdit = (c: ClimateRecord) => {
    setEditingClimate(c);
    setDate(c.date);
    setCycleId(c.cycleId || cycles[0]?.code || 'SIKLUS_1');
    setTemp07(Number(c.temp07));
    setRh07(Number(c.rh07));
    setTemp12(Number(c.temp12));
    setRh12(Number(c.rh12));
    setTemp15(Number(c.temp15));
    setRh15(Number(c.rh15));
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userAccount) return;
    setBusy(true);
    try {
      if (editingClimate) {
        await updateDoc(tenantDoc(userAccount, 'climateMonitoring', editingClimate.id), {
          date,
          cycleId,
          temp07: Number(temp07),
          rh07: Number(rh07),
          temp12: Number(temp12),
          rh12: Number(rh12),
          temp15: Number(temp15),
          rh15: Number(rh15),
          ...previewEval,
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog({
          user: userAccount,
          actionType: 'Edit Monitoring Kumbung',
          module: 'climate',
          targetId: editingClimate.id,
          afterSummary: `${date} · Suhu ${previewEval.avgTemp}°C · RH ${previewEval.avgRh}%`,
          description: `Memperbarui monitoring suhu & RH tanggal ${date}.`,
        });
        pushToast('success', 'Monitoring kumbung diperbarui');
      } else {
        const id = makeId('clm');
        await setDoc(tenantDoc(userAccount, 'climateMonitoring', id), {
          date,
          cycleId,
          temp07: Number(temp07),
          rh07: Number(rh07),
          temp12: Number(temp12),
          rh12: Number(rh12),
          temp15: Number(temp15),
          rh15: Number(rh15),
          ...previewEval,
          createdBy: userAccount.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog({
          user: userAccount,
          actionType: 'Input Monitoring Kumbung',
          module: 'climate',
          targetId: id,
          afterSummary: `${date} · Suhu ${previewEval.avgTemp}°C · RH ${previewEval.avgRh}%`,
          description: `Mencatat monitoring suhu & RH tanggal ${date} (${previewEval.warning}).`,
        });
        pushToast('success', 'Monitoring kumbung tersimpan');
      }
      setModalOpen(false);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menyimpan monitoring', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget || !userAccount) return;
    setBusy(true);
    try {
      await deleteDoc(tenantDoc(userAccount, 'climateMonitoring', deleteTarget.id));
      await writeAuditLog({
        user: userAccount,
        actionType: 'Hapus Monitoring',
        module: 'climate',
        targetId: deleteTarget.id,
        description: `Menghapus monitoring suhu & RH tanggal ${deleteTarget.date}.`,
      });
      setDeleteTarget(null);
      pushToast('success', 'Data monitoring dihapus');
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menghapus data monitoring', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <MasterSyncStrip section="Operasional" compact />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Hari Kondisi PERIKSA"
          value={`${periksaDays} hari`}
          subtext={`Batas: ${settings.tempMin}–${settings.tempMax}°C · RH ${settings.rhMin}–${settings.rhMax}%`}
          tone={periksaDays > 0 ? 'warning' : 'positive'}
        />
        <StatCard label="Hari Terlalu Panas" value={`${hotDays} hari`} />
        <StatCard label="Hari Terlalu Lembap" value={`${humidDays} hari`} />
        <StatCard label="Hari Terlalu Kering" value={`${dryDays} hari`} tone="gold" />
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="ios-glass-card rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-semibold">Grafik Rata-rata Suhu Harian (°C)</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#DCE5DE" opacity={0.4} />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} domain={['auto', 'auto']} />
                <Tooltip />
                <Line type="monotone" dataKey="avgTemp" name="Rata-rata Suhu (°C)" stroke="#BB8A52" strokeWidth={2.5} dot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="ios-glass-card rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-semibold">Grafik Rata-rata Kelembapan Harian (RH %)</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#DCE5DE" opacity={0.4} />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} domain={['auto', 'auto']} />
                <Tooltip />
                <Line type="monotone" dataKey="avgRh" name="Rata-rata RH (%)" stroke="#6D9773" strokeWidth={2.5} dot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Monthly Averages */}
      {monthlySummary.length > 0 && (
        <div className="ios-glass-card rounded-2xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Rata-rata Iklim Kumbung Bulanan</h3>
            <TableSortBar
              sortOptions={monthSortOptions}
              sortKey={monthSortKey}
              sortDirection={monthSortDir}
              onChangeSort={(k, d) => {
                setMonthSortKey(k);
                setMonthSortDir(d);
              }}
            />
          </div>
          <table className="w-full text-xs">
            <thead className="bg-[#EDF2EE] dark:bg-[#122A21] text-[#4A6357] dark:text-[#98B4A6]">
              <tr>
                <th className="px-3 py-2 text-left">Bulan</th>
                <th className="px-3 py-2 text-right">Hari Tercatat</th>
                <th className="px-3 py-2 text-right">Rata-rata Suhu</th>
                <th className="px-3 py-2 text-right">Rata-rata RH</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31]">
              {sortedMonthlySummary.map((m) => (
                <tr key={m.month}>
                  <td className="px-3 py-2 tabular-nums">{m.month}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{m.days}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatNumber(m.avgTemp, 2)} °C</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatNumber(m.avgRh, 2)} %</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <DataTable
        data={climate}
        searchPlaceholder="Cari tanggal atau peringatan..."
        searchFilter={(r, q) => [r.date, r.tempStatus, r.rhStatus, r.warning].filter(Boolean).some((v) => String(v).toLowerCase().includes(q))}
        sortOptions={[
          { key: 'date', label: 'Tanggal', defaultDirection: 'desc', getValue: (r) => r.date },
          { key: 'cycleId', label: 'Siklus', getValue: (r) => r.cycleId || '' },
          { key: '07', label: 'Suhu 07:00 (°C)', defaultDirection: 'desc', getValue: (r) => Number(r.temp07) || 0 },
          { key: 'rh07', label: 'RH 07:00 (%)', defaultDirection: 'desc', getValue: (r) => Number(r.rh07) || 0 },
          { key: '12', label: 'Suhu 12:00 (°C)', defaultDirection: 'desc', getValue: (r) => Number(r.temp12) || 0 },
          { key: 'rh12', label: 'RH 12:00 (%)', defaultDirection: 'desc', getValue: (r) => Number(r.rh12) || 0 },
          { key: '15', label: 'Suhu 15:00 (°C)', defaultDirection: 'desc', getValue: (r) => Number(r.temp15) || 0 },
          { key: 'rh15', label: 'RH 15:00 (%)', defaultDirection: 'desc', getValue: (r) => Number(r.rh15) || 0 },
          { key: 'avg', label: 'Rata-rata Suhu (°C)', defaultDirection: 'desc', getValue: (r) => Number(r.avgTemp) || 0 },
          { key: 'avgRh', label: 'Rata-rata RH (%)', defaultDirection: 'desc', getValue: (r) => Number(r.avgRh) || 0 },
          { key: 'tempStatus', label: 'Status Suhu', getValue: (r) => r.tempStatus || '' },
          { key: 'rhStatus', label: 'Status Kelembapan', getValue: (r) => r.rhStatus || '' },
          { key: 'warn', label: 'Status & Peringatan', getValue: (r) => r.warning || '' },
        ]}
        headerExtra={
          <div className="flex flex-wrap items-center gap-2">
            {canExport && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    exportRowsToExcel({
                      fileName: 'Monitoring_Suhu_RH_Tiramo.xlsx',
                      sheetName: 'Monitoring Kumbung',
                      columns: [
                        { key: 'date', header: 'Tanggal', width: 14 },
                        { key: 'temp07', header: 'Suhu 07:00', width: 12, isNumber: true },
                        { key: 'rh07', header: 'RH 07:00', width: 12, isNumber: true },
                        { key: 'temp12', header: 'Suhu 12:00', width: 12, isNumber: true },
                        { key: 'rh12', header: 'RH 12:00', width: 12, isNumber: true },
                        { key: 'temp15', header: 'Suhu 15:00', width: 12, isNumber: true },
                        { key: 'rh15', header: 'RH 15:00', width: 12, isNumber: true },
                        { key: 'avgTemp', header: 'Rata2 Suhu', width: 12, isNumber: true },
                        { key: 'avgRh', header: 'Rata2 RH', width: 12, isNumber: true },
                        { key: 'warning', header: 'Peringatan', width: 28 },
                      ],
                      rows: climate as unknown as Record<string, unknown>[],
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
                        title: 'Laporan Monitoring Suhu & Kelembapan Kumbung',
                        periodLabel: 'Riwayat Harian',
                        settings,
                        user: userAccount,
                        headers: ['Tanggal', '07:00', '12:00', '15:00', 'Rata2 Suhu', 'Rata2 RH', 'Status'],
                        rows: climate.map((c) => [
                          c.date,
                          `${c.temp07}°C / ${c.rh07}%`,
                          `${c.temp12}°C / ${c.rh12}%`,
                          `${c.temp15}°C / ${c.rh15}%`,
                          `${c.avgTemp}°C`,
                          `${c.avgRh}%`,
                          c.warning || 'AMAN',
                        ]),
                        fileName: 'Monitoring_Kumbung_Tiramo.pdf',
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
                onClick={openNew}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold"
              >
                <Plus className="w-4 h-4" />
                Input Suhu & RH
              </button>
            )}
          </div>
        }
        columns={[
          { key: 'date', header: 'Tanggal', sortValue: (r) => r.date, defaultSortDirection: 'desc', render: (r) => <span className="tabular-nums text-xs">{r.date}</span> },
          { key: '07', header: '07:00', sortValue: (r) => Number(r.temp07) || 0, defaultSortDirection: 'desc', render: (r) => <span className="tabular-nums text-xs">{r.temp07}°C · {r.rh07}%</span> },
          { key: '12', header: '12:00', sortValue: (r) => Number(r.temp12) || 0, defaultSortDirection: 'desc', render: (r) => <span className="tabular-nums text-xs">{r.temp12}°C · {r.rh12}%</span> },
          { key: '15', header: '15:00', sortValue: (r) => Number(r.temp15) || 0, defaultSortDirection: 'desc', render: (r) => <span className="tabular-nums text-xs">{r.temp15}°C · {r.rh15}%</span> },
          { key: 'avg', header: 'Rata-rata', sortValue: (r) => Number(r.avgTemp) || 0, defaultSortDirection: 'desc', render: (r) => <span className="tabular-nums font-semibold text-xs">{r.avgTemp}°C · {r.avgRh}%</span> },
          {
            key: 'warn',
            header: 'Status & Peringatan',
            sortValue: (r) => r.warning || '',
            render: (r) => (
              <span className={`text-xs font-medium ${r.tempStatus === 'AMAN' && r.rhStatus === 'AMAN' ? 'text-[#6D9773]' : 'text-[#BB8A52]'}`}>
                {r.warning}
              </span>
            ),
          },
          ...(canEdit || canDelete
            ? [
                {
                  key: 'del',
                  header: 'Aksi',
                  align: 'right' as const,
                  render: (r: ClimateRecord) => (
                    <div className="inline-flex items-center gap-1">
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
              ]
            : []),
        ]}
      />

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingClimate ? 'Edit Monitoring Suhu & RH Harian' : 'Input Monitoring Suhu & RH Harian'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Tanggal</label>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Siklus</label>
              <SearchableSelect
                ariaLabel="Siklus monitoring kumbung"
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

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Suhu 07:00 (°C)</label>
              <input type="number" step="0.1" value={temp07} onChange={(e) => setTemp07(Number(e.target.value))} className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]" />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Suhu 12:00 (°C)</label>
              <input type="number" step="0.1" value={temp12} onChange={(e) => setTemp12(Number(e.target.value))} className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]" />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Suhu 15:00 (°C)</label>
              <input type="number" step="0.1" value={temp15} onChange={(e) => setTemp15(Number(e.target.value))} className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]" />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">RH 07:00 (%)</label>
              <input type="number" step="0.1" value={rh07} onChange={(e) => setRh07(Number(e.target.value))} className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]" />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">RH 12:00 (%)</label>
              <input type="number" step="0.1" value={rh12} onChange={(e) => setRh12(Number(e.target.value))} className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]" />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">RH 15:00 (%)</label>
              <input type="number" step="0.1" value={rh15} onChange={(e) => setRh15(Number(e.target.value))} className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]" />
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-[#EDF2EE] dark:bg-[#122A21] text-xs space-y-1">
            <p className="font-semibold">
              Rata-rata Otomatis: {previewEval.avgTemp}°C · RH {previewEval.avgRh}%
            </p>
            <p className="text-[#4A6357] dark:text-[#98B4A6]">
              Status Suhu: {previewEval.tempStatus} · Status Kelembapan: {previewEval.rhStatus} · {previewEval.warning}
            </p>
          </div>

          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-xl border text-sm">
              Batal
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-sm font-semibold"
            >
              {busy ? 'Menyimpan...' : 'Simpan Monitoring'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="Hapus Data Monitoring?"
        message={`Catatan monitoring tanggal ${deleteTarget?.date} akan dihapus.`}
        confirmLabel="Hapus"
        danger
        loading={busy}
      />
    </div>
  );
}
