import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { IOS_SPRING_SNAPPY } from '../lib/motion';
import {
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
import { formatIDR, formatNumber, toIDR } from '../lib/accountingEngine';
import { SearchableSelect, StatCard, TableSortBar } from '../components/ui/UiPrimitives';
import { MasterSyncStrip } from '../components/ui/MasterSyncStrip';
import { SortDirection, SortOption, sortRowsByOption } from '../lib/sorting';

export function SalesMonitorView() {
  const { sales, cycles } = useApp();
  const [yearFilter, setYearFilter] = useState('');
  const [monthFilter, setMonthFilter] = useState('');
  const [granularity, setGranularity] = useState<'monthly' | 'weekly' | 'daily'>('monthly');
  const [periodSortKey, setPeriodSortKey] = useState('');
  const [periodSortDir, setPeriodSortDir] = useState<SortDirection>('desc');
  const [cycleSortKey, setCycleSortKey] = useState('');
  const [cycleSortDir, setCycleSortDir] = useState<SortDirection>('desc');

  const years = Array.from(new Set(sales.map((s) => s.date.slice(0, 4)))).sort().reverse();

  const filtered = useMemo(() => {
    return sales.filter((s) => {
      if (yearFilter && !s.date.startsWith(yearFilter)) return false;
      if (monthFilter && s.date.slice(5, 7) !== monthFilter) return false;
      return true;
    });
  }, [sales, yearFilter, monthFilter]);

  const totalVolumeKg = filtered.reduce((s, x) => s + (Number(x.volumeKg) || 0), 0);
  const totalOmzet = filtered
    .filter((x) => !x.isFree && !x.isConsignment && x.productOwner === 'Tiramo Farm')
    .reduce((s, x) => s + toIDR(x.total), 0);
  const avgPricePerKg = totalVolumeKg > 0 ? Math.round(totalOmzet / totalVolumeKg) : 0;

  const series = useMemo(() => {
    const map = new Map<string, { period: string; omzet: number; volumeKg: number; count: number }>();
    for (const s of filtered) {
      let key = s.date.slice(0, 7);
      if (granularity === 'daily') key = s.date;
      else if (granularity === 'weekly') {
        const d = new Date(s.date);
        const start = new Date(d);
        start.setDate(d.getDate() - d.getDay());
        key = start.toISOString().slice(0, 10);
      }
      const prev = map.get(key) || { period: key, omzet: 0, volumeKg: 0, count: 0 };
      if (!s.isFree && !s.isConsignment && s.productOwner === 'Tiramo Farm') prev.omzet += toIDR(s.total);
      prev.volumeKg += Number(s.volumeKg) || 0;
      prev.count += 1;
      map.set(key, prev);
    }
    const sorted = Array.from(map.values()).sort((a, b) => a.period.localeCompare(b.period));
    return sorted.map((row, idx) => {
      const prevOmzet = idx > 0 ? sorted[idx - 1].omzet : 0;
      const growthPct = prevOmzet > 0 ? ((row.omzet - prevOmzet) / prevOmzet) * 100 : 0;
      const avgPrice = row.volumeKg > 0 ? Math.round(row.omzet / row.volumeKg) : 0;
      return { ...row, growthPct, avgPrice };
    });
  }, [filtered, granularity]);

  const byBuyer = useMemo(() => {
    const map = new Map<string, { name: string; omzet: number; kg: number; count: number }>();
    for (const s of filtered) {
      const k = s.buyerType || 'Umum';
      const prev = map.get(k) || { name: k, omzet: 0, kg: 0, count: 0 };
      prev.omzet += toIDR(s.total);
      prev.kg += Number(s.volumeKg) || 0;
      prev.count += 1;
      map.set(k, prev);
    }
    return Array.from(map.values());
  }, [filtered]);

  const byCycle = useMemo(() => {
    const map = new Map<string, { name: string; omzet: number; kg: number; count: number }>();
    for (const s of filtered) {
      const k = s.cycleId || 'Lainnya';
      const label = cycles.find((c) => c.code === k)?.label || k;
      const prev = map.get(k) || { name: label, omzet: 0, kg: 0, count: 0 };
      prev.omzet += toIDR(s.total);
      prev.kg += Number(s.volumeKg) || 0;
      prev.count += 1;
      map.set(k, prev);
    }
    return Array.from(map.values());
  }, [filtered, cycles]);

  const latestGrowth = series.length > 1 ? series[series.length - 1].growthPct : 0;

  type SeriesRow = (typeof series)[number];
  type CycleRow = (typeof byCycle)[number];

  const periodSortOptions = useMemo<SortOption<SeriesRow>[]>(
    () => [
      { key: 'period', label: 'Periode', getValue: (r) => r.period, defaultDirection: 'desc' },
      { key: 'count', label: 'Jumlah Transaksi', getValue: (r) => r.count, defaultDirection: 'desc' },
      { key: 'volumeKg', label: 'Volume (KG)', getValue: (r) => r.volumeKg, defaultDirection: 'desc' },
      { key: 'avgPrice', label: 'Harga Rata2 / KG', getValue: (r) => r.avgPrice, defaultDirection: 'desc' },
      { key: 'omzet', label: 'Omzet', getValue: (r) => r.omzet, defaultDirection: 'desc' },
      { key: 'growthPct', label: 'Pertumbuhan (%)', getValue: (r) => r.growthPct, defaultDirection: 'desc' },
    ],
    []
  );

  const cycleSortOptions = useMemo<SortOption<CycleRow>[]>(
    () => [
      { key: 'name', label: 'Siklus Produksi', getValue: (c) => c.name },
      { key: 'kg', label: 'Volume (KG)', getValue: (c) => c.kg, defaultDirection: 'desc' },
      { key: 'omzet', label: 'Nilai Penjualan', getValue: (c) => c.omzet, defaultDirection: 'desc' },
      { key: 'count', label: 'Jumlah Transaksi', getValue: (c) => c.count, defaultDirection: 'desc' },
    ],
    []
  );

  const sortedSeries = useMemo(
    () =>
      sortRowsByOption(
        series,
        periodSortOptions.find((o) => o.key === periodSortKey),
        periodSortDir
      ),
    [series, periodSortOptions, periodSortKey, periodSortDir]
  );

  const sortedByCycle = useMemo(
    () =>
      sortRowsByOption(
        byCycle,
        cycleSortOptions.find((o) => o.key === cycleSortKey),
        cycleSortDir
      ),
    [byCycle, cycleSortOptions, cycleSortKey, cycleSortDir]
  );

  return (
    <div className="space-y-6">
      <MasterSyncStrip section="Analisis" compact />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Omzet Penjualan Tiramo" value={formatIDR(totalOmzet)} tone="positive" />
        <StatCard label="Total Volume Terjual" value={`${formatNumber(totalVolumeKg, 2)} KG`} />
        <StatCard label="Harga Rata-rata / KG" value={formatIDR(avgPricePerKg)} tone="gold" />
        <StatCard
          label="Pertumbuhan Periode Terakhir"
          value={`${latestGrowth >= 0 ? '+' : ''}${formatNumber(latestGrowth, 1)}%`}
          subtext={`${filtered.length} transaksi penjualan`}
          tone={latestGrowth >= 0 ? 'positive' : 'warning'}
        />
      </div>

      {/* Filters */}
      <div className="ios-glass-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 p-1 rounded-xl bg-[#EDF2EE]/80 dark:bg-[#122A21]/80">
          {(
            [
              { id: 'monthly', label: 'Bulanan' },
              { id: 'weekly', label: 'Mingguan' },
              { id: 'daily', label: 'Harian' },
            ] as const
          ).map((g) => {
            const active = granularity === g.id;
            return (
              <motion.button
                key={g.id}
                type="button"
                whileTap={{ scale: 0.96 }}
                transition={IOS_SPRING_SNAPPY}
                onClick={() => setGranularity(g.id)}
                className={`relative px-3 py-1.5 rounded-lg text-xs font-medium ${
                  active ? 'text-[#0C3B2E] dark:text-[#6D9773]' : 'text-[#4A6357] dark:text-[#98B4A6]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="sales-mon-tab-pill"
                    transition={IOS_SPRING_SNAPPY}
                    className="absolute inset-0 rounded-lg bg-white dark:bg-[#0D1F18] shadow-xs"
                  />
                )}
                <span className="relative z-10">{g.label}</span>
              </motion.button>
            );
          })}
        </div>
        <div className="flex flex-wrap gap-2">
          <SearchableSelect
            ariaLabel="Filter tahun penjualan"
            value={yearFilter}
            searchPlaceholder="Cari tahun..."
            options={[
              { value: '', label: 'Semua Tahun' },
              ...years.map((y) => ({ value: y, label: y })),
            ]}
            onChange={setYearFilter}
            className="px-3 py-2 text-xs rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] min-w-[135px]"
          />
          <SearchableSelect
            ariaLabel="Filter bulan penjualan"
            value={monthFilter}
            searchPlaceholder="Cari bulan..."
            options={[
              { value: '', label: 'Semua Bulan' },
              ...Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0')).map((m) => ({
                value: m,
                label: `Bulan ${m}`,
              })),
            ]}
            onChange={setMonthFilter}
            className="px-3 py-2 text-xs rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] min-w-[135px]"
          />
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="ios-glass-card rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-semibold">Tren Omzet &amp; Volume Penjualan</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={series}>
                <CartesianGrid strokeDasharray="3 3" stroke="#DCE5DE" opacity={0.4} />
                <XAxis dataKey="period" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v) => formatIDR(Number(v) || 0)} />
                <Legend />
                <Line type="monotone" dataKey="omzet" name="Omzet (Rp)" stroke="#0C3B2E" strokeWidth={2.5} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="ios-glass-card rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-semibold">Penjualan per Kategori Pembeli</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={byBuyer}>
                <CartesianGrid strokeDasharray="3 3" stroke="#DCE5DE" opacity={0.4} />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v) => formatIDR(Number(v) || 0)} />
                <Bar dataKey="omzet" name="Nilai Penjualan" fill="#6D9773" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Period Comparison Table + Cycle Table */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 ios-glass-card rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-[#DCE5DE] dark:border-[#1E3D31] flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Perbandingan Antar Periode</h3>
            <TableSortBar
              sortOptions={periodSortOptions}
              sortKey={periodSortKey}
              sortDirection={periodSortDir}
              onChangeSort={(k, d) => {
                setPeriodSortKey(k);
                setPeriodSortDir(d);
              }}
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#EDF2EE] dark:bg-[#122A21]">
                <tr>
                  <th className="px-4 py-2.5 text-left">Periode</th>
                  <th className="px-4 py-2.5 text-right">Transaksi</th>
                  <th className="px-4 py-2.5 text-right">Volume KG</th>
                  <th className="px-4 py-2.5 text-right">Harga Rata2/KG</th>
                  <th className="px-4 py-2.5 text-right">Omzet</th>
                  <th className="px-4 py-2.5 text-right">Pertumbuhan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31]">
                {sortedSeries.map((r) => (
                  <tr key={r.period}>
                    <td className="px-4 py-2 tabular-nums">{r.period}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{r.count}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{formatNumber(r.volumeKg, 2)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{formatIDR(r.avgPrice)}</td>
                    <td className="px-4 py-2 text-right tabular-nums font-semibold">{formatIDR(r.omzet)}</td>
                    <td className={`px-4 py-2 text-right tabular-nums ${r.growthPct >= 0 ? 'text-[#6D9773]' : 'text-red-600'}`}>
                      {r.growthPct >= 0 ? '+' : ''}{formatNumber(r.growthPct, 1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="ios-glass-card rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-[#DCE5DE] dark:border-[#1E3D31] flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Penjualan per Siklus</h3>
            <TableSortBar
              sortOptions={cycleSortOptions}
              sortKey={cycleSortKey}
              sortDirection={cycleSortDir}
              onChangeSort={(k, d) => {
                setCycleSortKey(k);
                setCycleSortDir(d);
              }}
            />
          </div>
          <table className="w-full text-xs">
            <thead className="bg-[#EDF2EE] dark:bg-[#122A21]">
              <tr>
                <th className="px-4 py-2.5 text-left">Siklus</th>
                <th className="px-4 py-2.5 text-right">KG</th>
                <th className="px-4 py-2.5 text-right">Nilai</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31]">
              {sortedByCycle.map((c) => (
                <tr key={c.name}>
                  <td className="px-4 py-2 font-medium">{c.name}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{formatNumber(c.kg, 1)}</td>
                  <td className="px-4 py-2 text-right tabular-nums font-semibold">{formatIDR(c.omzet)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
