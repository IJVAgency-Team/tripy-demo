/* DemoVivo — conexión en tiempo real entre el simulador/chat y el panel/CRM de una demo
   (IJV Suite · packages/factory/templates/site/demo-vivo.js). Decisión de Nacho, 15-dic-2026:
   en toda demo, lo que escribe el prospecto en el simulador se ve al instante en el panel
   (docs/demo-venta-simulada.md §18-19). Vanilla, sin dependencias, ES5 (igual que crm-motor.js).

   Cuatro vías, todas desembocan en el mismo `suscribir`:
     1. publicar() en la misma pestaña -> aviso inmediato a los suscriptores.
     2. BroadcastChannel `demo-vivo:<slug>` (y el evento `storage` de respaldo) -> otra pestaña del
        mismo navegador, sin red.
     3. Sondeo del feed de n8n (`feedUrl`, cada `cadaMs`) -> sesiones que conversan por el chat web real
        o desde otro dispositivo.
     4. Sondeo del panel de n8n (`panelUrl`, cada `panelCadaMs` = 8 s) -> la FICHA que el motor de cierre
        dejó en `cierres_demo_<slug>`. La ficha del servidor gana: pisa nombre, etapa y calificación, y
        conserva el tiempo de respuesta y el último mensaje que solo conoce el simulador.
   Las direcciones salen de `config.js` (window.IJV_DEMO), nunca del HTML. Una fila por SESIÓN: el id de
   un lead es el sessionId del chat en las vías locales; el feed y el panel mandan su id opaco y se
   juntan por ese hash (ver «id opaco» abajo). Los leads de la demo son de ejemplo: nada de aquí
   inventa métricas. */
(function(g){
'use strict';

var MAX_LEADS = 200;
var MAX_BACKOFF_MS = 60000;
var cfg = { slug:'demo', storageKey:'demo:leads:v1', feedUrl:'', cadaMs:4000, panelUrl:'', panelCadaMs:8000 };
var remotos = [];            // leads del feed (solo en memoria; el feed es la fuente de verdad)
var fichas = [];             // fichas del panel del servidor (solo en memoria)
var suscriptores = [];
var firmas = {};             // id -> firma de lo último que se avisó
var canal = null;
var configurado = false;

function ahoraIso(){ return new Date().toISOString(); }
function esObj(x){ return x && typeof x === 'object' && !Array.isArray(x); }
function firma(l){ return [l.etapa||'', l.mensajes==null?'':l.mensajes, l.estado||'', l.ultimo||'', l.nombre||'', l.ficha?1:0].join('|'); }
function ts(l){ var t = Date.parse(l && l.actualizado); return isFinite(t) ? t : 0; }
function lleno(v){ return v !== undefined && v !== null && v !== ''; }

/* ---- id opaco (hallazgos 8 y 35 de la auditoría del 21-dic-2026) ----
   El feed y el panel ya no mandan el sessionId crudo (con él cualquiera retomaba la conversación de un
   visitante en el chat de la demo): mandan 'o_' + 24 hex del SHA-256 de 'ijv-demo-vivo:' + sessionId.
   Aquí se calcula el mismo hash para juntar en una sola fila lo que el simulador guardó con el id crudo.
   Un id que ya viene opaco se deja como está; uno crudo (un feed o panel publicado antes del cambio) se
   hashea igual, así que las dos versiones del servidor se juntan bien. Mismo algoritmo que sim-opaco.js.tmpl. */
var RE_OPACO = /^o_[0-9a-f]{24}$/;
var cacheOpaco = {};
function sha256Hex(texto){
  var bytes = [], i, c, d;
  for(i = 0; i < texto.length; i++){
    c = texto.charCodeAt(i);
    if(c >= 0xd800 && c <= 0xdbff && i + 1 < texto.length){
      d = texto.charCodeAt(i + 1);
      if(d >= 0xdc00 && d <= 0xdfff){ c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00); i++; }
    }
    if(c < 0x80) bytes.push(c);
    else if(c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if(c < 0x10000) bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else bytes.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  var K = [
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
  var H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  var largoBits = bytes.length * 8;
  bytes.push(0x80);
  while(bytes.length % 64 !== 56) bytes.push(0);
  var alto = Math.floor(largoBits / 0x100000000), bajo = largoBits >>> 0;
  bytes.push((alto >>> 24) & 255, (alto >>> 16) & 255, (alto >>> 8) & 255, alto & 255,
    (bajo >>> 24) & 255, (bajo >>> 16) & 255, (bajo >>> 8) & 255, bajo & 255);
  var w = new Array(64), off, t, j, x, y, s0, s1, a, b, cc, dd, e, f, gg, h, S1, ch, t1, S0, maj, t2;
  for(off = 0; off < bytes.length; off += 64){
    for(t = 0; t < 16; t++){ j = off + t * 4; w[t] = (bytes[j] << 24) | (bytes[j+1] << 16) | (bytes[j+2] << 8) | bytes[j+3]; }
    for(t = 16; t < 64; t++){
      x = w[t-15]; y = w[t-2];
      s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[t] = (w[t-16] + s0 + w[t-7] + s1) | 0;
    }
    a = H[0]; b = H[1]; cc = H[2]; dd = H[3]; e = H[4]; f = H[5]; gg = H[6]; h = H[7];
    for(t = 0; t < 64; t++){
      S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      ch = (e & f) ^ (~e & gg);
      t1 = (h + S1 + ch + K[t] + w[t]) | 0;
      S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      maj = (a & b) ^ (a & cc) ^ (b & cc);
      t2 = (S0 + maj) | 0;
      h = gg; gg = f; f = e; e = (dd + t1) | 0; dd = cc; cc = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + cc) | 0; H[3] = (H[3] + dd) | 0;
    H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + gg) | 0; H[7] = (H[7] + h) | 0;
  }
  var hex = '';
  for(t = 0; t < 8; t++) hex += ('00000000' + (H[t] >>> 0).toString(16)).slice(-8);
  return hex;
}
function idOpaco(sid){ return 'o_' + sha256Hex('ijv-demo-vivo:' + String(sid == null ? '' : sid)).slice(0, 24); }
function clave(id){
  id = String(id);
  if(RE_OPACO.test(id)) return id;
  if(!(id in cacheOpaco)) cacheOpaco[id] = idOpaco(id);
  return cacheOpaco[id];
}

/* ---- almacenamiento local ---- */
function leerLocal(){
  try{
    var a = JSON.parse(g.localStorage.getItem(cfg.storageKey)||'[]');
    return Array.isArray(a) ? a.filter(function(x){ return esObj(x) && x.id; }) : [];
  }catch(e){ return []; }
}
function escribirLocal(a){
  try{ g.localStorage.setItem(cfg.storageKey, JSON.stringify(a.slice(0, MAX_LEADS))); return true; }catch(e){ return false; }
}

/* ---- mezcla local + feed + fichas, una fila por id ----
   Local y feed: si el mismo id está en las dos manda la versión más reciente (`actualizado`) y la otra
   solo completa las claves que falten; entonces deja de ser «remoto» porque el navegador lo conoce.
   Ficha del servidor: gana siempre en lo que trae (nombre, etapa, calificación, resumen…), y lo que no
   trae (tiempo de respuesta, último mensaje, mensajes) lo sigue poniendo el simulador o el feed. */
function mezclar(local, remoto, fichasSrv){
  // Se junta por `clave` (el id opaco); la fila conserva el primer id que vio, y como los locales van
  // primero, el presentador sigue viendo sus sesiones con el id que les dio el simulador.
  var por = {}, orden = [];
  function poner(l, esRemoto){
    var id = clave(l.id), previo = por[id];
    if(!previo){ por[id] = Object.assign({}, l, esRemoto ? { remoto:true } : {}); orden.push(id); return; }
    var nuevoMasReciente = ts(l) > ts(previo);
    var base = nuevoMasReciente ? l : previo, resto = nuevoMasReciente ? previo : l;
    var m = Object.assign({}, resto, base);
    m.id = previo.id;
    delete m.remoto;
    por[id] = m;
  }
  local.forEach(function(l){ poner(l, false); });
  remoto.forEach(function(l){ poner(l, true); });
  (fichasSrv || []).forEach(function(f){
    var id = clave(f.id), previo = por[id];
    if(!previo){ por[id] = Object.assign({ remoto:true }, f); orden.push(id); return; }
    var m = Object.assign({}, previo);
    Object.keys(f).forEach(function(k){ if(k !== 'id' && lleno(f[k])) m[k] = f[k]; });
    if(ts(previo) > ts(f)) m.actualizado = previo.actualizado;   // el orden lo marca la última actividad
    por[id] = m;
  });
  return orden.map(function(id){ return por[id]; }).sort(function(a,b){ return ts(b) - ts(a); }).slice(0, MAX_LEADS);
}
function leer(){ return mezclar(leerLocal(), remotos, fichas); }

/* ---- diff y aviso ---- */
function avisar(forzarInicial){
  var leads = leer(), nuevos = [], cambiados = [], sig = {};
  leads.forEach(function(l){
    var id = String(l.id), f = firma(l);
    sig[id] = f;
    if(!(id in firmas)) nuevos.push(id);
    else if(firmas[id] !== f) cambiados.push(id);
  });
  var primera = !!forzarInicial;
  firmas = sig;
  if(primera){ nuevos = []; cambiados = []; }
  else if(!nuevos.length && !cambiados.length) return;
  var ev = { leads: leads, nuevos: nuevos, cambiados: cambiados };
  if(primera) ev.inicial = true;
  suscriptores.slice().forEach(function(cb){ try{ cb(ev); }catch(e){} });
}

/* ---- API: publicar / suscribir / leer / limpiar ---- */
function publicar(lead){
  if(!esObj(lead) || !lead.id) return null;
  var id = String(lead.id), a = leerLocal(), previo = null;
  a = a.filter(function(x){ if(String(x.id)===id){ previo = x; return false; } return true; });
  var l = Object.assign({}, previo || {}, lead, { id:id, actualizado: lead.actualizado || ahoraIso() });
  a.unshift(l);
  escribirLocal(a);
  if(canal){ try{ canal.postMessage({ tipo:'cambio', id:id }); }catch(e){} }
  avisar(false);
  return l;
}

/* ---- para el simulador ----
   contactoEnVivo: en CADA turno en vivo, desde el primero. El contacto aparece en el panel como
   «Contacto en vivo» (etapa `conversando`, el primer estado del CRM: «Nuevo») con su último mensaje,
   cuántos mensajes lleva y el tiempo de la primera respuesta. Si la sesión ya tiene ficha, no la degrada:
   solo actualiza el último mensaje y el conteo.
   ficha: cuando el agente arma el resumen. Pisa el MISMO id con los datos de la ficha. */
function contactoEnVivo(o){
  if(!esObj(o) || !o.id) return null;
  var id = String(o.id), previo = leerLocal().filter(function(x){ return String(x.id)===id; })[0] || {};
  var l = { id:id, origen: o.origen || previo.origen || 'simulador' };
  ['canal','ultimo','mensajes','t_respuesta_s','idioma'].forEach(function(k){ if(lleno(o[k])) l[k] = o[k]; });
  if(lleno(l.ultimo)) l.ultimo = String(l.ultimo).slice(0, 140);
  if(!previo.ficha){
    l.etapa = 'conversando';
    l.nombre = previo.nombre || o.nombre || 'Contacto en vivo';
  }
  return publicar(l);
}
function ficha(o){
  if(!esObj(o) || !o.id) return null;
  var l = Object.assign({}, o, { id:String(o.id), ficha:true, etapa: o.etapa || 'cita_pedida' });
  if(lleno(l.ultimo)) l.ultimo = String(l.ultimo).slice(0, 140);
  return publicar(l);
}

function suscribir(cb){
  if(typeof cb !== 'function') return function(){};
  suscriptores.push(cb);
  return function(){ var i = suscriptores.indexOf(cb); if(i>-1) suscriptores.splice(i,1); };
}
function limpiar(){
  try{ g.localStorage.removeItem(cfg.storageKey); }catch(e){}
  remotos = []; fichas = [];
  if(canal){ try{ canal.postMessage({ tipo:'limpiar' }); }catch(e){} }
  avisar(false);
}

/* ---- respuestas del servidor -> leads ---- */
function t(v, n){ return String(v==null?'':v).slice(0, n); }
function limpiarRemoto(x){
  if(!esObj(x) || !x.id) return null;
  return {
    id: t(x.id, 120), origen: t(x.origen, 20), etapa: t(x.etapa, 30),
    mensajes: Number(x.mensajes)||0, ultimo: t(x.ultimo, 140), idioma: t(x.idioma, 5),
    nombre: t(x.nombre, 80), calificacion: t(x.calificacion, 40), actualizado: t(x.actualizado, 40)
  };
}
function origenDeSesion(sid){ return /^sim(wa|ig|ms)?_/i.test(sid) ? 'simulador' : 'web'; }
function limpiarFicha(x){
  // `id` opaco desde el 22-dic-2026; un panel publicado antes manda `session_id` crudo y se acepta igual.
  if(!esObj(x) || !(x.id || x.session_id)) return null;
  var sid = t(x.id || x.session_id, 120);
  return {
    id: sid, origen: t(x.origen, 20) || origenDeSesion(sid), ficha: true, etapa: t(x.etapa, 30),
    nombre: t(x.nombre, 80), telefono: t(x.telefono, 40), calificacion: t(x.calificacion, 40),
    resumen: t(x.resumen, 300), estado_servidor: t(x.estado, 30), lead_id: t(x.lead_id, 60),
    item: t(x.item, 120), monto: t(x.monto, 20), programado_para: t(x.programado_para, 40),
    actualizado: t(x.actualizado || x.creado, 40)
  };
}

/* ---- sondeos (feed y panel): mismo ritmo, mismo backoff, pausa con la pestaña oculta ---- */
function crearSondeo(urlDe, cadaDe, aplicar){
  var s = { timer:null, fallos:0, cargado:false };
  s.siguiente = function(ms){
    clearTimeout(s.timer); s.timer = null;
    if(!urlDe() || (g.document && g.document.hidden)) return;   // oculta: no se sondea; visibilitychange lo retoma
    var espera = s.fallos ? Math.min(cadaDe() * Math.pow(2, s.fallos), MAX_BACKOFF_MS) : cadaDe();
    s.timer = setTimeout(s.sondear, ms==null ? espera : ms);
  };
  s.sondear = function(){
    s.timer = null;
    var url = urlDe();
    if(!url || typeof g.fetch !== 'function') return;
    if(g.document && g.document.hidden) return;
    g.fetch(url, { method:'GET', credentials:'omit', cache:'no-store' })
      .then(function(r){ if(!r.ok) throw new Error('http'); return r.json(); })
      .then(function(j){
        if(!j || j.ok !== true || !Array.isArray(j.leads)) throw new Error('forma');
        s.fallos = 0;
        aplicar(j.leads);
        var primera = !s.cargado; s.cargado = true;
        avisar(primera);
      })
      .then(function(){ s.siguiente(); }, function(){ s.fallos++; s.siguiente(); });   // silencioso a propósito: no inundar la consola
  };
  s.reiniciar = function(){ clearTimeout(s.timer); s.timer = null; s.fallos = 0; s.cargado = false; };
  return s;
}
var sondeoFeed = crearSondeo(function(){ return cfg.feedUrl; }, function(){ return cfg.cadaMs; },
  function(leads){ remotos = leads.map(limpiarRemoto).filter(Boolean).slice(0, MAX_LEADS); });
var sondeoPanel = crearSondeo(function(){ return cfg.panelUrl; }, function(){ return cfg.panelCadaMs; },
  function(leads){ fichas = leads.map(limpiarFicha).filter(Boolean).slice(0, MAX_LEADS); });

/* ---- configuración ----
   Sin feedUrl/panelUrl explícitos se leen de config.js (window.IJV_DEMO), que el build escribe. */
function configurar(o){
  o = o || {};
  var dir = esObj(g.IJV_DEMO) ? g.IJV_DEMO : {};
  cfg.slug = o.slug || dir.slug || cfg.slug;
  cfg.storageKey = o.storageKey || (cfg.slug + ':leads:v1');
  cfg.feedUrl = o.feedUrl !== undefined ? (o.feedUrl || '') : (dir.feed || '');
  cfg.panelUrl = o.panelUrl !== undefined ? (o.panelUrl || '') : (dir.panel || '');
  cfg.cadaMs = Math.max(1000, Number(o.cadaMs) || 4000);
  cfg.panelCadaMs = Math.max(1000, Number(o.panelCadaMs) || 8000);
  remotos = []; fichas = [];
  sondeoFeed.reiniciar(); sondeoPanel.reiniciar();
  if(canal){ try{ canal.close(); }catch(e){} canal = null; }
  if(typeof g.BroadcastChannel === 'function'){
    try{
      canal = new g.BroadcastChannel('demo-vivo:' + cfg.slug);
      canal.onmessage = function(){ avisar(false); };
    }catch(e){ canal = null; }
  }
  if(!configurado){
    configurado = true;
    if(g.addEventListener) g.addEventListener('storage', function(ev){
      if(!ev || ev.key === null || ev.key === cfg.storageKey) avisar(false);   // respaldo de BroadcastChannel
    });
    if(g.document && g.document.addEventListener) g.document.addEventListener('visibilitychange', function(){
      if(g.document.hidden) return;
      if(cfg.feedUrl){ sondeoFeed.fallos = 0; sondeoFeed.siguiente(0); }
      if(cfg.panelUrl){ sondeoPanel.fallos = 0; sondeoPanel.siguiente(0); }
    });
  }
  // línea base: lo que ya estaba no cuenta como «nuevo»
  firmas = {}; leer().forEach(function(l){ firmas[String(l.id)] = firma(l); });
  sondeoFeed.siguiente(0);
  sondeoPanel.siguiente(0);
  return api;
}

var api = { configurar:configurar, publicar:publicar, contactoEnVivo:contactoEnVivo, ficha:ficha,
  suscribir:suscribir, leer:leer, limpiar:limpiar };
g.DemoVivo = api;
})(typeof window !== 'undefined' ? window : this);
