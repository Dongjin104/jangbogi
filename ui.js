const UI = (() => {
  let toastTimer = null;
  let confirmResolver = null;

  function ensureStyles() {
    if (document.getElementById('custom-ui-styles')) return;

    const style = document.createElement('style');
    style.id = 'custom-ui-styles';
    style.textContent = `
      .ui-toast {
        position: fixed;
        left: 50%;
        bottom: 28px;
        transform: translate(-50%, 14px);
        max-width: 90%;
        width: max-content;
        padding: 13px 20px;
        border-radius: 14px;
        background: rgba(35, 31, 26, 0.94);
        color: #fff8eb;
        font-size: 14px;
        font-weight: 700;
        line-height: 1.45;
        text-align: center;
        box-shadow: 0 10px 28px rgba(35, 31, 26, 0.24);
        backdrop-filter: blur(8px);
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.22s ease, transform 0.22s ease;
        z-index: 9999;
        word-break: keep-all;
      }
      .ui-toast.is-visible {
        opacity: 1;
        transform: translate(-50%, 0);
      }
      .ui-toast.is-success {
        background: rgba(20, 83, 45, 0.94);
      }
      .ui-toast.is-error {
        background: rgba(153, 27, 27, 0.94);
      }

      .ui-modal-backdrop {
        position: fixed;
        inset: 0;
        background: rgba(35, 31, 26, 0.5);
        backdrop-filter: blur(3px);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 20px;
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.2s ease;
        z-index: 10000;
      }
      .ui-modal-backdrop.is-open {
        opacity: 1;
        pointer-events: auto;
      }
      .ui-modal-card {
        width: 100%;
        max-width: 380px;
        background: #ffffff;
        border: 1.5px solid #e7decb;
        border-radius: 22px;
        padding: 24px 20px 20px;
        box-shadow: 0 20px 44px rgba(35, 31, 26, 0.22);
        transform: scale(0.96) translateY(8px);
        transition: transform 0.22s ease;
      }
      .ui-modal-backdrop.is-open .ui-modal-card {
        transform: scale(1) translateY(0);
      }
      .ui-modal-title {
        margin: 0 0 8px;
        font-size: 18px;
        font-weight: 800;
        color: #231f1a;
        text-align: center;
      }
      .ui-modal-desc {
        margin: 0 0 20px;
        font-size: 15px;
        line-height: 1.5;
        color: #5c5346;
        text-align: center;
        word-break: keep-all;
      }
      .ui-modal-actions {
        display: flex;
        gap: 10px;
      }
      .ui-modal-btn {
        flex: 1;
        height: 46px;
        border: none;
        border-radius: 12px;
        font-size: 15px;
        font-weight: 800;
        cursor: pointer;
      }
      .ui-modal-btn-cancel {
        background: #f6f1e7;
        color: #5c5346;
      }
      .ui-modal-btn-confirm {
        background: #9c6b21;
        color: #ffffff;
      }
      .ui-modal-btn-danger {
        background: #c92a2a;
        color: #ffffff;
      }
    `;
    document.head.appendChild(style);
  }

  function ensureElements() {
    ensureStyles();

    let toast = document.getElementById('custom-ui-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'custom-ui-toast';
      toast.className = 'ui-toast';
      document.body.appendChild(toast);
    }

    let backdrop = document.getElementById('custom-ui-modal');
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.id = 'custom-ui-modal';
      backdrop.className = 'ui-modal-backdrop';
      backdrop.innerHTML = `
        <div class="ui-modal-card" role="dialog" aria-modal="true">
          <h3 id="uiModalTitle" class="ui-modal-title">안내</h3>
          <p id="uiModalDesc" class="ui-modal-desc"></p>
          <div class="ui-modal-actions">
            <button type="button" id="uiModalCancel" class="ui-modal-btn ui-modal-btn-cancel">취소</button>
            <button type="button" id="uiModalConfirm" class="ui-modal-btn ui-modal-btn-confirm">확인</button>
          </div>
        </div>
      `;
      document.body.appendChild(backdrop);

      const cancelBtn = backdrop.querySelector('#uiModalCancel');
      const confirmBtn = backdrop.querySelector('#uiModalConfirm');

      cancelBtn.addEventListener('click', () => closeConfirm(false));
      confirmBtn.addEventListener('click', () => closeConfirm(true));
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) closeConfirm(false);
      });
    }

    return { toast, backdrop };
  }

  function closeConfirm(result) {
    const backdrop = document.getElementById('custom-ui-modal');
    if (backdrop) {
      backdrop.classList.remove('is-open');
    }
    if (confirmResolver) {
      const resolve = confirmResolver;
      confirmResolver = null;
      resolve(result);
    }
  }

  function toast(message, type = 'default', duration = 2200) {
    const { toast: toastEl } = ensureElements();
    toastEl.textContent = message;
    toastEl.className = 'ui-toast';
    if (type === 'success') toastEl.classList.add('is-success');
    if (type === 'error') toastEl.classList.add('is-error');

    requestAnimationFrame(() => {
      toastEl.classList.add('is-visible');
    });

    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.remove('is-visible');
    }, duration);
  }

  function confirm({
    title = '확인해 주세요',
    message = '',
    confirmText = '확인',
    cancelText = '취소',
    danger = false
  } = {}) {
    const { backdrop } = ensureElements();
    const titleEl = backdrop.querySelector('#uiModalTitle');
    const descEl = backdrop.querySelector('#uiModalDesc');
    const cancelBtn = backdrop.querySelector('#uiModalCancel');
    const confirmBtn = backdrop.querySelector('#uiModalConfirm');

    titleEl.textContent = title;
    descEl.textContent = message;
    cancelBtn.textContent = cancelText;
    confirmBtn.textContent = confirmText;
    confirmBtn.className = `ui-modal-btn ${danger ? 'ui-modal-btn-danger' : 'ui-modal-btn-confirm'}`;

    backdrop.classList.add('is-open');

    return new Promise((resolve) => {
      confirmResolver = resolve;
    });
  }

  return {
    toast,
    confirm
  };
})();

if (typeof window !== 'undefined') {
  window.UI = UI;
}