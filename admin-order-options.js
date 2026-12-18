(function () {
  const WORKER_API_BASE = "https://booking-api.dongjin3808.workers.dev";
  const PRESET_DOC_ID = "presets";
  const STORAGE_KEY = "jangbogi_order_option_presets_v1";

  let presets = [];
  let activePresetId = null; // null이면 목록 화면, 값이 있으면 해당 옵션의 항목 관리 화면
  let editingPresetId = null;
  let draftPresetName = "";
  let initialized = false;

  function showNotice(msg, type = "info") {
    if (window.UI && typeof window.UI.toast === "function") {
      window.UI.toast(msg, type);
    } else {
      console.log("[OrderOptions]", msg);
    }
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function normalizePresets(list) {
    if (!Array.isArray(list)) return [];
    return list
      .filter((p) => p && typeof p === "object")
      .map((p, idx) => ({
        id: String(p.id || `opt_grp_${idx}_${Date.now()}`),
        name: String(p.name || "").trim(),
        sortOrder: Number.isFinite(Number(p.sortOrder)) ? Number(p.sortOrder) : idx,
        items: (Array.isArray(p.items) ? p.items : [])
          .filter((it) => it && typeof it === "object")
          .map((it, itemIdx) => ({
            id: String(it.id || `opt_item_${idx}_${itemIdx}_${Date.now()}`),
            name: String(it.name ?? it.label ?? ""),
            sortOrder: Number.isFinite(Number(it.sortOrder)) ? Number(it.sortOrder) : itemIdx
          }))
      }));
  }

  function readLocal() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = JSON.parse(raw || "[]");
      return normalizePresets(parsed);
    } catch (_) {
      return [];
    }
  }

  function writeLocal(list) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(normalizePresets(list)));
    } catch (_) {}
  }

  async function fetchWorkerPresets() {
    const res = await fetch(`${WORKER_API_BASE}/api/admin/order_options`, {
      method: "GET",
      headers: { Accept: "application/json" }
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    const rows = Array.isArray(data?.rows)
      ? data.rows
      : Array.isArray(data?.items)
      ? data.items
      : [];

    const doc =
      rows.find((r) => String(r?.id || r?.docId || "") === PRESET_DOC_ID) ||
      rows[0] ||
      null;

    if (!doc) return [];
    if (Array.isArray(doc.presets)) return normalizePresets(doc.presets);
    if (Array.isArray(doc.items)) return normalizePresets(doc.items);
    return [];
  }

  async function saveWorkerPresets(list) {
    const normalized = normalizePresets(list);
    const payload = {
      id: PRESET_DOC_ID,
      docId: PRESET_DOC_ID,
      presets: normalized,
      updatedAt: new Date().toISOString()
    };

    const res = await fetch(`${WORKER_API_BASE}/api/admin/order_options`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    const savedPresets = data?.item?.presets;
    return Array.isArray(savedPresets) ? normalizePresets(savedPresets) : normalized;
  }

  async function loadPresets() {
    try {
      presets = await fetchWorkerPresets();
    } catch (err) {
      console.warn("[OrderOptions] Worker load failed, fallback to local:", err);
      presets = readLocal();
    }
    writeLocal(presets);
    return presets;
  }

  async function persistPresets() {
    presets = presets.map((p, idx) => ({
      ...p,
      sortOrder: idx,
      items: (Array.isArray(p.items) ? p.items : []).map((it, itemIdx) => ({
        ...it,
        sortOrder: itemIdx
      }))
    }));
    writeLocal(presets);

    presets = await saveWorkerPresets(presets);
    writeLocal(presets);
  }

  // 고급 커스텀 확인 모달
  function openLuxuryConfirmModal({ title, message, confirmLabel = "삭제", cancelLabel = "취소" }) {
    return new Promise((resolve) => {
      document.getElementById("luxuryOrderOptConfirmBackdrop")?.remove();

      const backdrop = document.createElement("div");
      backdrop.id = "luxuryOrderOptConfirmBackdrop";
      backdrop.style.cssText = [
        "position:fixed;inset:0;z-index:99999;",
        "background:rgba(15,23,42,0.56);backdrop-filter:blur(6px);",
        "display:flex;align-items:center;justify-content:center;padding:18px;"
      ].join("");

      backdrop.innerHTML = `
        <div role="dialog" aria-modal="true" style="
          width:100%;max-width:360px;
          background:linear-gradient(180deg,#ffffff 0%,#f8fafc 100%);
          border:1px solid #e2e8f0;border-radius:22px;
          padding:22px 20px 20px;
          box-shadow:0 24px 60px rgba(15,23,42,0.28);
          font-family:'Pretendard','Noto Sans KR',sans-serif;
          position:relative;
        ">
          <button type="button" data-role="close" aria-label="닫기" style="
            position:absolute;top:14px;right:14px;width:32px;height:32px;
            border:none;border-radius:999px;background:#f1f5f9;color:#475569;
            font-size:18px;line-height:1;cursor:pointer;
          ">&times;</button>

          <div style="font-size:17px;font-weight:800;color:#0f172a;margin-bottom:10px;padding-right:28px;">
            ${escapeHtml(title)}
          </div>
          <div style="font-size:14px;line-height:1.55;color:#475569;font-weight:600;margin-bottom:22px;white-space:pre-line;">
            ${escapeHtml(message)}
          </div>

          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
            <button type="button" data-role="cancel" style="
              height:44px;border:1px solid #cbd5e1;border-radius:12px;
              background:#ffffff;color:#334155;font-size:14px;font-weight:700;cursor:pointer;
            ">${escapeHtml(cancelLabel)}</button>
            <button type="button" data-role="confirm" style="
              height:44px;border:none;border-radius:12px;
              background:linear-gradient(135deg,#ff1e56 0%,#e11d48 100%);
              color:#ffffff;font-size:14px;font-weight:800;
              box-shadow:0 8px 18px rgba(225,29,72,0.25);cursor:pointer;
            ">${escapeHtml(confirmLabel)}</button>
          </div>
        </div>
      `;

      const cleanup = (result) => {
        window.removeEventListener("keydown", onKeyDown);
        backdrop.remove();
        resolve(result);
      };

      const onKeyDown = (e) => {
        if (e.key === "Escape") cleanup(false);
      };

      backdrop.querySelector('[data-role="cancel"]')?.addEventListener("click", () => cleanup(false));
      backdrop.querySelector('[data-role="close"]')?.addEventListener("click", () => cleanup(false));
      backdrop.querySelector('[data-role="confirm"]')?.addEventListener("click", () => cleanup(true));
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) cleanup(false);
      });

      window.addEventListener("keydown", onKeyDown);
      document.body.appendChild(backdrop);
    });
  }

  function getHostContainer() {
    let host = document.getElementById("view-order-options");
    if (!host) {
      const mainEl = document.querySelector("main.admin-body") || document.body;
      host = document.createElement("section");
      host.id = "view-order-options";
      mainEl.appendChild(host);
    }
    return host;
  }

  function renderPresetListView(host) {
    const cardsHtml = presets.length
      ? presets
          .map((preset, idx) => {
            const itemCount = Array.isArray(preset.items) ? preset.items.length : 0;
            const isEditing = editingPresetId === preset.id;
            const isFirst = idx === 0;
            const isLast = idx === presets.length - 1;
            const inputVal = isEditing ? draftPresetName : preset.name;

            return `
              <div class="lux-opt-card" data-preset-id="${escapeHtml(preset.id)}" style="
                background:#ffffff;border:1px solid ${isEditing ? "#0f172a" : "#e2e8f0"};
                border-radius:18px;padding:16px;
                box-shadow:0 8px 24px rgba(15,23,42,0.05);
                transition:border-color 0.15s ease,box-shadow 0.15s ease;
              ">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:nowrap;">
                  <input
                    type="text"
                    class="lux-opt-name-input"
                    value="${escapeHtml(inputVal)}"
                    ${isEditing ? "" : "readonly"}
                    placeholder="선택옵션명 입력"
                    style="
                      flex:1;min-width:0;height:38px;padding:0 10px;
                      border-radius:11px;
                      border:${isEditing ? "2px solid #0f172a" : "1px solid #cbd5e1"};
                      background:${isEditing ? "#ffffff" : "#f8fafc"};
                      color:#0f172a;font-size:13.5px;font-weight:700;outline:none;
                    "
                  />

                  ${
                    isEditing
                      ? `
                        <button type="button" data-act="delete-preset" style="
                          height:38px;padding:0 11px;border-radius:11px;
                          border:1px solid #fda4af;background:#fff1f2;color:#e11d48;
                          font-size:12.5px;font-weight:800;cursor:pointer;flex-shrink:0;white-space:nowrap;
                        ">삭제</button>
                        <button type="button" data-act="save-preset" style="
                          height:38px;padding:0 13px;border-radius:11px;
                          border:1px solid #0075ff;background:#ffffff;color:#0075ff;
                          font-size:12.5px;font-weight:800;cursor:pointer;flex-shrink:0;white-space:nowrap;
                        ">저장</button>
                      `
                      : `
                        <button type="button" data-act="move-up" ${isFirst ? "disabled" : ""} aria-label="위로 이동" style="
                          width:32px;height:38px;border-radius:10px;border:1px solid #e2e8f0;
                          background:${isFirst ? "#f8fafc" : "#ffffff"};
                          color:${isFirst ? "#cbd5e1" : "#334155"};
                          font-size:14px;font-weight:800;cursor:${isFirst ? "not-allowed" : "pointer"};flex-shrink:0;
                        ">&uarr;</button>
                        <button type="button" data-act="move-down" ${isLast ? "disabled" : ""} aria-label="아래로 이동" style="
                          width:32px;height:38px;border-radius:10px;border:1px solid #e2e8f0;
                          background:${isLast ? "#f8fafc" : "#ffffff"};
                          color:${isLast ? "#cbd5e1" : "#334155"};
                          font-size:14px;font-weight:800;cursor:${isLast ? "not-allowed" : "pointer"};flex-shrink:0;
                        ">&darr;</button>
                        <button type="button" data-act="edit-preset" style="
                          height:38px;padding:0 10px;border-radius:10px;
                          border:1px solid #cbd5e1;background:#ffffff;color:#1e293b;
                          font-size:12.5px;font-weight:700;cursor:pointer;flex-shrink:0;white-space:nowrap;
                        ">수정</button>
                        <button type="button" data-act="open-items" style="
                          height:38px;padding:0 12px;border-radius:10px;
                          border:1.5px solid #0075ff;background:#eff6ff;color:#0075ff;
                          font-size:12.5px;font-weight:800;cursor:pointer;flex-shrink:0;white-space:nowrap;
                        ">추가</button>
                      `
                  }
                </div>

                <div style="margin-top:10px;display:flex;align-items:center;justify-content:space-between;font-size:12.5px;color:#64748b;font-weight:600;">
                  <span>항목 ${itemCount}개</span>
                  ${isEditing ? `<span style="color:#0075ff;font-weight:700;">이름 편집 중</span>` : ""}
                </div>
              </div>
            `;
          })
          .join("")
      : `
        <div style="
          background:#ffffff;border:1px dashed #cbd5e1;border-radius:18px;
          padding:36px 20px;text-align:center;color:#64748b;font-size:14px;font-weight:600;
        ">
          등록된 추가 선택옵션이 없습니다.<br/>우측 상단 <strong>추가하기</strong> 버튼을 눌러 만들어 보세요.
        </div>
      `;

    host.innerHTML = `
      <div style="max-width:680px;margin:0 auto;padding:18px 14px 64px;font-family:'Pretendard','Noto Sans KR',sans-serif;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px;">
          <div>
            <h2 style="margin:0;font-size:21px;font-weight:800;color:#0f172a;letter-spacing:-0.02em;">
              주문서 추가 선택옵션
            </h2>
            <p style="margin:4px 0 0;font-size:12.5px;color:#64748b;">
              행사 주문서에 연결할 선택옵션 그룹과 세부 항목을 관리합니다.
            </p>
          </div>
          <button type="button" id="btnAddOrderOptionPreset" style="
            height:42px;padding:0 18px;border:none;border-radius:12px;
            background:linear-gradient(135deg,#0075ff 0%,#0056d2 100%);
            color:#ffffff;font-size:14px;font-weight:800;
            box-shadow:0 8px 20px rgba(0,117,255,0.25);cursor:pointer;flex-shrink:0;
          ">추가하기</button>
        </div>

        <div id="orderOptionPresetList" style="display:flex;flex-direction:column;gap:12px;">
          ${cardsHtml}
        </div>
      </div>
    `;

    host.querySelector("#btnAddOrderOptionPreset")?.addEventListener("click", async () => {
      const nextNum = presets.length + 1;
      const newPreset = {
        id: `opt_grp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: `새 선택옵션${nextNum > 1 ? nextNum : ""}`,
        sortOrder: presets.length,
        items: []
      };
      presets.push(newPreset);
      editingPresetId = null;
      await persistPresets();
      render();
      showNotice("새 선택옵션이 추가되었습니다.", "success");
    });

    host.querySelectorAll(".lux-opt-card").forEach((cardEl) => {
      const presetId = cardEl.dataset.presetId;
      const idx = presets.findIndex((p) => p.id === presetId);
      if (idx < 0) return;

      const inputEl = cardEl.querySelector(".lux-opt-name-input");
      inputEl?.addEventListener("input", () => {
        if (editingPresetId === presetId) {
          draftPresetName = inputEl.value;
        }
      });

      cardEl.querySelector('[data-act="move-up"]')?.addEventListener("click", async () => {
        if (idx <= 0) return;
        [presets[idx - 1], presets[idx]] = [presets[idx], presets[idx - 1]];
        await persistPresets();
        render();
      });

      cardEl.querySelector('[data-act="move-down"]')?.addEventListener("click", async () => {
        if (idx >= presets.length - 1) return;
        [presets[idx + 1], presets[idx]] = [presets[idx], presets[idx + 1]];
        await persistPresets();
        render();
      });

      cardEl.querySelector('[data-act="edit-preset"]')?.addEventListener("click", () => {
        editingPresetId = presetId;
        draftPresetName = presets[idx].name;
        render();
        const nextInput = host.querySelector(`.lux-opt-card[data-preset-id="${presetId}"] .lux-opt-name-input`);
        nextInput?.focus();
      });

      cardEl.querySelector('[data-act="save-preset"]')?.addEventListener("click", async () => {
        const cleanName = String(draftPresetName || "").trim();
        if (!cleanName) {
          showNotice("선택옵션 이름을 입력해 주세요.", "error");
          return;
        }
        presets[idx].name = cleanName;
        editingPresetId = null;
        draftPresetName = "";
        await persistPresets();
        render();
        showNotice("선택옵션 이름이 저장되었습니다.", "success");
      });

      cardEl.querySelector('[data-act="delete-preset"]')?.addEventListener("click", async () => {
        const ok = await openLuxuryConfirmModal({
          title: "선택옵션 삭제",
          message: "정말 삭제하시겠습니까?\n연결된 행사에서 선택옵션이 해제됩니다.",
          confirmLabel: "삭제",
          cancelLabel: "취소"
        });
        if (!ok) return;

        presets.splice(idx, 1);
        editingPresetId = null;
        draftPresetName = "";
        await persistPresets();
        render();
        showNotice("선택옵션이 삭제되었습니다.", "success");
      });

      cardEl.querySelector('[data-act="open-items"]')?.addEventListener("click", () => {
        editingPresetId = null;
        activePresetId = presetId;
        render();
      });
    });
  }

  function renderPresetItemsView(host) {
    const presetIdx = presets.findIndex((p) => p.id === activePresetId);
    if (presetIdx < 0) {
      activePresetId = null;
      renderPresetListView(host);
      return;
    }

    const preset = presets[presetIdx];
    const items = Array.isArray(preset.items) ? preset.items : [];

    const rowsHtml = items.length
      ? items
          .map((item, idx) => {
            const isFirst = idx === 0;
            const isLast = idx === items.length - 1;
            return `
              <div class="lux-opt-item-row" data-item-id="${escapeHtml(item.id)}" style="
                background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;
                padding:14px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;
                box-shadow:0 6px 18px rgba(15,23,42,0.04);
              ">
                <input
                  type="text"
                  class="lux-opt-item-input"
                  value="${escapeHtml(item.name)}"
                  placeholder="항목명 입력"
                  style="
                    flex:1;min-width:150px;height:40px;padding:0 12px;
                    border-radius:11px;border:1.5px solid #cbd5e1;
                    background:#ffffff;color:#0f172a;font-size:14px;font-weight:700;outline:none;
                  "
                />
                <button type="button" data-item-act="up" ${isFirst ? "disabled" : ""} aria-label="위로 이동" style="
                  width:36px;height:40px;border-radius:11px;border:1px solid #e2e8f0;
                  background:${isFirst ? "#f8fafc" : "#ffffff"};
                  color:${isFirst ? "#cbd5e1" : "#334155"};
                  font-size:15px;font-weight:800;cursor:${isFirst ? "not-allowed" : "pointer"};
                ">&uarr;</button>
                <button type="button" data-item-act="down" ${isLast ? "disabled" : ""} aria-label="아래로 이동" style="
                  width:36px;height:40px;border-radius:11px;border:1px solid #e2e8f0;
                  background:${isLast ? "#f8fafc" : "#ffffff"};
                  color:${isLast ? "#cbd5e1" : "#334155"};
                  font-size:15px;font-weight:800;cursor:${isLast ? "not-allowed" : "pointer"};
                ">&darr;</button>
                <button type="button" data-item-act="del" style="
                  height:40px;padding:0 14px;border-radius:11px;
                  border:1px solid #fda4af;background:#fff1f2;color:#e11d48;
                  font-size:13px;font-weight:800;cursor:pointer;
                ">삭제</button>
              </div>
            `;
          })
          .join("")
      : `
        <div style="
          background:#ffffff;border:1px solid #e2e8f0;border-radius:18px;
          padding:32px 20px;text-align:center;color:#64748b;font-size:14px;font-weight:600;
        ">
          항목이 없습니다. 추가하기 버튼을 눌러 항목을 추가하세요.
        </div>
      `;

    host.innerHTML = `
      <div style="max-width:680px;margin:0 auto;padding:18px 14px 64px;font-family:'Pretendard','Noto Sans KR',sans-serif;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:16px;flex-wrap:wrap;">
          <h2 style="margin:0;font-size:19px;font-weight:800;color:#0f172a;letter-spacing:-0.02em;">
            ${escapeHtml(preset.name)} — 항목 관리
          </h2>
          <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
            <button type="button" id="btnBackToPresetList" style="
              height:40px;padding:0 14px;border-radius:11px;
              border:1px solid #cbd5e1;background:#ffffff;color:#1e293b;
              font-size:13px;font-weight:700;cursor:pointer;
            ">목록으로</button>
            <button type="button" id="btnAddPresetItem" style="
              height:40px;padding:0 16px;border:none;border-radius:11px;
              background:linear-gradient(135deg,#0075ff 0%,#0056d2 100%);
              color:#ffffff;font-size:13px;font-weight:800;
              box-shadow:0 8px 18px rgba(0,117,255,0.22);cursor:pointer;
            ">추가하기</button>
          </div>
        </div>

        <div id="orderOptionItemList" style="display:flex;flex-direction:column;gap:10px;">
          ${rowsHtml}
        </div>
      </div>
    `;

    host.querySelector("#btnBackToPresetList")?.addEventListener("click", async () => {
      await persistPresets();
      activePresetId = null;
      render();
    });

    host.querySelector("#btnAddPresetItem")?.addEventListener("click", async () => {
      const nextIdx = preset.items.length + 1;
      preset.items.push({
        id: `opt_item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: `새 항목${nextIdx}`,
        sortOrder: preset.items.length
      });
      await persistPresets();
      render();
    });

    host.querySelectorAll(".lux-opt-item-row").forEach((rowEl) => {
      const itemId = rowEl.dataset.itemId;
      const idx = preset.items.findIndex((it) => it.id === itemId);
      if (idx < 0) return;

      const inputEl = rowEl.querySelector(".lux-opt-item-input");
      inputEl?.addEventListener("change", async () => {
        preset.items[idx].name = String(inputEl.value || "").trim();
        await persistPresets();
      });
      inputEl?.addEventListener("input", () => {
        preset.items[idx].name = inputEl.value;
      });

      rowEl.querySelector('[data-item-act="up"]')?.addEventListener("click", async () => {
        if (idx <= 0) return;
        [preset.items[idx - 1], preset.items[idx]] = [preset.items[idx], preset.items[idx - 1]];
        await persistPresets();
        render();
      });

      rowEl.querySelector('[data-item-act="down"]')?.addEventListener("click", async () => {
        if (idx >= preset.items.length - 1) return;
        [preset.items[idx + 1], preset.items[idx]] = [preset.items[idx], preset.items[idx + 1]];
        await persistPresets();
        render();
      });

      rowEl.querySelector('[data-item-act="del"]')?.addEventListener("click", async () => {
        const ok = await openLuxuryConfirmModal({
          title: "항목 삭제",
          message: "정말 삭제하시겠습니까?",
          confirmLabel: "삭제",
          cancelLabel: "취소"
        });
        if (!ok) return;

        preset.items.splice(idx, 1);
        await persistPresets();
        render();
        showNotice("항목이 삭제되었습니다.", "success");
      });
    });
  }

  function render() {
    const host = getHostContainer();
    if (activePresetId) {
      renderPresetItemsView(host);
    } else {
      renderPresetListView(host);
    }
  }

  async function init() {
    if (!initialized) {
      initialized = true;
    }
    await loadPresets();
    render();
  }

  window.AdminOrderOptions = {
    init,
    render,
    getPresets: () => presets.slice()
  };
})();