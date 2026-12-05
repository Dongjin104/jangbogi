// 실제 운영 시 카카오 디벨로퍼스 JavaScript 키 입력 (빈 값이면 테스트용 간편 로그인으로 동작)
const KAKAO_JS_KEY = '';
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
    location.href = 'login.html';
  },

  // 로그인 필수 페이지에서 호출 (미로그인 시 login.html로 이동)
  requireLogin() {
    const user = this.getUser();
    if (!user) {
      const currentFile = location.pathname.split('/').pop() || '';
      const redirectParam = currentFile ? `?redirect=${encodeURIComponent(currentFile)}` : '';
      location.replace(`login.html${redirectParam}`);
      return null;
    }
    return user;
  },

  getRedirectTarget() {
    const params = new URLSearchParams(location.search);
    const redirect = params.get('redirect');
    if (!redirect || redirect === 'index.html' || redirect === './index.html') return './';

    // 하위 폴더(donkas/)에서 login.html로 온 경우 경로 보정
    if (location.pathname.includes('/donkas/') && !redirect.startsWith('../') && !redirect.startsWith('/')) {
      return `../${redirect}`;
    }
    return redirect;
  },

  // 공동구매 -> 돈가스 예약 이동 (로그인 되어 있으면 바로 이동, 아니면 로그인 후 돈가스 페이지로 이동)
  goToDonkas(targetPath = 'donkas/') {
    const user = this.getUser();
    if (user) {
      location.href = targetPath;
      return;
    }
    location.href = `login.html?redirect=${encodeURIComponent(targetPath)}`;
  },

  // 돈가스 예약 -> 공동구매 복귀 이동 (이미 로그인 상태이므로 바로 이동)
  goToGonggu(targetPath = '../') {
    location.href = targetPath;
  },

  initKakao() {
    if (KAKAO_JS_KEY && window.Kakao && !window.Kakao.isInitialized()) {
      window.Kakao.init(KAKAO_JS_KEY);
    }
  },

  loginWithKakao() {
    this.initKakao();

    // 1) 실제 카카오 SDK 키가 설정된 경우
    if (KAKAO_JS_KEY && window.Kakao && window.Kakao.isInitialized()) {
      window.Kakao.Auth.login({
        scope: 'profile_nickname,talk_message',
        success: () => {
          window.Kakao.API.request({
            url: '/v2/user/me',
            success: (res) => {
              const kakaoAccount = res.kakao_account || {};
              const profile = kakaoAccount.profile || {};
              this.setUser({
                id: `kakao_${res.id}`,
                provider: 'kakao',
                name: profile.nickname || '카카오회원',
                phone: ''
              });
              location.replace(this.getRedirectTarget());
            },
            fail: () => {
              alert('카카오 회원정보를 불러오지 못했습니다. 다시 시도해 주세요.');
            }
          });
        },
        fail: () => {
          alert('카카오 로그인에 실패했습니다.');
        }
      });
      return;
    }

    // 2) 아직 카카오 키 연결 전 단계: 테스트용 즉시 로그인 처리
    this.setUser({
      id: 'kakao_test_user',
      provider: 'kakao',
      name: '단골고객',
      phone: ''
    });
    location.replace(this.getRedirectTarget());
  }
};


// login.html 전용 이벤트 바인딩
document.addEventListener('DOMContentLoaded', () => {
  const btnKakao = document.getElementById('btnKakaoLogin');
  const btnShowPhone = document.getElementById('btnShowPhoneLogin');
  const phoneForm = document.getElementById('phoneLoginForm');
  const agreeBox = document.getElementById('agreeRequired');

  if (btnKakao) {
    if (Auth.getUser()) {
      location.replace(Auth.getRedirectTarget());
      return;
    }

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