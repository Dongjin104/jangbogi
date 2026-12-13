// donkas-firestore.js (1부)
import { db } from "../firestore-store.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  query,
  where,
  onSnapshot,
  runTransaction
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

const DONKATSU_KAKAO_JS_KEY = "db06049bca3d739bbf1d8d9d0cad1b5b";
window.KAKAO_JS_KEY = DONKATSU_KAKAO_JS_KEY;
window.DONKATSU_KAKAO_JS_KEY = DONKATSU_KAKAO_JS_KEY;

const DONKAS_COLS = {
  SETTINGS: "donkas_settings",
  RESERVATIONS: "donkas_reservations",
  FEEDBACK: "donkas_feedback",
  PRESENCE: "donkas_presence"
};
const DONKAS_SETTINGS_DOC_ID = "main";

const ACTIVE_RESERVATION_STATUSES = new Set(["미확인", "확인", "대기", "접수", "조리중", "준비완료"]);

const DONKAS_SHEET_ID = "1Xcm2Ha8dkro4FT3lfBYfUtilXScNQFwFTF8j3J0csQ";
const DONKAS_MENU_SHEET_NAME = "메뉴판";

function parseSheetCellText(cell) {
  if (!cell) return "";
  if (cell.f !== undefined && cell.f !== null && String(cell.f).trim() !== "") {
    return String(cell.f).trim();
  }
  if (cell.v === undefined || cell.v === null) return "";
  return String(cell.v).trim();
}

function parseCsvRows(csvText) {
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    const next = csvText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r" && next === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i++;
    } else if (ch === "\n" || ch === "\r") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function parseSheetBool(rawVal) {
  const s = String(rawVal || "").trim().toLowerCase();
  return (
    s === "true" ||
    s === "1" ||
    s === "y" ||
    s === "yes" ||
    s === "o" ||
    s === "품절" ||
    s === "인기" ||
    s === "체크"
  );
}

const DONKAS_MENU_GID = "407158515";

async function fetchDonkasMenuAndSauceFromSheet() {
  const sheetId =
    typeof DONKAS_SHEET_ID !== "undefined"
      ? DONKAS_SHEET_ID
      : "1Xcm2Ha8dkro4FT3lfBYfUtilXScNQFwFTF8j3J0csQ";
  const sheetName =
    typeof DONKAS_MENU_SHEET_NAME !== "undefined"
      ? DONKAS_MENU_SHEET_NAME
      : "메뉴판";
  const gid =
    typeof DONKAS_MENU_GID !== "undefined"
      ? DONKAS_MENU_GID
      : "407158515";

  const candidateUrls = [
    `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gid}&_t=${Date.now()}`,
    `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(sheetName)}&_t=${Date.now()}`
  ];

  let csvText = "";
  for (const url of candidateUrls) {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (res.ok) {
        csvText = await res.text();
        if (csvText && csvText.trim().length > 0 && !csvText.trim().startsWith("<!DOCTYPE")) {
          break;
        }
        csvText = "";
      }
    } catch (e) { }
  }

  if (!csvText) {
    return { menuList: [], sauceList: [] };
  }

  const rows = parseCsvRows(csvText);
  const parsedMenus = [];
  const parsedSauces = [];
  let inSauceSection = false;

  for (let i = 1; i < rows.length; i++) {
    const cells = Array.isArray(rows[i]) ? rows[i] : [];
    const colA = String(cells[0] || "").trim();
    const colB = String(cells[1] || "").trim();
    const colC = String(cells[2] || "").trim();
    const colD = String(cells[3] || "").trim();
    const colE = String(cells[4] || "").trim();
    const colF = String(cells[5] || "").trim();

    if (!colA && !colB && !colC && !colD) continue;

    if (colA.includes("추가소스") || colA.includes("소스 분류")) {
      inSauceSection = true;
      continue;
    }

    const itemObj = {
      name: colA,
      shortName: colB || colA,
      price: formatPriceNumber(colC),
      image: colD,
      isSoldOut: parseSheetBool(colE),
      isHot: parseSheetBool(colF)
    };

    if (inSauceSection) {
      if (!colA) continue;
      parsedSauces.push(itemObj);
    } else {
      if (!colA) continue;
      parsedMenus.push(itemObj);
    }
  }

  return { menuList: parsedMenus, sauceList: parsedSauces };
}

function escapeHtml(str) {
  return String(str === null || str === undefined ? "" : str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeImageUrl(rawUrl) {
  const u = String(rawUrl || "").trim();
  if (!u) return "";
  if (u.includes("drive.google.com/uc?export=view&id=")) {
    const id = u.split("id=")[1].split("&")[0].trim();
    return /^[a-zA-Z0-9_-]+$/.test(id) ? `https://lh3.googleusercontent.com/d/${id}` : "";
  }
  if (/^https?:\/\//i.test(u)) {
    return u;
  }
  return "";
}

function purgeLegacyAdminKeyLocalStorage() {
  try {
    if (window.localStorage) {
      window.localStorage.removeItem("donkatsuAdminKey");
    }
  } catch (e) { }
}

function getAdminApiKeyValue() {
  purgeLegacyAdminKeyLocalStorage();
  try {
    const sessionKey = (window.sessionStorage && window.sessionStorage.getItem("donkatsuAdminKey")) || "";
    if (sessionKey) return String(sessionKey).trim();
  } catch (e) { }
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
  } catch (e) { }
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
    } catch (e) { }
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
    } catch (e) { }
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
      } catch (e) {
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
    } catch (e) { }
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
    } catch (e) {
      return null;
    }
  },
  getItem: function (key) {
    try {
      const lsVal = localStorage.getItem(key);
      if (lsVal !== null && lsVal !== undefined) return lsVal;
    } catch (e) { }
    return this.getCookie(key);
  },
  save: function (key, value) {
    if (value === null || value === undefined) return;
    try { localStorage.setItem(key, value); } catch (e) { }
    this.setCookie(key, value);
    this.setIDB(key, value);
  },
  load: async function (key) {
    let val = null;
    try { val = localStorage.getItem(key); } catch (e) { }
    if (val) {
      this.setCookie(key, val);
      this.setIDB(key, val);
      return val;
    }
    val = this.getCookie(key);
    if (val) {
      try { localStorage.setItem(key, val); } catch (e) { }
      this.setIDB(key, val);
      return val;
    }
    val = await this.getIDB(key);
    if (val) {
      try { localStorage.setItem(key, val); } catch (e) { }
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
let globalOpenDateTimestamp = 0;
let globalOpenDateRaw = "";
let globalIsPreOpenWait = false;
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
let pendingUpdatePayload = null;

let isSubmitting = false;
let isQuickSubmitting = false;
let isUpdatingReservation = false;
let currentCompletedCookType = "🍗 튀겨서 포장";
let userDismissedCompletedNotice = false;

let userInteractedWithForm = false;
let lastLiveSnapshotSignature = "";

let currentRenderedStatus = null;
let localOptimisticLockUntil = 0;
let scrollPosition = 0;

let openCountdownInterval = null;
let lastCountdownTargetMs = null;
let countdownTransitionInFlight = false;
let __lastCountdownTextMap = {};
let __lastCustomerRenderAt = 0;

let unsubscribeSettings = null;
let unsubscribeReservation = null;
let currentHeartbeatTimer = null;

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
  readGongguUser: function () {
    try {
      const raw = localStorage.getItem("gonggu_user");
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  },
  saveSession: function (data) {
    const normId = this.normalizeId(data.kakaoId !== undefined ? data.kakaoId : this.session.kakaoId);
    const kNick = data.kakaoNickname !== undefined ? String(data.kakaoNickname).trim() : this.session.kakaoNickname;
    const p4 = data.phone4 !== undefined ? String(data.phone4).replace(/[^0-9]/g, "").slice(-4) : this.session.phone4;
    const ident = data.identifier !== undefined ? String(data.identifier).trim() : (kNick && p4 ? kNick + p4 : this.session.identifier);
    this.session = { kakaoId: normId, kakaoNickname: kNick, phone4: p4, identifier: ident };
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
    const readVal = async (key) => {
      try {
        if (typeof TripleStorage !== "undefined" && typeof TripleStorage.load === "function") {
          const v = await TripleStorage.load(key);
          if (v !== null && v !== undefined && String(v).trim() !== "") return v;
        }
      } catch (e) { }
      try {
        const ls = localStorage.getItem(key);
        if (ls !== null && ls !== undefined && String(ls).trim() !== "") return ls;
      } catch (e) { }
      try {
        if (typeof TripleStorage !== "undefined" && typeof TripleStorage.getCookie === "function") {
          return TripleStorage.getCookie(key) || "";
        }
      } catch (e) { }
      return "";
    };

    let savedKakaoId = await readVal("donkatsu_kakao_id");
    let savedKakaoNick = await readVal("donkatsu_kakao_nick");
    let savedPhone4 = await readVal("donkatsu_phone4");
    let savedIdent = await readVal("savedNickname");

    if (!savedKakaoId && !savedKakaoNick && !savedIdent) {
      const gongguUser = this.readGongguUser();
      if (gongguUser) {
        const rawId = gongguUser.id || gongguUser.kakaoId || "";
        const nick = gongguUser.name || gongguUser.nickname || gongguUser.kakaoNickname || "공동구매회원";
        const phoneDigits = String(gongguUser.phone || "").replace(/[^0-9]/g, "");
        const p4FromGonggu = phoneDigits.slice(-4);
        const identFromGonggu = gongguUser.identifier || (nick + p4FromGonggu) || nick;

        savedKakaoId = rawId;
        savedKakaoNick = nick;
        savedPhone4 = p4FromGonggu;
        savedIdent = identFromGonggu;

        this.saveSession({
          kakaoId: rawId,
          kakaoNickname: nick,
          phone4: p4FromGonggu,
          identifier: identFromGonggu
        });
      }
    }

    const normId = this.normalizeId(savedKakaoId);
    this.session = {
      kakaoId: normId,
      kakaoNickname: savedKakaoNick ? String(savedKakaoNick).trim() : "",
      phone4: savedPhone4 ? String(savedPhone4).replace(/[^0-9]/g, "").slice(-4) : "",
      identifier: savedIdent ? String(savedIdent).trim() : ""
    };
    return this.session;
  },
  clearLocalSessionOnly: function () {
    this.session = { kakaoId: "", kakaoNickname: "", phone4: "", identifier: "" };
  },
  ensureSDKLoaded: function () { return Promise.resolve(false); },
  authorizeViaKakao: function () { return Promise.reject(new Error("카카오 로그인 모듈이 준비되지 않았습니다.")); }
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

async function fetchDonkasSettingsDoc() {
  try {
    const ref = doc(db, DONKAS_COLS.SETTINGS, DONKAS_SETTINGS_DOC_ID);
    const snap = await getDoc(ref);
    if (!snap.exists()) return {};

    const data = snap.data() || {};
    if (Array.isArray(data.menuList) && typeof menuList !== "undefined") {
      menuList = data.menuList;
    }
    if (Array.isArray(data.sauceList) && typeof sauceList !== "undefined") {
      sauceList = data.sauceList;
    }
    return data;
  } catch (e) {
    console.error("설정 문서 로드 실패:", e);
    return {};
  }
}

async function fetchActiveReservationForUser(sess, nickOverride = "") {
  const activeAuth = window.KakaoAuthManager || KakaoAuthManager;
  const s = sess || (activeAuth && activeAuth.session) || {};
  const effClientId = getEffectiveClientId(s);
  const rawKakaoId = s && s.kakaoId ? String(s.kakaoId).trim() : "";
  const nick = String(nickOverride || (s && s.identifier) || globalUserNickname || "").trim();

  if (!effClientId && !rawKakaoId && !nick) {
    return { result: "not_found" };
  }

  try {
    const colRef = collection(db, DONKAS_COLS.RESERVATIONS);
    const candidateDocs = new Map();

    const collectMatches = async (fieldName, val) => {
      if (!val) return;
      const q = query(colRef, where(fieldName, "==", val));
      const snap = await getDocs(q);
      snap.forEach((d) => {
        candidateDocs.set(d.id, { id: d.id, ...(d.data() || {}) });
      });
    };

    if (effClientId) await collectMatches("clientId", effClientId);
    if (rawKakaoId && rawKakaoId !== effClientId) await collectMatches("kakaoId", rawKakaoId);
    if (nick && candidateDocs.size === 0) await collectMatches("nickname", nick);

    if (candidateDocs.size === 0) {
      return { result: "not_found" };
    }

    const rows = Array.from(candidateDocs.values()).sort((a, b) => {
      const ta = Date.parse(a.updatedAt || a.createdAt || 0) || 0;
      const tb = Date.parse(b.updatedAt || b.createdAt || 0) || 0;
      return tb - ta;
    });

    const activeRow = rows.find((r) => ACTIVE_RESERVATION_STATUSES.has(String(r.status || "미확인").trim()));
    const chosen = activeRow || rows[0];

    return {
      result: "found",
      docId: chosen.id,
      rowIndex: chosen.rowIndex || chosen.id,
      nickname: chosen.nickname || nick,
      cookType: chosen.cookType || "🍗 튀겨서 포장",
      menu: chosen.menu || "",
      sauce: chosen.sauce || "없음",
      pickupTime: chosen.pickupTime || "",
      totalPrice: chosen.totalPrice || "0원",
      status: chosen.status || "미확인",
      eventPrize: chosen.eventPrize || ""
    };
  } catch (e) {
    return { result: "not_found" };
  }
}

function stopFirestoreListeners() {
  if (typeof unsubscribeSettings === "function") {
    try { unsubscribeSettings(); } catch (e) { }
    unsubscribeSettings = null;
  }
  if (typeof unsubscribeReservation === "function") {
    try { unsubscribeReservation(); } catch (e) { }
    unsubscribeReservation = null;
  }
}

function stopOrderStatusPolling() {
  stopLiveCustomerSync();
}

function stopLiveCustomerSync() {
  stopFirestoreListeners();
}

let unsubscribeMenuImagesDocs = null;
let latestSettingsMenuImagesMap = {};
let latestMenuImageDocEntriesByMenu = {};

function rebuildMergedDonkasMenuImages() {
  const merged = {};
  const allMenuKeys = new Set([
    ...Object.keys(latestSettingsMenuImagesMap || {}),
    ...Object.keys(latestMenuImageDocEntriesByMenu || {})
  ]);

  allMenuKeys.forEach((mKey) => {
    const cleanKey = String(mKey || "").trim();
    if (!cleanKey) return;
    const docItems = Array.isArray(latestMenuImageDocEntriesByMenu[cleanKey])
      ? latestMenuImageDocEntriesByMenu[cleanKey]
          .slice()
          .sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")))
          .map((x) => x.src)
          .filter(Boolean)
      : [];
    const legacyItems = Array.isArray(latestSettingsMenuImagesMap[cleanKey])
      ? latestSettingsMenuImagesMap[cleanKey].filter(Boolean)
      : [];
    merged[cleanKey] = [...docItems, ...legacyItems];
  });

  window.donkasMenuImages = merged;
}

function startMenuImagesCollectionSync() {
  if (typeof unsubscribeMenuImagesDocs === "function") {
    try { unsubscribeMenuImagesDocs(); } catch (e) {}
    unsubscribeMenuImagesDocs = null;
  }

  try {
    const colRef = collection(db, "donkas_menu_images");
    unsubscribeMenuImagesDocs = onSnapshot(colRef, (snap) => {
      if (document.hidden || isSubmitting || isQuickSubmitting || isUpdatingReservation) return;
      const grouped = {};
      snap.forEach((dSnap) => {
        const d = dSnap.data() || {};
        const mName = String(d.menuName || "").trim();
        const src = String(d.imageData || d.url || "").trim();
        if (!mName || !src) return;
        if (!grouped[mName]) grouped[mName] = [];
        grouped[mName].push({
          docId: dSnap.id,
          src,
          createdAt: d.createdAt || ""
        });
      });

      latestMenuImageDocEntriesByMenu = grouped;
      rebuildMergedDonkasMenuImages();

      if (typeof renderMenuAndSauceCards === "function") {
        renderMenuAndSauceCards();
      }
      if (typeof renderEditMenuAndSauceCards === "function") {
        renderEditMenuAndSauceCards();
      }
    }, () => {});
  } catch (e) {}
}

function startLiveCustomerSync() {
  stopFirestoreListeners();
  startMenuImagesCollectionSync();

  const isAdminTest = () => {
    try { return sessionStorage.getItem("isAdminTestMode") === "true"; } catch (e) { return false; }
  };

  try {
    const settingsRef = doc(db, DONKAS_COLS.SETTINGS, DONKAS_SETTINGS_DOC_ID);
    unsubscribeSettings = onSnapshot(settingsRef, (snap) => {
      if (document.hidden || isSubmitting || isQuickSubmitting || isUpdatingReservation) return;
      if (!snap.exists()) return;
      const settingsData = snap.data() || {};
      latestSettingsMenuImagesMap = (settingsData && typeof settingsData.menuImages === "object" && settingsData.menuImages !== null)
        ? settingsData.menuImages
        : {};
      rebuildMergedDonkasMenuImages();
      saveSettingsCache(settingsData);
      applySettingsObject(settingsData);

      const closedNow = Boolean(settingsData.isClosed) || (typeof checkClosedStatus === "function" && checkClosedStatus());
      if (closedNow && !isAdminTest() && typeof showClosedNoticeScreen === "function") {
        showClosedNoticeScreen();
        return;
      }

      if (typeof renderMenuAndSauceCards === "function") {
        renderMenuAndSauceCards();
      }
      if (typeof renderEditMenuAndSauceCards === "function") {
        renderEditMenuAndSauceCards();
      }
    }, () => { });
  } catch (e) { }

  const activeAuth = window.KakaoAuthManager || KakaoAuthManager;
  const sess = activeAuth && activeAuth.session ? activeAuth.session : {};
  const effClientId = getEffectiveClientId(sess);
  const rawKakaoId = sess && sess.kakaoId ? String(sess.kakaoId).trim() : "";
  const nick = String((sess && sess.identifier) || globalUserNickname || document.getElementById("nickname")?.value || "").trim();

  if (!effClientId && !rawKakaoId && !nick && !currentReservationDocId) return;

  const activeStatuses = new Set(["미확인", "확인", "대기", "접수", "조리중", "준비완료"]);

  const handleReservationDocsSnapshot = (candidateMap) => {
    if (document.hidden || isSubmitting || isQuickSubmitting || isUpdatingReservation) return;
    if (isPageSkeletonLoadingActive() && Date.now() < localOptimisticLockUntil) return;

    const activeStatuses = new Set(["미확인", "확인"]);

    const list = Array.from(candidateMap.values()).sort(
      (a, b) => (Date.parse(b.updatedAt || b.createdAt || 0) || 0) - (Date.parse(a.updatedAt || a.createdAt || 0) || 0)
    );

    const activeDoc = list.find((r) => activeStatuses.has(String(r.status || r.confirmStatus || "미확인").trim()));
    const chosen = activeDoc || (currentReservationDocId ? list.find((r) => r.id === currentReservationDocId) : null);

    if (!chosen) {
      const completedDoc = list.find((r) => String(r.status || r.confirmStatus || "").trim() === "완료");
      if (completedDoc) {
        currentReservationDocId = completedDoc.id;
        clearReservedSessionLock();
        const dismissed = userDismissedCompletedNotice || sessionStorage.getItem("donkatsu_dismissed_completed_v1") === "true";
        if (!dismissed && !isOrderFormEditingActive()) {
          saveCustomerStateCache({ type: "completed" });
          const pickupEl = document.getElementById("pickupCompletedNotice");
          const alreadyEl = document.getElementById("alreadyOrderedNotice");
          const topEl = document.getElementById("topNoticeBox");
          const orderFrm = document.getElementById("orderForm");
          const closedEl = document.getElementById("closedNotice");
          if (pickupEl) pickupEl.style.display = "block";
          if (alreadyEl) alreadyEl.style.display = "none";
          if (topEl) topEl.style.display = "none";
          if (orderFrm) orderFrm.style.display = "none";
          if (closedEl) closedEl.style.display = "none";
        }
        return;
      }

      clearReservedSessionLock();
      try { localStorage.removeItem("donkatsu_cached_customer_state_v2_kst"); } catch (e) { }
      if (!isOrderFormEditingActive() && !window.isEditingReservation) {
        const alreadyEl = document.getElementById("alreadyOrderedNotice");
        const pickupEl = document.getElementById("pickupCompletedNotice");
        const closedEl = document.getElementById("closedNotice");
        const topNoticeEl = document.getElementById("topNoticeBox");
        const orderFormEl = document.getElementById("orderForm");
        if (alreadyEl) alreadyEl.style.display = "none";
        if (pickupEl) pickupEl.style.display = "none";
        if (closedEl) closedEl.style.display = "none";
        if (topNoticeEl) topNoticeEl.style.display = "block";
        saveCustomerStateCache({ type: "new" });
        if (orderFormEl) {
          orderFormEl.style.display = "block";
          if (typeof renderMenuAndSauceCards === "function") renderMenuAndSauceCards();
          if (typeof populateTimeSelect === "function") populateTimeSelect("pickupTime", "", false);
          if (typeof handleMainCookTypeChange === "function") handleMainCookTypeChange();
        }
      }
      return;
    }

    currentReservationDocId = chosen.id;
    const st = String(chosen.status || chosen.confirmStatus || "미확인").trim();

    if (st === "완료") {
      clearReservedSessionLock();
      const dismissed = userDismissedCompletedNotice || sessionStorage.getItem("donkatsu_dismissed_completed_v1") === "true";
      if (!dismissed && !isOrderFormEditingActive()) {
        saveCustomerStateCache({ type: "completed" });
        const pickupEl = document.getElementById("pickupCompletedNotice");
        const alreadyEl = document.getElementById("alreadyOrderedNotice");
        const topEl = document.getElementById("topNoticeBox");
        const orderFrm = document.getElementById("orderForm");
        const closedEl = document.getElementById("closedNotice");
        if (pickupEl) pickupEl.style.display = "block";
        if (alreadyEl) alreadyEl.style.display = "none";
        if (topEl) topEl.style.display = "none";
        if (orderFrm) orderFrm.style.display = "none";
        if (closedEl) closedEl.style.display = "none";
      }
      return;
    }

    if (st === "취소") {
      currentReservationDocId = null;
      clearReservedSessionLock();
      try { localStorage.removeItem("donkatsu_cached_customer_state_v2_kst"); } catch (e) { }
      if (!isOrderFormEditingActive() && !window.isEditingReservation) {
        const alreadyEl = document.getElementById("alreadyOrderedNotice");
        const pickupEl = document.getElementById("pickupCompletedNotice");
        const closedEl = document.getElementById("closedNotice");
        const topNoticeEl = document.getElementById("topNoticeBox");
        const orderFormEl = document.getElementById("orderForm");
        if (alreadyEl) alreadyEl.style.display = "none";
        if (pickupEl) pickupEl.style.display = "none";
        if (closedEl) closedEl.style.display = "none";
        if (topNoticeEl) topNoticeEl.style.display = "block";
        saveCustomerStateCache({ type: "new" });
        if (orderFormEl) {
          orderFormEl.style.display = "block";
          if (typeof renderMenuAndSauceCards === "function") renderMenuAndSauceCards();
          if (typeof populateTimeSelect === "function") populateTimeSelect("pickupTime", "", false);
          if (typeof handleMainCookTypeChange === "function") handleMainCookTypeChange();
        }
      }
      return;
    }

    const resObj = {
      result: "found",
      docId: chosen.id,
      rowIndex: chosen.rowIndex || chosen.id,
      nickname: chosen.nickname || (sess && sess.identifier) || "",
      cookType: chosen.cookType || "튀겨서 포장",
      menu: chosen.menu || "",
      sauce: chosen.sauce || "없음",
      pickupTime: chosen.pickupTime || "",
      totalPrice: chosen.totalPrice || "0원",
      status: st,
      eventPrize: chosen.eventPrize || ""
    };

    if (typeof applyReservationLookupResult === "function") {
      applyReservationLookupResult(resObj);
    }
  };

  try {
    const resCol = collection(db, DONKAS_COLS.RESERVATIONS);
    const mergedMap = new Map();
    const unsubs = [];

    const bindQuery = (qRef) => {
      const unsub = onSnapshot(qRef, (snap) => {
        snap.forEach((d) => {
          mergedMap.set(d.id, { id: d.id, ...(d.data() || {}) });
        });
        handleReservationDocsSnapshot(mergedMap);
      }, () => { });
      unsubs.push(unsub);
    };

    if (effClientId) bindQuery(query(resCol, where("clientId", "==", effClientId)));
    if (rawKakaoId && rawKakaoId !== effClientId) bindQuery(query(resCol, where("kakaoId", "==", rawKakaoId)));
    if (nick) bindQuery(query(resCol, where("nickname", "==", nick)));
    if (currentReservationDocId) {
      const unsubDoc = onSnapshot(doc(db, DONKAS_COLS.RESERVATIONS, String(currentReservationDocId)), (dSnap) => {
        if (dSnap.exists()) {
          mergedMap.set(dSnap.id, { id: dSnap.id, ...(dSnap.data() || {}) });
          handleReservationDocsSnapshot(mergedMap);
        }
      }, () => { });
      unsubs.push(unsubDoc);
    }

    unsubscribeReservation = () => {
      unsubs.forEach((fn) => {
        try { fn(); } catch (e) { }
      });
    };
  } catch (e) { }
}

function startOrderStatusPolling() {
  startLiveCustomerSync();
}

async function syncCustomerScreenWithSheet(forceApply = false) {
  if (document.hidden || isSubmitting || isQuickSubmitting || isUpdatingReservation) return;
  if (!forceApply && isPageSkeletonLoadingActive()) return;
  if (!forceApply && Date.now() < localOptimisticLockUntil) return;

  const activeAuth = window.KakaoAuthManager || KakaoAuthManager;
  const sess = activeAuth && activeAuth.session ? activeAuth.session : {};
  if (!sess || !sess.kakaoId) return;
  if (enforcePhone4GateIfNeeded(sess)) return;

  const settingsData = await fetchDonkasSettingsDoc();
  if (Object.keys(settingsData).length > 0) {
    saveSettingsCache(settingsData);
    applySettingsObject(settingsData);
    if (settingsData.isBlocked) return;
  }

  const isAdminTest = (() => {
    try { return sessionStorage.getItem("isAdminTestMode") === "true"; } catch (e) { return false; }
  })();
  const isClosedNow = Boolean(settingsData.isClosed)
    || isOutsideReservationHoursNow()
    || (typeof checkClosedStatus === "function" && checkClosedStatus());
  if (isClosedNow && !isAdminTest) {
    if (typeof setLoadingSkeletonVisible === "function") setLoadingSkeletonVisible(false);
    showNotOperatingNotice();
    startHeartbeat();
    startLiveCustomerSync();
    restoreScrollIfSafe();
    return;
  }

  const resData = await fetchActiveReservationForUser(sess);
  if (resData && resData.result === "found") {
    currentReservationDocId = resData.docId || resData.rowIndex || currentReservationDocId;
    if (String(resData.status || "").trim() === "완료") {
      clearReservedSessionLock();
      const dismissed = userDismissedCompletedNotice || sessionStorage.getItem("donkatsu_dismissed_completed_v1") === "true";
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
}

async function sendHeartbeat(forceUpdateSheet = false) {
  const activeAuth = window.KakaoAuthManager || KakaoAuthManager;
  const sess = activeAuth && activeAuth.session ? activeAuth.session : {};
  const currentClientId = getEffectiveClientId(sess);
  if (!currentClientId) return;

  let nick = document.getElementById("nickname")?.value.trim() || sess.identifier || globalUserNickname || localStorage.getItem("savedNickname") || "";
  if (!nick && sess.kakaoNickname) {
    nick = sess.kakaoNickname + (sess.phone4 || "");
  }

  try {
    const presRef = doc(db, DONKAS_COLS.PRESENCE, currentClientId);
    const snap = await getDoc(presRef);
    const existing = snap.exists() ? (snap.data() || {}) : {};
    if (existing.blocked === true) {
      enforceBlockedOverlay(existing.blockReason || "");
      return;
    }
    await setDoc(presRef, {
      clientId: currentClientId,
      kakaoId: sess.kakaoId || currentClientId,
      nickname: nick || existing.nickname || "",
      blocked: Boolean(existing.blocked),
      lastSeenAt: new Date().toISOString()
    }, { merge: true });
  } catch (e) { }
}

function startHeartbeat() {
  if (currentHeartbeatTimer) clearInterval(currentHeartbeatTimer);
  sendHeartbeat(false);
  currentHeartbeatTimer = setInterval(() => {
    if (!document.hidden) {
      sendHeartbeat(false);
    }
  }, 25000);
}

// donkas-firestore.js (2부)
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
    const nick = String((payload && payload.nickname) || sess.identifier || globalUserNickname || "").trim();

    const settingsRef = doc(db, DONKAS_COLS.SETTINGS, DONKAS_SETTINGS_DOC_ID);
    const activeQuery = effClientId
      ? query(collection(db, DONKAS_COLS.RESERVATIONS), where("clientId", "==", effClientId))
      : null;
    const existingSnap = activeQuery ? await getDocs(activeQuery) : null;
    let duplicateActiveDoc = null;
    if (existingSnap) {
      existingSnap.forEach((d) => {
        const st = String((d.data() || {}).status || "미확인").trim();
        if (ACTIVE_RESERVATION_STATUSES.has(st)) {
          duplicateActiveDoc = d;
        }
      });
    }

    const parsedMenus = parseSummaryToMap(payload.menuSummary || "");
    const parsedSauces = parseSummaryToMap(payload.sauce || "");
    const newResRef = doc(collection(db, DONKAS_COLS.RESERVATIONS));

    const txResult = await runTransaction(db, async (transaction) => {
      if (duplicateActiveDoc) {
        const dupRef = doc(db, DONKAS_COLS.RESERVATIONS, duplicateActiveDoc.id);
        const dupSnap = await transaction.get(dupRef);
        if (dupSnap.exists() && ACTIVE_RESERVATION_STATUSES.has(String((dupSnap.data() || {}).status || "미확인").trim())) {
          return { result: "duplicate_nickname", message: "이미 진행 중인 예약이 있습니다." };
        }
      }

      const settingsSnap = await transaction.get(settingsRef);
      const settingsData = settingsSnap.exists() ? (settingsSnap.data() || {}) : {};

      if (settingsData.isBlocked) {
        return { result: "blocked", message: settingsData.blockMessage || "이용이 제한되었습니다." };
      }

      const nextMenus = Array.isArray(settingsData.menuList)
        ? settingsData.menuList.map((m) => Object.assign({}, m))
        : [];
      const nextSauces = Array.isArray(settingsData.sauceList)
        ? settingsData.sauceList.map((s) => Object.assign({}, s))
        : [];

      for (const [mName, reqQty] of Object.entries(parsedMenus)) {
        const idx = nextMenus.findIndex((m) => (m.shortName || m.name) === mName || m.name === mName);
        if (idx >= 0) {
          const item = nextMenus[idx];
          if (item.isSoldOut) {
            return { result: "out_of_stock", menuName: item.name || mName };
          }
          if (typeof item.stock === "number") {
            if (item.stock < reqQty) {
              return { result: "out_of_stock", menuName: item.name || mName };
            }
            const nextStock = item.stock - reqQty;
            item.stock = nextStock;
            if (nextStock <= 0) item.isSoldOut = true;
          }
        }
      }

      for (const [sName, reqQty] of Object.entries(parsedSauces)) {
        const idx = nextSauces.findIndex((s) => (s.shortName || s.name) === sName || s.name === sName);
        if (idx >= 0) {
          const sItem = nextSauces[idx];
          if (sItem.isSoldOut) {
            return { result: "out_of_stock", menuName: sItem.name || sName };
          }
          if (typeof sItem.stock === "number") {
            if (sItem.stock < reqQty) {
              return { result: "out_of_stock", menuName: sItem.name || sName };
            }
            const nextStock = sItem.stock - reqQty;
            sItem.stock = nextStock;
            if (nextStock <= 0) sItem.isSoldOut = true;
          }
        }
      }

      const nowIso = new Date().toISOString();
      const docPayload = {
        nickname: nick,
        clientId: effClientId,
        kakaoId: String(payload.kakaoId || sess.kakaoId || "").trim(),
        kakaoNickname: String(payload.kakaoNickname || sess.kakaoNickname || "").trim(),
        phone4: String(payload.phone4 || sess.phone4 || "").trim(),
        cookType: String(payload.cookType || "🍗 튀겨서 포장").trim(),
        menu: String(payload.menuSummary || "").trim(),
        sauce: String(payload.sauce || "없음").trim() || "없음",
        pickupTime: String(payload.pickupTime || "").trim(),
        totalPrice: String(payload.totalPrice || "0원").trim(),
        status: "미확인",
        eventPrize: showRoulette ? "선택대기" : "",
        createdAt: nowIso,
        updatedAt: nowIso
      };

      if (settingsSnap.exists()) {
        transaction.update(settingsRef, {
          menuList: nextMenus,
          sauceList: nextSauces,
          updatedAt: nowIso
        });
      }
      transaction.set(newResRef, docPayload);

      return {
        result: "success",
        docId: newResRef.id,
        eventPrize: docPayload.eventPrize,
        isWinner: Boolean(showRoulette),
        eventMenuList: Array.isArray(settingsData.eventMenuList) && settingsData.eventMenuList.length > 0
          ? settingsData.eventMenuList
          : cachedEventMenuList
      };
    });

    if (showRoulette) {
      if (typeof hideModal === "function") hideModal("rouletteModal");
    } else {
      if (typeof hideModal === "function") hideModal("orderSubmittingModal");
    }

    if (!txResult) {
      if (typeof showCustomAlert === "function") {
        showCustomAlert("전송 오류", "예약 처리 결과를 확인하지 못했습니다. 다시 시도해 주세요.");
      }
      return;
    }

    if (txResult.result === "blocked") {
      if (typeof enforceBlockedOverlay === "function") enforceBlockedOverlay(txResult.message);
      return;
    }

    if (txResult.result === "out_of_stock") {
      if (typeof showLuxurySoldOutModal === "function") showLuxurySoldOutModal(txResult.menuName || "선택 메뉴");
      return;
    }

    if (txResult.result === "duplicate_nickname") {
      if (typeof setReservedSessionLock === "function") setReservedSessionLock({ nickname: nick });
      if (typeof showCustomAlert === "function") {
        showCustomAlert("중복 예약 안내", txResult.message || "이미 접수된 예약이 존재합니다.");
      }
      await syncCustomerScreenWithSheet(true);
      return;
    }

    if (txResult.result === "success") {
      orderSucceeded = true;
      currentReservationDocId = txResult.docId;
      currentFoundRowIndex = txResult.docId;

      try {
        const lastSummaryData = {
          nickname: nick,
          cookType: payload.cookType,
          menu: payload.menuSummary,
          sauce: payload.sauce,
          pickupTime: payload.pickupTime,
          totalPrice: payload.totalPrice
        };
        if (typeof TripleStorage !== "undefined" && TripleStorage && typeof TripleStorage.save === "function") {
          TripleStorage.save("lastOrderSummary", JSON.stringify(lastSummaryData));
          TripleStorage.save("savedNickname", nick);
        }
        globalUserNickname = nick;
        lastLiveSnapshotSignature = "";
      } catch (e) { }

      if (typeof setReservedSessionLock === "function") {
        setReservedSessionLock({
          nickname: nick,
          pickupTime: payload.pickupTime,
          menu: payload.menuSummary
        });
      }

      const createdReservationObj = {
        result: "found",
        docId: txResult.docId,
        rowIndex: txResult.docId,
        nickname: nick,
        cookType: payload.cookType,
        menu: payload.menuSummary,
        sauce: payload.sauce,
        pickupTime: payload.pickupTime,
        totalPrice: payload.totalPrice,
        status: "미확인",
        eventPrize: txResult.eventPrize || ""
      };

      if (typeof saveCustomerStateCache === "function") {
        saveCustomerStateCache({ type: "active_order", reservation: createdReservationObj });
      }
      if (typeof renderActiveReservationNotice === "function") {
        renderActiveReservationNotice(createdReservationObj);
      }

      localOptimisticLockUntil = Date.now() + 3500;
      if (Array.isArray(txResult.eventMenuList) && txResult.eventMenuList.length > 0) {
        cachedEventMenuList = txResult.eventMenuList;
      }

      // 중복 팝업(successModal)을 띄우지 않고 바로 예약 완료 화면으로 이동
      if (typeof hideModal === "function") {
        hideModal("successModal");
      }

      if (showRoulette) {
        if (txResult.isWinner && typeof openEventWinModal === "function") {
          openEventWinModal(cachedEventMenuList);
        } else if (typeof showModal === "function") {
          showModal("eventFailModal");
        }
      } else {
        try {
          window.scrollTo({ top: 0, left: 0, behavior: "smooth" });
        } catch (e) {
          if (typeof preserveScrollPos === "function") preserveScrollPos(keptY);
        }
      }
    } else {
      if (typeof showCustomAlert === "function") {
        showCustomAlert("예약 안내", txResult.message || "예약 처리 중 문제가 발생했습니다.");
      }
    }
  } catch (err) {
    console.error("submitOrderToServer error:", err);
    if (showRoulette) {
      if (typeof hideModal === "function") hideModal("rouletteModal");
    } else {
      if (typeof hideModal === "function") hideModal("orderSubmittingModal");
    }
    if (!orderSucceeded && typeof showCustomAlert === "function") {
      showCustomAlert("네트워크 오류", "잠시 후 다시 시도해 주세요.");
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
      await updateDoc(doc(db, DONKAS_COLS.RESERVATIONS, String(targetDocId)), {
        eventPrize: String(prize || ""),
        updatedAt: new Date().toISOString()
      });
    }
  } catch (e) { }

  hideModal("eventWinModal");
  lastLiveSnapshotSignature = "";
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

  const realtimeStatus = latestRealtimeDoc
    ? String(latestRealtimeDoc.status || latestRealtimeDoc.confirmStatus || "미확인").trim()
    : "";

  if (realtimeStatus !== "미확인") {
    if (
      realtimeStatus === "확인" ||
      (typeof currentRenderedStatus !== "undefined" && currentRenderedStatus === "확인")
    ) {
      if (typeof showModal === "function") showModal("lockedModal");
      if (typeof preserveScrollPos === "function") preserveScrollPos(keptY);
      return;
    }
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
    const activeStatuses =
      typeof ACTIVE_RESERVATION_STATUSES !== "undefined" && ACTIVE_RESERVATION_STATUSES
        ? ACTIVE_RESERVATION_STATUSES
        : new Set(["미확인", "접수확인", "조리중", "준비중", "대기"]);

    const resCol = collection(db, DONKAS_COLS.RESERVATIONS);
    let matchedDoc = null;

    const candidates = [];
    const targetDocId =
      (latestRealtimeDoc && latestRealtimeDoc.id) ||
      (typeof currentReservationDocId !== "undefined" && currentReservationDocId) ||
      "";
    if (targetDocId) {
      candidates.push({ field: "__docId__", val: targetDocId });
    }
    if (effClientId) {
      candidates.push({ field: "clientId", val: effClientId });
    }
    if (sess.kakaoId) {
      candidates.push({ field: "kakaoId", val: String(sess.kakaoId).trim() });
    }
    if (nick) {
      candidates.push({ field: "nickname", val: nick });
    }

    for (const c of candidates) {
      if (c.field === "__docId__") {
        const snap = await getDoc(doc(db, DONKAS_COLS.RESERVATIONS, String(c.val)));
        if (snap.exists()) {
          const d = snap.data() || {};
          const st = String(d.status || d.confirmStatus || "미확인").trim();
          if (activeStatuses.has(st)) {
            matchedDoc = snap;
            break;
          }
        }
      } else {
        const qSnap = await getDocs(query(resCol, where(c.field, "==", c.val)));
        let foundUnconfirmed = null;
        let foundAnyActive = null;

        qSnap.forEach((dSnap) => {
          const d = dSnap.data() || {};
          const st = String(d.status || d.confirmStatus || "미확인").trim();
          if (!activeStatuses.has(st)) return;

          if (!foundAnyActive) foundAnyActive = dSnap;
          if (st === "미확인" && !foundUnconfirmed) {
            foundUnconfirmed = dSnap;
          }
        });

        matchedDoc = foundUnconfirmed || foundAnyActive;
        if (matchedDoc) break;
      }
    }

    const settingsSnap = await getDoc(doc(db, DONKAS_COLS.SETTINGS, DONKAS_SETTINGS_DOC_ID));
    if (settingsSnap.exists()) {
      const sData = settingsSnap.data() || {};
      if (typeof saveSettingsCache === "function") saveSettingsCache(sData);
      if (typeof applySettingsObject === "function") applySettingsObject(sData);
    }

    if (loadingBox) loadingBox.style.display = "none";

    if (!matchedDoc || !matchedDoc.exists()) {
      if (typeof hideModal === "function") hideModal("searchModal");
      if (typeof showCustomAlert === "function") {
        showCustomAlert("예약 조회", "수정 가능한 예약 내역을 찾지 못했습니다.");
      }
      if (typeof preserveScrollPos === "function") preserveScrollPos(keptY);
      return;
    }

    const raw = matchedDoc.data() || {};
    const data = Object.assign({}, raw, {
      id: matchedDoc.id,
      docId: matchedDoc.id,
      rowIndex: matchedDoc.id
    });

    const currentDocStatus = String(data.status || data.confirmStatus || "미확인").trim();
    if (typeof currentRenderedStatus !== "undefined") {
      currentRenderedStatus = currentDocStatus;
    }

    if (currentDocStatus === "확인") {
      if (typeof hideModal === "function") hideModal("searchModal");
      if (typeof renderActiveReservationNotice === "function") renderActiveReservationNotice(data);
      if (typeof showModal === "function") showModal("lockedModal");
      if (typeof preserveScrollPos === "function") preserveScrollPos(keptY);
      return;
    }

    if (typeof hideModal === "function") hideModal("lockedModal");
    if (typeof currentReservationDocId !== "undefined") currentReservationDocId = matchedDoc.id;
    if (typeof currentFoundRowIndex !== "undefined") currentFoundRowIndex = matchedDoc.id;
    if (typeof editAlreadyReserved !== "undefined") editAlreadyReserved = true;
    if (typeof editGraceWarnedOnce !== "undefined") editGraceWarnedOnce = false;

    const isRaw =
      String(data.cookType || "").includes("생고기") ||
      String(data.cookType || "").includes("비튀김");
    const editCook2 = document.getElementById("editCook2");
    const editCook1 = document.getElementById("editCook1");
    if (editCook2) editCook2.checked = isRaw;
    if (editCook1) editCook1.checked = !isRaw;

    const rawParsedMenus =
      typeof parseSummaryToMap === "function" ? parseSummaryToMap(data.menu || "") : {};
    editOrderItems = {};
    Object.keys(rawParsedMenus).forEach((k) => {
      const canon =
        typeof findCatalogCanonicalKey === "function" ? findCatalogCanonicalKey(k, false) : k;
      editOrderItems[canon] = (editOrderItems[canon] || 0) + rawParsedMenus[k];
    });

    const rawParsedSauces =
      typeof parseSummaryToMap === "function" ? parseSummaryToMap(data.sauce || "") : {};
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
        ? normalizeKoreanTimeLabel(data.pickupTime || "")
        : String(data.pickupTime || "").trim();
    if (typeof editOriginalPickupTime !== "undefined") {
      editOriginalPickupTime = normalizedPrevTime;
    }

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
      (typeof currentReservationDocId !== "undefined" ? currentReservationDocId : "") ||
      (typeof currentFoundRowIndex !== "undefined" ? currentFoundRowIndex : "") ||
      ""
    ).trim();
    if (!targetDocId) {
      if (typeof hideModal === "function") hideModal("updatingModal");
      showCustomAlert("수정 오류", "수정할 예약 문서를 찾지 못했습니다.");
      return;
    }

    const resRef = doc(db, DONKAS_COLS.RESERVATIONS, targetDocId);
    const settingsRef = doc(db, DONKAS_COLS.SETTINGS, DONKAS_SETTINGS_DOC_ID);

    const txResult = await runTransaction(db, async (transaction) => {
      const resSnap = await transaction.get(resRef);
      if (!resSnap.exists()) {
        return { result: "error", message: "예약 내역이 존재하지 않습니다." };
      }
      const prevRes = resSnap.data() || {};
      if (String(prevRes.status || "").trim() === "확인") {
        return { result: "locked" };
      }

      const settingsSnap = await transaction.get(settingsRef);
      const settingsData = settingsSnap.exists() ? (settingsSnap.data() || {}) : {};
      const nextMenus = Array.isArray(settingsData.menuList)
        ? settingsData.menuList.map((m) => Object.assign({}, m))
        : [];
      const nextSauces = Array.isArray(settingsData.sauceList)
        ? settingsData.sauceList.map((s) => Object.assign({}, s))
        : [];

      const baseMenuMap =
        typeof originalReservedItems !== "undefined" && originalReservedItems
          ? originalReservedItems
          : {};
      const baseSauceMap =
        typeof originalReservedSauceItems !== "undefined" && originalReservedSauceItems
          ? originalReservedSauceItems
          : {};

      for (const [mName, newQty] of Object.entries(editOrderItems || {})) {
        const oldQty = Number(baseMenuMap[mName] || 0);
        const diff = Number(newQty || 0) - oldQty;
        if (diff > 0) {
          const idx = nextMenus.findIndex(
            (m) => (m.shortName || m.name) === mName || m.name === mName
          );
          if (idx >= 0) {
            const item = nextMenus[idx];
            if (item.isSoldOut) return { result: "out_of_stock", menuName: item.name || mName };
            if (typeof item.stock === "number") {
              if (item.stock < diff) return { result: "out_of_stock", menuName: item.name || mName };
              item.stock -= diff;
              if (item.stock <= 0) item.isSoldOut = true;
            }
          }
        } else if (diff < 0) {
          const idx = nextMenus.findIndex(
            (m) => (m.shortName || m.name) === mName || m.name === mName
          );
          if (idx >= 0 && typeof nextMenus[idx].stock === "number") {
            nextMenus[idx].stock += Math.abs(diff);
            if (nextMenus[idx].stock > 0) nextMenus[idx].isSoldOut = false;
          }
        }
      }

      for (const [sName, newQty] of Object.entries(editSauceItems || {})) {
        const oldQty = Number(baseSauceMap[sName] || 0);
        const diff = Number(newQty || 0) - oldQty;
        if (diff > 0) {
          const idx = nextSauces.findIndex(
            (s) => (s.shortName || s.name) === sName || s.name === sName
          );
          if (idx >= 0) {
            const sItem = nextSauces[idx];
            if (sItem.isSoldOut) return { result: "out_of_stock", menuName: sItem.name || sName };
            if (typeof sItem.stock === "number") {
              if (sItem.stock < diff) return { result: "out_of_stock", menuName: sItem.name || sName };
              sItem.stock -= diff;
              if (sItem.stock <= 0) sItem.isSoldOut = true;
            }
          }
        } else if (diff < 0) {
          const idx = nextSauces.findIndex(
            (s) => (s.shortName || s.name) === sName || s.name === sName
          );
          if (idx >= 0 && typeof nextSauces[idx].stock === "number") {
            nextSauces[idx].stock += Math.abs(diff);
            if (nextSauces[idx].stock > 0) nextSauces[idx].isSoldOut = false;
          }
        }
      }

      const nowIso = new Date().toISOString();
      if (settingsSnap.exists()) {
        transaction.update(settingsRef, {
          menuList: nextMenus,
          sauceList: nextSauces,
          updatedAt: nowIso
        });
      }
      transaction.update(resRef, {
        cookType: newCookType,
        menu: menuSummary,
        sauce: sauceSummary,
        pickupTime: newTime,
        totalPrice: totalPriceStr,
        updatedAt: nowIso
      });

      return { result: "success" };
    });

    if (typeof hideModal === "function") hideModal("updatingModal");

    if (!txResult) {
      showCustomAlert("수정 오류", "수정 결과를 확인하지 못했습니다.");
      return;
    }

    if (txResult.result === "out_of_stock") {
      if (typeof showLuxurySoldOutModal === "function") {
        showLuxurySoldOutModal(txResult.menuName || "선택 메뉴");
      }
      return;
    }

    if (txResult.result === "locked") {
      if (typeof hideModal === "function") hideModal("searchModal");
      if (typeof showModal === "function") showModal("lockedModal");
      if (typeof syncCustomerScreenWithSheet === "function") {
        await syncCustomerScreenWithSheet(true);
      }
      return;
    }

    if (txResult.result === "success") {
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
        status:
          (typeof currentRenderedStatus !== "undefined" && currentRenderedStatus) || "미확인",
        eventPrize: document.getElementById("displayEventPrize")?.innerText || ""
      };

      if (typeof saveCustomerStateCache === "function") {
        saveCustomerStateCache({ type: "active_order", reservation: updatedObj });
      }
      if (typeof renderActiveReservationNotice === "function") {
        renderActiveReservationNotice(updatedObj);
      }

      // 완료 화면(#alreadyOrderedNotice) 상단 제목에 수정 반영 표시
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
      } catch (_) { }

      window.localOptimisticLockUntil = Date.now() + 3000;
      window.lastLiveSnapshotSignature = "";

      if (typeof hideModal === "function") {
        hideModal("searchModal");
        hideModal("updateSuccessModal");
      }
      if (typeof preserveScrollPos === "function") preserveScrollPos(keptY);
    } else {
      showCustomAlert("수정 안내", txResult.message || "예약 수정에 실패했습니다.");
    }
  } catch (e) {
    console.error("updateReservation 오류:", e);
    if (typeof hideModal === "function") hideModal("updatingModal");
    showCustomAlert("네트워크 오류", "예약 수정 중 오류가 발생했습니다.");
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

window.populateUpdateSuccessModalDetails = populateUpdateSuccessModalDetails;

window.populateUpdateSuccessModalDetails = populateUpdateSuccessModalDetails;

async function runFullAppInitialization() {
  const keptY = typeof captureScrollPos === "function" ? captureScrollPos() : 0;
  const restoreScrollIfSafe = () => {
    if (typeof __userScrolledSinceInit !== "undefined" && __userScrolledSinceInit) return;
    if (typeof preserveScrollPos === "function") preserveScrollPos(keptY);
  };

  if (typeof setLoadingSkeletonVisible === "function") setLoadingSkeletonVisible(true);

  try {
    if (typeof purgeLegacyAdminKeyLocalStorage === "function") purgeLegacyAdminKeyLocalStorage();

    const isAdminTest = (() => {
      try { return sessionStorage.getItem("isAdminTestMode") === "true"; } catch (e) { return false; }
    })();

    const initialSettings = await fetchDonkasSettingsDoc();
    if (Object.keys(initialSettings).length > 0 && typeof saveSettingsCache === "function") {
      saveSettingsCache(initialSettings);
    }

    if (initialSettings && initialSettings.isBlocked && !isAdminTest && typeof enforceBlockedOverlay === "function") {
      enforceBlockedOverlay(initialSettings.blockMessage || "");
      restoreScrollIfSafe();
      return;
    }

    if (typeof clearBlockedOverlay === "function") {
      clearBlockedOverlay();
    }

    if (typeof mountKakaoLoginModule === "function") await mountKakaoLoginModule();

    const activeAuth = window.KakaoAuthManager || KakaoAuthManager;
    let sess = activeAuth && typeof activeAuth.restoreSession === "function" ? await activeAuth.restoreSession() : {};
    if (typeof syncNicknameUI === "function") syncNicknameUI();

    if (!sess || !sess.kakaoId) {
      if (typeof setLoadingSkeletonVisible === "function") setLoadingSkeletonVisible(false);
      if (typeof hideAllMainContentSections === "function") hideAllMainContentSections();
      if (typeof showKakaoGateOverlay === "function") {
        showKakaoGateOverlay("login", "예약을 진행하려면 카카오톡 로그인이 필요합니다.");
      }
      startLiveCustomerSync();
      restoreScrollIfSafe();
      return;
    }

    if (typeof enforcePhone4GateIfNeeded === "function" && enforcePhone4GateIfNeeded(sess)) {
      if (typeof setLoadingSkeletonVisible === "function") setLoadingSkeletonVisible(false);
      restoreScrollIfSafe();
      return;
    }

    if (typeof hideKakaoGateOverlay === "function") hideKakaoGateOverlay();

    const settingsData = initialSettings && Object.keys(initialSettings).length > 0
      ? initialSettings
      : await fetchDonkasSettingsDoc();

    if (Object.keys(settingsData).length > 0) {
      saveSettingsCache(settingsData);
      applySettingsObject(settingsData);
      if (settingsData.isBlocked && !isAdminTest) {
        if (typeof setLoadingSkeletonVisible === "function") setLoadingSkeletonVisible(false);
        restoreScrollIfSafe();
        return;
      }
    }

    const isClosedNow = Boolean(settingsData.isClosed) || (typeof checkClosedStatus === "function" && checkClosedStatus());
    if (isClosedNow && !isAdminTest) {
      if (typeof showClosedNoticeScreen === "function") showClosedNoticeScreen();
      startHeartbeat();
      startLiveCustomerSync();
      restoreScrollIfSafe();
      return;
    }

    const resData = await fetchActiveReservationForUser(sess);
    if (typeof setLoadingSkeletonVisible === "function") setLoadingSkeletonVisible(false);

    if (resData && resData.result === "found") {
      currentReservationDocId = resData.docId || resData.rowIndex;
      if (String(resData.status || "").trim() === "완료") {
        clearReservedSessionLock();
        saveCustomerStateCache({ type: "completed" });
        const pickupEl = document.getElementById("pickupCompletedNotice");
        if (pickupEl) pickupEl.style.display = "block";
      } else {
        setReservedSessionLock({ nickname: resData.nickname, pickupTime: resData.pickupTime, menu: resData.menu });
        saveCustomerStateCache({ type: "active_order", reservation: resData });
        renderActiveReservationNotice(resData);
      }
    } else {
      clearReservedSessionLock();
      saveCustomerStateCache({ type: "new" });
      const closedEl = document.getElementById("closedNotice");
      const alreadyEl = document.getElementById("alreadyOrderedNotice");
      const pickupEl = document.getElementById("pickupCompletedNotice");
      const topEl = document.getElementById("topNoticeBox");
      const formEl = document.getElementById("orderForm");
      if (closedEl) closedEl.style.display = "none";
      if (alreadyEl) alreadyEl.style.display = "none";
      if (pickupEl) pickupEl.style.display = "none";
      if (topEl) topEl.style.display = "block";
      if (formEl) {
        formEl.style.display = "block";
        if (typeof renderMenuAndSauceCards === "function") renderMenuAndSauceCards();
        if (typeof populateTimeSelect === "function") populateTimeSelect("pickupTime", "", false);
        if (typeof handleMainCookTypeChange === "function") handleMainCookTypeChange();
      }
    }

    startHeartbeat();
    startLiveCustomerSync();
    restoreScrollIfSafe();
  } catch (err) {
    if (typeof setLoadingSkeletonVisible === "function") setLoadingSkeletonVisible(false);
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

function openSecretCodeGateModal(payload, isQuick = false) {
  pendingSecretGatePayload = payload || null;
  pendingSecretGateIsQuick = Boolean(isQuick);
  if (typeof showModal === "function") {
    showModal("secretCodeModal");
  } else {
    submitDirectWithoutSecretGate(pendingSecretGatePayload, pendingSecretGateIsQuick);
  }
}

function closeSecretCodeGateModal() {
  pendingSecretGatePayload = null;
  pendingSecretGateIsQuick = false;
  if (typeof hideModal === "function") {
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
  const inputEl = document.getElementById("secretCodeInput");
  const entered = inputEl ? String(inputEl.value || "").trim() : "";
  const valid = Boolean(serverSecretCode && entered && entered === String(serverSecretCode).trim());
  const payload = Object.assign({}, pendingSecretGatePayload || {}, {
    secretCode: entered,
    secretCodeValid: valid
  });
  const isQuick = pendingSecretGateIsQuick;
  closeSecretCodeGateModal();
  if (payload) submitOrderToServer(payload, isQuick);
}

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

  const anchorEl =
    selectEl?.closest(".form-group, .field-group, .input-group, .section-card, .order-section") ||
    selectEl?.parentElement ||
    null;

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
    } else if (anchorEl && anchorEl.parentNode) {
      anchorEl.appendChild(noticeEl);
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
    } catch (e) {
      selectEl.scrollIntoView();
    }
    setTimeout(() => {
      try {
        selectEl.focus({ preventScroll: true });
      } catch (e) {
        try { selectEl.focus(); } catch (_) { }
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

  const oldTempBanner = document.getElementById("customerConfirmStatusBanner");
  if (oldTempBanner && oldTempBanner.parentNode) {
    oldTempBanner.parentNode.removeChild(oldTempBanner);
  }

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
  try { localStorage.setItem("donkatsu_cached_settings_v1", JSON.stringify(obj || {})); } catch (e) { }
}

function loadSettingsCache() {
  try {
    const raw = localStorage.getItem("donkatsu_cached_settings_v1");
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function saveCustomerStateCache(stateObj) {
  try { localStorage.setItem("donkatsu_cached_customer_state_v2_kst", JSON.stringify(stateObj || {})); } catch (e) { }
}

function loadCustomerStateCache() {
  try {
    const raw = localStorage.getItem("donkatsu_cached_customer_state_v2_kst");
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function setReservedSessionLock(info) {
  try { sessionStorage.setItem("donkatsu_reserved_lock_v1", JSON.stringify(info || { locked: true })); } catch (e) { }
}

function clearReservedSessionLock() {
  try { sessionStorage.removeItem("donkatsu_reserved_lock_v1"); } catch (e) { }
}

function isReservedSessionLocked() {
  try { return Boolean(sessionStorage.getItem("donkatsu_reserved_lock_v1")); } catch (e) { return false; }
}

function enforcePhone4GateIfNeeded(sess) {
  return false;
}

function resetToNewOrder() {
  if (typeof isOrderFormEditingActive === "function" && isOrderFormEditingActive()) {
    const orderFrm = document.getElementById("orderForm");
    if (orderFrm && orderFrm.style.display === "block") {
      setLoadingSkeletonVisible(false);
      return;
    }
  }

  const activeAuth = window.KakaoAuthManager || KakaoAuthManager;
  const sess = activeAuth && activeAuth.session ? activeAuth.session : {};
  if (enforcePhone4GateIfNeeded(sess)) return;

  const keptY = captureScrollPos();
  clearReservedSessionLock();
  setLoadingSkeletonVisible(false);
  saveCustomerStateCache({ type: "new" });

  const pickupEl = document.getElementById("pickupCompletedNotice");
  if (pickupEl) pickupEl.style.display = "none";

  userDismissedCompletedNotice = true;
  try { sessionStorage.setItem("donkatsu_dismissed_completed_v1", "true"); } catch (e) { }

  const isClosed = typeof checkClosedStatus === "function" && checkClosedStatus();
  if (!isClosed) {
    const topEl = document.getElementById("topNoticeBox");
    const orderEl = document.getElementById("orderForm");
    if (topEl) topEl.style.display = "block";
    if (orderEl) orderEl.style.display = "block";
    if (typeof renderMenuAndSauceCards === "function") renderMenuAndSauceCards();
    if (typeof populateTimeSelect === "function") populateTimeSelect("pickupTime", "", false);
    if (typeof handleMainCookTypeChange === "function") handleMainCookTypeChange();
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
    try { window.sessionStorage.setItem("isAdminTestMode", "true"); } catch (e) { }
    try { window.localStorage.removeItem("isAdminTestMode"); } catch (e) { }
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

  const urls = rawList
    .map((u) => isSafeUrl(u))
    .filter(Boolean);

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

  if (typeof showModal === "function") {
    showModal("imageModal");
  }
  modalEl.classList.add("active", "show");
  modalEl.style.display = "flex";

  resetToFirstSlide();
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

(function syncThumbnailsOnLoad() {
  const refreshMenuCards = () => {
    try {
      if (typeof renderMenuAndSauceCards === "function") {
        renderMenuAndSauceCards();
      }
      if (typeof renderEditMenuAndSauceCards === "function") {
        renderEditMenuAndSauceCards();
      }
    } catch (err) {
      // 초기 DOM/데이터 준비 전 호출은 무시
    }
  };

  let currentMenuImages = window.donkasMenuImages;

  try {
    Object.defineProperty(window, "donkasMenuImages", {
      configurable: true,
      enumerable: true,
      get() {
        return currentMenuImages;
      },
      set(nextVal) {
        currentMenuImages = nextVal;
        requestAnimationFrame(refreshMenuCards);
      }
    });
  } catch (err) {
    // 속성 재정의 제한 환경 대비 폴백
  }

  window.addEventListener("DOMContentLoaded", () => {
    refreshMenuCards();
    setTimeout(refreshMenuCards, 250);
    setTimeout(refreshMenuCards, 800);
  });
  window.addEventListener("load", () => {
    refreshMenuCards();
    setTimeout(refreshMenuCards, 400);
  });
})();

(function initImageModalScrollLock() {
  if (window.__dkImageModalLockBound) return;
  window.__dkImageModalLockBound = true;

  let savedScrollY = 0;
  let isLocked = false;
  let touchStartX = 0;
  let touchStartY = 0;

  window.dkLockImageModalScroll = function () {
    if (isLocked) return;
    savedScrollY =
      window.scrollY ||
      window.pageYOffset ||
      document.documentElement.scrollTop ||
      0;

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

  document.addEventListener("touchstart", (e) => {
    if (!isLocked || !e.touches || !e.touches.length) return;
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
  }, { passive: true, capture: true });

  document.addEventListener("touchmove", (e) => {
    if (!isLocked || !e.cancelable || !e.touches || !e.touches.length) return;
    const modal = document.getElementById("imageModal");
    if (!modal) return;

    const dx = Math.abs(e.touches[0].clientX - touchStartX);
    const dy = Math.abs(e.touches[0].clientY - touchStartY);

    if (!modal.contains(e.target) || dy > dx) {
      e.preventDefault();
    }
  }, { passive: false, capture: true });

  document.addEventListener("wheel", (e) => {
    if (!isLocked || !e.cancelable) return;
    const modal = document.getElementById("imageModal");
    if (!modal || !modal.contains(e.target)) {
      e.preventDefault();
    }
  }, { passive: false, capture: true });
})();

const __origOpenImageModal = typeof openImageModal === "function" ? openImageModal : null;

window.openImageModal = function (listOrArg, ...rest) {
  if (typeof window.dkLockImageModalScroll === "function") {
    window.dkLockImageModalScroll();
  }
  if (typeof __origOpenImageModal === "function") {
    return __origOpenImageModal.call(this, listOrArg, ...rest);
  }
};

window.openMenuImageModal = function (menuTitle) {
  const rawKey = String(menuTitle || "").trim();
  const mapObj = (window.donkasMenuImages && typeof window.donkasMenuImages === "object")
    ? window.donkasMenuImages
    : {};

  let list = Array.isArray(mapObj[rawKey]) ? mapObj[rawKey] : [];

  if (list.length === 0 && rawKey) {
    const matchedKey = Object.keys(mapObj).find(
      (k) => String(k || "").trim() === rawKey
    );
    if (matchedKey && Array.isArray(mapObj[matchedKey])) {
      list = mapObj[matchedKey];
    }
  }

  const cleanList = list.filter(Boolean);
  if (cleanList.length > 0 && typeof window.openImageModal === "function") {
    if (typeof window.dkLockImageModalScroll === "function") {
      window.dkLockImageModalScroll();
    }
    window.openImageModal(cleanList);
  }
};

function closeImageModal() {
  if (typeof hideModal === "function") {
    hideModal("imageModal");
  } else {
    const modal = document.getElementById("imageModal");
    if (modal) {
      modal.classList.remove("active");
      modal.style.display = "none";
    }
  }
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
  try { summaryObj = JSON.parse(lastRaw); } catch (e) { }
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

  submitDirectWithoutSecretGate({
    action: "create",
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
  }, true);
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
      label.style.cssText = "display:flex; align-items:center; gap:8px; padding:8px; margin-bottom:4px; border-radius:8px; cursor:pointer; background:#FAFAF9; border:1px solid var(--border-color);";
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
  const activeAuth =
    (typeof window !== "undefined" && window.KakaoAuthManager) ||
    (typeof KakaoAuthManager !== "undefined" ? KakaoAuthManager : null);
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

  if (typeof globalFortuneEnabled !== "undefined" && globalFortuneEnabled === false) {
    section.style.display = "none";
    return;
  }

  section.style.display = "block";
  const storageKey = getFortuneCustomerStorageKey();
  let savedText = "";
  try {
    savedText = localStorage.getItem(storageKey) || "";
  } catch (e) {}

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
  } catch (e) {}

  const pool = getFortunePool();
  const picked = pool[Math.floor(Math.random() * pool.length)];
  const formatted = `"${picked}"`;

  try {
    localStorage.setItem(storageKey, formatted);
  } catch (e) {}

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
    return;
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
    if (sessionStorage.getItem("isAdminTestMode") === "true") {
      return;
    }
  } catch (e) { }

  if (typeof setLoadingSkeletonVisible === "function") {
    setLoadingSkeletonVisible(false);
  }
  if (typeof hideAllMainContentSections === "function") {
    hideAllMainContentSections();
  }

  const overlay = document.getElementById("maintenanceOverlay");
  if (!overlay) return;

  const trimmedMsg = String(customMessage || "").trim();
  if (trimmedMsg) {
    const innerCard = overlay.firstElementChild;
    const noticeBox =
      innerCard && innerCard.children.length >= 3
        ? innerCard.children[2]
        : null;
    if (noticeBox) {
      noticeBox.textContent = trimmedMsg;
    }
  }

  overlay.style.display = "flex";
  overlay.style.alignItems = "center";
  overlay.style.justifyContent = "center";
  overlay.style.zIndex = "9999";
}

function clearBlockedOverlay() {
  const overlay = document.getElementById("maintenanceOverlay");
  if (overlay) {
    overlay.style.display = "none";
  }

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
  if (timeRangeEl) {
    timeRangeEl.textContent = formatOperatingHoursText();
  }
  if (closedEl) {
    closedEl.style.display = "block";
  }
}

function applyPrepDelayToPickupSelect(selectEl) {
  const el = selectEl || document.getElementById("pickupTime");
  if (!el) return;

  const isRawCook = !!(document.getElementById("cook2") && document.getElementById("cook2").checked);
  const rawPrepMin = Math.max(0, Number(typeof globalPrepMinutes !== "undefined" ? globalPrepMinutes : 0) || 0);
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
    try { return sessionStorage.getItem("isAdminTestMode") === "true"; } catch (e) { return false; }
  })();

  if (s.isBlocked && !isAdminTest) {
    if (typeof enforceBlockedOverlay === "function") {
      enforceBlockedOverlay(s.blockMessage || "");
    }
    return;
  }

  clearBlockedOverlay();

  if (typeof applyPreOpenCountdownFromSettings === "function") {
    const countdownActive = applyPreOpenCountdownFromSettings(s);
    if (countdownActive && !isAdminTest) {
      if (typeof setLoadingSkeletonVisible === "function") {
        setLoadingSkeletonVisible(false);
      }
      return;
    }
  }

  const outsideHours = isOutsideReservationHoursNow();
  const closedNow = Boolean(s.isClosed)
    || outsideHours
    || (typeof checkClosedStatus === "function" && checkClosedStatus());

  if (closedNow && !isAdminTest) {
    showNotOperatingNotice();
    return;
  }

  if (typeof renderMenuAndSauceCards === "function") {
    renderMenuAndSauceCards();
  }

  const orderFormEl = document.getElementById("orderForm");
  const isOrderFormVisible = orderFormEl && window.getComputedStyle(orderFormEl).display !== "none";
  if (isOrderFormVisible) {
    const curP = document.getElementById("pickupTime");
    if (typeof populateTimeSelect === "function") {
      populateTimeSelect("pickupTime", curP ? curP.value : "", false);
    }
    applyPrepDelayToPickupSelect(curP);
  }

  if (typeof renderEditMenuAndSauceCards === "function") {
    renderEditMenuAndSauceCards();
  }
  const editModalEl = document.getElementById("searchModal");
  const isEditModalOpen = editModalEl && (editModalEl.classList.contains("active") || window.getComputedStyle(editModalEl).display !== "none");
  if (isEditModalOpen && typeof updateLiveSummary === "function") {
    updateLiveSummary(editOrderItems, editSauceItems, "editSelectedSummary", "editTotalPrice");
  }
  setTimeout(() => {
    if (typeof renderMenuAndSauceCards === "function") {
      renderMenuAndSauceCards();
    }
    if (typeof renderEditMenuAndSauceCards === "function") {
      renderEditMenuAndSauceCards();
    }
  }, 0);
}

function parseSummaryToMap(summaryStr) {
  const result = {};
  if (!summaryStr || summaryStr === "없음") return result;
  String(summaryStr).split(",").forEach((p) => {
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
  const found = list.find((item) => (item.shortName || item.name) === clean || item.name === clean);
  return found ? (found.shortName || found.name) : clean;
}



function getCurrentEditTotalPrice() {
  const el = document.getElementById("editTotalPrice");
  return el ? formatPriceNumber(el.innerText) : 0;
}
function mountKakaoLoginModule() { return Promise.resolve(); }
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
  const activeAuth =
    (typeof window !== "undefined" && window.KakaoAuthManager) ||
    (typeof KakaoAuthManager !== "undefined" ? KakaoAuthManager : null);
  const sess = activeAuth && activeAuth.session ? activeAuth.session : {};

  if (
    sess &&
    sess.kakaoId &&
    typeof hasValidPhone4 === "function" &&
    !hasValidPhone4(sess.phone4)
  ) {
    if (typeof enforcePhone4GateIfNeeded === "function") {
      enforcePhone4GateIfNeeded(sess);
    }
    return;
  }

  const gate = document.getElementById("kakaoGateOverlay");
  if (gate) {
    gate.style.display = "none";
  }
}

window.hideKakaoGateOverlay = hideKakaoGateOverlay;

function showClosedNoticeScreen() {
  if (typeof setLoadingSkeletonVisible === "function") {
    setLoadingSkeletonVisible(false);
  }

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
    orderForm.querySelectorAll(".form-group, .submit-btn, [class*='summary'], [class*='bottom']").forEach((child) => {
      child.style.setProperty("display", "none", "important");
    });
  }
}

function handleMainCookTypeChange() {
  if (typeof userInteractedWithForm !== "undefined") {
    userInteractedWithForm = true;
  }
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

  const sourceMenus = Array.isArray(window.menuList) && window.menuList.length > 0
    ? window.menuList
    : (typeof menuList !== "undefined" && Array.isArray(menuList) ? menuList : []);
  const sourceSauces = Array.isArray(window.sauceList) && window.sauceList.length > 0
    ? window.sauceList
    : (typeof sauceList !== "undefined" && Array.isArray(sauceList) ? sauceList : []);

  const currentMenus = Array.isArray(sourceMenus) ? sourceMenus : Object.values(sourceMenus || {});
  const currentSauces = Array.isArray(sourceSauces) ? sourceSauces : Object.values(sourceSauces || {});

  let mHtml = "";
  currentMenus.forEach((item) => {
    if (!item || typeof item !== "object") return;
    const name = String(item.shortName || item.name || item.title || "").trim();
    const displayTitle = String(item.name || item.title || name).trim();
    if (!displayTitle) return;

    const rawPrice = typeof formatPriceNumber === "function"
      ? formatPriceNumber(item.price)
      : Number(String(item.price || 0).replace(/[^0-9]/g, "") || 0);
    const priceNum = Number.isFinite(rawPrice) ? rawPrice : 0;
    const qty = (typeof orderItems !== "undefined" && orderItems && (Number(orderItems[name]) || Number(orderItems[displayTitle]))) || 0;

    let imgUrl = "";
    try {
      const baseImages = typeof extractMenuImageList === "function"
        ? extractMenuImageList(item.image || item.img || item.imageUrl || "")
        : (item.image ? [item.image] : []);
      const mapImages = (window.donkasMenuImages && typeof window.donkasMenuImages === "object")
        ? (window.donkasMenuImages[displayTitle] || window.donkasMenuImages[item.name] || [])
        : [];
      const list = [...(Array.isArray(baseImages) ? baseImages : []), ...(Array.isArray(mapImages) ? mapImages : [])].filter(Boolean);
      imgUrl = list[0] || "";
    } catch (e) {
      imgUrl = "";
    }

    const safeName = typeof escapeHtml === "function" ? escapeHtml(name || displayTitle) : String(name || displayTitle);
    const safeTitle = typeof escapeHtml === "function" ? escapeHtml(displayTitle) : String(displayTitle);
    const safeImg = imgUrl ? (typeof escapeHtml === "function" ? escapeHtml(imgUrl) : String(imgUrl)) : "";
    const safeModalTitle = safeTitle.replace(/'/g, "\\'");

    const isSoldOut = normalizeMenuFlag(item, ["isSoldOut", "soldOut", "sold_out", "is_sold_out", "soldOutYn", "sold"]);
    const isHot = normalizeMenuFlag(item, ["isHot", "hot", "hot_menu", "is_hot", "hotYn", "popular", "isPopular"]);
    const isSelected = qty > 0;

    if (isSoldOut) {
      mHtml += `
        <div class="menu-item-card sold-out${isHot ? " hot-menu" : ""}">
          <div class="sold-out-badge-overlay"><div class="sold-out-badge-text">SOLD OUT</div></div>
          <div class="menu-card-top">
            ${safeImg ? `<img src="${safeImg}" class="menu-thumb" alt="${safeTitle}" onclick="event.stopPropagation(); window.openMenuImageModal('${safeModalTitle}')">` : ""}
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
            ${safeImg ? `<img src="${safeImg}" class="menu-thumb" alt="${safeTitle}" onclick="event.stopPropagation(); window.openMenuImageModal('${safeModalTitle}')">` : ""}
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

  if (mHtml.length > 0) {
    menuContainer.innerHTML = mHtml;
  }

  let sHtml = "";
  currentSauces.forEach((s) => {
    if (!s || typeof s !== "object") return;
    const name = String(s.shortName || s.name || s.title || "").trim();
    if (!name) return;

    const rawPrice = typeof formatPriceNumber === "function"
      ? formatPriceNumber(s.price)
      : Number(String(s.price || 0).replace(/[^0-9]/g, "") || 0);
    const priceNum = Number.isFinite(rawPrice) ? rawPrice : 0;
    const qty = (typeof sauceItems !== "undefined" && sauceItems && Number(sauceItems[name])) || 0;
    const safeName = typeof escapeHtml === "function" ? escapeHtml(name) : String(name);
    const isSoldOut = normalizeMenuFlag(s, ["isSoldOut", "soldOut", "sold_out", "is_sold_out", "soldOutYn", "sold"]);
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

  if (sHtml.length > 0) {
    sauceContainer.innerHTML = sHtml;
  }

  if (typeof updateLiveSummary === "function") {
    updateLiveSummary(
      typeof orderItems !== "undefined" ? orderItems : {},
      typeof sauceItems !== "undefined" ? sauceItems : {},
      "mainSelectedSummaryList",
      "mainTotalPrice"
    );
  }
}

window.renderMenuAndSauceCards = renderMenuAndSauceCards;

function changeMainQty(itemName, isSauce, delta) {
  if (!itemName || !delta) return;

  if (typeof orderItems === "undefined" || !orderItems || typeof orderItems !== "object") {
    window.orderItems = {};
  }
  if (typeof sauceItems === "undefined" || !sauceItems || typeof sauceItems !== "object") {
    window.sauceItems = {};
  }

  const targetMap = isSauce ? sauceItems : orderItems;
  const currentQty = Number(targetMap[itemName] || 0);
  const nextQty = Math.max(0, currentQty + Number(delta));

  if (nextQty > 0) {
    targetMap[itemName] = nextQty;
  } else {
    delete targetMap[itemName];
  }

  if (typeof renderMenuAndSauceCards === "function") {
    renderMenuAndSauceCards();
  }

  if (typeof updateLiveSummary === "function") {
    updateLiveSummary(orderItems, sauceItems, "mainSelectedSummaryList", "mainTotalPrice");
  }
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
    } catch (_) { }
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
    if (hmMatch) {
      return Number(hmMatch[1]) * 60 + Number(hmMatch[2]);
    }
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

  const parseHourMinFromSetting = (rawVal, fallbackH, fallbackM) => {
    if (typeof rawVal === "number" && !Number.isNaN(rawVal)) {
      return [Math.floor(rawVal), 0];
    }
    if (!rawVal) return [fallbackH, fallbackM];
    const str = String(rawVal).trim();
    const mins = parseTimeToMinutesSafe(str);
    if (mins >= 0) {
      return [Math.floor(mins / 60), mins % 60];
    }
    return [fallbackH, fallbackM];
  };

  const resolveDelayMinutes = () => {
    const candidates = [
      settingsObj.prepMinutes,
      settingsObj.delayMinutes,
      typeof globalPrepMinutes !== "undefined" ? globalPrepMinutes : undefined
    ];
    for (const c of candidates) {
      const n = Number(c);
      if (Number.isFinite(n) && n > 0) return n;
    }
    for (const c of candidates) {
      const n = Number(c);
      if (Number.isFinite(n) && n >= 0) return n;
    }
    return 0;
  };

  const nowMins =
    typeof getCurrentKoreanMinutes === "function"
      ? getCurrentKoreanMinutes()
      : getNowMinsFallback();

  const isRawCook = isEditModal
    ? !!(document.getElementById("editCook2") && document.getElementById("editCook2").checked)
    : !!(document.getElementById("cook2") && document.getElementById("cook2").checked);

  const rawPrepMins = resolveDelayMinutes();
  const effectivePrepMins = isRawCook ? 0 : rawPrepMins;
  const minAllowedMins = nowMins + effectivePrepMins;

  const [defStartH, defStartM] = parseHourMinFromSetting(
    settingsObj.pickupStartTime ?? settingsObj.startPickupTime,
    15,
    0
  );
  const [defEndH, defEndM] = parseHourMinFromSetting(
    settingsObj.pickupEndTime ?? settingsObj.endPickupTime,
    20,
    0
  );

  const startHour = typeof globalPickupStartHour !== "undefined" ? Number(globalPickupStartHour) : defStartH;
  const startMin = typeof globalPickupStartMin !== "undefined" ? Number(globalPickupStartMin) : defStartM;
  const closeHour = typeof globalPickupCloseHour !== "undefined" ? Number(globalPickupCloseHour) : defEndH;
  const closeMin = typeof globalPickupCloseMin !== "undefined" ? Number(globalPickupCloseMin) : defEndM;

  const startMins = startHour * 60 + startMin;
  const endMins = closeHour * 60 + closeMin;

  const timeSlots = [];
  for (let m = startMins; m <= endMins; m += 5) {
    const h = Math.floor(m / 60);
    const min = m % 60;
    const ampm = h >= 12 ? "오후" : "오전";
    const h12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
    timeSlots.push(`${ampm} ${h12}:${String(min).padStart(2, "0")}`);
  }

  const normalizedSelected = normalizeKoreanTimeLabelSafe(selectedValue || "");
  const origRawTime = typeof editOriginalPickupTime !== "undefined" ? editOriginalPickupTime : "";
  const origReservedFlag = typeof editAlreadyReserved !== "undefined" ? editAlreadyReserved : false;
  const origNormTime = isEditModal ? normalizeKoreanTimeLabelSafe(origRawTime || "") : "";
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
    const isInDelayWindow =
      !isPastNow && effectivePrepMins > 0 && slotMins < minAllowedMins;
    const isMyOriginalReservedSlot = Boolean(
      isEditModal &&
      origReservedFlag &&
      origNormTime &&
      (tLabel === origNormTime || slotMins === origMins)
    );

    if (isPastNow && !isMyOriginalReservedSlot) {
      return;
    }

    const serverEntry =
      typeof findServerSlotEntry === "function" ? findServerSlotEntry(tLabel) : null;
    const loadInfo =
      typeof resolveSlotLoadInfo === "function"
        ? resolveSlotLoadInfo(tLabel, serverEntry)
        : {
          levelType: "",
          labelText: "",
          detailMsg: "",
          isLateBatch: false,
          totalLoad: 0
        };

    const opt = document.createElement("option");
    opt.value = tLabel;
    opt.dataset.loadLevel = loadInfo.levelType || "";
    opt.dataset.loadLabel = loadInfo.labelText || "";
    opt.dataset.loadMsg = loadInfo.detailMsg || "";
    opt.dataset.isLate = loadInfo.isLateBatch ? "1" : "0";
    opt.dataset.totalLoad = String(loadInfo.totalLoad ?? 0);

    if (isInDelayWindow && isMyOriginalReservedSlot) {
      opt.disabled = false;
      opt.dataset.isPrep = "0";
      opt.dataset.isGraceOriginal = "1";
      opt.className = "slot-grace";
      let text = `${tLabel} (기존 예약시간·선택가능)`;
      if (loadInfo.labelText) text += ` [${loadInfo.labelText}]`;
      opt.textContent = text;
    } else if (isInDelayWindow) {
      opt.disabled = true;
      opt.dataset.isPrep = "1";
      opt.className = "slot-prep";
      let text = `${tLabel} (준비중)`;
      if (loadInfo.labelText) text += ` [${loadInfo.labelText}]`;
      opt.textContent = text;
    } else {
      opt.disabled = false;
      opt.dataset.isPrep = "0";
      let text = tLabel;
      if (loadInfo.labelText) {
        text += ` [${loadInfo.labelText}]`;
        opt.className = loadInfo.levelType === "surge" ? "slot-surge" : "slot-busy";
      }
      opt.textContent = text;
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

  if (matchedValueToSelect) {
    sel.value = matchedValueToSelect;
  } else {
    sel.value = "";
  }
}

document.addEventListener("DOMContentLoaded", () => {
  const orderForm = document.getElementById("orderForm");
  if (!orderForm || orderForm.dataset.firestoreBound === "1") return;
  orderForm.dataset.firestoreBound = "1";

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
      if (val && !val.includes("선택") && val !== "none" && val !== "default") {
        return val;
      }
      if (text && !text.includes("선택")) {
        return text;
      }
    }
    return "";
  }

  orderForm.addEventListener("submit", async (e) => {
    e.preventDefault();

    const activeAuth =
      (typeof window !== "undefined" && window.KakaoAuthManager) ||
      (typeof KakaoAuthManager !== "undefined" ? KakaoAuthManager : null);
    const sess = activeAuth && activeAuth.session ? activeAuth.session : {};
    const effClientId =
      typeof getEffectiveClientId === "function" ? getEffectiveClientId(sess) : "";
    const nick = String(
      sess.identifier ||
      sess.kakaoNickname ||
      (typeof globalUserNickname !== "undefined" ? globalUserNickname : "") ||
      "테스트손님"
    ).trim();

    const cookTypeEl = document.querySelector('input[name="cookType"]:checked');
    const cookTypeVal = cookTypeEl
      ? cookTypeEl.value
      : typeof selectedCookType !== "undefined" && selectedCookType
        ? selectedCookType
        : "튀겨서 포장";

    const pickupTimeVal = readSelectedPickupTime();

    const itemsObj =
      typeof orderItems !== "undefined" && orderItems && typeof orderItems === "object"
        ? orderItems
        : {};

    const menuParts = [];
    const sauceParts = [];
    let totalPriceNum = 0;

    const menus = typeof menuList !== "undefined" && Array.isArray(menuList) ? menuList : [];
    const sauces = typeof sauceList !== "undefined" && Array.isArray(sauceList) ? sauceList : [];

    for (const [key, rawQty] of Object.entries(itemsObj)) {
      const qty = Number(rawQty || 0);
      if (qty <= 0) continue;

      const foundSauce = sauces.find(
        (s) => s && (s.name === key || s.shortName === key)
      );
      if (foundSauce) {
        sauceParts.push(`${foundSauce.shortName || foundSauce.name} ${qty}개`);
        totalPriceNum += Number(foundSauce.price || 0) * qty;
        continue;
      }

      const foundMenu = menus.find(
        (m) => m && (m.name === key || m.shortName === key)
      );
      menuParts.push(`${(foundMenu && (foundMenu.shortName || foundMenu.name)) || key} ${qty}개`);
      if (foundMenu) {
        totalPriceNum += Number(foundMenu.price || 0) * qty;
      }
    }

    if (menuParts.length === 0) {
      if (typeof showCustomAlert === "function") {
        showCustomAlert("메뉴 선택", "메뉴를 1개 이상 선택해 주세요.");
      } else {
        alert("메뉴를 1개 이상 선택해 주세요.");
      }
      return;
    }

    if (!pickupTimeVal) {
      if (typeof showPickupTimeInlineNotice === "function") {
        showPickupTimeInlineNotice(false);
      }
      return;
    }

    const payload = {
      nickname: nick,
      clientId: effClientId,
      kakaoId: String(sess.kakaoId || "").trim(),
      kakaoNickname: String(sess.kakaoNickname || "").trim(),
      phone4: String(sess.phone4 || "").trim(),
      cookType: cookTypeVal,
      menuSummary: menuParts.join(", "),
      sauce: sauceParts.length > 0 ? sauceParts.join(", ") : "없음",
      pickupTime: pickupTimeVal,
      totalPrice: `${totalPriceNum.toLocaleString()}원`,
      items: Object.assign({}, itemsObj)
    };

    if (typeof submitOrderToServer === "function") {
      await submitOrderToServer(payload, false);
    }
  });
});

function renderEditMenuAndSauceCards() {
  const menuContainer = document.getElementById("editMenuCardContainer");
  const sauceContainer = document.getElementById("editSauceCardContainer");
  if (!menuContainer || !sauceContainer) return;

  const safeEscape = (val) =>
    typeof escapeHtml === "function"
      ? escapeHtml(val)
      : String(val ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");

  const safePrice = (val) => {
    if (typeof formatPriceNumber === "function") return Number(formatPriceNumber(val) || 0);
    return Number(String(val ?? "0").replace(/[^0-9.-]/g, "")) || 0;
  };

  const menus = Array.isArray(menuList) ? menuList : (Array.isArray(window.menuList) ? window.menuList : []);
  const sauces = Array.isArray(sauceList) ? sauceList : (Array.isArray(window.sauceList) ? window.sauceList : []);
  const curMenus = editOrderItems && typeof editOrderItems === "object" ? editOrderItems : {};
  const origMenus =
    originalReservedItems && typeof originalReservedItems === "object" ? originalReservedItems : {};
  const curSauces = editSauceItems && typeof editSauceItems === "object" ? editSauceItems : {};

  let mHtml = "";
  menus.forEach((item) => {
    if (!item) return;
    const name = item.shortName || item.name || "";
    const displayTitle = item.name || name;
    const priceNum = safePrice(item.price);
    const qty = Number(curMenus[name] || 0);
    const origQty = Number(origMenus[name] || 0);
    const safeName = safeEscape(name);
    const safeTitle = safeEscape(displayTitle);
    const baseImages = typeof extractMenuImageList === "function"
      ? extractMenuImageList(item.image || "")
      : (item.image ? [item.image] : []);

    const mapImages = (window.donkasMenuImages && typeof window.donkasMenuImages === "object")
      ? (window.donkasMenuImages[displayTitle] || window.donkasMenuImages[item.name] || [])
      : [];

    const imgList = [...baseImages, ...(Array.isArray(mapImages) ? mapImages : [])].filter(Boolean);
    const safeImg = imgList[0] || "";
    const isSoldOut = Boolean(item.isSoldOut || item.soldOut);
    const isHot = Boolean(item.isHot || item.hot);
    const isSelected = qty > 0;

    if (isSoldOut && qty === 0) {
      mHtml += `
        <div class="menu-item-card sold-out${isHot ? " hot-menu" : ""}">
          <div class="sold-out-badge-overlay"><div class="sold-out-badge-text">SOLD OUT</div></div>
          <div class="menu-card-top">
            ${safeImg ? `<img src="${safeEscape(safeImg)}" class="menu-thumb" alt="${safeTitle}" onclick="event.stopPropagation(); window.openMenuImageModal('${safeTitle.replace(/'/g, "\\'")}')">` : ""}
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
            ${safeImg ? `<img src="${safeEscape(safeImg)}" class="menu-thumb" alt="${safeTitle}" onclick="event.stopPropagation(); window.openMenuImageModal('${safeTitle.replace(/'/g, "\\'")}')">` : ""}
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
            ${safeImg ? `<img src="${safeEscape(safeImg)}" class="menu-thumb" alt="${safeTitle}" onclick="event.stopPropagation(); window.openMenuImageModal('${safeTitle.replace(/'/g, "\\'")}')">` : ""}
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
    const priceNum = safePrice(s.price);
    const qty = Number(curSauces[name] || 0);
    const safeName = safeEscape(name);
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

function syncNicknameUI() {
  const activeAuth =
    (typeof window !== "undefined" && window.KakaoAuthManager) ||
    (typeof KakaoAuthManager !== "undefined" ? KakaoAuthManager : null);
  const sess = activeAuth && activeAuth.session ? activeAuth.session : {};
  const nickInput = document.getElementById("nickname");
  const memberBar = document.getElementById("kakaoMemberBar");
  const memberTitle = document.getElementById("kakaoMemberBarTitle");
  const memberSub = document.getElementById("kakaoMemberBarSub");

  const isEditing =
    typeof isOrderFormEditingActive === "function" ? isOrderFormEditingActive() : false;

  if (sess && sess.kakaoId) {
    const nextClientId =
      typeof activeAuth.formatClientId === "function"
        ? activeAuth.formatClientId(sess.kakaoId)
        : "";
    if (typeof clientId !== "undefined") clientId = nextClientId;
    window.clientId = nextClientId;

    if (sess.identifier) {
      if (typeof globalUserNickname !== "undefined") globalUserNickname = sess.identifier;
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
    if (typeof clientId !== "undefined") clientId = "";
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
    if (input) {
      setTimeout(() => input.focus(), 60);
    }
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
  const activeAuth =
    (typeof window !== "undefined" && window.KakaoAuthManager) ||
    (typeof KakaoAuthManager !== "undefined" ? KakaoAuthManager : null);
  const sess = activeAuth && activeAuth.session ? activeAuth.session : {};
  const nickInput = document.getElementById("nickname");
  const dispNick = document.getElementById("displayNick");

  const nickname =
    (nickInput && nickInput.value ? nickInput.value.trim() : "") ||
    (dispNick && dispNick.textContent ? dispNick.textContent.trim() : "") ||
    sess.identifier ||
    sess.kakaoNickname ||
    (typeof globalUserNickname !== "undefined" ? globalUserNickname : "") ||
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
    const payload = {
      nickname: nickname,
      kakaoId: kakaoId,
      feedback: message,
      submittedAt: new Date().toISOString()
    };

    if (typeof db !== "undefined" && typeof addDoc === "function" && typeof collection === "function") {
      await addDoc(collection(db, "donkas_feedback"), {
        ...payload,
        createdAt: typeof serverTimestamp === "function" ? serverTimestamp() : new Date().toISOString()
      });
    } else if (typeof WEB_APP_URL !== "undefined" && WEB_APP_URL) {
      await fetch(WEB_APP_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: JSON.stringify({
          action: "submitCustomerFeedback",
          ...payload
        })
      });
    } else {
      throw new Error("Firestore DB not initialized");
    }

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
  if (typeof setLoadingSkeletonVisible === "function") {
    setLoadingSkeletonVisible(false);
  }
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

window.renderEditMenuAndSauceCards = renderEditMenuAndSauceCards;

window.populateTimeSelect = populateTimeSelect;

function parseDonkasTargetTimestamp(rawVal) {
  if (!rawVal) return NaN;
  if (typeof rawVal === "number") return Number.isFinite(rawVal) ? rawVal : NaN;
  if (rawVal && typeof rawVal.toDate === "function") {
    const d = rawVal.toDate();
    return d instanceof Date && !Number.isNaN(d.getTime()) ? d.getTime() : NaN;
  }
  const s = String(rawVal).trim();
  if (!s) return NaN;

  // "YYYY/MM/DD HH:mm" 또는 "YYYY-MM-DDTHH:mm" 또는 "YYYY-MM-DD HH:mm" 파싱
  const m = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:[T\s](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]) - 1;
    const day = Number(m[3]);
    const hour = Number(m[4] || 0);
    const min = Number(m[5] || 0);
    const sec = Number(m[6] || 0);
    const dt = new Date(year, month, day, hour, min, sec);
    return Number.isNaN(dt.getTime()) ? NaN : dt.getTime();
  }

  const fallback = Date.parse(s);
  return Number.isNaN(fallback) ? NaN : fallback;
}

function formatDonkasHhMm(h, m, fbH, fbM) {
  const hh = h !== undefined && h !== null && h !== "" ? Number(h) : fbH;
  const mm = m !== undefined && m !== null && m !== "" ? Number(m) : fbM;
  return `${String(Number.isFinite(hh) ? hh : fbH).padStart(2, "0")}:${String(Number.isFinite(mm) ? mm : fbM).padStart(2, "0")}`;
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
    <style>
      #donkasPreOpenCountdownOverlay * { box-sizing: border-box; margin: 0; padding: 0; word-break: keep-all; }
      #donkasPreOpenCountdownOverlay .po-center { min-height: 100%; display: flex; align-items: center; justify-content: center; }
      #donkasPreOpenCountdownOverlay .po-wrap { width: 100%; max-width: 440px; }
      #donkasPreOpenCountdownOverlay .po-panel {
        background: #ffffff;
        border: 1px solid #e7e2d8;
        border-radius: 22px;
        padding: 28px 20px 24px;
        box-shadow: 0 12px 32px rgba(28, 25, 23, 0.06);
        text-align: center;
      }
      #donkasPreOpenCountdownOverlay .po-eyebrow {
        display: inline-block;
        padding: 5px 12px;
        border-radius: 999px;
        background: #fcf8ef;
        border: 1px solid #e6d5b2;
        color: #b48a3c;
        font-size: 11.5px;
        font-weight: 800;
        letter-spacing: 0.04em;
        margin-bottom: 10px;
      }
      #donkasPreOpenCountdownOverlay .po-brand {
        font-size: 13px;
        font-weight: 700;
        color: #78716c;
        margin-bottom: 6px;
      }
      #donkasPreOpenCountdownOverlay .po-title {
        font-size: 22px;
        font-weight: 800;
        line-height: 1.38;
        letter-spacing: -0.02em;
        color: #1c1917;
        margin-bottom: 10px;
      }
      #donkasPreOpenCountdownOverlay .po-desc {
        font-size: 14px;
        line-height: 1.6;
        color: #57534e;
        margin-bottom: 20px;
      }
      #donkasPreOpenCountdownOverlay .po-badge {
        display: inline-block;
        font-size: 13.5px;
        font-weight: 800;
        color: #f9f6f0;
        background: #231f1d;
        border: 1px solid #d4b475;
        padding: 6px 16px;
        border-radius: 999px;
        margin-bottom: 12px;
        box-shadow: 0 4px 12px rgba(28, 25, 23, 0.12);
      }
      #donkasPreOpenCountdownOverlay .po-grid {
        display: grid;
        grid-template-columns: repeat(4, 1fr);
        gap: 8px;
        margin-bottom: 16px;
      }
      #donkasPreOpenCountdownOverlay .po-box {
        background: #fcfaf6;
        border: 1px solid #e5dec9;
        border-radius: 14px;
        padding: 12px 4px;
      }
      #donkasPreOpenCountdownOverlay .po-num {
        font-size: 22px;
        font-weight: 800;
        color: #1c1917;
        font-variant-numeric: tabular-nums;
        line-height: 1.2;
      }
      #donkasPreOpenCountdownOverlay .po-unit {
        font-size: 12px;
        font-weight: 700;
        color: #9a742b;
        margin-top: 3px;
      }
      #donkasPreOpenCountdownOverlay .po-schedule {
        font-size: 13px;
        color: #44403c;
        background: #fcfaf6;
        border: 1px solid #e7e0ce;
        border-radius: 12px;
        padding: 11px 12px;
        line-height: 1.5;
        margin-bottom: 18px;
      }
      #donkasPreOpenCountdownOverlay .po-schedule strong {
        color: #1c1917;
        font-weight: 800;
      }
      #donkasPreOpenCountdownOverlay .po-actions {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 10px;
        margin-bottom: 14px;
      }
      #donkasPreOpenCountdownOverlay .po-btn {
        appearance: none;
        border: 1px solid #ded7c8;
        background: #faf8f4;
        color: #1c1917;
        border-radius: 14px;
        padding: 13px 10px;
        font-size: 14px;
        font-weight: 800;
        cursor: pointer;
        transition: all 0.15s ease;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 3px;
      }
      #donkasPreOpenCountdownOverlay .po-btn.primary {
        background: #1f1b18;
        border-color: #1f1b18;
        color: #ffffff;
        box-shadow: 0 4px 12px rgba(28, 25, 23, 0.14);
      }
      #donkasPreOpenCountdownOverlay .po-btn.primary span.po-sub {
        color: #e6d5b2;
      }
      #donkasPreOpenCountdownOverlay .po-btn:active {
        transform: scale(0.98);
      }
      #donkasPreOpenCountdownOverlay .po-btn span.po-sub {
        font-size: 11.5px;
        font-weight: 600;
        color: #78716c;
      }
      #donkasPreOpenCountdownOverlay .po-hours {
        font-size: 12.5px;
        color: #78716c;
        line-height: 1.55;
      }
      #donkasPreOpenCountdownOverlay .po-modal-bg {
        position: fixed;
        inset: 0;
        background: rgba(28, 25, 23, 0.45);
        display: none;
        align-items: center;
        justify-content: center;
        padding: 20px;
        z-index: 99995;
      }
      #donkasPreOpenCountdownOverlay .po-modal-bg.open { display: flex; }
      #donkasPreOpenCountdownOverlay .po-modal-card {
        width: 100%;
        max-width: 390px;
        background: #ffffff;
        border: 1px solid #e5dec9;
        border-radius: 20px;
        padding: 22px 18px;
        text-align: left;
        box-shadow: 0 18px 40px rgba(28, 25, 23, 0.16);
      }
      #donkasPreOpenCountdownOverlay .po-modal-title {
        font-size: 17px;
        font-weight: 800;
        color: #1c1917;
        margin-bottom: 12px;
      }
      #donkasPreOpenCountdownOverlay .po-modal-list {
        list-style: none;
        display: flex;
        flex-direction: column;
        gap: 10px;
        margin-bottom: 18px;
        font-size: 13.5px;
        line-height: 1.55;
        color: #44403c;
      }
      #donkasPreOpenCountdownOverlay .po-modal-list li {
        padding-left: 10px;
        border-left: 3px solid #c9a45c;
      }
      #donkasPreOpenCountdownOverlay .po-modal-close {
        width: 100%;
        height: 44px;
        border: none;
        border-radius: 12px;
        background: #1f1b18;
        color: #ffffff;
        font-size: 14px;
        font-weight: 800;
        cursor: pointer;
      }
    </style>
    <div class="po-center">
      <div class="po-wrap">
        <section class="po-panel">
          <div class="po-eyebrow">OPEN COUNTDOWN</div>
          <div class="po-brand">장날동천 · 장보기좋은날 동천점</div>
          <h1 class="po-title">잠시 정비 후<br>더 맛있게 찾아옵니다</h1>
          <p class="po-desc">
            지금은 오픈 준비 중인 시간이에요.<br>
            오픈 시각까지 남은 시간이 실시간으로 흐릅니다.
          </p>
          <div class="po-badge" id="poDdayBadge">D-DAY</div>
          <div class="po-grid">
            <div class="po-box"><div class="po-num" id="poCdDays">00</div><div class="po-unit">일</div></div>
            <div class="po-box"><div class="po-num" id="poCdHours">00</div><div class="po-unit">시간</div></div>
            <div class="po-box"><div class="po-num" id="poCdMins">00</div><div class="po-unit">분</div></div>
            <div class="po-box"><div class="po-num" id="poCdSecs">00</div><div class="po-unit">초</div></div>
          </div>
          <div class="po-schedule">오픈 예정<br><strong id="poOpenLabel">-</strong></div>
          <div class="po-actions">
            <button type="button" class="po-btn primary" id="poBtnSamchon">
              삼촌 1:1 문의
              <span class="po-sub">카카오톡 오픈채팅 이동</span>
            </button>
            <button type="button" class="po-btn" id="poBtnRegularTip">
              단골 팁
              <span class="po-sub">오픈 직후 이용 요령</span>
            </button>
          </div>
          <p class="po-hours" id="poHoursNote"></p>
        </section>
      </div>
    </div>
    <div class="po-modal-bg" id="poInfoModal">
      <div class="po-modal-card">
        <div class="po-modal-title" id="poModalTitle">단골 팁</div>
        <ul class="po-modal-list" id="poModalBodyList"></ul>
        <button type="button" class="po-modal-close" id="poModalCloseBtn">확인했습니다</button>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);

  const modal = overlay.querySelector("#poInfoModal");
  const modalTitle = overlay.querySelector("#poModalTitle");
  const modalList = overlay.querySelector("#poModalBodyList");
  const closeBtn = overlay.querySelector("#poModalCloseBtn");

  function openPoModal(title, items) {
    if (!modal || !modalTitle || !modalList) return;
    modalTitle.textContent = title;
    modalList.innerHTML = items.map((t) => `<li>${t}</li>`).join("");
    modal.classList.add("open");
  }

  overlay.querySelector("#poBtnSamchon")?.addEventListener("click", () => {
    window.open("https://open.kakao.com/o/s5cl8IRi", "_blank", "noopener,noreferrer");
  });

  overlay.querySelector("#poBtnRegularTip")?.addEventListener("click", () => {
    openPoModal("오픈 직후 이용 팁", [
      "오픈 시각이 되면 설정된 예약 시간 기준으로 바로 주문이 열립니다.",
      "원하시는 픽업 시간대와 조리방식(튀김 / 비튀김), 추가소스를 미리 생각해 두시면 더 빠르게 예약할 수 있어요.",
      "급한 일정이나 문의가 있을 때는 [삼촌 1:1 문의]를 눌러 편하게 말씀해 주세요."
    ]);
  });

  closeBtn?.addEventListener("click", () => modal?.classList.remove("open"));
  modal?.addEventListener("click", (e) => {
    if (e.target === modal) modal.classList.remove("open");
  });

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

  const dt = new Date(targetMs);
  const openLabelEl = overlay.querySelector("#poOpenLabel");
  const hoursNoteEl = overlay.querySelector("#poHoursNote");
  if (openLabelEl) {
    openLabelEl.textContent = dt.toLocaleString("ko-KR", {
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
      if (elD) elD.textContent = "00";
      if (elH) elH.textContent = "00";
      if (elM) elM.textContent = "00";
      if (elS) elS.textContent = "00";
      if (window.__donkasPreOpenTimer) {
        clearInterval(window.__donkasPreOpenTimer);
        window.__donkasPreOpenTimer = null;
      }
      overlay.style.display = "none";
      if (typeof renderMenuAndSauceCards === "function") renderMenuAndSauceCards();
      return;
    }

    const totalSec = Math.floor(diff / 1000);
    const days = Math.floor(totalSec / 86400);
    const hours = Math.floor((totalSec % 86400) / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const ddayCount = Math.max(1, Math.ceil(diff / 86400000));

    if (elBadge) elBadge.textContent = `D-${ddayCount} · 오픈 카운트다운`;
    if (elD) elD.textContent = pad2(days);
    if (elH) elH.textContent = pad2(hours);
    if (elM) elM.textContent = pad2(mins);
    if (elS) elS.textContent = pad2(secs);
  }

  overlay.style.display = "block";
  tickCountdown();
  window.__donkasPreOpenTimer = setInterval(tickCountdown, 1000);
  return true;
}

window.applyPreOpenCountdownFromSettings = applyPreOpenCountdownFromSettings;

(function initSingleActiveReservationLock() {
  let unsubscribeActiveWatcher = null;
  let unsubscribeAccessWatcher = null;
  let firestoreModulePromise = null;
  let originalOpenSearchModalRef = null;
  let latestAccessBlocked = false;
  let latestActiveDoc = null;

  function getFirestoreMod() {
    if (!firestoreModulePromise) {
      firestoreModulePromise = import(
        "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js"
      );
    }
    return firestoreModulePromise;
  }

  async function resolveFirestoreDb() {
    if (window.db) return window.db;
    if (typeof db !== "undefined" && db) return db;
    try {
      const storeMod = await import("../firestore-store.js");
      if (storeMod && storeMod.db) return storeMod.db;
    } catch (e) {}
    return null;
  }

  function getUrlIdentityParams() {
    try {
      const sp = new URLSearchParams(window.location.search || "");
      return {
        ggId: String(sp.get("gg_id") || "").trim(),
        ggNick: String(sp.get("gg_nick") || "").trim(),
        ggIdent: String(sp.get("gg_ident") || "").trim(),
        ggP4: String(sp.get("gg_p4") || "").trim()
      };
    } catch (e) {
      return { ggId: "", ggNick: "", ggIdent: "", ggP4: "" };
    }
  }

  function extractCustomerIdentifiers() {
    const urlIds = getUrlIdentityParams();
    const ids = new Set();

    [urlIds.ggId, urlIds.ggNick, urlIds.ggIdent].forEach((v) => {
      const s = String(v || "").trim();
      if (s) ids.add(s);
    });

    const storages = [];
    try { storages.push(sessionStorage); } catch (e) {}
    try { storages.push(localStorage); } catch (e) {}

    storages.forEach((st) => {
      try {
        for (let i = 0; i < st.length; i++) {
          const k = String(st.key(i) || "");
          const val = String(st.getItem(k) || "").trim();

          if (k.startsWith("gg_id_")) {
            const rawId = k.replace(/^gg_id_/, "").split("_gg_nick_")[0].trim();
            if (rawId) ids.add(rawId);
            const nickPart = k.includes("_gg_nick_") ? k.split("_gg_nick_")[1].trim() : "";
            if (nickPart) ids.add(nickPart);
          }

          if (
            /nick|kakao|ident|user|customer|member/i.test(k) &&
            val &&
            val.length <= 60 &&
            !val.startsWith("{") &&
            !val.startsWith("[")
          ) {
            ids.add(val);
          }
        }
      } catch (e) {}
    });

    return Array.from(ids);
  }

  function pickActiveReservationFromSnapshot(snap, idList) {
    if (!snap || snap.empty || !idList || idList.length === 0) return null;

    const idSet = new Set(idList.map((x) => String(x || "").trim()).filter(Boolean));
    let found = null;

    snap.forEach((docSnap) => {
      if (found) return;
      const d = docSnap.data() || {};
      const st = String(d.status || d.confirmStatus || "미확인").trim();
      if (st !== "미확인" && st !== "확인") return;

      const candidates = [
        d.nickname,
        d.customerName,
        d.userName,
        d.name,
        d.kakaoId,
        d.kakaoNickname,
        d.clientId,
        d.deviceId,
        d.customerKey,
        d.ident,
        d.userId
      ]
        .map((x) => String(x || "").trim())
        .filter(Boolean);

      if (candidates.some((c) => idSet.has(c))) {
        found = { id: docSnap.id, ...d, status: st };
      }
    });

    return found;
  }

  function parseDateToMs(val) {
    if (!val) return NaN;
    if (typeof val === "number") return Number.isFinite(val) ? val : NaN;
    if (typeof val === "object") {
      if (typeof val.toMillis === "function") return val.toMillis();
      if (typeof val.seconds === "number") return val.seconds * 1000;
    }
    const str = String(val).trim();
    if (!str) return NaN;
    const parsed = Date.parse(str.replace(/\./g, "-").replace(" ", "T"));
    return Number.isFinite(parsed) ? parsed : NaN;
  }

  function evaluateSystemAutoBlock(d) {
    const dayMs = 1000 * 60 * 60 * 24;
    const nowMs = Date.now();

    const limitDaysRaw =
      d.limitDays ??
      d.accessDays ??
      d.maxDays ??
      d.expireDays ??
      d.periodDays ??
      window.__accessLimitDays ??
      30;
    const limitDays = Number(limitDaysRaw);
    const validLimitDays = Number.isFinite(limitDays) && limitDays > 0 ? limitDays : 30;

    const directElapsedRaw =
      d.elapsedDays ?? d.inactiveDays ?? d.daysSinceAccess ?? d.days;
    if (directElapsedRaw !== undefined && directElapsedRaw !== null && String(directElapsedRaw).trim() !== "") {
      const daysVal = Number(directElapsedRaw);
      if (Number.isFinite(daysVal)) {
        return daysVal > validLimitDays;
      }
    }

    const dateCandidates = [
      d.lastPurchaseAt,
      d.최근구매일,
      d["최근 구매(예약)일"],
      d.lastAccessAt,
      d.lastVisitAt,
      d.firstAccessAt,
      d.최초접속일
    ];

    for (const rawDate of dateCandidates) {
      const ms = parseDateToMs(rawDate);
      if (Number.isFinite(ms)) {
        const diffDays = (nowMs - ms) / dayMs;
        return diffDays > validLimitDays;
      }
    }

    const usageStatus = String(
      d.status || d.accessStatus || d.현재이용상태 || d.이용상태 || ""
    ).trim();
    if (usageStatus === "시스템 차단") return true;
    if (usageStatus === "시스템 허용") return false;

    return false;
  }

  function evaluateAccessBlockedFromSnapshot(snap, idList) {
    if (!snap || snap.empty || !idList || idList.length === 0) return false;
    const idSet = new Set(idList.map((x) => String(x || "").trim()).filter(Boolean));
    let blocked = false;

    snap.forEach((docSnap) => {
      if (blocked) return;
      const d = docSnap.data() || {};
      const candidates = [
        d.nickname,
        d.예약식별명,
        d.customerName,
        d.kakaoId,
        d.카카오회원번호,
        d.clientId,
        d.userId,
        d.ident
      ]
        .map((x) => String(x || "").trim())
        .filter(Boolean);

      if (!candidates.some((c) => idSet.has(c))) return;

      const exceptionApproval = String(
        d.exceptionApproval ?? d.사장님예외승인 ?? d.예외승인 ?? ""
      ).trim();

      const manualStatus = String(
        d.manualStatus ?? d.adminStatus ?? d.관리자상태 ?? ""
      ).trim();

      if (exceptionApproval === "허용" || manualStatus === "관리자 허용") {
        blocked = false;
        return;
      }

      if (exceptionApproval === "차단" || manualStatus === "관리자 차단") {
        blocked = true;
        return;
      }

      // 예외 승인이나 관리자 지정이 빈값인 경우 접속기간/시스템 자동 로직으로 진행
      blocked = evaluateSystemAutoBlock(d);
    });

    return blocked;
  }

  function setBlockedOverlayVisible(isBlocked) {
    const outer = document.getElementById("blockedOverlay");
    if (!outer) return;

    const innerOverlay =
      outer.querySelector("div[style*='position: fixed']") ||
      outer.firstElementChild ||
      outer;

    if (isBlocked) {
      outer.style.display = "block";
      if (innerOverlay && innerOverlay !== outer) {
        innerOverlay.style.setProperty("display", "flex", "important");
      }
    } else {
      if (innerOverlay && innerOverlay !== outer) {
        innerOverlay.style.setProperty("display", "none", "important");
      }
      outer.style.display = "none";
    }
  }

  function fillAlreadyOrderedNotice(activeDoc) {
    if (!activeDoc) return;

    const nickStr = String(activeDoc.nickname || activeDoc.customerName || "-").trim();
    const p4Str = String(activeDoc.phone4 || activeDoc.phoneSuffix || getUrlIdentityParams().ggP4 || "").trim();
    const nickAndPhone = nickStr && p4Str && !nickStr.endsWith(p4Str)
      ? `${nickStr} (${p4Str})`
      : (nickStr || p4Str || "-");

    const rawPrice =
      activeDoc.totalPrice ??
      activeDoc.price ??
      activeDoc.amount ??
      activeDoc.totalAmount ??
      activeDoc.menuPrice ??
      0;
    const numericPrice = Number(String(rawPrice).replace(/[^0-9.-]/g, ""));
    const amtStr = Number.isFinite(numericPrice) && numericPrice > 0
      ? `${numericPrice.toLocaleString("ko-KR")}원`
      : (String(rawPrice || "").trim() || "0원");

    const textMap = {
      displayNick: nickAndPhone,
      displayCookType: activeDoc.cookType || "-",
      displayMenu: activeDoc.menu || "-",
      displaySauce: activeDoc.sauce || "없음",
      displayPickupTime: activeDoc.pickupTime || "-",
      displayTotalPrice: amtStr
    };

    Object.entries(textMap).forEach(([id, val]) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(val);
    });

    const badgeBox = document.getElementById("statusBadgeBox");
    if (badgeBox) {
      const st = String(activeDoc.status || activeDoc.confirmStatus || "미확인").trim();
      badgeBox.style.wordBreak = "keep-all";
      badgeBox.style.whiteSpace = "normal";
      if (st === "확인") {
        badgeBox.innerHTML = "삼촌이 확인 완료했어요!<br>조리 시작 전이라 수정은 어려워요.";
        badgeBox.style.background = "#FEF2F2";
        badgeBox.style.color = "#B91C1C";
        badgeBox.style.border = "1px solid #FECACA";
      } else {
        badgeBox.innerHTML = "⏳ 삼촌이 확인 전이에요.<br>지금은 예약 수정이 가능해요.";
        badgeBox.style.background = "#ECFDF5";
        badgeBox.style.color = "#065F46";
        badgeBox.style.border = "1px solid #A7F3D0";
      }
    }

    if (typeof syncFortuneSectionForToday === "function") {
      syncFortuneSectionForToday();
    }
  }

  function renderCombinedCustomerState() {
    window.__latestActiveDonkasReservation = latestActiveDoc || null;
    if (latestActiveDoc && typeof window.currentRenderedStatus !== "undefined") {
      window.currentRenderedStatus = latestActiveDoc.status;
    }

    setBlockedOverlayVisible(latestAccessBlocked);

    const orderForm = document.getElementById("orderForm");
    const notice = document.getElementById("alreadyOrderedNotice");

    if (latestActiveDoc) {
      if (orderForm) orderForm.style.display = "none";
      if (notice) {
        fillAlreadyOrderedNotice(latestActiveDoc);
        notice.style.display = "block";
      }
    } else {
      if (notice) notice.style.display = "none";
      if (orderForm) orderForm.style.display = "block";
    }
  }

  function hideBlockedChangeModals() {
    document.querySelectorAll(".modal, [id*='modal' i], [id*='Modal' i], [class*='popup' i], [class*='Popup' i]").forEach((el) => {
      if (el.id === "blockedOverlay") return;
      const txt = String(el.textContent || "");
      if (txt.includes("예약 변경 불가") || txt.includes("예약 확인을 완료처리")) {
        el.style.display = "none";
      }
    });
  }

  function wrapOpenSearchModalIfNeeded() {
    const fn = window.openSearchModal || (typeof openSearchModal === "function" ? openSearchModal : null);
    if (typeof fn === "function" && !originalOpenSearchModalRef) {
      originalOpenSearchModalRef = fn;
      window.openSearchModal = function patchedOpenSearchModal(...args) {
        const res = originalOpenSearchModalRef.apply(this, args);
        const latest = window.__latestActiveDonkasReservation;
        if (latest && latest.status === "미확인") {
          hideBlockedChangeModals();
        }
        return res;
      };
    }
  }

  async function startRealtimeActiveReservationWatcher() {
    wrapOpenSearchModalIfNeeded();

    const isAdminTest = (() => {
      try { return sessionStorage.getItem("isAdminTestMode") === "true"; } catch (e) { return false; }
    })();
    if (isAdminTest) {
      latestAccessBlocked = false;
      latestActiveDoc = null;
      renderCombinedCustomerState();
      return;
    }

    const dbInstance = await resolveFirestoreDb();
    const idList = extractCustomerIdentifiers();
    if (!dbInstance || idList.length === 0) {
      latestAccessBlocked = false;
      latestActiveDoc = null;
      renderCombinedCustomerState();
      return;
    }

    const fsMod = await getFirestoreMod();

    if (typeof unsubscribeActiveWatcher === "function") {
      try { unsubscribeActiveWatcher(); } catch (e) {}
      unsubscribeActiveWatcher = null;
    }
    if (typeof unsubscribeAccessWatcher === "function") {
      try { unsubscribeAccessWatcher(); } catch (e) {}
      unsubscribeAccessWatcher = null;
    }

    const resCol = fsMod.collection(dbInstance, "donkas_reservations");
    try {
      unsubscribeActiveWatcher = fsMod.onSnapshot(
        resCol,
        (snap) => {
          latestActiveDoc = pickActiveReservationFromSnapshot(snap, idList);
          renderCombinedCustomerState();
        },
        async () => {
          try {
            const snap = await fsMod.getDocs(resCol);
            latestActiveDoc = pickActiveReservationFromSnapshot(snap, idList);
            renderCombinedCustomerState();
          } catch (e) {}
        }
      );
    } catch (e) {
      const snap = await fsMod.getDocs(resCol);
      latestActiveDoc = pickActiveReservationFromSnapshot(snap, idList);
      renderCombinedCustomerState();
    }

    const accessColNames = ["donkas_access_control", "access_control", "donkas_user_access"];
    for (const colName of accessColNames) {
      try {
        const accCol = fsMod.collection(dbInstance, colName);
        unsubscribeAccessWatcher = fsMod.onSnapshot(
          accCol,
          (snap) => {
            if (!snap.empty) {
              latestAccessBlocked = evaluateAccessBlockedFromSnapshot(snap, idList);
              renderCombinedCustomerState();
            }
          },
          () => {}
        );
      } catch (e) {}
    }
  }

  window.checkAndRenderActiveReservationLock = startRealtimeActiveReservationWatcher;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      setTimeout(startRealtimeActiveReservationWatcher, 300);
    });
  } else {
    setTimeout(startRealtimeActiveReservationWatcher, 300);
  }
  window.addEventListener("pageshow", () => {
    setTimeout(startRealtimeActiveReservationWatcher, 200);
  });
})();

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

document.addEventListener("DOMContentLoaded", function () {
  runFullAppInitialization();
});