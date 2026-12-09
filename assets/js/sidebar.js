import { supabaseClient } from './supabase-client.js';

const IMAGE_PATH = "/assets/images";
const SUPPORT_EMAIL = "jeremiahlzh-sm25@student.tarc.edu.my";

// Centralized icon paths so swapping icons later only requires editing here
const SIDEBAR_ICONS = {
  catalogue: `${IMAGE_PATH}/icon-catalogue.png`,
  item: `${IMAGE_PATH}/icon-item.png`,
  messages: `${IMAGE_PATH}/icon-message.png`,
  appointments: `${IMAGE_PATH}/icon-appointment.png`,
  saved: `${IMAGE_PATH}/icon-saved.png`,
  notifications: `${IMAGE_PATH}/icon-notification.png`,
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

let currentUserId = null;
let currentUserName = "";
let currentAvatarUrl = "";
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

function getActiveTabIndex() {
  const path = window.location.pathname.toLowerCase();
  const index = SIDEBAR_TABS.findIndex((tab) => path.endsWith(tab.href.toLowerCase()));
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

  const activeIndex = getActiveTabIndex();

  const linksHtml = SIDEBAR_TABS.map((tab, i) => {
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
      <a href="${escapeHtml(contactHref)}" class="sidebar-contact-link">Contact Us</a>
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
      profileLoaded = true;
      currentUnreadCount = 0;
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
        .select("username, avatar_url")
        .eq("id", currentUserId)
        .single(),
      fetchUnreadCount(currentUserId),
    ]);

    currentUserName = profile?.username || user.user_metadata?.username || "User";
    currentAvatarUrl = typeof profile?.avatar_url === "string" ? profile.avatar_url.trim() : "";
    profileLoaded = true;
    currentUnreadCount = unreadCount;

    renderSidebar();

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
    profileLoaded = true;
    currentUnreadCount = 0;
    renderSidebar();
  }
});

// Initial render & fetch
renderSidebar();
fetchSidebarData();