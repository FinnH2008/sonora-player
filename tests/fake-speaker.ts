import http from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Ein Lautsprecher, wie ihn Sonora im Heimnetz findet: Er beschreibt sich und
 * holt den Titel ab, den er spielen soll.
 */
export async function startSpeaker(address: string) {
  const played: { url: string; status: number; bytes: number }[] = [];
  let volume = 10;
  const service = (name: string) => `<service>
    <serviceType>urn:schemas-upnp-org:service:${name}:1</serviceType>
    <serviceId>urn:upnp-org:serviceId:${name}</serviceId>
    <controlURL>/${name}</controlURL><eventSubURL>/${name}/e</eventSubURL>
    <SCPDURL>/${name}.xml</SCPDURL></service>`;
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const send = (xml: string) => {
        response.writeHead(200, { 'content-type': 'text/xml; charset="utf-8"' });
        response.end(`<?xml version="1.0"?>${xml}`);
      };
      if (request.method === 'GET') {
        send(`<root xmlns="urn:schemas-upnp-org:device-1-0"><device>
          <deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType>
          <friendlyName>Regal</friendlyName><manufacturer>Probe</manufacturer>
          <modelName>Probe</modelName><UDN>uuid:regal</UDN>
          <serviceList>${['AVTransport', 'RenderingControl', 'ConnectionManager'].map(service).join('')}</serviceList>
          </device></root>`);
        return;
      }
      const action =
        /#(\w+)/.exec(String(request.headers.soapaction))?.[1] ?? '';
      const body = Buffer.concat(chunks).toString();
      const url = /<CurrentURI>([^<]+)</.exec(body)?.[1]?.replaceAll('&amp;', '&');
      if (action === 'SetAVTransportURI' && url) {
        void fetch(url).then(async (answer) => {
          const { byteLength } = await answer.arrayBuffer();
          played.push({ url, status: answer.status, bytes: byteLength });
        });
      }
      volume = Number(/<DesiredVolume>(\d+)/.exec(body)?.[1] ?? volume);
      const type = request.url === '/AVTransport' ? 'AVTransport' : 'RenderingControl';
      const answers: Record<string, string> = {
        GetVolume: `<CurrentVolume>${String(volume)}</CurrentVolume>`,
        GetTransportInfo:
          '<CurrentTransportState>PLAYING</CurrentTransportState><CurrentTransportStatus>OK</CurrentTransportStatus><CurrentSpeed>1</CurrentSpeed>',
      };
      send(`<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>
        <u:${action}Response xmlns:u="urn:schemas-upnp-org:service:${type}:1">${answers[action] ?? ''}</u:${action}Response>
        </s:Body></s:Envelope>`);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, address, resolve));
  const { port } = server.address() as AddressInfo;
  return {
    location: `http://${address}:${String(port)}/geraet.xml`,
    played,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}
