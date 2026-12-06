const ADMIN_SESSION_KEY = 'gonggu_admin_session_v1';
const ADMIN_SAVED_CRED_KEY = 'gonggu_admin_saved_cred_v1';
const ADMIN_LOGIN_ENDPOINT = 'https://script.google.com/macros/s/AKfycby1gbK-xkntABPX__yqfG7NmMC_S3s36MtrTkTCGaNWduZ0L0YL6AnXd-oYopg7lFLlnQ/exec';

const AdminAuth = (() => {
  function getEndpoint(endpointUrl) {
    return (
      endpointUrl ||
      (typeof GAS_WEB_APP_URL !== 'undefined' && GAS_WEB_APP_URL) ||
      ADMIN_LOGIN_ENDPOINT
    );
  }

  async function sha256Hex(text) {
    const str = String(text ?? '');
    if (window.crypto && window.crypto.subtle && window.TextEncoder) {
      const buf = new TextEncoder().encode(str);
      const hashBuf = await window.crypto.subtle.digest('SHA-256', buf);
      return Array.from(new Uint8Array(hashBuf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
    return '';
  }

  function getSavedCredential() {
    try {
      const raw = localStorage.getItem(ADMIN_SAVED_CRED_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.adminId) return null;
      return {
        adminId: String(parsed.adminId || '').trim(),
        passwordHash: String(parsed.passwordHash || '').trim(),
        passwordFallback: typeof parsed.passwordFallback === 'string' ? parsed.passwordFallback : ''
      };
    } catch (e) {
      return null;
    }
  }

  async function saveCredential(adminId, rawPassword) {
    try {
      const cleanId = String(adminId || '').trim();
      const pw = String(rawPassword || '');
      if (!cleanId) return;
      const passwordHash = await sha256Hex(pw);
      const payload = {
        adminId: cleanId,
        passwordHash,
        // crypto.subtle을 쓸 수 없는 비보안(HTTP/구형) 환경 대비용
        passwordFallback: passwordHash ? '' : pw,
        savedAt: new Date().toISOString()
      };
      localStorage.setItem(ADMIN_SAVED_CRED_KEY, JSON.stringify(payload));
    } catch (e) {}
  }

  function clearSavedCredential() {
    try {
      localStorage.removeItem(ADMIN_SAVED_CRED_KEY);
    } catch (e) {}
  }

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
    if (!adminObj || !adminObj.adminId) {
      throw new Error('유효하지 않은 관리자 계정 정보입니다.');
    }
    const status = String(adminObj.status || '').trim();
    if (status === '거절') {
      throw new Error('승인이 거절된 계정입니다. 관리자에게 문의해 주세요.');
    }
    if (status !== '승인') {
      throw new Error('승인된 관리자 계정만 로그인할 수 있습니다.');
    }

    const cleanSess = {
      adminId: String(adminObj.adminId || '').trim(),
      name: String(adminObj.name || adminObj.adminId || '').trim(),
      phone: String(adminObj.phone || '').trim(),
      status,
      lastLoginAt: String(adminObj.lastLoginAt || '').trim(),
      token: String(adminObj.token || '').trim(),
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

  function logout(clearSaved = false) {
    clearSession();
    if (clearSaved) {
      clearSavedCredential();
    }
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

  async function requestLogin(payload, endpointUrl) {
    const targetUrl = getEndpoint(endpointUrl);
    const res = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'adminLogin',
        ...payload
      })
    });
    return await res.json();
  }

  async function loginWithCredentials(adminId, password, endpointUrl, options = {}) {
    const { remember = true } = options;
    const cleanId = String(adminId || '').trim();
    const rawPw = String(password || '');

    if (!cleanId || !rawPw) {
      throw new Error('아이디와 비밀번호를 모두 입력해 주세요.');
    }

    const data = await requestLogin(
      {
        adminId: cleanId,
        password: rawPw
      },
      endpointUrl
    );

    const status = String(data?.admin?.status || '').trim();
    const msgLower = String(data?.message || '').trim();

    if (status === '거절' || msgLower.includes('거절')) {
      if (remember) {
        await saveCredential(cleanId, rawPw);
      }
      clearSession();
      throw new Error(data?.message || '거절된 계정입니다. 관리자 페이지에 접속할 수 없습니다.');
    }

    if (!data || !data.ok || !data.admin) {
      throw new Error((data && data.message) || '아이디 또는 비밀번호를 확인해 주세요.');
    }

    const sess = setSession(data.admin);
    if (remember) {
      await saveCredential(cleanId, rawPw);
    }
    return sess;
  }

  /**
   * 로컬스토리지에 저장된 계정 정보를 시트 값과 대조해 자동 로그인 시도
   * 반환값:
   * - { status: 'approved', session } : 일치 + 승인 -> 자동 이동 가능
   * - { status: 'rejected', message } : 일치 + 거절 -> 진입 차단
   * - { status: 'mismatch' | 'none' | 'error', message } : 자동 로그인 불가(폼 입력 대기)
   */
  async function tryAutoLoginFromStorage(endpointUrl) {
    const saved = getSavedCredential();
    if (!saved || !saved.adminId || (!saved.passwordHash && !saved.passwordFallback)) {
      return { status: 'none' };
    }

    try {
      const bodyPayload = {
        adminId: saved.adminId,
        autoCheck: true
      };
      if (saved.passwordHash) {
        bodyPayload.passwordHash = saved.passwordHash;
      }
      if (saved.passwordFallback) {
        bodyPayload.password = saved.passwordFallback;
      }

      const data = await requestLogin(bodyPayload, endpointUrl);
      const adminStatus = String(data?.admin?.status || '').trim();
      const msg = String(data?.message || '').trim();

      // 계정/비밀번호는 일치했으나 시트 상태가 '거절'인 경우 -> 진입 차단 및 저장 정보 유지(승인으로 바뀌면 다시 통과)
      if (adminStatus === '거절' || msg.includes('거절')) {
        clearSession();
        return {
          status: 'rejected',
          message: msg || '현재 거절 상태인 계정입니다. 관리자 페이지에 접속할 수 없습니다.'
        };
      }

      if (!data || !data.ok || !data.admin) {
        // 아이디/비밀번호가 시트와 불일치하거나 승인 대기 등인 경우 기존 저장값 제거
        clearSavedCredential();
        clearSession();
        return {
          status: 'mismatch',
          message: msg || '저장된 계정 정보가 시트와 일치하지 않습니다. 다시 로그인해 주세요.'
        };
      }

      const sess = setSession(data.admin);
      return {
        status: 'approved',
        session: sess
      };
    } catch (err) {
      return {
        status: 'error',
        message: err?.message || '자동 로그인 확인 중 오류가 발생했습니다.'
      };
    }
  }

  return {
    getSession,
    setSession,
    clearSession,
    logout,
    requireAdmin,
    loginWithCredentials,
    getSavedCredential,
    clearSavedCredential,
    tryAutoLoginFromStorage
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

document.addEventListener('DOMContentLoaded', async () => {
  const form = document.getElementById('adminLoginForm');
  const idInput = document.getElementById('adminEmail');
  const passwordInput = document.getElementById('adminPassword');
  const submitBtn = document.getElementById('btnAdminLogin');

  if (idInput) {
    idInput.placeholder = '관리자 아이디';
    idInput.type = 'text';
  }

  // 이미 세션이 살아있는 경우
  const existingSession = AdminAuth.getSession();
  if (existingSession && existingSession.status === '승인') {
    location.replace('admin.html');
    return;
  }

  // 로컬스토리지 저장 계정으로 자동 로그인 시도
  const savedCred = AdminAuth.getSavedCredential();
  if (savedCred && savedCred.adminId) {
    if (idInput && !idInput.value) {
      idInput.value = savedCred.adminId;
    }
    if (submitBtn) submitBtn.disabled = true;
    showLoginFeedback('저장된 계정 정보로 승인 상태를 확인 중입니다...', 'success');

    const autoResult = await AdminAuth.tryAutoLoginFromStorage();

    if (autoResult.status === 'approved') {
      showLoginFeedback('승인된 계정입니다. 관리자 페이지로 이동합니다.', 'success');
      setTimeout(() => {
        location.replace('admin.html');
      }, 200);
      return;
    }

    if (submitBtn) submitBtn.disabled = false;

    if (autoResult.status === 'rejected') {
      showLoginFeedback(
        autoResult.message || '거절 상태인 계정입니다. 관리자 페이지에 접속할 수 없습니다.',
        'error'
      );
    } else if (autoResult.status === 'mismatch') {
      showLoginFeedback(
        autoResult.message || '계정 정보가 변경되었습니다. 다시 로그인해 주세요.',
        'error'
      );
    } else {
      hideLoginFeedback();
    }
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
      await AdminAuth.loginWithCredentials(adminId, password, undefined, { remember: true });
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