const APP_URL = 'https://giapdean.github.io/toeic-vocab/#/reader';

let btn = null;
let card = null;
let lastWord = '';
let lastSentence = '';

function cleanup() {
  if (btn) { btn.remove(); btn = null; }
  if (card) { card.remove(); card = null; }
}

function getSentenceFromSelection(sel) {
  const node = sel.anchorNode;
  const full = node && node.textContent ? node.textContent : '';
  if (!full) return '';
  const offset = sel.anchorOffset || 0;
  let s = offset;
  while (s > 0 && !/[.!?\n]/.test(full[s - 1])) s--;
  let e = offset;
  while (e < full.length && !/[.!?\n]/.test(full[e])) e++;
  if (e < full.length && /[.!?]/.test(full[e])) e++;
  return full.slice(s, e).replace(/\s+/g, ' ').trim().slice(0, 260);
}

async function showLookupCard(word, sentence, x, y) {
  if (btn) { btn.remove(); btn = null; }
  if (card) card.remove();
  card = document.createElement('div');
  card.id = 'tv-ext-card';
  card.style.left = `${Math.min(x, window.innerWidth - 340)}px`;
  card.style.top = `${Math.min(y + 12, window.innerHeight - 260)}px`;
  card.innerHTML = `<div class="tv-head"><strong>${word}</strong><button id="tv-close">✕</button></div><div class="tv-muted">Đang tra từ...</div>`;
  document.body.appendChild(card);
  card.querySelector('#tv-close').onclick = cleanup;

  let ipa = '', pos = '', def = '', syns = [], vi = '';
  try {
    const [dRes, tRes] = await Promise.all([
      fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`),
      fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(word)}&langpair=en|vi`),
    ]);
    if (dRes.ok) {
      const dj = await dRes.json();
      const e = dj[0];
      if (e) {
        ipa = e.phonetic || (e.phonetics && e.phonetics.find((p) => p.text)?.text) || '';
        const m = e.meanings && e.meanings[0];
        if (m) {
          pos = m.partOfSpeech || '';
          def = (m.definitions && m.definitions[0] && m.definitions[0].definition) || '';
          syns = (m.synonyms || []).slice(0, 5);
        }
      }
    }
    if (tRes.ok) {
      const tj = await tRes.json();
      vi = (tj.responseData && tj.responseData.translatedText) || '';
    }
  } catch (_) {}

  if (!card) return;
  const addUrl = `${APP_URL}?add=${encodeURIComponent(word)}&sentence=${encodeURIComponent(sentence)}`;
  card.innerHTML = `
    <div class="tv-head">
      <div><strong>${word}</strong> <span class="tv-tag">${pos}</span> <span class="tv-muted">${ipa}</span></div>
      <button id="tv-close">✕</button>
    </div>
    <div class="tv-vi">${vi || '(Chưa có nghĩa tự động)'}</div>
    ${def ? `<div class="tv-def">${def}</div>` : ''}
    ${syns.length ? `<div class="tv-syn">Đồng nghĩa: ${syns.join(', ')}</div>` : ''}
    <a class="tv-add" href="${addUrl}" target="_blank" rel="noopener">➕ Thêm vào Ôn Tập TOEIC</a>
  `;
  card.querySelector('#tv-close').onclick = cleanup;
}

document.addEventListener('mouseup', (e) => {
  if (e.target && e.target.closest && (e.target.closest('#tv-ext-btn') || e.target.closest('#tv-ext-card'))) return;
  const sel = window.getSelection();
  const raw = sel ? sel.toString().trim() : '';
  if (!raw || !/^[a-zA-Z][a-zA-Z\s'-]{0,40}$/.test(raw) || raw.split(/\s+/).length > 3) {
    cleanup();
    return;
  }
  lastWord = raw;
  lastSentence = getSentenceFromSelection(sel);
  const rect = sel.getRangeAt(0).getBoundingClientRect();
  if (btn) btn.remove();
  if (card) { card.remove(); card = null; }
  btn = document.createElement('button');
  btn.id = 'tv-ext-btn';
  btn.textContent = '🔍 Tra TOEIC';
  btn.style.left = `${Math.max(8, rect.left)}px`;
  btn.style.top = `${Math.max(8, rect.bottom + 6)}px`;
  btn.onclick = () => showLookupCard(lastWord, lastSentence, rect.left, rect.bottom);
  document.body.appendChild(btn);
});
