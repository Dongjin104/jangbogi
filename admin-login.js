const ADMIN_SESSION_KEY = 'gonggu_admin_session_v1';
const ADMIN_LOGIN_ENDPOINT = 'https://script.google.com/macros/s/AKfycby1gbK-xkntABPX__yqfG7NmMC_S3s36MtrTkTCGaNWduZ0L0YL6AnXd-oYopg7lFLlnQ/exec';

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

  function requireAdmin() {
    const session = getSession();
    if (!session) {
      clearSession();
      location.replace('admin-login.html');
      throw new Error('ADMIN_AUTH_REQUIRED');
    }
    return session;
  }

  async function loginWithCredentials(adminId, password, endpointUrl) {
    const targetUrl =
      endpointUrl ||
      (typeof GAS_WEB_APP_URL !== 'undefined' && GAS_WEB_APP_URL) ||
      ADMIN_LOGIN_ENDPOINT;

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

    return setSession(data.admin);
  }

  return {
    getSession,
    setSession,
    clearSession,
    requireAdmin,
    loginWithCredentials
  };
})();

window.AdminAuth = AdminAuth;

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

    const adminId = idInput ? idInput.value.trim() : '';
    const password = passwordInput ? passwordInput.value : '';

    if (!adminId || !password) {
      if (window.UI) {
        UI.toast('아이디와 비밀번호를 입력해 주세요.', 'error');
      }
      return;
    }

    if (submitBtn) submitBtn.disabled = true;

    try {
      await AdminAuth.loginWithCredentials(adminId, password);
      if (window.UI) {
        UI.toast('관리자 로그인되었습니다.', 'success');
      }
      setTimeout(() => {
        location.replace('admin.html');
      }, 350);
    } catch (err) {
      if (window.UI) {
        UI.toast(err.message || '로그인 중 오류가 발생했습니다.', 'error');
      }
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
});