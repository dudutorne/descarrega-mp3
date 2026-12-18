// ==UserScript==
// @name         Descarrega MP3 (YouTube)
// @namespace    https://github.com/dudutorne/descarrega-mp3
// @version      1.8.1
// @description  Escolta i descarrega l'àudio d'un fragment de YouTube amb velocitat, tonalitat, afinació i fades, tot en temps real.
// @match        *://www.youtube.com/*
// @run-at       document-idle
// @noframes
// @grant        GM_addStyle
// @require      https://raw.githubusercontent.com/dudutorne/descarrega-mp3/main/soundtouch-lib.js
// @require      https://cdn.jsdelivr.net/npm/lamejs@1.2.1/lame.min.js
// @updateURL    https://raw.githubusercontent.com/dudutorne/descarrega-mp3/main/descarrega-mp3.user.js
// @downloadURL  https://raw.githubusercontent.com/dudutorne/descarrega-mp3/main/descarrega-mp3.user.js
// ==/UserScript==

// Per publicar canvis: edita aquest fitxer a GitHub i PUJA el número de @version.

(function () {
'use strict';

// ===================== estat =====================
const DEFECTE = { inici: 0, final: null, velocitat: 100, semitons: 0, cents: 0, fadeIn: 0, fadeOut: 0, bucle: false };
const S = { ...DEFECTE, format: 'mp3', silenciaGravant: false, gravant: false, cancel: false };

let video = null, ctx = null, font = null, proc = null, monitor = null, st = null;
const BLOC = 4096;
let gravacio = null;

const $ = (sel, arrel = document) => arrel.querySelector(sel);
const player = () => $('#movie_player');
const hiHaAnunci = () => { const p = player(); return !!p && (p.classList.contains('ad-showing') || p.classList.contains('ad-interrupting')); };
const videoActual = () => video || $('#movie_player video');

// ===================== temps =====================
function aText(s) {
  if (s == null || !isFinite(s)) return '';
  s = Math.max(0, Math.round(s * 10) / 10);
  const m = Math.floor(s / 60), r = Math.round((s - m * 60) * 10) / 10;
  return m + ':' + (r < 10 ? '0' : '') + r.toFixed(1);
}
function deText(t) {
  t = (t || '').trim().replace(',', '.');
  if (!t) return null;
  const p = t.split(':').map(Number);
  if (p.some(isNaN)) return null;
  return p.reduce((a, n) => a * 60 + n, 0);
}
const finalReal = () => {
  if (S.final != null) return S.final;
  const v = videoActual();
  return v && isFinite(v.duration) ? v.duration : 0;
};

// ===================== fades =====================
const corba = x => Math.sin(Math.max(0, Math.min(1, x)) * Math.PI / 2);     // corba suau
// guany en un moment del vídeo (segons de vídeo); els segons de fade són segons d'àudio resultant
function guanyFade(t) {
  const ini = S.inici || 0, fi = finalReal(), r = S.velocitat / 100;
  if (!(fi > ini) || t < ini || t > fi) return 1;
  let g = 1;
  if (S.fadeIn > 0) g = Math.min(g, corba((t - ini) / (S.fadeIn * r)));
  if (S.fadeOut > 0) g = Math.min(g, corba((fi - t) / (S.fadeOut * r)));
  return g;
}

// ===================== àudio =====================
const semitonsTotals = () => S.semitons + S.cents / 100;
const efectesActius = () => S.velocitat !== 100 || S.semitons !== 0 || S.cents !== 0 || S.fadeIn > 0 || S.fadeOut > 0;

function iniciaAudio() {
  const v = $('#movie_player video') || $('video');
  if (!v) return false;
  if (ctx && video === v) { if (ctx.state !== 'running') ctx.resume(); return true; }
  if (v._descarregaMp3) { video = v; ({ ctx, font, proc, monitor, st } = v._descarregaMp3); return true; }
  try {
    ctx = ctx || new AudioContext({ latencyHint: 'playback' });
    font = ctx.createMediaElementSource(v);
  } catch (e) {
    avis('No em puc connectar a l\'àudio d\'aquest vídeo. Si tens Transpose actiu en aquesta pestanya, desactiva\'l i recarrega la pàgina.', true);
    return false;
  }
  video = v;
  st = new SoundTouchLib.SoundTouch();
  st.stretch.setParameters(ctx.sampleRate, 0, 0, 8);
  st.pitchSemitones = semitonsTotals(); st._ultim = semitonsTotals();
  proc = ctx.createScriptProcessor(BLOC, 2, 2);
  monitor = ctx.createGain();
  const entrada = new Float32Array(BLOC * 2), sortida = new Float32Array(BLOC * 2);

  proc.onaudioprocess = ev => {
    const inL = ev.inputBuffer.getChannelData(0);
    const inR = ev.inputBuffer.numberOfChannels > 1 ? ev.inputBuffer.getChannelData(1) : inL;
    const outL = ev.outputBuffer.getChannelData(0), outR = ev.outputBuffer.getChannelData(1);
    const n = inL.length;
    let real = true;
    if (semitonsTotals() === 0) {
      outL.set(inL); outR.set(inR);
    } else {
      for (let i = 0; i < n; i++) { entrada[2 * i] = inL[i]; entrada[2 * i + 1] = inR[i]; }
      st.inputBuffer.putSamples(entrada, 0, n);
      st.process();
      if (st.outputBuffer.frameCount > 4 * n) st.outputBuffer.receive(st.outputBuffer.frameCount - 2 * n);
      if (st.outputBuffer.frameCount >= n) {
        st.outputBuffer.receiveSamples(sortida, n);
        for (let i = 0; i < n; i++) { outL[i] = sortida[2 * i]; outR[i] = sortida[2 * i + 1]; }
      } else { outL.fill(0); outR.fill(0); real = false; }
    }
    // la gravació es desa sense fades: s'hi apliquen exactes en acabar
    if (gravacio && real && !hiHaAnunci() && !video.paused) {
      gravacio.L.push(Float32Array.from(outL));
      gravacio.R.push(Float32Array.from(outR));
    }
    // fades per escoltar-los en directe
    if ((S.fadeIn > 0 || S.fadeOut > 0) && !hiHaAnunci()) {
      const t0 = video.currentTime, dt = (n / ctx.sampleRate) * video.playbackRate;
      const g0 = guanyFade(t0), g1 = guanyFade(t0 + dt);
      if (g0 !== 1 || g1 !== 1) {
        for (let i = 0; i < n; i++) { const g = g0 + (g1 - g0) * (i / n); outL[i] *= g; outR[i] *= g; }
      }
    }
  };
  font.connect(proc); proc.connect(monitor); monitor.connect(ctx.destination);
  v._descarregaMp3 = { ctx, font, proc, monitor, st };
  return true;
}

function aplicaEfectes() {
  if (!video && !efectesActius()) { pinta(); return; }
  if (!iniciaAudio()) return;
  const nou = semitonsTotals(), abans = st._ultim ?? 0;
  if (Math.abs(abans - nou) > 1e-9) {
    if (abans === 0) st.clear();
    st.pitchSemitones = nou; st._ultim = nou;
  }
  actualitzaVelocitat();
  pinta();
}

function actualitzaVelocitat() {
  if (!video || hiHaAnunci()) return;           // durant l'anunci mana el Salta anuncis
  const r = S.velocitat / 100;
  video.preservesPitch = true;
  if (Math.abs(video.playbackRate - r) > 1e-3 && (S.velocitat !== 100 || video._dmp3Forcat)) video.playbackRate = r;
  video._dmp3Forcat = S.velocitat !== 100;
}

// ===================== gravació =====================
// el botó Descarrega sempre fa servir l'app del Mac (no cal reproduir res)
function grava() { descarregaAmbApp(); }

function aturaGravacio(cancel) {
  const g = gravacio;
  gravacio = null;
  S.gravant = false;
  if (video) {
    video.pause();
    if (g) { video.volume = g.volum.volume; video.muted = g.volum.muted; }
  }
  if (monitor) monitor.gain.value = 1;
  pinta();
  if (!g || cancel) { if (cancel && g) avis('Gravació aturada.'); return; }
  desa(g);
}

async function desa(g) {
  const sr = ctx.sampleRate;
  let frames = g.L.reduce((a, b) => a + b.length, 0);
  if (!frames) { avis('No s\'ha gravat res. Torna-ho a provar amb el vídeo sonant.', true); return; }
  const esperat = Math.round((g.fi - g.ini) / (g.velocitat / 100) * sr);
  frames = Math.min(frames, esperat);                       // tallem exactament al final
  const L = new Float32Array(frames), R = new Float32Array(frames);
  let o = 0;
  for (let i = 0; i < g.L.length && o < frames; i++) {
    const m = Math.min(g.L[i].length, frames - o);
    L.set(g.L[i].subarray(0, m), o); R.set(g.R[i].subarray(0, m), o); o += m;
  }
  const nIn = Math.min(frames, Math.round(g.fadeIn * sr)), nOut = Math.min(frames, Math.round(g.fadeOut * sr));
  for (let i = 0; i < nIn; i++) { const k = corba(i / nIn); L[i] *= k; R[i] *= k; }
  for (let i = 0; i < nOut; i++) { const k = corba(i / nOut); L[frames - 1 - i] *= k; R[frames - 1 - i] *= k; }

  const blob = S.format === 'wav' ? wav(L, R, sr) : await mp3(L, R, sr);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = nomFitxer(g) + '.' + S.format;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  progres(0);
  avis('Desat a Baixades: ' + a.download);
}

const aInt16 = x => { const y = new Int16Array(x.length); for (let i = 0; i < x.length; i++) { const v = Math.max(-1, Math.min(1, x[i])); y[i] = v < 0 ? v * 0x8000 : v * 0x7fff; } return y; };

async function mp3(L, R, sr) {
  if (typeof lamejs === 'undefined') { avis('No s\'ha pogut carregar el codificador MP3: es desa en WAV.', true); S.format = 'wav'; return wav(L, R, sr); }
  const enc = new lamejs.Mp3Encoder(2, sr, 192);
  const l = aInt16(L), r = aInt16(R), parts = [];
  const pas = 1152 * 40;
  for (let i = 0; i < l.length; i += pas) {
    for (let j = i; j < Math.min(i + pas, l.length); j += 1152) {
      const b = enc.encodeBuffer(l.subarray(j, j + 1152), r.subarray(j, j + 1152));
      if (b.length) parts.push(new Uint8Array(b));
    }
    progres(i / l.length, 'Creant l\'MP3…');
    await new Promise(ok => setTimeout(ok, 0));
  }
  const f = enc.flush(); if (f.length) parts.push(new Uint8Array(f));
  return new Blob(parts, { type: 'audio/mpeg' });
}

function wav(L, R, sr) {
  const n = L.length, buf = new ArrayBuffer(44 + n * 4), d = new DataView(buf);
  const txt = (o, s) => { for (let i = 0; i < s.length; i++) d.setUint8(o + i, s.charCodeAt(i)); };
  txt(0, 'RIFF'); d.setUint32(4, 36 + n * 4, true); txt(8, 'WAVE'); txt(12, 'fmt ');
  d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 2, true);
  d.setUint32(24, sr, true); d.setUint32(28, sr * 4, true); d.setUint16(32, 4, true); d.setUint16(34, 16, true);
  txt(36, 'data'); d.setUint32(40, n * 4, true);
  const l = aInt16(L), r = aInt16(R);
  for (let i = 0, o = 44; i < n; i++, o += 4) { d.setInt16(o, l[i], true); d.setInt16(o + 2, r[i], true); }
  return new Blob([buf], { type: 'audio/wav' });
}

// ===================== descàrrega amb l'app del Mac =====================
// L'app «Descarrega MP3» (yt-dlp + ffmpeg + Rubber Band) es baixa l'àudio directament de YouTube,
// sense reproduir res. Li passem l'enllaç i els ajustos amb un enllaç descarregamp3://
function descarregaAmbApp() {
  const id = idDelVideo();
  if (!id) { avis('No trobo el vídeo.', true); return; }
  const ini = S.inici || 0, fi = S.final;
  const v = videoActual();
  if (fi != null && !(fi > ini)) { avis('El final ha de ser després de l\'inici.', true); return; }
  const fiNom = fi != null ? fi : (v && isFinite(v.duration) ? v.duration : ini);
  const p = new URLSearchParams({
    u: 'https://www.youtube.com/watch?v=' + id, ini: String(ini), fi: fi != null ? String(fi) : '',
    st: String(S.semitons), c: String(S.cents), vel: String(S.velocitat),
    fin: String(S.fadeIn), fout: String(S.fadeOut), fmt: S.format,
    // durant un anunci no sabem la durada del vídeo: sense final, el nom el posa l'app amb el títol
    nom: fi == null && hiHaAnunci() ? '' : nomFitxer({ ini, fi: fiNom, velocitat: S.velocitat, semitons: S.semitons, cents: S.cents }),
  });
  const a = document.createElement('a');
  a.href = 'descarregamp3://baixa?' + p.toString();
  a.style.display = 'none';
  // si l'app hi és, el navegador o l'app agafen el focus; si al cap d'uns segons no ha passat res, ajudem a instal·lar-la
  let resposta = false;
  const marca = () => { resposta = true; };
  window.addEventListener('blur', marca, { once: true });
  document.addEventListener('visibilitychange', marca, { once: true });
  document.body.appendChild(a); a.click(); a.remove();
  mostraAjuda(false);
  avis('Enviat a l\'app Descarrega MP3: quan acabi sortirà a Baixades.');
  setTimeout(() => {
    window.removeEventListener('blur', marca); document.removeEventListener('visibilitychange', marca);
    if (!resposta && document.hasFocus()) mostraAjuda(true);
  }, 4000);
}
const ORDRE_INSTAL = 'bash -c "$(curl -fsSL https://raw.githubusercontent.com/dudutorne/descarrega-mp3/main/Instal_la_Descarrega_MP3.command)"';
function mostraAjuda(si) {
  if (!ui.ajuda) return;
  ui.ajuda.style.display = si ? '' : 'none';
  if (si) { if (!obert) obre(true); ui.avisActiu = false; pinta(); situa(); }
}

function nomFitxer(g) {
  const titol = (document.title || 'youtube').replace(/^\(\d+\)\s*/, '').replace(/ - YouTube$/, '');
  const net = s => s.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 90);
  const t = s => aText(s).replace(':', 'm').replace('.', 's').replace(/s\d$/, 's');
  const extres = [t(g.ini) + '-' + t(g.fi)];
  if (g.semitons) extres.push(g.semitons + 'st');
  if (g.cents) extres.push(g.cents + 'c');
  if (g.velocitat !== 100) extres.push('vel' + g.velocitat);
  return net(titol + ' ' + extres.join(' '));
}

// ===================== canvi de vídeo: tot torna a l'inici =====================
function idDelVideo() { try { return new URL(location.href).searchParams.get('v'); } catch (_) { return null; } }
let idAnterior = idDelVideo();
function reiniciaTot() {
  if (gravacio) aturaGravacio(true);
  const teniaVelocitat = S.velocitat !== 100;
  Object.assign(S, DEFECTE);
  if (st) { st.clear(); st.pitchSemitones = 0; st._ultim = 0; }
  if (video && teniaVelocitat && !hiHaAnunci()) { video.playbackRate = 1; video._dmp3Forcat = false; }
  pinta();
}
setInterval(() => {
  const id = idDelVideo();
  if (id === idAnterior) return;
  idAnterior = id;
  reiniciaTot();
}, 300);

// ===================== bucle de control =====================
setInterval(() => {
  const v = $('#movie_player video');
  if (v && video && v !== video && !v._descarregaMp3) video = null;
  // bucle A–B: funciona encara que no hagis tocat cap altre control
  if (S.bucle && !gravacio && !hiHaAnunci()) {
    const vv = videoActual(), ini = S.inici || 0, fi = finalReal();
    // sense final marcat, tornem just abans d'acabar perquè YouTube no salti al vídeo següent
    const limit = S.final == null ? fi - 0.3 : fi;
    if (vv && fi > ini && (vv.currentTime >= limit || vv.ended)) { vv.currentTime = ini; if (vv.paused) vv.play().catch(() => {}); }
  }
  if (!video) return;
  actualitzaVelocitat();
  if (hiHaAnunci()) return;
  if (gravacio) {
    const marge = (2 * BLOC) / ctx.sampleRate + 0.2;
    progres((video.currentTime - gravacio.ini) / (gravacio.fi - gravacio.ini),
      'Gravant… ' + aText(video.currentTime) + ' de ' + aText(gravacio.fi));
    if (video.currentTime >= gravacio.fi + marge * (gravacio.velocitat / 100) || video.ended) aturaGravacio(false);
    return;
  }
}, 50);

// ===================== interfície: botó a la capçalera + panell desplegable (estil Jazz Dojo clar) =====================
GM_addStyle(`
@import url('https://fonts.googleapis.com/css2?family=Saira+Semi+Condensed:wght@400;600;700&display=swap');
#dmp3-panell {
  --bg:#EFEAE0; --surface:#FAF7F1; --surface-2:#E4DED2; --line:#D3CBBC; --ink:#17140F; --muted:#665E50;
  --accent:#C23F2B; --accent-ink:#FFFFFF; --accent-soft:#F4DCD3; --ok:#2E7D4F; --warn:#9A6100;
  font-family:"Saira Semi Condensed", system-ui, -apple-system, "Segoe UI", sans-serif; color:var(--ink); line-height:1.15; box-sizing:border-box;
}
#dmp3-panell *, #dmp3-panell *::before, #dmp3-panell *::after { box-sizing:border-box; font-family:inherit; }
/* botó de la capçalera: mateix estil que «Crea» de YouTube. El tema (clar/fosc) es copia del mateix botó «Crea» */
#dmp3-boto { all:unset; box-sizing:border-box; height:40px; padding:0 16px; margin:0 8px; display:inline-flex; align-items:center; gap:6px; flex:none;
  border-radius:20px; background:rgba(0,0,0,.05); color:#0f0f0f;
  font-family:"Roboto","Arial",sans-serif; font-size:14px; font-weight:500; line-height:40px; cursor:pointer; white-space:nowrap; user-select:none; }
#dmp3-boto:hover, #dmp3-boto.obert { background:rgba(0,0,0,.1); }
#dmp3-boto:active { background:rgba(0,0,0,.2); }
#dmp3-boto:focus-visible { outline:2px solid currentColor; outline-offset:2px; }
#dmp3-boto.fosc { background:rgba(255,255,255,.1); color:#f1f1f1; }
#dmp3-boto.fosc:hover, #dmp3-boto.fosc.obert { background:rgba(255,255,255,.2); }
#dmp3-boto.fosc:active { background:rgba(255,255,255,.3); }
#dmp3-boto.actiu { box-shadow:inset 0 0 0 1.5px #C23F2B; }
#dmp3-boto.flota { position:fixed; top:10px; right:260px; z-index:2147483000; }
#dmp3-boto .nota { width:24px; height:24px; display:grid; place-items:center; font-size:22px; line-height:1; color:#C23F2B; }
#dmp3-panell { position:fixed; z-index:2147483001; width:320px; max-height:calc(100vh - 80px); display:none; flex-direction:column;
  background:var(--bg); border:1px solid var(--line); border-radius:18px; box-shadow:0 18px 50px rgba(0,0,0,.35); overflow:hidden; font-size:14px; }
#dmp3-panell.obert { display:flex; }
#dmp3-panell .cos { overflow:auto; padding:0 8px 6px; display:flex; flex-direction:column; gap:6px; }
#dmp3-panell .cap { display:flex; align-items:center; gap:8px; padding:9px 10px 7px 12px; }
#dmp3-panell .cap .nota { width:26px; height:26px; border-radius:50%; background:var(--accent); color:var(--accent-ink); display:grid; place-items:center; font-size:14px; flex:none; }
#dmp3-panell .cap b { font-size:17px; font-weight:700; flex:1; }
#dmp3-panell .targeta { background:var(--surface); border-radius:12px; padding:7px 10px; }
#dmp3-panell .capt { display:flex; align-items:center; gap:8px; min-height:26px; }
#dmp3-panell .capt .nom { font-weight:700; font-size:15px; }
#dmp3-panell .capt .gran { flex:1; text-align:center; font-weight:700; font-size:17px; font-variant-numeric:tabular-nums; cursor:ns-resize; user-select:none; }
#dmp3-panell .capt .gran.canviat { color:var(--accent); }
#dmp3-panell .capt .gran small { font-size:12px; color:var(--muted); font-weight:600; margin-left:4px; }
#dmp3-panell .lliscador { display:flex; align-items:center; gap:6px; margin-top:2px; }
#dmp3-panell .fila { display:flex; align-items:center; gap:6px; min-height:28px; }
#dmp3-panell .fila + .fila { margin-top:4px; }
#dmp3-panell .et { color:var(--muted); font-weight:600; width:62px; flex:none; white-space:nowrap; }
#dmp3-panell .espai { flex:1; }
#dmp3-panell button { font:inherit; font-weight:600; color:var(--ink); background:var(--surface); border:1px solid var(--line); border-radius:999px;
  height:28px; min-width:28px; padding:0 10px; cursor:pointer; display:inline-grid; place-items:center; white-space:nowrap; }
#dmp3-panell button:hover { border-color:var(--muted); }
#dmp3-panell button.ic { padding:0; width:28px; border-color:transparent; background:transparent; color:var(--muted); }
#dmp3-panell button.ic:hover { color:var(--ink); background:var(--surface-2); }
#dmp3-panell button.ic.canviat { color:var(--accent); }
#dmp3-panell button.ic.on { color:var(--accent-ink); background:var(--accent); }
#dmp3-panell button.ic.mes { font-size:20px; font-weight:400; }
#dmp3-panell button.ic.llamp { font-size:15px; }
#dmp3-panell button.ic.ajudab { font-size:15px; font-weight:700; border-color:var(--line); }
#dmp3-panell .ajuda { margin-top:8px; padding:8px 10px; border-radius:10px; background:var(--accent-soft); font-size:12.5px; font-weight:600; line-height:1.3; display:flex; flex-direction:column; gap:5px; }
#dmp3-panell .ajuda-cap { display:flex; align-items:center; justify-content:space-between; font-size:14px; }
#dmp3-panell .ajuda ol { margin:0; padding-left:18px; }
#dmp3-panell .ajuda input.codi { flex:1; width:auto; min-width:0; font-family:ui-monospace, Menlo, monospace; font-size:11px; font-weight:500; cursor:text; }
#dmp3-panell .ajuda button.copia { background:var(--accent); color:var(--accent-ink); border-color:var(--accent); }
#dmp3-panell button svg { width:16px; height:16px; }
#dmp3-panell input[type=range] { -webkit-appearance:none; appearance:none; flex:1; height:4px; border-radius:2px; background:var(--line); outline:none; margin:0; }
#dmp3-panell input[type=range]::-webkit-slider-thumb { -webkit-appearance:none; width:18px; height:18px; border-radius:50%; background:var(--accent); border:3px solid var(--surface); box-shadow:0 0 0 1px var(--line); cursor:pointer; }
#dmp3-panell input[type=text] { font:inherit; font-weight:700; width:84px; height:28px; padding:0 10px; color:var(--ink); background:var(--bg);
  border:1px solid var(--line); border-radius:999px; outline:none; font-variant-numeric:tabular-nums; }
#dmp3-panell input[type=text]:focus { border-color:var(--accent); }
#dmp3-panell input[type=text]:not(:focus) { cursor:ns-resize; touch-action:none; }
#dmp3-panell input[type=text].arrossegant { border-color:var(--accent); color:var(--accent); user-select:none; }
#dmp3-panell input[type=text]::placeholder { color:var(--muted); font-weight:600; }
#dmp3-panell .pas { display:flex; align-items:center; height:28px; border:1px solid var(--line); border-radius:999px; background:var(--bg); }
#dmp3-panell .pas button { border:0; background:transparent; height:26px; min-width:26px; padding:0; color:var(--muted); font-size:16px; }
#dmp3-panell .pas button:hover { color:var(--ink); }
#dmp3-panell .pas .valor { min-width:52px; text-align:center; font-weight:700; font-variant-numeric:tabular-nums; cursor:ns-resize; user-select:none; }
#dmp3-panell .pas.canviat { border-color:var(--accent); } #dmp3-panell .pas.canviat .valor { color:var(--accent); }
#dmp3-panell .peu { background:var(--surface); border-top:1px solid var(--line); padding:8px 10px; }
#dmp3-panell .ab { font-weight:700; padding:0 10px; height:24px; font-size:12px; }
#dmp3-panell .ab.on { background:var(--accent); color:var(--accent-ink); border-color:var(--accent); }
#dmp3-panell .grava { position:relative; overflow:hidden; flex:1; height:34px; border:0; background:var(--ink); color:var(--surface); font-weight:700; font-size:15px; }
#dmp3-panell .grava.gravant { background:var(--accent); color:var(--accent-ink); }
#dmp3-panell .grava .omple { position:absolute; left:0; top:0; bottom:0; width:0; background:rgba(255,255,255,.25); }
#dmp3-panell .grava span { position:relative; }
#dmp3-panell .segment { display:flex; border:1px solid var(--line); border-radius:999px; padding:1px; background:var(--bg); }
#dmp3-panell .segment button { border:0; height:24px; padding:0 8px; background:transparent; color:var(--muted); }
#dmp3-panell .segment button.on { background:var(--ink); color:var(--surface); }
#dmp3-panell .missatge { font-size:12px; font-weight:600; color:var(--muted); text-align:center; margin-top:5px; min-height:14px; }
#dmp3-panell .missatge.ok { color:var(--ok); } #dmp3-panell .missatge.error { color:var(--warn); }
`);

function h(tag, props = {}, ...fills) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v);
  }
  for (const f of fills) if (f != null) el.append(f);
  return el;
}
function svg(paths, ple = false) {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  const at = { viewBox: '0 0 24 24', fill: ple ? 'currentColor' : 'none', stroke: ple ? 'none' : 'currentColor', 'stroke-width': '2.2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
  for (const [k, v] of Object.entries(at)) s.setAttribute(k, v);
  for (const d of paths) { const p = document.createElementNS(ns, 'path'); p.setAttribute('d', d); s.append(p); }
  return s;
}
const ICONA = {
  torna: () => svg(['M3 12a9 9 0 1 0 3-6.7', 'M3 4v5h5']),
  so: () => svg(['M11 5 6 9H2v6h4l5 4V5z', 'M15.5 8.5a5 5 0 0 1 0 7', 'M19 5a10 10 0 0 1 0 14']),
  sense: () => svg(['M11 5 6 9H2v6h4l5 4V5z', 'M22 9l-6 6', 'M16 9l6 6']),
  tanca: () => svg(['M18 6 6 18', 'M6 6l12 12']),
  inici: () => svg(['M5 5h2.6v14H5z', 'M19 5 9 12l10 7z'], true),
  enrere: () => svg(['M11 6 3 12l8 6z', 'M21 6l-8 6 8 6z'], true),
  endavant: () => svg(['M13 6l8 6-8 6z', 'M3 6l8 6-8 6z'], true),
  play: () => svg(['M7 4l13 8-13 8z'], true),
  pausa: () => svg(['M6 4h4v16H6z', 'M14 4h4v16h-4z'], true),
};

const ui = { pintors: [] };
function botoTorna(claus, titol = 'Torna com estava') {
  const b = h('button', { class: 'ic', title: titol, onclick: () => { for (const k of claus) S[k] = DEFECTE[k]; aplicaEfectes(); } }, ICONA.torna());
  ui.pintors.push(() => b.classList.toggle('canviat', claus.some(k => S[k] !== DEFECTE[k])));
  return b;
}
function botoRepeteix(contingut, titol, accio, classe = '') {
  let t1, t2;
  const atura = () => { clearTimeout(t1); clearInterval(t2); };
  return h('button', { class: classe, title: titol,
    onpointerdown: e => { e.preventDefault(); accio(); t1 = setTimeout(() => { t2 = setInterval(accio, 70); }, 380); },
    onpointerup: atura, onpointerleave: atura, onpointercancel: atura }, contingut);
}
function arrossegable(el, clau, posa, pasV) {   // arrossega amunt/avall, rodeta, doble clic = per defecte
  el.title = 'Arrossega amunt o avall, o fes servir la rodeta';
  el.addEventListener('pointerdown', e => {
    e.preventDefault(); el.setPointerCapture(e.pointerId);
    const y0 = e.clientY, v0 = S[clau];
    const mou = ev => posa(v0 + Math.round((y0 - ev.clientY) / 6) * pasV);
    const deixa = () => { el.removeEventListener('pointermove', mou); el.removeEventListener('pointerup', deixa); };
    el.addEventListener('pointermove', mou); el.addEventListener('pointerup', deixa);
  });
  el.addEventListener('wheel', e => { e.preventDefault(); posa(S[clau] + (e.deltaY < 0 ? pasV : -pasV)); }, { passive: false });
  el.addEventListener('dblclick', () => posa(DEFECTE[clau]));
}
const posador = (clau, min, max, pasV) => v => {
  const n = +(Math.round(Math.max(min, Math.min(max, v)) / pasV) * pasV).toFixed(2);
  if (n !== S[clau]) { S[clau] = n; aplicaEfectes(); }
};
// targeta gran amb lliscador (com Transpose)
function targetaLliscador(nom, clau, min, max, pasV, format) {
  const posa = posador(clau, min, max, pasV);
  const gran = h('span', { class: 'gran' });
  arrossegable(gran, clau, posa, pasV);
  const r = h('input', { type: 'range', min, max, step: pasV });
  r.addEventListener('input', () => posa(Number(r.value)));
  ui.pintors.push(() => {
    if (document.activeElement !== r) r.value = S[clau];
    const [a, b] = format(S[clau]);
    gran.replaceChildren(a, b ? h('small', {}, b) : '');
    gran.classList.toggle('canviat', S[clau] !== DEFECTE[clau]);
  });
  return h('div', { class: 'targeta' },
    h('div', { class: 'capt' }, h('span', { class: 'nom' }, nom), gran, botoTorna([clau])),
    h('div', { class: 'lliscador' },
      botoRepeteix('−', 'Menys', () => posa(S[clau] - pasV), 'ic mes'), r, botoRepeteix('+', 'Més', () => posa(S[clau] + pasV), 'ic mes')));
}
// fila compacta amb − valor +
function filaPas(nom, clau, min, max, pasV, format) {
  const posa = posador(clau, min, max, pasV);
  const valor = h('span', { class: 'valor' });
  arrossegable(valor, clau, posa, pasV);
  const caixa = h('div', { class: 'pas' },
    botoRepeteix('−', 'Menys', () => posa(S[clau] - pasV)), valor, botoRepeteix('+', 'Més', () => posa(S[clau] + pasV)));
  ui.pintors.push(() => { valor.textContent = format(S[clau]); caixa.classList.toggle('canviat', S[clau] !== DEFECTE[clau]); });
  return h('div', { class: 'fila' }, h('span', { class: 'et' }, nom), caixa, h('span', { class: 'espai' }), botoTorna([clau]));
}
function filaTemps(nom, clau) {
  const inp = h('input', { type: 'text', placeholder: clau === 'final' ? 'final' : '0:00.0', title: 'Escriu el temps (p. ex. 1:23.5), o arrossega amunt/avall per moure\'l d\'1 en 1 segon' });
  inp.addEventListener('change', () => { S[clau] = deText(inp.value); if (clau === 'inici' && S.inici == null) S.inici = 0; pinta(); });
  inp.addEventListener('keydown', e => e.stopPropagation());
  // clica i arrossega amunt/avall: +1 / −1 segon (si només cliques, pots escriure)
  inp.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    const y0 = e.clientY, v = videoActual();
    const dur = v && isFinite(v.duration) ? v.duration : Infinity;
    const v0 = S[clau] != null ? S[clau] : (clau === 'final' ? (isFinite(dur) ? dur : 0) : 0);
    let arrossega = false;
    const mou = ev => {
      const dy = y0 - ev.clientY;
      if (!arrossega) {
        if (Math.abs(dy) < 4) return;
        arrossega = true; inp.blur(); inp.classList.add('arrossegant');
        try { inp.setPointerCapture(ev.pointerId); } catch (_) {}
      }
      ev.preventDefault();
      try { getSelection().removeAllRanges(); } catch (_) {}
      const n = Math.max(0, Math.min(dur, v0 + Math.round(dy / 8)));
      if (n !== S[clau]) { S[clau] = n; pinta(); }
    };
    const deixa = () => {
      inp.removeEventListener('pointermove', mou); inp.removeEventListener('pointerup', deixa); inp.removeEventListener('pointercancel', deixa);
      inp.classList.remove('arrossegant');
    };
    inp.addEventListener('pointermove', mou); inp.addEventListener('pointerup', deixa); inp.addEventListener('pointercancel', deixa);
  });
  inp.addEventListener('wheel', e => {
    if (document.activeElement === inp) return;
    e.preventDefault();
    const v = videoActual(), dur = v && isFinite(v.duration) ? v.duration : Infinity;
    const v0 = S[clau] != null ? S[clau] : (clau === 'final' ? (isFinite(dur) ? dur : 0) : 0);
    S[clau] = Math.max(0, Math.min(dur, v0 + (e.deltaY < 0 ? 1 : -1))); pinta();
  }, { passive: false });
  ui.pintors.push(() => { if (document.activeElement !== inp) inp.value = S[clau] == null ? '' : aText(S[clau]); });
  return h('div', { class: 'fila' }, h('span', { class: 'et' }, nom), inp,
    h('button', { title: 'Posa el moment actual del vídeo', onclick: () => { const v = videoActual(); if (v) { S[clau] = Math.round(v.currentTime * 10) / 10; pinta(); } } }, 'Ara'),
    h('span', { class: 'espai' }), botoTorna([clau]));
}

let obert = false;
function obre(si) { obert = si; situa(); pinta(); }
function situa() {
  if (!ui.panell || !obert) return;
  const r = ui.boto.getBoundingClientRect();
  const marge = 12, top = Math.max(marge, r.bottom + 8);
  ui.panell.style.left = 'auto';
  ui.panell.style.right = marge + 'px';                 // ben enganxat a la dreta, lluny de la barra del vídeo
  ui.panell.style.top = top + 'px';
  ui.panell.style.maxHeight = (window.innerHeight - top - marge) + 'px';
}
window.addEventListener('resize', situa);

// el botó va a la capçalera de YouTube, just abans de «Crea»; si no la troba, flota
function posaBoto() {
  if (!ui.boto) return;
  const fi = $('ytd-masthead #end') || $('#masthead #end');
  if (fi) {
    if (ui.boto.parentElement !== fi) { ui.boto.classList.remove('flota'); fi.prepend(ui.boto); }
  } else if (!ui.boto.isConnected) { ui.boto.classList.add('flota'); document.body.append(ui.boto); }
  ui.boto.classList.toggle('fosc', temaFosc());
}
// clar o fosc: mirem el color del text de «Crea» (o, si no hi és, el fons de la pàgina)
function temaFosc() {
  const lluminos = c => { const m = String(c).match(/\d+(\.\d+)?/g); return m ? (0.299 * m[0] + 0.587 * m[1] + 0.114 * m[2]) > 128 : null; };
  try {
    const crea = [...document.querySelectorAll('ytd-masthead #end button, #masthead #end button')].find(b => b !== ui.boto && /\S/.test(b.textContent));
    if (crea) { const r = lluminos(getComputedStyle(crea).color); if (r != null) return r; }
    const fons = getComputedStyle(document.querySelector('ytd-app') || document.body).backgroundColor;
    if (fons && !/rgba\(0, 0, 0, 0\)|transparent/.test(fons)) return !lluminos(fons);
  } catch (_) {}
  return document.documentElement.hasAttribute('dark');
}

function construeix() {
  if (ui.boto) return;
  const boto = h('button', { id: 'dmp3-boto', title: 'Descarrega MP3', onclick: e => { e.stopPropagation(); obre(!obert); } },
    h('span', { class: 'nota' }, '♪'), h('span', { class: 'text' }, 'MP3'));

  const segment = h('div', { class: 'segment', title: 'Format del fitxer' });
  for (const [v, t] of [['mp3', 'MP3'], ['wav', 'WAV']]) {
    const b = h('button', { onclick: () => { S.format = v; pinta(); } }, t);
    ui.pintors.push(() => b.classList.toggle('on', S.format === v));
    segment.append(b);
  }
  const ajudaB = h('button', { class: 'ic ajudab', title: 'No tens l\'app Descarrega MP3 al Mac? Mira com instal·lar-la', onclick: () => mostraAjuda(ui.ajuda.style.display === 'none') }, '?');
  const copia = h('button', { class: 'copia', onclick: () => {
    const fet = () => { copia.textContent = 'Copiada ✓'; setTimeout(() => { copia.textContent = 'Copia l\'ordre'; }, 2500); };
    try { navigator.clipboard.writeText(ORDRE_INSTAL).then(fet, () => { codi.focus(); codi.select(); }); } catch (_) { codi.focus(); codi.select(); }
  } }, 'Copia l\'ordre');
  const codi = h('input', { type: 'text', class: 'codi', readOnly: true, value: ORDRE_INSTAL, onfocus: e => e.target.select() });
  const ajuda = h('div', { class: 'ajuda', style: 'display:none' },
    h('div', { class: 'ajuda-cap' }, h('b', {}, 'Cal l\'app Descarrega MP3 al Mac'),
      h('button', { class: 'ic', title: 'Tanca', onclick: () => mostraAjuda(false) }, ICONA.tanca())),
    h('div', {}, 'Si no ha passat res, instal·la-la (només cal un cop):'),
    h('ol', {}, h('li', {}, 'Obre l\'app Terminal.'), h('li', {}, 'Enganxa aquesta ordre i prem Retorn:')),
    h('div', { class: 'fila' }, codi, copia),
    h('div', {}, 'Quan digui «Fet!», torna a clicar Descarrega. La primera vegada, Chrome et preguntarà si vols obrir l\'app: marca «Permet-ho sempre».'));

  const omple = h('div', { class: 'omple' });
  const textGrava = h('span', {}, '● Descarrega');
  const gravaB = h('button', { class: 'grava', title: 'Baixa el fragment amb els canvis (amb l\'app del Mac) i desa\'l a Baixades', onclick: grava }, omple, textGrava);

  const v = () => videoActual();
  const abB = h('button', { class: 'ab', title: 'Repeteix el fragment en bucle (A–B)', onclick: () => {
    S.bucle = !S.bucle;
    // en activar-lo, salta directament a l'inici del fragment i fa sonar
    const v = videoActual();
    if (S.bucle && v && !hiHaAnunci()) { v.currentTime = S.inici || 0; v.play().catch(() => {}); }
    pinta();
  } }, '↻ A–B');
  ui.pintors.push(() => abB.classList.toggle('on', S.bucle));
  const missatge = h('div', { class: 'missatge' });

  const panell = h('div', { id: 'dmp3-panell', onclick: e => e.stopPropagation() },
    h('div', { class: 'cap' }, h('span', { class: 'nota' }, '♪'), h('b', {}, 'Descarrega MP3'),
      botoTorna(Object.keys(DEFECTE), 'Torna-ho tot com estava'),
      h('button', { class: 'ic', title: 'Tanca', onclick: () => obre(false) }, ICONA.tanca())),
    h('div', { class: 'cos' },
      targetaLliscador('Tonalitat', 'semitons', -12, 12, 1, x => [(x > 0 ? '+' : '') + x, 'st']),
      targetaLliscador('Afinació', 'cents', -100, 100, 1, x => [(440 * Math.pow(2, x / 1200)).toFixed(1).replace('.', ',') + ' Hz', (x > 0 ? '+' : '') + x + ' c']),
      targetaLliscador('Velocitat', 'velocitat', 50, 150, 1, x => [x + '%', '']),
      h('div', { class: 'targeta' },
        h('div', { class: 'capt' }, h('span', { class: 'nom' }, 'Fragment'), h('span', { class: 'espai' }), abB),
        filaTemps('Inici', 'inici'), filaTemps('Final', 'final'),
        filaPas('Fade in', 'fadeIn', 0, 10, 0.5, x => x ? x.toFixed(1) + ' s' : 'no'),
        filaPas('Fade out', 'fadeOut', 0, 10, 0.5, x => x ? x.toFixed(1) + ' s' : 'no'))),
    h('div', { class: 'peu' },
      h('div', { class: 'fila' }, segment, ajudaB, gravaB),
      missatge, ajuda));

  Object.assign(ui, { boto, panell, omple, textGrava, gravaB, missatge, ajuda });
  document.body.append(panell);
  posaBoto();
  // clicar fora no el tanca (com Transpose); Esc sí
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && obert) obre(false); });
  pinta();
}

function pinta() {
  if (!ui.panell) return;
  for (const f of ui.pintors) f();
  ui.panell.classList.toggle('obert', obert);
  ui.boto.classList.toggle('obert', obert);
  ui.textGrava.textContent = S.gravant ? '■ Atura' : '● Descarrega';
  ui.gravaB.classList.toggle('gravant', S.gravant);
  if (!S.gravant && !ui.ocupat && !ui.avisActiu) {
    const fi = finalReal(), dur = Math.max(0, fi - (S.inici || 0)) / (S.velocitat / 100);
    ui.missatge.className = 'missatge';
    ui.missatge.textContent = fi ? 'Fragment ' + aText(S.inici) + ' – ' + aText(fi) + ' · durarà ' + aText(dur) : '';
  }
  const parts = [];
  if (S.semitons) parts.push((S.semitons > 0 ? '+' : '') + S.semitons + ' st');
  if (S.cents) parts.push((S.cents > 0 ? '+' : '') + S.cents + 'c');
  if (S.velocitat !== 100) parts.push(S.velocitat + '%');
  ui.boto.querySelector('.text').textContent = parts.length ? parts.join(' · ') : 'MP3';
  ui.boto.classList.toggle('actiu', efectesActius() || S.gravant);
}
function progres(f, text) {
  if (!ui.panell) return;
  ui.omple.style.width = Math.max(0, Math.min(1, f || 0)) * 100 + '%';
  ui.ocupat = !!f;
  if (text != null) { ui.missatge.className = 'missatge'; ui.missatge.textContent = text; } else pinta();
}
function avis(text, error) {
  if (!ui.panell) return;
  if (!obert) obre(true);
  ui.avisActiu = true;
  ui.missatge.className = 'missatge ' + (error ? 'error' : 'ok');
  ui.missatge.textContent = text;
  clearTimeout(ui._tAvis); ui._tAvis = setTimeout(() => { ui.avisActiu = false; pinta(); }, 8000);
}

// només a les pàgines de vídeo; el botó es manté a la capçalera i l'estat es refresca
setInterval(() => {
  const esVideo = location.pathname === '/watch';
  if (esVideo) construeix();
  if (!ui.boto) return;
  posaBoto();
  ui.boto.style.display = esVideo ? '' : 'none';
  if (!esVideo && obert) obre(false);
  if (obert) { situa(); if (!S.gravant && !ui.ocupat) pinta(); }
}, 250);

})();
