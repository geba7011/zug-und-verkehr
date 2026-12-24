# Zug & Verkehr – Entwicklungsprotokoll

## 2026-12-24 – Backend v0.7.1 (Release-Kandidat)
- Ausgangspunkt: Frontend v0.8.2, Backend v0.7.0.
- DB OpenBoards vollständig archiviert; aktive DB-Endpunkte entfernt. RMV und TomTom bleiben erhalten.
- Original-Worker im Archiv; Frontend unverändert.
- Release-Branch: release/backend-0.7.1. Main und Cloudflare unverändert.
- Abnahme ausstehend: Syntax-/Laufzeittest, /health, RMV, TomTom, DB-Endpunkte HTTP 404, Frontend-Regression.
- Nächste Schritte: funktionale Stabilisierung v0.8.3, API-Sicherheit, zeitabhängige Verkehrsprognose.

## 2026-12-24 – Backend v0.7.1 (Produktivsetzung)
- PR #1 in main integriert; Merge cd1df3154b261c959de5971606b10125aecaf15f.
- GitHub Actions Backend-Checks erfolgreich (Run 51569996335); Cloudflare Build 63b671db erfolgreich.
- Cloudflare-Version 67fa0b3f-4e3a-45dd-a0dc-7ae155fcaf44 zunächst als Preview getestet, anschließend produktiv aktiviert. Vorherige Version cfa28a62 (v0.7.0) als Rollback verfügbar laut Deployment-Historie.
- Preview-Abnahme: Health, RMV Location, Departures, JourneyDetail, TomTom-Routing und entfernte DB-Endpunkte laut bisherigem Testverlauf erfolgreich. Produktiver Health Check meldet v0.7.1.
- Produktiver Integrationstest anhand Nutzer-Screenshots, Abruf 12:19:21: Frontend v0.8.2, Reisetag 25.12.2026, Wunschankunft 08:30, vier Verbindungen; RE4 08:01–08:23, Gleise 2/1, Autofahrt 22 min, 22,9 km, Puffer 5 min, Abfahrt 07:34. Störungsmeldung vorhanden, keine sichtbaren neuen Fehler. Smoke-Test bestanden; keine vollständige Regression.
- Offene Befunde: RMV-Encoding in API (Frontend-Beispiele korrekt), doppelte Störungsmeldung, fehlende separate Live-Verkehrszeit (0 min Verzögerung nicht als Nachweis freier Fahrt interpretieren), Feiertagslogik klären, doppelte Rohdaten im JourneyDetail. Keine Echtzeitprognose für getesteten Folgetag. Preview-Zugriffsschutz und reproduzierbare Wrangler-Version noch prüfen.
- Release v0.7.1 abgeschlossen; nächste Entwicklungsphase v0.8.3 funktionale Stabilisierung. Keine weiteren Laufzeitänderungen in diesem Dokumentationscommit.

## 2026-12-24 – Start v0.8.3 / Backend v0.7.2
- Implementierungsplan freigegeben; Branch release/frontend-0.8.3 von main erstellt. Keine Produktivsetzung ohne Freigabe.
- Erste Backend-Iteration: additive scheduledDate, realtimeDate, actualDate und cancellation-Felder; fehlende Werte bleiben null. Bestehende Felder bleiben erhalten.
- Automatisierter synthetischer JourneyDetail-Test für Mitternacht und explizite Ausfallflags ergänzt; CI auf release/** erweitert.
- Offene Punkte: RMV-Ausfallfeldsemantik anhand offizieller Dokumentation und realer Antworten verifizieren; fehlende Datumsfelder, DST, Dauerberechnung und Encoding weiter bearbeiten. Synthetische Fixtures belegen keine Provider-Semantik.
- CI-Ergebnis und Preview-Abnahme noch offen. Frontend unverändert.
