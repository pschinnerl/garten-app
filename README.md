# Mein Garten

Eigene Garten-App (PWA) für iPhone und iPad. Firebase (Projekt garten-app-78506): Anmeldung per E-Mail, Firestore, Hosting.

- `npm install`, `npm run dev` zum Entwickeln, `npm run deploy` zum Veröffentlichen.
- Pflanzendaten liegen nur in Firestore, nie in diesem Repository.

## Löschschutz

Beim Löschen einer Pflanze merkt sich die App Name und ID in `users/{uid}/geloescht` (Firestore, gilt auf allen Geräten). Importe legen so markierte Pflanzen nicht neu an. Pflegehinweise, Bilder usw. werden weiter allen noch vorhandenen Pflanzen zugeordnet. Von Hand neu anlegen, Wiederherstellen aus einer Sicherung oder „Wieder zulassen“ unter Mehr hebt die Sperre auf. Eine Import-Datei kann mit dem Schlüssel `geloescht` (Liste mit `name`, optional `latin`) Pflanzen nachträglich als gelöscht markieren, ohne etwas zu löschen.
