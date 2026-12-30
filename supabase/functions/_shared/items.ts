// Prodotti in vendita, condivisi da carrello, pagamento e consegna.
export type Kind = 'download' | 'strumentale' | 'canzone';
export type Item = { kind: Kind; songId: string | null };
export type PaidItem = { kind: Kind; song_id: string | null; amount_cents: number | null };

export const MAX_ITEMS = 20; // Stripe ammette 50 metadati per pagamento

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Colonna di songs con il file da consegnare e nome mostrato a chi compra.
export const FILES = {
  download: { column: 'master_path', suffix: '' },
  strumentale: { column: 'instrumental_path', suffix: ' (strumentale)' },
} as const;

// Il file scaricato si chiama come il metadato Titolo dell'MP3, senza i caratteri vietati nei nomi.
export const mp3Name = (title: string, kind: keyof typeof FILES) =>
  // deno-lint-ignore no-control-regex
  `${title}${kind === 'strumentale' ? ' (instrumental)' : ''}`.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim() + '.mp3';

export const isFile = (kind: unknown): kind is keyof typeof FILES =>
  kind === 'download' || kind === 'strumentale';

export function priceId(kind: Kind): string {
  const id = kind === 'canzone'
    ? Deno.env.get('PRICE_CUSTOM')
    // Finché non ha un prezzo suo, la versione strumentale costa come il brano.
    : (kind === 'strumentale' && Deno.env.get('PRICE_INSTRUMENTAL')) || Deno.env.get('PRICE_DOWNLOAD');
  if (!id) throw new Error(`Prezzo non configurato: ${kind}`);
  return id;
}

// Carrello ricevuto dal browser: null se contiene qualcosa di non valido. I doppioni si uniscono.
export function parseItems(raw: unknown): Item[] | null {
  if (!Array.isArray(raw) || !raw.length || raw.length > MAX_ITEMS) return null;
  const items = new Map<string, Item>();
  for (const entry of raw) {
    const { kind, songId } = entry ?? {};
    if (kind === 'canzone') items.set(kind, { kind, songId: null });
    else if (isFile(kind) && typeof songId === 'string' && UUID.test(songId)) {
      const id = songId.toLowerCase();
      items.set(`${kind}:${id}`, { kind, songId: id });
    } else return null;
  }
  return [...items.values()];
}

// Nei metadati di Stripe ogni prodotto è una riga "tipo:brano:centesimi".
export function toMetadata(items: PaidItem[]): Record<string, string> {
  return Object.fromEntries(
    items.map((i, n) => [`item_${n}`, `${i.kind}:${i.song_id ?? ''}:${i.amount_cents ?? ''}`]),
  );
}

export function fromMetadata(metadata: Record<string, string> | null, total: number): PaidItem[] | null {
  const meta = metadata ?? {};
  const rows = Object.keys(meta).filter((k) => /^item_\d+$/.test(k)).map((k) => meta[k].split(':'));
  // Pagamenti aperti prima del carrello: un solo prodotto, descritto da kind e songId.
  if (!rows.length && meta.kind) rows.push([meta.kind, meta.songId ?? '', String(total)]);

  const items = rows.map(([kind, songId, cents]) => ({
    kind: kind as Kind,
    song_id: songId || null,
    amount_cents: cents ? Number(cents) : null,
  }));
  const valid = items.every((i) =>
    i.kind === 'canzone' ? !i.song_id : isFile(i.kind) && UUID.test(i.song_id ?? '')
  );
  return items.length && valid ? items : null;
}
