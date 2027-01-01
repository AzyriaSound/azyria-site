// Scrive supabase/templates/accesso.html, l'email con il link di accesso a "I miei brani".
// Supabase la usa sia per il primo accesso (confirmation) sia per i successivi (magic_link).
// Dopo una modifica: node scripts/auth-emails.mjs, poi va caricata su Supabase (Authentication > Emails).
import { writeFileSync } from 'node:fs';
import { button, layout, line, note, paragraph, title } from '../supabase/functions/_shared/email.mjs';

const LINK = '{{ .ConfirmationURL }}';
const html = layout({
  lang: 'it', subject: 'Il tuo link di accesso · Your sign-in link', site: 'https://slopifytheair.com',
  preview: 'Il link vale un’ora · The link works for one hour',
  body: [
    title('Accedi a “I miei brani”'),
    paragraph('Premi il pulsante per accedere: trovi i brani che hai acquistato con questa email e puoi riscaricarli.'),
    button(LINK, 'Accedi'),
    note('Il link vale un’ora e si usa una volta sola. Se non l’hai chiesto tu, ignora questa email.'),
    line,
    `<div lang="en">${title('Sign in to “My songs”')}${
      paragraph('Press the button to sign in: you’ll find the songs you bought with this email and can download them again.')
    }${button(LINK, 'Sign in')}${
      note('The link works for one hour and only once. If you didn’t ask for it, ignore this email.')}</div>`,
  ].join(''),
});
writeFileSync(new URL('../supabase/templates/accesso.html', import.meta.url), `${html}\n`);
