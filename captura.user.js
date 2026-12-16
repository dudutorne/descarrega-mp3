// ==UserScript==
// @name         Descarrega MP3 – captura (YouTube)
// @namespace    https://github.com/dudutorne/descarrega-mp3
// @version      1.2.0
// @description  Guarda una còpia de l'àudio que YouTube es va baixant, perquè «Descarrega MP3» pugui fer la descàrrega ràpida (⚡).
// @match        *://www.youtube.com/*
// @run-at       document-start
// @noframes
// @grant        none
// @updateURL    https://raw.githubusercontent.com/dudutorne/descarrega-mp3/main/captura.user.js
// @downloadURL  https://raw.githubusercontent.com/dudutorne/descarrega-mp3/main/captura.user.js
// ==/UserScript==

// Aquest script només escolta: no canvia res de YouTube. Passa els trossos d'àudio al panell «Descarrega MP3».
(function () {
  'use strict';
  if (window.__dmp3Captura) return;
  window.__dmp3Captura = true;
  const MS = window.MediaSource, SB = window.SourceBuffer;
  if (!MS || !SB) return;

  const fonts = [];
  let comptador = 0;
  const idVideo = () => { try { return new URL(location.href).searchParams.get('v'); } catch (_) { return null; } };
  const anunci = () => { const p = document.getElementById('movie_player'); return !!p && (p.classList.contains('ad-showing') || p.classList.contains('ad-interrupting')); };
  // cada tros porta el vídeo i si era un anunci en el moment d'arribar (YouTube reaprofita els buffers)
  const envia = (f, t) => window.postMessage({ dmp3: 'tros', font: f.id + '|' + t.video + (t.anunci ? '|a' : ''), mime: f.mime, video: t.video, anunci: t.anunci, dades: t.dades }, location.origin);
  const nova = (mime) => {
    const f = { id: ++comptador, mime: String(mime || ''), trossos: [] };
    fonts.push(f);
    while (fonts.length > 8) fonts.shift();          // només guardem els últims
    return f;
  };

  const afegeixSB = MS.prototype.addSourceBuffer;
  MS.prototype.addSourceBuffer = function (mime) {
    const sb = afegeixSB.apply(this, arguments);
    try {
      sb.__dmp3 = /^audio\//i.test(mime) ? nova(mime) : false;
    } catch (_) {}
    return sb;
  };

  const afegeixBuf = SB.prototype.appendBuffer;
  SB.prototype.appendBuffer = function (dades) {
    try {
      // si el buffer ja existia abans que arrenquéssim, no en sabem el tipus: l'enviem igualment
      // i el panell distingeix l'àudio pel contingut
      if (this.__dmp3 === undefined) {
        const u = dades instanceof ArrayBuffer ? new Uint8Array(dades, 0, Math.min(12, dades.byteLength)) : new Uint8Array(dades.buffer, dades.byteOffset, Math.min(12, dades.byteLength));
        const caixa = String.fromCharCode(...u.slice(4, 8));
        this.__dmp3 = /^(ftyp|moof|styp|sidx|mdat|emsg)$/.test(caixa) ? false : nova('');   // MP4: no ens serveix
      }
      const f = this.__dmp3;
      if (f) {
        const c = dades instanceof ArrayBuffer ? dades.slice(0) : dades.buffer.slice(dades.byteOffset, dades.byteOffset + dades.byteLength);
        const t = { video: idVideo(), anunci: anunci(), dades: c };
        let mida = 0; for (const x of f.trossos) mida += x.dades.byteLength;
        while (f.trossos.length > 1 && mida > 150e6) mida -= f.trossos.shift().dades.byteLength;
        f.trossos.push(t);
        envia(f, t);
      }
    } catch (_) {}
    return afegeixBuf.apply(this, arguments);
  };

  // quan el panell arrenca, demana tot el que ja s'ha guardat
  window.addEventListener('message', e => {
    if (!e.data) return;
    if (e.data.dmp3 === 'hola?') { window.postMessage({ dmp3: 'hola' }, location.origin); return; }
    if (e.data.dmp3 !== 'repeteix') return;
    for (const f of fonts) for (const c of f.trossos) envia(f, c);
  });
})();
