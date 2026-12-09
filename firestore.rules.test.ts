import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const rulesText = fs.readFileSync(new URL('./firestore.rules', import.meta.url), 'utf8');
const blueprint = JSON.parse(fs.readFileSync(new URL('./firebase-blueprint.json', import.meta.url), 'utf8'));

test('firestore.rules enforces default-deny catch-all and covers every blueprint collection', () => {
  assert.match(rulesText, /rules_version\s*=\s*'2';/);
  assert.match(rulesText, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
  assert.ok(blueprint.firestore['/bridges/{bridgeId}']);
  assert.ok(blueprint.firestore['/bridges/{bridgeId}/commands/{commandId}']);
  assert.match(rulesText, /match \/bridges\/\{bridgeId\}/);
  assert.match(rulesText, /match \/commands\/\{commandId\}/);
});

test('Dirty Dozen #1-#5: Auth verification, owner spoofing, ghost fields, and ID poisoning are blocked', () => {
  // #1 & #2: Verified user gate on all operations
  assert.match(rulesText, /function isVerifiedUser\(\)\s*\{\s*return isSignedIn\(\) && request\.auth\.token\.email_verified == true;/);
  // #3: Owner spoofing guard
  assert.match(rulesText, /data\.ownerId == request\.auth\.uid/);
  // #4: Strict hasAll + hasOnly preventing ghost fields
  assert.match(rulesText, /data\.keys\(\)\.hasAll\(/);
  assert.match(rulesText, /data\.keys\(\)\.hasOnly\(/);
  // #5: Path variable ID regex & length guard
  assert.match(rulesText, /function isValidId\(id\)\s*\{\s*return id is string && id\.size\(\) >= 1 && id\.size\(\) <= 128 && id\.matches\('\^\[a-zA-Z0-9_\\\\-\]\+\$'\);/);
});

test('Dirty Dozen #6-#12: Size bounds, temporal integrity, volume range, master gate, and terminal state locking', () => {
  // #6: Blueprint maxLength synchronicity
  assert.equal(blueprint.entities.CloudBridge.properties.name.maxLength, 60);
  assert.match(rulesText, /data\.name\.size\(\) <= 60/);
  assert.equal(blueprint.entities.CloudCommand.properties.targetValue.maxLength, 160);
  assert.match(rulesText, /data\.targetValue\.size\(\) <= 160/);
  // #7: Temporal integrity
  assert.match(rulesText, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rulesText, /incoming\(\)\.updatedAt == request\.time/);
  // #8: Volume numeric bounds
  assert.match(rulesText, /data\.volume is number && data\.volume >= 0 && data\.volume <= 100/);
  // #9: Immortal fields
  assert.match(rulesText, /incoming\(\)\.ownerId == existing\(\)\.ownerId/);
  assert.match(rulesText, /incoming\(\)\.createdAt == existing\(\)\.createdAt/);
  // #10: Master gate on subcollection
  assert.match(rulesText, /isBridgeOwner\(bridgeId\)/);
  assert.match(rulesText, /get\(\/databases\/\$\(database\)\/documents\/bridges\/\$\(bridgeId\)\)\.data\.ownerId == request\.auth\.uid/);
  // #11 & #12: Queued create & terminal state lock
  assert.match(rulesText, /incoming\(\)\.status == 'queued'/);
  assert.match(rulesText, /existing\(\)\.status == 'queued'/);
  assert.match(rulesText, /incoming\(\)\.status in \['executed', 'failed'\]/);
  // Secure list query check
  assert.match(rulesText, /allow list: if isVerifiedUser\(\) && resource\.data\.ownerId == request\.auth\.uid;/);
});
