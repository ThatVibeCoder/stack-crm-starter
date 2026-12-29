// A Postgres behind a locked line, with a certificate made up on the spot and never saved. Used by the tests of who we connect to.
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { connect, createServer } from 'node:net';
import { TLSSocket } from 'node:tls';

// Just enough of the certificate format to make one. Each piece is a type, a length and what's inside.
function piece(type, ...inside) {
  const body = Buffer.concat(inside);
  const size = body.length < 128 ? [body.length] : body.length < 256 ? [0x81, body.length] : [0x82, body.length >> 8, body.length & 255];
  return Buffer.concat([Buffer.from([type, ...size]), body]);
}
const list = (...inside) => piece(0x30, ...inside);
const id = (hex) => piece(0x06, Buffer.from(hex, 'hex'));
const name = (words) => list(piece(0x31, list(id('550403'), piece(0x0c, Buffer.from(words)))));
const day = (days) => piece(0x18, Buffer.from(`${new Date(Date.now() + days * 86_400_000).toISOString().replace(/\D/g, '').slice(0, 14)}Z`));
const extra = (hex, value) => list(id(hex), piece(0x04, value));

export function certificate({ of, by, host, ends = 30 }) {
  const keys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const how = list(id('2a8648ce3d040302')); // ECDSA with SHA-256
  const about = host ? extra('551d11', list(piece(0x82, Buffer.from(host)))) : extra('551d13', list(piece(0x01, Buffer.from([255]))));
  const inside = list(
    piece(0xa0, piece(0x02, Buffer.from([2]))), piece(0x02, Buffer.concat([Buffer.from([1]), randomBytes(8)])), how,
    name(by?.of ?? of), list(day(-60), day(ends)), name(of), keys.publicKey.export({ type: 'spki', format: 'der' }), piece(0xa3, list(about)),
  );
  const whole = list(inside, how, piece(0x03, Buffer.from([0]), sign('sha256', inside, by?.key ?? keys.privateKey)));
  return { of, key: keys.privateKey, text: `-----BEGIN CERTIFICATE-----\n${whole.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n` };
}

// A Postgres behind a locked line with this certificate. `heard` counts what it was told once the line was locked.
export async function lockedDatabase({ url, by, host, ends }) {
  const own = certificate({ of: 'Made-up Database', by, host, ends });
  const seen = { heard: 0 };
  const open = new Set();
  const server = createServer((socket) => {
    open.add(socket);
    socket.on('error', () => {});
    socket.once('data', () => { // "can we lock this?"
      socket.write('S');
      const line = new TLSSocket(socket, { isServer: true, key: own.key.export({ type: 'pkcs8', format: 'pem' }), cert: own.text + by.text });
      const to = connect(new URL(url).port, '127.0.0.1');
      open.add(to);
      line.on('data', (data) => { seen.heard += data.length; });
      line.on('close', () => to.destroy());
      for (const end of [line, to]) end.on('error', () => {});
      line.pipe(to).pipe(line);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { seen, port: server.address().port, close: () => { for (const socket of open) socket.destroy(); server.close(); } };
}
