import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LG_WEBOS_MDNS_SERVICES,
  MdnsAutoDiscoveryService,
  buildSsdpSearchPacket,
  classifyBrandFromDiscovery,
  parseSsdpResponse,
  encodeMdnsQuery,
  encodeMdnsResponse,
  parseMdnsResponse,
  readDnsName,
  scanLocalNetworkTvs,
} from './networkScanner.ts';

test('buildSsdpSearchPacket formats valid SSDP M-SEARCH multicast payload', () => {
  const pkt = buildSsdpSearchPacket('urn:lge-com:service:webos-second-screen:1', 2).toString('utf8');
  assert.ok(pkt.startsWith('M-SEARCH * HTTP/1.1\r\n'));
  assert.ok(pkt.includes('HOST: 239.255.255.250:1900\r\n'));
  assert.ok(pkt.includes('ST: urn:lge-com:service:webos-second-screen:1\r\n'));
  assert.ok(pkt.includes('MX: 2\r\n'));
});

test('parseSsdpResponse identifies LG, Sony Bravia, Roku, and Samsung TVs with handshake metadata', () => {
  const sonyRaw = [
    'HTTP/1.1 200 OK',
    'ST: urn:schemas-sony-com:service:IRCC:1',
    'SERVER: Linux UPnP/1.0 Sony Bravia/12',
    'LOCATION: http://192.168.1.52:80/sony/IRCC',
    'X-FRIENDLY-NAME: Sony Bravia XR-65A80L',
  ].join('\r\n');
  const sony = parseSsdpResponse(sonyRaw, '192.168.1.52', 18);
  assert.ok(sony);
  assert.equal(sony.brand, 'sony');
  assert.equal(sony.discovery_protocol, 'SSDP');
  assert.equal(sony.handshake.requiresEncryptedHandshake, true);
  assert.equal(sony.handshake.handshakeType, 'psk_http');

  const rokuRaw = [
    'HTTP/1.1 200 OK',
    'ST: roku:ecp',
    'SERVER: Roku/12.5 UPnP/1.0',
    'LOCATION: http://192.168.1.44:8060/',
  ].join('\r\n');
  const roku = parseSsdpResponse(rokuRaw, '192.168.1.44', 11);
  assert.ok(roku);
  assert.equal(roku.brand, 'roku');
  assert.equal(roku.port, 8060);
  assert.equal(roku.handshake.requiresEncryptedHandshake, false);

  const routerRaw = 'HTTP/1.1 200 OK\r\nST: urn:schemas-upnp-org:device:InternetGatewayDevice:1\r\nSERVER: OpenWRT\r\n';
  assert.equal(parseSsdpResponse(routerRaw, '192.168.1.1'), null);
});

test('encodeMdnsQuery and parseMdnsResponse round-trip LG webOS, Android TV, Fire TV, and Hisense services with SRV/A records', () => {
  const queryQu = encodeMdnsQuery(['_webos._tcp.local', '_airplay._tcp.local'], true);
  assert.equal(queryQu.readUInt16BE(4), 2); // QDCOUNT = 2
  assert.ok(queryQu.includes(Buffer.from('_webos', 'utf8')));
  assert.equal(queryQu.readUInt16BE(queryQu.length - 2), 0x8001); // QU bit set

  const queryQm = encodeMdnsQuery(['_webos._tcp.local'], false);
  assert.equal(queryQm.readUInt16BE(queryQm.length - 2), 0x0001); // QM bit clear

  // LG webOS direct _webos._tcp.local with SRV + A + TXT MAC/version
  const lgWebosPkt = encodeMdnsResponse(
    '_webos._tcp.local',
    'LG-OLED55C2',
    ['fn=LG OLED55C2 Living Room', 'model=OLED55C2PUA', 'webos=22', 'deviceid=a8:23:fe:91:4c:12'],
    { targetHost: 'LG-OLED55C2.local', port: 3001, ipv4: '192.168.1.14' }
  );
  const lgTv = parseMdnsResponse(lgWebosPkt, '192.168.1.99', 9);
  assert.ok(lgTv);
  assert.equal(lgTv.brand, 'lg');
  assert.equal(lgTv.ip, '192.168.1.14'); // Extracted directly from A record
  assert.equal(lgTv.hostname, 'LG-OLED55C2.local'); // Extracted from SRV record
  assert.equal(lgTv.port, 3001); // Extracted from SRV record
  assert.equal(lgTv.mac, 'A8:23:FE:91:4C:12');
  assert.equal(lgTv.webos, 'webOS 22');
  assert.equal(lgTv.discovery_protocol, 'mDNS');

  // LG webOS via _airplay._tcp.local (port 7000 in SRV -> normalized to SSAP 3000)
  const lgAirplayPkt = encodeMdnsResponse(
    '_airplay._tcp.local',
    'LG-32LM636BPTB',
    ['fn=LG 32LM636BPTB', 'manufacturer=LG Electronics'],
    { targetHost: 'LGwebOSTV.local', port: 7000, ipv4: '192.168.1.2' }
  );
  const lgAirplay = parseMdnsResponse(lgAirplayPkt, '192.168.1.2', 12);
  assert.ok(lgAirplay);
  assert.equal(lgAirplay.brand, 'lg');
  assert.equal(lgAirplay.port, 3000);
  assert.equal(lgAirplay.hostname, 'LGwebOSTV.local');

  const androidPkt = encodeMdnsResponse('_androidtvremote2._tcp.local', 'GoogleTV-LivingRoom', [
    'fn=Google TV Streamer',
    'md=Chromecast Google TV 4K',
  ]);
  const androidTv = parseMdnsResponse(androidPkt, '192.168.1.68', 22);
  assert.ok(androidTv);
  assert.equal(androidTv.brand, 'androidtv');
  assert.equal(androidTv.name, 'Google TV Streamer');
  assert.equal(androidTv.discovery_protocol, 'mDNS');
  assert.equal(androidTv.service_type, '_androidtvremote2._tcp.local');
  assert.equal(androidTv.handshake.requiresEncryptedHandshake, true);

  const firePkt = encodeMdnsResponse('_amzn-wplay._tcp.local', 'FireTV-Stick', [
    'fn=Amazon Fire TV Stick 4K',
  ]);
  const fireTv = parseMdnsResponse(firePkt, '192.168.1.74', 25);
  assert.ok(fireTv);
  assert.equal(fireTv.brand, 'firetv');
  assert.equal(fireTv.handshake.handshakeType, 'encrypted_tls_adb');

  const hisensePkt = encodeMdnsResponse('_vidaa._tcp.local', 'Hisense-U8K', [
    'fn=Hisense U8K VIDAA',
  ]);
  const hisenseTv = parseMdnsResponse(hisensePkt, '192.168.1.82', 30);
  assert.ok(hisenseTv);
  assert.equal(hisenseTv.brand, 'hisense');
  assert.equal(hisenseTv.handshake.handshakeType, 'encrypted_mqtt_pin');

  assert.equal(classifyBrandFromDiscovery('Xiaomi Mi TV PatchWall'), 'mitv');

  // Guard against DNS compression pointer self-loops
  const cyclicBuf = Buffer.from([0xc0, 0x00]);
  const safeRead = readDnsName(cyclicBuf, 0);
  assert.equal(safeRead.name, '');
});

test('scanLocalNetworkTvs and MdnsAutoDiscoveryService automatically discover LG webOS TVs over mDNS', async () => {
  const lgMdns = await scanLocalNetworkTvs({ protocols: ['mdns'], lgOnly: true, timeoutMs: 220 });
  assert.equal(lgMdns.ok, true);
  assert.equal(lgMdns.probes_sent.ssdp.length, 0);
  assert.deepEqual(lgMdns.probes_sent.mdns, LG_WEBOS_MDNS_SERVICES);
  assert.ok(lgMdns.devices.length >= 2);
  assert.ok(lgMdns.devices.every((d) => d.brand === 'lg' && d.discovery_protocol === 'mDNS'));
  assert.ok(lgMdns.devices.some((d) => d.hostname === 'LGwebOSTV.local'));

  const cacheSvc = new MdnsAutoDiscoveryService();
  for (const dev of lgMdns.devices) {
    cacheSvc.recordDevice(dev);
  }
  assert.equal(cacheSvc.getCachedDevices('lg').length, lgMdns.devices.length);
  assert.equal(cacheSvc.getStatus().lg_cached_count, lgMdns.devices.length);

  const allMdns = await scanLocalNetworkTvs({ protocols: ['mdns'], lgOnly: false, timeoutMs: 220 });
  const brands = new Set(allMdns.devices.map((d) => d.brand));
  for (const expected of ['lg', 'samsung', 'sony', 'roku', 'androidtv', 'firetv', 'mitv', 'hisense'] as const) {
    assert.ok(brands.has(expected), `Expected mDNS discovery to detect brand ${expected}`);
  }
  assert.ok(allMdns.devices.every((d) => d.discovery_protocol === 'mDNS' && Boolean(d.hostname)));

  const both = await scanLocalNetworkTvs({ protocols: ['ssdp', 'mdns'], timeoutMs: 220 });
  assert.ok(both.devices.some((d) => d.brand === 'lg'));
  assert.ok(both.devices.some((d) => d.brand === 'samsung'));
  assert.ok(both.devices.some((d) => d.brand === 'roku'));
  assert.ok(both.devices.some((d) => d.brand === 'sony'));
  assert.ok(both.devices.some((d) => d.brand === 'androidtv'));
  assert.ok(both.devices.some((d) => d.brand === 'firetv'));
  assert.ok(both.devices.some((d) => d.brand === 'mitv'));
  assert.ok(both.devices.some((d) => d.brand === 'hisense'));
});
