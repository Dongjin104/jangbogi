const KAKAO_JS_KEY = 'db06049bca3d739bbf1d8d9d0cad1b5b';
const KAKAO_REST_API_KEY = 'efc3848cbf8f3b13459cd0e773107535';
const KAKAO_REDIRECT_URI = 'https://jangbogi-vhsk.onrender.com/login';
const KAKAO_AUTH_EXCHANGE_URL = 'https://script.google.com/macros/s/AKfycby1gbK-xkntABPX__yqfG7NmMC_S3s36MtrTkTCGaNWduZ0L0YL6AnXd-oYopg7lFLlnQ/exec';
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
    const params = new URLSearchParams({
      client_id: KAKAO_REST_API_KEY || KAKAO_JS_KEY,
      redirect_uri: KAKAO_REDIRECT_URI,
      response_type: 'code',
      scope: 'profile_nickname'
    });
    location.href = `https://kauth.kakao.com/oauth/authorize?${params.toString()}`;
  },

  async handleKakaoCallbackIfPresent() {
    const params = new URLSearchParams(location.search);
    const code = params.get('code');
    const oauthError = params.get('error');

    if (!code && !oauthError) return false;

    const cleanUrl = `${location.origin}/login`;
    window.history.replaceState({}, document.title, cleanUrl);

    if (oauthError) {
      if (typeof UI !== 'undefined' && UI.toast) {
        UI.toast('카카오 로그인이 취소되었거나 완료되지 않았습니다.', 'error');
      }
      return false;
    }

    if (KAKAO_AUTH_EXCHANGE_URL && !KAKAO_AUTH_EXCHANGE_URL.includes('YOUR_APPS_SCRIPT_WEB_APP_URL')) {
      try {
        const res = await fetch(KAKAO_AUTH_EXCHANGE_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain' },
          body: JSON.stringify({
            action: 'exchangeKakaoCode',
            code,
            redirectUri: KAKAO_REDIRECT_URI
          })
        });
        if (res.ok) {
          const data = await res.json();
          const authUser = data && data.authUser ? data.authUser : null;
          const rawId = (authUser && authUser.kakaoId) || (data && data.id) || '';
          const rawNick = (authUser && authUser.kakaoNickname) || (data && (data.nickname || data.name)) || '';
          const isOk = Boolean((data && data.ok) || (data && data.result === 'ok'));

          if (isOk && (rawId || rawNick)) {
            this.setUser({
              id: rawId ? `kakao_${String(rawId).replace(/^kakao_/, '')}` : `kakao_${Date.now()}`,
              provider: 'kakao',
              name: String(rawNick).trim() || '카카오회원',
              phone: (data && data.phone) || ''
            });
            location.replace(this.getRedirectTarget());
            return true;
          }
        }
      } catch (err) {
        console.warn('카카오 인가코드 교환 실패:', err);
      }
    }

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

  if (!btnKakao && !btnShowPhone && !phoneForm) return;

  const handledCallback = await Auth.handleKakaoCallbackIfPresent();
  if (handledCallback) return;

  if (Auth.getUser()) {
    location.replace(Auth.getRedirectTarget());
    return;
  }

  if (btnKakao) {
    btnKakao.addEventListener('click', () => {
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
      const nameEl = document.getElementById('loginName');
      const phoneEl = document.getElementById('loginPhone');
      const name = nameEl ? nameEl.value.trim() : '';
      const phone = phoneEl ? phoneEl.value.trim() : '';

      if (!name || !phone) {
        if (typeof UI !== 'undefined' && UI.toast) {
          UI.toast('닉네임(이름)과 휴대폰 번호를 모두 입력해 주세요.', 'error');
        } else {
          alert('닉네임(이름)과 휴대폰 번호를 모두 입력해 주세요.');
        }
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