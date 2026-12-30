# Dove si cambia la grafica

- `src/css/theme.css`: colori e carattere. Cambiando un valore cambiano sito e backoffice.
- `src/css/components.css`: forma di pulsanti, schede, finestre, player, apertura e pagina Bio.
- `src/css/input.css`: filtri, campi dei moduli e testi sincronizzati.
- `public/img/`: logo, filmato e immagini.
- `src/css/admin.css`: forma degli elementi del solo backoffice.

Questi file non contengono funzionamento. Nelle pagine (`src/*.html`) si possono cambiare testi e ordine,
ma i nomi `id="..."`, `data-...` e le classi `play-cover`, `open-modal`, `contact-form`, `play-all` servono al codice.

I testi sono in inglese; l'italiano è in `src/js/lang-it.js`. Bio e privacy hanno le due lingue nella pagina stessa.

Le altre lingue le traduce il codice in `worker/`, una volta sola per ogni versione dei testi; privacy e consenso alla newsletter restano in inglese.

Passando da una pagina all'altra il sito non si ricarica (`src/js/router.js`), così la musica continua. Per questo il contenuto
di ogni pagina sta dentro `<div data-view="...">` e gli `id` non devono ripetersi tra pagine diverse.
