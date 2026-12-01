// Vlastní zadání: nahrání 1–3 obrázků stávajícím koncovým bodem (potisk_nahrat) a hlídání formuláře.
// Server vše znovu ověří; tento skript jen zpříjemňuje práci (bez editoru hrnků).
(function () {
  'use strict';
  var box = document.getElementById('potisk-zadani');
  if (!box) { return; }
  var input = document.getElementById('potisk-zadani-soubor');
  var seznam = box.querySelector('.potisk-zadani-seznam');
  var stav = box.querySelector('.potisk-zadani-stav');
  var bez = box.querySelector('input[name="potisk_zadani_bez"]');
  var souhlas = box.querySelector('.potisk-zadani-souhlas');
  var form = box.closest('form');
  var max = parseInt(box.getAttribute('data-max'), 10) || 3;
  var limit = (parseInt(box.getAttribute('data-limit-mb'), 10) || 25) * 1048576;
  var bezi = 0;

  function pocet() { return seznam.querySelectorAll('li').length; }
  function zprava(t) { stav.textContent = t || ''; }
  function obnov() {
    var ma = seznam.querySelectorAll('input[name="potisk_zadani_soubor[]"]').length > 0;
    if (souhlas) { souhlas.style.display = (ma && !bez.checked) ? '' : 'none'; }
    input.disabled = bez.checked || pocet() >= max;
  }

  function polozka(nazev) {
    var li = document.createElement('li');
    li.className = 'potisk-zadani-polozka';
    li.textContent = nazev + ' – nahrávám…';
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'potisk-zadani-odebrat';
    b.textContent = 'Odebrat';
    b.addEventListener('click', function () { li.remove(); obnov(); });
    li.appendChild(b);
    seznam.appendChild(li);
    return li;
  }

  function nahraj(soubor) {
    var li = polozka(soubor.name);
    if (['image/jpeg', 'image/png'].indexOf(soubor.type) < 0) { li.firstChild.nodeValue = soubor.name + ' – jen JPEG nebo PNG.'; return; }
    if (soubor.size > limit) { li.firstChild.nodeValue = soubor.name + ' – soubor je příliš velký.'; return; }
    var fd = new FormData();
    fd.append('nonce', box.getAttribute('data-nonce'));
    fd.append('soubor', soubor);
    bezi++;
    fetch(box.getAttribute('data-ajax'), { method: 'POST', body: fd, credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j || !j.ok) { li.firstChild.nodeValue = soubor.name + ' – ' + ((j && j.chyba) || 'nahrání se nezdařilo.'); return; }
        li.firstChild.nodeValue = '';
        var img = document.createElement('img');
        img.src = j.nahled; img.alt = 'Nahraný obrázek'; img.width = 80;
        li.insertBefore(img, li.firstChild);
        var h = document.createElement('input');
        h.type = 'hidden'; h.name = 'potisk_zadani_soubor[]'; h.value = j.id;
        li.appendChild(h);
      })
      .catch(function () { li.firstChild.nodeValue = soubor.name + ' – nahrání se nezdařilo, zkuste to znovu.'; })
      .then(function () { bezi--; obnov(); });
  }

  input.addEventListener('change', function () {
    var volno = max - pocet();
    var vybrane = Array.prototype.slice.call(input.files || []);
    if (vybrane.length > volno) { zprava('Nejvýše ' + max + ' obrázky.'); vybrane = vybrane.slice(0, Math.max(0, volno)); } else { zprava(''); }
    vybrane.forEach(nahraj);
    input.value = '';
  });
  seznam.addEventListener('click', function (e) { if (e.target.classList.contains('potisk-zadani-odebrat')) { e.target.parentNode.remove(); obnov(); } });
  bez.addEventListener('change', obnov);
  if (form) {
    form.addEventListener('submit', function (e) {
      if (bezi > 0) { e.preventDefault(); zprava('Počkejte prosím, obrázek se ještě nahrává.'); return; }
      if (!bez.checked && seznam.querySelectorAll('input[name="potisk_zadani_soubor[]"]').length === 0) {
        e.preventDefault(); zprava('Nahrajte prosím alespoň jeden obrázek, nebo zaškrtněte „Nemám vlastní obrázek“.');
      }
    });
  }
  obnov();
})();
