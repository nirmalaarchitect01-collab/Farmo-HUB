import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { IOS_SPRING_SNAPPY } from '../lib/motion';
import { Download } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useApp } from '../context/AppContext';
import {
  computeDescriptiveStats,
  computePearsonCorrelation,
  formatIDR,
  formatNumber,
  toIDR,
} from '../lib/accountingEngine';
import { exportRowsToExcel, exportTableToPdf } from '../lib/excelPdf';
import { hasUserPermission } from '../lib/rbac';
import { StatCard, TableSortBar } from '../components/ui/UiPrimitives';
import { MasterSyncStrip } from '../components/ui/MasterSyncStrip';
import { SortDirection, SortOption, sortRowsByOption } from '../lib/sorting';

export function StatisticsView() {
  const { userAccount, sales, production, climate, opex, capex, settings } = useApp();
  const canExport = hasUserPermission(userAccount, 'statistics', 'export');
  const [metricTarget, setMetricTarget] = useState<'salesTotal' | 'salesKg' | 'harvestKg' | 'avgTemp' | 'avgRh' | 'opexTotal'>('salesTotal');
  const [revSortKey, setRevSortKey] = useState('');
  const [revSortDir, setRevSortDir] = useState<SortDirection>('desc');
  const [buyerSortKey, setBuyerSortKey] = useState('');
  const [buyerSortDir, setBuyerSortDir] = useState<SortDirection>('desc');

  const metricValues = useMemo(() => {
    if (metricTarget === 'salesTotal') return sales.filter((s) => !s.isFree).map((s) => toIDR(s.total));
    if (metricTarget === 'salesKg') return sales.map((s) => Number(s.volumeKg) || 0);
    if (metricTarget === 'harvestKg') return production.map((p) => Number(p.harvestKg) || 0);
    if (metricTarget === 'avgTemp') return climate.map((c) => Number(c.avgTemp) || 0);
    if (metricTarget === 'avgRh') return climate.map((c) => Number(c.avgRh) || 0);
    return opex.map((o) => toIDR(o.total));
  }, [metricTarget, sales, production, climate, opex]);

  const stats = useMemo(() => computeDescriptiveStats(metricValues), [metricValues]);
  const isCurrencyMetric = metricTarget === 'salesTotal' || metricTarget === 'opexTotal';
  const fmtVal = (v: number | null) => {
    if (v === null) return 'Tidak Ada Modus';
    return isCurrencyMetric ? formatIDR(v) : formatNumber(v, 2);
  };

  // Correlation: match date between climate & production
  const correlation = useMemo(() => {
    const prodByDate = new Map<string, number>();
    for (const p of production) {
      prodByDate.set(p.date, (prodByDate.get(p.date) || 0) + (Number(p.harvestKg) || 0));
    }
    const temps: number[] = [];
    const rhs: number[] = [];
    const harvests: number[] = [];
    for (const c of climate) {
      const h = prodByDate.get(c.date);
      if (h !== undefined) {
        temps.push(Number(c.avgTemp));
        rhs.push(Number(c.avgRh));
        harvests.push(h);
      }
    }
    return {
      pairs: harvests.length,
      rTempHarvest: computePearsonCorrelation(temps, harvests),
      rRhHarvest: computePearsonCorrelation(rhs, harvests),
    };
  }, [climate, production]);

  // Breakdown tables
  const buyerBreakdown = useMemo(() => {
    const map = new Map<string, { label: string; count: number; total: number }>();
    for (const s of sales) {
      const k = s.buyerType || 'Umum';
      const p = map.get(k) || { label: k, count: 0, total: 0 };
      p.count += 1;
      p.total += toIDR(s.total);
      map.set(k, p);
    }
    return Array.from(map.values());
  }, [sales]);

  const revenueGroups = useMemo(() => {
    const omzet = sales.filter((s) => !s.isFree && !s.isConsignment && s.productOwner === 'Tiramo Farm');
    const titip = sales.filter((s) => !s.isFree && (s.isConsignment || s.productOwner !== 'Tiramo Farm'));
    const gratis = sales.filter((s) => s.isFree);
    return [
      { group: 'Omzet Tiramo', count: omzet.length, kg: omzet.reduce((a, b) => a + b.volumeKg, 0), total: omzet.reduce((a, b) => a + toIDR(b.total), 0) },
      { group: 'Titip Jual', count: titip.length, kg: titip.reduce((a, b) => a + b.volumeKg, 0), total: titip.reduce((a, b) => a + toIDR(b.total), 0) },
      { group: 'Gratis / Sampel', count: gratis.length, kg: gratis.reduce((a, b) => a + b.volumeKg, 0), total: 0 },
    ];
  }, [sales]);

  const topCustomers = useMemo(() => {
    const map = new Map<string, { name: string; total: number; kg: number }>();
    for (const s of sales) {
      const p = map.get(s.customerName) || { name: s.customerName, total: 0, kg: 0 };
      p.total += toIDR(s.total);
      p.kg += Number(s.volumeKg) || 0;
      map.set(s.customerName, p);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total).slice(0, 8);
  }, [sales]);

  const totalRev = revenueGroups[0].total;
  const totalOpexVal = opex.reduce((s, o) => s + toIDR(o.total), 0);
  const totalCapexVal = capex.reduce((s, c) => s + toIDR(c.total), 0);

  type RevGroupRow = (typeof revenueGroups)[number];
  type BuyerRow = (typeof buyerBreakdown)[number];

  const revSortOptions = useMemo<SortOption<RevGroupRow>[]>(
    () => [
      { key: 'group', label: 'Kelompok Penjualan', getValue: (g) => g.group },
      { key: 'count', label: 'Jumlah Transaksi', getValue: (g) => g.count, defaultDirection: 'desc' },
      { key: 'kg', label: 'Volume (KG)', getValue: (g) => g.kg, defaultDirection: 'desc' },
      { key: 'total', label: 'Total Nilai', getValue: (g) => g.total, defaultDirection: 'desc' },
    ],
    []
  );

  const buyerSortOptions = useMemo<SortOption<BuyerRow>[]>(
    () => [
      { key: 'label', label: 'Jenis Pembeli', getValue: (b) => b.label },
      { key: 'count', label: 'Jumlah Transaksi', getValue: (b) => b.count, defaultDirection: 'desc' },
      { key: 'total', label: 'Total Nilai', getValue: (b) => b.total, defaultDirection: 'desc' },
    ],
    []
  );

  const sortedRevenueGroups = useMemo(
    () =>
      sortRowsByOption(
        revenueGroups,
        revSortOptions.find((o) => o.key === revSortKey),
        revSortDir
      ),
    [revenueGroups, revSortOptions, revSortKey, revSortDir]
  );

  const sortedBuyerBreakdown = useMemo(
    () =>
      sortRowsByOption(
        buyerBreakdown,
        buyerSortOptions.find((o) => o.key === buyerSortKey),
        buyerSortDir
      ),
    [buyerBreakdown, buyerSortOptions, buyerSortKey, buyerSortDir]
  );

  return (
    <div className="space-y-6">
      <MasterSyncStrip section="Analisis" compact />

      <div className="ios-glass-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-[#EDF2EE]/80 dark:bg-[#122A21]/80">
          {(
            [
              { id: 'salesTotal', label: 'Nilai Penjualan' },
              { id: 'salesKg', label: 'Volume Jual (KG)' },
              { id: 'harvestKg', label: 'Hasil Panen (KG)' },
              { id: 'avgTemp', label: 'Suhu Kumbung' },
              { id: 'avgRh', label: 'Kelembapan RH' },
              { id: 'opexTotal', label: 'Biaya OPEX' },
            ] as const
          ).map((m) => {
            const active = metricTarget === m.id;
            return (
              <motion.button
                key={m.id}
                type="button"
                whileTap={{ scale: 0.96 }}
                transition={IOS_SPRING_SNAPPY}
                onClick={() => setMetricTarget(m.id)}
                className={`relative px-3 py-1.5 rounded-lg text-xs font-medium ${
                  active ? 'text-[#0C3B2E] dark:text-[#6D9773]' : 'text-[#4A6357] dark:text-[#98B4A6]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="stats-metric-pill"
                    transition={IOS_SPRING_SNAPPY}
                    className="absolute inset-0 rounded-lg bg-white dark:bg-[#0D1F18] shadow-xs"
                  />
                )}
                <span className="relative z-10">{m.label}</span>
              </motion.button>
            );
          })}
        </div>
        {canExport && userAccount && (
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() =>
                exportRowsToExcel({
                  fileName: `Statistik_${metricTarget}.xlsx`,
                  sheetName: 'Statistik Deskriptif',
                  columns: [
                    { key: 'metric', header: 'Indikator Statistik', width: 28 },
                    { key: 'value', header: 'Nilai', width: 24 },
                  ],
                  rows: [
                    { metric: 'Jumlah Data (N)', value: stats.count },
                    { metric: 'Rata-rata (Mean)', value: fmtVal(stats.mean) },
                    { metric: 'Median', value: fmtVal(stats.median) },
                    { metric: 'Modus', value: fmtVal(stats.mode) },
                    { metric: 'Standar Deviasi', value: fmtVal(stats.stdDev) },
                    { metric: 'Koefisien Variasi (%)', value: `${formatNumber(stats.cv, 2)}%` },
                    { metric: 'Minimum', value: fmtVal(stats.min) },
                    { metric: 'Kuartil 1 (Q1)', value: fmtVal(stats.q1) },
                    { metric: 'Kuartil 3 (Q3)', value: fmtVal(stats.q3) },
                    { metric: 'Maksimum', value: fmtVal(stats.max) },
                    { metric: 'Rentang (Range)', value: fmtVal(stats.range) },
                    { metric: 'Skewness', value: formatNumber(stats.skewness, 4) },
                    { metric: 'Kurtosis', value: formatNumber(stats.kurtosis, 4) },
                    { metric: 'Bentuk Distribusi', value: stats.distributionShape },
                    { metric: 'Tingkat Variasi', value: stats.variationLevel },
                  ],
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium"
            >
              <Download className="w-3.5 h-3.5" />
              Excel
            </button>
            <button
              type="button"
              onClick={() =>
                exportTableToPdf({
                  title: `Analisis Statistik Deskriptif (${metricTarget})`,
                  periodLabel: 'Data Aktual',
                  settings,
                  user: userAccount,
                  headers: ['Indikator Statistik', 'Nilai'],
                  rows: [
                    ['Jumlah Data (N)', stats.count],
                    ['Rata-rata (Mean)', fmtVal(stats.mean)],
                    ['Median', fmtVal(stats.median)],
                    ['Modus', fmtVal(stats.mode)],
                    ['Standar Deviasi', fmtVal(stats.stdDev)],
                    ['Koefisien Variasi', `${formatNumber(stats.cv, 2)}%`],
                    ['Min / Q1 / Q3 / Max', `${fmtVal(stats.min)} / ${fmtVal(stats.q1)} / ${fmtVal(stats.q3)} / ${fmtVal(stats.max)}`],
                    ['Skewness / Kurtosis', `${formatNumber(stats.skewness, 3)} / ${formatNumber(stats.kurtosis, 3)}`],
                    ['Distribusi & Variasi', `${stats.distributionShape} · ${stats.variationLevel}`],
                  ],
                  fileName: 'Statistik_Tiramo.pdf',
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium"
            >
              <Download className="w-3.5 h-3.5" />
              PDF
            </button>
          </div>
        )}
      </div>

      {/* 16 Descriptive Statistics Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-4 gap-4">
        <StatCard label="Jumlah Data (N)" value={`${stats.count}`} />
        <StatCard label="Rata-rata (Mean)" value={fmtVal(stats.mean)} tone="positive" />
        <StatCard label="Median" value={fmtVal(stats.median)} />
        <StatCard label="Modus" value={fmtVal(stats.mode)} />

        <StatCard label="Standar Deviasi" value={fmtVal(stats.stdDev)} />
        <StatCard label="Koefisien Variasi (CV)" value={`${formatNumber(stats.cv, 2)}%`} subtext={stats.variationLevel} tone="gold" />
        <StatCard label="Minimum · Maksimum" value={`${fmtVal(stats.min)}`} subtext={`Maks: ${fmtVal(stats.max)}`} />
        <StatCard label="Kuartil 1 · Kuartil 3" value={`${fmtVal(stats.q1)}`} subtext={`Q3: ${fmtVal(stats.q3)} · Range: ${fmtVal(stats.range)}`} />

        <StatCard label="Skewness" value={formatNumber(stats.skewness, 4)} subtext={stats.distributionShape} />
        <StatCard label="Kurtosis" value={formatNumber(stats.kurtosis, 4)} />
        <StatCard label="Korelasi Suhu vs Panen (r)" value={`${correlation.rTempHarvest}`} subtext={`Dari ${correlation.pairs} pasang tanggal`} />
        <StatCard label="Korelasi RH vs Panen (r)" value={`${correlation.rRhHarvest}`} subtext={`Dari ${correlation.pairs} pasang tanggal`} />
      </div>

      {/* Breakdowns & Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="ios-glass-card rounded-2xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Kelompok Omzet, Titip Jual &amp; Gratis</h3>
            <TableSortBar
              sortOptions={revSortOptions}
              sortKey={revSortKey}
              sortDirection={revSortDir}
              onChangeSort={(k, d) => {
                setRevSortKey(k);
                setRevSortDir(d);
              }}
            />
          </div>
          <table className="w-full text-xs">
            <thead className="bg-[#EDF2EE] dark:bg-[#122A21]">
              <tr>
                <th className="px-3 py-2 text-left">Kelompok</th>
                <th className="px-3 py-2 text-right">Transaksi</th>
                <th className="px-3 py-2 text-right">KG</th>
                <th className="px-3 py-2 text-right">Total Nilai</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31]">
              {sortedRevenueGroups.map((g) => (
                <tr key={g.group}>
                  <td className="px-3 py-2 font-medium">{g.group}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{g.count}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatNumber(g.kg, 2)}</td>
                  <td className="px-3 py-2 text-right tabular-nums font-semibold">{formatIDR(g.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="pt-2 border-t border-[#DCE5DE] dark:border-[#1E3D31] text-xs flex justify-between">
            <span>Analisis Keuangan Singkat:</span>
            <span className="tabular-nums font-semibold">
              Omzet {formatIDR(totalRev)} · OPEX {formatIDR(totalOpexVal)} · CAPEX {formatIDR(totalCapexVal)}
            </span>
          </div>
        </div>

        <div className="ios-glass-card rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-semibold">Pelanggan Teratas (Top Customers)</h3>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={topCustomers} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="#DCE5DE" opacity={0.4} />
                <XAxis type="number" tick={{ fontSize: 10 }} />
                <YAxis type="category" dataKey="name" width={110} tick={{ fontSize: 10 }} />
                <Tooltip formatter={(v) => formatIDR(Number(v) || 0)} />
                <Bar dataKey="total" name="Total Pembelian" fill="#0C3B2E" radius={[0, 6, 6, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="ios-glass-card rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Distribusi Jenis Pembeli</h3>
          <TableSortBar
            sortOptions={buyerSortOptions}
            sortKey={buyerSortKey}
            sortDirection={buyerSortDir}
            onChangeSort={(k, d) => {
              setBuyerSortKey(k);
              setBuyerSortDir(d);
            }}
          />
        </div>
        <table className="w-full text-xs">
          <thead className="bg-[#EDF2EE] dark:bg-[#122A21]">
            <tr>
              <th className="px-3 py-2 text-left">Jenis Pembeli</th>
              <th className="px-3 py-2 text-right">Jumlah Transaksi</th>
              <th className="px-3 py-2 text-right">Total Nilai</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31]">
            {sortedBuyerBreakdown.map((b) => (
              <tr key={b.label}>
                <td className="px-3 py-2 font-medium">{b.label}</td>
                <td className="px-3 py-2 text-right tabular-nums">{b.count}</td>
                <td className="px-3 py-2 text-right tabular-nums font-semibold">{formatIDR(b.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
