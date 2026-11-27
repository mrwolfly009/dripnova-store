// Supabase Project Configuration
const SUPABASE_URL = "https://oejoimubkwwmucwxjjka.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_v6-QDTcIqThSWMhGS_6OGQ_paqLBOCr";
const STORAGE_BUCKET = "product-images";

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

let selectedFilesQueue = [];
let localPreviewUrls = [];
let isPreparingFiles = false;

let currentSlide = 0;
let sliderTimer = null;

function requireDatabase() {
  if (!sbClient) {
    alert("Configure SUPABASE_ANON_KEY in app.js first.");
    return false;
  }
  return true;
}

// Load Categories, Products, Auth & Orders from Database
async function initApp() {
  renderFilterChips();
  renderProducts();
  renderHeroSlider();
  updateCart();

  if (!sbClient) return;

  await checkAuthSession();
  await loadCategories();
  await loadProducts();
  if (userRole === "admin") {
    await loadOrders();
  }
}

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
    loginBtn.innerText = "Logout";
    if (userRole === "admin") {
      adminBtn.classList.remove("hidden");
    } else {
      adminBtn.classList.add("hidden");
    }
  } else {
    loginBtn.innerText = "Login";
    adminBtn.classList.add("hidden");
  }
}

async function loadCategories() {
  const { data, error } = await sbClient
    .from("categories")
    .select("*")
    .order("name", { ascending: true });

  if (!error && data) {
    categories = data;
    renderFilterChips();
    renderCategorySelect();
    renderAdminCategories();
  }
}

async function loadProducts() {
  const { data, error } = await sbClient
    .from("products")
    .select("*")
    .order("created_at", { ascending: false });

  if (!error && data) {
    products = data.map(item => ({
      ...item,
      images: Array.isArray(item.images) ? item.images : []
    }));
    renderHeroSlider();
    renderProducts();
    renderAdminProducts();
  }
}

async function loadOrders() {
  if (userRole !== "admin") return;
  const { data, error } = await sbClient
    .from("orders")
    .select("*")
    .order("created_at", { ascending: false });

  if (!error && data) {
    orders = data;
    renderOrders();
  }
}

// Hero Slider
function getFeaturedProducts() {
  return products.filter(p => p.featured && p.images.length > 0);
}

function renderHeroSlider() {
  const featuredList = getFeaturedProducts();
  const track = document.getElementById("slidesTrack");
  const dots = document.getElementById("sliderDots");

  if (featuredList.length === 0) {
    track.innerHTML = `<div class="empty-slider-box">No featured products in slider yet.</div>`;
    dots.innerHTML = "";
    clearInterval(sliderTimer);
    return;
  }

  if (currentSlide >= featuredList.length) currentSlide = 0;

  track.innerHTML = featuredList.map(p => `
    <div class="slide">
      <img src="${p.images[0]}" alt="${p.name}" onclick="openProductDetail(${p.id})" />
      <div class="slide-overlay">
        <span class="tag">${p.category}</span>
        <h2>${p.name}</h2>
        <div class="featured-box">
          <div>
            <div class="featured-hint">Tap photo to view details</div>
            <div class="price">Tk ${p.price}</div>
          </div>
          <button class="btn-add" onclick="addToCartAndOpenOrder(${p.id}, 'M')">Order Now</button>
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

// Category Filter Chips
function renderFilterChips() {
  const chipsContainer = document.getElementById("filterChips");
  const chipNames = ["All", ...categories.map(c => c.name)];

  chipsContainer.innerHTML = chipNames.map(cat => `
    <button
      type="button"
      class="filter-chip ${selectedCategory === cat ? "active" : ""}"
      onclick="selectCategory('${cat.replace(/'/g, "\\'")}')"
    >
      ${cat}
    </button>
  `).join("");
}

function selectCategory(catName) {
  selectedCategory = catName;
  renderFilterChips();
  renderProducts();
}

// Product Grid
function renderProducts() {
  const grid = document.getElementById("productGrid");
  const heading = document.getElementById("productsHeading");
  const countLabel = document.getElementById("productCountLabel");

  const filtered = selectedCategory === "All"
    ? products
    : products.filter(p => p.category.toLowerCase() === selectedCategory.toLowerCase());

  heading.innerText = selectedCategory === "All" ? "Store Collection" : selectedCategory;
  countLabel.innerText = `${filtered.length} item${filtered.length === 1 ? "" : "s"}`;

  if (filtered.length === 0) {
    grid.innerHTML = `<p class="sec-sub" style="grid-column:span 2; padding:16px 0;">No products available.</p>`;
    return;
  }

  grid.innerHTML = filtered.map(p => {
    const firstImg = p.images && p.images.length > 0 ? p.images[0] : "";
    return `
      <div class="card">
        <div class="card-img-wrap" onclick="openProductDetail(${p.id})">
          ${firstImg ? `<img src="${firstImg}" alt="${p.name}" />` : ""}
          <span class="cat-pill">${p.category}</span>
          <span class="photo-count-pill">${p.images.length} Photo${p.images.length === 1 ? "" : "s"}</span>
        </div>
        <div class="card-body">
          <div class="card-title" onclick="openProductDetail(${p.id})">${p.name}</div>
          <div class="card-bottom">
            <span class="price">Tk ${p.price}</span>
            <button class="btn-add" onclick="addToCart(${p.id}, 'M')">+ Bag</button>
          </div>
        </div>
      </div>
    `;
  }).join("");
}

// Product Detail & Fullscreen View
function openProductDetail(id) {
  const prod = products.find(p => p.id === id);
  if (!prod) return;

  activeDetailProduct = prod;
  activeDetailImageIndex = 0;
  selectedSize = "M";

  hideAllMainViews();
  document.getElementById("productDetailView").classList.remove("hidden");

  document.getElementById("detailCatTag").innerText = prod.category;
  document.getElementById("detailName").innerText = prod.name;
  document.getElementById("detailPrice").innerText = `Tk ${prod.price}`;
  document.getElementById("detailDesc").innerText = prod.description || "";

  document.querySelectorAll("#sizeSelector .size-btn").forEach(btn => {
    btn.classList.toggle("active", btn.innerText === "M");
  });

  document.getElementById("detailAddBtn").onclick = () => {
    addToCartAndOpenOrder(prod.id, selectedSize);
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

  thumbRow.innerHTML = imgs.map((src, idx) => `
    <img
      src="${src}"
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
  document.getElementById("fsCounter").innerText = `${activeDetailImageIndex + 1} / ${imgs.length}`;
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

// Cart & Fullscreen Order Page
function addToCart(id, size = "M") {
  const prod = products.find(item => item.id === id);
  if (!prod) return;
  cart.push({
    ...prod,
    selectedSize: size
  });
  updateCart();
}

function addToCartAndOpenOrder(id, size = "M") {
  addToCart(id, size);
  openOrderPage();
}

function removeFromCart(index) {
  cart.splice(index, 1);
  updateCart();
}

function updateCart() {
  document.getElementById("cartCount").innerText = cart.length;
  const list = document.getElementById("cartList");
  let total = 0;

  if (cart.length === 0) {
    list.innerHTML = `<p class="sec-sub" style="text-align:center; padding:12px 0;">Your bag is empty.</p>`;
  } else {
    list.innerHTML = cart.map((item, idx) => {
      total += item.price;
      return `
        <div class="cart-item">
          <div>
            <b>${item.name}</b> <span class="sec-sub">(${item.selectedSize})</span><br/>
            <span class="price" style="font-size:12px;">Tk ${item.price}</span>
          </div>
          <button type="button" class="remove-btn" onclick="removeFromCart(${idx})">Remove</button>
        </div>
      `;
    }).join("");
  }
  document.getElementById("cartTotal").innerText = `Tk ${total}`;
}

function openOrderPage() {
  hideAllMainViews();
  document.getElementById("orderPageView").classList.remove("hidden");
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

async function submitOrder(e) {
  e.preventDefault();
  if (!requireDatabase()) return;

  if (cart.length === 0) {
    alert("Add at least one item to your bag before ordering.");
    return;
  }

  const method = document.getElementById("payMethod").value;
  const trx = method === "COD" ? "COD" : document.getElementById("trxInput").value.trim();
  const total = cart.reduce((sum, item) => sum + item.price, 0);
  const itemsSummary = cart.map(i => `${i.name} [${i.selectedSize}]`).join(", ");

  const orderPayload = {
    customer_name: document.getElementById("cName").value.trim(),
    phone: document.getElementById("cPhone").value.trim(),
    address: document.getElementById("cAddress").value.trim(),
    items_summary: itemsSummary,
    payment_method: method,
    trx_id: trx,
    total
  };

  const { error } = await sbClient.from("orders").insert([orderPayload]);
  if (error) {
    alert("Could not place order: " + error.message);
    return;
  }

  cart = [];
  updateCart();
  e.target.reset();
  handlePaymentChange();
  alert("Order confirmed and saved to database.");
  goHomeView();
}

// Auth & Navigation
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
    alert("Login failed: " + error.message);
    return;
  }

  await applyUserProfile(data.user);
  closeLoginModal();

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
  goHomeView();
}

function hideAllMainViews() {
  document.getElementById("visitorView").classList.add("hidden");
  document.getElementById("productDetailView").classList.add("hidden");
  document.getElementById("orderPageView").classList.add("hidden");
  document.getElementById("adminView").classList.add("hidden");
}

function goHomeView(e) {
  if (e) e.preventDefault();
  hideAllMainViews();
  document.getElementById("visitorView").classList.remove("hidden");
}

async function openAdminView() {
  if (userRole !== "admin") {
    alert("Admin access only.");
    return;
  }
  hideAllMainViews();
  document.getElementById("adminView").classList.remove("hidden");
  await loadCategories();
  await loadProducts();
  await loadOrders();
}

// Admin: Categories Add & Delete
function renderCategorySelect() {
  const select = document.getElementById("pCat");
  select.innerHTML = `<option value="">Select Category</option>` + categories.map(c =>
    `<option value="${c.name}">${c.name}</option>`
  ).join("");
}

function renderAdminCategories() {
  const box = document.getElementById("adminCategoryList");
  if (categories.length === 0) {
    box.innerHTML = `<p class="sec-sub">No categories created yet.</p>`;
    return;
  }
  box.innerHTML = categories.map(c => `
    <div class="admin-prod-row">
      <b>${c.name}</b>
      <button type="button" class="remove-btn" onclick="deleteCategory(${c.id})">Delete</button>
    </div>
  `).join("");
}

async function addCategory(e) {
  e.preventDefault();
  if (!requireDatabase() || userRole !== "admin") return;

  const name = document.getElementById("newCatName").value.trim();
  if (!name) return;

  const { error } = await sbClient.from("categories").insert([{ name }]);
  if (error) {
    alert("Failed to add category: " + error.message);
    return;
  }

  document.getElementById("newCatName").value = "";
  await loadCategories();
}

async function deleteCategory(id) {
  if (!requireDatabase() || userRole !== "admin") return;
  if (!confirm("Delete this category?")) return;

  const { error } = await sbClient.from("categories").delete().eq("id", id);
  if (error) {
    alert("Failed to delete category: " + error.message);
    return;
  }

  await loadCategories();
}

// Client-Side Image Compression for Mobile Uploads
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

// Admin: Mobile Gallery / File Upload + Supabase Storage
function triggerGalleryPicker() {
  const input = document.getElementById("pFileInput");
  const statusText = document.getElementById("uploadStatusText");

  if (!input) return;
  input.value = "";

  try {
    input.click();
    setTimeout(() => {
      if (selectedFilesQueue.length === 0 && statusText) {
        statusText.innerText = "Gallery blocked in preview? Open in Chrome or paste Image URLs below.";
      }
    }, 1200);
  } catch (err) {
    if (statusText) {
      statusText.innerText = "File picker unavailable here. Paste Image URLs below.";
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
    statusText.innerText = "No photos selected";
    return;
  }

  isPreparingFiles = true;
  statusText.innerText = `Preparing ${rawFiles.length} photo(s)...`;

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

    statusText.innerText = `${selectedFilesQueue.length} photo(s) ready`;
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

async function addProduct(e) {
  e.preventDefault();
  if (!requireDatabase() || userRole !== "admin") return;

  if (isPreparingFiles) {
    alert("Photos are still being prepared. Please wait a second.");
    return;
  }

  const urlField = document.getElementById("pUrls");
  const urlText = urlField ? urlField.value.trim() : "";
  const manualUrls = urlText
    ? urlText.split(",").map(u => u.trim()).filter(Boolean)
    : [];

  if (selectedFilesQueue.length === 0 && manualUrls.length === 0) {
    alert("Select photos from gallery/files or enter at least one Image URL.");
    return;
  }

  const publishBtn = document.getElementById("publishBtn");
  const statusText = document.getElementById("uploadStatusText");
  publishBtn.disabled = true;

  try {
    let uploadedUrls = [];

    if (selectedFilesQueue.length > 0) {
      statusText.innerText = "Uploading photos to storage...";
      uploadedUrls = await uploadImagesToStorage(selectedFilesQueue);
    }

    const finalImages = [...uploadedUrls, ...manualUrls];

    const productPayload = {
      name: document.getElementById("pName").value.trim().toUpperCase(),
      price: Number(document.getElementById("pPrice").value),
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
    statusText.innerText = "No photos selected";
    e.target.reset();

    await loadProducts();
    alert("Product published to database.");
  } catch (err) {
    alert("Publish failed: " + err.message);
    statusText.innerText = "Upload failed. Check bucket permissions or URL.";
  } finally {
    publishBtn.disabled = false;
  }
}

// Admin: Toggle Slider & Delete Product Post
async function toggleFeatured(id, currentStatus) {
  if (!requireDatabase() || userRole !== "admin") return;

  const { error } = await sbClient
    .from("products")
    .update({ featured: !currentStatus })
    .eq("id", id);

  if (error) {
    alert("Update failed: " + error.message);
    return;
  }
  await loadProducts();
}

async function deleteProduct(id) {
  if (!requireDatabase() || userRole !== "admin") return;
  if (!confirm("Delete this product permanently?")) return;

  const { error } = await sbClient
    .from("products")
    .delete()
    .eq("id", id);

  if (error) {
    alert("Delete failed: " + error.message);
    return;
  }
  await loadProducts();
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
        <b>${p.name}</b><br/>
        <span class="sec-sub">Tk ${p.price} &bull; ${p.category} &bull; ${p.images.length} photo(s)</span>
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
  `).join("");
}

function renderOrders() {
  const box = document.getElementById("ordersContainer");
  if (orders.length === 0) {
    box.innerHTML = `<p class="sec-sub">No orders yet.</p>`;
    return;
  }

  box.innerHTML = orders.map(o => `
    <div class="order-card">
      <b>${o.customer_name}</b> (${o.phone})<br/>
      <span class="sec-sub">${o.address}</span><br/>
      <div class="sec-sub" style="margin-top:4px; color:#d4d4d8;">Items: ${o.items_summary}</div>
      <div style="margin-top:6px; display:flex; justify-content:space-between;">
        <span><b>${o.payment_method}</b> &bull; Trx: ${o.trx_id || "N/A"}</span>
        <span class="price">Tk ${o.total}</span>
      </div>
    </div>
  `).join("");
}

initApp();
