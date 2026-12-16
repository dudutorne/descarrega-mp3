// ==UserScript==
// @name         Descarrega MP3 (YouTube)
// @namespace    https://github.com/dudutorne/descarrega-mp3
// @version      1.0.0
// @description  Escolta i descarrega l'àudio d'un fragment de YouTube canviant-ne la velocitat, la tonalitat i l'afinació en temps real.
// @match        *://www.youtube.com/*
// @match        *://m.youtube.com/*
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
const S = {
  inici: 0, final: null,        // segons del vídeo (final null = fins al final)
  velocitat: 100,               // %
  semitons: 0,                  // -12..+12
  cents: 0,                     // -100..+100
  bucle: false,
  format: 'mp3',
  silenciaGravant: false,
  gravant: false,
};

let video = null, ctx = null, font = null, proc = null, monitor = null, st = null;
const BLOC = 4096;
let gravacio = null;             // { L: [], R: [], fins: segons }

const $ = (sel, arrel = document) => arrel.querySelector(sel);
const player = () => $('#movie_player');
const hiHaAnunci = () => { const p = player(); return !!p && (p.classList.contains('ad-showing') || p.classList.contains('ad-interrupting')); };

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
const finalReal = () => (S.final != null ? S.final : (video && isFinite(video.duration) ? video.duration : 0));

// ===================== àudio =====================
function semitonsTotals() { return S.semitons + S.cents / 100; }
const efectesActius = () => S.velocitat !== 100 || S.semitons !== 0 || S.cents !== 0;

function iniciaAudio() {
  const v = $('#movie_player video') || $('video');
  if (!v) return false;
  if (ctx && video === v) { if (ctx.state !== 'running') ctx.resume(); return true; }
  if (v._descarregaMp3) { video = v; ({ ctx, font, proc, monitor, st } = v._descarregaMp3); return true; }
  try {
    ctx = ctx || new AudioContext({ latencyHint: 'playback' });
    font = ctx.createMediaElementSource(v);
  } catch (e) {
    avis('No puc connectar-me a l\'àudio d\'aquest vídeo. Si tens l\'extensió Transpose activa en aquesta pestanya, desactiva-la i recarrega la pàgina.', true);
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
    if (semitonsTotals() === 0) {               // sense canvi de to: passa directe
      outL.set(inL); outR.set(inR);
    } else {
      for (let i = 0; i < n; i++) { entrada[2 * i] = inL[i]; entrada[2 * i + 1] = inR[i]; }
      st.inputBuffer.putSamples(entrada, 0, n);
      st.process();
      // si s'acumula massa retard, en llencem una mica perquè no s'endarrereixi
      if (st.outputBuffer.frameCount > 4 * n) st.outputBuffer.receive(st.outputBuffer.frameCount - 2 * n);
      if (st.outputBuffer.frameCount >= n) {
        st.outputBuffer.receiveSamples(sortida, n);
        for (let i = 0; i < n; i++) { outL[i] = sortida[2 * i]; outR[i] = sortida[2 * i + 1]; }
      } else {                                   // encara s'està omplint: silenci
        outL.fill(0); outR.fill(0); real = false;
      }
    }
    if (gravacio && real && !hiHaAnunci() && !video.paused) {
      gravacio.L.push(Float32Array.from(outL));
      gravacio.R.push(Float32Array.from(outR));
    }
  };
  font.connect(proc); proc.connect(monitor); monitor.connect(ctx.destination);
  v._descarregaMp3 = { ctx, font, proc, monitor, st };
  return true;
}

function aplicaEfectes() {
  if (!video && !efectesActius()) return;
  if (!iniciaAudio()) return;
  const nou = semitonsTotals(), abans = st._ultim ?? 0;
  if (Math.abs(abans - nou) > 1e-9) {
    if (abans === 0) st.clear();                 // venim de so directe: buidem restes antigues
    st.pitchSemitones = nou; st._ultim = nou;
  }
  actualitzaVelocitat();
  actualitzaBoto();
}

function actualitzaVelocitat() {
  if (!video || hiHaAnunci()) return;           // durant l'anunci mana el Salta anuncis
  const r = S.velocitat / 100;
  video.preservesPitch = true;
  if (Math.abs(video.playbackRate - r) > 1e-3 && (S.velocitat !== 100 || video._dmp3Forcat)) {
    video.playbackRate = r;
  }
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

  S.gravant = true; pintaEstat();
  const volum = { volume: video.volume, muted: video.muted };
  video.pause();
  video.currentTime = ini;
  await new Promise(ok => { const f = () => { video.removeEventListener('seeked', f); ok(); }; video.addEventListener('seeked', f); setTimeout(ok, 1500); });
  st.clear();
  video.muted = false; video.volume = 1;          // gravem el so original sencer
  monitor.gain.value = S.silenciaGravant ? 0 : volum.muted ? 0 : volum.volume;
  gravacio = { L: [], R: [], ini, fi, volum };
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
  pintaEstat();
  if (!g || cancel) { if (cancel) avis('Gravació aturada.'); return; }
  desa(g);
}

async function desa(g) {
  const frames = g.L.reduce((a, b) => a + b.length, 0);
  if (!frames) { avis('No s\'ha gravat res. Torna-ho a provar amb el vídeo sonant.', true); return; }
  const L = new Float32Array(frames), R = new Float32Array(frames);
  let o = 0;
  for (let i = 0; i < g.L.length; i++) { L.set(g.L[i], o); R.set(g.R[i], o); o += g.L[i].length; }
  const sr = ctx.sampleRate;
  let blob;
  if (S.format === 'wav') {
    blob = wav(L, R, sr);
  } else {
    blob = await mp3(L, R, sr);
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = nomFitxer(g) + '.' + S.format;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  barra(0);
  avis('Descarregat: ' + a.download);
}

const aInt16 = x => { const y = new Int16Array(x.length); for (let i = 0; i < x.length; i++) { const v = Math.max(-1, Math.min(1, x[i])); y[i] = v < 0 ? v * 0x8000 : v * 0x7fff; } return y; };

async function mp3(L, R, sr) {
  if (typeof lamejs === 'undefined') { avis('No s\'ha pogut carregar el codificador MP3: es desa en WAV.', true); return wav(L, R, sr); }
  const enc = new lamejs.Mp3Encoder(2, sr, 192);
  const l = aInt16(L), r = aInt16(R), parts = [];
  const pas = 1152 * 40;
  for (let i = 0; i < l.length; i += pas) {
    for (let j = i; j < Math.min(i + pas, l.length); j += 1152) {
      const b = enc.encodeBuffer(l.subarray(j, j + 1152), r.subarray(j, j + 1152));
      if (b.length) parts.push(new Uint8Array(b));
    }
    barra(i / l.length, 'Creant MP3…');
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
  const titol = (document.title || 'youtube').replace(/ - YouTube$/, '');
  const net = s => s.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  const t = s => aText(s).replace(':', 'm').replace('.', 's').replace(/s\d$/, 's');
  const extres = [t(g.ini) + '-' + t(g.fi)];
  if (S.semitons) extres.push((S.semitons > 0 ? '+' : '') + S.semitons + 'st');
  if (S.cents) extres.push((S.cents > 0 ? '+' : '') + S.cents + 'c');
  if (S.velocitat !== 100) extres.push('vel' + S.velocitat);
  return net(titol + ' ' + extres.join(' '));
}

// ===================== bucle de control =====================
setInterval(() => {
  const v = $('#movie_player video');
  if (v && video && v !== video && !v._descarregaMp3) video = null;  // element de vídeo nou: es connectarà quan calgui
  if (!video) return;
  actualitzaVelocitat();
  if (hiHaAnunci()) return;
  const fi = finalReal();
  if (gravacio) {
    const marge = (2 * BLOC) / ctx.sampleRate + 0.15;   // per no tallar l'últim tros pel retard del processat
    barra((video.currentTime - gravacio.ini) / (gravacio.fi - gravacio.ini), 'Gravant… ' + aText(video.currentTime) + ' / ' + aText(gravacio.fi));
    if (video.currentTime >= gravacio.fi + marge * (S.velocitat / 100) || video.ended) aturaGravacio(false);
    return;
  }
  if (S.bucle && fi > S.inici && video.currentTime >= fi) video.currentTime = S.inici;
}, 50);

// canvi de vídeo dins de YouTube: el fragment torna a ser el vídeo sencer
let darreraUrl = location.href;
setInterval(() => {
  if (location.href === darreraUrl) return;
  darreraUrl = location.href;
  if (gravacio) aturaGravacio(true);
  S.inici = 0; S.final = null; S.bucle = false;
  pintaEstat();
}, 500);

// ===================== interfície =====================
GM_addStyle(`
#dmp3-boto{position:fixed;left:16px;bottom:16px;z-index:2147483000;height:40px;min-width:40px;padding:0 12px;border-radius:20px;border:0;
  background:#0f0f0f;color:#fff;font:600 14px Roboto,Arial,sans-serif;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.35)}
#dmp3-boto.actiu{background:#c00}
#dmp3-panell{position:fixed;left:16px;bottom:64px;z-index:2147483000;width:310px;background:#1f1f1f;color:#f1f1f1;border-radius:12px;
  padding:14px 16px;font:13px/1.4 Roboto,Arial,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.45);display:none}
#dmp3-panell.obert{display:block}
#dmp3-panell h3{margin:0 0 10px;font-size:15px}
#dmp3-panell .fila{display:flex;align-items:center;gap:6px;margin:6px 0}
#dmp3-panell label{min-width:72px;color:#aaa}
#dmp3-panell input[type=text]{width:70px;background:#121212;color:#fff;border:1px solid #444;border-radius:6px;padding:4px 6px;font:inherit}
#dmp3-panell input[type=range]{flex:1;accent-color:#3ea6ff}
#dmp3-panell .val{min-width:52px;text-align:right;font-variant-numeric:tabular-nums}
#dmp3-panell button{background:#333;color:#fff;border:0;border-radius:6px;padding:4px 8px;cursor:pointer;font:inherit}
#dmp3-panell button:hover{background:#444}
#dmp3-panell button.gran{width:100%;padding:9px;margin-top:8px;background:#3ea6ff;color:#000;font-weight:600}
#dmp3-panell button.gran.gravant{background:#c00;color:#fff}
#dmp3-panell .sep{border-top:1px solid #333;margin:10px 0}
#dmp3-panell select{background:#121212;color:#fff;border:1px solid #444;border-radius:6px;padding:3px}
#dmp3-panell .barra{height:4px;background:#333;border-radius:2px;margin-top:8px;overflow:hidden}
#dmp3-panell .barra>div{height:100%;width:0;background:#3ea6ff}
#dmp3-panell .estat{color:#aaa;font-size:12px;min-height:16px;margin-top:4px}
#dmp3-panell .avis{font-size:12px;margin-top:6px;color:#9fd}
#dmp3-panell .avis.error{color:#ff8a80}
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

const ui = {};
function lliscador(nom, min, max, pas, clau, format) {
  const val = h('span', { class: 'val' });
  const r = h('input', { type: 'range', min, max, step: pas });
  const pinta = () => { r.value = S[clau]; val.textContent = format(S[clau]); };
  r.addEventListener('input', () => { S[clau] = Number(r.value); pinta(); aplicaEfectes(); });
  r.addEventListener('dblclick', () => { S[clau] = clau === 'velocitat' ? 100 : 0; pinta(); aplicaEfectes(); });
  const menys = h('button', { onclick: () => { S[clau] = Math.max(min, S[clau] - pas); pinta(); aplicaEfectes(); } }, '−');
  const mes = h('button', { onclick: () => { S[clau] = Math.min(max, S[clau] + pas); pinta(); aplicaEfectes(); } }, '+');
  ui['pinta_' + clau] = pinta;
  return h('div', { class: 'fila' }, h('label', {}, nom), menys, r, mes, val);
}
function campTemps(nom, clau) {
  const inp = h('input', { type: 'text', placeholder: clau === 'final' ? 'final' : '0:00.0' });
  inp.addEventListener('change', () => { S[clau] = deText(inp.value); if (clau === 'inici' && S.inici == null) S.inici = 0; pintaEstat(); });
  const ara = h('button', { title: 'Posa el moment actual del vídeo', onclick: () => { if (video || iniciaVideo()) { S[clau] = Math.round(currentVideo().currentTime * 10) / 10; pintaEstat(); } } }, 'Ara');
  const anar = h('button', { title: 'Ves-hi', onclick: () => { const v = currentVideo(); if (v) v.currentTime = clau === 'inici' ? S.inici : finalReal(); } }, '▶');
  ui['camp_' + clau] = inp;
  return h('div', { class: 'fila' }, h('label', {}, nom), inp, ara, anar);
}
const currentVideo = () => video || $('#movie_player video');
const iniciaVideo = () => !!currentVideo();

function construeix() {
  if ($('#dmp3-boto')) return;
  const boto = h('button', { id: 'dmp3-boto', title: 'Descarrega MP3', onclick: () => { ui.panell.classList.toggle('obert'); pintaEstat(); } }, '♪ MP3');
  const bucle = h('input', { type: 'checkbox', onchange: e => { S.bucle = e.target.checked; } });
  const silencia = h('input', { type: 'checkbox', onchange: e => { S.silenciaGravant = e.target.checked; } });
  const format = h('select', { onchange: e => { S.format = e.target.value; } },
    h('option', { value: 'mp3' }, 'MP3 (192 kbps)'), h('option', { value: 'wav' }, 'WAV (sense pèrdua)'));
  const gravaBoto = h('button', { class: 'gran', onclick: grava }, '⬇ Grava i descarrega');
  const reinicia = h('button', { onclick: () => { S.velocitat = 100; S.semitons = 0; S.cents = 0; pintaEstat(); aplicaEfectes(); } }, 'Treu els canvis');
  const panell = h('div', { id: 'dmp3-panell' },
    h('h3', {}, 'Descarrega MP3'),
    campTemps('Inici', 'inici'),
    campTemps('Final', 'final'),
    h('div', { class: 'fila' }, h('label', {}, ''), h('label', { style: 'min-width:0;color:#ddd' }, bucle, ' Repeteix el fragment')),
    h('div', { class: 'sep' }),
    lliscador('Velocitat', 50, 150, 1, 'velocitat', v => v + '%'),
    lliscador('Tonalitat', -12, 12, 1, 'semitons', v => (v > 0 ? '+' : '') + v + ' st'),
    lliscador('Afinació', -100, 100, 1, 'cents', v => (v > 0 ? '+' : '') + v + ' c'),
    h('div', { class: 'fila' }, h('label', {}, ''), reinicia),
    h('div', { class: 'sep' }),
    h('div', { class: 'fila' }, h('label', {}, 'Format'), format),
    h('div', { class: 'fila' }, h('label', {}, ''), h('label', { style: 'min-width:0;color:#ddd' }, silencia, ' No ho facis sonar mentre grava')),
    gravaBoto,
    h('div', { class: 'barra' }, h('div')),
    h('div', { class: 'estat' }),
    h('div', { class: 'avis' })
  );
  Object.assign(ui, { boto, panell, gravaBoto, bucle });
  document.body.append(boto, panell);
  pintaEstat();
}

function pintaEstat() {
  if (!ui.panell) return;
  for (const k of ['velocitat', 'semitons', 'cents']) ui['pinta_' + k]();
  if (document.activeElement !== ui.camp_inici) ui.camp_inici.value = aText(S.inici);
  if (document.activeElement !== ui.camp_final) ui.camp_final.value = S.final == null ? '' : aText(S.final);
  ui.bucle.checked = S.bucle;
  ui.gravaBoto.textContent = S.gravant ? '■ Atura la gravació' : '⬇ Grava i descarrega';
  ui.gravaBoto.classList.toggle('gravant', S.gravant);
  const durada = Math.max(0, finalReal() - (S.inici || 0)) / (S.velocitat / 100);
  ui.panell.querySelector('.estat').textContent = S.gravant ? '' :
    'Fragment: ' + aText(S.inici) + ' – ' + aText(finalReal()) + (durada ? '  ·  gravar-lo triga ' + aText(durada) : '');
  actualitzaBoto();
}
function actualitzaBoto() {
  if (!ui.boto) return;
  const parts = [];
  if (S.semitons) parts.push((S.semitons > 0 ? '+' : '') + S.semitons);
  if (S.cents) parts.push((S.cents > 0 ? '+' : '') + S.cents + 'c');
  if (S.velocitat !== 100) parts.push(S.velocitat + '%');
  ui.boto.textContent = parts.length ? '♪ ' + parts.join(' ') : '♪ MP3';
  ui.boto.classList.toggle('actiu', efectesActius() || S.gravant);
}
function barra(f, text) {
  if (!ui.panell) return;
  ui.panell.querySelector('.barra>div').style.width = Math.max(0, Math.min(1, f || 0)) * 100 + '%';
  if (text != null) ui.panell.querySelector('.estat').textContent = text;
  else if (!f) pintaEstat();
}
function avis(text, error) {
  if (!ui.panell) return;
  const el = ui.panell.querySelector('.avis');
  el.textContent = text; el.classList.toggle('error', !!error);
  clearTimeout(el._t); el._t = setTimeout(() => { el.textContent = ''; }, 8000);
}

// mostra el botó només a les pàgines de vídeo
setInterval(() => {
  const esVideo = location.pathname === '/watch';
  if (esVideo) construeix();
  if (ui.boto) {
    ui.boto.style.display = esVideo ? '' : 'none';
    if (!esVideo) ui.panell.classList.remove('obert');
  }
}, 700);

})();
