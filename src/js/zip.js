// zip.js — crea ZIP molto grandi senza tenerli in memoria: il file finale è un Blob fatto dei Blob di partenza,
// che il browser può tenere su disco. Niente compressione: MP3 e immagini sono già compressi.
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

export async function crc32(blob) {
  let crc = 0xFFFFFFFF;
  for (const byte of new Uint8Array(await blob.arrayBuffer())) crc = TABLE[(crc ^ byte) & 255] ^ (crc >>> 8);
  return ~crc >>> 0;
}

// Oltre questa misura servirebbe un altro formato (ZIP64), che qui non c'è.
export const MAX_ZIP = 3.9e9;

// Campi di un'intestazione ZIP: [byte, valore].
function header(fields) {
  const view = new DataView(new ArrayBuffer(fields.reduce((sum, [size]) => sum + size, 0)));
  let at = 0;
  for (const [size, value] of fields) {
    if (size === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += size;
  }
  return view.buffer;
}

// files: [{ name, blob, crc }]
export function zip(files) {
  const now = new Date();
  const time = now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1;
  const date = (now.getFullYear() - 1980) << 9 | (now.getMonth() + 1) << 5 | now.getDate();
  const parts = [];
  const index = [];
  let offset = 0;
  let indexSize = 0;
  for (const { name, blob, crc } of files) {
    const path = new TextEncoder().encode(name);
    // Versione 2.0, nomi in UTF-8, nessuna compressione.
    const common = [[2, 20], [2, 0x0800], [2, 0], [2, time], [2, date], [4, crc], [4, blob.size], [4, blob.size], [2, path.length], [2, 0]];
    parts.push(header([[4, 0x04034B50], ...common]), path, blob);
    index.push(header([[4, 0x02014B50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]), path);
    offset += 30 + path.length + blob.size;
    indexSize += 46 + path.length;
  }
  const end = header([[4, 0x06054B50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, indexSize], [4, offset], [2, 0]]);
  return new Blob([...parts, ...index, end], { type: 'application/zip' });
}
