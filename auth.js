const KAKAO_JS_KEY = 'db06049bca3d739bbf1d8d9d0cad1b5b';
const KAKAO_REST_API_KEY = 'efc3848cbf8f3b13459cd0e773107535';
const KAKAO_REDIRECT_URI = 'https://jangbogi-vhsk.onrender.com/login';
const KAKAO_AUTH_EXCHANGE_URL = 'https://script.google.com/macros/s/AKfycby1gbK-xkntABPX__yqfG7NmMC_S3s36MtrTkTCGaNWduZ0L0YL6AnXd-oYopg7lFLlnQ/exec';
const WORKER_API_BASE_URL = 'https://booking-api.dongjin3808.workers.dev';
const AUTH_STORAGE_KEY = 'gonggu_user';
const LAST_USER_BACKUP_KEY = 'jangbogi_last_kakao_user_v1';
const PENDING_KAKAO_KEY = 'gonggu_pending_kakao';
const SHARED_SESSION_KEY = 'jangbogi_shared_user_v1';
const REDIRECT_BACKUP_KEY = 'jangbogi_auth_redirect_v1';

function getWorkerBaseUrl() {
  const raw = (typeof window.BOOKING_API_URL === 'string' && window.BOOKING_API_URL.trim())
    ? window.BOOKING_API_URL.trim()
    : WORKER_API_BASE_URL;
  return raw.replace(/\/+$/, '');
}

async function callAuthWorker(path, options = {}) {
  const baseUrl = getWorkerBaseUrl();
  const res = await fetch(`${baseUrl}${path}`, {
    cache: 'no-store',
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  if (!res.ok) {
    throw new Error(`Worker auth 응답 오류: ${res.status}`);
  }
  return await res.json();
}

function extractUserFromWorkerResponse(data) {
  if (!data || typeof data !== 'object') return null;
  if (data.found === false || data.result === 'not_found') return null;
  const candidate = data.user || data.member || data.profile || (data.id ? data : null);
  if (!candidate || typeof candidate !== 'object') return null;
  return candidate;
}

function isPlaceholderTestUser(user) {
  if (!user || typeof user !== 'object') return true;
  const id = String(user.id || '').trim().toLowerCase();
  const name = String(user.name || '').trim();
  const phone = String(user.phone || '').trim();
  if (!id && !name && !phone) return true;
  if (id === 'kakao_test_user' || id === 'test_user' || id === 'guest') return true;
  if (name === '단골고객' && !phone && (!id || id.includes('test'))) return true;
  return false;
}

function saveRedirectBackup(target) {
  try {
    if (target && target !== '/') {
      sessionStorage.setItem(REDIRECT_BACKUP_KEY, target);
    }
  } catch (_) {}
}

function readRedirectBackup() {
  try {
    return sessionStorage.getItem(REDIRECT_BACKUP_KEY) || '';
  } catch (_) {
    return '';
  }
}

function clearRedirectBackup() {
  try {
    sessionStorage.removeItem(REDIRECT_BACKUP_KEY);
  } catch (_) {}
}

function isOrderLookupContext() {
  const params = new URLSearchParams(location.search);
  const redirect = String(params.get('redirect') || '').toLowerCase();
  const backed = String(readRedirectBackup() || '').toLowerCase();
  const mode = String(params.get('mode') || '').toLowerCase();
  return (
    mode === 'orders' ||
    params.get('orderOnly') === '1' ||
    redirect.includes('mypage') ||
    redirect.includes('order') ||
    backed.includes('mypage') ||
    backed.includes('order')
  );
}

async function resolveExistingKakaoMember(authObj, rawId, rawNick) {
  const cleanNick = String(rawNick || '').trim();
  const numericId = String(rawId || '').trim().replace(/^kakao_/, '');

  let existing = await authObj.findExistingKakaoUser(rawId, cleanNick);
  if (existing && !isPlaceholderTestUser(existing)) return existing;

  if (cleanNick) {
    existing = await authObj.findExistingUserInWorker({ name: cleanNick });
    if (existing && !isPlaceholderTestUser(existing)) return existing;
  }

  try {
    const params = new URLSearchParams();
    if (numericId) params.set('kakaoId', numericId);
    if (cleanNick) params.set('nickname', cleanNick);
    const data = await callAuthWorker(`/api/users/lookup?${params.toString()}`, { method: 'GET' });
    const found = extractUserFromWorkerResponse(data);
    if (found && !isPlaceholderTestUser(found)) return found;
  } catch (_) {}

  try {
    const backupRaw = localStorage.getItem(LAST_USER_BACKUP_KEY);
    if (backupRaw) {
      const backup = JSON.parse(backupRaw);
      if (backup && !isPlaceholderTestUser(backup)) {
        const bNick = String(backup.kakaoNickname || backup.name || '').trim();
        const bId = String(backup.kakaoId || backup.id || '').replace(/^kakao_/, '');
        if ((numericId && bId === numericId) || (cleanNick && (bNick === cleanNick || bNick.startsWith(cleanNick)))) {
          return backup;
        }
      }
    }
  } catch (_) {}

  return null;
}

const Auth = {
  _kakaoBusy: false,
  _pendingKakao: null,

  _writeSharedSession(user) {
    try {
      if (!user) {
        window.__GONGGU_USER__ = null;
        sessionStorage.removeItem(SHARED_SESSION_KEY);
        return;
      }
      const phone4 = String(user.phone || '').replace(/[^0-9]/g, '').slice(-4);
      const baseNick = String(user.kakaoNickname || user.name || '')
        .replace(phone4 ? new RegExp(`${phone4}$`) : /$^/, '')
        .trim();
      const payload = {
        id: String(user.id || '').trim(),
        provider: String(user.provider || 'phone').trim(),
        kakaoId: String(user.kakaoId || '').trim(),
        kakaoNickname: String(user.kakaoNickname || baseNick || '').trim(),
        nickname: String(baseNick || user.kakaoNickname || user.name || '').trim(),
        name: String(user.name || '').trim(),
        phone: String(user.phone || '').trim(),
        phone4
      };
      window.__GONGGU_USER__ = payload;
      sessionStorage.setItem(SHARED_SESSION_KEY, JSON.stringify(payload));
    } catch (_) {}
  },

  getUser() {
    try {
      const raw = localStorage.getItem(AUTH_STORAGE_KEY);
      let parsed = raw ? JSON.parse(raw) : null;

      if (!parsed) {
        const sharedRaw = sessionStorage.getItem(SHARED_SESSION_KEY);
        if (sharedRaw) {
          parsed = JSON.parse(sharedRaw);
        }
      }

      if (!parsed && window.__GONGGU_USER__ && typeof window.__GONGGU_USER__ === 'object') {
        parsed = window.__GONGGU_USER__;
      }

      if (!parsed || isPlaceholderTestUser(parsed)) {
        return null;
      }

      this._writeSharedSession(parsed);
      return parsed;
    } catch (e) {
      return null;
    }
  },

  setUser(user) {
    if (!user || isPlaceholderTestUser(user)) return;
    const serialized = JSON.stringify(user);
    localStorage.setItem(AUTH_STORAGE_KEY, serialized);
    try {
      localStorage.setItem(LAST_USER_BACKUP_KEY, serialized);
    } catch (_) {}
    this._writeSharedSession(user);
  },

  async syncUserToWorker(user) {
    if (!user || !user.id) return user;
    const nowIso = new Date().toISOString();
    const userId = String(user.id).trim();
    const phoneDigits = String(user.phone || '').replace(/[^0-9]/g, '');
    const phone4 = phoneDigits.slice(-4);
    const baseNick = String(user.kakaoNickname || user.name || '')
      .replace(phone4 ? new RegExp(`${phone4}$`) : /$^/, '')
      .trim();

    const basePayload = {
      ...user,
      id: userId,
      provider: String(user.provider || 'phone'),
      kakaoId: String(user.kakaoId || ''),
      kakaoNickname: String(user.kakaoNickname || baseNick || ''),
      name: String(user.name || '').trim(),
      phone: String(user.phone || '').trim(),
      updatedAt: nowIso,
      lastLoginAt: nowIso
    };

    try {
      const data = await callAuthWorker('/api/users/sync', {
        method: 'POST',
        body: JSON.stringify({
          user: basePayload,
          id: userId,
          kakaoId: basePayload.kakaoId,
          kakaoNickname: basePayload.kakaoNickname,
          name: basePayload.name,
          phone: basePayload.phone,
          provider: basePayload.provider
        })
      });

      const remoteUser = extractUserFromWorkerResponse(data);
      const mergedUser = {
        ...basePayload,
        ...(remoteUser || {}),
        id: (remoteUser && remoteUser.id) || basePayload.id,
        provider: (remoteUser && remoteUser.provider) || basePayload.provider,
        kakaoId: (remoteUser && remoteUser.kakaoId) || basePayload.kakaoId,
        kakaoNickname: (remoteUser && remoteUser.kakaoNickname) || basePayload.kakaoNickname,
        name: (remoteUser && remoteUser.name) || basePayload.name,
        phone: (remoteUser && remoteUser.phone) || basePayload.phone,
        createdAt: (remoteUser && remoteUser.createdAt) || basePayload.createdAt || nowIso,
        updatedAt: nowIso,
        lastLoginAt: nowIso
      };

      this.setUser(mergedUser);
      return mergedUser;
    } catch (err) {
      console.warn('[Auth.syncUserToWorker] Worker 저장 실패, 로컬 세션 유지:', err);
      this.setUser(basePayload);
      return basePayload;
    }
  },

  async syncUserToFirestore(user) {
    return await this.syncUserToWorker(user);
  },

  async findExistingKakaoUser(kakaoId, fallbackNickname = '') {
    const cleanId = String(kakaoId || '').trim();
    const numericId = cleanId.replace(/^kakao_/, '');
    const cleanNick = String(fallbackNickname || '').trim();

    if (!numericId && !cleanNick) return null;

    try {
      const params = new URLSearchParams();
      if (numericId) params.set('kakaoId', numericId);
      if (cleanId) params.set('id', cleanId);
      if (cleanNick) params.set('kakaoNickname', cleanNick);

      const data = await callAuthWorker(`/api/users/lookup?${params.toString()}`, {
        method: 'GET'
      });
      const found = extractUserFromWorkerResponse(data);
      if (found) return found;
    } catch (err) {
      console.warn('[Auth.findExistingKakaoUser] Worker 카카오 회원 조회 실패:', err);
    }

    const candidateIds = Array.from(
      new Set([cleanId, numericId ? `kakao_${numericId}` : '', numericId].filter(Boolean))
    );
    for (const candidateId of candidateIds) {
      const found = await this.findExistingUserInWorker({ id: candidateId });
      if (found) return found;
    }

    return null;
  },

  async findExistingUserInWorker({ id = '', name = '', phone = '' }) {
    const cleanId = String(id || '').trim();
    const cleanName = String(name || '').trim();
    const cleanPhone = String(phone || '').trim();

    if (!cleanId && !(cleanName && cleanPhone) && !cleanName) return null;

    try {
      const params = new URLSearchParams();
      if (cleanId) params.set('id', cleanId);
      if (cleanName) params.set('name', cleanName);
      if (cleanPhone) params.set('phone', cleanPhone);

      const data = await callAuthWorker(`/api/users/lookup?${params.toString()}`, {
        method: 'GET'
      });
      return extractUserFromWorkerResponse(data);
    } catch (err) {
      console.warn('[Auth.findExistingUserInWorker] Worker 조회 실패:', err);
      return null;
    }
  },

  async findExistingUserInFirestore(criteria = {}) {
    return await this.findExistingUserInWorker(criteria);
  },

  clearPendingKakao() {
    this._pendingKakao = null;
    try {
      sessionStorage.removeItem(PENDING_KAKAO_KEY);
    } catch (e) {}
  },

  setPendingKakao(kakaoId, kakaoNickname) {
    const cleanId = String(kakaoId || '').trim();
    const cleanNick = String(kakaoNickname || '').trim();
    this._pendingKakao = { kakaoId: cleanId, kakaoNickname: cleanNick };
    try {
      sessionStorage.setItem(PENDING_KAKAO_KEY, JSON.stringify(this._pendingKakao));
    } catch (e) {}
    return this._pendingKakao;
  },

  getPendingKakao() {
    if (this._pendingKakao && this._pendingKakao.kakaoNickname) {
      return this._pendingKakao;
    }
    try {
      const raw = sessionStorage.getItem(PENDING_KAKAO_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.kakaoNickname) {
          this._pendingKakao = {
            kakaoId: String(parsed.kakaoId || '').trim(),
            kakaoNickname: String(parsed.kakaoNickname || '').trim()
          };
          return this._pendingKakao;
        }
      }
    } catch (e) {}
    return null;
  },

  setKakaoButtonLocked(locked, labelText) {
    this._kakaoBusy = Boolean(locked);
    const btn = document.getElementById('btnKakaoLogin');
    const labelEl = document.getElementById('btnKakaoLoginLabel');
    const btnPhoneToggle = document.getElementById('btnShowPhoneLogin');

    if (btn) {
      btn.disabled = Boolean(locked);
      btn.setAttribute('aria-disabled', locked ? 'true' : 'false');
    }
    if (labelEl && labelText) {
      labelEl.textContent = labelText;
    } else if (labelEl && !locked) {
      labelEl.textContent = '카카오톡으로 간편 로그인';
    }
    if (btnPhoneToggle) {
      btnPhoneToggle.disabled = Boolean(locked);
    }
  },

  setStatusMessage(msg) {
    const statusEl = document.getElementById('kakaoGateStatus');
    if (statusEl) {
      statusEl.textContent = msg || '';
    }
  },

  normalizePhone4(raw) {
    if (raw === null || raw === undefined) return '';
    const digits = String(raw).replace(/[^0-9]/g, '');
    return /^\d{4}$/.test(digits) ? digits : '';
  },

  updatePhone4Preview() {
    const inp = document.getElementById('kakaoPhone4Input');
    const preview = document.getElementById('kakaoPreviewIdentText');
    if (!inp || !preview) return;

    const digits = inp.value.replace(/[^0-9]/g, '').slice(0, 4);
    if (inp.value !== digits) {
      inp.value = digits;
    }

    const pending = this.getPendingKakao();
    const kNick = pending ? pending.kakaoNickname : '';
    preview.textContent = digits.length === 4 && kNick
      ? `등록될 예약 식별명: ${kNick}${digits}`
      : `등록될 예약 식별명: ${kNick || '닉네임'} + 숫자 4자리`;
  },

  showPhone4Step(kakaoId, kakaoNickname, statusMsg) {
    this.setKakaoButtonLocked(false);
    this.setPendingKakao(kakaoId, kakaoNickname);

    const choiceSection = document.getElementById('loginChoiceSection');
    const phone4Panel = document.getElementById('kakaoPhone4Panel');
    const badge = document.getElementById('kakaoVerifiedNickBadge');
    const inp = document.getElementById('kakaoPhone4Input');

    if (choiceSection) choiceSection.style.display = 'none';
    if (badge) badge.textContent = `✓ 카카오 인증 완료 · ${kakaoNickname}님`;
    if (phone4Panel) phone4Panel.style.display = 'block';
    this.setStatusMessage(statusMsg || '');
    this.updatePhone4Preview();

    if (inp) {
      inp.value = '';
      setTimeout(() => inp.focus(), 100);
    }
  },

  async completeKakaoPhone4Registration() {
    const inp = document.getElementById('kakaoPhone4Input');
    const submitBtn = document.getElementById('kakaoPhone4SubmitBtn');
    const phone4 = this.normalizePhone4(inp ? inp.value : '');

    if (!phone4) {
      this.setStatusMessage('픽업 안내를 위해 휴대폰 번호 뒷자리 4자리를 입력해 주세요.');
      if (inp) inp.focus();
      return;
    }

    const pending = this.getPendingKakao();
    if (!pending || !pending.kakaoNickname) {
      this.setStatusMessage('카카오 인증 정보가 만료되었습니다. 다시 로그인해 주세요.');
      const choiceSection = document.getElementById('loginChoiceSection');
      const phone4Panel = document.getElementById('kakaoPhone4Panel');
      if (phone4Panel) phone4Panel.style.display = 'none';
      if (choiceSection) choiceSection.style.display = 'block';
      return;
    }

    if (submitBtn) submitBtn.disabled = true;
    this.setStatusMessage('회원 정보를 저장하는 중입니다...');

    const combinedName = `${pending.kakaoNickname}${phone4}`;
    const cleanId = pending.kakaoId
      ? `kakao_${String(pending.kakaoId).replace(/^kakao_/, '')}`
      : `kakao_${Date.now()}`;

    const existingUser = await this.findExistingUserInWorker({
      id: cleanId,
      name: combinedName,
      phone: phone4
    });

    const userPayload = {
      ...(existingUser || {}),
      id: (existingUser && existingUser.id) || cleanId,
      provider: 'kakao',
      kakaoId: String(pending.kakaoId || ''),
      kakaoNickname: String(pending.kakaoNickname || ''),
      name: combinedName,
      phone: phone4
    };

    await this.syncUserToWorker(userPayload);
    this.clearPendingKakao();
    const target = this.getRedirectTarget();
    clearRedirectBackup();
    location.replace(target);
  },

  logout() {
    localStorage.removeItem(AUTH_STORAGE_KEY);
    this._writeSharedSession(null);
    this.clearPendingKakao();
    clearRedirectBackup();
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
      if (cleanPath && cleanPath !== '/login') {
        saveRedirectBackup(cleanPath);
      }
      location.replace(`/login${redirectParam}`);
      return null;
    }
    return user;
  },

  getRedirectTarget() {
    const params = new URLSearchParams(location.search);
    const redirect = params.get('redirect') || readRedirectBackup();
    if (!redirect || /^(\.\/|\/)?index(\.html)?$/i.test(redirect)) {
      return '/';
    }

    const cleaned = redirect.replace(/\.html$/i, '').replace(/\/+$/, '') || '/';
    if (location.pathname.includes('/donkas/') && !cleaned.startsWith('../') && !cleaned.startsWith('/')) {
      if (/^donkas(\/|$)/i.test(cleaned)) {
        return `../${cleaned}`;
      }
      return `../${cleaned}`;
    }
    return cleaned;
  },

  goToDonkas(targetPath = 'donkas/') {
    const user = this.getUser();
    if (user) {
      this._writeSharedSession(user);
      try {
        const url = new URL(targetPath, location.href);
        location.href = url.toString();
        return;
      } catch (e) {
        location.href = targetPath;
        return;
      }
    }
    saveRedirectBackup(targetPath);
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
    if (this._kakaoBusy) return;
    const clientId = KAKAO_REST_API_KEY || KAKAO_JS_KEY;
    if (!clientId) {
      this.setStatusMessage('카카오 로그인 키 설정을 확인해 주세요.');
      return;
    }

    const paramsFromUrl = new URLSearchParams(location.search).get('redirect');
    if (paramsFromUrl) {
      saveRedirectBackup(paramsFromUrl);
    }

    this.setKakaoButtonLocked(true, '카카오 로그인 페이지로 이동 중...');
    this.setStatusMessage('');

    const params = new URLSearchParams({
      client_id: clientId,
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

    this.setKakaoButtonLocked(true, '카카오 닉네임 확인 중...');

    if (oauthError) {
      this.setKakaoButtonLocked(false);
      this.setStatusMessage('카카오 로그인이 취소되었거나 완료되지 않았습니다. 다시 시도해 주세요.');
      if (typeof UI !== 'undefined' && UI.toast) {
        UI.toast('카카오 로그인이 취소되었거나 완료되지 않았습니다.', 'error');
      }
      return true;
    }

    if (KAKAO_AUTH_EXCHANGE_URL && !KAKAO_AUTH_EXCHANGE_URL.includes('YOUR_APPS_SCRIPT_WEB_APP_URL')) {
      try {
        this.setStatusMessage('카카오 닉네임을 불러오는 중입니다...');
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
          const rawNick = String((authUser && authUser.kakaoNickname) || (data && (data.nickname || data.name)) || '').trim();
          const isOk = Boolean((data && data.ok) || (data && data.result === 'ok'));

          if (isOk && rawNick && rawNick !== '카카오회원' && !/^카카오회원_/.test(rawNick)) {
            const existingUser = await resolveExistingKakaoMember(this, rawId, rawNick);
            const savedPhone4 = this.normalizePhone4(
              (existingUser && existingUser.phone) ||
              (existingUser && existingUser.phone4) ||
              String((existingUser && existingUser.name) || '').slice(-4)
            );

            if (existingUser && savedPhone4) {
              const updatedNickName = `${rawNick}${savedPhone4}`;
              const cleanUserId =
                existingUser.id ||
                (rawId ? `kakao_${String(rawId).replace(/^kakao_/, '')}` : `kakao_${Date.now()}`);

              await this.syncUserToWorker({
                ...existingUser,
                id: cleanUserId,
                provider: 'kakao',
                kakaoId: String(rawId || existingUser.kakaoId || ''),
                kakaoNickname: rawNick,
                name: updatedNickName,
                phone: savedPhone4
              });

              this.clearPendingKakao();
              const target = this.getRedirectTarget();
              clearRedirectBackup();
              location.replace(target);
              return true;
            }

            this.setStatusMessage('');
            this.showPhone4Step(rawId, rawNick);
            return true;
          }
        }
      } catch (err) {
        console.warn('카카오 인가코드 교환 실패:', err);
      }
    }

    this.setKakaoButtonLocked(false);
    this.setStatusMessage('카카오 닉네임을 확인하지 못했습니다. 다시 로그인해 주세요.');
    return true;
  },
};

window.Auth = Auth;

document.addEventListener('DOMContentLoaded', async () => {
  const btnKakao = document.getElementById('btnKakaoLogin');
  const btnShowPhone = document.getElementById('btnShowPhoneLogin');
  const phoneForm = document.getElementById('phoneLoginForm');
  const phone4Input = document.getElementById('kakaoPhone4Input');
  const phone4SubmitBtn = document.getElementById('kakaoPhone4SubmitBtn');

  if (!btnKakao && !btnShowPhone && !phoneForm) return;

  const initialRedirect = new URLSearchParams(location.search).get('redirect');
  if (initialRedirect) {
    saveRedirectBackup(initialRedirect);
  }

  if (isOrderLookupContext()) {
    document.documentElement.classList.add('order-login-only');
    document.body.classList.add('order-login-only');

    if (btnShowPhone) {
      btnShowPhone.style.display = 'none';

      // '또는' 구분선이 별도 래퍼나 형제 요소로 있을 때 같이 숨김
      const dividerWrap = btnShowPhone.closest('.auth-divider, .login-divider, .or-divider, .divider-wrap');
      if (dividerWrap) dividerWrap.style.display = 'none';

      const prevEl = btnShowPhone.previousElementSibling;
      if (prevEl && /또는|or/i.test((prevEl.textContent || '').trim())) {
        prevEl.style.display = 'none';
      }
    }

    if (phoneForm) {
      phoneForm.classList.add('hidden');
      phoneForm.style.display = 'none';
    }
  }

  if (btnKakao) {
    btnKakao.addEventListener('click', () => {
      Auth.loginWithKakao();
    });
  }

  if (phone4Input) {
    phone4Input.addEventListener('input', () => {
      Auth.updatePhone4Preview();
    });
    phone4Input.addEventListener('keydown', async (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        await Auth.completeKakaoPhone4Registration();
      }
    });
  }

  if (phone4SubmitBtn) {
    phone4SubmitBtn.addEventListener('click', async () => {
      await Auth.completeKakaoPhone4Registration();
    });
  }

  const handledCallback = await Auth.handleKakaoCallbackIfPresent();
  if (handledCallback) return;

  if (Auth.getUser()) {
    const target = Auth.getRedirectTarget();
    clearRedirectBackup();
    location.replace(target);
    return;
  }

  const pendingKakao = Auth.getPendingKakao();
  if (pendingKakao && pendingKakao.kakaoNickname) {
    Auth.showPhone4Step(pendingKakao.kakaoId, pendingKakao.kakaoNickname);
    return;
  }

  if (btnShowPhone && phoneForm && !isOrderLookupContext()) {
    btnShowPhone.addEventListener('click', () => {
      phoneForm.classList.toggle('hidden');
      if (!phoneForm.classList.contains('hidden')) {
        document.getElementById('loginName')?.focus();
      }
    });
  }

  if (phoneForm) {
    phoneForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nameEl = document.getElementById('loginName');
      const phoneEl = document.getElementById('loginPhone');
      const rawName = nameEl ? nameEl.value.trim() : '';
      const phone = phoneEl ? phoneEl.value.trim() : '';

      if (!rawName || !phone) {
        if (typeof UI !== 'undefined' && UI.toast) {
          UI.toast('닉네임(이름)과 휴대폰 번호를 모두 입력해 주세요.', 'error');
        } else {
          alert('닉네임(이름)과 휴대폰 번호를 모두 입력해 주세요.');
        }
        return;
      }

      const digitsOnly = phone.replace(/[^0-9]/g, '');
      const phone4 = digitsOnly.slice(-4);
      const formattedName =
        phone4.length === 4 && !rawName.endsWith(phone4)
          ? `${rawName}${phone4}`
          : rawName;

      const defaultId = `phone_${digitsOnly}`;
      const existingUser = await Auth.findExistingUserInWorker({
        id: defaultId,
        name: formattedName,
        phone
      });

      await Auth.syncUserToWorker({
        ...(existingUser || {}),
        id: (existingUser && existingUser.id) || defaultId,
        provider: 'phone',
        name: formattedName,
        phone
      });

      const target = Auth.getRedirectTarget();
      clearRedirectBackup();
      location.replace(target);
    });
  }
});