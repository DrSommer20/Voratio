// Artikel erfassen: per Kamera, Foto, Barcode-Nummer oder von Hand – alles in einem Dialog.
import { LOCATIONS, UNITS, actions, api, dialog, el, html, options, toast } from "./lib.js";

const FORMATS = ["EAN13", "EAN8", "UPCA", "UPCE"];

async function decode(image) {
  ZXingWASM.prepareZXingModule({ overrides: { locateFile: (p, prefix) => (p.endsWith(".wasm") ? "/vendor/zxing_reader.wasm" : prefix + p) } });
  const found = await ZXingWASM.readBarcodes(image, { formats: FORMATS, tryHarder: true, maxNumberOfSymbols: 1 });
  return found.find((r) => r.isValid && /^\d{8,14}$/.test(r.text))?.text ?? null;
}

function card(r) {
  return el(html`<fieldset class="card stock" data-barcode="${r.barcode}">
    <div class="row">
      <input name="name" value="${r.name}" placeholder="Name des Artikels" aria-label="Name" maxlength="120" required>
      <button type="button" class="quiet" data-do="remove">Entfernen</button>
    </div>
    <p class="hint" data-note></p>
    <div class="fields">
      <label>Anzahl<input name="count" type="number" inputmode="numeric" min="1" step="1" value="1" required></label>
      <label>Menge je<input name="amount" type="number" inputmode="decimal" min="0.001" step="any" value="${r.amount ?? 1}" required></label>
      <label>Einheit<select name="unit">${options(UNITS, r.unit ?? "Packung")}</select></label>
      <label>Haltbar bis<input name="expires" type="date" value="${r.expires}"></label>
      <label>Ort<select name="location">${options(LOCATIONS, r.location ?? "Kühlschrank")}</select></label>
      <label>kcal/100 g·ml<input name="kcal100" type="number" inputmode="decimal" min="0" max="1000" step="any" value="${r.kcal100}"></label>
    </div>
  </fieldset>`);
}
const field = (c, name) => c.querySelector(`[name=${name}]`);

/**
 * @param {{camera?: boolean, rows?: object[], shoppingIds?: number[], done: () => void}} opts
 */
export function addItems({ camera = false, rows = [], shoppingIds = [], done }) {
  const live = camera && !!navigator.mediaDevices?.getUserMedia;
  const d = dialog(camera ? "Einkauf scannen" : "Artikel hinzufügen", html`
    ${camera && html`
      ${live ? html`<div class="viewer"><video playsinline muted></video><i></i></div>`
        : html`<p class="hint">Die Live-Kamera braucht eine HTTPS-Verbindung. Fotografiere den Barcode stattdessen oder tippe die Nummer ein.</p>`}
      <div class="row wrap">
        <label class="button">Stattdessen Foto aufnehmen<input type="file" accept="image/*" capture="environment" hidden></label>
        <form class="row full" data-code>
          <input name="code" inputmode="numeric" pattern="[0-9]{8,14}" placeholder="Barcode-Nummer" aria-label="Barcode-Nummer" title="8 bis 14 Ziffern" required>
          <button>Suchen</button>
        </form>
      </div>`}
    <form data-items>
      <div data-list></div>
      <div class="bar">
        <button type="button" data-do="blank">${camera ? "Ohne Barcode" : "Weiterer Artikel"}</button>
        <button class="primary">In den Vorrat</button>
      </div>
    </form>`);
  const list = d.querySelector("[data-list]");
  const add = (row) => { const c = card(row); list.prepend(c); return c; };
  for (const r of rows) add(r);
  if (!camera && !rows.length) add({});

  async function scanned(code) {
    navigator.vibrate?.(60);
    const known = list.querySelector(`[data-barcode="${code}"]`);
    if (known) {
      const count = field(known, "count");
      count.value = Number(count.value) + 1;
      list.prepend(known);
      toast(`${field(known, "name").value || "Artikel"}: ${count.value} ×`);
      return;
    }
    const c = add({ barcode: code });
    const note = c.querySelector("[data-note]");
    note.textContent = `Suche ${code} …`;
    try {
      const { product: p } = await api(`/products/${code}`);
      if (p) {
        // Was inzwischen von Hand eingetragen wurde, bleibt stehen.
        for (const k of ["name", "amount", "unit", "location", "kcal100"]) {
          const f = field(c, k);
          if (!f.dataset.touched && p[k] != null) f.value = p[k];
        }
        note.textContent = "";
      } else {
        note.textContent = `Barcode ${code} ist unbekannt. Einmal benennen, dann merkt Voratio ihn sich.`;
      }
    } catch (e) {
      note.textContent = `${e.message}. Bitte von Hand ausfüllen.`;
    }
  }

  list.addEventListener("input", (e) => { e.target.dataset.touched = "1"; });
  actions(d, {
    blank: () => field(add({}), "name").focus(),
    remove: (_, b) => b.closest("fieldset").remove(),
  });
  // Eigener Handler statt onSubmit: Mehrfachscans dürfen sich überlappen.
  d.querySelector("[data-code]")?.addEventListener("submit", (e) => {
    e.preventDefault();
    scanned(e.target.code.value);
    e.target.reset();
  });
  d.querySelector("[type=file]")?.addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      const code = await decode(file);
      if (code) scanned(code);
      else toast("Kein Barcode erkannt. Geh näher heran oder tippe die Nummer ein.");
    } catch {
      toast("Das Foto konnte nicht gelesen werden.");
    }
  });
  d.querySelector("[data-items]").addEventListener("submit", async (e) => {
    e.preventDefault();
    const cards = [...list.children];
    if (!cards.length) return toast("Noch kein Artikel erfasst.");
    const save = e.submitter;
    save.disabled = true;
    try {
      await api("/items", "POST", {
        shoppingIds,
        items: cards.map((c) => {
          const v = (n) => field(c, n).value;
          return {
            name: v("name"), amount: Number(v("amount")) * Number(v("count")), packAmount: Number(v("amount")), unit: v("unit"),
            location: v("location"), expires: v("expires") || null, kcal100: v("kcal100") === "" ? null : Number(v("kcal100")),
            barcode: c.dataset.barcode || null,
          };
        }),
      });
      d.close();
      toast(cards.length === 1 ? "Artikel eingeräumt" : `${cards.length} Artikel eingeräumt`);
      done();
    } catch (err) {
      toast(err.message);
    } finally {
      save.disabled = false;
    }
  });

  if (live) startCamera(d, scanned);
}

async function startCamera(d, onCode) {
  const video = d.querySelector("video");
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } } });
  } catch {
    d.querySelector(".viewer")?.replaceWith(el(html`<p class="hint">Kein Zugriff auf die Kamera. Erlaube ihn im Browser, fotografiere den Barcode oder tippe die Nummer ein.</p>`));
    return;
  }
  const stop = () => stream.getTracks().forEach((t) => t.stop());
  if (!d.open) return stop();
  d.addEventListener("close", stop);
  video.srcObject = stream;
  await video.play().catch(() => {});

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  let last = "", seen = 0;
  while (d.open) {
    if (video.videoWidth) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      ctx.drawImage(video, 0, 0);
      try {
        const code = await decode(ctx.getImageData(0, 0, canvas.width, canvas.height));
        if (code) {
          // Derselbe Artikel zählt erst wieder, wenn er kurz aus dem Bild war.
          if (code !== last || Date.now() - seen > 1500) onCode(code);
          last = code;
          seen = Date.now();
        }
      } catch (e) {
        console.error(e);
        toast("Der Scanner konnte nicht geladen werden.");
        return;
      }
    }
    await new Promise((r) => setTimeout(r, 150));
  }
}
