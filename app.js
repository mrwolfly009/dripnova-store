// Supabase & Store Configuration
const SUPABASE_URL = "https://oejoimubkwwmucwxjjka.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_v6-QDTcIqThSWMhGS_6OGQ_paqLBOCr";
const STORAGE_BUCKET = "product-images";
const PAYMENT_NUMBER = "01700-000000"; // Replace with your actual bKash / Nagad number
const QR_CODE_URL = "https://mrwolfly009.github.io/dripnova-store/"; // Change QR code target link here
const CART_STORAGE_KEY = "dripnova_bag_v1";
const FEES_STORAGE_KEY = "dripnova_fees_v1";
const LAST_RECEIPT_KEY = "dripnova_last_receipt_v1";

const DEFAULT_SIZES = ["S", "M", "L", "XL"];
const DEFAULT_FEES = {
  insideDhaka: 70,
  outsideDhaka: 130,
  codExtra: 0
};

const sbClient =
  SUPABASE_URL.startsWith("https://") &&
  SUPABASE_ANON_KEY &&
  !SUPABASE_ANON_KEY.includes("YOUR_PUBLISHABLE_KEY_HERE") &&
  window.supabase
    ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
    : null;

let categories = [];
let products = [];
let cart = [];
let orders = [];
let feeSettings = { ...DEFAULT_FEES };

let currentAuthUser = null;
let userRole = "visitor";
let selectedCategory = "All";

let activeDetailProduct = null;
let activeDetailImageIndex = 0;
let selectedSize = "";

let quickSizeProductId = null;
let quickSelectedSize = "";

let draftSizeStock = [
  { size: "S", qty: 0 },
  { size: "M", qty: 5 },
  { size: "L", qty: 2 },
  { size: "XL", qty: 0 }
];

let selectedFilesQueue = [];
let localPreviewUrls = [];
let isPreparingFiles = false;

let currentSlide = 0;
let sliderTimer = null;
let latestReceiptData = null;

// --- Security: HTML Escape Helper ---
function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isSafeUrl(url) {
  if (!url || typeof url !== "string") return false;
  try {
    const parsed = new URL(url, window.location.origin);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

// --- UX: Toast Notifications ---
function showToast(message, type = "info") {
  const container = document.getElementById("toastContainer");
  if (!container) return;

  const toast = document.createElement("div");
  toast.className = `toast-item toast-${type}`;
  toast.textContent = message;
  container.appendChild(toast);

  requestAnimationFrame(() => toast.classList.add("show"));

  setTimeout(() => {
    toast.classList.remove("show");
    setTimeout(() => toast.remove(), 220);
  }, 2800);
}

function requireDatabase() {
  if (!sbClient) {
    showToast("Database connection is not configured.", "error");
    return false;
  }
  return true;
}

// --- Size Stock Helpers ---
function normalizeSizeStock(rawSizeStock, fallbackTotalStock = 0) {
  const map = new Map();

  if (Array.isArray(rawSizeStock)) {
    rawSizeStock.forEach(entry => {
      if (!entry) return;
      const sz = String(entry.size || "").trim().toUpperCase();
      if (!sz) return;
      const qty = Math.max(0, Number(entry.qty) || 0);
      map.set(sz, (map.get(sz) || 0) + qty);
    });
  } else if (rawSizeStock && typeof rawSizeStock === "object") {
    Object.entries(rawSizeStock).forEach(([szKey, val]) => {
      const sz = String(szKey || "").trim().toUpperCase();
      if (!sz) return;
      const qty = Math.max(0, Number(val) || 0);
      map.set(sz, qty);
    });
  }

  if (map.size === 0) {
    const baseQty = Math.max(0, Number(fallbackTotalStock) || 0);
    DEFAULT_SIZES.forEach((sz, idx) => {
      map.set(sz, idx === 1 ? baseQty : 0);
    });
  }

  return Array.from(map.entries()).map(([size, qty]) => ({ size, qty }));
}

function getTotalStockFromSizes(sizeStockArr) {
  return (sizeStockArr || []).reduce((sum, item) => sum + (Number(item.qty) || 0), 0);
}

function getStockForSize(prod, size) {
  if (!prod) return 0;
  if (Array.isArray(prod.size_stock) && prod.size_stock.length > 0) {
    const match = prod.size_stock.find(s => s.size.toUpperCase() === String(size || "").toUpperCase());
    return match ? Math.max(0, Number(match.qty) || 0) : 0;
  }
  return Math.max(0, Number(prod.stock) || 0);
}

function getFirstAvailableSize(prod) {
  if (!prod || !Array.isArray(prod.size_stock)) return "";
  const avail = prod.size_stock.find(s => (Number(s.qty) || 0) > 0);
  return avail ? avail.size : "";
}

// --- Delivery & COD Fee Settings ---
function loadLocalFees() {
  try {
    const raw = localStorage.getItem(FEES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      feeSettings = {
        insideDhaka: Math.max(0, Number(parsed.insideDhaka) || 0),
        outsideDhaka: Math.max(0, Number(parsed.outsideDhaka) || 0),
        codExtra: Math.max(0, Number(parsed.codExtra) || 0)
      };
    }
  } catch {
    feeSettings = { ...DEFAULT_FEES };
  }
}

function saveLocalFees() {
  try {
    localStorage.setItem(FEES_STORAGE_KEY, JSON.stringify(feeSettings));
  } catch {
    // Ignore storage errors
  }
}

function syncFeeInputs() {
  const inEl = document.getElementById("feeInsideDhaka");
  const outEl = document.getElementById("feeOutsideDhaka");
  const codEl = document.getElementById("feeCodExtra");
  if (inEl) inEl.value = feeSettings.insideDhaka;
  if (outEl) outEl.value = feeSettings.outsideDhaka;
  if (codEl) codEl.value = feeSettings.codExtra;
}

async function loadFeeSettings() {
  loadLocalFees();
  syncFeeInputs();

  if (!sbClient) return;

  const { data, error } = await sbClient
    .from("store_settings")
    .select("*")
    .eq("id", 1)
    .maybeSingle();

  if (!error && data) {
    feeSettings = {
      insideDhaka: Math.max(0, Number(data.inside_dhaka_fee ?? feeSettings.insideDhaka) || 0),
      outsideDhaka: Math.max(0, Number(data.outside_dhaka_fee ?? feeSettings.outsideDhaka) || 0),
      codExtra: Math.max(0, Number(data.cod_extra_fee ?? feeSettings.codExtra) || 0)
    };
    saveLocalFees();
    syncFeeInputs();
    updateCart();
  }
}

async function saveFeeSettings(e) {
  e.preventDefault();
  if (userRole !== "admin") {
    showToast("Admin access only.", "error");
    return;
  }

  const nextFees = {
    insideDhaka: Math.max(0, Number(document.getElementById("feeInsideDhaka").value) || 0),
    outsideDhaka: Math.max(0, Number(document.getElementById("feeOutsideDhaka").value) || 0),
    codExtra: Math.max(0, Number(document.getElementById("feeCodExtra").value) || 0)
  };

  const btn = document.getElementById("saveFeesBtn");
  if (btn) btn.disabled = true;

  try {
    if (sbClient) {
      const { error } = await sbClient
        .from("store_settings")
        .upsert({
          id: 1,
          inside_dhaka_fee: nextFees.insideDhaka,
          outside_dhaka_fee: nextFees.outsideDhaka,
          cod_extra_fee: nextFees.codExtra
        });

      if (error) {
        throw new Error(error.message);
      }
    } else {
      throw new Error("Database is not connected");
    }

    feeSettings = nextFees;
    saveLocalFees();
    updateCart();
    showToast("Delivery & COD fees saved for all customers.", "success");
  } catch (err) {
    syncFeeInputs();
    showToast("Fees NOT saved: " + err.message + ". Customers will not see this change.", "error");
  } finally {
    if (btn) btn.disabled = false;
  }
}

function getCalculatedFees(subtotal) {
  if (!subtotal || subtotal <= 0) {
    return { deliveryFee: 0, codFee: 0, total: 0 };
  }
  const zone = document.getElementById("deliveryZone")?.value || "";
  const method = document.getElementById("payMethod")?.value || "";

  const deliveryFee = zone === "outside_dhaka"
    ? feeSettings.outsideDhaka
    : zone === "inside_dhaka"
      ? feeSettings.insideDhaka
      : 0;

  const codFee = method === "COD" ? feeSettings.codExtra : 0;

  return {
    deliveryFee,
    codFee,
    total: subtotal + deliveryFee + codFee
  };
}

// --- Persistent Cart (localStorage) ---
function loadCartFromStorage() {
  try {
    const raw = localStorage.getItem(CART_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    cart = Array.isArray(parsed)
      ? parsed.filter(i => i && i.id && i.qty > 0).map(i => ({
          id: Number(i.id),
          size: String(i.size || "M").toUpperCase(),
          qty: Number(i.qty) || 1
        }))
      : [];
  } catch {
    cart = [];
  }
}

function saveCartToStorage() {
  try {
    localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
  } catch {
    // Ignore storage quota errors
  }
}

function applyPaymentNumberLabel() {
  const el = document.getElementById("paymentNumberHint");
  if (el) {
    el.innerHTML = `Send Money to: <b>${escapeHtml(PAYMENT_NUMBER)}</b> (bKash/Nagad)`;
  }
}

// --- Initialization ---
async function initApp() {
  applyPaymentNumberLabel();
  renderDraftSizeBuilder();
  loadFeeSettings();
  handleDeliveryOrPaymentChange();
  loadCartFromStorage();
  renderFilterChips();
  renderProducts();
  renderHeroSlider();
  updateCart();
  setupFullscreenSwipe();
  refreshLastReceiptBtn();

  if (!sbClient) {
    showErrorBanner("Supabase client is missing.");
    return;
  }

  await checkAuthSession();
  await loadCategories();
  await loadProducts();
  if (userRole === "admin") {
    await loadOrders();
  }
}

function showErrorBanner(msg) {
  const grid = document.getElementById("productGrid");
  if (grid) {
    grid.innerHTML = `
      <div class="error-box" style="grid-column: span 2;">
        <div><b>Could not load store data:</b> ${escapeHtml(msg)}</div>
        <button type="button" class="btn-back" style="margin-top:8px;" onclick="retryLoadAll()">Retry</button>
      </div>
    `;
  }
}

async function retryLoadAll() {
  showToast("Retrying connection...", "info");
  await loadCategories();
  await loadProducts();
  await loadFeeSettings();
  if (userRole === "admin") {
    await loadOrders();
  }
}

// --- Auth & RBAC ---
async function checkAuthSession() {
  const { data } = await sbClient.auth.getSession();
  const sessionUser = data?.session?.user || null;
  await applyUserProfile(sessionUser);

  sbClient.auth.onAuthStateChange(async (_event, session) => {
    await applyUserProfile(session?.user || null);
  });
}

async function applyUserProfile(authUser) {
  currentAuthUser = authUser;
  userRole = "visitor";

  if (authUser) {
    const { data: profile } = await sbClient
      .from("profiles")
      .select("role")
      .eq("id", authUser.id)
      .single();

    if (profile && profile.role === "admin") {
      userRole = "admin";
    }
  }

  const loginBtn = document.getElementById("loginBtn");
  const adminBtn = document.getElementById("adminNavBtn");

  if (currentAuthUser) {
    loginBtn.textContent = "Logout";
    if (userRole === "admin") {
      adminBtn.classList.remove("hidden");
    } else {
      adminBtn.classList.add("hidden");
    }
  } else {
    loginBtn.textContent = "Login";
    adminBtn.classList.add("hidden");
  }
}

// --- Data Loaders ---
async function loadCategories() {
  const { data, error } = await sbClient
    .from("categories")
    .select("*")
    .order("name", { ascending: true });

  if (error) {
    showToast("Category load failed: " + error.message, "error");
    return;
  }

  categories = data || [];
  renderFilterChips();
  renderCategorySelect();
  renderAdminCategories();
}

async function loadProducts() {
  const { data, error } = await sbClient
    .from("products")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) {
    showErrorBanner(error.message);
    showToast("Failed to load products: " + error.message, "error");
    return;
  }

  products = (data || []).map(item => {
    const normalizedSizes = normalizeSizeStock(item.size_stock, item.stock);
    const computedStock = Array.isArray(item.size_stock) && item.size_stock.length > 0
      ? getTotalStockFromSizes(normalizedSizes)
      : (Number.isFinite(Number(item.stock)) ? Number(item.stock) : getTotalStockFromSizes(normalizedSizes));

    return {
      ...item,
      price: Number(item.price) || 0,
      category: item.category || "",
      size_stock: normalizedSizes,
      stock: computedStock,
      images: Array.isArray(item.images) ? item.images.filter(isSafeUrl) : []
    };
  });

  renderHeroSlider();
  renderProducts();
  renderAdminProducts();
  renderAdminCategories();
  pruneCart();
  updateCart();
}

async function loadOrders() {
  if (userRole !== "admin") return;
  const { data, error } = await sbClient
    .from("orders")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) {
    showToast("Could not load orders: " + error.message, "error");
    return;
  }

  orders = data || [];
  renderOrders();
}

// --- Hero Slider ---
function getFeaturedProducts() {
  return products.filter(p => p.featured && p.images.length > 0 && p.stock > 0);
}

function renderHeroSlider() {
  const featuredList = getFeaturedProducts();
  const track = document.getElementById("slidesTrack");
  const dots = document.getElementById("sliderDots");

  if (featuredList.length === 0) {
    track.innerHTML = `<div class="empty-slider-box">No featured in-stock products in slider yet.</div>`;
    dots.innerHTML = "";
    clearInterval(sliderTimer);
    return;
  }

  if (currentSlide >= featuredList.length) currentSlide = 0;

  track.innerHTML = featuredList.map(p => `
    <div class="slide">
      <img src="${escapeHtml(p.images[0])}" alt="${escapeHtml(p.name)}" onclick="openProductDetail(${p.id})" />
      <div class="slide-overlay">
        <span class="tag">${escapeHtml(p.category)}</span>
        <h2>${escapeHtml(p.name)}</h2>
        <div class="featured-box">
          <div>
            <div class="featured-hint">Tap photo to view details</div>
            <div class="price">Tk ${p.price}</div>
          </div>
          <button type="button" class="btn-add" onclick="openQuickSizeModal(${p.id}, true)">Buy</button>
        </div>
      </div>
    </div>
  `).join("");

  dots.innerHTML = featuredList.map((_, idx) => `
    <span class="dot ${idx === currentSlide ? "active" : ""}" onclick="goToSlide(${idx})"></span>
  `).join("");

  updateSliderPosition();
  startAutoSlide();
}

function updateSliderPosition() {
  const track = document.getElementById("slidesTrack");
  track.style.transform = `translateX(-${currentSlide * 100}%)`;

  const dots = document.querySelectorAll("#sliderDots .dot");
  dots.forEach((d, idx) => {
    d.classList.toggle("active", idx === currentSlide);
  });
}

function nextSlide() {
  const total = getFeaturedProducts().length;
  if (total === 0) return;
  currentSlide = (currentSlide + 1) % total;
  updateSliderPosition();
  startAutoSlide();
}

function prevSlide() {
  const total = getFeaturedProducts().length;
  if (total === 0) return;
  currentSlide = (currentSlide - 1 + total) % total;
  updateSliderPosition();
  startAutoSlide();
}

function goToSlide(index) {
  currentSlide = index;
  updateSliderPosition();
  startAutoSlide();
}

function startAutoSlide() {
  clearInterval(sliderTimer);
  const total = getFeaturedProducts().length;
  if (total > 1) {
    sliderTimer = setInterval(() => {
      currentSlide = (currentSlide + 1) % total;
      updateSliderPosition();
    }, 3500);
  }
}

let touchStartX = 0;
const heroEl = document.getElementById("heroSlider");
heroEl.addEventListener("touchstart", e => {
  touchStartX = e.changedTouches[0].screenX;
}, { passive: true });

heroEl.addEventListener("touchend", e => {
  const touchEndX = e.changedTouches[0].screenX;
  const diff = touchStartX - touchEndX;
  if (Math.abs(diff) > 40) {
    if (diff > 0) nextSlide();
    else prevSlide();
  }
}, { passive: true });

// --- Category Filter & Product Grid ---
function renderFilterChips() {
  const chipsContainer = document.getElementById("filterChips");
  const chipNames = ["All", ...categories.map(c => c.name)];

  chipsContainer.innerHTML = chipNames.map(cat => `
    <button
      type="button"
      class="filter-chip ${selectedCategory === cat ? "active" : ""}"
      data-cat="${escapeHtml(cat)}"
      onclick="selectCategory(this.dataset.cat)"
    >
      ${escapeHtml(cat)}
    </button>
  `).join("");
}

function selectCategory(catName) {
  selectedCategory = catName;
  renderFilterChips();
  renderProducts();
}

function renderProducts() {
  const grid = document.getElementById("productGrid");
  const heading = document.getElementById("productsHeading");
  const countLabel = document.getElementById("productCountLabel");

  const filtered = selectedCategory === "All"
    ? products
    : products.filter(p => p.category.toLowerCase() === selectedCategory.toLowerCase());

  heading.textContent = selectedCategory === "All" ? "Store Collection" : selectedCategory;
  countLabel.textContent = `${filtered.length} item${filtered.length === 1 ? "" : "s"}`;

  if (filtered.length === 0) {
    grid.innerHTML = `<p class="sec-sub" style="grid-column:span 2; padding:16px 0;">No products available.</p>`;
    return;
  }

  grid.innerHTML = filtered.map(p => {
    const firstImg = p.images && p.images.length > 0 ? p.images[0] : "";
    const soldOut = p.stock <= 0;

    return `
      <div class="card ${soldOut ? "card-soldout" : ""}">
        <div class="card-img-wrap" onclick="openProductDetail(${p.id})">
          ${firstImg ? `<img src="${escapeHtml(firstImg)}" alt="${escapeHtml(p.name)}" loading="lazy" />` : ""}
          <span class="cat-pill">${escapeHtml(p.category)}</span>
          ${soldOut
            ? `<span class="soldout-pill">OUT OF STOCK</span>`
            : `<span class="photo-count-pill">${p.images.length} Photo${p.images.length === 1 ? "" : "s"}</span>`}
        </div>
        <div class="card-body">
          <div class="card-title" onclick="openProductDetail(${p.id})">${escapeHtml(p.name)}</div>
          <div class="card-bottom">
            <span class="price">Tk ${p.price}</span>
            ${soldOut
              ? `<button type="button" class="btn-disabled" disabled>Stock Out</button>`
              : `<div class="card-actions">
                   <button type="button" class="btn-cart-sm" onclick="openQuickSizeModal(${p.id}, false)">Add to cart</button>
                   <button type="button" class="btn-buy-sm" onclick="openQuickSizeModal(${p.id}, true)">Buy</button>
                 </div>`}
          </div>
        </div>
      </div>
    `;
  }).join("");
}

// --- Size Picker Helper (Detail & Quick Modal) ---
function buildSizeButtonsHtml(prod, activeSz, handlerFnName) {
  return (prod.size_stock || []).map(s => {
    const qty = Number(s.qty) || 0;
    const isOut = qty <= 0;
    const isActive = !isOut && s.size === activeSz;

    if (isOut) {
      return `
        <button
          type="button"
          class="size-btn size-btn-stock size-btn-out"
          disabled
          title="Out of stock"
        >
          <span>${escapeHtml(s.size)}</span>
          <span class="size-qty-tag">(Out)</span>
        </button>
      `;
    }

    return `
      <button
        type="button"
        class="size-btn size-btn-stock ${isActive ? "active" : ""}"
        data-size="${escapeHtml(s.size)}"
        onclick="${handlerFnName}(this, this.dataset.size)"
      >
        <span>${escapeHtml(s.size)}</span>
        <span class="size-qty-tag">(${qty})</span>
      </button>
    `;
  }).join("");
}

// --- Quick Size Modal for "Add to cart" / "Buy" ---
function openQuickSizeModal(productId, goToCheckoutAfter = false) {
  const prod = products.find(p => Number(p.id) === Number(productId));
  if (!prod) return;

  const firstAvail = getFirstAvailableSize(prod);
  if (!firstAvail || prod.stock <= 0) {
    showToast("This item is currently out of stock.", "error");
    return;
  }

  quickSizeProductId = prod.id;
  quickSelectedSize = firstAvail;

  document.getElementById("quickSizeTitle").textContent = prod.name;
  document.getElementById("quickSizeMeta").textContent = `Tk ${prod.price} • ${prod.stock} total in stock`;

  const optionsEl = document.getElementById("quickSizeOptions");
  optionsEl.innerHTML = buildSizeButtonsHtml(prod, quickSelectedSize, "pickQuickSize");

  const confirmBtn = document.getElementById("quickSizeConfirmBtn");
  confirmBtn.textContent = goToCheckoutAfter ? "Buy" : "Add to cart";
  confirmBtn.onclick = () => {
    if (!quickSelectedSize) {
      showToast("Please select an available size.", "error");
      return;
    }
    const ok = addToCart(quickSizeProductId, quickSelectedSize, 1);
    closeQuickSizeModal();
    if (ok && goToCheckoutAfter) {
      openOrderPage();
    }
  };

  document.getElementById("quickSizeModal").classList.remove("hidden");
}

function closeQuickSizeModal() {
  document.getElementById("quickSizeModal").classList.add("hidden");
  quickSizeProductId = null;
}

function pickQuickSize(btnEl, size) {
  quickSelectedSize = size;
  document.querySelectorAll("#quickSizeOptions .size-btn:not(:disabled)").forEach(b => b.classList.remove("active"));
  btnEl.classList.add("active");
}

// --- Product Detail & Fullscreen View ---
function openProductDetail(id) {
  const prod = products.find(p => Number(p.id) === Number(id));
  if (!prod) return;

  activeDetailProduct = prod;
  activeDetailImageIndex = 0;

  const firstAvail = getFirstAvailableSize(prod);
  const hasStock = prod.stock > 0 || Boolean(firstAvail);
  selectedSize = firstAvail || (prod.size_stock?.[0]?.size || "M");

  hideAllMainViews();
  pushView();
  document.getElementById("productDetailView").classList.remove("hidden");

  document.getElementById("detailCatTag").textContent = prod.category;
  document.getElementById("detailName").textContent = prod.name;
  document.getElementById("detailPrice").textContent = `Tk ${prod.price}`;
  document.getElementById("detailDesc").textContent = prod.description || "";

  const stockBadge = document.getElementById("detailStockBadge");
  const cartBtn = document.getElementById("detailAddBtn");
  const buyBtn = document.getElementById("detailBuyBtn");

  if (!hasStock) {
    stockBadge.textContent = "Out of Stock";
    stockBadge.className = "stock-pill out";
    cartBtn.disabled = true;
    buyBtn.disabled = true;
    cartBtn.textContent = "Stock Out";
    buyBtn.textContent = "Stock Out";
  } else {
    const displayStock = Math.max(Number(prod.stock) || 0, getTotalStockFromSizes(prod.size_stock));
    stockBadge.textContent = `${displayStock} total in stock`;
    stockBadge.className = "stock-pill";
    cartBtn.disabled = false;
    buyBtn.disabled = false;
    cartBtn.textContent = "Add to cart";
    buyBtn.textContent = "Buy";
  }

  document.getElementById("sizeSelector").innerHTML = buildSizeButtonsHtml(prod, selectedSize, "selectSize");

  cartBtn.onclick = () => {
    const targetProd = activeDetailProduct || prod;
    const chosen = selectedSize || getFirstAvailableSize(targetProd) || "M";
    addToCart(targetProd.id, chosen, 1);
  };

  buyBtn.onclick = () => {
    const targetProd = activeDetailProduct || prod;
    const chosen = selectedSize || getFirstAvailableSize(targetProd) || "M";
    if (addToCart(targetProd.id, chosen, 1)) {
      openOrderPage();
    }
  };

  renderDetailGallery();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderDetailGallery() {
  if (!activeDetailProduct) return;
  const imgs = activeDetailProduct.images || [];
  const mainImg = document.getElementById("detailMainImg");
  const thumbRow = document.getElementById("detailThumbRow");

  mainImg.src = imgs[activeDetailImageIndex] || imgs[0] || "";
  mainImg.alt = activeDetailProduct.name;

  thumbRow.innerHTML = imgs.map((src, idx) => `
    <img
      src="${escapeHtml(src)}"
      alt="Photo ${idx + 1}"
      loading="lazy"
      class="thumb-img ${idx === activeDetailImageIndex ? "active" : ""}"
      onclick="selectDetailImage(${idx})"
    />
  `).join("");
}

function selectDetailImage(index) {
  activeDetailImageIndex = index;
  renderDetailGallery();
}

function selectSize(btnEl, size) {
  selectedSize = size;
  document.querySelectorAll("#sizeSelector .size-btn:not(:disabled)").forEach(b => b.classList.remove("active"));
  btnEl.classList.add("active");
}

function openFullscreenViewer() {
  if (!activeDetailProduct || !activeDetailProduct.images.length) return;
  document.getElementById("fullscreenViewer").classList.remove("hidden");
  updateFullscreenImage();
}

function closeFullscreenViewer() {
  document.getElementById("fullscreenViewer").classList.add("hidden");
}

function updateFullscreenImage() {
  const imgs = activeDetailProduct.images;
  document.getElementById("fsImage").src = imgs[activeDetailImageIndex];
  document.getElementById("fsCounter").textContent = `${activeDetailImageIndex + 1} / ${imgs.length}`;
  renderDetailGallery();
}

function fsNextImage() {
  const total = activeDetailProduct.images.length;
  activeDetailImageIndex = (activeDetailImageIndex + 1) % total;
  updateFullscreenImage();
}

function fsPrevImage() {
  const total = activeDetailProduct.images.length;
  activeDetailImageIndex = (activeDetailImageIndex - 1 + total) % total;
  updateFullscreenImage();
}

function setupFullscreenSwipe() {
  const area = document.getElementById("fsImgArea");
  if (!area) return;
  let startX = 0;

  area.addEventListener("touchstart", e => {
    startX = e.changedTouches[0].screenX;
  }, { passive: true });

  area.addEventListener("touchend", e => {
    const endX = e.changedTouches[0].screenX;
    const diff = startX - endX;
    if (Math.abs(diff) > 45) {
      if (diff > 0) fsNextImage();
      else fsPrevImage();
    }
  }, { passive: true });
}

// --- Cart & Quantity Management (Per-Size Stock Aware) ---
function getQtyInBagForProductAndSize(productId, size) {
  const targetSz = String(size || "").toUpperCase();
  return cart
    .filter(item => Number(item.id) === Number(productId) && String(item.size || "").toUpperCase() === targetSz)
    .reduce((sum, item) => sum + item.qty, 0);
}

function addToCart(productId, size, addQty = 1) {
  const prod = products.find(item => Number(item.id) === Number(productId));
  if (!prod) {
    showToast("Product not found.", "error");
    return false;
  }

  let chosenSize = String(size || getFirstAvailableSize(prod) || "M").toUpperCase();
  let sizeStockLimit = getStockForSize(prod, chosenSize);

  if (sizeStockLimit <= 0) {
    const fallbackSize = getFirstAvailableSize(prod);
    if (fallbackSize) {
      chosenSize = fallbackSize.toUpperCase();
      sizeStockLimit = getStockForSize(prod, chosenSize);
    } else if (Number(prod.stock) > 0) {
      sizeStockLimit = Number(prod.stock);
    }
  }

  if (sizeStockLimit <= 0) {
    showToast(`Size ${chosenSize} is out of stock.`, "error");
    return false;
  }

  const currentInBag = getQtyInBagForProductAndSize(prod.id, chosenSize);
  if (currentInBag + addQty > sizeStockLimit) {
    showToast(`Only ${sizeStockLimit} left in size ${chosenSize} for ${prod.name}.`, "error");
    return false;
  }

  const existing = cart.find(item => Number(item.id) === Number(prod.id) && String(item.size).toUpperCase() === chosenSize);
  if (existing) {
    existing.qty += addQty;
  } else {
    cart.push({ id: prod.id, size: chosenSize, qty: addQty });
  }

  saveCartToStorage();
  updateCart();
  showToast(`${prod.name} (${chosenSize}) added to cart.`, "success");
  return true;
}

function changeCartQty(index, delta) {
  const entry = cart[index];
  if (!entry) return;

  const prod = products.find(p => Number(p.id) === Number(entry.id));
  const nextQty = entry.qty + delta;

  if (nextQty <= 0) {
    cart.splice(index, 1);
  } else {
    const limit = prod ? getStockForSize(prod, entry.size) : 0;
    if (prod && nextQty > limit) {
      showToast(`Only ${limit} left in size ${entry.size}.`, "error");
      return;
    }
    entry.qty = nextQty;
  }

  saveCartToStorage();
  updateCart();
}

function pruneCart() {
  if (products.length === 0) return false;
  const before = cart.length;
  let clamped = false;

  cart = cart.filter(item => {
    const prod = products.find(p => Number(p.id) === Number(item.id));
    if (!prod) return false;
    const limit = getStockForSize(prod, item.size);
    if (limit <= 0) return false;
    if (item.qty > limit) {
      item.qty = limit;
      clamped = true;
    }
    return true;
  });

  const changed = cart.length !== before || clamped;
  if (changed) {
    saveCartToStorage();
    showToast("Some bag items were removed or reduced because of stock changes.", "info");
  }
  return changed;
}

function removeFromCart(index) {
  cart.splice(index, 1);
  saveCartToStorage();
  updateCart();
}

function updateCart() {
  const totalCount = cart.reduce((sum, item) => sum + item.qty, 0);
  const countEl = document.getElementById("cartCount");
  if (countEl) countEl.textContent = totalCount;

  const list = document.getElementById("cartList");
  let subtotal = 0;

  if (list) {
    if (cart.length === 0) {
      list.innerHTML = `<p class="sec-sub" style="text-align:center; padding:12px 0;">Your cart is empty.</p>`;
    } else {
      list.innerHTML = cart.map((entry, idx) => {
        const prod = products.find(p => Number(p.id) === Number(entry.id));
        if (!prod) return "";
        const lineTotal = prod.price * entry.qty;
        subtotal += lineTotal;

        return `
          <div class="cart-item">
            <div>
              <b>${escapeHtml(prod.name)}</b> <span class="sec-sub">(${escapeHtml(entry.size)})</span><br/>
              <span class="price" style="font-size:12px;">Tk ${lineTotal}</span>
              <span class="sec-sub"> • Tk ${prod.price} each</span>
            </div>
            <div class="qty-controls">
              <button type="button" class="qty-btn" onclick="changeCartQty(${idx}, -1)">-</button>
              <span class="qty-num">${entry.qty}</span>
              <button type="button" class="qty-btn" onclick="changeCartQty(${idx}, 1)">+</button>
              <button type="button" class="remove-btn" onclick="removeFromCart(${idx})">Remove</button>
            </div>
          </div>
        `;
      }).join("");
    }
  }

  const fees = getCalculatedFees(subtotal);
  const subEl = document.getElementById("cartSubtotal");
  const delEl = document.getElementById("cartDeliveryFee");
  const codEl = document.getElementById("cartCodFee");
  const totEl = document.getElementById("cartTotal");

  if (subEl) subEl.textContent = `Tk ${subtotal}`;
  if (delEl) delEl.textContent = `Tk ${fees.deliveryFee}`;
  if (codEl) codEl.textContent = `Tk ${fees.codFee}`;
  if (totEl) totEl.textContent = `Tk ${fees.total}`;
}

function openOrderPage() {
  hideAllMainViews();
  pushView();
  document.getElementById("orderPageView").classList.remove("hidden");
  handleDeliveryOrPaymentChange();
  updateCart();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function handleDeliveryOrPaymentChange() {
  const method = document.getElementById("payMethod")?.value || "";
  const trxBox = document.getElementById("trxSection");
  const trxInput = document.getElementById("trxInput");

  if (trxBox && trxInput) {
    if (method === "bKash" || method === "Nagad") {
      trxBox.classList.remove("hidden");
      trxInput.required = true;
    } else {
      trxBox.classList.add("hidden");
      trxInput.required = false;
      trxInput.value = "";
    }
  }

  updateCart();
}

function isValidBdPhone(phone) {
  return /^01[3-9][0-9]{8}$/.test(phone);
}

async function submitOrder(e) {
  e.preventDefault();
  if (!requireDatabase()) return;

  pruneCart();
  if (cart.length === 0) {
    showToast("Add at least one item before buying.", "error");
    return;
  }

  const name = document.getElementById("cName").value.trim();
  const phone = document.getElementById("cPhone").value.trim();
  const address = document.getElementById("cAddress").value.trim();
  const zone = document.getElementById("deliveryZone").value;
  const method = document.getElementById("payMethod").value;
  const trx = method === "COD" ? "COD" : document.getElementById("trxInput").value.trim();

  if (!method || !["COD", "bKash", "Nagad"].includes(method)) {
    showToast("Please select a payment method first.", "error");
    return;
  }

  if (!zone) {
    showToast("Please select a delivery area.", "error");
    return;
  }

  if (!isValidBdPhone(phone)) {
    showToast("Enter a valid 11-digit BD number (01XXXXXXXXX).", "error");
    return;
  }

  const itemsPayload = cart.map(item => ({
    product_id: item.id,
    size: item.size,
    qty: item.qty
  }));

  const orderedItemsSnapshot = cart.map(item => {
    const foundProd = products.find(p => Number(p.id) === Number(item.id));
    const unitPrice = foundProd ? Number(foundProd.price) || 0 : 0;
    return {
      name: foundProd ? foundProd.name : `Item #${item.id}`,
      size: item.size,
      qty: item.qty,
      unitPrice,
      lineTotal: unitPrice * item.qty
    };
  });

  const subtotalSnapshot = cart.reduce((sum, item) => {
    const foundProd = products.find(p => Number(p.id) === Number(item.id));
    return sum + (foundProd ? foundProd.price * item.qty : 0);
  }, 0);

  const feesSnapshot = getCalculatedFees(subtotalSnapshot);
  const zoneLabel = zone === "outside_dhaka" ? "Outside Dhaka" : "Inside Dhaka";

  const submitBtn = document.getElementById("confirmOrderBtn");
  submitBtn.disabled = true;
  submitBtn.textContent = "Confirming Buy...";

  try {
    const { data, error } = await sbClient.rpc("place_order", {
      p_customer_name: name,
      p_phone: phone,
      p_address: address,
      p_payment_method: method,
      p_trx_id: trx,
      p_items: itemsPayload,
      p_delivery_zone: zone
    });

    if (error) {
      throw new Error(error.message);
    }

    const created = Array.isArray(data) ? data[0] : data;
    const rpcTotal = Number(created?.out_total);
    const finalTotal = Number.isFinite(rpcTotal) && rpcTotal > 0 ? rpcTotal : feesSnapshot.total;
    const finalDelivery = created?.out_delivery_fee != null ? Number(created.out_delivery_fee) : feesSnapshot.deliveryFee;
    const finalCod = created?.out_cod_fee != null ? Number(created.out_cod_fee) : feesSnapshot.codFee;

    cart = [];
    saveCartToStorage();
    updateCart();
    e.target.reset();
    handleDeliveryOrPaymentChange();
    await loadProducts();

    showReceiptView({
      orderNumber: created?.out_order_number || `#${created?.out_order_id || ""}`,
      customerName: name,
      phone,
      address: `${address} (${zoneLabel})`,
      items: orderedItemsSnapshot,
      paymentMethod: method,
      trxId: trx,
      deliveryFee: finalDelivery,
      codFee: finalCod,
      total: finalTotal,
      status: created?.out_status || "Pending"
    });

    showToast("Order confirmed!", "success");
  } catch (err) {
    showToast(err.message || "Could not place order.", "error");
    loadProducts();
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Confirm Buy";
  }
}

// --- QR Code (qrcode-generator library, loaded in index.html) ---
function generateQrDataUrl(text) {
  if (typeof window.qrcode !== "function") {
    showToast("QR library unavailable right now.", "info");
    return "";
  }
  try {
    const qr = window.qrcode(0, "M");
    qr.addData(String(text || window.location.href));
    qr.make();
    return qr.createDataURL(8, 12);
  } catch {
    return "";
  }
}

// --- Last receipt (kept on this device) ---
function saveLastReceipt(info) {
  try {
    localStorage.setItem(LAST_RECEIPT_KEY, JSON.stringify(info));
  } catch {
    // Ignore storage errors
  }
  refreshLastReceiptBtn();
}

function refreshLastReceiptBtn() {
  const btn = document.getElementById("lastReceiptBtn");
  if (!btn) return;
  let has = false;
  try {
    has = Boolean(localStorage.getItem(LAST_RECEIPT_KEY));
  } catch {
    has = false;
  }
  btn.classList.toggle("hidden", !has);
}

function viewLastReceipt() {
  try {
    const raw = localStorage.getItem(LAST_RECEIPT_KEY);
    if (raw) showReceiptView(JSON.parse(raw));
  } catch {
    showToast("Could not open the last slip.", "error");
  }
}

function showReceiptView(info) {
  hideAllMainViews();
  pushView();
  document.getElementById("orderSuccessView").classList.remove("hidden");

  const isCod = String(info.paymentMethod || "").toUpperCase() === "COD";
  const paymentBadgeText = isCod ? "PENDING" : "VERIFYING";
  const qrTargetUrl = (typeof QR_CODE_URL === "string" && QR_CODE_URL.trim())
    ? QR_CODE_URL.trim()
    : window.location.href;
  const qrCaption = "Dripnova-store";
  const qrDataUrl = generateQrDataUrl(qrTargetUrl);

  const receiptObj = {
    ...info,
    paymentBadgeText,
    qrTargetUrl,
    qrCaption,
    qrDataUrl
  };

  latestReceiptData = receiptObj;
  saveLastReceipt(receiptObj);

  const itemsList = Array.isArray(info.items) && info.items.length > 0 ? info.items : [];
  const itemsHtml = itemsList.length > 0
    ? itemsList.map(i => {
        const qty = Number(i.qty) || 1;
        const lineAmt = Number.isFinite(Number(i.lineTotal))
          ? Number(i.lineTotal)
          : (Number(i.unitPrice) || 0) * qty;
        return `
          <div class="ticket-item-line">
            <span class="ticket-item-name">${escapeHtml(i.name)} (${escapeHtml(i.size)} x${qty})</span>
            <span class="ticket-item-price">${lineAmt > 0 ? `Tk ${lineAmt}` : `${qty} pcs`}</span>
          </div>
        `;
      }).join("")
    : `<div class="ticket-item-line"><span class="ticket-item-name">Selected Store Items</span></div>`;

  document.getElementById("receiptCard").innerHTML = `
    <div id="printableSlipCard" class="ticket-card">
      <div class="ticket-perf-edge"></div>
      <div class="ticket-punch-hole"></div>

      <div class="ticket-content">
        <div class="ticket-top-meta">
          <div>
            <div>DRIPNOVA • OFFICIAL PASS</div>
            <div>ORDER CONFIRMED</div>
          </div>
          <div style="text-align:right;">
            <div>N°</div>
            <div>${escapeHtml(info.orderNumber)}</div>
          </div>
        </div>

        <div class="ticket-hero-block">
          <div class="ticket-hero-title">Order Confirmed</div>
          <div class="ticket-hero-sub">Dripnova • Digital Order Slip</div>
          <span class="ticket-stamp ${isCod ? "" : "verifying"}">${paymentBadgeText}</span>
        </div>

        <div class="ticket-note-line">
          THANK YOU, ${escapeHtml(info.customerName)} — SAVE YOUR ORDER NO FOR TRACKING
        </div>

        <hr class="ticket-dashed" />

        <div class="ticket-section-label">ORDER ITEMS</div>
        <div class="ticket-items-list">${itemsHtml}</div>

        <hr class="ticket-dashed" />

        <div class="ticket-rows">
          <div class="ticket-row">
            <span class="ticket-key">PHONE</span>
            <span class="ticket-val">${escapeHtml(info.phone)}</span>
          </div>
          <div class="ticket-row">
            <span class="ticket-key">ADDRESS</span>
            <span class="ticket-val">${escapeHtml(info.address)}</span>
          </div>
          <div class="ticket-row">
            <span class="ticket-key">DELIVERY</span>
            <span class="ticket-val">Tk ${Number(info.deliveryFee) || 0}</span>
          </div>
          <div class="ticket-row">
            <span class="ticket-key">COD EXTRA</span>
            <span class="ticket-val">Tk ${Number(info.codFee) || 0}</span>
          </div>
          <div class="ticket-row">
            <span class="ticket-key">PAYMENT</span>
            <span class="ticket-val">${escapeHtml(info.paymentMethod)} (${paymentBadgeText}) • Trx: ${escapeHtml(info.trxId)}</span>
          </div>
        </div>

        <hr class="ticket-dashed" />

        <div class="ticket-bottom">
          <div class="ticket-qr-box">
            ${qrDataUrl ? `<img src="${qrDataUrl}" alt="Dripnova-store QR Code" class="ticket-qr-img" />` : ""}
            <div class="ticket-qr-code">${escapeHtml(qrCaption)}</div>
          </div>

          <div class="ticket-total-box">
            <div class="ticket-total-label">TOTAL PAYABLE</div>
            <div class="ticket-total-val">Tk ${Number(info.total) || 0}</div>
          </div>
        </div>
      </div>
    </div>

    <button type="button" class="download-slip-btn" onclick="downloadReceiptImage()">
      Download Slip (Image)
    </button>
  `;

  window.scrollTo({ top: 0, behavior: "smooth" });
}

function wrapCanvasText(ctx, text, maxWidth) {
  const words = String(text || "").split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const lines = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const test = current + " " + words[i];
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

function downloadReceiptImage() {
  if (!latestReceiptData) {
    showToast("No receipt available to download.", "error");
    return;
  }

  const info = latestReceiptData;
  const items = Array.isArray(info.items) ? info.items : [];
  const scale = 2;
  const width = 440;
  const leftX = 48;
  const rightX = width - 24;
  const contentW = rightX - leftX;

  const measureCanvas = document.createElement("canvas");
  const mCtx = measureCanvas.getContext("2d");

  const addrLines = wrapCanvasText(mCtx, info.address || "", contentW - 105);
  const itemsHeight = Math.max(28, items.length * 26 + 16);
  const extraAddrHeight = Math.max(0, (addrLines.length - 1) * 18);
  const totalHeight = 450 + itemsHeight + extraAddrHeight;

  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = totalHeight * scale;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);

  ctx.fillStyle = "#f3efe6";
  ctx.fillRect(0, 0, width, totalHeight);

  ctx.fillStyle = "#e7e1d3";
  ctx.fillRect(0, 0, 26, totalHeight);
  ctx.strokeStyle = "#b8b09e";
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  ctx.moveTo(26, 0);
  ctx.lineTo(26, totalHeight);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = "#111113";
  ctx.beginPath();
  ctx.arc(13, 108, 5, 0, Math.PI * 2);
  ctx.fill();

  let y = 30;

  ctx.fillStyle = "#27272a";
  ctx.font = "bold 12px monospace";
  ctx.textAlign = "left";
  ctx.fillText("DRIPNOVA • OFFICIAL PASS", leftX, y);
  ctx.textAlign = "right";
  ctx.fillText(`N° ${info.orderNumber}`, rightX, y);

  y += 18;
  ctx.textAlign = "left";
  ctx.fillText("ORDER CONFIRMED", leftX, y);

  y += 34;
  ctx.fillStyle = "#141416";
  ctx.font = "italic bold 30px Georgia, serif";
  ctx.fillText("Order Confirmed", leftX, y);

  y += 22;
  ctx.fillStyle = "#27272a";
  ctx.font = "italic 16px Georgia, serif";
  ctx.fillText("Dripnova • Digital Order Slip", leftX, y);

  y += 16;
  const stampColor = info.paymentBadgeText === "VERIFYING" ? "#b45309" : "#b91c1c";
  ctx.strokeStyle = stampColor;
  ctx.fillStyle = stampColor;
  ctx.lineWidth = 2;
  ctx.strokeRect(leftX, y, 96, 24);
  ctx.font = "bold 12px monospace";
  ctx.textAlign = "center";
  ctx.fillText(info.paymentBadgeText, leftX + 48, y + 16);
  ctx.textAlign = "left";

  y += 42;
  ctx.fillStyle = "#27272a";
  ctx.font = "bold 12px monospace";
  const thankLines = wrapCanvasText(ctx, `THANK YOU, ${info.customerName} — SAVE YOUR ORDER NO FOR TRACKING`, contentW);
  thankLines.forEach(line => {
    ctx.fillText(line, leftX, y);
    y += 16;
  });

  y += 4;
  ctx.strokeStyle = "#9ca3af";
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  ctx.moveTo(leftX, y);
  ctx.lineTo(rightX, y);
  ctx.stroke();
  ctx.setLineDash([]);

  y += 20;
  ctx.fillStyle = "#3f3f46";
  ctx.font = "bold 12px monospace";
  ctx.fillText("ORDER ITEMS", leftX, y);
  y += 20;

  ctx.font = "bold 13px monospace";
  items.forEach(item => {
    const qty = Number(item.qty) || 1;
    const amt = Number.isFinite(Number(item.lineTotal))
      ? Number(item.lineTotal)
      : (Number(item.unitPrice) || 0) * qty;
    ctx.fillStyle = "#18181b";
    ctx.textAlign = "left";
    ctx.fillText(`${item.name} (${item.size} x${qty})`, leftX, y);
    ctx.textAlign = "right";
    ctx.fillText(amt > 0 ? `Tk ${amt}` : `${qty} pcs`, rightX, y);
    y += 24;
  });

  y += 2;
  ctx.strokeStyle = "#9ca3af";
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  ctx.moveTo(leftX, y);
  ctx.lineTo(rightX, y);
  ctx.stroke();
  ctx.setLineDash([]);

  y += 20;
  const rows = [
    ["PHONE", String(info.phone || "")],
    ["ADDRESS", String(info.address || "")],
    ["DELIVERY", `Tk ${Number(info.deliveryFee) || 0}`],
    ["COD EXTRA", `Tk ${Number(info.codFee) || 0}`],
    ["PAYMENT", `${info.paymentMethod} (${info.paymentBadgeText}) • Trx: ${info.trxId}`]
  ];

  rows.forEach(([k, v]) => {
    const wrapped = wrapCanvasText(ctx, v, contentW - 100);
    ctx.fillStyle = "#3f3f46";
    ctx.font = "bold 12px monospace";
    ctx.textAlign = "left";
    ctx.fillText(k, leftX, y);

    ctx.fillStyle = "#18181b";
    ctx.font = "bold 12.5px monospace";
    ctx.textAlign = "right";
    wrapped.forEach((line, idx) => {
      ctx.fillText(line, rightX, y + idx * 17);
    });
    y += Math.max(22, wrapped.length * 17 + 4);
  });

  y += 4;
  ctx.strokeStyle = "#9ca3af";
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  ctx.moveTo(leftX, y);
  ctx.lineTo(rightX, y);
  ctx.stroke();
  ctx.setLineDash([]);

  y += 16;
  const qrImg = new Image();
  qrImg.onload = () => {
    if (qrImg.naturalWidth) ctx.drawImage(qrImg, leftX, y, 88, 88);

    ctx.fillStyle = "#27272a";
    ctx.font = "bold 11.5px monospace";
    ctx.textAlign = "left";
    ctx.fillText(info.qrCaption || "Dripnova-store", leftX, y + 104);

    ctx.textAlign = "right";
    ctx.fillStyle = "#3f3f46";
    ctx.font = "bold 12px monospace";
    ctx.fillText("TOTAL PAYABLE", rightX, y + 26);

    ctx.fillStyle = "#c2410c";
    ctx.font = "bold 24px monospace";
    ctx.fillText(`Tk ${Number(info.total) || 0}`, rightX, y + 54);

    const link = document.createElement("a");
    link.download = `DRIPNOVA-Slip-${String(info.orderNumber || "Order").replace(/[^a-zA-Z0-9-_]/g, "")}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();

    showToast("Slip image downloaded!", "success");
  };
  qrImg.onerror = qrImg.onload;
  qrImg.src = info.qrDataUrl || "data:,";
}

// --- Auth & View Navigation ---
function openLoginModal() {
  if (currentAuthUser) {
    logoutUser();
    return;
  }
  document.getElementById("loginModal").classList.remove("hidden");
}

function closeLoginModal() {
  document.getElementById("loginModal").classList.add("hidden");
}

async function loginUser(e) {
  e.preventDefault();
  if (!requireDatabase()) return;

  const email = document.getElementById("loginEmail").value.trim();
  const password = document.getElementById("loginPass").value;

  const { data, error } = await sbClient.auth.signInWithPassword({ email, password });
  if (error) {
    showToast("Login failed: " + error.message, "error");
    return;
  }

  await applyUserProfile(data.user);
  closeLoginModal();
  showToast("Logged in successfully.", "success");

  if (userRole === "admin") {
    await loadFeeSettings();
    await loadOrders();
    openAdminView();
  } else {
    goHomeView();
  }
}

async function logoutUser() {
  if (!sbClient) return;
  await sbClient.auth.signOut();
  userRole = "visitor";
  currentAuthUser = null;
  showToast("Logged out.", "info");
  goHomeView();
}

function hideAllMainViews() {
  document.getElementById("visitorView").classList.add("hidden");
  document.getElementById("productDetailView").classList.add("hidden");
  document.getElementById("orderPageView").classList.add("hidden");
  document.getElementById("orderSuccessView").classList.add("hidden");
  document.getElementById("adminView").classList.add("hidden");
}

function pushView() {
  try {
    if (!history.state || !history.state.dn) history.pushState({ dn: 1 }, "");
  } catch {
    // Ignore history errors
  }
}

window.addEventListener("popstate", () => {
  closeFullscreenViewer();
  closeQuickSizeModal();
  closeLoginModal();
  hideAllMainViews();
  document.getElementById("visitorView").classList.remove("hidden");
});

function goHomeView(e) {
  if (e) e.preventDefault();
  try {
    if (history.state && history.state.dn) history.replaceState(null, "");
  } catch {
    // Ignore history errors
  }
  hideAllMainViews();
  document.getElementById("visitorView").classList.remove("hidden");
}

async function openAdminView() {
  if (userRole !== "admin") {
    showToast("Admin access only.", "error");
    return;
  }
  hideAllMainViews();
  pushView();
  document.getElementById("adminView").classList.remove("hidden");
  renderDraftSizeBuilder();
  await loadFeeSettings();
  await loadCategories();
  await loadProducts();
  await loadOrders();
}

// --- Admin: Categories ---
function renderCategorySelect() {
  const select = document.getElementById("pCat");
  select.innerHTML = `<option value="">Select Category</option>` + categories.map(c =>
    `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`
  ).join("");
}

function renderAdminCategories() {
  const box = document.getElementById("adminCategoryList");
  if (!box) return;
  if (categories.length === 0) {
    box.innerHTML = `<p class="sec-sub">No categories created yet.</p>`;
    return;
  }
  box.innerHTML = categories.map(c => {
    const linkedCount = products.filter(p => p.category.toLowerCase() === c.name.toLowerCase()).length;
    return `
      <div class="admin-prod-row">
        <div>
          <b>${escapeHtml(c.name)}</b><br/>
          <span class="sec-sub">${linkedCount} product(s)</span>
        </div>
        <button
          type="button"
          class="remove-btn"
          data-id="${c.id}"
          data-name="${escapeHtml(c.name)}"
          onclick="deleteCategory(Number(this.dataset.id), this.dataset.name)"
        >
          Delete
        </button>
      </div>
    `;
  }).join("");
}

async function addCategory(e) {
  e.preventDefault();
  if (!requireDatabase() || userRole !== "admin") return;

  const name = document.getElementById("newCatName").value.trim();
  if (!name) return;

  const { error } = await sbClient.from("categories").insert([{ name }]);
  if (error) {
    showToast("Failed to add category: " + error.message, "error");
    return;
  }

  document.getElementById("newCatName").value = "";
  showToast("Category added.", "success");
  await loadCategories();
}

async function deleteCategory(id, catName) {
  if (!requireDatabase() || userRole !== "admin") return;

  const linked = products.filter(p => p.category.toLowerCase() === String(catName).toLowerCase());
  if (linked.length > 0) {
    showToast(`Cannot delete "${catName}": ${linked.length} product(s) use it.`, "error");
    return;
  }

  if (!confirm(`Delete category "${catName}"?`)) return;

  const { error } = await sbClient.from("categories").delete().eq("id", id);
  if (error) {
    showToast("Failed to delete category: " + error.message, "error");
    return;
  }

  showToast("Category deleted.", "success");
  await loadCategories();
}

// --- Admin: Per-Size Stock Builder ---
function renderDraftSizeBuilder() {
  const container = document.getElementById("sizeStockRows");
  if (!container) return;

  container.innerHTML = draftSizeStock.map((item, idx) => `
    <div class="size-stock-item">
      <span class="size-stock-label">${escapeHtml(item.size)}</span>
      <input
        type="number"
        min="0"
        value="${Number(item.qty) || 0}"
        class="size-stock-input"
        onchange="updateDraftSizeQty(${idx}, this.value)"
      />
    </div>
  `).join("");
}

function updateDraftSizeQty(idx, val) {
  if (!draftSizeStock[idx]) return;
  draftSizeStock[idx].qty = Math.max(0, Number(val) || 0);
}

function addCustomSizeRow() {
  const nameInput = document.getElementById("customSizeInput");
  const qtyInput = document.getElementById("customSizeQty");
  if (!nameInput || !qtyInput) return;

  const sz = nameInput.value.trim().toUpperCase();
  const qty = Math.max(0, Number(qtyInput.value) || 0);

  if (!sz) {
    showToast("Enter a size name first (e.g. XXL).", "error");
    return;
  }

  const existingIdx = draftSizeStock.findIndex(s => s.size.toUpperCase() === sz);
  if (existingIdx >= 0) {
    draftSizeStock[existingIdx].qty = qty;
  } else {
    draftSizeStock.push({ size: sz, qty });
  }

  nameInput.value = "";
  qtyInput.value = "0";
  renderDraftSizeBuilder();
  showToast(`Size ${sz} set to ${qty}.`, "success");
}

// --- Client-Side Image Compression & Storage Upload ---
function compressImageFile(file) {
  return new Promise(resolve => {
    const reader = new FileReader();
    reader.onload = ev => {
      const img = new Image();
      img.onload = () => {
        const maxWidth = 900;
        let width = img.width;
        let height = img.height;

        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);

        canvas.toBlob(
          blob => {
            if (blob) {
              const cleanName = (file.name || "photo").replace(/\.[^.]+$/, "") + ".jpg";
              resolve(new File([blob], cleanName, { type: "image/jpeg" }));
            } else {
              resolve(file);
            }
          },
          "image/jpeg",
          0.82
        );
      };
      img.onerror = () => resolve(file);
      img.src = ev.target.result;
    };
    reader.onerror = () => resolve(file);
    reader.readAsDataURL(file);
  });
}

function triggerGalleryPicker() {
  const input = document.getElementById("pFileInput");
  const statusText = document.getElementById("uploadStatusText");
  if (!input) return;
  input.value = "";

  try {
    input.click();
    setTimeout(() => {
      if (selectedFilesQueue.length === 0 && statusText) {
        statusText.textContent = "Gallery blocked in preview? Open in Chrome or paste Image URLs below.";
      }
    }, 1200);
  } catch {
    if (statusText) {
      statusText.textContent = "File picker unavailable here. Paste Image URLs below.";
    }
  }
}

async function handleStorageFiles(e) {
  const rawFiles = Array.from(e.target.files || []);
  localPreviewUrls.forEach(url => URL.revokeObjectURL(url));
  localPreviewUrls = [];
  selectedFilesQueue = [];

  const strip = document.getElementById("uploadPreviewStrip");
  const statusText = document.getElementById("uploadStatusText");
  strip.innerHTML = "";

  if (rawFiles.length === 0) {
    statusText.textContent = "No photos selected";
    return;
  }

  isPreparingFiles = true;
  statusText.textContent = `Preparing ${rawFiles.length} photo(s)...`;

  try {
    for (const file of rawFiles) {
      const compressedFile = await compressImageFile(file);
      selectedFilesQueue.push(compressedFile);

      const objectUrl = URL.createObjectURL(compressedFile);
      localPreviewUrls.push(objectUrl);

      const img = document.createElement("img");
      img.src = objectUrl;
      img.alt = compressedFile.name;
      strip.appendChild(img);
    }

    statusText.textContent = `${selectedFilesQueue.length} photo(s) ready`;
  } finally {
    isPreparingFiles = false;
  }
}

async function uploadImagesToStorage(files) {
  const uploadedUrls = [];

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const ext = (file.name.split(".").pop() || "jpg").toLowerCase();
    const filePath = `tees/${Date.now()}_${i}_${Math.random().toString(36).slice(2, 7)}.${ext}`;

    const { error: uploadError } = await sbClient.storage
      .from(STORAGE_BUCKET)
      .upload(filePath, file, {
        cacheControl: "3600",
        upsert: false
      });

    if (uploadError) {
      throw new Error(uploadError.message);
    }

    const { data: publicUrlData } = sbClient.storage
      .from(STORAGE_BUCKET)
      .getPublicUrl(filePath);

    if (publicUrlData?.publicUrl) {
      uploadedUrls.push(publicUrlData.publicUrl);
    }
  }

  return uploadedUrls;
}

function extractStoragePathFromUrl(publicUrl) {
  try {
    const marker = `/storage/v1/object/public/${STORAGE_BUCKET}/`;
    const idx = publicUrl.indexOf(marker);
    if (idx === -1) return null;
    return decodeURIComponent(publicUrl.slice(idx + marker.length).split("?")[0]);
  } catch {
    return null;
  }
}

async function deleteProductStorageFiles(imageUrls) {
  const paths = (imageUrls || [])
    .map(extractStoragePathFromUrl)
    .filter(Boolean);

  if (paths.length === 0) return;

  const { error } = await sbClient.storage
    .from(STORAGE_BUCKET)
    .remove(paths);

  if (error) {
    showToast("Warning: Could not remove some storage files: " + error.message, "error");
  }
}

async function addProduct(e) {
  e.preventDefault();
  if (!requireDatabase() || userRole !== "admin") return;

  if (isPreparingFiles) {
    showToast("Photos are still being prepared...", "info");
    return;
  }

  const urlField = document.getElementById("pUrls");
  const urlText = urlField ? urlField.value.trim() : "";
  const manualUrls = urlText
    ? urlText.split(",").map(u => u.trim()).filter(isSafeUrl)
    : [];

  if (selectedFilesQueue.length === 0 && manualUrls.length === 0) {
    showToast("Select photos or enter at least one valid Image URL.", "error");
    return;
  }

  const cleanSizes = draftSizeStock
    .map(s => ({ size: String(s.size || "").trim().toUpperCase(), qty: Math.max(0, Number(s.qty) || 0) }))
    .filter(s => Boolean(s.size));

  if (cleanSizes.length === 0) {
    showToast("Add at least one size.", "error");
    return;
  }

  const totalStockVal = getTotalStockFromSizes(cleanSizes);
  const priceVal = Number(document.getElementById("pPrice").value);
  if (priceVal <= 0) {
    showToast("Price must be greater than 0.", "error");
    return;
  }

  const publishBtn = document.getElementById("publishBtn");
  const statusText = document.getElementById("uploadStatusText");
  publishBtn.disabled = true;

  let uploadedUrls = [];
  try {
    if (selectedFilesQueue.length > 0) {
      statusText.textContent = "Uploading photos to storage...";
      uploadedUrls = await uploadImagesToStorage(selectedFilesQueue);
    }

    const finalImages = [...uploadedUrls, ...manualUrls];

    const productPayload = {
      name: document.getElementById("pName").value.trim().toUpperCase(),
      price: priceVal,
      stock: totalStockVal,
      size_stock: cleanSizes,
      category: document.getElementById("pCat").value,
      description: document.getElementById("pDesc").value.trim(),
      featured: document.getElementById("pFeatured").checked,
      images: finalImages
    };

    const { error } = await sbClient.from("products").insert([productPayload]);
    if (error) {
      throw new Error(error.message);
    }

    selectedFilesQueue = [];
    localPreviewUrls.forEach(url => URL.revokeObjectURL(url));
    localPreviewUrls = [];
    document.getElementById("uploadPreviewStrip").innerHTML = "";
    statusText.textContent = "No photos selected";
    e.target.reset();

    draftSizeStock = [
      { size: "S", qty: 0 },
      { size: "M", qty: 5 },
      { size: "L", qty: 2 },
      { size: "XL", qty: 0 }
    ];
    renderDraftSizeBuilder();

    await loadProducts();
    showToast("Product published!", "success");
  } catch (err) {
    if (uploadedUrls.length > 0) await deleteProductStorageFiles(uploadedUrls);
    showToast("Publish failed: " + err.message, "error");
    statusText.textContent = "Upload failed.";
  } finally {
    publishBtn.disabled = false;
  }
}

// --- Admin: Per-Size Stock Adjust, Featured & Delete Product ---
async function adjustSizeStock(productId, sizeName, delta) {
  if (!requireDatabase() || userRole !== "admin") return;
  const prod = products.find(p => Number(p.id) === Number(productId));
  if (!prod) return;

  const { error } = await sbClient.rpc("adjust_size_stock", {
    p_product_id: productId,
    p_size: sizeName,
    p_delta: delta
  });

  if (error) {
    showToast("Size stock update failed: " + error.message, "error");
    return;
  }

  await loadProducts();
  showToast(`${sizeName} stock updated.`, "success");
}

async function toggleFeatured(id, currentStatus) {
  if (!requireDatabase() || userRole !== "admin") return;

  const { error } = await sbClient
    .from("products")
    .update({ featured: !currentStatus })
    .eq("id", id);

  if (error) {
    showToast("Update failed: " + error.message, "error");
    return;
  }
  await loadProducts();
}

async function deleteProduct(id) {
  if (!requireDatabase() || userRole !== "admin") return;
  if (!confirm("Delete this product and its storage photos permanently?")) return;

  const target = products.find(p => Number(p.id) === Number(id));

  const { error } = await sbClient
    .from("products")
    .delete()
    .eq("id", id);

  if (error) {
    showToast("Delete failed: " + error.message, "error");
    return;
  }

  if (target && target.images && target.images.length > 0) {
    await deleteProductStorageFiles(target.images);
  }

  await loadProducts();
  showToast("Product and storage photos deleted.", "success");
}

function renderAdminProducts() {
  const container = document.getElementById("adminProductList");
  if (!container) return;
  if (products.length === 0) {
    container.innerHTML = `<p class="sec-sub">No products in database.</p>`;
    return;
  }

  container.innerHTML = products.map(p => {
    const sizeChipsHtml = (p.size_stock || []).map(s => {
      const q = Number(s.qty) || 0;
      return `
        <span class="admin-size-pill ${q <= 0 ? "zero" : ""}">
          <b>${escapeHtml(s.size)}</b>: ${q <= 0 ? "Stock out" : q}
          <button
            type="button"
            class="mini-step-btn"
            data-pid="${p.id}"
            data-sz="${escapeHtml(s.size)}"
            onclick="adjustSizeStock(Number(this.dataset.pid), this.dataset.sz, -1)"
          >-</button>
          <button
            type="button"
            class="mini-step-btn"
            data-pid="${p.id}"
            data-sz="${escapeHtml(s.size)}"
            onclick="adjustSizeStock(Number(this.dataset.pid), this.dataset.sz, 1)"
          >+</button>
        </span>
      `;
    }).join("");

    return `
      <div class="admin-prod-row" style="flex-direction:column; align-items:stretch;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
          <div>
            <b>${escapeHtml(p.name)}</b><br/>
            <span class="sec-sub">Tk ${p.price} • ${escapeHtml(p.category)} • Total Stock: <b>${p.stock}</b></span>
          </div>
          <div class="row-actions">
            <button
              type="button"
              class="feat-toggle ${p.featured ? "active" : ""}"
              onclick="toggleFeatured(${p.id}, ${p.featured})"
            >
              ${p.featured ? "In Slider" : "Slider"}
            </button>
            <button type="button" class="remove-btn" onclick="deleteProduct(${p.id})">Delete</button>
          </div>
        </div>
        <div class="admin-size-chips">${sizeChipsHtml}</div>
      </div>
    `;
  }).join("");
}

// --- Admin: Orders Management (Status, Filter & Delete) ---
const ORDER_STATUSES = ["Pending", "Confirmed", "Shipped", "Delivered", "Cancelled"];

function getZoneLabel(zone) {
  if (zone === "outside_dhaka") return "Outside Dhaka";
  if (zone === "inside_dhaka") return "Inside Dhaka";
  return "";
}

async function updateOrderStatus(orderId, newStatus) {
  if (!requireDatabase() || userRole !== "admin") return;

  const { data, error } = await sbClient
    .from("orders")
    .update({ status: newStatus })
    .eq("id", orderId)
    .select();

  if (error || !data || data.length === 0) {
    showToast("Status update failed: " + (error ? error.message : "no permission"), "error");
    await loadOrders();
    return;
  }

  await loadOrders();
  showToast(`Order marked as ${newStatus}.`, "success");
}

async function deleteOrder(orderId) {
  if (!requireDatabase() || userRole !== "admin") return;
  if (!confirm("Delete this order permanently?")) return;

  const { data, error } = await sbClient
    .from("orders")
    .delete()
    .eq("id", orderId)
    .select();

  if (error || !data || data.length === 0) {
    showToast("Could not delete order: " + (error ? error.message : "no permission"), "error");
    return;
  }

  await loadOrders();
  showToast("Order deleted.", "success");
}

function renderOrders() {
  const box = document.getElementById("ordersContainer");
  if (!box) return;
  if (orders.length === 0) {
    box.innerHTML = `<p class="sec-sub">No orders yet.</p>`;
    return;
  }

  const filterEl = document.getElementById("orderStatusFilter");
  const filter = filterEl ? filterEl.value : "All";
  const list = filter === "All" ? orders : orders.filter(o => (o.status || "Pending") === filter);

  if (list.length === 0) {
    box.innerHTML = `<p class="sec-sub">No ${escapeHtml(filter)} orders.</p>`;
    return;
  }

  box.innerHTML = list.map(o => {
    const currentStatus = o.status || "Pending";
    const orderCode = o.order_number || `#${o.id}`;
    const when = o.created_at ? new Date(o.created_at).toLocaleString() : "";
    const zone = getZoneLabel(o.delivery_zone);
    const feeLine = zone
      ? `<div class="sec-sub" style="margin-top:4px;">${escapeHtml(zone)} • Delivery Tk ${Number(o.delivery_fee) || 0} • COD Tk ${Number(o.cod_fee) || 0}</div>`
      : "";

    return `
      <div class="order-card">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
          <b>${escapeHtml(orderCode)} • ${escapeHtml(o.customer_name)}</b>
          <span class="status-badge status-${escapeHtml(currentStatus.toLowerCase())}">${escapeHtml(currentStatus)}</span>
        </div>
        <div class="sec-sub" style="margin-top:4px;">${escapeHtml(when)}</div>
        <div class="sec-sub" style="margin-top:4px;">
          <a href="tel:${escapeHtml(o.phone)}" style="color:#ff6a3d; font-weight:700;">${escapeHtml(o.phone)}</a> • ${escapeHtml(o.address)}
        </div>
        ${feeLine}
        <div class="sec-sub" style="margin-top:6px; color:#d4d4d8;">Items: ${escapeHtml(o.items_summary)}</div>
        <div style="margin-top:8px; display:flex; justify-content:space-between; align-items:center;">
          <span><b>${escapeHtml(o.payment_method)}</b> • Trx: ${escapeHtml(o.trx_id || "N/A")}</span>
          <span class="price">Tk ${Number(o.total) || 0}</span>
        </div>
        <div class="order-admin-bar">
          <select class="status-select" onchange="updateOrderStatus(${o.id}, this.value)">
            ${ORDER_STATUSES.map(st => `<option value="${st}" ${currentStatus === st ? "selected" : ""}>${st}</option>`).join("")}
          </select>
          <button type="button" class="remove-btn" onclick="deleteOrder(${o.id})">Delete Order</button>
        </div>
      </div>
    `;
  }).join("");
}

// --- Customer: Track Order ---
async function trackOrder(e) {
  e.preventDefault();
  if (!requireDatabase()) return;

  const orderNo = document.getElementById("trackOrderNo").value.trim().toUpperCase();
  const phone = document.getElementById("trackPhone").value.trim();
  const box = document.getElementById("trackResult");
  const btn = document.getElementById("trackBtn");

  if (!isValidBdPhone(phone)) {
    showToast("Enter a valid 11-digit BD number (01XXXXXXXXX).", "error");
    return;
  }

  btn.disabled = true;
  box.innerHTML = `<p class="sec-sub">Checking...</p>`;

  try {
    const { data, error } = await sbClient.rpc("track_order", {
      p_order_number: orderNo,
      p_phone: phone
    });
    if (error) throw new Error(error.message);

    const row = Array.isArray(data) ? data[0] : data;
    if (!row) {
      box.innerHTML = `<p class="sec-sub">No order found. Check the order number and phone number.</p>`;
      return;
    }

    const status = row.out_status || "Pending";
    const when = row.out_created_at ? new Date(row.out_created_at).toLocaleString() : "";
    box.innerHTML = `
      <div class="cart-item" style="flex-direction:column; align-items:stretch; gap:6px;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
          <b>${escapeHtml(row.out_order_number)}</b>
          <span class="status-badge status-${escapeHtml(String(status).toLowerCase())}">${escapeHtml(status)}</span>
        </div>
        <span class="sec-sub">${escapeHtml(when)}</span>
        <span class="sec-sub" style="color:#d4d4d8;">Items: ${escapeHtml(row.out_items_summary)}</span>
        <div style="display:flex; justify-content:space-between;">
          <span class="sec-sub">${escapeHtml(row.out_payment_method)}</span>
          <span class="price">Tk ${Number(row.out_total) || 0}</span>
        </div>
      </div>
    `;
  } catch (err) {
    box.innerHTML = "";
    showToast("Could not check order: " + err.message, "error");
  } finally {
    btn.disabled = false;
  }
}

initApp();
