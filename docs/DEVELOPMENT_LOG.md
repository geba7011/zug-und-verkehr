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

### 2026-12-25 – F30–F35 security acceptance (v1.2.0): NO-GO for merge pending remediation
Reviewed complete upload/validation workflows, guard, tests, package manifest, lock identity (390f90bce7cde9f799f99c7a29879c8ed32abd85), worker/config and main comparison (16 ahead, 0 behind, seven files, no app changes before this log). Prior CI 51773335564: 7 guard + 14 backend tests, npm audit zero known findings at scan time; not rerun in this review.
F34 screenshot evidence after reload: environment staged-worker-upload, reviewer geba7011, self-review allowed, wait timer off, admin bypass off, exact main branch only, zero tags; four environment secret names present and match workflow (CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN, PREVIEW_AUTH_USER, PREVIEW_AUTH_PASSWORD). Values not accessed or validated. No independent reviewer; runtime enforcement untested.
F35 screenshot/user confirmation: account token zug-verkehr-f30-upload, Individual Workers Editor scoped solely to zug-verkehr-api, start Dec 25, expiry Dec 26 2026 (intended noon CET, exact time not visible in summary), no IP filter for hosted runners. Official https://developers.cloudflare.com/workers/authorization/workers/ confirms Editor sufficient for version upload and also permits deployment/rollback; revoke after use, replace if expired. No live token test.
API review: https://developers.cloudflare.com/api/workers/deployments/methods/list/ confirms first deployment is active; guard checks expected version 67fa0b3f-4e3a-45dd-a0dc-7ae155fcaf44 at 100%, compares deployment IDs pre/post, rejects redirects and sanitizes errors. Not atomic, cannot prevent external changes, post-check not guaranteed on cancellation/timeout. Wrangler internal HTTP calls not traced. https://developers.cloudflare.com/workers/configuration/secrets/ documents preservation of secrets omitted from secrets-file; inheritance from latest version may differ from active version. RMV_ACCESS_ID and TOMTOM_API_KEY required by code, actual presence in newly uploaded version not proven; verify latest/base bindings before and exact new version bindings and functional preview after separately authorized upload. No secret values in log.
Merge blockers: upload job lacks lock SHA256 and fresh audit gate (validation only), no demonstrated required CI/main protection, no explicit version-ID capture and binding verification, no robust post-check on interruption. Confirm Cloudflare build watch paths and Pages effects before merge (automatic builds may create versions even without dispatch). Add checks/tests in separate authorized change, then review exact head and obtain explicit merge approval. No merge, upload, activation, secret access or Cloudflare API call performed. Documentation-only commit; existing validation may auto-run without secrets.

### 2026-12-25 – F36–F39 incremental hardening (1.3.0 candidate)
F36 implemented in 14080005: lock SHA256, npm ci, unchanged lock check and audit before credential-bearing step. F38 offline assertions expanded in 2eff1b61 (invalid deployment ID, missing versions, upload exit propagation); existing post-check handles nonzero Wrangler exit but not forced interruption. F37 version identification and binding checks remain unimplemented; no live API access. F39 branch protection and Cloudflare watch paths not independently verified; connector does not expose protection/ruleset or Cloudflare settings. CI requested by branch push; result not yet confirmed at documentation time. NO-GO for merge. No secrets used, no merge, no Cloudflare upload or activation requested or executed by assistant. Only workflow, tests and log changed.

### 2026-12-25 – F39 central CI / workflow v1.4.0 candidate
User screenshots 13:15 CET confirm protect-main created and Active, empty bypass list; earlier configuration screenshots show exact main target, restrict deletions, block force pushes, PR required, zero approvals (single developer), conversation resolution required. Required status checks deliberately not yet enabled; no independent approval or enforcement test. Existing environment settings unchanged.
Central CI implemented in 2e56990d: stable job central-ci, every PR targeting main without path filters, F30 branch push for bootstrap, read-only repository permission, no environment or secret references, pinned checkout/Node, YAML parse, guard tests, backend syntax/tests/config, lock hash/npm ci/audit and Wrangler help only; removed redundant lockfile artifact. Backend workflow a0f744fd retains release branch push checks except F30 branch, removes duplicate PR trigger. Frontend workflow absent on this branch; frontend release must integrate its tests into central gate before merging. Existing release branch pushes can still duplicate checks with subsequent PR events; intentional early feedback. No Cloudflare calls or upload commands executed by assistant; automatic Cloudflare watch paths not verified. CI 51783627455 and 51783641568 triggered, final results pending. NO-GO: required central-ci rule and PR enforcement not verified, F37 binding/version verification open, Cloudflare watch paths and live token permissions unverified. No merge, activation or secret use. Only workflow and documentation files changed.

- CI 51783641568 / job 160088623145 SUCCESS on a0f744fd; logs checked: 9/9 guard, 14/14 backend, zero failures/skips/cancellations in backend, lock hash OK, npm ci and audit passed (0 known vulnerabilities at scan time). Node20 action runtime forced to Node24 and punycode deprecation warnings remain. Subsequent commits documentation only; PR event and required status enforcement not yet tested. NO-GO unchanged.

### 2026-12-25 – Frontend 0.9.0-dev.1
- Branch release/frontend-0.9.0-map from production merge 993e7ff54e651ffbfde827525af9c51a27db9f38. Optional lazy Leaflet 1.9.4/OSM map using existing TomTom route.points, endpoint markers, bounds and error isolation. No backend changes. Historical fixture pinned to original blob instead of comparing evolving frontend. Geometry unit tests added. CDN CSS integrity, tile policy, account license, live geometry and iOS browser tests pending; no merge or deployment authorized. Traffic colors and exact parking coordinates deferred.

### 2026-12-25 – Map preview and dev.2
- dev.1 central CI success run 51807078275; Pages preview deployed commit ccd3ab8 at 19:31 CET, one static file. iPad screenshot confirms map, route, markers and attribution; user reports interaction/repeat test passes. dev.2 adds validated traffic overlays, route metrics, endpoint labels, reset and responsive height; three traffic tests added. Live traffic section mapping, browser failure tests, CSS integrity and license review pending. No production merge.

### 2026-12-25 – Map dev.3
- dev.2 central-ci and Pages checks successful at 5595114; screenshot confirms dev.2 labels, map and reset control; actual reset action and metrics not verified. dev.3 adds delay tooltips and preview-host-only maptest=1 synthetic traffic, independent of departure calculation; unknown severity violet. Two unit tests added. Origin label remains neutral for configurable origins; parking coordinates pending. No production merge. Real traffic data validation, license and CSS integrity pending.

- dev.3 acceptance: commit 314a88c central-ci run 51830588696 and Cloudflare Pages successful. User screenshot confirms orange/red simulated segments, simulation warning and unchanged displayed 21-minute route time; user subsequently confirms delay tooltips (2/5 min) and normal mode without simulation. Functional simulation acceptance PASS; actual traffic payload semantics, license, CSS integrity, failure tests and exact parking destination remain open. No production merge.

### 2026-12-25 – Map RC acceptance and failure test
- RC1: central CI 51831086973, 39/39 frontend tests; user screenshot 19:46 CET confirms normal map rendering after CSS SRI change. User explicitly chose to continue existing TomTom/OSM architecture despite unresolved licensing; permission not established. RC2 adds preview-host-only mapfail=1 injected exception before Leaflet loading, exercising map catch without modifying train or route calculation; fallback wording avoids implying a recommendation exists. Browser test pending; actual CDN timeout, tile failure and real traffic payload validation remain unverified. Parking optimization deferred. No production merge.

### 2026-12-25 – 0.9.0 final release preparation
- RC2 commit f9595d9: central CI run 51831871088 success; Cloudflare Pages success. User screenshot 19:50 CET confirms simulated map failure message, retained 22.9 km / 21 min, disabled reset; train results and departure recommendation outside screenshot. Empty map area remains cosmetic issue.
- Final candidate: version 0.9.0, removed mapfail/maptest hooks and simulatedTraffic helper, removed simulation-only unit test; expected 38 frontend tests. Actual map fallback and traffic rendering retained. No backend change intended. User chose to proceed with unresolved TomTom/OSM licensing; no permission established. Real traffic sections, actual CDN/tile failures and tile policy headers/cache remain unverified. Final CI and normal preview smoke test pending. No production merge authorized in this step.

### 0.9.1-dev.1 – interactive journey selection
- Production 0.9.0 merged as 178d81b; Pages run 51832425963 success; user map screenshot confirmed. Active Worker and real traffic overlays not independently verified.
- User authorized development of alternative journey selection. Reuse assessed leave timestamps and existing route; no extra API requests; preserve map DOM; disable selection for incomplete search or missing drive time. Expired selection shows refresh warning. Existing conservative min(planned,actual) rule retained. Tests added; browser and CI pending. Future traffic forecast 0.9.2, PWA 0.9.3 proposed.

### 0.9.1 – release preparation (2026-12-26)
- dev.1 commit 8758550: central-ci run 51920897100 passed 63/63 (9 guard, 14 backend, 40 frontend); npm audit 0 vulnerabilities; Pages preview 36d5d4aa successful.
- User iPad test: default RE4 08:01 -> leave 07:35; alternative S1 08:17 -> leave 07:51 with 21 min drive and 5 min buffer; selected state confirmed. User explicitly confirmed map stays open and recommendation updates on selection.
- Two provider timeouts at desired arrival 10:30; subsequent production 0.9.0 at 10:30 and preview at 09:30 both worked per user. Cause not confirmed; no backend logs reviewed. Track reliability and bounded retry evaluation separately, no timeout changes in this release.
- Final version 0.9.1 prepared; final CI and preview pending. No merge or production deployment authorized by this preparation. Backend unchanged.

### F30 staged upload for backend 0.7.5
- Candidate PR9 commit a2e6ab58a9cc7a39fd7cf3758a5688b7ed537730, central CI job 160540845845 passed 64 tests, audit clean.
- Dashboard 2026-12-26 09:59 CET confirms aa6aaad7 at 100%; ad33a5ef inactive main build. Pin upload source and worker blob; update expected active ID. No activation or merge authorized. Token validity and live provider checks pending.


## 2026-12-26 — 0.9.3-dev.1 Pendler-Cockpit
User GO: UX01–UX12, prominent departure, timeline, journey duration, arrival reserve, collapsible alternatives, selection synchronization, day-of-travel countdown, urgency, freshness, responsive layout, map preservation, fail-closed warnings. Frontend only; no merge or backend change. Countdown freshness threshold 5 minutes provisional; test and review pending. PWA deferred to 0.9.4.

### 0.9.3-dev.2
User screenshot confirms prominent 07:30 departure, RE4 08:01–08:23, 53 min total; requests stronger train emphasis. Added dedicated rail card with line, times, platforms, realtime status and duration; suppress redundant same-day dates. Added regression test. CI and visual acceptance pending.

User GO: separate duration and arrival reserve into responsive metric tiles, retaining values and accessible labels. Final CI and browser acceptance pending.

## 0.9.3 release preparation — 2026-12-26
Accepted preview commit 55b39c4, CI and Pages PASS. T01–T04 PASS (screenshots, selected S1 and RE4, 5/15 min buffer); T05 PASS by user confirmation; T07 visible iPhone and iPad landscape layout PASS. T06 partial: automated countdown tests pass, pre-travel message confirmed, actual travel-day countdown and browser warning/expiry states outstanding. See PR18 comment 8098611476 for evidence and limitations. Final version label only changed in index.html. No backend changes, no merge authorized. Final CI and explicit production decision pending. Previous 0.9.2 release: PR17 merged e39c615, Pages success; backend 0.7.6 activated version 0e8c9a0d per earlier dashboard evidence; current deployment not independently reverified. Obsolete PR cleanup and temporary token revocation not confirmed.

## 0.9.4 — Rückfahrtintegration (2026-12-26)
User GO: R01–R13 as agreed, direction toggle, now-home and planned return, earliest predicted home arrival, alternative selection, route map, countdown, independent settings, preserve outbound. Provisional defaults Frankfurt access 10 min, Hochheim transfer 5 min. U5 integration backlog B01 only; later replace access buffer with transit itinerary and connection validation. No new provider planned; RMV U5 live coverage and quota not verified. Architecture review before implementation: verify reverse station IDs including Hbf tief, signed journey direction, departure-based reverse TomTom routing, time validation and forecast completeness. Preserve existing endpoint defaults and production 0.9.3/backend 0.7.6. PWA moved to 0.9.5. No deployment or merge authorized. 0.9.3 production evidence PR18 comment 8098778994; live countdown outstanding.


### 2026-12-26 — F46 return diagnostics and candidate integrity (dev.2)
- D01/D02 live one-minute boards returned the same six journey references across Frankfurt main/deep stations; actual stopExtId differed from queried station for some entries. No S1/RE4/RE14 in these samples. Root cause of full return failure not yet proven.
- Return tokens now bind actual allowed boarding stop; frontend uses that stop and deduplicates before detail cap. Both board queries retained pending coverage proof. Board count >=100 and malformed boards fail closed.
- summary=true provides compact diagnostics; failure UI includes candidate/duplicate/detail/forecast counts. Provider-side product filtering remains open.
- Frontend 0.9.4-dev.2, backend 0.7.7-dev.2, wire 0.7.4. Preview snapshot synchronized. Added backend and frontend regression cases; CI and live acceptance pending. NO-GO for merge or production activation.


### F47 — dev.3
Live dev.2 T04 failed both board calls; compact summary on 28 Dec 21:00 returned 102 raw, 2 S1, cap true. Exact full-call failure unknown. Added compact signed relevant-only return boards, raw cap metadata, 30-minute windows per station with bounded recursive splitting down to 7/8 minutes, station-specific errors and regression tests. Provider-side product mask not verified or enabled. Existing outbound unchanged except compatible release label. CI and live acceptance pending; no merge or upload.


### F48 — dev.4
Dev.3 preview 503b4894: T03 success 20:12 S1, home 21:06; six boards 517 raw/14 relevant/7 duplicates. T04 planned 28 Dec 21:12 home 22:06; T05 15 min transition car 21:55 home 22:16; T06 alternative 20:42 home 21:35. T07 map direction correct but 21 min vs card 20 min; both used ceil, root cause not established. Dev.4 shared route presentation, reset map metadata, guard stale tile callbacks, highlight selected alternative, Hochheim marker, future countdown and access cutoff also for planned trips. Unit tests added; actual DOM switching and live regression still pending. No production activation.


## F49 – Browser regression / F50 – Release compatibility (2026-12-26)
- F49 PASS: commit 25fd07f1588e58c5a6213e4ba62cc2d9190b8f4d, Chromium job 160826712973; central-ci and Pages PASS. Controlled 21/20/21 minute selection, home arrival, map summary, aria-pressed and no additional API requests. Earlier failures were runner compatibility and collapsed alternatives in the test. No live Safari/tile rendering evidence; observed one-minute discrepancy not reproduced.
- F50 OPEN: main frontend 0.9.3 applyForecast requires backendRelease 0.7.6; dev.4 accepts 0.7.6 and 0.7.7-dev.4. Wire version remains 0.7.4. Backend-first activation breaks old clients' forecast validation. Proposed explicit opt-in release negotiation for outbound forecasts, preserving legacy metadata for old clients; verify contract and regression before release. No production activation or merge authorized by this preparation step.


## F53 – 0.9.4.1 (26.12.2026)
- Frontend-only return card: prominent line, times, platforms, train duration, transfer and home arrival; compact alternatives and midnight dates.
- Backend 0.7.7 / wire 0.7.4 unchanged; embedded Worker preview remains 0.9.4 intentionally.
- PR #26: central CI 19 backend + 80 frontend tests passed; Chromium selection/map summary and 320/375/430/768 px checks passed; Pages preview deployed.
- Live preview first attempt timed out on all six boards; production succeeded one minute later. API base and request logic identical. Retry succeeded at 23:52 CET; root cause unconfirmed.
- User accepted iPhone screenshot: S1 17:12 Frankfurt Hbf tief platform 103, Hochheim 17:40 platform 1, car 17:45, home 18:09, total 57 min. Native iPad and live alternative switching not independently checked in this release.
- User authorized frontend publication; no Worker activation. Final production verification pending.


## 2026-12-28 — F55 subway integration
- F54 live evidence: PR #27 comment 8153900792; two U4 samples passed; U5 live skipped per user-reported timetable change.
- F55 dev1 PR #30, commit f522170: Central CI run 52318737426 SUCCESS (12 guard, 20 backend, 80 frontend tests; zero failures; npm audit zero vulnerabilities). Browser job 161807699714 SUCCESS in run 52318737339.
- F55.4 commits 00df4c7 and ed7799d: pure return-chain optimizer and mocked tests; rank by earliest home arrival, conservative departure cutoff, transfer buffer, dynamic U4/U5, deduplication and incomplete flag. Default transfer 10 min pending UI confirmation. Integration into frontend and live validation pending; CI for new commits pending. No merge/upload/deployment authorized. Production NO-GO.

- F55.4 acceptance: PR #30 comment 8154099249, commit abae89e, 113/113 CI and browser PASS. GO F55.5.
- F55.5 0.9.6-dev1: commits ed1df4f and 3f79831. Authenticated /app-f55 isolated from legacy /app and production index. Return uses subway endpoint, configurable Hbf transfer (default 10 min), rail details and road forecasts, optimizer, subway cutoff countdown. Static HTML and script syntax tests added; integrated browser and live tests pending. Search/forecast caps remain; incomplete results must not be presented as globally optimal. No merge, upload or deployment authorized.


### F56 — 0.9.6-dev3 (2026-12-28)
Live defect: RE14 20:38/home 21:24 four times, S1 20:42/home 21:36 at least twice. Deduplicate by rail line and scheduled departure/arrival date/time (actual timestamps fallback), retain first ranked chain (earliest home, latest safe feeder cutoff). Show subway departure in alternatives; clarify missing realtime. Existing selection restarts countdown; browser regression now asserts it for both alternatives. Production index and outbound logic unchanged. CI pending; no merge/upload/deploy. Schedule identity fallback may conflate distinct trains with identical line and scheduled stop times; live verification required.


### F56.1 — 0.9.6-dev4 (2026-12-28)
Shared railIdentity used before TomTom forecasts and in final chain grouping; includes normalized operator, productNumber, rmvMatchId, line and scheduled stop dates/times, actual timestamp fallback. Conservative exact composite: differing or missing identifiers may retain duplicate records; identical absent identifiers and schedules cannot distinguish truly different trains. No claim that RMV matchId alone is unique. Added collision, missing-ID, date and realtime tests and browser same-time distinct train fixture. Outbound unchanged; no merge/sync/upload/deploy. CI pending.

## F57 / 0.9.6-dev5 (2026-12-28)
F56.4 observed duplicate correction PASS; late feeder coverage defect confirmed. Initial 30-minute subway query retained; after rail detail validation and identity deduplication, calculate additional overlapping 30-minute windows (29-minute stride) through latest rail cutoff minus transfer. Max four extra windows, concurrency two, existing 30s overall/15s HTTP/6s upstream limits. Existing endpoint max 24 details per window: theoretical subway upstream ceiling 125 calls across five windows, not a measured quota; provider effective cap remains unverified. Reject incomplete extra windows; deduplicate feeder schedule keys; forecast only feasible rails, retain existing rail identity and optimizer. Unit and browser tests cover late feeder, bounded horizon, midnight arithmetic, incomplete extra coverage. No outbound changes intended. CI and live validation pending; production NO-GO. No merge/upload/deployment.

F57 QA: initial Central CI #127 PASS (25 backend, 80 frontend); browser #40 FAIL at late alternative innerText while collapsed (empty string), F49 PASS. Changed assertion to textContent and corrected late S1 fixture identity. Based on F54 observed 50 raw rows, request maxJourneys=50 and conservatively reject rawCount>=50, independently of 24 detail cap. This is a local safety ceiling, not verified provider quota. Conflicting overlapping feeder actual times now fail closed. Worst-case subway requests remain 125, provider quota and actual latency not independently verified; no upload or production approval. Final CI pending.

F57 QA follow-up: commit 7fc90bc3 Central CI #131 and browser #44 SUCCESS (25 backend, 80 frontend; F49 and integrated return chain PASS). RMV published terms section 5b: 600 individual queries/hour, 5000/day (https://www.rmv.de/s/zh-cn/rmv-open-data/terms-of-use); account-specific remaining quota unknown. Added request-local promise reuse by exact journey reference and date, retaining row-specific checks and cap, diagnostic detailRequests. Regression checks 24 identical rows use one detail call plus board. Worst-case 125 unchanged for distinct references; no claim of guaranteed reduction. Provider product filter and cross-window reuse require further validation; no persistent cache. Final CI for new changes pending. No merge/upload/deployment.

F57 targeted detail QA: latest Central CI #133 success; browser #46 status checked separately. Safe branch-and-bound per rail requires a proven upper bound on the conservative departure cutoff from board data, plus reliable identity and complete board coverage. No verified RMV contract establishes board/detail consistency; therefore do not prune distinct candidates by board timestamps or direction. Implemented fail-fast on already incomplete raw/detail-capped boards before any detail requests (zero vs up to 24); existing frontend rejects these responses, so no successful search coverage lost. Regression asserts zero detail calls on both caps. Worst-case complete distinct-reference search still 125; targeted per-rail optimization not implemented pending provider evidence. No merge/upload/deployment.
