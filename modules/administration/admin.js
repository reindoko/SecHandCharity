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
const warningActionsEl = warningModalEl?.querySelector(".admin-modal-actions");

let warningDeleteEl = null;
let allUsers = [];
let usersPage = 1;
let warnedPage = 1;
let pendingWarningUser = null;

function adminProfileHref(userId) {
  return `/modules/profile/profile.html?id=${encodeURIComponent(userId)}&from=admin`;
}

function ensureWarningDeleteButton() {
  if (!warningActionsEl) return null;
  if (warningDeleteEl) return warningDeleteEl;

  const btn = document.createElement("button");
  btn.type = "button";
  btn.id = "warning-modal-delete";
  btn.className = "admin-modal-delete-btn";
  btn.title = "Remove warning";
  btn.setAttribute("aria-label", "Remove warning");
  btn.innerHTML = `
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <polyline points="3 6 5 6 21 6"></polyline>
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
      <path d="M10 11v6"></path>
      <path d="M14 11v6"></path>
      <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path>
    </svg>
  `;
  btn.addEventListener("click", handleDeleteWarning);
  warningActionsEl.prepend(btn);
  warningDeleteEl = btn;
  return btn;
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
  const hasWarning = Boolean(user.warningId);
  const safeId = escapeHtml(user.id);
  const safeName = escapeHtml(user.username);

  return `
    <button
      type="button"
      class="admin-warn-pill"
      data-action="warn"
      data-user-id="${safeId}"
      title="${hasWarning ? "Edit existing warning" : "Send a warning"}"
    >
      <span>⚠</span>
      <span>${hasWarning ? "Edit Warn" : "Warn"}</span>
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
  const warnedUsers = allUsers.filter((u) => Boolean(u.warningId) || isUserBlocked(u));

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
  const isEditing = Boolean(user.warningId);
  const delBtn = ensureWarningDeleteButton();

  if (delBtn) {
    delBtn.hidden = !isEditing;
    delBtn.disabled = false;
  }
  if (warningModalTitleEl) {
    warningModalTitleEl.textContent = isEditing ? "Edit Warning" : "Send Warning";
  }
  if (warningTargetEl) {
    warningTargetEl.textContent = isEditing
      ? `Editing warning for ${user.username}`
      : `Sending warning to ${user.username}`;
  }
  if (warningSubmitEl) {
    warningSubmitEl.textContent = isEditing ? "Save Warning" : "Send Warning";
  }
  if (warningInputEl) {
    warningInputEl.value = isEditing ? (user.warningBody || "") : "";
  }
  if (warningErrorEl) {
    warningErrorEl.textContent = "";
  }
  if (warningModalEl) {
    warningModalEl.hidden = false;
    warningInputEl?.focus();
  }
}

function closeWarningModal() {
  pendingWarningUser = null;
  if (warningModalEl) {
    warningModalEl.hidden = true;
  }
  if (warningErrorEl) {
    warningErrorEl.textContent = "";
  }
}

async function handleDeleteWarning() {
  if (!pendingWarningUser?.warningId) return;

  const delBtn = ensureWarningDeleteButton();
  if (delBtn) delBtn.disabled = true;
  if (warningSubmitEl) warningSubmitEl.disabled = true;
  if (warningCancelEl) warningCancelEl.disabled = true;
  if (warningErrorEl) warningErrorEl.textContent = "";

  const { error } = await supabaseClient
    .from("notifications")
    .delete()
    .eq("id", pendingWarningUser.warningId);

  if (delBtn) delBtn.disabled = false;
  if (warningSubmitEl) warningSubmitEl.disabled = false;
  if (warningCancelEl) warningCancelEl.disabled = false;

  if (error) {
    console.error("Failed to remove warning:", error);
    if (warningErrorEl) warningErrorEl.textContent = error.message || "Failed to remove warning.";
    return;
  }

  pendingWarningUser.warningId = null;
  pendingWarningUser.warningBody = "";

  closeWarningModal();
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

  if (pendingWarningUser.warningId) {
    const { error } = await supabaseClient
      .from("notifications")
      .update({
        body: text,
        is_read: false,
      })
      .eq("id", pendingWarningUser.warningId);

    if (warningSubmitEl) warningSubmitEl.disabled = false;

    if (error) {
      console.error("Failed to update warning:", error);
      if (warningErrorEl) warningErrorEl.textContent = error.message || "Failed to update warning.";
      return;
    }

    pendingWarningUser.warningBody = text;
  } else {
    const { data, error } = await supabaseClient
      .from("notifications")
      .insert({
        user_id: pendingWarningUser.id,
        type: "Warning",
        title: "Account Warning",
        body: text,
        is_read: false,
      })
      .select("id")
      .single();

    if (warningSubmitEl) warningSubmitEl.disabled = false;

    if (error) {
      console.error("Failed to send warning:", error);
      if (warningErrorEl) warningErrorEl.textContent = error.message || "Failed to send warning.";
      return;
    }

    pendingWarningUser.warningId = data?.id ?? true;
    pendingWarningUser.warningBody = text;
  }

  closeWarningModal();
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
      .order("created_at", { ascending: false }),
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

  const latestWarningByUser = new Map();
  for (const w of warningsRes.data ?? []) {
    if (!latestWarningByUser.has(w.user_id)) {
      latestWarningByUser.set(w.user_id, {
        id: w.id,
        body: w.body ?? "",
      });
    }
  }

  allUsers = (profilesRes.data ?? [])
    .filter((p) => String(p.id) !== String(currentUser.id))
    .map((p) => {
      const stats = ratingStats.get(p.id) ?? { sum: 0, count: 0 };
      const warn = latestWarningByUser.get(p.id) ?? null;
      return {
        id: p.id,
        username: p.username || "User",
        avatar_url: p.avatar_url || "",
        role: p.role || "user",
        avgRating: stats.count > 0 ? stats.sum / stats.count : 0,
        reviewCount: stats.count,
        warningId: warn?.id ?? null,
        warningBody: warn?.body ?? "",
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
warningModalEl?.addEventListener("click", (e) => {
  if (e.target === warningModalEl) closeWarningModal();
});
warningFormEl?.addEventListener("submit", handleSaveWarning);

initStarDropdown();
loadAdminData();