// forms.js — newsletter e richieste per eventi
import { lang, serverText, t } from './i18n.js';
import { fetchEventTypes, fetchPhonePrefixes, supabase } from './api.js';
import { TURNSTILE_SITE_KEY } from './config.js';

function show(status, message, isError = false) {
  status.textContent = message;
  status.classList.toggle('text-red-400', isError);
}

document.querySelectorAll('.contact-form').forEach((form) => {
  const button = form.querySelector('button[type=submit]');
  const status = form.querySelector('.form-status');

  if (TURNSTILE_SITE_KEY) {
    const widget = document.createElement('div');
    widget.className = 'cf-turnstile mt-4';
    widget.dataset.sitekey = TURNSTILE_SITE_KEY;
    widget.dataset.theme = 'dark';
    button.before(widget);
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fields = Object.fromEntries(new FormData(form));
    const { 'cf-turnstile-response': turnstileToken, ...data } = fields;

    button.disabled = true;
    show(status, t('Sending…'));
    const { error } = await supabase.functions.invoke('contact', {
      body: { ...data, form: form.dataset.form, lang, consent: fields.consent === 'on', turnstileToken },
    });
    button.disabled = false;
    window.turnstile?.reset(form.querySelector('.cf-turnstile'));

    if (error) {
      let message = t('Couldn’t send it. Try again later.');
      try { message = serverText((await error.context.json()).error, message); } catch { /* risposta non JSON */ }
      show(status, message, true);
      return;
    }
    form.reset();
    show(status, form.dataset.ok);
  });
});

// Nel database i nomi dei Paesi sono in italiano: il browser conosce quelli nelle altre lingue.
function countryName(name) {
  if (lang === 'it') return name;
  try {
    const [italian, local] = ['it', lang].map((code) => new Intl.DisplayNames([code], { type: 'region', fallback: 'none' }));
    const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
    const code = letters.flatMap((a) => letters.map((b) => a + b)).find((pair) => italian.of(pair) === name);
    return (code && local.of(code)) || name;
  } catch {
    return name;
  }
}

// Nomi inglesi dei tipi di evento. Quelli aggiunti dal backoffice si vedono come sono scritti là.
const EVENT_TYPES = {
  'AI rave, party a tema': 'AI rave, themed party',
  'Lavoro, Wellness': 'Work, wellness',
  'Con amore': 'With love',
  'Viaggio spirituale, rilassamento, meditazione': 'Spiritual journey, relaxation, meditation',
  'Solo per me': 'Just for me',
};

// Prefissi telefonici: la prima voce è quella proposta.
fetchPhonePrefixes().then((prefixes) => {
  if (!prefixes.length) return;
  document.querySelector('#evPre').replaceChildren(
    ...prefixes.map(({ country, prefix }) => new Option(`${countryName(country)} ${prefix}`, prefix)));
}).catch((err) => console.warn('Prefissi non disponibili:', err));

// Tipi di evento: l'elenco si modifica dal backoffice.
fetchEventTypes().then((types) => {
  if (types.length) document.querySelector('#evT').replaceChildren(...types.map((name) => new Option(t(EVENT_TYPES[name] ?? name), name)));
}).catch((err) => console.warn('Tipi di evento non disponibili:', err));

if (TURNSTILE_SITE_KEY) {
  const script = document.createElement('script');
  script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
  script.async = true;
  document.head.append(script);
}

// Ritorno dal link di conferma inviato da Brevo
if (new URLSearchParams(location.search).get('iscrizione') === 'confermata') {
  show(document.querySelector('[data-form=newsletter] .form-status'), t('Subscription confirmed. Thank you, you’re part of the community now!'));
  history.replaceState(null, '', '/#community');
}
