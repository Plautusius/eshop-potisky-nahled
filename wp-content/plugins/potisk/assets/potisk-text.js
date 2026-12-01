/* Potisk – logika textu na hrnku: normalizace, kontrola znaků, rozložení (stejný algoritmus jako PHP), vykreslení na canvas.
   Náhled v prohlížeči je jen orientační, rozhoduje server (includes/text.php). */
(function (global) {
  'use strict';
  const MM_NA_PALEC = 25.4;
  const REF_PPI = 300;

  function cfg() {
    return (global.POTISK && global.POTISK.text) || null;
  }

  function vychozi() {
    return { radky: ['', ''], pozice: 'uprostred', pismo: 'dejavu', barva: '#000000', obrys: false };
  }

  // NFC, bez řídicích a neviditelných znaků, ořez mezer; písmena se nikdy nemění
  function normalizuj(s) {
    let t = String(s === undefined || s === null ? '' : s);
    if (t.normalize) t = t.normalize('NFC');
    t = t.replace(/[\t\r\n]+/g, ' ');
    t = t.replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2060-\u2064\uFEFF]/g, '');
    return t.replace(/^[\s\u00A0]+|[\s\u00A0]+$/g, '');
  }

  function vPokryti(cp, pismo) {
    const c = cfg();
    const p = c && c.pisma[pismo];
    if (!p) return false;
    for (let i = 0; i < p.rozsahy.length; i++) {
      if (cp >= p.rozsahy[i][0] && cp <= p.rozsahy[i][1]) return true;
    }
    return false;
  }

  // Věta o prvním znaku, který písmo neumí (jinak prázdný řetězec)
  function chybaZnaku(radek, pismo) {
    const znaky = Array.from(radek);
    for (let i = 0; i < znaky.length; i++) {
      const cp = znaky[i].codePointAt(0);
      if (!vPokryti(cp, pismo)) {
        const viditelny = /^[\p{L}\p{N}\p{P}\p{S}]$/u.test(znaky[i]);
        return 'Znak „' + (viditelny ? znaky[i] : 'U+' + cp.toString(16).toUpperCase()) + '“ toto písmo neumí – zvolte jiné písmo nebo znak odstraňte.';
      }
    }
    return '';
  }

  function radkyTextu(t) {
    return (t.radky || []).map(normalizuj).filter(function (r) { return r !== ''; });
  }
  function maText(t) {
    return !!t && radkyTextu(t).length > 0;
  }

  // Kontrola všech řádků; vrací { radky, chyba }
  function over(t) {
    const c = cfg();
    const radky = radkyTextu(t);
    for (let i = 0; i < radky.length; i++) {
      if (Array.from(radky[i]).length > c.maxZnaku) return { radky: radky, chyba: 'Řádek textu může mít nejvýše ' + c.maxZnaku + ' znaků.' };
      const e = chybaZnaku(radky[i], t.pismo);
      if (e) return { radky: radky, chyba: e };
    }
    return { radky: radky, chyba: '' };
  }

  function svetla(hex) {
    const l = 0.299 * parseInt(hex.substr(1, 2), 16) + 0.587 * parseInt(hex.substr(3, 2), 16) + 0.114 * parseInt(hex.substr(5, 2), 16);
    return l / 255 > 0.5;
  }

  let mer = null;
  function ctxMereni() {
    if (!mer) mer = document.createElement('canvas').getContext('2d');
    return mer;
  }
  function fontCss(pismo, px) {
    return px + 'px "' + cfg().pisma[pismo].rodina + '"';
  }
  // Šířka inkoustu řádku v mm při velikosti písma pt
  function sirkaMm(ctx, text, pismo, pt) {
    ctx.font = fontCss(pismo, pt * REF_PPI / 72);
    const m = ctx.measureText(text);
    return (m.actualBoundingBoxLeft + m.actualBoundingBoxRight) / REF_PPI * MM_NA_PALEC;
  }

  // Stejný postup jako Potisk_Text::rozloz (mm relativně ke slotu)
  function rozloz(t, w, h, okraj, bezFotky) {
    const c = cfg();
    // Stejně jako Potisk_Text::pro_kresleni – širší mezera u ozdobného písma / obrysu (jen kreslení)
    const radky = radkyTextu(t).map(function (r) {
      return (t.pismo === 'greatvibes' || t.obrys) ? r.split(' ').join('  ') : r;
    });
    const n = radky.length;
    if (!n || !c.pisma[t.pismo]) return { ok: false };
    const cap = c.pisma[t.pismo].cap;
    const bw = w - 2 * okraj;
    const bh = h - 2 * okraj;
    let by, bandh;
    if (bezFotky) { by = okraj; bandh = bh; }
    else if (t.pozice === 'nahore') { by = okraj; bandh = 0.3 * bh; }
    else if (t.pozice === 'dole') { by = okraj + 0.7 * bh; bandh = 0.3 * bh; }
    else { by = okraj + 0.3 * bh; bandh = 0.4 * bh; }
    const k = MM_NA_PALEC / 72;
    const emMax = Math.min(c.capMax / cap, bandh / (n * c.vyskaRadku));
    let pt = Math.floor(emMax / k / c.krokPt) * c.krokPt;
    const ptMin = c.capMin / cap / k;
    const ctx = ctxMereni();
    for (; pt >= ptMin - 1e-9; pt -= c.krokPt) {
      const em = pt * k;
      const r = t.obrys ? Math.max(MM_NA_PALEC / REF_PPI, c.obrys * em) : 0;
      let ok = true;
      for (let i = 0; i < n; i++) {
        if (sirkaMm(ctx, radky[i], t.pismo, pt) + 2 * r > bw) { ok = false; break; }
      }
      if (ok) return { ok: true, pt: pt, em: em, cap: cap * em, r: r, x: okraj, w: bw, y: by, h: bandh, radky: radky };
    }
    return { ok: false };
  }

  // Vykreslí text do canvasu, který představuje celý slot (šířka canvasu = w mm)
  function kresli(canvas, t, w, h, okraj, bezFotky, pozadi) {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (bezFotky && pozadi) {
      ctx.fillStyle = pozadi;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    if (!maText(t)) return { ok: true, prazdny: true };
    const l = rozloz(t, w, h, okraj, bezFotky);
    if (!l.ok) return l;
    const px = canvas.width / w; // pixelů na mm
    const lh = cfg().vyskaRadku * l.em;
    const horni = l.y + (l.h - l.radky.length * lh) / 2;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.font = fontCss(t.pismo, l.em * px);
    ctx.lineJoin = 'round';
    l.radky.forEach(function (r, i) {
      const zakl = (horni + i * lh + (lh + l.cap) / 2) * px;
      const m = ctx.measureText(r);
      const x = (l.x + l.w / 2) * px + (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2;
      if (t.obrys) {
        ctx.strokeStyle = svetla(t.barva) ? '#000000' : '#ffffff';
        ctx.lineWidth = 2 * l.r * px;
        ctx.strokeText(r, x, zakl);
      }
      ctx.fillStyle = t.barva;
      ctx.fillText(r, x, zakl);
    });
    return l;
  }

  // Načte písma, aby šla měřit i kreslit
  function nactiPisma() {
    const c = cfg();
    if (!c || !global.document || !document.fonts) return Promise.resolve();
    return Promise.all(Object.keys(c.pisma).map(function (k) {
      return document.fonts.load(fontCss(k, 32), 'Příliš žluťoučký kůň').catch(function () { return null; });
    }));
  }

  const API = { vychozi: vychozi, normalizuj: normalizuj, chybaZnaku: chybaZnaku, maText: maText, over: over, rozloz: rozloz, kresli: kresli, nactiPisma: nactiPisma, svetla: svetla };
  global.PotiskText = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
