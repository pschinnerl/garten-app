# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
Peter, Hobbygärtner, als einzige Person. Er nutzt die App vor allem draußen im Garten, auf iPhone und iPad, bei Sonnenlicht und oft mit schmutzigen Händen. Aufgaben abhaken, Pflanzen nachschlagen und Notizen oder Fotos festhalten müssen schnell und mit einer Berührung gehen. Mehrbenutzer-Betrieb und öffentliche Seiten sind nicht geplant.

## Product Purpose
Eigene Garten-App ("Mein Garten") zur Pflege des eigenen Gartens: Pflanzen mit Pflegehinweisen und Fotos verwalten, Aufgaben im Jahresverlauf sehen und abhaken, eigene Einträge (Merker) mit Datum führen, Rasenpflege planen und alle Daten sichern. Erfolg heißt: Peter weiß im Garten sofort, was diesen Monat zu tun ist und wie er bei einer Pflanze vorgehen soll.

## Positioning
Ein persönliches Werkzeug statt einer Pflanzen-Community: nur die eigenen Pflanzen, eigene Änderungen haben immer Vorrang vor importierten Daten, und der Datenbestand gehört vollständig Peter. Die Art, wie Gardify Pflanzen, Pflegehinweise und Aufgaben zusammenbringt, ist die Vorlage. Dessen Aussehen wird nicht übernommen.

## Operating Context
- Nutzung als PWA auf iPhone und iPad (Home-Bildschirm, Vollbild), meist draußen.
- Technik: Vite, Firebase (Projekt garten-app-78506) mit Anmeldung per E-Mail, Firestore und Hosting. Veröffentlichung mit `npm run deploy`.
- Pflanzendaten liegen nur in Firestore, nie im Repository. Befüllt wird über Importdateien (JSON) unter "Mehr".
- Bereiche: Start (Aufgaben des Monats), Garten, Kalender, Merker, Rasen, Mehr (Import, Datensicherung).

## Capabilities and Constraints
- Die gesamte Oberfläche ist Deutsch.
- Gelöschte Pflanzen werden in `users/{uid}/geloescht` vermerkt und von Importen nicht neu angelegt. Von Hand neu anlegen, Wiederherstellen oder "Wieder zulassen" hebt die Sperre auf.
- Von Hand geänderte Pflegefelder und Aufgaben sowie bewusst entfernte Importaufgaben bleiben bei Importen erhalten.
- KI-erstellte Angaben werden als solche gekennzeichnet und mit Quelle angezeigt.
- Datensicherung und Wiederherstellung erfolgen als Datei, Wiederherstellen erst nach Rückfrage.

## Brand Commitments
Name: "Mein Garten", Kurzname "Garten". Symbol: bestehendes Icon (`public/icon.svg`). Ein Stil von Gardify soll nicht nachgebaut werden. Übernommen wird nur die Art und Weise, wie die App Pflanzen und Pflege verknüpft.

## Evidence on Hand
Pflanzen-, Pflege- und Giftigkeitsdaten liegen als Importdateien außerhalb dieses Repositorys. Es gibt keine Nutzerzahlen, Bewertungen oder Testimonials, und es dürfen keine erfunden werden.

## Product Principles
1. Draußen zuerst: Alles Wichtige ist mit einer Hand, bei Sonne und mit schmutzigen Fingern bedienbar.
2. Die eigenen Angaben zählen mehr als importierte oder KI-erstellte Daten.
3. Daten gehen nie ungefragt verloren: Löschen, Importieren und Wiederherstellen sind nachvollziehbar und umkehrbar.
4. Herkunft zeigen: Quelle und KI-Hinweis stehen bei den Pflegeangaben.
5. Ruhig und schnell statt umfangreich: Der Monat zeigt, was jetzt ansteht.

## Accessibility & Inclusion
Keine besonderen Vorgaben von Peter. Die Nutzung draußen verlangt gut lesbare Schrift, ausreichenden Kontrast bei Sonnenlicht und große Berührflächen.
