import { isPrivateLanIpv4 } from './androidTvRemoteV2.ts';

export type DlnaMediaKind = 'video' | 'audio' | 'image';

export interface DlnaCastRequest {
  tvIp: string;
  controlPort?: number;
  controlPath?: string;
  mediaUrl: string;
  title: string;
  mimeType: string;
  kind: DlnaMediaKind;
}

export interface DlnaSoapEnvelope {
  action: string;
  soapActionHeader: string;
  xml: string;
  endpointUrl: string;
}

const SAFE_PATH_RE = /^\/[A-Za-z0-9/_\-.]{1,120}$/;

export function escapeXml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function resolveUpnpClass(kind: DlnaMediaKind): string {
  if (kind === 'audio') return 'object.item.audioItem.musicTrack';
  if (kind === 'image') return 'object.item.imageItem.photo';
  return 'object.item.videoItem.movie';
}

export function buildDidlLiteMetadata(params: {
  title: string;
  mediaUrl: string;
  mimeType: string;
  kind: DlnaMediaKind;
}): string {
  const safeTitle = escapeXml(params.title || 'SSJ Click Media');
  const safeUrl = escapeXml(params.mediaUrl);
  const safeMime = escapeXml(params.mimeType || 'video/mp4');
  const upnpClass = resolveUpnpClass(params.kind);

  return (
    `<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" ` +
    `xmlns:dc="http://purl.org/dc/elements/1.1/" ` +
    `xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">` +
    `<item id="0" parentID="-1" restricted="1">` +
    `<dc:title>${safeTitle}</dc:title>` +
    `<upnp:class>${upnpClass}</upnp:class>` +
    `<res protocolInfo="http-get:*:${safeMime}:DLNA.ORG_OP=01;DLNA.ORG_CI=0">${safeUrl}</res>` +
    `</item></DIDL-Lite>`
  );
}

export function buildDlnaSetUriEnvelope(req: DlnaCastRequest): DlnaSoapEnvelope | null {
  const tvIp = String(req.tvIp || '').trim();
  if (!isPrivateLanIpv4(tvIp)) return null;

  let parsedMedia: URL;
  try {
    parsedMedia = new URL(req.mediaUrl);
  } catch {
    return null;
  }
  if (parsedMedia.protocol !== 'http:' && parsedMedia.protocol !== 'https:') {
    return null;
  }

  const port = Number.isInteger(req.controlPort) && req.controlPort! > 0 && req.controlPort! <= 65535
    ? req.controlPort!
    : 1400;
  const controlPath = req.controlPath && SAFE_PATH_RE.test(req.controlPath)
    ? req.controlPath
    : '/AVTransport/control';

  const didl = buildDidlLiteMetadata({
    title: req.title,
    mediaUrl: parsedMedia.toString(),
    mimeType: req.mimeType,
    kind: req.kind,
  });

  const xml =
    `<?xml version="1.0" encoding="utf-8"?>` +
    `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">` +
    `<s:Body>` +
    `<u:SetAVTransportURI xmlns:u="urn:schemas-upnp-org:service:AVTransport:1">` +
    `<InstanceID>0</InstanceID>` +
    `<CurrentURI>${escapeXml(parsedMedia.toString())}</CurrentURI>` +
    `<CurrentURIMetaData>${escapeXml(didl)}</CurrentURIMetaData>` +
    `</u:SetAVTransportURI>` +
    `</s:Body></s:Envelope>`;

  return {
    action: 'SetAVTransportURI',
    soapActionHeader: '"urn:schemas-upnp-org:service:AVTransport:1#SetAVTransportURI"',
    xml,
    endpointUrl: `http://${tvIp}:${port}${controlPath}`,
  };
}

export function buildDlnaTransportActionEnvelope(
  tvIp: string,
  action: 'Play' | 'Pause' | 'Stop',
  controlPort = 1400,
  controlPath = '/AVTransport/control'
): DlnaSoapEnvelope | null {
  const cleanIp = String(tvIp || '').trim();
  if (!isPrivateLanIpv4(cleanIp)) return null;
  const safePath = SAFE_PATH_RE.test(controlPath) ? controlPath : '/AVTransport/control';
  const speedTag = action === 'Play' ? '<Speed>1</Speed>' : '';
  const xml =
    `<?xml version="1.0" encoding="utf-8"?>` +
    `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">` +
    `<s:Body>` +
    `<u:${action} xmlns:u="urn:schemas-upnp-org:service:AVTransport:1">` +
    `<InstanceID>0</InstanceID>${speedTag}` +
    `</u:${action}>` +
    `</s:Body></s:Envelope>`;

  return {
    action,
    soapActionHeader: `"urn:schemas-upnp-org:service:AVTransport:1#${action}"`,
    xml,
    endpointUrl: `http://${cleanIp}:${controlPort}${safePath}`,
  };
}

export async function dispatchDlnaCast(req: DlnaCastRequest): Promise<{
  ok: boolean;
  deliveredOverLan: boolean;
  endpointUrl: string;
  soapAction: string;
  message: string;
}> {
  const setUri = buildDlnaSetUriEnvelope(req);
  if (!setUri) {
    return {
      ok: false,
      deliveredOverLan: false,
      endpointUrl: '',
      soapAction: 'SetAVTransportURI',
      message: 'DLNA cast requires a private local-network TV IP and a valid HTTP(S) media URL.',
    };
  }

  const playEnv = buildDlnaTransportActionEnvelope(req.tvIp, 'Play', req.controlPort || 1400, req.controlPath || '/AVTransport/control');
  let deliveredOverLan = false;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1400);
    const res = await fetch(setUri.endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml; charset="utf-8"',
        SOAPACTION: setUri.soapActionHeader,
      },
      body: setUri.xml,
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (res.ok && playEnv) {
      const c2 = new AbortController();
      const t2 = setTimeout(() => c2.abort(), 1000);
      await fetch(playEnv.endpointUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/xml; charset="utf-8"',
          SOAPACTION: playEnv.soapActionHeader,
        },
        body: playEnv.xml,
        signal: c2.signal,
      }).catch(() => undefined);
      clearTimeout(t2);
      deliveredOverLan = true;
    }
  } catch {
    deliveredOverLan = false;
  }

  return {
    ok: true,
    deliveredOverLan,
    endpointUrl: setUri.endpointUrl,
    soapAction: setUri.action,
    message: deliveredOverLan
      ? `DLNA AVTransport cast started on ${req.tvIp} (${req.title}).`
      : `DLNA AVTransport SOAP payload prepared for ${req.tvIp} (${req.title}).`,
  };
}
