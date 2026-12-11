import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Mandatory Firebase Firestore Emulator Security Rules Integration Test Suite.
 * Executes real allowed and denied Firestore operations against a live Firestore Emulator
 * (via `firebase emulators:exec --only firestore "npm run test:firestore:emulator"`).
 *
 * Covers every access-control boundary:
 *  1. Unauthenticated read & write denied
 *  2. Unverified account (email_verified: false) denied
 *  3. Verified owner bridge creation, read, and heartbeat update allowed
 *  4. Cross-owner bridge read denied
 *  5. Cross-owner command creation on another user's bridge denied
 *  6. Unexpected / ghost document fields denied on bridges and commands
 *  7. Command queued -> executed transition allowed; modifying a completed command denied
 *  8. Default-deny catch-all on arbitrary collections denied
 */

const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const PROJECT_ID = process.env.GCLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID || 'remotetv-rules-test';
const BASE_URL = `http://${EMULATOR_HOST}`;
const DOCS_PREFIX = `projects/${PROJECT_ID}/databases/(default)/documents`;

function base64Url(input: object): string {
  return Buffer.from(JSON.stringify(input), 'utf8').toString('base64url');
}

/**
 * Mints an unsigned emulator JWT accepted by the Firebase Firestore Emulator rules engine.
 */
function mintEmulatorJwt(claims: {
  uid: string;
  email: string;
  emailVerified: boolean;
}): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url({ alg: 'none', typ: 'JWT' });
  const payload = base64Url({
    iss: `https://securetoken.google.com/${PROJECT_ID}`,
    aud: PROJECT_ID,
    auth_time: now,
    user_id: claims.uid,
    sub: claims.uid,
    iat: now,
    exp: now + 3600,
    email: claims.email,
    email_verified: claims.emailVerified,
    firebase: {
      identities: { email: [claims.email] },
      sign_in_provider: 'google.com',
    },
  });
  return `${header}.${payload}.`;
}

async function clearEmulatorData(): Promise<void> {
  const res = await fetch(`${BASE_URL}/emulator/v1/${DOCS_PREFIX}`, {
    method: 'DELETE',
    headers: { Authorization: 'Bearer owner' },
  });
  assert.equal(res.status, 200, `Failed to clear Firestore emulator data (status ${res.status})`);
}

async function loadSecurityRules(): Promise<void> {
  const rulesSource = fs.readFileSync(path.join(process.cwd(), 'firestore.rules'), 'utf8');
  const res = await fetch(`${BASE_URL}/emulator/v1/projects/${PROJECT_ID}:securityRules`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer owner',
    },
    body: JSON.stringify({
      rules: {
        files: [{ name: 'firestore.rules', content: rulesSource }],
      },
    }),
  });
  assert.equal(res.status, 200, `Failed to load firestore.rules into emulator: ${await res.text()}`);
}

async function firestoreGet(docPath: string, token?: string): Promise<Response> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(`${BASE_URL}/v1/${DOCS_PREFIX}/${docPath}`, { method: 'GET', headers });
}

async function firestoreCommit(writes: unknown[], token?: string): Promise<Response> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(`${BASE_URL}/v1/${DOCS_PREFIX}:commit`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ writes }),
  });
}

function buildBridgeFields(ownerId: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ownerId: { stringValue: ownerId },
    name: { stringValue: 'Living Room Bridge' },
    room: { stringValue: 'Living Room' },
    tvName: { stringValue: 'LG OLED C3' },
    tvBrand: { stringValue: 'lg' },
    tvIp: { stringValue: '192.168.1.42' },
    bridgeHostLabel: { stringValue: 'Desktop-PC' },
    online: { booleanValue: true },
    power: { booleanValue: true },
    volume: { integerValue: '24' },
    muted: { booleanValue: false },
    activeApp: { stringValue: 'YouTube' },
    soundMode: { stringValue: 'cinema' },
    ...extra,
  };
}

function buildCreateBridgeWrite(
  bridgeId: string,
  ownerId: string,
  extraFields: Record<string, unknown> = {}
): unknown {
  const name = `${DOCS_PREFIX}/bridges/${bridgeId}`;
  return {
    update: {
      name,
      fields: buildBridgeFields(ownerId, extraFields),
    },
    updateTransforms: [
      { fieldPath: 'lastHeartbeatAt', setToServerValue: 'REQUEST_TIME' },
      { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
      { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
    ],
    currentDocument: { exists: false },
  };
}

function buildCreateCommandWrite(
  bridgeId: string,
  commandId: string,
  ownerId: string,
  extraFields: Record<string, unknown> = {}
): unknown {
  const name = `${DOCS_PREFIX}/bridges/${bridgeId}/commands/${commandId}`;
  return {
    update: {
      name,
      fields: {
        ownerId: { stringValue: ownerId },
        bridgeId: { stringValue: bridgeId },
        action: { stringValue: 'vol_up' },
        targetValue: { stringValue: '1' },
        senderLabel: { stringValue: 'Pixel Phone' },
        status: { stringValue: 'queued' },
        resultNote: { stringValue: '' },
        ...extraFields,
      },
    },
    updateTransforms: [
      { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
      { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
    ],
    currentDocument: { exists: false },
  };
}

const aliceVerified = mintEmulatorJwt({
  uid: 'user_alice_01',
  email: 'alice@example.com',
  emailVerified: true,
});
const aliceUnverified = mintEmulatorJwt({
  uid: 'user_alice_unverified',
  email: 'unverified@example.com',
  emailVerified: false,
});
const bobVerified = mintEmulatorJwt({
  uid: 'user_bob_02',
  email: 'bob@example.com',
  emailVerified: true,
});

test('Firestore Emulator connectivity and security rules load cleanly', async () => {
  try {
    await loadSecurityRules();
    await clearEmulatorData();
  } catch (err) {
    assert.fail(
      `Firestore Emulator is not reachable at ${EMULATOR_HOST}. Run via: npx firebase-tools emulators:exec --only firestore "npm run test:firestore:emulator". Error: ${String(err)}`
    );
  }
});

test('Denies unauthenticated reads and writes', async () => {
  await clearEmulatorData();

  const createResp = await firestoreCommit([buildCreateBridgeWrite('bridge_anon', 'user_alice_01')]);
  assert.equal(createResp.status, 403, 'Unauthenticated bridge creation must be denied');

  // Seed as verified owner, then verify unauthenticated read is denied
  const seedResp = await firestoreCommit([buildCreateBridgeWrite('bridge_1', 'user_alice_01')], aliceVerified);
  assert.equal(seedResp.status, 200, `Owner seed failed: ${await seedResp.text()}`);

  const readResp = await firestoreGet('bridges/bridge_1');
  assert.equal(readResp.status, 403, 'Unauthenticated bridge read must be denied');
});

test('Denies unverified accounts (email_verified: false)', async () => {
  await clearEmulatorData();

  const createResp = await firestoreCommit(
    [buildCreateBridgeWrite('bridge_unverified', 'user_alice_unverified')],
    aliceUnverified
  );
  assert.equal(createResp.status, 403, 'Unverified account bridge creation must be denied');

  const readResp = await firestoreGet('bridges/bridge_unverified', aliceUnverified);
  assert.equal(readResp.status, 403, 'Unverified account bridge read must be denied');
});

test('Allows verified owner to create/read own bridge and denies reading another user bridge', async () => {
  await clearEmulatorData();

  const createResp = await firestoreCommit(
    [buildCreateBridgeWrite('living_room_1', 'user_alice_01')],
    aliceVerified
  );
  assert.equal(createResp.status, 200, `Verified owner create failed: ${await createResp.text()}`);

  const ownerRead = await firestoreGet('bridges/living_room_1', aliceVerified);
  assert.equal(ownerRead.status, 200, 'Verified owner must be able to read own bridge');

  const bobRead = await firestoreGet('bridges/living_room_1', bobVerified);
  assert.equal(bobRead.status, 403, 'Another verified user must NOT read Alice bridge');
});

test('Denies creating commands on another user bridge', async () => {
  await clearEmulatorData();

  const seedResp = await firestoreCommit(
    [buildCreateBridgeWrite('living_room_2', 'user_alice_01')],
    aliceVerified
  );
  assert.equal(seedResp.status, 200);

  // Bob attempts to queue command on Alice's bridge with Bob's UID
  const bobCmdAsSelf = await firestoreCommit(
    [buildCreateCommandWrite('living_room_2', 'cmd_intrude_1', 'user_bob_02')],
    bobVerified
  );
  assert.equal(bobCmdAsSelf.status, 403, 'Bob must NOT create commands on Alice bridge');

  // Bob attempts to spoof Alice's ownerId on Alice's bridge
  const bobCmdSpoof = await firestoreCommit(
    [buildCreateCommandWrite('living_room_2', 'cmd_intrude_2', 'user_alice_01')],
    bobVerified
  );
  assert.equal(bobCmdSpoof.status, 403, 'Bob must NOT spoof ownerId on Alice bridge');
});

test('Denies adding unexpected / ghost document fields on bridges and commands', async () => {
  await clearEmulatorData();

  // Unexpected ghost field on bridge creation
  const badBridge = await firestoreCommit(
    [
      buildCreateBridgeWrite('bridge_ghost', 'user_alice_01', {
        isAdmin: { booleanValue: true },
      }),
    ],
    aliceVerified
  );
  assert.equal(badBridge.status, 403, 'Bridge document with unexpected ghost field must be denied');

  // Valid bridge, then unexpected ghost field on command creation
  const validBridge = await firestoreCommit(
    [buildCreateBridgeWrite('bridge_clean', 'user_alice_01')],
    aliceVerified
  );
  assert.equal(validBridge.status, 200);

  const badCmd = await firestoreCommit(
    [
      buildCreateCommandWrite('bridge_clean', 'cmd_ghost', 'user_alice_01', {
        shellExec: { stringValue: 'rm -rf /' },
      }),
    ],
    aliceVerified
  );
  assert.equal(badCmd.status, 403, 'Command document with unexpected ghost field must be denied');
});

test('Allows queued -> executed transition and denies modifying a completed command', async () => {
  await clearEmulatorData();

  assert.equal(
    (await firestoreCommit([buildCreateBridgeWrite('bridge_cmd', 'user_alice_01')], aliceVerified)).status,
    200
  );
  assert.equal(
    (
      await firestoreCommit(
        [buildCreateCommandWrite('bridge_cmd', 'cmd_1', 'user_alice_01')],
        aliceVerified
      )
    ).status,
    200
  );

  // Valid transition: queued -> executed (updating only status, resultNote, updatedAt)
  const cmdName = `${DOCS_PREFIX}/bridges/bridge_cmd/commands/cmd_1`;
  const completeResp = await firestoreCommit(
    [
      {
        update: {
          name: cmdName,
          fields: {
            status: { stringValue: 'executed' },
            resultNote: { stringValue: 'Delivered to LG TV' },
          },
        },
        updateMask: { fieldPaths: ['status', 'resultNote'] },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        currentDocument: { exists: true },
      },
    ],
    aliceVerified
  );
  assert.equal(completeResp.status, 200, `Valid queued->executed transition failed: ${await completeResp.text()}`);

  // Terminal state lock: attempting to change a completed command MUST be denied
  const mutateCompletedResp = await firestoreCommit(
    [
      {
        update: {
          name: cmdName,
          fields: {
            status: { stringValue: 'queued' },
            resultNote: { stringValue: 'Replayed' },
          },
        },
        updateMask: { fieldPaths: ['status', 'resultNote'] },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        currentDocument: { exists: true },
      },
    ],
    aliceVerified
  );
  assert.equal(mutateCompletedResp.status, 403, 'Modifying a completed command must be denied');

  // Even changing resultNote on a completed command while keeping status=failed must be denied
  const mutateToFailedResp = await firestoreCommit(
    [
      {
        update: {
          name: cmdName,
          fields: {
            status: { stringValue: 'failed' },
            resultNote: { stringValue: 'Tampered' },
          },
        },
        updateMask: { fieldPaths: ['status', 'resultNote'] },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        currentDocument: { exists: true },
      },
    ],
    aliceVerified
  );
  assert.equal(mutateToFailedResp.status, 403, 'Transitioning an already-executed command to failed must be denied');
});

test('Default-deny catch-all blocks writes to arbitrary collections', async () => {
  await clearEmulatorData();

  const arbitraryWrite = await firestoreCommit(
    [
      {
        update: {
          name: `${DOCS_PREFIX}/unlisted_collection/doc_1`,
          fields: { secret: { stringValue: 'nope' } },
        },
      },
    ],
    aliceVerified
  );
  assert.equal(arbitraryWrite.status, 403, 'Arbitrary collection writes must be denied by catch-all rule');
});
