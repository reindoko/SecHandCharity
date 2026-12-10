import { supabaseClient } from "/assets/js/supabase-client.js";
import { ensureUserProfile } from "/modules/account/auth.js";

const LOGIN_URL = "/modules/account/login.html";
const ITEM_EDIT_URL = "./item-post.html";
const ITEM_DETAILS_URL = "./item-details.html";
const DEFAULT_THUMBNAIL = "/assets/images/icon-item-default.png";
const DELETE_CONFIRM_TIMEOUT_MS = 3000;
const ITEMS_PER_PAGE = 10;
const BLOCKED_ACTION_MESSAGE = "Your account is blocked and cannot perform this action.";

const STATUS_OPTIONS = [
  { value: "available", label: "Available" },
  { value: "drafted", label: "Drafted" },
  { value: "reserved", label: "Reserved" },
  { value: "completed", label: "Completed" },
];

const itemsListEl = document.getElementById("items-list");
const paginationEl = document.getElementById("items-pagination");
const pageErrorEl = document.getElementById("items-page-error");
const filterButtons = document.querySelectorAll(".filter-pill");

let currentUser = null;
let currentUserRole = null;
let userItems = [];
let activeFilter = "all";
let currentPage = 1;
const armedDeleteIds = new Map();

async function isBlockedAccount() {
  if (currentUserRole !== null) {
    return currentUserRole === "blocked";
  }
  if (!currentUser?.id) return false;

  const { data } = await supabaseClient
    .from("user_profiles")
    .select("role")
    .eq("id", currentUser.id)
    .single();

  currentUserRole = String(data?.role ?? "").trim().toLowerCase();
  return currentUserRole === "blocked";
}

function setPageError(msg = "") {
  if (pageErrorEl) pageErrorEl.textContent = msg;
}

function normalizeStatus(status) {
  const clean = String(status || "Drafted").toLowerCase().trim();
  if (STATUS_OPTIONS.some((opt) => opt.value === clean)) {
    return clean;
  }
  return "drafted";
}

function formatStatusForDb(status) {
  const normalized = normalizeStatus(status);
  return STATUS_OPTIONS.find((opt) => opt.value === normalized)?.label || "Drafted";
}

function getStatusLabel(status) {
  const normalized = normalizeStatus(status);
  return STATUS_OPTIONS.find((opt) => opt.value === normalized)?.label || "Drafted";
}

function getStatusTriggerClass(status) {
  return `status-dropdown-trigger--${normalizeStatus(status)}`;
}

function getFilteredItems() {
  if (activeFilter === "all") return userItems;
  return userItems.filter((item) => normalizeStatus(item.status) === activeFilter);
}

function getItemPermissions(status) {
  const s = normalizeStatus(status);

  if (s === "completed") {
    return {
      canEdit: false,
      canComplete: false,
      canDelete: true,
    };
  }

  if (s === "reserved") {
    return {
      canEdit: false,
      canComplete: true,
      canDelete: true,
    };
  }

  if (s === "drafted") {
    return {
      canEdit: true,
      canComplete: false,
      canDelete: true,
    };
  }

  return {
    canEdit: true,
    canComplete: true,
    canDelete: true,
  };
}

function getThumbnailUrl(item) {
  if (Array.isArray(item.photo_urls) && item.photo_urls.length > 0 && item.photo_urls[0]) {
    return item.photo_urls[0];
  }
  return DEFAULT_THUMBNAIL;
}

function clearDeleteArm(itemId, buttonEl) {
  const timer = armedDeleteIds.get(itemId);
  if (timer) {
    clearTimeout(timer);
    armedDeleteIds.delete(itemId);
  }
  if (buttonEl) {
    buttonEl.classList.remove("is-confirming");
    buttonEl.title = "Delete item";
    buttonEl.setAttribute("aria-label", "Delete item");
    buttonEl.innerHTML = `
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polyline points="3 6 5 6 21 6"></polyline>
        <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
        <path d="M10 11v6"></path>
        <path d="M14 11v6"></path>
      </svg>
    `;
  }
}

function armDeleteButton(itemId, buttonEl) {
  clearDeleteArm(itemId);
  buttonEl.classList.add("is-confirming");
  buttonEl.textContent = "Confirm?";
  buttonEl.title = "Click again to delete";
  buttonEl.setAttribute("aria-label", "Click again to confirm deletion");

  const timer = setTimeout(() => {
    clearDeleteArm(itemId, buttonEl);
  }, DELETE_CONFIRM_TIMEOUT_MS);

  armedDeleteIds.set(itemId, timer);
}

function buildTagPills(item) {
  const tags = [
    item.item_type,
    item.condition_type,
    item.delivery_type,
  ].filter((tag) => typeof tag === "string" && tag.trim() !== "");

  return `
    <div class="item-tags">
      ${tags.map((tag) => `<span class="item-tag-pill">${escapeHtml(tag.trim())}</span>`).join("")}
    </div>
  `;
}

function buildStatusBadge(item) {
  const status = normalizeStatus(item.status);
  const label = getStatusLabel(status);

  return `
    <div class="item-status-col">
      <span class="status-dropdown-trigger status-dropdown-trigger--static ${getStatusTriggerClass(status)}" aria-label="Item status: ${label}">
        <span>${label}</span>
      </span>
    </div>
  `;
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderPagination(totalItems, totalPages) {
  if (!paginationEl) return;

  if (totalItems <= ITEMS_PER_PAGE || totalPages <= 1) {
    paginationEl.innerHTML = "";
    paginationEl.classList.add("is-hidden");
    return;
  }

  paginationEl.classList.remove("is-hidden");

  const showBack = currentPage > 1;
  const showNext = currentPage < totalPages;

  paginationEl.innerHTML = `
    <div class="pagination-slot pagination-slot--left">
      ${showBack ? `<button type="button" class="page-nav-btn" data-page-nav="prev">Back</button>` : ""}
    </div>
    <span class="items-pagination-label">Page ${currentPage}</span>
    <div class="pagination-slot pagination-slot--right">
      ${showNext ? `<button type="button" class="page-nav-btn" data-page-nav="next">Next</button>` : ""}
    </div>
  `;
}

function renderItems() {
  if (!itemsListEl) return;

  const filteredItems = getFilteredItems();

  if (!filteredItems.length) {
    currentPage = 1;
    itemsListEl.innerHTML =
      activeFilter === "all"
        ? `<p class="items-empty-state">No posted items yet. Click <strong>+ New Item</strong> to create one.</p>`
        : `<p class="items-empty-state">No <strong>${escapeHtml(getStatusLabel(activeFilter))}</strong> items found.</p>`;
    renderPagination(0, 0);
    return;
  }

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / ITEMS_PER_PAGE));
  if (currentPage > totalPages) {
    currentPage = totalPages;
  }

  const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
  const pageItems = filteredItems.slice(startIndex, startIndex + ITEMS_PER_PAGE);

  itemsListEl.innerHTML = pageItems
    .map((item, idx) => {
      const globalIdx = startIndex + idx;
      const displayNumber = filteredItems.length - globalIdx;
      const status = normalizeStatus(item.status);
      const { canEdit, canComplete, canDelete } = getItemPermissions(status);
      const thumbUrl = getThumbnailUrl(item);
      const detailsHref = `${ITEM_DETAILS_URL}?id=${encodeURIComponent(item.id)}`;
      const editHref = `${ITEM_EDIT_URL}?id=${encodeURIComponent(item.id)}`;
      const safeTitle = escapeHtml(item.title || "Untitled Item");

      return `
        <article class="item-row-card" data-item-id="${escapeHtml(item.id)}">
          <span class="item-index">${displayNumber}</span>

          <a href="${detailsHref}" class="item-thumb-link" aria-label="View ${safeTitle} details">
            <img src="${escapeHtml(thumbUrl)}" alt="${safeTitle} thumbnail">
          </a>

          <div class="item-main-info">
            <a href="${detailsHref}" class="item-title-link" title="${safeTitle}">${safeTitle}</a>
            <span class="item-location">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path>
                <circle cx="12" cy="10" r="3"></circle>
              </svg>
              <span>${escapeHtml(item.location || "Unspecified")}</span>
            </span>
          </div>

          ${buildStatusBadge(item)}

          ${buildTagPills(item)}

          <div class="item-actions">
            ${
              canEdit
                ? `
                  <a
                    href="${editHref}"
                    class="item-action-btn item-action-btn--edit"
                    title="Edit item"
                    aria-label="Edit item"
                  >
                    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <path d="M12 20h9"></path>
                      <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>
                    </svg>
                  </a>
                `
                : ""
            }

            ${
              canComplete
                ? `
                  <button
                    type="button"
                    class="item-action-btn item-action-btn--complete"
                    data-action="complete"
                    data-id="${escapeHtml(item.id)}"
                    title="Mark as completed"
                    aria-label="Mark as completed"
                  >
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <polyline points="20 6 9 17 4 12"></polyline>
                    </svg>
                  </button>
                `
                : ""
            }

            ${
              canDelete
                ? `
                  <button
                    type="button"
                    class="item-action-btn item-action-btn--delete"
                    data-action="delete"
                    data-id="${escapeHtml(item.id)}"
                    title="Delete item"
                    aria-label="Delete item"
                  >
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <polyline points="3 6 5 6 21 6"></polyline>
                      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
                      <path d="M10 11v6"></path>
                      <path d="M14 11v6"></path>
                    </svg>
                  </button>
                `
                : ""
            }
          </div>
        </article>
      `;
    })
    .join("");

  renderPagination(filteredItems.length, totalPages);
}

filterButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    filterButtons.forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    activeFilter = btn.dataset.filter || "all";
    currentPage = 1;
    renderItems();
  });
});

paginationEl?.addEventListener("click", (event) => {
  const navBtn = event.target.closest("button[data-page-nav]");
  if (!navBtn) return;

  const filteredItems = getFilteredItems();
  const totalPages = Math.max(1, Math.ceil(filteredItems.length / ITEMS_PER_PAGE));

  if (navBtn.dataset.pageNav === "prev" && currentPage > 1) {
    currentPage -= 1;
    renderItems();
    itemsListEl?.scrollIntoView({ behavior: "smooth", block: "start" });
  } else if (navBtn.dataset.pageNav === "next" && currentPage < totalPages) {
    currentPage += 1;
    renderItems();
    itemsListEl?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
});

async function updateItemStatus(itemId, nextStatus) {
  if (!currentUser) return;
  setPageError("");

  if (await isBlockedAccount()) {
    setPageError(BLOCKED_ACTION_MESSAGE);
    return;
  }

  const normalized = normalizeStatus(nextStatus);
  const dbStatus = formatStatusForDb(normalized);

  const { error } = await supabaseClient
    .from("items")
    .update({ status: dbStatus })
    .eq("id", itemId)
    .eq("donor_id", currentUser.id);

  if (error) {
    setPageError(error.message || "Failed to update item status.");
    await loadUserItems();
    return;
  }

  userItems = userItems.map((item) =>
    String(item.id) === String(itemId) ? { ...item, status: dbStatus } : item
  );
  renderItems();
}

async function deleteItem(itemId, buttonEl) {
  if (!currentUser) return;
  setPageError("");

  if (await isBlockedAccount()) {
    clearDeleteArm(itemId, buttonEl);
    setPageError(BLOCKED_ACTION_MESSAGE);
    return;
  }

  clearDeleteArm(itemId);
  if (buttonEl) buttonEl.disabled = true;

  const { error } = await supabaseClient
    .from("items")
    .delete()
    .eq("id", itemId)
    .eq("donor_id", currentUser.id);

  if (error) {
    if (buttonEl) buttonEl.disabled = false;
    setPageError(error.message || "Failed to delete item.");
    return;
  }

  userItems = userItems.filter((item) => String(item.id) !== String(itemId));
  renderItems();
}

itemsListEl?.addEventListener("click", async (event) => {
  const btn = event.target.closest("button[data-action]");
  if (!btn) return;

  const action = btn.dataset.action;
  const itemId = btn.dataset.id;

  if (action === "complete") {
    await updateItemStatus(itemId, "completed");
    return;
  }

  if (action === "delete") {
    if (!armedDeleteIds.has(itemId)) {
      armDeleteButton(itemId, btn);
      return;
    }
    await deleteItem(itemId, btn);
  }
});

async function loadUserItems() {
  if (!currentUser) return;
  setPageError("");

  const { data, error } = await supabaseClient
    .from("items")
    .select("*")
    .eq("donor_id", currentUser.id)
    .order("created_at", { ascending: false });

  if (error) {
    setPageError(error.message || "Failed to load items.");
    if (itemsListEl) {
      itemsListEl.innerHTML = `<p class="items-empty-state">Unable to load items right now.</p>`;
    }
    renderPagination(0, 0);
    return;
  }

  userItems = data || [];
  renderItems();
}

async function initItemMenuPage() {
  const { data: { session }, error } = await supabaseClient.auth.getSession();
  if (error || !session?.user) {
    window.location.replace(LOGIN_URL);
    return;
  }

  currentUser = session.user;
  await ensureUserProfile(currentUser);

  const { data: profile } = await supabaseClient
    .from("user_profiles")
    .select("role")
    .eq("id", currentUser.id)
    .single();
  currentUserRole = String(profile?.role ?? "").trim().toLowerCase();

  await loadUserItems();
}

initItemMenuPage();