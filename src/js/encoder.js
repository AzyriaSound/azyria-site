// encoder.js — crea la versione leggera di un brano, un pezzo alla volta.
// I pezzi si scambiano con il worker senza timer: nelle schede nascoste i timer rallentano fino a uno al minuto.
const BLOCK = 1152 * 200; // circa 5 secondi di musica

function toInt16(channel) {
  const out = new Int16Array(channel.length);
  for (let i = 0; i < channel.length; i++) {
    const v = Math.max(-1, Math.min(1, channel[i]));
    out[i] = v < 0 ? v * 32768 : v * 32767;
  }
  return out;
}

// step(percentuale) viene atteso prima di ogni pezzo: lì ci si può fermare, o uscire con un errore.
export async function encodeMp3(pcm, kbps, step) {
  const worker = new Worker(new URL('./encoder-worker.js', import.meta.url), { type: 'module' });
  const ask = (message) => new Promise((done, fail) => {
    worker.onmessage = ({ data }) => done(data);
    worker.onerror = (e) => fail(new Error(e.message || 'Compressione non riuscita: ricarica la pagina e riprova'));
    worker.postMessage(message);
  });
  try {
    const left = pcm.getChannelData(0);
    const right = pcm.numberOfChannels > 1 ? pcm.getChannelData(1) : left;
    const parts = [];
    for (let i = 0; i < pcm.length; i += BLOCK) {
      await step?.(Math.round((i / pcm.length) * 100));
      parts.push(await ask({
        kbps: i === 0 && kbps, // solo il primo pezzo avvia il compressore
        left: toInt16(left.subarray(i, i + BLOCK)),
        right: toInt16(right.subarray(i, i + BLOCK)),
      }));
    }
    parts.push(await ask({}));
    return new Blob(parts, { type: 'audio/mpeg' });
  } finally {
    worker.terminate();
  }
}
