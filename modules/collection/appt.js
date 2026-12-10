// =====================================================================
// 预约取货模块 / Schedule Pickup module
//
// 功能 / What it does:
//   左边  显示购物车里选中的物品（用产品照片），全部都会预约
//         Left   shows the selected items from the cart (with their product photos); all of them are booked
//   右边  输入准确地址（边打边出建议），选好后 Google 地图上会放一个图钉；
//         也可以点地图、拖动图钉微调，或者用“我的当前位置”
//         Right  type an exact address (suggestions appear as you type) and a pin is dropped on the Google map;
//                you can also click the map, drag the pin, or use "my current location"
//   下面  选择取货日期和时间（自制选择器）
//         Below  choose the pickup date and time (custom pickers)
//   按钮  Reserve = 确认预约；Cancel = 不预约，返回
//         Buttons Reserve = confirm the booking; Cancel = leave without booking
//
// Reserve 之后 / After Reserve:
//   每一位捐赠者会创建一个预约（状态 pending，等捐赠者批准），并把图钉坐标放进 location 里，
//   物品从购物车移除，然后跳到预约页面的 “My bookings”。
//   One appointment is created per donor (status pending, waiting for the donor's approval) with the pin's
//   coordinates put into location, the items leave the cart, then you land on "My bookings".
//
// 地图 / Map: Google Maps JavaScript API
// 地址建议 / Suggestions: Places API (New) — AutocompleteSuggestion
// 地址 ⇄ 坐标 / Address ⇄ coordinates: Geocoding API
//
// 用到的数据表 / Tables used:
//   cart_items        (id, user_id, item_id)
//   items             (id, donor_id, title, location, photo_urls)
//   appointments      (id, donor_id, recipient_id, location, date, time, status)
//   appointment_items (id, appointment_id, item_id)
//   user_profiles     (id, username)
//
// 网址参数 / URL parameters:
//   appt.html?items=18,23,5           只预约选中的物品 id / only schedule the selected item IDs
//   appt.html?items=18,23,5&donor=<id> 可选：再按捐赠者过滤 / optional: also filter by donor
// =====================================================================
import { supabaseClient } from "/assets/js/supabase-client.js";

// ---------- 设置（按需要修改） / Settings (change as needed) ----------
const GOOGLE_MAPS_API_KEY = "AIzaSyAJbjZ_UK5xEjJhdan9PkTf4szbXAht_E0";  // Maps JavaScript API + Geocoding API
const CART_URL = "/modules/cart/cart.html";                         // 点 Cancel 且没有上一页时回到这里 / where Cancel goes when there is no previous page
const APPOINTMENTS_URL = "/modules/collection/appointments.html";   // Reserve 成功后跳到这里 / where you land after a successful Reserve
const PHOTO_BUCKET = "photos";                                      // 产品照片所在的 Storage bucket / Storage bucket that holds the product photos
const COUNTRY_CODES = "my";                                         // 地址搜索限制在哪个国家（"my" = 马来西亚；"" = 全世界） / limit address search to a country ("my" = Malaysia; "" = worldwide)
const DEFAULT_CENTER = { lat: 5.9804, lng: 116.0735 };              // 地图一开始的中心（亚庇） / initial map centre (Kota Kinabalu)
const DEFAULT_ZOOM = 12;
const BLOCKED_ACTION_MESSAGE = "Your account is blocked and cannot perform this action.";

// ---------- 页面元素 / DOM elements ----------
const $ = (id) => document.getElementById(id);
const form = $("schedForm");
const itemList = $("itemList");
const itemCount = $("itemCount");
const fAddress = $("fAddress");
const suggestEl = $("suggest");
const useMyLoc = $("useMyLoc");
const locChips = $("locChips");
const fExtra = $("fExtra");
const mapEl = $("map");
const mapHint = $("mapHint");
const fDate = $("fDate");          // 隐藏输入框，值 = YYYY-MM-DD / hidden input, value = YYYY-MM-DD
const fTime = $("fTime");          // 隐藏输入框，值 = HH:MM（24 小时制） / hidden input, value = HH:MM (24-hour)
const formMsg = $("formMsg");
const cancelBtn = $("cancelBtn");
const reserveBtn = $("reserveBtn");

// ---------- 状态 / State ----------
let me = null;               // 当前登录用户 / current user
let myRole = null;           // 当前用户角色缓存 / cached user role
let cart = [];               // 选中的购物车物品 [{ cartId, item }] / selected items from the cart
let busy = false;            // 防止重复提交 / prevents double submits
const profiles = new Map();  // 用户资料缓存 / user profile cache

let map = null;              // Google 地图 / the Google map
let marker = null;           // 图钉 / the pin
let geocoder = null;         // 地址 ⇄ 坐标 / address ⇄ coordinates
let Autocomplete = null;     // google.maps.places.AutocompleteSuggestion
let sessionToken = null;     // 自动完成的会话标记（选中后重置，省钱） / autocomplete session token (reset after a pick)
let pin = null;              // 图钉的位置 { lat, lng }；还没放就是 null / pin position, or null if not placed yet
let pinText = "";            // 放图钉时对应的地址文字（用来检查地址有没有被改过） / address text the pin belongs to (to detect later edits)

async function isBlockedAccount() {
    if (myRole !== null) {
        return myRole === "blocked";
    }
    if (!me?.id) return false;

    const { data } = await supabaseClient
        .from("user_profiles")
        .select("role")
        .eq("id", me.id)
        .single();

    myRole = String(data?.role ?? "").trim().toLowerCase();
    return myRole === "blocked";
}

// ---------- 工具函数 / Helpers ----------

// 转义 HTML，防止 XSS / Escape HTML to prevent XSS
const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const nameOf = (id) => profiles.get(id)?.username || "Unknown user";
const pad = (n) => String(n).padStart(2, "0");

// 解析 ?items=18,23,5（URLSearchParams 会把 %2C 解码成逗号）
// Parse ?items=18,23,5 (URLSearchParams decodes %2C to commas)
function parseItemIds(raw) {
    if (!raw) return [];
    const ids = raw
        .split(",")
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
    return [...new Set(ids)];
}

// 今天的日期（本地时区） / Today's date in local time
function todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// photo_urls 可能是单个链接、逗号分隔、{a,b} 或 JSON 数组；取第一张
// photo_urls may be one URL, comma-separated, {a,b} or a JSON array; take the first
function firstPhoto(photo_urls) {
    if (!photo_urls) return "";
    try {
        const v = JSON.parse(photo_urls);
        if (Array.isArray(v)) return v[0] || "";
        if (typeof v === "string") return v;
    } catch { /* 不是 JSON / not JSON */ }
    return String(photo_urls).split(",")[0].trim();
}

// 把照片路径变成能显示的网址：
//   完整网址（http…）直接用；否则当作 Storage 里的文件路径，换成公开网址
// Turn a stored photo value into a displayable URL:
//   full URLs (http…) are used as they are; anything else is treated as a Storage path and converted to a public URL
function resolvePhoto(raw) {
    let p = String(raw || "").trim().replace(/^["'{\[]+|["'}\]]+$/g, "");
    if (!p) return "";
    if (/^(https?:|data:|blob:)/i.test(p)) return p;
    p = p.replace(/^\/+/, "").replace(new RegExp(`^${PHOTO_BUCKET}/`), "");
    return supabaseClient.storage.from(PHOTO_BUCKET).getPublicUrl(p).data.publicUrl;
}

// 产品照片；没有照片或加载失败时才显示礼物图标
// Product photo; the gift icon only shows when there is no photo or it fails to load
const thumbHTML = (item) => {
    const img = resolvePhoto(firstPhoto(item?.photo_urls));
    return `<span class="thumb">${img ? `<img src="${esc(img)}" alt="" onerror="this.replaceWith('🎁')">` : "🎁"}</span>`;
};

// 显示提示信息 / Show a message (type: is-error | is-ok | is-warn)
function showMsg(text, type = "is-error") {
    formMsg.textContent = text;
    formMsg.className = `form-msg ${type}`;
    formMsg.hidden = false;
    formMsg.scrollIntoView({ behavior: "smooth", block: "nearest" });
}
const clearMsg = () => { formMsg.hidden = true; };

// ---------- 读取数据 (R) / Load data (READ) ----------
async function loadProfiles(ids) {
    const missing = [...new Set(ids)].filter((id) => id && !profiles.has(id));
    if (!missing.length) return;
    const { data, error } = await supabaseClient
        .from("user_profiles")
        .select("id, username")
        .in("id", missing);
    if (error) console.error("user_profiles:", error.message);
    (data || []).forEach((p) => profiles.set(p.id, p));
    missing.forEach((id) => { if (!profiles.has(id)) profiles.set(id, { id, username: "Unknown user" }); });
}

// 只读取网址 ?items= 里选中的购物车物品，同时带出每个物品的资料
// Load only the cart items selected via ?items= together with each item's details
async function loadCart(selectedItemIds, onlyDonor) {
    if (!selectedItemIds.length) {
        cart = [];
        return;
    }

    const { data, error } = await supabaseClient
        .from("cart_items")
        .select("id, item_id, items(id, donor_id, title, location, photo_urls)")
        .eq("user_id", me.id)
        .in("item_id", selectedItemIds)
        .order("id", { ascending: true });

    if (error) {
        console.error("cart_items:", error.message);
        itemList.innerHTML = `<li class="list-empty">Could not load selected items: ${esc(error.message)}</li>`;
        return;
    }

    cart = (data || [])
        .filter((r) => r.items && r.items.donor_id !== me.id)               // 不能预约自己的物品 / can't book your own items
        .filter((r) => !onlyDonor || r.items.donor_id === onlyDonor)         // ?donor= 只留这位捐赠者 / ?donor= keeps just this donor
        .map((r) => ({ cartId: r.id, item: r.items }));

    await loadProfiles(cart.map((c) => c.item.donor_id));
}

// ---------- 左边：物品列表（按捐赠者分组，没有勾选框） ----------
// ---------- Left: item list (grouped by donor, no checkboxes) ----------
function renderItems() {
    itemCount.textContent = cart.length;

    if (!cart.length) {
        itemList.innerHTML = `<li class="list-empty">No selected items to schedule.<br>Go back to your cart and select items first.</li>`;
        reserveBtn.disabled = true;
        return;
    }
    reserveBtn.disabled = false;

    const groups = new Map();
    cart.forEach((c) => {
        if (!groups.has(c.item.donor_id)) groups.set(c.item.donor_id, []);
        groups.get(c.item.donor_id).push(c);
    });

    itemList.innerHTML = [...groups].map(([donorId, rows]) => `
        <li class="group-head">From ${esc(nameOf(donorId))} · ${rows.length} item${rows.length > 1 ? "s" : ""}</li>
        ${rows.map((c) => `
        <li class="s-item">
            <div class="row">
                ${thumbHTML(c.item)}
                <div class="meta">
                    <strong>${esc(c.item.title || "Item")}</strong>
                    <small>by: ${esc(nameOf(donorId))}</small>
                    ${c.item.location ? `<div class="place">📍 ${esc(c.item.location)}</div>` : ""}
                </div>
            </div>
        </li>`).join("")}`).join("");
}

// 物品自带的地点做成小按钮，点一下就用它来搜索地址
// Item locations become small chips; click one to search for it
function renderChips() {
    const places = [...new Set(cart.map((c) => c.item.location).filter(Boolean))];
    locChips.innerHTML = places.map((p) => `<button type="button" class="chip" data-place="${esc(p)}">📍 ${esc(p)}</button>`).join("");
}
locChips.addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (!chip) return;
    fAddress.value = chip.dataset.place;
    fAddress.focus();
    runSuggest(chip.dataset.place);
});

// ---------- 加载 Google Maps / Load Google Maps ----------
// 动态加载脚本，不需要在 HTML 里写 <script>
// The script is injected dynamically, so there is no <script> tag in the HTML
function loadGoogleMaps() {
    if (window.google?.maps?.importLibrary) return Promise.resolve();
    return new Promise((resolve, reject) => {
        window.__gmapsReady = resolve;
        const s = document.createElement("script");
        s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(GOOGLE_MAPS_API_KEY)}&v=weekly&loading=async&callback=__gmapsReady`;
        s.async = true;
        s.onerror = () => reject(new Error("Google Maps script failed to load"));
        document.head.appendChild(s);
    });
}

// key 无效 / 没有开通对应 API 时，Google 会调用这个函数
// Google calls this when the key is invalid or the needed API is not enabled
window.gm_authFailure = () => {
    mapEl.innerHTML = `<div class="list-empty">Google Maps rejected the API key. Press F12 and read the red error in the Console (it names the exact reason, e.g. billing not enabled, website not allowed, or API not enabled).</div>`;
    map = null;
};

// ---------- 地图和图钉 / Map and pin ----------
async function initMap() {
    try {
        if (!GOOGLE_MAPS_API_KEY || GOOGLE_MAPS_API_KEY.startsWith("PASTE_")) throw new Error("no key");
        await loadGoogleMaps();
        const { Map } = await google.maps.importLibrary("maps");
        const geo = await google.maps.importLibrary("geocoding");
        await google.maps.importLibrary("marker");

        // 只用 Maps JavaScript + Geocoding，不加载 Places（Autocomplete 保持 null，建议列表走 Geocoding）
        // Only Maps JavaScript + Geocoding: Places is not loaded (Autocomplete stays null, suggestions use Geocoding)
        geocoder = new geo.Geocoder();

        map = new Map(mapEl, {
            center: DEFAULT_CENTER,
            zoom: DEFAULT_ZOOM,
            mapTypeControl: false,
            streetViewControl: false,
            fullscreenControl: true,
            gestureHandling: "greedy",            // 一根手指 / 滚轮就能移动、缩放 / one-finger drag and plain scroll-wheel zoom
            clickableIcons: true,
        });

        // 点地图 = 把图钉放到那里，并找出那里的地址
        // Click the map = move the pin there and look up its address
        map.addListener("click", (e) => {
            if (e.placeId) e.stop();              // 点到景点图标时不要弹出 Google 的信息窗 / don't open Google's info window on POI clicks
            placePin(e.latLng.lat(), e.latLng.lng(), { reverse: true });
        });
    } catch (err) {
        console.error("Google Maps:", err);
        map = null;
        mapEl.innerHTML = `<div class="list-empty">The map could not be loaded. Check your Google Maps API key and internet connection, then refresh.</div>`;
    }
}

function updateHint() {
    if (pin) {
        const url = `https://www.google.com/maps?q=${pin.lat},${pin.lng}`;
        mapHint.innerHTML = `📍 Pin placed (${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)}). Drag it or click the map to fine-tune. <a href="${url}" target="_blank" rel="noopener">Open in Google Maps</a>`;
    } else {
        mapHint.textContent = "Click the map or drag the pin to fine-tune the exact spot.";
    }
    mapHint.classList.toggle("is-set", !!pin);
}

// 放（或移动）图钉 / Place (or move) the pin
//   opts.zoom    → 放大到这个级别 / zoom the map to this level
//   opts.text    → 同时把地址框设成这段文字 / also set the address box to this text
//   opts.reverse → 根据图钉位置找出地址并填入地址框 / look up the address at the pin and fill the address box
function placePin(lat, lng, opts = {}) {
    if (!map) return;
    pin = { lat, lng };

    if (!marker) {
        marker = new google.maps.Marker({ map, position: pin, draggable: true });
        marker.addListener("dragend", () => {            // 拖动图钉后重新找地址 / look up the address again after dragging
            const p = marker.getPosition();
            placePin(p.lat(), p.lng(), { reverse: true });
        });
    } else {
        marker.setPosition(pin);
    }

    if (opts.zoom) { map.setZoom(opts.zoom); map.panTo(pin); }
    else map.panTo(pin);

    if (opts.text !== undefined) {
        fAddress.value = opts.text;
        pinText = opts.text;
    }
    hideSuggest();
    updateHint();
    if (opts.reverse) fillAddressFromPin(lat, lng);
}

// 根据图钉位置找地址（反向地理编码） / Find the address for the pin's position (reverse geocoding)
let reverseSeq = 0;
async function fillAddressFromPin(lat, lng) {
    const seq = ++reverseSeq;
    mapHint.textContent = "Finding the address…";
    let text;
    try {
        const { results } = await geocoder.geocode({ location: { lat, lng } });
        text = results?.[0]?.formatted_address;
    } catch { /* 找不到就用坐标 / fall back to the coordinates */ }
    if (seq !== reverseSeq) return;                      // 已经有更新的请求了 / a newer request exists
    text = text || `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    fAddress.value = text;
    pinText = text;
    updateHint();
}

// 把一段地址文字变成坐标（正向地理编码），找不到返回 null
// Turn an address text into coordinates (forward geocoding); null when nothing is found
async function geocodeAddress(text) {
    if (!geocoder) throw new Error("The map is not available. Please refresh the page.");
    try {
        const { results } = await geocoder.geocode({
            address: text,
            ...(COUNTRY_CODES ? { componentRestrictions: { country: COUNTRY_CODES.toUpperCase() } } : {}),
        });
        const loc = results?.[0]?.geometry?.location;
        return loc ? { lat: loc.lat(), lng: loc.lng() } : null;
    } catch (err) {
        if (err?.code === "ZERO_RESULTS") return null;
        throw new Error(`The address service failed (${err?.code || err?.message || "unknown"}).`);
    }
}

// ---------- 地址建议列表 / Address suggestions ----------
let suggestItems = [];          // [{ prediction }]
let suggestSeq = 0;
let suggestTimer;
let activeIdx = -1;

function hideSuggest() {
    suggestEl.hidden = true;
    suggestEl.innerHTML = "";
    activeIdx = -1;
}
function showSuggestNote(text) {
    suggestEl.innerHTML = `<li class="suggest-note">${esc(text)}</li>`;
    suggestEl.hidden = false;
}
function renderSuggest() {
    if (!suggestItems.length) {
        showSuggestNote("No match. Try a nearby street or landmark, or click the map to drop a pin.");
        return;
    }
    suggestEl.innerHTML = suggestItems.map((it, i) => {
        const { prediction, geo } = it;
        const main = geo ? geo.main : (prediction.mainText?.text || prediction.text.text);
        const sub = geo ? geo.sub : (prediction.secondaryText?.text || "");
        return `<li data-i="${i}"><strong>${esc(main)}</strong>${sub ? `<small>${esc(sub)}</small>` : ""}</li>`;
    }).join("");
    suggestEl.hidden = false;
    activeIdx = -1;
}

// 备用方案：Places API (New) 没开通或失败时，改用 Geocoding API 搜索（只需要 Maps JavaScript + Geocoding）
// Fallback: if Places API (New) is not enabled or fails, search with the Geocoding API instead
async function geocodeSuggestions(q) {
    if (!geocoder) throw new Error("no geocoder");
    try {
        const { results } = await geocoder.geocode({
            address: q,
            ...(COUNTRY_CODES ? { componentRestrictions: { country: COUNTRY_CODES.toUpperCase() } } : {}),
        });
        return (results || []).slice(0, 5).map((r) => {
            const parts = r.formatted_address.split(", ");
            return { geo: { text: r.formatted_address, main: parts[0], sub: parts.slice(1).join(", "),
                            lat: r.geometry.location.lat(), lng: r.geometry.location.lng() } };
        });
    } catch (err) {
        if (err?.code === "ZERO_RESULTS") return [];
        throw err;
    }
}

async function runSuggest(q) {
    const seq = ++suggestSeq;
    showSuggestNote("Searching…");
    let items = null;
    if (Autocomplete) {
        try {
            const { suggestions } = await Autocomplete.fetchAutocompleteSuggestions({
                input: q,
                sessionToken,
                origin: map ? map.getCenter() : DEFAULT_CENTER,
                ...(COUNTRY_CODES ? { includedRegionCodes: [COUNTRY_CODES] } : {}),
            });
            items = (suggestions || []).filter((s) => s.placePrediction).slice(0, 5).map((s) => ({ prediction: s.placePrediction }));
        } catch (err) {
            console.warn("Places autocomplete unavailable, using Geocoding instead:", err);
        }
    }
    try {
        if (items === null) items = await geocodeSuggestions(q);
    } catch (err) {
        console.error("address search:", err);
        if (seq !== suggestSeq) return;
        const why = err?.code || err?.message || "unknown";
        return showSuggestNote(`Search failed (${why}). You can still click the map to drop a pin.`);
    }
    if (seq !== suggestSeq) return;                      // 已经有更新的搜索了 / a newer search exists
    suggestItems = items;
    renderSuggest();
}

// 输入时：停下来 0.5 秒再搜索 / While typing: search after a 0.5s pause
fAddress.addEventListener("input", () => {
    clearTimeout(suggestTimer);
    const q = fAddress.value.trim();
    if (q.length < 3) { suggestSeq++; hideSuggest(); return; }
    suggestTimer = setTimeout(() => runSuggest(q), 500);
});

// 选中一个建议：取得坐标，放图钉并放大 / Pick a suggestion: get its coordinates, drop the pin and zoom in
async function pickSuggestion(i) {
    const s = suggestItems[i];
    if (!s) return;
    if (s.geo) { placePin(s.geo.lat, s.geo.lng, { zoom: 17, text: s.geo.text }); return; }
    const text = s.prediction.text.text;
    showSuggestNote("Placing the pin…");
    try {
        const place = s.prediction.toPlace();
        await place.fetchFields({ fields: ["location"] });
        sessionToken = new google.maps.places.AutocompleteSessionToken();   // 一次选择结束，换新的 token / new token after each pick
        placePin(place.location.lat(), place.location.lng(), { zoom: 17, text });
    } catch (err) {
        console.error("place details:", err);
        showSuggestNote("Could not get that place. Try another one, or click the map.");
    }
}
suggestEl.addEventListener("mousedown", (e) => {
    const li = e.target.closest("li[data-i]");
    if (!li) return;
    e.preventDefault();                                  // 不要让输入框失去焦点 / keep focus in the input
    pickSuggestion(Number(li.dataset.i));
});

// 键盘：上下键选择，Enter 确认，Esc 关闭 / Keyboard: arrows to move, Enter to pick, Esc to close
fAddress.addEventListener("keydown", (e) => {
    if (suggestEl.hidden || !suggestItems.length) return;
    const lis = [...suggestEl.querySelectorAll("li[data-i]")];
    if (!lis.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        activeIdx = (activeIdx + (e.key === "ArrowDown" ? 1 : -1) + lis.length) % lis.length;
        lis.forEach((li, i) => li.classList.toggle("active", i === activeIdx));
        lis[activeIdx].scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
        e.preventDefault();                              // 不要提交整个表单 / don't submit the whole form
        pickSuggestion(activeIdx >= 0 ? activeIdx : 0);
    } else if (e.key === "Escape") {
        hideSuggest();
    }
});
document.addEventListener("click", (e) => { if (!e.target.closest(".addr-box")) hideSuggest(); });

// ---------- 使用我的当前位置 / Use my current location ----------
useMyLoc.addEventListener("click", () => {
    if (!navigator.geolocation) return showMsg("Your browser does not support location.", "is-warn");
    if (!map) return showMsg("The map is not available, so a pin can't be placed.", "is-warn");
    clearMsg();
    const label = useMyLoc.textContent;
    useMyLoc.disabled = true;
    useMyLoc.textContent = "Locating…";
    const done = () => { useMyLoc.disabled = false; useMyLoc.textContent = label; };

    navigator.geolocation.getCurrentPosition(
        (pos) => { done(); placePin(pos.coords.latitude, pos.coords.longitude, { zoom: 17, reverse: true }); },
        (err) => { done(); showMsg(`Could not get your location (${err.message}). Search for an address or click the map instead.`, "is-warn"); },
        { enableHighAccuracy: true, timeout: 10000 }
    );
});

// =====================================================================
// 自制日期 / 时间选择器（取代浏览器自带的弹窗）
// Custom date / time pickers (replace the browser's native popups)
// 真正的值存在隐藏的 #fDate (YYYY-MM-DD) 和 #fTime (HH:MM) 里，提交代码不用改
// The real values live in the hidden #fDate (YYYY-MM-DD) and #fTime (HH:MM), so the submit code is unchanged
// =====================================================================
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTHS_SHORT = MONTHS.map((m) => m.slice(0, 3));
const DOW = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const DOW_LONG = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const dateBtn = $("dateBtn"), dateText = $("dateText"), datePop = $("datePop");
const timeBtn = $("timeBtn"), timeText = $("timeText"), timePop = $("timePop");

// 打开 / 关闭弹出面板（同一时间只开一个） / Open / close a popover (only one at a time)
function closePops() {
    [[datePop, dateBtn], [timePop, timeBtn]].forEach(([pop, btn]) => { pop.hidden = true; btn.classList.remove("open"); });
}
function togglePop(pop, btn, onOpen) {
    const wasOpen = !pop.hidden;
    closePops();
    if (wasOpen) return;
    pop.hidden = false;
    btn.classList.add("open");
    onOpen();
}
// 用 mousedown：点击面板里的按钮会重新渲染内容，用 click 的话会误判成点到外面
// mousedown on purpose: clicks inside the panel re-render it, so "click" would wrongly look like an outside click
document.addEventListener("mousedown", (e) => { if (!e.target.closest(".picker")) closePops(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closePops(); });

// ---------- 日期 / Date ----------
let calY, calM;      // 日历正在显示的年 / 月（月从 0 开始） / the year / month shown (month is 0-based)

function setDate(str) {
    fDate.value = str;
    if (str) {
        const [y, m, d] = str.split("-").map(Number);
        dateText.textContent = `${DOW_LONG[new Date(y, m - 1, d).getDay()]}, ${d} ${MONTHS_SHORT[m - 1]} ${y}`;
        dateText.classList.remove("is-placeholder");
    } else {
        dateText.textContent = "Select a date";
        dateText.classList.add("is-placeholder");
    }
}

function renderCalendar() {
    const today = todayStr();
    const [ty, tm] = today.split("-").map(Number);
    const firstDow = new Date(calY, calM, 1).getDay();
    const days = new Date(calY, calM + 1, 0).getDate();
    const atCurrentMonth = calY === ty && calM === tm - 1;      // 不能往过去翻 / can't go back into the past

    let cells = DOW.map((d) => `<span class="cal-dow">${d}</span>`).join("");
    cells += `<span></span>`.repeat(firstDow);
    for (let d = 1; d <= days; d++) {
        const s = `${calY}-${pad(calM + 1)}-${pad(d)}`;
        const cls = ["cal-day", s === today ? "is-today" : "", s === fDate.value ? "is-selected" : ""].join(" ").trim();
        cells += `<button type="button" class="${cls}" data-date="${s}" ${s < today ? "disabled" : ""}>${d}</button>`;
    }

    datePop.innerHTML = `
        <div class="cal-head">
            <button type="button" class="cal-nav" data-nav="-1" aria-label="Previous month" ${atCurrentMonth ? "disabled" : ""}>‹</button>
            <span class="cal-title">${MONTHS[calM]} ${calY}</span>
            <button type="button" class="cal-nav" data-nav="1" aria-label="Next month">›</button>
        </div>
        <div class="cal-grid">${cells}</div>
        <div class="pop-foot">
            <button type="button" class="pop-link" data-act="clear">Clear</button>
            <button type="button" class="pop-link" data-act="today">Today</button>
        </div>`;
}

dateBtn.addEventListener("click", () => togglePop(datePop, dateBtn, () => {
    const base = fDate.value || todayStr();                      // 打开时显示已选的月份 / open on the selected month
    const [y, m] = base.split("-").map(Number);
    calY = y; calM = m - 1;
    renderCalendar();
}));

datePop.addEventListener("click", (e) => {
    const nav = e.target.closest("[data-nav]");
    const day = e.target.closest("[data-date]");
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (nav) {
        calM += Number(nav.dataset.nav);
        if (calM < 0) { calM = 11; calY--; }
        if (calM > 11) { calM = 0; calY++; }
        renderCalendar();
    } else if (day && !day.disabled) {
        setDate(day.dataset.date);
        closePops();
    } else if (act === "clear") {
        setDate("");
        renderCalendar();
    } else if (act === "today") {
        setDate(todayStr());
        closePops();
    }
});

// ---------- 时间 / Time ----------
const tState = { h: null, m: null, ap: null };      // h: 1–12, m: 0–55, ap: "AM" | "PM"
const HOURS = Array.from({ length: 12 }, (_, i) => i + 1);
const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5);

function commitTime() {
    if (tState.h == null) {
        fTime.value = "";
        timeText.textContent = "Select a time";
        timeText.classList.add("is-placeholder");
        return;
    }
    const h24 = (tState.h % 12) + (tState.ap === "PM" ? 12 : 0);
    fTime.value = `${pad(h24)}:${pad(tState.m)}`;
    timeText.textContent = `${tState.h}:${pad(tState.m)} ${tState.ap}`;
    timeText.classList.remove("is-placeholder");
}

function renderTime() {
    const col = (key, list, fmt, cur) =>
        list.map((v) => `<button type="button" class="t-opt${v === cur ? " is-selected" : ""}" data-k="${key}" data-v="${v}">${fmt(v)}</button>`).join("");

    timePop.innerHTML = `
        <div class="time-cols">
            <div class="tcol-wrap"><div class="tcol-title">Hour</div><div class="tcol">${col("h", HOURS, String, tState.h)}</div></div>
            <div class="tcol-wrap"><div class="tcol-title">Min</div><div class="tcol">${col("m", MINUTES, pad, tState.m)}</div></div>
            <div class="tcol-wrap"><div class="tcol-title">&nbsp;</div><div class="tcol">${col("ap", ["AM", "PM"], String, tState.ap)}</div></div>
        </div>
        <div class="pop-foot">
            <button type="button" class="pop-link" data-act="clear">Clear</button>
            <button type="button" class="pop-link is-solid" data-act="done">Done</button>
        </div>`;

    // 把已选的项滚动到每一列的中间 / scroll the selected option to the middle of each column
    timePop.querySelectorAll(".tcol").forEach((c) => {
        const sel = c.querySelector(".is-selected");
        if (sel) c.scrollTop = sel.offsetTop - c.clientHeight / 2 + sel.offsetHeight / 2;
    });
}

timeBtn.addEventListener("click", () => togglePop(timePop, timeBtn, () => {
    renderTime();
}));

timePop.addEventListener("click", (e) => {
    const opt = e.target.closest(".t-opt");
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (opt) {
        const { k, v } = opt.dataset;
        tState[k] = k === "ap" ? v : Number(v);
        if (tState.h != null) {
            if (tState.m == null) tState.m = 0;
            if (tState.ap == null) tState.ap = "AM";
        }
        commitTime();
        renderTime();
    } else if (act === "clear") {
        tState.h = tState.m = tState.ap = null;
        commitTime();
        renderTime();
    } else if (act === "done") {
        closePops();
    }
});

// ---------- 提交 Reserve (C) / Reserve (CREATE) ----------
form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy) return;
    clearMsg();
    closePops();

    if (await isBlockedAccount()) {
        return showMsg(BLOCKED_ACTION_MESSAGE);
    }

    const addr = fAddress.value.trim();
    const extra = fExtra.value.trim();
    const date = fDate.value;
    const time = fTime.value;

    if (!cart.length) return showMsg("No selected items to schedule.");
    if (!addr) { fAddress.focus(); return showMsg("Please enter the pickup address."); }
    if (!date || !time) return showMsg("Please choose the pickup date and time.");
    if (new Date(`${date}T${time}`) < new Date()) return showMsg("The pickup time must be in the future.");

    busy = true;
    reserveBtn.disabled = true;
    cancelBtn.disabled = true;

    // 地址必须在地图上有一个图钉；如果还没有，或者地址被改过，先帮他找一下，让他确认
    // The address needs a pin on the map. If there is none, or the text was edited since, look it up and let the user check it first
    if (!pin || addr !== pinText) {
        reserveBtn.textContent = "Finding address…";
        try {
            const found = await geocodeAddress(addr);
            if (found) {
                placePin(found.lat, found.lng, { zoom: 17, text: addr });
                showMsg("We placed a pin for this address on the map. Please check it (drag the pin to adjust), then press Reserve again.", "is-warn");
            } else {
                showMsg("We couldn't find that address. Pick one of the suggestions, or click the map to drop a pin.");
            }
        } catch (err) {
            showMsg(err.message || "Could not look up the address. Click the map to drop a pin instead.");
        }
        busy = false;
        reserveBtn.disabled = false;
        cancelBtn.disabled = false;
        reserveBtn.textContent = "Reserve";
        return;
    }

    reserveBtn.textContent = "Reserving…";

    // 最终保存的地址：单位 / 地标 + 地址 + 经纬度 / Saved address: unit / landmark + address + coordinates
    const baseLoc = extra ? `${extra}, ${addr}` : addr;
    const locationText = pin
        ? `${baseLoc} (${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)})`
        : baseLoc;

    // 每一位捐赠者一个预约 / One appointment per donor
    const byDonor = new Map();
    cart.forEach((c) => {
        if (!byDonor.has(c.item.donor_id)) byDonor.set(c.item.donor_id, []);
        byDonor.get(c.item.donor_id).push(c);
    });

    const created = [];     // 成功的预约 / appointments that were created
    const failed = [];      // 失败的捐赠者 / donors that failed

    for (const [donorId, group] of byDonor) {
        try {
            // 1) 创建预约（状态默认 pending，等捐赠者批准）
            //    Create the appointment (status defaults to pending)
            const { data: appt, error } = await supabaseClient
                .from("appointments")
                .insert({
                    donor_id: donorId,
                    recipient_id: me.id,
                    location: locationText,
                    date,
                    time,
                })
                .select()
                .single();
            if (error) throw error;

            // 2) 加入物品；失败就删掉刚才的预约，避免留下空预约
            //    Attach the items; on failure delete the appointment so no empty one is left behind
            const { error: itemsErr } = await supabaseClient
                .from("appointment_items")
                .insert(group.map((c) => ({ appointment_id: appt.id, item_id: c.item.id })));
            if (itemsErr) {
                await supabaseClient.from("appointments").delete().eq("id", appt.id);
                throw itemsErr;
            }

            // 3) 把这些物品从购物车移除（失败也没关系） / Remove these items from the cart (not fatal if it fails)
            const { error: cartErr } = await supabaseClient
                .from("cart_items")
                .delete()
                .in("id", group.map((c) => c.cartId))
                .eq("user_id", me.id);
            if (cartErr) console.error("cart_items delete:", cartErr.message);

            created.push({ appt, group });
        } catch (err) {
            failed.push({ donorId, message: err.message || String(err) });
        }
    }

    busy = false;
    cancelBtn.disabled = false;
    reserveBtn.textContent = "Reserve";

    // 全部失败 / Everything failed
    if (!created.length) {
        reserveBtn.disabled = false;
        return showMsg(`Could not reserve: ${failed.map((f) => f.message).join("; ")}`);
    }

    // 部分成功：留在这个页面，把成功的物品拿掉，并告诉他哪些失败了
    // Partly succeeded: stay here, drop the booked items, and say which ones failed
    if (failed.length) {
        const doneIds = new Set(created.flatMap((c) => c.group.map((g) => g.cartId)));
        cart = cart.filter((c) => !doneIds.has(c.cartId));
        renderItems();
        renderChips();
        return showMsg(
            `Reserved ${created.length} appointment${created.length > 1 ? "s" : ""}, but could not reserve for ` +
            `${failed.map((f) => nameOf(f.donorId)).join(", ")}: ${failed[0].message}`,
            "is-warn"
        );
    }

    // 全部成功：跳到预约页面看刚发出的请求 / All good: go and see the new request in the appointments page
    showMsg("Reserved! Waiting for the donor to approve. Taking you to your bookings…", "is-ok");
    setTimeout(() => { window.location.href = `${APPOINTMENTS_URL}?id=${created[0].appt.id}`; }, 1000);
});

// ---------- Cancel：不预约，返回 / Cancel: leave without booking ----------
cancelBtn.addEventListener("click", () => {
    if (history.length > 1) history.back();
    else window.location.href = CART_URL;
});

// ---------- 初始化 / Init ----------
async function init() {
    // 没登录就跳去登录页 / Redirect to login if not signed in
    const { data: { user } } = await supabaseClient.auth.getUser();
    if (!user) { window.location.href = "/modules/account/login.html"; return; }
    me = user;

    const { data: profile } = await supabaseClient
        .from("user_profiles")
        .select("role")
        .eq("id", me.id)
        .single();
    myRole = String(profile?.role ?? "").trim().toLowerCase();

    const mapReady = initMap();                      // 地图和购物车同时加载 / load the map and the cart in parallel
    updateHint();

    const params = new URLSearchParams(location.search);
    const selectedItemIds = parseItemIds(params.get("items"));
    const onlyDonor = params.get("donor");
    await loadCart(selectedItemIds, onlyDonor);
    renderItems();
    renderChips();
    await mapReady;
}

init();