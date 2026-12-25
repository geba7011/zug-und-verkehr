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

### Backend 0.7.2 – zweite Iteration
- Vorheriger CI-Lauf 51581286837: completed/success.
- Kalenderdatum validiert; Abfahrtsmatching verlangt Datum und Uhrzeit. Dauer und Verspätung aus Berlin-Zeitpunkten statt Uhrzeitdifferenz. Fehlende oder mehrdeutige DST-Zeitpunkte bleiben null; gemischte Soll-/Prognose-Dauer möglich.
- Zeichenreparatur auf einzelne fehlerhafte Sequenzen begrenzt; Richtung ebenfalls normalisiert. Raw-Original bleibt unverändert.
- Referenz: https://www.vbb.de/fileadmin/user_upload/VBB/Dokumente/API-Datensaetze/hafas-api-dokumentation.pdf (2.45.0, Abschnitt 2.31); RMV 2.39.1 nicht identisch. cancelled am Board durch öffentliches VBB-XSD gestützt (https://github.com/derhuerst/vbb-hafas-docs/blob/master/vbb-hafas.xsd). depCancelled/arrCancelled nicht im PDF gefunden, bleiben vorläufig; keine Freigabe der Ausfalllogik ohne RMV-Nachweis. Fehlende Flags bleiben null.
- Neue Tests: Mitternacht, ungültiges Kalenderdatum, gemischtes Unicode, DST-Lücke/Mehrdeutigkeit, fehlendes Prognosedatum. CI der neuen Commits noch nicht bestätigt.
- Keine Produktivsetzung, kein Merge. Frontend unverändert.

### Backend 0.7.2 – Qualitätssicherung und Preview-Vorbereitung
- CI 51581519966, Job 159424880127: Syntax, 8/8 Node-Tests und TOML-Prüfung erfolgreich; 0 Fehler. Logs geprüft.
- Weitere Referenz: https://gist.github.com/derhuerst/77481f7a6115054f398799006c7062ef (öffentliches älteres VBB-XSD): cancelled, partCancelled, boarding/alighting, rtBoarding/rtAlighting. Keine verbindliche RMV-2.39.1-Spezifikation. depCancelled/arrCancelled bleiben unbestätigt.
- Commit d304e1b: partCancelled separat, Echtzeit-Ein-/Ausstiegsberechtigung vor Plan, ausdrücklich nicht nutzbare Endpunkte als explicitlyUnavailable. false bedeutet nur kein expliziter Ausschluss erkannt, keine Betriebsgarantie. Teilausfall allein ist kein Ausschluss. Commit 6942f42: acht Szenarien in zusätzlichem Test. Neuer CI-Nachweis offen.
- Preview-Abnahme: erst grünes CI, dann isolierter Cloudflare-Branch-Build ohne Produktionstraffic; vorhandene Produktionsversion 0.7.1 nicht umschalten. Preview-ID aus Build ermitteln. Tests: /health 0.7.2; /rmv-test Zeichen; /rmv-departures reale S1/RE; /rmv-journey mit Datum/Uhrzeit/Linie aus Board, Datum/Prognose/Flags und Rohdaten vergleichen; realen Ausfall/Haltausfall nach Möglichkeit prüfen; /tomtom-route; /departures 404; Produktions-/health weiterhin 0.7.1. Fehlender realer Ausfallnachweis bleibt Freigabeblocker für verbindliche Ausfalllogik. Preview-Zugriff und Secrets prüfen, keine Schlüssel protokollieren.
- Kein Merge, keine Produktivsetzung. Cloudflare-Preview noch nicht erzeugt.

### CI-Abnahme 0.7.2 – 24.12.2026
- Run 51581914377, Job 159425802532, Commit 6942f42: Logs geprüft, 9/9 Tests erfolgreich, 0 Fehler/Skip/Cancel; Syntax und TOML erfolgreich. Keine Codekorrektur erforderlich.
- Nicht blockierende CI-Warnungen: checkout/setup-node v4 (Node 20), punycode DEP0040; separat modernisieren.
- Preview-Verfahren anhand aktueller Cloudflare-Dokumentation geprüft: https://developers.cloudflare.com/workers/ci-cd/builds/build-branches/ und https://developers.cloudflare.com/workers/previews/compare-workflows/. Branch-isolierte Worker Previews mit npx wrangler preview bevorzugt; versions upload erzeugt dagegen Version URLs mit Produktionsressourcen. Bestehende Builds ggf. mit irreversibler Migration; vor Änderung Dashboard prüfen und Zustimmung einholen. main und Produktionskommando unverändert lassen. Preview-spezifische Runtime-Secrets und Zugriffsschutz vor Live-API-Tests prüfen. Noch kein Cloudflare-Build ausgelöst oder bestätigt. Fachlicher Ausfallnachweis offen.

### Cloudflare Preview – Build-Konfiguration
- Dashboard bestätigt separate Preview für release/frontend-0.8.3. Nutzer setzte Root directory auf worker und Include paths auf worker/**.
- Build-Log 24.12.2026 12:19 UTC: Wrangler 4.177.0 verlangt [previews]. Leerer Abschnitt in worker/wrangler.toml ergänzt (Commit b736bbf2eec4d1a7d885cdda6602d69bff2de5d8), ausschließlich Entwicklungsbranch. Kein JavaScript geändert.
- Neuer Build und CI noch zu bestätigen. Preview-Runtime-Secrets und Zugriffsschutz offen; keine Produktivsetzung oder Merge.

### 2026-12-24 – Backend v0.7.3 Preview-Zugriffsschutz
- Preview 460c01ae v0.7.2 Ready; P01 und P09 laut Nutzer-JSON bestanden (Produktion 0.7.1). Preview: https://release-frontend-0-8-3-zug-verkehr-api.77versichert-drehung.workers.dev. Zero Trust nicht aktiviert (Zahlungsmethode/Mehrverbrauch); Nutzer genehmigte Basic Auth.
- Worker a02ebc7: exakter Produktionshostname ausgenommen, alle anderen Hosts fail-closed vor Routing, HTTPS erforderlich, Basic Auth mit HMAC-SHA256 verify, Passwort mindestens 24 Zeichen, keine Credential-Logs, no-store und kein CORS für Preview. PREVIEW_AUTH_USER/PREVIEW_AUTH_PASSWORD ausschließlich als Preview-Runtime-Secrets. Keine RMV/TomTom-Secrets vor Live-Sicherheitsprüfung. Kein Rate-Limit; starkes zufälliges Passwort erforderlich. Cross-Origin-Frontend-Preview später gesondert planen; neue Produktionsdomains erfordern explizite Anpassung. Host-Isolation in Cloudflare live prüfen.
- Tests 3b2ff9c: neun bestehende Tests plus Auth-Szenarien (fehlende/falsche Credentials, malformed, OPTIONS, HTTP, Host-Suffix, upstream count, erlaubter Zugriff, CORS, DB 404, Produktion). CI und Cloudflare-Build noch zu bestätigen. Keine Produktivsetzung, kein Merge.

- CI-Abnahme v0.7.3: Run 51585400593, Job 159437427766, Logs geprüft: 10/10 bestanden, 0 fail/cancel/skip; Syntax und TOML erfolgreich. Live-Preview-Abnahme weiterhin offen.

- Live-Sicherheitsabnahme 24.12.2026: Preview-Builds db348c47 und 14418245 Ready. S01 Anmeldedialog ohne Credentials; S02 Benutzername als Variable, Passwort als verschlüsseltes Secret laut Screenshot; S03 falsche Credentials abgewiesen; S04 korrekte Credentials liefern Health v0.7.3; S05 Produktion liefert Health v0.7.1. Ergebnisse laut Nutzer-Tests. Grundlegende Sicherheitsabnahme bestanden; Persistenz bei Rebuild, Rate-Limiting, alternative Preview-Hosts und Frontend-CORS bleiben offen. RMV/TomTom-Live-Abnahme ausstehend. Kein Merge, keine Produktivsetzung.

### 2026-12-25 – Weitere Live-Abnahme v0.7.3
- P07 laut Nutzer-JSON erfolgreich: TomTom 22.935 m, 1247 s Fahrzeit, 1208 s ohne Verkehr, 0 s gemeldete Verzögerung, Live-/historische Fahrzeit null, trafficSections leer. Differenz 39 s; Live-Verkehrsqualität nicht nachgewiesen.
- P08 /departures liefert erwarteten Fehler Endpoint nicht gefunden, Version 0.7.3. Weitere archivierte Endpunkte in diesem Schritt nicht erneut einzeln geprüft.
- P09 produktiver Health Check meldet online, Version 0.7.1. Kein Merge, keine Produktivsetzung.
- Vor Freigabe alternative/ältere Preview-Hosts und Secret-Isolation prüfen; insbesondere frühere ungeschützte Preview-Versionen. Realer Ausfallnachweis, Frontend-CORS und Rebuild-Persistenz bleiben offen. P02–P06 hier nicht erneut bewertet.

### 2026-12-25 – Preview-Sicherheitsnachprüfung
- S06: alter Deployment-Host 460c01ae liefert laut Screenshot Health v0.7.2 ohne sichtbare Anmeldung. Nutzer löschte dieses Preview-Deployment über Dashboard. S07.1: danach Cloudflare 1101 (09:21:02 UTC), kein erfolgreicher Health Check; vollständige Deaktivierung nicht bewiesen.
- S07.2: aktuelle Branch-Preview Health v0.7.3; S07.3: Produktion Health v0.7.1. S08: erneuter Anmeldedialog laut Screenshot. S09.1/2: alternative Hosts 65c7153a und 225c4421 verlangen laut Nutzer beide Anmeldung. Nur Health getestet, keine Upstream-Aufrufe.
- Grundlegender Zugriffsschutz der getesteten aktuellen Preview-Hosts bestätigt. Vollständige Altversion-Deaktivierung, übrige Hosts (einschließlich älterer Produktions-Version-URLs), Secret-Isolation, Rate-Limiting, Rebuild-Persistenz und Frontend-CORS bleiben offen. Kein Merge, keine Produktivsetzung, keine Laufzeitänderung durch Dokumentationscommit.

### 2026-12-25 – Frontend v0.8.3 erste Implementierung
- index.html Commit 597660b71abc97ff5dbe8b74d532298f72ec7820: Berlin-Zeitstempel, konservative Abfahrt (Minimum Soll/Prognose), Ausschluss vergangener/nicht erreichbarer und explizit nicht nutzbarer Fahrten, Datum und Prognoseanzeige, Gleisänderung, identische Störungstexte, TomTom-Fallback, fehlende Verzögerung und 15-s-Timeout.
- Versionsguard verlangt Backend 0.7.3; API_BASE bleibt vorläufig Produktion, daher Branch-Frontend noch nicht live nutzbar. Authentifizierte Preview-Integration ohne eingebettete Credentials erforderlich. Keine Produktivsetzung, kein Merge. Syntax, automatisierte Tests und Browser-Abnahme offen. RMV-Feldsemantik, Kandidatenlimit, Mitternachtsabfragen und Teilfehler gesondert prüfen.

### 2026-12-25 – Frontend CI und geschützte Preview-Integration
- Frontend-Tests b2af360, Workflow 59e9b25; Run 51762856144 Job 160021891879: Logs geprüft, 15/15 bestanden, 0 Fehler/Skip/Cancel. Synthetische Logiktests, keine Browser-Abnahme.
- Worker 9bb7445: GET /app nur nach Preview-Authentifizierung; Produktionshost unverändert, /app dort 404. Eingebetteter Snapshot von index.html 597660b mit API_BASE=location.origin, no-store, CSP connect-src self, kein CORS. API-Version 0.7.3 unverändert. Snapshot-Duplikation vorläufig; Konsistenztest bdda0bd prüft HTML-Gleichheit, Auth und Header. Neue CI- und Cloudflare-Build-Abnahme ausstehend; Secrets-Persistenz erneut prüfen. Kein Merge, keine Produktivsetzung.


### 2026-12-25 – Integration v0.8.3 und Backend v0.7.4
- Preview-Rebuild 30b37eb4 Ready, Health 0.7.3 nach Anmeldung laut Nutzer. I02 /app sichtbar. I03 Montag 28.12. RE4 08:01–08:23, Abfahrt 07:35, 21+5 min; I04 Freitag S1 11:17–11:48, Abfahrt 10:51; I05 Wunsch 11:00 keine Empfehlung. I06 11:30 um 10:45 Fetch is aborted im integrierten Browser; I06.1 Safari 10:47:21 keine Empfehlung, plausibel, kein isolierter Nachweis der Erreichbarkeitsfilterung. F19 Ursache offen.
- F20 redundante Boards, F21 Vorfilterung, F22 Anzeige 5 von 12 ohne Hinweis, F23 ISO-Datum, F24 HTML-Snapshot-Duplikation, F25 fehlende Upstream-Timeouts.
- Backend 0.7.4 aae07c9: optionaler HMAC-signierter journeyToken aus ursprünglichem Board, 10 min Gültigkeit, Bindung an Datum/Uhrzeit/Linie, ungültige Tokens 400 ohne Upstream, bisheriger Pfad ohne Token erhalten. Signaturschlüssel aus RMV_ACCESS_ID mit Kontextpräfix; Token nicht verschlüsselt, keine Zugangsdaten enthalten. 6 s Deadline je Upstream inklusive JSON, 504 bei Timeout, 502 bei Transport/Parsing, keine rohen Exception-Texte. Kein Retry. Maximal theoretisch 25 statt 49 RMV-Aufrufe erst nach Frontend-Anpassung.
- Tests 144e617: Versionsassertionen, direkter Pfad, Manipulation, falscher Schlüssel, Ablauf, Parameterbindung, simulierte Timeout-/Transportfehler. CI und Live-Abnahme offen. Frontend 0.8.3 hat weiterhin strikten Backend-Guard 0.7.3; /app daher bis Anpassung nicht für Verbindungsprüfung geeignet. Keine Änderung an main, kein Merge, keine Produktivsetzung. Preview-Autobuild möglich.

- CI-Abnahme Backend 0.7.4: Run 51765760647, Job 160031206545, Logs geprüft: 13/13 bestanden, 0 Fehler/Skip/Cancel, Workflow erfolgreich. Timeout-Test simuliert Exception, keine reale 6-s-Wartezeit oder Live-RMV-Token-Abnahme. Cloudflare-Build und Live-Tests offen.

- Live B01 Health 0.7.4 online; B02 7/7 Tokens, RMV 10:51:32; B03 INVALID_JOURNEY_TOKEN, HTTP-Status live nicht separat erfasst. B04 manuelle URL fehlerhaft kopiert, Ergebnis nicht als Backend-Defekt bewertbar. Encoding weiterhin auffällig, auch Fehlertext; Ursache offen.
- Preview-Testwerkzeug 1.0.0 (17b9360), GET /tests nach bestehender Basic Auth, gleiche CSP/no-store wie /app, Produktion 404. B01–B05 sequenziell, Originaltoken direkt aus Board, Laufzeit inklusive JSON im Browser, 18 s Client-Deadline, kein Retry, keine Tokens oder Zugangsdaten im kopierbaren Protokoll. Kein S1-Kandidat: SKIP. Keine Messung einzelner Upstream-Aufrufe. Backend-Version bleibt 0.7.4, Frontend unverändert. Tests 10bf260 prüfen Zugriff, Header und Skriptsyntax; CI und Browser-Abnahme offen. Kein Merge/Produktivsetzung.

- CI Testwerkzeug: Run 51767566010, Job 160037035180, Logs geprüft: 14/14 bestanden, 0 Fehler/Skip/Cancel. Live-Protokoll vom Nutzer 2026-12-25 11:05:34 CET: B01 64 ms HTTP 200; B02 131 ms HTTP 200, 7/7 Tokens; B03 46 ms HTTP 400 INVALID_JOURNEY_TOKEN; B04 132 ms HTTP 200, S1 Hochheim 11:17 Gleis 2 -> Frankfurt Hbf tief 11:48 Gleis 102, Echtzeit 0 min, Route bestätigt; B05 515 ms HTTP 200, 1259 s Fahrzeit. Gesamt 892 ms, 5 PASS, 0 FAIL/SKIP. Preview-Testseite live funktionsfähig laut Nutzerprotokoll; Browsertyp nicht unabhängig bestätigt. Keine Live-Zählung der Upstream-Aufrufe, keine Vergleichsmessung zur alten Version. Encoding und Frontend-Integration 0.8.4 offen. Keine Produktivsetzung.

### 2026-12-25 – Frontend 0.8.4
- 2ab9940 Frontend: F19 15 s HTTP/30 s Gesamtbudget, AbortController, kein Retry; F20 Originaltoken und Backend-Guard 0.7.4; F21 konservativer Vorfilter, neueste zuerst; F22 5 von N; F23 deutsches Datum; F27 bei Detailfehlern, fehlenden Fahrtdaten oder Limit keine Empfehlung. F24 Snapshot weiterhin eingebettet, reproduzierbarer Generator 5e6c894 und CI-Prüfung edcee09 statt Modulumbau. F26 explizites JSON UTF-8 af31775, Live-Nachweis offen. Einzelcommits statt atomarem Commit wegen fehlender Tree-Metadaten im Connector. Backend 0.7.4 bleibt. CI Backend Run 51768157263 14/14; Frontend Run 51768175275 22/22, Logs geprüft, keine Fehler/Skip/Cancel. Zusätzlicher Generator-CI-Run 51768231777 bei Abfrage noch offen. Browser-End-to-End, Timeout-Live-Test und Performancevergleich offen. Keine Produktivsetzung.

### 2026-12-25 – I07 und Frontend 0.8.5 (F28)
- I07 Nutzerprotokoll 11:11:43: Preview 0.8.4, Montag 28.12. 08:30, 12 bestätigte Verbindungen, 5 angezeigt, 8 Detailfehler, 0 fehlende Fahrtdaten/Limit, TomTom 21 min, keine Empfehlung. Datumsformat und Sicherheitswarnung korrekt. Ursache im Code: HTTP 200 ohne journey bei fehlendem Frankfurt-Halt als Fehler klassifiziert. Ob alle acht Fälle so entstanden, noch nicht live bestätigt.
- eab289a: classifyDetail akzeptiert bestätigte Route; explizite Antwort mit Hochheim=true, Frankfurt=false und positiver Stopzahl als fachlicher Ausschluss; fehlender Hochheim-Halt, leere Stopliste und unbekannte Antwort bleiben Fehler. Suchstatistik zählt Detailprüfungen, Routenausschlüsse, sonstige Ausschlüsse, Duplikate, bestätigte Verbindungen, Fehler, fehlende Daten und Limit. 8107d79 Preview synchronisiert; Generator-CI zuvor 51768231777 wegen Snapshot-Format fehlgeschlagen, nun korrigiert. 78ce8d7 neun neue Tests. CI 51768661163 Job 160040527026: Generatorprüfung und 31/31 Frontend; CI 51768639028 Job 160040456613: 14/14 Backend; Logs geprüft, 0 Fehler/Skip/Cancel. Browser-End-to-End I08 und Cloudflare-Build offen. Backend bleibt 0.7.4. Keine Änderung an main, keine Produktivsetzung.

- I08 Live-Abnahme F28, Nutzerprotokoll 25.12.2026 11:14:52: Frontend 0.8.5, Montag 28.12. Wunsch 08:30, 21 Detailprüfungen = 8 ohne Frankfurt-Halt + 1 sonstiger fachlicher Ausschluss + 12 bestätigt, 0 Duplikate/technische Fehler/fehlende Fahrtdaten/Limit. 5 von 12 angezeigt. RE4 08:01 Gleis 2 -> 08:23 Gleis 1, Empfehlung 07:35 bei 21 min Auto + 5 min Puffer, 22,9 km, keine separate Live-Verkehrszeit. F28 Live-Test bestanden, Preview 0.8.5 erreichbar laut Nutzerprotokoll. Kein gemessener End-to-End-Zeitvergleich, keine isolierte Fehler-/Timeout-Abnahme, Encoding-Rohantwort offen. Keine Produktivsetzung.

- I09 Live-Test Nutzerprotokoll 25.12.2026 11:18:36: Frontend 0.8.5, heutige Wunsch-Ankunft 12:30, 5 Detailprüfungen = 2 ohne Frankfurt-Halt + 1 sonstiger Ausschluss + 2 bestätigt, 0 technische Fehler/Duplikate/fehlende Daten/Limit. RE4 12:01 Gleis 2 -> 12:23 Gleis 1a, S1 11:47 -> 12:18, beide laut RMV-Prognose pünktlich. Empfehlung 11:35 = 12:01 minus 21 min Auto minus 5 min Puffer, 22,9 km, keine separate Live-Verkehrszeit. I09 bestanden für dieses Szenario; tatsächliche Zugfahrt, Verspätungsfälle und Live-Straßenverkehr nicht unabhängig bestätigt. Keine Laufzeitmessung. Keine Codeänderung oder Produktivsetzung.

- I10 Live-Test Nutzerprotokoll 25.12.2026 11:19:38: Frontend 0.8.5, Wunsch-Ankunft heute 11:45, TomTom 21 min + 5 min Puffer, früheste erreichbare Abfahrt rechnerisch 11:45:38 zum angezeigten Abrufzeitpunkt. 0 Detailprüfungen, 0 bestätigte Verbindungen, 0 technische Fehler/fehlende Daten/Limit; korrekte Hinweismeldung, keine Empfehlung oder alten Ergebnisse. I10 bestanden für dieses Szenario. Keine unabhängige Messung der Upstream-Aufrufe oder Laufzeit. Keine Codeänderung/Produktivsetzung.

- I11 Live-Test Nutzerprotokoll 25.12.2026 11:20:50 CET, Tool 1.0.0, Backend 0.7.4: B01 69 ms HTTP200; B02 164 ms HTTP200, 7/7 Tokens; B03 74 ms HTTP400 INVALID_JOURNEY_TOKEN; B04 181 ms HTTP200 S1 11:47 Gleis2 -> 12:18 Gleis102, Echtzeit 0 min, Route bestätigt; B05 209 ms HTTP200, 1253 s Fahrzeit. Gesamt 699 ms, 5 PASS, 0 FAIL/SKIP. Gegenüber vorherigem Lauf 892 ms um 193 ms kürzer, keine kausale Performanceaussage (gleiche Version, externe Schwankungen). I08–I11 bestanden. Gezielte Timeout-/Encoding-Prüfung, vergleichende Performance und vollständige Release-Abnahme bleiben offen. Kartenintegration 0.9.0 als nächster vorgeschlagener Entwicklungsschritt, noch nicht implementiert. Keine Codeänderung/Produktivsetzung.

### 2026-12-25 – Release-Vorbereitung 0.8.5 / 0.7.4
- main 072896e, Entwicklungsbranch vor Release-Plan 49 voraus/0 zurück, 9 Dateien. Versionsguard 0.7.4 erfordert gestufte Veröffentlichung. Release-/Rollback-Plan docs/RELEASE_0.8.5.md (3407c47), Draft PR #2 erstellt, kein Merge. Backend-only PR bevorzugt, Pages-Quelle und Cloudflare-Upload/aktive Rollback-Version im Dashboard noch zu prüfen. Produktions-CORS öffentlich, Rate-Limit/Providerbedingungen, Timeout-/Encoding-/Performance-Abnahme offen. PR-CI erneut prüfen. Keine Produktivsetzung.
