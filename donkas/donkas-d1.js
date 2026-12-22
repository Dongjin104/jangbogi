// donkas-d1.js (Cloudflare Workers + D1 이관 정리본)
const WORKER_API_BASE = "https://booking-api.dongjin3808.workers.dev";

const DONKATSU_KAKAO_JS_KEY = "db06049bca3d739bbf1d8d9d0cad1b5b";
window.KAKAO_JS_KEY = DONKATSU_KAKAO_JS_KEY;
window.DONKATSU_KAKAO_JS_KEY = DONKATSU_KAKAO_JS_KEY;
window.WORKER_API_BASE = WORKER_API_BASE;

const ACTIVE_RESERVATION_STATUSES = new Set([
  "미확인",
  "확인",
  "대기",
  "접수",
  "조리중",
  "준비완료"
]);

// 읽기/쓰기/트래픽 최적화 상수
const SETTINGS_CACHE_TTL_MS = 20000;        // 설정 캐시 유효시간 (20초)
const RESERVATION_POLL_INTERVAL_MS = 12000; // 내 예약 상태 체크 주기 (12초)

let __lastSettingsFetchAt = 0;
let __inflightSettingsPromise = null;
let __inflightCustomerSyncPromise = null;
let __reservationPollTimer = null;
let __lastRenderedCustomerSig = "";

function buildApiUrl(path, params = null) {
  const base = String(WORKER_API_BASE || "").replace(/\/+$/, "");
  const cleanPath = String(path || "").startsWith("/") ? path : `/${path}`;
  const url = new URL(`${base}${cleanPath}`);
  if (params && typeof params === "object") {
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && String(v).trim() !== "") {
        url.searchParams.set(k, String(v).trim());
      }
    });
  }
  return url.toString();
}

async function apiRequest(path, options = {}) {
  const { method = "GET", query: qParams = null, body = null, headers = {} } = options;
  const reqHeaders = { ...headers };
  if (body !== null && body !== undefined && !reqHeaders["Content-Type"]) {
    reqHeaders["Content-Type"] = "application/json; charset=utf-8";
  }

  const res = await fetch(buildApiUrl(path, qParams), {
    method,
    headers: reqHeaders,
    body: body !== null && body !== undefined ? JSON.stringify(body) : undefined,
    cache: method === "GET" ? "default" : "no-store"
  });

  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : {};
  } catch (_) {
    json = { ok: false, error: text || "Invalid JSON response" };
  }

  if (!res.ok || json.ok === false) {
    const errMsg = json.error || `HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  return json;
}

function safeJsonParse(raw, fallback) {
  if (Array.isArray(raw) || (raw && typeof raw === "object")) return raw;
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw);
  } catch (_) {
    return fallback;
  }
}

function normalizeSettingsRow(row) {
  if (!row || typeof row !== "object") return {};
  const menuListParsed = safeJsonParse(row.menu_list_json ?? row.menuList, []);
  const sauceListParsed = safeJsonParse(row.sauce_list_json ?? row.sauceList, []);
  const fortuneListParsed = safeJsonParse(row.fortune_list_json ?? row.fortuneList, []);
  const eventMenuListParsed = safeJsonParse(
    row.event_menu_list_json ?? row.eventMenuList,
    ["돈까스 1개", "새우까스 1개", "안심까스 1개"]
  );
  const menuImageDocIdsParsed = safeJsonParse(
    row.menu_image_doc_ids_json ?? row.menuImageDocIds ?? row.menu_image_doc_ids,
    {}
  );
  const menuImagesParsed = safeJsonParse(
    row.menu_images_json ?? row.menuImages ?? row.menu_images,
    {}
  );

  return {
    ...row,
    isClosed: Boolean(row.is_closed ?? row.isClosed),
    isBlocked: Boolean(row.is_blocked ?? row.isBlocked),
    blockMessage: String(row.block_message ?? row.blockMessage ?? ""),
    openDateTime: String(row.open_datetime ?? row.openDateTime ?? ""),
    openHour: Number(row.open_hour ?? row.openHour ?? 9),
    openMin: Number(row.open_min ?? row.openMin ?? 0),
    closeHour: Number(row.close_hour ?? row.closeHour ?? 18),
    closeMin: Number(row.close_min ?? row.closeMin ?? 30),
    pickupStartHour: Number(row.pickup_start_hour ?? row.pickupStartHour ?? 15),
    pickupStartMin: Number(row.pickup_start_min ?? row.pickupStartMin ?? 0),
    pickupCloseHour: Number(row.pickup_close_hour ?? row.pickupCloseHour ?? 20),
    pickupCloseMin: Number(row.pickup_close_min ?? row.pickupCloseMin ?? 0),
    prepMinutes: Number(row.prep_minutes ?? row.prepMinutes ?? 0),
    menuList: Array.isArray(menuListParsed) ? menuListParsed : [],
    sauceList: Array.isArray(sauceListParsed) ? sauceListParsed : [],
    fortuneList: Array.isArray(fortuneListParsed) ? fortuneListParsed : [],
    eventMenuList: Array.isArray(eventMenuListParsed)
      ? eventMenuListParsed
      : ["돈까스 1개", "새우까스 1개", "안심까스 1개"],
    menuImageDocIds:
      menuImageDocIdsParsed && typeof menuImageDocIdsParsed === "object" && !Array.isArray(menuImageDocIdsParsed)
        ? menuImageDocIdsParsed
        : {},
    menuImages:
      menuImagesParsed && typeof menuImagesParsed === "object" && !Array.isArray(menuImagesParsed)
        ? menuImagesParsed
        : {},
    updatedAt: row.updated_at ?? row.updatedAt ?? ""
  };
}

function normalizeReservationRow(r) {
  if (!r || typeof r !== "object") return null;
  return {
    ...r,
    id: String(r.id || r.docId || ""),
    docId: String(r.id || r.docId || ""),
    rowIndex: String(r.id || r.docId || ""),
    nickname: String(r.nickname || ""),
    clientId: String(r.client_id ?? r.clientId ?? ""),
    kakaoId: String(r.kakao_id ?? r.kakaoId ?? ""),
    kakaoNickname: String(r.kakao_nickname ?? r.kakaoNickname ?? ""),
    phone4: String(r.phone4 || ""),
    cookType: String(r.cook_type ?? r.cookType ?? "🍗 튀겨서 포장"),
    menu: String(r.menu_summary ?? r.menu ?? ""),
    sauce: String(r.sauce || "없음"),
    pickupTime: String(r.pickup_time ?? r.pickupTime ?? ""),
    totalPrice: String(r.total_price ?? r.totalPrice ?? "0원"),
    status: String(r.status || "미확인").trim(),
    eventPrize: String(r.event_prize ?? r.eventPrize ?? ""),
    createdAt: r.created_at ?? r.createdAt ?? "",
    updatedAt: r.updated_at ?? r.updatedAt ?? ""
  };
}

function escapeHtml(str) {
  return String(str === null || str === undefined ? "" : str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function purgeLegacyAdminKeyLocalStorage() {
  try {
    if (window.localStorage) {
      window.localStorage.removeItem("donkatsuAdminKey");
    }
  } catch (_) {}
}

function getAdminApiKeyValue() {
  purgeLegacyAdminKeyLocalStorage();
  try {
    const sessionKey =
      (window.sessionStorage && window.sessionStorage.getItem("donkatsuAdminKey")) || "";
    if (sessionKey) return String(sessionKey).trim();
  } catch (_) {}
  return "";
}

function setAdminApiKeyValue(val) {
  const clean = String(val || "").trim();
  purgeLegacyAdminKeyLocalStorage();
  try {
    if (window.sessionStorage) {
      if (clean) window.sessionStorage.setItem("donkatsuAdminKey", clean);
      else window.sessionStorage.removeItem("donkatsuAdminKey");
    }
  } catch (_) {}
}

purgeLegacyAdminKeyLocalStorage();
window.getAdminApiKeyValue = getAdminApiKeyValue;
window.setAdminApiKeyValue = setAdminApiKeyValue;
window.purgeLegacyAdminKeyLocalStorage = purgeLegacyAdminKeyLocalStorage;

let TripleStorage = window.TripleStorage || {
  dbName: "DonkatsuBackupDB",
  storeName: "backupStore",
  setCookie: function (name, value, days = 365) {
    try {
      const date = new Date();
      date.setTime(date.getTime() + days * 24 * 60 * 60 * 1000);
      document.cookie = `${name}=${encodeURIComponent(value)};expires=${date.toUTCString()};path=/;SameSite=Lax`;
    } catch (_) {}
  },
  getCookie: function (name) {
    try {
      const nameEQ = name + "=";
      const ca = document.cookie.split(";");
      for (let i = 0; i < ca.length; i++) {
        let c = ca[i];
        while (c.charAt(0) === " ") c = c.substring(1, c.length);
        if (c.indexOf(nameEQ) === 0) return decodeURIComponent(c.substring(nameEQ.length, c.length));
      }
    } catch (_) {}
    return null;
  },
  openDB: function () {
    return new Promise((resolve) => {
      if (!window.indexedDB) return resolve(null);
      try {
        const request = indexedDB.open(this.dbName, 1);
        request.onupgradeneeded = (e) => {
          const dbConn = e.target.result;
          if (!dbConn.objectStoreNames.contains(this.storeName)) {
            dbConn.createObjectStore(this.storeName);
          }
        };
        request.onsuccess = (e) => resolve(e.target.result);
        request.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
  },
  setIDB: async function (key, value) {
    try {
      const dbConn = await this.openDB();
      if (!dbConn) return;
      const tx = dbConn.transaction(this.storeName, "readwrite");
      tx.objectStore(this.storeName).put(value, key);
    } catch (_) {}
  },
  getIDB: async function (key) {
    try {
      const dbConn = await this.openDB();
      if (!dbConn) return null;
      return new Promise((resolve) => {
        const tx = dbConn.transaction(this.storeName, "readonly");
        const req = tx.objectStore(this.storeName).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    } catch (_) {
      return null;
    }
  },
  getItem: function (key) {
    try {
      const lsVal = localStorage.getItem(key);
      if (lsVal !== null && lsVal !== undefined) return lsVal;
    } catch (_) {}
    return this.getCookie(key);
  },
  save: function (key, value) {
    if (value === null || value === undefined) return;
    try { localStorage.setItem(key, value); } catch (_) {}
    this.setCookie(key, value);
    this.setIDB(key, value);
  },
  load: async function (key) {
    let val = null;
    try { val = localStorage.getItem(key); } catch (_) {}
    if (val) {
      this.setCookie(key, val);
      this.setIDB(key, val);
      return val;
    }
    val = this.getCookie(key);
    if (val) {
      try { localStorage.setItem(key, val); } catch (_) {}
      this.setIDB(key, val);
      return val;
    }
    val = await this.getIDB(key);
    if (val) {
      try { localStorage.setItem(key, val); } catch (_) {}
      this.setCookie(key, val);
      return val;
    }
    return null;
  }
};

let clientId = "";
let serverMaintenanceCode = "";
let serverSecretCode = "";

let menuList = [];
let sauceList = [];
let orderItems = {};
let sauceItems = {};
let editOrderItems = {};
let editSauceItems = {};
let originalReservedItems = {};
let originalReservedSauceItems = {};
let editAlreadyReserved = false;
let editOriginalPickupTime = "";
let editGraceWarnedOnce = false;

let globalPickupStartHour = 15;
let globalPickupStartMin = 0;
let globalPickupCloseHour = 20;
let globalPickupCloseMin = 0;

let globalPrepMinutes = 0;
let globalOpenHour = 13;
let globalOpenMin = 0;
let globalCloseHour = 18;
let globalCloseMin = 30;
let globalNextOpenDateTime = "";
let globalFortuneEnabled = true;
let currentFoundRowIndex = null;
let currentReservationDocId = null;
let cachedEventMenuList = ["돈까스 1개", "새우까스 1개", "안심까스 1개"];
let globalUserNickname = "";

let globalFortuneList = [];
let globalPickupTimesList = [];

let pendingReduceAction = null;
let pendingOrderPayload = null;
let pendingSecretGatePayload = null;
let pendingSecretGateIsQuick = false;

let isSubmitting = false;
let isQuickSubmitting = false;
let isUpdatingReservation = false;
let userDismissedCompletedNotice = false;

let userInteractedWithForm = false;
let lastLiveSnapshotSignature = "";

let currentRenderedStatus = null;
let localOptimisticLockUntil = 0;

let KakaoAuthManager = window.KakaoAuthManager || {
  session: { kakaoId: "", kakaoNickname: "", phone4: "", identifier: "" },
  normalizeId: function (raw) {
    if (raw === null || raw === undefined) return "";
    let s = String(raw).trim();
    if (!s) return "";
    if (s.startsWith("kakao_")) s = s.slice(6).trim();
    return s;
  },
  formatClientId: function (raw) {
    const norm = this.normalizeId(raw);
    if (!norm) return "";
    return /^\d+$/.test(norm) ? "kakao_" + norm : norm;
  },
  buildIdentifier: function (rawNick, rawPhone4) {
    const p4 = String(rawPhone4 || "").replace(/[^0-9]/g, "").slice(-4);
    let nick = String(rawNick || "").trim();
    if (p4.length === 4) {
      while (nick.endsWith(p4 + p4)) {
        nick = nick.slice(0, -p4.length);
      }
      if (!nick) return p4;
      if (nick.endsWith(p4)) return nick;
      return nick + p4;
    }
    return nick;
  },
  readGongguUser: function () {
    try {
      if (window.__GONGGU_USER__ && typeof window.__GONGGU_USER__ === "object") {
        return window.__GONGGU_USER__;
      }
    } catch (_) {}
    try {
      const ssRaw = sessionStorage.getItem("jangbogi_shared_user_v1");
      if (ssRaw) {
        const parsedSs = JSON.parse(ssRaw);
        if (parsedSs && typeof parsedSs === "object") return parsedSs;
      }
    } catch (_) {}
    try {
      const raw = localStorage.getItem("gonggu_user");
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  },
  saveSession: function (data) {
    const normId = this.normalizeId(
      data.kakaoId !== undefined ? data.kakaoId : this.session.kakaoId
    );
    const p4 =
      data.phone4 !== undefined
        ? String(data.phone4).replace(/[^0-9]/g, "").slice(-4)
        : this.session.phone4;
    const rawNick =
      data.kakaoNickname !== undefined
        ? String(data.kakaoNickname).trim()
        : this.session.kakaoNickname;
    const kNick =
      p4.length === 4 && rawNick.endsWith(p4) && rawNick.length > 4
        ? rawNick.slice(0, -4).trim()
        : rawNick;
    const ident = this.buildIdentifier(
      data.identifier !== undefined ? data.identifier : (kNick || this.session.identifier),
      p4
    );

    this.session = {
      kakaoId: normId,
      kakaoNickname: kNick,
      phone4: p4,
      identifier: ident
    };
    if (normId) {
      TripleStorage.save("donkatsu_kakao_id", normId);
      TripleStorage.save("donkatsu_client_id", this.formatClientId(normId));
    }
    if (kNick) TripleStorage.save("donkatsu_kakao_nick", kNick);
    if (p4) TripleStorage.save("donkatsu_phone4", p4);
    if (ident) {
      TripleStorage.save("savedNickname", ident);
      globalUserNickname = ident;
    }
    syncNicknameUI();
    return this.session;
  },
  async restoreSession() {
    // 1순위: 공동구매 로그인 세션(gonggu_user / jangbogi_shared_user_v1)을 항상 최우선으로 동기화
    const gongguUser = this.readGongguUser();
    if (gongguUser) {
      const rawId = gongguUser.kakaoId || gongguUser.id || "";
      const phoneDigits = String(gongguUser.phone || gongguUser.phone4 || "").replace(/[^0-9]/g, "");
      const p4FromGonggu = phoneDigits.slice(-4);
      const rawName = String(gongguUser.name || "").trim();
      const baseNick =
        String(gongguUser.kakaoNickname || gongguUser.nickname || "").trim() ||
        (p4FromGonggu.length === 4 && rawName.endsWith(p4FromGonggu) && rawName.length > 4
          ? rawName.slice(0, -4).trim()
          : rawName) ||
        "공동구매회원";
      const identFromGonggu =
        this.buildIdentifier(gongguUser.identifier || rawName || baseNick, p4FromGonggu) ||
        baseNick;

      return this.saveSession({
        kakaoId: rawId,
        kakaoNickname: baseNick,
        phone4: p4FromGonggu,
        identifier: identFromGonggu
      });
    }

    // 공동구매에서 로그아웃된 상태면 예전 돈가스 세션도 비움
    this.clearLocalSessionOnly();
    globalUserNickname = "";
    syncNicknameUI();
    return this.session;
  },
  clearLocalSessionOnly: function () {
    this.session = { kakaoId: "", kakaoNickname: "", phone4: "", identifier: "" };
  },
  ensureSDKLoaded: function () {
    return Promise.resolve(false);
  },
  authorizeViaKakao: function () {
    return Promise.reject(new Error("카카오 로그인 모듈이 준비되지 않았습니다."));
  }
};

function getEffectiveClientId(sess) {
  const activeAuth = window.KakaoAuthManager || KakaoAuthManager;
  const s = sess || (activeAuth && activeAuth.session) || {};
  if (clientId) return clientId;
  if (s && s.kakaoId && typeof activeAuth.formatClientId === "function") {
    return activeAuth.formatClientId(s.kakaoId);
  }
  return s && s.kakaoId ? String(s.kakaoId).trim() : "";
}

const MENU_IMAGES_CACHE_TTL_MS = 5 * 60 * 1000;
let __lastMenuImagesFetchAt = 0;
let __lastMenuImagesSettingsSig = "";
let __inflightMenuImagesPromise = null;

function extractMenuImageUrls(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((u) => String(u || "").trim()).filter(Boolean);
  }
  const s = String(raw).trim();
  if (!s) return [];
  // base64 데이터 URI 안의 쉼표는 자르지 않음
  if (s.startsWith("data:image/")) return [s];
  return s.split(",").map((u) => u.trim()).filter(Boolean);
}

function getMenuImagesSettingsSig(settingsObj) {
  const s = settingsObj && typeof settingsObj === "object" ? settingsObj : {};
  let docIdsStr = "";
  let legacyStr = "";
  try { docIdsStr = JSON.stringify(s.menuImageDocIds || {}); } catch (_) {}
  try { legacyStr = JSON.stringify(s.menuImages || {}); } catch (_) {}
  return `${String(s.updatedAt || "")}|${docIdsStr}|${legacyStr}`;
}

function getMenuPhotoList(item) {
  if (!item || typeof item !== "object") return [];
  const baseUrls = extractMenuImageUrls(
    item.image || item.img || item.imageUrl || item.photo || ""
  );
  const keys = Array.from(
    new Set(
      [item.name, item.menuName, item.shortName, item.title]
        .map((v) => String(v || "").trim())
        .filter(Boolean)
    )
  );
  const mapObj =
    window.donkasMenuImages && typeof window.donkasMenuImages === "object"
      ? window.donkasMenuImages
      : {};
  const mappedUrls = [];
  keys.forEach((k) => {
    const arr = mapObj[k];
    if (Array.isArray(arr)) {
      arr.forEach((u) => {
        const clean = String(u || "").trim();
        if (clean) mappedUrls.push(clean);
      });
    }
  });
  return Array.from(new Set([...baseUrls, ...mappedUrls]));
}

function buildMenuImagesMap(rows, settingsObj) {
  const groupedItems = {};
  const cleanRows = (Array.isArray(rows) ? rows : [])
    .map((d) => ({
      docId: String(d?.id || d?.docId || d?._id || ""),
      menuName: String(d?.menuName ?? d?.menu_name ?? "").trim(),
      src: String(d?.imageData ?? d?.image_data ?? d?.url ?? "").trim(),
      createdAt: String(d?.createdAt ?? d?.created_at ?? "")
    }))
    .filter((x) => x.menuName && x.src);

  cleanRows.sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  cleanRows.forEach((entry) => {
    if (!groupedItems[entry.menuName]) groupedItems[entry.menuName] = [];
    groupedItems[entry.menuName].push(entry);
  });

  const s = settingsObj && typeof settingsObj === "object" ? settingsObj : {};
  const docIdOrderMap =
    s.menuImageDocIds && typeof s.menuImageDocIds === "object" && !Array.isArray(s.menuImageDocIds)
      ? s.menuImageDocIds
      : {};
  const menus = Array.isArray(s.menuList) ? s.menuList : (Array.isArray(menuList) ? menuList : []);

  Object.keys(groupedItems).forEach((mName) => {
    let orderArr = Array.isArray(docIdOrderMap[mName]) ? docIdOrderMap[mName].map(String) : [];
    if (orderArr.length === 0) {
      const matchedMenu = menus.find((m) => {
        if (!m || typeof m !== "object") return false;
        const cName = String(m.name || m.menuName || "").trim();
        const cShort = String(m.shortName || "").trim();
        return cName === mName || cShort === mName;
      });
      if (matchedMenu && Array.isArray(matchedMenu.imageIds)) {
        orderArr = matchedMenu.imageIds.map(String);
      }
    }
    if (orderArr.length > 0) {
      groupedItems[mName].sort((a, b) => {
        const ia = orderArr.indexOf(a.docId);
        const ib = orderArr.indexOf(b.docId);
        if (ia === -1 && ib === -1) return 0;
        if (ia === -1) return 1;
        if (ib === -1) return -1;
        return ia - ib;
      });
    }
  });

  const finalMap = {};
  Object.keys(groupedItems).forEach((mName) => {
    finalMap[mName] = groupedItems[mName].map((x) => x.src);
  });

  const legacyMap =
    s.menuImages && typeof s.menuImages === "object" && !Array.isArray(s.menuImages)
      ? s.menuImages
      : {};
  Object.keys(legacyMap).forEach((mName) => {
    const legacyUrls = extractMenuImageUrls(legacyMap[mName]);
    if (legacyUrls.length === 0) return;
    finalMap[mName] = Array.from(new Set([...(finalMap[mName] || []), ...legacyUrls]));
  });

  return finalMap;
}

async function fetchDonkasMenuImages(forceRefresh = false, settingsObj = null) {
  const s = settingsObj || (typeof loadSettingsCache === "function" ? loadSettingsCache() : null) || {};
  const sig = getMenuImagesSettingsSig(s);
  const now = Date.now();
  const isLoaded = __lastMenuImagesFetchAt > 0;
  const isFresh = isLoaded && (now - __lastMenuImagesFetchAt) < MENU_IMAGES_CACHE_TTL_MS;
  const isSameSig = sig === __lastMenuImagesSettingsSig;

  if (!forceRefresh && isFresh && isSameSig) {
    return window.donkasMenuImages || {};
  }
  if (!forceRefresh && __inflightMenuImagesPromise && isSameSig) {
    return __inflightMenuImagesPromise;
  }

  __inflightMenuImagesPromise = (async () => {
    try {
      const data = await apiRequest("/api/menu-images", { method: "GET" });
      const rows = Array.isArray(data.images)
        ? data.images
        : Array.isArray(data.rows)
          ? data.rows
          : [];
      window.donkasMenuImages = buildMenuImagesMap(rows, s);
      __lastMenuImagesFetchAt = Date.now();
      __lastMenuImagesSettingsSig = sig;

      if (typeof renderMenuAndSauceCards === "function") {
        renderMenuAndSauceCards();
      }
      const editModalEl = document.getElementById("searchModal");
      const isEditModalOpen =
        editModalEl &&
        (editModalEl.classList.contains("active") ||
          window.getComputedStyle(editModalEl).display !== "none");
      if (isEditModalOpen && typeof renderEditMenuAndSauceCards === "function") {
        renderEditMenuAndSauceCards();
      }
      return window.donkasMenuImages;
    } catch (e) {
      console.warn("메뉴 사진 로드 실패:", e);
      return window.donkasMenuImages || {};
    } finally {
      __inflightMenuImagesPromise = null;
    }
  })();

  return __inflightMenuImagesPromise;
}

async function fetchDonkasSettingsDoc(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && now - __lastSettingsFetchAt < SETTINGS_CACHE_TTL_MS) {
    const cached = loadSettingsCache();
    if (cached && Object.keys(cached).length > 0) {
      void fetchDonkasMenuImages(false, cached);
      return cached;
    }
  }
  if (!forceRefresh && __inflightSettingsPromise) {
    return __inflightSettingsPromise;
  }

  __inflightSettingsPromise = (async () => {
    try {
      const data = await apiRequest("/api/settings", { method: "GET" });
      __lastSettingsFetchAt = Date.now();
      const normalized = normalizeSettingsRow(data.settings || {});
      if (Object.keys(normalized).length > 0) {
        if (Array.isArray(normalized.menuList)) menuList = normalized.menuList;
        if (Array.isArray(normalized.sauceList)) sauceList = normalized.sauceList;
        saveSettingsCache(normalized);
        void fetchDonkasMenuImages(false, normalized);
      }
      return normalized;
    } catch (e) {
      console.error("설정 로드 실패:", e);
      const cached = loadSettingsCache();
      if (cached && Object.keys(cached).length > 0) {
        void fetchDonkasMenuImages(false, cached);
      }
      return cached || {};
    } finally {
      __inflightSettingsPromise = null;
    }
  })();

  return __inflightSettingsPromise;
}

async function fetchActiveReservationForUser(sess, nickOverride = "") {
  const activeAuth = window.KakaoAuthManager || KakaoAuthManager;
  const s = sess || (activeAuth && activeAuth.session) || {};
  const effClientId = getEffectiveClientId(s);
  const rawKakaoId = s && s.kakaoId ? String(s.kakaoId).trim().replace(/^kakao_/, "") : "";
  const phone4 = s && s.phone4 ? String(s.phone4).replace(/[^0-9]/g, "").slice(-4) : "";

  const nickInputVal = (() => {
    try {
      const el = document.getElementById("nickname");
      return el && el.value ? String(el.value).trim() : "";
    } catch (_) {
      return "";
    }
  })();

  const nickCandidates = new Set(
    [nickOverride, s && s.identifier, s && s.kakaoNickname, globalUserNickname, nickInputVal]
      .map((v) => String(v || "").trim())
      .filter(Boolean)
  );

  const clientIdCandidates = new Set(
    [effClientId, rawKakaoId ? `kakao_${rawKakaoId}` : "", rawKakaoId]
      .map((v) => String(v || "").trim())
      .filter(Boolean)
  );

  const kakaoIdCandidates = new Set(
    [rawKakaoId]
      .map((v) => String(v || "").trim().replace(/^kakao_/, ""))
      .filter(Boolean)
  );

  const phone4Candidates = new Set(
    [phone4]
      .map((v) => String(v || "").replace(/[^0-9]/g, "").slice(-4))
      .filter(Boolean)
  );

  if (
    nickCandidates.size === 0 &&
    clientIdCandidates.size === 0 &&
    kakaoIdCandidates.size === 0 &&
    phone4Candidates.size === 0
  ) {
    return { result: "not_found" };
  }

  const matchesUser = (r) => {
    const rClientId = String(r.clientId || "").trim();
    const rKakaoId = String(r.kakaoId || "").trim().replace(/^kakao_/, "");
    const rPhone4 = String(r.phone4 || "").replace(/[^0-9]/g, "").slice(-4);
    const rNick = String(r.nickname || "").trim();

    if (rClientId && clientIdCandidates.has(rClientId)) return true;
    if (rKakaoId && kakaoIdCandidates.has(rKakaoId)) return true;
    if (rClientId && [...kakaoIdCandidates].some((kid) => rClientId === `kakao_${kid}`)) return true;
    if (rNick && nickCandidates.has(rNick)) return true;
    if (!rKakaoId && rPhone4 && phone4Candidates.has(rPhone4)) return true;
    return false;
  };

  try {
    let rawRows = [];

    if (effClientId) {
      const respByClient = await apiRequest("/api/reservations", {
        method: "GET",
        query: { client_id: effClientId }
      });
      if (Array.isArray(respByClient.reservations)) {
        rawRows = respByClient.reservations;
      }
    }

    if (rawRows.length === 0 && phone4) {
      const respByPhone = await apiRequest("/api/reservations", {
        method: "GET",
        query: { phone4 }
      });
      if (Array.isArray(respByPhone.reservations)) {
        rawRows = respByPhone.reservations;
      }
    }

    const matchedRows = rawRows
      .map(normalizeReservationRow)
      .filter(Boolean)
      .filter(matchesUser);

    if (matchedRows.length === 0) {
      return { result: "not_found" };
    }

    matchedRows.sort((a, b) => {
      const ta = Date.parse(a.updatedAt || a.createdAt || 0) || 0;
      const tb = Date.parse(b.updatedAt || b.createdAt || 0) || 0;
      return tb - ta;
    });

    const activeRow = matchedRows.find((r) =>
      ACTIVE_RESERVATION_STATUSES.has(String(r.status || "미확인").trim())
    );
    const chosen = activeRow || matchedRows[0];
    const primaryNick = [...nickCandidates][0] || chosen.nickname || "";

    return {
      result: "found",
      docId: chosen.id,
      rowIndex: chosen.id,
      nickname: chosen.nickname || primaryNick,
      cookType: chosen.cookType || "🍗 튀겨서 포장",
      menu: chosen.menu || "",
      sauce: chosen.sauce || "없음",
      pickupTime: chosen.pickupTime || "",
      totalPrice: chosen.totalPrice || "0원",
      status: chosen.status || "미확인",
      eventPrize: chosen.eventPrize || ""
    };
  } catch (_) {
    return { result: "not_found" };
  }
}

function stopReservationPolling() {
  if (__reservationPollTimer) {
    clearInterval(__reservationPollTimer);
    __reservationPollTimer = null;
  }
}

function stopFirestoreListeners() {
  stopReservationPolling();
}

function stopOrderStatusPolling() {
  stopReservationPolling();
}

function stopLiveCustomerSync() {
  stopReservationPolling();
}

function startLiveCustomerSync() {
  stopReservationPolling();
  __reservationPollTimer = setInterval(() => {
    if (document.hidden || isSubmitting || isQuickSubmitting || isUpdatingReservation) return;
    if (Date.now() < localOptimisticLockUntil) return;
    syncCustomerScreenWithSheet(false);
  }, RESERVATION_POLL_INTERVAL_MS);
}

function startOrderStatusPolling() {
  startLiveCustomerSync();
}

function buildCustomerStateSignature(settingsData, resData) {
  const sPart = settingsData
    ? `${Boolean(settingsData.isClosed)}|${Boolean(settingsData.isBlocked)}|${settingsData.prepMinutes}|${settingsData.updatedAt || ""}`
    : "";
  const rPart = resData && resData.result === "found"
    ? `${resData.docId}|${resData.status}|${resData.menu}|${resData.sauce}|${resData.pickupTime}|${resData.totalPrice}|${resData.eventPrize}`
    : "not_found";
  return `${sPart}::${rPart}`;
}

async function syncCustomerScreenWithSheet(forceApply = false) {
  if (!forceApply && (document.hidden || isSubmitting || isQuickSubmitting || isUpdatingReservation)) {
    return;
  }
  if (!forceApply && isPageSkeletonLoadingActive()) return;
  if (!forceApply && Date.now() < localOptimisticLockUntil) return;
  if (__inflightCustomerSyncPromise && !forceApply) return __inflightCustomerSyncPromise;

  __inflightCustomerSyncPromise = (async () => {
    try {
      const activeAuth = window.KakaoAuthManager || KakaoAuthManager;
      const sess = activeAuth && activeAuth.session ? activeAuth.session : {};
      if (!sess || !sess.kakaoId) return;
      if (enforcePhone4GateIfNeeded(sess)) return;

      const settingsData = await fetchDonkasSettingsDoc(forceApply);
      if (Object.keys(settingsData).length > 0) {
        saveSettingsCache(settingsData);
        applySettingsObject(settingsData);
        if (settingsData.isBlocked) return;
      }

      const isAdminTest = (() => {
        try {
          return sessionStorage.getItem("isAdminTestMode") === "true";
        } catch (_) {
          return false;
        }
      })();

      const isClosedNow =
        Boolean(settingsData.isClosed) ||
        isOutsideReservationHoursNow() ||
        (typeof checkClosedStatus === "function" && checkClosedStatus());

      if (isClosedNow && !isAdminTest) {
        if (typeof setLoadingSkeletonVisible === "function") setLoadingSkeletonVisible(false);
        showNotOperatingNotice();
        startLiveCustomerSync();
        return;
      }

      const resData = await fetchActiveReservationForUser(sess);
      const sig = buildCustomerStateSignature(settingsData, resData);
      if (!forceApply && sig === __lastRenderedCustomerSig && !isOrderFormEditingActive()) {
        setLoadingSkeletonVisible(false);
        return;
      }
      __lastRenderedCustomerSig = sig;

      if (resData && resData.result === "found") {
        currentReservationDocId = resData.docId || resData.rowIndex || currentReservationDocId;
        window.__latestActiveDonkasReservation = resData;

        if (String(resData.status || "").trim() === "완료") {
          clearReservedSessionLock();
          const dismissed =
            userDismissedCompletedNotice ||
            sessionStorage.getItem("donkatsu_dismissed_completed_v1") === "true";
          if (!dismissed && !isOrderFormEditingActive()) {
            saveCustomerStateCache({ type: "completed" });
            const pickupEl = document.getElementById("pickupCompletedNotice");
            if (pickupEl) pickupEl.style.display = "block";
            const alreadyEl = document.getElementById("alreadyOrderedNotice");
            if (alreadyEl) alreadyEl.style.display = "none";
            const orderFrm = document.getElementById("orderForm");
            if (orderFrm) orderFrm.style.display = "none";
          }
          setLoadingSkeletonVisible(false);
          return;
        }

        if (String(resData.status || "").trim() === "취소") {
          currentReservationDocId = null;
          window.__latestActiveDonkasReservation = null;
          clearReservedSessionLock();
          try {
            localStorage.removeItem("donkatsu_cached_customer_state_v2_kst");
          } catch (_) {}
          if (!isOrderFormEditingActive() && !window.isEditingReservation) {
            saveCustomerStateCache({ type: "new" });
            const alreadyEl = document.getElementById("alreadyOrderedNotice");
            if (alreadyEl) alreadyEl.style.display = "none";
            const orderFrm = document.getElementById("orderForm");
            if (orderFrm) {
              orderFrm.style.display = "block";
              if (typeof renderMenuAndSauceCards === "function") renderMenuAndSauceCards();
              if (typeof populateTimeSelect === "function") populateTimeSelect("pickupTime", "", false);
              if (typeof handleMainCookTypeChange === "function") handleMainCookTypeChange();
            }
          }
          setLoadingSkeletonVisible(false);
          return;
        }

        setReservedSessionLock({
          nickname: resData.nickname,
          pickupTime: resData.pickupTime,
          menu: resData.menu
        });
        saveCustomerStateCache({ type: "active_order", reservation: resData });
        if (isAlreadyOrderedScreenVisible() || !isOrderFormEditingActive()) {
          renderActiveReservationNotice(resData);
        }
      } else {
        window.__latestActiveDonkasReservation = null;
        clearReservedSessionLock();
        if (!isOrderFormEditingActive() && !window.isEditingReservation) {
          saveCustomerStateCache({ type: "new" });
          const alreadyEl = document.getElementById("alreadyOrderedNotice");
          if (alreadyEl) alreadyEl.style.display = "none";
          const orderFrm = document.getElementById("orderForm");
          if (orderFrm) {
            orderFrm.style.display = "block";
            if (typeof renderMenuAndSauceCards === "function") renderMenuAndSauceCards();
            if (typeof populateTimeSelect === "function") populateTimeSelect("pickupTime", "", false);
            if (typeof handleMainCookTypeChange === "function") handleMainCookTypeChange();
          }
        }
        setLoadingSkeletonVisible(false);
      }
    } finally {
      __inflightCustomerSyncPromise = null;
    }
  })();

  return __inflightCustomerSyncPromise;
}

// 읽기/쓰기 절약을 위해 하트비트 비활성화
function sendHeartbeat() {
  return Promise.resolve();
}
function startHeartbeat() {}

async function submitOrderToServer(payload, isQuick = false) {
  const keptY = typeof captureScrollPos === "function" ? captureScrollPos() : 0;
  if (isQuick) isQuickSubmitting = true;
  else isSubmitting = true;

  const submitBtn = document.getElementById("submitBtn");
  const quickBtn = document.getElementById("quickSubmitBtn");
  if (submitBtn) submitBtn.disabled = true;
  if (quickBtn) quickBtn.disabled = true;

  const showRoulette = !!(payload && payload.secretCode && payload.secretCodeValid);
  if (showRoulette) {
    if (typeof showModal === "function") showModal("rouletteModal");
  } else {
    if (typeof showModal === "function") showModal("orderSubmittingModal");
  }

  let orderSucceeded = false;

  try {
    const activeAuth = window.KakaoAuthManager || KakaoAuthManager;
    const sess = activeAuth && activeAuth.session ? activeAuth.session : {};
    const effClientId = getEffectiveClientId(sess) || String(payload.clientId || "").trim();
    const nick = String(
      (payload && payload.nickname) || sess.identifier || globalUserNickname || ""
    ).trim();

    const settingsData = await fetchDonkasSettingsDoc(true);
    if (settingsData && settingsData.isBlocked) {
      if (showRoulette) hideModal("rouletteModal");
      else hideModal("orderSubmittingModal");
      if (typeof enforceBlockedOverlay === "function") {
        enforceBlockedOverlay(settingsData.blockMessage || "이용이 제한되었습니다.");
      }
      return;
    }

    const existingCheck = await fetchActiveReservationForUser(sess, nick);
    if (
      existingCheck &&
      existingCheck.result === "found" &&
      ACTIVE_RESERVATION_STATUSES.has(String(existingCheck.status || "").trim())
    ) {
      if (showRoulette) hideModal("rouletteModal");
      else hideModal("orderSubmittingModal");
      if (typeof setReservedSessionLock === "function") {
        setReservedSessionLock({ nickname: nick });
      }
      if (typeof showCustomAlert === "function") {
        showCustomAlert("중복 예약 안내", "이미 진행 중인 예약이 있습니다.");
      }
      await syncCustomerScreenWithSheet(true);
      return;
    }

    const parsedMenus = parseSummaryToMap(payload.menuSummary || "");
    const parsedSauces = parseSummaryToMap(payload.sauce || "");
    const nextMenus = Array.isArray(settingsData.menuList)
      ? settingsData.menuList.map((m) => Object.assign({}, m))
      : [];
    const nextSauces = Array.isArray(settingsData.sauceList)
      ? settingsData.sauceList.map((s) => Object.assign({}, s))
      : [];

    let stockAdjusted = false;
    for (const [mName, reqQty] of Object.entries(parsedMenus)) {
      const idx = nextMenus.findIndex(
        (m) => (m.shortName || m.name) === mName || m.name === mName
      );
      if (idx >= 0) {
        const item = nextMenus[idx];
        if (item.isSoldOut) {
          if (showRoulette) hideModal("rouletteModal");
          else hideModal("orderSubmittingModal");
          if (typeof showLuxurySoldOutModal === "function") {
            showLuxurySoldOutModal(item.name || mName);
          }
          return;
        }
        if (typeof item.stock === "number") {
          if (item.stock < reqQty) {
            if (showRoulette) hideModal("rouletteModal");
            else hideModal("orderSubmittingModal");
            if (typeof showLuxurySoldOutModal === "function") {
              showLuxurySoldOutModal(item.name || mName);
            }
            return;
          }
          item.stock -= reqQty;
          if (item.stock <= 0) item.isSoldOut = true;
          stockAdjusted = true;
        }
      }
    }

    for (const [sName, reqQty] of Object.entries(parsedSauces)) {
      const idx = nextSauces.findIndex(
        (s) => (s.shortName || s.name) === sName || s.name === sName
      );
      if (idx >= 0) {
        const sItem = nextSauces[idx];
        if (sItem.isSoldOut) {
          if (showRoulette) hideModal("rouletteModal");
          else hideModal("orderSubmittingModal");
          if (typeof showLuxurySoldOutModal === "function") {
            showLuxurySoldOutModal(sItem.name || sName);
          }
          return;
        }
        if (typeof sItem.stock === "number") {
          if (sItem.stock < reqQty) {
            if (showRoulette) hideModal("rouletteModal");
            else hideModal("orderSubmittingModal");
            if (typeof showLuxurySoldOutModal === "function") {
              showLuxurySoldOutModal(sItem.name || sName);
            }
            return;
          }
          sItem.stock -= reqQty;
          if (sItem.stock <= 0) sItem.isSoldOut = true;
          stockAdjusted = true;
        }
      }
    }

    // 실제 stock 숫자를 차감할 때만 /api/settings 쓰기 수행
    if (stockAdjusted) {
      await apiRequest("/api/settings", {
        method: "POST",
        body: {
          ...settingsData,
          menu_list: nextMenus,
          sauce_list: nextSauces
        }
      });
      __lastSettingsFetchAt = 0;
    }

    const createPayload = {
      nickname: nick,
      client_id: effClientId,
      kakao_id: String(payload.kakaoId || sess.kakaoId || "").trim(),
      kakao_nickname: String(payload.kakaoNickname || sess.kakaoNickname || "").trim(),
      phone4: String(payload.phone4 || sess.phone4 || "").trim(),
      cook_type: String(payload.cookType || "🍗 튀겨서 포장").trim(),
      menu_summary: String(payload.menuSummary || "").trim(),
      sauce: String(payload.sauce || "없음").trim() || "없음",
      pickup_time: String(payload.pickupTime || "").trim(),
      total_price: String(payload.totalPrice || "0원").trim(),
      status: "미확인",
      event_prize: showRoulette ? "선택대기" : ""
    };

    const created = await apiRequest("/api/reservations", {
      method: "POST",
      body: createPayload
    });

    if (showRoulette) hideModal("rouletteModal");
    else hideModal("orderSubmittingModal");

    orderSucceeded = true;
    const newId = created.id || `res_${Date.now()}`;
    currentReservationDocId = newId;
    currentFoundRowIndex = newId;

    const eventMenuList =
      Array.isArray(settingsData.eventMenuList) && settingsData.eventMenuList.length > 0
        ? settingsData.eventMenuList
        : cachedEventMenuList;

    try {
      const lastSummaryData = {
        nickname: nick,
        cookType: payload.cookType,
        menu: payload.menuSummary,
        sauce: payload.sauce,
        pickupTime: payload.pickupTime,
        totalPrice: payload.totalPrice
      };
      TripleStorage.save("lastOrderSummary", JSON.stringify(lastSummaryData));
      TripleStorage.save("savedNickname", nick);
      globalUserNickname = nick;
      lastLiveSnapshotSignature = "";
      __lastRenderedCustomerSig = "";
    } catch (_) {}

    if (typeof setReservedSessionLock === "function") {
      setReservedSessionLock({
        nickname: nick,
        pickupTime: payload.pickupTime,
        menu: payload.menuSummary
      });
    }

    const createdReservationObj = {
      result: "found",
      docId: newId,
      rowIndex: newId,
      nickname: nick,
      cookType: payload.cookType,
      menu: payload.menuSummary,
      sauce: payload.sauce,
      pickupTime: payload.pickupTime,
      totalPrice: payload.totalPrice,
      status: "미확인",
      eventPrize: createPayload.event_prize || ""
    };

    window.__latestActiveDonkasReservation = createdReservationObj;
    saveCustomerStateCache({ type: "active_order", reservation: createdReservationObj });
    renderActiveReservationNotice(createdReservationObj);

    localOptimisticLockUntil = Date.now() + 4000;
    cachedEventMenuList = eventMenuList;

    if (typeof hideModal === "function") {
      hideModal("successModal");
    }

    if (showRoulette) {
      if (typeof openEventWinModal === "function") {
        openEventWinModal(cachedEventMenuList);
      }
    } else {
      try {
        window.scrollTo({ top: 0, left: 0, behavior: "smooth" });
      } catch (_) {
        if (typeof preserveScrollPos === "function") preserveScrollPos(keptY);
      }
    }
  } catch (err) {
    console.error("submitOrderToServer error:", err);
    if (showRoulette) hideModal("rouletteModal");
    else hideModal("orderSubmittingModal");
    if (!orderSucceeded && typeof showCustomAlert === "function") {
      showCustomAlert("네트워크 오류", err?.message || "잠시 후 다시 시도해 주세요.");
    }
  } finally {
    if (isQuick) isQuickSubmitting = false;
    else isSubmitting = false;
    if (submitBtn) submitBtn.disabled = false;
    if (quickBtn) quickBtn.disabled = false;
  }
}

async function submitEventPrizeChoice() {
  const selected = document.querySelector('input[name="eventPrizeRadio"]:checked');
  const prize = selected ? selected.value : cachedEventMenuList[0];
  const activeAuth = window.KakaoAuthManager || KakaoAuthManager;
  const sess = activeAuth && activeAuth.session ? activeAuth.session : {};

  try {
    let targetDocId = currentReservationDocId || currentFoundRowIndex;
    if (!targetDocId) {
      const found = await fetchActiveReservationForUser(sess);
      if (found && found.docId) targetDocId = found.docId;
    }
    if (targetDocId) {
      await apiRequest(`/api/reservations/${encodeURIComponent(String(targetDocId))}`, {
        method: "PATCH",
        body: { event_prize: String(prize || "") }
      });
    }
  } catch (_) {}

  hideModal("eventWinModal");
  lastLiveSnapshotSignature = "";
  __lastRenderedCustomerSig = "";
  showModal("successModal");
  await syncCustomerScreenWithSheet(true);
}

async function openSearchModal() {
  const keptY = typeof captureScrollPos === "function" ? captureScrollPos() : 0;
  const latestRealtimeDoc =
    typeof window !== "undefined" && window.__latestActiveDonkasReservation
      ? window.__latestActiveDonkasReservation
      : null;

  const activeAuth =
    (typeof window !== "undefined" && window.KakaoAuthManager) ||
    (typeof KakaoAuthManager !== "undefined" ? KakaoAuthManager : null);
  const sess = activeAuth && activeAuth.session ? activeAuth.session : {};
  const effClientId =
    typeof getEffectiveClientId === "function" ? getEffectiveClientId(sess) : "";
  const nick = String(
    (latestRealtimeDoc && (latestRealtimeDoc.nickname || latestRealtimeDoc.customerName)) ||
      sess.identifier ||
      sess.kakaoNickname ||
      document.getElementById("nickname")?.value ||
      (typeof globalUserNickname !== "undefined" ? globalUserNickname : "") ||
      ""
  ).trim();

  if (!nick && !effClientId && !sess.kakaoId && !latestRealtimeDoc) {
    if (typeof showCustomAlert === "function") {
      showCustomAlert("알림", "회원 정보를 먼저 확인해 주세요.");
    }
    return;
  }

  if (typeof showModal === "function") showModal("searchModal");
  if (typeof preserveScrollPos === "function") preserveScrollPos(keptY);

  const loadingBox = document.getElementById("modalLoadingBox");
  const resultArea = document.getElementById("searchResultArea");
  const actionBtns = document.getElementById("searchModalActionBtns");
  if (loadingBox) loadingBox.style.display = "flex";
  if (resultArea) resultArea.style.display = "none";
  if (actionBtns) actionBtns.style.display = "none";

  try {
    const found = await fetchActiveReservationForUser(sess, nick);
    const settingsData = await fetchDonkasSettingsDoc(false);
    if (settingsData && Object.keys(settingsData).length > 0) {
      if (typeof saveSettingsCache === "function") saveSettingsCache(settingsData);
      if (typeof applySettingsObject === "function") applySettingsObject(settingsData);
    }

    if (loadingBox) loadingBox.style.display = "none";

    if (!found || found.result !== "found" || !found.docId) {
      if (typeof hideModal === "function") hideModal("searchModal");
      if (typeof showCustomAlert === "function") {
        showCustomAlert("예약 조회", "수정 가능한 예약 내역을 찾지 못했습니다.");
      }
      if (typeof preserveScrollPos === "function") preserveScrollPos(keptY);
      return;
    }

    const currentDocStatus = String(found.status || found.confirmStatus || "미확인").trim();
    currentRenderedStatus = currentDocStatus;
    if (typeof window !== "undefined") {
      window.__latestActiveDonkasReservation = Object.assign(
        {},
        window.__latestActiveDonkasReservation || {},
        found,
        { status: currentDocStatus }
      );
    }
    if (typeof renderActiveReservationNotice === "function") {
      renderActiveReservationNotice(found);
    }

    if (currentDocStatus === "확인") {
      if (typeof hideModal === "function") hideModal("searchModal");
      if (typeof showModal === "function") showModal("lockedModal");
      if (typeof preserveScrollPos === "function") preserveScrollPos(keptY);
      return;
    }

    if (typeof hideModal === "function") hideModal("lockedModal");
    currentReservationDocId = found.docId;
    currentFoundRowIndex = found.docId;
    editAlreadyReserved = true;
    editGraceWarnedOnce = false;

    const isRaw =
      String(found.cookType || "").includes("생고기") ||
      String(found.cookType || "").includes("비튀김");
    const editCook2 = document.getElementById("editCook2");
    const editCook1 = document.getElementById("editCook1");
    if (editCook2) editCook2.checked = isRaw;
    if (editCook1) editCook1.checked = !isRaw;

    const rawParsedMenus =
      typeof parseSummaryToMap === "function" ? parseSummaryToMap(found.menu || "") : {};
    editOrderItems = {};
    Object.keys(rawParsedMenus).forEach((k) => {
      const canon =
        typeof findCatalogCanonicalKey === "function" ? findCatalogCanonicalKey(k, false) : k;
      editOrderItems[canon] = (editOrderItems[canon] || 0) + rawParsedMenus[k];
    });

    const rawParsedSauces =
      typeof parseSummaryToMap === "function" ? parseSummaryToMap(found.sauce || "") : {};
    editSauceItems = {};
    Object.keys(rawParsedSauces).forEach((k) => {
      const canon =
        typeof findCatalogCanonicalKey === "function" ? findCatalogCanonicalKey(k, true) : k;
      editSauceItems[canon] = (editSauceItems[canon] || 0) + rawParsedSauces[k];
    });

    originalReservedItems = Object.assign({}, editOrderItems);
    originalReservedSauceItems = Object.assign({}, editSauceItems);

    const normalizedPrevTime =
      typeof normalizeKoreanTimeLabel === "function"
        ? normalizeKoreanTimeLabel(found.pickupTime || "")
        : String(found.pickupTime || "").trim();
    editOriginalPickupTime = normalizedPrevTime;

    if (typeof applyUnifiedCookGuideStrip === "function") {
      applyUnifiedCookGuideStrip(
        "editCookGuideStrip",
        "editCookGuideEyebrow",
        "editCookGuideText",
        "editCookGuideBtn",
        isRaw
      );
    }

    if (typeof renderEditMenuAndSauceCards === "function") {
      renderEditMenuAndSauceCards();
    }
    const resTimeEl = document.getElementById("resTime");
    if (resTimeEl) resTimeEl.innerText = normalizedPrevTime;

    if (typeof populateTimeSelect === "function") {
      populateTimeSelect("newPickupTime", normalizedPrevTime, true);
    }
    if (typeof updateLiveSummary === "function") {
      updateLiveSummary(
        editOrderItems,
        editSauceItems,
        "editSelectedSummary",
        "editTotalPrice"
      );
    }

    if (typeof setOriginalEditSnapshot === "function") {
      setOriginalEditSnapshot({
        cookType: isRaw ? "생고기/비튀김" : "튀김",
        pickupTime: normalizedPrevTime,
        totalPrice:
          typeof getCurrentEditTotalPrice === "function" ? getCurrentEditTotalPrice() : 0,
        items: editOrderItems,
        sauces: editSauceItems
      });
    }
    if (typeof refreshEditDiffCard === "function") {
      refreshEditDiffCard();
    }

    if (resultArea) resultArea.style.display = "block";
    if (actionBtns) actionBtns.style.display = "block";

    const editSel = document.getElementById("newPickupTime");
    if (editSel && editSel.value && typeof handleTimeChange === "function") {
      handleTimeChange(editSel, "editBusyInfoBox");
    }
    if (typeof preserveScrollPos === "function") preserveScrollPos(keptY);
  } catch (e) {
    console.error("openSearchModal error:", e);
    if (loadingBox) loadingBox.style.display = "none";
    if (typeof hideModal === "function") hideModal("searchModal");
    if (typeof showCustomAlert === "function") {
      showCustomAlert("조회 오류", "예약 정보를 불러오는 중 오류가 발생했습니다.");
    }
    if (typeof preserveScrollPos === "function") preserveScrollPos(keptY);
  }
}

window.openSearchModal = openSearchModal;

async function updateReservation() {
  if (isUpdatingReservation) return;
  const keptY = typeof captureScrollPos === "function" ? captureScrollPos() : window.scrollY || 0;

  const activeAuth =
    (typeof window !== "undefined" && window.KakaoAuthManager) ||
    (typeof KakaoAuthManager !== "undefined" ? KakaoAuthManager : null);
  const sess = activeAuth && activeAuth.session ? activeAuth.session : {};
  const nick = (
    sess.identifier ||
    document.getElementById("nickname")?.value ||
    (typeof globalUserNickname !== "undefined" ? globalUserNickname : "") ||
    ""
  ).trim();
  if (!nick && !sess.kakaoId) return;

  const menuParts = [];
  Object.keys(editOrderItems || {}).forEach((k) => {
    if ((editOrderItems[k] || 0) > 0) menuParts.push(`${k} ${editOrderItems[k]}개`);
  });
  if (menuParts.length === 0) {
    showCustomAlert("알림", "최소 1개 이상의 메뉴를 선택해 주세요!");
    return;
  }

  const sauceParts = [];
  Object.keys(editSauceItems || {}).forEach((k) => {
    if ((editSauceItems[k] || 0) > 0) sauceParts.push(`${k} ${editSauceItems[k]}개`);
  });
  const sauceSummary = sauceParts.length > 0 ? sauceParts.join(", ") : "없음";
  const menuSummary = menuParts.join(", ");

  const editSelectEl = document.getElementById("newPickupTime");
  const newTime = editSelectEl ? editSelectEl.value : "";
  const selectedOpt =
    editSelectEl && editSelectEl.selectedOptions ? editSelectEl.selectedOptions[0] : null;
  if (!newTime || (selectedOpt && (selectedOpt.disabled || selectedOpt.dataset.isPrep === "1"))) {
    if (typeof showPickupTimeInlineNotice === "function") {
      showPickupTimeInlineNotice(true);
    }
    return;
  }

  const cookEl = document.querySelector('input[name="editCookType"]:checked');
  const newCookType = cookEl ? cookEl.value : "🍗 튀겨서 포장";
  const totalPriceNum =
    typeof calculateCurrentTotalPrice === "function"
      ? calculateCurrentTotalPrice(editOrderItems, editSauceItems)
      : 0;
  const totalPriceStr = totalPriceNum.toLocaleString() + "원";

  isUpdatingReservation = true;
  const updateBtn = document.getElementById("updateBtn");
  if (updateBtn) updateBtn.disabled = true;
  if (typeof showModal === "function") showModal("updatingModal");

  try {
    const targetDocId = String(
      currentReservationDocId || currentFoundRowIndex || ""
    ).trim();
    if (!targetDocId) {
      if (typeof hideModal === "function") hideModal("updatingModal");
      showCustomAlert("수정 오류", "수정할 예약 내역을 찾지 못했습니다.");
      return;
    }

    const latestCheck = await fetchActiveReservationForUser(sess, nick);
    if (
      latestCheck &&
      latestCheck.result === "found" &&
      String(latestCheck.status || "").trim() === "확인"
    ) {
      if (typeof hideModal === "function") {
        hideModal("updatingModal");
        hideModal("searchModal");
        showModal("lockedModal");
      }
      await syncCustomerScreenWithSheet(true);
      return;
    }

    await apiRequest(`/api/reservations/${encodeURIComponent(targetDocId)}`, {
      method: "PATCH",
      body: {
        cook_type: newCookType,
        menu_summary: menuSummary,
        sauce: sauceSummary,
        pickup_time: newTime,
        total_price: totalPriceStr
      }
    });

    if (typeof hideModal === "function") hideModal("updatingModal");

    const updatedObj = {
      result: "found",
      docId: targetDocId,
      rowIndex: targetDocId,
      nickname: nick,
      cookType: newCookType,
      menu: menuSummary,
      sauce: sauceSummary,
      pickupTime: newTime,
      totalPrice: totalPriceStr,
      status: currentRenderedStatus || "미확인",
      eventPrize: document.getElementById("displayEventPrize")?.innerText || ""
    };

    window.__latestActiveDonkasReservation = updatedObj;
    saveCustomerStateCache({ type: "active_order", reservation: updatedObj });
    renderActiveReservationNotice(updatedObj);

    try {
      const alreadyEl = document.getElementById("alreadyOrderedNotice");
      if (alreadyEl) {
        const headings = alreadyEl.querySelectorAll("h1, h2, h3, h4, p, div");
        for (const el of headings) {
          if (el.children.length === 0 && String(el.textContent || "").includes("예약이 완료")) {
            if (!el.dataset.origTitle) el.dataset.origTitle = el.textContent;
            el.textContent = "예약 내용이 수정되었습니다";
            break;
          }
        }
      }
    } catch (_) {}

    window.localOptimisticLockUntil = Date.now() + 4000;
    window.lastLiveSnapshotSignature = "";
    __lastRenderedCustomerSig = "";

    if (typeof hideModal === "function") {
      hideModal("searchModal");
      hideModal("updateSuccessModal");
    }
    if (typeof preserveScrollPos === "function") preserveScrollPos(keptY);
  } catch (e) {
    console.error("updateReservation 오류:", e);
    if (typeof hideModal === "function") hideModal("updatingModal");
    showCustomAlert("네트워크 오류", e?.message || "예약 수정 중 오류가 발생했습니다.");
  } finally {
    isUpdatingReservation = false;
    if (updateBtn) updateBtn.disabled = false;
  }
}

window.updateReservation = updateReservation;

function populateUpdateSuccessModalDetails(data) {
  const d = data || {};
  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val && String(val).trim() ? val : "-";
  };

  setText("updateSuccessCookVal", d.cookType);
  setText("updateSuccessMenuVal", d.menu);
  setText("updateSuccessSauceVal", d.sauce);
  setText("updateSuccessTimeVal", d.pickupTime);
  setText("updateSuccessPriceVal", d.totalPrice);
}

window.populateUpdateSuccessModalDetails = populateUpdateSuccessModalDetails;

async function runFullAppInitialization() {
  const keptY = typeof captureScrollPos === "function" ? captureScrollPos() : 0;
  const restoreScrollIfSafe = () => {
    if (typeof __userScrolledSinceInit !== "undefined" && __userScrolledSinceInit) return;
    if (typeof preserveScrollPos === "function") preserveScrollPos(keptY);
  };

  if (typeof setLoadingSkeletonVisible === "function") setLoadingSkeletonVisible(true);

  const openNewFormView = () => {
    currentReservationDocId = null;
    window.__latestActiveDonkasReservation = null;
    window.__hasActiveDonkasReservation = false;
    try { clearReservedSessionLock(); } catch (_) {}
    try { saveCustomerStateCache({ type: "new" }); } catch (_) {}

    const setDisp = (id, val, important = false) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.style.removeProperty("display");
      if (important) el.style.setProperty("display", val, "important");
      else el.style.display = val;
    };

    setDisp("closedNotice", "none", false);
    setDisp("alreadyOrderedNotice", "none", true);
    setDisp("pickupCompletedNotice", "none", false);
    setDisp("topNoticeBox", "block", false);
    setDisp("orderForm", "block", false);

    try {
      if (typeof renderMenuAndSauceCards === "function") renderMenuAndSauceCards();
      if (typeof populateTimeSelect === "function") populateTimeSelect("pickupTime", "", false);
      if (typeof handleMainCookTypeChange === "function") handleMainCookTypeChange();
    } catch (_) {}
  };

  const showActiveOrderView = (rowObj) => {
    currentReservationDocId = rowObj.docId || rowObj.rowIndex || null;
    window.__latestActiveDonkasReservation = rowObj;
    window.__hasActiveDonkasReservation = true;
    try { setReservedSessionLock({ nickname: rowObj.nickname, pickupTime: rowObj.pickupTime, menu: rowObj.menu }); } catch (_) {}
    try { saveCustomerStateCache({ type: "active_order", reservation: rowObj }); } catch (_) {}
    renderActiveReservationNotice(rowObj);
  };

  try {
    try { purgeLegacyAdminKeyLocalStorage(); } catch (_) {}

    const isAdminTest = (() => {
      try {
        return sessionStorage.getItem("isAdminTestMode") === "true";
      } catch (_) {
        return false;
      }
    })();

    let initialSettings = {};
    try {
      const cachedSettings = typeof loadSettingsCache === "function" ? loadSettingsCache() : null;
      if (cachedSettings && Object.keys(cachedSettings).length > 0 && typeof applySettingsObject === "function") {
        applySettingsObject(cachedSettings);
      }
      initialSettings = await fetchDonkasSettingsDoc(false);
      if (initialSettings && Object.keys(initialSettings).length > 0 && typeof saveSettingsCache === "function") {
        saveSettingsCache(initialSettings);
      }
    } catch (_) {}

    if (initialSettings && initialSettings.isBlocked && !isAdminTest) {
      if (typeof enforceBlockedOverlay === "function") enforceBlockedOverlay(initialSettings.blockMessage || "");
      if (typeof setLoadingSkeletonVisible === "function") setLoadingSkeletonVisible(false);
      restoreScrollIfSafe();
      return;
    }

    try {
      if (typeof clearBlockedOverlay === "function") clearBlockedOverlay();
      if (typeof mountKakaoLoginModule === "function") await mountKakaoLoginModule();
    } catch (_) {}

    const activeAuth = window.KakaoAuthManager || (typeof KakaoAuthManager !== "undefined" ? KakaoAuthManager : null);
    let sess = {};
    try {
      sess = activeAuth && typeof activeAuth.restoreSession === "function" ? await activeAuth.restoreSession() : ((activeAuth && activeAuth.session) || {});
    } catch (_) {}

    try {
      if (typeof syncNicknameUI === "function") syncNicknameUI();
      if (typeof hideKakaoGateOverlay === "function") hideKakaoGateOverlay();
    } catch (_) {}

    const isClosedNow = (() => {
      try {
        return (
          Boolean(initialSettings && initialSettings.isClosed) ||
          (typeof isOutsideReservationHoursNow === "function" && isOutsideReservationHoursNow()) ||
          (typeof checkClosedStatus === "function" && checkClosedStatus())
        );
      } catch (_) {
        return false;
      }
    })();

    if (isClosedNow && !isAdminTest) {
      if (typeof showClosedNoticeScreen === "function") showClosedNoticeScreen();
      if (typeof setLoadingSkeletonVisible === "function") setLoadingSkeletonVisible(false);
      try { startLiveCustomerSync(); } catch (_) {}
      restoreScrollIfSafe();
      return;
    }

    const resData = await fetchActiveReservationForUser(sess);
    try {
      if (typeof buildCustomerStateSignature === "function") {
        __lastRenderedCustomerSig = buildCustomerStateSignature(initialSettings, resData);
      }
    } catch (_) {}

    if (typeof setLoadingSkeletonVisible === "function") setLoadingSkeletonVisible(false);

    if (resData && resData.result === "found") {
      const statusText = String(resData.status || "미확인").trim();
      if (statusText === "완료" || statusText === "취소") {
        try {
          localStorage.removeItem("donkatsu_cached_customer_state_v2_kst");
          sessionStorage.removeItem("donkatsu_dismissed_completed_v1");
        } catch (_) {}
        openNewFormView();
      } else {
        showActiveOrderView(resData);
        setTimeout(() => {
          if (window.__hasActiveDonkasReservation && window.__latestActiveDonkasReservation) {
            showActiveOrderView(window.__latestActiveDonkasReservation);
          }
        }, 120);
      }
    } else {
      openNewFormView();
    }

    try { startLiveCustomerSync(); } catch (_) {}
    restoreScrollIfSafe();
  } catch (err) {
    console.error("runFullAppInitialization 오류:", err);
    if (typeof setLoadingSkeletonVisible === "function") setLoadingSkeletonVisible(false);
    if (!window.__hasActiveDonkasReservation) {
      openNewFormView();
    }
    restoreScrollIfSafe();
  }
}

function submitDirectWithoutSecretGate(payload, isQuick = false) {
  const nextPayload = Object.assign({}, payload || {}, {
    secretCode: "",
    secretCodeValid: false
  });
  return submitOrderToServer(nextPayload, isQuick);
}

function clearSecretGateError() {
  const panel = document.getElementById("secretGateInputPanel");
  const errEl = document.getElementById("secretGateErrorMsg");
  if (panel) panel.classList.remove("has-error");
  if (errEl) errEl.classList.remove("visible");
}

function openSecretCodeGateModal(payload, isQuick = false) {
  pendingSecretGatePayload = payload || null;
  pendingSecretGateIsQuick = Boolean(isQuick);
  clearSecretGateError();
  const modalId = document.getElementById("secretCodeGateModal")
    ? "secretCodeGateModal"
    : "secretCodeModal";
  if (typeof showModal === "function" && document.getElementById(modalId)) {
    showModal(modalId);
  } else {
    submitDirectWithoutSecretGate(pendingSecretGatePayload, pendingSecretGateIsQuick);
  }
}

function closeSecretCodeGateModal() {
  pendingSecretGatePayload = null;
  pendingSecretGateIsQuick = false;
  clearSecretGateError();
  if (typeof hideModal === "function") {
    hideModal("secretCodeGateModal");
    hideModal("secretCodeModal");
  }
}

function handleSecretGateNormalSubmit() {
  const payload = pendingSecretGatePayload;
  const isQuick = pendingSecretGateIsQuick;
  closeSecretCodeGateModal();
  if (payload) submitDirectWithoutSecretGate(payload, isQuick);
}

function handleSecretGateDrawSubmit() {
  const inputEl =
    document.getElementById("secretGateInput") ||
    document.getElementById("secretCodeInput");
  const entered = inputEl ? String(inputEl.value || "").trim() : "";
  const valid = Boolean(serverSecretCode && entered && entered === String(serverSecretCode).trim());
  if (entered && !valid) {
    const panel = document.getElementById("secretGateInputPanel");
    const errEl = document.getElementById("secretGateErrorMsg");
    if (panel) panel.classList.add("has-error");
    if (errEl) errEl.classList.add("visible");
    if (inputEl) inputEl.focus();
    return;
  }
  const payload = Object.assign({}, pendingSecretGatePayload || {}, {
    secretCode: entered,
    secretCodeValid: valid
  });
  const isQuick = pendingSecretGateIsQuick;
  closeSecretCodeGateModal();
  if (payload) submitOrderToServer(payload, isQuick);
}

window.clearSecretGateError = clearSecretGateError;

function formatPriceNumber(rawPrice) {
  if (typeof rawPrice === "number") return isNaN(rawPrice) ? 0 : rawPrice;
  const digits = String(rawPrice || "0").replace(/[^0-9-]/g, "");
  const n = parseInt(digits, 10);
  return isNaN(n) ? 0 : n;
}

function calculateCurrentTotalPrice(mMap, sMap) {
  let total = 0;
  Object.keys(mMap || {}).forEach((k) => {
    const qty = Number(mMap[k] || 0);
    if (qty <= 0) return;
    const found = menuList.find((m) => (m.shortName || m.name) === k || m.name === k);
    total += formatPriceNumber(found ? found.price : 0) * qty;
  });
  Object.keys(sMap || {}).forEach((k) => {
    const qty = Number(sMap[k] || 0);
    if (qty <= 0) return;
    const found = sauceList.find((s) => (s.shortName || s.name) === k || s.name === k);
    total += formatPriceNumber(found ? found.price : 0) * qty;
  });
  return total;
}

function updateLiveSummary(mMap, sMap, listId, totalId) {
  const listEl = document.getElementById(listId);
  const totalEl = document.getElementById(totalId);
  const parts = [];
  Object.keys(mMap || {}).forEach((k) => {
    if ((mMap[k] || 0) > 0) parts.push(`${k} ${mMap[k]}개`);
  });
  Object.keys(sMap || {}).forEach((k) => {
    if ((sMap[k] || 0) > 0) parts.push(`${k} ${sMap[k]}개`);
  });
  if (listEl) {
    listEl.innerText = parts.length > 0 ? parts.join(", ") : "선택된 메뉴가 없습니다.";
  }
  if (totalEl) {
    totalEl.innerText = calculateCurrentTotalPrice(mMap, sMap).toLocaleString() + "원";
  }
}

function setLoadingSkeletonVisible(visible) {
  const el = document.getElementById("pageLoadingOverlay");
  if (el) el.style.display = visible ? "flex" : "none";
}

function isPageSkeletonLoadingActive() {
  const el = document.getElementById("pageLoadingOverlay");
  return Boolean(el && el.style.display && el.style.display !== "none");
}

function isOrderFormEditingActive() {
  return Boolean(userInteractedWithForm || window.isEditingReservation);
}

function isAlreadyOrderedScreenVisible() {
  const el = document.getElementById("alreadyOrderedNotice");
  return Boolean(el && el.style.display && el.style.display !== "none");
}

function captureScrollPos() {
  return window.scrollY || window.pageYOffset || 0;
}

function preserveScrollPos(y) {
  if (typeof y === "number") {
    window.scrollTo({ top: y, left: 0, behavior: "auto" });
  }
}

function showModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.add("active");
  el.style.display = "flex";
}

function hideModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.remove("active");
  el.style.display = "none";
}

function showCustomAlert(title, message, callback = null) {
  const tEl = document.getElementById("customAlertTitle");
  const mEl = document.getElementById("customAlertMessage");
  if (tEl) tEl.innerText = String(title || "안내");
  if (mEl) mEl.innerHTML = String(message || "");
  const btn = document.getElementById("customAlertConfirmBtn");
  if (btn) {
    const cloned = btn.cloneNode(true);
    btn.parentNode.replaceChild(cloned, btn);
    cloned.addEventListener("click", () => {
      hideModal("customAlertModal");
      if (typeof callback === "function") callback();
    });
  }
  showModal("customAlertModal");
}

function showPickupTimeInlineNotice(isEditModal = false) {
  const selectId = isEditModal ? "newPickupTime" : "pickupTime";
  const selectEl = document.getElementById(selectId);
  const noticeId = isEditModal
    ? "editPickupTimeInlineNotice"
    : "mainPickupTimeInlineNotice";

  let noticeEl = document.getElementById(noticeId);
  if (!noticeEl) {
    noticeEl = document.createElement("div");
    noticeEl.id = noticeId;
    noticeEl.style.cssText = [
      "margin-top: 10px",
      "padding: 12px 14px",
      "border-radius: 12px",
      "background: linear-gradient(180deg, #FFFDF8 0%, #FDF4E3 100%)",
      "border: 1.5px solid #E5C485",
      "box-shadow: 0 6px 18px rgba(180, 125, 30, 0.10)",
      "color: #7C4A03",
      "font-size: 13.5px",
      "font-weight: 800",
      "line-height: 1.5",
      "word-break: keep-all",
      "display: none"
    ].join(";");

    if (selectEl && selectEl.parentNode) {
      selectEl.insertAdjacentElement("afterend", noticeEl);
    }
  }

  noticeEl.innerHTML =
    "⏰ 픽업 시간을 먼저 선택해 주세요!<br><span style='font-size:12px; font-weight:700; color:#9A5B08;'>원하시는 수령 시간을 고르시면 예약 진행이 가능해요.</span>";
  noticeEl.style.display = "block";

  if (selectEl) {
    selectEl.style.borderColor = "#D97706";
    selectEl.style.boxShadow = "0 0 0 3px rgba(217, 119, 6, 0.16)";
    try {
      selectEl.scrollIntoView({ behavior: "smooth", block: "center" });
    } catch (_) {
      selectEl.scrollIntoView();
    }
    setTimeout(() => {
      try {
        selectEl.focus({ preventScroll: true });
      } catch (_) {
        try { selectEl.focus(); } catch (__) {}
      }
    }, 180);

    const clearNoticeOnce = () => {
      noticeEl.style.display = "none";
      selectEl.style.borderColor = "";
      selectEl.style.boxShadow = "";
      selectEl.removeEventListener("change", clearNoticeOnce);
    };
    selectEl.removeEventListener("change", clearNoticeOnce);
    selectEl.addEventListener("change", clearNoticeOnce);
  }
}

window.showPickupTimeInlineNotice = showPickupTimeInlineNotice;

function renderActiveReservationNotice(resObj) {
  if (!resObj) return;
  currentRenderedStatus = String(resObj.status || "미확인").trim();
  const isConfirmed = currentRenderedStatus === "확인";

  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.innerText = val || "";
  };
  setText("displayNick", resObj.nickname || "");
  setText("displayCookType", resObj.cookType || "");
  setText("displayMenu", resObj.menu || "");
  setText("displaySauce", resObj.sauce || "없음");
  setText("displayPickupTime", resObj.pickupTime || "");
  setText("displayTotalPrice", resObj.totalPrice || "0원");
  setText("displayStatus", currentRenderedStatus);
  setText("displayEventPrize", resObj.eventPrize || "");

  const badgeBox = document.getElementById("statusBadgeBox");
  if (badgeBox) {
    badgeBox.style.fontSize = "14px";
    badgeBox.style.lineHeight = "1.5";
    badgeBox.style.fontWeight = "800";

    if (isConfirmed) {
      badgeBox.style.background = "#FEF2F2";
      badgeBox.style.border = "1px solid #FECACA";
      badgeBox.style.color = "#B91C1C";
      badgeBox.innerHTML =
        "삼촌이 확인 완료했어요!<br>조리 시작 전이라 수정은 어려워요.";
    } else {
      badgeBox.style.background = "#F0FDF4";
      badgeBox.style.border = "1px solid #BBF7D0";
      badgeBox.style.color = "#15803D";
      badgeBox.innerHTML =
        "삼촌이 확인 전이에요.<br>지금은 예약 수정이 가능해요!";
    }
  }

  const show = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.style.display = val;
  };
  show("alreadyOrderedNotice", "block");
  show("orderForm", "none");
  show("topNoticeBox", "none");
  show("closedNotice", "none");
  show("pickupCompletedNotice", "none");
  if (typeof syncFortuneSectionForToday === "function") {
    syncFortuneSectionForToday();
  }
  setLoadingSkeletonVisible(false);
}

function saveSettingsCache(obj) {
  try {
    localStorage.setItem("donkatsu_cached_settings_v1", JSON.stringify(obj || {}));
  } catch (_) {}
}

function loadSettingsCache() {
  try {
    const raw = localStorage.getItem("donkatsu_cached_settings_v1");
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

function saveCustomerStateCache(stateObj) {
  try {
    localStorage.setItem(
      "donkatsu_cached_customer_state_v2_kst",
      JSON.stringify(stateObj || {})
    );
  } catch (_) {}
}

function loadCustomerStateCache() {
  try {
    const raw = localStorage.getItem("donkatsu_cached_customer_state_v2_kst");
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

function setReservedSessionLock(info) {
  try {
    sessionStorage.setItem(
      "donkatsu_reserved_lock_v1",
      JSON.stringify(info || { locked: true })
    );
  } catch (_) {}
}

function clearReservedSessionLock() {
  try {
    sessionStorage.removeItem("donkatsu_reserved_lock_v1");
  } catch (_) {}
}

function enforcePhone4GateIfNeeded() {
  return false;
}

function resetToNewOrder() {
  if (isOrderFormEditingActive()) {
    const orderFrm = document.getElementById("orderForm");
    if (orderFrm && orderFrm.style.display === "block") {
      setLoadingSkeletonVisible(false);
      return;
    }
  }

  const keptY = captureScrollPos();
  clearReservedSessionLock();
  setLoadingSkeletonVisible(false);
  saveCustomerStateCache({ type: "new" });

  const pickupEl = document.getElementById("pickupCompletedNotice");
  if (pickupEl) pickupEl.style.display = "none";

  userDismissedCompletedNotice = true;
  try {
    sessionStorage.setItem("donkatsu_dismissed_completed_v1", "true");
  } catch (_) {}

  const isClosed = typeof checkClosedStatus === "function" && checkClosedStatus();
  if (!isClosed) {
    const topEl = document.getElementById("topNoticeBox");
    const orderEl = document.getElementById("orderForm");
    if (topEl) topEl.style.display = "block";
    if (orderEl) {
      orderEl.style.display = "block";
      if (typeof renderMenuAndSauceCards === "function") renderMenuAndSauceCards();
      if (typeof populateTimeSelect === "function") populateTimeSelect("pickupTime", "", false);
      if (typeof handleMainCookTypeChange === "function") handleMainCookTypeChange();
    }
  }
  preserveScrollPos(keptY);
}

function openNoticeModal() {
  showModal("noticeModal");
}

function closeNoticeModal() {
  hideModal("noticeModal");
}

function openAdminAuthPrompt() {
  purgeLegacyAdminKeyLocalStorage();
  const entered = prompt("관리자 테스트 접속 코드를 입력하세요:");
  if (entered === null) return;
  const trimmed = String(entered).trim();
  if (serverMaintenanceCode && trimmed === String(serverMaintenanceCode).trim()) {
    setAdminApiKeyValue(trimmed);
    try {
      window.sessionStorage.setItem("isAdminTestMode", "true");
      window.localStorage.removeItem("isAdminTestMode");
    } catch (_) {}
    const overlay = document.getElementById("maintenanceOverlay");
    if (overlay) overlay.style.display = "none";
    runFullAppInitialization();
  } else {
    showCustomAlert("접속 오류", "관리자 접속 코드가 일치하지 않습니다.");
  }
}

function closeCustomAlert() {
  hideModal("customAlertModal");
}

function reloadAfterSuccess() {
  const keptY = captureScrollPos();
  hideModal("successModal");
  syncCustomerScreenWithSheet(true);
  preserveScrollPos(keptY);
}

function reloadAfterUpdateSuccess() {
  const keptY = captureScrollPos();
  hideModal("updateSuccessModal");
  syncCustomerScreenWithSheet(true);
  preserveScrollPos(keptY);
}

function openImageModal(imageUrl) {
  const container = document.getElementById("modalImageContainer");
  const counterEl = document.getElementById("modalImageCounter");
  const modalEl = document.getElementById("imageModal");
  if (!container || !modalEl) return;
  container.innerHTML = "";

  const isSafeUrl = (u) => {
    const s = String(u || "").trim();
    if (!s) return "";
    if (/^https?:\/\//i.test(s)) return s;
    if (/^data:image\/[a-zA-Z0-9.+-]+;base64,/i.test(s)) return s;
    return "";
  };

  const rawList = Array.isArray(imageUrl)
    ? imageUrl
    : String(imageUrl || "").startsWith("data:image/")
      ? [String(imageUrl || "")]
      : String(imageUrl || "").split(",");

  const urls = rawList.map((u) => isSafeUrl(u)).filter(Boolean);
  if (urls.length === 0) return;

  urls.forEach((finalUrl, idx) => {
    const img = document.createElement("img");
    img.src = finalUrl;
    img.alt = `메뉴 사진 ${idx + 1}`;
    container.appendChild(img);
  });

  const updateCounter = () => {
    if (!counterEl) return;
    if (urls.length <= 1) {
      counterEl.style.display = "none";
      return;
    }
    counterEl.style.display = "inline-flex";
    const slideWidth = container.clientWidth || 1;
    const currentIdx = Math.min(
      urls.length - 1,
      Math.max(0, Math.round(container.scrollLeft / slideWidth))
    );
    counterEl.textContent = `${currentIdx + 1} / ${urls.length}`;
  };

  const resetToFirstSlide = () => {
    const prevBehavior = container.style.scrollBehavior;
    container.style.scrollBehavior = "auto";
    container.scrollLeft = 0;
    container.style.scrollBehavior = prevBehavior || "";
    if (counterEl && urls.length > 1) {
      counterEl.style.display = "inline-flex";
      counterEl.textContent = `1 / ${urls.length}`;
    }
    updateCounter();
  };

  container.onscroll = null;
  resetToFirstSlide();
  showModal("imageModal");
  modalEl.classList.add("active", "show");
  modalEl.style.display = "flex";

  requestAnimationFrame(() => {
    resetToFirstSlide();
    setTimeout(() => {
      resetToFirstSlide();
      container.onscroll = () => {
        if (container._rafId) cancelAnimationFrame(container._rafId);
        container._rafId = requestAnimationFrame(updateCounter);
      };
    }, 30);
  });
}

(function initImageModalScrollLock() {
  if (window.__dkImageModalLockBound) return;
  window.__dkImageModalLockBound = true;

  let savedScrollY = 0;
  let isLocked = false;

  window.dkLockImageModalScroll = function () {
    if (isLocked) return;
    savedScrollY = window.scrollY || window.pageYOffset || 0;
    document.documentElement.style.overflow = "hidden";
    document.body.style.position = "fixed";
    document.body.style.top = `-${savedScrollY}px`;
    document.body.style.left = "0";
    document.body.style.right = "0";
    document.body.style.width = "100%";
    document.body.style.overflow = "hidden";
    isLocked = true;
  };

  window.dkUnlockImageModalScroll = function () {
    if (!isLocked) return;
    const restoreY = savedScrollY;
    document.documentElement.style.overflow = "";
    document.body.style.position = "";
    document.body.style.top = "";
    document.body.style.left = "";
    document.body.style.right = "";
    document.body.style.width = "";
    document.body.style.overflow = "";
    isLocked = false;
    requestAnimationFrame(() => {
      window.scrollTo({ top: restoreY, left: 0, behavior: "instant" });
    });
  };
})();

const __origOpenImageModal = typeof openImageModal === "function" ? openImageModal : null;
window.openImageModal = function (listOrArg, ...rest) {
  if (typeof window.dkLockImageModalScroll === "function") window.dkLockImageModalScroll();
  if (typeof __origOpenImageModal === "function") return __origOpenImageModal.call(this, listOrArg, ...rest);
};

window.openMenuImageModal = function (menuTitle) {
  const rawKey = String(menuTitle || "").trim();
  if (!rawKey) return;

  const sourceMenus =
    Array.isArray(window.menuList) && window.menuList.length > 0
      ? window.menuList
      : Array.isArray(menuList)
        ? menuList
        : [];
  const matchedMenu = sourceMenus.find((m) => {
    if (!m || typeof m !== "object") return false;
    return [m.name, m.menuName, m.shortName, m.title]
      .map((v) => String(v || "").trim())
      .includes(rawKey);
  });

  let list = matchedMenu ? getMenuPhotoList(matchedMenu) : [];
  if (list.length === 0) {
    const mapObj =
      window.donkasMenuImages && typeof window.donkasMenuImages === "object"
        ? window.donkasMenuImages
        : {};
    list = Array.isArray(mapObj[rawKey]) ? mapObj[rawKey].filter(Boolean) : [];
  }

  if (list.length > 0 && typeof openImageModal === "function") {
    if (typeof window.dkLockImageModalScroll === "function") {
      window.dkLockImageModalScroll();
    }
    openImageModal(list);
  }
};

if (!window.__dkMenuThumbClickBound) {
  window.__dkMenuThumbClickBound = true;
  document.addEventListener("click", (e) => {
    const thumb = e.target.closest("img.menu-thumb[data-menu-img-title]");
    if (!thumb) return;
    e.stopPropagation();
    const title = thumb.getAttribute("data-menu-img-title") || "";
    if (title && typeof window.openMenuImageModal === "function") {
      window.openMenuImageModal(title);
    }
  });
}

function closeImageModal() {
  hideModal("imageModal");
  if (typeof window.dkUnlockImageModalScroll === "function") {
    window.dkUnlockImageModalScroll();
  }
}

function loadPreviousToForm() {
  resetToNewOrder();
}

function executeQuickReorder() {
  const lastRaw = localStorage.getItem("lastOrderSummary");
  if (!lastRaw) {
    showCustomAlert("알림", "불러올 직전 주문 내역이 없습니다.");
    return;
  }
  let summaryObj = null;
  try {
    summaryObj = JSON.parse(lastRaw);
  } catch (_) {}
  if (!summaryObj) return;

  const activeAuth = window.KakaoAuthManager || KakaoAuthManager;
  const sess = activeAuth && activeAuth.session ? activeAuth.session : {};
  const nick = (sess.identifier || summaryObj.nickname || globalUserNickname || "").trim();
  const sel = document.getElementById("quickPickupTime");
  const pickupVal = sel ? sel.value : "";
  if (!pickupVal) {
    showCustomAlert("알림", "원하시는 픽업 시간을 먼저 선택해 주세요.");
    return;
  }

  submitDirectWithoutSecretGate(
    {
      nickname: nick,
      clientId: getEffectiveClientId(sess),
      kakaoId: sess.kakaoId,
      kakaoNickname: sess.kakaoNickname,
      phone4: sess.phone4,
      cookType: summaryObj.cookType || "🍗 튀겨서 포장",
      menuSummary: summaryObj.menu || "",
      sauce: summaryObj.sauce || "없음",
      pickupTime: pickupVal,
      totalPrice: summaryObj.totalPrice || "0원",
      secretCode: "",
      secretCodeValid: false
    },
    true
  );
}

function cancelWarningOrder() {
  hideModal("warningModal");
  pendingOrderPayload = null;
  window._pendingOrderIsQuick = false;
}

function confirmOrder() {
  hideModal("warningModal");
  if (pendingOrderPayload) {
    const payloadToSend = pendingOrderPayload;
    const isQuickFlag = Boolean(window._pendingOrderIsQuick);
    pendingOrderPayload = null;
    window._pendingOrderIsQuick = false;
    submitOrderToServer(payloadToSend, isQuickFlag);
  }
}

function closeEventFailModal() {
  hideModal("eventFailModal");
  showModal("successModal");
}

function openEventWinModal(menuArr) {
  const container = document.getElementById("eventOptionsContainer");
  const list = Array.isArray(menuArr) && menuArr.length > 0 ? menuArr : cachedEventMenuList;
  if (container) {
    container.textContent = "";
    list.forEach((item, idx) => {
      const label = document.createElement("label");
      label.style.cssText =
        "display:flex; align-items:center; gap:8px; padding:8px; margin-bottom:4px; border-radius:8px; cursor:pointer; background:#FAFAF9; border:1px solid var(--border-color);";
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "eventPrizeRadio";
      radio.value = String(item);
      if (idx === 0) radio.checked = true;
      const span = document.createElement("span");
      span.style.cssText = "font-weight:700; color:var(--text-main);";
      span.textContent = String(item);
      label.appendChild(radio);
      label.appendChild(span);
      container.appendChild(label);
    });
  }
  showModal("eventWinModal");
}

function getTodayFortuneDateKey() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getFortuneCustomerStorageKey() {
  const activeAuth = window.KakaoAuthManager || KakaoAuthManager;
  const sess = activeAuth && activeAuth.session ? activeAuth.session : {};
  const idPart =
    String(sess.kakaoId || sess.identifier || globalUserNickname || "guest").trim() || "guest";
  return `donkas_daily_fortune_${getTodayFortuneDateKey()}_${idPart}`;
}

function getFortunePool() {
  if (Array.isArray(globalFortuneList) && globalFortuneList.length > 0) {
    return globalFortuneList;
  }
  return [
    "오늘 하루 예상치 못한 기분 좋은 소식이 찾아옵니다! ✨",
    "바삭한 돈가스 한 입처럼 오늘 일도 시원하게 풀릴 거예요!"
  ];
}

function applyFortuneCardState(formattedText, alreadyOpened) {
  const section = document.getElementById("fortuneSection");
  const btn = document.getElementById("fortuneOpenBtn");
  const card = document.getElementById("fortuneCard");
  const textEl = document.getElementById("fortuneText");
  if (!section || !card || !textEl) return;

  section.style.display = "block";
  textEl.innerText = formattedText;

  if (alreadyOpened) {
    if (btn) btn.style.display = "none";
    card.style.display = "block";
    card.style.opacity = "1";
    card.style.transform = "scale(1)";
  } else {
    if (btn) btn.style.display = "block";
    card.style.display = "none";
  }
}

function syncFortuneSectionForToday() {
  const section = document.getElementById("fortuneSection");
  const btn = document.getElementById("fortuneOpenBtn");
  const card = document.getElementById("fortuneCard");
  const textEl = document.getElementById("fortuneText");
  if (!section || !textEl) return;

  if (globalFortuneEnabled === false) {
    section.style.display = "none";
    return;
  }

  section.style.display = "block";
  const storageKey = getFortuneCustomerStorageKey();
  let savedText = "";
  try {
    savedText = localStorage.getItem(storageKey) || "";
  } catch (_) {}

  if (savedText) {
    applyFortuneCardState(savedText, true);
  } else {
    if (btn) btn.style.display = "block";
    if (card) card.style.display = "none";
  }
}

function openFortuneCookie() {
  const btn = document.getElementById("fortuneOpenBtn");
  const card = document.getElementById("fortuneCard");
  const textEl = document.getElementById("fortuneText");
  if (!card || !textEl) return;

  const storageKey = getFortuneCustomerStorageKey();
  try {
    const existing = localStorage.getItem(storageKey);
    if (existing) {
      applyFortuneCardState(existing, true);
      return;
    }
  } catch (_) {}

  const pool = getFortunePool();
  const picked = pool[Math.floor(Math.random() * pool.length)];
  const formatted = `"${picked}"`;

  try {
    localStorage.setItem(storageKey, formatted);
  } catch (_) {}

  if (btn) btn.style.display = "none";
  card.style.display = "block";
  textEl.innerText = formatted;
  requestAnimationFrame(() => {
    card.style.opacity = "1";
    card.style.transform = "scale(1)";
  });
}

function toggleEditDiffChips() {
  const chipsWrap = document.getElementById("editDiffChips");
  if (!chipsWrap) return;
  chipsWrap.style.display = chipsWrap.style.display === "none" ? "flex" : "none";
}

function closeSearchModal() {
  const keptY = captureScrollPos();
  hideModal("searchModal");
  currentFoundRowIndex = null;
  editAlreadyReserved = false;
  editOriginalPickupTime = "";
  editGraceWarnedOnce = false;
  preserveScrollPos(keptY);
}

function closeLockedModal() {
  const keptY = captureScrollPos();
  hideModal("lockedModal");
  preserveScrollPos(keptY);
}

function handleEditTimeSelectChange(selectEl) {
  handleTimeChange(selectEl, "editBusyInfoBox");
}

function changeEditQty(name, isSauce, delta) {
  const targetMap = isSauce ? editSauceItems : editOrderItems;
  const next = (targetMap[name] || 0) + delta;
  if (next < 0) return;
  targetMap[name] = next;
  if (typeof renderEditMenuAndSauceCards === "function") renderEditMenuAndSauceCards();
  updateLiveSummary(editOrderItems, editSauceItems, "editSelectedSummary", "editTotalPrice");
}

function showOpenOrderScreen(sess) {
  if (enforcePhone4GateIfNeeded(sess)) return;
  const closedEl = document.getElementById("closedNotice");
  const alreadyEl = document.getElementById("alreadyOrderedNotice");
  const pickupEl = document.getElementById("pickupCompletedNotice");
  const topEl = document.getElementById("topNoticeBox");
  const formEl = document.getElementById("orderForm");
  if (closedEl) closedEl.style.display = "none";
  if (alreadyEl) alreadyEl.style.display = "none";
  if (pickupEl) pickupEl.style.display = "none";
  if (topEl) topEl.style.display = "block";
  if (formEl) formEl.style.display = "block";
  renderMenuAndSauceCards();
  populateTimeSelect("pickupTime", "", false);
  handleMainCookTypeChange();
  setLoadingSkeletonVisible(false);
}

function handleEditCookTypeChange() {
  const curSel = document.getElementById("newPickupTime");
  populateTimeSelect("newPickupTime", curSel ? curSel.value : "", true);
}

function openCookingGuideModal(defaultTab = "reheat") {
  switchCookingGuideTab(defaultTab);
  showModal("cookingGuideModal");
}

function closeCookingGuideModal() {
  hideModal("cookingGuideModal");
}

function switchCookingGuideTab(tabName) {
  const tabReheat = document.getElementById("guideTabReheat");
  const tabRaw = document.getElementById("guideTabRaw");
  const contentReheat = document.getElementById("guideContentReheat");
  const contentRaw = document.getElementById("guideContentRaw");
  if (tabName === "raw") {
    if (tabRaw) tabRaw.classList.add("active");
    if (tabReheat) tabReheat.classList.remove("active");
    if (contentRaw) contentRaw.style.display = "block";
    if (contentReheat) contentReheat.style.display = "none";
  } else {
    if (tabReheat) tabReheat.classList.add("active");
    if (tabRaw) tabRaw.classList.remove("active");
    if (contentReheat) contentReheat.style.display = "block";
    if (contentRaw) contentRaw.style.display = "none";
  }
}

function handleTimeChange(selectEl, infoBoxId) {
  const infoBox = document.getElementById(infoBoxId);
  if (!infoBox) return;
  const val = selectEl ? selectEl.value : "";
  if (!val) {
    infoBox.style.display = "none";
    infoBox.innerHTML = "";
  }
}

function closeConfirmReduce(confirmed) {
  hideModal("confirmReduceModal");
  if (confirmed && typeof pendingReduceAction === "function") pendingReduceAction();
  pendingReduceAction = null;
}

function showLuxuryMenuAlert() {
  showCustomAlert("메뉴 선택", "원하시는 돈가스나 세트를 1개 이상 선택해 주세요.");
}

function closeLuxuryMenuAlert() {
  hideModal("customAlertModal");
}

function showLuxurySoldOutModal(menuName) {
  showCustomAlert("품절 안내", `[${escapeHtml(menuName || "선택 메뉴")}] 품절되었습니다.`);
}

function closeLuxurySoldOutModal() {
  hideModal("customAlertModal");
}

function enforceBlockedOverlay(customMessage = "") {
  try {
    if (sessionStorage.getItem("isAdminTestMode") === "true") return;
  } catch (_) {}

  setLoadingSkeletonVisible(false);
  hideAllMainContentSections();

  const overlay = document.getElementById("maintenanceOverlay");
  if (!overlay) return;

  const trimmedMsg = String(customMessage || "").trim();
  if (trimmedMsg) {
    const innerCard = overlay.firstElementChild;
    const noticeBox =
      innerCard && innerCard.children.length >= 3 ? innerCard.children[2] : null;
    if (noticeBox) noticeBox.textContent = trimmedMsg;
  }

  overlay.style.display = "flex";
  overlay.style.alignItems = "center";
  overlay.style.justifyContent = "center";
  overlay.style.zIndex = "9999";
}

function clearBlockedOverlay() {
  const overlay = document.getElementById("maintenanceOverlay");
  if (overlay) overlay.style.display = "none";

  const alreadyEl = document.getElementById("alreadyOrderedNotice");
  const pickupEl = document.getElementById("pickupCompletedNotice");
  const closedEl = document.getElementById("closedNotice");
  const alreadyVisible = alreadyEl && window.getComputedStyle(alreadyEl).display !== "none";
  const pickupVisible = pickupEl && window.getComputedStyle(pickupEl).display !== "none";
  const closedVisible = closedEl && window.getComputedStyle(closedEl).display !== "none";

  if (!alreadyVisible && !pickupVisible && !closedVisible) {
    const topNoticeEl = document.getElementById("topNoticeBox");
    const orderFormEl = document.getElementById("orderForm");
    if (topNoticeEl) topNoticeEl.style.display = "block";
    if (orderFormEl) {
      orderFormEl.style.display = "block";
      if (typeof renderMenuAndSauceCards === "function") renderMenuAndSauceCards();
      const curP = document.getElementById("pickupTime");
      if (typeof populateTimeSelect === "function") {
        populateTimeSelect("pickupTime", curP ? curP.value : "", false);
      }
      if (typeof handleMainCookTypeChange === "function") handleMainCookTypeChange();
    }
  }
}

window.enforceBlockedOverlay = enforceBlockedOverlay;
window.clearBlockedOverlay = clearBlockedOverlay;

function isOutsideReservationHoursNow() {
  const now = new Date();
  const curMinutes = now.getHours() * 60 + now.getMinutes();

  const openH = Number.isFinite(Number(globalOpenHour)) ? Number(globalOpenHour) : 9;
  const openM = Number.isFinite(Number(globalOpenMin)) ? Number(globalOpenMin) : 0;
  const closeH = Number.isFinite(Number(globalCloseHour)) ? Number(globalCloseHour) : 18;
  const closeM = Number.isFinite(Number(globalCloseMin)) ? Number(globalCloseMin) : 30;

  const openTotal = openH * 60 + openM;
  const closeTotal = closeH * 60 + closeM;

  if (openTotal === closeTotal) return false;
  if (closeTotal > openTotal) {
    return curMinutes < openTotal || curMinutes > closeTotal;
  }
  return curMinutes < openTotal && curMinutes > closeTotal;
}

function formatOperatingHoursText() {
  const oh = Number.isFinite(Number(globalOpenHour)) ? Number(globalOpenHour) : 9;
  const om = Number.isFinite(Number(globalOpenMin)) ? Number(globalOpenMin) : 0;
  const ch = Number.isFinite(Number(globalCloseHour)) ? Number(globalCloseHour) : 18;
  const cm = Number.isFinite(Number(globalCloseMin)) ? Number(globalCloseMin) : 30;
  const pad = (n) => String(Math.max(0, n)).padStart(2, "0");
  return `${pad(oh)}:${pad(om)} ~ ${pad(ch)}:${pad(cm)}`;
}

function showNotOperatingNotice() {
  if (typeof showClosedNoticeScreen === "function") {
    showClosedNoticeScreen();
  }
  const closedEl = document.getElementById("closedNotice");
  const orderFormEl = document.getElementById("orderForm");
  const topNoticeEl = document.getElementById("topNoticeBox");
  const timeRangeEl = document.getElementById("closedTimeRange");

  if (orderFormEl) orderFormEl.style.display = "none";
  if (topNoticeEl) topNoticeEl.style.display = "none";
  if (timeRangeEl) timeRangeEl.textContent = formatOperatingHoursText();
  if (closedEl) closedEl.style.display = "block";
}

function applyPrepDelayToPickupSelect(selectEl) {
  const el = selectEl || document.getElementById("pickupTime");
  if (!el) return;

  const isRawCook = !!(
    document.getElementById("cook2") && document.getElementById("cook2").checked
  );
  const rawPrepMin = Math.max(0, Number(globalPrepMinutes || 0) || 0);
  const prepMin = isRawCook ? 0 : rawPrepMin;

  if (prepMin <= 0) {
    Array.from(el.options).forEach((opt) => {
      if (!opt.value) return;
      opt.disabled = false;
      opt.hidden = false;
      opt.style.display = "";
      opt.textContent = String(opt.textContent || "").replace(/\s*\(준비중\)\s*/g, "").trim();
    });
    return;
  }

  const now = new Date();
  const minAllowedMinutes = now.getHours() * 60 + now.getMinutes() + prepMin;

  Array.from(el.options).forEach((opt) => {
    if (!opt.value) return;
    const match = String(opt.value).match(/(\d{1,2})\s*:\s*(\d{2})/);
    if (!match) return;
    let h = parseInt(match[1], 10);
    const m = parseInt(match[2], 10);
    if (/오후|pm/i.test(opt.textContent || opt.value) && h < 12) h += 12;
    if (/오전|am/i.test(opt.textContent || opt.value) && h === 12) h = 0;

    const slotMinutes = h * 60 + m;
    const baseText = String(opt.textContent || opt.value).replace(/\s*\(준비중\)\s*/g, "").trim();

    if (slotMinutes < minAllowedMinutes) {
      opt.disabled = true;
      opt.hidden = false;
      opt.style.display = "";
      opt.textContent = `${baseText} (준비중)`;
    } else {
      opt.disabled = false;
      opt.hidden = false;
      opt.style.display = "";
      opt.textContent = baseText;
    }
  });

  if (el.selectedOptions.length > 0 && el.selectedOptions[0].disabled) {
    el.value = "";
  }
}

function applySettingsObject(s) {
  if (!s || typeof s !== "object") return;
  if (s.maintenanceCode !== undefined) serverMaintenanceCode = String(s.maintenanceCode || "").trim();
  if (s.secretCode !== undefined) serverSecretCode = String(s.secretCode || "").trim();
  if (s.openHour !== undefined) globalOpenHour = Number(s.openHour);
  if (s.openMin !== undefined) globalOpenMin = Number(s.openMin);
  if (s.closeHour !== undefined) globalCloseHour = Number(s.closeHour);
  if (s.closeMin !== undefined) globalCloseMin = Number(s.closeMin);
  if (s.pickupStartHour !== undefined) globalPickupStartHour = Number(s.pickupStartHour);
  if (s.pickupStartMin !== undefined) globalPickupStartMin = Number(s.pickupStartMin);
  if (s.pickupCloseHour !== undefined) globalPickupCloseHour = Number(s.pickupCloseHour);
  if (s.pickupCloseMin !== undefined) globalPickupCloseMin = Number(s.pickupCloseMin);
  if (s.prepMinutes !== undefined) globalPrepMinutes = Number(s.prepMinutes);
  if (s.alarmEnabled !== undefined) window.globalAlarmEnabled = Boolean(s.alarmEnabled);
  if (s.accessLimitDays !== undefined) window.globalAccessLimitDays = Number(s.accessLimitDays);
  if (s.openDateTime !== undefined || s.nextOpenDateTime !== undefined) {
    globalNextOpenDateTime = String(s.openDateTime ?? s.nextOpenDateTime ?? "").trim();
  }
  if (Array.isArray(s.fortuneList)) globalFortuneList = s.fortuneList;
  if (Array.isArray(s.menuList)) {
    menuList = s.menuList;
    window.menuList = s.menuList;
  }
  if (Array.isArray(s.sauceList)) {
    sauceList = s.sauceList;
    window.sauceList = s.sauceList;
  }
  if (Array.isArray(s.pickupTimesList)) globalPickupTimesList = s.pickupTimesList;

  const isAdminTest = (() => {
    try {
      return sessionStorage.getItem("isAdminTestMode") === "true";
    } catch (_) {
      return false;
    }
  })();

  if (s.isBlocked && !isAdminTest) {
    enforceBlockedOverlay(s.blockMessage || "");
    return;
  }

  clearBlockedOverlay();

  if (typeof applyPreOpenCountdownFromSettings === "function") {
    const countdownActive = applyPreOpenCountdownFromSettings(s);
    if (countdownActive && !isAdminTest) {
      setLoadingSkeletonVisible(false);
      return;
    }
  }

  const outsideHours = isOutsideReservationHoursNow();
  const closedNow =
    Boolean(s.isClosed) ||
    outsideHours ||
    (typeof checkClosedStatus === "function" && checkClosedStatus());

  if (closedNow && !isAdminTest) {
    showNotOperatingNotice();
    return;
  }

  if (typeof renderMenuAndSauceCards === "function") renderMenuAndSauceCards();

  const orderFormEl = document.getElementById("orderForm");
  const isOrderFormVisible =
    orderFormEl && window.getComputedStyle(orderFormEl).display !== "none";
  if (isOrderFormVisible) {
    const curP = document.getElementById("pickupTime");
    if (typeof populateTimeSelect === "function") {
      populateTimeSelect("pickupTime", curP ? curP.value : "", false);
    }
    applyPrepDelayToPickupSelect(curP);
  }

  if (typeof renderEditMenuAndSauceCards === "function") renderEditMenuAndSauceCards();
  const editModalEl = document.getElementById("searchModal");
  const isEditModalOpen =
    editModalEl &&
    (editModalEl.classList.contains("active") ||
      window.getComputedStyle(editModalEl).display !== "none");
  if (isEditModalOpen && typeof updateLiveSummary === "function") {
    updateLiveSummary(editOrderItems, editSauceItems, "editSelectedSummary", "editTotalPrice");
  }
}

function parseSummaryToMap(summaryStr) {
  const result = {};
  if (!summaryStr || summaryStr === "없음") return result;
  String(summaryStr)
    .split(",")
    .forEach((p) => {
      const trimmed = p.trim();
      if (!trimmed) return;
      const match = trimmed.match(/^(.*?)\s*(\d+)\s*개$/);
      if (match) {
        const name = match[1].trim();
        const qty = parseInt(match[2], 10);
        if (name && !isNaN(qty) && qty > 0) result[name] = (result[name] || 0) + qty;
      } else {
        result[trimmed] = (result[trimmed] || 0) + 1;
      }
    });
  return result;
}

function findCatalogCanonicalKey(rawName, isSauce) {
  const list = isSauce ? sauceList : menuList;
  const clean = String(rawName || "").trim();
  if (!clean || !Array.isArray(list)) return clean;
  const found = list.find(
    (item) => (item.shortName || item.name) === clean || item.name === clean
  );
  return found ? found.shortName || found.name : clean;
}

function getCurrentEditTotalPrice() {
  const el = document.getElementById("editTotalPrice");
  return el ? formatPriceNumber(el.innerText) : 0;
}

function mountKakaoLoginModule() {
  return Promise.resolve();
}

function hideAllMainContentSections() {
  const ids = [
    "closedNotice",
    "pickupCompletedNotice",
    "alreadyOrderedNotice",
    "topNoticeBox",
    "quickReorderBox",
    "orderForm"
  ];
  ids.forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.style.display = "none";
  });
}

window.hideAllMainContentSections = hideAllMainContentSections;

function hideKakaoGateOverlay() {
  const gate = document.getElementById("kakaoGateOverlay");
  if (gate) gate.style.display = "none";
}

window.hideKakaoGateOverlay = hideKakaoGateOverlay;

function showClosedNoticeScreen() {
  setLoadingSkeletonVisible(false);
  window.__isClosedNoticeActive = true;

  const setDisplay = (id, val) => {
    const el = document.getElementById(id);
    if (el) {
      el.style.setProperty("display", val, val === "none" ? "important" : "");
    }
  };

  setDisplay("closedNotice", "block");
  setDisplay("topNoticeBox", "none");
  setDisplay("orderForm", "none");
  setDisplay("quickReorderBox", "none");
  setDisplay("alreadyOrderedNotice", "none");
  setDisplay("pickupCompletedNotice", "none");

  const orderForm = document.getElementById("orderForm");
  if (orderForm) {
    orderForm
      .querySelectorAll(".form-group, .submit-btn, [class*='summary'], [class*='bottom']")
      .forEach((child) => {
        child.style.setProperty("display", "none", "important");
      });
  }
}

function handleMainCookTypeChange() {
  userInteractedWithForm = true;
  const curSel = document.getElementById("pickupTime");
  if (typeof populateTimeSelect === "function") {
    populateTimeSelect("pickupTime", curSel ? curSel.value : "", false);
  }
}

function normalizeMenuFlag(item, keys) {
  if (!item || typeof item !== "object") return false;
  return keys.some((k) => {
    const v = item[k];
    return v === true || v === "true" || v === 1 || v === "1" || v === "Y" || v === "y";
  });
}

function renderMenuAndSauceCards() {
  const menuContainer = document.getElementById("menuCardContainer");
  const sauceContainer = document.getElementById("sauceCardContainer");
  if (!menuContainer || !sauceContainer) return;

  const sourceMenus =
    Array.isArray(window.menuList) && window.menuList.length > 0
      ? window.menuList
      : Array.isArray(menuList)
        ? menuList
        : [];
  const sourceSauces =
    Array.isArray(window.sauceList) && window.sauceList.length > 0
      ? window.sauceList
      : Array.isArray(sauceList)
        ? sauceList
        : [];

  let mHtml = "";
  sourceMenus.forEach((item) => {
    if (!item || typeof item !== "object") return;
    const name = String(item.shortName || item.name || item.title || "").trim();
    const displayTitle = String(item.name || item.title || name).trim();
    if (!displayTitle) return;

    const priceNum = formatPriceNumber(item.price);
    const qty =
      (orderItems && (Number(orderItems[name]) || Number(orderItems[displayTitle]))) || 0;

    const photoList = getMenuPhotoList(item);
    const imgUrl = photoList[0] || "";
    const safeName = escapeHtml(name || displayTitle);
    const safeTitle = escapeHtml(displayTitle);
    const safeImg = imgUrl ? escapeHtml(imgUrl) : "";
    const safeImgTitle = escapeHtml(String(item.name || item.menuName || displayTitle).trim());

    const isSoldOut = normalizeMenuFlag(item, [
      "isSoldOut",
      "soldOut",
      "sold_out",
      "is_sold_out",
      "soldOutYn",
      "sold"
    ]);
    const isHot = normalizeMenuFlag(item, [
      "isHot",
      "hot",
      "hot_menu",
      "is_hot",
      "hotYn",
      "popular",
      "isPopular"
    ]);
    const isSelected = qty > 0;

    if (isSoldOut) {
      mHtml += `
        <div class="menu-item-card sold-out${isHot ? " hot-menu" : ""}">
          <div class="sold-out-badge-overlay"><div class="sold-out-badge-text">SOLD OUT</div></div>
          <div class="menu-card-top">
            ${safeImg ? `<img src="${safeImg}" class="menu-thumb" alt="${safeTitle}" data-menu-img-title="${safeImgTitle}">` : ""}
            <div class="menu-details">
              ${isHot ? `<div class="hot-badge-pill"><span class="hot-badge-fire">🔥</span><span>인기메뉴</span></div>` : ""}
              <div class="menu-title">${safeTitle}</div>
              <div class="menu-price">${priceNum > 0 ? priceNum.toLocaleString() + "원" : ""}</div>
            </div>
          </div>
          <div class="menu-card-bottom">
            <div class="item-qty-control">
              <button type="button" class="item-q-btn" disabled>-</button>
              <span style="min-width:24px; text-align:center; font-weight:700; font-size:14px;">0</span>
              <button type="button" class="item-q-btn" disabled>+</button>
            </div>
          </div>
        </div>
      `;
    } else {
      mHtml += `
        <div class="menu-item-card${isHot ? " hot-menu" : ""}${isSelected ? " selected-item" : ""}">
          <div class="menu-card-top">
            ${safeImg ? `<img src="${safeImg}" class="menu-thumb" alt="${safeTitle}" data-menu-img-title="${safeImgTitle}">` : ""}
            <div class="menu-details">
              ${isHot ? `<div class="hot-badge-pill"><span class="hot-badge-fire">🔥</span><span>인기메뉴</span></div>` : ""}
              <div class="menu-title">${safeTitle}${qty > 0 ? `<span class="selected-qty-badge">${qty}개</span>` : ""}</div>
              <div class="menu-price">${priceNum > 0 ? priceNum.toLocaleString() + "원" : ""}</div>
            </div>
          </div>
          <div class="menu-card-bottom">
            <div class="item-qty-control">
              <button type="button" class="item-q-btn" onclick="changeMainQty('${safeName}', false, -1)" ${qty <= 0 ? "disabled" : ""}>-</button>
              <span style="min-width:24px; text-align:center; font-weight:800; font-size:14px;">${qty}</span>
              <button type="button" class="item-q-btn" onclick="changeMainQty('${safeName}', false, 1)">+</button>
            </div>
          </div>
        </div>
      `;
    }
  });

  if (mHtml.length > 0) menuContainer.innerHTML = mHtml;

  let sHtml = "";
  sourceSauces.forEach((s) => {
    if (!s || typeof s !== "object") return;
    const name = String(s.shortName || s.name || s.title || "").trim();
    if (!name) return;

    const priceNum = formatPriceNumber(s.price);
    const qty = (sauceItems && Number(sauceItems[name])) || 0;
    const safeName = escapeHtml(name);
    const isSoldOut = normalizeMenuFlag(s, [
      "isSoldOut",
      "soldOut",
      "sold_out",
      "is_sold_out",
      "soldOutYn",
      "sold"
    ]);
    const isSelected = qty > 0;

    if (isSoldOut) {
      sHtml += `
        <div class="sauce-item-card sold-out">
          <div class="sold-out-badge-overlay"><div class="sold-out-badge-text">SOLD OUT</div></div>
          <div style="font-weight:700; font-size:13.5px; color:var(--text-main);">${safeName}</div>
          <div style="font-size:12.5px; color:var(--text-sub); font-weight:700;">${priceNum > 0 ? "+" + priceNum.toLocaleString() + "원" : "추가"}</div>
          <div class="sauce-card-bottom">
            <div class="item-qty-control">
              <button type="button" class="item-q-btn" disabled>-</button>
              <span style="min-width:22px; text-align:center; font-weight:700; font-size:13px;">0</span>
              <button type="button" class="item-q-btn" disabled>+</button>
            </div>
          </div>
        </div>
      `;
    } else {
      sHtml += `
        <div class="sauce-item-card${isSelected ? " selected-item" : ""}">
          <div style="font-weight:700; font-size:13.5px; color:var(--text-main);">${safeName}${qty > 0 ? `<span class="selected-qty-badge">${qty}개</span>` : ""}</div>
          <div style="font-size:12.5px; color:var(--text-sub); font-weight:700;">${priceNum > 0 ? "+" + priceNum.toLocaleString() + "원" : "추가"}</div>
          <div class="sauce-card-bottom">
            <div class="item-qty-control">
              <button type="button" class="item-q-btn" onclick="changeMainQty('${safeName}', true, -1)" ${qty <= 0 ? "disabled" : ""}>-</button>
              <span style="min-width:22px; text-align:center; font-weight:800; font-size:13px;">${qty}</span>
              <button type="button" class="item-q-btn" onclick="changeMainQty('${safeName}', true, 1)">+</button>
            </div>
          </div>
        </div>
      `;
    }
  });

  if (sHtml.length > 0) sauceContainer.innerHTML = sHtml;

  updateLiveSummary(orderItems, sauceItems, "mainSelectedSummaryList", "mainTotalPrice");
}

window.renderMenuAndSauceCards = renderMenuAndSauceCards;

function changeMainQty(itemName, isSauce, delta) {
  if (!itemName || !delta) return;
  const targetMap = isSauce ? sauceItems : orderItems;
  const currentQty = Number(targetMap[itemName] || 0);
  const nextQty = Math.max(0, currentQty + Number(delta));

  if (nextQty > 0) targetMap[itemName] = nextQty;
  else delete targetMap[itemName];

  renderMenuAndSauceCards();
  updateLiveSummary(orderItems, sauceItems, "mainSelectedSummaryList", "mainTotalPrice");
}

window.changeMainQty = changeMainQty;

function populateTimeSelect(selectId, selectedValue, isEditModal) {
  const sel = document.getElementById(selectId);
  if (!sel) return;

  const settingsObj =
    (typeof window !== "undefined" && (window.donkasSettings || window.latestSettingsData)) || {};

  const getNowMinsFallback = () => {
    try {
      const nowStr = new Date().toLocaleTimeString("en-GB", {
        timeZone: "Asia/Seoul",
        hour12: false,
        hour: "2-digit",
        minute: "2-digit"
      });
      const [h, m] = nowStr.split(":").map(Number);
      if (!Number.isNaN(h) && !Number.isNaN(m)) return h * 60 + m;
    } catch (_) {}
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  };

  const parseTimeToMinutesSafe = (val) => {
    if (typeof parseTimeToMinutes === "function") {
      const res = parseTimeToMinutes(val);
      if (typeof res === "number" && !Number.isNaN(res)) return res;
    }
    if (!val) return -1;
    const str = String(val).trim();
    const ampmMatch = str.match(/^(오전|오후)\s*(\d{1,2}):(\d{1,2})$/);
    if (ampmMatch) {
      let h = Number(ampmMatch[2]);
      const min = Number(ampmMatch[3]);
      if (ampmMatch[1] === "오후" && h < 12) h += 12;
      if (ampmMatch[1] === "오전" && h === 12) h = 0;
      return h * 60 + min;
    }
    const hmMatch = str.match(/^(\d{1,2}):(\d{1,2})$/);
    if (hmMatch) return Number(hmMatch[1]) * 60 + Number(hmMatch[2]);
    return -1;
  };

  const normalizeKoreanTimeLabelSafe = (val) => {
    if (typeof normalizeKoreanTimeLabel === "function") {
      return normalizeKoreanTimeLabel(val || "");
    }
    const mins = parseTimeToMinutesSafe(val);
    if (mins < 0) return String(val || "").trim();
    const h = Math.floor(mins / 60);
    const min = mins % 60;
    const ampm = h >= 12 ? "오후" : "오전";
    const h12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
    return `${ampm} ${h12}:${String(min).padStart(2, "0")}`;
  };

  const nowMins =
    typeof getCurrentKoreanMinutes === "function"
      ? getCurrentKoreanMinutes()
      : getNowMinsFallback();

  const isRawCook = isEditModal
    ? !!(document.getElementById("editCook2") && document.getElementById("editCook2").checked)
    : !!(document.getElementById("cook2") && document.getElementById("cook2").checked);

  const rawPrepMins = Number(settingsObj.prepMinutes ?? globalPrepMinutes ?? 0) || 0;
  const effectivePrepMins = isRawCook ? 0 : Math.max(0, rawPrepMins);
  const minAllowedMins = nowMins + effectivePrepMins;

  const startMins = Number(globalPickupStartHour) * 60 + Number(globalPickupStartMin);
  const endMins = Number(globalPickupCloseHour) * 60 + Number(globalPickupCloseMin);

  const timeSlots = [];
  for (let m = startMins; m <= endMins; m += 5) {
    const h = Math.floor(m / 60);
    const min = m % 60;
    const ampm = h >= 12 ? "오후" : "오전";
    const h12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
    timeSlots.push(`${ampm} ${h12}:${String(min).padStart(2, "0")}`);
  }

  const normalizedSelected = normalizeKoreanTimeLabelSafe(selectedValue || "");
  const origNormTime = isEditModal ? normalizeKoreanTimeLabelSafe(editOriginalPickupTime || "") : "";
  const origMins = origNormTime ? parseTimeToMinutesSafe(origNormTime) : -1;

  sel.innerHTML = "";
  const placeholderOpt = document.createElement("option");
  placeholderOpt.value = "";
  placeholderOpt.textContent = "-- 픽업 시간을 선택해 주세요 --";
  sel.appendChild(placeholderOpt);

  let matchedValueToSelect = "";

  timeSlots.forEach((tLabel) => {
    const slotMins = parseTimeToMinutesSafe(tLabel);
    const isPastNow = slotMins < nowMins;
    const isInDelayWindow = !isPastNow && effectivePrepMins > 0 && slotMins < minAllowedMins;
    const isMyOriginalReservedSlot = Boolean(
      isEditModal &&
        editAlreadyReserved &&
        origNormTime &&
        (tLabel === origNormTime || slotMins === origMins)
    );

    if (isPastNow && !isMyOriginalReservedSlot) return;

    const opt = document.createElement("option");
    opt.value = tLabel;

    if (isInDelayWindow && isMyOriginalReservedSlot) {
      opt.disabled = false;
      opt.dataset.isPrep = "0";
      opt.textContent = `${tLabel} (기존 예약시간·선택가능)`;
    } else if (isInDelayWindow) {
      opt.disabled = true;
      opt.dataset.isPrep = "1";
      opt.textContent = `${tLabel} (준비중)`;
    } else {
      opt.disabled = false;
      opt.dataset.isPrep = "0";
      opt.textContent = tLabel;
    }

    if (
      (normalizedSelected &&
        (tLabel === normalizedSelected ||
          slotMins === parseTimeToMinutesSafe(normalizedSelected)) &&
        !opt.disabled) ||
      (isEditModal && !normalizedSelected && isMyOriginalReservedSlot && !opt.disabled)
    ) {
      matchedValueToSelect = tLabel;
    }

    sel.appendChild(opt);
  });

  sel.value = matchedValueToSelect || "";
}

window.populateTimeSelect = populateTimeSelect;

function renderEditMenuAndSauceCards() {
  const menuContainer = document.getElementById("editMenuCardContainer");
  const sauceContainer = document.getElementById("editSauceCardContainer");
  if (!menuContainer || !sauceContainer) return;

  const menus = Array.isArray(menuList) ? menuList : [];
  const sauces = Array.isArray(sauceList) ? sauceList : [];
  const curMenus = editOrderItems || {};
  const origMenus = originalReservedItems || {};
  const curSauces = editSauceItems || {};

  let mHtml = "";
  menus.forEach((item) => {
    if (!item) return;
    const name = item.shortName || item.name || "";
    const displayTitle = item.name || name;
    const priceNum = formatPriceNumber(item.price);
    const qty = Number(curMenus[name] || 0);
    const origQty = Number(origMenus[name] || 0);
    const photoList = getMenuPhotoList(item);
    const imgUrl = photoList[0] || "";
    const safeImg = imgUrl ? escapeHtml(imgUrl) : "";
    const safeImgTitle = escapeHtml(String(item.name || item.menuName || displayTitle).trim());
    const safeName = escapeHtml(name);
    const safeTitle = escapeHtml(displayTitle);
    const isSoldOut = Boolean(item.isSoldOut || item.soldOut);
    const isHot = Boolean(item.isHot || item.hot);
    const isSelected = qty > 0;

    if (isSoldOut && qty === 0) {
      mHtml += `
        <div class="menu-item-card sold-out${isHot ? " hot-menu" : ""}">
          <div class="sold-out-badge-overlay"><div class="sold-out-badge-text">SOLD OUT</div></div>
          <div class="menu-card-top">
            ${safeImg ? `<img src="${safeImg}" class="menu-thumb" alt="${safeTitle}" data-menu-img-title="${safeImgTitle}">` : ""}
            <div class="menu-details">
              ${isHot ? `<div class="hot-badge-pill"><span class="hot-badge-fire">🔥</span><span>인기메뉴</span></div>` : ""}
              <div class="menu-title">${safeTitle}</div>
              <div class="menu-price">${priceNum > 0 ? priceNum.toLocaleString() + "원" : ""}</div>
            </div>
          </div>
          <div class="menu-card-bottom">
            <div class="item-qty-control">
              <button type="button" class="item-q-btn" disabled>-</button>
              <span style="min-width:24px; text-align:center; font-weight:700; font-size:14px;">0</span>
              <button type="button" class="item-q-btn" disabled>+</button>
            </div>
          </div>
        </div>
      `;
    } else if (isSoldOut && qty > 0) {
      mHtml += `
        <div class="menu-item-card sold-out-reserved${isHot ? " hot-menu" : ""}${isSelected ? " selected-item" : ""}">
          <div class="menu-card-top">
            ${safeImg ? `<img src="${safeImg}" class="menu-thumb" alt="${safeTitle}" data-menu-img-title="${safeImgTitle}">` : ""}
            <div class="menu-details">
              ${isHot ? `<div class="hot-badge-pill"><span class="hot-badge-fire">🔥</span><span>인기메뉴</span></div>` : ""}
              <div class="menu-title">${safeTitle}<span class="sold-out-reserved-pill">품절·예약중${origQty > 0 ? ` · 기존 ${origQty}` : ""}</span></div>
              <div class="menu-price">${priceNum > 0 ? priceNum.toLocaleString() + "원" : ""}</div>
            </div>
          </div>
          <div class="menu-card-bottom">
            <div class="item-qty-control">
              <button type="button" class="item-q-btn" onclick="changeEditQty('${safeName}', false, -1)">-</button>
              <span style="min-width:24px; text-align:center; font-weight:800; font-size:14px;">${qty}</span>
              <button type="button" class="item-q-btn" disabled>+</button>
            </div>
          </div>
        </div>
      `;
    } else {
      mHtml += `
        <div class="menu-item-card${isHot ? " hot-menu" : ""}${isSelected ? " selected-item" : ""}">
          <div class="menu-card-top">
            ${safeImg ? `<img src="${safeImg}" class="menu-thumb" alt="${safeTitle}" data-menu-img-title="${safeImgTitle}">` : ""}
            <div class="menu-details">
              ${isHot ? `<div class="hot-badge-pill"><span class="hot-badge-fire">🔥</span><span>인기메뉴</span></div>` : ""}
              <div class="menu-title">${safeTitle}${qty > 0 ? `<span class="selected-qty-badge">${qty}개</span>` : ""}</div>
              <div class="menu-price">${priceNum > 0 ? priceNum.toLocaleString() + "원" : ""}</div>
            </div>
          </div>
          <div class="menu-card-bottom">
            <div class="item-qty-control">
              <button type="button" class="item-q-btn" onclick="changeEditQty('${safeName}', false, -1)" ${qty <= 0 ? "disabled" : ""}>-</button>
              <span style="min-width:24px; text-align:center; font-weight:800; font-size:14px;">${qty}</span>
              <button type="button" class="item-q-btn" onclick="changeEditQty('${safeName}', false, 1)">+</button>
            </div>
          </div>
        </div>
      `;
    }
  });
  menuContainer.innerHTML = mHtml;

  let sHtml = "";
  sauces.forEach((s) => {
    if (!s) return;
    const name = s.shortName || s.name || "";
    const priceNum = formatPriceNumber(s.price);
    const qty = Number(curSauces[name] || 0);
    const safeName = escapeHtml(name);
    const isSoldOut = Boolean(s.isSoldOut || s.soldOut);
    const isSelected = qty > 0;

    if (isSoldOut && qty === 0) {
      sHtml += `
        <div class="sauce-item-card sold-out">
          <div class="sold-out-badge-overlay"><div class="sold-out-badge-text">SOLD OUT</div></div>
          <div style="font-weight:700; font-size:13.5px; color:var(--text-main);">${safeName}</div>
          <div style="font-size:12.5px; color:var(--text-sub); font-weight:700;">${priceNum > 0 ? "+" + priceNum.toLocaleString() + "원" : "추가"}</div>
          <div class="sauce-card-bottom">
            <div class="item-qty-control">
              <button type="button" class="item-q-btn" disabled>-</button>
              <span style="min-width:22px; text-align:center; font-weight:700; font-size:13px;">0</span>
              <button type="button" class="item-q-btn" disabled>+</button>
            </div>
          </div>
        </div>
      `;
    } else {
      sHtml += `
        <div class="sauce-item-card${isSelected ? " selected-item" : ""}">
          <div style="font-weight:700; font-size:13.5px; color:var(--text-main);">${safeName}${qty > 0 ? `<span class="selected-qty-badge">${qty}개</span>` : ""}</div>
          <div style="font-size:12.5px; color:var(--text-sub); font-weight:700;">${priceNum > 0 ? "+" + priceNum.toLocaleString() + "원" : "추가"}</div>
          <div class="sauce-card-bottom">
            <div class="item-qty-control">
              <button type="button" class="item-q-btn" onclick="changeEditQty('${safeName}', true, -1)" ${qty <= 0 ? "disabled" : ""}>-</button>
              <span style="min-width:22px; text-align:center; font-weight:800; font-size:13px;">${qty}</span>
              <button type="button" class="item-q-btn" onclick="changeEditQty('${safeName}', true, 1)">+</button>
            </div>
          </div>
        </div>
      `;
    }
  });
  sauceContainer.innerHTML = sHtml;
}

window.renderEditMenuAndSauceCards = renderEditMenuAndSauceCards;

function syncNicknameUI() {
  const activeAuth = window.KakaoAuthManager || KakaoAuthManager;
  const sess = activeAuth && activeAuth.session ? activeAuth.session : {};
  const nickInput = document.getElementById("nickname");
  const memberBar = document.getElementById("kakaoMemberBar");
  const memberTitle = document.getElementById("kakaoMemberBarTitle");
  const memberSub = document.getElementById("kakaoMemberBarSub");
  const isEditing = isOrderFormEditingActive();

  if (sess && sess.kakaoId) {
    const nextClientId =
      typeof activeAuth.formatClientId === "function"
        ? activeAuth.formatClientId(sess.kakaoId)
        : "";
    clientId = nextClientId;
    window.clientId = nextClientId;

    if (sess.identifier) {
      globalUserNickname = sess.identifier;
      window.globalUserNickname = sess.identifier;
      if (nickInput) nickInput.value = sess.identifier;
    }

    if (memberBar) {
      memberBar.style.display = "flex";
      if (memberTitle) {
        memberTitle.textContent =
          sess.identifier || `${sess.kakaoNickname || ""}${sess.phone4 || ""}`;
      }
      if (memberSub) {
        memberSub.textContent = sess.kakaoNickname
          ? `카톡 ${sess.kakaoNickname} · 단골 연동`
          : "카카오 회원 연동됨";
      }
    }
  } else {
    clientId = "";
    window.clientId = "";
    if (memberBar) memberBar.style.display = "none";
    if (nickInput && !isEditing) nickInput.value = "";
  }
}

window.syncNicknameUI = syncNicknameUI;

let isSubmittingUncleFeedback = false;
let uncleFeedbackCloseTimer = null;

function toggleUncleFeedbackCard() {
  const panel = document.getElementById("uncleFeedbackPanel");
  const btn = document.getElementById("toggleUncleFeedbackBtn");
  const chevron = document.getElementById("uncleFeedbackChevron");
  if (!panel) return;

  if (panel.style.display === "block") {
    closeUncleFeedbackCard();
  } else {
    if (uncleFeedbackCloseTimer) {
      clearTimeout(uncleFeedbackCloseTimer);
      uncleFeedbackCloseTimer = null;
    }
    const thanksEl = document.getElementById("uncleFeedbackThanks");
    if (thanksEl) thanksEl.style.display = "none";
    panel.style.display = "block";
    if (btn) btn.setAttribute("aria-expanded", "true");
    if (chevron) chevron.classList.add("is-open");
    const input = document.getElementById("uncleFeedbackInput");
    if (input) setTimeout(() => input.focus(), 60);
  }
}

function closeUncleFeedbackCard() {
  if (uncleFeedbackCloseTimer) {
    clearTimeout(uncleFeedbackCloseTimer);
    uncleFeedbackCloseTimer = null;
  }
  const panel = document.getElementById("uncleFeedbackPanel");
  const btn = document.getElementById("toggleUncleFeedbackBtn");
  const chevron = document.getElementById("uncleFeedbackChevron");
  const thanksEl = document.getElementById("uncleFeedbackThanks");
  if (panel) panel.style.display = "none";
  if (thanksEl) thanksEl.style.display = "none";
  if (btn) btn.setAttribute("aria-expanded", "false");
  if (chevron) chevron.classList.remove("is-open");
}

function updateUncleFeedbackCounter() {
  const input = document.getElementById("uncleFeedbackInput");
  const countEl = document.getElementById("uncleFeedbackCount");
  if (!input || !countEl) return;
  countEl.textContent = `${input.value.length} / 400`;
}

function getUncleFeedbackIdentity() {
  const activeAuth = window.KakaoAuthManager || KakaoAuthManager;
  const sess = activeAuth && activeAuth.session ? activeAuth.session : {};
  const nickInput = document.getElementById("nickname");
  const dispNick = document.getElementById("displayNick");

  const nickname =
    (nickInput && nickInput.value ? nickInput.value.trim() : "") ||
    (dispNick && dispNick.textContent ? dispNick.textContent.trim() : "") ||
    sess.identifier ||
    sess.kakaoNickname ||
    globalUserNickname ||
    "고객";

  const kakaoId = sess.kakaoId ? String(sess.kakaoId).trim() : "";
  return { nickname, kakaoId };
}

async function submitUncleFeedback() {
  if (isSubmittingUncleFeedback) return;

  const input = document.getElementById("uncleFeedbackInput");
  const submitBtn = document.getElementById("submitUncleFeedbackBtn");
  const thanksEl = document.getElementById("uncleFeedbackThanks");
  if (!input) return;

  const message = input.value.trim();
  if (!message) {
    alert("남겨주실 의견을 한 줄이라도 적어주세요.");
    input.focus();
    return;
  }

  const { nickname, kakaoId } = getUncleFeedbackIdentity();
  isSubmittingUncleFeedback = true;
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = "전송 중...";
  }
  if (thanksEl) thanksEl.style.display = "none";

  try {
    await apiRequest("/api/feedback", {
      method: "POST",
      body: {
        nickname,
        kakao_id: kakaoId,
        feedback: message
      }
    });

    input.value = "";
    updateUncleFeedbackCounter();

    if (thanksEl) {
      thanksEl.textContent = "소중한 의견 남겨주셔서 감사합니다. 삼촌이 꼭 확인하겠습니다!";
      thanksEl.style.display = "block";
    }

    uncleFeedbackCloseTimer = setTimeout(() => {
      closeUncleFeedbackCard();
    }, 2400);
  } catch (err) {
    console.error("피드백 전송 실패:", err);
    alert("전송 중 잠시 문제가 생겼어요. 한 번만 다시 눌러주세요.");
  } finally {
    isSubmittingUncleFeedback = false;
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = "의견 보내기";
    }
  }
}

window.toggleUncleFeedbackCard = toggleUncleFeedbackCard;
window.closeUncleFeedbackCard = closeUncleFeedbackCard;
window.updateUncleFeedbackCounter = updateUncleFeedbackCounter;
window.getUncleFeedbackIdentity = getUncleFeedbackIdentity;
window.submitUncleFeedback = submitUncleFeedback;

function showAlreadyOrderedPlaceholder() {
  setLoadingSkeletonVisible(false);
  const closedEl = document.getElementById("closedNotice");
  const topEl = document.getElementById("topNoticeBox");
  const orderEl = document.getElementById("orderForm");
  const quickReorderEl = document.getElementById("quickReorderBox");
  const alreadyEl = document.getElementById("alreadyOrderedNotice");
  const doneEl = document.getElementById("pickupCompletedNotice");

  if (closedEl) closedEl.style.display = "none";
  if (topEl) topEl.style.display = "none";
  if (orderEl) orderEl.style.display = "none";
  if (quickReorderEl) quickReorderEl.style.display = "none";
  if (doneEl) doneEl.style.display = "none";
  if (alreadyEl) alreadyEl.style.display = "block";
}

window.showAlreadyOrderedPlaceholder = showAlreadyOrderedPlaceholder;

function parseDonkasTargetTimestamp(rawVal) {
  if (!rawVal) return NaN;
  if (typeof rawVal === "number") return Number.isFinite(rawVal) ? rawVal : NaN;
  if (rawVal && typeof rawVal.toDate === "function") {
    const d = rawVal.toDate();
    return d instanceof Date && !Number.isNaN(d.getTime()) ? d.getTime() : NaN;
  }
  const s = String(rawVal).trim();
  if (!s) return NaN;

  const m = s.match(
    /^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:[T\s](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/
  );
  if (m) {
    const dt = new Date(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      Number(m[4] || 0),
      Number(m[5] || 0),
      Number(m[6] || 0)
    );
    return Number.isNaN(dt.getTime()) ? NaN : dt.getTime();
  }

  const fallback = Date.parse(s);
  return Number.isNaN(fallback) ? NaN : fallback;
}

function formatDonkasHhMm(h, m, fbH, fbM) {
  const hh = h !== undefined && h !== null && h !== "" ? Number(h) : fbH;
  const mm = m !== undefined && m !== null && m !== "" ? Number(m) : fbM;
  return `${String(Number.isFinite(hh) ? hh : fbH).padStart(2, "0")}:${String(
    Number.isFinite(mm) ? mm : fbM
  ).padStart(2, "0")}`;
}

function ensurePreOpenCountdownOverlay() {
  let overlay = document.getElementById("donkasPreOpenCountdownOverlay");
  if (overlay) return overlay;

  overlay = document.createElement("div");
  overlay.id = "donkasPreOpenCountdownOverlay";
  overlay.style.cssText = `
    position: fixed;
    inset: 0;
    z-index: 99990;
    display: none;
    overflow-y: auto;
    background: #f5f2ec;
    color: #1c1917;
    font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Pretendard", "Noto Sans KR", sans-serif;
    padding: 20px 16px;
  `;

  overlay.innerHTML = `
    <div style="min-height:100%; display:flex; align-items:center; justify-content:center;">
      <div style="width:100%; max-width:440px; background:#fff; border:1px solid #e7e2d8; border-radius:22px; padding:28px 20px 24px; text-align:center;">
        <div style="font-size:13px; font-weight:700; color:#78716c; margin-bottom:6px;">장날동천 · 장보기좋은날 동천점</div>
        <h1 style="font-size:22px; font-weight:800; line-height:1.38; margin-bottom:10px;">잠시 정비 후<br>더 맛있게 찾아옵니다</h1>
        <div id="poDdayBadge" style="display:inline-block; font-size:13.5px; font-weight:800; color:#f9f6f0; background:#231f1d; padding:6px 16px; border-radius:999px; margin-bottom:12px;">D-DAY</div>
        <div style="display:grid; grid-template-columns:repeat(4,1fr); gap:8px; margin-bottom:16px;">
          <div style="background:#fcfaf6; border:1px solid #e5dec9; border-radius:14px; padding:12px 4px;"><div id="poCdDays" style="font-size:22px; font-weight:800;">00</div><div style="font-size:12px; color:#9a742b;">일</div></div>
          <div style="background:#fcfaf6; border:1px solid #e5dec9; border-radius:14px; padding:12px 4px;"><div id="poCdHours" style="font-size:22px; font-weight:800;">00</div><div style="font-size:12px; color:#9a742b;">시간</div></div>
          <div style="background:#fcfaf6; border:1px solid #e5dec9; border-radius:14px; padding:12px 4px;"><div id="poCdMins" style="font-size:22px; font-weight:800;">00</div><div style="font-size:12px; color:#9a742b;">분</div></div>
          <div style="background:#fcfaf6; border:1px solid #e5dec9; border-radius:14px; padding:12px 4px;"><div id="poCdSecs" style="font-size:22px; font-weight:800;">00</div><div style="font-size:12px; color:#9a742b;">초</div></div>
        </div>
        <div style="font-size:13px; background:#fcfaf6; border:1px solid #e7e0ce; border-radius:12px; padding:11px 12px; margin-bottom:14px;">오픈 예정<br><strong id="poOpenLabel">-</strong></div>
        <p id="poHoursNote" style="font-size:12.5px; color:#78716c; line-height:1.55;"></p>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);
  return overlay;
}

function applyPreOpenCountdownFromSettings(settingsObj) {
  const s = settingsObj && typeof settingsObj === "object" ? settingsObj : {};
  const rawDate = s.openDateTime || s.nextOpenDateTime || "";
  const targetMs = parseDonkasTargetTimestamp(rawDate);
  const nowMs = Date.now();
  const overlay = ensurePreOpenCountdownOverlay();

  if (window.__donkasPreOpenTimer) {
    clearInterval(window.__donkasPreOpenTimer);
    window.__donkasPreOpenTimer = null;
  }

  if (!Number.isFinite(targetMs) || targetMs <= nowMs) {
    overlay.style.display = "none";
    return false;
  }

  const openTimeTxt = formatDonkasHhMm(s.openHour, s.openMin, 9, 0);
  const closeTimeTxt = formatDonkasHhMm(s.closeHour, s.closeMin, 18, 30);
  const pickupStartTxt = formatDonkasHhMm(s.pickupStartHour, s.pickupStartMin, 15, 0);
  const pickupCloseTxt = formatDonkasHhMm(s.pickupCloseHour, s.pickupCloseMin, 20, 0);

  const openLabelEl = overlay.querySelector("#poOpenLabel");
  const hoursNoteEl = overlay.querySelector("#poHoursNote");
  if (openLabelEl) {
    openLabelEl.textContent = new Date(targetMs).toLocaleString("ko-KR", {
      year: "numeric",
      month: "long",
      day: "numeric",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit"
    });
  }
  if (hoursNoteEl) {
    hoursNoteEl.innerHTML = `오픈 후 예약시간 ${openTimeTxt} ~ ${closeTimeTxt}<br>픽업시간 ${pickupStartTxt} ~ ${pickupCloseTxt}`;
  }

  const elBadge = overlay.querySelector("#poDdayBadge");
  const elD = overlay.querySelector("#poCdDays");
  const elH = overlay.querySelector("#poCdHours");
  const elM = overlay.querySelector("#poCdMins");
  const elS = overlay.querySelector("#poCdSecs");
  const pad2 = (n) => (n < 10 ? "0" + n : String(n));

  function tickCountdown() {
    const diff = targetMs - Date.now();
    if (diff <= 0) {
      if (elBadge) elBadge.textContent = "D-DAY · 오픈!";
      clearInterval(window.__donkasPreOpenTimer);
      window.__donkasPreOpenTimer = null;
      overlay.style.display = "none";
      if (typeof renderMenuAndSauceCards === "function") renderMenuAndSauceCards();
      return;
    }
    const totalSec = Math.floor(diff / 1000);
    const ddayCount = Math.max(1, Math.ceil(diff / 86400000));
    if (elBadge) elBadge.textContent = `D-${ddayCount} · 오픈 카운트다운`;
    if (elD) elD.textContent = pad2(Math.floor(totalSec / 86400));
    if (elH) elH.textContent = pad2(Math.floor((totalSec % 86400) / 3600));
    if (elM) elM.textContent = pad2(Math.floor((totalSec % 3600) / 60));
    if (elS) elS.textContent = pad2(totalSec % 60);
  }

  overlay.style.display = "block";
  tickCountdown();
  window.__donkasPreOpenTimer = setInterval(tickCountdown, 1000);
  return true;
}

window.applyPreOpenCountdownFromSettings = applyPreOpenCountdownFromSettings;

Object.assign(window, {
  renderMenuAndSauceCards,
  renderEditMenuAndSauceCards,
  toggleUncleFeedbackCard,
  closeUncleFeedbackCard,
  updateUncleFeedbackCounter,
  submitUncleFeedback,
  openSecretCodeGateModal,
  closeSecretCodeGateModal,
  submitDirectWithoutSecretGate,
  handleSecretGateNormalSubmit,
  handleSecretGateDrawSubmit,
  resetToNewOrder,
  openNoticeModal,
  closeNoticeModal,
  openAdminAuthPrompt,
  showCustomAlert,
  closeCustomAlert,
  showModal,
  hideModal,
  reloadAfterSuccess,
  reloadAfterUpdateSuccess,
  openImageModal,
  closeImageModal,
  loadPreviousToForm,
  executeQuickReorder,
  cancelWarningOrder,
  confirmOrder,
  closeEventFailModal,
  openEventWinModal,
  submitEventPrizeChoice,
  openFortuneCookie,
  toggleEditDiffChips,
  openSearchModal,
  closeSearchModal,
  closeLockedModal,
  handleEditTimeSelectChange,
  changeEditQty,
  updateReservation,
  showClosedNoticeScreen,
  showOpenOrderScreen,
  handleMainCookTypeChange,
  handleEditCookTypeChange,
  openCookingGuideModal,
  closeCookingGuideModal,
  switchCookingGuideTab,
  handleTimeChange,
  closeConfirmReduce,
  showLuxuryMenuAlert,
  closeLuxuryMenuAlert,
  closeLuxurySoldOutModal,
  runFullAppInitialization,
  syncCustomerScreenWithSheet
});

function readSelectedPickupTime() {
  const candidates = [
    document.getElementById("pickupTimeSelect"),
    document.getElementById("pickupTime"),
    document.querySelector("#pickupTimeGroup select"),
    document.querySelector('select[name="pickupTime"]'),
    ...Array.from(document.querySelectorAll("select"))
  ].filter(Boolean);

  for (const sel of candidates) {
    const val = String(sel.value || "").trim();
    const text =
      sel.selectedIndex >= 0 && sel.options && sel.options[sel.selectedIndex]
        ? String(sel.options[sel.selectedIndex].textContent || "").trim()
        : "";
    if (val && !val.includes("선택") && val !== "none" && val !== "default") return val;
    if (text && !text.includes("선택")) return text;
  }
  return "";
}

function bindDonkasOrderFormOnce() {
  const orderForm = document.getElementById("orderForm");
  if (!orderForm || orderForm.dataset.d1Bound === "1") return;
  orderForm.dataset.d1Bound = "1";

  orderForm.addEventListener("submit", async (e) => {
    e.preventDefault();

    const activeAuth = window.KakaoAuthManager || KakaoAuthManager;
    const sess = activeAuth && activeAuth.session ? activeAuth.session : {};
    const effClientId = getEffectiveClientId(sess);
    const isAdminTest = (() => {
      try {
        return sessionStorage.getItem("isAdminTestMode") === "true";
      } catch (_) {
        return false;
      }
    })();

    const nick = String(
      sess.identifier || sess.kakaoNickname || globalUserNickname || ""
    ).trim();

    if (!nick && !isAdminTest) {
      const loginUrl =
        location.hostname === "127.0.0.1" || location.hostname === "localhost"
          ? "../login.html?redirect=" + encodeURIComponent("donkas/")
          : "/login?redirect=" + encodeURIComponent("donkas/");
      showCustomAlert("로그인 필요", "공동구매 로그인 후 돈가스 예약이 가능합니다.", () => {
        location.href = loginUrl;
      });
      return;
    }

    const finalNick = nick || "관리자테스트";
    const cookTypeEl = document.querySelector('input[name="cookType"]:checked');
    const cookTypeVal = cookTypeEl ? cookTypeEl.value : "튀겨서 포장";
    const pickupTimeVal = readSelectedPickupTime();

    const menuParts = [];
    const sauceParts = [];
    let totalPriceNum = 0;

    for (const [key, rawQty] of Object.entries(orderItems || {})) {
      const qty = Number(rawQty || 0);
      if (qty <= 0) continue;

      const foundSauce = sauceList.find((s) => s && (s.name === key || s.shortName === key));
      if (foundSauce) {
        sauceParts.push(`${foundSauce.shortName || foundSauce.name} ${qty}개`);
        totalPriceNum += formatPriceNumber(foundSauce.price) * qty;
        continue;
      }

      const foundMenu = menuList.find((m) => m && (m.name === key || m.shortName === key));
      menuParts.push(`${(foundMenu && (foundMenu.shortName || foundMenu.name)) || key} ${qty}개`);
      if (foundMenu) totalPriceNum += formatPriceNumber(foundMenu.price) * qty;
    }

    for (const [key, rawQty] of Object.entries(sauceItems || {})) {
      const qty = Number(rawQty || 0);
      if (qty <= 0) continue;
      const foundSauce = sauceList.find((s) => s && (s.name === key || s.shortName === key));
      sauceParts.push(`${(foundSauce && (foundSauce.shortName || foundSauce.name)) || key} ${qty}개`);
      if (foundSauce) totalPriceNum += formatPriceNumber(foundSauce.price) * qty;
    }

    if (menuParts.length === 0) {
      showCustomAlert("메뉴 선택", "메뉴를 1개 이상 선택해 주세요.");
      return;
    }

    if (!pickupTimeVal) {
      showPickupTimeInlineNotice(false);
      return;
    }

    await submitOrderToServer(
      {
        nickname: finalNick,
        clientId: effClientId,
        kakaoId: String(sess.kakaoId || "").trim(),
        kakaoNickname: String(sess.kakaoNickname || "").trim(),
        phone4: String(sess.phone4 || "").trim(),
        cookType: cookTypeVal,
        menuSummary: menuParts.join(", "),
        sauce: sauceParts.length > 0 ? sauceParts.join(", ") : "없음",
        pickupTime: pickupTimeVal,
        totalPrice: `${totalPriceNum.toLocaleString()}원`,
        items: Object.assign({}, orderItems)
      },
      false
    );
  });
}

document.addEventListener("DOMContentLoaded", function () {
  bindDonkasOrderFormOnce();
  runFullAppInitialization();
  setTimeout(() => {
    try {
      if (typeof renderMenuAndSauceCards === "function") renderMenuAndSauceCards();
      if (typeof renderEditMenuAndSauceCards === "function") renderEditMenuAndSauceCards();
    } catch (_) {}
  }, 250);
});