import { collection, doc, type CollectionReference, type DocumentReference } from 'firebase/firestore';
import { db } from './firebase';
import { DEFAULT_TENANT_ID, getEffectiveTenantId, isIsolatedTenant } from './tenantIdentity.ts';

export { DEFAULT_TENANT_ID, getEffectiveTenantId, isIsolatedTenant };

export function tenantCollection(
  tenantIdOrUser: string | { tenantId?: string | null } | null | undefined,
  colName: string
): CollectionReference {
  const tid = getEffectiveTenantId(tenantIdOrUser);
  if (tid === DEFAULT_TENANT_ID) {
    return collection(db, colName);
  }
  return collection(db, 'workspaces', tid, colName);
}

export function tenantDoc(
  tenantIdOrUser: string | { tenantId?: string | null } | null | undefined,
  colName: string,
  docId: string
): DocumentReference {
  const tid = getEffectiveTenantId(tenantIdOrUser);
  if (tid === DEFAULT_TENANT_ID) {
    return doc(db, colName, docId);
  }
  return doc(db, 'workspaces', tid, colName, docId);
}

export function tenantPath(
  tenantIdOrUser: string | { tenantId?: string | null } | null | undefined,
  colName: string,
  docId?: string
): string {
  const tid = getEffectiveTenantId(tenantIdOrUser);
  const base = tid === DEFAULT_TENANT_ID ? colName : `workspaces/${tid}/${colName}`;
  return docId ? `${base}/${docId}` : base;
}
