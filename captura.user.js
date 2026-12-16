// ==UserScript==
// @name         Descarrega MP3 – captura (YouTube)
// @namespace    https://github.com/dudutorne/descarrega-mp3
// @version      1.0.0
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
  const envia = (f, dades) => window.postMessage({ dmp3: 'tros', font: f.id, mime: f.mime, video: f.video, anunci: f.anunci, dades }, location.origin);

  const afegeixSB = MS.prototype.addSourceBuffer;
  MS.prototype.addSourceBuffer = function (mime) {
    const sb = afegeixSB.apply(this, arguments);
    try {
      if (/^audio\//i.test(mime)) {
        sb.__dmp3 = { id: ++comptador, mime: String(mime), video: idVideo(), anunci: anunci(), trossos: [] };
        fonts.push(sb.__dmp3);
        while (fonts.length > 6) fonts.shift();          // només guardem els últims vídeos
      }
    } catch (_) {}
    return sb;
  };

  const afegeixBuf = SB.prototype.appendBuffer;
  SB.prototype.appendBuffer = function (dades) {
    try {
      const f = this.__dmp3;
      if (f) {
        const c = dades instanceof ArrayBuffer ? dades.slice(0) : dades.buffer.slice(dades.byteOffset, dades.byteOffset + dades.byteLength);
        f.trossos.push(c);
        envia(f, c);
      }
    } catch (_) {}
    return afegeixBuf.apply(this, arguments);
  };

  // quan el panell arrenca, demana tot el que ja s'ha guardat
  window.addEventListener('message', e => {
    if (!e.data || e.data.dmp3 !== 'repeteix') return;
    for (const f of fonts) for (const c of f.trossos) envia(f, c);
  });
})();
