#!/usr/bin/env bash
# Prepara Brevo per la newsletter: lista, modello dell'email di conferma e segreti di Supabase.
# Si può rilanciare: ciò che esiste già viene riutilizzato. La chiave non viene mostrata né salvata su disco.
set -euo pipefail
cd "$(dirname "$0")/.."

read -rsp 'Incolla la chiave API di Brevo (non si vedrà) e premi Invio: ' BREVO_API_KEY
echo
export BREVO_API_KEY
ids=$(node scripts/brevo-setup.mjs)

# La chiave passa da un canale interno, così non compare tra i processi né nella cronologia.
supabase secrets set --remote --yes --env-file <(printf 'BREVO_API_KEY=%s\n%s\n' "$BREVO_API_KEY" "$ids") >/dev/null
echo 'Fatto: Brevo è collegato. Scrivi "fatto" a Claude.'
