/* ==========================================================================
   VÒNG QUAY MÓN NGON
   Chế độ "Tất cả món": chọn ngẫu nhiên trong TOÀN BỘ công thức hợp lệ, 6 ô
   chỉ để minh hoạ: món trúng được chọn trước, rồi mới đặt vào một ô.
   Chế độ "Tự chọn món": xem spin-custom.js, mỗi món một ô.
   File này phải được nạp trước app.js (chỉ khai báo hàm, dùng chung State).
   ========================================================================== */

const SPIN_SLOTS = 6;
const SPIN_TURNS = 6;
const SPIN_DURATION_MS = 4500;

const Spin = {
  spinning: false,
  rotation: 0,
  slots: [],      // id (hoặc khoá tên) của các món đang hiển thị trên vòng quay
  timer: null
};

/* ---------------------------- LOGIC CHỌN MÓN ---------------------------- */

// Khoá so trùng: bỏ hậu tố "(bản sao)", gộp khoảng trắng, không phân biệt hoa/thường.
// Vẫn phân biệt dấu tiếng Việt ("Bò" khác "Bơ").
function spinDishKey(name) {
  return String(name || '')
    .normalize('NFC')
    .toLocaleLowerCase('vi')
    .replace(/(\s*\(bản sao\))+\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Món hợp lệ: có tên và không phải bản nháp. Mỗi tên món chỉ giữ 1 bản ghi.
// Khi trùng, ưu tiên bản gốc (không phải "bản sao"), sau đó là bản cập nhật gần nhất.
function spinEligibleRecipes(recipes) {
  const isCopy = r => /\(bản sao\)\s*$/i.test(String(r.name).normalize('NFC').trim());
  const updated = r => r.updatedAt?.seconds || 0;
  const byKey = new Map();
  recipes.forEach(r => {
    if (r.status === 'draft') return;
    const key = spinDishKey(r.name);
    if (!key) return;
    const kept = byKey.get(key);
    const better = !kept || (isCopy(kept) && !isCopy(r)) || (isCopy(kept) === isCopy(r) && updated(r) > updated(kept));
    if (better) byKey.set(key, r);
  });
  return [...byKey.values()];
}

// Số nguyên ngẫu nhiên trong [0, n), mọi giá trị có xác suất bằng nhau
function spinRandomInt(n) {
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  do { crypto.getRandomValues(buf); } while (buf[0] >= limit);
  return buf[0] % n;
}

function spinShuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = spinRandomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Tạo 6 ô minh hoạ. Nếu truyền món trúng, món đó nằm ở ô winnerSlot.
function spinBuildSlots(pool, winner, winnerSlot) {
  if (!pool.length) return [];
  const others = spinShuffle(winner ? pool.filter(r => r.id !== winner.id) : pool);
  const source = others.length ? others : pool;
  const slots = Array.from({ length: SPIN_SLOTS }, (_, i) => source[i % source.length].id);
  if (winner) slots[winnerSlot] = winner.id;
  return slots;
}

/* ---------------------------- GIAO DIỆN ---------------------------- */

function spinBannerHtml() {
  return `
  <button class="spin-banner" data-action="go" data-id="spin">
    <span class="spin-banner-icon">🎁</span>
    <span class="spin-banner-text"><b>Vòng quay món ngon</b><small>Chưa biết nấu gì? Quay để chọn món!</small></span>
    <span class="spin-banner-arrow">→</span>
  </button>`;
}

function renderSpin() {
  // Dữ liệu realtime đổi trong lúc đang quay thì không vẽ lại, tránh giật hiệu ứng
  if (Spin.spinning && byId('spinWheel')) return;
  renderHeaderDefault();
  spinWatchSync();

  if (!byId('spinWheel')) {
    const lights = Array.from({ length: 18 }, (_, i) => `<i style="--a:${i * 20}deg; animation-delay:${(i % 2) * 0.6}s"></i>`).join('');
    byId('mainContent').innerHTML = `
      <div class="spin-page">
        <button class="spin-mute" id="spinMute" data-action="spin-mute"></button>
        <div class="spin-gift">🎁</div>
        <h1 class="spin-title">Vòng quay <span>món ngon</span></h1>
        <p class="spin-desc" id="spinDesc"></p>
        <div class="spin-tabs">
          <button id="spinTabAll" data-action="spin-mode" data-id="all">🎲 Tất cả món</button>
          <button id="spinTabCustom" data-action="spin-mode" data-id="custom">✍️ Tự chọn món</button>
        </div>
        <div class="spin-stage">
          <div class="spin-pointer"></div>
          <div class="spin-rim">
            ${lights}
            <div class="spin-wheel" id="spinWheel"></div>
            <div class="spin-hub spin-avatar" aria-hidden="true"></div>
          </div>
        </div>
        <button class="spin-btn" id="spinBtn" data-action="spin-start"></button>
        <p class="spin-note" id="spinNote" aria-live="polite"></p>
        ${spinPanelHtml()}
        <div class="spin-chef-card">
          <img src="img/IMG_3634-Photoroom.png" alt="Đầu bếp">
          <p>Hãy quay để khám phá món ăn bất ngờ nhé! 💗</p>
        </div>
      </div>`;
    spinBindPanel();
  }

  const isCustom = SpinCustom.mode === 'custom';
  byId('spinDesc').textContent = isCustom
    ? 'Chọn hoặc nhập những món bạn muốn, để vòng quay quyết định!'
    : 'Quay ngay để khám phá món ăn ngẫu nhiên từ bộ sưu tập công thức hấp dẫn!';
  byId('spinPanel').classList.toggle('hidden', !isCustom);

  let total;
  if (isCustom) {
    spinSyncCustom();
    const pool = spinCustomPool();
    Spin.slots = pool.map(x => x.key);
    spinDrawWheel(pool.map(spinCustomSlot));
    total = pool.length;
  } else {
    const pool = spinEligibleRecipes(State.recipes);
    // Giữ nguyên 6 ô đang hiển thị nếu chúng vẫn hợp lệ
    const ids = new Set(pool.map(r => r.id));
    const stale = Spin.slots.length !== (pool.length ? SPIN_SLOTS : 0)
      || Spin.slots.some(id => !ids.has(id))
      || new Set(Spin.slots).size < Math.min(pool.length, SPIN_SLOTS);
    if (stale) Spin.slots = spinBuildSlots(pool);
    spinDrawWheel(spinRecipeSlots(Spin.slots));
    total = pool.length;
  }
  spinUpdateControls(total);
  spinUpdateMute();
}

const spinRecipeSlots = ids => ids.map(id => { const r = recipeById(id); return { name: r.name, image: resolveImageSrc(r) }; });
const spinCustomSlot = x => ({ name: x.name, image: x.recipe ? resolveImageSrc(x.recipe) : null });

function spinUpdateMute() {
  const btn = byId('spinMute');
  const muted = SpinSound.isMuted();
  btn.textContent = muted ? '🔇' : '🔊';
  btn.setAttribute('aria-label', muted ? 'Bật âm thanh' : 'Tắt âm thanh');
  btn.title = btn.getAttribute('aria-label');
}

function toggleSpinSound() {
  SpinSound.toggleMute();
  spinUpdateMute();
}

// Màu nền chia đều theo số ô; tâm ô đầu tiên nằm ngay dưới kim
const SPIN_COLORS = ['#FFE0CC', '#FFD6E5', '#D9F5EE', '#E6EAEC', '#FFEFD3', '#EEDBFF'];
function spinBackground(count) {
  const angle = 360 / count;
  const parts = Array.from({ length: count }, (_, i) => {
    // Tránh ô cuối trùng màu với ô đầu (nằm cạnh nhau)
    const color = i === count - 1 && count > 1 && i % SPIN_COLORS.length === 0 ? SPIN_COLORS[3] : SPIN_COLORS[i % SPIN_COLORS.length];
    return `${color} ${i * angle}deg ${(i + 1) * angle}deg`;
  });
  return `conic-gradient(from ${-angle / 2}deg, ${parts.join(', ')})`;
}

// items: [{ name, image }] - image = null với món nhập tay
function spinDrawWheel(items) {
  const wheel = byId('spinWheel');
  const count = items.length;
  wheel.dataset.size = count > 8 ? 'sm' : count > 6 ? 'md' : 'lg';
  wheel.style.background = count ? spinBackground(count) : '';
  wheel.style.transition = 'none';
  wheel.style.transform = `rotate(${Spin.rotation}deg)`;
  wheel.innerHTML = items.map((item, i) => {
    const angle = i * (360 / count);
    // Nội dung xoay ngược lại để ảnh và tên món luôn đứng thẳng
    return `
    <div class="spin-slot" style="transform: rotate(${angle}deg)">
      <div class="spin-item" style="transform: rotate(${-(angle + Spin.rotation)}deg)" data-angle="${angle}" data-name="${esc(item.name)}">
        ${item.image ? `<img src="${esc(item.image)}" alt="">` : '<em class="spin-avatar"></em>'}
        ${count > 8 ? `<b>${i + 1}</b>` : `<span>${esc(item.name)}</span>`}
      </div>
    </div>`;
  }).join('');
}

function spinUpdateControls(total) {
  const isCustom = SpinCustom.mode === 'custom';
  const enough = total >= (isCustom ? SPIN_CUSTOM_MIN : 1);
  const btn = byId('spinBtn');
  btn.disabled = Spin.spinning || !enough;
  btn.textContent = Spin.spinning ? '⏳ Đang quay...' : '▶ Quay ngay';
  let note;
  if (isCustom) {
    note = enough ? `🔄 Mỗi món có cơ hội 1/${total}` : `Cần ít nhất ${SPIN_CUSTOM_MIN} món để quay`;
  } else {
    note = enough ? `🔄 Mỗi lần quay chọn ngẫu nhiên 1 trong ${total} món`
      : 'Chưa có món hợp lệ. Hãy lưu ít nhất 1 công thức (không phải bản nháp).';
  }
  byId('spinNote').textContent = note;
  qsa('.spin-tabs button').forEach(el => {
    el.disabled = Spin.spinning;
    el.classList.toggle('active', el.dataset.id === SpinCustom.mode);
  });
  if (isCustom) renderSpinPanel();
}

/* ---------------------------- QUAY ---------------------------- */

function startSpin() {
  if (Spin.spinning || !byId('spinWheel')) return;
  const isCustom = SpinCustom.mode === 'custom';
  if (isCustom) spinSyncCustom();
  const pool = isCustom ? spinCustomPool() : spinEligibleRecipes(State.recipes);
  if (pool.length < (isCustom ? SPIN_CUSTOM_MIN : 1)) { renderSpin(); return; }

  // 1) Chọn món trúng từ TOÀN BỘ danh sách của chế độ đang dùng
  const winnerIndex = spinRandomInt(pool.length);
  const winner = pool[winnerIndex];
  // 2) Xác định ô của món trúng
  let winnerSlot;
  if (isCustom) {
    // Mỗi món một ô, đúng thứ tự danh sách
    winnerSlot = winnerIndex;
    Spin.slots = pool.map(x => x.key);
    spinDrawWheel(pool.map(spinCustomSlot));
  } else {
    winnerSlot = spinRandomInt(SPIN_SLOTS);
    Spin.slots = spinBuildSlots(pool, winner, winnerSlot);
    spinDrawWheel(spinRecipeSlots(Spin.slots));
  }

  Spin.spinning = true;
  spinUpdateControls(pool.length);

  // 3) Quay thêm vài vòng rồi dừng sao cho ô trúng nằm ngay dưới kim
  const slotAngle = 360 / Spin.slots.length;
  const target = (360 - winnerSlot * slotAngle) % 360;
  const spread = Math.floor(slotAngle * 0.2);
  const jitter = spinRandomInt(spread * 2 + 1) - spread; // lệch nhẹ trong phạm vi ô cho tự nhiên
  const base = Math.round(Spin.rotation / 360) * 360;
  let next = base + SPIN_TURNS * 360 + target + jitter;
  if (next - Spin.rotation < SPIN_TURNS * 360 - 180) next += 360;

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const duration = reduced ? 300 : SPIN_DURATION_MS;
  const easing = `transform ${duration}ms cubic-bezier(.12,.68,.12,1)`;
  const wheel = byId('spinWheel');
  void wheel.offsetWidth; // buộc trình duyệt ghi nhận vị trí bắt đầu
  wheel.style.transition = easing;
  wheel.style.transform = `rotate(${next}deg)`;
  qsa('.spin-item', wheel).forEach(el => {
    el.style.transition = easing;
    el.style.transform = `rotate(${-(Number(el.dataset.angle) + next)}deg)`;
  });
  Spin.rotation = next;

  if (SpinSound.unlock()) {
    SpinSound.start();
    SpinSound.follow(wheel, slotAngle);
  }

  // 4) Dừng xong thì công bố kết quả
  Spin.timer = setTimeout(() => (isCustom ? finishCustomSpin(winner, pool.length) : finishSpin(winner.id)), duration + 250);
}

function finishSpin(winnerId) {
  Spin.spinning = false;
  Spin.timer = null;
  const winner = recipeById(winnerId);
  const total = spinEligibleRecipes(State.recipes).length;
  if (!winner) { SpinSound.stop(); toast('Món vừa chọn đã bị xoá, hãy quay lại nhé'); renderSpin(); return; }
  spinUpdateControls(total);
  SpinSound.win();
  openModal(`
    <div class="spin-result">
      <div class="spin-ribbon">🎉 Chúc mừng bạn!</div>
      <img class="spin-result-img" src="${esc(resolveImageSrc(winner))}" alt="${esc(winner.name)}">
      <h3>${esc(winner.name)}</h3>
      <span class="spin-badge">✅ Món được chọn ngẫu nhiên</span>
      ${winner.description ? `<p>${esc(winner.description)}</p>` : ''}
      <div class="spin-info">
        <div>🍴<span>Nguồn chọn</span><b>Toàn bộ món hợp lệ</b></div>
        <div>⭐<span>Số món trong kho</span><b>${total} món</b></div>
      </div>
      <button class="btn-primary full" data-action="spin-view" data-id="${esc(winnerId)}">📖 Xem công thức</button>
      <button class="btn-outline full" data-action="close-modal">🔄 Quay lại</button>
    </div>
  `);
}

function finishCustomSpin(picked, total) {
  Spin.spinning = false;
  Spin.timer = null;
  const recipe = picked.id ? recipeById(picked.id) : null;
  if (picked.id && (!recipe || recipe.status === 'draft')) {
    SpinSound.stop();
    toast('Món vừa chọn không còn trong công thức, hãy quay lại nhé');
    renderSpin();
    return;
  }
  renderSpin(); // áp dụng dữ liệu thay đổi trong lúc quay
  SpinSound.win();
  const name = recipe ? recipe.name : picked.name;
  openModal(`
    <div class="spin-result">
      <div class="spin-ribbon">🎉 Chúc mừng bạn!</div>
      ${recipe ? `<img class="spin-result-img" src="${esc(resolveImageSrc(recipe))}" alt="${esc(name)}">` : '<div class="spin-result-img spin-avatar" aria-hidden="true"></div>'}
      <h3>${esc(name)}</h3>
      <span class="spin-badge">✅ Món được chọn ngẫu nhiên</span>
      ${recipe?.description ? `<p>${esc(recipe.description)}</p>` : ''}
      <div class="spin-info">
        <div>🍴<span>Nguồn chọn</span><b>Danh sách tự chọn</b></div>
        <div>⭐<span>Số món đã quay</span><b>${total} món</b></div>
      </div>
      ${recipe ? `<button class="btn-primary full" data-action="spin-view" data-id="${esc(recipe.id)}">📖 Xem công thức</button>` : ''}
      <button class="btn-outline full" data-action="spin-drop" data-id="${esc(spinDishKey(name))}">➖ Bỏ món này khỏi danh sách</button>
      <button class="btn-outline full" data-action="close-modal">🔄 Quay lại</button>
    </div>
  `);
}

function spinDropWinner(key) {
  closeModal();
  spinRemoveItem(key);
  toast('Đã bỏ món khỏi vòng quay');
}

function viewSpinResult(id) {
  closeModal();
  location.hash = '#/recipe/' + id;
}

// Rời trang (kể cả nút Back) thì huỷ lượt quay và đóng bảng kết quả
window.addEventListener('hashchange', () => {
  if (location.hash === '#/spin') return;
  clearTimeout(Spin.timer);
  Spin.timer = null;
  Spin.spinning = false;
  SpinSound.stop();
  if (qs('.spin-result') || qs('.spin-picker')) closeModal();
});
