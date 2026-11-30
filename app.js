/* =====================================================================
 * MetroStudent — app de movilidad para estudiantes (Santiago)
 *  · Mapa con la red de Metro real (OpenStreetMap) y su estado en vivo (metro.cl)
 *  · Rutas reales en Metro y micro a cualquier destino (Google Routes API)
 *  · Navegación paso a paso, alertas por estación, "¿espero o me voy?", reportes de estudiantes
 *  · Horario de clases, aviso antes de salir y aviso al profe
 * El tiempo de normalización del Metro es un ESTIMADO (ninguna fuente oficial lo publica).
 * ===================================================================== */
(() => {
  "use strict";

  const CFG = window.METROSTUDENT_CONFIG || {};
  const KEY = (CFG.GOOGLE_MAPS_API_KEY || "").trim();
  const INTERVALO = Math.max(3, Number(CFG.INTERVALO_SEGUNDOS) || 5) * 1000;

  const AZUL = "#1747C9", AZUL_OSC = "#0B2463", AMBAR = "#F2A516";
  const COLOR_LINEA = { l1: "#E1251B", l2: "#F5B400", l3: "#8B5A2B", l4: "#0055A5", l4a: "#4F9FD5", l5: "#00A650", l6: "#9A3C96", l7: "#8C8C8C" };
  const DIAS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
  const DIAS_L = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
  const ORDEN_DIAS = [1, 2, 3, 4, 5, 6, 0];

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const leer = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const guardar = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const hhmm = (d) => new Date(d).toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit", hour12: false });
  const hoyClave = () => new Date().toISOString().slice(0, 10);
  const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+L\d+A?$/i, "").replace(/^(estacion|est\.)\s+/i, "").replace(/\s+/g, " ").trim().toLowerCase();
  const numLinea = (id) => id.slice(1).toUpperCase();
  const minTxt = (m) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`);
  const sinL = (s) => String(s || "").replace(/\s+L\d+A?$/i, "");

  function toast(msg, ms = 3200) {
    const t = $("toast"); t.textContent = msg; t.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms);
  }

  // ===================================================================
  // Estado
  // ===================================================================
  const st = {
    u: normalizarUsuario(leer("ms_usuario")),
    sim: null,
    metro: null, red: null, yaCargo: false,
    pos: null, mapa: null, mapsListo: false, capaRed: true,
    desde: null, hasta: null,
    hora: { tipo: "ahora", fecha: null },
    modoTx: "todo", filtro: "mejor",
    rutas: [], sel: -1, vista: "inicio", vistaAnt: [],
    rutaClase: null, misLineas: [],
    nav: null, lugar: null, estacion: null, linea: null,
    trazos: [], mk: {}, redObjs: null, mkReportes: [],
    avisadas: new Set(),
    reportesVistos: new Set(leer("ms_rep_vistos") || []),
    preguntados: new Set(leer("ms_rep_preg") || []),
    misReportes: new Set(leer("ms_mis_rep") || []),
  };

  function normalizarUsuario(u) {
    if (!u) return null;
    if (!u.horario) {
      u.horario = {};
      for (const d of ORDEN_DIAS) u.horario[d] = { on: d >= 1 && d <= 5, hora: u.hora || "08:30", prueba: false };
    }
    if (!u.lugares) u.lugares = {};
    if (u.destino && !u.lugares.u) u.lugares.u = u.destino;
    if (u.casa && !u.lugares.casa) u.lugares.casa = u.casa;
    delete u.destino; delete u.casa; delete u.destinoTxt; delete u.prueba;
    if (u.aviso == null) u.aviso = 15;
    return u;
  }
  const guardarU = () => guardar("ms_usuario", st.u);

  // ---------- Horario de clases ----------
  function claseDe(fecha) { const h = st.u?.horario?.[fecha.getDay()]; return h?.on ? h : null; }
  function claseHoy() { return claseDe(new Date()); }
  function hoyPrueba() { return !!claseHoy()?.prueba; }
  function proximaClase() {
    const ahora = new Date();
    for (let i = 0; i <= 7; i++) {
      const d = new Date(ahora); d.setDate(d.getDate() + i);
      const h = st.u?.horario?.[d.getDay()]; if (!h?.on) continue;
      const [hh, mm] = h.hora.split(":").map(Number); d.setHours(hh, mm, 0, 0);
      if (d > ahora) return { fecha: d, ...h, hoy: i === 0, manana: i === 1 };
    }
    return null;
  }
  const textoDia = (d) => {
    const hoy = new Date(); const m = new Date(); m.setDate(m.getDate() + 1);
    if (d.toDateString() === hoy.toDateString()) return "hoy";
    if (d.toDateString() === m.toDateString()) return "mañana";
    return DIAS_L[d.getDay()];
  };

  // ---------- Horario de funcionamiento del Metro (aprox.) ----------
  function metroAbierto(fecha) {
    const d = fecha.getDay(), m = fecha.getHours() * 60 + fecha.getMinutes();
    const abre = d === 0 ? 450 : d === 6 ? 390 : 360;
    const cierra = d === 0 ? 1350 : 1380;
    return { abierto: m >= abre && m < cierra, abre: `${String(Math.floor(abre / 60)).padStart(2, "0")}:${String(abre % 60).padStart(2, "0")}` };
  }

  // ===================================================================
  // Arranque
  // ===================================================================
  function iniciar() {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
    prepararRegistro();
    enlazarUI();
    enlazarExtras();
    if (KEY) cargarMaps(); else $("sin-mapa").hidden = false;
    fetch("data/metro_red.json").then((r) => r.json()).then((j) => { st.red = j.lineas; dibujarRed(); }).catch(() => {});
    if (st.u) mostrarApp(); else $("registro").hidden = false;
    if (st.u && API && !token()) pedirCodigo();
    $("c-ok").onclick = confirmarCodigo;
    prepararInstalar();
    activarPushSilencioso();
    setInterval(() => enviarPerfil(), 60000);
    const q = new URLSearchParams(location.search);
    if (q.get("linea")) setTimeout(() => abrirLinea(q.get("linea")), 1500);
    revisarMetro();
    setInterval(revisarMetro, INTERVALO);
  }

  function cargarMaps() {
    window.__msMaps = () => {
      st.mapsListo = true;
      montarAC("r-u-wrap", "Busca tu universidad", (p) => { st._regU = p; $("r-u-ok").textContent = "✓ " + p.nombre; });
      montarAC("r-casa-wrap", "Tu dirección o comuna", (p) => { st._regCasa = p; $("r-casa-ok").textContent = "✓ " + p.nombre; });
      if (st.u) crearMapa();
    };
    const s = document.createElement("script");
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(KEY)}&v=weekly&libraries=places,geometry&language=es&region=CL&loading=async&callback=__msMaps`;
    s.async = true; s.onerror = () => ($("sin-mapa").hidden = false);
    document.head.appendChild(s);
  }

  // Autocompletado de lugares (Places API New)
  function montarAC(contenedor, placeholder, alElegir) {
    const cont = typeof contenedor === "string" ? $(contenedor) : contenedor;
    const P = window.google?.maps?.places;
    if (!cont || !P?.Place) return null;
    // Buscador propio sobre Text Search: no depende de la cuota diaria de Autocomplete.
    cont.innerHTML = "";
    const caja = document.createElement("div"); caja.className = "ac-box";
    caja.innerHTML = `<input type="search" autocomplete="off" enterkeyhint="search"><div class="ac-lista" hidden></div>`;
    cont.appendChild(caja);
    const inp = caja.querySelector("input"), lista = caja.querySelector(".ac-lista");
    inp.placeholder = placeholder;
    let res = [], timer = 0, turno = 0;
    const pintar = (html) => { lista.innerHTML = html; lista.hidden = !html; };
    const elegir = (p) => { pintar(""); inp.value = p.nombre; alElegir(p); };
    const buscar = async () => {
      const q = inp.value.trim(), mio = ++turno;
      if (q.length < 3) return pintar("");
      pintar(`<div class="ac-item ac-info">Buscando…</div>`);
      try {
        const { places } = await P.Place.searchByText({
          textQuery: q, fields: ["displayName", "formattedAddress", "location"], region: "cl",
          locationBias: { center: { lat: -33.45, lng: -70.66 }, radius: 40000 }, maxResultCount: 6,
        });
        if (mio !== turno) return;
        res = (places || []).map((p) => ({ nombre: p.displayName, dir: p.formattedAddress, lat: p.location.lat(), lng: p.location.lng() }));
        pintar(res.length
          ? res.map((p, i) => `<button type="button" class="ac-item" data-i="${i}"><b>${esc(p.nombre)}</b><small>${esc(p.dir || "")}</small></button>`).join("")
          : `<div class="ac-item ac-info">Sin resultados. Prueba con otra palabra.</div>`);
        lista.querySelectorAll("[data-i]").forEach((b) => (b.onclick = () => elegir(res[+b.dataset.i])));
      } catch (e) {
        if (mio === turno) pintar(`<div class="ac-item ac-info">No se pudo buscar. Revisa tu conexión.</div>`);
      }
    };
    inp.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(buscar, 450); });
    inp.addEventListener("keydown", async (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault(); clearTimeout(timer);
      if (!res.length || lista.hidden) await buscar();
      if (res[0]) elegir(res[0]);
    });
    return inp;
  }

  // ===================================================================
  // Registro
  // ===================================================================
  function prepararRegistro() {
    $("r-dias").innerHTML = ORDEN_DIAS.map((d) => `<button type="button" class="dia ${d >= 1 && d <= 5 ? "on" : ""}" data-d="${d}">${DIAS[d]}</button>`).join("");
    $("r-dias").querySelectorAll(".dia").forEach((b) => (b.onclick = () => b.classList.toggle("on")));
    const ir = (n) => {
      if (n === 2 && !$("r-nombre").value.trim()) return toast("Escribe tu nombre");
      if (n === 2 && API && !$("r-codigo").value.trim()) return toast("Escribe tu código de invitación");
      document.querySelectorAll(".reg-paso").forEach((p) => (p.hidden = p.dataset.paso !== String(n)));
      document.querySelectorAll(".paso-ind span").forEach((s, i) => s.classList.toggle("on", i < n));
    };
    document.querySelectorAll("[data-sig]").forEach((b) => (b.onclick = () => ir(+b.dataset.sig)));
    $("r-nombre").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); ir(2); } });
    $("form-registro").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (API && !token()) {
        try { await unirse($("r-nombre").value.trim() || "Estudiante", $("r-codigo").value.trim()); }
        catch (err) { toast(err.message); ir(1); return; }
      }
      const hora = $("r-hora").value || "08:30", horario = {};
      const marcados = [...$("r-dias").querySelectorAll(".dia.on")].map((b) => +b.dataset.d);
      for (const d of ORDEN_DIAS) horario[d] = { on: marcados.includes(d), hora, prueba: false };
      st.u = { nombre: $("r-nombre").value.trim() || "Estudiante", horario, aviso: 15, lugares: {} };
      if (st._regU) st.u.lugares.u = st._regU;
      if (st._regCasa) st.u.lugares.casa = st._regCasa;
      guardarU();
      pedirNotificaciones();
      $("registro").hidden = true;
      mostrarApp();
      if (st.mapsListo) crearMapa();
      enviarPerfil(true); revisarMetro();
    });
  }

  function mostrarApp() {
    $("app").hidden = false;
    $("avatar-ini").textContent = (st.u.nombre || "?").trim().charAt(0).toUpperCase();
    pintarChips();
    irA("inicio");
  }

  // ===================================================================
  // UI general
  // ===================================================================
  function enlazarUI() {
    $("abrir-buscador").onclick = () => abrirPlanificador();
    $("cerrar-plan").onclick = cerrarPlanificador;
    $("invertir").onclick = () => { [st.desde, st.hasta] = [st.hasta, st.desde]; pintarCampos(); if (st.desde && st.hasta) buscarRutas(); };
    $("btn-hora").onclick = abrirHora;
    $("modos").querySelectorAll("button").forEach((b) => (b.onclick = () => {
      st.modoTx = b.dataset.m; $("modos").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
      if (st.desde && st.hasta) buscarRutas();
    }));
    $("btn-gps").onclick = () => {
      if (st.pos && st.mapa) { st.mapa.panTo(st.pos); st.mapa.setZoom(16); }
      else toast("Activa la ubicación del teléfono para usar el GPS");
    };
    $("btn-capas").onclick = () => { st.capaRed = !st.capaRed; $("btn-capas").classList.toggle("on", st.capaRed); visibilidadRed(); toast(st.capaRed ? "Red de Metro visible" : "Red de Metro oculta"); };
    $("btn-capas").classList.add("on");
    $("btn-perfil").onclick = abrirPerfil;
    $("btn-reportar").onclick = abrirReportar;
    $("ticker").onclick = () => { const l = lineasConProblema()[0]; if (l) abrirLinea(l.id); };
    $("nav-prev").onclick = () => pasoNav(-1);
    $("nav-next").onclick = () => pasoNav(1);
    $("af-cerrar").onclick = () => ($("alerta-fuerte").hidden = true);
    $("af-alt").onclick = () => { $("alerta-fuerte").hidden = true; buscarAlternativa(); };
    // Hoja arrastrable
    const asa = $("asa"); let y0 = null, est0 = null;
    asa.addEventListener("pointerdown", (e) => { y0 = e.clientY; est0 = $("hoja").dataset.estado; asa.setPointerCapture(e.pointerId); });
    asa.addEventListener("pointerup", (e) => {
      if (y0 == null) return;
      const dy = e.clientY - y0; y0 = null;
      const orden = ["min", "medio", "full"]; let i = orden.indexOf(est0);
      if (Math.abs(dy) < 8) i = est0 === "full" ? 1 : 2; else i = Math.max(0, Math.min(2, i + (dy < 0 ? 1 : -1)));
      setHoja(orden[i]);
    });
    // Modales
    $("hora-cancelar").onclick = () => ($("modal-hora").hidden = true);
    $("hora-ok").onclick = confirmarHora;
    $("hora-tipo").querySelectorAll("button").forEach((b) => (b.onclick = () => {
      $("hora-tipo").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
      $("hora-campos").hidden = b.dataset.t === "ahora";
    }));
    $("perfil-cerrar").onclick = () => ($("modal-perfil").hidden = true);
    $("p-guardar").onclick = guardarPerfil;
    $("p-notif").onclick = pedirNotificaciones;
    $("p-probar").onclick = async () => {
      try { const j = await (await apiFetch("/api/probar-push", postJSON({}))).json();
        toast(j.ok ? "Enviada: debería llegarte en unos segundos 🔔" : (j.error || "No se pudo enviar")); } catch { toast("Sin conexión"); }
    };
    $("p-borrar").onclick = () => { if (confirm("¿Borrar tus datos de este teléfono?")) { localStorage.clear(); location.reload(); } };
    $("rep-cancelar").onclick = () => ($("modal-reporte").hidden = true);
    $("rep-enviar").onclick = enviarReporte;
    $("modal-reporte").querySelectorAll(".rep-op").forEach((b) => (b.onclick = () => {
      $("modal-reporte").querySelectorAll(".rep-op").forEach((x) => x.classList.toggle("on", x === b));
      const t = b.dataset.t, metro = ["metro_detenido", "anden_lleno", "normal"].includes(t);
      const micro = ["micro_atrasada", "micro_llena", "desvio", "normal"].includes(t);
      $("rep-campo-linea").hidden = !metro; $("rep-campo-micro").hidden = !micro;
      $("rep-sos").hidden = !["accidente", "seguridad"].includes(t);
      const donde = [metro && $("rep-linea").value ? "L" + numLinea($("rep-linea").value) : "", micro && $("rep-servicio").value ? "micro " + $("rep-servicio").value : "", $("rep-lugar").value].filter(Boolean).join(" · ");
      $("rep-enviar").disabled = false;
      $("rep-enviar").textContent = `Enviar: ${b.querySelector("span").textContent}${donde ? " · " + donde : ""}`;
    }));
    document.querySelectorAll(".modal").forEach((m) => m.addEventListener("click", (e) => { if (e.target === m) m.hidden = true; }));
    if (new URLSearchParams(location.search).get("rutas")) setTimeout(() => { if (st.u?.lugares?.u) planearA(st.u.lugares.u); }, 2500);
  }

  function setHoja(estado) { $("hoja").dataset.estado = estado; $("app").dataset.hoja = estado; }

  function irA(vista, opts = {}) {
    if (!opts.sinHistorial && st.vista !== vista) st.vistaAnt.push(st.vista);
    st.vista = vista;
    render();
    if (opts.hoja) setHoja(opts.hoja);
    $("hoja-cont").scrollTop = 0;
  }
  function volver() { const v = st.vistaAnt.pop() || "inicio"; st.vista = v; render(); }

  function render() {
    const f = { inicio: vInicio, rutas: vRutas, detalle: vDetalle, lugar: vLugar, estacion: vEstacion, linea: vLinea, nav: vNav }[st.vista] || vInicio;
    f();
  }

  // ===================================================================
  // Mapa
  // ===================================================================
  const ESTILO_MAPA = [
    { elementType: "geometry", stylers: [{ color: "#F2F5FB" }] },
    { elementType: "labels.text.fill", stylers: [{ color: "#4B5D85" }] },
    { elementType: "labels.text.stroke", stylers: [{ color: "#FFFFFF" }] },
    { featureType: "water", elementType: "geometry", stylers: [{ color: "#C6D9FF" }] },
    { featureType: "landscape.man_made", elementType: "geometry", stylers: [{ color: "#ECF1FA" }] },
    { featureType: "road", elementType: "geometry", stylers: [{ color: "#FFFFFF" }] },
    { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#DCE5F7" }] },
    { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#DCE7FF" }] },
    { featureType: "road.highway", elementType: "geometry.stroke", stylers: [{ color: "#B7CBF5" }] },
    { featureType: "road.arterial", elementType: "labels.text.fill", stylers: [{ color: "#6A7BA0" }] },
    { featureType: "poi", elementType: "labels.icon", stylers: [{ saturation: -60 }, { lightness: 20 }] },
    { featureType: "poi.business", stylers: [{ visibility: "off" }] },
    { featureType: "poi.park", elementType: "geometry", stylers: [{ color: "#DDEBDD" }] },
    { featureType: "transit.line", stylers: [{ visibility: "off" }] },
    { featureType: "transit.station.rail", stylers: [{ visibility: "off" }] },
    { featureType: "transit.station.bus", elementType: "labels.icon", stylers: [{ saturation: -40 }] },
    { featureType: "administrative", elementType: "geometry.stroke", stylers: [{ color: "#C4D3F2" }] },
  ];

  function crearMapa() {
    if (st.mapa) return;
    st.mapa = new google.maps.Map($("mapa"), {
      center: { lat: -33.4489, lng: -70.6493 }, zoom: 12, styles: ESTILO_MAPA,
      disableDefaultUI: true, clickableIcons: false, gestureHandling: "greedy",
    });
    st.mapa.addListener("click", (e) => { if (!st.nav) soltarPin(e.latLng); });
    st.mapa.addListener("zoom_changed", visibilidadRed);
    dibujarRed();
    iniciarGPS();
    procesarReportes();
  }

  function iniciarGPS() {
    if (!navigator.geolocation) return;
    navigator.geolocation.watchPosition((p) => {
      const primera = !st.pos;
      st.pos = { lat: p.coords.latitude, lng: p.coords.longitude };
      if (!st.mk.yo) {
        st.mk.halo = new google.maps.Circle({ map: st.mapa, center: st.pos, radius: Math.min(p.coords.accuracy || 30, 120), strokeOpacity: 0, fillColor: AZUL, fillOpacity: .12, clickable: false });
        st.mk.yo = new google.maps.Marker({ map: st.mapa, position: st.pos, zIndex: 999, title: "Tú",
          icon: { path: google.maps.SymbolPath.CIRCLE, scale: 8, fillColor: AZUL, fillOpacity: 1, strokeColor: "#fff", strokeWeight: 3 } });
      } else { st.mk.yo.setPosition(st.pos); st.mk.halo.setCenter(st.pos); }
      if (primera) {
        if (!st.desde) st.desde = { tipo: "gps" };
        if (!st.nav && st.vista === "inicio") { st.mapa.panTo(st.pos); st.mapa.setZoom(15); }
        calcularRutaClase();
      }
      if (st.nav) seguirNav();
      enviarPerfil();
    }, () => { if (!st.desde && st.u?.lugares?.casa) st.desde = { ...st.u.lugares.casa, nombre: "Casa" }; calcularRutaClase(); },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 });
  }

  // ---------- Red de Metro dibujada (OpenStreetMap) ----------
  function dibujarRed() {
    if (!st.mapa || !st.red || st.redObjs) return;
    const objs = { lineas: {}, estaciones: {} };
    const tren = (color) => ({ path: "M -2.4,-5 2.4,-5 2.4,5 -2.4,5 z", fillColor: "#fff", fillOpacity: 1, strokeColor: color, strokeWeight: 2, scale: 1.25 });
    for (const l of st.red) {
      const path = l.ruta.map(([lat, lng]) => ({ lat, lng }));
      const casing = new google.maps.Polyline({ map: st.mapa, path, strokeColor: "#fff", strokeWeight: 9, zIndex: 20, clickable: false });
      const linea = new google.maps.Polyline({ map: st.mapa, path, strokeColor: l.color, strokeWeight: 5, zIndex: 21,
        icons: [0, 25, 50, 75].map((o) => ({ icon: tren(l.color), offset: o + "%" })) });
      linea.addListener("click", () => abrirLinea(l.id));
      objs.lineas[l.id] = { casing, linea, offsets: [0, 25, 50, 75], tren: tren(l.color) };
      for (const e of l.estaciones) {
        const k = norm(e.nombre);
        if (!objs.estaciones[k]) {
          const mk = new google.maps.Marker({ map: st.mapa, position: { lat: e.lat, lng: e.lng }, zIndex: 30, title: e.nombre });
          mk.addListener("click", () => abrirEstacion(k));
          objs.estaciones[k] = { mk, nombre: e.nombre, lat: e.lat, lng: e.lng, lineas: [] };
        }
        if (!objs.estaciones[k].lineas.includes(l.id)) objs.estaciones[k].lineas.push(l.id);
      }
    }
    st.redObjs = objs;
    actualizarRed();
    visibilidadRed();
    // Trenes en movimiento (animación ilustrativa); se detienen si la línea tiene problemas o el Metro está cerrado
    setInterval(() => {
      if (!st.capaRed || !st.redObjs || !metroAbierto(new Date()).abierto) return;
      const malas = new Set(lineasConProblema().map((l) => l.id));
      for (const [id, o] of Object.entries(st.redObjs.lineas)) {
        if (malas.has(id)) continue;
        o.offsets = o.offsets.map((x) => (x + 0.12) % 100);
        o.linea.set("icons", o.offsets.map((x) => ({ icon: o.tren, offset: x.toFixed(2) + "%" })));
      }
    }, 80);
  }

  function iconoEstacion(cerrada, combinacion, z) {
    const s = z >= 15 ? 1.25 : z >= 13 ? 1 : .8;
    return { path: google.maps.SymbolPath.CIRCLE, scale: (combinacion ? 6 : 4.6) * s * (cerrada ? 1.25 : 1),
      fillColor: cerrada ? AMBAR : "#fff", fillOpacity: 1, strokeColor: cerrada ? "#fff" : AZUL_OSC, strokeWeight: (combinacion ? 2.6 : 2) * s };
  }

  function actualizarRed() {
    if (!st.redObjs) return;
    const z = st.mapa?.getZoom() || 12;
    const cerradas = new Set();
    for (const l of lineasActuales()) for (const e of l.estaciones || []) if (!e.ok) cerradas.add(norm(e.nombre));
    for (const [k, e] of Object.entries(st.redObjs.estaciones)) {
      e.cerrada = cerradas.has(k);
      e.mk.setIcon(iconoEstacion(e.cerrada, e.lineas.length > 1, z));
      e.mk.setZIndex(e.cerrada ? 40 : 30);
    }
    const malas = new Set(lineasConProblema().map((l) => l.id));
    for (const [id, o] of Object.entries(st.redObjs.lineas)) o.linea.setOptions({ strokeOpacity: malas.has(id) ? .55 : 1 });
  }

  function visibilidadRed() {
    if (!st.redObjs || !st.mapa) return;
    const z = st.mapa.getZoom(), ver = st.capaRed;
    for (const o of Object.values(st.redObjs.lineas)) { o.casing.setVisible(ver); o.linea.setVisible(ver); }
    for (const e of Object.values(st.redObjs.estaciones)) {
      e.mk.setVisible(ver && (z >= 12 || e.cerrada || e.lineas.length > 1));
      e.mk.setIcon(iconoEstacion(e.cerrada, e.lineas.length > 1, z));
    }
  }

  // ---------- Pin al tocar el mapa ----------
  async function soltarPin(latLng) {
    const p = { lat: latLng.lat(), lng: latLng.lng(), nombre: "Punto en el mapa", dir: "Buscando dirección…" };
    st.lugar = p;
    marcador("pin", p, "pin");
    irA("lugar", { hoja: "medio" });
    try {
      const { places } = await google.maps.places.Place.searchNearby({
        fields: ["displayName", "formattedAddress", "location"], maxResultCount: 1,
        locationRestriction: { center: latLng, radius: 60 },
        rankPreference: google.maps.places.SearchNearbyRankPreference.DISTANCE,
      });
      const r = places?.[0];
      if (r) { p.nombre = r.displayName || p.nombre; p.dir = r.formattedAddress || ""; }
      else p.dir = `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`;
    } catch { p.dir = `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`; }
    if (st.vista === "lugar" && st.lugar === p) render();
  }

  function marcador(nombre, p, tipo) {
    if (st.mk[nombre]) { st.mk[nombre].setMap(null); st.mk[nombre] = null; }
    if (!p || !st.mapa) return;
    const svg = tipo === "origen"
      ? `<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26"><circle cx="13" cy="13" r="9" fill="#fff" stroke="${AZUL}" stroke-width="5"/></svg>`
      : `<svg xmlns="http://www.w3.org/2000/svg" width="38" height="48" viewBox="0 0 38 48"><path d="M19 47s15-14.6 15-26A15 15 0 0 0 4 21c0 11.4 15 26 15 26Z" fill="${tipo === "pin" ? AMBAR : AZUL_OSC}" stroke="#fff" stroke-width="3"/><circle cx="19" cy="20" r="6" fill="#fff"/></svg>`;
    st.mk[nombre] = new google.maps.Marker({
      map: st.mapa, position: { lat: p.lat, lng: p.lng }, zIndex: 900,
      icon: { url: "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg),
        scaledSize: tipo === "origen" ? new google.maps.Size(26, 26) : new google.maps.Size(38, 48),
        anchor: tipo === "origen" ? new google.maps.Point(13, 13) : new google.maps.Point(19, 47) },
    });
  }

  function encuadrar(puntos, abajo = 0.5) {
    if (!st.mapa) return;
    const b = new google.maps.LatLngBounds(); let n = 0;
    for (const p of puntos) if (p) { b.extend(p); n++; }
    if (!n) return;
    if (n === 1) { st.mapa.panTo(b.getCenter()); st.mapa.setZoom(15); return; }
    st.mapa.fitBounds(b, window.innerWidth >= 900 ? { top: 60, bottom: 60, left: 440, right: 80 } : { top: 170, bottom: window.innerHeight * abajo, left: 30, right: 70 });
  }

  // ===================================================================
  // Buscador / planificador
  // ===================================================================
  function pintarChips() {
    const L = st.u?.lugares || {}, rec = leer("ms_recientes") || [];
    const corto = (s) => (s.length > 18 ? s.slice(0, 17) + "…" : s);
    const chips = [];
    if (L.casa) chips.push({ k: "casa", t: "🏠 Casa", p: L.casa });
    if (L.u) chips.push({ k: "u", t: "🎓 " + corto(L.u.nombre), p: L.u });
    for (const r of rec.slice(0, 4)) chips.push({ k: "r", t: "🕘 " + corto(r.nombre), p: r });
    if (!L.casa) chips.push({ k: "addcasa", t: "＋ Agregar casa" });
    $("chips-lugares").innerHTML = chips.map((c, i) => `<button class="chip-l" data-i="${i}">${esc(c.t)}</button>`).join("");
    $("chips-lugares").querySelectorAll(".chip-l").forEach((b) => (b.onclick = () => {
      const c = chips[+b.dataset.i];
      if (c.k === "addcasa") return abrirPerfil();
      planearA(c.p);
    }));
  }

  function abrirPlanificador(foco = "hasta") {
    $("buscar-simple").hidden = true; $("chips-lugares").hidden = true;
    $("planificador").hidden = false; $("app").classList.add("plan");
    if (!st.desde) st.desde = st.pos ? { tipo: "gps" } : st.u?.lugares?.casa ? { ...st.u.lugares.casa, nombre: "Casa" } : null;
    pintarCampos(foco);
    pintarTxtHora();
  }

  function cerrarPlanificador() {
    if (st.nav) return;
    $("buscar-simple").hidden = false; $("chips-lugares").hidden = false;
    $("planificador").hidden = true; $("app").classList.remove("plan");
    st.hasta = null; st.rutas = []; st.sel = -1;
    limpiarTrazos(); marcador("desde"); marcador("hasta"); marcador("pin");
    st.vistaAnt = []; irA("inicio", { sinHistorial: true, hoja: "medio" });
    pintarChips();
  }

  function pintarCampos(foco) {
    const campo = (id, valor, ph, alElegir) => {
      const cont = $(id), cual = id === "campo-desde" ? "desde" : "hasta";
      if (valor && foco !== cual) {
        const gps = valor.tipo === "gps";
        cont.innerHTML = `<button class="campo-fijo ${gps ? "gps" : ""}"><span>${gps ? "📍 Tu ubicación" : esc(valor.nombre)}</span><span class="x">Cambiar</span></button>`;
        cont.querySelector("button").onclick = () => pintarCampos(cual);
      } else {
        const el = montarAC(cont, ph, (p) => { alElegir(p); pintarCampos(); if (st.desde && st.hasta) buscarRutas(); });
        if (!el) cont.innerHTML = `<div class="campo-fijo">Cargando mapa…</div>`;
        if (cual === "desde" && st.pos) {
          const b = document.createElement("button"); b.className = "campo-fijo gps"; b.style.marginTop = "6px";
          b.innerHTML = "<span>📍 Usar mi ubicación</span>";
          b.onclick = () => { st.desde = { tipo: "gps" }; pintarCampos(); if (st.hasta) buscarRutas(); };
          cont.appendChild(b);
        }
        setTimeout(() => el?.focus?.(), 50);
      }
    };
    campo("campo-desde", st.desde, "¿Desde dónde sales?", (p) => (st.desde = p));
    campo("campo-hasta", st.hasta, "¿A dónde vas?", (p) => { st.hasta = p; recordar(p); });
  }

  function recordar(p) {
    if (!p?.nombre || p.tipo === "gps") return;
    const rec = (leer("ms_recientes") || []).filter((r) => r.nombre !== p.nombre);
    rec.unshift({ nombre: p.nombre, dir: p.dir, lat: p.lat, lng: p.lng });
    guardar("ms_recientes", rec.slice(0, 6));
  }

  function planearA(p, opciones = {}) {
    st.hasta = p; recordar(p);
    if (opciones.desde) st.desde = opciones.desde;
    if (opciones.hora) { st.hora = opciones.hora; }
    abrirPlanificador("ninguno");
    if (st.desde) buscarRutas();
    else { pintarCampos("desde"); toast("¿Desde dónde sales?"); }
  }

  function punto(p) {
    if (!p) return null;
    if (p.tipo === "gps") return st.pos ? { ...st.pos, nombre: "Tu ubicación" } : null;
    return p;
  }

  // ---------- Hora del viaje ----------
  function abrirHora() {
    const sel = $("hora-dia"); sel.innerHTML = "";
    for (let i = 0; i < 7; i++) {
      const d = new Date(); d.setDate(d.getDate() + i);
      const n = DIAS_L[d.getDay()];
      sel.insertAdjacentHTML("beforeend", `<option value="${i}">${i === 0 ? "Hoy" : i === 1 ? "Mañana" : n[0].toUpperCase() + n.slice(1)} ${d.getDate()}</option>`);
    }
    const h = st.hora;
    $("hora-tipo").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.t === h.tipo));
    $("hora-campos").hidden = h.tipo === "ahora";
    if (h.fecha) {
      const dias = Math.round((new Date(h.fecha).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5);
      sel.value = String(Math.max(0, Math.min(6, dias))); $("hora-hh").value = hhmm(h.fecha);
    }
    $("modal-hora").hidden = false;
  }
  function confirmarHora() {
    const tipo = $("hora-tipo").querySelector(".on").dataset.t;
    if (tipo === "ahora") st.hora = { tipo, fecha: null };
    else {
      const d = new Date(); d.setDate(d.getDate() + Number($("hora-dia").value));
      const [hh, mm] = ($("hora-hh").value || "08:00").split(":").map(Number); d.setHours(hh, mm, 0, 0);
      st.hora = { tipo, fecha: d };
    }
    $("modal-hora").hidden = true; pintarTxtHora();
    if (st.desde && st.hasta) buscarRutas();
  }
  function pintarTxtHora() {
    const h = st.hora;
    $("txt-hora").textContent = h.tipo === "ahora" ? "Salir ahora" : `${h.tipo === "salir" ? "Salir" : "Llegar"} ${textoDia(h.fecha)} ${hhmm(h.fecha)}`;
  }

  // ===================================================================
  // Rutas (Google Routes API)
  // ===================================================================
  function idLineaMetro(tl) {
    if (!tl) return null;
    const tipo = tl.vehicle?.type || "", nombre = `${tl.nameShort || ""} ${tl.name || ""}`;
    if (!/SUBWAY|METRO_RAIL/.test(tipo) && !/l[ií]nea\s*\d/i.test(nombre) && !/^L\d/i.test(tl.nameShort || "")) return null;
    const m = nombre.match(/(\d+)\s*(a)?\b/i);
    return m ? "l" + m[1] + (m[2] ? "a" : "") : null;
  }

  async function pedirRutas(desde, hasta, { modos, salir, llegar } = {}) {
    const cuerpo = {
      origin: { location: { latLng: { latitude: desde.lat, longitude: desde.lng } } },
      destination: { location: { latLng: { latitude: hasta.lat, longitude: hasta.lng } } },
      travelMode: "TRANSIT", computeAlternativeRoutes: true, languageCode: "es-419", regionCode: "cl",
    };
    if (modos) cuerpo.transitPreferences = { allowedTravelModes: modos };
    if (llegar) cuerpo.arrivalTime = new Date(llegar).toISOString();
    else if (salir) cuerpo.departureTime = new Date(salir).toISOString();
    const r = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": KEY,
        "X-Goog-FieldMask": "routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline,routes.legs.steps,routes.travelAdvisory.transitFare" },
      body: JSON.stringify(cuerpo),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error?.message || "Error de Google Routes");
    const base = llegar ? null : salir ? new Date(salir) : new Date();
    return (j.routes || []).map((x) => analizarRuta(x, base, llegar ? new Date(llegar) : null));
  }

  function analizarRuta(r, base, llegar) {
    const pasos = r.legs?.flatMap((l) => l.steps || []) || [];
    const tramos = []; let caminar = 0, metros = 0;
    for (const p of pasos) {
      const seg = parseInt(p.staticDuration || "0", 10) || 0;
      if (p.travelMode === "TRANSIT" && p.transitDetails) {
        const td = p.transitDetails, tl = td.transitLine || {}, sd = td.stopDetails || {};
        const desde = sd.departureStop?.name || "";
        tramos.push({
          tipo: tl.vehicle?.type || "BUS", nombre: tl.nameShort || tl.name || "", color: tl.color || AZUL, colorTxt: tl.textColor || "#fff",
          linea: idLineaMetro(tl), desde, hasta: sd.arrivalStop?.name || "",
          desdeLL: sd.departureStop?.location?.latLng, hastaLL: sd.arrivalStop?.location?.latLng,
          paradero: (desde.match(/\b(P[A-Z]\d{1,5})\b/) || [])[1] || null,
          hacia: td.headsign, paradas: td.stopCount, sale: sd.departureTime ? new Date(sd.departureTime) : null,
          llega: sd.arrivalTime ? new Date(sd.arrivalTime) : null, min: Math.max(1, Math.round(seg / 60)), poly: p.polyline?.encodedPolyline,
        });
      } else {
        caminar += seg; metros += p.distanceMeters || 0;
        const ult = tramos[tramos.length - 1];
        if (ult && ult.tipo === "WALK") { ult.seg += seg; ult.metros += p.distanceMeters || 0; ult.polys.push(p.polyline?.encodedPolyline); }
        else tramos.push({ tipo: "WALK", seg, metros: p.distanceMeters || 0, polys: [p.polyline?.encodedPolyline] });
      }
    }
    tramos.forEach((t) => { if (t.tipo === "WALK") { t.min = Math.max(1, Math.round(t.seg / 60)); t.polys = t.polys.filter(Boolean); } });
    const dur = Math.round((parseInt(r.duration || "0", 10) || 0) / 60);
    const tx = tramos.filter((t) => t.tipo !== "WALK");
    let t0, tEnd;
    if (tx.length && tx[0].sale) {
      const antes = tramos.slice(0, tramos.indexOf(tx[0])).reduce((s, t) => s + t.min, 0);
      const ult = tx[tx.length - 1];
      const despues = tramos.slice(tramos.indexOf(ult) + 1).reduce((s, t) => s + t.min, 0);
      t0 = new Date(tx[0].sale - antes * 60000);
      tEnd = new Date((ult.llega || ult.sale).getTime() + despues * 60000);
    } else if (llegar) { tEnd = llegar; t0 = new Date(llegar - dur * 60000); }
    else { t0 = base || new Date(); tEnd = new Date(t0.getTime() + dur * 60000); }
    let reloj = new Date(t0);
    for (const t of tramos) {
      if (t.tipo === "WALK") { t.ini = new Date(reloj); reloj = new Date(reloj.getTime() + t.min * 60000); t.fin = new Date(reloj); }
      else { t.ini = t.sale || new Date(reloj); t.fin = t.llega || new Date(t.ini.getTime() + t.min * 60000); reloj = new Date(t.fin); }
    }
    const fare = r.travelAdvisory?.transitFare;
    return {
      min: Math.max(1, Math.round((tEnd - t0) / 60000)) || dur, t0, tEnd, caminarMin: Math.round(caminar / 60), metros, tramos,
      lineas: [...new Set(tramos.map((t) => t.linea).filter(Boolean))],
      micros: tx.filter((t) => /BUS/.test(t.tipo)).map((t) => String(t.nombre).toUpperCase()),
      transbordos: Math.max(0, tx.length - 1), tarifa: fare?.units ? Number(fare.units) : null, poly: r.polyline?.encodedPolyline,
    };
  }

  async function buscarRutas() {
    const o = punto(st.desde), d = punto(st.hasta);
    if (!KEY) return toast("Falta la API key de Google Maps");
    if (!d) return;
    if (!o) { pintarCampos("desde"); return toast("Activa tu ubicación o escribe desde dónde sales"); }
    st.rutas = []; st.sel = -1; st.buscando = true;
    marcador("pin"); marcador("desde", o, "origen"); marcador("hasta", d, "destino");
    encuadrar([o, d]);
    irA("rutas", { hoja: "medio" });
    const h = st.hora, salir = h.tipo === "salir" ? h.fecha : null, llegar = h.tipo === "llegar" ? h.fecha : null;
    const modos = st.modoTx === "metro" ? ["SUBWAY", "TRAIN", "RAIL"] : st.modoTx === "micro" ? ["BUS"] : null;
    try {
      let rs = await pedirRutas(o, d, { modos, salir, llegar });
      if (lineasConProblema().length && st.modoTx === "todo") { try { rs = rs.concat(await pedirRutas(o, d, { modos: ["BUS"], salir, llegar })); } catch {} }
      const vistos = new Set();
      rs = rs.filter((r) => { const k = r.tramos.map((t) => t.nombre || t.tipo).join("|"); if (vistos.has(k)) return false; vistos.add(k); return true; });
      st.rutas = rs; marcarAfectadas();
    } catch (e) { st.errorRutas = e.message; }
    st.buscando = false;
    if (st.vista === "rutas") render();
    if (st.rutas.length) previsualizar(st.rutas.find((r) => r.recomendada) || st.rutas[0]);
  }

  // Busca otra ruta desde donde estás (tras una alerta)
  function buscarAlternativa() {
    if (st.nav) { st.nav = null; $("app").classList.remove("navegando"); $("nav-banner").hidden = true; }
    if (st.pos) st.desde = { tipo: "gps" };
    if (!st.hasta && st.u?.lugares?.u) st.hasta = st.u.lugares.u;
    abrirPlanificador("ninguno");
    buscarRutas();
  }

  // ---------- ¿La ruta pasa por estaciones cerradas? (análisis por estación) ----------
  function indiceEst(nombres, nombre) {
    const n = norm(nombre);
    let i = nombres.indexOf(n);
    if (i < 0) i = nombres.findIndex((x) => x && (x.includes(n) || n.includes(x)));
    return i;
  }
  function estacionesDelTramo(t, l) {
    const nombres = (l.estaciones || []).map((e) => norm(e.nombre));
    const i = indiceEst(nombres, t.desde), j = indiceEst(nombres, t.hasta);
    if (i < 0 || j < 0) return null;
    return nombres.slice(Math.min(i, j), Math.max(i, j) + 1);
  }
  function tramoAfectado(t) {
    if (!t.linea) return false;
    const l = lineasActuales().find((x) => x.id === t.linea);
    if (!l || l.ok) return false;
    const cerradas = (l.estaciones || []).filter((e) => !e.ok).map((e) => norm(e.nombre));
    if (!cerradas.length) return true;                       // falla de toda la línea (retraso, etc.)
    const pasa = estacionesDelTramo(t, l);
    if (!pasa) return true;                                  // no pudimos ubicar: por precaución
    return pasa.some((n) => cerradas.includes(n));
  }
  function estacionesCerradasEnRuta(r) {
    const out = [];
    for (const t of r.tramos) {
      if (!t.linea) continue;
      const l = lineasActuales().find((x) => x.id === t.linea); if (!l || l.ok) continue;
      const cerradas = (l.estaciones || []).filter((e) => !e.ok);
      const pasa = estacionesDelTramo(t, l) || [];
      cerradas.forEach((e) => { if (pasa.includes(norm(e.nombre))) out.push(sinL(e.nombre)); });
    }
    return out;
  }
  function rutaAfectada(r) {
    const mm = microsConProblema().map((m) => m.servicio);
    return r.tramos.some(tramoAfectado) || r.micros.some((x) => mm.includes(x));
  }

  function marcarAfectadas() {
    st.rutas.forEach((r) => (r.afectada = rutaAfectada(r)));
    ordenar();
  }

  function ordenar() {
    const rs = st.rutas; if (!rs.length) return;
    const f = {
      mejor: hoyPrueba() ? (a, b) => a.tEnd - b.tEnd : (a, b) => (a.tEnd - b.tEnd) + (a.transbordos - b.transbordos) * 4 * 60000 + (a.caminarMin - b.caminarMin) * 30000,
      rapida: (a, b) => a.min - b.min,
      caminar: (a, b) => a.caminarMin - b.caminarMin || a.min - b.min,
      transbordos: (a, b) => a.transbordos - b.transbordos || a.min - b.min,
    }[st.filtro] || ((a, b) => a.min - b.min);
    rs.sort((a, b) => (a.afectada - b.afectada) || f(a, b));
    const libres = rs.filter((r) => !r.afectada);
    rs.forEach((r) => (r.recomendada = r === libres[0]));
    st.masRapida = libres.slice().sort((a, b) => a.min - b.min)[0];
    st.menosCaminar = libres.slice().sort((a, b) => a.caminarMin - b.caminarMin)[0];
  }

  function limpiarTrazos() { st.trazos.forEach((p) => p.setMap(null)); st.trazos = []; if (st.mk.micro) { clearInterval(st.mk.microT); st.mk.micro.setMap(null); st.mk.micro = null; } }
  function previsualizar(r, enfocar = true) {
    if (!st.mapa || !r || !google.maps.geometry) return;
    limpiarTrazos();
    const dec = (s) => google.maps.geometry.encoding.decodePath(s);
    const b = new google.maps.LatLngBounds();
    for (const t of r.tramos) {
      const polys = t.tipo === "WALK" ? t.polys : [t.poly].filter(Boolean);
      for (const s of polys) {
        const path = dec(s); path.forEach((p) => b.extend(p));
        if (t.tipo === "WALK") {
          st.trazos.push(new google.maps.Polyline({ map: st.mapa, path, strokeOpacity: 0, zIndex: 60,
            icons: [{ icon: { path: google.maps.SymbolPath.CIRCLE, scale: 2.6, fillOpacity: 1, fillColor: AZUL, strokeOpacity: 0 }, offset: "0", repeat: "11px" }] }));
        } else {
          const color = t.linea ? COLOR_LINEA[t.linea] || t.color : t.color || AZUL;
          st.trazos.push(new google.maps.Polyline({ map: st.mapa, path, strokeColor: "#fff", strokeWeight: 11, zIndex: 61 }));
          st.trazos.push(new google.maps.Polyline({ map: st.mapa, path, strokeColor: color, strokeWeight: 7, zIndex: 62 }));
        }
      }
    }
    animarMicro(r);
    if (enfocar && !b.isEmpty())
      st.mapa.fitBounds(b, window.innerWidth >= 900 ? { top: 60, bottom: 60, left: 440, right: 80 } : { top: 170, bottom: window.innerHeight * .48, left: 30, right: 70 });
  }

  function animarMicro(r) {
    const t = r?.tramos.find((x) => /BUS/.test(x.tipo) && x.poly);
    if (!t || !st.mapa) return;
    const path = google.maps.geometry.encoding.decodePath(t.poly);
    if (path.length < 2) return;
    const S = google.maps.geometry.spherical;
    const parada = path[0], rumbo = S.computeHeading(path[0], path[Math.min(4, path.length - 1)]);
    const inicio = S.computeOffset(parada, 650, rumbo + 180);
    st.mk.micro = new google.maps.Marker({ map: st.mapa, position: inicio, zIndex: 950, title: `Micro ${t.nombre} acercándose`,
      icon: { url: "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" width="54" height="30"><rect x="1.5" y="1.5" width="51" height="27" rx="9" fill="${esc(t.color || AZUL)}" stroke="#fff" stroke-width="3"/><text x="27" y="20" font-size="13" font-weight="800" fill="#fff" text-anchor="middle" font-family="sans-serif">${esc(t.nombre).slice(0, 5)}</text></svg>`),
        scaledSize: new google.maps.Size(54, 30), anchor: new google.maps.Point(27, 15) } });
    let f = 0;
    st.mk.microT = setInterval(() => { f = (f + 0.005) % 1.2; st.mk.micro?.setPosition(S.interpolate(inicio, parada, Math.min(1, f))); }, 50);
  }

  // ===================================================================
  // Vistas de la hoja
  // ===================================================================
  function vInicio() {
    const u = st.u, ahora = new Date(), h = ahora.getHours();
    const saludo = h >= 5 && h < 12 ? "Buenos días" : h >= 12 && h < 20 ? "Buenas tardes" : "Buenas noches";
    const ma = metroAbierto(ahora), dn = DIAS_L[ahora.getDay()];
    let html = `<div class="hola">${saludo}, ${esc(u.nombre)}</div>
      <div class="hola-sub">${dn[0].toUpperCase() + dn.slice(1)} ${ahora.getDate()} · ${ma.abierto ? "Metro funcionando" : "Metro cerrado por la noche"}</div>`;
    html += htmlAlerta();
    const pc = proximaClase(), U = u.lugares?.u;
    if (pc && U) {
      const r = st.rutaClase;
      html += `<div class="sec"><div class="tarjeta azul">
        <div class="clase-top"><div>
          <div class="clase-dia">Próxima clase · ${pc.hoy ? "hoy" : pc.manana ? "mañana" : DIAS_L[pc.fecha.getDay()]}</div>
          <div class="clase-lugar">${esc(U.nombre)}</div>
          <div class="clase-sal">${r ? `Sal a las <b>${hhmm(r.t0)}</b> · ${minTxt(r.min)} · ${r.tramos.filter((t) => t.tipo !== "WALK").map((t) => esc(t.nombre)).join(" › ")}` : st.pos || u.lugares.casa ? "Calculando tu ruta…" : "Agrega tu casa o activa el GPS para calcular tu salida"}</div>
        </div><div style="text-align:right"><div class="clase-hora">${esc(pc.hora)}</div>${pc.prueba ? `<span class="badge amb">PRUEBA</span>` : ""}</div></div>
        ${r && rutaAfectada(r) ? `<div style="margin-top:10px"><span class="badge amb">⚠ Tu ruta habitual tiene problemas</span></div>` : ""}
        <button class="btn-p" id="btn-ruta-clase">Ver ruta a clases</button></div></div>`;
    } else if (!U) {
      html += `<div class="sec"><div class="tarjeta"><b>Agrega tu universidad</b><div class="sub" style="margin:4px 0 10px">Te avisamos antes de tus clases y si hay problemas en tu ruta.</div><button class="btn-s" id="btn-add-u">Agregar</button></div></div>`;
    }
    const ls = lineasActuales();
    html += `<div class="sec"><div class="sec-tit">Red Metro <small>${st.metro ? "metro.cl · " + hhmm(st.metro.actualizado * 1000) : "cargando…"}</small></div>
      <div class="red-grid">${ls.map((l) => `<button class="red-l ${l.ok ? "" : "mal"} ${ma.abierto ? "" : "cerrado"}" data-l="${l.id}">
        <span class="num" style="background:${COLOR_LINEA[l.id] || AZUL}">${numLinea(l.id)}</span>
        <span>${esc(l.nombre)}<small>${l.ok ? (ma.abierto ? "Normal" : "Cerrada (noche)") : l.reportada ? "Reportes" : "Con problemas"}</small>${st.conf?.suficiente ? `<span class="pct">${confLinea(l.id).disponibilidad}% confiable</span>` : ""}</span></button>`).join("") || `<div class="vacio">Cargando estado…</div>`}</div></div>`;
    const rs = reportes();
    html += `<div class="sec"><div class="sec-tit">📣 Reportes de estudiantes <small>${rs.length ? rs.length + " activos" : ""}</small></div>${htmlReportes(rs)}</div>`;
    html += `<div class="sec"><div class="sec-tit">👥 Mi grupo <small>${st.grupo ? st.grupo.miembros.length + " compañeros" : ""}</small></div>${htmlGrupo()}</div>`;
    html += `<p class="fuente">Estado oficial: metro.cl · Rutas: Google Maps · Red: © OpenStreetMap<br>Los tiempos de normalización son estimados.</p>`;
    $("hoja-cont").innerHTML = html;
    enlazarAlerta(); enlazarReportes(); enlazarGrupo();
    $("hoja-cont").querySelectorAll(".red-l").forEach((b) => (b.onclick = () => abrirLinea(b.dataset.l)));
    const bc = $("btn-ruta-clase");
    if (bc) bc.onclick = () => { const p2 = proximaClase(); planearA(u.lugares.u, { hora: p2 && !(p2.hoy && p2.fecha - Date.now() < 15 * 60000) ? { tipo: "llegar", fecha: p2.fecha } : { tipo: "ahora", fecha: null } }); pintarTxtHora(); };
    const ba = $("btn-add-u"); if (ba) ba.onclick = abrirPerfil;
  }

  function vRutas() {
    const d = punto(st.hasta);
    if (st.buscando) {
      $("hoja-cont").innerHTML = `<div class="sec-tit">Buscando rutas a ${esc(d?.nombre || "")}…</div><div class="cargando"><div class="esqueleto"></div><div class="esqueleto"></div><div class="esqueleto"></div></div>`;
      return;
    }
    let html = "";
    const fechaViaje = st.hora.fecha || new Date();
    const ma = metroAbierto(st.hora.tipo === "llegar" ? new Date(fechaViaje - 3600e3) : fechaViaje);
    if (!ma.abierto) {
      html += `<div class="aviso-noche">🌙 <span>El Metro está cerrado a esa hora (abre a las ${ma.abre}). Te mostramos las micros que funcionan.</span>
        <button id="btn-manana">Ver rutas para ${textoDia(manana730())} a las 07:30</button></div>`;
    }
    html += veredicto();
    html += `<div class="filtros">${[["mejor", hoyPrueba() ? "⭐ Para tu prueba" : "⭐ Mejor"], ["rapida", "⚡ Más rápida"], ["caminar", "🚶 Menos caminata"], ["transbordos", "🔁 Menos transbordos"]]
      .map(([k, t]) => `<button class="filtro ${st.filtro === k ? "on" : ""}" data-f="${k}">${t}</button>`).join("")}</div>`;
    html += st.rutas.length ? `<div class="opciones">${st.rutas.map((r, i) => htmlOpcion(r, i)).join("")}</div>`
      : `<div class="vacio">${st.errorRutas ? "No se pudieron calcular rutas: " + esc(st.errorRutas) : "No encontramos rutas en transporte público para ese horario. Prueba con otra hora o modo."}</div>`;
    $("hoja-cont").innerHTML = html;
    st.errorRutas = null;
    $("hoja-cont").querySelectorAll(".filtro").forEach((b) => (b.onclick = () => { st.filtro = b.dataset.f; ordenar(); render(); }));
    $("hoja-cont").querySelectorAll(".opcion").forEach((b) => (b.onclick = () => { st.sel = +b.dataset.i; previsualizar(st.rutas[st.sel]); irA("detalle"); }));
    const bm = $("btn-manana");
    if (bm) bm.onclick = () => { st.hora = { tipo: "salir", fecha: manana730() }; pintarTxtHora(); buscarRutas(); };
    const bv = $("btn-veredicto"); if (bv) bv.onclick = () => { const i = st.rutas.findIndex((r) => r.recomendada); st.sel = i; previsualizar(st.rutas[i]); irA("detalle"); };
    cargarSalidasVivo();
  }
  function manana730() { const m = new Date(); if (m.getHours() >= 6) m.setDate(m.getDate() + 1); m.setHours(7, 30, 0, 0); return m; }

  function chipTramo(t) {
    if (t.tipo === "WALK") return `<span class="tramo caminar">🚶${t.min}</span>`;
    const metro = /SUBWAY|METRO/.test(t.tipo) || t.linea, ico = metro ? "Ⓜ" : /RAIL|TRAIN/.test(t.tipo) ? "🚆" : "🚌";
    const color = t.linea ? COLOR_LINEA[t.linea] || t.color : t.color;
    return `<span class="tramo" style="background:${esc(color)};color:${esc(t.colorTxt)}">${ico} ${esc(t.nombre)}</span>`;
  }

  function htmlOpcion(r, i) {
    const tags = [];
    if (r.recomendada) tags.push(`<span class="badge">${hoyPrueba() ? "⭐ Recomendada para tu prueba" : "⭐ Recomendada"}</span>`);
    if (r === st.masRapida && st.rutas.length > 1) tags.push(`<span class="badge">⚡ Más rápida</span>`);
    if (r === st.menosCaminar && st.rutas.length > 1 && r !== st.masRapida) tags.push(`<span class="badge">🚶 Menos caminata</span>`);
    if (r.afectada) {
      const cer = estacionesCerradasEnRuta(r);
      tags.push(`<span class="badge amb">⚠ ${cer.length ? "Pasa por estaciones cerradas: " + esc(cer.slice(0, 3).join(", ")) : r.tramos.some(tramoAfectado) ? "Usa una línea con problemas" : "Usa una micro con problemas"}</span>`);
    }
    const poco = r.lineas.map((id) => [id, confLinea(id)]).filter(([, c]) => c.fallas >= 2).sort((a, b) => b[1].fallas - a[1].fallas)[0];
    if (poco) tags.push(`<span class="badge amb">📉 L${numLinea(poco[0])}: ${poco[1].fallas} fallas esta semana</span>`);
    const ll = llegadaVsClase(r.tEnd);
    if (ll) tags.push(`<span class="badge ${ll.aTiempo ? "ok" : "roja"}">${ll.aTiempo ? `Llegas ${ll.dif} min antes a clases` : `${-ll.dif} min tarde a clases`}</span>`);
    const primera = r.tramos.find((t) => t.tipo !== "WALK");
    const salenEn = primera?.sale ? Math.round((primera.sale - Date.now()) / 60000) : null;
    return `<button class="opcion ${r.afectada ? "afectada" : ""} ${i === st.sel ? "sel" : ""}" data-i="${i}">
      <div class="op-cab"><span class="op-horas">${hhmm(r.t0)} → ${hhmm(r.tEnd)}</span><span class="op-min">${r.min} <small>min</small></span></div>
      <div class="tramos">${r.tramos.map(chipTramo).join('<span class="flecha">›</span>')}</div>
      <div class="op-meta">${primera ? `<span id="vivo-op-${i}">${salenEn != null && salenEn >= 0 && salenEn < 120 ? `${/BUS/.test(primera.tipo) ? "La " + esc(primera.nombre) : esc(primera.nombre)} sale en ${salenEn} min` : `Sale ${hhmm(primera.sale || r.t0)}`} · ${esc(acortar(primera.desde))}</span>` : ""}
        <span>🚶 ${r.caminarMin} min</span>${r.tarifa != null ? `<span>$${r.tarifa.toLocaleString("es-CL")}</span>` : ""}</div>
      ${tags.length ? `<div class="tags">${tags.join("")}</div>` : ""}
    </button>`;
  }
  const acortar = (s) => String(s || "").replace(/^P[A-Z]\d+-?\s*/, "").replace(/Parada\s*\d+\s*\/\s*/i, "").slice(0, 38);

  function llegadaVsClase(t) {
    const U = st.u?.lugares?.u, d = punto(st.hasta);
    if (!U || !d || Math.abs(U.lat - d.lat) > 0.003 || Math.abs(U.lng - d.lng) > 0.003) return null;
    const c = claseDe(new Date(t)); if (!c) return null;
    const e = new Date(t); const [h, m] = c.hora.split(":").map(Number); e.setHours(h, m, 0, 0);
    if (t - e > 3 * 3600e3) return null;
    const dif = Math.round((e - t) / 60000);
    return { dif, aTiempo: dif >= 0 };
  }

  function veredicto() {
    if (!lineasConProblema().length || !st.rutas.length) return "";
    const conMetro = st.rutas.filter((r) => r.afectada && r.tramos.some(tramoAfectado)).sort((a, b) => a.min - b.min)[0];
    const mejor = st.rutas.find((r) => r.recomendada);
    if (!conMetro) return "";
    const mala = lineasConProblema().find((l) => conMetro.tramos.some((t) => t.linea === l.id && tramoAfectado(t))); if (!mala) return "";
    const est = estimarNormalizacion(mala);
    // Si el viaje es a futuro, se evalúa como si la falla ocurriera a la hora en que viajas
    const base = st.hora.tipo === "ahora" ? Date.now() : conMetro.t0.getTime();
    const esperarLlega = new Date(Math.max(base + est.min * 60000, conMetro.t0) + conMetro.min * 60000);
    const irme = mejor && (mejor.tEnd <= esperarLlega - 4 * 60000 || (hoyPrueba() && mejor.tEnd < esperarLlega));
    const via = mejor ? mejor.tramos.filter((t) => t.tipo !== "WALK").map((t) => (/BUS/.test(t.tipo) ? "micro " : "") + t.nombre).join(" → ") : "";
    return `<div class="veredicto ${irme ? "irme" : "esperar"}">
      <div class="ver-preg">¿Espero o me voy?${hoyPrueba() ? " · hoy tienes prueba" : ""}</div>
      <div class="ver-resp">${irme ? `Cámbiate a ${esc(via)}` : "Espera el Metro"}</div>
      <div class="ver-det">${irme
        ? `Llegas a las <b>${hhmm(mejor.tEnd)}</b>. Si esperas a que ${esc(mala.nombre)} se normalice (≈ ${est.min} min, estimado) llegarías ~${hhmm(esperarLlega)}.`
        : `${esc(mala.nombre)} vuelve en ≈ ${est.min} min (estimado) y llegas ~${hhmm(esperarLlega)}. Cambiar de ruta no te ahorra tiempo.`}</div>
      ${irme ? `<button class="btn-p" id="btn-veredicto" style="background:#fff;color:#0B7A53;width:100%;margin-top:12px;box-shadow:none">Ver el paso a paso</button>` : ""}
    </div>`;
  }

  function vDetalle() {
    const r = st.rutas[st.sel]; if (!r) return volver();
    const d = punto(st.hasta), o = punto(st.desde), ll = llegadaVsClase(r.tEnd);
    const cer = estacionesCerradasEnRuta(r);
    let html = `<div class="det-cab"><button class="ico-btn" id="det-volver" aria-label="Volver"><svg viewBox="0 0 24 24" width="22" height="22"><path fill="currentColor" d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20z"/></svg></button>
      <div class="det-resumen"><b>${r.min} min</b> · ${hhmm(r.t0)} → ${hhmm(r.tEnd)}<div>🚶 ${r.caminarMin} min · ${r.transbordos} transbordo${r.transbordos === 1 ? "" : "s"}${r.tarifa != null ? ` · $${r.tarifa.toLocaleString("es-CL")}` : ""}${ll ? ` · ${ll.aTiempo ? `llegas ${ll.dif} min antes` : `${-ll.dif} min tarde`} a clases` : ""}</div></div></div>`;
    if (r.afectada) html += `<div class="aviso-noche" style="background:#8A5A00">⚠ ${cer.length ? `Esta ruta pasa por estaciones sin servicio: ${esc(cer.join(", "))}.` : "Esta ruta usa un servicio con problemas."} Te recomendamos otra opción.</div>`;
    html += `<div class="det-acc"><button class="btn-p" id="btn-iniciar">▶ Iniciar viaje</button>
      <button class="btn-s" id="btn-compartir">📤 Compartir llegada</button>
      <button class="btn-s" id="btn-profe">✉️ Avisar al profe</button></div><ol class="timeline">`;
    html += `<li class="tl caminar"><div class="tl-hora">${hhmm(r.t0)}</div><div class="tl-eje"><div class="tl-punto" style="width:16px;height:16px;border:4px solid ${AZUL};background:#fff;margin-top:2px"></div></div>
      <div class="tl-cuerpo"><div class="tl-tit">${esc(o?.nombre || "Origen")}</div></div></li>`;
    r.tramos.forEach((t, k) => {
      if (t.tipo === "WALK") {
        html += `<li class="tl caminar"><div class="tl-hora"></div><div class="tl-eje"><div class="tl-punto"></div></div>
          <div class="tl-cuerpo"><div class="tl-sub">🚶 Camina ${t.min} min${t.metros ? ` · ${t.metros >= 1000 ? (t.metros / 1000).toFixed(1) + " km" : t.metros + " m"}` : ""}</div></div></li>`;
      } else {
        const color = t.linea ? COLOR_LINEA[t.linea] || t.color : t.color || AZUL;
        const metro = /SUBWAY|METRO/.test(t.tipo) || t.linea, que = metro ? "Metro" : /RAIL|TRAIN/.test(t.tipo) ? "Tren" : "Micro";
        const af = tramoAfectado(t), l = t.linea && lineasActuales().find((x) => x.id === t.linea);
        html += `<li class="tl" style="--c:${esc(color)}"><div class="tl-hora">${hhmm(t.ini)}</div><div class="tl-eje"><div class="tl-punto"></div></div>
          <div class="tl-cuerpo"><div class="tl-tit">${esc(t.desde)}</div>
            <span class="tl-linea" style="background:${esc(color)};color:${esc(t.colorTxt)}">${metro ? "Ⓜ" : que === "Tren" ? "🚆" : "🚌"} ${que} ${esc(t.nombre)}</span>
            <div class="tl-sub">Dirección <b>${esc(t.hacia || "—")}</b> · ${t.paradas ? `${t.paradas} ${metro ? (t.paradas === 1 ? "estación" : "estaciones") : (t.paradas === 1 ? "parada" : "paradas")} · ` : ""}${t.min} min</div>
            ${af && l ? `<div class="tl-vivo" style="color:#8A5A00">⚠ ${esc(l.nombre)}: ${esc(l.estado)}</div>` : ""}
            <div class="tl-vivo prog" id="vivo-${k}">${t.sale ? `🕒 Sale ${hhmm(t.sale)}` : ""}</div>
          </div></li>
          <li class="tl" style="--c:${esc(color)}"><div class="tl-hora">${hhmm(t.fin)}</div><div class="tl-eje"><div class="tl-punto"></div></div>
          <div class="tl-cuerpo"><div class="tl-sub">Bájate en <b>${esc(t.hasta)}</b></div></div></li>`;
      }
    });
    html += `<li class="tl fin"><div class="tl-hora">${hhmm(r.tEnd)}</div><div class="tl-eje"><div class="tl-punto" style="border-color:${AZUL_OSC};background:${AZUL_OSC}"></div></div>
      <div class="tl-cuerpo"><div class="tl-tit">${esc(d?.nombre || "Destino")}</div><div class="tl-sub">${esc(d?.dir || "")}</div></div></li></ol>`;
    $("hoja-cont").innerHTML = html;
    $("det-volver").onclick = () => volver();
    $("btn-iniciar").onclick = () => iniciarNav(r);
    $("btn-compartir").onclick = () => compartirLlegada(r);
    $("btn-profe").onclick = () => avisarProfe(r);
    cargarVivoDetalle(r);
  }

  function vLugar() {
    const p = st.lugar; if (!p) return irA("inicio");
    $("hoja-cont").innerHTML = `<div class="lugar-tit">${esc(p.nombre)}</div><div class="lugar-sub">${esc(p.dir || "")}</div>
      <div class="lugar-acc">
        <button class="btn-p" id="l-ir">Cómo llegar</button>
        <button class="btn-s" id="l-desde">Salir desde aquí</button>
        <button class="btn-s" id="l-casa">🏠 Es mi casa</button>
        <button class="btn-s" id="l-u">🎓 Es mi universidad</button>
      </div>
      <div class="sub">Toca otro punto del mapa para cambiarlo, o busca un lugar arriba.</div>`;
    $("l-ir").onclick = () => planearA({ ...p });
    $("l-desde").onclick = () => { st.desde = { ...p }; abrirPlanificador("hasta"); marcador("pin"); marcador("desde", p, "origen"); toast("Ahora elige a dónde vas"); };
    const guardarComo = (k) => { st.u.lugares[k] = { nombre: p.nombre, dir: p.dir, lat: p.lat, lng: p.lng }; guardarU(); pintarChips(); calcularRutaClase(); toast(k === "casa" ? "Guardado como tu casa 🏠" : "Guardado como tu universidad 🎓"); };
    $("l-casa").onclick = () => guardarComo("casa");
    $("l-u").onclick = () => guardarComo("u");
  }

  function vEstacion() {
    const e = st.redObjs?.estaciones[st.estacion]; if (!e) return irA("inicio");
    const ls = lineasActuales(), ab = metroAbierto(new Date()).abierto;
    const estados = e.lineas.map((id) => ls.find((l) => l.id === id)).filter(Boolean);
    $("hoja-cont").innerHTML = `<div class="lineas-est">${e.lineas.map((id) => `<span class="num-c" style="background:${COLOR_LINEA[id]}">${numLinea(id)}</span>`).join("")}
        <span class="badge ${e.cerrada ? "amb" : ab ? "ok" : ""}">${e.cerrada ? "Sin servicio" : ab ? "Operativa" : "Cerrada (noche)"}</span></div>
      <div class="lugar-tit">Estación ${esc(sinL(e.nombre))}</div>
      <div class="lugar-sub">${estados.map((l) => `${esc(l.nombre)}: ${l.ok ? "normal" : esc(l.estado)}`).join(" · ") || "Metro de Santiago"}</div>
      <div class="lugar-acc"><button class="btn-p" id="e-ir">Cómo llegar</button><button class="btn-s" id="e-desde">Salir desde aquí</button>
        ${e.lineas.map((id) => `<button class="btn-s" data-l="${id}">Ver Línea ${numLinea(id)}</button>`).join("")}</div>`;
    const p = { nombre: "Estación " + sinL(e.nombre), dir: "Metro de Santiago", lat: e.lat, lng: e.lng };
    $("e-ir").onclick = () => planearA(p);
    $("e-desde").onclick = () => { st.desde = p; abrirPlanificador("hasta"); marcador("desde", p, "origen"); toast("Ahora elige a dónde vas"); };
    $("hoja-cont").querySelectorAll("[data-l]").forEach((b) => (b.onclick = () => abrirLinea(b.dataset.l)));
  }

  function vLinea() {
    const l = lineasActuales().find((x) => x.id === st.linea); if (!l) return irA("inicio");
    const color = COLOR_LINEA[l.id] || AZUL, est = l.ok ? null : estimarNormalizacion(l);
    const redL = st.red?.find((x) => x.id === l.id);
    const lista = l.estaciones?.length ? l.estaciones : (redL?.estaciones || []).map((e) => ({ nombre: e.nombre, ok: true }));
    $("hoja-cont").innerHTML = `<div class="det-cab"><button class="ico-btn" id="ln-volver"><svg viewBox="0 0 24 24" width="22" height="22"><path fill="currentColor" d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20z"/></svg></button>
      <span class="num-c" style="background:${color}">${numLinea(l.id)}</span><div class="det-resumen"><b>${esc(l.nombre)}</b>
      <div>${l.ok ? (metroAbierto(new Date()).abierto ? "✓ Funcionando normal · trenes en movimiento" : "Cerrada por la noche") : `${esc(l.estado)} · vuelve ≈ ${est.min} min (estimado)`}</div></div></div>
      ${htmlConfiabilidad(l.id)}
      ${l.ok ? "" : htmlAlerta(l)}
      <ol class="est-lista" style="--c:${color}">${lista.map((e) => `<li class="${e.ok ? "" : "cerrada"}" data-n="${esc(norm(e.nombre))}"><span class="bol"></span><span>${esc(sinL(e.nombre))}${e.combinacion ? ` <span class="badge">Combina ${esc(e.combinacion)}</span>` : ""}</span>${e.ok ? "" : `<span class="badge amb">Sin servicio</span>`}</li>`).join("")}</ol>`;
    $("ln-volver").onclick = () => volver();
    enlazarAlerta();
    $("hoja-cont").querySelectorAll(".est-lista li").forEach((li) => (li.onclick = () => {
      const e = st.redObjs?.estaciones[li.dataset.n];
      if (e && st.mapa) { st.mapa.panTo({ lat: e.lat, lng: e.lng }); st.mapa.setZoom(16); }
    }));
  }

  function abrirLinea(id) {
    st.linea = id; irA("linea", { hoja: "medio" });
    const redL = st.red?.find((x) => x.id === id);
    if (redL) encuadrar(redL.ruta.filter((_, i) => i % 10 === 0).map(([lat, lng]) => ({ lat, lng })), .5);
  }
  function abrirEstacion(k) {
    st.estacion = k; irA("estacion", { hoja: "medio" });
    const e = st.redObjs?.estaciones[k]; if (e && st.mapa) st.mapa.panTo({ lat: e.lat, lng: e.lng });
  }

  // ===================================================================
  // Navegación paso a paso
  // ===================================================================
  function iniciarNav(r) {
    st.nav = { r, i: 0 };
    enviarPerfil(true); // el servidor sabe qué líneas usa este viaje (para avisarle si fallan)
    $("app").classList.add("navegando");
    $("nav-banner").hidden = false;
    irA("nav", { hoja: "min" });
    actualizarNav();
    if (st.pos && st.mapa) { st.mapa.panTo(st.pos); st.mapa.setZoom(16); }
    toast("Viaje iniciado. Te avisamos si algo cambia en tu ruta 🚀");
  }
  function terminarNav() {
    st.nav = null; $("app").classList.remove("navegando"); $("nav-banner").hidden = true;
    irA("detalle", { sinHistorial: true, hoja: "medio" });
  }
  function pasoNav(d) {
    if (!st.nav) return;
    st.nav.i = Math.max(0, Math.min(st.nav.r.tramos.length, st.nav.i + d));
    actualizarNav();
  }
  function textoPaso(t, siguiente) {
    if (!t) return { ico: "🏁", tit: "¡Llegaste a tu destino!", sub: esc(punto(st.hasta)?.nombre || "") };
    if (t.tipo === "WALK") return { ico: "🚶", tit: `Camina ${t.min} min`, sub: siguiente ? `Hasta ${esc(acortar(siguiente.desde) || siguiente.desde)}` : `Hasta ${esc(punto(st.hasta)?.nombre || "tu destino")}` };
    const metro = /SUBWAY|METRO/.test(t.tipo) || t.linea, color = t.linea ? COLOR_LINEA[t.linea] || t.color : t.color;
    return { ico: `<span style="background:${esc(color)};color:#fff;border-radius:10px;padding:5px 7px;font-size:13px">${metro ? "Ⓜ" : "🚌"}${esc(t.nombre)}</span>`,
      tit: `Toma ${metro ? "el Metro" : "la micro"} ${esc(t.nombre)} → ${esc(t.hacia || "")}`, sub: `Bájate en ${esc(t.hasta)} · ${t.paradas || "?"} ${metro ? (t.paradas === 1 ? "estación" : "estaciones") : (t.paradas === 1 ? "parada" : "paradas")} · ${t.min} min` };
  }
  function actualizarNav() {
    const nv = st.nav; if (!nv) return;
    const ts = nv.r.tramos, t = ts[nv.i], p = textoPaso(t, ts[nv.i + 1]);
    $("nav-ico").innerHTML = p.ico; $("nav-tit").innerHTML = p.tit; $("nav-sub").innerHTML = p.sub;
    if (nv.dicho !== nv.i) { nv.dicho = nv.i; hablar(`${p.tit}. ${p.sub}`); }
    previsualizar(nv.r, false);
    if (t && st.mapa && !st.pos) {
      const b = new google.maps.LatLngBounds();
      (t.tipo === "WALK" ? t.polys : [t.poly]).filter(Boolean).forEach((s) => google.maps.geometry.encoding.decodePath(s).forEach((x) => b.extend(x)));
      if (!b.isEmpty()) st.mapa.fitBounds(b, { top: 140, bottom: 180, left: 40, right: 70 });
    }
    if (st.vista === "nav") render();
  }
  function seguirNav() {
    const nv = st.nav; if (!nv || !st.pos) return;
    st.mapa.panTo(st.pos);
    const t = nv.r.tramos[nv.i]; if (!t) return;
    const fin = t.tipo === "WALK" ? nv.r.tramos[nv.i + 1]?.desdeLL : t.hastaLL;
    if (fin && google.maps.geometry) {
      const dist = google.maps.geometry.spherical.computeDistanceBetween(new google.maps.LatLng(st.pos), new google.maps.LatLng(fin.latitude, fin.longitude));
      if (dist < 40) { pasoNav(1); avisarSutil("Siguiente paso", textoPaso(nv.r.tramos[nv.i], nv.r.tramos[nv.i + 1]).tit.replace(/<[^>]+>/g, "")); }
    }
  }
  function vNav() {
    const nv = st.nav; if (!nv) return irA("inicio");
    const r = nv.r, ll = llegadaVsClase(r.tEnd);
    const af = r.tramos.slice(nv.i).some(tramoAfectado), cer = estacionesCerradasEnRuta(r);
    const mala = af && lineasConProblema().find((l) => r.tramos.some((t) => t.linea === l.id && tramoAfectado(t)));
    $("hoja-cont").innerHTML = `<div class="nav-panel">
      ${mala ? `<div class="alerta" style="margin:0"><span class="alerta-tag"><i></i>Tu viaje se vio afectado</span><h3>${esc(mala.nombre)}: ${esc(mala.estado)}</h3>
        ${cer.length ? `<p>Tu ruta pasa por: ${esc(cer.join(", "))}</p>` : ""}<div class="acc"><button id="nav-recalc">🔄 Buscar otra ruta desde aquí</button></div></div>` : ""}
      <div class="nav-eta"><div><small>Llegada estimada</small><br><b>${hhmm(r.tEnd)}</b></div>
        <div style="text-align:right">${ll ? `<span class="badge ${ll.aTiempo ? "ok" : "roja"}">${ll.aTiempo ? `${ll.dif} min antes a clases` : `${-ll.dif} min tarde`}</span>` : `<small>${r.min} min de viaje</small>`}</div></div>
      <div class="nav-pasos">${r.tramos.map((t, k) => { const p = textoPaso(t, r.tramos[k + 1]);
        return `<div class="nav-paso ${k < nv.i ? "hecho" : k === nv.i ? "actual" : ""}"><span class="mini" style="${t.tipo !== "WALK" ? `background:${esc(t.linea ? COLOR_LINEA[t.linea] : t.color)}` : ""}">${t.tipo === "WALK" ? "🚶" : esc(String(t.nombre).slice(0, 4))}</span><span>${p.tit.replace(/<[^>]+>/g, "")}</span></div>`; }).join("")}
        <div class="nav-paso ${nv.i >= r.tramos.length ? "actual" : ""}"><span class="mini" style="background:${AZUL_OSC}">🏁</span><span>Llegada a ${esc(punto(st.hasta)?.nombre || "destino")}</span></div></div>
      <div class="det-acc" style="margin:0"><button class="btn-s" id="nav-voz">${st.voz ? "🔊 Voz activada" : "🔇 Activar voz"}</button><button class="btn-s" id="nav-comp">📤 Compartir llegada</button><button class="btn-fin" id="nav-fin" style="grid-column:1/-1">Terminar viaje</button></div>
    </div>`;
    $("nav-fin").onclick = terminarNav;
    $("nav-voz").onclick = () => { alternarVoz(); render(); };
    $("nav-comp").onclick = () => compartirLlegada(r);
    const rc = $("nav-recalc"); if (rc) rc.onclick = buscarAlternativa;
  }

  // ===================================================================
  // Compartir / avisar al profe
  // ===================================================================
  async function compartirLlegada(r) {
    const d = punto(st.hasta);
    const txt = `Voy en camino a ${d?.nombre || "mi destino"} con MetroStudent 🚇. Llego aprox. a las ${hhmm(r.tEnd)} (${r.tramos.filter((t) => t.tipo !== "WALK").map((t) => t.nombre).join(" → ")}).`;
    try { if (navigator.share) return await navigator.share({ text: txt }); } catch (e) { if (e?.name === "AbortError") return; }
    window.open("https://wa.me/?text=" + encodeURIComponent(txt), "_blank");
  }

  function avisarProfe(r) {
    const mala = lineasConProblema().find((l) => r.tramos.some((t) => t.linea === l.id)) || lineasConProblema()[0];
    const ll = llegadaVsClase(r.tEnd);
    const tarde = ll && !ll.aTiempo ? ` (~${-ll.dif} min tarde)` : "";
    const causa = mala ? `${mala.nombre}: ${mala.estado}${mala.mensaje ? " — " + mala.mensaje.replace(/\.\s*$/, "") : ""} (estado oficial en metro.cl, ${hhmm(new Date())}). ` : "";
    const txt = `Hola profe, soy ${st.u.nombre}. ${causa}Voy en camino y llegaré aproximadamente a las ${hhmm(r.tEnd)}${tarde}. Disculpe las molestias.`;
    if (mala) return comprobante(mala, txt, r);
    (async () => { try { if (navigator.share) return await navigator.share({ text: txt }); } catch (e) { if (e?.name === "AbortError") return; } window.open("https://wa.me/?text=" + encodeURIComponent(txt), "_blank"); })();
  }

  function comprobante(l, texto, r) {
    const W = 1080, c0 = document.createElement("canvas"); c0.width = W; c0.height = 2200;
    const g = c0.getContext("2d");
    const F = (w, s) => `${w} ${s}px "Plus Jakarta Sans", system-ui, sans-serif`;
    const escribir = (t, x, y, maxW, lh) => { let linea = ""; for (const p of String(t).split(" ")) { const pr = linea ? linea + " " + p : p; if (g.measureText(pr).width > maxW && linea) { g.fillText(linea, x, y); y += lh; linea = p; } else linea = pr; } if (linea) g.fillText(linea, x, y); return y + lh; };
    g.fillStyle = "#fff"; g.fillRect(0, 0, W, 2200);
    g.fillStyle = AZUL; g.fillRect(0, 0, W, 230);
    g.fillStyle = "#fff"; g.font = F(800, 56); g.fillText("MetroStudent", 70, 115);
    g.font = F(500, 34); g.fillText("Comprobante de interrupción del transporte", 70, 170);
    let y = 320; const ahora = new Date();
    const fila = (k, v) => { g.fillStyle = "#5B6B8D"; g.font = F(600, 30); g.fillText(k, 70, y); g.fillStyle = "#0D1B3E"; g.font = F(700, 38); y = escribir(v, 70, y + 50, W - 140, 48) + 26; };
    fila("Estudiante", st.u?.nombre || "—");
    fila("Fecha y hora", ahora.toLocaleDateString("es-CL", { weekday: "long", day: "numeric", month: "long", year: "numeric" }) + " · " + hhmm(ahora));
    fila("Línea afectada", `${l.nombre}: ${l.estado || "con problemas"}`);
    if (l.mensaje) fila("Detalle", l.mensaje);
    const af = (l.estaciones_afectadas || []).map((e) => sinL(e.nombre)).join(", "); if (af) fila("Estaciones afectadas", af);
    if (r) fila("Llegada estimada", hhmm(r.tEnd) + " · por " + r.tramos.filter((t) => t.tipo !== "WALK").map((t) => t.nombre).join(" → "));
    g.fillStyle = "#EAF0FF"; g.fillRect(70, y, W - 140, 110);
    g.fillStyle = AZUL; g.font = F(600, 28);
    escribir(`Fuente: estado oficial de la red en metro.cl, consultado a las ${hhmm((st.metro?.actualizado || ahora / 1000) * 1000)}.`, 95, y + 45, W - 190, 36);
    const H = Math.max(1080, y + 180), c = document.createElement("canvas"); c.width = W; c.height = H;
    const g2 = c.getContext("2d"); g2.fillStyle = "#fff"; g2.fillRect(0, 0, W, H); g2.drawImage(c0, 0, 0); g2.fillStyle = AZUL; g2.fillRect(0, H - 24, W, 24);
    if (l.simulada && !l.panel) { g2.save(); g2.translate(W / 2, H / 2); g2.rotate(-.4); g2.fillStyle = "rgba(242,165,22,.35)"; g2.font = F(800, 120); g2.textAlign = "center"; g2.fillText("SIMULACIÓN", 0, 0); g2.restore(); }
    c.toBlob(async (blob) => {
      const archivo = new File([blob], `comprobante-metro-${hoyClave()}.png`, { type: "image/png" });
      try { if (navigator.canShare?.({ files: [archivo] })) return await navigator.share({ files: [archivo], title: "Aviso de atraso", text: texto }); }
      catch (e) { if (e?.name === "AbortError") return; }
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = archivo.name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      try { await navigator.clipboard.writeText(texto); } catch {}
      window.open("https://wa.me/?text=" + encodeURIComponent(texto), "_blank");
      toast("Comprobante descargado y mensaje listo ✓", 4500);
    }, "image/png");
  }

  // ===================================================================
  // Estado del Metro, alertas y reportes
  // ===================================================================

  // ---------- Servidor en la nube (Supabase): invitación, perfil y notificaciones push ----------
  const API = String(CFG.API_URL || "").replace(/\/$/, "");
  const token = () => leer("ms_token");
  async function apiFetch(ruta, init = {}) {
    const url = API ? API + ruta.replace(/^\/api/, "") : ruta;
    const headers = { ...(init.headers || {}) };
    if (token()) headers["x-ms-token"] = token();
    const r = await fetch(url, { cache: "no-store", ...init, headers });
    if (r.status === 401 && API) pedirCodigo();
    return r;
  }
  const postJSON = (datos) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(datos) });

  async function unirse(nombre, codigo) {
    const r = await apiFetch("/api/unirse", postJSON({ nombre, codigo }));
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.token) throw new Error(j.error || "No se pudo validar el código");
    guardar("ms_token", j.token);
    return j;
  }
  function pedirCodigo() {
    if (!API || !st.u || !$("registro").hidden) return;
    $("modal-codigo").hidden = false;
  }
  async function confirmarCodigo() {
    const c = $("c-codigo").value.trim();
    if (!c) return toast("Escribe el código");
    try {
      await unirse(st.u?.nombre || "Estudiante", c);
      $("modal-codigo").hidden = true; toast("¡Listo! Ya estás dentro ✓");
      enviarPerfil(true); revisarMetro(); activarPushSilencioso();
    } catch (e) { toast(e.message); }
  }

  const b64u = (s) => { const pad = "=".repeat((4 - (s.length % 4)) % 4); const b = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };
  const esIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const instalada = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

  async function suscribirPush() {
    if (!API || !token()) return { ok: false, motivo: "sin-servidor" };
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return { ok: false, motivo: esIOS() && !instalada() ? "ios-instalar" : "no-soportado" };
    try {
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        const { publica } = await (await apiFetch("/api/vapid")).json();
        sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(publica) });
      }
      const r = await apiFetch("/api/perfil", postJSON({ push: sub.toJSON() }));
      return { ok: r.ok };
    } catch (e) { console.warn("push", e); return { ok: false, motivo: "error" }; }
  }
  function activarPushSilencioso() {
    if ("Notification" in window && Notification.permission === "granted") suscribirPush();
  }

  // Le cuenta al servidor dónde estás y qué líneas usas, para que te lleguen solo las alertas que te afectan
  let _perfilT = 0, _perfilPos = null;
  function enviarPerfil(forzar = false) {
    if (!API || !token()) return;
    const ahora = Date.now(), pos = st.pos;
    const movio = pos && (!_perfilPos || Math.hypot(pos.lat - _perfilPos.lat, pos.lng - _perfilPos.lng) > 0.003);
    if (!forzar && !(movio && ahora - _perfilT > 60000) && ahora - _perfilT < 5 * 60000) return;
    _perfilT = ahora; if (pos) _perfilPos = { ...pos };
    const L = st.u?.lugares || {}, lug = {};
    for (const k of ["casa", "u"]) if (L[k]?.lat != null) lug[k] = { lat: L[k].lat, lng: L[k].lng };
    let activa = null; try { activa = rutaActiva(); } catch {}
    const lineas = [...new Set([...(st.misLineas || []), ...(activa?.lineas || [])])];
    apiFetch("/api/perfil", postJSON({ nombre: st.u?.nombre, lat: pos?.lat, lng: pos?.lng, lugares: lug, lineas })).catch(() => {});
  }

  // Banner "Instalar app" (Android: botón; iPhone: instrucciones de Safari)
  let _promptInstalar = null;
  function prepararInstalar() {
    if (instalada() || leer("ms_inst_cerrado") === hoyClave()) return;
    const mostrar = (html, boton) => {
      $("inst-txt").innerHTML = html; $("inst-btn").hidden = !boton; $("instalar").hidden = false;
    };
    $("inst-x").onclick = () => { $("instalar").hidden = true; guardar("ms_inst_cerrado", hoyClave()); };
    $("inst-btn").onclick = async () => { if (!_promptInstalar) return; _promptInstalar.prompt(); await _promptInstalar.userChoice; _promptInstalar = null; $("instalar").hidden = true; };
    window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); _promptInstalar = e; mostrar("<b>Instala MetroStudent</b>Queda como app y te llegan las alertas aunque esté cerrada.", true); });
    if (esIOS()) mostrar("<b>Instálala en tu iPhone</b>Toca <b style='display:inline'>Compartir ⬆️</b> y luego <b style='display:inline'>“Agregar a inicio”</b>. Así te llegan las alertas.", false);
  }

  function idTelefono() { let id = leer("ms_id"); if (!id) { id = Math.random().toString(36).slice(2, 10); guardar("ms_id", id); } return id; }

  async function revisarMetro() {
    try {
      const r = await apiFetch(`/api/metro?c=${idTelefono()}&n=${encodeURIComponent(st.u?.nombre || "")}`, { cache: "no-store" });
      const j = await r.json(); if (!r.ok || j.error) throw new Error(j.error);
      const firmaAnt = firma(); st.metro = j;
      $("btn-ia").hidden = j.asistente === false; // sin clave de Anthropic, el asistente no se muestra
      const cambio = firmaAnt !== firma();
      actualizarRed(); visibilidadRed(); pintarTicker();
      if (st.rutas.length && cambio) marcarAfectadas();
      if (["inicio", "linea", "estacion", "nav"].includes(st.vista) || (cambio && ["rutas", "detalle"].includes(st.vista))) {
        const y = $("hoja-cont").scrollTop; render(); $("hoja-cont").scrollTop = y;
      }
      evaluarAlertas();
      procesarReportes();
      st.yaCargo = true;
      revisarAvisoSalida();
      cargarConfiabilidad();
      sincronizarGrupo();
    } catch { /* sin conexión: se mantiene lo último */ }
  }
  const firma = () => JSON.stringify([lineasConProblema().map((l) => l.id + l.estado + (l.estaciones || []).filter((e) => !e.ok).length), microsConProblema().map((m) => m.servicio)]);

  function lineasActuales() {
    const ls = (st.metro?.lineas || []).map((l) => ({ ...l, estaciones: (l.estaciones || []).map((e) => (typeof e === "string" ? { nombre: e, ok: true } : { ...e })) }));
    if (st.sim) {
      const l = ls.find((x) => x.id === (st.misLineas[0] || "l1"));
      if (l) {
        const ini = Math.floor(l.estaciones.length / 3), tramo = l.estaciones.slice(ini, ini + 4);
        tramo.forEach((e) => (e.ok = false));
        Object.assign(l, { ok: false, simulada: true, falla_desde: st.sim.desde, estado: "Servicio interrumpido (simulación)",
          mensaje: `Sin servicio entre ${sinL(tramo[0]?.nombre)} y ${sinL(tramo[tramo.length - 1]?.nombre)}.`, estaciones_afectadas: tramo.map((e) => ({ nombre: e.nombre, estado: "Cerrada" })) });
      }
    }
    for (const l of ls) {
      if (!l.ok) continue;
      const r = reportes().filter((x) => x.tipo === "metro_detenido" && x.linea === l.id && x.si >= 2).sort((a, b) => b.si - a.si)[0];
      if (r) Object.assign(l, { ok: false, reportada: true, falla_desde: r.t, estado: `Detenido según ${r.si} estudiantes`,
        mensaje: `Reportado${r.lugar ? " en " + r.lugar : ""}. Metro aún no lo informa.`, estaciones_afectadas: [] });
    }
    return ls;
  }
  function lineasConProblema() { return lineasActuales().filter((l) => !l.ok); }
  function microsConProblema() { return st.metro?.micros || []; }

  function estimarNormalizacion(l) {
    const txt = `${l.estado} ${l.mensaje} ${(l.estaciones_afectadas || []).map((e) => e.estado + " " + e.mensaje).join(" ")}`.toLowerCase();
    let base = 30;
    if (/suspend|interrump|sin servicio|detenid|falla/.test(txt)) base = 40;
    else if (/cerrad|cierre|restring/.test(txt)) base = 20;
    else if (/retras|demora|mayor tiempo|lent|frecuencia/.test(txt)) base = 15;
    const lleva = l.falla_desde ? (Date.now() / 1000 - l.falla_desde) / 60 : 0;
    if (l.normaliza_min) return { min: Math.max(1, Math.round(l.normaliza_min - lleva)) };
    return { min: Math.max(5, Math.round((base - lleva) / 5) * 5) };
  }

  function pintarTicker() {
    const m = lineasConProblema(), mi = microsConProblema(), t = $("ticker");
    if (!m.length && !mi.length) { t.hidden = true; return; }
    const txt = [...m.map((l) => `${l.nombre}: ${l.estado}`), ...mi.map((x) => `Micro ${x.servicio}: ${x.mensaje}`)].join(" · ");
    t.innerHTML = `<span class="dot"></span><span>${esc(txt)}</span>`; t.hidden = false;
  }

  // Ruta que el estudiante está usando ahora (navegación > ruta elegida > ruta a clases)
  function rutaActiva() { return st.nav?.r || st.rutas[st.sel] || st.rutaClase || null; }

  function htmlAlerta(soloLinea) {
    const malas = soloLinea ? [soloLinea] : lineasConProblema();
    const ra = rutaActiva();
    const rel = soloLinea ? malas : ra ? malas.filter((l) => ra.tramos.some((t) => t.linea === l.id && tramoAfectado(t))) : [];
    const l = rel[0] || (soloLinea ? null : malas[0]);
    if (!l) {
      const mm = microsConProblema().filter((m) => !st.rutaClase || st.rutaClase.micros.includes(m.servicio));
      if (!mm.length) return "";
      return `<div class="alerta"><span class="alerta-tag"><i></i>Micro con problemas</span><h3>Micro ${esc(mm[0].servicio)}: ${esc(mm[0].mensaje)}</h3><p>Te buscamos otra forma de llegar.</p>
        <div class="acc"><button data-acc="rutas">Ver cómo llegar por otro camino</button></div></div>`;
    }
    const est = estimarNormalizacion(l), mia = !!rel.length && !soloLinea;
    const af = (l.estaciones_afectadas || []).map((e) => sinL(e.nombre)).slice(0, 6).join(", ");
    return `<div class="alerta">
      <span class="alerta-tag ${l.simulada && !l.panel ? "sim" : ""}"><i></i>${l.simulada && !l.panel ? "SIMULACIÓN · " : ""}${l.reportada ? "📣 Reportado por estudiantes · no oficial · " : ""}${mia ? "Afecta tu ruta" : "Alerta Metro"}</span>
      <h3>${esc(l.nombre)}: ${esc(l.estado || "con problemas")}</h3>
      ${l.mensaje ? `<p>${esc(l.mensaje)}</p>` : ""}${af ? `<p>Estaciones afectadas: ${esc(af)}</p>` : ""}
      ${!metroAbierto(new Date()).abierto && !l.panel && !l.simulada
        ? `<div class="vuelve"><span>El Metro está cerrado ahora. Revisa esta alerta antes de salir mañana.</span></div>`
        : `<div class="vuelve"><span>Vuelve a la normalidad en</span><b>≈ ${est.min} min</b><small>(estimado, ~${hhmm(Date.now() + est.min * 60000)})</small></div>`}
      <div class="acc">${st.u?.lugares?.u || st.hasta ? `<button data-acc="rutas">¿Espero o me voy? Ver opciones</button>` : ""}
        <button class="sec2" data-acc="profe" data-l="${l.id}">✉️ Avisar a mi profe (con comprobante)</button></div></div>`;
  }
  function enlazarAlerta() {
    $("hoja-cont").querySelectorAll("[data-acc]").forEach((b) => (b.onclick = () => {
      if (b.dataset.acc === "rutas") return buscarAlternativa();
      const l = lineasActuales().find((x) => x.id === b.dataset.l); if (!l) return;
      const r = st.rutas.find((x) => x.recomendada) || st.rutaClase;
      const txt = `Hola profe, soy ${st.u.nombre}. ${l.nombre}: ${l.estado}${l.mensaje ? " — " + l.mensaje.replace(/\.\s*$/, "") : ""} (estado oficial en metro.cl, ${hhmm(new Date())}). ${r ? `Estimo llegar a las ${hhmm(r.tEnd)}.` : "Llegaré más tarde de lo previsto."} Disculpe las molestias.`;
      comprobante(l, txt, r);
    }));
  }

  /* Alertas con dos intensidades:
   *  · FUERTE (pantalla completa): la falla toca estaciones por las que pasa TU ruta.
   *  · SUTIL (aviso informativo): la falla existe, pero tu ruta no pasa por ahí. */
  function evaluarAlertas() {
    const malas = lineasConProblema(), micros = microsConProblema();
    const vigentes = new Set([...malas.map((l) => l.id + "|" + firmaLinea(l)), ...micros.map((m) => "m" + m.servicio)]);
    st.avisadas.forEach((id) => { if (!vigentes.has(id)) st.avisadas.delete(id); });
    const ra = rutaActiva();
    for (const l of malas) {
      const k = l.id + "|" + firmaLinea(l);
      if (st.avisadas.has(k)) continue;
      st.avisadas.add(k);
      const est = estimarNormalizacion(l);
      const tramo = ra && ra.tramos.find((t, idx) => t.linea === l.id && tramoAfectado(t) && (!st.nav || idx >= st.nav.i));
      if (tramo) alertaFuerte(l, ra, est);
      else if (st.yaCargo || l.panel) {
        const af = (l.estaciones_afectadas || []).map((e) => sinL(e.nombre));
        avisarSutil(`ℹ️ ${l.nombre}: ${l.estado}`, `${af.length ? `Entre ${af[0]} y ${af[af.length - 1]}. ` : ""}${ra ? "Tu ruta no pasa por ahí: puedes seguir normal." : `Vuelve ≈ ${est.min} min (estimado).`}`);
      }
    }
    for (const m of micros) {
      const k = "m" + m.servicio; if (st.avisadas.has(k)) continue; st.avisadas.add(k);
      if (ra?.micros.includes(m.servicio)) alertaFuerteMicro(m, ra);
      else avisarSutil(`ℹ️ Micro ${m.servicio}: ${m.mensaje}`, ra ? "No es parte de tu ruta." : "Toca para ver alternativas.");
    }
  }
  const firmaLinea = (l) => (l.estaciones || []).filter((e) => !e.ok).map((e) => norm(e.nombre)).join(",") + l.estado;

  function alertaFuerte(l, r, est) {
    const cer = estacionesCerradasEnRuta(r);
    $("af-tag").textContent = st.nav ? "Tu viaje en curso se vio afectado" : "Afecta tu ruta";
    $("af-tit").textContent = `${l.nombre}: ${l.estado}`;
    $("af-txt").innerHTML = cer.length
      ? `Tu ruta pasa por <b>${esc(cer.join(", "))}</b>, que ${cer.length > 1 ? "están" : "está"} sin servicio.`
      : esc(l.mensaje || "Hay problemas en el tramo que vas a usar.");
    $("af-vuelve").innerHTML = `Vuelve a la normalidad en <b>≈ ${est.min} min</b> <small>(estimado)</small>`;
    $("alerta-fuerte").hidden = false;
    hablar(`Atención. ${l.nombre}: ${l.estado}. ${cer.length ? "Tu ruta pasa por " + cer.join(", ") + ", sin servicio." : ""} Toca ver otro camino.`);
    notificar(`⚠ ${l.nombre}: afecta tu ruta`, cer.length ? `Pasas por ${cer.join(", ")}, sin servicio. Toca para ver otra ruta.` : l.estado);
    try { navigator.vibrate?.([400, 150, 400, 150, 400]); } catch {}
    sonar(3);
    if (st.vista === "nav") render();
  }
  function alertaFuerteMicro(m, r) {
    $("af-tag").textContent = "Afecta tu ruta";
    $("af-tit").textContent = `Micro ${m.servicio}: ${m.mensaje}`;
    $("af-txt").textContent = "La micro que ibas a tomar viene con problemas.";
    $("af-vuelve").textContent = "";
    $("alerta-fuerte").hidden = false;
    try { navigator.vibrate?.([400, 150, 400]); } catch {}
    sonar(2);
  }

  // Aviso tipo notificación (sutil e informativo)
  function avisarSutil(titulo, cuerpo) {
    const b = $("push");
    b.querySelector(".push-tit").textContent = titulo; b.querySelector(".push-txt").textContent = cuerpo;
    b.hidden = false; b.classList.remove("sale"); void b.offsetWidth; b.classList.add("entra");
    clearTimeout(avisarSutil._t); avisarSutil._t = setTimeout(() => { b.classList.add("sale"); setTimeout(() => (b.hidden = true), 400); }, 6000);
    b.onclick = () => { b.hidden = true; const l = lineasConProblema()[0]; if (l) abrirLinea(l.id); };
    try { navigator.vibrate?.(80); } catch {}
  }
  // Aviso con sonido y vibración (para reportes y aviso de salida)
  function avisar(titulo, cuerpo) {
    notificar(titulo, cuerpo);
    avisarSutil(titulo, cuerpo);
    $("push").onclick = () => { $("push").hidden = true; if (st.nav) irA("nav", { hoja: "medio" }); else buscarAlternativa(); };
    try { navigator.vibrate?.([200, 100, 200]); } catch {}
    sonar(2);
  }
  function sonar(n) {
    try {
      const ctx = sonar._ctx || (sonar._ctx = new (window.AudioContext || window.webkitAudioContext)());
      for (let i = 0; i < n; i++) {
        const t = i * .2, o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = i % 2 ? 660 : 880;
        g.gain.setValueAtTime(.0001, ctx.currentTime + t); g.gain.exponentialRampToValueAtTime(.25, ctx.currentTime + t + .02); g.gain.exponentialRampToValueAtTime(.0001, ctx.currentTime + t + .16);
        o.connect(g).connect(ctx.destination); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + .17);
      }
    } catch {}
  }
  async function notificar(titulo, cuerpo, tag = "metrostudent") {
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    const op = { body: cuerpo, icon: "icon.svg", badge: "icon.svg", tag, data: { url: "./?rutas=1" } };
    try { const reg = await navigator.serviceWorker?.getRegistration(); if (reg) return reg.showNotification(titulo, op); } catch {}
    try { new Notification(titulo, op); } catch {}
  }
  function pintarEstadoNotif() {
    const el = $("p-notif-estado"); if (!el) return;
    if (esIOS() && !instalada()) el.textContent = "En iPhone las alertas llegan solo con la app instalada (Compartir → Agregar a inicio).";
    else if (!("Notification" in window)) el.textContent = "Este navegador no permite notificaciones.";
    else el.textContent = Notification.permission === "granted" ? (st.metro?.yo?.push ? "✓ Recibes alertas aunque la app esté cerrada." : "Permiso dado; toca el botón para terminar de activarlas.") : "Aún no activas las notificaciones.";
  }
  async function pedirNotificaciones() {
    if (!("Notification" in window)) return toast(esIOS() && !instalada() ? "En iPhone primero instala la app: Compartir → Agregar a inicio" : "Este navegador no permite notificaciones", 6000);
    const r = await Notification.requestPermission();
    if (r !== "granted") return toast("Notificaciones desactivadas: actívalas en los ajustes del teléfono");
    const sp = await suscribirPush();
    if (sp.ok) toast("Notificaciones activadas ✓ Te llegarán aunque la app esté cerrada");
    else if (sp.motivo === "ios-instalar") toast("En iPhone primero instala la app: Compartir → Agregar a inicio", 6000);
    else toast("Notificaciones activadas ✓");
    pintarEstadoNotif();
  }

  // ---------- Ruta a clases (alertas y aviso de salida) ----------
  async function calcularRutaClase() {
    const U = st.u?.lugares?.u, pc = proximaClase(), o = st.pos || st.u?.lugares?.casa;
    if (!KEY || !U || !o || !pc) return;
    try {
      const rs = await pedirRutas(o, U, { llegar: pc.fecha });
      if (!rs.length) return;
      st.rutaClase = rs.sort((a, b) => b.t0 - a.t0)[0];
      st.misLineas = st.rutaClase.lineas;
      enviarPerfil(true);
      if (st.vista === "inicio") render();
    } catch {}
  }

  function revisarAvisoSalida() {
    const u = st.u, r = st.rutaClase, pc = proximaClase();
    if (!u?.aviso || !r || !pc?.hoy) return;
    const sal = r.t0, clave = "ms_aviso_" + hoyClave();
    if (leer(clave) || Date.now() < sal - u.aviso * 60000 || Date.now() > +sal + 5 * 60000) return;
    guardar(clave, true);
    const prueba = pc.prueba ? " Hoy tienes PRUEBA." : "";
    if (rutaAfectada(r)) return avisar(`Sal a las ${hhmm(sal)} · tu ruta tiene problemas`, `Te recomendamos irte por otro camino.${prueba}`);
    avisoMicro(r, sal, prueba);
  }
  async function avisoMicro(r, sal, prueba) {
    const i = r.tramos.findIndex((t) => t.tipo !== "WALK"), m = r.tramos[i];
    const caminar = r.tramos.slice(0, i).reduce((s, t) => s + t.min, 0);
    const p = await vivoParadero(m);
    const a = p?.find((x) => (x.min_desde ?? 0) >= caminar);
    if (a) { const h = a.min_desde - caminar;
      return avisar(h <= 3 ? `¡Sal ahora! La ${m.nombre} pasa en ${a.min_desde} min` : `Tu micro ${m.nombre} pasa en ${a.min_desde}–${a.min_hasta} min`,
        `Estás a ${caminar} min caminando del paradero.${h <= 3 ? " Si esperas, la pierdes." : ` Puedes esperar ${h} min.`}${prueba}`); }
    avisar(`Sal a las ${hhmm(sal)} para llegar a clases`, `Tu ruta está normal (${r.min} min).${prueba}`);
  }

  // ---------- App oficial de Red (para ver cuándo llega la micro) ----------
  function linkRed(paradero) {
    const url = esIOS() ? "https://apps.apple.com/cl/app/red-metropolitana-de-movilidad/id1467398521"
      : /android/i.test(navigator.userAgent) ? "https://play.google.com/store/apps/details?id=com.sonda.wiu"
      : "https://www.red.cl/planifica-tu-viaje/cuando-llega/";
    return `<a class="link-red" href="${url}" target="_blank" rel="noopener">🚌 ${paradero ? `Paradero ${esc(paradero)} · ` : ""}Ver cuándo llega en Red ↗</a>`;
  }

  // ---------- Micros en vivo (Red vía /api/paradero) ----------
  async function vivoParadero(t) {
    if (!t?.paradero || !/BUS/.test(t.tipo)) return null;
    if (st.paraderoOff && Date.now() < st.paraderoOff) return null; // la fuente está caída: no insistir
    try {
      const resp = await apiFetch(`/api/paradero/${encodeURIComponent(t.paradero)}`, { cache: "no-store" });
      if (!resp.ok) { st.paraderoOff = Date.now() + 120000; return null; }
      const j = await resp.json();
      const p = (j.llegadas || []).filter((x) => String(x.servicio).toUpperCase() === String(t.nombre).toUpperCase());
      return p.length ? p : null;
    } catch { return null; }
  }
  function cargarSalidasVivo() {
    st.rutas.forEach(async (r, i) => {
      const t = r.tramos.find((x) => x.tipo !== "WALK"); const p = await vivoParadero(t);
      const el = $(`vivo-op-${i}`); if (p && el) el.innerHTML = `<span class="vivo">🟢 En vivo: la ${esc(t.nombre)} llega en ${p[0].min_desde}–${p[0].min_hasta} min</span>`;
    });
  }
  function cargarVivoDetalle(r) {
    r.tramos.forEach(async (t, k) => {
      const p = await vivoParadero(t); const el = $(`vivo-${k}`);
      if (p && el) { el.className = "tl-vivo"; el.textContent = `🟢 En vivo: llega en ${p[0].min_desde}–${p[0].min_hasta} min${p[1] ? ` · la siguiente en ${p[1].min_desde}–${p[1].min_hasta}` : ""}`; }
      else if (el && /BUS/.test(t.tipo || "")) el.innerHTML = linkRed(t.paradero);
    });
  }

  // ---------- Reportes de estudiantes (tipo Waze) ----------
  const ICONO_REPORTE = { metro_detenido: "⛔", anden_lleno: "👥", micro_atrasada: "⏳", micro_llena: "🚌", desvio: "↪️", corte: "🚧", accidente: "🚨", seguridad: "⚠️", normal: "✅" };
  const reportes = () => st.metro?.reportes || [];
  const haceMin = (t) => Math.max(0, Math.round((Date.now() / 1000 - t) / 60));
  const lugarRep = (r) => [r.linea ? "L" + numLinea(r.linea) : "", r.servicio ? "micro " + r.servicio : "", r.lugar].filter(Boolean).join(" · ");

  function htmlReportes(rs) {
    if (!rs.length) return `<div class="vacio">Nadie ha reportado problemas. Si ves algo, avisa con 📣.</div>`;
    return `<div class="reportes">${rs.slice().reverse().map((r) => `<div class="reporte ${r.tipo === "normal" ? "ok" : ""}"><span class="rep-ico">${ICONO_REPORTE[r.tipo] || "📣"}</span>
      <div class="rep-txt"><b>${esc(r.titulo)}</b><small>${esc(lugarRep(r))} · hace ${haceMin(r.t)} min · ${esc(r.por)}</small><small>👍 ${r.si} confirman${r.no ? ` · 👎 ${r.no} dicen que ya no` : ""}</small></div>
      ${st.misReportes.has(r.id) ? `<span class="badge">Tuyo</span>` : `<div class="rep-votos"><button data-v="1" data-id="${r.id}">👍</button><button data-v="0" data-id="${r.id}">👎</button></div>`}</div>`).join("")}</div>`;
  }
  function enlazarReportes() { $("hoja-cont").querySelectorAll("[data-v]").forEach((b) => (b.onclick = () => votar(b.dataset.id, b.dataset.v === "1"))); }

  function reporteMeAfecta(r) {
    const ra = rutaActiva();
    if (r.linea && ra?.lineas.includes(r.linea)) return true;
    if (r.servicio && ra?.micros.includes(r.servicio)) return true;
    const o = st.pos || st.u?.lugares?.casa;
    if (o && r.lat != null && window.google?.maps?.geometry)
      return google.maps.geometry.spherical.computeDistanceBetween(new google.maps.LatLng(o), new google.maps.LatLng(r.lat, r.lng)) < 4000;
    return !ra;
  }

  function procesarReportes() {
    const rs = reportes();
    if (st.mapa) {
      st.mkReportes.forEach((m) => m.setMap(null));
      st.mkReportes = rs.filter((r) => r.lat != null).map((r) => {
        const mk = new google.maps.Marker({ map: st.mapa, position: { lat: r.lat, lng: r.lng }, title: r.titulo, zIndex: 800,
          icon: { url: "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="17" fill="#fff" stroke="${r.tipo === "normal" ? "#12A16B" : AMBAR}" stroke-width="3.5"/><text x="20" y="27" font-size="18" text-anchor="middle">${ICONO_REPORTE[r.tipo] || "!"}</text></svg>`),
            scaledSize: new google.maps.Size(40, 40), anchor: new google.maps.Point(20, 20) } });
        mk.addListener("click", () => { st.vistaAnt = []; irA("inicio", { hoja: "full" }); });
        return mk;
      });
    }
    for (const r of rs) {
      if (st.reportesVistos.has(r.id)) continue;
      st.reportesVistos.add(r.id);
      if (!st.misReportes.has(r.id) && st.yaCargo && reporteMeAfecta(r))
        avisar(`📣 ${r.por} reporta: ${r.titulo}`, `${lugarRep(r) || "Cerca de ti"}. Toca para ver cómo llegar igual.`);
    }
    guardar("ms_rep_vistos", [...st.reportesVistos].slice(-100));
    if ($("pregunta").hidden && $("alerta-fuerte").hidden) {
      const r = rs.find((x) => !st.misReportes.has(x.id) && !st.preguntados.has(x.id) && x.tipo !== "normal" && Date.now() / 1000 - x.t >= 45 && reporteMeAfecta(x));
      if (r) preguntar(r);
    }
  }
  function preguntar(r) {
    st.preguntados.add(r.id); guardar("ms_rep_preg", [...st.preguntados].slice(-100));
    $("preg-tit").textContent = `¿Sigue "${r.titulo.toLowerCase()}"?`;
    $("preg-txt").textContent = `${lugarRep(r) || "Cerca de ti"} · reportado hace ${haceMin(r.t)} min por ${r.por}. Tu respuesta ayuda a otros estudiantes.`;
    $("pregunta").hidden = false;
    $("preg-si").onclick = () => { votar(r.id, true); $("pregunta").hidden = true; };
    $("preg-no").onclick = () => { votar(r.id, false); $("pregunta").hidden = true; };
    $("preg-nose").onclick = () => ($("pregunta").hidden = true);
  }
  async function votar(id, sigue) {
    try { await apiFetch("/api/votar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, sigue, c: idTelefono() }) });
      toast(sigue ? "Gracias, confirmaste el reporte 👍" : "Gracias, avisamos que ya se normalizó ✅"); revisarMetro(); } catch { toast("No se pudo enviar"); }
  }
  // Estación de Metro más cercana a tu GPS (para llenar el reporte solo)
  function estacionCercana(pos, maxM = 500) {
    if (!pos || !st.red) return null;
    let mejor = null;
    for (const l of st.red) for (const e of l.estaciones || []) {
      const d = Math.hypot((e.lat - pos.lat) * 111000, (e.lng - pos.lng) * 92000);
      if (d <= maxM && (!mejor || d < mejor.d)) mejor = { d, linea: l.id, nombre: sinL(e.nombre) };
    }
    return mejor;
  }
  function abrirReportar() {
    const ls = st.metro?.lineas || [];
    let ra = null; try { ra = rutaActiva(); } catch {}
    const cerca = estacionCercana(st.pos);
    const lineaAuto = cerca?.linea || ra?.lineas?.[0] || "";
    $("rep-linea").innerHTML = `<option value="">— No es del Metro —</option>` + ls.map((l) => `<option value="${l.id}" ${lineaAuto === l.id ? "selected" : ""}>${esc(l.nombre)}</option>`).join("");
    $("rep-servicio").value = ra?.micros?.[0] || ""; $("rep-lugar").value = cerca ? "estación " + cerca.nombre : "";
    $("rep-donde").textContent = cerca ? `📍 Estás cerca de la estación ${cerca.nombre} (L${numLinea(cerca.linea)}). Toca una opción y envía.`
      : st.pos ? "📍 Usamos tu ubicación actual. Toca una opción y envía." : "Toca una opción: avisamos al instante a los estudiantes cerca.";
    $("modal-reporte").querySelectorAll(".rep-op").forEach((b) => b.classList.remove("on"));
    $("rep-mas").open = false; $("rep-sos").hidden = true;
    $("rep-enviar").disabled = true; $("rep-enviar").textContent = "Elige una opción";
    $("modal-reporte").hidden = false;
  }
  async function enviarReporte() {
    const op = $("modal-reporte").querySelector(".rep-op.on"); if (!op) return toast("Elige qué está pasando");
    const tipo = op.dataset.t, esMetro = ["metro_detenido", "anden_lleno"].includes(tipo);
    const esMicro = ["micro_atrasada", "micro_llena", "desvio"].includes(tipo);
    const pos = st.pos || st.mapa?.getCenter()?.toJSON();
    $("rep-enviar").disabled = true; $("rep-enviar").textContent = "Enviando…";
    const cuerpo = { tipo, c: idTelefono(), por: st.u?.nombre || "Un estudiante",
      linea: esMetro || tipo === "normal" ? $("rep-linea").value : "", servicio: esMicro || tipo === "normal" ? $("rep-servicio").value.trim() : "",
      lugar: $("rep-lugar").value.trim(), lat: pos?.lat ?? null, lng: pos?.lng ?? null };
    try {
      const j = await (await apiFetch("/api/reportar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) })).json();
      if (j.reporte) { st.misReportes.add(j.reporte.id); st.reportesVistos.add(j.reporte.id); guardar("ms_mis_rep", [...st.misReportes].slice(-50)); }
      if (j.error) return toast(j.error);
      const n = j.reporte?.avisados || 0;
      $("modal-reporte").hidden = true;
      toast(n ? `¡Gracias! Avisamos a ${n} estudiante${n === 1 ? "" : "s"} cerca 📣` : "¡Gracias! Tu reporte ya lo ven otros estudiantes 📣", 4500);
      revisarMetro();
    } catch { toast("No se pudo enviar el reporte"); }
  }

  // ===================================================================
  // Perfil
  // ===================================================================
  function abrirPerfil() {
    const u = st.u;
    pintarEstadoNotif();
    $("p-nombre").value = u.nombre;
    $("p-u-ok").textContent = u.lugares.u ? "Actual: " + u.lugares.u.nombre : "Sin universidad";
    $("p-casa-ok").textContent = u.lugares.casa ? "Actual: " + u.lugares.casa.nombre : "Sin casa guardada";
    st._pU = null; st._pCasa = null;
    montarAC("p-u-wrap", "Cambiar universidad", (p) => { st._pU = p; $("p-u-ok").textContent = "✓ " + p.nombre; });
    montarAC("p-casa-wrap", "Cambiar dirección de tu casa", (p) => { st._pCasa = p; $("p-casa-ok").textContent = "✓ " + p.nombre; });
    $("p-horario").innerHTML = ORDEN_DIAS.map((d) => `<div class="dia-fila">
      <label class="check"><input type="checkbox" data-on="${d}" ${u.horario[d].on ? "checked" : ""}> ${DIAS[d]}</label>
      <input type="time" data-hora="${d}" value="${esc(u.horario[d].hora)}">
      <label class="check prueba"><input type="checkbox" data-prueba="${d}" ${u.horario[d].prueba ? "checked" : ""}> Prueba</label></div>`).join("");
    $("p-aviso").value = String(u.aviso ?? 15);
    $("modal-perfil").hidden = false;
  }
  function guardarPerfil() {
    const u = st.u;
    u.nombre = $("p-nombre").value.trim() || u.nombre;
    if (st._pU) u.lugares.u = st._pU;
    if (st._pCasa) u.lugares.casa = { ...st._pCasa };
    for (const d of ORDEN_DIAS) u.horario[d] = { on: $("p-horario").querySelector(`[data-on="${d}"]`).checked,
      hora: $("p-horario").querySelector(`[data-hora="${d}"]`).value || u.horario[d].hora, prueba: $("p-horario").querySelector(`[data-prueba="${d}"]`).checked };
    u.aviso = Number($("p-aviso").value);

    guardarU(); $("modal-perfil").hidden = true;
    $("avatar-ini").textContent = u.nombre.charAt(0).toUpperCase();
    pintarChips(); st.avisadas.clear(); calcularRutaClase(); revisarMetro(); render();
    toast("Perfil guardado ✓");
  }

  // ===================================================================
  // Voz: la app habla (pasos y alertas) y escucha (asistente)
  // ===================================================================
  st.voz = !!leer("ms_voz");
  function hablar(texto) {
    if (!st.voz || !("speechSynthesis" in window) || !texto) return;
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(String(texto).replace(/<[^>]+>/g, "").replace(/[⚠️✨📣🚶Ⓜ🚌🏁ℹ️]/gu, "").slice(0, 400));
      u.lang = "es-CL"; u.rate = 1.04;
      const v = speechSynthesis.getVoices().find((x) => /^es(-|_)(CL|419|MX|US)/i.test(x.lang)) || speechSynthesis.getVoices().find((x) => /^es/i.test(x.lang));
      if (v) u.voice = v;
      speechSynthesis.speak(u);
    } catch {}
  }
  function alternarVoz() {
    st.voz = !st.voz; guardar("ms_voz", st.voz);
    $("chat-voz").textContent = st.voz ? "🔊" : "🔇"; $("chat-voz").classList.toggle("on", st.voz);
    toast(st.voz ? "Voz activada: te hablo en el viaje y en el asistente 🔊" : "Voz desactivada");
    if (st.voz) hablar("Voz activada");
  }

  // ===================================================================
  // Asistente IA (Claude, vía el servidor)
  // ===================================================================
  st.chat = leer("ms_chat") || [];
  const SUGERENCIAS = ["¿Cómo llego a clases?", "¿Espero o me voy?", "¿Qué línea es más confiable?", "Avisa a mi profe que voy tarde", "¿Hay problemas en el Metro?"];

  function abrirChat() {
    $("chat").hidden = false;
    $("chat-voz").textContent = st.voz ? "🔊" : "🔇"; $("chat-voz").classList.toggle("on", st.voz);
    if (st.metro && st.metro.asistente === false) $("chat-estado").textContent = "⚠ Falta configurar la clave de Anthropic en el PC";
    pintarChat();
    setTimeout(() => $("chat-input").focus(), 100);
  }
  function pintarChat(escribiendo) {
    const msgs = st.chat.length ? st.chat : [{ rol: "asistente", texto: `¡Hola ${st.u?.nombre || ""}! Soy tu asistente de viaje 🚇. Sé tu horario, tu ruta y lo que pasa en el Metro ahora mismo. Pregúntame lo que necesites.` }];
    $("chat-msgs").innerHTML = msgs.map((m) => `<div class="msg ${m.rol === "yo" ? "yo" : m.error ? "ia err" : "ia"}">${esc(m.texto)}${(m.acciones || []).map((a) => `<br><span class="accion">${esc(nombreAccion(a))}</span>`).join("")}</div>`).join("")
      + (escribiendo ? `<div class="msg ia"><span class="escribiendo"><i></i><i></i><i></i></span></div>` : "");
    $("chat-sug").innerHTML = SUGERENCIAS.map((s) => `<button>${esc(s)}</button>`).join("");
    $("chat-sug").querySelectorAll("button").forEach((b) => (b.onclick = () => enviarChat(b.textContent)));
    $("chat-msgs").scrollTop = $("chat-msgs").scrollHeight;
  }
  function nombreAccion(a) {
    return { planificar_ruta: `🗺 Ruta a ${a.datos?.destino || ""}`, ver_linea: `Ⓜ Línea ${String(a.datos?.linea || "").slice(1).toUpperCase()}`,
      avisar_profe: "✉️ Mensaje al profe", avisar_grupo: "👥 Aviso al grupo", reportar_problema: "📣 Reporte" }[a.tipo] || a.tipo;
  }

  // Lo que el asistente sabe de ti y del transporte en este momento
  function contextoIA() {
    const ahora = new Date(), u = st.u || {}, pc = proximaClase(), ra = rutaActiva();
    const ruta = (r) => r && { sale: hhmm(r.t0), llega: hhmm(r.tEnd), minutos: r.min, tramos: r.tramos.filter((t) => t.tipo !== "WALK").map((t) => `${t.linea ? "Metro" : "Micro"} ${t.nombre}: ${t.desde} → ${t.hasta}`),
      afectada: !!r.afectada || rutaAfectada(r), estaciones_cerradas_en_ruta: estacionesCerradasEnRuta(r) };
    return {
      ahora: ahora.toLocaleString("es-CL", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hour12: false }),
      metro_abierto_ahora: metroAbierto(ahora).abierto,
      estudiante: { nombre: u.nombre, universidad: u.lugares?.u?.nombre || null, casa: u.lugares?.casa ? "guardada" : "no guardada",
        horario: ORDEN_DIAS.filter((d) => u.horario?.[d]?.on).map((d) => `${DIAS[d]} ${u.horario[d].hora}${u.horario[d].prueba ? " (PRUEBA)" : ""}`),
        prueba_hoy: hoyPrueba(), proxima_clase: pc ? `${textoDia(pc.fecha)} ${pc.hora}${pc.prueba ? " (prueba)" : ""}` : null },
      ubicacion_actual: st.pos ? "GPS activo" : "sin GPS",
      red_metro: lineasActuales().map((l) => ({ linea: l.nombre, ok: l.ok, estado: l.ok ? "normal" : l.estado, detalle: l.ok ? undefined : l.mensaje,
        estaciones_cerradas: (l.estaciones || []).filter((e) => !e.ok).map((e) => sinL(e.nombre)), normaliza_estimado_min: l.ok ? undefined : estimarNormalizacion(l).min,
        reportado_por_estudiantes: !!l.reportada })),
      micros_con_problemas: microsConProblema().map((m) => `${m.servicio}: ${m.mensaje}`),
      reportes_estudiantes: reportes().map((r) => `${r.titulo} (${lugarRep(r)}), ${r.si} confirman, hace ${haceMin(r.t)} min`),
      confiabilidad_7_dias: st.conf ? Object.fromEntries(Object.entries(st.conf.lineas).map(([k, v]) => [`L${numLinea(k)}`, `${v.fallas} fallas reales${v.disponibilidad != null ? `, ${v.disponibilidad}% disponible` : ""} (monitoreo de ${st.conf.horas} h)`])) : null,
      viaje: st.nav ? { estado: "navegando", destino: punto(st.hasta)?.nombre, ruta: ruta(st.nav.r) } : null,
      ruta_seleccionada: !st.nav && st.rutas[st.sel] ? { destino: punto(st.hasta)?.nombre, ruta: ruta(st.rutas[st.sel]) } : null,
      ruta_a_clases: ruta(st.rutaClase),
      grupo: st.grupo ? { nombre: st.grupo.nombre, atrasados: (st.grupo.miembros || []).filter((m) => m.atrasoMin > 0).map((m) => m.nombre) } : null,
    };
  }

  async function enviarChat(texto) {
    texto = String(texto || "").trim(); if (!texto) return;
    $("chat-input").value = "";
    st.chat.push({ rol: "yo", texto }); pintarChat(true);
    try {
      const r = await apiFetch("/api/asistente", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ c: idTelefono(), mensajes: st.chat.slice(-12).map((m) => ({ rol: m.rol, texto: m.texto })), contexto: contextoIA() }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Error");
      st.chat.push({ rol: "asistente", texto: j.texto, acciones: j.acciones });
      pintarChat(); hablar(j.texto);
      guardar("ms_chat", st.chat.slice(-30));
      if (j.acciones?.length) setTimeout(() => ejecutarAcciones(j.acciones), 900);
    } catch (e) {
      st.chat.push({ rol: "asistente", texto: e.message || "No pude responder ahora.", error: true }); pintarChat();
    }
  }

  async function lugarDesdeTexto(txt) {
    const t = norm(txt || "");
    if (/^(la )?(u|universidad|facultad|clases?|mi u)$/.test(t) && st.u?.lugares?.u) return st.u.lugares.u;
    if (/^(mi )?casa$/.test(t) && st.u?.lugares?.casa) return { ...st.u.lugares.casa, nombre: "Casa" };
    return buscarTexto(txt);
  }

  async function ejecutarAcciones(acciones) {
    for (const a of acciones) {
      const d = a.datos || {};
      if (a.tipo === "planificar_ruta") {
        const hasta = await lugarDesdeTexto(d.destino); if (!hasta) { toast("No encontré " + d.destino); continue; }
        const desde = d.origen ? await lugarDesdeTexto(d.origen) : st.pos ? { tipo: "gps" } : st.desde || (st.u?.lugares?.casa ? { ...st.u.lugares.casa, nombre: "Casa" } : null);
        let hora = { tipo: "ahora", fecha: null };
        if (d.cuando !== "ahora" && d.fecha_hora) { const f = new Date(d.fecha_hora); if (!isNaN(f)) hora = { tipo: d.cuando, fecha: f }; }
        if (d.modo) { st.modoTx = d.modo; $("modos").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x.dataset.m === d.modo)); }
        $("chat").hidden = true;
        planearA(hasta, { desde, hora }); pintarTxtHora();
      } else if (a.tipo === "ver_linea") { $("chat").hidden = true; abrirLinea(d.linea); }
      else if (a.tipo === "avisar_profe") { profeGeneral(d.nota); }
      else if (a.tipo === "avisar_grupo") { avisoGrupal(); }
      else if (a.tipo === "reportar_problema") {
        $("chat").hidden = true; abrirReportar();
        const op = $("modal-reporte").querySelector(`.rep-op[data-t="${d.tipo}"]`); op?.click();
        if (d.linea) $("rep-linea").value = d.linea; if (d.servicio) $("rep-servicio").value = d.servicio; if (d.lugar) $("rep-lugar").value = d.lugar;
      }
    }
  }

  function profeGeneral(nota) {
    const r = st.nav?.r || st.rutas[st.sel] || st.rutas.find((x) => x.recomendada) || st.rutaClase;
    const mala = lineasConProblema()[0];
    const extra = nota ? ` ${nota}` : "";
    if (r) { const txt = `Hola profe, soy ${st.u.nombre}. ${mala ? `${mala.nombre}: ${mala.estado} (estado oficial en metro.cl, ${hhmm(new Date())}). ` : ""}Llegaré aproximadamente a las ${hhmm(r.tEnd)}.${extra} Disculpe las molestias.`;
      return mala ? comprobante(mala, txt, r) : compartirTexto(txt); }
    if (mala) return comprobante(mala, `Hola profe, soy ${st.u.nombre}. ${mala.nombre}: ${mala.estado} (metro.cl, ${hhmm(new Date())}). Llegaré más tarde de lo previsto.${extra} Disculpe las molestias.`, null);
    compartirTexto(`Hola profe, soy ${st.u.nombre}. Voy en camino y llegaré un poco más tarde.${extra} Disculpe las molestias.`);
  }
  async function compartirTexto(txt) {
    try { if (navigator.share) return await navigator.share({ text: txt }); } catch (e) { if (e?.name === "AbortError") return; }
    window.open("https://wa.me/?text=" + encodeURIComponent(txt), "_blank");
  }

  // ===================================================================
  // Confiabilidad de las líneas (historial del servidor)
  // ===================================================================
  async function cargarConfiabilidad() {
    if (cargarConfiabilidad._t && Date.now() - cargarConfiabilidad._t < 60000) return;
    cargarConfiabilidad._t = Date.now();
    try { st.conf = await (await apiFetch("/api/confiabilidad", { cache: "no-store" })).json(); } catch {}
  }
  function confLinea(id) {
    const c = st.conf?.lineas?.[id];
    return c ? c : { fallas: 0, simuladas: 0, minutos: 0, disponibilidad: st.conf?.suficiente ? 100 : null };
  }
  function htmlConfiabilidad(id) {
    if (!st.conf) return "";
    const c = confLinea(id), pct = c.disponibilidad, periodo = st.conf.dias >= 1 ? `${st.conf.dias} días` : `${st.conf.horas} h`;
    return `<div class="conf"><div><b>${pct == null ? "…" : pct + "%"}</b><br><small>${pct == null ? "midiendo" : "disponible"}</small></div>
      <div style="flex:1"><div class="barra-conf"><span style="width:${pct == null ? 0 : pct}%"></span></div>
      <small>Confiabilidad: ${c.fallas} falla${c.fallas === 1 ? "" : "s"} real${c.fallas === 1 ? "" : "es"} en ${periodo} de monitoreo${c.simuladas ? ` · ${c.simuladas} simulada${c.simuladas === 1 ? "" : "s"} en la exposición` : ""}</small></div></div>`;
  }

  // ===================================================================
  // Modo compañeros (grupo del curso)
  // ===================================================================
  st.grupoCod = leer("ms_grupo");
  async function sincronizarGrupo(forzar) {
    if (!st.grupoCod) return;
    if (!forzar && sincronizarGrupo._t && Date.now() - sincronizarGrupo._t < 10000) return;
    sincronizarGrupo._t = Date.now();
    const r = st.nav?.r, ll = r && llegadaVsClase(r.tEnd);
    const mala = r && lineasConProblema().find((l) => r.tramos.some((t) => t.linea === l.id && tramoAfectado(t)));
    const estado = { viajando: !!st.nav, destino: st.nav ? punto(st.hasta)?.nombre : "", llega: r ? hhmm(r.tEnd) : null,
      atrasoMin: ll && !ll.aTiempo ? -ll.dif : mala ? estimarNormalizacion(mala).min : 0, afectado: mala ? `${mala.nombre}: ${mala.estado}` : "" };
    try {
      const resp = await apiFetch("/api/grupo/estado", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ codigo: st.grupoCod, c: idTelefono(), miNombre: st.u?.nombre, estado }) });
      if (resp.status === 404) { st.grupoCod = null; guardar("ms_grupo", null); st.grupo = null; return; }
      st.grupo = await resp.json();
    } catch {}
  }
  function htmlGrupo() {
    if (!st.grupoCod) return `<div class="tarjeta"><b>Viaja con tu curso</b><div class="sub" style="margin:4px 0 10px">Crea un grupo y verán quién viene atrasado por una falla. Con un toque avisan al profe por todos.</div><button class="btn-s" id="btn-grupo">👥 Crear o unirme a un grupo</button></div>`;
    const g = st.grupo; if (!g) return `<div class="vacio">Cargando grupo…</div>`;
    const atrasados = g.miembros.filter((m) => m.atrasoMin > 0 || m.afectado);
    return `<div class="grupo-cab"><b>${esc(g.nombre)}</b><span class="grupo-cod" id="grupo-cod" title="Compartir código">${esc(g.codigo)}</span></div>
      <div class="miembros">${g.miembros.sort((a, b) => (b.atrasoMin || 0) - (a.atrasoMin || 0)).map((m) => `<div class="miembro ${m.activo ? "" : "inactivo"}">
        <span class="ini">${esc((m.nombre || "?").charAt(0).toUpperCase())}</span>
        <span>${esc(m.nombre)}${m.id === idTelefono() ? " (tú)" : ""}<small>${m.afectado ? "⚠ " + esc(m.afectado) : m.viajando ? `En camino a ${esc(m.destino || "clases")}` : m.activo ? "Conectado" : "Sin conexión"}</small></span>
        <span>${m.atrasoMin > 0 ? `<span class="badge roja">+${m.atrasoMin} min</span>` : m.llega ? `<span class="badge ok">llega ${esc(m.llega)}</span>` : ""}</span></div>`).join("")}</div>
      <div class="det-acc" style="margin:10px 0 0"><button class="btn-s" id="btn-aviso-grupal" ${atrasados.length ? "" : "disabled"}>📢 Avisar al profe por el grupo</button><button class="btn-t" id="btn-salir-grupo">Salir del grupo</button></div>`;
  }
  function enlazarGrupo() {
    const bg = $("btn-grupo"); if (bg) bg.onclick = () => { $("modal-grupo").hidden = false; };
    const ag = $("btn-aviso-grupal"); if (ag) ag.onclick = avisoGrupal;
    const sg = $("btn-salir-grupo"); if (sg) sg.onclick = () => { st.grupoCod = null; st.grupo = null; guardar("ms_grupo", null); render(); };
    const cod = $("grupo-cod"); if (cod) cod.onclick = () => compartirTexto(`Únete a nuestro grupo "${st.grupo.nombre}" en MetroStudent con el código ${st.grupo.codigo} 🚇 ${location.origin}`);
  }
  function avisoGrupal() {
    const g = st.grupo; if (!g) { $("modal-grupo").hidden = false; return; }
    const atr = g.miembros.filter((m) => m.atrasoMin > 0 || m.afectado);
    const mala = lineasConProblema()[0];
    const txt = `Hola profe, le escribimos del grupo "${g.nombre}" (MetroStudent).${mala ? ` ${mala.nombre}: ${mala.estado} (estado oficial en metro.cl, ${hhmm(new Date())}).` : ""} `
      + (atr.length ? `Vienen atrasados: ${atr.map((m) => `${m.nombre}${m.llega ? ` (llega ~${m.llega})` : m.atrasoMin ? ` (~${m.atrasoMin} min)` : ""}`).join(", ")}.` : "Todos vamos a tiempo.")
      + ` Los demás llegan a la hora. Gracias por su comprensión.`;
    compartirTexto(txt);
  }
  async function crearGrupo() {
    const r = await apiFetch("/api/grupo/crear", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nombre: $("grupo-nombre").value.trim() || "Mi curso", c: idTelefono(), miNombre: st.u?.nombre }) });
    const j = await r.json(); if (!r.ok) return toast(j.error || "No se pudo crear");
    st.grupoCod = j.codigo; guardar("ms_grupo", j.codigo); $("modal-grupo").hidden = true;
    await sincronizarGrupo(true); render(); toast(`Grupo creado. Código: ${j.codigo} 👥`, 5000);
  }
  async function unirGrupo() {
    const c = $("grupo-codigo").value.trim().toUpperCase(); if (c.length < 6) return toast("El código tiene 6 caracteres");
    st.grupoCod = c; const ok = await sincronizarGrupo(true).then(() => !!st.grupo);
    if (!st.grupoCod || !ok) { st.grupoCod = null; return toast("Ese código no existe"); }
    guardar("ms_grupo", c); $("modal-grupo").hidden = true; render(); toast(`Te uniste a "${st.grupo.nombre}" 👥`);
  }

  function enlazarExtras() {
    $("btn-ia").onclick = abrirChat;
    $("chat-cerrar").onclick = () => ($("chat").hidden = true);
    $("chat").addEventListener("click", (e) => { if (e.target.id === "chat") $("chat").hidden = true; });
    $("chat-voz").onclick = alternarVoz;
    $("chat-form").addEventListener("submit", (e) => { e.preventDefault(); enviarChat($("chat-input").value); });
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) $("chat-mic").hidden = true;
    $("chat-mic").onclick = () => {
      if (!SR) return;
      const rec = new SR(); rec.lang = "es-CL"; rec.interimResults = true; rec.maxAlternatives = 1;
      $("chat-mic").classList.add("escuchando");
      rec.onresult = (e) => { const t = [...e.results].map((x) => x[0].transcript).join(""); $("chat-input").value = t; if (e.results[e.results.length - 1].isFinal) { rec.stop(); enviarChat(t); } };
      rec.onend = () => $("chat-mic").classList.remove("escuchando");
      rec.onerror = () => { $("chat-mic").classList.remove("escuchando"); toast("No pude escucharte. Revisa el permiso del micrófono."); };
      try { rec.start(); } catch {}
    };
    $("grupo-cerrar").onclick = () => ($("modal-grupo").hidden = true);
    $("grupo-crear").onclick = crearGrupo;
    $("grupo-unir").onclick = unirGrupo;
  }

  // Acceso para pruebas y demostraciones: MS_DEMO.planear("Metro Santa Ana", "Metro Baquedano", "2026-11-16T08:00")
  async function buscarTexto(txt) {
    const { places } = await google.maps.places.Place.searchByText({ textQuery: txt + ", Santiago, Chile", fields: ["displayName", "formattedAddress", "location"], region: "cl", maxResultCount: 1 });
    const p = places?.[0]; return p ? { nombre: p.displayName, dir: p.formattedAddress, lat: p.location.lat(), lng: p.location.lng() } : null;
  }
  window.MS_DEMO = {
    async planear(desde, hasta, salir) {
      st.desde = await buscarTexto(desde); st.hasta = await buscarTexto(hasta);
      st.hora = salir ? { tipo: "salir", fecha: new Date(salir) } : { tipo: "ahora", fecha: null };
      abrirPlanificador("ninguno"); return buscarRutas();
    },
    elegir(i = 0) { st.sel = i; previsualizar(st.rutas[i]); irA("detalle"); },
    navegar() { if (st.rutas[st.sel]) iniciarNav(st.rutas[st.sel]); },
    rutas: () => st.rutas.map((r) => ({ min: r.min, tramos: r.tramos.filter((t) => t.tipo !== "WALK").map((t) => `${t.nombre}: ${t.desde} → ${t.hasta}`), afectada: r.afectada })),
  };

  document.addEventListener("DOMContentLoaded", iniciar);
})();
