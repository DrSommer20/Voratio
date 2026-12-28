import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { networkInterfaces } from "node:os";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.ts";
import { openDb } from "./db.ts";

const data = (f: string) => fileURLToPath(new URL(`../data/${f}`, import.meta.url));
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || "127.0.0.1";
const password = process.env.APP_PASSWORD || undefined;
const local = ["127.0.0.1", "localhost", "::1"].includes(host);

if (!local && !password) {
  console.error("Für den Zugriff aus dem Netzwerk (HOST) muss APP_PASSWORD gesetzt sein: Sonst kann jeder im WLAN deinen API-Key mitbenutzen.");
  process.exit(1);
}

const app = createApp(openDb(process.env.DB_PATH || data("voratio.db")), password);
const tls = existsSync(data("cert.pem")) && existsSync(data("key.pem"));
const server = tls
  ? https.createServer({ cert: readFileSync(data("cert.pem")), key: readFileSync(data("key.pem")) }, app)
  : http.createServer(app);

server.listen(port, host, () => {
  const names = ["localhost"];
  if (!local) for (const n of Object.values(networkInterfaces()).flat()) if (n && n.family === "IPv4" && !n.internal) names.push(n.address);
  console.log("Voratio läuft:");
  for (const n of names) console.log(`  ${tls ? "https" : "http"}://${n}:${port}`);
  if (!local && !tls) console.log("Hinweis: Ohne HTTPS gibt der Browser die Live-Kamera am Handy nicht frei. Einmal 'npm run cert' ausführen.");
});
