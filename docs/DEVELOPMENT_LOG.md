# Zug & Verkehr – Entwicklungsprotokoll

## 2026-12-24 – Backend v0.7.1 (Release-Kandidat)
- Ausgangspunkt: Frontend v0.8.2, Backend v0.7.0.
- DB OpenBoards vollständig archiviert; aktive DB-Endpunkte entfernt. RMV und TomTom bleiben erhalten.
- Original-Worker im Archiv; Frontend unverändert.
- Release-Branch: release/backend-0.7.1. Main und Cloudflare unverändert.
- Abnahme ausstehend: Syntax-/Laufzeittest, /health, RMV, TomTom, DB-Endpunkte HTTP 404, Frontend-Regression.
- Nächste Schritte: funktionale Stabilisierung v0.8.3, API-Sicherheit, zeitabhängige Verkehrsprognose.
