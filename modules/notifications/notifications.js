// =====================================================================
// Notifications Module — Backed by public.notifications (Supabase)
// Types: "Message" | "Appointment" | "Wishlist" | "Warning"
// =====================================================================

import { supabaseClient } from "/assets/js/supabase-client.js";

const PAGE_SIZE = 10;
const BLOCKED_ACTION_MESSAGE = "Your account is blocked and cannot perform this action.";

const notifList = document.getElementById("notifList");
const notifPagination = document.getElementById("notifPagination");
const markAllReadBtn = document.getElementById("markAllReadBtn");
const filterButtons = document.querySelectorAll(".filter-pill");

const ROUTES = {
    Message: (n) => (n.target_id ? `/modules/messaging/msg.html?chatroom=${encodeURIComponent(n.target_id)}` : "/modules/messaging/msg.html"),
    Appointment: (n) => (n.target_id ? `/modules/collection/appointments.html?id=${encodeURIComponent(n.target_id)}` : "/modules/collection/appointments.html"),
    Wishlist: (n) => (n.target_id ? `/modules/item/item-details.html?id=${encodeURIComponent(n.target_id)}` : "/modules/catalogue/catalogue.html"),
    Warning: () => null,
};

const TYPE_META = {
    Message: { label: "Message", filterKey: "message", icon: "💬" },
    Appointment: { label: "Appointment", filterKey: "appointment", icon: "📅" },
    Wishlist: { label: "Wishlist", filterKey: "wishlist", icon: "🔖" },
    Warning: { label: "Warning", filterKey: "warning", icon: "⚠️" },
};

let notifications = [];
let activeFilter = "all";
let currentPage = 1;
let isLoading = true;
let activeUserId = null;
let currentUserRole = null;

async function isBlockedAccount() {
    if (currentUserRole !== null) {
        return currentUserRole === "blocked";
    }
    if (!activeUserId) return false;

    const { data } = await supabaseClient
        .from("user_profiles")
        .select("role")
        .eq("id", activeUserId)
        .single();

    currentUserRole = String(data?.role ?? "").trim().toLowerCase();
    return currentUserRole === "blocked";
}

const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function formatRelativeTime(iso) {
    if (!iso) return "";
    const diffSec = Math.max(1, Math.floor((Date.now() - Date.parse(iso)) / 1000));
    if (diffSec < 60) return "Just now";
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay < 7) return `${diffDay}d ago`;
    return new Date(iso).toLocaleDateString([], { day: "numeric", month: "short" });
}

function getSortedFiltered() {
    return notifications
        .filter((n) => activeFilter === "all" || String(n.type).toLowerCase() === activeFilter)
        .sort((a, b) => Number(Boolean(a.is_read)) - Number(Boolean(b.is_read)) || Date.parse(b.created_at) - Date.parse(a.created_at));
}

function renderPagination(totalItems) {
    if (totalItems <= PAGE_SIZE) {
        notifPagination.hidden = true;
        notifPagination.innerHTML = "";
        return;
    }

    const totalPages = Math.ceil(totalItems / PAGE_SIZE);
    if (currentPage > totalPages) currentPage = totalPages;

    const backBtn = currentPage > 1
        ? `<button type="button" class="page-btn" data-page="prev">Back</button>`
        : "";
    const nextBtn = currentPage < totalPages
        ? `<button type="button" class="page-btn" data-page="next">Next</button>`
        : "";

    notifPagination.hidden = false;
    notifPagination.innerHTML = `
        ${backBtn}
        <span class="page-label">Page ${currentPage}</span>
        ${nextBtn}
    `;
}

function renderNotifications() {
    if (isLoading) {
        markAllReadBtn.disabled = true;
        notifList.innerHTML = `<div class="notif-empty">Loading notifications...</div>`;
        renderPagination(0);
        return;
    }

    const allMatching = getSortedFiltered();
    markAllReadBtn.disabled = !notifications.some((n) => !n.is_read);

    if (!allMatching.length) {
        currentPage = 1;
        notifList.innerHTML = `<div class="notif-empty">No notifications in this category yet.</div>`;
        renderPagination(0);
        return;
    }

    const totalPages = Math.ceil(allMatching.length / PAGE_SIZE);
    if (currentPage > totalPages) currentPage = totalPages;

    const start = (currentPage - 1) * PAGE_SIZE;
    const pageItems = allMatching.slice(start, start + PAGE_SIZE);

    notifList.innerHTML = pageItems.map((n) => {
        const meta = TYPE_META[n.type] || TYPE_META.Message;
        const isRead = Boolean(n.is_read);
        const markReadAction = isRead
            ? ""
            : `<button type="button" class="mark-read-btn" data-action="mark-read" data-id="${esc(n.id)}">Mark as read</button>`;

        return `
        <article class="notif-pill ${isRead ? "read" : "unread"}" data-id="${esc(n.id)}" role="button" tabindex="0">
            <div class="notif-icon-wrap">
                <div class="notif-icon" aria-hidden="true">${meta.icon}</div>
                <span class="notif-dot" aria-hidden="true"></span>
            </div>
            <div class="notif-content">
                <div class="notif-top-row">
                    <h2 class="notif-heading">${esc(n.title)}</h2>
                    <span class="notif-badge ${esc(meta.filterKey)}">${esc(meta.label)}</span>
                </div>
                <p class="notif-body">${esc(n.body)}</p>
            </div>
            <div class="notif-meta">
                <div class="notif-action-slot">${markReadAction}</div>
                <span class="notif-time">${formatRelativeTime(n.created_at)}</span>
                <span class="notif-arrow" aria-hidden="true">›</span>
            </div>
        </article>`;
    }).join("");

    renderPagination(allMatching.length);
}

async function fetchNotifications() {
    if (!activeUserId) return;

    const { data, error } = await supabaseClient
        .from("notifications")
        .select("id, created_at, user_id, type, title, body, target_id, is_read")
        .eq("user_id", activeUserId)
        .order("is_read", { ascending: true })
        .order("created_at", { ascending: false });

    if (error) {
        console.error("Failed to fetch notifications:", error);
        notifications = [];
        isLoading = false;
        notifList.innerHTML = `<div class="notif-empty">Could not load notifications.</div>`;
        renderPagination(0);
        return;
    }

    notifications = data ?? [];
    isLoading = false;
    renderNotifications();
}

async function syncAndLoadNotifications() {
    isLoading = true;
    renderNotifications();

    const { data: { session }, error: sessionError } = await supabaseClient.auth.getSession();
    if (sessionError || !session?.user) {
        activeUserId = null;
        currentUserRole = null;
        notifications = [];
        isLoading = false;
        notifList.innerHTML = `<div class="notif-empty">Please sign in to view your notifications.</div>`;
        renderPagination(0);
        return;
    }

    activeUserId = session.user.id;

    const { data: profile } = await supabaseClient
        .from("user_profiles")
        .select("role")
        .eq("id", activeUserId)
        .single();
    currentUserRole = String(profile?.role ?? "").trim().toLowerCase();

    const { error: rpcError } = await supabaseClient.rpc("sync_unread_messages_notification");
    if (rpcError) {
        console.error("Failed to sync unread messages notification:", rpcError);
    }

    await fetchNotifications();
}

async function markAsRead(id) {
    const item = notifications.find((n) => String(n.id) === String(id));
    if (!item || item.is_read || !activeUserId) return;

    if (await isBlockedAccount()) {
        alert(BLOCKED_ACTION_MESSAGE);
        return;
    }

    const { error } = await supabaseClient
        .from("notifications")
        .update({ is_read: true })
        .eq("id", item.id)
        .eq("user_id", activeUserId);

    if (error) {
        console.error("Failed to mark notification as read:", error);
        return;
    }

    item.is_read = true;
    renderNotifications();
    await window.refreshSidebarUnreadCount?.();
}

async function handleNotificationClick(id) {
    const item = notifications.find((n) => String(n.id) === String(id));
    if (!item) return;

    await markAsRead(id);

    const url = ROUTES[item.type]?.(item);
    if (url) {
        window.location.href = url;
    }
}

notifList.addEventListener("click", (e) => {
    const markBtn = e.target.closest('[data-action="mark-read"]');
    if (markBtn) {
        e.stopPropagation();
        markAsRead(markBtn.dataset.id);
        return;
    }

    const pill = e.target.closest(".notif-pill");
    if (pill) handleNotificationClick(pill.dataset.id);
});

notifList.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const markBtn = e.target.closest('[data-action="mark-read"]');
    if (markBtn) {
        e.preventDefault();
        e.stopPropagation();
        markAsRead(markBtn.dataset.id);
        return;
    }

    const pill = e.target.closest(".notif-pill");
    if (pill) {
        e.preventDefault();
        handleNotificationClick(pill.dataset.id);
    }
});

notifPagination.addEventListener("click", (e) => {
    const btn = e.target.closest(".page-btn");
    if (!btn) return;
    if (btn.dataset.page === "prev") currentPage = Math.max(1, currentPage - 1);
    if (btn.dataset.page === "next") currentPage += 1;
    renderNotifications();
    window.scrollTo({ top: 0, behavior: "smooth" });
});

filterButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
        filterButtons.forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        activeFilter = btn.dataset.filter;
        currentPage = 1;
        renderNotifications();
    });
});

markAllReadBtn.addEventListener("click", async () => {
    if (!activeUserId) return;

    if (await isBlockedAccount()) {
        alert(BLOCKED_ACTION_MESSAGE);
        return;
    }

    const { error } = await supabaseClient
        .from("notifications")
        .update({ is_read: true })
        .eq("user_id", activeUserId)
        .eq("is_read", false);

    if (error) {
        console.error("Failed to mark all notifications as read:", error);
        return;
    }

    notifications = notifications.map((n) => ({ ...n, is_read: true }));
    renderNotifications();
    await window.refreshSidebarUnreadCount?.();
});

syncAndLoadNotifications();