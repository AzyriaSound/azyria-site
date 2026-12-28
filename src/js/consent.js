
const CONSENT_KEY = 'azyria_play_stats_consent_v1';

export function hasPlayStatsConsent() {
  try {
    return localStorage.getItem(CONSENT_KEY) === 'accepted';
  } catch {
    return false;
  }
}

export function initPlayStatsConsent() {
  if (document.getElementById('azyria-privacy-settings')) return;

  const style = document.createElement('style');
  style.textContent = `
    #azyria-consent-banner {
      position: fixed;
      z-index: 9999;
      left: 16px;
      right: 16px;
      bottom: 16px;
      max-width: 620px;
      margin: auto;
      padding: 20px;
      color: #fff;
      background: #171525;
      border: 1px solid #51466f;
      border-radius: 16px;
      box-shadow: 0 8px 32px #0008;
      font: 14px/1.5 system-ui, sans-serif;
    }
    #azyria-consent-banner p {
      margin: 8px 0 14px;
      color: #d6d3e2;
    }
    #azyria-consent-banner .azyria-consent-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    #azyria-consent-banner button,
    #azyria-privacy-settings {
      border: 0;
      border-radius: 999px;
      padding: 10px 16px;
      font: inherit;
      font-weight: 700;
      cursor: pointer;
    }
    #azyria-consent-accept {
      background: #c4a7ff;
      color: #171525;
    }
    #azyria-consent-reject,
    #azyria-consent-change {
      background: #373247;
      color: #fff;
    }
    #azyria-privacy-settings {
      margin-top: 12px;
      background: #373247;
      color: #fff;
      font: 12px system-ui, sans-serif;
    }
    #azyria-consent-banner button:focus-visible,
    #azyria-privacy-settings:focus-visible {
      outline: 2px solid #fff;
      outline-offset: 3px;
    }
    @media (max-width: 480px) {
      #azyria-consent-banner .azyria-consent-actions {
        flex-direction: column;
      }
    }
  `;
  document.head.appendChild(style);

  const banner = document.createElement('section');
  banner.id = 'azyria-consent-banner';
  banner.setAttribute('role', 'dialog');
  banner.setAttribute('aria-labelledby', 'azyria-consent-title');
  banner.setAttribute('aria-describedby', 'azyria-consent-description');

  banner.innerHTML = `
    <strong id="azyria-consent-title">Conteggio facoltativo degli ascolti</strong>
    <p id="azyria-consent-description">
      Se accetti, Azyria registra un conteggio pseudonimo degli ascolti:
      viene usato un identificatore temporaneo della sessione e il server
      ne conserva l'hash insieme al brano. Il conteggio è limitato a un
      evento per brano al giorno. Puoi rifiutare senza limitazioni alla musica
      e modificare la scelta in qualsiasi momento.
    </p>
    <div class="azyria-consent-actions">
      <button id="azyria-consent-accept" type="button">Accetta</button>
      <button id="azyria-consent-reject" type="button">Rifiuta</button>
    </div>
  `;

  const settings = document.createElement('button');
  settings.id = 'azyria-privacy-settings';
  settings.type = 'button';
  settings.textContent = 'Impostazioni privacy';

  document.body.appendChild(banner);
  // Nel footer, così non copre i comandi del player fisso in basso.
  (document.querySelector('footer') ?? document.body).appendChild(settings);

  function saveChoice(accepted) {
    try {
      localStorage.setItem(
        CONSENT_KEY,
        accepted ? 'accepted' : 'rejected'
      );
    } catch (error) {
      console.warn('Impossibile salvare la scelta privacy:', error);
    }

    banner.hidden = true;

    window.dispatchEvent(new CustomEvent('azyria:play-stats-consent', {
      detail: { accepted },
    }));
  }

  function showBanner() {
    banner.hidden = false;
  }

  document
    .getElementById('azyria-consent-accept')
    .addEventListener('click', () => saveChoice(true));

  document
    .getElementById('azyria-consent-reject')
    .addEventListener('click', () => saveChoice(false));

  settings.addEventListener('click', showBanner);

  let choice = null;

  try {
    choice = localStorage.getItem(CONSENT_KEY);
  } catch {
    // Se lo spazio locale non è disponibile, chiediamo nuovamente la scelta.
  }

  banner.hidden = choice === 'accepted' || choice === 'rejected';
}
