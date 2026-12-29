// Erzeugt ein selbstsigniertes Zertifikat für localhost und die übergebenen Adressen
// (npm run cert -- 192.168.1.10 mein-server). Ohne Angabe: alle Adressen dieses Rechners.
import { isIP } from "node:net";
import { mkdirSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { generate } from "selfsigned";

const given = process.argv.slice(2);
const hosts = given.length ? given : Object.values(networkInterfaces()).flat().filter((n) => n?.family === "IPv4").map((n) => n!.address);
const notAfterDate = new Date();
notAfterDate.setFullYear(notAfterDate.getFullYear() + 2);

const pems = await generate([{ name: "commonName", value: "Voratio" }], {
  algorithm: "sha256",
  notAfterDate,
  extensions: [
    {
      name: "subjectAltName",
      altNames: [{ type: 2, value: "localhost" }, ...hosts.map((h) => (isIP(h) ? { type: 7 as const, ip: h } : { type: 2 as const, value: h }))],
    },
  ],
});
const dir = new URL("../data/", import.meta.url);
mkdirSync(dir, { recursive: true });
writeFileSync(new URL("cert.pem", dir), pems.cert);
writeFileSync(new URL("key.pem", dir), pems.private, { mode: 0o600 });
console.log(`Zertifikat erstellt für: ${["localhost", ...hosts].join(", ")}`);
