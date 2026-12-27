# Mein Garten

Eigene Garten-App (PWA) für iPhone und iPad. Firebase (Projekt garten-app-78506): Anmeldung per E-Mail, Firestore, Hosting.

- `npm install`, `npm run dev` zum Entwickeln, `npm run deploy` zum Veröffentlichen.
- Pflanzendaten liegen nur in Firestore, nie in diesem Repository.

## Garten fragen (KI)
- Modul `src/assistent.js`, Gemini über Firebase AI Logic. In der App unter „Mehr“ einschalten (Standard: aus, Tab „Fragen“ erscheint dann).
- Voraussetzungen in Firebase: AI Logic aktivieren, App Check mit reCAPTCHA Enterprise (Schlüssel als `VITE_RECAPTCHA_KEY` beim Build), Abrechnungskonto (Google-Bedingungen für Nutzer im EWR).
- Eigene Obergrenze: 30 Fragen/Tag je Gerät, max. 1024 Antwort-Token. Lokal testen: `VITE_APPCHECK_DEBUG=1 npm run dev`.
