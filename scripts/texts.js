// texts.js — elenco dei testi inglesi da tradurre nelle altre lingue, letto dal codice in worker/.
// ui.json: pulsanti, messaggi e tag. bio.json: la pagina Bio con il manifesto.
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const src = path.join(__dirname, '..', 'src');
const out = path.join(__dirname, '..', 'dist', 'texts');

const { outputFiles } = esbuild.buildSync({
  stdin: {
    contents: `export { default as it } from './lang-it.js';
      export { TAGS_EN } from './tags-en.js';
      export { SERVER } from './server-texts.js';`,
    resolveDir: path.join(src, 'js'),
  },
  bundle: true, format: 'cjs', write: false,
});
const module_ = { exports: {} };
new Function('module', 'exports', outputFiles[0].text)(module_, module_.exports);
const { it, TAGS_EN, SERVER } = module_.exports;

const read = (file) => fs.readFileSync(path.join(src, file), 'utf8');
const decode = (html) => html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim().replace(/\s+/g, ' ');
const all = (html, pattern) => [...html.matchAll(pattern)].map((m) => decode(m[1])).filter(Boolean);

const home = read('index.html');
const bio = read('bio.html').replace(/<(div|blockquote) class="only-it"[\s\S]*?<\/\1>\s*(?=<\/figure|<figcaption|<p class="text-center)/g, '');

// Il consenso alla newsletter resta in inglese: è la prova conservata dal server e deve essere identica.
const consent = Object.keys(it).find((text) => text.startsWith('I agree to receive'));
if (!home.includes(consent)) throw new Error('Il testo del consenso in index.html e in lang-it.js è diverso');
const same = ['Bio', 'Email', 'Volume', 'Mood', 'Playlist']; // uguali in italiano, quindi assenti da lang-it.js

const ui = [...Object.keys(it), ...Object.values(TAGS_EN), ...Object.values(SERVER), ...same,
  ...all(home.slice(home.indexOf('class="bio-text"')).split('</section>')[0], /<(?:h2|p)[^>]*>([\s\S]*?)<\/(?:h2|p)>/g)]
  .filter((text) => text !== consent && /\p{L}{2}/u.test(text));
const long = [...all(bio.slice(bio.indexOf('class="bio-text"')), /<(?:h2|h3|p)(?:\s[^>]*)?>([\s\S]*?)<\/(?:h2|h3|p)>/g),
  ...all(bio, /<li><b>[^<]*<\/b>([\s\S]*?)<\/li>/g)];

fs.mkdirSync(out, { recursive: true });
for (const [name, list] of Object.entries({ ui, bio: long })) {
  fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify([...new Set(list)]));
}
console.log(`Testi da tradurre: ${new Set(ui).size} brevi, ${new Set(long).size} lunghi.`);
