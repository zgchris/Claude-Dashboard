import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generate } from 'selfsigned';
import { DATA_DIR } from './config';

/**
 * Network mode's HTTPS certificate. The dashboard makes its own (self-signed),
 * valid for this computer's name and network addresses. Browsers warn once per
 * device because no public authority signed it; accept it and the connection
 * is encrypted from then on.
 */

const TLS_DIR = path.join(DATA_DIR, 'tls');
const KEY = path.join(TLS_DIR, 'key.pem');
const CERT = path.join(TLS_DIR, 'cert.pem');

export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if (!a.internal && (a.family === 'IPv4' || (a.family === 'IPv6' && !a.address.startsWith('fe80')))) out.push(a.address);
    }
  }
  return out;
}

export async function ensureCertificate(regenerate = false): Promise<{ key: string; cert: string }> {
  if (!regenerate && existsSync(KEY) && existsSync(CERT)) {
    return { key: readFileSync(KEY, 'utf8'), cert: readFileSync(CERT, 'utf8') };
  }
  mkdirSync(TLS_DIR, { recursive: true, mode: 0o700 });
  const host = os.hostname();
  const dns = [...new Set(['localhost', host, `${host}.local`, `${host}.lan`])];
  const ips = [...new Set(['127.0.0.1', '::1', ...lanAddresses()])];
  const notAfterDate = new Date(Date.now() + 825 * 24 * 60 * 60 * 1000);
  const pems = await generate([{ name: 'commonName', value: `Mission control on ${host}` }], {
    keySize: 2048,
    algorithm: 'sha256',
    notAfterDate,
    extensions: [
      { name: 'basicConstraints', cA: false },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
      { name: 'extKeyUsage', serverAuth: true },
      {
        name: 'subjectAltName',
        altNames: [...dns.map((value) => ({ type: 2 as const, value })), ...ips.map((ip) => ({ type: 7 as const, ip }))],
      },
    ],
  });
  writeFileSync(KEY, pems.private, { mode: 0o600 });
  writeFileSync(CERT, pems.cert, { mode: 0o644 });
  return { key: pems.private, cert: pems.cert };
}
