/* Potisk – editor fotohrnku (vanilla JS, bez knihoven). Připojuje se do #potisk-editor, konfigurace v window.POTISK. */
(function (global) {
  'use strict';
  const MM_NA_PALEC = 25.4;

  // === UI ===
  const koren = typeof document !== 'undefined' ? document.getElementById('potisk-editor') : null;
  const P = global.POTISK;
  if (!koren || !P) return;
  const G = global.PotiskGeometrie;
  // Plochý výrobek (odznak, podtácek…) nenačítá skripty textu – místo nich prázdná náhrada
  const PT = global.PotiskText || { vychozi: function () { return null; }, maText: function () { return false; }, over: function () { return null; } };
  const TU = global.PotiskTextUI;
  const CT = P.text || null; // nastavení textu na hrnku
  const PS = P.sablona || {};
  const BEZ_TEXTU = PS.text_povolen === false; // šablona bez textu (plochý výrobek, hrnek s vypnutým textem): jen fotka + poznámka pro dílnu
  const PLOCHA = PS.druh === 'plocha'; // jedna fotka na celou plochu, bez textu, s volitelnou poznámkou pro dílnu
  const MAX_KS = P.maxKs > 0 ? P.maxKs : 20;
  const UP = P.uprava || null; // nastavení placené úpravy (ceny jen ze serveru)

  const KLIC = 'potisk:' + P.produktId;
  const PRE = P.predvyplneni || null; // položka z košíku (Upravit / Duplikovat a upravit)
  const VELIKOSTI = PLOCHA && Array.isArray(P.velikosti) ? P.velikosti : []; // povinná volba velikosti (tričko)
  const TEXT_TLACITKA = PRE ? (PRE.rezim === 'upravit' ? 'Uložit změny v košíku' : 'Přidat kopii do košíku') : 'Přidat do košíku';
  const NAZVY_ROZVRZENI = {
    cela: 'Celá plocha',
    panorama: 'Panorama kolem dokola',
    stejna_obe: 'Stejná fotka z obou stran',
    dve_ruzne: 'Dvě různé fotky'
  };
  const SCHEMATA = {
    panorama: '<svg viewBox="0 0 80 36" aria-hidden="true" focusable="false"><rect x="1" y="1" width="78" height="34" rx="3" class="potisk-sch-plocha"/><rect x="1" y="1" width="9" height="34" class="potisk-sch-ucho"/><rect x="70" y="1" width="9" height="34" class="potisk-sch-ucho"/><text x="40" y="22" text-anchor="middle">P</text></svg>',
    stejna_obe: '<svg viewBox="0 0 80 36" aria-hidden="true" focusable="false"><rect x="1" y="1" width="78" height="34" rx="3" class="potisk-sch-podklad"/><rect x="10" y="4" width="26" height="28" class="potisk-sch-plocha"/><rect x="44" y="4" width="26" height="28" class="potisk-sch-plocha"/><text x="23" y="23" text-anchor="middle">A</text><text x="57" y="23" text-anchor="middle">A</text></svg>',
    dve_ruzne: '<svg viewBox="0 0 80 36" aria-hidden="true" focusable="false"><rect x="1" y="1" width="78" height="34" rx="3" class="potisk-sch-podklad"/><rect x="10" y="4" width="26" height="28" class="potisk-sch-plocha"/><rect x="44" y="4" width="26" height="28" class="potisk-sch-plocha potisk-sch-druha"/><text x="23" y="23" text-anchor="middle">A</text><text x="57" y="23" text-anchor="middle">B</text></svg>'
  };

  const stav = {
    rozvrzeni: Object.keys(P.rozvrzeni)[0],
    sloty: {},
    dilna: false,
    prava: false,
    mnozstvi: 1,
    poznamka: '',
    velikost: '',
    uprava: { typ: 'zadna', prani: '' },
    odesilani: false,
    chyba: ''
  };
  let pohledy = []; // zobrazené náhledy výřezu (pro rychlou aktualizaci bez překreslení)

  // --- pomocné funkce ---
  function h(tag, vlastnosti, ...deti) {
    const e = document.createElement(tag);
    Object.keys(vlastnosti || {}).forEach(function (k) {
      const v = vlastnosti[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k === 'html') e.innerHTML = v;
      else if (k.indexOf('on') === 0) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    });
    deti.flat().forEach(function (d) {
      if (d === null || d === undefined || d === false) return;
      e.appendChild(typeof d === 'string' ? document.createTextNode(d) : d);
    });
    return e;
  }

  function cislo(n) {
    return Math.round(n).toLocaleString('cs-CZ').replace(/[\s ]/g, ' ');
  }
  function kc(n) {
    return cislo(n) + ' ' + (P.mena || 'Kč');
  }

  function slotStav(id) {
    if (!stav.sloty[id]) {
      stav.sloty[id] = { upload: null, rot: 0, vyrez: null, nahrava: false, progress: 0, chyba: '', soubor: null, vyprselo: false, xhr: null, nahledKlic: '', nahledPromise: null, uprav: false, text: PT.vychozi(), pozadi: '#ffffff' };
    }
    return stav.sloty[id];
  }
  function sloty() {
    return P.rozvrzeni[stav.rozvrzeni].sloty;
  }
  function potrebneSloty() {
    return sloty().filter(function (s) { return !s.zdroj; });
  }
  function definice(id) {
    return sloty().find(function (s) { return s.id === id; });
  }
  function rozmeryFotky(st) {
    return G.rozmeryPoOtoceni(st.upload.sirka, st.upload.vyska, st.rot);
  }
  function vychozi(id) {
    const st = slotStav(id);
    const r = rozmeryFotky(st);
    st.vyrez = G.vychoziVyrez(r[0], r[1], definice(id));
  }

  // --- ukládání do sessionStorage ---
  function uloz() {
    if (TU) TU.planujVse(); // přesný náhled textu se po změně výřezu obnoví (s odstupem)
    if (PRE) return; // úprava položky z košíku nepřepisuje rozpracovaný stav v sessionStorage
    try {
      const data = { rozvrzeni: stav.rozvrzeni, dilna: stav.dilna, prava: stav.prava, mnozstvi: stav.mnozstvi, poznamka: stav.poznamka, velikost: stav.velikost, uprava: stav.uprava, sloty: {} };
      Object.keys(stav.sloty).forEach(function (id) {
        const s = stav.sloty[id];
        if (s.upload || PT.maText(s.text)) data.sloty[id] = { upload: s.upload, rot: s.rot, vyrez: s.vyrez, uprav: !!s.uprav, text: s.text, pozadi: s.pozadi };
      });
      sessionStorage.setItem(KLIC, JSON.stringify(data));
    } catch (e) { /* úložiště nemusí být dostupné */ }
  }
  function nacti() {
    try {
      const data = PRE ? PRE : JSON.parse(sessionStorage.getItem(KLIC) || 'null');
      if (!data) return;
      if (P.rozvrzeni[data.rozvrzeni]) stav.rozvrzeni = data.rozvrzeni;
      stav.dilna = !!data.dilna;
      stav.prava = PRE ? PRE.rezim === 'upravit' : !!data.prava; // kopii je potřeba potvrdit znovu
      stav.mnozstvi = Math.min(MAX_KS, Math.max(1, parseInt(data.mnozstvi, 10) || 1));
      if (BEZ_TEXTU && typeof data.poznamka === 'string') stav.poznamka = data.poznamka.slice(0, P.poznamkaMax || 500);
      if (VELIKOSTI.length && typeof data.velikost === 'string' && VELIKOSTI.indexOf(data.velikost) >= 0) stav.velikost = data.velikost;
      if (data.uprava && typeof data.uprava.prani === 'string' && povolenaUprava(data.uprava.typ)) {
        stav.uprava = { typ: data.uprava.typ, prani: data.uprava.prani.slice(0, UP.max_prani || 1000) };
      }
      Object.keys(data.sloty || {}).forEach(function (id) {
        const d = data.sloty[id];
        if (!d) return;
        const st = slotStav(id);
        if (d.text && Array.isArray(d.text.radky) && CT) {
          st.text = {
            radky: [String(d.text.radky[0] || ''), String(d.text.radky[1] || '')],
            pozice: CT.pozice[d.text.pozice] ? d.text.pozice : 'uprostred',
            pismo: CT.pisma[d.text.pismo] ? d.text.pismo : 'dejavu',
            barva: CT.barvy[d.text.barva] ? d.text.barva : '#000000',
            obrys: d.text.obrys === true
          };
          if (typeof d.pozadi === 'string' && CT.pozadi[d.pozadi]) st.pozadi = d.pozadi;
          TU.kontrolaZnaku(st);
        }
        if (!d.upload || !d.upload.id || !(d.upload.sirka > 0) || !(d.upload.vyska > 0)) return;
        st.upload = d.upload;
        st.rot = [0, 90, 180, 270].indexOf(d.rot) >= 0 ? d.rot : 0;
        st.vyrez = d.vyrez;
        st.uprav = !!d.uprav;
      });
      // Chybějící nebo neplatný výřez nahradíme výchozím
      Object.keys(stav.sloty).forEach(function (id) {
        const st = stav.sloty[id];
        const def = P.rozvrzeni[stav.rozvrzeni].sloty.find(function (s) { return s.id === id; }) ||
          P.rozvrzeni.dve_ruzne && P.rozvrzeni.dve_ruzne.sloty.find(function (s) { return s.id === id; });
        if (!st.upload || !def) return;
        const r = rozmeryFotky(st);
        if (!st.vyrez || G.overVyrez(st.vyrez, r[0], r[1], def)) st.vyrez = G.vychoziVyrez(r[0], r[1], def);
      });
    } catch (e) { /* poškozená data ignorujeme */ }
  }

  // --- náhled (případně otočený přes canvas) ---
  function nahled(st) {
    const klic = st.upload.id + ':' + st.rot;
    if (st.nahledKlic === klic && st.nahledPromise) return st.nahledPromise;
    st.nahledKlic = klic;
    st.nahledPromise = new Promise(function (ok, chyba) {
      const img = new Image();
      img.onload = function () {
        if (st.rot === 0) { ok(st.upload.nahled); return; }
        try {
          const rad = st.rot * Math.PI / 180;
          const c = document.createElement('canvas');
          const sw = img.naturalWidth;
          const sh = img.naturalHeight;
          const otoceno = st.rot % 180 === 90;
          c.width = otoceno ? sh : sw;
          c.height = otoceno ? sw : sh;
          const ctx = c.getContext('2d');
          ctx.translate(c.width / 2, c.height / 2);
          ctx.rotate(rad);
          ctx.drawImage(img, -sw / 2, -sh / 2);
          c.toBlob(function (b) {
            if (b) ok(URL.createObjectURL(b)); else chyba(new Error('canvas'));
          }, 'image/jpeg', 0.92);
        } catch (e) { chyba(e); }
      };
      img.onerror = function () { chyba(new Error('nacteni')); };
      img.src = st.upload.nahled;
    });
    return st.nahledPromise;
  }

  // --- vykreslení ---
  function render() {
    const aktivni = document.activeElement;
    const idFokus = aktivni && koren.contains(aktivni) ? aktivni.id : '';
    const kurzor = (aktivni && aktivni.selectionStart !== undefined && aktivni.type === 'text') ? [aktivni.selectionStart, aktivni.selectionEnd] : null;
    koren.textContent = '';
    pohledy = [];
    if (TU) TU.reset();
    if (PRE) {
      koren.appendChild(h('div', {
        class: 'potisk-baner', role: 'status',
        text: PRE.rezim === 'upravit' ? 'Upravujete položku z košíku.' : 'Vytváříte kopii – původní položka zůstane v košíku.'
      }));
    }
    koren.appendChild(krokRozvrzeni());
    koren.appendChild(krokFotky());
    if (UP) koren.appendChild(krokUprava());
    koren.appendChild(krokObjednavka());
    if (idFokus) {
      const e = document.getElementById(idFokus);
      if (e) {
        e.focus({ preventScroll: true });
        if (kurzor && e.setSelectionRange) { try { e.setSelectionRange(kurzor[0], kurzor[1]); } catch (x) { /* nic */ } }
      }
    }
    obnovPohledy();
    obnovCenu();
    if (TU) { TU.vykresliVse(); TU.obnovTlacitko(); }
  }

  // Víc rozvržení (hrnek) = výběr karet; jediné rozvržení (plochý výrobek) = jen řádek s popisem a cenou
  function maVyberRozvrzeni() {
    return Object.keys(P.rozvrzeni).length > 1;
  }
  function cisloKroku(n) {
    return (maVyberRozvrzeni() ? n : n - 1) + '. ';
  }

  function krokRozvrzeni() {
    if (!maVyberRozvrzeni()) {
      return h('section', { class: 'potisk-krok potisk-krok--info' },
        PS.popis_vyrobku ? h('p', { class: 'potisk-popis-vyrobku', text: PS.popis_vyrobku + '.' }) : null,
        h('p', { class: 'potisk-cena-radek', id: 'potisk-cena-radek', 'aria-live': 'polite' }),
        P.mnozstevni && P.mnozstevni.text ? h('p', { class: 'potisk-napoveda', text: P.mnozstevni.text }) : null
      );
    }
    const karty = Object.keys(P.rozvrzeni).map(function (k) {
      const id = 'potisk-rozvrzeni-' + k;
      return h('label', { class: 'potisk-karta' + (stav.rozvrzeni === k ? ' potisk-karta--aktivni' : ''), for: id },
        h('input', {
          type: 'radio', name: 'potisk-rozvrzeni', id: id, value: k, checked: stav.rozvrzeni === k,
          onchange: function () { stav.rozvrzeni = k; uloz(); render(); }
        }),
        h('span', { class: 'potisk-karta-obr', html: SCHEMATA[k] || '' }),
        h('span', { class: 'potisk-karta-nazev', text: P.rozvrzeni[k].nazev || NAZVY_ROZVRZENI[k] || k })
      );
    });
    return h('section', { class: 'potisk-krok' },
      h('h2', { class: 'potisk-nadpis', text: '1. Vyberte rozvržení' }),
      h('fieldset', { class: 'potisk-pole' },
        h('legend', { class: 'potisk-skryte', text: 'Rozvržení potisku' }),
        h('div', { class: 'potisk-karty' }, karty)
      ),
      h('p', { class: 'potisk-cena-radek', id: 'potisk-cena-radek', 'aria-live': 'polite' })
    );
  }

  function krokFotky() {
    const sek = h('section', { class: 'potisk-krok' },
      h('h2', { class: 'potisk-nadpis', text: cisloKroku(2) + (BEZ_TEXTU ? 'Nahrajte fotku' : 'Nahrajte fotku nebo napište text') })
    );
    sloty().forEach(function (s) {
      sek.appendChild(s.zdroj ? kopieSlotu(s) : slotNahrani(s));
    });
    return sek;
  }

  // Strana B při „stejná fotka“ – jen čtená kopie strany A
  function kopieSlotu(s) {
    const zdroj = slotStav(s.zdroj);
    const sek = h('div', { class: 'potisk-slot potisk-slot--kopie' }, h('h3', { class: 'potisk-slot-nazev', text: s.nazev }));
    const mamText = PT.maText(zdroj.text);
    if (!zdroj.upload && !mamText) {
      sek.appendChild(h('p', { class: 'potisk-napoveda', text: 'Tato strana bude stejná jako strana ' + s.zdroj + '. Nahrajte nejdřív fotku' + (BEZ_TEXTU ? '' : ' nebo napište text') + ' výše.' }));
      return sek;
    }
    sek.appendChild(h('p', { class: 'potisk-napoveda', text: 'Stejná fotka, výřez i text jako strana ' + s.zdroj + ' (jen pro čtení).' }));
    sek.appendChild(zdroj.upload ? sestavPohled(s, s.zdroj, false) : TU.plochaBezFotky(s, zdroj));
    const info = TU.kopieInfo(s.zdroj, zdroj);
    if (info) sek.appendChild(info);
    return sek;
  }

  function slotNahrani(s) {
    const st = slotStav(s.id);
    const idVstup = 'potisk-' + s.id + '-soubor';
    const idNapoveda = 'potisk-' + s.id + '-napoveda';
    const idChyba = 'potisk-' + s.id + '-chyba';
    const sek = h('div', { class: 'potisk-slot' }, h('h3', { class: 'potisk-slot-nazev', text: PLOCHA ? 'Vaše fotka' : s.nazev }));

    const vstup = h('input', {
      type: 'file', id: idVstup, class: 'potisk-soubor', accept: 'image/jpeg,image/png',
      'aria-describedby': idNapoveda + (st.chyba ? ' ' + idChyba : ''),
      onchange: function (e) {
        const f = e.target.files && e.target.files[0];
        if (f) nahraj(s.id, f);
      }
    });
    sek.appendChild(h('div', { class: 'potisk-nahrani' },
      vstup,
      h('label', { class: 'potisk-tlacitko potisk-tlacitko--druhe', for: idVstup, text: st.upload ? 'Nahradit fotku' : 'Vybrat fotku' }),
      h('p', { class: 'potisk-napoveda', id: idNapoveda },
        'JPEG nebo PNG, max. ' + P.limitMb + ' MB. ',
        h('span', { class: 'potisk-iphone', text: 'iPhone: pokud vám telefon nabídne volbu formátu, zvolte JPEG (Safari obvykle HEIC převede samo).' })
      )
    ));

    if (st.nahrava) {
      sek.appendChild(h('div', { class: 'potisk-prubeh' },
        h('label', { for: 'potisk-' + s.id + '-prog', text: 'Nahrávání…' }),
        h('progress', { id: 'potisk-' + s.id + '-prog', max: '1', value: String(st.progress) })
      ));
    }
    if (st.chyba) {
      sek.appendChild(h('div', { class: 'potisk-chyba', id: idChyba, role: 'alert' },
        h('span', { text: st.chyba }),
        st.soubor ? h('button', {
          type: 'button', class: 'potisk-tlacitko potisk-tlacitko--druhe', id: 'potisk-' + s.id + '-znovu', text: 'Zkusit znovu',
          onclick: function () { nahraj(s.id, st.soubor); }
        }) : null
      ));
    }
    if (st.upload && st.vyprselo) {
      sek.appendChild(h('p', { class: 'potisk-chyba', role: 'alert', text: 'Náhled vypršel – nahrajte fotku znovu' }));
    } else if (st.upload) {
      sek.appendChild(sestavPohled(s, s.id, true));
    }
    if (st.upload) {
      sek.appendChild(h('button', {
        type: 'button', class: 'potisk-tlacitko potisk-tlacitko--druhe potisk-odebrat', id: 'potisk-' + s.id + '-odebrat', text: 'Odebrat fotku',
        onclick: function () { st.upload = null; st.vyrez = null; st.rot = 0; st.uprav = false; st.vyprselo = false; st.nahledKlic = ''; uloz(); render(); }
      }));
    }
    if (TU && CT) sek.appendChild(TU.sekce(s));
    return sek;
  }

  // Editor výřezu pro slot s (zdrojId = slot, ze kterého se bere fotka a výřez)
  function sestavPohled(s, zdrojId, interaktivni) {
    const st = slotStav(zdrojId);
    const ps = P.sablona;
    const img = h('img', { class: 'potisk-obr', alt: '', draggable: 'false' });
    // Plochý výrobek: viditelná plocha je uprostřed desky (okolo zahnutí / spadávka), bezpečný okraj se měří od jejího kraje
    const vw = PLOCHA ? ps.vidit_sirka_mm : s.w;
    const vh = PLOCHA ? ps.vidit_vyska_mm : s.h;
    const okrajX = (((s.w - vw) / 2 + ps.bezpecny_okraj_mm) / s.w) * 100;
    const okrajY = (((s.h - vh) / 2 + ps.bezpecny_okraj_mm) / s.h) * 100;
    const okrajKruh = PLOCHA && ps.tvar === 'kruh';
    const prvky = [img];
    if (PLOCHA && (vw < s.w - 0.001 || vh < s.h - 0.001)) prvky.push(maskaPlochy(s, ps, vw, vh));
    prvky.push(h('div', { class: 'potisk-okraj' + (okrajKruh ? ' potisk-okraj--kruh' : ''), style: 'left:' + okrajX + '%;right:' + okrajX + '%;top:' + okrajY + '%;bottom:' + okrajY + '%', 'aria-hidden': 'true' }));
    if (stav.rozvrzeni === 'panorama') {
      const sirka = (ps.mezera_u_ucha_mm / s.w) * 100;
      ['levy', 'pravy'].forEach(function (strana) {
        prvky.push(h('div', { class: 'potisk-ucho potisk-ucho--' + strana, style: 'width:' + sirka + '%', 'aria-hidden': 'true' },
          h('span', { text: 'pod uchem' })));
      });
    }
    if (TU && CT) prvky.push(TU.platno(s, st, false)); // text přes fotku (orientační)
    const idPlocha = 'potisk-' + s.id + '-plocha';
    const rozbaleno = interaktivni && !!st.uprav;
    const plocha = h('div', {
      class: 'potisk-plocha' + (rozbaleno ? ' potisk-plocha--aktivni' : '') + (okrajKruh ? ' potisk-plocha--kruh' : ''), id: idPlocha,
      style: 'aspect-ratio:' + s.w + ' / ' + s.h + ';--pomer:' + (s.w / s.h),
      tabindex: rozbaleno ? '0' : null,
      role: rozbaleno ? 'group' : 'img',
      'aria-label': 'Výřez fotky – ' + s.nazev + (rozbaleno ? '. Šipkami posouvejte, plus a mínus mění přiblížení.' : '')
    }, prvky);

    const kval = h('p', { class: 'potisk-kvalita', id: 'potisk-' + s.id + '-kvalita', role: 'status' });
    const doporuceni = h('span', { class: 'potisk-doporuceni', id: 'potisk-' + s.id + '-doporuceni', role: 'status' });
    const pohled = { slot: s, zdroj: zdrojId, img: img, kval: kval, doporuceni: doporuceni, posledniKvalita: '' };
    pohledy.push(pohled);

    // Načtení náhledu; při chybě označíme jen tento slot
    nahled(st).then(function (url) {
      img.src = url;
    }, function () {
      if (!st.vyprselo) { st.vyprselo = true; render(); }
    });

    const obal = h('div', { class: 'potisk-orez' }, plocha);
    if (interaktivni) {
      // Úpravy výřezu jsou ve výchozím stavu sbalené (výsledek se zobrazí hned, s výchozím výřezem na střed)
      const idOvl = 'potisk-' + s.id + '-ovladani';
      obal.appendChild(h('div', { class: 'potisk-uprava' },
        h('button', {
          type: 'button', id: 'potisk-' + s.id + '-uprava', class: 'potisk-tlacitko potisk-tlacitko--druhe',
          'aria-expanded': st.uprav ? 'true' : 'false', 'aria-controls': idOvl,
          text: st.uprav ? 'Skrýt úpravy' : 'Upravit výřez',
          onclick: function () { st.uprav = !st.uprav; uloz(); render(); }
        }),
        doporuceni
      ));
      if (rozbaleno) {
        pripojInterakci(plocha, s, zdrojId);
        const ovl = ovladani(s, zdrojId);
        ovl.id = idOvl;
        obal.appendChild(ovl);
      }
    }
    obal.appendChild(kval);
    if (rozbaleno) {
      obal.appendChild(h('p', { class: 'potisk-legenda', text: PLOCHA ? legendaPlochy(ps, vw, vh, s) : 'Co je za čárkovanou čárou, může se při výrobě oříznout.' + (stav.rozvrzeni === 'panorama' ? ' Červené okraje zakryje ucho hrnku.' : '') }));
      if (!global.matchMedia || global.matchMedia('(hover: hover) and (pointer: fine)').matches) {
        obal.appendChild(h('p', { class: 'potisk-tip', text: 'Tip: klikněte do fotky a kolečkem myši ji přiblížíte. Fotku posunete tažením.' }));
      }
    }
    return obal;
  }

  // Ztmavení mimo viditelnou plochu plochého výrobku (kruh / zaoblený obdélník / obdélník) se štítkem
  function maskaPlochy(s, ps, vw, vh) {
    const ox = ((s.w - vw) / 2 / s.w) * 100;
    const oy = ((s.h - vh) / 2 / s.h) * 100;
    let radius = '';
    if (ps.tvar === 'kruh') radius = 'border-radius:50%;';
    else if (ps.tvar === 'zaobleny' && ps.zaobleni_mm > 0) radius = 'border-radius:' + (ps.zaobleni_mm / vw * 100) + '% / ' + (ps.zaobleni_mm / vh * 100) + '%;';
    const maska = h('div', {
      class: 'potisk-maska', 'aria-hidden': 'true',
      style: 'left:' + ox + '%;top:' + oy + '%;width:' + (vw / s.w * 100) + '%;height:' + (vh / s.h * 100) + '%;' + radius
    });
    // štítek jen tam, kde je dost místa (u spadávky 1 mm je vysvětlení v legendě pod náhledem)
    if (oy >= 4) {
      maska.appendChild(h('span', { class: 'potisk-maska-popis', style: 'bottom:100%;height:' + oy / (vh / s.h * 100) * 100 + '%', text: ps.tvar === 'kruh' ? 'Tento okraj se zahne dozadu' : 'Spadávka – oříznuto' }));
    }
    return maska;
  }
  function legendaPlochy(ps, vw, vh, s) {
    const mimo = vw < s.w - 0.001 || vh < s.h - 0.001;
    const veta = ps.tvar === 'kruh'
      ? 'Ztmavený okraj se zahne dozadu a nebude vidět.'
      : 'Ztmavený okraj je spadávka – při výrobě se ořízne.';
    return (mimo ? veta + ' ' : '') + 'Co je za čárkovanou čárou, může se při výrobě oříznout nebo zakrýt.';
  }

  function tlacitko(id, text, popisek, akce, trida) {
    return h('button', { type: 'button', id: id, class: 'potisk-tlacitko potisk-tlacitko--ovladac' + (trida ? ' ' + trida : ''), 'aria-label': popisek, title: popisek, onclick: akce, text: text });
  }

  function ovladani(s, id) {
    const p = 'potisk-' + id + '-';
    return h('div', { class: 'potisk-ovladani' },
      h('div', { class: 'potisk-skupina', role: 'group', 'aria-label': 'Přiblížení' },
        tlacitko(p + 'plus', '+', 'Přiblížit', function () { zmenaZoom(id, 1.2); }),
        tlacitko(p + 'minus', '−', 'Oddálit', function () { zmenaZoom(id, 1 / 1.2); })
      ),
      h('div', { class: 'potisk-skupina', role: 'group', 'aria-label': 'Posun fotky' },
        tlacitko(p + 'vlevo', '←', 'Posunout fotku doleva', function () { zmenaPosun(id, -1, 0); }),
        tlacitko(p + 'nahoru', '↑', 'Posunout fotku nahoru', function () { zmenaPosun(id, 0, -1); }),
        tlacitko(p + 'dolu', '↓', 'Posunout fotku dolů', function () { zmenaPosun(id, 0, 1); }),
        tlacitko(p + 'vpravo', '→', 'Posunout fotku doprava', function () { zmenaPosun(id, 1, 0); })
      ),
      h('div', { class: 'potisk-skupina potisk-skupina--siroka' },
        h('button', { type: 'button', id: p + 'otocit', class: 'potisk-tlacitko potisk-tlacitko--druhe', text: 'Otočit o 90°', onclick: function () { otoc(id); } }),
        h('button', { type: 'button', id: p + 'obnovit', class: 'potisk-tlacitko potisk-tlacitko--druhe', text: 'Obnovit výchozí výřez', onclick: function () { vychozi(id); obnovPohledy(); uloz(); } })
      )
    );
  }

  // --- změny výřezu ---
  function zmenaZoom(id, faktor, fx, fy) {
    const st = slotStav(id);
    const r = rozmeryFotky(st);
    st.vyrez = G.zoomVyrez(st.vyrez, faktor, fx === undefined ? 0.5 : fx, fy === undefined ? 0.5 : fy, r[0], r[1], definice(id));
    obnovPohledy();
    uloz();
  }
  function zmenaPosun(id, dx, dy) {
    const st = slotStav(id);
    const r = rozmeryFotky(st);
    // Obraz se pohybuje ve směru šipky → výřez opačně
    st.vyrez = G.posunVyrez(st.vyrez, -dx * 0.05, -dy * 0.05, r[0], r[1], definice(id));
    obnovPohledy();
    uloz();
  }
  function otoc(id) {
    const st = slotStav(id);
    st.rot = (st.rot + 90) % 360;
    vychozi(id);
    uloz();
    render();
  }

  // Kolečko zoomuje jen v „zaměřené“ ploše (po kliknutí) nebo s Ctrl; klik mimo ji zruší
  let zamerena = null;
  function zamer(plocha) {
    if (zamerena && zamerena !== plocha) zamerena.classList.remove('potisk-plocha--zamerena');
    zamerena = plocha;
    if (plocha) plocha.classList.add('potisk-plocha--zamerena');
  }
  document.addEventListener('pointerdown', function (e) {
    if (zamerena && !zamerena.contains(e.target)) { zamerena.classList.remove('potisk-plocha--zamerena'); zamerena = null; }
  }, true);

  // Táhnutí, pinch a kolečko
  function pripojInterakci(plocha, s, id) {
    const ukazatele = new Map();
    let predchoziVzdalenost = 0;
    let predchoziStred = null;
    let casovac = null;

    function stred() {
      const b = Array.from(ukazatele.values());
      return { x: (b[0].x + b[1].x) / 2, y: (b[0].y + b[1].y) / 2 };
    }
    function vzdalenost() {
      const b = Array.from(ukazatele.values());
      return Math.hypot(b[0].x - b[1].x, b[0].y - b[1].y);
    }
    function pohyb(dxPx, dyPx, rect) {
      const st = slotStav(id);
      const r = rozmeryFotky(st);
      st.vyrez = G.posunVyrez(st.vyrez, -dxPx / rect.width, -dyPx / rect.height, r[0], r[1], s);
    }

    plocha.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      zamer(plocha);
      try { plocha.setPointerCapture(e.pointerId); } catch (x) { /* ignorujeme */ }
      ukazatele.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (ukazatele.size === 2) {
        predchoziVzdalenost = vzdalenost();
        predchoziStred = stred();
      }
      plocha.classList.add('potisk-plocha--tahne');
    });
    plocha.addEventListener('pointermove', function (e) {
      if (!ukazatele.has(e.pointerId)) return;
      const rect = plocha.getBoundingClientRect();
      const st = slotStav(id);
      const r = rozmeryFotky(st);
      if (ukazatele.size === 1) {
        const p = ukazatele.get(e.pointerId);
        pohyb(e.clientX - p.x, e.clientY - p.y, rect);
        ukazatele.set(e.pointerId, { x: e.clientX, y: e.clientY });
      } else if (ukazatele.size === 2) {
        ukazatele.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const d = vzdalenost();
        const c = stred();
        if (predchoziVzdalenost > 0 && d > 0) {
          const fx = Math.min(1, Math.max(0, (c.x - rect.left) / rect.width));
          const fy = Math.min(1, Math.max(0, (c.y - rect.top) / rect.height));
          st.vyrez = G.zoomVyrez(st.vyrez, d / predchoziVzdalenost, fx, fy, r[0], r[1], s);
        }
        if (predchoziStred) pohyb(c.x - predchoziStred.x, c.y - predchoziStred.y, rect);
        predchoziVzdalenost = d;
        predchoziStred = c;
      }
      obnovPohledy();
    });
    function konec(e) {
      if (!ukazatele.has(e.pointerId)) return;
      ukazatele.delete(e.pointerId);
      predchoziVzdalenost = 0;
      predchoziStred = null;
      if (ukazatele.size === 1) {
        // po zvednutí jednoho prstu pokračuje posun druhým, bez skoku
        const zb = Array.from(ukazatele.values())[0];
        ukazatele.set(Array.from(ukazatele.keys())[0], zb);
      }
      if (!ukazatele.size) { plocha.classList.remove('potisk-plocha--tahne'); uloz(); }
    }
    plocha.addEventListener('pointerup', konec);
    plocha.addEventListener('pointercancel', konec);

    plocha.addEventListener('wheel', function (e) {
      // Bez kliknutí do plochy (a bez Ctrl) se stránka posouvá normálně
      if (zamerena !== plocha && !e.ctrlKey) return;
      e.preventDefault();
      const rect = plocha.getBoundingClientRect();
      const fx = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      const fy = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
      const st = slotStav(id);
      const r = rozmeryFotky(st);
      st.vyrez = G.zoomVyrez(st.vyrez, e.deltaY < 0 ? 1.1 : 1 / 1.1, fx, fy, r[0], r[1], s);
      obnovPohledy();
      clearTimeout(casovac);
      casovac = setTimeout(uloz, 300);
    }, { passive: false });

    plocha.addEventListener('keydown', function (e) {
      const mapa = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      if (mapa[e.key]) { e.preventDefault(); zmenaPosun(id, mapa[e.key][0], mapa[e.key][1]); }
      else if (e.key === '+' || e.key === '=') { e.preventDefault(); zmenaZoom(id, 1.2); }
      else if (e.key === '-' || e.key === '_') { e.preventDefault(); zmenaZoom(id, 1 / 1.2); }
    });
  }

  // Přepočet polohy obrázku a kvality ve všech zobrazených výřezech
  function obnovPohledy() {
    pohledy.forEach(function (p) {
      const st = slotStav(p.zdroj);
      if (!st.upload || !st.vyrez) return;
      const v = st.vyrez;
      p.img.style.width = (100 / v.w) + '%';
      p.img.style.height = (100 / v.h) + '%';
      p.img.style.left = (-v.x / v.w * 100) + '%';
      p.img.style.top = (-v.y / v.h * 100) + '%';

      const r = rozmeryFotky(st);
      const ppi = G.efektivniPpi(v, r[0], p.slot);
      const trida = G.urciKvalitu(ppi, P.sablona.ppi);
      const texty = {
        dobra: 'Kvalita dobrá',
        nizsi: 'Mírně nižší kvalita',
        nizka: 'Nízká kvalita – výtisk bude rozmazaný. Nahrajte prosím větší originál, nebo zaškrtněte kontrolu dílnou'
      };
      const idealW = p.slot.w / MM_NA_PALEC * P.sablona.ppi;
      const idealH = p.slot.h / MM_NA_PALEC * P.sablona.ppi;
      const text = texty[trida] + '. Fotka má v tomto výřezu přibližně ' + cislo(v.w * r[0]) + ' × ' + cislo(v.h * r[1]) +
        ' px, ideální je ' + cislo(idealW) + ' × ' + cislo(idealH) + ' px.';
      // Doporučení zkontrolovat výřez: červená kvalita, nebo na výšku vyfocená fotka v panoramatu (poměr stran > 2×)
      const pomerFotky = r[0] / r[1];
      const pomerSlotu = p.slot.w / p.slot.h;
      const nesoulad = stav.rozvrzeni === 'panorama' && Math.max(pomerFotky / pomerSlotu, pomerSlotu / pomerFotky) > 2;
      if (p.doporuceni) p.doporuceni.textContent = (trida === 'nizka' || nesoulad) ? 'Doporučujeme zkontrolovat výřez' : '';
      if (text !== p.posledniKvalita) {
        p.posledniKvalita = text;
        p.kval.textContent = text;
        p.kval.className = 'potisk-kvalita potisk-kvalita--' + trida;
      }
    });
  }

  // --- nahrávání ---
  function zkontrolujSoubor(f) {
    const jmeno = (f.name || '').toLowerCase();
    if (/\.(heic|heif)$/.test(jmeno) || /heic|heif/.test(f.type || '')) {
      return 'Formát HEIC tento web nepřijímá. V telefonu zvolte JPEG (iPhone: Nastavení › Fotoaparát › Formáty › Nejkompatibilnější) a zkuste to znovu.';
    }
    const znamyTyp = !!f.type;
    if (znamyTyp && f.type !== 'image/jpeg' && f.type !== 'image/png') {
      return 'Tento formát nelze použít. Nahrajte prosím fotku ve formátu JPEG nebo PNG.';
    }
    if (!znamyTyp && !/\.(jpe?g|png)$/.test(jmeno)) {
      return 'Nepoznáváme formát souboru. Nahrajte prosím fotku ve formátu JPEG nebo PNG.';
    }
    if (f.size > P.limitMb * 1024 * 1024) {
      return 'Soubor je příliš velký (' + (f.size / 1048576).toFixed(1).replace('.', ',') + ' MB). Maximum je ' + P.limitMb + ' MB.';
    }
    if (f.size === 0) return 'Soubor je prázdný.';
    return '';
  }

  function nahraj(id, soubor) {
    const st = slotStav(id);
    if (st.xhr) { try { st.xhr.abort(); } catch (e) { /* nic */ } }
    st.soubor = soubor;
    st.chyba = zkontrolujSoubor(soubor);
    if (st.chyba) { st.nahrava = false; render(); return; }
    st.nahrava = true;
    st.progress = 0;
    render();

    const xhr = new XMLHttpRequest();
    st.xhr = xhr;
    const fd = new FormData();
    fd.append('soubor', soubor);
    fd.append('nonce', P.nonce);
    xhr.open('POST', P.ajaxNahrat);
    xhr.upload.onprogress = function (e) {
      if (!e.lengthComputable) return;
      st.progress = e.loaded / e.total;
      const el = document.getElementById('potisk-' + id + '-prog');
      if (el) el.value = st.progress;
    };
    function selhani(zprava) {
      if (st.xhr !== xhr) return;
      st.xhr = null;
      st.nahrava = false;
      st.chyba = zprava;
      render();
    }
    xhr.onload = function () {
      if (st.xhr !== xhr) return;
      let r = null;
      try { r = JSON.parse(xhr.responseText); } catch (e) { r = null; }
      if (xhr.status >= 200 && xhr.status < 300 && r && r.ok && r.id && r.nahled) {
        st.xhr = null;
        st.nahrava = false;
        st.chyba = '';
        st.vyprselo = false;
        st.upload = { id: r.id, sirka: r.sirka, vyska: r.vyska, nahled: r.nahled };
        st.rot = 0;
        st.uprav = false;
        st.nahledKlic = '';
        vychozi(id);
        uloz();
        render();
      } else {
        selhani(r && r.chyba ? r.chyba : 'Nahrání se nepovedlo (chyba serveru ' + xhr.status + '). Zkuste to prosím znovu.');
      }
    };
    xhr.onerror = function () { selhani('Nahrání se nepodařilo – zkontrolujte připojení k internetu a zkuste to znovu.'); };
    xhr.ontimeout = function () { selhani('Nahrávání trvalo příliš dlouho. Zkuste to prosím znovu.'); };
    xhr.onabort = function () { /* nahrazeno novým nahráváním */ };
    xhr.send(fd);
  }

  // --- placená úprava fotky ---
  function povolenaUprava(typ) {
    return !!UP && (typ === 'drobna' || (typ === 'narocna' && !!UP.narocna));
  }
  function cenaUpravy() {
    return (UP && stav.uprava.typ === 'drobna') ? UP.cena_drobna : 0;
  }
  function koloText(n) {
    return n + ' ' + (n === 1 ? 'kolo' : (n >= 2 && n <= 4 ? 'kola' : 'kol'));
  }

  function krokUprava() {
    const u = stav.uprava;
    const max = UP.max_prani || 1000;
    function volba(typ, popis, poznamka) {
      const id = 'potisk-uprava-' + typ;
      return h('div', { class: 'potisk-radek potisk-radek--volba' },
        h('input', {
          type: 'radio', name: 'potisk-uprava', id: id, value: typ, checked: u.typ === typ,
          onchange: function () { u.typ = typ; uloz(); render(); }
        }),
        h('label', { for: id }, h('span', { text: popis }), poznamka ? h('small', { class: 'potisk-napoveda potisk-uprava-popis', text: poznamka }) : null)
      );
    }
    const sek = h('section', { class: 'potisk-krok potisk-uprava-blok' },
      h('h2', { class: 'potisk-nadpis', text: 'Úprava fotky (placená služba)' }),
      h('fieldset', { class: 'potisk-pole' },
        h('legend', { class: 'potisk-skryte', text: 'Úprava fotky' }),
        volba('zadna', 'Bez úprav'),
        volba('drobna', 'Drobná úprava (+' + kc(UP.cena_drobna) + ')', UP.popis_drobna),
        UP.narocna ? volba('narocna', 'Náročnější úprava – cenu vám nejdřív pošleme ke schválení') : null
      )
    );
    if (u.typ === 'zadna') return sek;
    const idPrani = 'potisk-uprava-prani';
    const pocet = h('span', { id: 'potisk-uprava-pocet', class: 'potisk-uprava-pocet', text: u.prani.length + ' / ' + max });
    const prani = h('textarea', {
      id: idPrani, class: 'potisk-vstup potisk-uprava-text', rows: '4', maxlength: String(max), required: true, 'aria-required': 'true',
      'aria-describedby': 'potisk-uprava-pocet potisk-uprava-box', placeholder: 'Např. rozjasnit fotku, odstranit cizí osobu v pozadí…',
      oninput: function (e) {
        u.prani = e.target.value.slice(0, max);
        pocet.textContent = u.prani.length + ' / ' + max;
        uloz();
      }
    });
    prani.value = u.prani;
    let box;
    if (u.typ === 'drobna') {
      box = 'Úprava fotky je placená služba. Drobná úprava stojí ' + kc(UP.cena_drobna) + ' a je v ní ' + koloText(UP.kola) +
        ' změn; každé další kolo ' + kc(UP.cena_kola) + '. Před výrobou vám pošleme náhled ke schválení.';
    } else {
      box = 'Úprava fotky je placená služba. Nic neplatíte, dokud cenu neodsouhlasíte. Cenu vám pošleme e-mailem do ' +
        (UP.lhuta_dny === 1 ? '1 pracovního dne' : UP.lhuta_dny + ' pracovních dnů') + '.';
    }
    sek.appendChild(h('div', { class: 'potisk-uprava-detail' },
      h('label', { for: idPrani, class: 'potisk-uprava-otazka', text: 'Co máme upravit?' }),
      prani,
      h('p', { class: 'potisk-napoveda' }, pocet),
      h('div', { class: 'potisk-upozorneni', id: 'potisk-uprava-box', role: 'note', text: box })
    ));
    return sek;
  }

  // --- objednávka ---
  function obnovCenu() {
    const r = document.getElementById('potisk-cena-radek');
    const c = document.getElementById('potisk-cena-celkem');
    // množstevní cena (plochý výrobek): od prahu platí nižší cena; v košíku se počítají všechny kusy výrobku dohromady
    const zaklad = (P.mnozstevni && stav.mnozstvi >= P.mnozstevni.od) ? Math.min(P.cena, P.mnozstevni.cena) : P.cena;
    const jednotka = zaklad + cenaUpravy();
    const text = cenaUpravy()
      ? kc(zaklad) + ' + úprava fotky ' + kc(cenaUpravy()) + ' = ' + kc(jednotka) + ' × ' + stav.mnozstvi + ' ks = ' + kc(jednotka * stav.mnozstvi)
      : kc(zaklad) + ' × ' + stav.mnozstvi + ' ks = ' + kc(zaklad * stav.mnozstvi);
    const dodatek = (UP && stav.uprava.typ === 'narocna') ? ' (náročnější úpravu zaplatíte zvlášť až po odsouhlasení ceny)' : '';
    if (r) r.textContent = 'Cena: ' + text + dodatek;
    if (c) c.textContent = kc(jednotka * stav.mnozstvi);
  }

  function krokObjednavka() {
    const idPrava = 'potisk-prava';
    const idChyba = 'potisk-chyba-kosik';
    const tlacitkoKosik = h('button', {
      type: 'submit', id: 'potisk-kosik', class: 'potisk-tlacitko potisk-tlacitko--hlavni',
      disabled: stav.odesilani || !!(TU && TU.blokuje()), text: stav.odesilani ? 'Ukládám…' : TEXT_TLACITKA
    });
    const mnoz = h('input', {
      type: 'number', id: 'potisk-mnozstvi', class: 'potisk-vstup', min: '1', max: String(MAX_KS), step: '1', inputmode: 'numeric', value: String(stav.mnozstvi),
      oninput: function (e) {
        const n = parseInt(e.target.value, 10);
        if (n >= 1 && n <= MAX_KS) { stav.mnozstvi = n; obnovCenu(); uloz(); }
      },
      onchange: function (e) {
        const n = Math.min(MAX_KS, Math.max(1, parseInt(e.target.value, 10) || 1));
        stav.mnozstvi = n;
        e.target.value = String(n);
        obnovCenu();
        uloz();
      }
    });
    return h('form', { class: 'potisk-krok', novalidate: 'novalidate', onsubmit: function (e) { e.preventDefault(); odesli(); } },
      h('h2', { class: 'potisk-nadpis', text: cisloKroku(3) + 'Dokončení' }),
      VELIKOSTI.length ? poleVelikosti() : null,
      BEZ_TEXTU ? poleKPoznamce() : null,
      h('div', { class: 'potisk-radek' },
        h('input', { type: 'checkbox', id: 'potisk-dilna', checked: stav.dilna, onchange: function (e) { stav.dilna = e.target.checked; uloz(); } }),
        h('label', { for: 'potisk-dilna', text: 'Ořez prosím připravte v dílně' })
      ),
      h('div', { class: 'potisk-radek' },
        h('input', { type: 'checkbox', id: idPrava, required: true, 'aria-required': 'true', 'aria-describedby': idChyba, checked: stav.prava, onchange: function (e) { stav.prava = e.target.checked; uloz(); } }),
        h('label', { for: idPrava, text: P.textPrava })
      ),
      h('div', { class: 'potisk-radek potisk-radek--mnozstvi' },
        h('label', { for: 'potisk-mnozstvi', text: 'Množství (ks)' }),
        mnoz
      ),
      h('p', { class: 'potisk-cena-celkem' }, 'Celkem: ', h('strong', { id: 'potisk-cena-celkem' })),
      tlacitkoKosik,
      h('p', { class: 'potisk-chyba potisk-chyba--kosik', id: idChyba, role: 'alert', text: stav.chyba || null }),
      h('p', { class: 'potisk-napoveda', text: 'Před výrobou vám pošleme náhled ke schválení.' })
    );
  }

  // Povinná volba velikosti (jen produkty, které mají seznam velikostí)
  function poleVelikosti() {
    const sel = h('select', {
      id: 'potisk-velikost', class: 'potisk-vstup potisk-velikost', required: true, 'aria-required': 'true',
      onchange: function (e) { stav.velikost = e.target.value; uloz(); }
    }, h('option', { value: '', text: 'Vyberte velikost' }),
      VELIKOSTI.map(function (v) { return h('option', { value: v, text: v }); }));
    sel.value = stav.velikost;
    return h('div', { class: 'potisk-radek potisk-radek--velikost' },
      h('label', { for: 'potisk-velikost', text: 'Velikost' }),
      sel
    );
  }

  // Volitelná poznámka pro dílnu (plochý výrobek): nápis, který majitel doplní ručně, nebo přání k úpravě fotky
  function poleKPoznamce() {
    const max = P.poznamkaMax || 500;
    const pocet = h('span', { id: 'potisk-poznamka-pocet', class: 'potisk-text-pocet', text: stav.poznamka.length + ' / ' + max });
    const pole = h('textarea', {
      id: 'potisk-poznamka', class: 'potisk-vstup potisk-poznamka', rows: '3', maxlength: String(max), 'aria-describedby': 'potisk-poznamka-pocet',
      placeholder: 'Např. nápis „Pro babičku“ pod fotku, nebo jak upravit fotku',
      oninput: function (e) {
        stav.poznamka = e.target.value.slice(0, max);
        pocet.textContent = stav.poznamka.length + ' / ' + max;
        uloz();
      }
    });
    pole.value = stav.poznamka;
    return h('div', { class: 'potisk-radek potisk-radek--poznamka' },
      h('label', { for: 'potisk-poznamka', text: 'Poznámka pro dílnu (nepovinné) – např. nápis, který chcete doplnit, nebo jak upravit fotku' }),
      pole,
      h('p', { class: 'potisk-napoveda' }, pocet, ' Nápis do náhledu zatím nepíšeme – doplní ho dílna a pošle vám návrh ke schválení.')
    );
  }

  function zobrazChybu(text, idPole) {
    stav.chyba = text;
    const e = document.getElementById('potisk-chyba-kosik');
    if (e) e.textContent = text;
    if (idPole) {
      const p = document.getElementById(idPole);
      if (p && p.focus) p.focus();
    }
  }

  function odesli() {
    if (stav.odesilani) return;
    const nutne = potrebneSloty();
    for (let i = 0; i < nutne.length; i++) {
      const st = slotStav(nutne[i].id);
      if (st.nahrava) { zobrazChybu('Počkejte prosím, než se fotka nahraje.'); return; }
      if ((st.upload && st.vyprselo) || (!st.upload && !PT.maText(st.text))) {
        zobrazChybu(BEZ_TEXTU ? 'Nahrajte prosím fotku.' : 'Nahrajte prosím fotku nebo napište text: ' + nutne[i].nazev + '.', 'potisk-' + nutne[i].id + '-soubor');
        return;
      }
    }
    if (VELIKOSTI.length && VELIKOSTI.indexOf(stav.velikost) < 0) { zobrazChybu('Vyberte prosím velikost.', 'potisk-velikost'); return; }
    const textChyba = TU ? TU.blokuje() : '';
    if (textChyba) { zobrazChybu(textChyba); return; }
    if (UP && stav.uprava.typ !== 'zadna' && !stav.uprava.prani.trim()) {
      zobrazChybu('Napište prosím, co máme na fotce upravit (nebo zvolte „Bez úprav“).', 'potisk-uprava-prani');
      return;
    }
    if (!stav.prava) { zobrazChybu('Pro pokračování potvrďte prosím právo k použití fotografie.', 'potisk-prava'); return; }

    const data = { produktId: P.produktId, rozvrzeni: stav.rozvrzeni, sloty: {}, dilnaOrizne: stav.dilna, potvrzeniPrav: true, mnozstvi: stav.mnozstvi };
    if (BEZ_TEXTU) data.poznamka = stav.poznamka.trim();
    if (VELIKOSTI.length) data.velikost = stav.velikost;
    // Typ a přání; cenu server bere ze svého nastavení
    data.uprava = (UP && stav.uprava.typ !== 'zadna') ? { typ: stav.uprava.typ, prani: stav.uprava.prani.trim() } : { typ: 'zadna', prani: '' };
    sloty().forEach(function (s) {
      const st = slotStav(s.zdroj || s.id);
      const polozka = {};
      if (st.upload) {
        polozka.upload = st.upload.id;
        polozka.rot = st.rot;
        const r = rozmeryFotky(st);
        const v0 = G.vychoziVyrez(r[0], r[1], s);
        const stejne = Math.abs(st.vyrez.x - v0.x) < 0.002 && Math.abs(st.vyrez.y - v0.y) < 0.002 &&
          Math.abs(st.vyrez.w - v0.w) < 0.002 && Math.abs(st.vyrez.h - v0.h) < 0.002;
        polozka.upraveno = st.rot !== 0 || !stejne; // jen příznak (statistika bez osobních údajů)
        if (!stav.dilna) polozka.vyrez = { x: st.vyrez.x, y: st.vyrez.y, w: st.vyrez.w, h: st.vyrez.h };
      }
      if (PT.maText(st.text)) {
        polozka.text = { radky: PT.over(st.text).radky, pozice: st.text.pozice, pismo: st.text.pismo, barva: st.text.barva, obrys: !!st.text.obrys };
        if (!st.upload) polozka.pozadi = st.pozadi;
      }
      data.sloty[s.id] = polozka;
    });

    if (PRE && PRE.rezim === 'upravit') data.nahraditKlic = PRE.klic; // server nahradí tento řádek košíku
    stav.odesilani = true;
    stav.chyba = '';
    const tl = document.getElementById('potisk-kosik');
    if (tl) { tl.disabled = true; tl.textContent = 'Ukládám…'; }
    const e0 = document.getElementById('potisk-chyba-kosik');
    if (e0) e0.textContent = '';

    function konecChyba(zprava) {
      stav.odesilani = false;
      const t = document.getElementById('potisk-kosik');
      if (t) { t.disabled = false; t.textContent = TEXT_TLACITKA; }
      zobrazChybu(zprava);
    }
    const telo = new URLSearchParams();
    telo.set('data', JSON.stringify(data));
    telo.set('nonce', P.nonce);
    fetch(P.ajaxKosik, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body: telo.toString()
    }).then(function (res) {
      return res.json().catch(function () { return null; });
    }).then(function (r) {
      if (r && r.ok) {
        window.location.href = r.kosikUrl || P.kosikUrl;
      } else {
        konecChyba(r && r.chyba ? r.chyba : 'Přidání do košíku se nepovedlo. Zkuste to prosím znovu.');
      }
    }).catch(function () {
      konecChyba('Spojení se serverem se nepodařilo. Zkontrolujte připojení a zkuste to znovu.');
    });
  }

  if (TU && CT) {
    TU.nastav({
      sloty: function () { return stav.sloty; },
      rozvrzeni: function () { return stav.rozvrzeni; },
      uloz: uloz,
      render: render,
      odesilani: function () { return stav.odesilani; },
      jeKopie: function (id) { const d = definice(id); return !d || !!d.zdroj; },
      foto: function (id) {
        const st = slotStav(id);
        return (st.upload && st.vyrez && !st.vyprselo) ? { upload: st.upload.id, rot: st.rot, vyrez: st.vyrez } : null;
      }
    });
  }
  nacti();
  render();
  if (TU) TU.planujVse();
})(typeof window !== 'undefined' ? window : globalThis);
