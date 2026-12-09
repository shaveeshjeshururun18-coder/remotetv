import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ANDROID_WIDGET_INTENT_ACTIONS,
  applyWidgetAction,
  clampWidgetVolume,
  createDefaultWidgetState,
  formatWidgetVolumeLabel,
  intentActionToWidgetAction,
  isAllowedWidgetIntentAction,
  mapWidgetActionToTvCommand,
  validateWidgetTargetHost,
} from './androidWidget.ts';
import { createDefaultProtocolRegistry } from './protocols/index.ts';

test('widget intent action allowlist accepts only the 4 explicit widget actions', () => {
  assert.equal(isAllowedWidgetIntentAction(ANDROID_WIDGET_INTENT_ACTIONS.power), true);
  assert.equal(isAllowedWidgetIntentAction(ANDROID_WIDGET_INTENT_ACTIONS.mute), true);
  assert.equal(isAllowedWidgetIntentAction(ANDROID_WIDGET_INTENT_ACTIONS.vol_down), true);
  assert.equal(isAllowedWidgetIntentAction(ANDROID_WIDGET_INTENT_ACTIONS.vol_up), true);

  assert.equal(intentActionToWidgetAction(ANDROID_WIDGET_INTENT_ACTIONS.power), 'power');
  assert.equal(intentActionToWidgetAction(ANDROID_WIDGET_INTENT_ACTIONS.mute), 'mute');
  assert.equal(intentActionToWidgetAction(ANDROID_WIDGET_INTENT_ACTIONS.vol_down), 'vol_down');
  assert.equal(intentActionToWidgetAction(ANDROID_WIDGET_INTENT_ACTIONS.vol_up), 'vol_up');

  assert.equal(isAllowedWidgetIntentAction('android.intent.action.BOOT_COMPLETED'), false);
  assert.equal(isAllowedWidgetIntentAction('com.example.lgtvremote.widget.ACTION_EXEC'), false);
  assert.equal(intentActionToWidgetAction(''), null);
});

test('applyWidgetAction handles volume up/down clamping and automatic unmute on vol_up', () => {
  const mutedState = createDefaultWidgetState({ volume: 20, muted: true });
  const upRes = applyWidgetAction(mutedState, 'vol_up', 1000);
  assert.equal(upRes.nextState.volume, 21);
  assert.equal(upRes.nextState.muted, false);
  assert.equal(upRes.label, 'Vol 21%');
  assert.deepEqual(upRes.command, { type: 'volume', op: 'up' });

  const maxState = createDefaultWidgetState({ volume: 100, muted: false });
  assert.equal(applyWidgetAction(maxState, 'vol_up', 1001).nextState.volume, 100);

  const minState = createDefaultWidgetState({ volume: 0, muted: false });
  assert.equal(applyWidgetAction(minState, 'vol_down', 1002).nextState.volume, 0);
  assert.equal(clampWidgetVolume(Number.NaN), 20);
});

test('applyWidgetAction toggles mute and power states cleanly', () => {
  const initial = createDefaultWidgetState({ volume: 35, muted: false, powerOn: true });

  const muted = applyWidgetAction(initial, 'mute', 2000);
  assert.equal(muted.nextState.muted, true);
  assert.equal(muted.label, 'Muted');
  assert.equal(formatWidgetVolumeLabel(muted.nextState), 'MUTE');
  assert.deepEqual(muted.command, { type: 'mute', state: true });

  const unmuted = applyWidgetAction(muted.nextState, 'mute', 2001);
  assert.equal(unmuted.nextState.muted, false);
  assert.equal(unmuted.label, 'Unmuted');
  assert.equal(formatWidgetVolumeLabel(unmuted.nextState), '35%');
  assert.deepEqual(unmuted.command, { type: 'mute', state: false });

  const poweredOff = applyWidgetAction(unmuted.nextState, 'power', 2002);
  assert.equal(poweredOff.nextState.powerOn, false);
  assert.equal(poweredOff.label, 'Power Off');
  assert.deepEqual(poweredOff.command, { type: 'power', state: 'off' });

  const poweredOn = applyWidgetAction(poweredOff.nextState, 'power', 2003);
  assert.equal(poweredOn.nextState.powerOn, true);
  assert.equal(poweredOn.label, 'Power On');
  assert.deepEqual(poweredOn.command, { type: 'power', state: 'on' });
});

test('validateWidgetTargetHost restricts live widget network commands to RFC1918 LAN IPs', () => {
  assert.equal(validateWidgetTargetHost('192.168.1.50').ok, true);
  assert.equal(validateWidgetTargetHost('10.0.0.25').ok, true);
  assert.equal(validateWidgetTargetHost('172.20.10.4').ok, true);

  assert.equal(validateWidgetTargetHost('127.0.0.1').ok, false);
  assert.equal(validateWidgetTargetHost('169.254.169.254').ok, false);
  assert.equal(validateWidgetTargetHost('8.8.8.8').ok, false);
  assert.equal(validateWidgetTargetHost('not-an-ip').ok, false);
});

test('every widget action encodes cleanly across all supported TV protocol adapters', () => {
  const brands = ['LG webOS', 'Samsung Tizen', 'Sony Bravia', 'Roku / TCL', 'Android TV'];
  const actions = ['power', 'mute', 'vol_down', 'vol_up'] as const;
  const state = createDefaultWidgetState({ volume: 25, muted: false, powerOn: true });

  const protocolRegistry = createDefaultProtocolRegistry();
  for (const brand of brands) {
    for (const action of actions) {
      const command = mapWidgetActionToTvCommand(action, state);
      const frame = protocolRegistry.encodeCommand(brand, command, { ip: '192.168.1.50' });
      assert.equal(frame.supported, true, `${brand} should support widget action ${action}`);
      assert.ok(frame.endpoint.length > 0, `${brand} should produce a non-empty endpoint`);
      assert.ok(frame.port > 0, `${brand} should target a valid TV port`);
    }
  }
});
