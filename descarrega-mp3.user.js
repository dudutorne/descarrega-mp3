// ==UserScript==
// @name         Descarrega MP3 (YouTube)
// @namespace    https://github.com/dudutorne/descarrega-mp3
// @version      1.1.0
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
const S = { ...DEFECTE, format: 'mp3', silenciaGravant: false, gravant: false };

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
  s = Math.max(0, s);
  const m = Math.floor(s / 60), r = s - m * 60;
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
async function grava() {
  if (S.gravant) { aturaGravacio(true); return; }
  if (!iniciaAudio()) return;
  aplicaEfectes();
  const ini = S.inici || 0, fi = finalReal();
  if (!(fi > ini)) { avis('El final ha de ser després de l\'inici.', true); return; }
  if ((fi - ini) > 20 * 60) { avis('Fragment massa llarg (màxim 20 minuts).', true); return; }

  S.gravant = true; pinta();
  const volum = { volume: video.volume, muted: video.muted };
  video.pause();
  video.currentTime = ini;
  await new Promise(ok => { const f = () => { video.removeEventListener('seeked', f); ok(); }; video.addEventListener('seeked', f); setTimeout(ok, 1500); });
  st.clear();
  video.muted = false; video.volume = 1;
  monitor.gain.value = S.silenciaGravant || volum.muted ? 0 : volum.volume;
  gravacio = { L: [], R: [], ini, fi, volum, velocitat: S.velocitat, fadeIn: S.fadeIn, fadeOut: S.fadeOut,
               semitons: S.semitons, cents: S.cents };
  await ctx.resume();
  await video.play().catch(() => {});
}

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
  const fi = finalReal();
  if (S.bucle && fi > S.inici && video.currentTime >= fi) video.currentTime = S.inici;
}, 50);

// ===================== interfície (estil Jazz Dojo) =====================
GM_addStyle(`
@import url('https://fonts.googleapis.com/css2?family=Saira+Semi+Condensed:wght@400;600;700&display=swap');
#dmp3-boto, #dmp3-panell {
  --bg:#17140F; --surface:#201C16; --surface-2:#2A251E; --line:#3A3329; --ink:#F1ECE1; --muted:#A69C8B;
  --accent:#D9553E; --accent-ink:#FFF8F2; --accent-soft:#3B211A;
  --f:"Saira Semi Condensed", system-ui, -apple-system, "Segoe UI", sans-serif;
  font-family:var(--f); color:var(--ink); box-sizing:border-box;
}
#dmp3-panell *, #dmp3-panell *::before, #dmp3-panell *::after { box-sizing:border-box; font-family:inherit; }
#dmp3-boto { position:fixed; left:18px; bottom:18px; z-index:2147483000; height:44px; padding:0 18px 0 14px; border-radius:999px;
  border:1px solid var(--line); background:var(--surface); color:var(--ink); font-size:16px; font-weight:700; letter-spacing:.02em;
  display:flex; align-items:center; gap:8px; cursor:pointer; box-shadow:0 6px 24px rgba(0,0,0,.4); }
#dmp3-boto .nota { width:26px; height:26px; border-radius:50%; background:var(--accent); color:var(--accent-ink);
  display:grid; place-items:center; font-size:14px; }
#dmp3-boto.actiu { background:var(--accent-soft); border-color:var(--accent); }
#dmp3-panell { position:fixed; left:18px; bottom:72px; z-index:2147483000; width:392px; max-height:calc(100vh - 100px); overflow:auto;
  background:var(--bg); border:1px solid var(--line); border-radius:20px; padding:14px; font-size:14px;
  box-shadow:0 14px 48px rgba(0,0,0,.55); display:none; }
#dmp3-panell.obert { display:block; }
#dmp3-panell .cap { display:flex; align-items:center; justify-content:space-between; margin-bottom:10px; }
#dmp3-panell .titol { border-left:4px solid var(--accent); padding-left:10px; line-height:1.1; }
#dmp3-panell .titol b { display:block; font-size:20px; font-weight:700; }
#dmp3-panell .titol span { font-size:12px; color:var(--muted); letter-spacing:.06em; text-transform:uppercase; }
#dmp3-panell .targeta { background:var(--surface); border-radius:16px; padding:10px 12px; margin-bottom:8px; }
#dmp3-panell .seccio { font-size:11px; color:var(--muted); letter-spacing:.08em; text-transform:uppercase; margin:0 0 4px; }
#dmp3-panell .fila { display:flex; align-items:center; gap:8px; min-height:32px; }
#dmp3-panell .fila + .fila { margin-top:4px; }
#dmp3-panell .etiqueta { width:78px; flex:none; color:var(--muted); font-weight:600; }
#dmp3-panell .espai { flex:1; }
#dmp3-panell button { font:inherit; color:var(--ink); background:var(--surface-2); border:1px solid var(--line); border-radius:999px;
  height:30px; min-width:30px; padding:0 12px; cursor:pointer; display:inline-grid; place-items:center; font-weight:600; }
#dmp3-panell button:hover { border-color:var(--muted); }
#dmp3-panell button.icona { padding:0; width:30px; color:var(--muted); background:transparent; }
#dmp3-panell button.icona:hover { color:var(--ink); }
#dmp3-panell button.icona.canviat { color:var(--accent); border-color:var(--accent); }
#dmp3-panell button.icona svg { width:16px; height:16px; }
#dmp3-panell input[type=text] { font:inherit; font-weight:600; width:92px; height:30px; padding:0 12px; color:var(--ink);
  background:var(--surface-2); border:1px solid var(--line); border-radius:999px; outline:none; font-variant-numeric:tabular-nums; }
#dmp3-panell input[type=text]:focus { border-color:var(--accent); }
#dmp3-panell input[type=text]::placeholder { color:var(--muted); }
#dmp3-panell .pas { display:flex; align-items:center; height:30px; border:1px solid var(--line); border-radius:999px; background:var(--surface-2); }
#dmp3-panell .pas button { border:0; background:transparent; height:28px; min-width:30px; padding:0; color:var(--muted); font-size:18px; }
#dmp3-panell .pas button:hover { color:var(--ink); }
#dmp3-panell .pas .valor { min-width:70px; text-align:center; font-weight:700; font-variant-numeric:tabular-nums; }
#dmp3-panell input[type=range] { -webkit-appearance:none; appearance:none; width:100%; height:4px; border-radius:2px; background:var(--line); outline:none; margin:6px 0 2px; display:block; }
#dmp3-panell input[type=range]::-webkit-slider-thumb { -webkit-appearance:none; width:16px; height:16px; border-radius:50%; background:var(--ink); border:3px solid var(--accent); cursor:pointer; }
#dmp3-panell .control + .control { margin-top:6px; padding-top:6px; border-top:1px solid var(--line); }
#dmp3-panell .interruptor { display:flex; align-items:center; gap:10px; cursor:pointer; color:var(--ink); user-select:none; }
#dmp3-panell .interruptor input { display:none; }
#dmp3-panell .interruptor i { width:38px; height:22px; border-radius:999px; background:var(--line); position:relative; flex:none; transition:background .15s; }
#dmp3-panell .interruptor i::after { content:""; position:absolute; top:3px; left:3px; width:16px; height:16px; border-radius:50%; background:var(--ink); transition:left .15s; }
#dmp3-panell .interruptor input:checked + i { background:var(--accent); }
#dmp3-panell .interruptor input:checked + i::after { left:19px; }
#dmp3-panell .segment { display:flex; background:var(--surface-2); border:1px solid var(--line); border-radius:999px; padding:2px; }
#dmp3-panell .segment button { border:0; height:28px; background:transparent; color:var(--muted); }
#dmp3-panell .segment button.on { background:var(--ink); color:var(--bg); }
#dmp3-panell .gran { position:relative; overflow:hidden; width:100%; height:44px; margin-top:2px; border:0; background:var(--accent); color:var(--accent-ink);
  font-size:17px; font-weight:700; letter-spacing:.02em; }
#dmp3-panell .gran:hover { filter:brightness(1.08); }
#dmp3-panell .gran .omple { position:absolute; left:0; top:0; bottom:0; width:0; background:rgba(255,255,255,.18); }
#dmp3-panell .gran span { position:relative; }
#dmp3-panell .estat { margin-top:8px; font-size:13px; color:var(--muted); min-height:18px; text-align:center; font-variant-numeric:tabular-nums; }
#dmp3-panell .avis { margin-top:4px; font-size:13px; color:#7FB77E; text-align:center; }
#dmp3-panell .avis.error { color:#E3A33B; }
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
function iconaTorna() {   // cercle amb fletxa
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.2'); svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round');
  for (const d of ['M3 12a9 9 0 1 0 3-6.7', 'M3 4v5h5']) { const p = document.createElementNS(ns, 'path'); p.setAttribute('d', d); svg.append(p); }
  return svg;
}
const ui = { pintors: [] };
function botoTorna(claus) {
  const b = h('button', { class: 'icona', title: 'Torna com estava', onclick: () => { for (const k of claus) S[k] = DEFECTE[k]; aplicaEfectes(); } }, iconaTorna());
  ui.pintors.push(() => b.classList.toggle('canviat', claus.some(k => S[k] !== DEFECTE[k])));
  return b;
}

function control(nom, clau, min, max, pas, format) {
  const valor = h('span', { class: 'valor' });
  const r = h('input', { type: 'range', min, max, step: pas });
  const posa = v => { S[clau] = Math.round(Math.max(min, Math.min(max, v)) / pas) * pas; S[clau] = +S[clau].toFixed(2); aplicaEfectes(); };
  r.addEventListener('input', () => posa(Number(r.value)));
  ui.pintors.push(() => { if (document.activeElement !== r) r.value = S[clau]; valor.textContent = format(S[clau]); });
  return h('div', { class: 'control' },
    h('div', { class: 'fila' },
      h('span', { class: 'etiqueta' }, nom), h('span', { class: 'espai' }),
      h('div', { class: 'pas' },
        h('button', { title: 'Menys', onclick: () => posa(S[clau] - pas) }, '−'), valor,
        h('button', { title: 'Més', onclick: () => posa(S[clau] + pas) }, '+')),
      botoTorna([clau])),
    r);
}
function campTemps(nom, clau) {
  const inp = h('input', { type: 'text', placeholder: clau === 'final' ? 'al final' : '0:00.0' });
  inp.addEventListener('change', () => { S[clau] = deText(inp.value); if (clau === 'inici' && S.inici == null) S.inici = 0; pinta(); });
  ui.pintors.push(() => { if (document.activeElement !== inp) inp.value = S[clau] == null ? '' : aText(S[clau]); });
  return h('div', { class: 'fila' },
    h('span', { class: 'etiqueta' }, nom), inp,
    h('button', { title: 'Posa el moment actual del vídeo', onclick: () => { const v = videoActual(); if (v) { S[clau] = Math.round(v.currentTime * 10) / 10; pinta(); } } }, 'Ara'),
    h('button', { class: 'icona', title: 'Ves-hi', onclick: () => { const v = videoActual(); if (v) v.currentTime = clau === 'inici' ? (S.inici || 0) : Math.max(0, finalReal() - 3); } }, '▶'),
    h('span', { class: 'espai' }),
    botoTorna([clau]));
}
function interruptor(text, clau) {
  const c = h('input', { type: 'checkbox', onchange: e => { S[clau] = e.target.checked; pinta(); } });
  ui.pintors.push(() => { c.checked = !!S[clau]; });
  return h('label', { class: 'interruptor' }, c, h('i'), text);
}

function construeix() {
  if ($('#dmp3-boto')) return;
  const boto = h('button', { id: 'dmp3-boto', title: 'Descarrega MP3', onclick: () => { ui.panell.classList.toggle('obert'); pinta(); } },
    h('span', { class: 'nota' }, '♪'), h('span', { class: 'text' }, 'MP3'));
  const segment = h('div', { class: 'segment' });
  for (const [v, t] of [['mp3', 'MP3'], ['wav', 'WAV']]) {
    const b = h('button', { onclick: () => { S.format = v; pinta(); } }, t);
    ui.pintors.push(() => b.classList.toggle('on', S.format === v));
    segment.append(b);
  }
  const omple = h('div', { class: 'omple' });
  const textGran = h('span', {}, 'Grava i descarrega');
  const gran = h('button', { class: 'gran', onclick: grava }, omple, textGran);
  const estat = h('div', { class: 'estat' }), avisEl = h('div', { class: 'avis' });

  const panell = h('div', { id: 'dmp3-panell' },
    h('div', { class: 'cap' },
      h('div', { class: 'titol' }, h('b', {}, 'Descarrega MP3'), h('span', {}, 'fragment · to · velocitat')),
      h('div', {}, botoTorna(Object.keys(DEFECTE)),
        h('button', { class: 'icona', title: 'Tanca', onclick: () => panell.classList.remove('obert') }, '✕'))),
    h('div', { class: 'targeta' }, h('div', { class: 'seccio' }, 'Fragment'),
      campTemps('Inici', 'inici'), campTemps('Final', 'final'),
      h('div', { class: 'fila' }, h('span', { class: 'etiqueta' }), interruptor('Repeteix el fragment', 'bucle'))),
    h('div', { class: 'targeta' }, h('div', { class: 'seccio' }, 'So'),
      control('Velocitat', 'velocitat', 50, 150, 1, v => v + ' %'),
      control('Tonalitat', 'semitons', -12, 12, 1, v => (v > 0 ? '+' : '') + v + ' st'),
      control('Afinació', 'cents', -100, 100, 1, v => (v > 0 ? '+' : '') + v + ' c')),
    h('div', { class: 'targeta' }, h('div', { class: 'seccio' }, 'Fades'),
      control('Fade in', 'fadeIn', 0, 10, 0.5, v => v ? v.toFixed(1) + ' s' : 'no'),
      control('Fade out', 'fadeOut', 0, 10, 0.5, v => v ? v.toFixed(1) + ' s' : 'no')),
    h('div', { class: 'targeta' },
      h('div', { class: 'fila' }, h('span', { class: 'etiqueta' }, 'Format'), segment),
      h('div', { class: 'fila' }, interruptor('No ho facis sonar mentre grava', 'silenciaGravant'))),
    gran, estat, avisEl);

  Object.assign(ui, { boto, panell, gran, omple, textGran, estat, avisEl });
  document.body.append(boto, panell);
  pinta();
}

function pinta() {
  if (!ui.panell) return;
  for (const f of ui.pintors) f();
  ui.textGran.textContent = S.gravant ? 'Atura la gravació' : 'Grava i descarrega';
  if (!S.gravant && !ui.ocupat) {
    const fi = finalReal(), dur = Math.max(0, fi - (S.inici || 0)) / (S.velocitat / 100);
    ui.estat.textContent = fi ? 'Fragment ' + aText(S.inici) + ' – ' + aText(fi) + '  ·  durarà ' + aText(dur) : '';
  }
  const parts = [];
  if (S.semitons) parts.push((S.semitons > 0 ? '+' : '') + S.semitons);
  if (S.cents) parts.push((S.cents > 0 ? '+' : '') + S.cents + 'c');
  if (S.velocitat !== 100) parts.push(S.velocitat + '%');
  ui.boto.querySelector('.text').textContent = parts.length ? parts.join('  ') : 'MP3';
  ui.boto.classList.toggle('actiu', efectesActius() || S.gravant);
}
function progres(f, text) {
  if (!ui.panell) return;
  ui.omple.style.width = Math.max(0, Math.min(1, f || 0)) * 100 + '%';
  ui.ocupat = !!f;
  if (text != null) ui.estat.textContent = text; else pinta();
}
function avis(text, error) {
  if (!ui.panell) return;
  ui.avisEl.textContent = text; ui.avisEl.classList.toggle('error', !!error);
  clearTimeout(ui.avisEl._t); ui.avisEl._t = setTimeout(() => { ui.avisEl.textContent = ''; }, 9000);
}

// botó només a les pàgines de vídeo; l'estat es refresca sol
setInterval(() => {
  const esVideo = location.pathname === '/watch';
  if (esVideo) construeix();
  if (!ui.boto) return;
  ui.boto.style.display = esVideo ? '' : 'none';
  if (!esVideo) ui.panell.classList.remove('obert');
  if (ui.panell.classList.contains('obert') && !S.gravant && !ui.ocupat) pinta();
}, 600);

})();
