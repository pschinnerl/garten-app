# Verfahrensdokumentation

Diese Beschreibung hält fest, wie „Mein Garten“ aufgebaut ist und betrieben wird. Sie ist die technische und organisatorische Beschreibung der App, keine förmliche Dokumentation nach GoBD. Die App führt keine Buchhaltung.

## 1. Zweck und Umfang

- Persönliche App zur Gartenpflege für eine Person (Peter): Pflanzen mit Pflegehinweisen und Fotos, Aufgaben im Jahresverlauf, eigene Einträge (Merker), Rasenpflege, Frostwarnung, Datensicherung.
- Nutzung als Web-App (PWA) auf iPhone und iPad. Mehrbenutzer-Betrieb und öffentliche Seiten sind nicht vorgesehen.
- Die Oberfläche ist komplett Deutsch.

## 2. Verantwortung

- Verantwortlich für Betrieb, Daten und Veröffentlichung ist der Eigentümer der App, Peter.
- Der Quelltext liegt im GitHub-Repository pschinnerl/garten-app. Pflanzendaten liegen nie im Repository.

## 3. Technik im Überblick

- Oberfläche: eine Seite im Browser, gebaut mit Vite, Programmcode in JavaScript, Aufbau über Adressen mit `#/…`.
- Daten und Anmeldung: Google Firebase, Projekt `garten-app-78506` (Firestore und Authentication).
- Veröffentlichung: Firebase Hosting unter https://garten-app-78506.web.app.
- Offline: Firestore speichert Daten zusätzlich im Gerät. Ein Service Worker legt die App-Dateien zwischen.

## 4. Anmeldung und Zugriff

- Anmeldung mit E-Mail und Passwort über Firebase Authentication. Es gibt keine Selbstregistrierung in der App.
- Die Firestore-Regeln erlauben Lesen und Schreiben nur für den angemeldeten Nutzer in seinem eigenen Bereich `users/{uid}`. Jeder andere Zugriff wird abgelehnt.
- Die Firebase-Konfiguration im Quelltext enthält keine Geheimnisse. Geschützt sind die Daten durch Anmeldung und Regeln.

## 5. Daten und Speicherort

Alle Daten liegen in Firestore unter `users/{uid}/`:

- `plants`: Pflanzen mit Name, Standort, Stückzahl, Notiz, Pflegehinweisen (mit Quelle und Kennzeichnung KI-erstellt), Aufgaben samt Haken, Vermehrung und bis zu 5 verkleinerten Fotos je Pflanze.
- `eintraege`: Merker-Einträge mit Datum, Art (geplant oder erledigt) und optionalem Bezug.
- `rasen/daten`: Düngeplan und Bodenanalyse.
- `geloescht`: Merkliste gelöschter Pflanzen (Löschschutz).

Auf dem Gerät (Browser-Speicher) liegen nur: Standort für die Frostwarnung, der Pl@ntNet-Schlüssel und der zuletzt abgerufene Wetterstand. Sie werden nicht synchronisiert.

## 6. Externe Dienste und was dorthin geht

- **Google Firebase** (Anmeldung, Datenbank, Hosting): alle App-Daten, siehe Abschnitt 5.
- **Open-Meteo** (Wetter): Breiten- und Längengrad des eingestellten Standorts, um die Mindesttemperaturen der nächsten Tage zu holen. Keine Anmeldung.
- **Pl@ntNet** (Fotoerkennung): nur bei ausdrücklicher Nutzung der Funktion. Die gewählten Fotos und der API-Schlüssel gehen an Pl@ntNet. Es wird nichts gespeichert, bevor der Nutzer einen Vorschlag bestätigt.
- **claude.ai** („Mit Claude besprechen“): nur bei Tipp auf die Schaltfläche. Der vorbereitete Fragetext zur Pflanze steht in der Adresse und wird so an claude.ai übergeben. Er kann im Browserverlauf bleiben.

## 7. Import

- Daten kommen aus JSON-Dateien, die unter „Mehr“ eingelesen werden. Sie liegen außerhalb des Repositorys.
- Regeln: Vorhandene Pflanzen werden nicht überschrieben. Eigene Eingaben, Fotos, Haken, von Hand geänderte Pflegefelder und bewusst entfernte Aufgaben bleiben erhalten. Mehrfaches Importieren ist unschädlich.
- Der Import meldet am Ende, wie viele Einträge neu, ergänzt oder übersprungen wurden.

## 8. Löschschutz

- Beim Löschen einer Pflanze merkt sich die App Name, frühere Namen und ID in `geloescht`. Das gilt auf allen Geräten.
- Ein Import legt so markierte Pflanzen nicht wieder an. Neu anlegen von Hand, Wiederherstellen aus einer Sicherung oder „Wieder zulassen“ hebt die Sperre auf.

## 9. Datensicherung und Wiederherstellung

- „Mehr“ → „Alle Daten als Datei speichern“ erzeugt `garten-sicherung-JJJJ-MM-TT.json` mit Pflanzen, Merker, Rasendaten, Löschmerkliste, Fotos und Aufgaben-Haken.
- Wiederherstellen ersetzt gleiche Pflanzen und die Rasendaten, erst nach Rückfrage.
- Empfehlung: einmal im Monat und vor größeren Änderungen sichern, die Datei an einem zweiten Ort ablegen (zum Beispiel iCloud).
- Nicht in der Sicherung sind der Pl@ntNet-Schlüssel und der Frost-Standort.

## 10. Veröffentlichung und Versionen

- Änderungen entstehen auf einem Arbeitszweig und kommen per Pull Request in den Hauptzweig.
- Veröffentlicht wird mit `npm run deploy` (Bauen und Hochladen von Hosting und Firestore-Regeln). Das geschieht erst nach Freigabe durch Peter.
- Versionsnummer nach dem Schema `Haupt.Neben.Fehler` (zum Beispiel 1.0.0): Hauptnummer bei grundlegenden Änderungen, Nebennummer bei neuen Funktionen, Fehlernummer bei Korrekturen. Die Nummer steht in `package.json`, wird beim Bauen in die App übernommen und unter „Mehr“ angezeigt, zusammen mit dem Baudatum.
- Die Änderungen je Version stehen in `CHANGELOG.md`.

## 11. Fehlerfall und Wiederanlauf

- Fehlerhafte Änderungen: älteren Stand im Repository aufrufen und neu veröffentlichen.
- Datenverlust oder Fehlimport: letzte Sicherungsdatei wiederherstellen.
- Anmeldeproblem: Passwort über die Firebase-Konsole zurücksetzen.

## 12. Datenschutz in Kürze

- Gespeichert werden nur Gartendaten und die Anmelde-E-Mail, ausschließlich für den eigenen Gebrauch.
- Es gibt keine Werbung, keine Analysewerkzeuge und keine Weitergabe an Dritte außer den in Abschnitt 6 genannten Diensten.
