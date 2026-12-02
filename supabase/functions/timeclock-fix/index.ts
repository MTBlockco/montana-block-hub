// Retired one-off helper (used 12/1 to correct forgotten clock-outs). Does nothing.
Deno.serve(() => new Response(JSON.stringify({ error: "Retired" }), { status: 410, headers: { "Content-Type": "application/json" } }));
