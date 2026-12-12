import { getDocs, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { hasUserPermission } from '../lib/rbac';
import { getEffectiveTenantId, tenantCollection, tenantDoc } from '../lib/tenantDb';
import { AppSettings, ModuleKey, UserAccount } from '../types/ims';
import { makeId, sanitizeAppSettingsPayload, writeAuditLog } from './firestoreService';

export interface DriveBackupFile {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
  size?: string;
  webViewLink?: string;
}

export interface WorkspaceDriveSnapshot {
  app: 'FARMO HUB';
  version: number;
  exportedAt: string;
  tenantId: string;
  workspaceName: string;
  exportedBy: string;
  settings: AppSettings | null;
  collections: Record<string, Record<string, unknown>[]>;
}

const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';
const VALID_DOC_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

interface RestorableCollectionSpec {
  name: string;
  permissionModule: ModuleKey;
  mode: 'standard' | 'immutableCreateOnly' | 'investorCapital' | 'reconciliation' | 'profitSnapshot';
  allowedFields: readonly string[];
  updatableFields?: readonly string[];
}

export const RESTORABLE_COLLECTION_SPECS: readonly RestorableCollectionSpec[] = [
  {
    name: 'accounts',
    permissionModule: 'masterData',
    mode: 'standard',
    allowedFields: ['code', 'name', 'type', 'normalBalance', 'active'],
    updatableFields: ['code', 'name', 'type', 'normalBalance', 'active'],
  },
  {
    name: 'masterData',
    permissionModule: 'masterData',
    mode: 'standard',
    allowedFields: ['group', 'code', 'label', 'value', 'numericValue', 'extra', 'active'],
    updatableFields: ['group', 'code', 'label', 'value', 'numericValue', 'extra', 'active'],
  },
  {
    name: 'productionCycles',
    permissionModule: 'masterData',
    mode: 'standard',
    allowedFields: ['group', 'code', 'label', 'value', 'numericValue', 'extra', 'active'],
    updatableFields: ['group', 'code', 'label', 'value', 'numericValue', 'extra', 'active'],
  },
  {
    name: 'products',
    permissionModule: 'masterData',
    mode: 'standard',
    allowedFields: ['group', 'code', 'label', 'value', 'numericValue', 'extra', 'active'],
    updatableFields: ['group', 'code', 'label', 'value', 'numericValue', 'extra', 'active'],
  },
  {
    name: 'customers',
    permissionModule: 'masterData',
    mode: 'standard',
    allowedFields: ['group', 'code', 'label', 'value', 'numericValue', 'extra', 'active'],
    updatableFields: ['group', 'code', 'label', 'value', 'numericValue', 'extra', 'active'],
  },
  {
    name: 'vendors',
    permissionModule: 'masterData',
    mode: 'standard',
    allowedFields: ['group', 'code', 'label', 'value', 'numericValue', 'extra', 'active'],
    updatableFields: ['group', 'code', 'label', 'value', 'numericValue', 'extra', 'active'],
  },
  {
    name: 'investors',
    permissionModule: 'profitSharing',
    mode: 'standard',
    allowedFields: [
      'name',
      'email',
      'agreedCapital',
      'actualCapital',
      'ownershipPct',
      'baglogCount',
      'opexWeightPct',
      'capexWeightPct',
      'effectiveDate',
      'active',
    ],
    updatableFields: [
      'name',
      'email',
      'agreedCapital',
      'actualCapital',
      'ownershipPct',
      'baglogCount',
      'opexWeightPct',
      'capexWeightPct',
      'effectiveDate',
      'active',
    ],
  },
  {
    name: 'transactions',
    permissionModule: 'transactions',
    mode: 'standard',
    allowedFields: [
      'trxNumber',
      'date',
      'trxType',
      'category',
      'ownerName',
      'counterparty',
      'buyerType',
      'saleType',
      'description',
      'item',
      'quantity',
      'unit',
      'unitPrice',
      'total',
      'paidAmount',
      'paymentStatus',
      'paymentMethod',
      'notes',
      'cycleId',
      'debitAccountCode',
      'creditAccountCode',
      'validationStatus',
      'approved',
    ],
    updatableFields: [
      'date',
      'trxType',
      'category',
      'ownerName',
      'counterparty',
      'buyerType',
      'saleType',
      'description',
      'item',
      'quantity',
      'unit',
      'unitPrice',
      'total',
      'paidAmount',
      'paymentStatus',
      'paymentMethod',
      'notes',
      'cycleId',
      'debitAccountCode',
      'creditAccountCode',
      'validationStatus',
      'approved',
    ],
  },
  {
    name: 'sales',
    permissionModule: 'sales',
    mode: 'standard',
    allowedFields: [
      'transactionId',
      'trxNumber',
      'date',
      'buyerType',
      'productOwner',
      'customerName',
      'productName',
      'volumeKg',
      'pricePerKg',
      'total',
      'paidAmount',
      'paymentStatus',
      'paymentMethod',
      'isTiramoRevenue',
      'isConsignment',
      'isFree',
      'cycleId',
    ],
    updatableFields: [
      'date',
      'buyerType',
      'productOwner',
      'customerName',
      'productName',
      'volumeKg',
      'pricePerKg',
      'total',
      'paidAmount',
      'paymentStatus',
      'paymentMethod',
      'isTiramoRevenue',
      'isConsignment',
      'isFree',
      'cycleId',
    ],
  },
  {
    name: 'invoices',
    permissionModule: 'invoices',
    mode: 'standard',
    allowedFields: [
      'invoiceNumber',
      'invoiceDate',
      'dueDate',
      'periodStart',
      'periodEnd',
      'transactionId',
      'transactionIds',
      'customerName',
      'customerAddress',
      'customerWhatsapp',
      'items',
      'total',
      'paidAmount',
      'notes',
      'paymentMethod',
      'bankInfo',
      'status',
    ],
    updatableFields: [
      'invoiceDate',
      'dueDate',
      'periodStart',
      'periodEnd',
      'transactionId',
      'transactionIds',
      'customerName',
      'customerAddress',
      'customerWhatsapp',
      'items',
      'total',
      'paidAmount',
      'notes',
      'paymentMethod',
      'bankInfo',
      'status',
    ],
  },
  {
    name: 'production',
    permissionModule: 'production',
    mode: 'standard',
    allowedFields: ['date', 'cycleId', 'harvestKg', 'soldKg', 'freeKg', 'baglogCount', 'notes'],
    updatableFields: ['date', 'cycleId', 'harvestKg', 'soldKg', 'freeKg', 'baglogCount', 'notes'],
  },
  {
    name: 'baglogs',
    permissionModule: 'production',
    mode: 'standard',
    allowedFields: [
      'batchCode',
      'cycleId',
      'quantity',
      'weightPerBaglogKg',
      'potentialHarvestKg',
      'entryDate',
      'status',
    ],
    updatableFields: [
      'batchCode',
      'cycleId',
      'quantity',
      'weightPerBaglogKg',
      'potentialHarvestKg',
      'entryDate',
      'status',
    ],
  },
  {
    name: 'attendance',
    permissionModule: 'payroll',
    mode: 'standard',
    allowedFields: [
      'date',
      'workerId',
      'workerName',
      'workDays',
      'harvestKg',
      'wageScheme',
      'rate',
      'kgForWage',
      'totalWage',
      'cycleId',
      'notes',
    ],
    updatableFields: [
      'date',
      'workerId',
      'workerName',
      'workDays',
      'harvestKg',
      'wageScheme',
      'rate',
      'kgForWage',
      'totalWage',
      'cycleId',
      'notes',
    ],
  },
  {
    name: 'payroll',
    permissionModule: 'payroll',
    mode: 'standard',
    allowedFields: [
      'date',
      'workerId',
      'workerName',
      'amount',
      'periodMonth',
      'paymentMethod',
      'transactionId',
      'notes',
    ],
    updatableFields: ['date', 'workerId', 'workerName', 'amount', 'periodMonth', 'paymentMethod', 'notes'],
  },
  {
    name: 'climateMonitoring',
    permissionModule: 'climate',
    mode: 'standard',
    allowedFields: [
      'date',
      'temp07',
      'rh07',
      'temp12',
      'rh12',
      'temp15',
      'rh15',
      'avgTemp',
      'avgRh',
      'tempStatus',
      'rhStatus',
      'warning',
      'cycleId',
    ],
    updatableFields: [
      'date',
      'temp07',
      'rh07',
      'temp12',
      'rh12',
      'temp15',
      'rh15',
      'avgTemp',
      'avgRh',
      'tempStatus',
      'rhStatus',
      'warning',
      'cycleId',
    ],
  },
  {
    name: 'journalEntries',
    permissionModule: 'journal',
    mode: 'immutableCreateOnly',
    allowedFields: [
      'journalNumber',
      'date',
      'transactionId',
      'trxNumber',
      'description',
      'totalDebit',
      'totalCredit',
      'isCorrection',
      'correctsJournalId',
      'cycleId',
    ],
  },
  {
    name: 'journalLines',
    permissionModule: 'journal',
    mode: 'immutableCreateOnly',
    allowedFields: [
      'journalEntryId',
      'journalNumber',
      'date',
      'transactionId',
      'trxNumber',
      'accountCode',
      'accountName',
      'description',
      'debit',
      'credit',
      'cycleId',
    ],
  },
  {
    name: 'opex',
    permissionModule: 'opex',
    mode: 'standard',
    allowedFields: [
      'transactionId',
      'date',
      'category',
      'item',
      'description',
      'quantity',
      'unit',
      'unitPrice',
      'total',
      'ownerBearer',
      'allocationScheme',
      'cycleId',
    ],
    updatableFields: [
      'date',
      'category',
      'item',
      'description',
      'quantity',
      'unit',
      'unitPrice',
      'total',
      'ownerBearer',
      'allocationScheme',
      'cycleId',
    ],
  },
  {
    name: 'capex',
    permissionModule: 'capex',
    mode: 'standard',
    allowedFields: [
      'transactionId',
      'date',
      'category',
      'assetName',
      'quantity',
      'unit',
      'unitPrice',
      'total',
      'usefulLifeMonths',
      'monthlyDepreciation',
      'allocationScheme',
      'cycleId',
    ],
    updatableFields: [
      'date',
      'category',
      'assetName',
      'quantity',
      'unit',
      'unitPrice',
      'total',
      'usefulLifeMonths',
      'monthlyDepreciation',
      'allocationScheme',
      'cycleId',
    ],
  },
  {
    name: 'assets',
    permissionModule: 'capex',
    mode: 'standard',
    allowedFields: [
      'capexId',
      'assetName',
      'category',
      'acquisitionDate',
      'acquisitionCost',
      'usefulLifeMonths',
      'monthlyDepreciation',
      'active',
    ],
    updatableFields: [
      'assetName',
      'category',
      'acquisitionDate',
      'acquisitionCost',
      'usefulLifeMonths',
      'monthlyDepreciation',
      'active',
    ],
  },
  {
    name: 'investorCapital',
    permissionModule: 'profitSharing',
    mode: 'investorCapital',
    allowedFields: ['investorId', 'investorName', 'date', 'changeType', 'amount', 'transactionId', 'notes'],
    updatableFields: ['investorId', 'investorName', 'date', 'changeType', 'amount', 'transactionId', 'notes'],
  },
  {
    name: 'profitSharingSnapshots',
    permissionModule: 'profitSharing',
    mode: 'profitSnapshot',
    allowedFields: [
      'cycleId',
      'cycleName',
      'startDate',
      'cutoffDate',
      'cycleMonths',
      'includeOpex',
      'includeCapex',
      'includeZakat',
      'investorSharePct',
      'managementSharePct',
      'anjarSharePct',
      'mulkanSharePct',
      'revenueTiramo',
      'opexCycle',
      'capexCycle',
      'totalCost',
      'netProfit',
      'agreedNetProfit',
      'zakatRate',
      'zakatAmount',
      'profitAfterZakat',
      'investorShare',
      'managementShare',
      'anjarShare',
      'mulkanShare',
      'investorDistributions',
      'notes',
    ],
    updatableFields: [
      'cycleId',
      'cycleName',
      'startDate',
      'cutoffDate',
      'cycleMonths',
      'includeOpex',
      'includeCapex',
      'includeZakat',
      'investorSharePct',
      'managementSharePct',
      'anjarSharePct',
      'mulkanSharePct',
      'revenueTiramo',
      'opexCycle',
      'capexCycle',
      'totalCost',
      'netProfit',
      'agreedNetProfit',
      'zakatRate',
      'zakatAmount',
      'profitAfterZakat',
      'investorShare',
      'managementShare',
      'anjarShare',
      'mulkanShare',
      'investorDistributions',
      'notes',
    ],
  },
  {
    name: 'profitSimulations',
    permissionModule: 'simulation',
    mode: 'standard',
    allowedFields: ['name', 'baseCycleId', 'cycles'],
    updatableFields: ['name', 'baseCycleId', 'cycles'],
  },
  {
    name: 'reconciliation',
    permissionModule: 'reconciliation',
    mode: 'reconciliation',
    allowedFields: ['key', 'label', 'referenceValue', 'notes'],
    updatableFields: ['key', 'label', 'referenceValue', 'notes'],
  },
];

function escapeDriveQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function parseDriveErrorMessage(res: Response): Promise<string> {
  if (res.status === 401) {
    return 'Sesi izin Google Drive telah berakhir. Klik "Hubungkan Google Drive" untuk menyambungkan ulang.';
  }
  try {
    const json = (await res.json()) as { error?: { message?: string } };
    if (json?.error?.message) {
      return `Google Drive error (${res.status}): ${json.error.message}`;
    }
  } catch {
    // ignore non-JSON body
  }
  return `Permintaan ke Google Drive gagal dengan status ${res.status}.`;
}

function buildDriveFolderTitle(workspaceName: string): string {
  const cleaned = (workspaceName || 'Workspace')
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return `FARMO HUB - ${cleaned || 'Workspace'}`;
}

export async function ensureWorkspaceDriveFolder(
  accessToken: string,
  workspaceName: string
): Promise<{ id: string; name: string; webViewLink?: string }> {
  const folderName = buildDriveFolderTitle(workspaceName);
  const queryStr = `name = '${escapeDriveQueryValue(folderName)}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  const searchUrl = `${DRIVE_FILES_API}?q=${encodeURIComponent(queryStr)}&fields=${encodeURIComponent(
    'files(id,name,webViewLink)'
  )}&pageSize=10`;

  const searchRes = await fetch(searchUrl, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
  if (!searchRes.ok) {
    throw new Error(await parseDriveErrorMessage(searchRes));
  }
  const searchData = (await searchRes.json()) as {
    files?: { id: string; name: string; webViewLink?: string }[];
  };
  if (searchData.files && searchData.files.length > 0) {
    return searchData.files[0];
  }

  const createRes = await fetch(
    `${DRIVE_FILES_API}?fields=${encodeURIComponent('id,name,webViewLink')}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: folderName,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    }
  );
  if (!createRes.ok) {
    throw new Error(await parseDriveErrorMessage(createRes));
  }
  return (await createRes.json()) as { id: string; name: string; webViewLink?: string };
}

export async function listWorkspaceDriveFiles(
  accessToken: string,
  folderId: string
): Promise<DriveBackupFile[]> {
  const q = `'${escapeDriveQueryValue(folderId)}' in parents and trashed = false`;
  const url = `${DRIVE_FILES_API}?q=${encodeURIComponent(q)}&orderBy=${encodeURIComponent(
    'modifiedTime desc'
  )}&fields=${encodeURIComponent(
    'files(id,name,mimeType,modifiedTime,size,webViewLink)'
  )}&pageSize=50`;

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
  if (!res.ok) {
    throw new Error(await parseDriveErrorMessage(res));
  }
  const data = (await res.json()) as { files?: DriveBackupFile[] };
  return data.files || [];
}

export async function uploadMultipartFileToDrive(
  accessToken: string,
  params: {
    folderId: string;
    fileName: string;
    mimeType: string;
    bodyBlob: Blob;
    existingFileId?: string;
  }
): Promise<DriveBackupFile> {
  const boundary = `farmo_hub_boundary_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const metadata = params.existingFileId
    ? { name: params.fileName, mimeType: params.mimeType }
    : { name: params.fileName, mimeType: params.mimeType, parents: [params.folderId] };

  const delimiter = `--${boundary}\r\n`;
  const closeDelimiter = `\r\n--${boundary}--`;

  const multipartBody = new Blob(
    [
      delimiter,
      'Content-Type: application/json; charset=UTF-8\r\n\r\n',
      JSON.stringify(metadata),
      `\r\n${delimiter}`,
      `Content-Type: ${params.mimeType}\r\n\r\n`,
      params.bodyBlob,
      closeDelimiter,
    ],
    { type: `multipart/related; boundary=${boundary}` }
  );

  const endpoint = params.existingFileId
    ? `${DRIVE_UPLOAD_API}/${encodeURIComponent(
        params.existingFileId
      )}?uploadType=multipart&fields=${encodeURIComponent('id,name,mimeType,modifiedTime,size,webViewLink')}`
    : `${DRIVE_UPLOAD_API}?uploadType=multipart&fields=${encodeURIComponent(
        'id,name,mimeType,modifiedTime,size,webViewLink'
      )}`;

  const res = await fetch(endpoint, {
    method: params.existingFileId ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body: multipartBody,
  });
  if (!res.ok) {
    throw new Error(await parseDriveErrorMessage(res));
  }
  return (await res.json()) as DriveBackupFile;
}

export async function downloadDriveJsonBackup(
  accessToken: string,
  fileId: string
): Promise<WorkspaceDriveSnapshot> {
  const res = await fetch(`${DRIVE_FILES_API}/${encodeURIComponent(fileId)}?alt=media`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
  if (!res.ok) {
    throw new Error(await parseDriveErrorMessage(res));
  }
  const parsed = (await res.json()) as Partial<WorkspaceDriveSnapshot>;
  if (
    !parsed ||
    parsed.app !== 'FARMO HUB' ||
    !parsed.collections ||
    typeof parsed.collections !== 'object'
  ) {
    throw new Error(
      'Format file cadangan Google Drive tidak valid atau bukan file snapshot JSON FARMO HUB.'
    );
  }
  return parsed as WorkspaceDriveSnapshot;
}

export async function deleteDriveFile(accessToken: string, fileId: string): Promise<void> {
  const res = await fetch(`${DRIVE_FILES_API}/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
  if (!res.ok) {
    throw new Error(await parseDriveErrorMessage(res));
  }
}

function pickAllowedFields(
  raw: Record<string, unknown>,
  allowedKeys: readonly string[]
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const key of allowedKeys) {
    if (key in raw && raw[key] !== undefined) {
      result[key] = raw[key];
    }
  }
  return result;
}

export async function restoreWorkspaceSnapshotToFirestore(params: {
  snapshot: WorkspaceDriveSnapshot;
  actor: UserAccount;
}): Promise<{
  restoredCount: number;
  skippedCount: number;
  restoredCollections: string[];
}> {
  const { snapshot, actor } = params;
  const effTenantId = getEffectiveTenantId(actor);
  let restoredCount = 0;
  let skippedCount = 0;
  const restoredCollections: string[] = [];

  if (
    snapshot.settings &&
    (hasUserPermission(actor, 'settings', 'edit') ||
      hasUserPermission(actor, 'masterData', 'edit') ||
      actor.role === 'Super Admin')
  ) {
    try {
      const sanitizedSettings = sanitizeAppSettingsPayload(snapshot.settings, actor.uid);
      await setDoc(tenantDoc(effTenantId, 'appSettings', 'default'), sanitizedSettings);
      restoredCount++;
      restoredCollections.push('appSettings');
    } catch (err) {
      console.warn('[driveRestore:appSettings]', err);
      skippedCount++;
    }
  }

  for (const spec of RESTORABLE_COLLECTION_SPECS) {
    const rawItems = snapshot.collections?.[spec.name];
    if (!Array.isArray(rawItems) || rawItems.length === 0) continue;

    const canCreate = hasUserPermission(actor, spec.permissionModule, 'create');
    const canEdit = hasUserPermission(actor, spec.permissionModule, 'edit');
    const canApprove = hasUserPermission(actor, spec.permissionModule, 'approve');
    if (!canCreate && !canEdit && actor.role !== 'Super Admin') {
      skippedCount += rawItems.length;
      continue;
    }

    try {
      const existingSnap = await getDocs(tenantCollection(effTenantId, spec.name));
      const existingIds = new Set(existingSnap.docs.map((d) => d.id));

      const pendingOps: Array<{
        type: 'set' | 'update';
        id: string;
        payload: Record<string, unknown>;
      }> = [];

      for (const item of rawItems) {
        if (!item || typeof item !== 'object') {
          skippedCount++;
          continue;
        }
        const rawDoc = item as Record<string, unknown>;
        const rawId = typeof rawDoc.id === 'string' ? rawDoc.id.trim() : '';
        const docId = VALID_DOC_ID_REGEX.test(rawId) ? rawId : makeId('rst');
        const existsInTarget = existingIds.has(docId);

        if (spec.mode === 'immutableCreateOnly') {
          if (existsInTarget) {
            skippedCount++;
            continue;
          }
          if (!canCreate && actor.role !== 'Super Admin') {
            skippedCount++;
            continue;
          }
          const payload = pickAllowedFields(rawDoc, spec.allowedFields);
          pendingOps.push({
            type: 'set',
            id: docId,
            payload: {
              ...payload,
              createdBy: actor.uid,
              createdAt: serverTimestamp(),
            },
          });
          continue;
        }

        if (spec.mode === 'profitSnapshot') {
          if (existsInTarget) {
            if (!canEdit && !canApprove && actor.role !== 'Super Admin') {
              skippedCount++;
              continue;
            }
            const payload = pickAllowedFields(
              rawDoc,
              spec.updatableFields || spec.allowedFields
            );
            pendingOps.push({
              type: 'update',
              id: docId,
              payload: {
                ...payload,
                updatedBy: actor.uid,
                updatedAt: serverTimestamp(),
              },
            });
          } else {
            if (!canApprove && actor.role !== 'Super Admin') {
              skippedCount++;
              continue;
            }
            const payload = pickAllowedFields(rawDoc, spec.allowedFields);
            pendingOps.push({
              type: 'set',
              id: docId,
              payload: {
                ...payload,
                finalizedBy: actor.uid,
                finalizedAt: serverTimestamp(),
                createdAt: serverTimestamp(),
              },
            });
          }
          continue;
        }

        if (spec.mode === 'reconciliation') {
          if (!canEdit && actor.role !== 'Super Admin') {
            skippedCount++;
            continue;
          }
          const payload = pickAllowedFields(rawDoc, spec.allowedFields);
          pendingOps.push({
            type: 'set',
            id: docId,
            payload: {
              ...payload,
              updatedBy: actor.uid,
              updatedAt: serverTimestamp(),
            },
          });
          continue;
        }

        if (spec.mode === 'investorCapital') {
          if (existsInTarget) {
            if (!canEdit && actor.role !== 'Super Admin') {
              skippedCount++;
              continue;
            }
            const payload = pickAllowedFields(
              rawDoc,
              spec.updatableFields || spec.allowedFields
            );
            pendingOps.push({
              type: 'update',
              id: docId,
              payload,
            });
          } else {
            if (!canCreate && actor.role !== 'Super Admin') {
              skippedCount++;
              continue;
            }
            const payload = pickAllowedFields(rawDoc, spec.allowedFields);
            pendingOps.push({
              type: 'set',
              id: docId,
              payload: {
                ...payload,
                createdBy: actor.uid,
                createdAt: serverTimestamp(),
              },
            });
          }
          continue;
        }

        // Standard collection
        if (existsInTarget) {
          if (!canEdit && actor.role !== 'Super Admin') {
            skippedCount++;
            continue;
          }
          const payload = pickAllowedFields(
            rawDoc,
            spec.updatableFields || spec.allowedFields
          );
          pendingOps.push({
            type: 'update',
            id: docId,
            payload: {
              ...payload,
              updatedAt: serverTimestamp(),
            },
          });
        } else {
          if (!canCreate && actor.role !== 'Super Admin') {
            skippedCount++;
            continue;
          }
          const payload = pickAllowedFields(rawDoc, spec.allowedFields);
          pendingOps.push({
            type: 'set',
            id: docId,
            payload: {
              ...payload,
              createdBy: actor.uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            },
          });
        }
      }

      if (pendingOps.length === 0) continue;

      let colRestored = 0;
      for (let i = 0; i < pendingOps.length; i += 400) {
        const chunk = pendingOps.slice(i, i + 400);
        const batch = writeBatch(db);
        chunk.forEach((op) => {
          const ref = tenantDoc(effTenantId, spec.name, op.id);
          if (op.type === 'update') {
            batch.update(ref, op.payload);
          } else {
            batch.set(ref, op.payload);
          }
        });
        await batch.commit();
        colRestored += chunk.length;
      }

      restoredCount += colRestored;
      restoredCollections.push(spec.name);
    } catch (err) {
      console.warn(`[driveRestore:${spec.name}]`, err);
      skippedCount += rawItems.length;
    }
  }

  await writeAuditLog({
    user: actor,
    actionType: 'Pulihkan Cadangan Drive',
    module: 'settings',
    targetId: effTenantId,
    afterSummary: `${restoredCount} dokumen dipulihkan (${restoredCollections.join(', ') || '-'})`,
    description: `Memulihkan ${restoredCount} dokumen workspace (${effTenantId}) dari file cadangan Google Drive (${snapshot.workspaceName}).`,
  });

  return {
    restoredCount,
    skippedCount,
    restoredCollections,
  };
}
