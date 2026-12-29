// auth-redirect.js — caricato per primo nella home
// Il link di accesso ricevuto via email può riportare qui: si prosegue nell'account.
if (/[#&](access_token|error_code)=/.test(location.hash)) location.replace('/account.html' + location.hash);
