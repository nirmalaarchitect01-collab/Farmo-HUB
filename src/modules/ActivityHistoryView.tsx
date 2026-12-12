import { useMemo, useState } from 'react';
import { Download, Eye } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { exportRowsToExcel, exportTableToPdf } from '../lib/excelPdf';
import { hasUserPermission } from '../lib/rbac';
import { AuditLogRecord } from '../types/ims';
import { DataTable, Modal, SearchableSelect, StatCard } from '../components/ui/UiPrimitives';
import { MasterSyncStrip } from '../components/ui/MasterSyncStrip';

function formatTimestamp(ts: unknown): string {
  if (!ts) return '-';
  if (typeof ts === 'string') return ts;
  if (typeof ts === 'object' && ts !== null && 'toDate' in ts) {
    try {
      return (ts as { toDate: () => Date }).toDate().toLocaleString('id-ID');
    } catch {
      return '-';
    }
  }
  return '-';
}

function getTimestampMs(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof ts === 'object' && ts !== null && 'toDate' in ts) {
    try {
      return (ts as { toDate: () => Date }).toDate().getTime();
    } catch {
      return 0;
    }
  }
  return 0;
}

export function ActivityHistoryView() {
  const { userAccount, auditLogs, settings } = useApp();
  const canExport = hasUserPermission(userAccount, 'auditLogs', 'export');

  const [moduleFilter, setModuleFilter] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [detailLog, setDetailLog] = useState<AuditLogRecord | null>(null);

  const modulesList = useMemo(
    () => Array.from(new Set(auditLogs.map((l) => l.module))).sort(),
    [auditLogs]
  );
  const actionsList = useMemo(
    () => Array.from(new Set(auditLogs.map((l) => l.actionType))).sort(),
    [auditLogs]
  );

  const filtered = useMemo(() => {
    return auditLogs.filter((l) => {
      if (moduleFilter && l.module !== moduleFilter) return false;
      if (actionFilter && l.actionType !== actionFilter) return false;
      return true;
    });
  }, [auditLogs, moduleFilter, actionFilter]);

  return (
    <div className="space-y-6">
      <MasterSyncStrip section="Audit & Sistem" compact />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard label="Total Log Aktivitas" value={`${auditLogs.length}`} subtext="Append-only (Tidak dapat diedit)" />
        <StatCard label="Log Terfilter" value={`${filtered.length}`} tone="positive" />
        <StatCard
          label="Aktivitas Gagal"
          value={`${filtered.filter((l) => l.status !== 'Sukses').length}`}
          tone={filtered.some((l) => l.status !== 'Sukses') ? 'warning' : 'neutral'}
        />
      </div>

      <DataTable
        data={filtered}
        searchPlaceholder="Cari pengguna, email, deskripsi, atau ID aktivitas..."
        searchFilter={(r, q) =>
          [r.activityId, r.actorName, r.actorEmail, r.actionType, r.module, r.description]
            .filter(Boolean)
            .some((v) => String(v).toLowerCase().includes(q))
        }
        sortOptions={[
          { key: 'id', label: 'ID Aktivitas', getValue: (r) => r.activityId },
          { key: 'time', label: 'Waktu Aktivitas', defaultDirection: 'desc', getValue: (r) => getTimestampMs(r.createdAt) },
          { key: 'actor', label: 'Nama Pengguna', getValue: (r) => r.actorName },
          { key: 'actorEmail', label: 'Email Pengguna', getValue: (r) => r.actorEmail || '' },
          { key: 'actorRole', label: 'Role Pengguna', getValue: (r) => r.actorRole },
          { key: 'mod', label: 'Modul', getValue: (r) => r.module },
          { key: 'act', label: 'Jenis Aksi', getValue: (r) => r.actionType },
          { key: 'desc', label: 'Deskripsi', getValue: (r) => r.description },
          { key: 'status', label: 'Status', getValue: (r) => r.status },
        ]}
        headerExtra={
          <div className="flex flex-wrap items-center gap-2">
            <SearchableSelect
              ariaLabel="Filter modul histori"
              value={moduleFilter}
              onChange={(v) => setModuleFilter(v)}
              searchPlaceholder="Cari modul..."
              options={[{ value: '', label: 'Semua Modul' }, ...modulesList]}
              className="px-3 py-2 text-xs rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] min-w-[150px]"
            />
            <SearchableSelect
              ariaLabel="Filter jenis aksi histori"
              value={actionFilter}
              onChange={(v) => setActionFilter(v)}
              searchPlaceholder="Cari aksi..."
              options={[{ value: '', label: 'Semua Aksi' }, ...actionsList]}
              className="px-3 py-2 text-xs rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] min-w-[150px]"
            />
            {canExport && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    exportRowsToExcel({
                      fileName: 'Histori_Aktivitas_Audit.xlsx',
                      sheetName: 'Audit Log',
                      columns: [
                        { key: 'activityId', header: 'ID Aktivitas', width: 20 },
                        { key: 'waktu', header: 'Waktu', width: 22 },
                        { key: 'actorName', header: 'Pengguna', width: 22 },
                        { key: 'actorRole', header: 'Role', width: 14 },
                        { key: 'module', header: 'Modul', width: 16 },
                        { key: 'actionType', header: 'Jenis Aksi', width: 20 },
                        { key: 'description', header: 'Deskripsi', width: 40 },
                        { key: 'status', header: 'Status', width: 12 },
                      ],
                      rows: filtered.map((l) => ({
                        ...l,
                        waktu: formatTimestamp(l.createdAt),
                      })),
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
                        title: 'Histori Aktivitas & Jejak Audit Sistem',
                        periodLabel: 'Terbaru',
                        settings,
                        user: userAccount,
                        headers: ['ID', 'Waktu', 'Pengguna', 'Role', 'Modul', 'Aksi', 'Deskripsi'],
                        rows: filtered.slice(0, 200).map((l) => [
                          l.activityId,
                          formatTimestamp(l.createdAt),
                          l.actorName,
                          l.actorRole,
                          l.module,
                          l.actionType,
                          l.description,
                        ]),
                        fileName: 'Histori_Aktivitas_Audit.pdf',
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
          </div>
        }
        columns={[
          { key: 'id', header: 'ID Aktivitas', sortValue: (r) => r.activityId, render: (r) => <span className="tabular-nums text-xs">{r.activityId}</span> },
          { key: 'time', header: 'Waktu', sortValue: (r) => getTimestampMs(r.createdAt), defaultSortDirection: 'desc', render: (r) => <span className="text-xs text-[#4A6357] dark:text-[#98B4A6]">{formatTimestamp(r.createdAt)}</span> },
          {
            key: 'actor',
            header: 'Pengguna',
            sortValue: (r) => r.actorName,
            render: (r) => (
              <div className="text-xs">
                <p className="font-semibold">{r.actorName}</p>
                <p className="text-[#4A6357] dark:text-[#98B4A6]">{r.actorRole}</p>
              </div>
            ),
          },
          { key: 'mod', header: 'Modul', sortValue: (r) => r.module, render: (r) => <span className="text-xs">{r.module}</span> },
          { key: 'act', header: 'Aksi', sortValue: (r) => r.actionType, render: (r) => <span className="text-xs font-medium">{r.actionType}</span> },
          {
            key: 'desc',
            header: 'Deskripsi',
            sortValue: (r) => r.description,
            render: (r) => <span className="text-xs max-w-xs truncate block">{r.description}</span>,
          },
          {
            key: 'detail',
            header: 'Detail',
            align: 'right',
            render: (r) => (
              <button
                type="button"
                onClick={() => setDetailLog(r)}
                className="p-1.5 rounded-lg hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                aria-label="Detail log"
              >
                <Eye className="w-3.5 h-3.5" />
              </button>
            ),
          },
        ]}
      />

      <Modal
        open={Boolean(detailLog)}
        onClose={() => setDetailLog(null)}
        title={`Detail Aktivitas ${detailLog?.activityId || ''}`}
      >
        {detailLog && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21]">
              <div>
                <p className="text-[#4A6357] dark:text-[#98B4A6]">Pelaku</p>
                <p className="font-semibold">{detailLog.actorName} ({detailLog.actorRole})</p>
                <p>{detailLog.actorEmail}</p>
              </div>
              <div>
                <p className="text-[#4A6357] dark:text-[#98B4A6]">Waktu & Status</p>
                <p className="font-semibold">{formatTimestamp(detailLog.createdAt)}</p>
                <p>Status: {detailLog.status}</p>
              </div>
            </div>
            <div>
              <p className="font-semibold mb-1">Deskripsi</p>
              <p className="p-3 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31]">
                {detailLog.description}
              </p>
            </div>
            {detailLog.beforeSummary && (
              <div>
                <p className="font-semibold mb-1">Ringkasan Sebelum</p>
                <p className="p-3 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] tabular-nums">
                  {detailLog.beforeSummary}
                </p>
              </div>
            )}
            {detailLog.afterSummary && (
              <div>
                <p className="font-semibold mb-1">Ringkasan Sesudah</p>
                <p className="p-3 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] tabular-nums">
                  {detailLog.afterSummary}
                </p>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
