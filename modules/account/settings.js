import { supabaseClient } from "/assets/js/supabase-client.js";
import { attachLocationFilter } from "/assets/js/location.js";
import { ensureUserProfile } from "./auth.js";

const LOGIN_URL = "/modules/account/login.html";
const RESET_PASSWORD_URL = "/modules/account/reset-password.html";
const PUBLIC_PROFILE_URL = "/modules/profile/profile.html";
const AVATAR_BUCKET = "avatars";
const DELETE_CONFIRM_TIMEOUT_MS = 3000;
const BLOCKED_ACTION_MESSAGE = "Your account is blocked and cannot perform this action.";

const avatarImg = document.getElementById("settings-avatar");
const avatarFileInput = document.getElementById("settings-avatar-file");
const changeAvatarBtn = document.getElementById("change-avatar-btn");

const usernameInput = document.getElementById("settings-username");
const emailInput = document.getElementById("settings-email");
const passwordInput = document.getElementById("settings-password");
const locationSearchInput = document.getElementById("settings-location-search");
const locationMenu = document.getElementById("settings-location-menu");
const locationHiddenInput = document.getElementById("settings-location");

const publicProfileLink = document.getElementById("view-public-profile-link");

const saveBtn = document.getElementById("save-settings-btn");
const cancelBtn = document.getElementById("cancel-settings-btn");
const changePasswordBtn = document.getElementById("change-password-btn");
const signOutBtn = document.getElementById("sign-out-btn");
const deleteAccountBtn = document.getElementById("delete-account-btn");
const deleteAccountNote = deleteAccountBtn?.nextElementSibling;

let currentUser = null;
let currentProfile = null;
let selectedLocation = "";
let pendingAvatarFile = null;
let pendingAvatarPreviewUrl = "";
let isDeleteArmed = false;
let deleteResetTimer = null;

async function isBlockedAccount() {
  if (currentProfile?.role) {
    return String(currentProfile.role).trim().toLowerCase() === "blocked";
  }
  if (!currentUser?.id) return false;

  const { data } = await supabaseClient
    .from("user_profiles")
    .select("role")
    .eq("id", currentUser.id)
    .single();

  if (data && currentProfile) {
    currentProfile.role = data.role;
  }
  return String(data?.role ?? "").trim().toLowerCase() === "blocked";
}

function revokePendingPreview() {
  if (pendingAvatarPreviewUrl) {
    URL.revokeObjectURL(pendingAvatarPreviewUrl);
    pendingAvatarPreviewUrl = "";
  }
  pendingAvatarFile = null;
  if (avatarFileInput) {
    avatarFileInput.value = "";
  }
}

function clearAvatarSlot() {
  const frame = avatarImg?.parentElement;
  if (!frame) return;

  if (avatarImg) {
    avatarImg.hidden = true;
    avatarImg.alt = "";
    avatarImg.removeAttribute("src");
  }

  const fallback = frame.querySelector(".settings-avatar-fallback");
  if (fallback) {
    fallback.remove();
  }
}

function getAvatarInitial(name) {
  const trimmed = String(name ?? "").trim();
  return trimmed ? trimmed.charAt(0).toUpperCase() : "U";
}

function showLetterAvatar(name) {
  const frame = avatarImg?.parentElement;
  if (!frame) return;

  if (avatarImg) {
    avatarImg.hidden = true;
    avatarImg.alt = "";
    avatarImg.removeAttribute("src");
  }

  let fallback = frame.querySelector(".settings-avatar-fallback");
  if (!fallback) {
    fallback = document.createElement("span");
    fallback.className = "settings-avatar-fallback";
    fallback.setAttribute("aria-hidden", "true");
    frame.appendChild(fallback);
  }
  fallback.textContent = getAvatarInitial(name);
  fallback.hidden = false;
}

function showConfirmedAvatar(avatarUrl, username) {
  const frame = avatarImg?.parentElement;
  const fallback = frame?.querySelector(".settings-avatar-fallback");
  const cleanUrl = typeof avatarUrl === "string" ? avatarUrl.trim() : "";

  if (!cleanUrl || !avatarImg) {
    showLetterAvatar(username);
    return;
  }

  if (fallback) fallback.hidden = true;
  avatarImg.alt = `${username || "User"} avatar`;
  avatarImg.hidden = true;
  avatarImg.onload = () => {
    if (avatarImg.src === cleanUrl) {
      avatarImg.hidden = false;
    }
  };
  avatarImg.onerror = () => {
    showLetterAvatar(username);
  };
  avatarImg.src = cleanUrl;
  if (avatarImg.complete && avatarImg.naturalWidth > 0) {
    avatarImg.hidden = false;
  }
}

function setError(id, msg = "") {
  const el = document.getElementById(id);
  if (el) el.textContent = msg;
}

function clearAllErrors() {
  [
    "settings-username-error",
    "settings-email-error",
    "settings-password-error",
    "settings-location-error",
    "settings-form-error",
  ].forEach((id) => setError(id, ""));
}

function showActionButtons() {
  if (saveBtn) saveBtn.hidden = false;
  if (cancelBtn) cancelBtn.hidden = false;
}

function hideActionButtons() {
  if (saveBtn) saveBtn.hidden = true;
  if (cancelBtn) cancelBtn.hidden = true;
}

function lockAllFields() {
  usernameInput?.setAttribute("readonly", "");
  usernameInput?.blur();
  locationSearchInput?.setAttribute("readonly", "");
  locationSearchInput?.blur();
  locationMenu?.classList.add("is-hidden");
  hideActionButtons();
}

function resetEditState() {
  clearAllErrors();
  revokePendingPreview();
  if (currentProfile) {
    const savedLocation = currentProfile.location || "";
    const savedUsername = currentProfile.username || "";
    usernameInput.value = savedUsername;
    selectedLocation = savedLocation;
    locationSearchInput.value = savedLocation;
    if (locationHiddenInput) locationHiddenInput.value = savedLocation;
    showConfirmedAvatar(currentProfile.avatar_url, savedUsername || "User");
  }
  lockAllFields();
}

function resetDeleteConfirmation() {
  isDeleteArmed = false;
  if (deleteResetTimer) {
    clearTimeout(deleteResetTimer);
    deleteResetTimer = null;
  }
  if (deleteAccountBtn) {
    deleteAccountBtn.textContent = "Delete Account";
    deleteAccountBtn.classList.remove("is-confirming");
  }
  if (deleteAccountNote) {
    deleteAccountNote.textContent = "Data will not be recovered";
  }
}

function armDeleteConfirmation() {
  isDeleteArmed = true;
  if (deleteAccountBtn) {
    deleteAccountBtn.textContent = "Click Again to Delete";
    deleteAccountBtn.classList.add("is-confirming");
  }
  if (deleteAccountNote) {
    deleteAccountNote.textContent = "Click once more to confirm";
  }
  if (deleteResetTimer) {
    clearTimeout(deleteResetTimer);
  }
  deleteResetTimer = setTimeout(() => {
    resetDeleteConfirmation();
  }, DELETE_CONFIRM_TIMEOUT_MS);
}

function formatAccountAge(createdAt) {
  if (!createdAt) return "0 Days";
  const diffMs = Math.max(0, Date.now() - new Date(createdAt).getTime());
  const totalDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  const months = Math.floor(totalDays / 30);
  const days = totalDays % 30;
  if (months > 0) {
    return `${months} Month${months > 1 ? "s" : ""} ${days} Day${days !== 1 ? "s" : ""}`;
  }
  return `${totalDays} Day${totalDays !== 1 ? "s" : ""}`;
}

function renderStars(rating) {
  const filled = Math.round(Number(rating) || 0);
  return "★".repeat(filled) + "☆".repeat(Math.max(0, 5 - filled));
}

async function loadProfileStats(userId) {
  const [reviewsRes, itemsRes] = await Promise.all([
    supabaseClient
      .from("reviews")
      .select("star_rating")
      .eq("reviewed_user_id", userId),
    supabaseClient
      .from("items")
      .select("id, status")
      .eq("donor_id", userId),
  ]);

  if (reviewsRes.error) {
    console.warn("Reviews query error:", reviewsRes.error.message);
  }
  if (itemsRes.error) {
    console.warn("Items query error:", itemsRes.error.message);
  }

  const reviews = !reviewsRes.error && Array.isArray(reviewsRes.data) ? reviewsRes.data : [];
  const items = !itemsRes.error && Array.isArray(itemsRes.data) ? itemsRes.data : [];

  const reviewCount = reviews.length;
  const ratingAvg =
    reviewCount > 0
      ? reviews.reduce((sum, r) => sum + (Number(r.star_rating) || 0), 0) / reviewCount
      : 0;

  const itemsPosted = items.length;
  const itemsDonated = items.filter(
    (item) => String(item.status || "").trim().toLowerCase() === "completed"
  ).length;

  return {
    ratingAvg,
    reviewCount,
    itemsPosted,
    itemsDonated,
  };
}

function openLocationDropdown() {
  if (!locationSearchInput || !locationMenu) return;
  locationSearchInput.removeAttribute("readonly");
  if (locationSearchInput.value.trim().toLowerCase() === "unspecified") {
    locationSearchInput.value = "";
    selectedLocation = "";
    if (locationHiddenInput) locationHiddenInput.value = "";
  }
  locationSearchInput.focus();
  locationSearchInput.dispatchEvent(new Event("input", { bubbles: true }));
  locationMenu.classList.remove("is-hidden");
  showActionButtons();
}

function unlockTextInput(input) {
  if (!input) return;
  input.removeAttribute("readonly");
  input.focus();
  showActionButtons();
}

function activateField(field) {
  if (field === "location") {
    openLocationDropdown();
    return;
  }
  if (field === "password") {
    window.location.href = RESET_PASSWORD_URL;
    return;
  }
  if (field === "username") {
    unlockTextInput(usernameInput);
  }
}

attachLocationFilter(locationSearchInput, locationMenu, (chosenLocation) => {
  selectedLocation = chosenLocation || "";
  if (locationHiddenInput) {
    locationHiddenInput.value = selectedLocation;
  }
  showActionButtons();
});

locationSearchInput?.addEventListener("input", () => {
  selectedLocation = locationSearchInput.value.trim();
  if (locationHiddenInput) {
    locationHiddenInput.value = selectedLocation;
  }
  showActionButtons();
});

async function loadSettingsPage() {
  revokePendingPreview();
  clearAvatarSlot();

  const { data: { session }, error } = await supabaseClient.auth.getSession();
  if (error || !session?.user) {
    window.location.replace(LOGIN_URL);
    return;
  }

  currentUser = session.user;
  if (publicProfileLink) {
    publicProfileLink.href = `${PUBLIC_PROFILE_URL}?id=${encodeURIComponent(currentUser.id)}`;
  }

  await ensureUserProfile(currentUser);

  const { data: profile, error: profileError } = await supabaseClient
    .from("user_profiles")
    .select("*")
    .eq("id", currentUser.id)
    .single();

  if (profileError) {
    setError("settings-form-error", profileError.message);
    return;
  }

  currentProfile = profile;
  const savedLocation = profile.location || "";
  const resolvedUsername = profile.username || currentUser.user_metadata?.username || "User";
  selectedLocation = savedLocation;

  usernameInput.value = profile.username || "";
  emailInput.value = profile.email || currentUser.email || "";
  locationSearchInput.value = savedLocation;
  locationHiddenInput.value = savedLocation;

  showConfirmedAvatar(profile.avatar_url, resolvedUsername);

  const stats = await loadProfileStats(currentUser.id);
  document.getElementById("profile-rating").textContent = stats.ratingAvg.toFixed(1);
  document.getElementById("profile-rating-stars").textContent = renderStars(stats.ratingAvg);
  document.getElementById("profile-reviews").textContent = stats.reviewCount;
  document.getElementById("profile-donated").textContent = stats.itemsDonated;
  document.getElementById("profile-posted").textContent = stats.itemsPosted;
  document.getElementById("profile-age").textContent = formatAccountAge(
    profile.created_at || currentUser.created_at
  );
}

document.querySelectorAll(".edit-icon-btn[data-field], .dropdown-icon-btn[data-field]").forEach((btn) => {
  btn.addEventListener("click", (event) => {
    event.stopPropagation();
    activateField(btn.dataset.field);
  });
});

usernameInput?.addEventListener("click", () => activateField("username"));
passwordInput?.addEventListener("click", () => activateField("password"));
locationSearchInput?.addEventListener("click", (event) => {
  event.stopPropagation();
  activateField("location");
});

cancelBtn?.addEventListener("click", () => {
  resetEditState();
});

saveBtn?.addEventListener("click", async () => {
  if (!currentUser) return;
  clearAllErrors();

  if (await isBlockedAccount()) {
    setError("settings-form-error", BLOCKED_ACTION_MESSAGE);
    return;
  }

  const newUsername = usernameInput.value.trim();
  const newLocation = locationSearchInput.value.trim();

  if (!newUsername) {
    setError("settings-username-error", "Username cannot be empty.");
    return;
  }

  saveBtn.disabled = true;
  if (cancelBtn) cancelBtn.disabled = true;
  if (changeAvatarBtn) changeAvatarBtn.disabled = true;
  saveBtn.textContent = "Saving...";

  try {
    let avatarUrlToSave = currentProfile?.avatar_url || null;

    if (pendingAvatarFile) {
      const ext =
        (pendingAvatarFile.name.split(".").pop() || "png")
          .toLowerCase()
          .replace(/[^a-z0-9]/g, "") || "png";
      const path = `${currentUser.id}/${Date.now()}.${ext}`;

      const { error: uploadError } = await supabaseClient.storage
        .from(AVATAR_BUCKET)
        .upload(path, pendingAvatarFile, { contentType: pendingAvatarFile.type, upsert: true });

      if (uploadError) throw uploadError;

      const { data: { publicUrl } } = supabaseClient.storage
        .from(AVATAR_BUCKET)
        .getPublicUrl(path);

      avatarUrlToSave = publicUrl;
    }

    const { error: updateProfileError } = await supabaseClient
      .from("user_profiles")
      .update({
        username: newUsername,
        location: newLocation,
        avatar_url: avatarUrlToSave,
      })
      .eq("id", currentUser.id);

    if (updateProfileError) throw updateProfileError;

    if (pendingAvatarPreviewUrl) {
      URL.revokeObjectURL(pendingAvatarPreviewUrl);
      pendingAvatarPreviewUrl = "";
    }
    pendingAvatarFile = null;

    window.location.reload();
  } catch (err) {
    setError("settings-form-error", err.message || "Failed to update settings.");
    saveBtn.disabled = false;
    if (cancelBtn) cancelBtn.disabled = false;
    if (changeAvatarBtn) changeAvatarBtn.disabled = false;
    saveBtn.textContent = "Save Changes";
  }
});

changeAvatarBtn?.addEventListener("click", () => avatarFileInput?.click());

avatarFileInput?.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (!file || !currentUser) return;
  clearAllErrors();

  if (pendingAvatarPreviewUrl) {
    URL.revokeObjectURL(pendingAvatarPreviewUrl);
    pendingAvatarPreviewUrl = "";
  }

  pendingAvatarFile = file;
  pendingAvatarPreviewUrl = URL.createObjectURL(file);

  const activeUsername = usernameInput?.value.trim() || currentProfile?.username || "User";
  showConfirmedAvatar(pendingAvatarPreviewUrl, activeUsername);
  showActionButtons();
});

changePasswordBtn?.addEventListener("click", () => {
  window.location.href = RESET_PASSWORD_URL;
});

signOutBtn?.addEventListener("click", async () => {
  await supabaseClient.auth.signOut();
  window.location.replace(LOGIN_URL);
});

deleteAccountBtn?.addEventListener("click", async () => {
  if (!currentUser) return;

  if (await isBlockedAccount()) {
    resetDeleteConfirmation();
    setError("settings-form-error", BLOCKED_ACTION_MESSAGE);
    return;
  }

  if (!isDeleteArmed) {
    armDeleteConfirmation();
    return;
  }

  resetDeleteConfirmation();
  deleteAccountBtn.disabled = true;
  deleteAccountBtn.textContent = "Deleting...";

  try {
    const { data, error } = await supabaseClient.functions.invoke("delete-account");
    if (error || data?.error) {
      throw new Error(error?.message || data?.error || "Failed to delete account.");
    }

    await supabaseClient.auth.signOut();
    window.location.replace(LOGIN_URL);
  } catch (err) {
    deleteAccountBtn.disabled = false;
    setError("settings-form-error", err.message || "Failed to delete account.");
  }
});

loadSettingsPage();