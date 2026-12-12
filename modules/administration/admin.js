import { supabaseClient } from "/assets/js/supabase-client.js";

const USERS_PAGE_SIZE = 8;
const WARNED_PAGE_SIZE = 12;

const usersListEl = document.getElementById("admin-users-list");
const usersPaginationEl = document.getElementById("admin-users-pagination");
const warnedListEl = document.getElementById("warned-users-list");
const warnedPaginationEl = document.getElementById("warned-users-pagination");
const searchInputEl = document.getElementById("admin-user-search");
const starSelectEl = document.getElementById("admin-star-filter");
const pageErrorEl = document.getElementById("admin-page-error");

// Warning modal elements
const warningModalEl = document.getElementById("warning-modal");
const warningModalTitleEl = document.getElementById("warning-modal-title");
const warningTargetEl = document.getElementById("warning-modal-target");
const warningFormEl = document.getElementById("warning-modal-form");
const warningInputEl = document.getElementById("warning-modal-input");
const warningErrorEl = document.getElementById("warning-modal-error");
const warningCancelEl = document.getElementById("warning-modal-cancel");
const warningSubmitEl = document.getElementById("warning-modal-submit");

let warningHistoryListEl = null;
let allUsers = [];
let usersPage = 1;
let warnedPage = 1;
let pendingWarningUser = null;
let editingWarningId = null;

function adminProfileHref(userId) {
  return `/modules/profile/profile.html?id=${encodeURIComponent(userId)}&from=admin`;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char]);
}

function getInitial(username) {
  const trimmed = String(username ?? "").trim();
  return trimmed ? trimmed.charAt(0).toUpperCase() : "U";
}

function setPageError(message) {
  if (!pageErrorEl) return;
  pageErrorEl.textContent = message || "";
}

function isUserBlocked(user) {
  return String(user?.role ?? "").toLowerCase() === "blocked";
}

function formatWarnDate(value) {
  if (!value) return "Date unavailable";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date unavailable";
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function compareWarningsChronologically(a, b) {
  const timeA = a?.created_at ? new Date(a.created_at).getTime() : 0;
  const timeB = b?.created_at ? new Date(b.created_at).getTime() : 0;
  if (Number.isFinite(timeA) && Number.isFinite(timeB) && timeA !== timeB) {
    return timeA - timeB;
  }
  return String(a?.id ?? "").localeCompare(String(b?.id ?? ""));
}

function ensureWarningModalLayout() {
  if (!warningModalEl || !warningFormEl) return null;

  const modalCard = warningModalEl.querySelector(".admin-modal-card");
  if (!modalCard) return null;

  let composerEl = modalCard.querySelector(".admin-modal-composer");
  let asideEl = modalCard.querySelector(".admin-modal-history");

  if (!composerEl || !asideEl) {
    composerEl = document.createElement("div");
    composerEl.className = "admin-modal-composer";

    const childrenToMove = Array.from(modalCard.children);
    childrenToMove.forEach((el) => composerEl.appendChild(el));

    asideEl = document.createElement("aside");
    asideEl.className = "admin-modal-history";
    asideEl.setAttribute("aria-label", "Previous warnings");
    asideEl.innerHTML = `
      <div class="admin-modal-history-header">
        <h4 class="admin-modal-history-title">Previous Warnings</h4>
        <span id="warning-history-count" class="admin-modal-history-count">0 warns</span>
      </div>
      <div id="warning-history-list" class="admin-modal-history-list"></div>
    `;

    modalCard.innerHTML = "";
    modalCard.appendChild(composerEl);
    modalCard.appendChild(asideEl);
  }

  warningHistoryListEl = modalCard.querySelector("#warning-history-list");
  return warningHistoryListEl;
}

function renderWarningHistory(user) {
  const listEl = ensureWarningModalLayout();
  const countEl = warningModalEl?.querySelector("#warning-history-count");
  const warnings = Array.isArray(user?.warnings)
    ? [...user.warnings].sort(compareWarningsChronologically)
    : [];

  if (countEl) {
    countEl.textContent = `${warnings.length} ${warnings.length === 1 ? "warn" : "warns"}`;
  }
  if (!listEl) return;

  if (warnings.length === 0) {
    listEl.innerHTML = `<p class="admin-modal-history-empty">No previous warnings for this user.</p>`;
    return;
  }

  listEl.innerHTML = warnings
    .map((w, idx) => {
      const warnNum = idx + 1;
      const safeId = escapeHtml(w.id);
      const isEditing = String(editingWarningId) === String(w.id);

      if (isEditing) {
        return `
          <article class="admin-warning-history-item is-editing" data-warning-id="${safeId}">
            <div class="admin-warning-history-meta">
              <span class="admin-warning-badge">Warn #${warnNum}</span>
              <time class="admin-warning-date">${escapeHtml(formatWarnDate(w.created_at))}</time>
            </div>
            <textarea
              class="admin-warning-edit-textarea"
              data-edit-input="${safeId}"
              rows="2"
            >${escapeHtml(w.body ?? "")}</textarea>
            <div class="admin-warning-edit-actions">
              <button
                type="button"
                class="admin-warning-edit-cancel"
                data-action="cancel-edit-warning"
                data-warning-id="${safeId}"
              >Cancel</button>
              <button
                type="button"
                class="admin-warning-edit-save"
                data-action="save-edit-warning"
                data-warning-id="${safeId}"
              >Save</button>
            </div>
          </article>
        `;
      }

      return `
        <article class="admin-warning-history-item" data-warning-id="${safeId}">
          <div class="admin-warning-history-meta">
            <span class="admin-warning-badge">Warn #${warnNum}</span>
            <div class="admin-warning-meta-right">
              <time class="admin-warning-date">${escapeHtml(formatWarnDate(w.created_at))}</time>
              <button
                type="button"
                class="admin-warning-edit-btn"
                data-action="edit-warning"
                data-warning-id="${safeId}"
                title="Edit Warn #${warnNum}"
                aria-label="Edit Warn #${warnNum}"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M12 20h9"></path>
                  <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>
                </svg>
              </button>
              <button
                type="button"
                class="admin-warning-delete-btn"
                data-action="delete-warning"
                data-warning-id="${safeId}"
                title="Delete Warn #${warnNum}"
                aria-label="Delete Warn #${warnNum}"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <polyline points="3 6 5 6 21 6"></polyline>
                  <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
                  <path d="M10 11v6"></path>
                  <path d="M14 11v6"></path>
                  <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path>
                </svg>
              </button>
            </div>
          </div>
          <p class="admin-warning-body">${escapeHtml(w.body ?? "")}</p>
        </article>
      `;
    })
    .join("");

  if (editingWarningId !== null) {
    const activeTextarea = listEl.querySelector(`[data-edit-input="${CSS.escape(String(editingWarningId))}"]`);
    if (activeTextarea) {
      activeTextarea.focus();
      activeTextarea.setSelectionRange(activeTextarea.value.length, activeTextarea.value.length);
    }
  }
}

function renderAvatarHtml(user, extraClass = "") {
  const safeUrl = typeof user.avatar_url === "string" ? user.avatar_url.trim() : "";
  const initial = escapeHtml(getInitial(user.username));
  if (safeUrl) {
    return `<img src="${escapeHtml(safeUrl)}" alt="${escapeHtml(user.username)}" class="admin-user-avatar ${extraClass}" loading="lazy">`;
  }
  return `<span class="admin-user-avatar admin-user-avatar--fallback ${extraClass}" aria-hidden="true">${initial}</span>`;
}

function attachAvatarFallbacks(container) {
  container.querySelectorAll("img.admin-user-avatar").forEach((img) => {
    img.addEventListener(
      "error",
      () => {
        const username = img.getAttribute("alt") || "U";
        const span = document.createElement("span");
        span.className = "admin-user-avatar admin-user-avatar--fallback";
        span.setAttribute("aria-hidden", "true");
        span.textContent = getInitial(username);
        img.replaceWith(span);
      },
      { once: true }
    );
  });
}

function renderStarsHtml(avgRating) {
  const rounded = Math.round(avgRating);
  return Array.from({ length: 5 }, (_, idx) => {
    const filled = idx < rounded;
    return `<span class="${filled ? "" : "admin-rating-star--empty"}" aria-hidden="true">${filled ? "★" : "☆"}</span>`;
  }).join("");
}

function renderModerationButtonsHtml(user) {
  const blocked = isUserBlocked(user);
  const count = Number(user.warningCount) || 0;
  const labelText = `${count} ${count === 1 ? "warn" : "warns"}`;
  const safeId = escapeHtml(user.id);
  const safeName = escapeHtml(user.username);

  return `
    <button
      type="button"
      class="admin-warn-pill"
      data-action="warn"
      data-user-id="${safeId}"
      title="View warning history and send a warning (${labelText})"
    >
      <span>⚠</span>
      <span>${escapeHtml(labelText)}</span>
    </button>
    <button
      type="button"
      class="admin-action-btn ${blocked ? "is-unblock" : ""}"
      data-action="block"
      data-user-id="${safeId}"
      title="${blocked ? "Unblock user" : "Block user"}"
      aria-label="${blocked ? `Unblock ${safeName}` : `Block ${safeName}`}"
    >
      <img src="/assets/images/icon-ban-circle.png" alt="" class="admin-action-icon" aria-hidden="true">
    </button>
  `;
}

function getFilteredUsers() {
  const query = (searchInputEl?.value ?? "").trim().toLowerCase();
  const maxStars = starSelectEl?.value ?? "all";
  const cap = maxStars === "all" ? null : Number(maxStars);

  return allUsers
    .filter((u) => {
      const matchesName = !query || String(u.username ?? "").toLowerCase().includes(query);
      if (!matchesName) return false;
      if (cap === null) return true;
      return u.avgRating <= cap;
    })
    .sort((a, b) => {
      if (b.avgRating !== a.avgRating) return b.avgRating - a.avgRating;
      return String(a.username ?? "").localeCompare(String(b.username ?? ""));
    });
}

function renderPagination(navEl, currentPage, totalPages, onPageChange) {
  if (!navEl) return;
  if (totalPages <= 1) {
    navEl.classList.add("is-hidden");
    navEl.innerHTML = "";
    return;
  }

  navEl.classList.remove("is-hidden");
  navEl.innerHTML = `
    <div class="pagination-slot pagination-slot--left">
      <button type="button" class="page-nav-btn" data-dir="prev" ${currentPage <= 1 ? "disabled" : ""}>Back</button>
    </div>
    <span class="admin-pagination-label">Page ${currentPage} of ${totalPages}</span>
    <div class="pagination-slot pagination-slot--right">
      <button type="button" class="page-nav-btn" data-dir="next" ${currentPage >= totalPages ? "disabled" : ""}>Next</button>
    </div>
  `;

  navEl.querySelector('[data-dir="prev"]')?.addEventListener("click", () => {
    if (currentPage > 1) onPageChange(currentPage - 1);
  });
  navEl.querySelector('[data-dir="next"]')?.addEventListener("click", () => {
    if (currentPage < totalPages) onPageChange(currentPage + 1);
  });
}

function renderUsersSection() {
  if (!usersListEl) return;
  const filtered = getFilteredUsers();
  const totalPages = Math.max(1, Math.ceil(filtered.length / USERS_PAGE_SIZE));
  usersPage = Math.min(Math.max(1, usersPage), totalPages);

  if (filtered.length === 0) {
    usersListEl.innerHTML = `<p class="admin-empty-state">No matching users found.</p>`;
    renderPagination(usersPaginationEl, 1, 1, () => {});
    return;
  }

  const start = (usersPage - 1) * USERS_PAGE_SIZE;
  const pageItems = filtered.slice(start, start + USERS_PAGE_SIZE);

  usersListEl.innerHTML = pageItems
    .map((user) => {
      const profileHref = adminProfileHref(user.id);
      const ratingText = user.reviewCount > 0 ? user.avgRating.toFixed(1) : "0.0";
      const blocked = isUserBlocked(user);

      return `
        <article class="admin-user-row ${blocked ? "is-blocked" : ""}" data-user-id="${escapeHtml(user.id)}">
          <a href="${profileHref}" aria-label="View ${escapeHtml(user.username)}'s profile">
            ${renderAvatarHtml(user)}
          </a>
          <a href="${profileHref}" class="admin-user-name">${escapeHtml(user.username)}</a>
          <div class="admin-user-rating">
            <span>${ratingText}</span>
            <span class="admin-rating-stars">${renderStarsHtml(user.avgRating)}</span>
            <span class="admin-rating-count">(${user.reviewCount})</span>
          </div>
          ${renderModerationButtonsHtml(user)}
        </article>
      `;
    })
    .join("");

  attachAvatarFallbacks(usersListEl);
  renderPagination(usersPaginationEl, usersPage, totalPages, (nextPage) => {
    usersPage = nextPage;
    renderUsersSection();
  });
}

function renderWarnedSection() {
  if (!warnedListEl) return;
  const warnedUsers = allUsers.filter((u) => (Number(u.warningCount) || 0) > 0 || isUserBlocked(u));

  const totalPages = Math.max(1, Math.ceil(warnedUsers.length / WARNED_PAGE_SIZE));
  warnedPage = Math.min(Math.max(1, warnedPage), totalPages);

  if (warnedUsers.length === 0) {
    warnedListEl.innerHTML = `<p class="admin-empty-state">No previously warned or blocked users.</p>`;
    renderPagination(warnedPaginationEl, 1, 1, () => {});
    return;
  }

  const start = (warnedPage - 1) * WARNED_PAGE_SIZE;
  const pageItems = warnedUsers.slice(start, start + WARNED_PAGE_SIZE);

  warnedListEl.innerHTML = pageItems
    .map((user) => {
      const profileHref = adminProfileHref(user.id);
      const blocked = isUserBlocked(user);
      const safeName = escapeHtml(user.username);
      return `
        <div class="warned-user-card ${blocked ? "is-blocked" : ""}" data-user-id="${escapeHtml(user.id)}">
          <a href="${profileHref}" aria-label="View ${safeName}'s profile">
            ${renderAvatarHtml(user)}
          </a>
          <a href="${profileHref}" class="warned-user-name" title="${safeName}">${safeName}</a>
          <div class="warned-user-actions">
            ${renderModerationButtonsHtml(user)}
          </div>
        </div>
      `;
    })
    .join("");

  attachAvatarFallbacks(warnedListEl);
  renderPagination(warnedPaginationEl, warnedPage, totalPages, (nextPage) => {
    warnedPage = nextPage;
    renderWarnedSection();
  });
}

function openWarningModal(user) {
  pendingWarningUser = user;
  editingWarningId = null;
  ensureWarningModalLayout();

  if (warningModalTitleEl) {
    warningModalTitleEl.textContent = "Send Warning";
  }
  if (warningTargetEl) {
    warningTargetEl.textContent = `Sending warning to ${user.username}`;
  }
  if (warningSubmitEl) {
    warningSubmitEl.textContent = "Send Warning";
    warningSubmitEl.disabled = false;
  }
  if (warningInputEl) {
    warningInputEl.value = "";
  }
  if (warningErrorEl) {
    warningErrorEl.textContent = "";
  }
  renderWarningHistory(user);

  if (warningModalEl) {
    warningModalEl.hidden = false;
    warningInputEl?.focus();
  }
}

function closeWarningModal() {
  pendingWarningUser = null;
  editingWarningId = null;
  if (warningModalEl) {
    warningModalEl.hidden = true;
  }
  if (warningErrorEl) {
    warningErrorEl.textContent = "";
  }
}

function handleStartEditWarning(warningId) {
  if (!pendingWarningUser || !warningId) return;
  editingWarningId = warningId;
  if (warningErrorEl) warningErrorEl.textContent = "";
  renderWarningHistory(pendingWarningUser);
}

function handleCancelEditWarning() {
  editingWarningId = null;
  if (warningErrorEl) warningErrorEl.textContent = "";
  if (pendingWarningUser) {
    renderWarningHistory(pendingWarningUser);
  }
}

async function handleSaveEditWarning(warningId, buttonEl) {
  if (!pendingWarningUser || !warningId || !warningHistoryListEl) return;

  const textarea = warningHistoryListEl.querySelector(
    `[data-edit-input="${CSS.escape(String(warningId))}"]`
  );
  const updatedText = (textarea?.value ?? "").trim();
  if (!updatedText) {
    if (warningErrorEl) warningErrorEl.textContent = "Warning message cannot be empty.";
    textarea?.focus();
    return;
  }

  if (buttonEl) buttonEl.disabled = true;
  if (warningErrorEl) warningErrorEl.textContent = "";

  const { error } = await supabaseClient
    .from("notifications")
    .update({ body: updatedText })
    .eq("id", warningId);

  if (error) {
    console.error("Failed to update warning:", error);
    if (buttonEl) buttonEl.disabled = false;
    if (warningErrorEl) warningErrorEl.textContent = error.message || "Failed to update warning.";
    return;
  }

  pendingWarningUser.warnings = (pendingWarningUser.warnings ?? []).map((w) =>
    String(w.id) === String(warningId) ? { ...w, body: updatedText } : w
  );
  editingWarningId = null;

  renderWarningHistory(pendingWarningUser);
}

async function handleDeleteWarningItem(warningId, buttonEl) {
  if (!pendingWarningUser || !warningId) return;

  const sortedWarnings = Array.isArray(pendingWarningUser.warnings)
    ? [...pendingWarningUser.warnings].sort(compareWarningsChronologically)
    : [];
  const idx = sortedWarnings.findIndex((w) => String(w.id) === String(warningId));
  const warnLabel = idx >= 0 ? `Warn #${idx + 1}` : "this warning";

  const confirmed = window.confirm(
    `Are you sure you want to delete ${warnLabel} for "${pendingWarningUser.username}"?`
  );
  if (!confirmed) return;

  if (buttonEl) buttonEl.disabled = true;
  if (warningErrorEl) warningErrorEl.textContent = "";

  const { error } = await supabaseClient
    .from("notifications")
    .delete()
    .eq("id", warningId);

  if (error) {
    console.error("Failed to delete warning:", error);
    if (buttonEl) buttonEl.disabled = false;
    if (warningErrorEl) warningErrorEl.textContent = error.message || "Failed to delete warning.";
    return;
  }

  if (String(editingWarningId) === String(warningId)) {
    editingWarningId = null;
  }

  pendingWarningUser.warnings = (pendingWarningUser.warnings ?? []).filter(
    (w) => String(w.id) !== String(warningId)
  );
  pendingWarningUser.warnings.sort(compareWarningsChronologically);
  pendingWarningUser.warningCount = pendingWarningUser.warnings.length;

  renderWarningHistory(pendingWarningUser);
  renderUsersSection();
  renderWarnedSection();
}

async function handleSaveWarning(e) {
  e.preventDefault();
  if (!pendingWarningUser) return;

  const text = (warningInputEl?.value ?? "").trim();
  if (!text) {
    if (warningErrorEl) warningErrorEl.textContent = "Please enter a warning message.";
    return;
  }

  if (warningSubmitEl) warningSubmitEl.disabled = true;
  if (warningErrorEl) warningErrorEl.textContent = "";

  const { data, error } = await supabaseClient
    .from("notifications")
    .insert({
      user_id: pendingWarningUser.id,
      type: "Warning",
      title: "Account Warning",
      body: text,
      is_read: false,
    })
    .select("id, user_id, title, body, created_at")
    .single();

  if (warningSubmitEl) warningSubmitEl.disabled = false;

  if (error) {
    console.error("Failed to send warning:", error);
    if (warningErrorEl) warningErrorEl.textContent = error.message || "Failed to send warning.";
    return;
  }

  if (!Array.isArray(pendingWarningUser.warnings)) {
    pendingWarningUser.warnings = [];
  }
  pendingWarningUser.warnings.push({
    id: data?.id ?? crypto.randomUUID?.() ?? String(Date.now()),
    body: data?.body ?? text,
    created_at: data?.created_at ?? new Date().toISOString(),
  });
  pendingWarningUser.warnings.sort(compareWarningsChronologically);
  pendingWarningUser.warningCount = pendingWarningUser.warnings.length;

  if (warningInputEl) {
    warningInputEl.value = "";
  }
  renderWarningHistory(pendingWarningUser);
  renderUsersSection();
  renderWarnedSection();
}

async function handleBlockUser(userId, buttonEl) {
  const targetUser = allUsers.find((u) => String(u.id) === String(userId));
  if (!targetUser) return;

  const currentlyBlocked = isUserBlocked(targetUser);
  const nextRole = currentlyBlocked ? "user" : "blocked";
  const confirmed = window.confirm(
    currentlyBlocked
      ? `Are you sure you want to unblock "${targetUser.username}"?`
      : `Are you sure you want to block "${targetUser.username}"?`
  );
  if (!confirmed) return;

  if (buttonEl) buttonEl.disabled = true;
  setPageError("");

  const { error } = await supabaseClient
    .from("user_profiles")
    .update({ role: nextRole })
    .eq("id", targetUser.id);

  if (error) {
    console.error("Failed to update user role:", error);
    setPageError(error.message || `Could not update user role to ${nextRole}.`);
    if (buttonEl) buttonEl.disabled = false;
    return;
  }

  targetUser.role = nextRole;
  renderUsersSection();
  renderWarnedSection();
}

function initStarDropdown() {
  const dropdown = document.querySelector("[data-star-filter-dropdown]");
  if (!dropdown || !starSelectEl) return;

  const trigger = dropdown.querySelector(".rating-trigger");
  const label = dropdown.querySelector(".rating-trigger-label");
  const menu = dropdown.querySelector(".rating-menu");
  const options = Array.from(dropdown.querySelectorAll(".rating-option"));

  function closeMenu() {
    if (!menu || !trigger) return;
    menu.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
  }

  trigger?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!menu) return;
    const willOpen = menu.hidden;
    closeMenu();
    menu.hidden = !willOpen;
    trigger.setAttribute("aria-expanded", String(willOpen));
  });

  options.forEach((opt) => {
    opt.addEventListener("click", () => {
      const val = opt.dataset.value || "all";
      starSelectEl.value = val;
      if (label) label.textContent = opt.firstElementChild?.textContent || "All ratings";

      options.forEach((o) => {
        const selected = o === opt;
        o.classList.toggle("is-selected", selected);
        o.setAttribute("aria-selected", String(selected));
      });

      usersPage = 1;
      renderUsersSection();
      closeMenu();
    });
  });

  document.addEventListener("click", (e) => {
    if (!dropdown.contains(e.target)) closeMenu();
  });
}

async function loadAdminData() {
  setPageError("");

  const { data: { session } } = await supabaseClient.auth.getSession();
  const currentUser = session?.user;
  if (!currentUser) {
    window.location.replace("/modules/auth/login.html");
    return;
  }

  const { data: me, error: meError } = await supabaseClient
    .from("user_profiles")
    .select("role")
    .eq("id", currentUser.id)
    .single();

  if (meError || String(me?.role ?? "").toLowerCase() !== "admin") {
    if (usersListEl) {
      usersListEl.innerHTML = `<p class="admin-empty-state">Access restricted to administrators.</p>`;
    }
    if (warnedListEl) {
      warnedListEl.innerHTML = `<p class="admin-empty-state">Access restricted to administrators.</p>`;
    }
    return;
  }

  const [profilesRes, reviewsRes, warningsRes] = await Promise.all([
    supabaseClient
      .from("user_profiles")
      .select("id, username, avatar_url, role, created_at")
      .neq("id", currentUser.id)
      .order("username", { ascending: true }),
    supabaseClient
      .from("reviews")
      .select("reviewed_user_id, star_rating"),
    supabaseClient
      .from("notifications")
      .select("id, user_id, title, body, created_at")
      .eq("type", "Warning")
      .order("created_at", { ascending: true }),
  ]);

  if (profilesRes.error || reviewsRes.error || warningsRes.error) {
    const errMsg =
      profilesRes.error?.message ||
      reviewsRes.error?.message ||
      warningsRes.error?.message ||
      "Failed to load administration data.";
    setPageError(errMsg);
    return;
  }

  const ratingStats = new Map();
  for (const r of reviewsRes.data ?? []) {
    const entry = ratingStats.get(r.reviewed_user_id) ?? { sum: 0, count: 0 };
    entry.sum += Number(r.star_rating) || 0;
    entry.count += 1;
    ratingStats.set(r.reviewed_user_id, entry);
  }

  const warningsByUser = new Map();
  for (const w of warningsRes.data ?? []) {
    const list = warningsByUser.get(w.user_id) ?? [];
    list.push({
      id: w.id,
      body: w.body ?? "",
      created_at: w.created_at ?? null,
    });
    warningsByUser.set(w.user_id, list);
  }

  for (const list of warningsByUser.values()) {
    list.sort(compareWarningsChronologically);
  }

  allUsers = (profilesRes.data ?? [])
    .filter((p) => String(p.id) !== String(currentUser.id))
    .map((p) => {
      const stats = ratingStats.get(p.id) ?? { sum: 0, count: 0 };
      const userWarnings = warningsByUser.get(p.id) ?? [];
      return {
        id: p.id,
        username: p.username || "User",
        avatar_url: p.avatar_url || "",
        role: p.role || "user",
        avgRating: stats.count > 0 ? stats.sum / stats.count : 0,
        reviewCount: stats.count,
        warnings: userWarnings,
        warningCount: userWarnings.length,
      };
    });

  renderUsersSection();
  renderWarnedSection();
}

function handleModerationClick(e) {
  const warnBtn = e.target.closest('[data-action="warn"]');
  if (warnBtn) {
    const target = allUsers.find((u) => String(u.id) === String(warnBtn.dataset.userId));
    if (target) openWarningModal(target);
    return;
  }

  const blockBtn = e.target.closest('[data-action="block"]');
  if (blockBtn) {
    handleBlockUser(blockBtn.dataset.userId, blockBtn);
  }
}

usersListEl?.addEventListener("click", handleModerationClick);
warnedListEl?.addEventListener("click", handleModerationClick);

warningModalEl?.addEventListener("click", (e) => {
  const editBtn = e.target.closest('[data-action="edit-warning"]');
  if (editBtn) {
    handleStartEditWarning(editBtn.dataset.warningId);
    return;
  }

  const cancelEditBtn = e.target.closest('[data-action="cancel-edit-warning"]');
  if (cancelEditBtn) {
    handleCancelEditWarning();
    return;
  }

  const saveEditBtn = e.target.closest('[data-action="save-edit-warning"]');
  if (saveEditBtn) {
    handleSaveEditWarning(saveEditBtn.dataset.warningId, saveEditBtn);
    return;
  }

  const deleteBtn = e.target.closest('[data-action="delete-warning"]');
  if (deleteBtn) {
    handleDeleteWarningItem(deleteBtn.dataset.warningId, deleteBtn);
  }
});

searchInputEl?.addEventListener("input", () => {
  usersPage = 1;
  renderUsersSection();
});

warningInputEl?.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    warningFormEl?.requestSubmit();
  }
});

warningCancelEl?.addEventListener("click", closeWarningModal);
warningFormEl?.addEventListener("submit", handleSaveWarning);

initStarDropdown();
loadAdminData();