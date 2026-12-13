import { db } from './firestore-store.js';
import {
  doc,
  getDoc,
  setDoc,
  collection,
  query,
  where,
  getDocs
} from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js';

const KAKAO_JS_KEY = 'db06049bca3d739bbf1d8d9d0cad1b5b';
const KAKAO_REST_API_KEY = 'efc3848cbf8f3b13459cd0e773107535';
const KAKAO_REDIRECT_URI = 'https://jangbogi-vhsk.onrender.com/login';
const KAKAO_AUTH_EXCHANGE_URL = 'https://script.google.com/macros/s/AKfycby1gbK-xkntABPX__yqfG7NmMC_S3s36MtrTkTCGaNWduZ0L0YL6AnXd-oYopg7lFLlnQ/exec';
const AUTH_STORAGE_KEY = 'gonggu_user';
const PENDING_KAKAO_KEY = 'gonggu_pending_kakao';
const USERS_COLLECTION = 'users';

const Auth = {
  _kakaoBusy: false,
  _pendingKakao: null,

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

  async syncUserToFirestore(user) {
    if (!user || !user.id) return user;
    const nowIso = new Date().toISOString();
    const userId = String(user.id).trim();
    const userRef = doc(db, USERS_COLLECTION, userId);

    try {
      const snap = await getDoc(userRef);
      const existing = snap.exists() ? (snap.data() || {}) : {};
      const mergedUser = {
        ...existing,
        ...user,
        id: userId,
        provider: String(user.provider || existing.provider || 'phone'),
        name: String(user.name || existing.name || '').trim(),
        phone: String(user.phone || existing.phone || '').trim(),
        createdAt: existing.createdAt || user.createdAt || nowIso,
        updatedAt: nowIso,
        lastLoginAt: nowIso
      };

      await setDoc(userRef, mergedUser, { merge: true });
      this.setUser(mergedUser);
      return mergedUser;
    } catch (err) {
      console.warn('[Auth.syncUserToFirestore] Firestore 저장 실패, 로컬 세션 유지:', err);
      this.setUser(user);
      return user;
    }
  },

  async findExistingKakaoUser(kakaoId, fallbackNickname = '') {
    const cleanId = String(kakaoId || '').trim();
    const numericId = cleanId.replace(/^kakao_/, '');
    const candidateIds = Array.from(
      new Set([cleanId, numericId ? `kakao_${numericId}` : '', numericId].filter(Boolean))
    );

    for (const docId of candidateIds) {
      const found = await this.findExistingUserInFirestore({ id: docId });
      if (found) return found;
    }

    if (numericId) {
      try {
        const q = query(
          collection(db, USERS_COLLECTION),
          where('kakaoId', '==', numericId)
        );
        const snap = await getDocs(q);
        if (!snap.empty) {
          const d = snap.docs[0];
          return { id: d.id, ...(d.data() || {}) };
        }
      } catch (err) {
        console.warn('[Auth.findExistingKakaoUser] kakaoId 조회 실패:', err);
      }
    }

    if (fallbackNickname) {
      try {
        const q = query(
          collection(db, USERS_COLLECTION),
          where('kakaoNickname', '==', String(fallbackNickname).trim())
        );
        const snap = await getDocs(q);
        if (!snap.empty) {
          const d = snap.docs[0];
          return { id: d.id, ...(d.data() || {}) };
        }
      } catch (err) {
        console.warn('[Auth.findExistingKakaoUser] kakaoNickname 조회 실패:', err);
      }
    }

    return null;
  },

  async findExistingUserInFirestore({ id = '', name = '', phone = '' }) {
    try {
      if (id) {
        const snap = await getDoc(doc(db, USERS_COLLECTION, String(id).trim()));
        if (snap.exists()) {
          return { id: snap.id, ...(snap.data() || {}) };
        }
      }

      if (name && phone) {
        const q = query(
          collection(db, USERS_COLLECTION),
          where('name', '==', String(name).trim()),
          where('phone', '==', String(phone).trim())
        );
        const qSnap = await getDocs(q);
        if (!qSnap.empty) {
          const firstDoc = qSnap.docs[0];
          return { id: firstDoc.id, ...(firstDoc.data() || {}) };
        }
      }
    } catch (err) {
      console.warn('[Auth.findExistingUserInFirestore] 조회 실패:', err);
    }
    return null;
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

    const existingUser = await this.findExistingUserInFirestore({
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

    await this.syncUserToFirestore(userPayload);
    this.clearPendingKakao();
    location.replace(this.getRedirectTarget());
  },

  logout() {
    localStorage.removeItem(AUTH_STORAGE_KEY);
    this.clearPendingKakao();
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
      try {
        const cleanBaseNick = String(user.name || '').replace(new RegExp(`${String(user.phone || '').replace(/[^0-9]/g, '').slice(-4)}$`), '').trim();
        const phone4 = String(user.phone || '').replace(/[^0-9]/g, '').slice(-4);
        const url = new URL(targetPath, location.href);
        if (user.id) url.searchParams.set('gg_id', String(user.id));
        if (cleanBaseNick) url.searchParams.set('gg_nick', cleanBaseNick);
        if (user.name) url.searchParams.set('gg_ident', String(user.name));
        if (phone4) url.searchParams.set('gg_p4', phone4);
        location.href = url.toString();
        return;
      } catch (e) {
        location.href = targetPath;
        return;
      }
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
    if (this._kakaoBusy) return;
    this.setKakaoButtonLocked(true, '카카오 로그인 페이지로 이동 중...');
    this.setStatusMessage('');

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
            const existingUser = await this.findExistingKakaoUser(rawId, rawNick);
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

              await this.syncUserToFirestore({
                ...existingUser,
                id: cleanUserId,
                provider: 'kakao',
                kakaoId: String(rawId || existingUser.kakaoId || ''),
                kakaoNickname: rawNick,
                name: updatedNickName,
                phone: savedPhone4
              });

              this.clearPendingKakao();
              location.replace(this.getRedirectTarget());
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
    location.replace(Auth.getRedirectTarget());
    return;
  }

  const pendingKakao = Auth.getPendingKakao();
  if (pendingKakao && pendingKakao.kakaoNickname) {
    Auth.showPhone4Step(pendingKakao.kakaoId, pendingKakao.kakaoNickname);
    return;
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
      const existingUser = await Auth.findExistingUserInFirestore({
        id: defaultId,
        name: formattedName,
        phone
      });

      await Auth.syncUserToFirestore({
        ...(existingUser || {}),
        id: (existingUser && existingUser.id) || defaultId,
        provider: 'phone',
        name: formattedName,
        phone
      });

      location.replace(Auth.getRedirectTarget());
    });
  }
});

