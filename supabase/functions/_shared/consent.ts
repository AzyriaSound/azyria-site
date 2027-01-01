// Consenso alla perdita del diritto di recesso sui file MP3 (direttiva 2011/83/UE, art. 16 lettera m).
// Il testo è lo stesso mostrato nel carrello (src/index.html e src/js/lang-it.js). Se cambia serve una versione
// nuova, qui e in src/js/cart.js: quelle vecchie restano, per i pagamenti già aperti.
export const CONSENT_VERSION = '2027-01-01';

const TEXTS: Record<string, { en: string; it: string }> = {
  '2027-01-01': {
    en: 'I ask to receive the MP3 files immediately and understand that once the download starts I lose my 14-day right of withdrawal.',
    it: 'Chiedo di ricevere subito i file MP3 e so che, quando inizia il download, perdo il diritto di recesso di 14 giorni.',
  },
};

export type Consent = { version: string; text: string; at: string };

// Le altre lingue del sito mostrano una traduzione automatica dell'inglese.
const textOf = (version: string, lang?: string) => TEXTS[version]?.[lang === 'it' ? 'it' : 'en'];

export const consentMetadata = () => ({ consent: CONSENT_VERSION, consentAt: new Date().toISOString() });

export function consentFrom(metadata: Record<string, string> | null): Consent | null {
  const { consent: version, consentAt: at, lang } = metadata ?? {};
  const text = version && textOf(version, lang);
  return text && at ? { version, text, at } : null;
}
