import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AutoKeyboardUiState,
  computeImeTextDiff,
  evaluateAutoKeyboardTransition,
  inferKeyboardFieldHints,
  isSearchableTvApp,
  parseUniversalTvImeEvent,
  parseWebOsImePayload,
} from './tvKeyboardSync';
import { buildAndroidV2ImeTextFrame } from './androidTvRemoteV2';

test('parseWebOsImePayload handles LG webOS currentWidget format (YouTube/Browser/Password)', () => {
  const yt = parseWebOsImePayload(
    { currentWidget: { focus: true, contentType: 'text', predictionEnabled: true } },
    'youtube.leanback.v4'
  );
  assert.deepEqual(yt, {
    focused: true,
    contentType: 'search',
    predictionEnabled: true,
    source: 'currentWidget',
  });

  const pwd = parseWebOsImePayload(
    { currentWidget: { focus: true, contentType: 'password' } },
    'netflix'
  );
  assert.equal(pwd?.focused, true);
  assert.equal(pwd?.contentType, 'password');

  const blur = parseWebOsImePayload({ currentWidget: { focus: false } }, 'youtube.leanback.v4');
  assert.equal(blur?.focused, false);
});

test('parseWebOsImePayload handles legacy focusChanged format and ignores non-IME messages', () => {
  const fc = parseWebOsImePayload({ focusChanged: { value: true } }, 'com.webos.app.browser');
  assert.equal(fc?.focused, true);
  assert.equal(fc?.contentType, 'url');
  assert.equal(fc?.source, 'focusChanged');

  assert.equal(parseWebOsImePayload({ returnValue: true }), null);
  assert.equal(parseWebOsImePayload(null), null);
});

test('computeImeTextDiff computes append, backspace, clear, and mid-string replace accurately', () => {
  assert.deepEqual(computeImeTextDiff('lo', 'lofi'), { op: 'insert', text: 'fi' });
  assert.deepEqual(computeImeTextDiff('lofi', 'lo'), { op: 'delete', deleteCount: 2 });
  assert.deepEqual(computeImeTextDiff('lofi', ''), { op: 'delete', deleteCount: 4 });
  assert.deepEqual(computeImeTextDiff('lofi', 'lofi'), { op: 'noop' });
  assert.deepEqual(computeImeTextDiff('hello world', 'hello tv'), {
    op: 'replace',
    deleteCount: 5,
    text: 'tv',
  });
});

test('inferKeyboardFieldHints tailors YouTube, Browser URL, and Password fields', () => {
  const yt = inferKeyboardFieldHints('youtube.leanback.v4', 'YouTube', 'search');
  assert.equal(yt.inputType, 'search');
  assert.equal(yt.enterKeyHint, 'search');
  assert.equal(yt.badgeLabel, 'YouTube · Search');

  const url = inferKeyboardFieldHints('com.webos.app.browser', 'Web Browser', 'url');
  assert.equal(url.inputType, 'url');
  assert.equal(url.enterKeyHint, 'go');
  assert.ok(url.quickTokens.includes('.com'));

  const pwd = inferKeyboardFieldHints('netflix', 'Netflix', 'password');
  assert.equal(pwd.inputType, 'password');
  assert.equal(pwd.badgeLabel, 'Netflix · Password');
});

test('evaluateAutoKeyboardTransition auto-opens on new TV input, stays closed when user dismisses, and auto-closes on TV blur', () => {
  let state: AutoKeyboardUiState = {
    isOpen: false,
    openedByTv: false,
    autoOpenEnabled: true,
    dismissedSessionId: null,
    chipDismissedSessionId: null,
    lastSeenSessionId: 0,
  };

  // 1. TV enters YouTube search box (session 1) -> auto-opens
  const t1 = evaluateAutoKeyboardTransition(state, {
    imeActive: true,
    sessionId: 1,
    brandSupportsTextInput: true,
  });
  assert.equal(t1.shouldOpen, true);
  assert.equal(t1.shouldClose, false);
  assert.equal(t1.showMinimizedChip, false);
  assert.equal(t1.nextState.isOpen, true);
  assert.equal(t1.nextState.openedByTv, true);

  // 2. User manually closes the keyboard during session 1 -> must NOT re-open on next poll, shows minimized chip
  state = {
    ...t1.nextState,
    isOpen: false,
    openedByTv: false,
    dismissedSessionId: 1,
  };
  const t2 = evaluateAutoKeyboardTransition(state, {
    imeActive: true,
    sessionId: 1,
    brandSupportsTextInput: true,
  });
  assert.equal(t2.shouldOpen, false);
  assert.equal(t2.showMinimizedChip, true);
  assert.equal(t2.nextState.isOpen, false);

  // 3. TV leaves the text field -> minimized chip disappears, dismissal resets
  const t3 = evaluateAutoKeyboardTransition(t2.nextState, {
    imeActive: false,
    sessionId: 1,
    brandSupportsTextInput: true,
  });
  assert.equal(t3.showMinimizedChip, false);
  assert.equal(t3.nextState.dismissedSessionId, null);

  // 4. TV enters a NEW text field (session 2) -> auto-opens again!
  const t4 = evaluateAutoKeyboardTransition(t3.nextState, {
    imeActive: true,
    sessionId: 2,
    brandSupportsTextInput: true,
  });
  assert.equal(t4.shouldOpen, true);
  assert.equal(t4.nextState.isOpen, true);

  // 5. TV exits session 2 while auto-opened -> auto-closes cleanly
  const t5 = evaluateAutoKeyboardTransition(t4.nextState, {
    imeActive: false,
    sessionId: 2,
    brandSupportsTextInput: true,
  });
  assert.equal(t5.shouldClose, true);
  assert.equal(t5.nextState.isOpen, false);
});

test('evaluateAutoKeyboardTransition respects autoOpenEnabled=false, manual opens, and unsupported TV brands', () => {
  // Auto-open disabled -> shows minimized chip without forcing popup
  const disabledState: AutoKeyboardUiState = {
    isOpen: false,
    openedByTv: false,
    autoOpenEnabled: false,
    dismissedSessionId: null,
    chipDismissedSessionId: null,
    lastSeenSessionId: 0,
  };
  const resDisabled = evaluateAutoKeyboardTransition(disabledState, {
    imeActive: true,
    sessionId: 3,
    brandSupportsTextInput: true,
  });
  assert.equal(resDisabled.shouldOpen, false);
  assert.equal(resDisabled.showMinimizedChip, true);

  // Manual open stays open even if TV reports imeActive=false
  const manualState: AutoKeyboardUiState = {
    isOpen: true,
    openedByTv: false,
    autoOpenEnabled: true,
    dismissedSessionId: null,
    chipDismissedSessionId: null,
    lastSeenSessionId: 0,
  };
  const resManual = evaluateAutoKeyboardTransition(manualState, {
    imeActive: false,
    sessionId: 0,
    brandSupportsTextInput: true,
  });
  assert.equal(resManual.shouldClose, false);
  assert.equal(resManual.nextState.isOpen, true);

  // Switching to brand without textInput force-closes keyboard
  const resUnsupported = evaluateAutoKeyboardTransition(manualState, {
    imeActive: true,
    sessionId: 4,
    brandSupportsTextInput: false,
  });
  assert.equal(resUnsupported.shouldClose, true);
  assert.equal(resUnsupported.nextState.isOpen, false);
});

test('parseUniversalTvImeEvent handles Samsung Tizen ms.remote.imeStart/imeEnd and Android TV v2 IME', () => {
  const samStart = parseUniversalTvImeEvent(
    { event: 'ms.remote.imeStart', data: { inputType: 'search' } },
    'youtube.leanback.v4'
  );
  assert.equal(samStart?.focused, true);
  assert.equal(samStart?.contentType, 'search');
  assert.equal(samStart?.source, 'samsung_tizen');

  const samEnd = parseUniversalTvImeEvent({ event: 'ms.remote.imeEnd' }, 'youtube.leanback.v4');
  assert.equal(samEnd?.focused, false);
  assert.equal(samEnd?.source, 'samsung_tizen');

  const atvShow = parseUniversalTvImeEvent(
    { remote_ime_show_request: { show: true, remote_text_field_status: { input_type: 'url' } } },
    'com.webos.app.browser'
  );
  assert.equal(atvShow?.focused, true);
  assert.equal(atvShow?.contentType, 'url');
  assert.equal(atvShow?.source, 'android_tv_v2');

  const atvHide = parseUniversalTvImeEvent({ ime_visible: false });
  assert.equal(atvHide?.focused, false);
  assert.equal(atvHide?.source, 'android_tv_v2');
});

test('isSearchableTvApp and buildAndroidV2ImeTextFrame behave deterministically', () => {
  assert.equal(isSearchableTvApp('youtube.leanback.v4', 'YouTube'), true);
  assert.equal(isSearchableTvApp('com.webos.app.browser', 'Web Browser'), true);
  assert.equal(isSearchableTvApp('com.webos.app.livetv', 'Live TV'), false);
  assert.equal(isSearchableTvApp('com.webos.app.hdmi1', 'HDMI 1'), false);

  const frame = buildAndroidV2ImeTextFrame('lofi beats');
  assert.ok(frame && frame.length > 10);
  assert.ok(frame.toString('utf8').includes('lofi beats'));
  assert.equal(buildAndroidV2ImeTextFrame(''), null);
});
