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
      token: String(adminObj.token || '').trim(),
      loggedInAt: new Date().toISOString()
    };
    sessionStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify(cleanSess));
    return cleanSess;
  }

  function saveVerifiedCredential(adminObj) {
    if (!adminObj || !adminObj.adminId || !adminObj.passwordHash || adminObj.status !== '승인') {
      return;
    }
    try {
      localStorage.setItem(
        ADMIN_SAVED_CRED_KEY,
        JSON.stringify({
          adminId: String(adminObj.adminId || '').trim(),
          passwordHash: String(adminObj.passwordHash || '').trim().toLowerCase(),
          savedAt: new Date().toISOString()
        })
      );
    } catch (e) {}
  }

  function getSavedCredential() {
    try {
      const raw = localStorage.getItem(ADMIN_SAVED_CRED_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.adminId || !parsed.passwordHash) return null;
      return {
        adminId: String(parsed.adminId).trim(),
        passwordHash: String(parsed.passwordHash).trim().toLowerCase()
      };
    } catch (e) {
      return null;
    }
  }

  function clearSavedCredential() {
    try {
      localStorage.removeItem(ADMIN_SAVED_CRED_KEY);
    } catch (e) {}
  }

  function clearSession() {
    try {
      sessionStorage.removeItem(ADMIN_SESSION_KEY);
    } catch (e) {}
  }

  function logout() {
    clearSession();
    clearSavedCredential();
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

  async function loginWithCredentials(adminId, password, endpointUrl) {
    const targetUrl = getEndpoint(endpointUrl);
    const cleanId = String(adminId || '').trim();
    const rawPw = String(password || '');

    if (!cleanId || !rawPw) {
      throw new Error('아이디와 비밀번호를 모두 입력해 주세요.');
    }

    const res = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'adminLogin',
        adminId: cleanId,
        password: rawPw
      })
    });

    const data = await res.json();
    if (!data || !data.ok || !data.admin) {
      throw new Error((data && data.message) || '아이디 또는 비밀번호를 확인해 주세요.');
    }

    saveVerifiedCredential(data.admin);
    return setSession(data.admin);
  }

  let isAutoLoggingIn = false;
  let autoLoginCompleted = false;

  async function autoLoginFromSaved(endpointUrl) {
    if (isAutoLoggingIn || autoLoginCompleted) return null;

    const saved = getSavedCredential();
    if (!saved) return null;

    isAutoLoggingIn = true;
    try {
      const targetUrl = getEndpoint(endpointUrl);
      const res = await fetch(targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'adminSessionLogin',
          adminId: saved.adminId,
          passwordHash: saved.passwordHash
        })
      });

      const data = await res.json();
      if (data && data.ok) {
        autoLoginCompleted = true;
        return data;
      }
      return null;
    } catch (err) {
      return null;
    } finally {
      isAutoLoggingIn = false;
    }
  }

    const data = await res.json();
    if (!data || !data.ok || !data.admin || data.admin.status !== '승인') {
      clearSavedCredential();
      clearSession();
      return null;
    }

    saveVerifiedCredential(data.admin);
    return setSession(data.admin);
  }

  return {
    getSession,
    setSession,
    clearSession,
    logout,
    requireAdmin,
    loginWithCredentials,
    autoLoginFromSaved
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

  // 저장된 값으로 자동 로그인 시도 (시트의 비밀번호 해시 및 '승인' 상태 대조)
  try {
    if (submitBtn) submitBtn.disabled = true;
    showLoginFeedback('저장된 관리자 정보를 확인하는 중입니다...', 'success');

    const autoSess = await AdminAuth.autoLoginFromSaved();
    if (autoSess) {
      showLoginFeedback('승인된 관리자 계정으로 자동 입장합니다.', 'success');
      location.replace('admin.html');
      return;
    }
    hideLoginFeedback();
  } catch (e) {
    hideLoginFeedback();
  } finally {
    if (submitBtn) submitBtn.disabled = false;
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