import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  Loader2,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { auth } from '../lib/firebase';
import { hasUserPermission } from '../lib/rbac';
import { computeMushroomInventoryMetrics } from '../lib/accountingEngine';
import { StatCard, useToast } from '../components/ui/UiPrimitives';
import { MasterSyncStrip } from '../components/ui/MasterSyncStrip';

interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: string;
}

const PRESET_PROMPTS: {
  id: 'overview' | 'finance' | 'production' | 'climate' | 'profit';
  label: string;
  description: string;
  prompt: string;
}[] = [
  {
    id: 'overview',
    label: 'Ringkasan Eksekutif Farm',
    description: 'Evaluasi menyeluruh arus kas, panen, dan kesehatan usaha',
    prompt:
      'Berikan ringkasan eksekutif kondisi usaha Tiramo Farm saat ini berdasarkan data keuangan, produksi, iklim kumbung, dan profit sharing. Sertakan 3 rekomendasi prioritas.',
  },
  {
    id: 'finance',
    label: 'Audit OPEX & Arus Kas',
    description: 'Identifikasi pos biaya terbesar dan potensi piutang tertagih',
    prompt:
      'Analisis struktur pemasukan, OPEX, CAPEX, dan status pembayaran transaksi/invoice. Adakah pemborosan biaya atau piutang yang perlu segera ditindaklanjuti?',
  },
  {
    id: 'production',
    label: 'Efisiensi Panen & Baglog',
    description: 'Cek rasio panen per baglog dan efektivitas penjualan vs gratis',
    prompt:
      'Evaluasi performa produksi jamur, rasio hasil panen per baglog, volume terjual vs gratis/konsinyasi, serta saran peningkatan produktivitas kumbung.',
  },
  {
    id: 'climate',
    label: 'Evaluasi Suhu & RH Kumbung',
    description: 'Deteksi penyimpangan suhu/kelembaban dari standar ideal',
    prompt:
      'Tinjau rata-rata suhu dan kelembaban (RH) kumbung dibanding rentang target pengaturan. Apa tindakan korektif yang disarankan untuk menjaga kualitas miselium dan panen?',
  },
];

function formatIDR(val: number): string {
  return `Rp ${Math.round(val).toLocaleString('id-ID')}`;
}

function renderFormattedText(text: string) {
  const lines = text.split('\n');
  return (
    <div className="space-y-1.5 text-sm leading-relaxed break-words">
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) {
          return <div key={idx} className="h-1" />;
        }
        const isHeading = trimmed.startsWith('###') || trimmed.startsWith('##');
        const cleanHeading = trimmed.replace(/^#{1,4}\s*/, '');
        if (isHeading) {
          return (
            <p key={idx} className="font-bold text-[#0C3B2E] dark:text-[#84B38B] pt-1">
              {cleanHeading}
            </p>
          );
        }
        return (
          <p key={idx} className={trimmed.startsWith('- ') || trimmed.startsWith('* ') || /^\d+\./.test(trimmed) ? 'pl-2' : ''}>
            {line}
          </p>
        );
      })}
    </div>
  );
}

export function GeminiAiView() {
  const {
    userAccount,
    isOverviewReadOnly,
    masterIntegration,
    settings,
    transactions,
    sales,
    invoices,
    production,
    baglogs,
    climate,
    opex,
    capex,
    investors,
    profitSharingSnapshots,
    globalFilter,
  } = useApp();
  const { pushToast } = useToast();

  const canCreate = hasUserPermission(userAccount, 'geminiAi', 'create') && !isOverviewReadOnly;
  const canExport = hasUserPermission(userAccount, 'geminiAi', 'export');

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputPrompt, setInputPrompt] = useState('');
  const [selectedFocus, setSelectedFocus] = useState<'overview' | 'finance' | 'production' | 'climate' | 'profit' | 'qa'>('overview');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const farmSummary = useMemo(() => {
    const canViewFinance =
      hasUserPermission(userAccount, 'transactions', 'view') ||
      hasUserPermission(userAccount, 'sales', 'view');
    const canViewProd = hasUserPermission(userAccount, 'production', 'view');
    const canViewClimate = hasUserPermission(userAccount, 'climate', 'view');
    const canViewProfit = hasUserPermission(userAccount, 'profitSharing', 'view');

    const totalRevenueTiramo = canViewFinance
      ? sales
          .filter((s) => s.isTiramoRevenue !== false && !s.isFree)
          .reduce((sum, s) => sum + (Number(s.total) || 0), 0)
      : 0;
    const totalOpex = canViewFinance
      ? opex.reduce((sum, o) => sum + (Number(o.total) || 0), 0)
      : 0;
    const totalCapex = canViewFinance
      ? capex.reduce((sum, c) => sum + (Number(c.total) || 0), 0)
      : 0;
    const unpaidInvoices = canViewFinance
      ? invoices.filter((i) => i.status !== 'Lunas').reduce((sum, i) => sum + (Number(i.total) || 0), 0)
      : 0;

    const invMetrics = canViewProd ? computeMushroomInventoryMetrics(production, sales) : null;
    const totalHarvestKg = invMetrics ? invMetrics.totalHarvestKg : 0;
    const totalSoldKg = invMetrics ? invMetrics.totalSoldTiramoKg : 0;
    const totalFreeKg = invMetrics ? invMetrics.totalFreeTiramoKg : 0;
    const availableStockKg = invMetrics ? invMetrics.availableStockKg : 0;
    const totalBaglogs = canViewProd
      ? baglogs.reduce((sum, b) => sum + (Number(b.quantity) || 0), 0)
      : 0;

    const avgTemp =
      canViewClimate && climate.length > 0
        ? Number((climate.reduce((s, c) => s + (Number(c.avgTemp) || 0), 0) / climate.length).toFixed(1))
        : null;
    const avgRh =
      canViewClimate && climate.length > 0
        ? Number((climate.reduce((s, c) => s + (Number(c.avgRh) || 0), 0) / climate.length).toFixed(1))
        : null;
    const climateWarnings = canViewClimate ? climate.filter((c) => Boolean(c.warning)).length : 0;

    const latestSnapshot = canViewProfit && profitSharingSnapshots.length > 0 ? profitSharingSnapshots[0] : null;

    return {
      farmName: settings.farmName,
      activeFilters: globalFilter,
      finance: canViewFinance
        ? {
            transactionCount: transactions.length,
            salesCount: sales.length,
            totalRevenueTiramoIDR: totalRevenueTiramo,
            totalOpexIDR: totalOpex,
            totalCapexIDR: totalCapex,
            unpaidReceivablesIDR: unpaidInvoices,
            topOpexCategories: Object.entries(
              opex.reduce<Record<string, number>>((acc, o) => {
                const cat = o.category || 'Lainnya';
                acc[cat] = (acc[cat] || 0) + (Number(o.total) || 0);
                return acc;
              }, {})
            )
              .sort((a, b) => b[1] - a[1])
              .slice(0, 5),
          }
        : null,
      production: canViewProd
        ? {
            dailyLogsCount: production.length,
            totalHarvestKg: Number(totalHarvestKg.toFixed(2)),
            totalSoldKg: Number(totalSoldKg.toFixed(2)),
            totalFreeKg: Number(totalFreeKg.toFixed(2)),
            availableStockKg: Number(availableStockKg.toFixed(2)),
            baglogBatchCount: baglogs.length,
            totalBaglogs,
          }
        : null,
      climate: canViewClimate
        ? {
            logsCount: climate.length,
            avgTempC: avgTemp,
            avgRhPct: avgRh,
            targetTempRangeC: `${settings.tempMin}-${settings.tempMax}`,
            targetRhRangePct: `${settings.rhMin}-${settings.rhMax}`,
            warningLogsCount: climateWarnings,
          }
        : null,
      profitSharing: canViewProfit
        ? {
            activeInvestorsCount: investors.filter((i) => i.active).length,
            finalizedSnapshotsCount: profitSharingSnapshots.length,
            latestSnapshot: latestSnapshot
              ? {
                  cycleName: latestSnapshot.cycleName,
                  netProfitIDR: latestSnapshot.netProfit,
                  zakatAmountIDR: latestSnapshot.zakatAmount,
                  profitAfterZakatIDR: latestSnapshot.profitAfterZakat,
                }
              : null,
          }
        : null,
      masterDataSync: {
        syncCoveragePct: masterIntegration.syncCoveragePct,
        operationalParamsReadyCount: masterIntegration.operationalParamsReadyCount,
        activeCounts: masterIntegration.activeCounts,
        customSubmenusCount: masterIntegration.allCustomSubmenus.length,
      },
    };
  }, [
    userAccount,
    settings,
    globalFilter,
    transactions,
    sales,
    invoices,
    production,
    baglogs,
    climate,
    opex,
    capex,
    investors,
    profitSharingSnapshots,
    masterIntegration,
  ]);

  const sendPrompt = async (
    promptText: string,
    focus: 'overview' | 'finance' | 'production' | 'climate' | 'profit' | 'qa' = selectedFocus
  ) => {
    const cleanPrompt = promptText.trim();
    if (!cleanPrompt || loading || !canCreate) return;

    setErrorMsg(null);
    setLoading(true);
    setSelectedFocus(focus);

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: cleanPrompt,
      timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInputPrompt('');

    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error('Sesi autentikasi Google tidak ditemukan. Silakan muat ulang atau login ulang.');
      }

      const resp = await fetch('/api/gemini/analyze', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          prompt: cleanPrompt,
          focus,
          farmSummary,
          history: messages.slice(-8).map((m) => ({ role: m.role, text: m.text })),
        }),
      });

      const rawText = await resp.text();
      let data: { text?: string; error?: string } = {};
      if (rawText) {
        try {
          data = JSON.parse(rawText) as { text?: string; error?: string };
        } catch {
          data = {
            error: `Respons server tidak valid (${resp.status}). Pastikan endpoint /api/gemini/analyze aktif dan GEMINI_API_KEY telah diisi di Environment Variables Vercel.`,
          };
        }
      }
      if (!resp.ok || !data.text) {
        throw new Error(data.error || `Permintaan gagal (${resp.status}).`);
      }

      const aiMsg: ChatMessage = {
        id: `m_${Date.now()}`,
        role: 'model',
        text: data.text,
        timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
      };
      setMessages((prev) => [...prev, aiMsg]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menghubungi Google Gemini AI.';
      setErrorMsg(msg);
      pushToast('error', 'Analisis Gemini AI Gagal', msg);
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      pushToast('success', 'Teks analisis disalin.');
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      pushToast('warning', 'Gagal menyalin teks ke clipboard.');
    }
  };

  const handleExportTranscript = () => {
    if (messages.length === 0) return;
    const content = [
      `# Laporan Analisis Gemini AI — ${settings.farmName}`,
      `Tanggal: ${new Date().toLocaleString('id-ID')}`,
      '',
      ...messages.map((m) =>
        `## ${m.role === 'user' ? 'Pertanyaan Pengguna' : 'Analisis Gemini AI'} (${m.timestamp})\n\n${m.text}\n`
      ),
    ].join('\n');

    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `analisis-gemini-farmo-hub-${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast('success', 'Laporan analisis berhasil diunduh.');
  };

  return (
    <div className="space-y-6">
      <MasterSyncStrip section="Analisis" compact />

      {/* Live Snapshot KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Pendapatan Tiramo (Tercatat)"
          value={farmSummary.finance ? formatIDR(farmSummary.finance.totalRevenueTiramoIDR) : 'Terbatas'}
          tone="positive"
        />
        <StatCard
          label="Total OPEX"
          value={farmSummary.finance ? formatIDR(farmSummary.finance.totalOpexIDR) : 'Terbatas'}
          tone="warning"
        />
        <StatCard
          label="Total Panen Jamur"
          value={farmSummary.production ? `${farmSummary.production.totalHarvestKg} KG` : 'Terbatas'}
          tone="gold"
        />
        <StatCard
          label="Rata-Rata Suhu / RH"
          value={
            farmSummary.climate && farmSummary.climate.avgTempC !== null
              ? `${farmSummary.climate.avgTempC}°C / ${farmSummary.climate.avgRhPct}%`
              : 'Belum ada log'
          }
          tone="neutral"
        />
      </div>

      {/* Quick Presets */}
      <div className="ios-glass-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] flex items-center justify-center">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold">Analis Cerdas Google Gemini AI</h2>
              <p className="text-xs text-[#4A6357] dark:text-[#98B4A6]">
                Menganalisis data aktual keuangan, panen, baglog, dan kumbung secara otomatis di server.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {canExport && messages.length > 0 && (
              <button
                type="button"
                onClick={handleExportTranscript}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
              >
                <Download className="w-3.5 h-3.5" />
                Unduh Laporan
              </button>
            )}
            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setMessages([]);
                  setErrorMsg(null);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Bersihkan
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {PRESET_PROMPTS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              disabled={loading || !canCreate}
              onClick={() => sendPrompt(preset.prompt, preset.id)}
              className="text-left p-3.5 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] bg-[#F6F8F6] dark:bg-[#122A21] hover:border-[#6D9773] transition-colors disabled:opacity-50"
            >
              <p className="text-xs font-bold text-[#0C3B2E] dark:text-[#84B38B]">{preset.label}</p>
              <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] mt-1 leading-snug">
                {preset.description}
              </p>
            </button>
          ))}
        </div>
      </div>

      {/* Error Alert if any */}
      {errorMsg && (
        <div className="flex items-start gap-2.5 p-4 rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800/60 text-xs text-red-700 dark:text-red-300">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Kendala Layanan Gemini AI</p>
            <p className="mt-0.5">{errorMsg}</p>
          </div>
        </div>
      )}

      {/* Conversation Area */}
      <div className="ios-glass-card rounded-2xl p-5 flex flex-col gap-4">
        <div className="space-y-4 max-h-[520px] overflow-y-auto pr-1">
          {messages.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <Sparkles className="w-8 h-8 text-[#6D9773] mx-auto" />
              <p className="text-sm font-semibold">Siap Membantu Analisis Tiramo Farm</p>
              <p className="text-xs text-[#4A6357] dark:text-[#98B4A6] max-w-md mx-auto">
                Pilih salah satu tombol analisis cepat di atas atau ketik pertanyaan spesifik mengenai keuangan, produksi baglog, suhu kumbung, maupun simulasi keuntungan.
              </p>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-3xl rounded-2xl p-4 ${
                    msg.role === 'user'
                      ? 'bg-[#0C3B2E] text-white'
                      : 'bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] text-[#10241C] dark:text-[#ECF3EE]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-4 mb-1.5 text-[11px] opacity-75">
                    <span className="font-semibold">
                      {msg.role === 'user' ? userAccount?.displayName || 'Anda' : 'Gemini AI'}
                    </span>
                    <span>{msg.timestamp}</span>
                  </div>
                  {msg.role === 'user' ? (
                    <p className="text-sm whitespace-pre-wrap">{msg.text}</p>
                  ) : (
                    renderFormattedText(msg.text)
                  )}
                  {msg.role === 'model' && (
                    <div className="mt-3 pt-2 border-t border-[#DCE5DE] dark:border-[#1E3D31] flex justify-end">
                      <button
                        type="button"
                        onClick={() => handleCopy(msg.id, msg.text)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4A6357] dark:text-[#98B4A6] hover:text-[#10241C] dark:hover:text-white"
                      >
                        {copiedId === msg.id ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedId === msg.id ? 'Tersalin' : 'Salin'}</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))
          )}

          {loading && (
            <div className="flex items-center gap-2.5 p-4 rounded-2xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] max-w-md text-xs text-[#4A6357] dark:text-[#98B4A6]">
              <Loader2 className="w-4 h-4 animate-spin text-[#6D9773]" />
              <span>Sedang menganalisis data FARMO HUB bersama Google Gemini AI...</span>
            </div>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendPrompt(inputPrompt, 'qa');
          }}
          className="flex flex-col sm:flex-row gap-2 pt-3 border-t border-[#DCE5DE] dark:border-[#1E3D31]"
        >
          <input
            type="text"
            value={inputPrompt}
            disabled={loading || !canCreate}
            onChange={(e) => setInputPrompt(e.target.value)}
            placeholder={
              canCreate
                ? 'Tanyakan analisis keuangan, target baglog, suhu kumbung, atau saran efisiensi...'
                : 'Akun Anda hanya memiliki akses lihat (Create dinonaktifkan untuk modul ini).'
            }
            className="flex-1 px-4 py-2.5 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] text-sm focus:outline-none focus:border-[#6D9773]"
          />
          <button
            type="submit"
            disabled={loading || !canCreate || !inputPrompt.trim()}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-sm font-semibold hover:opacity-90 transition-opacity disabled:opacity-50 whitespace-nowrap"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            <span>Kirim Analisis</span>
          </button>
        </form>
      </div>
    </div>
  );
}
