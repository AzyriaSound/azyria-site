// forms.js — newsletter e richieste per eventi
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
    show(status, 'Invio in corso...');
    const { error } = await supabase.functions.invoke('contact', {
      body: { ...data, form: form.dataset.form, consent: fields.consent === 'on', turnstileToken },
    });
    button.disabled = false;
    window.turnstile?.reset(form.querySelector('.cf-turnstile'));

    if (error) {
      let message = 'Invio non riuscito, riprova più tardi.';
      try { message = (await error.context.json()).error || message; } catch { /* risposta non JSON */ }
      show(status, message, true);
      return;
    }
    form.reset();
    show(status, form.dataset.ok);
  });
});

// Prefissi telefonici: la prima voce è quella proposta.
fetchPhonePrefixes().then((prefixes) => {
  if (!prefixes.length) return;
  document.querySelector('#evPre').replaceChildren(
    ...prefixes.map(({ country, prefix }) => new Option(`${country} ${prefix}`, prefix)));
}).catch((err) => console.warn('Prefissi non disponibili:', err));

// Tipi di evento: l'elenco si modifica dal backoffice.
fetchEventTypes().then((types) => {
  if (types.length) document.querySelector('#evT').replaceChildren(...types.map((name) => new Option(name)));
}).catch((err) => console.warn('Tipi di evento non disponibili:', err));

if (TURNSTILE_SITE_KEY) {
  const script = document.createElement('script');
  script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
  script.async = true;
  document.head.append(script);
}

// Ritorno dal link di conferma inviato da Brevo
if (new URLSearchParams(location.search).get('iscrizione') === 'confermata') {
  show(document.querySelector('[data-form=newsletter] .form-status'), 'Iscrizione confermata. Grazie, ora fai parte della community!');
  history.replaceState(null, '', '/#community');
}
