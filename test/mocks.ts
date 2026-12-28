import http from "node:http";
import type { AddressInfo } from "node:net";

export async function listen(handler: http.RequestListener) {
  const server = http.createServer(handler);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

/** Ersatz für die Messages-API: streamt `reply(prompt)` als JSON-Text. */
export const claudeMock = (requests: any[], reply: (body: any) => { json: unknown; stop?: string }) =>
  listen(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    requests.push({ body, beta: req.headers["anthropic-beta"] });
    const { json, stop = "end_turn" } = reply(body);
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const send = (e: any) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
    send({ type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
    send({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
    send({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: JSON.stringify(json) } });
    send({ type: "content_block_stop", index: 0 });
    send({ type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } });
    send({ type: "message_stop" });
    res.end();
  });

export const offMock = () =>
  listen((req, res) => {
    const fields = new URL(req.url!, "http://x").searchParams.get("fields")!.split(",");
    // Wie das Original: Mengenangaben kommen nur, wenn auch "quantity" angefragt ist.
    const size = fields.includes("quantity") ? { product_quantity: 1000, product_quantity_unit: "ml" } : {};
    const known = req.url!.includes("/4006381333931.json");
    res.writeHead(known ? 200 : 404, { "Content-Type": "application/json" });
    res.end(JSON.stringify(known
      ? { status: 1, product: { product_name: "Milk", product_name_de: "Vollmilch 3,5 %", ...size, nutriments: { "energy-kcal_100g": 64 }, categories_tags: ["en:dairies"] } }
      : { status: 0 }));
  });

export const pancakes = (stockId: number | null) => ({
  title: "Pfannkuchen", description: "Dünn und goldbraun.", minutes: 25, servings: 2,
  ingredients: [
    { name: "Vollmilch", amount: 500, unit: "ml", stockId, kcal: 999 },
    { name: "Mehl", amount: 250, unit: "g", stockId: null, kcal: 850 },
    { name: "Salz", amount: 1, unit: "Prise", stockId: null, kcal: 0 },
  ],
  steps: ["Teig glatt rühren.", "Bei mittlerer Hitze ausbacken."], proteinG: 20, carbsG: 100, fatG: 10,
});
