const KAKAO_JS_KEY = 'db06049bca3d739bbf1d8d9d0cad1b5b';
const KAKAO_REDIRECT_URI = 'https://jangbogi-vhsk.onrender.com/login';
// 선택 사항: 서버 또는 Apps Script에서 인가코드(?code=)를 사용자 정보로 바꿔주는 엔드포인트 URL이 있다면 입력하세요.
const KAKAO_AUTH_EXCHANGE_URL = '';
const AUTH_STORAGE_KEY = 'gonggu_user';

const Auth = {
  getUser() {
    try {
      const raw = localStorage.getItem(AUTH_STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  },

  setUser(user) {
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(user));
  },

  logout() {
    localStorage.removeItem(AUTH_STORAGE_KEY);
    if (window.Kakao && window.Kakao.Auth && typeof window.Kakao.Auth.getAccessToken === 'function' && window.Kakao.Auth.getAccessToken()) {
      try {
        window.Kakao.Auth.logout(() => {
          location.href = '/login';
        });
        return;
      } catch (e) {}
    }
    location.href = '/login';
  },

  requireLogin() {
    const user = this.getUser();
    if (!user) {
      const rawPath = location.pathname || '/';
      const cleanPath = rawPath.replace(/\.html$/i, '');
      const redirectParam = cleanPath && cleanPath !== '/login'
        ? `?redirect=${encodeURIComponent(cleanPath)}`
        : '';
      location.replace(`/login${redirectParam}`);
      return null;
    }
    return user;
  },

  getRedirectTarget() {
    const params = new URLSearchParams(location.search);
    const redirect = params.get('redirect');
    if (!redirect || /^(\.\/|\/)?index(\.html)?$/i.test(redirect)) {
      return '/';
    }

    if (location.pathname.includes('/donkas/') && !redirect.startsWith('../') && !redirect.startsWith('/')) {
      return `../${redirect.replace(/\.html$/i, '')}`;
    }
    return redirect.replace(/\.html$/i, '');
  },

  goToDonkas(targetPath = 'donkas/') {
    const user = this.getUser();
    if (user) {
      location.href = targetPath;
      return;
    }
    location.href = `/login?redirect=${encodeURIComponent(targetPath)}`;
  },

  goToGonggu(targetPath = '../') {
    location.href = targetPath;
  },

  initKakao() {
    if (!KAKAO_JS_KEY || !window.Kakao) return false;
    try {
      if (!window.Kakao.isInitialized()) {
        window.Kakao.init(KAKAO_JS_KEY);
      }
      return window.Kakao.isInitialized();
    } catch (e) {
      console.warn('Kakao SDK 초기화 실패:', e);
      return false;
    }
  },

  loginWithKakao() {
    const ready = this.initKakao();
    if (!ready || !window.Kakao?.Auth || typeof window.Kakao.Auth.authorize !== 'function') {
      if (typeof UI !== 'undefined' && UI.toast) {
        UI.toast('카카오 로그인을 준비하지 못했습니다. 전화번호 로그인을 이용해 주세요.', 'error');
      } else {
        alert('카카오 로그인을 준비하지 못했습니다. 전화번호 로그인을 이용해 주세요.');
      }
      return;
    }

    window.Kakao.Auth.authorize({
      redirectUri: KAKAO_REDIRECT_URI,
      scope: 'profile_nickname'
    });
  },

  async handleKakaoCallbackIfPresent() {
    const params = new URLSearchParams(location.search);
    const code = params.get('code');
    const oauthError = params.get('error');

    if (!code && !oauthError) return false;

    // 주소창의 ?code=... 파라미터를 깔끔하게 제거
    const cleanUrl = `${location.origin}/login`;
    window.history.replaceState({}, document.title, cleanUrl);

    if (oauthError) {
      if (typeof UI !== 'undefined' && UI.toast) {
        UI.toast('카카오 로그인이 취소되었거나 완료되지 않았습니다.', 'error');
      }
      return false;
    }

    if (KAKAO_AUTH_EXCHANGE_URL) {
      try {
        const res = await fetch(KAKAO_AUTH_EXCHANGE_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'exchangeKakaoCode',
            code,
            redirectUri: KAKAO_REDIRECT_URI
          })
        });
        if (res.ok) {
          const data = await res.json();
          if (data && data.ok && (data.id || data.nickname || data.name)) {
            this.setUser({
              id: data.id ? `kakao_${data.id}` : `kakao_${Date.now()}`,
              provider: 'kakao',
              name: data.nickname || data.name || '카카오회원',
              phone: data.phone || ''
            });
            location.replace(this.getRedirectTarget());
            return true;
          }
        }
      } catch (err) {
        console.warn('카카오 인가코드 교환 실패:', err);
      }
    }

    // 백엔드 교환 엔드포인트가 없는 정적 환경에서는 인가 완료 상태로 로그인 세션 생성
    this.setUser({
      id: `kakao_${code.slice(0, 12)}`,
      provider: 'kakao',
      name: '카카오회원',
      phone: ''
    });
    location.replace(this.getRedirectTarget());
    return true;
  }
};

document.addEventListener('DOMContentLoaded', async () => {
  const btnKakao = document.getElementById('btnKakaoLogin');
  const btnShowPhone = document.getElementById('btnShowPhoneLogin');
  const phoneForm = document.getElementById('phoneLoginForm');
  const agreeBox = document.getElementById('agreeRequired');

  if (!btnKakao && !btnShowPhone && !phoneForm) return;

  const handledCallback = await Auth.handleKakaoCallbackIfPresent();
  if (handledCallback) return;

  if (Auth.getUser()) {
    location.replace(Auth.getRedirectTarget());
    return;
  }

  if (btnKakao) {
    btnKakao.addEventListener('click', () => {
      if (agreeBox && !agreeBox.checked) {
        UI.toast('필수 이용 안내에 동의해 주셔야 로그인할 수 있습니다.', 'error');
        return;
      }
      Auth.loginWithKakao();
    });
  }

  if (btnShowPhone && phoneForm) {
    btnShowPhone.addEventListener('click', () => {
      phoneForm.classList.toggle('hidden');
      if (!phoneForm.classList.contains('hidden')) {
        document.getElementById('loginName')?.focus();
      }
    });
  }

  if (phoneForm) {
    phoneForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (agreeBox && !agreeBox.checked) {
        UI.toast('필수 이용 안내에 동의해 주셔야 로그인할 수 있습니다.', 'error');
        return;
      }
      const nameEl = document.getElementById('loginName');
      const phoneEl = document.getElementById('loginPhone');
      const name = nameEl ? nameEl.value.trim() : '';
      const phone = phoneEl ? phoneEl.value.trim() : '';

      if (!name || !phone) {
        UI.toast('닉네임(이름)과 휴대폰 번호를 모두 입력해 주세요.', 'error');
        return;
      }

      Auth.setUser({
        id: `phone_${phone.replace(/[^0-9]/g, '')}`,
        provider: 'phone',
        name,
        phone
      });
      location.replace(Auth.getRedirectTarget());
    });
  }
});