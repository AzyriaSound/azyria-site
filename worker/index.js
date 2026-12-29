// Pagine dei brani condivisi. WhatsApp e gli altri servizi leggono l'anteprima
// dall'HTML senza eseguire JavaScript, quindi i dati del brano vanno messi qui.
// Tutto il resto del sito è servito da Cloudflare senza passare da questo codice.
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '../src/js/config.js';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// Con la chiave pubblica si leggono solo i brani pubblicati.
async function findSong(key) {
  const url = new URL('/rest/v1/songs', SUPABASE_URL);
  url.searchParams.set('select', 'id,slug,title,story,tags,duration_s,cover_path');
  url.searchParams.set('status', 'eq.published');
  url.searchParams.set(UUID.test(key) ? 'id' : 'slug', `eq.${key}`);
  url.searchParams.set('limit', '1');
  const res = await fetch(url, { headers: { apikey: SUPABASE_ANON_KEY } });
  if (!res.ok) throw new Error(`Supabase ha risposto ${res.status}`);
  return (await res.json())[0] ?? null;
}

const escape = (text) =>
  String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const shorten = (text, max) => text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

function describe(song) {
  const time = song.duration_s && `${Math.floor(song.duration_s / 60)}:${String(song.duration_s % 60).padStart(2, '0')}`;
  const facts = [...(song.tags ?? []), time].filter(Boolean).join(' · ');
  const story = (song.story ?? '').replace(/\s+/g, ' ').trim();
  return shorten([facts, story].filter(Boolean).join(' — ') || 'Ascolta il brano su Note Sintetiche.', 200);
}

async function songPage(key, url, env) {
  const page = await env.ASSETS.fetch(new URL('/', url));
  const headers = new Headers(page.headers);
  headers.delete('etag'); // appartiene alla homepage, non a questa pagina

  let song;
  try {
    song = await findSong(key);
  } catch (err) {
    // Senza anteprima, ma il brano si apre comunque nel browser.
    console.error('Anteprima non disponibile:', err.message);
    return new Response(page.body, { headers });
  }
  if (!song) return Response.redirect(new URL('/', url), 302);

  const slug = encodeURIComponent(song.slug || song.id);
  const title = `${song.title} · Azyria`;
  const description = describe(song);
  const image = song.cover_path && `${url.origin}/copertina/${slug}`;
  const meta = {
    'og:type': 'music.song',
    'og:site_name': 'Azyria · Note Sintetiche',
    'og:title': title,
    'og:description': description,
    'og:url': `${url.origin}/brano/${slug}`,
    'og:image': image,
    'og:image:type': image && 'image/jpeg',
    'og:image:alt': image && `Copertina di ${song.title}`,
    'music:duration': song.duration_s,
  };
  const tags = Object.entries(meta).filter(([, value]) => value)
    .map(([name, value]) => `<meta property="${name}" content="${escape(value)}">`)
    .concat(image ? '<meta name="twitter:card" content="summary_large_image">' : [])
    .concat(`<link rel="canonical" href="${escape(meta['og:url'])}">`);

  return new HTMLRewriter()
    .on('title', { element: (el) => { el.setInnerContent(title); } })
    .on('meta[name="description"]', { element: (el) => { el.setAttribute('content', description); } })
    // I valori generali della homepage lasciano il posto a quelli del brano.
    .on('meta[property^="og:"]', { element: (el) => { el.remove(); } })
    .on('head', { element: (el) => { el.append(tags.join('\n'), { html: true }); } })
    .transform(new Response(page.body, { headers }));
}

// La copertina passa da qui perché alcuni file su Supabase non sono dichiarati
// come immagini, e in quel caso i servizi di messaggistica li ignorano.
async function cover(key) {
  const notFound = () => new Response('Copertina non trovata', { status: 404 });
  const song = await findSong(key);
  if (!song?.cover_path) return notFound();

  const path = song.cover_path.split('/').map(encodeURIComponent).join('/');
  const file = await fetch(`${SUPABASE_URL}/storage/v1/object/public/covers/${path}`);
  if (!file.ok) return notFound();

  const type = file.headers.get('content-type') ?? '';
  return new Response(file.body, {
    headers: {
      'Content-Type': /^image\/(jpeg|png|webp|gif)$/.test(type) ? type : 'image/jpeg',
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const [, section, rawKey, extra] = url.pathname.split('/');
    let key = '';
    try { key = decodeURIComponent(rawKey ?? ''); } catch { /* indirizzo malformato */ }

    if (key && !extra && ['GET', 'HEAD'].includes(request.method)) {
      if (section === 'brano') return songPage(key, url, env);
      if (section === 'copertina') {
        try {
          return await cover(key);
        } catch (err) {
          console.error('Copertina non disponibile:', err.message);
          return new Response('Copertina non disponibile', { status: 502 });
        }
      }
    }
    return env.ASSETS.fetch(request);
  },
};
