import { createConnection } from 'node:net';
import { config, type Scanner, type ScanResult } from '@kestrel/core';

/** clamd INSTREAM over TCP on the internal Docker network. Never exposed outside it. */
export class ClamAvScanner implements Scanner {
  configured() { return !!config().CLAMAV_HOST; }
  scan(data: Buffer): Promise<ScanResult> {
    const { CLAMAV_HOST, CLAMAV_PORT } = config();
    if (!CLAMAV_HOST) return Promise.resolve({ status: 'skipped', detail: 'scanner not configured' });
    return new Promise((resolve) => {
      let reply = '';
      let done = false;
      const finish = (r: ScanResult) => { if (!done) { done = true; sock.destroy(); resolve(r); } };
      const sock = createConnection({ host: CLAMAV_HOST, port: CLAMAV_PORT });
      sock.setTimeout(60_000, () => finish({ status: 'error', detail: 'scanner timeout' }));
      sock.on('error', () => finish({ status: 'error', detail: 'scanner unreachable' }));
      sock.on('connect', () => {
        sock.write('zINSTREAM\0');
        for (let i = 0; i < data.length; i += 64 * 1024) {
          const chunk = data.subarray(i, i + 64 * 1024);
          const len = Buffer.alloc(4); len.writeUInt32BE(chunk.length, 0);
          sock.write(len); sock.write(chunk);
        }
        sock.write(Buffer.alloc(4));
      });
      sock.on('data', (d) => { reply += d.toString('utf8'); if (reply.includes('\0')) parse(); });
      sock.on('end', () => parse());
      const parse = () => {
        const r = reply.replace(/\0/g, '').trim();
        if (/: OK$/.test(r)) finish({ status: 'clean' });
        else if (/FOUND$/.test(r)) finish({ status: 'infected', detail: r.replace(/^stream:\s*/, '').replace(/ FOUND$/, '').slice(0, 120) });
        else finish({ status: 'error', detail: r.slice(0, 120) || 'no reply' });
      };
    });
  }
}
