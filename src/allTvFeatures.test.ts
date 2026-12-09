import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AndroidTvRemoteV2Manager,
  buildAndroidV2KeyFrame,
  computeAndroidV2PairingSecret,
  isPrivateLanIpv4,
} from './androidTvRemoteV2.ts';
import {
  buildDidlLiteMetadata,
  buildDlnaSetUriEnvelope,
  buildDlnaTransportActionEnvelope,
} from './dlnaMediaCast.ts';
import { parseVoiceCommand } from './voiceCommandParser.ts';
import {
  BrandProStudioController,
  getDynamicAppsForBrand,
  getLiveChannelsForBrand,
  renderTvSnapshotSvg,
} from './brandProStudio.ts';
import { getTvFeatureCapabilities } from './tvFeatureCapabilities.ts';

test('Android TV Remote Protocol v2 blocks non-LAN IPs, validates 6-char hex PIN, and builds Protobuf key frames', async () => {
  assert.equal(isPrivateLanIpv4('192.168.1.68'), true);
  assert.equal(isPrivateLanIpv4('10.0.0.15'), true);
  assert.equal(isPrivateLanIpv4('169.254.169.254'), false);
  assert.equal(isPrivateLanIpv4('8.8.8.8'), false);

  const mgr = new AndroidTvRemoteV2Manager();
  const blocked = await mgr.beginPairing('169.254.169.254', 'Evil Host');
  assert.equal(blocked.ok, false);

  const started = await mgr.beginPairing('192.168.1.68', 'Living Room Google TV');
  assert.equal(started.ok, true);
  if (started.ok) {
    assert.equal(started.session.status, 'awaiting_pin');
    assert.equal(started.session.pairingPort, 6467);
    assert.equal(started.session.remotePort, 6466);
    assert.equal(started.session.requiresAdb, false);
  }

  const badPin = mgr.verifyPin('192.168.1.68', 'ZZZZ');
  assert.equal(badPin.ok, false);

  const okPin = mgr.verifyPin('192.168.1.68', 'A1B2C3');
  assert.equal(okPin.ok, true);
  if (okPin.ok) {
    assert.equal(okPin.session.status, 'paired');
    assert.ok(okPin.session.lastChallengeHash);
  }

  const secret = computeAndroidV2PairingSecret('clientfp', 'serverfp', 'A1B2C3');
  assert.ok(secret && secret.length === 32);

  const keyFrame = buildAndroidV2KeyFrame('HOME');
  assert.ok(keyFrame && keyFrame.length > 4);
  assert.equal(buildAndroidV2KeyFrame('INVALID_KEY'), null);
});

test('DLNA AVTransport SOAP builder enforces private-LAN IPv4 and escapes XML injection payloads', () => {
  const blocked = buildDlnaSetUriEnvelope({
    tvIp: '169.254.169.254',
    mediaUrl: 'http://192.168.1.5:3000/media_raw/movie.mp4',
    title: 'Movie',
    mimeType: 'video/mp4',
    kind: 'video',
  });
  assert.equal(blocked, null);

  const badProto = buildDlnaSetUriEnvelope({
    tvIp: '192.168.1.52',
    mediaUrl: 'file:///etc/passwd',
    title: 'Bad',
    mimeType: 'video/mp4',
    kind: 'video',
  });
  assert.equal(badProto, null);

  const env = buildDlnaSetUriEnvelope({
    tvIp: '192.168.1.52',
    mediaUrl: 'http://192.168.1.5:3000/media_raw/video.mp4',
    title: 'Tom & Jerry <HD>',
    mimeType: 'video/mp4',
    kind: 'video',
  });
  assert.ok(env);
  assert.equal(env.action, 'SetAVTransportURI');
  assert.ok(env.xml.includes('Tom &amp;amp; Jerry &amp;lt;HD&amp;gt;'));

  const didl = buildDidlLiteMetadata({
    title: 'Track <1>',
    mediaUrl: 'http://192.168.1.5:3000/media_raw/song.mp3',
    mimeType: 'audio/mpeg',
    kind: 'audio',
  });
  assert.ok(didl.includes('object.item.audioItem.musicTrack'));
  assert.ok(!didl.includes('<1>'));

  const playEnv = buildDlnaTransportActionEnvelope('192.168.1.52', 'Play');
  assert.ok(playEnv && playEnv.xml.includes('<Speed>1</Speed>'));
});

test('parseVoiceCommand maps natural phrases to apps, YouTube search, volume, inputs, brand pro & multi-room', () => {
  const yt = parseVoiceCommand('Search YouTube for relaxing piano');
  assert.equal(yt.type, 'action');
  if (yt.type === 'action') {
    assert.equal(yt.action.action, 'youtube_launch');
    assert.equal(yt.action.query, 'relaxing piano');
  }

  const vol = parseVoiceCommand('Set volume to 35');
  assert.equal(vol.type, 'action');
  if (vol.type === 'action') {
    assert.equal(vol.action.action, 'vol_set');
    assert.equal(vol.action.value, 35);
  }

  const hdmi = parseVoiceCommand('Switch to HDMI 2');
  assert.equal(hdmi.type, 'action');
  if (hdmi.type === 'action') {
    assert.equal(hdmi.action.id, 'HDMI_2');
  }

  const art = parseVoiceCommand('Turn on Art Mode');
  assert.equal(art.type, 'brand_pro');
  if (art.type === 'brand_pro') {
    assert.equal(art.feature, 'art_mode');
  }

  const allOff = parseVoiceCommand('Power off all TVs');
  assert.equal(allOff.type, 'multi_room');
  if (allOff.type === 'multi_room') {
    assert.equal(allOff.groupAction, 'power_off_all');
  }
});

test('BrandProStudioController strictly enforces per-brand capability gates and escapes SVG snapshot text', () => {
  const ctrl = new BrandProStudioController();

  // Philips Ambilight allowed on Philips, rejected on LG
  const badAmbi = ctrl.updateFeature('lg', 'ambilight', { style: 'lounge_static', colorHex: '#FF00AA' });
  assert.equal(badAmbi.ok, false);
  const okAmbi = ctrl.updateFeature('philips', 'ambilight', { style: 'lounge_static', colorHex: '#FF00AA', brightness: 90 });
  assert.equal(okAmbi.ok, true);

  // Samsung Art Mode allowed on Samsung, rejected on Sony
  assert.equal(ctrl.updateFeature('sony', 'art_mode', { mode: 'art_mode' }).ok, false);
  assert.equal(ctrl.updateFeature('samsung', 'art_mode', { mode: 'art_mode', brightness: 75 }).ok, true);

  // Sony dual audio allowed on Sony
  assert.equal(ctrl.updateFeature('sony', 'sony_audio', { speakerVolume: 30, headphoneVolume: 55, pictureMute: true }).ok, true);

  // Roku Find Remote allowed on Roku/TCL
  assert.equal(ctrl.updateFeature('roku', 'find_remote', {}).ok, true);

  // Vizio 4-digit PIN validation
  assert.equal(ctrl.updateFeature('vizio', 'vizio_pair', { pin: '12' }).ok, false);
  assert.equal(ctrl.updateFeature('vizio', 'vizio_pair', { pin: '4829', picturePreset: 'Vivid' }).ok, true);

  // Capability matrix sanity checks
  assert.equal(getTvFeatureCapabilities('samsung').samsungArtMode, true);
  assert.equal(getTvFeatureCapabilities('lg').samsungArtMode, false);
  assert.equal(getTvFeatureCapabilities('philips').philipsAmbilight, true);
  assert.equal(getTvFeatureCapabilities('androidtv').androidRemoteV2, true);
  assert.equal(getTvFeatureCapabilities('sony').sonyDualAudio, true);
  assert.equal(getTvFeatureCapabilities('roku').rokuFindRemote, true);
  assert.equal(getTvFeatureCapabilities('vizio').vizioPinPair, true);

  // Dynamic apps & channels
  assert.ok(getDynamicAppsForBrand('roku').some((a) => a.iconHint === '/query/icon/12'));
  assert.ok(getLiveChannelsForBrand('lg').length >= 5);

  // XSS-safe TV Snapshot SVG
  const svg = renderTvSnapshotSvg({
    brandLabel: 'LG <script>',
    model: 'OLED55',
    host: '192.168.1.2',
    activeApp: '<img src=x>',
    channel: 'CH 101',
    volume: 25,
    muted: false,
    pictureMode: 'Cinema',
  });
  assert.ok(!svg.includes('<script>'));
  assert.ok(!svg.includes('<img src=x>'));
  assert.ok(svg.includes('&lt;script&gt;'));
});
