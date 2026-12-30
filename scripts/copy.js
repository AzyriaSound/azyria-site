const fs = require('fs');
const path = require('path');

const dist = path.join(__dirname, '..', 'dist');
const srcDir = path.join(__dirname, '..', 'src');
const publicDir = path.join(__dirname, '..', 'public');

// Crea dist se non esiste
fs.mkdirSync(dist, { recursive: true });

// Copia i file HTML da src/ a dist/
if (fs.existsSync(srcDir)) {
  fs.readdirSync(srcDir).forEach(file => {
    if (file.endsWith('.html')) {
      fs.copyFileSync(path.join(srcDir, file), path.join(dist, file));
    }
  });
}

// Il backoffice usa lo stesso player del catalogo: barra, "In riproduzione", playlist e menu del brano.
const home = fs.readFileSync(path.join(srcDir, 'index.html'), 'utf8');
const between = (from, to) => {
  const [start, end] = [home.indexOf(from), home.indexOf(to)];
  if (start < 0 || end < start) throw new Error(`In index.html mancano i commenti "${from}" e "${to}"`);
  return home.slice(start, end);
};
const player = between('<!-- Player fisso -->', '<!-- Modale scheda brano -->') + between('<!-- In riproduzione -->', '<!-- Carrello -->');
const admin = fs.readFileSync(path.join(srcDir, 'admin.html'), 'utf8');
if (!admin.includes('<!-- PLAYER -->')) throw new Error('In admin.html manca il commento <!-- PLAYER -->');
fs.writeFileSync(path.join(dist, 'admin.html'), admin.replace('<!-- PLAYER -->', () => player));

// Copia src/js/ in dist/js/
const jsSrc = path.join(srcDir, 'js');
if (fs.existsSync(jsSrc)) {
  fs.mkdirSync(path.join(dist, 'js'), { recursive: true });
  fs.readdirSync(jsSrc).forEach(file => {
    fs.copyFileSync(path.join(jsSrc, file), path.join(dist, 'js', file));
  });
}

// Copia public/ in dist/ (ricorsivo)
if (fs.existsSync(publicDir)) {
  copyRecursive(publicDir, dist);
}

function copyRecursive(src, dest) {
  fs.readdirSync(src, { withFileTypes: true }).forEach(entry => {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      fs.mkdirSync(destPath, { recursive: true });
      copyRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  });
}

console.log('Build copy completato.');
