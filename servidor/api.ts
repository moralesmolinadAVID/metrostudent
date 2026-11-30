// MetroStudent — servidor en la nube (Supabase Edge Function "api").
// · Estado REAL del Metro (metro.cl), revisado cada minuto por el reloj interno (cron).
// · Alertas entre estudiantes tipo SoSafe: quien está cerca recibe una notificación push.
// · Solo entran personas con código de invitación.
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
// Estaciones del Metro (OpenStreetMap): [línea, nombre, lat, lng]
const ESTACIONES: [string, string, number, number][] = [["l1", "Los Dominicos", -33.40787, -70.545], ["l1", "Hernando de Magallanes", -33.40792, -70.55584], ["l1", "Manquehue", -33.4093, -70.56927], ["l1", "Escuela Militar", -33.41347, -70.58269], ["l1", "Alcántara", -33.41543, -70.58999], ["l1", "El Golf", -33.4166, -70.59571], ["l1", "Tobalaba", -33.41846, -70.60211], ["l1", "Los Leones", -33.42203, -70.60857], ["l1", "Pedro de Valdivia", -33.42547, -70.61381], ["l1", "Manuel Montt", -33.42854, -70.61965], ["l1", "Salvador", -33.43271, -70.6261], ["l1", "Baquedano", -33.43741, -70.63405], ["l1", "Universidad Católica", -33.43975, -70.63991], ["l1", "Santa Lucía", -33.44245, -70.64475], ["l1", "Universidad de Chile", -33.44385, -70.65067], ["l1", "La Moneda", -33.44486, -70.65488], ["l1", "Los Héroes", -33.44632, -70.66102], ["l1", "República", -33.44769, -70.66714], ["l1", "Unión Latinoamericana", -33.44935, -70.67336], ["l1", "Estación Central", -33.45081, -70.67897], ["l1", "Universidad de Santiago", -33.45284, -70.68656], ["l1", "San Alberto Hurtado", -33.45419, -70.69228], ["l1", "Ecuador", -33.45591, -70.69974], ["l1", "Las Rejas", -33.45753, -70.70676], ["l1", "Pajaritos", -33.45747, -70.71545], ["l1", "Neptuno", -33.45158, -70.72266], ["l1", "San Pablo", -33.44519, -70.72311], ["l2", "Vespucio Norte", -33.38077, -70.64635], ["l2", "Zapadores", -33.39094, -70.64246], ["l2", "Dorsal", -33.39696, -70.64276], ["l2", "Einstein", -33.40594, -70.64319], ["l2", "Cementerios", -33.41398, -70.64362], ["l2", "Cerro Blanco", -33.42275, -70.64508], ["l2", "Patronato", -33.42973, -70.64713], ["l2", "Puente Cal y Canto", -33.43279, -70.653], ["l2", "Santa Ana", -33.43809, -70.65998], ["l2", "Los Héroes", -33.44608, -70.66048], ["l2", "Toesca", -33.45346, -70.65846], ["l2", "Parque O'Higgins", -33.46166, -70.65682], ["l2", "Rondizzoni", -33.46966, -70.6564], ["l2", "Franklin", -33.47659, -70.64952], ["l2", "El Llano", -33.48259, -70.6494], ["l2", "San Miguel", -33.48872, -70.65109], ["l2", "Lo Vial", -33.49683, -70.65304], ["l2", "Departamental", -33.50244, -70.65465], ["l2", "Ciudad del Niño", -33.50954, -70.65667], ["l2", "Lo Ovalle", -33.51728, -70.65885], ["l2", "El Parrón", -33.52643, -70.66143], ["l2", "La Cisterna", -33.53837, -70.66462], ["l2", "El Bosque", -33.54663, -70.66679], ["l2", "Observatorio", -33.56027, -70.67054], ["l2", "Copa Lo Martínez", -33.57079, -70.67344], ["l2", "Hospital El Pino", -33.58288, -70.67684], ["l3", "Plaza Quilicura", -33.36574, -70.72889], ["l3", "Lo Cruzat", -33.36685, -70.71977], ["l3", "Ferrocarril", -33.36548, -70.70553], ["l3", "Los Libertadores", -33.36545, -70.69199], ["l3", "Cardenal Caro", -33.37326, -70.68635], ["l3", "Vivaceta", -33.38539, -70.67965], ["l3", "Conchalí", -33.3979, -70.66961], ["l3", "Plaza Chacabuco", -33.40678, -70.66099], ["l3", "Hospitales", -33.41768, -70.65648], ["l3", "Puente Cal y Canto", -33.43276, -70.65326], ["l3", "Plaza de Armas", -33.43745, -70.65269], ["l3", "Universidad de Chile", -33.44412, -70.65175], ["l3", "Parque Almagro", -33.45139, -70.65058], ["l3", "Matta", -33.45829, -70.64307], ["l3", "Irarrázaval", -33.455, -70.62806], ["l3", "Monseñor Eyzaguirre", -33.45321, -70.61352], ["l3", "Ñuñoa", -33.45414, -70.60524], ["l3", "Chile España", -33.45492, -70.59814], ["l3", "Villa Frei", -33.45469, -70.58148], ["l3", "Plaza Egaña", -33.45354, -70.57083], ["l3", "Fernando Castillo Velasco", -33.45212, -70.55811], ["l4", "Tobalaba", -33.41875, -70.60086], ["l4", "Cristóbal Colón", -33.42633, -70.591], ["l4", "Francisco Bilbao", -33.4318, -70.58473], ["l4", "Príncipe de Gales", -33.43921, -70.57317], ["l4", "Simón Bolívar", -33.44619, -70.57195], ["l4", "Plaza Egaña", -33.4533, -70.57079], ["l4", "Los Orientales", -33.46261, -70.57394], ["l4", "Grecia", -33.46953, -70.57652], ["l4", "Los Presidentes", -33.47979, -70.57867], ["l4", "Quilín", -33.48802, -70.58039], ["l4", "Las Torres", -33.49891, -70.58645], ["l4", "Macul", -33.50924, -70.59007], ["l4", "Vicuña Mackenna", -33.51968, -70.5962], ["l4", "Vicente Valdés", -33.52641, -70.59681], ["l4", "Rojas Magallanes", -33.53611, -70.59271], ["l4", "Trinidad", -33.5463, -70.58812], ["l4", "San José de la Estrella", -33.55382, -70.58658], ["l4", "Los Quillayes", -33.56123, -70.58529], ["l4", "Elisa Correa", -33.5693, -70.58383], ["l4", "Hospital Sótero del Río", -33.5769, -70.58234], ["l4", "Protectora de la Infancia", -33.58958, -70.57985], ["l4", "Las Mercedes", -33.60138, -70.57749], ["l4", "Plaza de Puente Alto", -33.60953, -70.57586], ["l4a", "Vicuña Mackenna", -33.51975, -70.59623], ["l4a", "Santa Julia", -33.5311, -70.60557], ["l4a", "La Granja", -33.54113, -70.61609], ["l4a", "Santa Rosa", -33.54238, -70.63412], ["l4a", "San Ramón", -33.54121, -70.64316], ["l4a", "La Cisterna", -33.5374, -70.66414], ["l5", "Plaza de Maipú", -33.50994, -70.75729], ["l5", "Santiago Bueras", -33.49624, -70.75742], ["l5", "Del Sol", -33.49024, -70.7531], ["l5", "Monte Tabor", -33.48229, -70.74542], ["l5", "Las Parcelas", -33.47528, -70.73997], ["l5", "Laguna Sur", -33.46216, -70.73789], ["l5", "Barrancas", -33.45298, -70.73902], ["l5", "Pudahuel", -33.44488, -70.74113], ["l5", "San Pablo", -33.44416, -70.72241], ["l5", "Lo Prado", -33.44343, -70.71675], ["l5", "Blanqueado", -33.44135, -70.70665], ["l5", "Gruta de Lourdes", -33.43803, -70.69102], ["l5", "Quinta Normal", -33.44038, -70.68029], ["l5", "Cumming", -33.43916, -70.66853], ["l5", "Santa Ana", -33.43824, -70.65964], ["l5", "Plaza de Armas", -33.43728, -70.65029], ["l5", "Bellas Artes", -33.43665, -70.64413], ["l5", "Baquedano", -33.43756, -70.63328], ["l5", "Parque Bustamante", -33.44281, -70.63197], ["l5", "Santa Isabel", -33.44712, -70.63044], ["l5", "Irarrázaval", -33.45302, -70.62885], ["l5", "Ñuble", -33.46755, -70.62472], ["l5", "Rodrigo de Araya", -33.47783, -70.62228], ["l5", "Carlos Valdovinos", -33.48641, -70.6192], ["l5", "Camino Agrícola", -33.4918, -70.61754], ["l5", "San Joaquín", -33.49934, -70.61585], ["l5", "Pedrero", -33.50796, -70.61245], ["l5", "Mirador", -33.51332, -70.60592], ["l5", "Bellavista de La Florida", -33.51953, -70.60004], ["l5", "Vicente Valdés", -33.52641, -70.59682], ["l6", "Cerrillos", -33.48345, -70.69556], ["l6", "Lo Valledor", -33.47842, -70.6809], ["l6", "Presidente Pedro Aguirre Cerda", -33.47869, -70.66479], ["l6", "Franklin", -33.47668, -70.64945], ["l6", "Bío Bío", -33.47662, -70.64218], ["l6", "Ñuble", -33.46747, -70.6251], ["l6", "Estadio Nacional", -33.46304, -70.60629], ["l6", "Ñuñoa", -33.45429, -70.60494], ["l6", "Inés de Suárez", -33.43872, -70.60732], ["l6", "Los Leones", -33.42078, -70.60809]];

// Proyectos nuevos de Supabase usan SUPABASE_SECRET_KEYS; los antiguos, SUPABASE_SERVICE_ROLE_KEY
function claveServidor(): string {
  try {
    const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
    if (k.default) return k.default;
    const primera = Object.values(k)[0];
    if (typeof primera === "string") return primera;
  } catch { /* sin claves nuevas */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
}
const db = createClient(Deno.env.get("SUPABASE_URL")!, claveServidor(), {
  auth: { persistSession: false },
});

const METRO_URL = "https://www.metro.cl/api/estadoRedDetalle.php";
const PARADERO_URL = "https://api.xor.cl/red/bus-stop/";
const NOMBRES: Record<string, string> = {
  l1: "Línea 1", l2: "Línea 2", l3: "Línea 3", l4: "Línea 4", l4a: "Línea 4A", l5: "Línea 5", l6: "Línea 6", l7: "Línea 7",
};
const TIPOS: Record<string, string> = {
  metro_detenido: "Metro detenido",
  anden_lleno: "Andén lleno / mucha gente",
  micro_atrasada: "Micro no pasa / atrasada",
  micro_llena: "Micro llena, no para",
  desvio: "Micro desviada",
  accidente: "Accidente o choque",
  seguridad: "Situación de inseguridad",
  corte: "Calle cortada / manifestación",
  normal: "Ya funciona normal",
};
// Alertas que se avisan como "importantes" (vibración fuerte, quedan en pantalla)
const URGENTES = new Set(["metro_detenido", "accidente", "seguridad", "corte"]);
const DURACION_REPORTE_MS = 45 * 60 * 1000;
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-ms-token, x-admin-key, authorization, apikey, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

const json = (datos: unknown, status = 200) =>
  new Response(JSON.stringify(datos), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

class Fallo extends Error {
  constructor(msg: string, public status = 400) { super(msg); }
}

// ---------------------------------------------------------------- configuración
const _conf: Record<string, string> = {};
async function conf(clave: string): Promise<string | null> {
  if (_conf[clave]) return _conf[clave];
  const { data } = await db.from("config").select("valor").eq("clave", clave).maybeSingle();
  if (data?.valor) _conf[clave] = data.valor;
  return data?.valor ?? null;
}
async function fijarConf(clave: string, valor: string) {
  await db.from("config").upsert({ clave, valor });
  _conf[clave] = valor;
}

let _vapidListo = false;
async function vapid() {
  let pub = await conf("vapid_publica"), priv = await conf("vapid_privada");
  if (!pub || !priv) {
    const k = webpush.generateVAPIDKeys();
    await db.from("config").upsert([{ clave: "vapid_publica", valor: k.publicKey }, { clave: "vapid_privada", valor: k.privateKey }], { onConflict: "clave", ignoreDuplicates: true });
    delete _conf.vapid_publica; delete _conf.vapid_privada;
    pub = await conf("vapid_publica"); priv = await conf("vapid_privada");
  }
  if (!_vapidListo) {
    const sujeto = (await conf("app_url")) || Deno.env.get("SUPABASE_URL")!;
    webpush.setVapidDetails(sujeto, pub!, priv!);
    _vapidListo = true;
  }
  return pub!;
}

// ---------------------------------------------------------------- utilidades
const rad = (g: number) => (g * Math.PI) / 180;
function distancia(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000, dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const txt = (v: unknown, n: number) => String(v ?? "").slice(0, n);
const azar = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, "0")).join("");

// Corrige textos con doble codificación de metro.cl ("LucÃ­a" -> "Lucía")
function arreglar(x: unknown): unknown {
  if (typeof x === "string") {
    if (/[\u00C3\u00C2]/.test(x) && [...x].every((c) => c.charCodeAt(0) < 256)) {
      try { return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from([...x].map((c) => c.charCodeAt(0)))); } catch { return x; }
    }
    return x;
  }
  if (Array.isArray(x)) return x.map(arreglar);
  if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, arreglar(v)]));
  return x;
}

async function conTiempo(url: string, ms: number, init: RequestInit = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...init, signal: ctl.signal }); } finally { clearTimeout(t); }
}

// ---------------------------------------------------------------- usuarios
type Usuario = {
  id: string; nombre: string; lat: number | null; lng: number | null; pos_t: string | null;
  lugares: Record<string, { lat: number; lng: number }>; lineas: string[]; push: unknown; radio_m: number; visto: string;
};

async function usuario(req: Request, obligatorio = true): Promise<Usuario | null> {
  const token = req.headers.get("x-ms-token") || "";
  if (token.length >= 32) {
    const { data } = await db.from("usuarios").select("id,nombre,lat,lng,pos_t,lugares,lineas,push,radio_m,visto").eq("token", token).maybeSingle();
    if (data) {
      if (Date.now() - new Date(data.visto).getTime() > 60_000) {
        db.from("usuarios").update({ visto: new Date().toISOString() }).eq("id", data.id).then(() => {});
      }
      return data as Usuario;
    }
  }
  if (obligatorio) throw new Fallo("Necesitas un código de invitación para usar MetroStudent.", 401);
  return null;
}

async function unirse(p: Record<string, unknown>) {
  const codigo = txt(p.codigo, 30).toUpperCase().replace(/\s+/g, "");
  const nombre = txt(p.nombre, 40).trim();
  if (!codigo || !nombre) throw new Fallo("Escribe tu nombre y el código de invitación.");
  const { data: inv } = await db.from("invitaciones").select("*").eq("codigo", codigo).maybeSingle();
  if (!inv || !inv.activo) throw new Fallo("Ese código de invitación no existe o ya no está activo.", 403);
  if (inv.usos >= inv.max_usos) throw new Fallo("Ese código ya se usó el máximo de veces.", 403);
  const token = azar(32);
  const { error } = await db.from("usuarios").insert({ token, nombre, codigo });
  if (error) throw new Fallo("No se pudo crear tu usuario. Intenta de nuevo.", 500);
  await db.from("invitaciones").update({ usos: inv.usos + 1 }).eq("codigo", codigo);
  return { token, nombre };
}

async function perfil(u: Usuario, p: Record<string, unknown>) {
  const cambios: Record<string, unknown> = {};
  const lat = Number(p.lat), lng = Number(p.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
    cambios.lat = lat; cambios.lng = lng; cambios.pos_t = new Date().toISOString();
  }
  if (p.lugares && typeof p.lugares === "object") {
    const lug: Record<string, { lat: number; lng: number }> = {};
    for (const k of ["casa", "u"]) {
      const v = (p.lugares as Record<string, { lat?: number; lng?: number }>)[k];
      if (v && Number.isFinite(Number(v.lat)) && Number.isFinite(Number(v.lng))) lug[k] = { lat: Number(v.lat), lng: Number(v.lng) };
    }
    cambios.lugares = lug;
  }
  if (Array.isArray(p.lineas)) cambios.lineas = p.lineas.map((x) => txt(x, 4).toLowerCase()).filter((x) => NOMBRES[x]).slice(0, 8);
  if (p.push === null) cambios.push = null;
  else if (p.push && typeof p.push === "object" && (p.push as { endpoint?: string }).endpoint) cambios.push = p.push;
  if (p.nombre) cambios.nombre = txt(p.nombre, 40);
  if (Object.keys(cambios).length) await db.from("usuarios").update(cambios).eq("id", u.id);
  return { ok: true };
}

// ---------------------------------------------------------------- notificaciones push
type Destino = { id: string; push: webpush.PushSubscription };

async function enviarPush(destinos: Destino[], aviso: { title: string; body: string; url?: string; tag?: string; fuerte?: boolean }) {
  if (!destinos.length) return 0;
  await vapid();
  const carga = JSON.stringify(aviso);
  let ok = 0;
  await Promise.all(destinos.map(async (d) => {
    try {
      await webpush.sendNotification(d.push, carga, { TTL: 1800, urgency: aviso.fuerte ? "high" : "normal" });
      ok++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await db.from("usuarios").update({ push: null }).eq("id", d.id);
      else console.log("push falló", code, String(e).slice(0, 200));
    }
  }));
  return ok;
}

async function suscritos(): Promise<(Usuario & { push: webpush.PushSubscription })[]> {
  const hace = new Date(Date.now() - 14 * 86400_000).toISOString();
  const { data } = await db.from("usuarios").select("id,nombre,lat,lng,pos_t,lugares,lineas,push,radio_m,visto")
    .not("push", "is", null).gte("visto", hace).limit(5000);
  return (data || []) as (Usuario & { push: webpush.PushSubscription })[];
}

// Lugares relevantes de un usuario: dónde estaba hace poco + casa + universidad
function puntosDe(u: Usuario) {
  const pts: { lat: number; lng: number }[] = [];
  if (u.lat != null && u.lng != null && u.pos_t && Date.now() - new Date(u.pos_t).getTime() < 24 * 3600_000) pts.push({ lat: u.lat, lng: u.lng });
  for (const v of Object.values(u.lugares || {})) if (v && Number.isFinite(v.lat)) pts.push(v);
  return pts;
}

// ---------------------------------------------------------------- Metro (real)
type Linea = Record<string, unknown> & { id: string; ok: boolean; estaciones_afectadas: { nombre: string }[] };

async function leerMetroCl(): Promise<Linea[]> {
  const r = await conTiempo(METRO_URL, 15000, { headers: { "User-Agent": "Mozilla/5.0 (MetroStudent; proyecto universitario)" } });
  if (!r.ok) throw new Error("metro.cl respondió " + r.status);
  const bytes = new Uint8Array(await r.arrayBuffer());
  let texto: string;
  try { texto = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { texto = new TextDecoder("latin1").decode(bytes); }
  const bruto = arreglar(JSON.parse(texto)) as Record<string, Record<string, unknown>>;
  // metro.cl a veces trae nombres con "�" (carácter roto): se corrigen con la lista de estaciones de OSM
  const nombreBien = (lid: string, n: string) => {
    if (!n.includes("\uFFFD")) return n;
    const patron = new RegExp("^" + n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\uFFFD/g, ".") + "$", "i");
    return ESTACIONES.find(([l, nom]) => l === lid && patron.test(nom))?.[1] || n.replace(/\uFFFD/g, "");
  };
  return Object.entries(bruto).filter(([, v]) => v && typeof v === "object").map(([lid, info]) => {
    const est = ((info.estaciones as Record<string, unknown>[]) || []).map((e) => ({ ...e, nombre: nombreBien(lid, txt(e.nombre, 80)) }));
    const afectadas = est.filter((e) => String(e.estado ?? "1") !== "1").map((e) => ({
      nombre: txt(e.nombre, 80), estado: txt(e.descripcion_app || e.descripcion, 120), mensaje: txt(e.mensaje, 300),
    }));
    // Un acceso cerrado no detiene la línea: solo cuenta como falla si la estación o la línea están sin servicio
    const grave = afectadas.some((a) => !/acceso/i.test(a.estado));
    return {
      id: lid, nombre: NOMBRES[lid] || lid.toUpperCase(),
      ok: String(info.estado ?? "1") === "1" && !grave,
      estado: txt(info.mensaje_app, 200), mensaje: txt(info.mensaje, 500),
      estaciones_afectadas: afectadas,
      estaciones: est.map((e) => ({ nombre: txt(e.nombre, 80), combinacion: txt(e.combinacion, 20),
        ok: String(e.estado ?? "1") === "1" || /acceso/i.test(String(e.descripcion_app || e.descripcion || "")) })),
    };
  });
}

// Revisa metro.cl, guarda el estado, registra fallas y avisa a quienes les afecta.
async function revisarMetro() {
  const lineas = await leerMetroCl();
  const { data: previas } = await db.from("metro_estado").select("linea,ok,desde,datos");
  const prev = new Map((previas || []).map((x) => [x.linea, x]));
  const ahora = new Date().toISOString();
  const filas = [], avisos: { linea: Linea; tipo: "falla" | "normal" | "cambio" }[] = [];
  for (const l of lineas) {
    const p = prev.get(l.id);
    const desde = l.ok ? null : (p && !p.ok && p.desde) ? p.desde : ahora;
    filas.push({ linea: l.id, datos: l, ok: l.ok, desde, actualizado: ahora });
    if (!p) continue;                         // primera lectura: no avisa (no sabemos desde cuándo)
    if (!l.ok && p.ok) avisos.push({ linea: l, tipo: "falla" });
    else if (l.ok && !p.ok) avisos.push({ linea: l, tipo: "normal" });
    else if (!l.ok && JSON.stringify(l.estaciones_afectadas) !== JSON.stringify((p.datos as Linea).estaciones_afectadas)) avisos.push({ linea: l, tipo: "cambio" });
  }
  if (filas.length) await db.from("metro_estado").upsert(filas);
  if (!(await conf("inicio"))) await fijarConf("inicio", ahora);

  let enviados = 0;
  for (const a of avisos) {
    const l = a.linea;
    if (a.tipo === "falla") {
      await db.from("metro_eventos").insert({ linea: l.id, inicio: ahora, estado: txt(l.estado, 200) });
    } else if (a.tipo === "normal") {
      const { data: ab } = await db.from("metro_eventos").select("id").eq("linea", l.id).is("fin", null).order("inicio", { ascending: false }).limit(1);
      if (ab?.[0]) await db.from("metro_eventos").update({ fin: ahora }).eq("id", ab[0].id);
    }
    enviados += await avisarMetro(l, a.tipo);
  }
  return { lineas: lineas.length, cambios: avisos.map((a) => `${a.linea.id}:${a.tipo}`), enviados };
}

async function avisarMetro(l: Linea, tipo: "falla" | "normal" | "cambio", simulada = false) {
  const usuarios = await suscritos();
  const afectadas = new Set(l.estaciones_afectadas.map((e) => e.nombre.toLowerCase()));
  const coords = ESTACIONES.filter(([lid, n]) => lid === l.id && afectadas.has(n.toLowerCase())).map(([, , lat, lng]) => ({ lat, lng }));
  const destinos = usuarios.filter((u) => {
    if ((u.lineas || []).includes(l.id)) return true;
    if (tipo === "normal" || !coords.length) return false;
    return puntosDe(u).some((p) => coords.some((c) => distancia(p, c) <= 1500));
  });
  const nombres = l.estaciones_afectadas.map((e) => e.nombre).slice(0, 4).join(", ");
  const aviso = tipo === "normal"
    ? { title: `✅ ${l.nombre}: servicio normal`, body: "La línea volvió a funcionar según metro.cl.", tag: "metro-" + l.id }
    : { title: `🚇 ${l.nombre}: ${txt(l.estado, 60) || "problemas en el servicio"}`,
        body: (nombres ? `Estaciones: ${nombres}. ` : "") + (txt(l.mensaje, 140) || "Abre la app para ver alternativas."),
        tag: "metro-" + l.id, fuerte: tipo === "falla", url: "./?linea=" + l.id };
  if (simulada) aviso.body += " (simulación)";
  return await enviarPush(destinos, aviso);
}

// ---------------------------------------------------------------- simulaciones (panel de la presentación)
type Sim = {
  metro: Record<string, { estado: string; mensaje: string; estaciones: string[]; minutos: number; desde: number }>;
  micros: Record<string, { servicio: string; mensaje: string; desde: number }>;
};
async function leerSim(): Promise<Sim> {
  const { data } = await db.from("config").select("valor").eq("clave", "sim").maybeSingle();
  try { const s = JSON.parse(data?.valor || "{}"); return { metro: s.metro || {}, micros: s.micros || {} }; }
  catch { return { metro: {}, micros: {} }; }
}
async function guardarSim(s: Sim) { await db.from("config").upsert({ clave: "sim", valor: JSON.stringify(s) }); }

function aplicarSim(lineas: Linea[], s: Sim): Linea[] {
  return lineas.map((l) => {
    const x = s.metro[l.id];
    if (!x) return l;
    const cerradas = new Set(x.estaciones);
    return {
      ...l, ok: false, simulada: true, panel: true, estado: x.estado, mensaje: x.mensaje,
      estaciones: ((l.estaciones as { nombre: string; ok: boolean }[]) || []).map((e) => cerradas.has(e.nombre) ? { ...e, ok: false } : e),
      estaciones_afectadas: x.estaciones.map((n) => ({ nombre: n, estado: "Sin servicio", mensaje: "" })),
      falla_desde: x.desde, normaliza_min: x.minutos,
    };
  });
}

async function esAdmin(req: Request) {
  // La base solo guarda la huella SHA-256 de la clave del panel (la clave real queda en el PC del proyecto)
  const k = req.headers.get("x-admin-key") || "";
  const real = await conf("admin_key_hash");
  const huella = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(k))), (b) => b.toString(16).padStart(2, "0")).join("");
  if (!real || k.length < 16 || huella !== real) throw new Fallo("Clave del panel incorrecta.", 403);
}

async function adminEstado() {
  const s = await leerSim();
  const hace = new Date(Date.now() - 90_000).toISOString();
  const { data } = await db.from("usuarios").select("nombre,visto").gte("visto", hace);
  return {
    sim: s, https: true, url: (await conf("app_url")) || "",
    conectados: (data || []).map((u) => ({ nombre: u.nombre, hace: Math.round((Date.now() - new Date(u.visto).getTime()) / 1000) })),
  };
}

async function recientes(min = 30) {
  return (await suscritos()).filter((x) => Date.now() - new Date(x.visto).getTime() < min * 60_000);
}

async function adminControl(p: Record<string, unknown>) {
  const s = await leerSim();
  const ahora = Date.now() / 1000;
  const lineaReal = async (lid: string) => {
    const { data } = await db.from("metro_estado").select("datos").eq("linea", lid).maybeSingle();
    return (data?.datos || { id: lid, nombre: NOMBRES[lid] || lid, estaciones: [], estaciones_afectadas: [] }) as Linea;
  };
  if (p.accion === "metro") {
    const lid = txt(p.linea, 4).toLowerCase();
    if (!NOMBRES[lid]) throw new Fallo("Línea inválida");
    s.metro[lid] = {
      estado: txt(p.estado || "Servicio interrumpido", 60), mensaje: txt(p.mensaje, 300),
      estaciones: Array.isArray(p.estaciones) ? p.estaciones.map((x) => txt(x, 80)).slice(0, 30) : [],
      minutos: Math.min(240, Math.max(1, Number(p.minutos) || 30)), desde: ahora,
    };
    await guardarSim(s);
    const [l] = aplicarSim([await lineaReal(lid)], s);
    await avisarMetro(l, "falla", true);
  } else if (p.accion === "micro") {
    const srv = txt(p.servicio, 8).toUpperCase().trim();
    if (!srv) throw new Fallo("Falta el número de la micro");
    const mensaje = txt(p.mensaje || "Desvío de recorrido", 120);
    s.micros[srv] = { servicio: srv, mensaje, desde: ahora };
    await guardarSim(s);
    await enviarPush(await recientes(), { title: `🚌 Micro ${srv}: ${mensaje}`, body: "Revisa tu ruta en MetroStudent. (simulación)", tag: "micro-" + srv, fuerte: true });
  } else if (p.accion === "normalizar") {
    const lids = p.linea ? [txt(p.linea, 4).toLowerCase()] : p.servicio ? [] : Object.keys(s.metro);
    if (p.servicio) delete s.micros[txt(p.servicio, 8).toUpperCase()];
    for (const lid of lids) delete s.metro[lid];
    if (!p.linea && !p.servicio) {
      s.micros = {};
      await db.from("alertas").delete().is("usuario", null);   // borra solo los reportes simulados
    }
    await guardarSim(s);
    for (const lid of lids) await avisarMetro(await lineaReal(lid), "normal", true);
  } else throw new Fallo("Acción desconocida");
  return { ok: true, sim: s };
}

async function adminReporte(p: Record<string, unknown>) {
  const votos = Math.min(10, Math.max(1, Number(p.votos) || 1));
  return await publicarAlerta(p, null, txt(p.por || "Un estudiante", 30), votos - 1);
}

async function estadoCompleto() {
  const [m, reportes, ia, s] = await Promise.all([estadoMetro(), alertasVigentes(), conf("anthropic_key"), leerSim()]);
  const micros = Object.values(s.micros);
  return { ...m, lineas: aplicarSim(m.lineas, s), micros, demo: !!(micros.length || Object.keys(s.metro).length), reportes, asistente: !!ia };
}

async function estadoMetro() {
  let { data } = await db.from("metro_estado").select("linea,datos,ok,desde,actualizado").order("linea");
  const viejo = !data?.length || Date.now() - Math.max(...data.map((x) => new Date(x.actualizado).getTime())) > 3 * 60_000;
  if (viejo) {
    try { await revisarMetro(); ({ data } = await db.from("metro_estado").select("linea,datos,ok,desde,actualizado").order("linea")); }
    catch (e) { console.log("metro.cl no respondió:", String(e)); }
  }
  const filas = data || [];
  const actualizado = filas.length ? Math.max(...filas.map((x) => new Date(x.actualizado).getTime())) / 1000 : null;
  return {
    fuente: filas.length ? "metro.cl" : "sin conexión con metro.cl",
    actualizado,
    lineas: filas.map((x) => ({ ...(x.datos as Linea), falla_desde: x.desde ? new Date(x.desde).getTime() / 1000 : null })),
  };
}

// ---------------------------------------------------------------- alertas de estudiantes
function formaAlerta(a: Record<string, unknown>) {
  const votos = (a.votos || {}) as Record<string, boolean>;
  const v = Object.values(votos);
  return {
    id: String(a.id), tipo: a.tipo, titulo: a.titulo, linea: a.linea, servicio: a.servicio, lugar: a.lugar,
    lat: a.lat, lng: a.lng, por: a.por, t: new Date(String(a.creado)).getTime() / 1000,
    si: 1 + v.filter((x) => x).length, no: v.filter((x) => !x).length, avisados: a.avisados,
  };
}

async function alertasVigentes() {
  const desde = new Date(Date.now() - DURACION_REPORTE_MS).toISOString();
  const { data } = await db.from("alertas").select("*").gte("creado", desde).order("creado", { ascending: false }).limit(60);
  return (data || []).map(formaAlerta).filter((r) => r.no <= r.si + 1);
}

const _ritmo = new Map<string, number[]>();
function limitar(clave: string, max: number, ventanaMs: number) {
  const ahora = Date.now();
  const usos = (_ritmo.get(clave) || []).filter((t) => ahora - t < ventanaMs);
  if (usos.length >= max) throw new Fallo("Vas muy rápido. Espera un poco antes de volver a intentarlo.", 429);
  usos.push(ahora); _ritmo.set(clave, usos);
}

async function nuevaAlerta(u: Usuario, p: Record<string, unknown>) {
  limitar("alerta:" + u.id, 6, 3600_000);
  return await publicarAlerta(p, u.id, txt(p.por || u.nombre, 30));
}

// Publica una alerta (de un estudiante, o simulada desde el panel con autorId = null) y avisa a los cercanos
async function publicarAlerta(p: Record<string, unknown>, autorId: string | null, por: string, votosExtra = 0) {
  const tipo = txt(p.tipo, 30);
  if (!TIPOS[tipo]) throw new Fallo("Tipo de alerta inválido.");
  const u = { id: autorId || "panel-" + azar(4) };
  const lat = p.lat != null && p.lat !== "" ? Number(p.lat) : null, lng = p.lng != null && p.lng !== "" ? Number(p.lng) : null;
  const votos: Record<string, boolean> = {};
  for (let i = 0; i < votosExtra; i++) votos["panel-" + i] = true;
  const fila = {
    usuario: autorId, tipo, titulo: TIPOS[tipo],
    linea: txt(p.linea, 4).toLowerCase() || null, servicio: txt(p.servicio, 8).toUpperCase() || null,
    lugar: txt(p.lugar, 80), lat: Number.isFinite(lat!) ? lat : null, lng: Number.isFinite(lng!) ? lng : null,
    por: por || "Un estudiante", votos,
  };
  const { data, error } = await db.from("alertas").insert(fila).select("*").single();
  if (error) throw new Fallo("No se pudo publicar la alerta.", 500);

  // "Ya funciona normal" descarta las alertas previas de esa línea o micro
  if (tipo === "normal" && (fila.linea || fila.servicio)) {
    const desde = new Date(Date.now() - DURACION_REPORTE_MS).toISOString();
    const { data: previas } = await db.from("alertas").select("id,votos,linea,servicio").gte("creado", desde).neq("id", data.id);
    for (const x of previas || []) {
      if ((fila.linea && x.linea === fila.linea) || (fila.servicio && x.servicio === fila.servicio)) {
        await db.from("alertas").update({ votos: { ...(x.votos || {}), [u.id + "!"]: false, [u.id + "!!"]: false } }).eq("id", x.id);
      }
    }
  }

  // Avisar a los estudiantes que están cerca (o que usan esa línea)
  const usuarios = (await suscritos()).filter((x) => x.id !== u.id);
  const punto = fila.lat != null && fila.lng != null ? { lat: fila.lat, lng: fila.lng } : null;
  // Simulación del panel: le llega a quienes tienen la app abierta en la presentación (últimos 30 min)
  const destinos = autorId === null
    ? usuarios.filter((x) => Date.now() - new Date(x.visto).getTime() < 30 * 60_000)
    : usuarios.filter((x) =>
      (fila.linea && (x.lineas || []).includes(fila.linea)) ||
      (punto && puntosDe(x).some((q) => distancia(q, punto) <= (x.radio_m || 2000))));
  const que = fila.linea ? NOMBRES[fila.linea] || fila.linea : fila.servicio ? "Micro " + fila.servicio : "";
  const urgente = URGENTES.has(tipo);
  const avisados = await enviarPush(destinos, {
    title: `${urgente ? "🚨" : "📣"} ${fila.titulo}${que ? " · " + que : ""}`,
    body: `${fila.por} reporta${fila.lugar ? " en " + fila.lugar : " cerca de ti"}. ¿Sigue así? Confírmalo en la app.`,
    tag: "alerta-" + data.id, url: "./?alerta=" + data.id, fuerte: urgente,
  });
  if (avisados) await db.from("alertas").update({ avisados }).eq("id", data.id);
  return { ok: true, reporte: formaAlerta({ ...data, avisados }) };
}

async function votar(u: Usuario, p: Record<string, unknown>) {
  const { data } = await db.from("alertas").select("id,votos").eq("id", Number(p.id)).maybeSingle();
  if (!data) return { ok: false };
  await db.from("alertas").update({ votos: { ...(data.votos || {}), [u.id]: !!p.sigue } }).eq("id", data.id);
  return { ok: true };
}

// ---------------------------------------------------------------- micros (llegadas reales)
async function paradero(codigo: string) {
  const c = codigo.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10);
  const r = await conTiempo(PARADERO_URL + c, 8000, { headers: { "User-Agent": "MetroStudent/1.0" } });
  if (!r.ok) throw new Fallo("El servicio de llegadas de micros no respondió.", 502);
  const b = await r.json();
  const llegadas = [];
  for (const s of b.services || []) for (const m of s.buses || []) {
    llegadas.push({ servicio: s.id, min_desde: m.min_arrival_time, min_hasta: m.max_arrival_time, metros: m.meters_distance });
  }
  return { paradero: c, nombre: b.name, llegadas };
}

// ---------------------------------------------------------------- confiabilidad
async function confiabilidad() {
  const ahora = Date.now(), VENTANA = 7 * 86400_000;
  const inicioConf = new Date((await conf("inicio")) || new Date().toISOString()).getTime();
  const inicio = Math.max(inicioConf, ahora - VENTANA), total = Math.max(1, ahora - inicio);
  const { data } = await db.from("metro_eventos").select("linea,inicio,fin").or(`fin.is.null,fin.gte.${new Date(inicio).toISOString()}`);
  const out: Record<string, { fallas: number; simuladas: number; minutos: number; ultima: number; disponibilidad?: number | null }> = {};
  for (const e of data || []) {
    const ini = new Date(e.inicio).getTime(), fin = e.fin ? new Date(e.fin).getTime() : ahora;
    const d = out[e.linea] ||= { fallas: 0, simuladas: 0, minutos: 0, ultima: 0 };
    d.fallas++; d.minutos += (fin - Math.max(ini, inicio)) / 60000; d.ultima = Math.max(d.ultima, ini / 1000);
  }
  const suficiente = total >= 3600_000;
  for (const d of Object.values(out)) {
    d.disponibilidad = suficiente ? Math.round(Math.max(0, 100 - (d.minutos * 60000) / total * 100) * 10) / 10 : null;
    d.minutos = Math.round(d.minutos);
  }
  return { desde: inicio / 1000, dias: Math.round(total / 8640000) / 10, horas: Math.round(total / 360000) / 10, suficiente, lineas: out };
}

// ---------------------------------------------------------------- grupos
async function grupoVer(c: string) {
  const { data: g } = await db.from("grupos").select("*").eq("codigo", c.toUpperCase().trim()).maybeSingle();
  if (!g) throw new Fallo("Código de grupo no existe", 404);
  const ahora = Date.now();
  const miembros = Object.entries(g.miembros || {}).map(([k, m]) => ({ ...(m as Record<string, unknown>), id: k, activo: ahora - Number((m as { visto: number }).visto) * 1000 < 120_000 }));
  return { codigo: g.codigo, nombre: g.nombre, miembros };
}
async function grupoEstado(u: Usuario, p: Record<string, unknown>) {
  const c = txt(p.codigo, 10).toUpperCase().trim();
  const { data: g } = await db.from("grupos").select("miembros").eq("codigo", c).maybeSingle();
  if (!g) throw new Fallo("Código de grupo no existe", 404);
  const est = (p.estado || {}) as Record<string, unknown>;
  const miembros = { ...(g.miembros || {}), [u.id]: {
    nombre: txt(p.miNombre || u.nombre, 30), visto: Date.now() / 1000, viajando: !!est.viajando,
    destino: txt(est.destino, 60), llega: est.llega ?? null, atrasoMin: est.atrasoMin ?? null, afectado: txt(est.afectado, 80),
  } };
  await db.from("grupos").update({ miembros }).eq("codigo", c);
  return grupoVer(c);
}
async function grupoCrear(u: Usuario, p: Record<string, unknown>) {
  const letras = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  for (let i = 0; i < 10; i++) {
    const c = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => letras[b % letras.length]).join("");
    const { error } = await db.from("grupos").insert({ codigo: c, nombre: txt(p.nombre || "Mi curso", 40) });
    if (!error) { await grupoEstado(u, { ...p, codigo: c }); return { codigo: c, nombre: txt(p.nombre || "Mi curso", 40) }; }
  }
  throw new Fallo("No se pudo crear el grupo.", 500);
}

// ---------------------------------------------------------------- asistente IA (Claude)
const SISTEMA = `Eres el asistente de MetroStudent, una app de movilidad para estudiantes universitarios en Santiago de Chile.
Tu trabajo: ayudar al estudiante a llegar a tiempo a clases cuando el Metro o las micros fallan.

Cómo responder:
- Español de Chile, cercano y claro. Respuestas cortas (2 a 5 frases) porque se leen en el celular, a veces caminando.
- En cada mensaje recibes <contexto_app> con datos en vivo: hora actual, horario de clases, pruebas, lugares guardados,
  estado oficial de la red (metro.cl), alertas de otros estudiantes, la ruta actual y la confiabilidad de las líneas.
  Usa SOLO esos datos para afirmar cosas sobre el estado del transporte. No inventes estados, horarios ni micros.
- Los tiempos de normalización del Metro son estimaciones: dilo así ("estimado", "aprox.").
- Si el estudiante quiere ir a algún lugar, ver opciones o "¿espero o me voy?", usa la herramienta planificar_ruta.
- Si pide avisar al profe, usa avisar_profe. Si quiere avisar a su curso o grupo, usa avisar_grupo.
- Si quiere reportar algo que ve, usa reportar_problema (la app le muestra el reporte para que lo confirme antes de publicarlo).
- Si pregunta por una línea, usa ver_linea para mostrársela en el mapa.
- Cuando uses una herramienta, di en una frase qué vas a mostrar. No digas que ya enviaste algo si solo lo preparaste.
- Si la pregunta no tiene relación con moverse por Santiago o con la vida universitaria, responde breve y vuelve al tema.`;

const HERRAMIENTAS = [
  { name: "planificar_ruta", description: "Calcula y muestra en la app rutas reales en transporte público (Metro y micro) hacia un destino. Úsala cuando el estudiante quiera ir a algún lugar, comparar opciones o saber si esperar o cambiar de ruta.",
    input_schema: { type: "object", properties: {
      destino: { type: "string", description: "Lugar de destino. Usa 'universidad' o 'casa' para los lugares guardados, o un nombre/dirección de Santiago." },
      origen: { type: "string", description: "Lugar de origen. Omitir para usar la ubicación actual del estudiante." },
      cuando: { type: "string", enum: ["ahora", "salir", "llegar"], description: "ahora = salir ya; salir = salir a fecha_hora; llegar = llegar a fecha_hora." },
      fecha_hora: { type: "string", description: "Fecha y hora local en formato YYYY-MM-DDTHH:MM (solo si cuando es salir o llegar)." },
      modo: { type: "string", enum: ["todo", "metro", "micro"] } },
      required: ["destino", "cuando"], additionalProperties: false }, strict: true },
  { name: "ver_linea", description: "Muestra una línea de Metro en el mapa con sus estaciones y su estado.",
    input_schema: { type: "object", properties: { linea: { type: "string", enum: ["l1", "l2", "l3", "l4", "l4a", "l5", "l6"] } }, required: ["linea"], additionalProperties: false }, strict: true },
  { name: "avisar_profe", description: "Prepara el mensaje al profesor con el comprobante oficial de la falla y la hora estimada de llegada, para que el estudiante lo envíe.",
    input_schema: { type: "object", properties: { nota: { type: "string", description: "Detalle opcional que el estudiante quiera agregar." } }, required: [], additionalProperties: false } },
  { name: "avisar_grupo", description: "Prepara un aviso para el grupo/curso del estudiante con quiénes vienen atrasados por la falla.",
    input_schema: { type: "object", properties: {}, required: [], additionalProperties: false } },
  { name: "reportar_problema", description: "Abre el formulario de reporte prellenado (el estudiante lo confirma antes de publicarlo).",
    input_schema: { type: "object", properties: {
      tipo: { type: "string", enum: ["metro_detenido", "anden_lleno", "micro_atrasada", "micro_llena", "normal"] },
      linea: { type: "string", description: "l1..l6 o l4a si es del Metro" }, servicio: { type: "string", description: "Número de micro si aplica" }, lugar: { type: "string" } },
      required: ["tipo"], additionalProperties: false } },
];

async function asistente(u: Usuario, p: Record<string, unknown>) {
  const clave = await conf("anthropic_key");
  if (!clave) throw new Fallo("El asistente no está configurado (falta la clave de Anthropic).", 403);
  limitar("ia:" + u.id, 40, 3600_000);
  const { default: Anthropic } = await import("npm:@anthropic-ai/sdk");
  const hist = ((p.mensajes as { rol?: string; texto?: string }[]) || []).slice(-12);
  // deno-lint-ignore no-explicit-any
  const mensajes: any[] = [];
  for (const m of hist.slice(0, -1)) { const t = txt(m.texto, 2000); if (t) mensajes.push({ role: m.rol === "asistente" ? "assistant" : "user", content: t }); }
  const ultimo = txt(hist.at(-1)?.texto, 1500);
  const contexto = JSON.stringify(p.contexto || {}).slice(0, 12000);
  mensajes.push({ role: "user", content: `<contexto_app>\n${contexto}\n</contexto_app>\n\n${ultimo}` });
  while (mensajes.length && mensajes[0].role !== "user") mensajes.shift();
  const cliente = new Anthropic({ apiKey: clave, timeout: 60_000 });
  const acciones: unknown[] = [], textos: string[] = [];
  for (let i = 0; i < 4; i++) {
    // deno-lint-ignore no-explicit-any
    const resp: any = await (cliente.beta.messages.create as any)({
      model: "claude-opus-5-5", max_tokens: 4000,
      system: [{ type: "text", text: SISTEMA, cache_control: { type: "ephemeral" } }],
      tools: HERRAMIENTAS, output_config: { effort: "low" },
      betas: ["server-side-fallback-2026-07-01"], fallbacks: "default", messages: mensajes,
    });
    if (resp.stop_reason === "refusal") return { texto: "No puedo ayudarte con eso. ¿Te ayudo con tu viaje o tus clases?", acciones };
    // deno-lint-ignore no-explicit-any
    textos.push(...resp.content.filter((b: any) => b.type === "text" && b.text.trim()).map((b: any) => b.text));
    // deno-lint-ignore no-explicit-any
    const usos = resp.content.filter((b: any) => b.type === "tool_use");
    if (resp.stop_reason !== "tool_use" || !usos.length) break;
    mensajes.push({ role: "assistant", content: resp.content });
    // deno-lint-ignore no-explicit-any
    mensajes.push({ role: "user", content: usos.map((b: any) => { acciones.push({ tipo: b.name, datos: b.input || {} });
      return { type: "tool_result", tool_use_id: b.id, content: "Listo: la app lo mostrará al estudiante en pantalla." }; }) });
  }
  return { texto: textos.join("\n\n").trim() || "Listo, te lo muestro en la app.", acciones };
}

// ---------------------------------------------------------------- router
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const url = new URL(req.url);
  const ruta = url.pathname.replace(/^.*?\/api(?=\/|$)/, "") || "/";
  try {
    let p: Record<string, unknown> = {};
    if (req.method === "POST") {
      try { p = await req.json(); } catch { throw new Fallo("JSON inválido"); }
    }

    // Reloj interno: revisa metro.cl cada minuto
    if (ruta === "/cron" && req.method === "POST") {
      if (req.headers.get("x-cron-secret") !== (await conf("cron_secret"))) throw new Fallo("no autorizado", 403);
      return json(await revisarMetro());
    }
    if (ruta === "/unirse" && req.method === "POST") return json(await unirse(p));

    // Panel de la presentación (protegido con la clave del panel)
    if (ruta.startsWith("/admin/")) {
      await esAdmin(req);
      if (ruta === "/admin/control" && req.method === "GET") return json(await adminEstado());
      if (ruta === "/admin/control" && req.method === "POST") return json(await adminControl(p));
      if (ruta === "/admin/reporte" && req.method === "POST") return json(await adminReporte(p));
      if (ruta === "/admin/metro") return json(await estadoCompleto());
      throw new Fallo("No encontrado", 404);
    }
    if (ruta === "/vapid") return json({ publica: await vapid() });

    const u = await usuario(req);
    if (!u) throw new Fallo("no autorizado", 401);

    if (req.method === "GET") {
      if (ruta === "/metro") {
        return json({ ...(await estadoCompleto()), yo: { nombre: u.nombre, push: !!u.push } });
      }
      if (ruta.startsWith("/paradero/")) return json(await paradero(decodeURIComponent(ruta.slice(10))));
      if (ruta === "/confiabilidad") return json(await confiabilidad());
      if (ruta.startsWith("/grupo/")) return json(await grupoVer(decodeURIComponent(ruta.slice(7))));
    }
    if (req.method === "POST") {
      if (ruta === "/perfil") return json(await perfil(u, p));
      if (ruta === "/reportar") return json(await nuevaAlerta(u, p));
      if (ruta === "/votar") return json(await votar(u, p));
      if (ruta === "/grupo/crear") return json(await grupoCrear(u, p));
      if (ruta === "/grupo/estado") return json(await grupoEstado(u, p));
      if (ruta === "/asistente") return json(await asistente(u, p));
      if (ruta === "/probar-push") {
        if (!u.push) throw new Fallo("Activa las notificaciones primero.");
        const n = await enviarPush([{ id: u.id, push: u.push as webpush.PushSubscription }], { title: "🔔 MetroStudent", body: "¡Listo! Así te llegarán las alertas.", tag: "prueba" });
        return json({ ok: n > 0 });
      }
    }
    throw new Fallo("No encontrado", 404);
  } catch (e) {
    if (e instanceof Fallo) return json({ error: e.message }, e.status);
    console.log("error", ruta, String(e));
    return json({ error: "Error del servidor: " + String((e as Error).message || e).slice(0, 160) }, 500);
  }
});
