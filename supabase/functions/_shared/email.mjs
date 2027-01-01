// Aspetto comune delle email: sfondo, logo, scheda e piè di pagina, con i colori di src/css/theme.css.
// Lo usano la conferma dell'ordine e scripts/brevo-setup.mjs (conferma dell'iscrizione alla newsletter).
// Nelle email gli stili vanno scritti su ogni elemento: molti programmi di posta ignorano il resto.
const FONT = "font-family:Poppins,'Segoe UI',Arial,sans-serif";
const SELLER = 'ECOTECH LAB LTD, via Ivan Dimitrov-Kuklata 15, 1574 Sofia, Bulgaria';

/** @param {string} text */
export const escape = (text) =>
  text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);

/** @param {string} html */
export const title = (html) => `<h1 style="margin:0 0 16px;${FONT};font-size:24px;line-height:1.3;font-weight:700;color:#ffffff">${html}</h1>`;

/** @param {string} html */
export const paragraph = (html) => `<p style="margin:0 0 16px;${FONT};font-size:15px;line-height:1.6;color:#d6cfec">${html}</p>`;

/** @param {string} html */
export const note = (html) => `<p style="margin:0 0 12px;${FONT};font-size:13px;line-height:1.6;color:#b4abcf">${html}</p>`;

/** @param {string} href @param {string} text */
export const link = (href, text) => `<a href="${escape(href)}" style="color:#ffd92e;text-decoration:underline">${text}</a>`;

/** @param {string} href @param {string} text */
export const button = (href, text) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px"><tr><td bgcolor="#ffd92e" style="border-radius:999px"><a href="${href}" style="display:inline-block;padding:13px 28px;${FONT};font-size:15px;font-weight:700;color:#0e0b14;text-decoration:none;border-radius:999px">${text}</a></td></tr></table>`;

export const line = '<div style="height:1px;margin:8px 0 20px;background:#3a3157;font-size:0;line-height:0">&nbsp;</div>';

/** @param {{ lang: string, subject: string, preview: string, site: string, body: string }} email */
export const layout = ({ lang, subject, preview, site, body }) => `<!DOCTYPE html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"><title>${escape(subject)}</title></head>
<body style="margin:0;padding:0;background:#0e0b14">
<div style="display:none;max-height:0;overflow:hidden;color:#0e0b14">${escape(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#0e0b14" style="background:#0e0b14"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px">
<tr><td align="center" style="padding:0 0 16px"><a href="${site}"><img src="${site}/img/email-logo.png" width="220" height="104" alt="KIKI – Slopify the Air" style="display:block;border:0;${FONT};font-size:20px;font-weight:700;color:#ffd92e"></a></td></tr>
<tr><td bgcolor="#1b162a" style="background:#1b162a;border:1px solid #3a3157;border-radius:20px;padding:28px 24px 16px">${body}</td></tr>
<tr><td align="center" style="padding:20px 16px 0;${FONT};font-size:12px;line-height:1.6;color:#978db5">KIKI – Slopify the Air<br>${SELLER}</td></tr>
</table></td></tr></table></body></html>`;
