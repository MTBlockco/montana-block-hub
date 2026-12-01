// Retired one-off helper (used to add SOP drawings: Big Game Board, website pattern diagrams). Does nothing.
Deno.serve(() => new Response(JSON.stringify({ error: "Retired" }), { status: 410, headers: { "Content-Type": "application/json" } }));
