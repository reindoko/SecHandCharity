// =====================================================================
// 消息模块 / Messaging module
// C 发送 · R 查看 · U 编辑 · D 删除 + 图片附件 + 群聊 + 未读数
// Send · View · Edit · Delete + image attachments + group chat + unread counts
//
// 用到的数据表 / Tables used:
//   user_profiles    (id, username, avatar_url)
//   items            (id, donor_id, title, location, photo_urls)
//   chatrooms        (id, donor_id, recipient_id, is_group, name, created_by, created_at)
//   chatroom_members (chatroom_id, user_id, last_read_at)      ← 群成员 + 已读位置
//   friendships      (id, requester_id, addressee_id, status)  ← 好友 (pending / accepted)
//   contact_remarks  (owner_id, target_id, remark)             ← 我给别人起的备注
//   messages         (id, chatroom_id, sender_id, item_id, message, image_url, edited_at, created_at)
// 图片存放 / Image storage: Supabase Storage bucket "media" (messages/ folder)
// =====================================================================
import { supabaseClient } from "/assets/js/supabase-client.js";

const BUCKET = "media";      // 图片 bucket 名字 / storage bucket name
const MAX_IMAGE_MB = 5;      // 图片大小上限 (MB) / max image size in MB
const BASE_TITLE = "SecHandCharity";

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

// ---------- 状态 / State ----------
let me = null;                 // 当前登录用户 / current logged-in user
let rooms = [];                // 我所在的聊天室（私聊 + 群聊） / rooms I belong to (1-on-1 + groups)
let messages = [];             // 所有消息（旧→新） / all messages (oldest → newest)
let active = null;             // 当前打开的聊天室；id 为 null = 还没保存的新私聊 / open room; id === null = unsaved draft
let editingId = null;          // 正在编辑的消息 id / id of the message being edited
let pendingItemId = null;      // 要附带的物品 id（来自 ?item=） / item to attach (from ?item=)
let pendingImage = null;       // 已选择但还没发送的图片 / picked image not yet sent
let sending = false;           // 防止重复点击 / prevents double clicks
let reads = new Map();         // 聊天室 id → 我最后读到的时间 / room id → my last_read_at
let members = new Map();       // 群聊 id → 成员 id 数组 / group id → member ids
let friendships = [];          // 我相关的好友记录 / friendship rows involving me
let remarks = new Map();       // 用户 id → 我给他的备注 / user id → my remark for them
const profiles = new Map();    // 用户资料缓存 / user profile cache
const items = new Map();       // 物品资料缓存 / item cache

// ---------- 工具函数 / Helpers ----------

// 转义 HTML，防止 XSS / Escape HTML to prevent XSS
const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const nameOf = (id) => profiles.get(id)?.username || "Unknown user";
const initials = (n) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";
const ts = (s) => (s ? Date.parse(s) : 0);

// 私聊返回对方 id；群聊没有“对方” / 1-on-1: the other person's id; groups have none
const partnerId = (room) => (room.is_group ? null : room.donor_id === me.id ? room.recipient_id : room.donor_id);
const displayName = (id) => remarks.get(id) || nameOf(id);   // 有备注先显示备注 / remark first
const roomName = (room) => (room.is_group ? room.name || "Group" : displayName(partnerId(room)));

// 头像 HTML：有图用图，没有就用缩写 / Avatar HTML: image if available, otherwise initials
function avatarHTML(id) {
    const p = profiles.get(id);
    return p?.avatar_url ? `<img src="${esc(p.avatar_url)}" alt="">` : esc(initials(nameOf(id)));
}
const roomAvatarHTML = (room) => (room.is_group ? "👥" : avatarHTML(partnerId(room)));

// 时间格式：今天显示时间，一周内显示星期，否则显示日期
function formatTime(iso) {
    const d = new Date(iso);
    const now = new Date();
    if (d.toDateString() === now.toDateString())
        return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    return (now - d) / 86400000 < 7
        ? d.toLocaleDateString([], { weekday: "short" })
        : d.toLocaleDateString([], { day: "numeric", month: "short" });
}

// photo_urls 是文字栏位：可能是单个链接、逗号分隔，或 JSON 数组；取第一张
function firstPhoto(photo_urls) {
    if (!photo_urls) return "";
    try {
        const v = JSON.parse(photo_urls);
        if (Array.isArray(v)) return v[0] || "";
        if (typeof v === "string") return v;
    } catch { /* 不是 JSON / not JSON */ }
    return String(photo_urls).split(",")[0].trim();
}

const roomMessages = (roomId) => messages.filter((m) => m.chatroom_id === roomId);
const lastMessage = (roomId) => { const l = roomMessages(roomId); return l[l.length - 1] || null; };
const previewText = (m) => (m.message ? m.message : m.image_url ? "📷 Photo" : "");

// 列表预览：群聊前面加发送者名字 / Preview text; groups get a sender prefix
function listPreview(room, m) {
    const base = previewText(m);
    if (!room.is_group) return base;
    return `${m.sender_id === me.id ? "You" : displayName(m.sender_id)}: ${base}`;
}

// ---------- 未读 / Unread ----------

// 未读数量：别人发的、晚于我最后阅读时间的消息
function unreadCount(room) {
    if (room.id === null) return 0;
    const since = ts(reads.get(room.id));
    return roomMessages(room.id).filter((m) => m.sender_id !== me.id && ts(m.created_at) > since).length;
}

// 标记已读：把“最后阅读时间”推到最新一条消息（只在页面可见时）
function markRead(room) {
    if (!room || room.id === null || document.visibilityState !== "visible") return;
    const last = lastMessage(room.id);
    if (!last || ts(last.created_at) <= ts(reads.get(room.id))) return;

    reads.set(room.id, last.created_at);
    renderList();   // 徽章立刻消失 / badge disappears right away

    supabaseClient
        .from("chatroom_members")
        .update({ last_read_at: last.created_at })
        .eq("chatroom_id", room.id)
        .eq("user_id", me.id)
        .then(({ error }) => { if (error) console.error("markRead:", error.message); });
}

// ---------- 读取数据 (R) / Load data ----------

// 读取用户资料（只读还没缓存的） / Load user profiles not cached yet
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

// 读取物品（用于物品卡片） / Load an item (for the item card)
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

// 读取我的所有聊天室（私聊 + 群聊）和消息 / Load all my rooms (1-on-1 + groups) and messages
async function loadRoomsAndMessages() {
    const [one, mem] = await Promise.all([
        supabaseClient.from("chatrooms").select("*").or(`donor_id.eq.${me.id},recipient_id.eq.${me.id}`),
        supabaseClient.from("chatroom_members").select("chatroom_id, last_read_at").eq("user_id", me.id),
    ]);
    if (one.error) return console.error("chatrooms:", one.error.message);
    if (mem.error) console.error("chatroom_members:", mem.error.message);

    reads = new Map((mem.data || []).map((x) => [x.chatroom_id, x.last_read_at]));
    rooms = (one.data || []).filter((r) => !r.is_group);
    members = new Map();

    // 我参加的群聊 / groups I belong to
    const memberRoomIds = (mem.data || []).map((x) => x.chatroom_id);
    if (memberRoomIds.length) {
        const g = await supabaseClient.from("chatrooms").select("*").in("id", memberRoomIds).eq("is_group", true);
        if (g.error) console.error("groups:", g.error.message);
        const groups = g.data || [];
        rooms.push(...groups);
        if (groups.length) {
            const gm = await supabaseClient
                .from("chatroom_members")
                .select("chatroom_id, user_id")
                .in("chatroom_id", groups.map((x) => x.id));
            (gm.data || []).forEach((x) => {
                if (!members.has(x.chatroom_id)) members.set(x.chatroom_id, []);
                members.get(x.chatroom_id).push(x.user_id);
            });
        }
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

// 左边列表要显示的聊天室，按最新消息排序
function listRooms() {
    const all = [...rooms];
    if (active && active.id === null) all.push(active);   // 还没保存的新聊天 / unsaved draft chat
    return all.sort((a, b) => {
        const ta = lastMessage(a.id)?.created_at || a.created_at || "9999";
        const tb = lastMessage(b.id)?.created_at || b.created_at || "9999";
        return tb.localeCompare(ta);
    });
}

const isActive = (room) => active && (room === active || (room.id !== null && room.id === active.id));

// 画左边的聊天列表（含搜索过滤、未读徽章） / Render the left list (search filter + unread badges)
function renderList() {
    const q = chatSearch.value.trim().toLowerCase();
    const rows = listRooms().filter((r) =>
        (roomName(r) + " " + (r.is_group ? "" : nameOf(partnerId(r)))).toLowerCase().includes(q));

    // 标签页标题显示总未读数 / total unread in the tab title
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

// 画右边的聊天内容 / Render the right chat view
async function renderChat() {
    if (!active) {
        chatEmpty.hidden = false;
        chatView.hidden = true;
        return;
    }
    chatEmpty.hidden = true;
    chatView.hidden = false;

    renderChatHead();

    const thread = active.id !== null ? roomMessages(active.id) : [];
    await Promise.all([...new Set(thread.map((m) => m.item_id).filter(Boolean))].map(loadItem));
    await loadProfiles(thread.map((m) => m.sender_id));   // 群聊需要发送者名字 / group chats need sender names

    let lastItem = null;
    let html = "";

    // 从物品页进来的新聊天：发送前先预览物品卡片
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
        return `${card}
        <div class="msg ${mine ? "mine" : "theirs"}" data-id="${m.id}">
            ${mine ? `<div class="msg-actions">
                ${m.message || !m.image_url ? `<button type="button" data-act="edit">Edit</button>` : ""}
                <button type="button" data-act="delete" class="danger">Delete</button>
            </div>` : ""}
            ${sender}${image}${text}
            <div class="meta">${formatTime(m.created_at)}${m.edited_at ? " · edited" : ""}</div>
        </div>`;
    }).join("");

    messageArea.innerHTML = html;
    messageArea.scrollTop = messageArea.scrollHeight;
    markRead(active);   // 正在看这个聊天，所以标记为已读 / I'm looking at this chat, so mark it read
}

// 聊天顶部：头像、名字（含备注）、好友 / 备注按钮
// Chat header: avatar, name (with remark), friend / remark buttons
function renderChatHead() {
    if (!active) return;
    chatAvatar.innerHTML = roomAvatarHTML(active);
    chatAvatar.classList.toggle("group", !!active.is_group);

    if (active.is_group) {
        const n = members.get(active.id)?.length;
        chatName.textContent = roomName(active) + (n ? ` · ${n} members` : "");
        headActions.hidden = false;
        remarkBtn.hidden = true;
        friendBtn.hidden = true;
        groupInfoBtn.hidden = false;
        return;
    }
    const pid = partnerId(active);
    chatName.textContent = remarks.has(pid) ? `${remarks.get(pid)} (${nameOf(pid)})` : nameOf(pid);
    headActions.hidden = false;
    remarkBtn.hidden = false;
    friendBtn.hidden = false;
    groupInfoBtn.hidden = true;

    const st = friendStatus(pid);
    friendBtn.textContent = { none: "➕ Add friend", sent: "⏳ Requested", received: "✅ Accept request", friends: "👥 Friends" }[st];
    friendBtn.disabled = st === "sent" || st === "friends";
    remarkBtn.textContent = remarks.has(pid) ? "✏️ Edit remark" : "✏️ Remark";
}

// 物品卡片 HTML / Item card HTML
function itemCardHTML(it, mine) {
    if (!it) return "";
    const img = firstPhoto(it.photo_urls);
    return `
    <div class="item-card ${mine ? "" : "theirs"}">
        <div class="thumb">${img ? `<img src="${esc(img)}" alt="">` : ""}</div>
        <div class="info"><strong>${esc(it.title || "Item")}</strong><span>📍 ${esc(it.location || "")}</span></div>
    </div>`;
}

// 图片加载完后再滚到底部 / Scroll to bottom again after images load
messageArea.addEventListener("load", (e) => {
    if (e.target.classList?.contains("chat-image")) messageArea.scrollTop = messageArea.scrollHeight;
}, true);

// ---------- 打开聊天 / Open a chat ----------
async function openRoom(room) {
    active = room;
    stopEditing();
    clearImage();
    await loadProfiles([partnerId(room)]);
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

// 新私聊在发第一条消息时才真正创建聊天室 / A new 1-on-1 room is only created on the first message
async function ensureRoomSaved() {
    if (active.id !== null) return true;
    const { data, error } = await supabaseClient
        .from("chatrooms")
        .insert({ donor_id: active.donor_id, recipient_id: active.recipient_id })
        .select()
        .single();
    if (error) { alert("Could not start chat: " + error.message); return false; }
    rooms.push(data);
    reads.set(data.id, null);   // 数据库触发器已自动加入成员 / DB trigger already added both members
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
    const text = messageInput.value.trim();

    if (editingId) {
        // ----- 保存编辑 / Save an edit -----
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
        // ----- 发送新消息 / Send a new message -----
        if (!text && !pendingImage) return;
        setSending(true);
        try {
            if (!(await ensureRoomSaved())) return;
            const imageUrl = pendingImage ? await uploadImage(pendingImage) : null;
            const row = { chatroom_id: active.id, sender_id: me.id, message: text };
            if (imageUrl) row.image_url = imageUrl;
            if (pendingItemId) row.item_id = Number(pendingItemId);
            const { data, error } = await supabaseClient.from("messages").insert(row).select().single();
            if (error) throw error;
            pendingItemId = null;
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

// 这条好友记录里“另一个人”的 id / The other person's id in a friendship row
const otherOf = (f) => (f.requester_id === me.id ? f.addressee_id : f.requester_id);
const friendRowOf = (id) => friendships.find((f) => otherOf(f) === id);
const friendIds = () => friendships.filter((f) => f.status === "accepted").map(otherOf);

// 和某人的关系：none 没关系 / sent 我已申请 / received 对方申请了我 / friends 已是好友
function friendStatus(id) {
    const f = friendRowOf(id);
    if (!f) return "none";
    if (f.status === "accepted") return "friends";
    return f.requester_id === me.id ? "sent" : "received";
}

// 读取好友记录和我的备注 / Load friendships and my remarks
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

// 好友按钮上的红点：收到的待处理申请数 / Badge on the friends button: incoming pending requests
function updateFriendsBadge() {
    const n = friendships.filter((f) => f.status === "pending" && f.addressee_id === me.id).length;
    friendsBadge.hidden = !n;
    friendsBadge.textContent = n > 99 ? "99+" : n;
}

// 好友 / 备注有变化后，刷新所有相关画面 / Refresh every view that depends on friends / remarks
function refreshFriendUI() {
    updateFriendsBadge();
    if (friendsDialog.open) renderFriends();
    if (groupInfoDialog.open) renderGroupInfo();
    renderList();
    renderChatHead();
}

// 发送好友申请（对方已经申请过我，就直接接受） / Send a request (accept if they already asked me)
async function sendFriendRequest(id) {
    const st = friendStatus(id);
    if (st === "friends" || st === "sent") return;
    if (st === "received") return acceptRequest(friendRowOf(id));
    const { data, error } = await supabaseClient
        .from("friendships")
        .insert({ requester_id: me.id, addressee_id: id })
        .select()
        .single();
    if (error) return alert("Could not send request: " + error.message);
    friendships.push(data);
    refreshFriendUI();
}

// 接受好友申请 / Accept a request
async function acceptRequest(f) {
    if (!f) return;
    const { data, error } = await supabaseClient
        .from("friendships")
        .update({ status: "accepted" })
        .eq("id", f.id)
        .select()
        .single();
    if (error) return alert("Could not accept request: " + error.message);
    friendships = friendships.map((x) => (x.id === data.id ? data : x));
    refreshFriendUI();
}

// 拒绝 / 取消申请 / 删除好友（都是删除这条记录） / Decline, cancel or unfriend (all delete the row)
async function removeFriendship(f, confirmText) {
    if (!f) return;
    if (confirmText && !confirm(confirmText)) return;
    const { error } = await supabaseClient.from("friendships").delete().eq("id", f.id);
    if (error) return alert("Could not update friends: " + error.message);
    friendships = friendships.filter((x) => x.id !== f.id);
    refreshFriendUI();
}

// 设置 / 修改 / 删除备注（留空 = 删除） / Set, change or remove a remark (empty = remove)
async function editRemark(id) {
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

// 聊天顶部的两个按钮 / The two buttons in the chat header
remarkBtn.addEventListener("click", () => {
    if (active && !active.is_group) editRemark(partnerId(active));
});
friendBtn.addEventListener("click", () => {
    if (active && !active.is_group) sendFriendRequest(partnerId(active));
});

// 从好友列表直接打开聊天 / Open a chat straight from the friends list
function chatWith(id) {
    friendsDialog.close();
    pendingItemId = null;
    openRoom(findRoomWith(id) || { id: null, is_group: false, donor_id: id, recipient_id: me.id });
}

// 好友弹窗 / Friends dialog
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
        <span class="avatar">${avatarHTML(id)}</span>
        <span class="friend-name">
            <strong>${esc(displayName(id))}</strong>
            ${rm ? `<small>${esc(nameOf(id))}</small>` : ""}
        </span>
        <span class="friend-actions">${buttons}</span>
    </div>`;
}

function renderFriends() {
    // 搜索框有内容时，显示搜索结果 / when the search box has text, show search results
    if (friendSearch.value.trim().length >= 2) {
        friendsBody.innerHTML = renderSearchResults();
        return;
    }
    const incoming = friendships.filter((f) => f.status === "pending" && f.addressee_id === me.id);
    const outgoing = friendships.filter((f) => f.status === "pending" && f.requester_id === me.id);
    const accepted = friendships.filter((f) => f.status === "accepted");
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
const picked = new Set();     // 已勾选的用户 id / ticked user ids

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
        groupUsers.innerHTML = `<div class="list-empty">You have no friends yet.<br>Add friends from a chat first.</div>`;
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
    const name = groupName.value.trim();
    const chosen = [...picked].filter((id) => friendIds().includes(id));   // 再确认一次都是好友 / re-check they are friends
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
let friendSearchResults = [];   // 搜索结果 / search results
let friendSearchError = "";     // 搜索出错信息 / search error text
let friendSearchTimer = null;

// 输入后等 0.3 秒再搜索，避免每按一个键就请求一次 / debounce: wait 0.3 s after typing
friendSearch.addEventListener("input", () => {
    clearTimeout(friendSearchTimer);
    friendSearchTimer = setTimeout(runFriendSearch, 300);
});

async function runFriendSearch() {
    const q = friendSearch.value.trim();
    friendSearchError = "";
    if (q.length < 2) {            // 至少 2 个字才搜索 / need at least 2 characters
        friendSearchResults = [];
        renderFriends();
        return;
    }
    const safe = q.replace(/[\\%_]/g, "\\$&");   // 转义通配符 / escape wildcard characters
    const { data, error } = await supabaseClient
        .from("user_profiles")
        .select("id, username, avatar_url")
        .ilike("username", `%${safe}%`)
        .neq("id", me.id)
        .order("username")
        .limit(20);
    if (friendSearch.value.trim() !== q) return;   // 已经改了输入，丢弃旧结果 / input changed, drop stale results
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

// ---------- 群管理：改群名 / 踢人 / 退群 / Group management ----------
const isOwner = (room) => !!room && room.is_group && room.created_by === me.id;

// 读取某个群的最新成员名单 / Load the latest member list of one group
async function refreshGroupMembers(roomId) {
    const { data, error } = await supabaseClient
        .from("chatroom_members").select("user_id").eq("chatroom_id", roomId);
    if (error) { groupInfoError.textContent = "Could not load members: " + error.message; return; }
    const ids = data.map((x) => x.user_id);
    members.set(roomId, ids);
    await loadProfiles(ids);
}

// 读取我所有群的成员名单 / Load member lists of all my groups
async function loadGroupMembers(groups) {
    const gm = await supabaseClient
        .from("chatroom_members").select("chatroom_id, user_id").in("chatroom_id", groups.map((x) => x.id));
    if (gm.error) return;
    const next = new Map();
    (gm.data || []).forEach((x) => {
        if (!next.has(x.chatroom_id)) next.set(x.chatroom_id, []);
        next.get(x.chatroom_id).push(x.user_id);
    });
    next.forEach((ids, roomId) => members.set(roomId, ids));
}

// 打开群信息弹窗 / Open the group info dialog
groupInfoBtn.addEventListener("click", async () => {
    if (!active || !active.is_group) return;
    groupInfoError.textContent = "";
    renameInput.value = active.name || "";
    renameRow.hidden = !isOwner(active);          // 只有群主能改群名 / only the owner can rename
    groupInfoDialog.showModal();
    renderGroupInfo();                            // 先用缓存画一次 / draw from cache first
    await refreshGroupMembers(active.id);         // 再读最新名单 / then load the fresh list
    renderGroupInfo();
    renderChatHead();
});
closeGroupInfo.addEventListener("click", () => groupInfoDialog.close());

function renderGroupInfo() {
    if (!active || !active.is_group) return;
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
            <span class="avatar">${avatarHTML(id)}</span>
            <span class="friend-name">
                <strong>${esc(displayName(id))}</strong>
                ${tags ? `<small>${tags}</small>` : ""}
            </span>
            <span class="friend-actions">${buttons}</span>
        </div>`;
    }).join("");
}

// 改群名 / Rename
renameBtn.addEventListener("click", async () => {
    const name = renameInput.value.trim();
    if (!name) { groupInfoError.textContent = "Please enter a group name."; return; }
    if (name === active.name) return;
    const { error } = await supabaseClient.rpc("rename_group", { rid: active.id, new_name: name });
    if (error) { groupInfoError.textContent = "Could not rename: " + error.message; return; }
    active.name = name;
    const r = rooms.find((x) => x.id === active.id);
    if (r) r.name = name;
    groupInfoError.textContent = "";
    renderList();
    renderChatHead();
});

// 踢人 / 加好友（在成员列表里） / Remove a member / add a member as friend
groupMembers.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-act]");
    if (!b || !active) return;
    const uid = b.dataset.uid;
    if (b.dataset.act === "addfriend") {
        await sendFriendRequest(uid);
    } else if (b.dataset.act === "kick") {
        if (!confirm(`Remove ${displayName(uid)} from this group?`)) return;
        const { error } = await supabaseClient.rpc("kick_member", { rid: active.id, uid });
        if (error) { groupInfoError.textContent = "Could not remove: " + error.message; return; }
        groupInfoError.textContent = "";
        members.set(active.id, (members.get(active.id) || []).filter((x) => x !== uid));
        renderGroupInfo();
        renderChatHead();
    }
});

// 退群 / Leave the group
leaveGroupBtn.addEventListener("click", async () => {
    if (!active || !active.is_group) return;
    const extra = isOwner(active) ? "\nYou are the owner, so ownership will pass to another member." : "";
    if (!confirm(`Leave "${active.name || "this group"}"?${extra}`)) return;
    const roomId = active.id;
    const { error } = await supabaseClient.rpc("leave_group", { rid: roomId });
    if (error) { groupInfoError.textContent = "Could not leave: " + error.message; return; }

    rooms = rooms.filter((r) => r.id !== roomId);
    messages = messages.filter((m) => m.chatroom_id !== roomId);
    members.delete(roomId);
    reads.delete(roomId);
    active = null;
    stopEditing();
    clearImage();
    groupInfoDialog.close();
    renderList();
    renderChat();
});

// 定期检查：我是不是被踢了、有没有新群、成员有没有变化
// Periodic check: was I removed, any new groups, did member lists change
async function syncGroups() {
    if (!me) return;
    const mem = await supabaseClient.from("chatroom_members").select("chatroom_id").eq("user_id", me.id);
    if (mem.error) return;
    const mine = new Set(mem.data.map((x) => x.chatroom_id));
    const activeId = active && active.id !== null ? active.id : null;

    if ([...mine].some((id) => !rooms.some((r) => r.id === id))) {
        await loadRoomsAndMessages();      // 有新聊天室：整体重读 / new room: full reload
    } else {
        rooms = rooms.filter((r) => !r.is_group || mine.has(r.id));   // 去掉我已不在的群 / drop groups I am no longer in
        const ids = new Set(rooms.map((r) => r.id));
        messages = messages.filter((m) => ids.has(m.chatroom_id));
        const groups = rooms.filter((r) => r.is_group);
        if (groups.length) await loadGroupMembers(groups);
    }

    const activeGone = activeId !== null && !rooms.some((r) => r.id === activeId);
    if (activeGone) {                       // 正在看的群我已被移出 / the open group removed me
        active = null;
        stopEditing();
        clearImage();
        if (groupInfoDialog.open) groupInfoDialog.close();
    }
    renderList();
    if (activeGone) renderChat(); else renderChatHead();
}

// ---------- 删除 (D) / Delete ----------
async function deleteMessage(id) {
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
// 需要在 Supabase 里为 messages 和 chatroom_members 表打开 Realtime
function subscribe() {
    supabaseClient
        .channel("messages-" + me.id)
        .on("postgres_changes", { event: "*", schema: "public", table: "messages" }, async ({ eventType, new: n, old: o }) => {
            if (eventType === "DELETE") {
                messages = messages.filter((m) => m.id !== o.id);
            } else {
                // 不认识的聊天室（别人开了新私聊）：重新读取
                if (!rooms.some((r) => r.id === n.chatroom_id)) {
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
        // 有人把我拉进群 / someone added me to a group
        .on("postgres_changes",
            { event: "INSERT", schema: "public", table: "chatroom_members", filter: `user_id=eq.${me.id}` },
            async ({ new: n }) => {
                if (rooms.some((r) => r.id === n.chatroom_id)) return;
                await loadRoomsAndMessages();
                renderList();
                if (active) renderChat();
            })
        // 群名 / 群主变化 / group renamed or owner changed
        .on("postgres_changes", { event: "UPDATE", schema: "public", table: "chatrooms" }, ({ new: n }) => {
            const i = rooms.findIndex((r) => r.id === n.id);
            if (i < 0) return;
            rooms[i] = n;
            if (active && active.id === n.id) active = n;
            renderList();
            renderChatHead();
        })
        // 好友申请 / 接受 / 删除：重新读取就行 / friend request / accept / delete: just reload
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

    await Promise.all([loadRoomsAndMessages(), loadFriends()]);

    // URL 参数 / URL parameters:
    //   msg.html?item=<物品id>     和该物品的捐赠者聊天，并附上物品卡片
    //   msg.html?user=<用户id>     和指定用户聊天
    //   msg.html?chatroom=<房间id> 打开已有的聊天室（私聊或群聊）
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

    renderList();
    updateFriendsBadge();
    await renderChat();
    subscribe();
    document.addEventListener("visibilitychange", () => {
        markRead(active);                                              // 切回标签页时清除未读 / clear unread when returning
        if (document.visibilityState === "visible") syncGroups();      // 顺便检查群有没有变化 / and check for group changes
    });
    setInterval(() => { if (document.visibilityState === "visible") syncGroups(); }, 30000);   // 每 30 秒检查一次 / every 30 s
}

init();
