// Two-way inventory with Shopify.
//  - action "set":  an inventory editor corrects a product's count in the hub; it's written to Shopify first,
//                   then saved in the hub. Uses compare-and-set so a sale that happened meanwhile isn't overwritten.
//  - action "sync": pull all active, tracked product counts from Shopify into the hub.
// Auth: signed-in inventory editors (Mitchell, plus anyone with can_edit_inventory), or the nightly DB job token.
import { createClient } from "npm:@supabase/supabase-js@2";
import { cors, json } from "./common.ts";

const SHOP = "brittany-316.myshopify.com";
const API = "2026-04";
const LOCATION = "gid://shopify/Location/67244589311";

let cachedToken: { value: string; expires: number } | null = null;
async function shopifyToken() {
  if (cachedToken && cachedToken.expires > Date.now()) return cachedToken.value;
  const id = Deno.env.get("SHOPIFY_CLIENT_ID"), secret = Deno.env.get("SHOPIFY_CLIENT_SECRET");
  if (!id || !secret) throw new Error("Shopify isn't connected to the hub yet.");
  const res = await fetch(`https://${SHOP}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: id, client_secret: secret }),
  });
  if (!res.ok) throw new Error(`Shopify sign-in failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  const t = await res.json();
  cachedToken = { value: t.access_token, expires: Date.now() + (Number(t.expires_in ?? 3600) - 300) * 1000 };
  return cachedToken.value;
}

async function gql(query: string, variables: Record<string, unknown> = {}, retried = false): Promise<any> {
  const res = await fetch(`https://${SHOP}/admin/api/${API}/graphql.json`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": await shopifyToken() },
    body: JSON.stringify({ query, variables }),
  });
  const out = await res.json();
  // A saved token can predate newly granted permissions; get a fresh one and try once more.
  if (!retried && (res.status === 401 || JSON.stringify(out.errors ?? "").includes("ACCESS_DENIED"))) {
    cachedToken = null;
    return gql(query, variables, true);
  }
  if (!res.ok || out.errors) throw new Error(`Shopify error: ${JSON.stringify(out.errors ?? out).slice(0, 300)}`);
  return out.data;
}

const category = (title: string) =>
  title.startsWith("Bumblechutes") ? "Board care" : (title.startsWith("Short Sleeve") || title.startsWith("Hat -")) ? "Merch" : "Finished goods";

async function sync(service: ReturnType<typeof createClient>) {
  const rows: Record<string, unknown>[] = [];
  const images = new Map<string, string>(); // variant id -> website photo
  // Wholesale items linked to their "Wholesale - ..." Shopify product: only their count comes over; they stay in the WHOLESALE tab.
  const { data: whRows } = await service.from("inventory_items").select("shopify_variant_id").eq("source", "wholesale").not("shopify_variant_id", "is", null);
  const wholesaleIds = new Set((whRows ?? []).map((r) => r.shopify_variant_id));
  const whCounts: { id: string; qty: number }[] = [];
  let after: string | null = null;
  do {
    const data = await gql(`query($after: String) {
      productVariants(first: 100, after: $after, query: "product_status:active") {
        pageInfo { hasNextPage endCursor }
        nodes { id sku title media(first: 1) { nodes { preview { image { url } } } } inventoryItem { id tracked inventoryLevel(locationId: "${LOCATION}") { quantities(names: ["available"]) { quantity } } } product { title onlineStoreUrl featuredMedia { preview { image { url } } } } }
      } }`, { after });
    const pv = data.productVariants;
    for (const v of pv.nodes) {
      if (!v.inventoryItem?.tracked) continue;
      const qty = v.inventoryItem.inventoryLevel?.quantities?.[0]?.quantity ?? 0;
      if (wholesaleIds.has(v.id)) { whCounts.push({ id: v.id, qty }); continue; }
      if (/^wholesale\b/i.test(v.product.title)) continue; // never pull an unlinked wholesale listing into website products
      const img = v.media?.nodes?.[0]?.preview?.image?.url ?? v.product.featuredMedia?.preview?.image?.url;
      if (img) images.set(v.id, img + (img.includes("?") ? "&" : "?") + "width=600");
      rows.push({
        shopify_variant_id: v.id,
        shopify_inventory_item_id: v.inventoryItem.id,
        sku: v.sku || null,
        name: v.title === "Default Title" ? v.product.title : `${v.product.title} – ${v.title}`,
        category: category(v.product.title),
        unit: "ea",
        quantity: qty,
        source: "shopify",
        on_website: !!v.product.onlineStoreUrl, // published on mtblock.com (vs. register-only / custom listings)
        synced_at: new Date().toISOString(),
      });
    }
    after = pv.pageInfo.hasNextPage ? pv.pageInfo.endCursor : null;
  } while (after);

  // Upsert without overwriting a category someone changed in the hub.
  const { data: existing } = await service.from("inventory_items").select("shopify_variant_id, category").eq("source", "shopify");
  const known = new Map((existing ?? []).map((r) => [r.shopify_variant_id, r.category]));
  for (const r of rows) if (known.has(r.shopify_variant_id as string)) r.category = known.get(r.shopify_variant_id as string);
  const { error } = await service.from("inventory_items").upsert(rows, { onConflict: "shopify_variant_id" });
  if (error) throw new Error(error.message);

  // Website photo for items that don't have one yet. A photo someone took in the hub is never replaced.
  const { data: noPhoto } = await service.from("inventory_items").select("shopify_variant_id").eq("source", "shopify").is("photo_url", null);
  await Promise.all((noPhoto ?? []).filter((r) => images.has(r.shopify_variant_id)).map((r) =>
    service.from("inventory_items").update({ photo_url: images.get(r.shopify_variant_id) }).eq("shopify_variant_id", r.shopify_variant_id).is("photo_url", null)));

  await Promise.all(whCounts.map((w) => service.from("inventory_items").update({ quantity: w.qty, synced_at: new Date().toISOString() })
    .eq("shopify_variant_id", w.id).eq("source", "wholesale")));

  const keep = new Set(rows.map((r) => r.shopify_variant_id));
  const stale = (existing ?? []).map((r) => r.shopify_variant_id).filter((id) => !keep.has(id));
  if (stale.length) await service.from("inventory_items").delete().in("shopify_variant_id", stale);
  return { synced: rows.length, removed: stale.length, wholesale: whCounts.length };
}

const IMG = /\.(jpe?g|png|gif|webp|heic|heif)(\?|$)/i;
// Unfulfilled orders, line by line, for the Jobs > SHOPIFY / WHOLESALE tabs. No prices are returned.
async function openOrders() {
  const out: Record<string, unknown>[] = [];
  let after: string | null = null;
  do {
    const data = await gql(`query($after: String) {
      orders(first: 100, after: $after, sortKey: CREATED_AT, query: "status:open AND (fulfillment_status:unfulfilled OR fulfillment_status:partial)") {
        pageInfo { hasNextPage endCursor }
        nodes { id name createdAt tags displayFulfillmentStatus note customAttributes { key value }
          shippingAddress { company name } billingAddress { company name } shippingLine { title }
          lineItems(first: 100) { nodes { title variantTitle sku unfulfilledQuantity requiresShipping variant { id }
            image { url } product { featuredMedia { preview { image { url } } } } customAttributes { key value } } } } } }`, { after });
    const o = data.orders;
    for (const n of o.nodes) {
      const photos: { url: string; caption: string }[] = [];
      const addPhotos = (attrs: any[], where: string) => (attrs ?? []).forEach((a: any) => {
        for (const u of String(a.value ?? "").match(/https?:\/\/[^\s"',]+/g) ?? [])
          if (IMG.test(u) || /upload|photo|image|picture|file/i.test(a.key)) photos.push({ url: u, caption: `${where}${a.key ? " · " + a.key.replace(/^_+/, "") : ""}` });
      });
      addPhotos(n.customAttributes, "Order");
      const lines = n.lineItems.nodes.filter((l: any) => l.unfulfilledQuantity > 0 && l.requiresShipping)
        .map((l: any) => {
          addPhotos(l.customAttributes, l.title);
          const img = l.image?.url ?? l.product?.featuredMedia?.preview?.image?.url ?? null;
          return { title: l.title, variant: l.variantTitle === "Default Title" ? null : l.variantTitle, sku: l.sku || null, qty: l.unfulfilledQuantity, variant_id: l.variant?.id ?? null,
            image: img ? img + (img.includes("?") ? "&" : "?") + "width=300" : null,
            options: (l.customAttributes ?? []).filter((a: any) => !a.key.startsWith("_") && !/^https?:/.test(a.value ?? "")).map((a: any) => `${a.key}: ${a.value}`) };
        });
      if (!lines.length) continue;
      const wholesale = (n.tags ?? []).some((t: string) => /wholesale/i.test(t)) || lines.some((l: any) => /^wholesale/i.test(l.title));
      out.push({
        id: n.id, name: n.name, created_at: n.createdAt, status: n.displayFulfillmentStatus,
        customer: n.shippingAddress?.company || n.billingAddress?.company || n.shippingAddress?.name || n.billingAddress?.name || "",
        pickup: /pickup/i.test(n.shippingLine?.title ?? ""), shipping: n.shippingLine?.title ?? null, note: n.note ?? null, wholesale, lines,
        tags: n.tags ?? [], photos,
      });
    }
    after = o.pageInfo.hasNextPage ? o.pageInfo.endCursor : null;
  } while (after);
  return out;
}


// Mark a Shopify order fulfilled (everything still waiting to ship) WITHOUT emailing the customer, then complete any hub jobs linked to it.
async function fulfillOrder(service: ReturnType<typeof createClient>, orderId: string, userId: string) {
  if (!/^gid:\/\/shopify\/Order\/\d+$/.test(orderId)) throw new Error("Bad order id");
  const d = await gql(`query($id: ID!) { order(id: $id) { id name displayFulfillmentStatus
    fulfillmentOrders(first: 25) { nodes { id status } } } }`, { id: orderId });
  const o = d.order;
  if (!o) throw new Error("Order not found in Shopify");
  const open = (o.fulfillmentOrders?.nodes ?? []).filter((f: any) => ["OPEN", "IN_PROGRESS"].includes(f.status));
  let fulfilled = false;
  if (open.length) {
    const res = await gql(`mutation($f: FulfillmentInput!) { fulfillmentCreate(fulfillment: $f) { fulfillment { id status } userErrors { field message } } }`, {
      f: { notifyCustomer: false, lineItemsByFulfillmentOrder: open.map((f: any) => ({ fulfillmentOrderId: f.id })) },
    });
    const errs = res.fulfillmentCreate.userErrors;
    if (errs?.length) throw new Error(errs.map((e: { message: string }) => e.message).join("; "));
    fulfilled = true;
  } else if ((o.fulfillmentOrders?.nodes ?? []).some((f: any) => f.status === "ON_HOLD")) {
    throw new Error(`${o.name} is on hold in Shopify. Release the hold in Shopify first.`);
  }
  // Complete linked hub jobs (the database trigger finishes their steps).
  const now = new Date().toISOString();
  const { data: jobs } = await service.from("jobs").select("id, quantity, shipped_qty").eq("shopify_order_id", orderId).neq("status", "Complete");
  for (const j of jobs ?? []) await service.from("jobs").update({ status: "Complete", completed_at: now, shipped_qty: j.shipped_qty ?? j.quantity }).eq("id", j.id);
  await service.from("order_assignments").delete().eq("shopify_order_id", orderId);
  await service.from("activity_log").insert({ user_id: userId, action: "fulfill_order", entity: "order", detail: { order: o.name, shopify: true, jobs: (jobs ?? []).length, alreadyFulfilled: !fulfilled } });
  return { name: o.name, fulfilled, alreadyFulfilled: !fulfilled, jobs: (jobs ?? []).length };
}

// Orders fulfilled (or cancelled) directly in Shopify: complete the hub jobs still linked to them.
async function reconcileJobs(service: ReturnType<typeof createClient>, stillOpen?: Set<string>, actorId?: string) {
  const { data: jobs } = await service.from("jobs").select("id, quantity, shipped_qty, shopify_order_id")
    .not("shopify_order_id", "is", null).neq("status", "Complete").is("archived_at", null);
  const ids = [...new Set((jobs ?? []).map((j) => j.shopify_order_id as string))].filter((id) => !stillOpen?.has(id));
  if (!ids.length) return { checked: 0, completed: 0 };
  const done: { id: string; name: string; cancelled: boolean }[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const d = await gql(`query($ids: [ID!]!) { nodes(ids: $ids) { ... on Order { id name displayFulfillmentStatus cancelledAt } } }`, { ids: ids.slice(i, i + 50) });
    for (const o of d.nodes ?? []) if (o && (o.displayFulfillmentStatus === "FULFILLED" || o.cancelledAt)) done.push({ id: o.id, name: o.name, cancelled: !!o.cancelledAt });
  }
  if (!done.length) return { checked: ids.length, completed: 0 };
  // activity_log needs a user: the person who loaded the orders, or the owner for the background check.
  if (!actorId) actorId = (await service.from("profiles").select("id").eq("role", "owner").limit(1).single()).data?.id;
  const now = new Date().toISOString();
  let completed = 0;
  for (const o of done) {
    const mine = (jobs ?? []).filter((j) => j.shopify_order_id === o.id);
    for (const j of mine) {
      await service.from("jobs").update({ status: "Complete", completed_at: now, shipped_qty: j.shipped_qty ?? (o.cancelled ? 0 : j.quantity) }).eq("id", j.id);
      completed++;
    }
    await service.from("order_assignments").delete().eq("shopify_order_id", o.id);
    await service.from("activity_log").insert({ user_id: actorId, action: "auto_complete_order", entity: "order",
      detail: { order: o.name, jobs: mine.length, reason: o.cancelled ? "cancelled in Shopify" : "fulfilled in Shopify" } });
  }
  return { checked: ids.length, completed };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const service = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const body = await req.json().catch(() => ({}));

  // Who's calling?
  let userId: string | null = null;
  const cronHeader = req.headers.get("x-cron-token");
  if (cronHeader) {
    const { data } = await service.from("app_settings").select("value").eq("key", "cron_token").single();
    if (!data || data.value !== cronHeader) return json({ error: "Not allowed" }, 403);
  } else {
    const auth = req.headers.get("Authorization");
    if (!auth) return json({ error: "Not signed in" }, 401);
    const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return json({ error: "Not signed in" }, 401);
    const { data: p } = await service.from("profiles").select("role, active, can_edit_inventory").eq("id", user.id).single();
    // Open orders (read-only, no prices): leads and up see all; shop employees see only orders assigned to them.
    if (body.action === "open_orders" && p?.active && ["shop", "lead", "admin", "owner"].includes(p.role)) {
      try {
        let orders = await openOrders();
        try { await reconcileJobs(service, new Set(orders.map((o) => o.id as string)), user.id); } catch (e) { console.error("reconcile", e); }
        // The shipping-room computer (office@) sees every order; other shop employees see the ones assigned to them.
        if (p.role === "shop" && (user.email ?? "").toLowerCase() !== "office@mtblock.com") {
          const { data: mine } = await service.from("order_assignments").select("shopify_order_id").contains("assignees", [user.id]);
          const ids = new Set((mine ?? []).map((m) => m.shopify_order_id));
          orders = orders.filter((o) => ids.has(o.id as string));
        }
        return json({ ok: true, orders });
      } catch (e) { return json({ error: (e as Error).message }, 502); }
    }
    // Mark an order fulfilled in Shopify (no customer email) and finish its hub jobs: leads and up, plus the shipping-room computer.
    if (body.action === "fulfill_order" && p?.active && (["lead", "admin", "owner"].includes(p.role) || (user.email ?? "").toLowerCase() === "office@mtblock.com")) {
      try { return json({ ok: true, ...(await fulfillOrder(service, String(body.order_id ?? ""), user.id)) }); }
      catch (e) { return json({ error: (e as Error).message }, 502); }
    }
    if (!p || !p.active || !(p.role === "owner" || p.can_edit_inventory)) {
      return json({ error: "Only people Mitchell has given inventory access can change inventory." }, 403);
    }
    userId = user.id;
  }

  try {
    if (body.action === "reconcile_jobs") return json({ ok: true, ...(await reconcileJobs(service)) });
    if (body.action === "sync") {
      const result = await sync(service);
      if (userId) await service.from("activity_log").insert({ user_id: userId, action: "sync_shopify", detail: result });
      return json({ ok: true, ...result });
    }

    if (body.action === "set" && userId) {
      const id = String(body.id ?? "");
      const next = Math.round(Number(body.quantity));
      if (!Number.isFinite(next)) return json({ error: "Enter a whole number" }, 400);
      const { data: item } = await service.from("inventory_items").select("*").eq("id", id).single();
      if (!item || !(item.source === "shopify" || (item.source === "wholesale" && item.shopify_variant_id))) return json({ error: "Not a Shopify item" }, 400);

      let invItemId = item.shopify_inventory_item_id;
      if (!invItemId) {
        const d = await gql(`query($id: ID!) { productVariant(id: $id) { inventoryItem { id } } }`, { id: item.shopify_variant_id });
        invItemId = d.productVariant.inventoryItem.id;
      }
      // Read Shopify's current number so a sale since the last sync isn't silently overwritten.
      const cur = await gql(`query($id: ID!) { inventoryItem(id: $id) { inventoryLevel(locationId: "${LOCATION}") { quantities(names: ["available"]) { quantity } } } }`, { id: invItemId });
      const shopifyNow = cur.inventoryItem?.inventoryLevel?.quantities?.[0]?.quantity ?? 0;
      if (body.expected !== undefined && Number(body.expected) !== shopifyNow) {
        await service.from("inventory_items").update({ quantity: shopifyNow, synced_at: new Date().toISOString(), shopify_inventory_item_id: invItemId }).eq("id", id);
        return json({ error: `Shopify shows ${shopifyNow} now (it changed since you loaded the page). Check the count and try again.`, current: shopifyNow }, 409);
      }

      const res = await gql(`mutation($input: InventorySetQuantitiesInput!, $key: String!) {
        inventorySetQuantities(input: $input) @idempotent(key: $key) { userErrors { field message code } } }`, {
        key: crypto.randomUUID(),
        input: {
          name: "available",
          reason: "correction",
          referenceDocumentUri: `montana-block-hub://inventory/${id}`,
          quantities: [{ inventoryItemId: invItemId, locationId: LOCATION, quantity: next, changeFromQuantity: shopifyNow }],
        },
      });
      const errs = res.inventorySetQuantities.userErrors;
      if (errs?.length) return json({ error: errs.map((e: { message: string }) => e.message).join("; ") }, 400);

      await service.from("inventory_items").update({
        quantity: next, synced_at: new Date().toISOString(), shopify_inventory_item_id: invItemId,
        updated_at: new Date().toISOString(), updated_by: userId,
      }).eq("id", id);
      await service.from("activity_log").insert({
        user_id: userId, action: "adjust_inventory", entity: "inventory", entity_id: id,
        detail: { name: item.name, from: shopifyNow, to: next, shopify: true },
      });
      return json({ ok: true, quantity: next });
    }

    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: (e as Error).message }, 502);
  }
});
