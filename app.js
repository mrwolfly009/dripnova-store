// Supabase & Store Configuration
const SUPABASE_URL = "https://oejoimubkwwmucwxjjka.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_v6-QDTcIqThSWMhGS_6OGQ_paqLBOCr";
const STORAGE_BUCKET = "product-images";
const PAYMENT_NUMBER = "01700-000000"; // Replace with your actual bKash / Nagad number
const CART_STORAGE_KEY = "dripnova_bag_v1";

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

let currentAuthUser = null;
let userRole = "visitor";
let selectedCategory = "All";

let activeDetailProduct = null;
let activeDetailImageIndex = 0;
let selectedSize = "M";

let quickSizeProductId = null;
let quickSelectedSize = "M";

let selectedFilesQueue = [];
let localPreviewUrls = [];
let isPreparingFiles = false;

let currentSlide = 0;
let sliderTimer = null;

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

// --- Persistent Cart (localStorage) ---
function loadCartFromStorage() {
  try {
    const raw = localStorage.getItem(CART_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    cart = Array.isArray(parsed)
      ? parsed.filter(i => i && i.id && i.qty > 0).map(i => ({
          id: Number(i.id),
          size: i.size || "M",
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
  handlePaymentChange();
  loadCartFromStorage();
  renderFilterChips();
  renderProducts();
  renderHeroSlider();
  updateCart();
  setupFullscreenSwipe();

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

  products = (data || []).map(item => ({
    ...item,
    price: Number(item.price) || 0,
    stock: Number.isFinite(Number(item.stock)) ? Number(item.stock) : 0,
    images: Array.isArray(item.images) ? item.images.filter(isSafeUrl) : []
  }));

  renderHeroSlider();
  renderProducts();
  renderAdminProducts();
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
          <button type="button" class="btn-add" onclick="openQuickSizeModal(${p.id}, true)">Order Now</button>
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
      onclick="selectCategory('${escapeHtml(cat).replace(/'/g, "&#39;")}')"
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
          ${firstImg ? `<img src="${escapeHtml(firstImg)}" alt="${escapeHtml(p.name)}" />` : ""}
          <span class="cat-pill">${escapeHtml(p.category)}</span>
          ${soldOut
            ? `<span class="soldout-pill">SOLD OUT</span>`
            : `<span class="photo-count-pill">${p.images.length} Photo${p.images.length === 1 ? "" : "s"}</span>`}
        </div>
        <div class="card-body">
          <div class="card-title" onclick="openProductDetail(${p.id})">${escapeHtml(p.name)}</div>
          <div class="card-bottom">
            <span class="price">Tk ${p.price}</span>
            ${soldOut
              ? `<button type="button" class="btn-disabled" disabled>Sold Out</button>`
              : `<button type="button" class="btn-add" onclick="openQuickSizeModal(${p.id}, false)">+ Bag</button>`}
          </div>
        </div>
      </div>
    `;
  }).join("");
}

// --- Quick Size Modal for "+ Bag" ---
function openQuickSizeModal(productId, goToCheckoutAfter = false) {
  const prod = products.find(p => p.id === productId);
  if (!prod) return;
  if (prod.stock <= 0) {
    showToast("This item is currently sold out.", "error");
    return;
  }

  quickSizeProductId = productId;
  quickSelectedSize = "M";

  document.getElementById("quickSizeTitle").textContent = prod.name;
  document.getElementById("quickSizeMeta").textContent = `Tk ${prod.price} • ${prod.stock} in stock`;

  document.querySelectorAll("#quickSizeOptions .size-btn").forEach(btn => {
    btn.classList.toggle("active", btn.textContent === "M");
  });

  const confirmBtn = document.getElementById("quickSizeConfirmBtn");
  confirmBtn.textContent = goToCheckoutAfter ? "Continue to Order" : "Add to Bag";
  confirmBtn.onclick = () => {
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
  document.querySelectorAll("#quickSizeOptions .size-btn").forEach(b => b.classList.remove("active"));
  btnEl.classList.add("active");
}

// --- Product Detail & Fullscreen View ---
function openProductDetail(id) {
  const prod = products.find(p => p.id === id);
  if (!prod) return;

  activeDetailProduct = prod;
  activeDetailImageIndex = 0;
  selectedSize = "M";

  hideAllMainViews();
  document.getElementById("productDetailView").classList.remove("hidden");

  document.getElementById("detailCatTag").textContent = prod.category;
  document.getElementById("detailName").textContent = prod.name;
  document.getElementById("detailPrice").textContent = `Tk ${prod.price}`;
  document.getElementById("detailDesc").textContent = prod.description || "";

  const stockBadge = document.getElementById("detailStockBadge");
  const addBtn = document.getElementById("detailAddBtn");

  if (prod.stock <= 0) {
    stockBadge.textContent = "Sold Out";
    stockBadge.className = "stock-pill out";
    addBtn.disabled = true;
    addBtn.textContent = "Sold Out";
  } else {
    stockBadge.textContent = `${prod.stock} in stock`;
    stockBadge.className = "stock-pill";
    addBtn.disabled = false;
    addBtn.textContent = "Add Selected Size to Bag";
  }

  document.querySelectorAll("#sizeSelector .size-btn").forEach(btn => {
    btn.classList.toggle("active", btn.textContent === "M");
  });

  addBtn.onclick = () => {
    if (addToCart(prod.id, selectedSize, 1)) {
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
  document.querySelectorAll("#sizeSelector .size-btn").forEach(b => b.classList.remove("active"));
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

// --- Cart & Quantity Management ---
function getTotalQtyInBagForProduct(productId) {
  return cart
    .filter(item => item.id === productId)
    .reduce((sum, item) => sum + item.qty, 0);
}

function addToCart(productId, size = "M", addQty = 1) {
  const prod = products.find(item => item.id === productId);
  if (!prod) {
    showToast("Product not found.", "error");
    return false;
  }

  if (prod.stock <= 0) {
    showToast("This product is sold out.", "error");
    return false;
  }

  const currentInBag = getTotalQtyInBagForProduct(productId);
  if (currentInBag + addQty > prod.stock) {
    showToast(`Only ${prod.stock} left in stock for ${prod.name}.`, "error");
    return false;
  }

  const existing = cart.find(item => item.id === productId && item.size === size);
  if (existing) {
    existing.qty += addQty;
  } else {
    cart.push({ id: productId, size, qty: addQty });
  }

  saveCartToStorage();
  updateCart();
  showToast(`${prod.name} (${size}) added to bag.`, "success");
  return true;
}

function changeCartQty(index, delta) {
  const entry = cart[index];
  if (!entry) return;

  const prod = products.find(p => p.id === entry.id);
  const nextQty = entry.qty + delta;

  if (nextQty <= 0) {
    cart.splice(index, 1);
  } else {
    if (prod && nextQty > prod.stock) {
      showToast(`Max available stock is ${prod.stock}.`, "error");
      return;
    }
    entry.qty = nextQty;
  }

  saveCartToStorage();
  updateCart();
}

function removeFromCart(index) {
  cart.splice(index, 1);
  saveCartToStorage();
  updateCart();
}

function updateCart() {
  const totalCount = cart.reduce((sum, item) => sum + item.qty, 0);
  document.getElementById("cartCount").textContent = totalCount;

  const list = document.getElementById("cartList");
  let total = 0;

  if (cart.length === 0) {
    list.innerHTML = `<p class="sec-sub" style="text-align:center; padding:12px 0;">Your bag is empty.</p>`;
  } else {
    list.innerHTML = cart.map((entry, idx) => {
      const prod = products.find(p => p.id === entry.id);
      if (!prod) return "";
      const lineTotal = prod.price * entry.qty;
      total += lineTotal;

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

  document.getElementById("cartTotal").textContent = `Tk ${total}`;
}

function openOrderPage() {
  hideAllMainViews();
  document.getElementById("orderPageView").classList.remove("hidden");
  handlePaymentChange();
  updateCart();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function handlePaymentChange() {
  const method = document.getElementById("payMethod").value;
  const trxBox = document.getElementById("trxSection");
  const trxInput = document.getElementById("trxInput");

  if (method === "bKash" || method === "Nagad") {
    trxBox.classList.remove("hidden");
    trxInput.required = true;
  } else {
    trxBox.classList.add("hidden");
    trxInput.required = false;
  }
}

function isValidBdPhone(phone) {
  return /^01[3-9][0-9]{8}$/.test(phone);
}

async function submitOrder(e) {
  e.preventDefault();
  if (!requireDatabase()) return;

  if (cart.length === 0) {
    showToast("Add at least one item to your bag first.", "error");
    return;
  }

  const name = document.getElementById("cName").value.trim();
  const phone = document.getElementById("cPhone").value.trim();
  const address = document.getElementById("cAddress").value.trim();
  const method = document.getElementById("payMethod").value;
  const trx = method === "COD" ? "COD" : document.getElementById("trxInput").value.trim();

  if (!method || !["COD", "bKash", "Nagad"].includes(method)) {
    showToast("Please select a payment method first.", "error");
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
    const foundProd = products.find(p => p.id === item.id);
    return {
      name: foundProd ? foundProd.name : `Item #${item.id}`,
      size: item.size,
      qty: item.qty
    };
  });

  const submitBtn = document.getElementById("confirmOrderBtn");
  submitBtn.disabled = true;
  submitBtn.textContent = "Placing Order...";

  try {
    const { data, error } = await sbClient.rpc("place_order", {
      p_customer_name: name,
      p_phone: phone,
      p_address: address,
      p_payment_method: method,
      p_trx_id: trx,
      p_items: itemsPayload
    });

    if (error) {
      throw new Error(error.message);
    }

    const created = Array.isArray(data) ? data[0] : data;

    cart = [];
    saveCartToStorage();
    updateCart();
    e.target.reset();
    handlePaymentChange();
    await loadProducts();

    showReceiptView({
      orderNumber: created?.out_order_number || `#${created?.out_order_id || ""}`,
      customerName: name,
      phone,
      address,
      items: orderedItemsSnapshot,
      paymentMethod: method,
      trxId: trx,
      total: created?.out_total ?? 0,
      status: created?.out_status || "Pending"
    });

    showToast("Order confirmed!", "success");
  } catch (err) {
    showToast(err.message || "Could not place order.", "error");
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Confirm Order";
  }
}

function showReceiptView(info) {
  hideAllMainViews();
  document.getElementById("orderSuccessView").classList.remove("hidden");

  const itemsText = Array.isArray(info.items) && info.items.length > 0
    ? info.items.map(i => `${i.name} (${i.size} x${i.qty})`).join(" • ")
    : "Selected Store Items";

  const barcodeBars = Array.from({ length: 22 }, (_, idx) => {
    const cls = idx % 4 === 0 ? "wide" : idx % 3 === 0 ? "thin" : "";
    return `<span class="${cls}"></span>`;
  }).join("");

  document.getElementById("receiptCard").innerHTML = `
    <div class="ticket-card">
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
          <span class="ticket-stamp">${escapeHtml(info.status || "Pending")}</span>
        </div>

        <div class="ticket-note-line">
          THANK YOU, ${escapeHtml(info.customerName)} — SAVE YOUR ORDER NO FOR TRACKING
        </div>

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
            <span class="ticket-key">ITEMS</span>
            <span class="ticket-val">${escapeHtml(itemsText)}</span>
          </div>
          <div class="ticket-row">
            <span class="ticket-key">PAYMENT</span>
            <span class="ticket-val">${escapeHtml(info.paymentMethod)} • Trx: ${escapeHtml(info.trxId)}</span>
          </div>
        </div>

        <hr class="ticket-dashed" />

        <div class="ticket-bottom">
          <div class="ticket-barcode-box">
            <div class="ticket-bars">${barcodeBars}</div>
            <div class="ticket-barcode-code">${escapeHtml(info.orderNumber)} • BDT</div>
          </div>

          <div class="ticket-total-box">
            <div class="ticket-total-label">TOTAL PAYABLE</div>
            <div class="ticket-total-val">Tk ${Number(info.total) || 0}</div>
          </div>
        </div>
      </div>
    </div>
  `;

  window.scrollTo({ top: 0, behavior: "smooth" });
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

function goHomeView(e) {
  if (e) e.preventDefault();
  hideAllMainViews();
  document.getElementById("visitorView").classList.remove("hidden");
}

async function openAdminView() {
  if (userRole !== "admin") {
    showToast("Admin access only.", "error");
    return;
  }
  hideAllMainViews();
  document.getElementById("adminView").classList.remove("hidden");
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
        <button type="button" class="remove-btn" onclick="deleteCategory(${c.id}, '${escapeHtml(c.name).replace(/'/g, "&#39;")}')">Delete</button>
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

  const stockVal = Math.max(0, Number(document.getElementById("pStock").value) || 0);
  const priceVal = Number(document.getElementById("pPrice").value);
  if (priceVal <= 0) {
    showToast("Price must be greater than 0.", "error");
    return;
  }

  const publishBtn = document.getElementById("publishBtn");
  const statusText = document.getElementById("uploadStatusText");
  publishBtn.disabled = true;

  try {
    let uploadedUrls = [];
    if (selectedFilesQueue.length > 0) {
      statusText.textContent = "Uploading photos to storage...";
      uploadedUrls = await uploadImagesToStorage(selectedFilesQueue);
    }

    const finalImages = [...uploadedUrls, ...manualUrls];

    const productPayload = {
      name: document.getElementById("pName").value.trim().toUpperCase(),
      price: priceVal,
      stock: stockVal,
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
    document.getElementById("pStock").value = "10";

    await loadProducts();
    showToast("Product published!", "success");
  } catch (err) {
    showToast("Publish failed: " + err.message, "error");
    statusText.textContent = "Upload failed.";
  } finally {
    publishBtn.disabled = false;
  }
}

// --- Admin: Stock, Featured & Delete Product ---
async function adjustStock(id, delta) {
  if (!requireDatabase() || userRole !== "admin") return;
  const prod = products.find(p => p.id === id);
  if (!prod) return;

  const nextStock = Math.max(0, prod.stock + delta);
  const { error } = await sbClient
    .from("products")
    .update({ stock: nextStock })
    .eq("id", id);

  if (error) {
    showToast("Stock update failed: " + error.message, "error");
    return;
  }
  await loadProducts();
  showToast(`Stock updated: ${nextStock}`, "success");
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

  const target = products.find(p => p.id === id);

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
  if (products.length === 0) {
    container.innerHTML = `<p class="sec-sub">No products in database.</p>`;
    return;
  }

  container.innerHTML = products.map(p => `
    <div class="admin-prod-row">
      <div>
        <b>${escapeHtml(p.name)}</b><br/>
        <span class="sec-sub">Tk ${p.price} • ${escapeHtml(p.category)} • Stock: <b>${p.stock}</b></span>
      </div>
      <div class="row-actions">
        <button type="button" class="qty-btn" onclick="adjustStock(${p.id}, -1)">-</button>
        <button type="button" class="qty-btn" onclick="adjustStock(${p.id}, 1)">+</button>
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
  `).join("");
}

// --- Admin: Orders Management (Status & Delete) ---
async function updateOrderStatus(orderId, newStatus) {
  if (!requireDatabase() || userRole !== "admin") return;

  const { error } = await sbClient
    .from("orders")
    .update({ status: newStatus })
    .eq("id", orderId);

  if (error) {
    showToast("Status update failed: " + error.message, "error");
    return;
  }

  await loadOrders();
  showToast(`Order marked as ${newStatus}.`, "success");
}

async function deleteOrder(orderId) {
  if (!requireDatabase() || userRole !== "admin") return;
  if (!confirm("Delete this order permanently?")) return;

  const { error } = await sbClient
    .from("orders")
    .delete()
    .eq("id", orderId);

  if (error) {
    showToast("Could not delete order: " + error.message, "error");
    return;
  }

  await loadOrders();
  showToast("Order deleted.", "success");
}

function renderOrders() {
  const box = document.getElementById("ordersContainer");
  if (orders.length === 0) {
    box.innerHTML = `<p class="sec-sub">No orders yet.</p>`;
    return;
  }

  const statuses = ["Pending", "Confirmed", "Shipped", "Delivered", "Cancelled"];

  box.innerHTML = orders.map(o => {
    const currentStatus = o.status || "Pending";
    const orderCode = o.order_number || `#${o.id}`;

    return `
      <div class="order-card">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
          <b>${escapeHtml(orderCode)} • ${escapeHtml(o.customer_name)}</b>
          <span class="status-badge status-${escapeHtml(currentStatus.toLowerCase())}">${escapeHtml(currentStatus)}</span>
        </div>
        <div class="sec-sub" style="margin-top:4px;">${escapeHtml(o.phone)} • ${escapeHtml(o.address)}</div>
        <div class="sec-sub" style="margin-top:6px; color:#d4d4d8;">Items: ${escapeHtml(o.items_summary)}</div>
        <div style="margin-top:8px; display:flex; justify-content:space-between; align-items:center;">
          <span><b>${escapeHtml(o.payment_method)}</b> • Trx: ${escapeHtml(o.trx_id || "N/A")}</span>
          <span class="price">Tk ${Number(o.total) || 0}</span>
        </div>
        <div class="order-admin-bar">
          <select class="status-select" onchange="updateOrderStatus(${o.id}, this.value)">
            ${statuses.map(st => `<option value="${st}" ${currentStatus === st ? "selected" : ""}>${st}</option>`).join("")}
          </select>
          <button type="button" class="remove-btn" onclick="deleteOrder(${o.id})">Delete Order</button>
        </div>
      </div>
    `;
  }).join("");
}

initApp();
