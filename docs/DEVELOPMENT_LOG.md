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

### 2026-12-25 – F29 gestufter Backend-Release
- PR #3 CI 51770804884: 13/14, Preview-Snapshot-Vergleich gegen absichtlich unverändertes index.html 0.8.2 fehlgeschlagen. Korrektur: worker/fixtures/preview-0.8.5.txt exakt aus getestetem Frontend (Blob 74c1cb72b608ed866fd2d8b2810f1a8399d8e1b1); Test liest diese Referenz statt index.html. Alle Auth-/Header-/Gleichheitsassertions unverändert. HTML-Zwischenfixture entfernt, Textdatei verhindert reguläre HTML-Ausführung über Pages. Worker-Blob c74ba5daa44c86f62634ac869b0a263604b26848 und produktives index.html 979d953cc078267093c406a563608c2bcac442f7 unverändert. CI 51771068119 gestartet, Ergebnis noch offen. Fixture beim Frontend-Release entfernen und ursprünglichen Snapshot-Vergleich wiederherstellen. Kein Merge/Deployment.

- F29 CI 51771068119 / Job 160048297795 erfolgreich, Log geprüft: Test 11 bestanden, 14/14, 0 fail/skip/cancel. Nur Dokumentation nach getesteter Codeversion geändert. Kein Merge/Deployment.

### F30 – 2026-12-25
PR #3 merged 732c6c29; Cloudflare dcfdc6cb Ready, 67fa0b3f active 100%. Version preview login fails; Production lacks both PREVIEW_AUTH secrets, Previews Base and backend branch empty, frontend branch has four secrets. Manual upload-only workflow prepared on separate branch, main-only dispatch after separately approved merge, pinned source and Wrangler, environment secrets. Cloudflare Editor on existing worker (legacy Workers Scripts Edit if necessary); permission also allows deployment, revoke short-lived token after use. Restrict GitHub environment to main; no credentials in repository. Existing RMV/TomTom secrets preserved per docs, verify live. No upload or activation; F30 open. Validate workflow and dependency availability before execution; verify active deployment before/after, test new version and separately approve activation. Do not populate Previews Base indiscriminately (older branches).

- F30 static validation: fetched workflow blob 46bc785f8a3ed81d3f31d3f43585adf86c54ff9a and pinned release source. 12 structural checks pass (initial manual-trigger regex missing multiline flag corrected; no workflow defect). F31 Node version unpinned; F32 npm transitive dependencies not locked; F33 no active deployment pre/post check; F34 environment restrictions not configured; F35 Cloudflare token permits activation as well as upload. Static checks only, no YAML/actionlint or runner execution, no npm installation, no live permission or secret preservation verification. Recommend separate credential-free validation workflow, pinned Node and lockfile, read-only deployment checks before/after, short-lived scoped token and main-only environment. No upload, merge, activation or secrets configured. F30 remains open.

### F31–F35 hardening / workflow v1.1.0
Added pinned Node, exact Wrangler package manifest, mandatory committed lockfile for actual upload, separate credential-free CI with lockfile artifact generation, pinned source checkout and deployment guard (GET only; expected full 67fa0b3f UUID at 100%; compare deployment IDs before/after even on upload failure). First CI 51772896048: YAML parse, 7 guard tests and 14 backend tests passed; overall FAILED because Wrangler 4.177.0 requires Node >=22.19.0. Corrected both workflows to 22.22.0 and strict engine check; rerun triggered f523e4dc. Lockfile not yet committed; upload intentionally blocked. F34 main-only environment restriction and F35 short-lived individual worker editor token remain manual prerequisites; token also permits deploy, guard detects rather than prevents external changes, no automatic rollback. No secrets configured, no upload, no merge, no activation. Validation uses npm network but no Cloudflare credentials or upload. Pinned action runtime deprecation warning remains. Review actual lockfile and rerun before release.

### F32 – original lockfile import / validation v1.2.0
Prior CI 51773011571 passed 7 guard and 14 backend tests, Node 22.22.0 / Wrangler 4.177.0. Original artifact lockfile imported in 7f4098c6; 52003 bytes, 102 entries, Git blob 390f90bce7cde9f799f99c7a29879c8ed32abd85 verified against local original, SHA256 e896fbde3a7bb05e7460152665ec4337b602beff7b1f1754ba958a642508333d. Validation commit 58037faa now requires original hash, npm ci with strict engines, no lockfile modifications, npm audit --audit-level=low (no auto-fix). Final CI/audit result pending. No secrets, merge, Cloudflare upload or activation. F34/F35 manual prerequisites remain.

- Final CI 51773335564 / job 160055726003 SUCCESS, logs checked: 7/7 guard, 14/14 backend, zero failures/skips/cancellations, original SHA256 OK, npm ci and unchanged lockfile check passed, npm audit --audit-level=low reports found 0 vulnerabilities at scan time. Deprecation warnings punycode, url.parse and Node20 action runtime forced to Node24 remain; no claim of absence of unknown vulnerabilities. F32 validated. F34/F35 and actual upload/secret preservation remain open. No secrets, merge, Cloudflare upload or activation. Only documentation changed after tested workflow commit.
