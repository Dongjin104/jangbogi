import { db } from './firestore-store.js';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc
} from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js';

const ADMIN_SESSION_KEY = 'gonggu_admin_session_v1';
const ADMINS_COLLECTION = 'admins';

async function sha256Hex(text) {
  const input = String(text || '');
  if (!window.crypto || !window.crypto.subtle) {
    return input;
  }
  const encoder = new TextEncoder();
  const hashBuffer = await window.crypto.subtle.digest('SHA-256', encoder.encode(input));
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toLowerCase();
}

function createSessionToken(adminId) {
  const randomPart =
    window.crypto && typeof window.crypto.randomUUID === 'function'
      ? window.crypto.randomUUID()
      : `${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
  return `fs_${adminId}_${randomPart}`;
}

const AdminAuth = (() => {
  function getSession() {
    try {
      const raw = sessionStorage.getItem(ADMIN_SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.adminId || parsed.status !== '승인' || !parsed.token) {
        return null;
      }
      return parsed;
    } catch (e) {
      return null;
    }
  }

  function setSession(adminObj) {
    if (!adminObj || !adminObj.adminId || adminObj.status !== '승인') {
      throw new Error('승인된 관리자 계정만 로그인할 수 있습니다.');
    }
    const cleanSess = {
      adminId: String(adminObj.adminId || '').trim(),
      name: String(adminObj.name || adminObj.adminId || '').trim(),
      phone: String(adminObj.phone || '').trim(),
      status: String(adminObj.status || '').trim(),
      lastLoginAt: String(adminObj.lastLoginAt || '').trim(),
      token: String(adminObj.token || createSessionToken(adminObj.adminId)).trim(),
      loggedInAt: new Date().toISOString()
    };
    sessionStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify(cleanSess));
    return cleanSess;
  }

  function clearSession() {
    try {
      sessionStorage.removeItem(ADMIN_SESSION_KEY);
    } catch (e) {}
  }

  function logout() {
    clearSession();
  }

  function requireAdmin() {
    const session = getSession();
    if (!session) {
      clearSession();
      location.replace('/admin-login');
      throw new Error('ADMIN_AUTH_REQUIRED');
    }
    return session;
  }

  async function fetchAdminDoc(adminId) {
    const cleanId = String(adminId || '').trim();
    if (!cleanId) return null;
    const snap = await getDoc(doc(db, ADMINS_COLLECTION, cleanId));
    if (!snap.exists()) return null;
    const raw = snap.data() || {};
    return {
      ...raw,
      adminId: String(raw.adminId || snap.id || cleanId).trim()
    };
  }

  function verifyPasswordMatch(adminDoc, rawPassword, inputHash) {
    const storedHash = String(adminDoc.passwordHash || '').trim().toLowerCase();
    const storedPlain = String(adminDoc.password || '');

    if (storedHash) {
      return Boolean(inputHash && inputHash.toLowerCase() === storedHash);
    }
    if (storedPlain) {
      return rawPassword !== undefined && rawPassword !== null && rawPassword === storedPlain;
    }
    return false;
  }

  async function loginWithCredentials(adminId, password) {
    const cleanId = String(adminId || '').trim();
    const rawPw = String(password || '');

    if (!cleanId || !rawPw) {
      throw new Error('아이디와 비밀번호를 모두 입력해 주세요.');
    }

    const pwHash = await sha256Hex(rawPw);
    const adminDoc = await fetchAdminDoc(cleanId);

    if (!adminDoc) {
      const nowIso = new Date().toISOString();
      await setDoc(doc(db, ADMINS_COLLECTION, cleanId), {
        adminId: cleanId,
        name: cleanId,
        password: rawPw,
        passwordHash: pwHash,
        status: '대기',
        requestedAt: nowIso
      }, { merge: true });
      throw new Error('승인 대기중입니다. 관리자에게 문의하세요.');
    }

    const isValid = verifyPasswordMatch(adminDoc, rawPw, pwHash);
    if (!isValid) {
      throw new Error('아이디 또는 비밀번호를 확인해 주세요.');
    }

    const status = String(adminDoc.status || '').trim();
    if (status === '대기') {
      throw new Error('승인 대기중입니다. 관리자에게 문의하세요.');
    }
    if (status === '거절') {
      throw new Error('승인 거절된 계정입니다. 관리자에게 문의하세요.');
    }
    if (status !== '승인') {
      throw new Error('승인 대기중입니다. 관리자에게 문의하세요.');
    }

    const nowIso = new Date().toISOString();
    try {
      await updateDoc(doc(db, ADMINS_COLLECTION, cleanId), {
        lastLoginAt: nowIso
      });
    } catch (e) {}

    const normalizedAdmin = {
      adminId: adminDoc.adminId,
      name: adminDoc.name || adminDoc.adminId,
      phone: adminDoc.phone || '',
      status,
      lastLoginAt: nowIso,
      token: createSessionToken(adminDoc.adminId)
    };

    return setSession(normalizedAdmin);
  }

  return {
    getSession,
    setSession,
    clearSession,
    logout,
    requireAdmin,
    loginWithCredentials
  };
})();

window.AdminAuth = AdminAuth;

function showLoginFeedback(message, type = 'error') {
  const msg = String(message || '로그인 중 오류가 발생했습니다.');
  const form = document.getElementById('adminLoginForm');
  let errBox = document.getElementById('adminLoginErrorBox');

  if (!errBox && form) {
    errBox = document.createElement('div');
    errBox.id = 'adminLoginErrorBox';
    errBox.style.marginTop = '12px';
    errBox.style.padding = '10px 12px';
    errBox.style.borderRadius = '10px';
    errBox.style.fontSize = '13px';
    errBox.style.fontWeight = '700';
    errBox.style.lineHeight = '1.4';
    errBox.style.textAlign = 'center';
    form.appendChild(errBox);
  }

  if (errBox) {
    errBox.style.display = 'block';
    if (type === 'success') {
      errBox.style.background = '#eff6ff';
      errBox.style.color = '#1d4ed8';
      errBox.style.border = '1px solid #bfdbfe';
    } else {
      errBox.style.background = '#fef2f2';
      errBox.style.color = '#dc2626';
      errBox.style.border = '1px solid #fecaca';
    }
    errBox.textContent = msg;
  }

  try {
    if (window.UI && typeof window.UI.toast === 'function') {
      window.UI.toast(msg, type);
    }
  } catch (e) {}
}

function hideLoginFeedback() {
  const errBox = document.getElementById('adminLoginErrorBox');
  if (errBox) {
    errBox.style.display = 'none';
    errBox.textContent = '';
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('adminLoginForm');
  const idInput = document.getElementById('adminEmail');
  const passwordInput = document.getElementById('adminPassword');
  const submitBtn = document.getElementById('btnAdminLogin');

  if (idInput) {
    idInput.placeholder = '관리자 아이디';
    idInput.type = 'text';
  }

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideLoginFeedback();

    const adminId = idInput ? idInput.value.trim() : '';
    const password = passwordInput ? passwordInput.value : '';

    if (!adminId || !password) {
      showLoginFeedback('아이디와 비밀번호를 입력해 주세요.', 'error');
      return;
    }

    if (submitBtn) submitBtn.disabled = true;

    try {
      await AdminAuth.loginWithCredentials(adminId, password);
      showLoginFeedback('관리자 로그인되었습니다.', 'success');
      setTimeout(() => {
        location.replace('admin.html');
      }, 350);
    } catch (err) {
      showLoginFeedback(err.message || '아이디 또는 비밀번호를 확인해 주세요.', 'error');
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
});