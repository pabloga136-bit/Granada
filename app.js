(function () {
  const MESES = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
  const SECCIONES = [
    { id: "inicio", t: "Inicio" },
    { id: "movimientos", t: "Movimientos" },
    { id: "presupuesto", t: "Presupuesto" },
    { id: "huchas", t: "Huchas" },
    { id: "calendario", t: "Calendario" },
    { id: "cuentas", t: "Cuentas" },
    { id: "reglas", t: "Reglas" },
    { id: "evolucion", t: "Evolución" },
    { id: "ajustes", t: "Ajustes" }
  ];

  const $ = (id) => document.getElementById(id);
  const eur0 = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
  const eur2 = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" });

  let cfg = { url: "", token: "" };
  let raw = null, D = null;
  let sec = "inicio", mesSel = null, cargando = false, actualizado = null;
  let movFiltro = "todos", movBusca = "", reglaBusca = "";
  let calY = null, calM = null, daySel = null;

  /* ---------- Utilidades ---------- */
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : ""; }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function num(v) {
    if (typeof v === "number") return isFinite(v) ? v : 0;
    let s = String(v == null ? "" : v).replace(/[^0-9,.\-]/g, "");
    if (!/[0-9]/.test(s)) return 0;
    if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
    const n = parseFloat(s);
    return isNaN(n) ? 0 : n;
  }
  function fechaCorta(iso) {
    const p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
    return p ? (+p[3]) + " " + MESES[+p[2] - 1].slice(0, 3) : iso;
  }
  function hace(t) {
    const m = Math.round((Date.now() - t) / 60000);
    if (m < 1) return "ahora";
    if (m < 60) return "hace " + m + " min";
    if (m < 1440) return "hace " + Math.round(m / 60) + " h";
    return "hace " + Math.round(m / 1440) + " d";
  }
  function toast(msg) {
    const t = $("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { t.hidden = true; }, 3200);
  }
  function comercio(c) {
    const p = String(c || "").split(" - "), a = (p[0] || "").trim(), b = (p[1] || "").trim();
    let n = (/^(bizum|transferencia|traspaso|varios|pago|recibo|adeudo|compra|cargo)/i.test(a) && b)
      ? b.replace(/^(enviado|compra|recibido)\s*:\s*/i, "") : a;
    n = n.replace(/\s+concepto\b.*$/i, "").replace(/^pago movil en\s+/i, "").replace(/,.*$/, "").replace(/\s+/g, " ").slice(0, 34).trim();
    return n ? n.charAt(0).toUpperCase() + n.slice(1).toLowerCase() : "Sin nombre";
  }

  /* ---------- API ---------- */
  async function api(accion, extra) {
    if (!cfg.url || !cfg.token) throw new Error("Falta configurar la conexión.");
    const res = await fetch(cfg.url, {
      method: "POST",
      redirect: "follow",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(Object.assign({ token: cfg.token, accion: accion }, extra || {}))
    });
    const txt = await res.text();
    let json;
    try { json = JSON.parse(txt); } catch (e) { throw new Error("Respuesta no válida del servidor. Revisa la URL de Apps Script."); }
    if (!json.ok) throw new Error(json.error || "Error en el servidor.");
    return json.data;
  }

  /* ---------- Preparar datos ---------- */
  function preparar(r) {
    const hoy = r.hoy.split("-").map(Number);
    const year = num((r.sis[0] || [])[1]) || hoy[0];
    const movs = (r.mov || []).filter((m) => m[1] === year).map((m) => ({
      fecha: m[0], mes: m[2], cuenta: m[3], concepto: m[4], importe: m[5],
      tipo: m[6], partida: m[7], hucha: m[8], revisar: m[9], fila: m[10]
    }));

    const cats = [], catDe = {}, plan = {};
    let cat = null, enPlan = false;
    (r.pre || []).slice(1).forEach((x) => {
      if (!x || x.slice(0, 3).every((v) => v === "" || v == null)) return;
      if (/^tu plan/i.test(String(x[0] || ""))) { enPlan = true; return; }
      if (enPlan) {
        if (x[1]) plan[String(x[1])] = { valor: num(x[2]), fila: x[3] };
        return;
      }
      if (x[0]) {
        const esIng = /^ingres/i.test(String(x[0]));
        cat = { nombre: String(x[0]), ingreso: esIng, partidas: [] };
        cats.push(cat);
      }
      const p = String(x[1] || "");
      if (!p || /^total/i.test(p) || !cat) return;
      cat.partidas.push({ nombre: p, previsto: num(x[2]), fila: x[3] });
      catDe[p] = cat;
    });

    const huchas = [];
    let finH = false;
    (r.huc || []).slice(1).forEach((x, i) => {
      if (finH) return;
      const n = String(x[0] || "");
      if (/^total$/i.test(n)) { finH = true; return; }
      if (!n) return;
      const conMeta = typeof x[1] === "number";
      huchas.push({
        fila: 6 + i, nombre: n, general: !conMeta,
        meta: conMeta ? x[1] : 0, ym: conMeta ? String(x[2] || "") : "",
        tengo: num(x[3]), necesita: num(x[6]), pones: num(x[7])
      });
    });

    const cuentas = [];
    (r.sis || []).slice(5).forEach((x) => {
      if (x && x[0]) cuentas.push({ nombre: String(x[0]), saldo: num(x[1]), fecha: String(x[2] || "") });
    });

    const mesesMap = {};
    movs.forEach((m) => { if (m.mes >= 1 && m.mes <= 12) mesesMap[m.mes] = 1; });
    const meses = Object.keys(mesesMap).map(Number).sort((a, b) => a - b);
    const cur = hoy[0] === year ? hoy[1] : (meses[meses.length - 1] || 1);
    if (!meses.includes(cur)) meses.push(cur);

    return {
      hoy: new Date(hoy[0], hoy[1] - 1, hoy[2]),
      hoyISO: r.hoy, year, cur, meses, movs, cats, catDe, plan, huchas, cuentas,
      cal: r.cal || [], reglas: r.reglas || [], prev30: r.prev30 || null
    };
  }

  function esPendiente(x) {
    return x.partida === "Sin clasificar" || (x.revisar === "¿De qué gasto?" && x.partida === "Bizum recibidos");
  }
  function pendientes() { return D ? D.movs.filter(esPendiente) : []; }

  function calcMes(m) {
    const gasto = {};
    let total = 0, ingresos = 0, ahorro = 0;
    D.movs.forEach((x) => {
      if (x.mes !== m) return;
      if (x.tipo === "Gasto") { gasto[x.partida] = (gasto[x.partida] || 0) - x.importe; total -= x.importe; }
      else if (x.tipo === "Ingreso") ingresos += x.importe;
      else if (x.tipo === "Ahorro") ahorro += Math.abs(x.importe);
    });
    let previsto = 0;
    const cats = D.cats.filter((c) => !c.ingreso).map((c) => {
      const o = { nombre: c.nombre, previsto: 0, real: 0, partidas: [] };
      c.partidas.forEach((p) => {
        const r = gasto[p.nombre] || 0;
        o.previsto += p.previsto; o.real += r;
        o.partidas.push({ nombre: p.nombre, previsto: p.previsto, real: r, fila: p.fila });
      });
      previsto += o.previsto;
      return o;
    });
    return { cats, gastado: total, previsto, ingresos, ahorro };
  }

  /* ---------- Menú desplegable ---------- */
  function toggleMenu(forzar) {
    const menu = $("dropdownMenu");
    const btn = $("menuToggle");
    const abrir = forzar !== undefined ? forzar : menu.hidden;
    menu.hidden = !abrir;
    btn.setAttribute("aria-expanded", String(abrir));
  }
  $("menuToggle").onclick = (e) => { e.stopPropagation(); toggleMenu(); };
  document.addEventListener("click", (e) => {
    if (!$("dropdownMenu").hidden && !e.target.closest(".menu-wrap")) toggleMenu(false);
  });

  function ir(id) {
    sec = id;
    toggleMenu(false);
    try { localStorage.setItem("mf_sec_v3", id); } catch (e) {}
    pintarNav();
    pintar();
    window.scrollTo(0, 0);
  }

  function pintarNav() {
    const np = pendientes().length;
    const actual = SECCIONES.find((s) => s.id === sec) || SECCIONES[0];
    $("menuCurrentLabel").textContent = actual.t + (np ? " (" + np + ")" : "");

    const nav = $("dropdownNav");
    nav.textContent = "";
    SECCIONES.forEach((s) => {
      const b = el("button", "drop-item" + (sec === s.id ? " active" : ""));
      b.type = "button";
      b.appendChild(el("span", null, s.t));
      if (s.id === "movimientos" && np) b.appendChild(el("span", "nav-badge", String(np)));
      b.onclick = () => ir(s.id);
      nav.appendChild(b);
    });
  }

  function pintarEstado() {
    $("statusText").textContent = cargando
      ? "Sincronizando…"
      : (actualizado ? "Actualizado " + hace(actualizado) : "Sincronizado");
  }

  async function cargar() {
    if (cargando) return;
    cargando = true;
    pintarEstado();
    try {
      const data = await api("getDatos");
      raw = data;
      actualizado = Date.now();
      try { localStorage.setItem("mf_cache_v3", JSON.stringify({ t: actualizado, r: raw })); } catch (e) {}
      usar();
    } catch (err) {
      toast("Error al sincronizar: " + err.message);
    } finally {
      cargando = false;
      pintarEstado();
    }
  }

  function usar() {
    D = preparar(raw);
    if (mesSel == null || !D.meses.includes(mesSel)) mesSel = D.cur;
    if (calY == null) { calY = D.hoy.getFullYear(); calM = D.hoy.getMonth() + 1; daySel = D.hoy.getDate(); }
    pintarNav();
    pintar();
  }

  function pintar() {
    if (!D) return;
    const m = $("main");
    m.textContent = "";
    const vistas = {
      inicio: vInicio, movimientos: vMovs, presupuesto: vPresu, huchas: vHuchas,
      calendario: vCal, cuentas: vCuentas, reglas: vReglas, evolucion: vEvol, ajustes: vAjustes
    };
    (vistas[sec] || vInicio)(m);
  }

  /* ---------- Modal helpers ---------- */
  function abrirModal(titulo, contentEl) {
    $("modalTitle").textContent = titulo;
    const b = $("modalBody"); b.textContent = "";
    b.appendChild(contentEl);
    $("modal").hidden = false;
  }
  function cerrarModal() { $("modal").hidden = true; }
  $("modalClose").onclick = cerrarModal;
  $("modal").onclick = (e) => { if (e.target === $("modal")) cerrarModal(); };
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { cerrarModal(); toggleMenu(false); }
  });

  function modalPrevisionDetalle(pv) {
    if (!pv) return;
    const box = el("div", "stack");

    const resumen = el("div", "card kpi-sage");
    resumen.appendChild(el("div", "kpi-label", "Saldo estimado dentro de " + pv.dias + " días (" + fechaCorta(pv.hasta) + ")"));
    resumen.appendChild(el("div", "kpi-val " + (pv.saldoProyectado < 0 ? "neg" : "pos"), eur2.format(pv.saldoProyectado)));
    resumen.appendChild(el("div", "kpi-sub", "Parte de " + eur2.format(pv.saldoActual) + " actuales · En " + MESES[D.cur - 1] + " llevas gastados " + eur2.format(pv.gastoMesActual || 0)));
    box.appendChild(resumen);

    const desglose = el("div", "stack");
    [
      ["Cobros fijos / habituales previstos", "+" + eur2.format(pv.cobros30d), "pos"],
      ["Pagos fijos (calendario + recibos habituales)", "−" + eur2.format(pv.pagosFijos30d || 0), "neg"],
      ["Gasto variable estimado (~" + eur2.format(pv.mediaDiariaVariable || 0) + "/día)", "−" + eur2.format(pv.gastoVariable30d || 0), "neg"]
    ].forEach(([lbl, val, cls]) => {
      const r = el("div", "list-row");
      r.appendChild(el("span", null, lbl));
      r.appendChild(el("span", "num " + cls, val));
      desglose.appendChild(r);
    });
    box.appendChild(desglose);

    if (pv.diasPico && pv.diasPico.length) {
      const pDias = el("div", "stack");
      pDias.appendChild(el("h3", null, "Cuándo gastas más (ritmo habitual)"));
      pv.diasPico.forEach((d) => {
        const r = el("div", "list-row");
        r.appendChild(el("span", null, d.dia + " (" + d.pesoPct + "% del gasto semanal)"));
        r.appendChild(el("span", "num muted", "~" + eur2.format(d.mediaDiaria) + " / día"));
        pDias.appendChild(r);
      });
      box.appendChild(pDias);
    }

    if (pv.topPartidas && pv.topPartidas.length) {
      const pPart = el("div", "stack");
      pPart.appendChild(el("h3", null, "En qué se irá el gasto variable (30 días)"));
      pv.topPartidas.forEach((p) => {
        const r = el("div", "list-row");
        r.appendChild(el("span", null, p.partida));
        r.appendChild(el("span", "num", "~" + eur0.format(p.estimado30d)));
        pPart.appendChild(r);
      });
      box.appendChild(pPart);
    }

    if (pv.proximos && pv.proximos.length) {
      const pProx = el("div", "stack");
      pProx.appendChild(el("h3", null, "Movimientos fijos detectados (próximos 30 días)"));
      pv.proximos.slice(0, 8).forEach((it) => {
        const r = el("div", "list-row");
        r.appendChild(el("span", null, fechaCorta(it.fecha) + " · " + it.titulo));
        r.appendChild(el("span", "num " + (it.cobro ? "pos" : "neg"), (it.cobro ? "+" : "−") + eur2.format(it.importe)));
        pProx.appendChild(r);
      });
      box.appendChild(pProx);
    }

    abrirModal("Previsión realista a 30 días", box);
  }

  function selectPartidas(selectedVal, includeAuto) {
    const s = el("select");
    if (includeAuto) s.appendChild(new Option("Automática (según Reglas)", ""));
    else s.appendChild(new Option("Sin clasificar", "Sin clasificar"));
    D.cats.forEach((c) => {
      const og = document.createElement("optgroup"); og.label = c.nombre;
      c.partidas.forEach((p) => {
        if (p.nombre === "Sin clasificar") return;
        const o = new Option(p.nombre, p.nombre);
        if (p.nombre === selectedVal) o.selected = true;
        og.appendChild(o);
      });
      s.appendChild(og);
    });
    const ogO = document.createElement("optgroup"); ogO.label = "Otros";
    ["Traspaso entre mis cuentas", "Aportación a huchas", "Uso de huchas"].forEach((p) => {
      const o = new Option(p, p);
      if (p === selectedVal) o.selected = true;
      ogO.appendChild(o);
    });
    s.appendChild(ogO);
    return s;
  }

  function modalMovimiento(movEdit) {
    const esEdit = !!movEdit;
    const f = el("form", "stack");
    const iConc = el("input"); iConc.type = "text"; iConc.required = true; iConc.placeholder = "Concepto (ej. Mercadona, Pádel…)"; iConc.value = esEdit ? movEdit.concepto : "";
    const iImp = el("input"); iImp.type = "number"; iImp.step = "0.01"; iImp.min = "0.01"; iImp.required = true; iImp.placeholder = "Importe €"; iImp.inputMode = "decimal"; iImp.value = esEdit ? Math.abs(movEdit.importe) : "";
    const sTipo = el("select");
    ["Gasto", "Ingreso", "Ahorro", "Uso de hucha", "Traspaso"].forEach((t) => {
      const o = new Option(t, t);
      if ((esEdit ? movEdit.tipo : "Gasto") === t) o.selected = true;
      sTipo.appendChild(o);
    });
    const sCta = el("select");
    (D.cuentas.length ? D.cuentas.map((c) => c.nombre) : ["Santander", "BBVA"]).forEach((c) => {
      const o = new Option(c, c);
      if (esEdit ? movEdit.cuenta === c : /santander/i.test(c)) o.selected = true;
      sCta.appendChild(o);
    });
    const iFecha = el("input"); iFecha.type = "date"; iFecha.value = esEdit ? movEdit.fecha : D.hoyISO;
    const sPart = selectPartidas(esEdit ? movEdit.partida : "", !esEdit);
    const sHuc = el("select");
    sHuc.appendChild(new Option("Sin hucha", ""));
    D.huchas.forEach((h) => {
      const o = new Option(h.nombre, h.nombre);
      if (esEdit && movEdit.hucha === h.nombre) o.selected = true;
      sHuc.appendChild(o);
    });

    const g1 = el("div", "grid-2"); g1.appendChild(iImp); g1.appendChild(sTipo);
    const g2 = el("div", "grid-2"); g2.appendChild(sCta); g2.appendChild(iFecha);
    f.appendChild(iConc); f.appendChild(g1); f.appendChild(g2); f.appendChild(sPart); f.appendChild(sHuc);

    const actions = el("div", "row-between");
    if (esEdit) {
      const bDel = el("button", "btn danger sm", "Eliminar"); bDel.type = "button";
      bDel.onclick = async () => {
        if (!confirm("¿Eliminar este movimiento de tu hoja?")) return;
        bDel.disabled = true; bDel.textContent = "Eliminando…";
        try {
          await api("borrarMovimiento", { fila: movEdit.fila, concepto: movEdit.concepto, importe: movEdit.importe });
          cerrarModal(); toast("Movimiento eliminado."); cargar();
        } catch (err) { bDel.disabled = false; bDel.textContent = "Eliminar"; toast(err.message); }
      };
      actions.appendChild(bDel);
    } else {
      actions.appendChild(el("span"));
    }
    const bSave = el("button", "btn primary", esEdit ? "Guardar cambios" : "Guardar"); bSave.type = "submit";
    actions.appendChild(bSave);
    f.appendChild(actions);

    f.onsubmit = async (e) => {
      e.preventDefault();
      bSave.disabled = true; bSave.textContent = "Guardando…";
      try {
        if (esEdit) {
          await api("editarMovimiento", {
            data: {
              fila: movEdit.fila, conceptoOrig: movEdit.concepto,
              concepto: iConc.value.trim(), importe: Number(iImp.value),
              tipo: sTipo.value, cuenta: sCta.value, fecha: iFecha.value,
              partida: sPart.value, hucha: sHuc.value,
              esDevolucion: movEdit.tipo === "Gasto" && movEdit.importe > 0
            }
          });
          toast("Movimiento actualizado.");
        } else {
          const res = await api("addMovimiento", {
            data: {
              concepto: iConc.value.trim(), importe: Number(iImp.value),
              tipo: sTipo.value, cuenta: sCta.value, fecha: iFecha.value,
              partida: sPart.value, hucha: sHuc.value
            }
          });
          toast("Guardado en " + res.partida + ".");
        }
        cerrarModal();
        cargar();
      } catch (err) {
        bSave.disabled = false; bSave.textContent = esEdit ? "Guardar cambios" : "Guardar";
        toast(err.message);
      }
    };
    abrirModal(esEdit ? "Editar movimiento" : "Nuevo movimiento", f);
  }

  /* ---------- VISTAS ---------- */

  function vInicio(m) {
    const mm = calcMes(D.cur);
    const pv = D.prev30;
    const saldoTotal = D.cuentas.reduce((s, c) => s + c.saldo, 0);

    const head = el("div", "page-greeting");
    head.appendChild(el("h1", null, "Hola, Pablo"));
    head.appendChild(el("span", "muted", cap(MESES[D.cur - 1]) + " " + D.year));
    m.appendChild(head);

    const kpis = el("div", "kpi-grid");

    // 1. Presupuesto restante del mes
    const quedaPresu = mm.previsto - mm.gastado;
    const k1 = el("div", "card kpi-terracotta");
    k1.appendChild(el("div", "kpi-label", "Puedes gastar en " + MESES[D.cur - 1]));
    k1.appendChild(el("div", "kpi-val " + (quedaPresu < 0 ? "neg" : ""), (quedaPresu < 0 ? "−" : "") + eur0.format(Math.abs(quedaPresu))));
    k1.appendChild(el("div", "kpi-sub", eur0.format(mm.gastado) + " gastados de " + eur0.format(mm.previsto)));
    kpis.appendChild(k1);

    // 2. Previsión realista a 30 días (pulsable para ver análisis completo)
    const k2 = el("div", "card kpi-sage clickable-card");
    k2.title = "Pulsa para ver el desglose completo de la previsión";
    k2.appendChild(el("div", "kpi-label", "Previsión realista 30 días ↗"));
    if (pv) {
      k2.appendChild(el("div", "kpi-val " + (pv.saldoProyectado < 0 ? "neg" : "pos"), eur2.format(pv.saldoProyectado)));
      const picoTxt = (pv.diasPico && pv.diasPico[0]) ? ("Pico: " + pv.diasPico[0].dia.toLowerCase() + "s") : "";
      k2.appendChild(el("div", "kpi-sub", "Gasto est.: −" + eur0.format(pv.pagos30d) + (picoTxt ? " · " + picoTxt : "")));
      k2.onclick = () => modalPrevisionDetalle(pv);
    } else {
      k2.appendChild(el("div", "kpi-val", "—"));
    }
    kpis.appendChild(k2);

    // 3. Saldo total en cuentas
    const k3 = el("div", "card clickable-card");
    k3.appendChild(el("div", "kpi-label", "Saldo en cuentas"));
    k3.appendChild(el("div", "kpi-val", eur2.format(saldoTotal)));
    k3.appendChild(el("div", "kpi-sub", D.cuentas.length + " cuentas · Ver detalle ↗"));
    k3.onclick = () => ir("cuentas");
    kpis.appendChild(k3);

    m.appendChild(kpis);

    // Alerta de movimientos sin clasificar
    const np = pendientes().length;
    if (np) {
      const al = el("div", "card row-between");
      al.appendChild(el("div", null, "Tienes " + np + (np === 1 ? " movimiento pendiente de clasificar." : " movimientos pendientes de clasificar.")));
      const b = el("button", "btn primary sm", "Clasificar");
      b.onclick = () => { movFiltro = "pend"; ir("movimientos"); };
      al.appendChild(b);
      m.appendChild(al);
    }

    const grid = el("div", "dash-grid");

    // Últimos movimientos
    const cMov = el("div", "card");
    const hMov = el("div", "card-head");
    hMov.appendChild(el("h2", null, "Movimientos recientes"));
    const bVerM = el("button", "btn ghost sm", "Ver todos"); bVerM.onclick = () => ir("movimientos");
    hMov.appendChild(bVerM); cMov.appendChild(hMov);

    D.movs.slice(-7).reverse().forEach((x) => {
      const r = el("div", "list-row clickable");
      const left = el("div");
      left.appendChild(el("div", null, comercio(x.concepto)));
      left.appendChild(el("small", "muted", fechaCorta(x.fecha) + " · " + x.partida + " · " + x.cuenta));
      r.appendChild(left);
      r.appendChild(el("span", "num " + (x.importe > 0 ? "pos" : ""), (x.importe > 0 ? "+" : "") + eur2.format(x.importe)));
      r.onclick = () => modalMovimiento(x);
      cMov.appendChild(r);
    });
    grid.appendChild(cMov);

    // Columna derecha: Dónde gastas + Próximos fijos
    const colR = el("div", "stack");

    if (pv && pv.topPartidas && pv.topPartidas.length) {
      const cEst = el("div", "card");
      const he = el("div", "card-head");
      he.appendChild(el("h2", null, "En qué gastarás (próximos 30d)"));
      const bDet = el("button", "btn ghost sm", "Detalle"); bDet.onclick = () => modalPrevisionDetalle(pv);
      he.appendChild(bDet); cEst.appendChild(he);

      pv.topPartidas.slice(0, 4).forEach((pt) => {
        const r = el("div", "list-row");
        r.appendChild(el("span", null, pt.partida));
        r.appendChild(el("span", "num muted", "~" + eur0.format(pt.estimado30d)));
        cEst.appendChild(r);
      });
      colR.appendChild(cEst);
    }

    const cCat = el("div", "card");
    const hc = el("div", "card-head");
    hc.appendChild(el("h2", null, "Presupuesto del mes"));
    const bPr = el("button", "btn ghost sm", "Editar"); bPr.onclick = () => ir("presupuesto");
    hc.appendChild(bPr); cCat.appendChild(hc);
    mm.cats.filter((c) => c.previsto > 0 || c.real > 0).sort((a, b) => b.real - a.real).slice(0, 4).forEach((c) => {
      const w = el("div"); w.style.marginBottom = "10px";
      const top = el("div", "row-between");
      top.appendChild(el("span", null, c.nombre));
      const over = c.real > c.previsto + 0.5;
      top.appendChild(el("span", "num " + (over ? "neg" : "muted"), eur0.format(c.real) + " / " + eur0.format(c.previsto)));
      const tr = el("div", "bar-track"), fl = el("div", "bar-fill" + (over ? " over" : ""));
      fl.style.width = Math.min(100, c.previsto ? (c.real / c.previsto * 100) : 100) + "%";
      tr.appendChild(fl);
      w.appendChild(top); w.appendChild(tr);
      cCat.appendChild(w);
    });
    colR.appendChild(cCat);

    grid.appendChild(colR);
    m.appendChild(grid);
  }

  function selectorMes() {
    const s = el("select"); s.style.width = "auto";
    D.meses.forEach((m) => {
      const o = new Option(cap(MESES[m - 1]) + " " + D.year, m);
      if (m === mesSel) o.selected = true;
      s.appendChild(o);
    });
    s.onchange = () => { mesSel = Number(s.value); pintar(); };
    return s;
  }

  function vMovs(m) {
    m.appendChild(el("h1", null, "Movimientos"));
    const bar = el("div", "wrap-row");
    bar.appendChild(selectorMes());
    const q = el("input"); q.type = "search"; q.placeholder = "Buscar concepto, partida o cuenta…"; q.value = movBusca; q.style.flex = "1 1 200px";
    bar.appendChild(q);
    m.appendChild(bar);

    const chips = el("div", "chips");
    const np = pendientes().length;
    [["todos", "Todos"], ["gastos", "Gastos"], ["ingresos", "Ingresos"], ["pend", "Sin clasificar" + (np ? " (" + np + ")" : "")]].forEach(([id, lbl]) => {
      const b = el("button", "chip" + (movFiltro === id ? " active" : ""), lbl); b.type = "button";
      b.onclick = () => { movFiltro = id; pintar(); };
      chips.appendChild(b);
    });
    m.appendChild(chips);

    const card = el("div", "card");
    const wrap = el("div", "table-wrap");
    card.appendChild(wrap);
    m.appendChild(card);

    function renderTabla() {
      wrap.textContent = "";
      const term = movBusca.toLowerCase();
      const xs = D.movs.filter((x) => {
        if (movFiltro === "pend") { if (!esPendiente(x)) return false; }
        else {
          if (x.mes !== mesSel) return false;
          if (movFiltro === "gastos" && x.tipo !== "Gasto") return false;
          if (movFiltro === "ingresos" && x.tipo !== "Ingreso") return false;
        }
        return !term || (x.concepto + " " + x.partida + " " + x.cuenta).toLowerCase().includes(term);
      }).slice().reverse();

      if (!xs.length) {
        wrap.appendChild(el("p", "muted", "No hay movimientos que coincidan."));
        return;
      }
      const tbl = el("table");
      tbl.innerHTML = "<thead><tr><th>Fecha</th><th>Concepto</th><th>Partida</th><th>Cuenta</th><th class='r'>Importe</th><th class='r'></th></tr></thead>";
      const tb = el("tbody");
      xs.forEach((x) => {
        const tr = el("tr", "hoverable");
        tr.appendChild(el("td", "muted", fechaCorta(x.fecha)));
        tr.appendChild(el("td", null, comercio(x.concepto)));
        const tdP = el("td");
        tdP.appendChild(el("span", "pill" + (esPendiente(x) ? " pend" : ""), x.partida));
        tr.appendChild(tdP);
        tr.appendChild(el("td", "muted", x.cuenta));
        tr.appendChild(el("td", "r num " + (x.importe > 0 ? "pos" : ""), (x.importe > 0 ? "+" : "") + eur2.format(x.importe)));
        const tdAct = el("td", "r");
        const bEd = el("button", "btn ghost sm", "Editar"); bEd.type = "button";
        bEd.onclick = () => modalMovimiento(x);
        tdAct.appendChild(bEd);
        tr.appendChild(tdAct);
        tb.appendChild(tr);
      });
      tbl.appendChild(tb);
      wrap.appendChild(tbl);
    }
    q.oninput = () => { movBusca = q.value; renderTabla(); };
    renderTabla();
  }

  function vPresu(m) {
    m.appendChild(el("h1", null, "Presupuesto"));
    const mm = calcMes(mesSel);
    const top = el("div", "row-between");
    top.appendChild(selectorMes());
    const bSave = el("button", "btn primary", "Guardar presupuesto"); bSave.type = "button"; bSave.hidden = true;
    top.appendChild(bSave);
    m.appendChild(top);

    const cambios = {};
    const marcarCambio = (fila, partida, val) => {
      cambios[fila] = { fila, partida, valor: val };
      bSave.hidden = false;
    };

    bSave.onclick = async () => {
      bSave.disabled = true; bSave.textContent = "Guardando…";
      try {
        await api("guardarPresupuesto", { cambios: Object.values(cambios) });
        toast("Presupuesto actualizado en Google Sheets.");
        bSave.hidden = true; bSave.disabled = false; bSave.textContent = "Guardar presupuesto";
        cargar();
      } catch (err) {
        bSave.disabled = false; bSave.textContent = "Guardar presupuesto";
        toast(err.message);
      }
    };

    const c = el("div", "card");
    c.appendChild(el("p", "muted", "Modifica cualquier importe previsto al mes y pulsa «Guardar presupuesto» para actualizar tu hoja directamente."));
    const wrap = el("div", "table-wrap");
    const tbl = el("table");
    tbl.innerHTML = "<thead><tr><th>Partida</th><th class='r'>Real (" + MESES[mesSel - 1].slice(0, 3) + ")</th><th class='r'>Previsto / mes</th></tr></thead>";
    const tb = el("tbody");

    mm.cats.forEach((cat) => {
      const trH = el("tr");
      const tdH = el("td", null, cat.nombre); tdH.colSpan = 3; tdH.style.fontWeight = "600"; tdH.style.background = "rgba(36,31,28,.03)";
      trH.appendChild(tdH); tb.appendChild(trH);

      cat.partidas.forEach((p) => {
        const tr = el("tr");
        tr.appendChild(el("td", null, p.nombre));
        tr.appendChild(el("td", "r num " + (p.real > p.previsto + 0.5 ? "neg" : "muted"), eur2.format(p.real)));
        const tdIn = el("td", "r");
        const inp = el("input"); inp.type = "number"; inp.step = "1"; inp.min = "0"; inp.value = p.previsto;
        inp.style.width = "96px"; inp.style.textAlign = "right"; inp.style.padding = "5px 8px";
        inp.onchange = () => marcarCambio(p.fila, p.nombre, Number(inp.value) || 0);
        tdIn.appendChild(inp);
        tr.appendChild(tdIn);
        tb.appendChild(tr);
      });
    });

    if (D.plan["Huchas (ahorro)"]) {
      const ph = D.plan["Huchas (ahorro)"];
      const tr = el("tr");
      tr.appendChild(el("td", null, "Aportación mensual a Huchas"));
      tr.appendChild(el("td", "r muted", "Plan"));
      const tdIn = el("td", "r");
      const inp = el("input"); inp.type = "number"; inp.step = "1"; inp.min = "0"; inp.value = ph.valor;
      inp.style.width = "96px"; inp.style.textAlign = "right"; inp.style.padding = "5px 8px";
      inp.onchange = () => marcarCambio(ph.fila, "Huchas (ahorro)", Number(inp.value) || 0);
      tdIn.appendChild(inp); tr.appendChild(tdIn); tb.appendChild(tr);
    }

    tbl.appendChild(tb); wrap.appendChild(tbl); c.appendChild(wrap);
    m.appendChild(c);
  }

  function vHuchas(m) {
    m.appendChild(el("h1", null, "Huchas"));
    const total = D.huchas.reduce((s, h) => s + h.tengo, 0);
    const c0 = el("div", "card kpi-sage row-between");
    const d0 = el("div");
    d0.appendChild(el("div", "kpi-label", "Total apartado en huchas"));
    d0.appendChild(el("div", "kpi-val pos", eur2.format(total)));
    c0.appendChild(d0);
    const bNew = el("button", "btn primary sm", "+ Nueva hucha");
    bNew.onclick = () => {
      const f = el("form", "stack");
      const n = el("input"); n.placeholder = "Nombre"; n.required = true;
      const mt = el("input"); mt.type = "number"; mt.placeholder = "Meta €"; mt.min = "1"; mt.required = true;
      const ym = el("input"); ym.type = "month";
      const am = el("input"); am.type = "number"; am.placeholder = "Aportación mensual €"; am.min = "0";
      const ok = el("button", "btn primary", "Crear hucha"); ok.type = "submit";
      [n, mt, ym, am, ok].forEach((x) => f.appendChild(x));
      f.onsubmit = async (e) => {
        e.preventDefault(); ok.disabled = true; ok.textContent = "Creando…";
        try {
          await api("crearHucha", { nombre: n.value.trim(), meta: Number(mt.value), ym: ym.value, alMes: Number(am.value) || 0 });
          cerrarModal(); toast("Hucha creada."); cargar();
        } catch (err) { ok.disabled = false; ok.textContent = "Crear hucha"; toast(err.message); }
      };
      abrirModal("Nueva hucha", f);
    };
    c0.appendChild(bNew);
    m.appendChild(c0);

    const grid = el("div", "dash-grid");
    D.huchas.filter((h) => !h.general).forEach((h) => {
      const c = el("div", "card stack");
      const top = el("div", "row-between");
      top.appendChild(el("h2", null, h.nombre));
      top.appendChild(el("span", "num", eur0.format(h.tengo) + " / " + eur0.format(h.meta)));
      c.appendChild(top);
      const tr = el("div", "bar-track"), fl = el("div", "bar-fill");
      fl.style.width = Math.min(100, h.meta ? (h.tengo / h.meta * 100) : 0) + "%";
      tr.appendChild(fl); c.appendChild(tr);
      c.appendChild(el("small", "muted", "Objetivo: " + (h.ym || "sin fecha") + " · Pones " + eur0.format(h.pones) + "/mes (necesitas " + eur0.format(h.necesita) + "/mes)"));

      const f = el("form", "grid-2");
      const im = el("input"); im.type = "number"; im.value = h.meta; im.placeholder = "Meta €";
      const ip = el("input"); ip.type = "number"; ip.value = h.pones; ip.placeholder = "Al mes €";
      const id = el("input"); id.type = "month"; id.value = h.ym;
      const ok = el("button", "btn sm", "Guardar"); ok.type = "submit";
      f.appendChild(im); f.appendChild(ip); f.appendChild(id); f.appendChild(ok);
      f.onsubmit = async (e) => {
        e.preventDefault(); ok.disabled = true; ok.textContent = "…";
        try {
          await api("guardarHucha", { fila: h.fila, nombre: h.nombre, meta: Number(im.value), ym: id.value, alMes: Number(ip.value) || 0 });
          toast("Hucha guardada."); cargar();
        } catch (err) { ok.disabled = false; ok.textContent = "Guardar"; toast(err.message); }
      };
      c.appendChild(f);
      grid.appendChild(c);
    });
    m.appendChild(grid);
  }

  function vCal(m) {
    m.appendChild(el("h1", null, "Calendario"));
    const dim = new Date(calY, calM, 0).getDate();
    const porDia = {};
    D.cal.forEach((e) => {
      const p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(e.fecha); if (!p) return;
      const ey = +p[1], em = +p[2];
      if (e.mensual ? (calY * 12 + calM >= ey * 12 + em) : (ey === calY && em === calM)) {
        const d = Math.min(+p[3], dim);
        (porDia[d] = porDia[d] || []).push(e);
      }
    });

    const c = el("div", "card stack");
    const hd = el("div", "row-between");
    const bPrev = el("button", "btn sm", "←"); bPrev.onclick = () => { const t = calY * 12 + (calM - 1) - 1; calY = Math.floor(t / 12); calM = t % 12 + 1; daySel = null; pintar(); };
    const bNext = el("button", "btn sm", "→"); bNext.onclick = () => { const t = calY * 12 + (calM - 1) + 1; calY = Math.floor(t / 12); calM = t % 12 + 1; daySel = null; pintar(); };
    hd.appendChild(bPrev); hd.appendChild(el("h2", null, cap(MESES[calM - 1]) + " " + calY)); hd.appendChild(bNext);
    c.appendChild(hd);

    const g = el("div", "cal-grid");
    ["L","M","X","J","V","S","D"].forEach((x) => g.appendChild(el("div", "cal-dow", x)));
    const firstDow = (new Date(calY, calM - 1, 1).getDay() + 6) % 7;
    for (let i = 0; i < firstDow; i++) g.appendChild(el("div"));
    const esHoyMes = calY === D.hoy.getFullYear() && calM === D.hoy.getMonth() + 1;
    for (let d = 1; d <= dim; d++) {
      const b = el("button", "cal-day" + (esHoyMes && d === D.hoy.getDate() ? " today" : "") + (d === daySel ? " sel" : ""));
      b.type = "button";
      b.appendChild(el("span", "num", String(d)));
      const dots = el("div", "cal-dots");
      (porDia[d] || []).slice(0, 3).forEach((it) => dots.appendChild(el("i", it.cobro ? "pos" : "neg")));
      b.appendChild(dots);
      b.onclick = () => { daySel = d; pintar(); };
      g.appendChild(b);
    }
    c.appendChild(g);
    m.appendChild(c);

    if (daySel) {
      const cd = el("div", "card stack");
      cd.appendChild(el("h2", null, daySel + " de " + MESES[calM - 1]));
      (porDia[daySel] || []).forEach((it) => {
        const r = el("div", "list-row");
        r.appendChild(el("span", null, it.titulo + (it.mensual ? " (cada mes)" : "")));
        const right = el("div", "wrap-row");
        if (it.importe != null) right.appendChild(el("span", "num " + (it.cobro ? "pos" : "neg"), (it.cobro ? "+" : "−") + eur2.format(it.importe)));
        const bDel = el("button", "btn ghost sm", "Quitar");
        bDel.onclick = async () => {
          bDel.disabled = true;
          try { await api("borrarEvento", { id: it.id }); toast("Evento borrado."); cargar(); }
          catch (err) { bDel.disabled = false; toast(err.message); }
        };
        right.appendChild(bDel); r.appendChild(right); cd.appendChild(r);
      });

      const f = el("form", "wrap-row");
      const t = el("input"); t.placeholder = "Qué apuntas"; t.required = true; t.style.flex = "2 1 160px";
      const imp = el("input"); imp.type = "number"; imp.step = "0.01"; imp.placeholder = "€"; imp.style.flex = "1 1 90px";
      const tp = el("select"); tp.style.width = "auto"; tp.appendChild(new Option("Pago", "pago")); tp.appendChild(new Option("Cobro", "cobro"));
      const chkL = el("label", "wrap-row muted"); const chk = el("input"); chk.type = "checkbox"; chk.style.width = "auto"; chkL.appendChild(chk); chkL.appendChild(el("span", null, "Cada mes"));
      const ok = el("button", "btn primary sm", "Apuntar"); ok.type = "submit";
      [t, imp, tp, chkL, ok].forEach((x) => f.appendChild(x));
      f.onsubmit = async (e) => {
        e.preventDefault(); ok.disabled = true;
        try {
          await api("addEvento", {
            data: {
              titulo: t.value.trim(),
              fecha: calY + "-" + pad(calM) + "-" + pad(daySel),
              importe: imp.value === "" ? null : Math.abs(Number(imp.value)),
              cobro: tp.value === "cobro",
              mensual: chk.checked
            }
          });
          toast("Evento guardado."); cargar();
        } catch (err) { ok.disabled = false; toast(err.message); }
      };
      cd.appendChild(f);
      m.appendChild(cd);
    }
  }

  function vCuentas(m) {
    m.appendChild(el("h1", null, "Cuentas"));
    const tot = D.cuentas.reduce((s, c) => s + c.saldo, 0);
    const c0 = el("div", "card kpi-terracotta");
    c0.appendChild(el("div", "kpi-label", "Total entre todas tus cuentas"));
    c0.appendChild(el("div", "kpi-val", eur2.format(tot)));
    m.appendChild(c0);

    const c = el("div", "card");
    c.appendChild(el("h2", null, "Saldos actuales"));
    D.cuentas.forEach((cta) => {
      const r = el("div", "list-row");
      const l = el("div");
      l.appendChild(el("div", null, cta.nombre));
      l.appendChild(el("small", "muted", cta.fecha ? "Actualizado el " + fechaCorta(cta.fecha) : "Sin fecha"));
      r.appendChild(l);
      const right = el("div", "wrap-row");
      right.appendChild(el("span", "num", eur2.format(cta.saldo)));
      const bEd = el("button", "btn ghost sm", "Ajustar");
      bEd.onclick = () => {
        const f = el("form", "stack");
        const inp = el("input"); inp.type = "number"; inp.step = "0.01"; inp.value = cta.saldo; inp.required = true;
        const ok = el("button", "btn primary", "Guardar saldo"); ok.type = "submit";
        f.appendChild(inp); f.appendChild(ok);
        f.onsubmit = async (e) => {
          e.preventDefault(); ok.disabled = true;
          try {
            await api("actualizarSaldo", { cuenta: cta.nombre, saldo: Number(inp.value) });
            cerrarModal(); toast("Saldo actualizado."); cargar();
          } catch (err) { ok.disabled = false; toast(err.message); }
        };
        abrirModal("Ajustar saldo · " + cta.nombre, f);
      };
      right.appendChild(bEd); r.appendChild(right);
      c.appendChild(r);
    });
    m.appendChild(c);
  }

  function vReglas(m) {
    m.appendChild(el("h1", null, "Reglas automáticas"));
    const top = el("div", "wrap-row");
    const q = el("input"); q.type = "search"; q.placeholder = "Buscar regla…"; q.value = reglaBusca; q.style.flex = "1 1 200px";
    const bNew = el("button", "btn primary", "+ Nueva regla");
    bNew.onclick = () => {
      const f = el("form", "stack");
      const pat = el("input"); pat.placeholder = "Si el concepto contiene… (ej. MERCADONA)"; pat.required = true;
      const tp = el("select"); ["Gasto", "Ingreso", "Ahorro", "Traspaso"].forEach((t) => tp.appendChild(new Option(t, t)));
      const part = selectPartidas("", false);
      const ok = el("button", "btn primary", "Crear regla"); ok.type = "submit";
      [pat, tp, part, ok].forEach((x) => f.appendChild(x));
      f.onsubmit = async (e) => {
        e.preventDefault(); ok.disabled = true;
        try {
          await api("addRegla", { data: { patron: pat.value.trim(), tipo: tp.value, partida: part.value } });
          cerrarModal(); toast("Regla añadida."); cargar();
        } catch (err) { ok.disabled = false; toast(err.message); }
      };
      abrirModal("Nueva regla automática", f);
    };
    top.appendChild(q); top.appendChild(bNew);
    m.appendChild(top);

    const card = el("div", "card");
    const list = el("div", "table-wrap");
    card.appendChild(list); m.appendChild(card);

    function render() {
      list.textContent = "";
      const t = reglaBusca.toLowerCase();
      const rs = D.reglas.filter((r) => !t || (r.patron + " " + r.partida).toLowerCase().includes(t));
      if (!rs.length) { list.appendChild(el("p", "muted", "Sin reglas que coincidan.")); return; }
      const tbl = el("table");
      tbl.innerHTML = "<thead><tr><th>Contiene</th><th>Tipo</th><th>Partida</th><th class='r'></th></tr></thead>";
      const tb = el("tbody");
      rs.slice(0, 120).forEach((r) => {
        const tr = el("tr");
        tr.appendChild(el("td", null, r.patron));
        tr.appendChild(el("td", "muted", r.tipo));
        tr.appendChild(el("td", null, r.partida));
        const tdA = el("td", "r");
        const bD = el("button", "btn ghost sm", "Borrar");
        bD.onclick = async () => {
          if (!confirm("¿Borrar la regla «" + r.patron + "»?")) return;
          bD.disabled = true;
          try { await api("borrarRegla", { fila: r.fila, patron: r.patron }); toast("Regla borrada."); cargar(); }
          catch (err) { bD.disabled = false; toast(err.message); }
        };
        tdA.appendChild(bD); tr.appendChild(tdA); tb.appendChild(tr);
      });
      tbl.appendChild(tb); list.appendChild(tbl);
    }
    q.oninput = () => { reglaBusca = q.value; render(); };
    render();
  }

  function vEvol(m) {
    m.appendChild(el("h1", null, "Evolución anual"));
    const datos = D.meses.map((x) => { const s = calcMes(x); return { m: x, i: s.ingresos, g: s.gastado }; });
    const max = Math.max(...datos.map((d) => Math.max(d.i, d.g, 1)));
    const c = el("div", "card");
    c.appendChild(el("h2", null, "Ingresos vs Gastos (" + D.year + ")"));
    const chart = el("div", "bars-chart");
    datos.forEach((d) => {
      const col = el("div", "bar-col");
      const pair = el("div", "bar-pair");
      const bIn = el("i", "in"); bIn.style.height = (Math.max(0, d.i) / max * 100) + "%";
      const bOut = el("i", "out"); bOut.style.height = (Math.max(0, d.g) / max * 100) + "%";
      pair.appendChild(bIn); pair.appendChild(bOut);
      col.appendChild(pair); col.appendChild(el("span", null, MESES[d.m - 1].slice(0, 3)));
      chart.appendChild(col);
    });
    c.appendChild(chart); m.appendChild(c);

    const ct = el("div", "card table-wrap");
    const tbl = el("table");
    tbl.innerHTML = "<thead><tr><th>Mes</th><th class='r'>Ingresos</th><th class='r'>Gastos</th><th class='r'>Neto</th></tr></thead>";
    const tb = el("tbody");
    datos.forEach((d) => {
      const tr = el("tr");
      tr.appendChild(el("td", null, cap(MESES[d.m - 1])));
      tr.appendChild(el("td", "r num", eur0.format(d.i)));
      tr.appendChild(el("td", "r num", eur0.format(d.g)));
      const net = d.i - d.g;
      tr.appendChild(el("td", "r num " + (net < 0 ? "neg" : "pos"), (net >= 0 ? "+" : "") + eur0.format(net)));
      tb.appendChild(tr);
    });
    tbl.appendChild(tb); ct.appendChild(tbl); m.appendChild(ct);
  }

  function vAjustes(m) {
    m.appendChild(el("h1", null, "Ajustes"));

    const cImp = el("div", "card stack");
    cImp.appendChild(el("h2", null, "Importador de extractos (Drive)"));
    cImp.appendChild(el("p", "muted", "Revisa al instante tu carpeta Extractos en Google Drive, importa los movimientos nuevos a tu hoja y mueve los PDFs a Procesados."));
    const bImp = el("button", "btn primary", "Ejecutar importador ahora");
    bImp.type = "button";
    bImp.onclick = async () => {
      bImp.disabled = true;
      bImp.textContent = "Procesando extractos…";
      try {
        const n = await api("procesarExtractos");
        toast(n > 0 ? (n + (n === 1 ? " extracto procesado." : " extractos procesados.")) : "No había extractos nuevos en Drive.");
        if (n > 0) await cargar();
      } catch (err) {
        toast("Error al importar: " + err.message);
      } finally {
        bImp.disabled = false;
        bImp.textContent = "Ejecutar importador ahora";
      }
    };
    cImp.appendChild(bImp);
    m.appendChild(cImp);

    const c = el("div", "card stack");
    c.appendChild(el("h2", null, "Conexión con Google Sheets"));
    const f = el("form", "stack");
    const u = el("input"); u.type = "url"; u.value = cfg.url; u.required = true;
    const t = el("input"); t.type = "password"; t.value = cfg.token; t.required = true;
    const ok = el("button", "btn primary", "Guardar y reconectar"); ok.type = "submit";
    const l1 = el("label", "field-label"); l1.appendChild(el("span", null, "URL Apps Script")); l1.appendChild(u);
    const l2 = el("label", "field-label"); l2.appendChild(el("span", null, "WEBHOOK_TOKEN")); l2.appendChild(t);
    f.appendChild(l1); f.appendChild(l2); f.appendChild(ok);
    f.onsubmit = (e) => {
      e.preventDefault();
      cfg = { url: u.value.trim(), token: t.value.trim() };
      localStorage.setItem("mf_cfg_v2", JSON.stringify(cfg));
      toast("Conexión guardada.");
      cargar();
    };
    c.appendChild(f);

    const bOut = el("button", "btn danger", "Desconectar este dispositivo");
    bOut.onclick = () => {
      localStorage.removeItem("mf_cfg_v2");
      localStorage.removeItem("mf_cache_v3");
      location.reload();
    };
    c.appendChild(bOut);
    m.appendChild(c);
  }

  /* ---------- Arranque ---------- */
  $("brandHome").onclick = () => ir("inicio");
  $("btnAdd").onclick = () => modalMovimiento(null);
  $("btnSync").onclick = cargar;

  $("setupForm").onsubmit = async (e) => {
    e.preventDefault();
    const btn = $("setupSubmit");
    cfg = { url: $("setupUrl").value.trim(), token: $("setupToken").value.trim() };
    btn.disabled = true; btn.textContent = "Conectando…";
    try {
      const data = await api("getDatos");
      localStorage.setItem("mf_cfg_v2", JSON.stringify(cfg));
      raw = data; actualizado = Date.now();
      localStorage.setItem("mf_cache_v3", JSON.stringify({ t: actualizado, r: raw }));
      $("setupScreen").hidden = true;
      $("appShell").hidden = false;
      usar();
    } catch (err) {
      btn.disabled = false; btn.textContent = "Conectar";
      toast(err.message);
    }
  };

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }

  try {
    const saved = JSON.parse(localStorage.getItem("mf_cfg_v2") || "null");
    if (saved && saved.url && saved.token) cfg = saved;
    const savedSec = localStorage.getItem("mf_sec_v3");
    if (savedSec) sec = savedSec;
  } catch (e) {}

  if (!cfg.url || !cfg.token) {
    $("setupScreen").hidden = false;
  } else {
    $("appShell").hidden = false;
    try {
      const cache = JSON.parse(localStorage.getItem("mf_cache_v3") || "null");
      if (cache && cache.r) { raw = cache.r; actualizado = cache.t; usar(); }
    } catch (e) {}
    cargar();
  }
})();
