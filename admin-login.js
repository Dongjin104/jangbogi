const ADMIN_SESSION_KEY = 'gonggu_admin_session';

// 나중에 구글 앱스스크립트(GAS) 관리자 인증 연동 시 URL을 넣을 자리
const ADMIN_GAS_AUTH_URL = '';

const AdminAuth = (() => {
  function getSession() {
    try {
      const raw = sessionStorage.getItem(ADMIN_SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && parsed.email ? parsed : null;
    } catch (e) {
      return null;
    }
  }

  function setSession(sessionData) {
    sessionStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify(sessionData));
  }

  function clearSession() {
    sessionStorage.removeItem(ADMIN_SESSION_KEY);
  }

  function requireAdmin() {
    const session = getSession();
    if (!session) {
      location.replace('admin-login.html');
      return null;
    }
    return session;
  }

  // 실제 앱스스크립트 연동 시 이 함수 내부만 API 호출로 교체
  async function verifyCredentials(email, password) {
    if (ADMIN_GAS_AUTH_URL) {
      const res = await fetch(ADMIN_GAS_AUTH_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'adminLogin', email, password })
      });
      const data = await res.json();
      if (!data || !data.ok) {
        throw new Error(data?.message || '이메일 또는 비밀번호를 확인해 주세요.');
      }
      return {
        email: data.email || email,
        role: data.role || 'admin',
        loggedInAt: new Date().toISOString()
      };
    }

    return {
      email,
      role: 'admin',
      loggedInAt: new Date().toISOString()
    };
  }

  return {
    getSession,
    setSession,
    clearSession,
    requireAdmin,
    verifyCredentials
  };
})();

document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('adminLoginForm');
  const emailInput = document.getElementById('adminEmail');
  const passwordInput = document.getElementById('adminPassword');
  const submitBtn = document.getElementById('btnAdminLogin');

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();

    const email = emailInput ? emailInput.value.trim() : '';
    const password = passwordInput ? passwordInput.value : '';

    if (!email || !password) {
      if (window.UI) {
        UI.toast('이메일과 비밀번호를 입력해 주세요.', 'error');
      }
      return;
    }

    if (submitBtn) submitBtn.disabled = true;

    try {
      const session = await AdminAuth.verifyCredentials(email, password);
      AdminAuth.setSession(session);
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