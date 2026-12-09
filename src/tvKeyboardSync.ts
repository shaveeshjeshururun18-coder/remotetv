export type ImeContentType = 'text' | 'search' | 'url' | 'password' | 'number';

export interface ParsedWebOsImeEvent {
  focused: boolean;
  contentType: ImeContentType;
  predictionEnabled?: boolean;
  source: 'currentWidget' | 'focusChanged' | 'samsung_tizen' | 'android_tv_v2' | 'generic';
}

export interface ImeTextDiff {
  op: 'noop' | 'insert' | 'delete' | 'replace';
  text?: string;
  deleteCount?: number;
}

export interface KeyboardFieldHints {
  inputType: 'text' | 'search' | 'url' | 'password';
  inputMode: 'text' | 'search' | 'url' | 'numeric';
  enterKeyHint: 'search' | 'go' | 'done' | 'send';
  badgeLabel: string;
  placeholder: string;
  submitLabel: string;
  quickTokens: string[];
}

export interface AutoKeyboardUiState {
  isOpen: boolean;
  openedByTv: boolean;
  autoOpenEnabled: boolean;
  dismissedSessionId: number | null;
  chipDismissedSessionId: number | null;
  lastSeenSessionId: number;
}

export interface IncomingTvImeState {
  imeActive: boolean;
  sessionId: number;
  brandSupportsTextInput: boolean;
}

export interface AutoKeyboardTransitionResult {
  shouldOpen: boolean;
  shouldClose: boolean;
  showMinimizedChip: boolean;
  nextState: AutoKeyboardUiState;
}

export function normalizeImeContentType(raw: unknown, appId = ''): ImeContentType {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'password' || s === 'pass' || s === 'pin_password') return 'password';
  if (s === 'url' || s === 'uri' || s === 'web') return 'url';
  if (s === 'number' || s === 'numeric' || s === 'tel' || s === 'digits' || s === 'pin') return 'number';
  if (s === 'search' || s === 'query') return 'search';

  const appLower = String(appId || '').toLowerCase();
  if (appLower.includes('browser')) return 'url';
  if (
    appLower.includes('youtube') ||
    appLower.includes('netflix') ||
    appLower.includes('amazon') ||
    appLower.includes('hotstar') ||
    appLower.includes('jio') ||
    appLower.includes('sony') ||
    appLower.includes('discovery')
  ) {
    return 'search';
  }
  return 'text';
}

/**
 * Parses LG webOS `ssap://com.webos.service.ime/registerRemoteKeyboard` payloads.
 * Handles both `currentWidget: { focus, contentType }` (webOS 3.x–24) and
 * `focusChanged: { value }` formats reliably.
 */
export function parseWebOsImePayload(
  payload: unknown,
  activeAppId = ''
): ParsedWebOsImeEvent | null {
  if (!payload || typeof payload !== 'object') return null;
  const p = payload as Record<string, unknown>;

  if (p.currentWidget && typeof p.currentWidget === 'object') {
    const widget = p.currentWidget as Record<string, unknown>;
    if (typeof widget.focus === 'boolean') {
      return {
        focused: widget.focus,
        contentType: normalizeImeContentType(widget.contentType, activeAppId),
        predictionEnabled:
          typeof widget.predictionEnabled === 'boolean' ? widget.predictionEnabled : undefined,
        source: 'currentWidget',
      };
    }
  }

  if (p.focusChanged && typeof p.focusChanged === 'object') {
    const fc = p.focusChanged as Record<string, unknown>;
    if (typeof fc.value === 'boolean') {
      return {
        focused: fc.value,
        contentType: normalizeImeContentType(fc.contentType ?? p.contentType, activeAppId),
        source: 'focusChanged',
      };
    }
  }

  if (typeof p.focused === 'boolean') {
    return {
      focused: p.focused,
      contentType: normalizeImeContentType(p.contentType, activeAppId),
      source: 'generic',
    };
  }

  return null;
}

/**
 * Parses IME text-field focus notifications across LG webOS, Samsung Tizen
 * (`ms.remote.imeStart` / `ms.remote.imeEnd`), and Android TV Remote v2
 * (`remote_ime_show_request` / `ime_visible`).
 */
export function parseUniversalTvImeEvent(
  payload: unknown,
  activeAppId = ''
): ParsedWebOsImeEvent | null {
  if (!payload || typeof payload !== 'object') return null;
  const p = payload as Record<string, unknown>;

  // 1. Samsung Tizen SmartView WebSocket IME events
  const evtName = String(p.event || '').trim();
  if (evtName === 'ms.remote.imeStart' || evtName === 'ms.remote.imeUpdate') {
    const data = (p.data && typeof p.data === 'object' ? p.data : {}) as Record<string, unknown>;
    return {
      focused: true,
      contentType: normalizeImeContentType(data.inputType ?? data.contentType ?? p.contentType, activeAppId),
      source: 'samsung_tizen',
    };
  }
  if (evtName === 'ms.remote.imeEnd') {
    return {
      focused: false,
      contentType: normalizeImeContentType(p.contentType, activeAppId),
      source: 'samsung_tizen',
    };
  }

  // 2. Android TV / Google TV Remote Protocol v2 IME show/hide notifications
  if (p.remote_ime_show_request && typeof p.remote_ime_show_request === 'object') {
    const req = p.remote_ime_show_request as Record<string, unknown>;
    const fieldInfo = (req.remote_text_field_status && typeof req.remote_text_field_status === 'object'
      ? req.remote_text_field_status
      : req) as Record<string, unknown>;
    const focused = typeof req.show === 'boolean' ? req.show : true;
    return {
      focused,
      contentType: normalizeImeContentType(fieldInfo.input_type ?? fieldInfo.contentType ?? p.contentType, activeAppId),
      source: 'android_tv_v2',
    };
  }
  if (typeof p.ime_visible === 'boolean') {
    return {
      focused: p.ime_visible,
      contentType: normalizeImeContentType(p.contentType, activeAppId),
      source: 'android_tv_v2',
    };
  }

  // 3. LG webOS & generic fallback
  return parseWebOsImePayload(payload, activeAppId);
}

const SEARCHABLE_APP_PATTERNS = [
  'youtube',
  'netflix',
  'amazon',
  'prime',
  'hotstar',
  'disney',
  'jio',
  'sony',
  'browser',
  'web browser',
  'discovery',
  'store',
  'plex',
  'spotify',
  'hulu',
  'appletv',
];

/**
 * Returns true when the active TV application commonly accepts search or URL keyboard typing.
 */
export function isSearchableTvApp(appId: string, appTitle = ''): boolean {
  const combined = `${String(appId || '')} ${String(appTitle || '')}`.toLowerCase();
  return SEARCHABLE_APP_PATTERNS.some((kw) => combined.includes(kw));
}

/**
 * Computes the minimal live TV IME text diff between previous and current input values.
 * Handles typing, pasting, backspace, clearing, and mid-string edits accurately.
 */
export function computeImeTextDiff(previous: string, current: string): ImeTextDiff {
  const prev = String(previous ?? '');
  const cur = String(current ?? '');
  if (prev === cur) return { op: 'noop' };

  if (cur.length > prev.length && cur.startsWith(prev)) {
    return { op: 'insert', text: cur.slice(prev.length) };
  }

  if (cur.length < prev.length && prev.startsWith(cur)) {
    return { op: 'delete', deleteCount: prev.length - cur.length };
  }

  // Find longest common prefix so we only delete/re-insert the changed suffix
  let prefix = 0;
  const maxPrefix = Math.min(prev.length, cur.length);
  while (prefix < maxPrefix && prev.charCodeAt(prefix) === cur.charCodeAt(prefix)) {
    prefix += 1;
  }

  const deleteCount = prev.length - prefix;
  const insertText = cur.slice(prefix);

  if (deleteCount === 0 && insertText.length > 0) {
    return { op: 'insert', text: insertText };
  }
  if (insertText.length === 0 && deleteCount > 0) {
    return { op: 'delete', deleteCount };
  }
  return {
    op: 'replace',
    deleteCount,
    text: insertText,
  };
}

/**
 * Returns tailored input attributes and contextual quick-typing chips for the active TV app and field type.
 */
export function inferKeyboardFieldHints(
  appId: string,
  appTitle: string,
  contentType: ImeContentType
): KeyboardFieldHints {
  const title = String(appTitle || '').trim() || 'Smart TV';
  const appLower = String(appId || '').toLowerCase();

  if (contentType === 'password') {
    return {
      inputType: 'password',
      inputMode: 'text',
      enterKeyHint: 'done',
      badgeLabel: `${title} · Password`,
      placeholder: `Enter password for ${title}...`,
      submitLabel: 'Done ↵',
      quickTokens: ['@gmail.com', '.com'],
    };
  }

  if (contentType === 'number') {
    return {
      inputType: 'text',
      inputMode: 'numeric',
      enterKeyHint: 'done',
      badgeLabel: `${title} · Numbers`,
      placeholder: `Enter numbers or PIN for ${title}...`,
      submitLabel: 'Send ↵',
      quickTokens: ['0000', '1234'],
    };
  }

  if (contentType === 'url' || appLower.includes('browser')) {
    return {
      inputType: 'url',
      inputMode: 'url',
      enterKeyHint: 'go',
      badgeLabel: `${title} · Web URL`,
      placeholder: 'Type website address or search...',
      submitLabel: 'Go ↵',
      quickTokens: ['https://', '.com', '.org', '/'],
    };
  }

  if (contentType === 'search' || appLower.includes('youtube')) {
    const isYt = appLower.includes('youtube') || title.toLowerCase().includes('youtube');
    return {
      inputType: 'search',
      inputMode: 'search',
      enterKeyHint: 'search',
      badgeLabel: isYt ? 'YouTube · Search' : `${title} · Search`,
      placeholder: isYt
        ? 'Type to search YouTube directly on TV...'
        : `Search inside ${title} on TV...`,
      submitLabel: 'Search ↵',
      quickTokens: isYt ? ['4K', 'Live', 'Trailer', 'Music'] : ['HD', '2026', 'Trailer'],
    };
  }

  return {
    inputType: 'text',
    inputMode: 'text',
    enterKeyHint: 'send',
    badgeLabel: `${title} · Text Input`,
    placeholder: `Type here to stream live to ${title}...`,
    submitLabel: 'Send ↵',
    quickTokens: ['@gmail.com', '.com'],
  };
}

/**
 * Pure state machine deciding whether the floating TV Keyboard dock should auto-open,
 * auto-close, or show the unobtrusive minimized re-open chip when a TV app requests text input.
 */
export function evaluateAutoKeyboardTransition(
  uiState: AutoKeyboardUiState,
  incoming: IncomingTvImeState
): AutoKeyboardTransitionResult {
  const nextState: AutoKeyboardUiState = { ...uiState };

  if (!incoming.brandSupportsTextInput) {
    const wasOpen = nextState.isOpen;
    nextState.isOpen = false;
    nextState.openedByTv = false;
    return {
      shouldOpen: false,
      shouldClose: wasOpen,
      showMinimizedChip: false,
      nextState,
    };
  }

  if (incoming.imeActive) {
    const sessionId = Number.isFinite(incoming.sessionId) && incoming.sessionId > 0
      ? incoming.sessionId
      : Math.max(1, nextState.lastSeenSessionId);
    const isNewSession = sessionId !== nextState.lastSeenSessionId;
    nextState.lastSeenSessionId = sessionId;

    // A brand-new TV text-input focus clears any previous dismissal
    if (isNewSession && nextState.dismissedSessionId !== sessionId) {
      nextState.chipDismissedSessionId = null;
    }

    const wasDismissed = nextState.dismissedSessionId === sessionId;

    if (!nextState.isOpen && nextState.autoOpenEnabled && !wasDismissed) {
      nextState.isOpen = true;
      nextState.openedByTv = true;
      return {
        shouldOpen: true,
        shouldClose: false,
        showMinimizedChip: false,
        nextState,
      };
    }

    // If user closed this session or has auto-open disabled, stay closed and offer minimized chip
    const showMinimizedChip = !nextState.isOpen && nextState.chipDismissedSessionId !== sessionId;
    return {
      shouldOpen: false,
      shouldClose: false,
      showMinimizedChip,
      nextState,
    };
  }

  // TV is no longer in a text input field (imeActive === false)
  nextState.dismissedSessionId = null;
  nextState.chipDismissedSessionId = null;

  if (nextState.isOpen && nextState.openedByTv) {
    nextState.isOpen = false;
    nextState.openedByTv = false;
    return {
      shouldOpen: false,
      shouldClose: true,
      showMinimizedChip: false,
      nextState,
    };
  }

  return {
    shouldOpen: false,
    shouldClose: false,
    showMinimizedChip: false,
    nextState,
  };
}
