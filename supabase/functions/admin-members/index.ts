// Dárečky – admin-only member management (Supabase Edge Function).
//
// Actions (POST JSON, called by the app with the admin's session):
//   { action: "create",         name, password }      → new family member with a temporary password
//   { action: "reset_password", user_id, password }   → new temporary password for a member
// In both cases the member must set their own password at the next login.
//
// Needs the service role key, which Supabase provides to edge functions
// automatically (SUPABASE_SERVICE_ROLE_KEY). It never reaches the browser.

import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const LOGIN_DOMAIN = Deno.env.get("LOGIN_DOMAIN") ?? "darecky.local"; // must match config.js
const COLORS = ["pink", "mint", "sky", "peach", "lav", "butter"];

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// "Babička Věra" → "babicka-vera"
const slugify = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );

  // Who is calling, and are they an admin?
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: { user }, error: authErr } = await admin.auth.getUser(token);
  if (authErr || !user) return json({ error: "Nejsi přihlášen/a." }, 401);
  const { data: me } = await admin.from("profiles").select("is_admin").eq("id", user.id).single();
  if (!me?.is_admin) return json({ error: "Tohle může jen správce rodiny." }, 403);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "Neplatný požadavek." }, 400); }

  const password = String(body.password ?? "");
  if (password.length < 6) return json({ error: "Heslo musí mít aspoň 6 znaků." }, 400);

  if (body.action === "create") {
    const name = String(body.name ?? "").trim().slice(0, 40);
    const base = slugify(name);
    if (!base) return json({ error: "Zadej jméno." }, 400);

    // unique login handle: ondra, ondra-2, ondra-3 …
    const { data: taken } = await admin.from("profiles").select("username").like("username", `${base}%`);
    const used = new Set((taken ?? []).map((r) => r.username));
    let username = base;
    for (let n = 2; used.has(username); n++) username = `${base}-${n}`;

    const { count } = await admin.from("profiles").select("id", { count: "exact", head: true });
    const { data: created, error } = await admin.auth.admin.createUser({
      email: `${username}@${LOGIN_DOMAIN}`,
      password,
      email_confirm: true,
    });
    if (error || !created.user) return json({ error: error?.message ?? "Účet se nepodařilo vytvořit." }, 400);

    const { error: pErr } = await admin.from("profiles").insert({
      id: created.user.id,
      username,
      name,
      color: COLORS[(count ?? 0) % COLORS.length],
      must_change_password: true,
    });
    if (pErr) {
      await admin.auth.admin.deleteUser(created.user.id); // roll back
      return json({ error: pErr.message }, 400);
    }
    return json({ username });
  }

  if (body.action === "reset_password") {
    const id = String(body.user_id ?? "");
    const { data: target } = await admin.from("profiles").select("id").eq("id", id).maybeSingle();
    if (!target) return json({ error: "Člen nenalezen." }, 404);

    const { error } = await admin.auth.admin.updateUserById(id, { password });
    if (error) return json({ error: error.message }, 400);
    await admin.from("profiles").update({ must_change_password: true }).eq("id", id);
    return json({ ok: true });
  }

  return json({ error: "Neznámá akce." }, 400);
});
