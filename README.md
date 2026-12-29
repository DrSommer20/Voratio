# Voratio

Web-App für Kühlschrank und Küchenvorrat, mit Rezepten und Essensplänen von Claude und Blick auf die Kalorien.

- **Vorrat:** Einkauf per Barcode scannen (Live-Kamera, Foto oder Nummer eintippen) oder von Hand eintragen, etwa bei Obst und Gemüse. Mit Menge, Ort und Haltbarkeit.
- **Entnehmen:** Artikel antippen oder scannen, Menge wählen, Kalorien landen im Tagebuch.
- **Rezepte:** Claude schlägt Gerichte aus dem vor, was da ist, und verbraucht zuerst, was bald abläuft. Grenzen für Kalorien und Zeit sind möglich.
- **Essensplan:** bis zu 7 Tage passend zum Kalorienziel. Fehlende Zutaten kommen auf die Einkaufsliste.
- **Kalorien:** „Gekocht“ zieht die Zutaten vom Vorrat ab und trägt deine Portion in den Tag ein.

## Starten

Benötigt [Node.js](https://nodejs.org) ab Version 22.18.

```bash
npm install
cp .env.example .env
ant auth login   # oder ANTHROPIC_API_KEY in .env setzen, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
npm start
```

Danach http://localhost:3000 öffnen. Vorrat, Einkaufsliste und Kalorien funktionieren auch ohne Claude-Zugang.

## Auf dem Handy

Handy und Rechner müssen im selben WLAN sein.

1. In `.env` `HOST=0.0.0.0` und ein `APP_PASSWORD` setzen.
2. Einmal `npm run cert` ausführen. Browser geben die Kamera nur über HTTPS frei. Ändert sich die IP-Adresse des Rechners, den Befehl wiederholen.
3. `npm start` und die angezeigte `https://…`-Adresse am Handy öffnen. Die Warnung zum selbst erstellten Zertifikat einmal bestätigen. Der Benutzername ist beliebig.
4. Über „Zum Home-Bildschirm“ ablegen.

Die App ist für das Heimnetz gedacht. Bitte nicht ungeschützt ins Internet stellen.

## Auf einem Server mit Docker

Benötigt Docker mit Compose. `192.168.1.10` steht für die Adresse deines Servers.

```bash
cp .env.example .env     # APP_PASSWORD und ANTHROPIC_API_KEY eintragen
docker compose build
docker compose run --rm voratio node scripts/cert.ts 192.168.1.10
docker compose up -d
```

Danach `https://192.168.1.10:3000` öffnen. Mehrere Adressen oder Namen lassen sich mit Leerzeichen getrennt angeben. Ein anderer Port: `VORATIO_PORT=8443` in die `.env`.

Läuft auf dem Server schon ein Reverse-Proxy mit eigenem Zertifikat (Caddy, Traefik, Nginx), den `cert.ts`-Schritt weglassen und den Proxy auf Port 3000 zeigen lassen. Für unterwegs am besten ein VPN wie Tailscale oder WireGuard nutzen, statt den Port ins Internet zu öffnen.

- Aktualisieren: `git pull && docker compose up -d --build`
- Backup: `docker compose stop && docker compose cp voratio:/app/data ./voratio-backup && docker compose start`

Die Daten liegen im Volume `voratio-data`. `docker compose down -v` löscht sie.

## Gut zu wissen

- Haltbarkeitsdaten stehen nicht im Barcode und müssen eingetragen werden.
- Produktdaten kommen von [Open Food Facts](https://world.openfoodfacts.org) (ODbL). Korrigierte oder unbekannte Produkte merkt sich Voratio lokal.
- Kalorien von der Packung gehen vor. Alle anderen Nährwerte schätzt Claude. Bei Allergien Zutaten immer selbst prüfen.
- An Claude gehen bei einer Anfrage Vorrat, Ernährungsvorgaben, Kalorienziel und Wunsch. Das Standardmodell `claude-opus-5-6` setzt 30 Tage Datenaufbewahrung bei Anthropic voraus. Mit `VORATIO_MODEL` lässt sich ein anderes Modell wählen.
- Alle Daten liegen in `data/voratio.db`. Für ein Backup (ohne Docker) die App beenden und den Ordner `data` kopieren.

## Entwicklung

`npm run dev`, `npm test`, `npm run typecheck`. Server in `server/` (Express, SQLite), Oberfläche in `public/` ohne Build-Schritt.
