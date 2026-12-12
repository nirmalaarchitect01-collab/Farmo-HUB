export const DEFAULT_TENANT_ID = 'default';

export function getEffectiveTenantId(
  tenantIdOrUser?: string | { tenantId?: string | null } | null
): string {
  if (!tenantIdOrUser) return DEFAULT_TENANT_ID;
  const raw = typeof tenantIdOrUser === 'string' ? tenantIdOrUser : tenantIdOrUser.tenantId;
  const clean = (raw || '').trim();
  return clean && clean !== DEFAULT_TENANT_ID ? clean : DEFAULT_TENANT_ID;
}

export function isIsolatedTenant(
  tenantIdOrUser?: string | { tenantId?: string | null } | null
): boolean {
  return getEffectiveTenantId(tenantIdOrUser) !== DEFAULT_TENANT_ID;
}
