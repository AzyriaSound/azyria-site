// Scelta dei file da Google Drive, con la finestra ufficiale di Google (Picker).
// Il sito vede solo i file scelti lì (permesso drive.file), mai il resto del Drive.
import { GOOGLE_API_KEY, GOOGLE_CLIENT_ID } from './config.js';

export const driveReady = Boolean(GOOGLE_API_KEY && GOOGLE_CLIENT_ID);

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
let scripts = null;
let token = null; // { value, expires }: resta solo in memoria

function addScript(src) {
  return new Promise((done, fail) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = done;
    script.onerror = () => { script.remove(); fail(new Error('Google non risponde: controlla la connessione o i blocchi del browser')); };
    document.head.append(script);
  });
}

// Da chiamare in anticipo: la finestra di accesso si apre solo se segue subito il clic.
export function loadDrive() {
  scripts ??= Promise.all([
    addScript('https://accounts.google.com/gsi/client'),
    addScript('https://apis.google.com/js/api.js').then(() => new Promise((callback, onerror) => {
      window.gapi.load('picker', { callback, onerror: () => onerror(new Error('Finestra di Google Drive non disponibile')) });
    })),
  ]).catch((err) => {
    scripts = null; // al prossimo clic si riprova
    throw err;
  });
  return scripts;
}

function getToken() {
  if (token && token.expires > Date.now()) return token.value;
  return new Promise((done, fail) => {
    window.google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: SCOPE,
      callback: (answer) => {
        if (answer.error) return fail(new Error(answer.error_description || answer.error));
        token = { value: answer.access_token, expires: Date.now() + (answer.expires_in - 60) * 1000 };
        done(token.value);
      },
      error_callback: (err) => (err.type === 'popup_closed' ? done(null) : fail(new Error(
        err.type === 'popup_failed_to_open' ? 'il browser ha bloccato la finestra di Google: consentila e riprova' : err.message))),
    }).requestAccessToken({ prompt: '' });
  });
}

function choose(accessToken) {
  const { picker } = window.google;
  const view = new picker.DocsView(picker.ViewId.DOCS)
    .setIncludeFolders(true)
    .setSelectFolderEnabled(false)
    .setMode(picker.DocsViewMode.LIST);
  return new Promise((done) => {
    const dialog = new picker.PickerBuilder()
      .setDeveloperKey(GOOGLE_API_KEY)
      .setAppId(GOOGLE_CLIENT_ID.split('-')[0]) // il codice comincia con il numero del progetto Google
      .setOAuthToken(accessToken)
      .setLocale('it')
      .setTitle('Scegli i file dei brani')
      .enableFeature(picker.Feature.MULTISELECT_ENABLED)
      .addView(view)
      .setCallback((data) => {
        if (data.action === picker.Action.PICKED) done(data.docs);
        else if (data.action === picker.Action.CANCEL) done([]);
        else return;
        dialog.dispose();
      })
      .build();
    dialog.setVisible(true);
  });
}

// I file scelti, come se arrivassero dal computer. Vuoto se si annulla.
export async function pickFromDrive(status) {
  await loadDrive();
  const accessToken = await getToken();
  if (!accessToken) return [];
  const docs = await choose(accessToken);
  const files = [];
  for (const [i, doc] of docs.entries()) {
    status(`Download da Google Drive ${i + 1} di ${docs.length}: ${doc.name}`);
    const answer = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(doc.id)}?alt=media&supportsAllDrives=true`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!answer.ok) throw new Error(`Google Drive non ha dato il file "${doc.name}" (errore ${answer.status})`);
    files.push(new File([await answer.blob()], doc.name));
  }
  return files;
}
