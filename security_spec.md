# Security Specification — FARMO HUB (TIRAMO FARM IMS)

## 1. Data Invariants
1. **Atomic Super Admin Claim**: `/systemConfig/bootstrap` can only be created once when `!exists(/databases/$(database)/documents/systemConfig/bootstrap)` with `superAdminUid == request.auth.uid` and verified email; updates and deletes are permanently denied.
2. **Invite-Gated Onboarding**: Subsequent users may only register `/users/{uid}` if an active `/userInvites/{inviteId}` matches their verified Google email and their assigned `role` matches the invite's `role`.
3. **PII & Investor Isolation**: Investors and unauthorized roles cannot read `/users/{uid}` (other than their own), `/transactions`, `/opex`, `/capex`, `/journalEntries`, `/journalLines`, `/attendance`, `/payroll`, `/customers`, or `/vendors` unless granted explicit `view` permission in their user document.
4. **Append-Only Audit Trail**: `/auditLogs/{logId}` allows authenticated verified creation with `actorUid == request.auth.uid` and denies all `update` and `delete` operations, even for Super Admin.
5. **Immutable Finalized Snapshots**: `/profitSharingSnapshots/{snapshotId}` cannot be modified or deleted once finalized (`allow update, delete: if false;`).
6. **Immutable Posted Journal Integrity**: `/journalEntries` and `/journalLines` cannot be modified or deleted arbitrarily by non-Super-Admins; corrections use formal correction entries logged in `auditLogs`.
7. **ID & Payload Bounds**: Every document path ID is checked via `isValidId(id)` (`^[a-zA-Z0-9_\-]+$`, `<= 128` chars), and every string/list field enforces bounded `.size()`.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Second Super Admin Hijack**: Authenticated user calls `setDoc(doc(db, 'systemConfig', 'bootstrap'), { superAdminUid: attackerUid, ... })` after bootstrap exists -> DENIED (`!exists(bootstrap)` fails).
2. **Self-Assigned Privilege Escalation**: Invited `Investor` creates `/users/{uid}` with `role: 'Super Admin'` -> DENIED (`incoming().role == invite.role` fails).
3. **Uninvited Login Registration**: Uninvited Google user attempts to create `/users/{uid}` -> DENIED (`exists(invite)` fails).
4. **Role Escalation via Profile Update**: Active `Pengelola` updates `/users/{uid}` changing `role` to `'Finance'` -> DENIED (`affectedKeys().hasOnly(['displayName', 'photoURL', 'lastLoginAt', 'updatedAt'])` fails).
5. **Unverified Email Spoofing**: Token with `email_verified: false` tries to write any document -> DENIED (`isVerifiedUser()` fails).
6. **Shadow Field Injection on Transaction**: User with `transactions.create` sends `{ ...validTx, isAdminBypass: true }` -> DENIED (`hasOnly(...)` fails).
7. **Audit Log Tampering**: Super Admin or user tries `updateDoc` or `deleteDoc` on `/auditLogs/{logId}` -> DENIED (`allow update, delete: if false`).
8. **Investor Financial Scraping**: User with `Investor` role queries `/transactions` or `/payroll` -> DENIED (`hasPerm('transactions', 'view')` fails).
9. **ID Poisoning**: Attacker creates `/transactions/${'a'.repeat(500)}` -> DENIED (`isValidId` fails).
10. **Snapshot Overwrite**: User tries to mutate `/profitSharingSnapshots/{id}` -> DENIED (`allow update, delete: if false`).
11. **Timestamp Forgery**: Client sends past/future `createdAt` string instead of `request.time` -> DENIED (`incoming().createdAt == request.time` fails).
12. **Inactive User Mutation**: Deactivated user (`status: 'inactive'`) attempts to create production log -> DENIED (`isActiveUser()` fails).
