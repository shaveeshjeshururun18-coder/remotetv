# Security Specification: Worldwide Cloud Relay (`firestore.rules`)

## 1. Data Invariants
1. **Zero Unauthenticated / Unverified Access**: Every read and write requires `request.auth != null && request.auth.token.email_verified == true`.
2. **Strict Owner Isolation**: A `CloudBridge` document can only be read, listed, created, updated, or deleted by its verified `ownerId == request.auth.uid`.
3. **Master Gate Relational Sync**: A `CloudCommand` under `/bridges/{bridgeId}/commands/{commandId}` cannot be read, listed, created, updated, or deleted unless the parent `/bridges/{bridgeId}` exists AND its `ownerId == request.auth.uid`.
4. **No PII Leakage**: Neither `/bridges` nor `/bridges/{bridgeId}/commands` stores email addresses, phone numbers, or street addresses.
5. **Immutable Identity & Creation Timestamps**: `ownerId`, `createdAt`, and `bridgeId` cannot be altered after creation.
6. **Temporal Integrity**: All `createdAt`, `updatedAt`, and `lastHeartbeatAt` fields must equal `request.time` (server timestamps).
7. **Terminal State Locking**: A `CloudCommand` must be created with `status == 'queued'`, can only transition from `'queued'` to `'executed'` or `'failed'`, and can NEVER be modified once `'executed'` or `'failed'`.
8. **Strict Key & Size Bounds**: Every write validates `hasAll` + `hasOnly` (on create) and `affectedKeys().hasOnly(...)` (on update), plus explicit `.size()` checks on every string and `isValidId()` on document IDs.

## 2. The "Dirty Dozen" Adversarial Payloads (All MUST Return PERMISSION_DENIED)
1. **Unauthenticated Bridge Read**: `GET /bridges/home_1` with `auth = null`.
2. **Unverified Email Spoof**: `CREATE /bridges/home_1` with `auth.uid = 'u1'`, `email_verified = false`.
3. **Owner Spoofing on Create**: `CREATE /bridges/home_1` with `ownerId: 'victim_uid'` while `auth.uid = 'attacker_uid'`.
4. **Shadow / Ghost Field Injection**: `CREATE /bridges/home_1` with extra field `isAdmin: true`.
5. **ID Poisoning**: `CREATE /bridges/invalid..id$$$` with invalid path characters or >128 char ID.
6. **Oversized String Denial-of-Wallet**: `CREATE /bridges/home_1` with `name` of 500 chars (>60 limit) or `targetValue` of 1000 chars (>160 limit).
7. **Client Timestamp Forgery**: `CREATE /bridges/home_1` where `createdAt != request.time`.
8. **Volume Out-of-Range / Value Poisoning**: `UPDATE /bridges/home_1` setting `volume: 999` or `volume: "loud"`.
9. **Immortal Field Tampering**: `UPDATE /bridges/home_1` attempting to change `ownerId` or `createdAt`.
10. **Orphan / Cross-Owner Command Injection**: `CREATE /bridges/victim_bridge/commands/cmd_1` by `attacker_uid`.
11. **Command State Shortcutting**: `CREATE /bridges/home_1/commands/cmd_1` with `status: 'executed'` instead of `'queued'`.
12. **Terminal State Violation**: `UPDATE /bridges/home_1/commands/cmd_1` changing `status` back to `'queued'` after it is already `'executed'`.
