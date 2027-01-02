# F70 – Push-Test 0.1.0
31.12.2026. Isolierter Machbarkeitsprototyp, keine Produktionsintegration.
Ein einzelnes Testgerät, ein ausstehender Alarm. Neue Planung ersetzt alte; Löschen entfernt ausstehenden Alarm. Bereits begonnener Versand kann nicht zurückgerufen werden. At-most-once Versandversuch; keine Zustellgarantie.
## Offline
Node 22: npm test (keine Abhängigkeiten für Logiktests). npm install und npx wrangler deploy --dry-run erst in freigegebener Build-Umgebung; kein Deployment in F70-Entwicklungsfreigabe. Lockfile und Bundle-Kompatibilität noch zu prüfen.
## Spätere Einrichtung (separate Freigabe)
Separater Worker zug-verkehr-push-test. Eigene VAPID-Schlüssel mit web-push generate-vapid-keys erzeugen. TEST_USER, TEST_PASSWORD, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT als Worker-Secrets setzen. Keine produktiven Secrets übernehmen. Apple-Endpunkte ausschließlich; keine RMV/TomTom-Aufrufe. HTTPS und Home-Bildschirm-App auf iOS >=16.4 erforderlich.
## Abnahme
Berechtigung, sofort, verzögert offen, andere App, Sperrbildschirm, ändern, löschen, keine Duplikate. Zeitabweichung dokumentieren. Alle Gerätetests offen. Basic-Auth und Service-Worker-Registrierung auf iOS sowie web-push/nodejs_compat müssen praktisch validiert werden. Kein automatischer Versandretry. Keine produktive Nutzung.
## Entwicklungsprotokoll
F70: isolierter Quellcode, eigene Worker-Konfiguration, fünf Logiktests. Kein Merge oder Deployment. Tests nicht als bestanden markieren, bevor sie ausgeführt wurden.

## F71 – Build-Nachweis (31.12.2026)
GitHub Actions Run 52962723931, Job 163979280227, Commit 634b7a9: npm install, npm test, Syntaxprüfung, Wrangler Dry-Run und Artefakt-Upload erfolgreich laut Jobstatus. Lockfile-Artefakt 18328582445 heruntergeladen; Übernahme noch offen. Alarm-Laufzeit und iOS-Zustellung nicht nachgewiesen. Kein Deployment freigegeben. F72 ausschließlich separater Worker mit eigenen Secrets.

## F71 – Protokollprüfung 02.01.2027
Run 52963088050, Job 163980471392, Commit 2546176: Originalprotokoll geprüft, 11 Tests, 11 bestanden, 0 fehlgeschlagen. Wrangler meldet --dry-run: exiting now. Alarmtests verwenden simulierten Speicher und Push-Versand; echte Durable-Object-Laufzeit und iOS-Zustellung bleiben offen. Lockfile noch nicht eingecheckt. F72 erfordert gesonderte Deployment-Freigabe, separaten Worker zug-verkehr-push-test und eigene TEST_USER, TEST_PASSWORD, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT. Keine Produktionsänderungen.

## F71 Abschluss
Run 53280140632 erfolgreich; package-lock.json im Entwicklungsbranch verifiziert (Blob cc5c1a4a86e14b009158a4828261c58392aed706). npm ci, Tests und Dry-Run laut Workflow erfolgreich. F71 Offline-Prüfung abgeschlossen. F72: isoliertes Test-Deployment erst nach ausdrücklicher Freigabe. Echte Durable-Object-Laufzeit, Web-Push-Kompatibilität und iOS-Zustellung sind Gegenstand der praktischen Tests. Kein Produktionsdeployment.

## F72/F73 – Praxisnachweis 02.01.2027
F72: Run 53284870167, Commit 00fd495, 11/11 Tests, Deployment zug-verkehr-push-test, Worker-Version 032fe077-4c52-4126-a52e-05449d61aa6a. main unverändert bei Prüfung nach Deployment. F73.1: iPhone-Web-App zeigt um 11:38 Push aktiviert. F73.2: 60-Sekunden-Test, Nutzer-Screenshot um 11:40 zeigt Sperrbildschirm-Benachrichtigung 'Test-Erinnerung: Jetzt aufbrechen!' von F70 Push-Test. Zustellung PASS; exakte Latenz, Ton, Wiederholbarkeit, Änderung und Löschung noch nicht gemessen. Keine Integration in 0.9.6. Preview-URLs laut Deployment-Warnung standardmäßig aktiviert; später prüfen.

F73.3 – 02.01.2027, 11:44 Uhr: weiterer Nutzer-Screenshot zeigt Push-Banner bei entsperrtem iPhone; Nutzer bestätigt hörbaren Benachrichtigungston. Banner und Ton PASS für diesen Versuch. Andere aktive App nicht eindeutig identifiziert; exakte Latenz und Fokus-Modi nicht geprüft. Änderung und Löschung offen.

F73.4 – 02.01.2027: iOS standalone app displays Authentication required at 11:46; closing and reopening reproduces issue per user. Worker source confirms Basic Auth on all requests. Exact client-side credential-loss cause unverified. Reminder replacement test blocked, not failed. Proposed F74: form login and authenticated cookie session, preserve push subscription and existing secrets. No implementation or deployment in this documentation commit.

F74: 0.1.1 form login, HMAC-signed seven-day HttpOnly Secure SameSite=Strict cookie, same-origin login, API 401 redirect. Existing push subscription and alarm logic unchanged. Test deployment gated by npm test and dry-run. No production changes. Device retest pending. Password must be strong; no dedicated login rate limiter in this prototype.

F74 acceptance 02.01.2027: offline validation run 53286884394 and isolated deployment run 53286884357 succeeded for b851285. Screenshot 11:52 confirms standalone UI 0.1.1; user confirms successful reopening after requested close/lock test. Session persistence PASS for this scenario; seven-day expiry and push delivery after upgrade not yet verified on device. F73.4 replacement and cancellation remain open. Documentation only.

F73.4 retest 02.01.2027: screenshot at 12:00 shows F70 notification on locked iPhone after upgrade to 0.1.1; user reports success. Post-upgrade push delivery PASS. Suppression of original alarm and exactly one delivery at revised deadline awaiting explicit confirmation. Documentation only.

F73.4: user confirms delivery after the revised two-minute interval in response to the replacement test question. Replacement timing PASS by user report; absence of a second notification inferred from conversational context, not independently measured. Exact latency unmeasured. Cancellation test next. Documentation only.

F73.5 – 02.01.2027: user confirms successful cancellation test (schedule 60 seconds, cancel after approximately 10 seconds, lock and observe for two minutes). PASS by user report. F70–F74 core feasibility accepted for planning 0.9.7 integration, not production release approval. Exact latency, long-term session expiry, focus modes, explicit other-app identification, and broader reliability remain unverified. No production changes or deployment in this documentation commit.
