// =====================================================================
// 消息模块 / Messaging module
// C 发送 · R 查看 · U 编辑 · D 删除 + 图片附件 + 群聊 + 未读数
// + 合并菜单 + 点头像看资料 + 群聊添加成员 + 三点菜单(备注/删除好友)
// =====================================================================
import { supabaseClient } from "/assets/js/supabase-client.js";

const BUCKET = "media";
const PHOTO_BUCKET = "photos";
const ITEM_DETAILS_URL = "/modules/item/item-details.html";
const MAX_IMAGE_MB = 10;
const BASE_TITLE = "SecHandCharity";
const STATUS_PENDING = "Pending";
const STATUS_ACCEPTED = "Accepted";
const BLOCKED_ACTION_MESSAGE = "Your account is blocked and cannot perform this action.";

// ---------- 页面元素 / DOM elements ----------
const $ = (id) => document.getElementById(id);
const chatList = $("chatList");
const chatSearch = $("chatSearch");
const chatEmpty = $("chatEmpty");
const chatView = $("chatView");
const chatName = $("chatName");
const chatAvatar = $("chatAvatar");
const messageArea = $("messageArea");
const messageForm = $("messageForm");
const messageInput = $("messageInput");
const editBar = $("editBar");
const cancelEdit = $("cancelEdit");
const attachBtn = $("attachBtn");
const imageInput = $("imageInput");
const imagePreview = $("imagePreview");
const previewImg = $("previewImg");
const removeImage = $("removeImage");
const sendBtn = messageForm.querySelector(".send-btn");

// 合并菜单 / combined menu
const menuBtn = $("menuBtn");
const menuPop = $("menuPop");

// 群组相关 / group-related
const newGroupBtn = $("newGroupBtn");
const groupDialog = $("groupDialog");
const groupName = $("groupName");
const groupUserSearch = $("groupUserSearch");
const groupUsers = $("groupUsers");
const groupError = $("groupError");
const cancelGroup = $("cancelGroup");
const createGroupBtn = $("createGroupBtn");

// 好友 & 备注相关 / friends & remarks
const friendsBtn = $("friendsBtn");
const friendsBadge = $("friendsBadge");
const friendsDialog = $("friendsDialog");
const friendsBody = $("friendsBody");
const closeFriends = $("closeFriends");
const headActions = $("headActions");
const remarkBtn = $("remarkBtn");
const friendBtn = $("friendBtn");
const removeFriendBtn = $("removeFriendBtn");
const deleteChatBtn = $("deleteChatBtn");
const moreWrap = $("moreWrap");
const moreBtn = $("moreBtn");
const morePop = $("morePop");
const friendSearch = $("friendSearch");

// 群管理相关 / group management
const groupInfoBtn = $("groupInfoBtn");
const groupInfoDialog = $("groupInfoDialog");
const renameRow = $("renameRow");
const renameInput = $("renameInput");
const renameBtn = $("renameBtn");
const groupMembers = $("groupMembers");
const groupInfoError = $("groupInfoError");
const leaveGroupBtn = $("leaveGroupBtn");
const closeGroupInfo = $("closeGroupInfo");

// 添加成员 / add members
const addMembersBtn = $("addMembersBtn");
const addMembersDialog = $("addMembersDialog");
const addMemberSearch = $("addMemberSearch");
const addMemberList = $("addMemberList");
const addMemberError = $("addMemberError");
const cancelAddMembers = $("cancelAddMembers");
const confirmAddMembers = $("confirmAddMembers");

// ---------- 状态 / State ----------
let me = null;
let myRole = null;
let rooms = [];
let messages = [];
let active = null;
let editingId = null;
let pendingItemId = null;
let pendingImage = null;
let sending = false;
let reads = new Map();
let members = new Map();
let friendships = [];
let remarks = new Map();
// 删除聊天只存在本浏览器（不改数据库） / "Delete chat" is stored in this browser only (no database change)
let hidden = new Map();   // String(chatroomId) -> 我清空聊天的时间 / when I cleared this chat
const hiddenKey = () => `msg_hidden_${me.id}`;
function loadHidden() {
    try { return new Map(Object.entries(JSON.parse(localStorage.getItem(hiddenKey()) || "{}"))); }
    catch { return new Map(); }
}
function saveHidden() {
    try { localStorage.setItem(hiddenKey(), JSON.stringify(Object.fromEntries(hidden))); }
    catch { /* storage unavailable */ }
}
const profiles = new Map();
const items = new Map();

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

// ---------- 待发送物品预览条 / Pending item preview bar ----------
let itemPreviewEl = null;

function ensureItemPreviewEl() {
    if (itemPreviewEl) return itemPreviewEl;
    itemPreviewEl = document.createElement("div");
    itemPreviewEl.id = "itemPreview";
    itemPreviewEl.className = "image-preview";
    itemPreviewEl.hidden = true;
    itemPreviewEl.innerHTML = `
        <img id="itemPreviewImg" alt="">
        <span id="itemPreviewLabel" style="display:block;font-size:0.78rem;margin-top:4px;max-width:160px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"></span>
        <button type="button" id="removeItemPreview" title="Remove item">✕</button>
    `;
    messageForm.parentNode.insertBefore(itemPreviewEl, messageForm);
    itemPreviewEl.querySelector("#removeItemPreview").addEventListener("click", () => {
        clearPendingItem();
    });
    return itemPreviewEl;
}

function clearPendingItem() {
    pendingItemId = null;
    if (!itemPreviewEl) return;
    const img = itemPreviewEl.querySelector("#itemPreviewImg");
    const lbl = itemPreviewEl.querySelector("#itemPreviewLabel");
    if (img) img.removeAttribute("src");
    if (lbl) lbl.textContent = "";
    itemPreviewEl.hidden = true;
}

async function syncPendingItemPreview() {
    const bar = ensureItemPreviewEl();
    if (!pendingItemId) {
        bar.hidden = true;
        return;
    }
    const it = await loadItem(pendingItemId);
    if (!it || !pendingItemId) {
        bar.hidden = true;
        return;
    }
    const img = bar.querySelector("#itemPreviewImg");
    const lbl = bar.querySelector("#itemPreviewLabel");
    const thumb = resolveItemPhotoUrl(it.photo_urls);
    if (img) {
        if (thumb) {
            img.src = thumb;
            img.style.display = "block";
        } else {
            img.removeAttribute("src");
            img.style.display = "none";
        }
    }
    if (lbl) lbl.textContent = `Item: ${it.title || "Item"}`;
    bar.hidden = false;
}

// ---------- 工具函数 / Helpers ----------
const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const nameOf = (id) => profiles.get(id)?.username || "Unknown user";
const initials = (n) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";
const ts = (s) => (s ? Date.parse(s) : 0);

const partnerId = (room) => (!room || room.is_group ? null : room.donor_id === me.id ? room.recipient_id : room.donor_id);
const displayName = (id) => remarks.get(id) || nameOf(id);
const roomName = (room) => (room.is_group ? room.name || "Group" : displayName(partnerId(room)));

// 个人资料页链接 / Profile page link
const profileUrl = (id) => `/modules/profile/profile.html?id=${encodeURIComponent(id)}`;
const itemDetailsUrl = (id) => `${ITEM_DETAILS_URL}?id=${encodeURIComponent(id)}`;

function avatarHTML(id) {
    const p = profiles.get(id);
    return p?.avatar_url ? `<img src="${esc(p.avatar_url)}" alt="">` : esc(initials(nameOf(id)));
}

// 群头像：白色线条图标（取代紫色 emoji） / Group avatar: white line icon (replaces purple emoji)
const GROUP_SVG = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`;
const roomAvatarHTML = (room) => (room.is_group ? GROUP_SVG : avatarHTML(partnerId(room)));

function formatTime(iso) {
    const d = new Date(iso);
    const now = new Date();
    if (d.toDateString() === now.toDateString())
        return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    return (now - d) / 86400000 < 7
        ? d.toLocaleDateString([], { weekday: "short" })
        : d.toLocaleDateString([], { day: "numeric", month: "short" });
}

function firstPhoto(photo_urls) {
    if (!photo_urls) return "";
    try {
        const v = JSON.parse(photo_urls);
        if (Array.isArray(v)) return v[0] || "";
        if (typeof v === "string") return v;
    } catch { /* not JSON */ }
    return String(photo_urls).split(",")[0].trim();
}

function resolveItemPhotoUrl(photoUrls) {
    const raw = firstPhoto(photoUrls);
    if (!raw) return null;
    if (/^(https?:\/\/|blob:|data:|\/)/i.test(raw)) return raw;
    return supabaseClient.storage.from(PHOTO_BUCKET).getPublicUrl(raw).data.publicUrl;
}

const roomMessages = (roomId) => {
    const since = ts(hidden.get(String(roomId)));
    return messages.filter((m) => m.chatroom_id === roomId && ts(m.created_at) > since);
};
const lastMessage = (roomId) => { const l = roomMessages(roomId); return l[l.length - 1] || null; };
const previewText = (m) => (m.message ? m.message : m.image_url ? "📷 Photo" : m.item_id ? "🏷️ Item" : "");

function listPreview(room, m) {
    const base = previewText(m);
    if (!room.is_group) return base;
    return `${m.sender_id === me.id ? "You" : displayName(m.sender_id)}: ${base}`;
}

// ---------- 菜单 / Menus (左边 + 菜单、聊天顶部 ⋯ 菜单) ----------
menuBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    morePop.hidden = true;
    menuPop.hidden = !menuPop.hidden;
});
menuPop.addEventListener("click", () => { menuPop.hidden = true; });

moreBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    menuPop.hidden = true;
    morePop.hidden = !morePop.hidden;
});
morePop.addEventListener("click", () => { morePop.hidden = true; });

document.addEventListener("click", (e) => {
    if (!e.target.closest(".menu-wrap")) { menuPop.hidden = true; morePop.hidden = true; }
});
document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { menuPop.hidden = true; morePop.hidden = true; }
});

// ---------- 未读 / Unread ----------
function unreadCount(room) {
    if (room.id === null) return 0;
    const since = ts(reads.get(room.id));
    return roomMessages(room.id).filter((m) => m.sender_id !== me.id && ts(m.created_at) > since).length;
}

async function clearMessageNotifications(chatroomId) {
    if (!me?.id || chatroomId == null) return;

    const { error } = await supabaseClient
        .from("notifications")
        .update({ is_read: true })
        .eq("user_id", me.id)
        .eq("type", "Message")
        .eq("target_id", chatroomId)
        .eq("is_read", false);

    if (error) {
        console.error("clearMessageNotifications:", error.message);
        return;
    }

    await window.refreshSidebarUnreadCount?.();
}

async function markRead(room) {
    if (!room || room.id === null || document.visibilityState !== "visible") return;
    const last = lastMessage(room.id);
    if (!last || ts(last.created_at) <= ts(reads.get(room.id))) return;

    reads.set(room.id, last.created_at);
    renderList();

    const { data: updated, error } = await supabaseClient
        .from("chatroom_members")
        .update({ last_read_at: last.created_at })
        .eq("chatroom_id", room.id)
        .eq("user_id", me.id)
        .select("chatroom_id");

    if (error) {
        console.error("markRead:", error.message);
        return;
    }

    if (!updated || updated.length === 0) {
        const { error: insErr } = await supabaseClient
            .from("chatroom_members")
            .insert({ chatroom_id: room.id, user_id: me.id, last_read_at: last.created_at });
        if (insErr) {
            console.error("markRead insert:", insErr.message);
            return;
        }
    }

    await clearMessageNotifications(room.id);
}

// ---------- 读取数据 (R) / Load data ----------
async function loadProfiles(ids) {
    const missing = [...new Set(ids)].filter((id) => id && !profiles.has(id));
    if (!missing.length) return;
    const { data, error } = await supabaseClient
        .from("user_profiles")
        .select("id, username, avatar_url")
        .in("id", missing);
    if (error) console.error("user_profiles:", error.message);
    (data || []).forEach((p) => profiles.set(p.id, p));
    missing.forEach((id) => { if (!profiles.has(id)) profiles.set(id, { id, username: "Unknown user" }); });
}

async function loadItem(id) {
    if (!id) return null;
    if (items.has(id)) return items.get(id);
    const { data } = await supabaseClient
        .from("items")
        .select("id, donor_id, title, location, photo_urls")
        .eq("id", id)
        .maybeSingle();
    items.set(id, data || null);
    return data || null;
}

async function loadGroupMembers(groups) {
    if (!groups.length) return;
    const gm = await supabaseClient
        .from("chatroom_members")
        .select("chatroom_id, user_id")
        .in("chatroom_id", groups.map((x) => x.id));
    if (gm.error) { console.error("group members:", gm.error.message); return; }
    const next = new Map();
    (gm.data || []).forEach((x) => {
        if (!next.has(x.chatroom_id)) next.set(x.chatroom_id, []);
        next.get(x.chatroom_id).push(x.user_id);
    });
    next.forEach((ids, roomId) => members.set(roomId, ids));
}

async function loadRoomsAndMessages() {
    const [one, mem] = await Promise.all([
        supabaseClient.from("chatrooms").select("*").or(`donor_id.eq.${me.id},recipient_id.eq.${me.id}`),
        supabaseClient.from("chatroom_members").select("chatroom_id, last_read_at").eq("user_id", me.id),
    ]);
    if (one.error) return console.error("chatrooms:", one.error.message);
    if (mem.error) console.error("chatroom_members:", mem.error.message);

    reads = new Map((mem.data || []).map((x) => [x.chatroom_id, x.last_read_at]));
    hidden = loadHidden();
    rooms = (one.data || []).filter((r) => !r.is_group);
    members = new Map();

    const memberRoomIds = (mem.data || []).map((x) => x.chatroom_id);
    if (memberRoomIds.length) {
        const g = await supabaseClient.from("chatrooms").select("*").in("id", memberRoomIds).eq("is_group", true);
        if (g.error) console.error("groups:", g.error.message);
        const groups = g.data || [];
        rooms.push(...groups);
        await loadGroupMembers(groups);
    }

    if (rooms.length) {
        const m = await supabaseClient
            .from("messages")
            .select("*")
            .in("chatroom_id", rooms.map((x) => x.id))
            .order("created_at", { ascending: true });
        if (m.error) console.error("messages:", m.error.message);
        messages = m.data || [];
    } else {
        messages = [];
    }
    await loadProfiles([...rooms.map(partnerId), ...messages.map((m) => m.sender_id)]);
}

// ---------- 画面渲染 / Render ----------
const isClearedRoom = (r) => !r.is_group && r.id !== null && !!hidden.get(String(r.id)) && !lastMessage(r.id);

function listRooms() {
    const all = rooms.filter((r) => isActive(r) || !isClearedRoom(r));
    if (active && active.id === null) all.push(active);
    return all.sort((a, b) => {
        const ta = lastMessage(a.id)?.created_at || a.created_at || "9999";
        const tb = lastMessage(b.id)?.created_at || b.created_at || "9999";
        return tb.localeCompare(ta);
    });
}

const isActive = (room) => active && (room === active || (room.id !== null && room.id === active.id));

function renderList() {
    const q = chatSearch.value.trim().toLowerCase();
    const rows = listRooms().filter((r) =>
        (roomName(r) + " " + (r.is_group ? "" : nameOf(partnerId(r)))).toLowerCase().includes(q));

    const total = rooms.reduce((n, r) => n + unreadCount(r), 0);
    document.title = (total ? `(${total}) ` : "") + BASE_TITLE;

    if (!rows.length) {
        chatList.innerHTML = `<li class="list-empty">${q ? "No chats found" : "No conversations yet"}</li>`;
        return;
    }
    chatList.innerHTML = rows.map((r) => {
        const last = r.id !== null ? lastMessage(r.id) : null;
        const unread = unreadCount(r);
        return `
        <li class="chat-item ${isActive(r) ? "active" : ""} ${unread ? "unread" : ""}" data-room="${r.id ?? "draft"}">
            <span class="avatar-wrap">
                <span class="avatar ${r.is_group ? "group" : ""}">${roomAvatarHTML(r)}</span>
                ${unread ? `<span class="badge">${unread > 99 ? "99+" : unread}</span>` : ""}
            </span>
            <span class="name">${esc(roomName(r))}</span>
            <span class="time">${last ? formatTime(last.created_at) : ""}</span>
            <span class="preview">${last ? esc(listPreview(r, last)) : r.is_group ? "No messages yet" : "Say hello 👋"}</span>
        </li>`;
    }).join("");
}

async function renderChat() {
    if (!active) {
        chatEmpty.hidden = false;
        chatView.hidden = true;
        clearPendingItem();
        return;
    }
    chatEmpty.hidden = true;
    chatView.hidden = false;

    renderChatHead();
    await syncPendingItemPreview();

    const thread = active.id !== null ? roomMessages(active.id) : [];
    await Promise.all([...new Set(thread.map((m) => m.item_id).filter(Boolean))].map(loadItem));
    await loadProfiles(thread.map((m) => m.sender_id));

    let lastItem = null;
    let html = "";

    if (active.id === null && pendingItemId) {
        await loadItem(pendingItemId);
        html += itemCardHTML(items.get(pendingItemId), true);
    }

    html += thread.map((m) => {
        const mine = m.sender_id === me.id;
        const sender = active.is_group && !mine ? `<div class="sender">${esc(displayName(m.sender_id))}</div>` : "";
        let card = "";
        if (m.item_id && m.item_id !== lastItem) {
            card = itemCardHTML(items.get(m.item_id), mine);
            lastItem = m.item_id;
        }
        const image = m.image_url
            ? `<a href="${esc(m.image_url)}" target="_blank" rel="noopener">
                   <img class="chat-image" src="${esc(m.image_url)}" alt="Photo" loading="lazy">
               </a>`
            : "";
        const text = m.message ? `<div class="bubble">${esc(m.message)}</div>` : "";
        const avatar = mine ? "" : `
            <a class="avatar msg-avatar" href="${profileUrl(m.sender_id)}" title="View profile">${avatarHTML(m.sender_id)}</a>`;
        return `${card}
        <div class="msg ${mine ? "mine" : "theirs"}" data-id="${m.id}">
            ${mine ? `<div class="msg-actions">
                ${m.message || !m.image_url ? `<button type="button" data-act="edit">Edit</button>` : ""}
                <button type="button" data-act="delete" class="danger">Delete</button>
            </div>` : ""}
            ${avatar}
            <div class="msg-body">
                ${sender}${image}${text}
                <div class="meta">${formatTime(m.created_at)}${m.edited_at ? " · edited" : ""}</div>
            </div>
        </div>`;
    }).join("");

    messageArea.innerHTML = html;
    messageArea.scrollTop = messageArea.scrollHeight;
    await markRead(active);
}

function renderChatHead() {
    if (!active) return;
    chatAvatar.innerHTML = roomAvatarHTML(active);
    chatAvatar.classList.toggle("group", !!active.is_group);

    // 单聊时点头像看资料 / Click header avatar to view profile (1-on-1 only)
    const canOpenProfile = !active.is_group;
    chatAvatar.classList.toggle("clickable", canOpenProfile);
    chatAvatar.title = canOpenProfile ? "View profile" : "";

    if (active.is_group) {
        const n = members.get(active.id)?.length;
        chatName.textContent = roomName(active) + (n ? ` · ${n} members` : "");
        headActions.hidden = false;
        moreWrap.hidden = true;
        groupInfoBtn.hidden = false;
        return;
    }
    const pid = partnerId(active);
    chatName.textContent = remarks.has(pid) ? `${remarks.get(pid)} (${nameOf(pid)})` : nameOf(pid);
    headActions.hidden = false;
    moreWrap.hidden = false;
    groupInfoBtn.hidden = true;

    const st = friendStatus(pid);
    remarkBtn.textContent = remarks.has(pid) ? "Edit remark" : "Remark";
    friendBtn.hidden = st === "friends";
    friendBtn.disabled = st === "sent";
    friendBtn.textContent = { none: "Add friend", sent: "Requested", received: "Accept request", friends: "" }[st];
    removeFriendBtn.hidden = st !== "friends";
}

chatAvatar.addEventListener("click", () => {
    if (active && !active.is_group) location.href = profileUrl(partnerId(active));
});

function itemCardHTML(it, mine) {
    if (!it) return "";
    const img = resolveItemPhotoUrl(it.photo_urls);
    const href = it.id != null ? itemDetailsUrl(it.id) : "#";
    const titleInner = it.id != null
        ? `<a href="${esc(href)}" style="color:inherit;text-decoration:underline;">${esc(it.title || "Item")}</a>`
        : esc(it.title || "Item");
    return `
    <div class="item-card ${mine ? "" : "theirs"}">
        <div class="thumb">${img ? `<a href="${esc(href)}"><img src="${esc(img)}" alt=""></a>` : ""}</div>
        <div class="info"><strong>${titleInner}</strong><span>📍 ${esc(it.location || "")}</span></div>
    </div>`;
}

messageArea.addEventListener("load", (e) => {
    if (e.target.classList?.contains("chat-image")) messageArea.scrollTop = messageArea.scrollHeight;
}, true);

// ---------- 打开聊天 / Open a chat ----------
async function openRoom(room) {
    if (!isActive(room)) {
        clearPendingItem();
    }
    active = room;
    stopEditing();
    clearImage();
    const pid = partnerId(room);
    if (pid) await loadProfiles([pid]);
    renderList();
    await renderChat();
    messageInput.focus();
}

chatList.addEventListener("click", (e) => {
    const li = e.target.closest(".chat-item");
    if (!li) return;
    const key = li.dataset.room;
    const room = key === "draft" ? active : rooms.find((r) => String(r.id) === key);
    if (room) openRoom(room);
});
chatSearch.addEventListener("input", renderList);

// ---------- 图片附件 / Image attach ----------
attachBtn.addEventListener("click", () => {
    if (editingId) return;
    imageInput.click();
});

imageInput.addEventListener("change", () => {
    const file = imageInput.files[0];
    imageInput.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) return alert("Please choose an image file.");
    if (file.size > MAX_IMAGE_MB * 1024 * 1024) return alert(`Image must be under ${MAX_IMAGE_MB} MB.`);
    clearImage();
    pendingImage = file;
    previewImg.src = URL.createObjectURL(file);
    imagePreview.hidden = false;
});

function clearImage() {
    if (previewImg.src.startsWith("blob:")) URL.revokeObjectURL(previewImg.src);
    pendingImage = null;
    previewImg.removeAttribute("src");
    imagePreview.hidden = true;
}
removeImage.addEventListener("click", clearImage);

async function uploadImage(file) {
    const ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
    const path = `messages/${me.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error } = await supabaseClient.storage.from(BUCKET).upload(path, file, { contentType: file.type });
    if (error) throw error;
    return supabaseClient.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

// ---------- 发送 (C) / 编辑 (U) ----------
async function ensureRoomSaved() {
    if (active.id !== null) return true;

    const pid = partnerId(active);
    const existing = findRoomWith(pid);
    if (existing) {
        active = existing;
        return true;
    }

    const { data, error } = await supabaseClient
        .from("chatrooms")
        .insert({
            is_group: false,
            donor_id: active.donor_id,
            recipient_id: active.recipient_id,
            created_by: me.id,
        })
        .select()
        .single();
    if (error) { alert("Could not start chat: " + error.message); return false; }

    const memberRows = [
        { chatroom_id: data.id, user_id: me.id, last_read_at: null },
        ...(pid && pid !== me.id ? [{ chatroom_id: data.id, user_id: pid, last_read_at: null }] : []),
    ];
    const { error: memErr } = await supabaseClient.from("chatroom_members").insert(memberRows);
    if (memErr) console.error("ensureRoomSaved members:", memErr.message);

    rooms.push(data);
    reads.set(data.id, null);
    active = data;
    return true;
}

function setSending(v) {
    sending = v;
    sendBtn.disabled = v;
    attachBtn.disabled = v;
}

messageForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (sending || !active) return;
    if (await isBlockedAccount()) {
        alert(BLOCKED_ACTION_MESSAGE);
        return;
    }
    const text = messageInput.value.trim();

    if (editingId) {
        if (!text) return;
        setSending(true);
        const { data, error } = await supabaseClient
            .from("messages")
            .update({ message: text, edited_at: new Date().toISOString() })
            .eq("id", editingId)
            .eq("sender_id", me.id)
            .select()
            .single();
        setSending(false);
        if (error) return alert("Could not edit message: " + error.message);
        messages = messages.map((m) => (m.id === data.id ? data : m));
        stopEditing();
    } else {
        if (!text && !pendingImage && !pendingItemId) return;
        setSending(true);
        try {
            if (!(await ensureRoomSaved())) return;
            const imageUrl = pendingImage ? await uploadImage(pendingImage) : null;
            const row = { chatroom_id: active.id, sender_id: me.id, message: text };
            if (imageUrl) row.image_url = imageUrl;
            if (pendingItemId) row.item_id = Number(pendingItemId);
            const { data, error } = await supabaseClient.from("messages").insert(row).select().single();
            if (error) throw error;
            clearPendingItem();
            if (!messages.some((m) => m.id === data.id)) messages.push(data);
            messageInput.value = "";
            clearImage();
        } catch (err) {
            alert("Could not send message: " + (err.message || err));
        } finally {
            setSending(false);
        }
    }
    renderList();
    renderChat();
});

function startEditing(id) {
    const m = messages.find((x) => String(x.id) === String(id));
    if (!m) return;
    clearImage();
    editingId = m.id;
    messageInput.value = m.message;
    editBar.hidden = false;
    messageInput.focus();
}
function stopEditing() {
    if (editingId) messageInput.value = "";
    editingId = null;
    editBar.hidden = true;
}
cancelEdit.addEventListener("click", stopEditing);

// ---------- 好友 & 备注 / Friends & remarks ----------
const otherOf = (f) => (f.requester_id === me.id ? f.addressee_id : f.requester_id);
const friendRowOf = (id) => friendships.find((f) => otherOf(f) === id);
const friendIds = () => friendships.filter((f) => f.status === STATUS_ACCEPTED).map(otherOf);

function friendStatus(id) {
    const f = friendRowOf(id);
    if (!f) return "none";
    if (f.status === STATUS_ACCEPTED) return "friends";
    return f.requester_id === me.id ? "sent" : "received";
}

async function loadFriends() {
    const [f, r] = await Promise.all([
        supabaseClient.from("friendships").select("*").or(`requester_id.eq.${me.id},addressee_id.eq.${me.id}`),
        supabaseClient.from("contact_remarks").select("target_id, remark").eq("owner_id", me.id),
    ]);
    if (f.error) console.error("friendships:", f.error.message);
    if (r.error) console.error("contact_remarks:", r.error.message);
    friendships = f.data || [];
    remarks = new Map((r.data || []).map((x) => [x.target_id, x.remark]));
    await loadProfiles(friendships.map(otherOf));
}

function updateFriendsBadge() {
    const n = friendships.filter((f) => f.status === STATUS_PENDING && f.addressee_id === me.id).length;
    friendsBadge.hidden = !n;
    friendsBadge.textContent = n > 99 ? "99+" : n;
}

function refreshFriendUI() {
    updateFriendsBadge();
    if (friendsDialog.open) renderFriends();
    if (groupInfoDialog.open) renderGroupInfo();
    if (addMembersDialog.open) renderAddMembers();
    renderList();
    renderChatHead();
}

async function sendFriendRequest(id) {
    if (await isBlockedAccount()) {
        alert(BLOCKED_ACTION_MESSAGE);
        return;
    }
    const st = friendStatus(id);
    if (st === "friends" || st === "sent") return;
    if (st === "received") return acceptRequest(friendRowOf(id));
    const { data, error } = await supabaseClient
        .from("friendships")
        .insert({ requester_id: me.id, addressee_id: id, status: STATUS_PENDING })
        .select()
        .single();
    if (error) return alert("Could not send request: " + error.message);
    friendships.push(data);
    refreshFriendUI();
}

async function acceptRequest(f) {
    if (!f) return;
    if (await isBlockedAccount()) {
        alert(BLOCKED_ACTION_MESSAGE);
        return;
    }
    const { data, error } = await supabaseClient
        .from("friendships")
        .update({ status: STATUS_ACCEPTED })
        .eq("id", f.id)
        .select()
        .single();
    if (error) return alert("Could not accept request: " + error.message);
    friendships = friendships.map((x) => (x.id === data.id ? data : x));
    refreshFriendUI();
}

async function removeFriendship(f, confirmText) {
    if (!f) return;
    if (await isBlockedAccount()) {
        alert(BLOCKED_ACTION_MESSAGE);
        return;
    }
    if (confirmText && !confirm(confirmText)) return;
    const { error } = await supabaseClient.from("friendships").delete().eq("id", f.id);
    if (error) return alert("Could not update friends: " + error.message);
    friendships = friendships.filter((x) => x.id !== f.id);
    refreshFriendUI();
}

async function editRemark(id) {
    if (await isBlockedAccount()) {
        alert(BLOCKED_ACTION_MESSAGE);
        return;
    }
    const input = prompt(`Remark for ${nameOf(id)} (leave empty to remove):`, remarks.get(id) || "");
    if (input === null) return;
    const text = input.trim().slice(0, 30);
    if (!text) {
        const { error } = await supabaseClient.from("contact_remarks").delete().eq("owner_id", me.id).eq("target_id", id);
        if (error) return alert("Could not remove remark: " + error.message);
        remarks.delete(id);
    } else {
        const { error } = await supabaseClient
            .from("contact_remarks")
            .upsert({ owner_id: me.id, target_id: id, remark: text }, { onConflict: "owner_id,target_id" });
        if (error) return alert("Could not save remark: " + error.message);
        remarks.set(id, text);
    }
    refreshFriendUI();
}

remarkBtn.addEventListener("click", () => {
    if (active && !active.is_group) editRemark(partnerId(active));
});
friendBtn.addEventListener("click", () => {
    if (active && !active.is_group) sendFriendRequest(partnerId(active));
});
removeFriendBtn.addEventListener("click", () => {
    if (!active || active.is_group) return;
    const pid = partnerId(active);
    removeFriendship(friendRowOf(pid), `Remove ${displayName(pid)} from your friends?`);
});

// 删除聊天：只对自己生效，记录"清空时间" / Delete chat: only for me, stores a cleared-at time
async function deleteChat(room = active) {
    if (!room || room.is_group) return;
    const wasActive = isActive(room);

    // 还没发过消息的草稿聊天，直接关掉 / Unsaved draft chat: just close it
    if (room.id === null) {
        if (wasActive) {
            active = null;
            clearPendingItem();
            stopEditing();
            clearImage();
        }
        renderList();
        renderChat();
        return;
    }

    if (!confirm(`Delete chat with ${displayName(partnerId(room))}?\nThis only clears it for you. The other person keeps their copy.`)) return;

    const roomId = room.id;
    // 用最后一条消息的时间，避免本机和服务器时钟不一致 / use last message time to avoid clock skew
    const cutoff = lastMessage(roomId)?.created_at || new Date().toISOString();

    hidden.set(String(roomId), cutoff);
    saveHidden();
    if (wasActive) {
        active = null;
        clearPendingItem();
        stopEditing();
        clearImage();
    }
    renderList();
    renderChat();
}
deleteChatBtn.addEventListener("click", () => deleteChat());

// ---------- 右键聊天项 → Delete chat / Right-click a chat → Delete chat ----------
const ctxMenu = $("ctxMenu");
const ctxDeleteChat = $("ctxDeleteChat");
let ctxRoom = null;

const hideCtx = () => { ctxMenu.hidden = true; ctxRoom = null; };

chatList.addEventListener("contextmenu", (e) => {
    const li = e.target.closest(".chat-item");
    if (!li) return;
    const key = li.dataset.room;
    const room = key === "draft" ? active : rooms.find((r) => String(r.id) === key);
    if (!room || room.is_group) return;      // 群聊用 Leave group / groups use "Leave group"

    e.preventDefault();
    menuPop.hidden = true;
    morePop.hidden = true;
    ctxRoom = room;
    ctxMenu.hidden = false;
    const x = Math.min(e.clientX, window.innerWidth - ctxMenu.offsetWidth - 8);
    const y = Math.min(e.clientY, window.innerHeight - ctxMenu.offsetHeight - 8);
    ctxMenu.style.left = Math.max(8, x) + "px";
    ctxMenu.style.top = Math.max(8, y) + "px";
});

ctxDeleteChat.addEventListener("click", () => {
    const room = ctxRoom;
    hideCtx();
    deleteChat(room);
});

document.addEventListener("click", hideCtx);
document.addEventListener("contextmenu", (e) => { if (!e.target.closest(".chat-item")) hideCtx(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") hideCtx(); });
window.addEventListener("resize", hideCtx);
chatList.addEventListener("scroll", hideCtx);

function chatWith(id) {
    friendsDialog.close();
    clearPendingItem();
    openRoom(findRoomWith(id) || { id: null, is_group: false, donor_id: id, recipient_id: me.id });
}

friendsBtn.addEventListener("click", () => {
    friendSearch.value = "";
    friendSearchResults = [];
    friendSearchError = "";
    friendsDialog.showModal();
    renderFriends();
});
closeFriends.addEventListener("click", () => friendsDialog.close());

function friendItem(id, buttons) {
    const rm = remarks.get(id);
    return `
    <div class="friend-row">
        <a class="avatar" href="${profileUrl(id)}" title="View profile">${avatarHTML(id)}</a>
        <span class="friend-name">
            <strong>${esc(displayName(id))}</strong>
            ${rm ? `<small>${esc(nameOf(id))}</small>` : ""}
        </span>
        <span class="friend-actions">${buttons}</span>
    </div>`;
}

function renderFriends() {
    if (friendSearch.value.trim().length >= 2) {
        friendsBody.innerHTML = renderSearchResults();
        return;
    }
    const incoming = friendships.filter((f) => f.status === STATUS_PENDING && f.addressee_id === me.id);
    const outgoing = friendships.filter((f) => f.status === STATUS_PENDING && f.requester_id === me.id);
    const accepted = friendships.filter((f) => f.status === STATUS_ACCEPTED);
    let html = "";

    if (incoming.length) {
        html += `<div class="friend-section-title">Requests (${incoming.length})</div>`;
        html += incoming.map((f) => friendItem(otherOf(f), `
            <button type="button" class="mini ok" data-act="accept" data-fid="${f.id}">Accept</button>
            <button type="button" class="mini" data-act="decline" data-fid="${f.id}">Decline</button>`)).join("");
    }

    html += `<div class="friend-section-title">Friends (${accepted.length})</div>`;
    html += accepted.length
        ? accepted
            .sort((a, b) => displayName(otherOf(a)).localeCompare(displayName(otherOf(b))))
            .map((f) => {
                const uid = esc(otherOf(f));
                return friendItem(otherOf(f), `
                    <button type="button" class="mini" data-act="chat" data-uid="${uid}">Chat</button>
                    <button type="button" class="mini" data-act="remark" data-uid="${uid}">Remark</button>
                    <button type="button" class="mini danger" data-act="remove" data-fid="${f.id}" data-uid="${uid}">Remove</button>`);
            }).join("")
        : `<div class="list-empty">No friends yet.<br>Search a username above to add one.</div>`;

    if (outgoing.length) {
        html += `<div class="friend-section-title">Sent (${outgoing.length})</div>`;
        html += outgoing.map((f) => friendItem(otherOf(f), `
            <button type="button" class="mini" data-act="cancel" data-fid="${f.id}">Cancel</button>`)).join("");
    }
    friendsBody.innerHTML = html;
}

friendsBody.addEventListener("click", (e) => {
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const f = friendships.find((x) => String(x.id) === b.dataset.fid);
    const uid = b.dataset.uid;
    switch (b.dataset.act) {
        case "accept": acceptRequest(f); break;
        case "decline":
        case "cancel": removeFriendship(f); break;
        case "remove": removeFriendship(f, `Remove ${displayName(uid)} from your friends?`); break;
        case "remark": editRemark(uid); break;
        case "chat": chatWith(uid); break;
        case "add": sendFriendRequest(uid); break;
    }
});

// ---------- 新建群组（只能拉好友） / New group (friends only) ----------
const picked = new Set();

newGroupBtn.addEventListener("click", () => {
    groupName.value = "";
    groupUserSearch.value = "";
    groupError.textContent = "";
    picked.clear();
    groupDialog.showModal();
    renderGroupUsers();
});
cancelGroup.addEventListener("click", () => groupDialog.close());
groupUserSearch.addEventListener("input", renderGroupUsers);

function renderGroupUsers() {
    const all = friendIds();
    if (!all.length) {
        groupUsers.innerHTML = `<div class="list-empty">You have no friends yet.<br>Add friends first from the + menu.</div>`;
        return;
    }
    const q = groupUserSearch.value.trim().toLowerCase();
    const list = all.filter((id) => `${displayName(id)} ${nameOf(id)}`.toLowerCase().includes(q));
    groupUsers.innerHTML = list.length
        ? list.map((id) => `
            <label class="group-user">
                <span class="avatar">${avatarHTML(id)}</span>
                <span>${esc(displayName(id))}</span>
                <input type="checkbox" data-id="${esc(id)}" ${picked.has(id) ? "checked" : ""}>
            </label>`).join("")
        : `<div class="list-empty">No friends found</div>`;
}
groupUsers.addEventListener("change", (e) => {
    const id = e.target.dataset.id;
    if (!id) return;
    e.target.checked ? picked.add(id) : picked.delete(id);
});

createGroupBtn.addEventListener("click", async () => {
    if (await isBlockedAccount()) {
        groupError.textContent = BLOCKED_ACTION_MESSAGE;
        return;
    }
    const name = groupName.value.trim();
    const chosen = [...picked].filter((id) => friendIds().includes(id));
    if (!name) { groupError.textContent = "Please enter a group name."; return; }
    if (chosen.length < 1) { groupError.textContent = "Pick at least one friend."; return; }
    groupError.textContent = "";
    createGroupBtn.disabled = true;
    try {
        const { data: room, error } = await supabaseClient
            .from("chatrooms")
            .insert({ is_group: true, name, created_by: me.id })
            .select()
            .single();
        if (error) throw error;

        const ids = [me.id, ...chosen];
        const now = new Date().toISOString();
        const { error: e2 } = await supabaseClient
            .from("chatroom_members")
            .insert(ids.map((uid) => ({ chatroom_id: room.id, user_id: uid, last_read_at: now })));
        if (e2) throw e2;

        rooms.push(room);
        members.set(room.id, ids);
        reads.set(room.id, now);
        groupDialog.close();
        await openRoom(room);
    } catch (err) {
        groupError.textContent = "Could not create group: " + (err.message || err);
    } finally {
        createGroupBtn.disabled = false;
    }
});

// ---------- 搜索陌生人加好友 / Search people to add as friends ----------
let friendSearchResults = [];
let friendSearchError = "";
let friendSearchTimer = null;

friendSearch.addEventListener("input", () => {
    clearTimeout(friendSearchTimer);
    friendSearchTimer = setTimeout(runFriendSearch, 300);
});

async function runFriendSearch() {
    const q = friendSearch.value.trim();
    friendSearchError = "";
    if (q.length < 2) {
        friendSearchResults = [];
        renderFriends();
        return;
    }
    const safe = q.replace(/[\\%_]/g, "\\$&");
    const { data, error } = await supabaseClient
        .from("user_profiles")
        .select("id, username, avatar_url")
        .ilike("username", `%${safe}%`)
        .neq("id", me.id)
        .order("username")
        .limit(20);
    if (friendSearch.value.trim() !== q) return;
    if (error) friendSearchError = "Search failed: " + error.message;
    friendSearchResults = data || [];
    friendSearchResults.forEach((p) => profiles.set(p.id, p));
    renderFriends();
}

function renderSearchResults() {
    let html = `<div class="friend-section-title">Search results</div>`;
    if (friendSearchError) return html + `<div class="list-empty">${esc(friendSearchError)}</div>`;
    if (!friendSearchResults.length) return html + `<div class="list-empty">No users found</div>`;
    return html + friendSearchResults.map((p) => {
        const st = friendStatus(p.id);
        const uid = esc(p.id);
        const btn =
            st === "friends" ? `<button type="button" class="mini" data-act="chat" data-uid="${uid}">Chat</button>`
          : st === "sent"    ? `<button type="button" class="mini" disabled>Requested</button>`
          : `<button type="button" class="mini ok" data-act="add" data-uid="${uid}">${st === "received" ? "Accept" : "Add"}</button>`;
        return friendItem(p.id, btn);
    }).join("");
}

// ---------- 群管理：改群名 / 踢人 / 退群 (Direct JS queries) ----------
const isOwner = (room) => !!room && room.is_group && room.created_by === me.id;

async function refreshGroupMembers(roomId) {
    const { data, error } = await supabaseClient
        .from("chatroom_members").select("user_id").eq("chatroom_id", roomId);
    if (error) { groupInfoError.textContent = "Could not load members: " + error.message; return; }
    const ids = data.map((x) => x.user_id);
    members.set(roomId, ids);
    await loadProfiles(ids);
}

groupInfoBtn.addEventListener("click", async () => {
    if (!active || !active.is_group) return;
    groupInfoError.textContent = "";
    renameInput.value = active.name || "";
    renameRow.hidden = !isOwner(active);
    groupInfoDialog.showModal();
    renderGroupInfo();
    await refreshGroupMembers(active.id);
    renderGroupInfo();
    renderChatHead();
});
closeGroupInfo.addEventListener("click", () => groupInfoDialog.close());

function renderGroupInfo() {
    if (!active || !active.is_group) return;
    // 只有群主能添加成员（想让所有成员都能拉人，改成 false） / Owner-only add members
    addMembersBtn.hidden = !isOwner(active);

    const ids = members.get(active.id) || [];
    const owner = active.created_by;
    const sorted = [...ids].sort((a, b) =>
        (b === owner) - (a === owner) || displayName(a).localeCompare(displayName(b)));
    groupMembers.innerHTML = `<div class="friend-section-title">Members (${ids.length})</div>` + sorted.map((id) => {
        const uid = esc(id);
        const tags = [id === owner ? "Owner" : "", id === me.id ? "You" : ""].filter(Boolean).join(" · ");
        let buttons = "";
        if (id !== me.id) {
            const st = friendStatus(id);
            if (st === "none")     buttons += `<button type="button" class="mini" data-act="addfriend" data-uid="${uid}">Add friend</button>`;
            if (st === "received") buttons += `<button type="button" class="mini ok" data-act="addfriend" data-uid="${uid}">Accept</button>`;
            if (st === "sent")     buttons += `<button type="button" class="mini" disabled>Requested</button>`;
            if (isOwner(active))   buttons += `<button type="button" class="mini danger" data-act="kick" data-uid="${uid}">Remove</button>`;
        }
        return `
        <div class="friend-row">
            <a class="avatar" href="${profileUrl(id)}" title="View profile">${avatarHTML(id)}</a>
            <span class="friend-name">
                <strong>${esc(displayName(id))}</strong>
                ${tags ? `<small>${tags}</small>` : ""}
            </span>
            <span class="friend-actions">${buttons}</span>
        </div>`;
    }).join("");
}

renameBtn.addEventListener("click", async () => {
    if (await isBlockedAccount()) {
        groupInfoError.textContent = BLOCKED_ACTION_MESSAGE;
        return;
    }
    const name = renameInput.value.trim();
    if (!name) { groupInfoError.textContent = "Please enter a group name."; return; }
    if (name === active.name) return;
    const { data, error } = await supabaseClient
        .from("chatrooms")
        .update({ name })
        .eq("id", active.id)
        .eq("created_by", me.id)
        .select()
        .single();
    if (error) { groupInfoError.textContent = "Could not rename: " + error.message; return; }
    const nextName = data?.name ?? name;
    active.name = nextName;
    const r = rooms.find((x) => x.id === active.id);
    if (r) r.name = nextName;
    groupInfoError.textContent = "";
    renderList();
    renderChatHead();
});

groupMembers.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-act]");
    if (!b || !active) return;
    const uid = b.dataset.uid;
    if (b.dataset.act === "addfriend") {
        await sendFriendRequest(uid);
    } else if (b.dataset.act === "kick") {
        if (await isBlockedAccount()) {
            groupInfoError.textContent = BLOCKED_ACTION_MESSAGE;
            return;
        }
        if (!confirm(`Remove ${displayName(uid)} from this group?`)) return;
        const { data: kicked, error } = await supabaseClient.rpc("kick_group_member", {
            p_chatroom_id: active.id,
            p_target_user_id: uid,
        });
        if (error || !kicked) {
            groupInfoError.textContent = "Could not remove: " + (error?.message || "Permission denied");
            return;
        }
        groupInfoError.textContent = "";
        members.set(active.id, (members.get(active.id) || []).filter((x) => x !== uid));
        renderGroupInfo();
        renderChatHead();
    }
});

leaveGroupBtn.addEventListener("click", async () => {
    if (!active || !active.is_group) return;
    if (await isBlockedAccount()) {
        groupInfoError.textContent = BLOCKED_ACTION_MESSAGE;
        return;
    }
    const currentMembers = members.get(active.id) || [];
    const remaining = currentMembers.filter((id) => id !== me.id);
    const extra = isOwner(active) && remaining.length
        ? "\nYou are the owner, so ownership will pass to another member."
        : "";
    if (!confirm(`Leave "${active.name || "this group"}"?${extra}`)) return;

    const roomId = active.id;
    try {
        if (isOwner(active) && remaining.length) {
            const { error: upErr } = await supabaseClient
                .from("chatrooms")
                .update({ created_by: remaining[0] })
                .eq("id", roomId)
                .eq("created_by", me.id);
            if (upErr) throw upErr;
        }
        const { data: deletedRows, error } = await supabaseClient
            .from("chatroom_members")
            .delete()
            .eq("chatroom_id", roomId)
            .eq("user_id", me.id)
            .select("user_id");
        if (error) throw error;
        if (!deletedRows || deletedRows.length === 0) {
            throw new Error("No membership row was deleted (check RLS DELETE policy on chatroom_members).");
        }
    } catch (err) {
        groupInfoError.textContent = "Could not leave: " + (err.message || err);
        return;
    }

    rooms = rooms.filter((r) => r.id !== roomId);
    messages = messages.filter((m) => m.chatroom_id !== roomId);
    members.delete(roomId);
    reads.delete(roomId);
    active = null;
    clearPendingItem();
    stopEditing();
    clearImage();
    groupInfoDialog.close();
    renderList();
    renderChat();
});

// ---------- 群聊：添加成员 / Add members to an existing group ----------
const addPicked = new Set();

function addCandidates() {
    const inGroup = new Set(members.get(active.id) || []);
    return friendIds().filter((id) => !inGroup.has(id));
}

function renderAddMembers() {
    if (!active || !active.is_group) return;
    const all = addCandidates();
    if (!all.length) {
        addMemberList.innerHTML = `<div class="list-empty">No friends available to add.</div>`;
        return;
    }
    const q = addMemberSearch.value.trim().toLowerCase();
    const list = all.filter((id) => `${displayName(id)} ${nameOf(id)}`.toLowerCase().includes(q));
    addMemberList.innerHTML = list.length
        ? list.map((id) => `
            <label class="group-user">
                <span class="avatar">${avatarHTML(id)}</span>
                <span>${esc(displayName(id))}</span>
                <input type="checkbox" data-id="${esc(id)}" ${addPicked.has(id) ? "checked" : ""}>
            </label>`).join("")
        : `<div class="list-empty">No friends found</div>`;
}

addMembersBtn.addEventListener("click", async () => {
    if (!active || !active.is_group || !isOwner(active)) return;
    addPicked.clear();
    addMemberSearch.value = "";
    addMemberError.textContent = "";
    await refreshGroupMembers(active.id);   // 先刷新，避免重复添加 / refresh first to avoid duplicates
    addMembersDialog.showModal();
    renderAddMembers();
});
cancelAddMembers.addEventListener("click", () => addMembersDialog.close());
addMemberSearch.addEventListener("input", renderAddMembers);
addMemberList.addEventListener("change", (e) => {
    const id = e.target.dataset.id;
    if (!id) return;
    e.target.checked ? addPicked.add(id) : addPicked.delete(id);
});

confirmAddMembers.addEventListener("click", async () => {
    if (!active || !active.is_group) return;
    if (await isBlockedAccount()) {
        addMemberError.textContent = BLOCKED_ACTION_MESSAGE;
        return;
    }
    const roomId = active.id;
    const inGroup = new Set(members.get(roomId) || []);
    const chosen = [...addPicked].filter((id) => friendIds().includes(id) && !inGroup.has(id));
    if (!chosen.length) { addMemberError.textContent = "Pick at least one friend."; return; }

    addMemberError.textContent = "";
    confirmAddMembers.disabled = true;
    try {
        const now = new Date().toISOString();
        const { error } = await supabaseClient
            .from("chatroom_members")
            .insert(chosen.map((uid) => ({ chatroom_id: roomId, user_id: uid, last_read_at: now })));
        if (error) throw error;

        members.set(roomId, [...(members.get(roomId) || []), ...chosen]);
        await loadProfiles(chosen);
        addMembersDialog.close();
        renderGroupInfo();
        renderChatHead();
    } catch (err) {
        addMemberError.textContent = "Could not add: " + (err.message || err);
    } finally {
        confirmAddMembers.disabled = false;
    }
});

async function syncGroups() {
    if (!me) return;
    const mem = await supabaseClient.from("chatroom_members").select("chatroom_id").eq("user_id", me.id);
    if (mem.error) return;
    const mine = new Set(mem.data.map((x) => x.chatroom_id));
    const activeId = active && active.id !== null ? active.id : null;

    if ([...mine].some((id) => !rooms.some((r) => r.id === id))) {
        await loadRoomsAndMessages();
    } else {
        rooms = rooms.filter((r) => !r.is_group || mine.has(r.id));
        const ids = new Set(rooms.map((r) => r.id));
        messages = messages.filter((m) => ids.has(m.chatroom_id));
        const groups = rooms.filter((r) => r.is_group);
        if (groups.length) await loadGroupMembers(groups);
    }

    const activeGone = activeId !== null && !rooms.some((r) => r.id === activeId);
    if (activeGone) {
        active = null;
        clearPendingItem();
        stopEditing();
        clearImage();
        if (groupInfoDialog.open) groupInfoDialog.close();
        if (addMembersDialog.open) addMembersDialog.close();
    }
    renderList();
    if (activeGone) renderChat(); else renderChatHead();
}

// ---------- 删除 (D) / Delete ----------
async function deleteMessage(id) {
    if (await isBlockedAccount()) {
        alert(BLOCKED_ACTION_MESSAGE);
        return;
    }
    if (!confirm("Delete this message?")) return;
    const msg = messages.find((m) => String(m.id) === String(id));
    const { error } = await supabaseClient.from("messages").delete().eq("id", id).eq("sender_id", me.id);
    if (error) return alert("Could not delete message: " + error.message);

    if (msg?.image_url) {
        const path = decodeURIComponent((msg.image_url.split(`/${BUCKET}/`)[1] || "").split("?")[0]);
        if (path) supabaseClient.storage.from(BUCKET).remove([path]).catch(() => {});
    }

    messages = messages.filter((m) => String(m.id) !== String(id));
    if (String(editingId) === String(id)) stopEditing();
    renderList();
    renderChat();
}

messageArea.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const id = btn.closest(".msg").dataset.id;
    btn.dataset.act === "edit" ? startEditing(id) : deleteMessage(id);
});

// ---------- 实时更新 / Realtime ----------
function subscribe() {
    supabaseClient
        .channel("messages-" + me.id)
        .on("postgres_changes", { event: "*", schema: "public", table: "messages" }, async ({ eventType, new: n, old: o }) => {
            if (eventType === "DELETE") {
                messages = messages.filter((m) => m.id !== o.id);
            } else {
                if (!rooms.some((r) => r.id === n.chatroom_id)) {
                    const { data: memCheck } = await supabaseClient
                        .from("chatroom_members")
                        .select("chatroom_id")
                        .eq("chatroom_id", n.chatroom_id)
                        .eq("user_id", me.id)
                        .maybeSingle();
                    if (!memCheck) return;
                    await loadRoomsAndMessages();
                    renderList();
                    if (active) renderChat();
                    return;
                }
                if (eventType === "INSERT") {
                    if (messages.some((m) => m.id === n.id)) return;
                    messages.push(n);
                } else if (eventType === "UPDATE") {
                    messages = messages.map((m) => (m.id === n.id ? n : m));
                }
            }
            renderList();
            if (active) renderChat();
        })
        .on("postgres_changes",
            { event: "INSERT", schema: "public", table: "chatroom_members", filter: `user_id=eq.${me.id}` },
            async ({ new: n }) => {
                if (rooms.some((r) => r.id === n.chatroom_id)) return;
                await loadRoomsAndMessages();
                renderList();
                if (active) renderChat();
            })
        .on("postgres_changes",
            { event: "DELETE", schema: "public", table: "chatroom_members", filter: `user_id=eq.${me.id}` },
            async () => {
                await syncGroups();
            })
        .on("postgres_changes", { event: "UPDATE", schema: "public", table: "chatrooms" }, ({ new: n }) => {
            const i = rooms.findIndex((r) => r.id === n.id);
            if (i < 0) return;
            rooms[i] = n;
            if (active && active.id === n.id) active = n;
            renderList();
            renderChatHead();
        })
        .on("postgres_changes", { event: "*", schema: "public", table: "friendships" }, async () => {
            await loadFriends();
            refreshFriendUI();
        })
        .subscribe();
}

// ---------- 初始化 / Init ----------
function findRoomWith(otherId) {
    return rooms.find((r) => !r.is_group && partnerId(r) === otherId);
}

async function init() {
    const { data: { user } } = await supabaseClient.auth.getUser();
    if (!user) { window.location.href = "/modules/account/login.html"; return; }
    me = user;

    const { data: profile } = await supabaseClient
        .from("user_profiles")
        .select("role")
        .eq("id", me.id)
        .single();
    myRole = String(profile?.role ?? "").trim().toLowerCase();

    await Promise.all([loadRoomsAndMessages(), loadFriends()]);

    const params = new URLSearchParams(location.search);
    const itemParam = params.get("item");
    const userParam = params.get("user");
    const roomParam = params.get("chatroom");

    let otherId = userParam;
    if (itemParam) {
        const it = await loadItem(itemParam);
        if (it && it.donor_id !== me.id) {
            otherId = it.donor_id;
            pendingItemId = itemParam;
        }
    }

    if (roomParam) {
        active = rooms.find((r) => String(r.id) === roomParam) || null;
    } else if (otherId && otherId !== me.id) {
        await loadProfiles([otherId]);
        active =
            findRoomWith(otherId) ||
            { id: null, is_group: false, donor_id: otherId, recipient_id: me.id };
        if (pendingItemId) messageInput.value = "Hi, I'm interested in this item. Is it still available?";
    }

    if (itemParam || roomParam) {
        const nextParams = new URLSearchParams(location.search);
        nextParams.delete("item");
        nextParams.delete("chatroom");
        const query = nextParams.toString();
        history.replaceState(null, "", `${location.pathname}${query ? `?${query}` : ""}`);
    }

    renderList();
    updateFriendsBadge();
    await renderChat();
    subscribe();
    document.addEventListener("visibilitychange", () => {
        markRead(active);
        if (document.visibilityState === "visible") syncGroups();
    });
    setInterval(() => { if (document.visibilityState === "visible") syncGroups(); }, 30000);
}

init();