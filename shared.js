/* Tripy · lo que comparten el simulador de Instagram, el panel y la vista previa (demo IJV).
   Expone window.TRIPY. Vanilla, sin dependencias. Los textos en español son para el equipo (tuteo);
   los mensajes a los choferes van en inglés y no viven aquí.

   API
     TRIPY.etiquetas.perfil|permiso|etapa|prioridad   { valor: 'Etiqueta' }
     TRIPY.colores.perfil|permiso|etapa|prioridad     { valor: '#hex' }
     TRIPY.etiqueta(tipo, valor)                      texto en español ('' si no hay valor)
     TRIPY.color(tipo, valor)                         color hex
     TRIPY.prioridad(ficha)                           'Alta' | 'Media' | 'Baja' | 'No aplica' | 'Por definir'
     TRIPY.normalizarFicha(x)                         {perfil,permiso,pais,ciudad,auto,viajes,etapa,nombre,nota}
     TRIPY.fusionarFicha(previa, nueva)               lo nuevo pisa, los vacíos no borran
     TRIPY.parsearVistaPrevia(hash)                   '#n=Marcus&city=Miami&car=Toyota-Camry' -> {n,city,car}
     TRIPY.urlVistaPrevia({n,city,car}, base?)        arma el enlace con guiones
     TRIPY.urlLocal(url)                              enlaces de tripy-demo.vercel.app -> mismo origen
     TRIPY.esc(texto)                                 escapa HTML
*/
(function (g) {
  'use strict';

  var HOST_DEMO = 'tripy-demo.vercel.app';
  var CAMPOS = ['perfil', 'permiso', 'pais', 'ciudad', 'auto', 'viajes', 'etapa', 'nombre', 'nota'];

  var etiquetas = {
    perfil: {
      apps: 'Solo Uber/Lyft', hybrid: 'Apps y privados', private: 'Viajes privados',
      company: 'Trabaja para empresa', fleet: 'Flota', passenger: 'Pasajero', unknown: 'Por saber'
    },
    permiso: { yes: 'Con permiso', no: 'Sin permiso', unsure: 'No está seguro', unknown: 'Por saber' },
    etapa: {
      talking: 'Conversando', preview_sent: 'Vista previa enviada', trial_link: 'Enlace de prueba',
      call_link: 'Enlace para llamada', nurture: 'Seguir más adelante', not_fit: 'No califica'
    },
    prioridad: { Alta: 'Alta', Media: 'Media', Baja: 'Baja', 'No aplica': 'No aplica', 'Por definir': 'Por definir' }
  };

  var colores = {
    perfil: {
      apps: '#7b8794', hybrid: '#0c44fd', private: '#0a8f5b', company: '#7a4fd6',
      fleet: '#c2410c', passenger: '#64748b', unknown: '#94a3b8'
    },
    permiso: { yes: '#0a8f5b', no: '#c2410c', unsure: '#b7791f', unknown: '#94a3b8' },
    etapa: {
      talking: '#0c44fd', preview_sent: '#4f6bed', trial_link: '#0a8f5b',
      call_link: '#c2410c', nurture: '#b7791f', not_fit: '#64748b'
    },
    prioridad: { Alta: '#0a8f5b', Media: '#0c44fd', Baja: '#b7791f', 'No aplica': '#64748b', 'Por definir': '#94a3b8' }
  };

  function etiqueta(tipo, valor) {
    var t = etiquetas[tipo] || {};
    return valor ? (Object.prototype.hasOwnProperty.call(t, valor) ? t[valor] : String(valor)) : '';
  }
  function color(tipo, valor) {
    var t = colores[tipo] || {};
    return Object.prototype.hasOwnProperty.call(t, valor) ? t[valor] : '#94a3b8';
  }

  /* Prioridad según el perfil (brief, estimación de Santiago). Sin permiso, baja a Baja. */
  function prioridad(f) {
    f = f || {};
    var p = f.perfil || '';
    if (p === 'passenger') return 'No aplica';
    if (f.permiso === 'no') return 'Baja';
    if (p === 'private' || p === 'fleet') return 'Alta';
    if (p === 'hybrid' || p === 'company') return 'Media';
    if (p === 'apps') return 'Baja';
    return 'Por definir';
  }

  function texto(v, n) {
    if (v === undefined || v === null || typeof v === 'object') return '';
    return String(v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n || 80);
  }
  function normalizarFicha(x) {
    var o = {};
    x = (x && typeof x === 'object') ? x : {};
    CAMPOS.forEach(function (k) { o[k] = texto(x[k], k === 'nota' ? 160 : 60); });
    return o;
  }
  function fusionarFicha(previa, nueva) {
    var a = normalizarFicha(previa), b = normalizarFicha(nueva);
    CAMPOS.forEach(function (k) {
      if (!b[k]) return;
      if ((k === 'perfil' || k === 'permiso') && b[k] === 'unknown' && a[k]) return;
      a[k] = b[k];
    });
    return a;
  }

  /* Los datos viajan en el fragmento (#), así que no llegan a ningún servidor. */
  function decodificar(v) {
    try { return decodeURIComponent(v.replace(/\+/g, ' ')); } catch (e) { return v; }
  }
  function parsearVistaPrevia(hash) {
    var o = { n: '', city: '', car: '' };
    String(hash || '').replace(/^[^#]*#/, '').split('&').forEach(function (par) {
      var i = par.indexOf('=');
      if (i < 1) return;
      var k = par.slice(0, i);
      if (k !== 'n' && k !== 'city' && k !== 'car') return;
      o[k] = texto(decodificar(par.slice(i + 1)).replace(/-/g, ' '), 40);
    });
    return o;
  }
  function urlVistaPrevia(d, base) {
    d = d || {};
    var partes = [];
    ['n', 'city', 'car'].forEach(function (k) {
      var v = texto(d[k], 40);
      if (v) partes.push(k + '=' + encodeURIComponent(v.replace(/\s+/g, '-')));
    });
    return (base || ('https://' + HOST_DEMO)) + '/preview' + (partes.length ? '#' + partes.join('&') : '');
  }

  /* Un enlace a la demo publicada, abierto desde otro host (local o vista previa de Vercel), se queda
     en el mismo origen. Desde archivo local se usa la ruta relativa al HTML. */
  function urlLocal(url) {
    var u;
    try { u = new URL(url); } catch (e) { return url; }
    var aqui = g.location;
    if (!aqui || u.hostname !== HOST_DEMO || aqui.hostname === HOST_DEMO) return u.href;
    if (aqui.protocol === 'file:') {
      var ruta = u.pathname === '/' ? 'index' : u.pathname.replace(/^\//, '').replace(/\.html$/, '');
      return new URL(ruta + '.html' + u.search + u.hash, aqui.href).href;
    }
    return aqui.origin + u.pathname + u.search + u.hash;
  }

  function esc(s) {
    return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  g.TRIPY = {
    HOST_DEMO: HOST_DEMO, CAMPOS: CAMPOS, etiquetas: etiquetas, colores: colores,
    etiqueta: etiqueta, color: color, prioridad: prioridad,
    normalizarFicha: normalizarFicha, fusionarFicha: fusionarFicha,
    parsearVistaPrevia: parsearVistaPrevia, urlVistaPrevia: urlVistaPrevia, urlLocal: urlLocal, esc: esc
  };
})(typeof window !== 'undefined' ? window : this);
