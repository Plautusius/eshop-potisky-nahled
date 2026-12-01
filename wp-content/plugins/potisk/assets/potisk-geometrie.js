/* Potisk – čisté geometrické funkce editoru (výřez, zoom, kvalita). Načítá se před potisk-editor.js. */
(function (global) {
  'use strict';

  // === Geometrie (čisté funkce, stejné vzorce jako app/geometrie.py) ===
  const MM_NA_PALEC = 25.4;
  const MAX_ZOOM = 8;

  function rozmeryPoOtoceni(sirka, vyska, rot) {
    return (((rot % 360) + 360) % 360) % 180 === 90 ? [vyska, sirka] : [sirka, vyska];
  }

  // Výchozí výřez „cover“ na střed
  function vychoziVyrez(sirka, vyska, slot) {
    const pomer = slot.w / slot.h;
    if (sirka / vyska > pomer) {
      const w = (vyska * pomer) / sirka;
      return { x: (1 - w) / 2, y: 0, w: w, h: 1 };
    }
    const h = (sirka / pomer) / vyska;
    return { x: 0, y: (1 - h) / 2, w: 1, h: h };
  }

  // Výřez musí zůstat celý uvnitř fotky
  function omez(v, sirka, vyska, slot) {
    const w = Math.min(v.w, 1);
    const h = Math.min(v.h, 1);
    return {
      x: Math.min(Math.max(v.x, 0), 1 - w),
      y: Math.min(Math.max(v.y, 0), 1 - h),
      w: w,
      h: h
    };
  }

  // Zoom kolem bodu (fx, fy) ve výřezu (0–1); faktor > 1 = přiblížit
  function zoomVyrez(v, faktor, fx, fy, sirka, vyska, slot) {
    const v0 = vychoziVyrez(sirka, vyska, slot);
    const pomer = slot.w / slot.h;
    const w = Math.min(Math.max(v.w / faktor, v0.w / MAX_ZOOM), v0.w);
    const h = (w * sirka) / (pomer * vyska);
    const bx = v.x + fx * v.w;
    const by = v.y + fy * v.h;
    return omez({ x: bx - fx * w, y: by - fy * h, w: w, h: h }, sirka, vyska, slot);
  }

  // Posun výřezu o zlomek jeho vlastní velikosti
  function posunVyrez(v, dx, dy, sirka, vyska, slot) {
    return omez({ x: v.x + dx * v.w, y: v.y + dy * v.h, w: v.w, h: v.h }, sirka, vyska, slot);
  }

  function efektivniPpi(v, sirka, slot) {
    return (v.w * sirka) / (slot.w / MM_NA_PALEC);
  }

  // Stejná kontrola jako server (tolerance 0,002; poměr 1 %)
  function overVyrez(v, sirka, vyska, slot) {
    const tol = 0.002;
    if (v.w <= 0 || v.h <= 0) return 'Neplatný výřez.';
    if (v.x < -tol || v.y < -tol || v.x + v.w > 1 + tol || v.y + v.h > 1 + tol) return 'Výřez přesahuje fotku.';
    const pomer = (v.w * sirka) / (v.h * vyska);
    if (Math.abs(pomer / (slot.w / slot.h) - 1) > 0.01) return 'Výřez nemá poměr stran tiskové plochy.';
    return null;
  }

  // Hodnocení kvality: 'dobra' | 'nizsi' | 'nizka'
  function urciKvalitu(ppi, ppiSablony) {
    if (ppi >= 0.8 * ppiSablony) return 'dobra';
    if (ppi >= 0.5 * ppiSablony) return 'nizsi';
    return 'nizka';
  }

  global.PotiskGeometrie = {
    rozmeryPoOtoceni: rozmeryPoOtoceni,
    vychoziVyrez: vychoziVyrez,
    omez: omez,
    zoomVyrez: zoomVyrez,
    posunVyrez: posunVyrez,
    efektivniPpi: efektivniPpi,
    overVyrez: overVyrez,
    urciKvalitu: urciKvalitu,
    MAX_ZOOM: MAX_ZOOM
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.PotiskGeometrie;

})(typeof window !== 'undefined' ? window : globalThis);
