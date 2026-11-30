// Engraving to-dos: every few minutes (pg_cron), look for new Shopify orders that include engraving
// and add a "Program engraving" to-do for the owner in the hub. Auth: the DB cron token only.
// Customer name comes from the shipping/billing address: the hub's Shopify app has no read_customers access.
import { createClient } from "npm:@supabase/supabase-js@2";

const SHOP = "brittany-316.myshopify.com";
const API = "2026-04";
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });

async function shopifyToken() {
  const id = Deno.env.get("SHOPIFY_CLIENT_ID"), secret = Deno.env.get("SHOPIFY_CLIENT_SECRET");
  if (!id || !secret) throw new Error("Shopify isn't connected to the hub.");
  const res = await fetch(`https://${SHOP}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: id, client_secret: secret }),
  });
  if (!res.ok) throw new Error(`Shopify sign-in failed (${res.status})`);
  return (await res.json()).access_token as string;
}

async function gql(token: string, query: string, variables: Record<string, unknown> = {}) {
  const res = await fetch(`https://${SHOP}/admin/api/${API}/graphql.json`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": token },
    body: JSON.stringify({ query, variables }),
  });
  const out = await res.json();
  if (!res.ok || out.errors) throw new Error(`Shopify error: ${JSON.stringify(out.errors ?? out).slice(0, 300)}`);
  return out.data;
}

type Attr = { key: string; value: string | null };
const yes = (v: string | null) => /^(yes|true|1)$/i.test((v ?? "").trim());
// Any engraving/personalization field with a real value counts (e.g. "Yes", "Yes. Please place…", or the text itself like "Burns").
const realValue = (v: string | null) => !!v && !/^\s*(no|none|n\/a|not selected|false|0)\s*$/i.test(v);
const isEngravingLine = (title: string, attrs: Attr[]) =>
  /engrav/i.test(title) ||
  attrs.some((a) => /engrav|personaliz/i.test(a.key) && (yes(a.value) || realValue(a.value)));

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const service = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

  const { data: tok } = await service.from("app_settings").select("value").eq("key", "cron_token").single();
  if (!tok || req.headers.get("x-cron-token") !== tok.value) return json({ error: "Not allowed" }, 403);

  try {
    // Only look at orders placed after this feature was turned on (no surprise backfill).
    let { data: since } = await service.from("app_settings").select("value").eq("key", "engraving_todos_since").maybeSingle();
    if (!since) {
      const now = new Date().toISOString();
      await service.from("app_settings").insert({ key: "engraving_todos_since", value: now });
      since = { value: now };
    }
    // Every OPEN order placed since the start marker is checked on every run — no rolling window, so an
    // order can never age out before it gets a to-do. Open orders tagged ENGRAVE since Nov 15 (not ON HOLD)
    // are checked too, even if placed before the marker. (To-dos are de-duplicated by title.)
    const floor = new Date(Date.parse(since.value)).toISOString();

    const { data: owner } = await service.from("profiles").select("id").eq("role", "owner").eq("active", true).limit(1).single();
    if (!owner) throw new Error("No owner profile found");

    const token = await shopifyToken();
    const data = await gql(token, `query($q: String!) {
      orders(first: 100, sortKey: CREATED_AT, reverse: true, query: $q) {
        nodes { id name createdAt cancelledAt note tags displayFulfillmentStatus
          shippingAddress { name company } billingAddress { name company }
          lineItems(first: 50) { nodes { title variantTitle quantity customAttributes { key value } } } } } }`,
      { q: `status:open created_at:>='${floor}'` });
    const tagged = await gql(token, `query { orders(first: 100, sortKey: CREATED_AT, reverse: true, query: "status:open tag:ENGRAVE created_at:>=2026-11-15 -tag:'ON HOLD'") {
        nodes { id name createdAt cancelledAt note tags displayFulfillmentStatus
          shippingAddress { name company } billingAddress { name company }
          lineItems(first: 50) { nodes { title variantTitle quantity customAttributes { key value } } } } } }`);
    const seen = new Set<string>();
    const orders = [...data.orders.nodes, ...tagged.orders.nodes].filter((o) => !seen.has(o.id) && seen.add(o.id));

    let created = 0;
    for (const o of orders) {
      if (o.cancelledAt || o.displayFulfillmentStatus === "FULFILLED") continue;
      const lines = o.lineItems.nodes as { title: string; variantTitle: string | null; quantity: number; customAttributes: Attr[] }[];
      const engraved = lines.filter((l) => isEngravingLine(l.title, l.customAttributes ?? []));
      const taggedEngrave = (o.tags ?? []).some((t: string) => /^engrave$/i.test(t.trim()));
      if (!engraved.length && !taggedEngrave) continue;

      const title = `Program engraving – Order ${o.name}`;
      const { data: existing } = await service.from("todos").select("id").eq("title", title).limit(1);
      if (existing?.length) continue;

      const who = o.shippingAddress?.name || o.billingAddress?.name || o.shippingAddress?.company || o.billingAddress?.company || "Customer";
      const boards = lines.filter((l) => !/^custom engraving$/i.test(l.title.trim()) && (isEngravingLine(l.title, l.customAttributes ?? []) || lines.some((x) => /^custom engraving$/i.test(x.title.trim()))))
        .filter((l) => !/conditioner|oil|wax|seasoning|gift card/i.test(l.title))
        .map((l) => `• ${l.quantity}× ${l.title}${l.variantTitle && l.variantTitle !== "Default Title" ? " (" + l.variantTitle + ")" : ""}`);
      const details: string[] = [];
      for (const l of lines) for (const a of l.customAttributes ?? []) {
        if (/engrav|logo|text|font|personaliz/i.test(a.key) && a.value && !/not selected/i.test(a.value)) details.push(`• ${a.key.replace(/^_+/, "")}: ${a.value}`);
      }
      const note = [
        `Customer: ${who}`,
        boards.length ? `Boards:\n${boards.join("\n")}` : null,
        details.length ? `From checkout:\n${details.join("\n")}` : null,
        o.note ? `Order note: ${o.note}` : null,
        "Next: watch for their reply to the engraving email (text, Dafont font, size, location or logo file), program it, send the proof, then engrave after approval.",
      ].filter(Boolean).join("\n\n");

      const { error } = await service.from("todos").insert({
        title, note, assigned_to: owner.id, created_by: owner.id, for_everyone: false,
      });
      if (error) throw new Error(error.message);
      created++;
      await service.from("activity_log").insert({ user_id: owner.id, action: "engraving_todo", entity: "todo", detail: { order: o.name } });
    }
    return json({ ok: true, checked: orders.length, created, since: floor });
  } catch (e) {
    console.error(e);
    return json({ error: (e as Error).message }, 502);
  }
});
