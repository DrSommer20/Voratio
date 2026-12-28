// Erzeugt ein selbstsigniertes Zertifikat für localhost und die aktuellen WLAN-Adressen.
import { mkdirSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { generate } from "selfsigned";

const ips = Object.values(networkInterfaces()).flat().filter((n) => n?.family === "IPv4").map((n) => n!.address);
const notAfterDate = new Date();
notAfterDate.setFullYear(notAfterDate.getFullYear() + 2);

const pems = await generate([{ name: "commonName", value: "Voratio" }], {
  algorithm: "sha256",
  notAfterDate,
  extensions: [
    {
      name: "subjectAltName",
      altNames: [{ type: 2, value: "localhost" }, ...ips.map((ip) => ({ type: 7 as const, ip }))],
    },
  ],
});
const dir = new URL("../data/", import.meta.url);
mkdirSync(dir, { recursive: true });
writeFileSync(new URL("cert.pem", dir), pems.cert);
writeFileSync(new URL("key.pem", dir), pems.private, { mode: 0o600 });
console.log(`Zertifikat erstellt für: localhost, ${ips.join(", ")}`);
