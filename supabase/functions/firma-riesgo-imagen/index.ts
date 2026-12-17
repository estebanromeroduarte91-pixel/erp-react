import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

function reply(message: string, status: number) {
  return new Response(message, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

// La firma del cliente se guarda como PNG en base64 dentro de firmas_riesgo.
// Los correos no muestran imágenes incrustadas en base64 (Gmail las bloquea),
// así que el correo la pide acá. El token es el mismo del link de firma:
// 64 caracteres aleatorios que solo conocen el taller y ese cliente.
Deno.serve(async (req) => {
  if (req.method !== "GET") return reply("Método no permitido", 405);
  const token = new URL(req.url).searchParams.get("t")?.trim() ?? "";
  if (!/^[a-f0-9]{64}$/.test(token)) return reply("Link inválido", 400);

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  const { data, error } = await admin
    .from("firmas_riesgo")
    .select("firma, estado")
    .eq("token", token)
    .maybeSingle();
  if (error || !data || data.estado !== "firmado" || !data.firma) return reply("Firma no encontrada", 404);

  const base64 = String(data.firma).replace(/^data:image\/png;base64,/, "");
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

  return new Response(bytes, {
    headers: {
      "Content-Type": "image/png",
      "Content-Length": String(bytes.length),
      "Cache-Control": "public, max-age=86400, immutable",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
      "Access-Control-Allow-Origin": "*",
    },
  });
});
