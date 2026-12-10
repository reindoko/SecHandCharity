import { supabaseClient } from './supabase-client.js';

const IMAGE_PATH = "/assets/images";
const SUPPORT_EMAIL = "jeremiahlzh-sm25@student.tarc.edu.my";
const LOGIN_PATH = "/modules/account/login.html";

// Centralized icon paths so swapping icons later only requires editing here
const SIDEBAR_ICONS = {
  catalogue: `${IMAGE_PATH}/icon-catalogue.png`,
  item: `${IMAGE_PATH}/icon-item.png`,
  messages: `${IMAGE_PATH}/icon-message.png`,
  appointments: `${IMAGE_PATH}/icon-appointment.png`,
  saved: `${IMAGE_PATH}/icon-saved.png`,
  notifications: `${IMAGE_PATH}/icon-notification.png`,
  administration: `${IMAGE_PATH}/icon-administration.png`,
};

const SIDEBAR_TABS = [
  {
    key: "user",
    label: "",
    href: "/modules/account/settings.html",
  },
  {
    key: "catalogue",
    label: "Catalogue",
    href: "/modules/catalogue/catalogue.html",
    icon: SIDEBAR_ICONS.catalogue,
  },
  {
    key: "item",
    label: "Your Donations",
    href: "/modules/item/item-menu.html",
    icon: SIDEBAR_ICONS.item,
  },
  {
    key: "messages",
    label: "Messages",
    href: "/modules/messaging/msg.html",
    icon: SIDEBAR_ICONS.messages,
  },
  {
    key: "appointments",
    label: "Appointments",
    href: "/modules/collection/appointments.html",
    icon: SIDEBAR_ICONS.appointments,
  },
  {
    key: "saved",
    label: "Saved Items",
    href: "/modules/saved/saved.html",
    icon: SIDEBAR_ICONS.saved,
  },
  {
    key: "notifications",
    label: "Notifications",
    href: "/modules/notifications/notifications.html",
    icon: SIDEBAR_ICONS.notifications,
  },
];

const ADMIN_TAB = {
  key: "administration",
  label: "Administration",
  href: "/modules/administration/admin.html",
  icon: SIDEBAR_ICONS.administration,
};

let currentUserId = null;
let currentUserName = "";
let currentAvatarUrl = "";
let isAdmin = false;
let isBlocked = false;
let profileLoaded = false;
let currentUnreadCount = 0;
let realtimeChannel = null;
let isFetchingSidebar = false;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char]);
}

function getAvatarInitial(name) {
  const trimmed = String(name ?? "").trim();
  return trimmed ? trimmed.charAt(0).toUpperCase() : "U";
}

function clearBrowserAuthStorage() {
  for (const storage of [window.localStorage, window.sessionStorage]) {
    if (!storage) continue;
    const keysToRemove = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && key.startsWith("sb-") && key.includes("auth-token")) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach((key) => storage.removeItem(key));
  }
}

function renderBlockedModal() {
  let backdrop = document.getElementById("blocked-account-modal");
  if (!backdrop) {
    backdrop = document.createElement("div");
    backdrop.id = "blocked-account-modal";
    backdrop.className = "blocked-modal-backdrop";
    backdrop.setAttribute("role", "dialog");
    backdrop.setAttribute("aria-modal", "true");
    backdrop.setAttribute("aria-labelledby", "blocked-modal-title");
    document.body.appendChild(backdrop);
  }

  const subject = `Account Block Appeal - ${currentUserName || "User"}`;
  const body = `Hello,\n\nI would like to appeal the block on my account.\n\nUsername: ${currentUserName || "User"}\nUser ID: ${currentUserId || ""}\nReason for appeal:\n`;
  const appealHref = `mailto:${encodeURIComponent(SUPPORT_EMAIL)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

  backdrop.innerHTML = `
    <div class="blocked-modal-card">
      <h2 id="blocked-modal-title" class="blocked-modal-title">Account Blocked</h2>
      <p class="blocked-modal-text">
        You have been blocked by an administrator and can no longer access this account.
      </p>
      <div class="blocked-modal-actions">
        <button type="button" id="blocked-modal-signout" class="blocked-modal-btn blocked-modal-btn--signout">
          Sign Out
        </button>
        <a href="${escapeHtml(appealHref)}" class="blocked-modal-btn blocked-modal-btn--appeal">
          Appeal
        </a>
      </div>
    </div>
  `;

  document.body.style.overflow = "hidden";

  const signOutBtn = document.getElementById("blocked-modal-signout");
  signOutBtn?.addEventListener("click", async () => {
    signOutBtn.disabled = true;
    try {
      await supabaseClient.auth.signOut();
    } catch (err) {
      console.error("Failed to sign out cleanly:", err);
    } finally {
      clearBrowserAuthStorage();
      window.location.replace(LOGIN_PATH);
    }
  });
}

function removeBlockedModal() {
  const backdrop = document.getElementById("blocked-account-modal");
  if (backdrop) backdrop.remove();
  document.body.style.overflow = "";
}

function getVisibleTabs() {
  return isAdmin ? [...SIDEBAR_TABS, ADMIN_TAB] : SIDEBAR_TABS;
}

function getActiveTabIndex(tabs) {
  const path = window.location.pathname.toLowerCase();
  const index = tabs.findIndex((tab) => path.endsWith(tab.href.toLowerCase()));
  return index !== -1 ? index : 1; // Defaults to the catalogue
}

function renderLetterAvatarHtml(name) {
  const initial = escapeHtml(getAvatarInitial(name));
  return `<span class="sidebar-avatar sidebar-avatar-fallback" aria-hidden="true">${initial}</span>`;
}

function createIconHtml(tab) {
  if (tab.key === "user") {
    if (!profileLoaded) {
      return `<span class="sidebar-avatar sidebar-avatar-placeholder" aria-hidden="true"></span>`;
    }
    if (currentAvatarUrl) {
      return `<img src="${escapeHtml(currentAvatarUrl)}" alt="" class="sidebar-avatar" />`;
    }
    return renderLetterAvatarHtml(currentUserName);
  }
  return `<img src="${escapeHtml(tab.icon)}" alt="" class="sidebar-icon" aria-hidden="true" />`;
}

function createBadgeHtml(tab) {
  if (tab.key !== "notifications" || currentUnreadCount <= 0) return "";
  const displayCount = currentUnreadCount > 99 ? "99+" : String(currentUnreadCount);
  return `<span class="sidebar-badge" aria-label="${displayCount} unread notifications">${displayCount}</span>`;
}

function renderSidebar() {
  const sidebarElement = document.getElementById("sidebar");
  if (!sidebarElement) return;

  SIDEBAR_TABS[0].label = profileLoaded ? (currentUserName || "User") : "";

  const visibleTabs = getVisibleTabs();
  const activeIndex = getActiveTabIndex(visibleTabs);

  const linksHtml = visibleTabs.map((tab, i) => {
    const activeClass = i === activeIndex ? "is-active" : "";
    return `
      <a href="${escapeHtml(tab.href)}" data-tab-key="${escapeHtml(tab.key)}" class="sidebar-link ${activeClass}">
        ${createIconHtml(tab)}
        <span class="sidebar-link-label">${escapeHtml(tab.label)}</span>
        ${createBadgeHtml(tab)}
      </a>
    `;
  }).join("");

  const contactHref = `mailto:${encodeURIComponent(SUPPORT_EMAIL)}?subject=${encodeURIComponent("Preloved Support")}`;

  sidebarElement.innerHTML = `
    <nav class="sidebar-nav" aria-label="Primary sidebar">
      <div class="sidebar-links">${linksHtml}</div>
      <a href="${escapeHtml(contactHref)}" class="sidebar-contact-link">Report an issue.</a>
    </nav>
  `;

  // If the user has a custom avatar image that fails to load, swap cleanly to the letter circle
  const avatarImg = sidebarElement.querySelector("img.sidebar-avatar");
  if (avatarImg) {
    avatarImg.addEventListener(
      "error",
      () => {
        currentAvatarUrl = "";
        avatarImg.replaceWith(
          Object.assign(document.createElement("span"), {
            className: "sidebar-avatar sidebar-avatar-fallback",
            textContent: getAvatarInitial(currentUserName),
          })
        );
      },
      { once: true }
    );
  }
}

async function fetchUnreadCount(userId) {
  if (!userId) return 0;

  const { count, error } = await supabaseClient
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("is_read", false);

  if (error) {
    console.error("Failed to fetch unread notification count:", error);
    return currentUnreadCount;
  }

  return count ?? 0;
}

async function refreshSidebarUnreadCount() {
  if (!currentUserId) {
    const { data: { session } } = await supabaseClient.auth.getSession();
    currentUserId = session?.user?.id ?? null;
  }
  if (!currentUserId) return;

  const { error: rpcError } = await supabaseClient.rpc("sync_unread_messages_notification");
  if (rpcError) {
    console.error("Failed to sync unread messages notification in sidebar:", rpcError);
  }

  currentUnreadCount = await fetchUnreadCount(currentUserId);
  renderSidebar();
}

function subscribeToNotifications(userId) {
  if (!userId) return;
  if (realtimeChannel) {
    supabaseClient.removeChannel(realtimeChannel);
    realtimeChannel = null;
  }

  realtimeChannel = supabaseClient
    .channel(`sidebar-notifs-${userId}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "notifications",
        filter: `user_id=eq.${userId}`,
      },
      () => {
        refreshSidebarUnreadCount();
      }
    )
    .subscribe();
}

async function fetchSidebarData(sessionUser = null) {
  if (isFetchingSidebar) return;
  isFetchingSidebar = true;

  try {
    let user = sessionUser;
    if (!user) {
      const { data: { session } } = await supabaseClient.auth.getSession();
      user = session?.user ?? null;
    }

    if (!user) {
      currentUserId = null;
      currentUserName = "User";
      currentAvatarUrl = "";
      isAdmin = false;
      isBlocked = false;
      profileLoaded = true;
      currentUnreadCount = 0;
      removeBlockedModal();
      renderSidebar();
      return;
    }

    const userChanged = currentUserId !== user.id;
    currentUserId = user.id;

    const { error: rpcError } = await supabaseClient.rpc("sync_unread_messages_notification");
    if (rpcError) {
      console.error("Failed to sync unread messages notification in sidebar:", rpcError);
    }

    const [{ data: profile }, unreadCount] = await Promise.all([
      supabaseClient
        .from("user_profiles")
        .select("username, avatar_url, role")
        .eq("id", currentUserId)
        .single(),
      fetchUnreadCount(currentUserId),
    ]);

    const normalizedRole = String(profile?.role ?? "").trim().toLowerCase();
    currentUserName = profile?.username || user.user_metadata?.username || "User";
    currentAvatarUrl = typeof profile?.avatar_url === "string" ? profile.avatar_url.trim() : "";
    isAdmin = normalizedRole === "admin";
    isBlocked = normalizedRole === "blocked";
    profileLoaded = true;
    currentUnreadCount = unreadCount;

    renderSidebar();

    if (isBlocked) {
      renderBlockedModal();
    } else {
      removeBlockedModal();
    }

    if (userChanged || !realtimeChannel) {
      subscribeToNotifications(currentUserId);
    }
  } finally {
    isFetchingSidebar = false;
  }
}

window.refreshSidebarUnreadCount = refreshSidebarUnreadCount;

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    refreshSidebarUnreadCount();
  }
});

supabaseClient.auth.onAuthStateChange((_event, session) => {
  if (session?.user) {
    fetchSidebarData(session.user);
  } else {
    currentUserId = null;
    currentUserName = "User";
    currentAvatarUrl = "";
    isAdmin = false;
    isBlocked = false;
    profileLoaded = true;
    currentUnreadCount = 0;
    removeBlockedModal();
    renderSidebar();
  }
});

// Initial render & fetch
renderSidebar();
fetchSidebarData();