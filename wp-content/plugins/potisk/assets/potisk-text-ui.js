/* Potisk – ovládací prvky textu v editoru: pole, písmo, barvy, náhled na plátně a přesný náhled ze serveru. */
(function (global) {
  'use strict';
  const PT = global.PotiskText;
  const P = global.POTISK;
  const C = P && P.text;
  if (!PT || !C) return;

  let E = null; // vazba na editor (nastav)
  let platna = []; // zobrazená plátna s textem
  let pozorovatel = null;
  let pisma = false; // písma načtena

  function h(tag, vlastnosti, ...deti) {
    const e = document.createElement(tag);
    Object.keys(vlastnosti || {}).forEach(function (k) {
      const v = vlastnosti[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.indexOf('on') === 0) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    });
    deti.flat().forEach(function (d) {
      if (d === null || d === undefined || d === false) return;
      e.appendChild(typeof d === 'string' ? document.createTextNode(d) : d);
    });
    return e;
  }

  // Pomocný stav slotu (nepersistuje se)
  function rt(st) {
    if (!st.tx) st.tx = { chyba: '', chybaSrv: '', varovani: '', nahled: '', sig: '', casovac: null, poradi: 0 };
    return st.tx;
  }
  function nastav(vazba) {
    E = vazba;
  }
  function reset() {
    platna = [];
    if (pozorovatel) pozorovatel.disconnect();
    pozorovatel = (typeof ResizeObserver !== 'undefined') ? new ResizeObserver(function () { vykresliVse(); }) : null;
  }

  // --- plátno s textem přes plochu slotu ---
  function platno(s, st, bezFotky) {
    const canvas = h('canvas', { class: 'potisk-text-platno', 'aria-hidden': 'true' });
    platna.push({ canvas: canvas, s: s, st: st, bezFotky: bezFotky });
    if (pozorovatel) pozorovatel.observe(canvas);
    return canvas;
  }
  // Plocha slotu bez fotky: barevné pozadí + text
  function plochaBezFotky(s, st) {
    return h('div', {
      class: 'potisk-plocha potisk-plocha--text', style: 'aspect-ratio:' + s.w + ' / ' + s.h + ';--pomer:' + (s.w / s.h),
      role: 'img', 'aria-label': 'Náhled textu – ' + s.nazev
    }, platno(s, st, true));
  }

  function vykresliVse() {
    platna.forEach(function (p) {
      const r = p.canvas.getBoundingClientRect();
      if (!r.width) return;
      const dpr = global.devicePixelRatio || 1;
      const w = Math.round(r.width * dpr);
      const hh = Math.round(w * p.s.h / p.s.w);
      if (p.canvas.width !== w) { p.canvas.width = w; p.canvas.height = hh; }
      const res = PT.kresli(p.canvas, p.st.text, p.s.w, p.s.h, P.sablona.bezpecny_okraj_mm, p.bezFotky, p.st.pozadi);
      rt(p.st).varovani = (res && res.ok === false) ? 'Text se pravděpodobně nevejde – zkraťte ho nebo ho rozdělte na dva řádky (rozhoduje přesný náhled níže).' : '';
      const v = document.getElementById('potisk-' + p.s.id + '-text-varovani');
      if (v) v.textContent = rt(p.st).varovani;
    });
  }

  // --- kontrola a blokování ---
  function kontrolaZnaku(st) {
    const o = PT.over(st.text);
    rt(st).chyba = o.chyba;
    return o.chyba;
  }
  // První chyba textu, která blokuje přidání do košíku (jinak prázdný řetězec)
  function blokuje() {
    let e = '';
    Object.keys(E.sloty()).forEach(function (id) {
      const st = E.sloty()[id];
      if (!e && PT.maText(st.text)) e = rt(st).chyba || rt(st).chybaSrv;
    });
    return e;
  }
  function obnovTlacitko() {
    const t = document.getElementById('potisk-kosik');
    if (t) t.disabled = E.odesilani() || !!blokuje();
  }

  // --- přesný náhled ze serveru ---
  function podpis(id) {
    const st = E.sloty()[id];
    return JSON.stringify([E.rozvrzeni(), id, st.text, st.upload ? null : st.pozadi, E.foto(id)]);
  }
  function planuj(id) {
    const st = E.sloty()[id];
    if (!st) return;
    const x = rt(st);
    clearTimeout(x.casovac);
    if (!PT.maText(st.text) || kontrolaZnaku(st)) {
      x.nahled = ''; x.sig = ''; x.chybaSrv = '';
      zobrazStav(id);
      return;
    }
    if (x.sig === podpis(id)) return;
    x.casovac = setTimeout(function () { dotaz(id); }, 600);
  }
  function planujVse() {
    Object.keys(E.sloty()).forEach(function (id) { if (!E.jeKopie(id)) planuj(id); });
  }
  function dotaz(id) {
    const st = E.sloty()[id];
    const x = rt(st);
    const sig = podpis(id);
    const poradi = ++x.poradi;
    const foto = E.foto(id);
    const data = { text: st.text, pozadi: st.pozadi };
    if (foto) { data.upload = foto.upload; data.rot = foto.rot; data.vyrez = foto.vyrez; }
    const telo = new URLSearchParams();
    telo.set('data', JSON.stringify({ produktId: P.produktId, rozvrzeni: E.rozvrzeni(), slot: id, data: data, nonce: P.nonce }));
    fetch(C.ajaxNahled, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }, body: telo.toString() })
      .then(function (r) { return r.json().catch(function () { return null; }); })
      .then(function (r) {
        if (poradi !== x.poradi) return; // přišla novější odpověď
        if (r && r.ok) { x.nahled = r.nahled; x.chybaSrv = ''; x.sig = sig; }
        else { x.nahled = ''; x.chybaSrv = (r && r.chyba) ? r.chyba : 'Přesný náhled se nepodařilo vytvořit.'; x.sig = r && r.typ ? sig : ''; }
        zobrazStav(id);
      })
      .catch(function () { /* výpadek spojení: server text stejně zkontroluje při přidání do košíku */ });
  }
  function zobrazStav(id) {
    const st = E.sloty()[id];
    const x = rt(st);
    const chyba = document.getElementById('potisk-' + id + '-text-chyba');
    if (chyba) chyba.textContent = x.chyba || x.chybaSrv;
    const img = document.getElementById('potisk-' + id + '-text-presny');
    const fig = document.getElementById('potisk-' + id + '-text-fig');
    if (img) { if (x.nahled) img.src = x.nahled; }
    if (fig) fig.hidden = !x.nahled;
    obnovTlacitko();
  }

  // --- ovládací prvky pro slot ---
  function zmena(id, plne) {
    const st = E.sloty()[id];
    kontrolaZnaku(st);
    E.uloz();
    if (plne) E.render(); else { vykresliVse(); zobrazStav(id); }
    planuj(id);
  }

  function sekce(s) {
    const id = s.id;
    const st = E.sloty()[id];
    const t = st.text;
    const x = rt(st);
    const p = 'potisk-' + id + '-text';
    const maFoto = !!st.upload;
    const sek = h('div', { class: 'potisk-text-blok' }, h('h4', { class: 'potisk-text-nadpis', text: 'Text (nepovinné)' }));
    for (let i = 0; i < C.maxRadku; i++) {
      const idv = p + '-radek' + i;
      const pocet = h('span', { id: idv + '-pocet', class: 'potisk-text-pocet', text: Array.from(t.radky[i] || '').length + ' / ' + C.maxZnaku });
      const vstup = h('input', {
        type: 'text', id: idv, class: 'potisk-vstup potisk-text-vstup', maxlength: String(C.maxZnaku), autocomplete: 'off', lang: 'cs',
        'aria-describedby': idv + '-pocet ' + p + '-chyba', spellcheck: 'false',
        oninput: function (e) {
          const mel = PT.maText(t);
          t.radky[i] = e.target.value;
          pocet.textContent = Array.from(e.target.value).length + ' / ' + C.maxZnaku;
          zmena(id, PT.maText(t) !== mel); // první / poslední znak mění, co se zobrazuje (náhled, pozadí) → překreslit
        }
      });
      vstup.value = t.radky[i] || '';
      sek.appendChild(h('div', { class: 'potisk-text-radek' },
        h('label', { for: idv, text: 'Text, řádek ' + (i + 1) }), vstup, pocet));
    }
    // písmo (název voleb v daném písmu)
    const sel = h('select', {
      id: p + '-pismo', class: 'potisk-vstup potisk-text-pismo',
      onchange: function (e) { t.pismo = e.target.value; zmena(id, true); }
    }, Object.keys(C.pisma).map(function (k) {
      return h('option', { value: k, selected: t.pismo === k, style: 'font-family:"' + C.pisma[k].rodina + '"', text: C.pisma[k].nazev });
    }));
    sek.appendChild(h('div', { class: 'potisk-text-radek' }, h('label', { for: p + '-pismo', text: 'Písmo' }), sel));
    sek.appendChild(h('p', { class: 'potisk-text-ukazka', 'aria-hidden': 'true', style: 'font-family:"' + C.pisma[t.pismo].rodina + '"', text: 'Nejlepší maminka – Ěščřžýáíé' }));
    // barvy
    sek.appendChild(skupinaBarev('Barva textu', C.barvy, t.barva, 'Barva textu: ', function (hex) { t.barva = hex; zmena(id, true); }, p + '-barva'));
    sek.appendChild(h('div', { class: 'potisk-radek' },
      h('input', { type: 'checkbox', id: p + '-obrys', checked: !!t.obrys, onchange: function (e) { t.obrys = e.target.checked; zmena(id, true); } }),
      h('label', { for: p + '-obrys', text: 'Obrys pro lepší čitelnost' })));
    if (maFoto) {
      sek.appendChild(h('fieldset', { class: 'potisk-pole potisk-text-pozice' },
        h('legend', { text: 'Poloha textu na fotce' }),
        Object.keys(C.pozice).map(function (k) {
          const idr = p + '-pozice-' + k;
          return h('span', { class: 'potisk-text-volba' },
            h('input', { type: 'radio', name: p + '-pozice', id: idr, value: k, checked: t.pozice === k, onchange: function () { t.pozice = k; zmena(id, true); } }),
            h('label', { for: idr, text: C.pozice[k] }));
        })));
    } else if (PT.maText(t)) {
      sek.appendChild(skupinaBarev('Barva pozadí (strana bez fotky)', C.pozadi, st.pozadi, 'Barva pozadí: ', function (hex) { st.pozadi = hex; zmena(id, true); }, p + '-pozadi'));
    }
    sek.appendChild(h('p', { class: 'potisk-chyba potisk-text-chyba', id: p + '-chyba', role: 'alert', text: x.chyba || x.chybaSrv || null }));
    // orientační náhled bez fotky (u fotky je text přímo na výřezu)
    if (!maFoto && PT.maText(t)) {
      sek.appendChild(plochaBezFotky(s, st));
    }
    if (PT.maText(t)) {
      sek.appendChild(h('p', { class: 'potisk-napoveda', id: p + '-varovani', role: 'status', text: x.varovani || null }));
      sek.appendChild(h('p', { class: 'potisk-napoveda', text: 'Náhled v editoru je orientační.' }));
    }
    sek.appendChild(h('figure', { class: 'potisk-text-fig', id: p + '-fig', hidden: !x.nahled },
      h('figcaption', { text: 'Přesný náhled (takto se vytiskne)' }),
      h('img', { id: p + '-presny', class: 'potisk-text-presny', alt: 'Přesný náhled textu na straně ' + id, src: x.nahled || null })));
    return sek;
  }

  function skupinaBarev(popisek, mapa, aktualni, predpona, vyber, idz) {
    return h('fieldset', { class: 'potisk-pole potisk-text-barvy', id: idz },
      h('legend', { text: popisek }),
      Object.keys(mapa).map(function (hex) {
        return h('button', {
          type: 'button', class: 'potisk-barva' + (aktualni === hex ? ' potisk-barva--aktivni' : ''), style: 'background:' + hex,
          'aria-label': predpona + mapa[hex], 'aria-pressed': aktualni === hex ? 'true' : 'false', title: mapa[hex],
          onclick: function () { vyber(hex); }
        });
      }));
  }

  // Čtená kopie textu (strana B při „stejná fotka“)
  function kopieInfo(zdrojId, st) {
    if (!PT.maText(st.text)) return null;
    return h('p', { class: 'potisk-napoveda', text: 'Text jako na straně ' + zdrojId + ': ' + PT.over(st.text).radky.map(function (r) { return '„' + r + '“'; }).join(' / ') });
  }

  function inicializace() {
    PT.nactiPisma().then(function () { pisma = true; vykresliVse(); });
    global.addEventListener('resize', vykresliVse);
  }
  inicializace();

  global.PotiskTextUI = {
    nastav: nastav, reset: reset, sekce: sekce, platno: platno, plochaBezFotky: plochaBezFotky, kopieInfo: kopieInfo,
    vykresliVse: vykresliVse, blokuje: blokuje, obnovTlacitko: obnovTlacitko, planujVse: planujVse, planuj: planuj, rt: rt, kontrolaZnaku: kontrolaZnaku
  };
})(typeof window !== 'undefined' ? window : globalThis);
