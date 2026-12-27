# Herkunft von /impeccable

- Quelle: https://github.com/pbakaus/impeccable
- Fester Stand: Commit `6e7765487e0753ba4ac7fd9cd8af6b6086e7d78a` (27.12.2026), Skill-Version 4.13.21
- Lizenz: Apache 2.0 (siehe `LICENSE`)
- Übernommen: `SKILL.md` (mit einem zusätzlichen Hinweis unter „Setup“) und `reference/`
- Bewusst weggelassen:
  - `scripts/` (Launcher, der beim ersten Start eine Programmdatei aus dem Internet lädt, sowie Browser-Skripte für `live`)
  - `.claude/settings.json` mit den Hooks (automatische Prüfung von UI-Dateien bei jeder Änderung und am Ende der Sitzung)
- Folge: Die Befehle als Anleitung (polish, critique, layout, typeset …) funktionieren. Nicht verfügbar: automatischer Design-Detektor, `impeccable shot`, `live`, `hooks`, Selbst-Update.
- Aktualisieren: Ordner manuell aus dem Ursprungsrepository neu übernehmen und diesen Stand hier anpassen.
