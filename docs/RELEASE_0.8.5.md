# Release 0.8.5 / Backend 0.7.4 – Freigabeplan
Stand 25.12.2026. Entwurf, keine Freigabe.

## Ausgangslage
main 072896ec56291127dea2a229f8c34b217f98a033, Frontend 0.8.2, Backend 0.7.1. Zuletzt dokumentierte aktive Cloudflare-Version 67fa0b3f-4e3a-45dd-a0dc-7ae155fcaf44; vor Release im Dashboard erneut verifizieren. Entwicklungsstand 0.8.5/0.7.4, CI 31+14 bestanden, I08–I11 bestanden. PR-CI erneut erforderlich.

## Freigabegates
- Cloudflare Produktionsbuild muss versions upload (nicht deploy) verwenden; aktive Version, Secrets, Preview-Schutz und Rollback-Verfügbarkeit im Dashboard prüfen. Keine Secrets kopieren.
- GitHub Pages Veröffentlichungsquelle prüfen. Bei main-basierter automatischer Veröffentlichung darf der kombinierte PR NICHT einfach gemergt werden: Frontend verlangt exakt 0.7.4. Bevorzugt Backend-only Release-PR aus main mit worker-Dateien und Backend-Workflow, danach Backend aktivieren und altes Frontend testen; erst danach kombinierte PR neu vergleichen und Frontend veröffentlichen. Alternativ kontrollierte Pages-Veröffentlichung mit nachweisbarer Sperre. Keine Änderung der Veröffentlichungssettings ohne Freigabe.
- Legacy /rmv-journey ohne Token ist im neuen Worker vorhanden; tatsächliche Kompatibilität mit 0.8.2 per Smoke-Test nachweisen.
- PR-CI grün, keine unerwarteten Dateien, keine Zugangsdaten im Diff. Produktions-API bleibt öffentlich mit wildcard CORS; Preview Basic Auth ist kein Produktionsschutz. Rate limiting, Providerbedingungen und Quoten vor Freigabe bewerten. Token signiert, nicht verschlüsselt, 10 min replaybar; Schlüssel aus RMV_ACCESS_ID abgeleitet. Keine vollständige Sicherheitsabnahme.
- Timeout: Mock-Tests vorhanden, gezielte Browser-/Body-Timeout-Abnahme offen. Encoding: UTF-8 Header vorhanden, Rohantwort noch nicht live verifiziert. Performance: zwei Backend-Läufe derselben Version, kein belastbarer Vorher/Nachher-Vergleich. Keine separate Live-Verkehrszeit; zukünftige Verkehrslage nicht prognostiziert. Diese Risiken vor Freigabe ausdrücklich akzeptieren oder beheben.

## Reihenfolge (jeweils erst nach ausdrücklicher Freigabe)
1. Backend-only PR vorbereiten und CI prüfen; main/Pages bleiben funktional 0.8.2.
2. Backend-only PR mergen, Cloudflare Upload prüfen, neue Version über geschützte Preview testen, dann gezielt 100% aktivieren.
3. Produktions-health 0.7.4, alte Frontend 0.8.2 Abfrage, RMV Board/Legacy Detail, TomTom, Produktions-/app und /tests 404; bei Fehler stoppen.
4. Kombinierten PR erneut vergleichen, CI prüfen, Frontend 0.8.5 veröffentlichen; Cloudflare erneuten Upload nicht ungeprüft aktivieren.
5. Pages Version, heutige und künftige Verbindung, nicht erreichbare Verbindung, Token und Statistik prüfen; keine Geheimnisse in Logs. Release dokumentieren.

## Rollback
Bei Backend-Fehler vor Frontend-Veröffentlichung: Cloudflare auf verifizierte vorherige Version 0.7.1 zurück, health und 0.8.2 prüfen. Bei Fehler nach Frontend-Veröffentlichung: zuerst Pages auf vollständigen vorherigen index.html (Blob 979d953cc078267093c406a563608c2bcac442f7) per genehmigtem Revert/Release zurücksetzen, Veröffentlichung und Cache prüfen; danach bei Bedarf Backend auf vorherige Version zurück. Niemals Backend 0.7.1 unter aktivem Frontend 0.8.5 als dauerhaften Zustand belassen. Keine Force-Pushes. Reverts und Cloudflare-Versionen dokumentieren, automatische Builds beachten. Bei Sicherheitsvorfall sofort betroffenen Zugriff stoppen, auch wenn temporäre Nichtverfügbarkeit entsteht.
