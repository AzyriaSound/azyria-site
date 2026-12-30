// encoder-worker.js — la compressione MP3 fuori dalla pagina: il browser non la rallenta quando la scheda è nascosta.
import { Mp3Encoder } from './vendor/lamejs.js';

let encoder;

addEventListener('message', ({ data }) => {
  if (data.kbps) encoder = new Mp3Encoder(2, 44100, data.kbps);
  const part = data.left ? encoder.encodeBuffer(data.left, data.right) : encoder.flush();
  postMessage(new Uint8Array(part));
});
