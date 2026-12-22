const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

const ADMIN_COLLECTION_MAP = {
  members: "admin_members",
  access: "admin_access",
  history: "admin_history",
  regulars: "admin_regulars",
  fortune: "admin_fortune",
  tips: "admin_tips",
  live_confirmed: "admin_live_confirmed",
  order_options: "admin_order_options",
  promo_reservations: "admin_promo_reservations",
};

const CANCELED_ITEM_STATUSES = new Set(["취소됨", "고객취소", "매장취소"]);

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
    },
  });
}

function parseJsonObject(raw, fallback = {}) {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw;
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch (_) {
    return fallback;
  }
}

function parseJsonArray(raw, fallback = []) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : fallback;
  } catch (_) {
    return fallback;
  }
}

function normalizePhone4(raw) {
  const digits = String(raw || "").replace(/[^0-9]/g, "");
  return digits.length >= 4 ? digits.slice(-4) : "";
}

function isOrderCanceledStatus(status) {
  const st = String(status || "").trim();
  return st === "전체취소" || st === "취소" || st.startsWith("취소됨");
}

function isCanceledItem(item) {
  return Boolean(item && CANCELED_ITEM_STATUSES.has(String(item.itemStatus || "").trim()));
}

function sumOrderItemsByProductId(items, wholeCanceled) {
  const map = new Map();
  if (wholeCanceled || !Array.isArray(items)) return map;
  for (const it of items) {
    if (!it || isCanceledItem(it)) continue;
    const qty = Math.max(0, Number(it.qty || 0));
    if (qty <= 0) continue;
    const pid = String(it.productId || it.id || "").trim();
    if (!pid) continue;
    map.set(pid, (map.get(pid) || 0) + qty);
  }
  return map;
}

async function applyCampaignProductStockDelta(db, deltaMap, nowIso) {
  if (!deltaMap || deltaMap.size === 0) return;
  await ensureCampaignTables(db);

  const applied = [];

  const rollbackApplied = async () => {
    for (let i = applied.length - 1; i >= 0; i--) {
      const entry = applied[i];
      try {
        const currentRow = await db
          .prepare("SELECT * FROM campaign_products WHERE id = ?")
          .bind(entry.pid)
          .first();
        if (!currentRow) continue;

        const prevObj = parseJsonObject(currentRow.data_json, {});
        const unlimited = Boolean(prevObj.unlimitedStock ?? prevObj.unlimited_stock);
        const stock = Number(prevObj.stock ?? currentRow.stock ?? 0);
        const currentSold = Number(prevObj.sold ?? currentRow.sold ?? 0);
        const restoredSold = Math.max(0, currentSold - entry.deltaSold);
        const restoredSoldOut = unlimited ? false : Math.max(0, stock - restoredSold) <= 0;
        const restoredObj = {
          ...prevObj,
          id: entry.pid,
          productId: entry.pid,
          sold: restoredSold,
          soldOut: restoredSoldOut,
          sold_out: restoredSoldOut,
          updatedAt: nowIso,
        };

        await db
          .prepare(
            `UPDATE campaign_products
             SET sold = ?, sold_out = ?, data_json = ?, updated_at = ?
             WHERE id = ?`
          )
          .bind(
            restoredSold,
            restoredSoldOut ? 1 : 0,
            JSON.stringify(restoredObj),
            nowIso,
            entry.pid
          )
          .run();
      } catch (_) {}
    }
  };

  for (const [pid, rawDelta] of deltaMap.entries()) {
    const deltaSold = Number(rawDelta || 0);
    if (!deltaSold) continue;

    const row = await db
      .prepare("SELECT * FROM campaign_products WHERE id = ?")
      .bind(pid)
      .first();
    if (!row) continue;

    const prevObj = parseJsonObject(row.data_json, {});
    const unlimited = Boolean(prevObj.unlimitedStock ?? prevObj.unlimited_stock);
    const stock = Number(prevObj.stock ?? row.stock ?? 0);
    const productName = prevObj.name || row.name || pid;

    if (!unlimited && deltaSold > 0) {
      const updateRes = await db
        .prepare(
          `UPDATE campaign_products
           SET sold = sold + ?,
               sold_out = CASE WHEN (stock - (sold + ?)) <= 0 THEN 1 ELSE 0 END,
               updated_at = ?
           WHERE id = ?
             AND (stock - sold) >= ?`
        )
        .bind(deltaSold, deltaSold, nowIso, pid, deltaSold)
        .run();

      const changes = Number(updateRes?.meta?.changes ?? updateRes?.changes ?? 0);
      if (changes <= 0) {
        await rollbackApplied();
        const latestRow = await db
          .prepare("SELECT stock, sold FROM campaign_products WHERE id = ?")
          .bind(pid)
          .first();
        const available = latestRow
          ? Math.max(0, Number(latestRow.stock ?? 0) - Number(latestRow.sold ?? 0))
          : 0;
        const err = new Error(
          `'${productName}' 재고가 부족합니다. (남은 재고: ${available}개, 요청: ${deltaSold}개)`
        );
        err.status = 409;
        throw err;
      }

      const verifyRow = await db
        .prepare("SELECT stock, sold, data_json FROM campaign_products WHERE id = ?")
        .bind(pid)
        .first();
      const verifiedStock = Number(verifyRow?.stock ?? stock);
      const verifiedSold = Number(verifyRow?.sold ?? 0);
      const verifiedSoldOut = Math.max(0, verifiedStock - verifiedSold) <= 0;
      const mergedObj = {
        ...prevObj,
        ...parseJsonObject(verifyRow?.data_json, {}),
        id: pid,
        productId: pid,
        sold: verifiedSold,
        soldOut: verifiedSoldOut,
        sold_out: verifiedSoldOut,
        updatedAt: nowIso,
      };

      await db
        .prepare(
          `UPDATE campaign_products
           SET sold_out = ?, data_json = ?, updated_at = ?
           WHERE id = ?`
        )
        .bind(verifiedSoldOut ? 1 : 0, JSON.stringify(mergedObj), nowIso, pid)
        .run();

      applied.push({ pid, deltaSold });
      continue;
    }

    const currentSold = Number(prevObj.sold ?? row.sold ?? 0);
    const nextSold = Math.max(0, currentSold + deltaSold);
    const nextSoldOut = unlimited ? false : Math.max(0, stock - nextSold) <= 0;
    const nextObj = {
      ...prevObj,
      id: pid,
      productId: pid,
      sold: nextSold,
      soldOut: nextSoldOut,
      sold_out: nextSoldOut,
      updatedAt: nowIso,
    };

    await db
      .prepare(
        `UPDATE campaign_products
         SET sold = ?, sold_out = ?, data_json = ?, updated_at = ?
         WHERE id = ?`
      )
      .bind(nextSold, nextSoldOut ? 1 : 0, JSON.stringify(nextObj), nowIso, pid)
      .run();

    applied.push({ pid, deltaSold });
  }
}

async function ensureMenuImagesTable(db) {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS menu_images (
        id TEXT PRIMARY KEY,
        menu_name TEXT NOT NULL,
        image_data TEXT NOT NULL,
        file_name TEXT,
        approx_kb INTEGER DEFAULT 0,
        compression_mode TEXT,
        auto_adjusted INTEGER DEFAULT 0,
        created_at TEXT,
        updated_at TEXT
      )`
    )
    .run();
}

async function ensureAdminCollectionTable(db, tableName) {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS ${tableName} (
        id TEXT PRIMARY KEY,
        data_json TEXT NOT NULL,
        created_at TEXT,
        updated_at TEXT
      )`
    )
    .run();
}

async function ensureCampaignTables(db) {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS campaigns (
        id TEXT PRIMARY KEY,
        name TEXT,
        title TEXT,
        status TEXT,
        pickup_date TEXT,
        start_date TEXT,
        end_date TEXT,
        always_open INTEGER DEFAULT 0,
        data_json TEXT NOT NULL,
        created_at TEXT,
        updated_at TEXT
      )`
    )
    .run();

  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS campaign_products (
        id TEXT PRIMARY KEY,
        campaign_id TEXT,
        name TEXT,
        price INTEGER DEFAULT 0,
        stock INTEGER DEFAULT 0,
        sold INTEGER DEFAULT 0,
        pending INTEGER DEFAULT 0,
        sold_out INTEGER DEFAULT 0,
        hidden INTEGER DEFAULT 0,
        sort_order INTEGER DEFAULT 0,
        data_json TEXT NOT NULL,
        created_at TEXT,
        updated_at TEXT
      )`
    )
    .run();

  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS deals_orders (
        id TEXT PRIMARY KEY,
        campaign_id TEXT,
        nickname TEXT,
        phone4 TEXT,
        kakao_id TEXT,
        status TEXT,
        total_price INTEGER DEFAULT 0,
        data_json TEXT NOT NULL,
        created_at TEXT,
        updated_at TEXT
      )`
    )
    .run();
}

function formatAdminRow(row) {
  if (!row) return null;
  const parsed = parseJsonObject(row.data_json, {});
  const id = String(parsed.id || parsed.docId || row.id || "");
  return {
    ...parsed,
    id,
    docId: id,
    _id: id,
    createdAt: parsed.createdAt || parsed.created_at || row.created_at || "",
    updatedAt: parsed.updatedAt || parsed.updated_at || row.updated_at || "",
  };
}

function formatCampaignRow(row, products = []) {
  if (!row) return null;
  const parsed = parseJsonObject(row.data_json, {});
  const id = String(parsed.id || parsed.docId || row.id || "");
  const name = String(parsed.name ?? parsed.title ?? row.name ?? row.title ?? "").trim();
  const mergedProducts =
    Array.isArray(products) && products.length > 0
      ? products
      : parseJsonArray(parsed.products, []);

  return {
    ...parsed,
    id,
    docId: id,
    _id: id,
    name,
    title: String(parsed.title ?? name).trim(),
    status: String(parsed.status ?? row.status ?? "active"),
    pickupDate: String(parsed.pickupDate ?? parsed.pickup_date ?? row.pickup_date ?? ""),
    alwaysOpen: Boolean(parsed.alwaysOpen ?? parsed.always_open ?? row.always_open ?? false),
    products: mergedProducts,
    createdAt: parsed.createdAt || parsed.created_at || row.created_at || "",
    updatedAt: parsed.updatedAt || parsed.updated_at || row.updated_at || "",
  };
}

function formatCampaignProductRow(row) {
  if (!row) return null;
  const parsed = parseJsonObject(row.data_json, {});
  const id = String(parsed.id || parsed.docId || row.id || "");
  const campaignId = String(parsed.campaignId ?? parsed.campaign_id ?? row.campaign_id ?? "");
  const name = String(parsed.name ?? parsed.title ?? row.name ?? "").trim();

  return {
    ...parsed,
    id,
    docId: id,
    _id: id,
    campaignId,
    campaign_id: campaignId,
    name,
    price: Number(parsed.price ?? row.price ?? 0),
    stock: Number(parsed.stock ?? row.stock ?? 0),
    sold: Number(parsed.sold ?? row.sold ?? 0),
    pending: Number(parsed.pending ?? row.pending ?? 0),
    soldOut: Boolean(parsed.soldOut ?? parsed.sold_out ?? row.sold_out ?? false),
    hidden: Boolean(parsed.hidden ?? row.hidden ?? false),
    sortOrder: Number(parsed.sortOrder ?? parsed.sort_order ?? row.sort_order ?? 0),
    createdAt: parsed.createdAt || parsed.created_at || row.created_at || "",
    updatedAt: parsed.updatedAt || parsed.updated_at || row.updated_at || "",
  };
}

function formatDealOrderRow(row) {
  if (!row) return null;
  const parsed = parseJsonObject(row.data_json, {});
  const id = String(parsed.id || parsed.docId || row.id || "");
  const campaignId = String(parsed.campaignId ?? parsed.campaign_id ?? row.campaign_id ?? "");
  const depositorName = String(
    parsed.depositorName ?? parsed.depositor_name ?? parsed.bankDepositor ?? ""
  ).trim();

  return {
    ...parsed,
    id,
    orderId: String(parsed.orderId || id),
    docId: id,
    _id: id,
    campaignId,
    campaign_id: campaignId,
    nickname: String(parsed.nickname ?? parsed.customerName ?? row.nickname ?? ""),
    customerName: String(parsed.customerName ?? parsed.nickname ?? row.nickname ?? ""),
    depositorName,
    depositor_name: depositorName,
    phone4: String(parsed.phone4 ?? row.phone4 ?? ""),
    kakaoId: String(parsed.kakaoId ?? parsed.kakao_id ?? row.kakao_id ?? ""),
    userId: String(parsed.userId ?? parsed.kakaoId ?? parsed.kakao_id ?? row.kakao_id ?? ""),
    status: String(parsed.status ?? row.status ?? "미확인"),
    totalPrice: Number(parsed.totalPrice ?? parsed.total_price ?? row.total_price ?? 0),
    items: Array.isArray(parsed.items) ? parsed.items : [],
    createdAt: parsed.createdAt || parsed.created_at || row.created_at || "",
    updatedAt: parsed.updatedAt || parsed.updated_at || row.updated_at || "",
  };
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    try {
      if (!env.DB) {
        return jsonResponse(
          { ok: false, error: "D1 binding 'DB' is not configured." },
          500
        );
      }

      // 1. 설정 조회 / 저장 (/api/settings)
      if (path === "/api/settings" && method === "GET") {
        const row = await env.DB.prepare(
          "SELECT * FROM booking_settings WHERE id = 'default'"
        ).first();
        return jsonResponse({ ok: true, settings: row || null });
      }

      if (path === "/api/settings" && (method === "POST" || method === "PUT")) {
        const body = await request.json();
        const now = new Date().toISOString();

        await env.DB.prepare(
          `INSERT INTO booking_settings (
            id, is_closed, is_blocked, block_message, open_datetime,
            open_hour, open_min, close_hour, close_min,
            pickup_start_hour, pickup_start_min, pickup_close_hour, pickup_close_min,
            prep_minutes, menu_list_json, sauce_list_json, fortune_list_json,
            event_menu_list_json, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            is_closed = excluded.is_closed,
            is_blocked = excluded.is_blocked,
            block_message = excluded.block_message,
            open_datetime = excluded.open_datetime,
            open_hour = excluded.open_hour,
            open_min = excluded.open_min,
            close_hour = excluded.close_hour,
            close_min = excluded.close_min,
            pickup_start_hour = excluded.pickup_start_hour,
            pickup_start_min = excluded.pickup_start_min,
            pickup_close_hour = excluded.pickup_close_hour,
            pickup_close_min = excluded.pickup_close_min,
            prep_minutes = excluded.prep_minutes,
            menu_list_json = excluded.menu_list_json,
            sauce_list_json = excluded.sauce_list_json,
            fortune_list_json = excluded.fortune_list_json,
            event_menu_list_json = excluded.event_menu_list_json,
            updated_at = excluded.updated_at`
        )
          .bind(
            "default",
            Number(body.is_closed ?? body.isClosed ? 1 : 0),
            Number(body.is_blocked ?? body.isBlocked ? 1 : 0),
            String(body.block_message ?? body.blockMessage ?? ""),
            String(body.open_datetime ?? body.openDateTime ?? ""),
            Number(body.open_hour ?? body.openHour ?? 9),
            Number(body.open_min ?? body.openMin ?? 0),
            Number(body.close_hour ?? body.closeHour ?? 18),
            Number(body.close_min ?? body.closeMin ?? 30),
            Number(body.pickup_start_hour ?? body.pickupStartHour ?? 15),
            Number(body.pickup_start_min ?? body.pickupStartMin ?? 0),
            Number(body.pickup_close_hour ?? body.pickupCloseHour ?? 20),
            Number(body.pickup_close_min ?? body.pickupCloseMin ?? 0),
            Number(body.prep_minutes ?? body.prepMinutes ?? 0),
            typeof body.menu_list_json === "string"
              ? body.menu_list_json
              : JSON.stringify(body.menu_list ?? body.menuList ?? []),
            typeof body.sauce_list_json === "string"
              ? body.sauce_list_json
              : JSON.stringify(body.sauce_list ?? body.sauceList ?? []),
            typeof body.fortune_list_json === "string"
              ? body.fortune_list_json
              : JSON.stringify(body.fortune_list ?? body.fortuneList ?? []),
            typeof body.event_menu_list_json === "string"
              ? body.event_menu_list_json
              : JSON.stringify(body.event_menu_list ?? body.eventMenuList ?? []),
            now
          )
          .run();

        return jsonResponse({ ok: true, updated_at: now });
      }

      // 2. 예약 목록 조회 / 생성 (/api/reservations)
      if (path === "/api/reservations" && method === "GET") {
        const phone4 = url.searchParams.get("phone4");
        const clientId = url.searchParams.get("client_id");
        let stmt;
        if (phone4) {
          stmt = env.DB.prepare(
            "SELECT * FROM booking_reservations WHERE phone4 = ? ORDER BY created_at DESC"
          ).bind(phone4);
        } else if (clientId) {
          stmt = env.DB.prepare(
            "SELECT * FROM booking_reservations WHERE client_id = ? ORDER BY created_at DESC"
          ).bind(clientId);
        } else {
          stmt = env.DB.prepare(
            "SELECT * FROM booking_reservations ORDER BY created_at DESC"
          );
        }
        const { results } = await stmt.all();
        return jsonResponse({ ok: true, reservations: results || [] });
      }

      if (path === "/api/reservations" && method === "POST") {
        const body = await request.json();
        const id =
          body.id ||
          `res_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const now = new Date().toISOString();

        await env.DB.prepare(
          `INSERT INTO booking_reservations (
            id, nickname, client_id, kakao_id, kakao_nickname, phone4,
            cook_type, menu_summary, sauce, pickup_time, total_price,
            status, event_prize, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
          .bind(
            id,
            String(body.nickname ?? ""),
            String(body.client_id ?? ""),
            String(body.kakao_id ?? ""),
            String(body.kakao_nickname ?? ""),
            String(body.phone4 ?? ""),
            String(body.cook_type ?? ""),
            String(body.menu_summary ?? ""),
            String(body.sauce ?? "없음"),
            String(body.pickup_time ?? ""),
            String(body.total_price ?? "0원"),
            String(body.status ?? "미확인"),
            String(body.event_prize ?? ""),
            now,
            now
          )
          .run();

        return jsonResponse({ ok: true, id, created_at: now }, 201);
      }

      // 3. 예약 상태 수정 / 삭제 (/api/reservations/:id)
      const resMatch = path.match(/^\/api\/reservations\/([^/]+)$/);
      if (resMatch && (method === "PATCH" || method === "PUT")) {
        const id = decodeURIComponent(resMatch[1]);
        const body = await request.json();
        const now = new Date().toISOString();

        await env.DB.prepare(
          `UPDATE booking_reservations
           SET status = COALESCE(?, status),
               cook_type = COALESCE(?, cook_type),
               menu_summary = COALESCE(?, menu_summary),
               pickup_time = COALESCE(?, pickup_time),
               sauce = COALESCE(?, sauce),
               total_price = COALESCE(?, total_price),
               event_prize = COALESCE(?, event_prize),
               updated_at = ?
           WHERE id = ?`
        )
          .bind(
            body.status ?? null,
            body.cook_type ?? null,
            body.menu_summary ?? null,
            body.pickup_time ?? null,
            body.sauce ?? null,
            body.total_price ?? null,
            body.event_prize ?? null,
            now,
            id
          )
          .run();

        return jsonResponse({ ok: true, id, updated_at: now });
      }

      if (resMatch && method === "DELETE") {
        const id = decodeURIComponent(resMatch[1]);
        await env.DB.prepare("DELETE FROM booking_reservations WHERE id = ?")
          .bind(id)
          .run();
        return jsonResponse({ ok: true, deleted: id });
      }

      // 4. 피드백 등록 / 조회 / 수정 / 삭제 (/api/feedback, /api/feedback/:id)
      if (path === "/api/feedback" && method === "GET") {
        const { results } = await env.DB.prepare(
          "SELECT * FROM booking_feedback ORDER BY submitted_at DESC"
        ).all();
        return jsonResponse({ ok: true, feedback: results || [] });
      }

      if (path === "/api/feedback" && method === "POST") {
        const body = await request.json();
        const id =
          body.id ||
          `fb_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const now = new Date().toISOString();

        await env.DB.prepare(
          `INSERT INTO booking_feedback (id, nickname, kakao_id, feedback, submitted_at)
           VALUES (?, ?, ?, ?, ?)`
        )
          .bind(
            id,
            String(body.nickname ?? ""),
            String(body.kakao_id ?? ""),
            String(body.feedback ?? ""),
            now
          )
          .run();

        return jsonResponse({ ok: true, id, submitted_at: now }, 201);
      }

      const fbMatch = path.match(/^\/api\/feedback\/([^/]+)$/);
      if (fbMatch && (method === "PATCH" || method === "PUT")) {
        const id = decodeURIComponent(fbMatch[1]);
        const body = await request.json();
        const existing = await env.DB.prepare(
          "SELECT * FROM booking_feedback WHERE id = ?"
        )
          .bind(id)
          .first();

        if (!existing) {
          return jsonResponse({ ok: false, error: "Feedback not found" }, 404);
        }

        const nextFeedback =
          body.feedback !== undefined
            ? String(body.feedback)
            : body.message !== undefined
            ? String(body.message)
            : String(existing.feedback ?? "");
        const nextNickname =
          body.nickname !== undefined
            ? String(body.nickname)
            : String(existing.nickname ?? "");

        await env.DB.prepare(
          `UPDATE booking_feedback
           SET nickname = ?, feedback = ?
           WHERE id = ?`
        )
          .bind(nextNickname, nextFeedback, id)
          .run();

        return jsonResponse({ ok: true, id });
      }

      if (fbMatch && method === "DELETE") {
        const id = decodeURIComponent(fbMatch[1]);
        await env.DB.prepare("DELETE FROM booking_feedback WHERE id = ?")
          .bind(id)
          .run();
        return jsonResponse({ ok: true, deleted: id });
      }

      // 5. 메뉴 사진 조회 / 개별 저장 / 삭제 / 연결 (/api/menu-images)
      if (path === "/api/menu-images" && method === "GET") {
        await ensureMenuImagesTable(env.DB);
        const { results } = await env.DB.prepare(
          "SELECT * FROM menu_images ORDER BY created_at ASC"
        ).all();
        return jsonResponse({ ok: true, images: results || [] });
      }

      const menuImgMatch = path.match(/^\/api\/menu-images\/([^/]+)$/);
      if (menuImgMatch && method === "DELETE") {
        await ensureMenuImagesTable(env.DB);
        const id = decodeURIComponent(menuImgMatch[1]);
        await env.DB.prepare("DELETE FROM menu_images WHERE id = ?")
          .bind(id)
          .run();
        return jsonResponse({ ok: true, deleted: id });
      }

      if (path === "/api/menu-images" && method === "POST") {
        await ensureMenuImagesTable(env.DB);
        const body = await request.json();
        const id =
          body.id ||
          body.docId ||
          `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const now = new Date().toISOString();

        await env.DB.prepare(
          `INSERT INTO menu_images (
            id, menu_name, image_data, file_name, approx_kb,
            compression_mode, auto_adjusted, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
          .bind(
            String(id),
            String(body.menuName ?? body.menu_name ?? "").trim(),
            String(body.imageData ?? body.image_data ?? ""),
            String(body.fileName ?? body.file_name ?? ""),
            Number(body.approxKb ?? body.approx_kb ?? 0),
            String(body.compressionMode ?? body.compression_mode ?? ""),
            Number(body.autoAdjusted ?? body.auto_adjusted ? 1 : 0),
            String(body.createdAt ?? body.created_at ?? now),
            String(body.updatedAt ?? body.updated_at ?? now)
          )
          .run();

        return jsonResponse({ ok: true, id, docId: id, created_at: now }, 201);
      }

      if (path === "/api/menu-images/link" && method === "POST") {
        const body = await request.json();
        const menuName = String(body.menuName ?? body.menu_name ?? "").trim();
        const newIds = Array.isArray(body.docIds) ? body.docIds.map(String) : [];
        const now = new Date().toISOString();

        const currentRow = await env.DB.prepare(
          "SELECT menu_list_json FROM booking_settings WHERE id = 'default'"
        ).first();

        let parsedMenus = [];
        try {
          parsedMenus =
            currentRow && currentRow.menu_list_json
              ? JSON.parse(currentRow.menu_list_json)
              : [];
        } catch (_) {
          parsedMenus = [];
        }

        if (Array.isArray(parsedMenus) && menuName) {
          parsedMenus = parsedMenus.map((m) => {
            if (!m || typeof m !== "object") return m;
            const mName = String(m.name || m.shortName || m.title || "").trim();
            const mShort = String(m.shortName || "").trim();
            if (mName === menuName || mShort === menuName) {
              const prevList = Array.isArray(m.imageIds) ? m.imageIds.map(String) : [];
              const mergedIds = Array.from(new Set([...prevList, ...newIds]));
              return { ...m, imageIds: mergedIds };
            }
            return m;
          });

          await env.DB.prepare(
            `UPDATE booking_settings
             SET menu_list_json = ?, updated_at = ?
             WHERE id = 'default'`
          )
            .bind(JSON.stringify(parsedMenus), now)
            .run();
        }

        return jsonResponse({ ok: true, menuName, docIds: newIds, updated_at: now });
      }

      // 6. 회원 정보 저장 및 조회 (/api/users/sync, /api/users/lookup)
      if (path.startsWith("/api/users/")) {
        await env.DB.prepare(
          `CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            provider TEXT,
            kakao_id TEXT,
            kakao_nickname TEXT,
            name TEXT,
            phone TEXT,
            user_json TEXT,
            created_at TEXT,
            updated_at TEXT,
            last_login_at TEXT
          )`
        ).run();
      }

      if (path === "/api/users/sync" && method === "POST") {
        const body = await request.json();
        const rawUser =
          body && typeof body.user === "object" && body.user ? body.user : body;
        const userId = String(rawUser.id || body.id || "").trim();
        if (!userId) {
          return jsonResponse({ ok: false, error: "User id is required" }, 400);
        }

        const existingRow = await env.DB.prepare(
          "SELECT * FROM users WHERE id = ?"
        )
          .bind(userId)
          .first();

        let existingObj = {};
        if (existingRow && existingRow.user_json) {
          try {
            existingObj = JSON.parse(existingRow.user_json) || {};
          } catch (_) {
            existingObj = {};
          }
        }

        const now = new Date().toISOString();
        const phone4 =
          normalizePhone4(
            rawUser.phone ??
              rawUser.phone4 ??
              existingObj.phone ??
              existingRow?.phone ??
              rawUser.name ??
              existingObj.name ??
              existingRow?.name ??
              ""
          ) ||
          String(
            rawUser.phone ?? existingObj.phone ?? existingRow?.phone ?? ""
          ).trim();

        const mergedUser = {
          ...existingObj,
          ...rawUser,
          id: userId,
          provider: String(
            rawUser.provider ?? existingObj.provider ?? existingRow?.provider ?? "phone"
          ).trim(),
          kakaoId: String(
            rawUser.kakaoId ??
              rawUser.kakao_id ??
              existingObj.kakaoId ??
              existingRow?.kakao_id ??
              ""
          )
            .trim()
            .replace(/^kakao_/, ""),
          kakaoNickname: String(
            rawUser.kakaoNickname ??
              rawUser.kakao_nickname ??
              existingObj.kakaoNickname ??
              existingRow?.kakao_nickname ??
              ""
          ).trim(),
          name: String(
            rawUser.name ?? existingObj.name ?? existingRow?.name ?? ""
          ).trim(),
          phone: phone4,
          createdAt:
            existingObj.createdAt || existingRow?.created_at || rawUser.createdAt || now,
          updatedAt: now,
          lastLoginAt: now,
        };

        await env.DB.prepare(
          `INSERT INTO users (
            id, provider, kakao_id, kakao_nickname, name, phone,
            user_json, created_at, updated_at, last_login_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            provider = excluded.provider,
            kakao_id = COALESCE(NULLIF(excluded.kakao_id, ''), users.kakao_id),
            kakao_nickname = COALESCE(NULLIF(excluded.kakao_nickname, ''), users.kakao_nickname),
            name = COALESCE(NULLIF(excluded.name, ''), users.name),
            phone = COALESCE(NULLIF(excluded.phone, ''), users.phone),
            user_json = excluded.user_json,
            updated_at = excluded.updated_at,
            last_login_at = excluded.last_login_at`
        )
          .bind(
            mergedUser.id,
            mergedUser.provider,
            mergedUser.kakaoId,
            mergedUser.kakaoNickname,
            mergedUser.name,
            mergedUser.phone,
            JSON.stringify(mergedUser),
            mergedUser.createdAt,
            mergedUser.updatedAt,
            mergedUser.lastLoginAt
          )
          .run();

        return jsonResponse({ ok: true, found: true, id: mergedUser.id, user: mergedUser });
      }

      if (path === "/api/users/lookup" && method === "GET") {
        const qId = String(url.searchParams.get("id") || "").trim();
        const qKakaoId = String(url.searchParams.get("kakaoId") || "")
          .trim()
          .replace(/^kakao_/, "");
        const qKakaoNick = String(
          url.searchParams.get("kakaoNickname") || url.searchParams.get("nickname") || ""
        ).trim();
        const qName = String(url.searchParams.get("name") || "").trim();
        const qPhone = String(url.searchParams.get("phone") || "").trim();
        const qPhone4 = normalizePhone4(qPhone || qName);

        let matchedRow = null;

        if (qId) {
          matchedRow = await env.DB.prepare(
            "SELECT * FROM users WHERE id = ? OR kakao_id = ? ORDER BY updated_at DESC LIMIT 1"
          )
            .bind(qId, qId.replace(/^kakao_/, ""))
            .first();
        }

        if (!matchedRow && qKakaoId) {
          matchedRow = await env.DB.prepare(
            "SELECT * FROM users WHERE kakao_id = ? OR id = ? OR id = ? ORDER BY updated_at DESC LIMIT 1"
          )
            .bind(qKakaoId, qKakaoId, `kakao_${qKakaoId}`)
            .first();
        }

        if (!matchedRow && qKakaoNick) {
          matchedRow = await env.DB.prepare(
            `SELECT * FROM users
             WHERE kakao_nickname = ? OR name = ? OR name LIKE ?
             ORDER BY updated_at DESC LIMIT 1`
          )
            .bind(qKakaoNick, qKakaoNick, `${qKakaoNick}%`)
            .first();
        }

        if (!matchedRow && qName && qPhone) {
          matchedRow = await env.DB.prepare(
            "SELECT * FROM users WHERE name = ? AND phone = ? ORDER BY updated_at DESC LIMIT 1"
          )
            .bind(qName, qPhone)
            .first();
        }

        if (!matchedRow && qName) {
          matchedRow = await env.DB.prepare(
            "SELECT * FROM users WHERE name = ? OR kakao_nickname = ? ORDER BY updated_at DESC LIMIT 1"
          )
            .bind(qName, qName)
            .first();
        }

        if (!matchedRow && qPhone4) {
          matchedRow = await env.DB.prepare(
            "SELECT * FROM users WHERE phone LIKE ? ORDER BY updated_at DESC LIMIT 1"
          )
            .bind(`%${qPhone4}`)
            .first();
        }

        if (!matchedRow && (qKakaoNick || qName || qKakaoId)) {
          const nickKey = qKakaoNick || qName;
          const orderRow = await env.DB.prepare(
            `SELECT nickname, phone4, kakao_id FROM deals_orders
             WHERE (? != '' AND kakao_id = ?)
                OR (? != '' AND (nickname = ? OR nickname LIKE ?))
             ORDER BY updated_at DESC, created_at DESC LIMIT 1`
          )
            .bind(qKakaoId, qKakaoId, nickKey, nickKey, `${nickKey}%`)
            .first()
            .catch(() => null);

          const fallbackPhone4 = normalizePhone4(orderRow?.phone4 || orderRow?.nickname || "");
          if (orderRow && fallbackPhone4) {
            const baseNick = String(nickKey || orderRow.nickname || "")
              .replace(new RegExp(`${fallbackPhone4}$`), "")
              .trim();
            return jsonResponse({
              ok: true,
              found: true,
              user: {
                id: qKakaoId ? `kakao_${qKakaoId}` : `nick_${baseNick}_${fallbackPhone4}`,
                provider: "kakao",
                kakaoId: qKakaoId || String(orderRow.kakao_id || ""),
                kakaoNickname: baseNick,
                name: `${baseNick}${fallbackPhone4}`,
                phone: fallbackPhone4,
                phone4: fallbackPhone4,
              },
            });
          }
        }

        if (!matchedRow) {
          return jsonResponse({ ok: true, found: false, user: null });
        }

        const parsedUser = parseJsonObject(matchedRow.user_json, {});
        const resolvedPhone4 =
          normalizePhone4(
            parsedUser.phone ||
              parsedUser.phone4 ||
              matchedRow.phone ||
              parsedUser.name ||
              matchedRow.name ||
              ""
          ) || String(matchedRow.phone || "").trim();

        const resolvedNick = String(
          parsedUser.kakaoNickname ||
            matchedRow.kakao_nickname ||
            qKakaoNick ||
            String(parsedUser.name || matchedRow.name || "")
              .replace(resolvedPhone4 ? new RegExp(`${resolvedPhone4}$`) : /$^/, "")
              .trim()
        ).trim();

        const resolvedName = String(
          parsedUser.name ||
            matchedRow.name ||
            (resolvedNick && resolvedPhone4 ? `${resolvedNick}${resolvedPhone4}` : resolvedNick)
        ).trim();

        const userObj = {
          ...parsedUser,
          id: matchedRow.id,
          provider: parsedUser.provider || matchedRow.provider || "kakao",
          kakaoId: String(parsedUser.kakaoId || matchedRow.kakao_id || qKakaoId || "").replace(/^kakao_/, ""),
          kakaoNickname: resolvedNick,
          name: resolvedName,
          phone: resolvedPhone4,
          phone4: resolvedPhone4,
        };

        return jsonResponse({ ok: true, found: true, user: userObj });
      }

      // 7-1. 판매문구 예약 전용 라우트 (/api/promo_reservations, /api/promo_reservations/:id)
      const promoItemMatch = path.match(/^\/api\/promo_reservations\/([^/]+)$/);
      if (path === "/api/promo_reservations" || promoItemMatch) {
        const tableName = ADMIN_COLLECTION_MAP.promo_reservations;
        await ensureAdminCollectionTable(env.DB, tableName);

        if (path === "/api/promo_reservations" && method === "GET") {
          const { results } = await env.DB.prepare(
            `SELECT * FROM ${tableName} ORDER BY updated_at DESC, created_at DESC`
          ).all();
          const rows = (results || []).map(formatAdminRow).filter(Boolean);
          return jsonResponse({ ok: true, rows, items: rows, reservations: rows });
        }

        if (path === "/api/promo_reservations" && (method === "POST" || method === "PUT")) {
          const body = await request.json();
          const raw =
            body && typeof body.reservation === "object" && body.reservation
              ? body.reservation
              : body;
          const itemId = String(
            raw.id ||
              raw.docId ||
              `res_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
          ).trim();

          const existingRow = await env.DB.prepare(
            `SELECT * FROM ${tableName} WHERE id = ?`
          )
            .bind(itemId)
            .first();
          const existingObj = existingRow ? parseJsonObject(existingRow.data_json, {}) : {};
          const now = new Date().toISOString();

          const mergedObj = {
            ...existingObj,
            ...raw,
            id: itemId,
            docId: itemId,
            createdAt:
              existingObj.createdAt || existingRow?.created_at || raw.createdAt || now,
            updatedAt: now,
          };

          await env.DB.prepare(
            `INSERT INTO ${tableName} (id, data_json, created_at, updated_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               data_json = excluded.data_json,
               updated_at = excluded.updated_at`
          )
            .bind(itemId, JSON.stringify(mergedObj), mergedObj.createdAt, now)
            .run();

          return jsonResponse({ ok: true, id: itemId, docId: itemId, item: mergedObj }, 201);
        }

        if (promoItemMatch && (method === "PATCH" || method === "PUT")) {
          const itemId = decodeURIComponent(promoItemMatch[1]);
          const body = await request.json();
          const existingRow = await env.DB.prepare(
            `SELECT * FROM ${tableName} WHERE id = ?`
          )
            .bind(itemId)
            .first();
          const existingObj = existingRow ? parseJsonObject(existingRow.data_json, {}) : {};
          const now = new Date().toISOString();

          const mergedObj = {
            ...existingObj,
            ...body,
            id: itemId,
            docId: itemId,
            createdAt:
              existingObj.createdAt || existingRow?.created_at || body.createdAt || now,
            updatedAt: now,
          };

          await env.DB.prepare(
            `INSERT INTO ${tableName} (id, data_json, created_at, updated_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               data_json = excluded.data_json,
               updated_at = excluded.updated_at`
          )
            .bind(itemId, JSON.stringify(mergedObj), mergedObj.createdAt, now)
            .run();

          return jsonResponse({ ok: true, id: itemId, item: mergedObj });
        }

        if (promoItemMatch && method === "DELETE") {
          const itemId = decodeURIComponent(promoItemMatch[1]);
          await env.DB.prepare(`DELETE FROM ${tableName} WHERE id = ?`)
            .bind(itemId)
            .run();
          return jsonResponse({ ok: true, deleted: itemId });
        }
      }

      // 7. 관리자 컬렉션 조회/생성/수정/삭제 (/api/admin/:collection)
      const adminItemMatch = path.match(/^\/api\/admin\/([^/]+)\/([^/]+)$/);
      const adminColMatch = path.match(/^\/api\/admin\/([^/]+)$/);

      if (adminItemMatch) {
        const colKey = decodeURIComponent(adminItemMatch[1]);
        const itemId = decodeURIComponent(adminItemMatch[2]);
        const tableName = ADMIN_COLLECTION_MAP[colKey];
        if (!tableName) {
          return jsonResponse({ ok: false, error: "Unknown admin collection" }, 404);
        }
        await ensureAdminCollectionTable(env.DB, tableName);

        if (method === "DELETE") {
          await env.DB.prepare(`DELETE FROM ${tableName} WHERE id = ?`)
            .bind(itemId)
            .run();
          return jsonResponse({ ok: true, deleted: itemId });
        }

        if (method === "PATCH" || method === "PUT") {
          const body = await request.json();
          const existingRow = await env.DB.prepare(
            `SELECT * FROM ${tableName} WHERE id = ?`
          )
            .bind(itemId)
            .first();
          const existingObj = existingRow ? parseJsonObject(existingRow.data_json, {}) : {};
          const now = new Date().toISOString();
          const mergedObj = {
            ...existingObj,
            ...body,
            id: itemId,
            docId: itemId,
            createdAt:
              existingObj.createdAt || existingRow?.created_at || body.createdAt || now,
            updatedAt: now,
          };

          await env.DB.prepare(
            `INSERT INTO ${tableName} (id, data_json, created_at, updated_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               data_json = excluded.data_json,
               updated_at = excluded.updated_at`
          )
            .bind(itemId, JSON.stringify(mergedObj), mergedObj.createdAt, now)
            .run();

          return jsonResponse({ ok: true, id: itemId, item: mergedObj });
        }
      }

      if (adminColMatch) {
        const colKey = decodeURIComponent(adminColMatch[1]);
        const tableName = ADMIN_COLLECTION_MAP[colKey];
        if (!tableName) {
          return jsonResponse({ ok: false, error: "Unknown admin collection" }, 404);
        }
        await ensureAdminCollectionTable(env.DB, tableName);

        if (method === "GET") {
          const { results } = await env.DB.prepare(
            `SELECT * FROM ${tableName} ORDER BY updated_at DESC, created_at DESC`
          ).all();
          const rows = (results || []).map(formatAdminRow).filter(Boolean);
          return jsonResponse({ ok: true, rows, items: rows });
        }

        if (method === "POST") {
          const body = await request.json();
          const itemId = String(
            body.id ||
              body.docId ||
              `${colKey}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
          ).trim();
          const existingRow = await env.DB.prepare(
            `SELECT * FROM ${tableName} WHERE id = ?`
          )
            .bind(itemId)
            .first();
          const existingObj = existingRow ? parseJsonObject(existingRow.data_json, {}) : {};
          const now = new Date().toISOString();
          const mergedObj = {
            ...existingObj,
            ...body,
            id: itemId,
            docId: itemId,
            createdAt:
              existingObj.createdAt || existingRow?.created_at || body.createdAt || now,
            updatedAt: now,
          };

          await env.DB.prepare(
            `INSERT INTO ${tableName} (id, data_json, created_at, updated_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               data_json = excluded.data_json,
               updated_at = excluded.updated_at`
          )
            .bind(itemId, JSON.stringify(mergedObj), mergedObj.createdAt, now)
            .run();

          return jsonResponse({ ok: true, id: itemId, item: mergedObj }, 201);
        }
      }

      // 8. 행사(Campaigns)
      const campItemMatch = path.match(/^\/api\/campaigns\/([^/]+)$/);
      if (path === "/api/campaigns" || campItemMatch) {
        await ensureCampaignTables(env.DB);
      }

      if (path === "/api/campaigns" && method === "GET") {
        const includeProducts = url.searchParams.get("includeProducts") !== "0";
        const { results } = await env.DB.prepare(
          "SELECT * FROM campaigns ORDER BY created_at DESC, updated_at DESC"
        ).all();

        let productsByCamp = new Map();
        if (includeProducts) {
          const prodRes = await env.DB.prepare(
            "SELECT * FROM campaign_products ORDER BY sort_order ASC, created_at ASC"
          ).all();
          for (const pRow of prodRes.results || []) {
            const p = formatCampaignProductRow(pRow);
            if (!p) continue;
            const key = String(p.campaignId || "");
            if (!productsByCamp.has(key)) productsByCamp.set(key, []);
            productsByCamp.get(key).push(p);
          }
        }

        const campaigns = (results || [])
          .map((row) => formatCampaignRow(row, productsByCamp.get(String(row.id || "")) || []))
          .filter(Boolean);

        return jsonResponse({ ok: true, campaigns, rows: campaigns, items: campaigns });
      }

      if (path === "/api/campaigns" && (method === "POST" || method === "PUT")) {
        const body = await request.json();
        const raw =
          body && typeof body.campaign === "object" && body.campaign ? body.campaign : body;
        const id = String(
          raw.id ||
            raw.docId ||
            `camp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
        ).trim();

        const existingRow = await env.DB.prepare(
          "SELECT * FROM campaigns WHERE id = ?"
        )
          .bind(id)
          .first();
        const existingObj = existingRow ? parseJsonObject(existingRow.data_json, {}) : {};
        const now = new Date().toISOString();

        const mergedObj = {
          ...existingObj,
          ...raw,
          id,
          docId: id,
          name: String(raw.name ?? raw.title ?? existingObj.name ?? "").trim(),
          title: String(raw.title ?? raw.name ?? existingObj.title ?? existingObj.name ?? "").trim(),
          status: String(raw.status ?? existingObj.status ?? "active"),
          pickupDate: String(raw.pickupDate ?? raw.pickup_date ?? existingObj.pickupDate ?? ""),
          alwaysOpen: Boolean(raw.alwaysOpen ?? raw.always_open ?? existingObj.alwaysOpen ?? false),
          createdAt: existingObj.createdAt || existingRow?.created_at || raw.createdAt || now,
          updatedAt: now,
        };

        await env.DB.prepare(
          `INSERT INTO campaigns (
            id, name, title, status, pickup_date, start_date, end_date,
            always_open, data_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            title = excluded.title,
            status = excluded.status,
            pickup_date = excluded.pickup_date,
            start_date = excluded.start_date,
            end_date = excluded.end_date,
            always_open = excluded.always_open,
            data_json = excluded.data_json,
            updated_at = excluded.updated_at`
        )
          .bind(
            id,
            mergedObj.name,
            mergedObj.title,
            mergedObj.status,
            mergedObj.pickupDate,
            String(mergedObj.startDate ?? mergedObj.start_date ?? ""),
            String(mergedObj.endDate ?? mergedObj.end_date ?? ""),
            mergedObj.alwaysOpen ? 1 : 0,
            JSON.stringify(mergedObj),
            mergedObj.createdAt,
            now
          )
          .run();

        if (Array.isArray(raw.products)) {
          for (let i = 0; i < raw.products.length; i++) {
            const pRaw = raw.products[i];
            if (!pRaw || typeof pRaw !== "object") continue;
            const pId = String(
              pRaw.id ||
                pRaw.docId ||
                `prod_${id}_${i}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
            ).trim();
            const pExisting = await env.DB.prepare(
              "SELECT * FROM campaign_products WHERE id = ?"
            )
              .bind(pId)
              .first();
            const pPrev = pExisting ? parseJsonObject(pExisting.data_json, {}) : {};
            const pMerged = {
              ...pPrev,
              ...pRaw,
              id: pId,
              docId: pId,
              campaignId: id,
              sortOrder: Number(pRaw.sortOrder ?? pRaw.sort_order ?? i),
              createdAt: pPrev.createdAt || pExisting?.created_at || pRaw.createdAt || now,
              updatedAt: now,
            };

            await env.DB.prepare(
              `INSERT INTO campaign_products (
                id, campaign_id, name, price, stock, sold, pending,
                sold_out, hidden, sort_order, data_json, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                campaign_id = excluded.campaign_id,
                name = excluded.name,
                price = excluded.price,
                stock = excluded.stock,
                sold = excluded.sold,
                pending = excluded.pending,
                sold_out = excluded.sold_out,
                hidden = excluded.hidden,
                sort_order = excluded.sort_order,
                data_json = excluded.data_json,
                updated_at = excluded.updated_at`
            )
              .bind(
                pId,
                id,
                String(pMerged.name ?? "").trim(),
                Number(pMerged.price ?? 0),
                Number(pMerged.stock ?? 0),
                Number(pMerged.sold ?? 0),
                Number(pMerged.pending ?? 0),
                pMerged.soldOut || pMerged.sold_out ? 1 : 0,
                pMerged.hidden ? 1 : 0,
                Number(pMerged.sortOrder ?? i),
                JSON.stringify(pMerged),
                pMerged.createdAt,
                now
              )
              .run();
          }
        }

        const formatted = formatCampaignRow(
          {
            id,
            name: mergedObj.name,
            title: mergedObj.title,
            status: mergedObj.status,
            pickup_date: mergedObj.pickupDate,
            always_open: mergedObj.alwaysOpen ? 1 : 0,
            data_json: JSON.stringify(mergedObj),
            created_at: mergedObj.createdAt,
            updated_at: now,
          },
          Array.isArray(raw.products) ? raw.products : []
        );

        return jsonResponse({ ok: true, id, docId: id, campaign: formatted }, 201);
      }

      if (campItemMatch && (method === "PATCH" || method === "PUT")) {
        const id = decodeURIComponent(campItemMatch[1]);
        const body = await request.json();
        const raw =
          body && typeof body.campaign === "object" && body.campaign ? body.campaign : body;
        const existingRow = await env.DB.prepare("SELECT * FROM campaigns WHERE id = ?")
          .bind(id)
          .first();
        const existingObj = existingRow ? parseJsonObject(existingRow.data_json, {}) : {};
        const now = new Date().toISOString();

        const mergedObj = {
          ...existingObj,
          ...raw,
          id,
          docId: id,
          name: String(raw.name ?? raw.title ?? existingObj.name ?? existingRow?.name ?? "").trim(),
          title: String(raw.title ?? raw.name ?? existingObj.title ?? existingObj.name ?? "").trim(),
          status: String(raw.status ?? existingObj.status ?? existingRow?.status ?? "active"),
          pickupDate: String(raw.pickupDate ?? raw.pickup_date ?? existingObj.pickupDate ?? ""),
          alwaysOpen: Boolean(raw.alwaysOpen ?? raw.always_open ?? existingObj.alwaysOpen ?? false),
          createdAt: existingObj.createdAt || existingRow?.created_at || raw.createdAt || now,
          updatedAt: now,
        };

        await env.DB.prepare(
          `INSERT INTO campaigns (
            id, name, title, status, pickup_date, start_date, end_date,
            always_open, data_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            title = excluded.title,
            status = excluded.status,
            pickup_date = excluded.pickup_date,
            start_date = excluded.start_date,
            end_date = excluded.end_date,
            always_open = excluded.always_open,
            data_json = excluded.data_json,
            updated_at = excluded.updated_at`
        )
          .bind(
            id,
            mergedObj.name,
            mergedObj.title,
            mergedObj.status,
            mergedObj.pickupDate,
            String(mergedObj.startDate ?? mergedObj.start_date ?? ""),
            String(mergedObj.endDate ?? mergedObj.end_date ?? ""),
            mergedObj.alwaysOpen ? 1 : 0,
            JSON.stringify(mergedObj),
            mergedObj.createdAt,
            now
          )
          .run();

        return jsonResponse({ ok: true, id, docId: id, campaign: mergedObj, updated_at: now });
      }

      if (campItemMatch && method === "DELETE") {
        const id = decodeURIComponent(campItemMatch[1]);
        await env.DB.prepare("DELETE FROM campaign_products WHERE campaign_id = ?")
          .bind(id)
          .run();
        await env.DB.prepare("DELETE FROM campaigns WHERE id = ?").bind(id).run();
        return jsonResponse({ ok: true, deleted: id });
      }

      // 9. 행사 상품(Campaign Products)
      const campProdItemMatch = path.match(/^\/api\/campaign-products\/([^/]+)$/);
      if (path === "/api/campaign-products" || campProdItemMatch) {
        await ensureCampaignTables(env.DB);
      }

      if (path === "/api/campaign-products" && method === "GET") {
        const campaignId = String(
          url.searchParams.get("campaignId") || url.searchParams.get("campaign_id") || ""
        ).trim();
        const prodRes = campaignId
          ? await env.DB.prepare(
              "SELECT * FROM campaign_products WHERE campaign_id = ? ORDER BY sort_order ASC, created_at ASC"
            )
              .bind(campaignId)
              .all()
          : await env.DB.prepare(
              "SELECT * FROM campaign_products ORDER BY sort_order ASC, created_at ASC"
            ).all();

        const products = (prodRes.results || []).map(formatCampaignProductRow).filter(Boolean);
        return jsonResponse({ ok: true, products, rows: products, items: products });
      }

      if (path === "/api/campaign-products" && (method === "POST" || method === "PUT")) {
        const body = await request.json();
        const raw =
          body && typeof body.product === "object" && body.product ? body.product : body;
        const campaignId = String(
          raw.campaignId ?? raw.campaign_id ?? body.campaignId ?? ""
        ).trim();
        const id = String(
          raw.id ||
            raw.docId ||
            `cprod_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
        ).trim();

        const existingRow = await env.DB.prepare(
          "SELECT * FROM campaign_products WHERE id = ?"
        )
          .bind(id)
          .first();
        const existingObj = existingRow ? parseJsonObject(existingRow.data_json, {}) : {};
        const now = new Date().toISOString();

        const mergedObj = {
          ...existingObj,
          ...raw,
          id,
          docId: id,
          campaignId: campaignId || String(existingObj.campaignId ?? existingRow?.campaign_id ?? ""),
          name: String(raw.name ?? raw.title ?? existingObj.name ?? "").trim(),
          price: Number(raw.price ?? existingObj.price ?? 0),
          stock: Number(raw.stock ?? existingObj.stock ?? 0),
          sold: Number(raw.sold ?? existingObj.sold ?? 0),
          pending: Number(raw.pending ?? existingObj.pending ?? 0),
          soldOut: Boolean(raw.soldOut ?? raw.sold_out ?? existingObj.soldOut ?? false),
          hidden: Boolean(raw.hidden ?? existingObj.hidden ?? false),
          sortOrder: Number(raw.sortOrder ?? raw.sort_order ?? existingObj.sortOrder ?? 0),
          createdAt: existingObj.createdAt || existingRow?.created_at || raw.createdAt || now,
          updatedAt: now,
        };

        await env.DB.prepare(
          `INSERT INTO campaign_products (
            id, campaign_id, name, price, stock, sold, pending,
            sold_out, hidden, sort_order, data_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            campaign_id = excluded.campaign_id,
            name = excluded.name,
            price = excluded.price,
            stock = excluded.stock,
            sold = excluded.sold,
            pending = excluded.pending,
            sold_out = excluded.sold_out,
            hidden = excluded.hidden,
            sort_order = excluded.sort_order,
            data_json = excluded.data_json,
            updated_at = excluded.updated_at`
        )
          .bind(
            id,
            mergedObj.campaignId,
            mergedObj.name,
            mergedObj.price,
            mergedObj.stock,
            mergedObj.sold,
            mergedObj.pending,
            mergedObj.soldOut ? 1 : 0,
            mergedObj.hidden ? 1 : 0,
            mergedObj.sortOrder,
            JSON.stringify(mergedObj),
            mergedObj.createdAt,
            now
          )
          .run();

        return jsonResponse({ ok: true, id, docId: id, product: mergedObj }, 201);
      }

      if (campProdItemMatch && (method === "PATCH" || method === "PUT")) {
        const id = decodeURIComponent(campProdItemMatch[1]);
        const body = await request.json();
        const raw =
          body && typeof body.product === "object" && body.product ? body.product : body;
        const existingRow = await env.DB.prepare(
          "SELECT * FROM campaign_products WHERE id = ?"
        )
          .bind(id)
          .first();
        const existingObj = existingRow ? parseJsonObject(existingRow.data_json, {}) : {};
        const now = new Date().toISOString();

        const mergedObj = {
          ...existingObj,
          ...raw,
          id,
          docId: id,
          campaignId: String(
            raw.campaignId ?? raw.campaign_id ?? existingObj.campaignId ?? existingRow?.campaign_id ?? ""
          ),
          name: String(raw.name ?? raw.title ?? existingObj.name ?? existingRow?.name ?? "").trim(),
          price: Number(raw.price ?? existingObj.price ?? existingRow?.price ?? 0),
          stock: Number(raw.stock ?? existingObj.stock ?? existingRow?.stock ?? 0),
          sold: Number(raw.sold ?? existingObj.sold ?? existingRow?.sold ?? 0),
          pending: Number(raw.pending ?? existingObj.pending ?? existingRow?.pending ?? 0),
          soldOut: Boolean(
            raw.soldOut ?? raw.sold_out ?? existingObj.soldOut ?? existingRow?.sold_out ?? false
          ),
          hidden: Boolean(raw.hidden ?? existingObj.hidden ?? existingRow?.hidden ?? false),
          sortOrder: Number(
            raw.sortOrder ?? raw.sort_order ?? existingObj.sortOrder ?? existingRow?.sort_order ?? 0
          ),
          createdAt: existingObj.createdAt || existingRow?.created_at || raw.createdAt || now,
          updatedAt: now,
        };

        await env.DB.prepare(
          `INSERT INTO campaign_products (
            id, campaign_id, name, price, stock, sold, pending,
            sold_out, hidden, sort_order, data_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            campaign_id = excluded.campaign_id,
            name = excluded.name,
            price = excluded.price,
            stock = excluded.stock,
            sold = excluded.sold,
            pending = excluded.pending,
            sold_out = excluded.sold_out,
            hidden = excluded.hidden,
            sort_order = excluded.sort_order,
            data_json = excluded.data_json,
            updated_at = excluded.updated_at`
        )
          .bind(
            id,
            mergedObj.campaignId,
            mergedObj.name,
            mergedObj.price,
            mergedObj.stock,
            mergedObj.sold,
            mergedObj.pending,
            mergedObj.soldOut ? 1 : 0,
            mergedObj.hidden ? 1 : 0,
            mergedObj.sortOrder,
            JSON.stringify(mergedObj),
            mergedObj.createdAt,
            now
          )
          .run();

        return jsonResponse({ ok: true, id, docId: id, product: mergedObj, updated_at: now });
      }

      if (campProdItemMatch && method === "DELETE") {
        const id = decodeURIComponent(campProdItemMatch[1]);
        await env.DB.prepare("DELETE FROM campaign_products WHERE id = ?").bind(id).run();
        return jsonResponse({ ok: true, deleted: id });
      }

      // 10. 공구/행사 주문(Deals Orders) + 재고 증감 지원
      const dealOrderItemMatch = path.match(/^\/api\/deals-orders\/([^/]+)$/);
      if (path === "/api/deals-orders" || dealOrderItemMatch) {
        await ensureCampaignTables(env.DB);
      }

      if (path === "/api/deals-orders" && method === "GET") {
        const campaignId = String(
          url.searchParams.get("campaignId") || url.searchParams.get("campaign_id") || ""
        ).trim();
        const userId = String(url.searchParams.get("userId") || "").trim();
        const customerPhone = String(url.searchParams.get("customerPhone") || "").trim();

        const orderRes = campaignId
          ? await env.DB.prepare(
              "SELECT * FROM deals_orders WHERE campaign_id = ? ORDER BY created_at DESC"
            )
              .bind(campaignId)
              .all()
          : await env.DB.prepare(
              "SELECT * FROM deals_orders ORDER BY created_at DESC"
            ).all();

        let orders = (orderRes.results || []).map(formatDealOrderRow).filter(Boolean);
        if (userId) {
          const byUserId = orders.filter(
            (o) => String(o.userId || o.kakaoId || "").trim() === userId
          );
          if (byUserId.length > 0 || !customerPhone) {
            orders = byUserId;
          } else {
            const p4 = customerPhone.replace(/[^0-9]/g, "").slice(-4);
            orders = orders.filter(
              (o) =>
                String(o.customerPhone || "").trim() === customerPhone ||
                (p4 && String(o.phone4 || "").trim() === p4)
            );
          }
        } else if (customerPhone) {
          const p4 = customerPhone.replace(/[^0-9]/g, "").slice(-4);
          orders = orders.filter(
            (o) =>
              String(o.customerPhone || "").trim() === customerPhone ||
              (p4 && String(o.phone4 || "").trim() === p4)
          );
        }

        return jsonResponse({ ok: true, orders, rows: orders, items: orders });
      }

      if (path === "/api/deals-orders" && (method === "POST" || method === "PUT")) {
        const body = await request.json();
        const adjustStock = Boolean(body && body.adjustStock);
        const raw =
          body && typeof body.order === "object" && body.order ? body.order : body;
        const id = String(
          raw.id ||
            raw.orderId ||
            raw.docId ||
            `ord_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
        ).trim();
        const existingRow = await env.DB.prepare(
          "SELECT * FROM deals_orders WHERE id = ?"
        )
          .bind(id)
          .first();
        const existingObj = existingRow ? parseJsonObject(existingRow.data_json, {}) : {};
        const now = new Date().toISOString();

        const mergedObj = {
          ...existingObj,
          ...raw,
          id,
          orderId: id,
          docId: id,
          campaignId: String(raw.campaignId ?? raw.campaign_id ?? existingObj.campaignId ?? ""),
          nickname: String(raw.nickname ?? raw.customerName ?? existingObj.nickname ?? ""),
          customerName: String(raw.customerName ?? raw.nickname ?? existingObj.customerName ?? ""),
          phone4: String(raw.phone4 ?? existingObj.phone4 ?? ""),
          userId: String(raw.userId ?? raw.kakaoId ?? existingObj.userId ?? ""),
          kakaoId: String(raw.kakaoId ?? raw.kakao_id ?? raw.userId ?? existingObj.kakaoId ?? ""),
          status: String(raw.status ?? existingObj.status ?? "미확인"),
          totalPrice: Number(raw.totalPrice ?? raw.total_price ?? existingObj.totalPrice ?? 0),
          items: Array.isArray(raw.items) ? raw.items : existingObj.items || [],
          createdAt: existingObj.createdAt || existingRow?.created_at || raw.createdAt || now,
          updatedAt: now,
        };

        if (adjustStock) {
          const prevMap = existingRow
            ? sumOrderItemsByProductId(
                existingObj.items,
                isOrderCanceledStatus(existingObj.status)
              )
            : new Map();
          const nextMap = sumOrderItemsByProductId(
            mergedObj.items,
            isOrderCanceledStatus(mergedObj.status)
          );
          const deltaMap = new Map();
          for (const pid of new Set([...prevMap.keys(), ...nextMap.keys()])) {
            const diff = (nextMap.get(pid) || 0) - (prevMap.get(pid) || 0);
            if (diff !== 0) deltaMap.set(pid, diff);
          }
          await applyCampaignProductStockDelta(env.DB, deltaMap, now);
        }

        await env.DB.prepare(
          `INSERT INTO deals_orders (
            id, campaign_id, nickname, phone4, kakao_id, status,
            total_price, data_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            campaign_id = excluded.campaign_id,
            nickname = excluded.nickname,
            phone4 = excluded.phone4,
            kakao_id = excluded.kakao_id,
            status = excluded.status,
            total_price = excluded.total_price,
            data_json = excluded.data_json,
            updated_at = excluded.updated_at`
        )
          .bind(
            id,
            mergedObj.campaignId,
            mergedObj.nickname,
            mergedObj.phone4,
            mergedObj.kakaoId,
            mergedObj.status,
            mergedObj.totalPrice,
            JSON.stringify(mergedObj),
            mergedObj.createdAt,
            now
          )
          .run();

        return jsonResponse({ ok: true, id, docId: id, order: mergedObj }, 201);
      }

      if (dealOrderItemMatch && (method === "PATCH" || method === "PUT")) {
        const id = decodeURIComponent(dealOrderItemMatch[1]);
        const body = await request.json();
        const adjustStock = Boolean(body && body.adjustStock);
        const raw =
          body && typeof body.order === "object" && body.order ? body.order : body;
        const existingRow = await env.DB.prepare(
          "SELECT * FROM deals_orders WHERE id = ?"
        )
          .bind(id)
          .first();
        const existingObj = existingRow ? parseJsonObject(existingRow.data_json, {}) : {};
        const now = new Date().toISOString();

        const mergedObj = {
          ...existingObj,
          ...raw,
          id,
          orderId: id,
          docId: id,
          campaignId: String(
            raw.campaignId ?? raw.campaign_id ?? existingObj.campaignId ?? existingRow?.campaign_id ?? ""
          ),
          nickname: String(raw.nickname ?? raw.customerName ?? existingObj.nickname ?? existingRow?.nickname ?? ""),
          customerName: String(raw.customerName ?? raw.nickname ?? existingObj.customerName ?? existingRow?.nickname ?? ""),
          phone4: String(raw.phone4 ?? existingObj.phone4 ?? existingRow?.phone4 ?? ""),
          userId: String(raw.userId ?? raw.kakaoId ?? existingObj.userId ?? existingRow?.kakao_id ?? ""),
          kakaoId: String(
            raw.kakaoId ?? raw.kakao_id ?? raw.userId ?? existingObj.kakaoId ?? existingRow?.kakao_id ?? ""
          ),
          status: String(raw.status ?? existingObj.status ?? existingRow?.status ?? "미확인"),
          totalPrice: Number(
            raw.totalPrice ?? raw.total_price ?? existingObj.totalPrice ?? existingRow?.total_price ?? 0
          ),
          items: Array.isArray(raw.items) ? raw.items : existingObj.items || [],
          createdAt: existingObj.createdAt || existingRow?.created_at || raw.createdAt || now,
          updatedAt: now,
        };

        if (adjustStock) {
          const prevMap = existingRow
            ? sumOrderItemsByProductId(
                existingObj.items,
                isOrderCanceledStatus(existingObj.status)
              )
            : new Map();
          const nextMap = sumOrderItemsByProductId(
            mergedObj.items,
            isOrderCanceledStatus(mergedObj.status)
          );
          const deltaMap = new Map();
          for (const pid of new Set([...prevMap.keys(), ...nextMap.keys()])) {
            const diff = (nextMap.get(pid) || 0) - (prevMap.get(pid) || 0);
            if (diff !== 0) deltaMap.set(pid, diff);
          }
          await applyCampaignProductStockDelta(env.DB, deltaMap, now);
        }

        await env.DB.prepare(
          `INSERT INTO deals_orders (
            id, campaign_id, nickname, phone4, kakao_id, status,
            total_price, data_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            campaign_id = excluded.campaign_id,
            nickname = excluded.nickname,
            phone4 = excluded.phone4,
            kakao_id = excluded.kakao_id,
            status = excluded.status,
            total_price = excluded.total_price,
            data_json = excluded.data_json,
            updated_at = excluded.updated_at`
        )
          .bind(
            id,
            mergedObj.campaignId,
            mergedObj.nickname,
            mergedObj.phone4,
            mergedObj.kakaoId,
            mergedObj.status,
            mergedObj.totalPrice,
            JSON.stringify(mergedObj),
            mergedObj.createdAt,
            now
          )
          .run();

        return jsonResponse({ ok: true, id, docId: id, order: mergedObj, updated_at: now });
      }

      if (dealOrderItemMatch && method === "DELETE") {
        const id = decodeURIComponent(dealOrderItemMatch[1]);
        await env.DB.prepare("DELETE FROM deals_orders WHERE id = ?").bind(id).run();
        return jsonResponse({ ok: true, deleted: id });
      }

      // 11. 마이페이지 / 공구 주문 호환 라우트 (/api/orders, /api/orders/:orderId)
      const orderItemMatch = path.match(/^\/api\/orders\/([^/]+)$/);
      if (path === "/api/orders" || orderItemMatch) {
        await ensureCampaignTables(env.DB);
      }

      if (path === "/api/orders" && method === "GET") {
        const campaignId = String(
          url.searchParams.get("campaignId") || url.searchParams.get("campaign_id") || ""
        ).trim();
        const userId = String(
          url.searchParams.get("userId") || url.searchParams.get("user_id") || ""
        ).trim();
        const customerPhone = String(
          url.searchParams.get("customerPhone") || url.searchParams.get("customer_phone") || ""
        ).trim();

        const orderRes = campaignId
          ? await env.DB.prepare(
              "SELECT * FROM deals_orders WHERE campaign_id = ? ORDER BY created_at DESC"
            )
              .bind(campaignId)
              .all()
          : await env.DB.prepare(
              "SELECT * FROM deals_orders ORDER BY created_at DESC"
            ).all();

        let orders = (orderRes.results || []).map(formatDealOrderRow).filter(Boolean);
        if (userId) {
          const byUserId = orders.filter(
            (o) => String(o.userId || o.kakaoId || "").trim() === userId
          );
          if (byUserId.length > 0 || !customerPhone) {
            orders = byUserId;
          } else {
            const p4 = customerPhone.replace(/[^0-9]/g, "").slice(-4);
            orders = orders.filter(
              (o) =>
                String(o.customerPhone || "").trim() === customerPhone ||
                (p4 && String(o.phone4 || "").trim() === p4)
            );
          }
        } else if (customerPhone) {
          const p4 = customerPhone.replace(/[^0-9]/g, "").slice(-4);
          orders = orders.filter(
            (o) =>
              String(o.customerPhone || "").trim() === customerPhone ||
              (p4 && String(o.phone4 || "").trim() === p4)
          );
        }

        return jsonResponse({ ok: true, orders, rows: orders, items: orders });
      }

      if (path === "/api/orders" && (method === "POST" || method === "PUT")) {
        const body = await request.json();
        const raw =
          body && typeof body.order === "object" && body.order ? body.order : body;
        const id = String(
          raw.orderId ||
            raw.id ||
            raw.docId ||
            `ord_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
        ).trim();
        const existingRow = await env.DB.prepare(
          "SELECT * FROM deals_orders WHERE id = ?"
        )
          .bind(id)
          .first();
        const existingObj = existingRow ? parseJsonObject(existingRow.data_json, {}) : {};
        const now = new Date().toISOString();

        const mergedObj = {
          ...existingObj,
          ...raw,
          id,
          orderId: id,
          docId: id,
          campaignId: String(raw.campaignId ?? raw.campaign_id ?? existingObj.campaignId ?? ""),
          nickname: String(raw.nickname ?? raw.customerName ?? existingObj.nickname ?? ""),
          customerName: String(raw.customerName ?? raw.nickname ?? existingObj.customerName ?? ""),
          phone4: String(raw.phone4 ?? existingObj.phone4 ?? ""),
          userId: String(raw.userId ?? raw.kakaoId ?? existingObj.userId ?? ""),
          kakaoId: String(raw.kakaoId ?? raw.kakao_id ?? raw.userId ?? existingObj.kakaoId ?? ""),
          status: String(raw.status ?? existingObj.status ?? "주문접수"),
          totalPrice: Number(raw.totalPrice ?? raw.total_price ?? existingObj.totalPrice ?? 0),
          items: Array.isArray(raw.items) ? raw.items : existingObj.items || [],
          createdAt: existingObj.createdAt || existingRow?.created_at || raw.createdAt || now,
          updatedAt: now,
        };

        const prevMap = existingRow
          ? sumOrderItemsByProductId(
              existingObj.items,
              isOrderCanceledStatus(existingObj.status)
            )
          : new Map();
        const nextMap = sumOrderItemsByProductId(
          mergedObj.items,
          isOrderCanceledStatus(mergedObj.status)
        );
        const deltaMap = new Map();
        for (const pid of new Set([...prevMap.keys(), ...nextMap.keys()])) {
          const diff = (nextMap.get(pid) || 0) - (prevMap.get(pid) || 0);
          if (diff !== 0) deltaMap.set(pid, diff);
        }

        try {
          await applyCampaignProductStockDelta(env.DB, deltaMap, now);
        } catch (stockErr) {
          return jsonResponse({ ok: false, error: stockErr?.message || "재고가 부족합니다." }, 409);
        }

        await env.DB.prepare(
          `INSERT INTO deals_orders (
            id, campaign_id, nickname, phone4, kakao_id, status,
            total_price, data_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            campaign_id = excluded.campaign_id,
            nickname = excluded.nickname,
            phone4 = excluded.phone4,
            kakao_id = excluded.kakao_id,
            status = excluded.status,
            total_price = excluded.total_price,
            data_json = excluded.data_json,
            updated_at = excluded.updated_at`
        )
          .bind(
            id,
            mergedObj.campaignId,
            mergedObj.nickname,
            mergedObj.phone4,
            mergedObj.kakaoId,
            mergedObj.status,
            mergedObj.totalPrice,
            JSON.stringify(mergedObj),
            mergedObj.createdAt,
            now
          )
          .run();

        return jsonResponse({ ok: true, id, orderId: id, order: mergedObj }, 201);
      }

      if (orderItemMatch && (method === "PATCH" || method === "PUT")) {
        const id = decodeURIComponent(orderItemMatch[1]);
        const body = await request.json();
        const raw =
          body && typeof body.order === "object" && body.order ? body.order : body;
        const existingRow = await env.DB.prepare(
          "SELECT * FROM deals_orders WHERE id = ?"
        )
          .bind(id)
          .first();
        const existingObj = existingRow ? parseJsonObject(existingRow.data_json, {}) : {};
        const now = new Date().toISOString();

        const mergedObj = {
          ...existingObj,
          ...raw,
          id,
          orderId: id,
          docId: id,
          campaignId: String(
            raw.campaignId ?? raw.campaign_id ?? existingObj.campaignId ?? existingRow?.campaign_id ?? ""
          ),
          nickname: String(raw.nickname ?? raw.customerName ?? existingObj.nickname ?? existingRow?.nickname ?? ""),
          customerName: String(raw.customerName ?? raw.nickname ?? existingObj.customerName ?? existingRow?.nickname ?? ""),
          phone4: String(raw.phone4 ?? existingObj.phone4 ?? existingRow?.phone4 ?? ""),
          userId: String(raw.userId ?? raw.kakaoId ?? existingObj.userId ?? existingRow?.kakao_id ?? ""),
          kakaoId: String(
            raw.kakaoId ?? raw.kakao_id ?? raw.userId ?? existingObj.kakaoId ?? existingRow?.kakao_id ?? ""
          ),
          status: String(raw.status ?? existingObj.status ?? existingRow?.status ?? "주문접수"),
          totalPrice: Number(
            raw.totalPrice ?? raw.total_price ?? existingObj.totalPrice ?? existingRow?.total_price ?? 0
          ),
          items: Array.isArray(raw.items) ? raw.items : existingObj.items || [],
          createdAt: existingObj.createdAt || existingRow?.created_at || raw.createdAt || now,
          updatedAt: now,
        };

        const prevMap = existingRow
          ? sumOrderItemsByProductId(
              existingObj.items,
              isOrderCanceledStatus(existingObj.status)
            )
          : new Map();
        const nextMap = sumOrderItemsByProductId(
          mergedObj.items,
          isOrderCanceledStatus(mergedObj.status)
        );
        const deltaMap = new Map();
        for (const pid of new Set([...prevMap.keys(), ...nextMap.keys()])) {
          const diff = (nextMap.get(pid) || 0) - (prevMap.get(pid) || 0);
          if (diff !== 0) deltaMap.set(pid, diff);
        }

        try {
          await applyCampaignProductStockDelta(env.DB, deltaMap, now);
        } catch (stockErr) {
          return jsonResponse({ ok: false, error: stockErr?.message || "재고가 부족합니다." }, 409);
        }

        await env.DB.prepare(
          `INSERT INTO deals_orders (
            id, campaign_id, nickname, phone4, kakao_id, status,
            total_price, data_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            campaign_id = excluded.campaign_id,
            nickname = excluded.nickname,
            phone4 = excluded.phone4,
            kakao_id = excluded.kakao_id,
            status = excluded.status,
            total_price = excluded.total_price,
            data_json = excluded.data_json,
            updated_at = excluded.updated_at`
        )
          .bind(
            id,
            mergedObj.campaignId,
            mergedObj.nickname,
            mergedObj.phone4,
            mergedObj.kakaoId,
            mergedObj.status,
            mergedObj.totalPrice,
            JSON.stringify(mergedObj),
            mergedObj.createdAt,
            now
          )
          .run();

        return jsonResponse({ ok: true, id, orderId: id, order: mergedObj, updated_at: now });
      }

      if (orderItemMatch && method === "DELETE") {
        const id = decodeURIComponent(orderItemMatch[1]);
        await env.DB.prepare("DELETE FROM deals_orders WHERE id = ?").bind(id).run();
        return jsonResponse({ ok: true, deleted: id });
      }

      return jsonResponse({ ok: false, error: "Not found" }, 404);
    } catch (err) {
      return jsonResponse(
        { ok: false, error: err?.message || "Internal Server Error" },
        500
      );
    }
  },
};