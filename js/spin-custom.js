/* ==========================================================================
   VÒNG QUAY - CHẾ ĐỘ "TỰ CHỌN MÓN"
   Vòng quay chỉ gồm các món người dùng chọn/nhập: có N món thì có N ô.
   Danh sách được lưu trên thiết bị (localStorage), không ghi lên Firestore.
   Mỗi mục: { recipeId, name } (liên kết công thức) hoặc { name } (nhập tay).
   File này nạp sau spin.js và trước app.js.
   ========================================================================== */

const SPIN_CUSTOM_MIN = 2;
const SPIN_CUSTOM_MAX = 12;
const SPIN_NAME_MAX = 50;
const SPIN_STORAGE_KEY = 'spinCustomV1';

const SpinCustom = { mode: 'all', items: [], synced: false, watching: false };

function spinLoadCustom() {
  try {
    const saved = JSON.parse(localStorage.getItem(SPIN_STORAGE_KEY) || '{}');
    SpinCustom.mode = saved.mode === 'custom' ? 'custom' : 'all';
    SpinCustom.items = (Array.isArray(saved.items) ? saved.items : [])
      .filter(x => x && typeof x.name === 'string' && spinDishKey(x.name))
      .map(x => (typeof x.recipeId === 'string' ? { recipeId: x.recipeId, name: x.name } : { name: x.name.slice(0, SPIN_NAME_MAX) }))
      .slice(0, SPIN_CUSTOM_MAX);
  } catch (e) { /* không đọc được thì dùng danh sách trống */ }
}

function spinSaveCustom() {
  try { localStorage.setItem(SPIN_STORAGE_KEY, JSON.stringify({ mode: SpinCustom.mode, items: SpinCustom.items })); }
  catch (e) { /* trình duyệt chặn lưu: giữ trong bộ nhớ tới khi tải lại trang */ }
}

// Chỉ khi đã nhận dữ liệu từ server mới được kết luận một công thức "đã bị xoá"
function spinWatchSync() {
  if (SpinCustom.watching) return;
  SpinCustom.watching = true;
  let unsubscribe = null;
  unsubscribe = db.collection('recipes').onSnapshot({ includeMetadataChanges: true }, snap => {
    if (snap.metadata.fromCache || SpinCustom.synced) return;
    SpinCustom.synced = true;
    setTimeout(() => {
      if (unsubscribe) unsubscribe();
      if (parseHash().route === 'spin') renderSpin();
    });
  }, err => console.error(err));
}

// Đối chiếu danh sách với dữ liệu công thức hiện tại (đổi tên, xoá, chuyển nháp, trùng)
function spinSyncCustom() {
  const seen = new Map(); // khoá tên -> vị trí trong danh sách mới
  const removed = [];
  let merged = 0;
  const next = [];
  SpinCustom.items.forEach(item => {
    let current = item;
    if (item.recipeId) {
      const r = recipeById(item.recipeId);
      if (r && (r.status === 'draft' || !spinDishKey(r.name))) { removed.push(item.name); return; }
      // Danh sách realtime phải có dữ liệu thì mới tin là công thức đã bị xoá
      if (!r && SpinCustom.synced && State.recipes.length) { removed.push(item.name); return; }
      if (r) current = { recipeId: item.recipeId, name: r.name };
    }
    const key = spinDishKey(current.name);
    if (seen.has(key)) {
      // Ưu tiên bản có liên kết công thức để không mất ảnh và nút xem công thức
      if (current.recipeId && !next[seen.get(key)].recipeId) next[seen.get(key)] = current;
      merged++;
      return;
    }
    seen.set(key, next.length);
    next.push(current);
  });
  const changed = JSON.stringify(next) !== JSON.stringify(SpinCustom.items);
  SpinCustom.items = next;
  if (changed) spinSaveCustom();
  if (removed.length) toast(`Đã bỏ khỏi vòng quay (đã xoá hoặc là bản nháp): ${removed.join(', ')}`);
  else if (merged) toast('Đã gộp các món trùng tên trong danh sách');
}

// Các món sẵn sàng để quay. Món liên kết chưa tải được dữ liệu thì tạm chưa đưa lên vòng.
function spinCustomPool() {
  return SpinCustom.items.map(item => {
    const key = spinDishKey(item.name);
    if (!item.recipeId) return { key, id: null, name: item.name, recipe: null };
    const recipe = recipeById(item.recipeId);
    return recipe ? { key, id: recipe.id, name: recipe.name, recipe } : null;
  }).filter(Boolean);
}

/* ---------------------------- THÊM / XOÁ MÓN ---------------------------- */

const spinCleanName = text => String(text || '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, SPIN_NAME_MAX).trim();
// Bỏ dấu để gợi ý được cả khi gõ không dấu (chỉ dùng cho tìm kiếm, không dùng để so trùng)
const spinFold = text => String(text || '').normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/\s+/g, ' ').trim();
const spinHasKey = key => SpinCustom.items.some(x => spinDishKey(x.name) === key);

function spinAddItem(item) {
  if (Spin.spinning) return false;
  if (spinHasKey(spinDishKey(item.name))) { toast('Món này đã có trong danh sách'); return false; }
  if (SpinCustom.items.length >= SPIN_CUSTOM_MAX) { toast(`Tối đa ${SPIN_CUSTOM_MAX} món`); return false; }
  SpinCustom.items.push(item);
  spinSaveCustom();
  return true;
}

function spinClearInput() {
  const input = byId('spinInput');
  input.value = '';
  renderSpinSuggestions();
  input.focus();
}

function spinAddTyped() {
  if (Spin.spinning) return;
  const name = spinCleanName(byId('spinInput').value);
  const key = spinDishKey(name);
  if (!key) { toast('Hãy nhập tên món'); return; }
  // Trùng tên với công thức hợp lệ thì liên kết để có ảnh và xem được công thức
  const match = spinEligibleRecipes(State.recipes).find(r => spinDishKey(r.name) === key);
  if (spinAddItem(match ? { recipeId: match.id, name: match.name } : { name })) { spinClearInput(); renderSpin(); }
}

function spinAddSuggestion(id) {
  const r = recipeById(id);
  if (r && spinAddItem({ recipeId: r.id, name: r.name })) { spinClearInput(); renderSpin(); }
}

function spinRemoveItem(key) {
  if (Spin.spinning) return;
  SpinCustom.items = SpinCustom.items.filter(x => spinDishKey(x.name) !== key);
  spinSaveCustom();
  renderSpin();
}

function spinClearItems() {
  if (Spin.spinning || !SpinCustom.items.length) return;
  openModal(`
    <h3>Xoá tất cả món trên vòng quay?</h3>
    <div class="btn-row" style="padding:0;">
      <button class="btn-outline" data-action="close-modal">Huỷ</button>
      <button class="btn-primary" data-action="spin-do-clear">Xoá tất cả</button>
    </div>`);
}

function spinDoClear() {
  closeModal();
  if (Spin.spinning) return;
  SpinCustom.items = [];
  spinSaveCustom();
  renderSpin();
}

function spinSetMode(mode) {
  if (Spin.spinning || SpinCustom.mode === mode) return;
  SpinCustom.mode = mode === 'custom' ? 'custom' : 'all';
  Spin.slots = [];
  spinSaveCustom();
  renderSpin();
}

/* ---------------------------- CHỌN TỪ CÔNG THỨC ---------------------------- */

function spinOpenPicker() {
  if (Spin.spinning) return;
  const pool = spinEligibleRecipes(State.recipes).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  if (!pool.length) { toast('Chưa có công thức hợp lệ. Bạn vẫn có thể nhập tên món.'); return; }
  const poolKeys = new Set(pool.map(r => spinDishKey(r.name)));
  // Lựa chọn chỉ được áp dụng khi bấm "Xong"
  const picked = new Set(SpinCustom.items.map(x => spinDishKey(x.name)).filter(k => poolKeys.has(k)));
  const outside = SpinCustom.items.filter(x => !poolKeys.has(spinDishKey(x.name))).length;

  openModal(`
    <div class="spin-picker">
      <h3>Chọn món từ công thức</h3>
      <div class="search-box">🔍<input id="spinPickSearch" placeholder="Tìm tên món..." autocomplete="off"></div>
      <div class="spin-pick-list" id="spinPickList"></div>
      <p class="spin-note" id="spinPickCount"></p>
      <div class="btn-row" style="padding:0;">
        <button class="btn-outline" data-action="close-modal">Huỷ</button>
        <button class="btn-primary" id="spinPickDone">Xong</button>
      </div>
    </div>`);

  const count = () => {
    byId('spinPickCount').textContent = `Đã chọn ${picked.size + outside}/${SPIN_CUSTOM_MAX} món${outside ? ` (gồm ${outside} món nhập tay hoặc chưa tải)` : ''}`;
  };
  // Chỉ vẽ lại danh sách kết quả, không vẽ lại ô tìm kiếm
  const draw = () => {
    const q = spinFold(byId('spinPickSearch').value);
    const list = pool.filter(r => spinFold(r.name).includes(q));
    byId('spinPickList').innerHTML = list.length ? list.map(r => `
      <label class="spin-pick-row">
        <input type="checkbox" value="${esc(spinDishKey(r.name))}" ${picked.has(spinDishKey(r.name)) ? 'checked' : ''}>
        <img src="${esc(resolveImageSrc(r))}" alt="" loading="lazy">
        <span>${esc(r.name)}</span>
      </label>`).join('') : '<p class="spin-note">Không tìm thấy món phù hợp</p>';
  };

  byId('spinPickSearch').addEventListener('input', draw);
  byId('spinPickList').addEventListener('change', e => {
    const box = e.target;
    if (!box.checked) picked.delete(box.value);
    else if (picked.size + outside >= SPIN_CUSTOM_MAX) { box.checked = false; toast(`Tối đa ${SPIN_CUSTOM_MAX} món`); }
    else picked.add(box.value);
    count();
  });
  byId('spinPickDone').addEventListener('click', () => {
    // Giữ thứ tự cũ, bỏ món vừa bỏ tick, thêm món mới vào cuối
    const kept = SpinCustom.items.filter(x => { const k = spinDishKey(x.name); return !poolKeys.has(k) || picked.has(k); });
    const have = new Set(kept.map(x => spinDishKey(x.name)));
    const added = pool.filter(r => picked.has(spinDishKey(r.name)) && !have.has(spinDishKey(r.name)))
      .map(r => ({ recipeId: r.id, name: r.name }));
    SpinCustom.items = [...kept, ...added].slice(0, SPIN_CUSTOM_MAX);
    spinSaveCustom();
    closeModal();
    if (parseHash().route === 'spin') renderSpin();
  });
  draw();
  count();
}

/* ---------------------------- GIAO DIỆN DANH SÁCH ---------------------------- */

function spinPanelHtml() {
  return `
    <section class="spin-custom hidden" id="spinPanel">
      <button class="btn-outline spin-pick-btn" data-action="spin-open-picker">📚 Chọn từ công thức</button>
      <div class="spin-add-row">
        <input id="spinInput" maxlength="${SPIN_NAME_MAX}" placeholder="Hoặc nhập tên món..." autocomplete="off" enterkeyhint="done">
        <button class="btn-primary" data-action="spin-add">Thêm</button>
      </div>
      <div class="spin-suggest" id="spinSuggest"></div>
      <div class="spin-list-head">
        <b id="spinListTitle"></b>
        <button data-action="spin-clear" id="spinClear">Xoá tất cả</button>
      </div>
      <ol class="spin-list" id="spinList"></ol>
    </section>`;
}

// Gắn sự kiện một lần khi tạo khung trang
function spinBindPanel() {
  const input = byId('spinInput');
  input.addEventListener('input', renderSpinSuggestions);
  input.addEventListener('keydown', e => {
    // Bộ gõ tiếng Việt đang ghép chữ thì Enter chưa phải là "Thêm"
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    spinAddTyped();
  });
}

function renderSpinSuggestions() {
  const q = spinFold(byId('spinInput').value);
  const list = q ? spinEligibleRecipes(State.recipes)
    .filter(r => spinFold(r.name).includes(q) && !spinHasKey(spinDishKey(r.name))).slice(0, 5) : [];
  byId('spinSuggest').innerHTML = list.map(r => `<button data-action="spin-suggest" data-id="${esc(r.id)}">＋ ${esc(r.name)}</button>`).join('');
}

// Chỉ cập nhật phần danh sách, giữ nguyên ô nhập để không mất con trỏ
function renderSpinPanel() {
  let number = 0;
  const ready = new Set(spinCustomPool().map(x => x.key));
  const lock = Spin.spinning ? 'disabled' : '';
  byId('spinListTitle').textContent = `Món sẽ quay (${SpinCustom.items.length}/${SPIN_CUSTOM_MAX})`;
  byId('spinList').innerHTML = SpinCustom.items.map(item => {
    const key = spinDishKey(item.name);
    const isReady = ready.has(key);
    return `
      <li>
        <i>${isReady ? ++number : '…'}</i>
        <span>${esc(item.name)}${!item.recipeId ? ' <small>nhập tay</small>' : isReady ? '' : ' <small>chưa tải được</small>'}</span>
        <button data-action="spin-remove" data-id="${esc(key)}" aria-label="Xoá ${esc(item.name)}" ${lock}>✕</button>
      </li>`;
  }).join('') || '<li class="spin-list-empty">Chưa có món nào. Hãy chọn hoặc nhập ít nhất 2 món.</li>';
  qsa('#spinPanel input, #spinPanel button').forEach(el => { el.disabled = Spin.spinning; });
  byId('spinClear').disabled = Spin.spinning || !SpinCustom.items.length;
  renderSpinSuggestions();
  if (Spin.spinning) qsa('#spinSuggest button').forEach(el => { el.disabled = true; });
}

spinLoadCustom();
