/** Stand-ins for the two Node crypto helpers the demo uses (ids, not security). */
export function randomUUID(): string {
  try {
    return globalThis.crypto.randomUUID();
  } catch {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
  }
}

/** A stable non-cryptographic hash with a createHash-like shape. */
export function createHash(_alg: string) {
  let text = '';
  const api = {
    update(s: string) {
      text += s;
      return api;
    },
    digest(_enc: 'hex') {
      let h1 = 0x811c9dc5;
      let h2 = 0x01000193;
      for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
        h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
      }
      return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
    },
  };
  return api;
}

export default { randomUUID, createHash };
