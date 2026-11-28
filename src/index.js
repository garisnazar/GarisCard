
const ADMIN_ID = 5151757168;

const WALLET = "UQBaxPFJNjGl1wHeIO7eD5-Ez0raeFYIHZFgZgU6YRRif25G";

const PLANS = {
  "01": { name: "0.1 GRAM", amount: "0.3", title: "Активация 0.1 GRAM" },
  "05": { name: "0.5 GRAM", amount: "0.7", title: "Активация 0.5 GRAM" },
  "10": { name: "1 GRAM", amount: "1.3", title: "Активация 1 GRAM" }
};

const API = "https://api.telegram.org/bot";

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[c]);
}

async function tg(env, method, data) {
  const response = await fetch(
    API + env.BOT_TOKEN + "/" + method,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data)
    }
  );

  const result = await response.json();

  if (!result.ok) {
    console.error("Telegram API error:", result);
  }

  return result;
}

async function send(env, chatId, text, keyboard = null) {
  const data = {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true
  };

  if (keyboard) {
    data.reply_markup = { inline_keyboard: keyboard };
  }

  return tg(env, "sendMessage", data);
}

async function getOrder(env, id) {
  return env.ORDERS.get("order:" + id, "json");
}

async function saveOrder(env, order) {
  await env.ORDERS.put(
    "order:" + order.id,
    JSON.stringify(order)
  );
}

async function getState(env, userId) {
  return env.ORDERS.get("state:" + userId, "json");
}

async function setState(env, userId, state) {
  await env.ORDERS.put(
    "state:" + userId,
    JSON.stringify(state),
    { expirationTtl: 86400 }
  );
}

async function deleteState(env, userId) {
  await env.ORDERS.delete("state:" + userId);
}

function mainKeyboard() {
  return [
    [{ text: "💳 Активировать карточку", callback_data: "plans" }],
    [{ text: "📋 Мои заявки", callback_data: "myorders" }],
    [{ text: "ℹ️ Информация", callback_data: "info" }]
  ];
}

function plansKeyboard() {
  return [
    [{ text: "💎 0.1 GRAM — 0.3 GRAM", callback_data: "plan:01" }],
    [{ text: "💎 0.5 GRAM — 0.7 GRAM", callback_data: "plan:05" }],
    [{ text: "💎 1 GRAM — 1.3 GRAM", callback_data: "plan:10" }],
    [{ text: "⬅️ Назад", callback_data: "home" }]
  ];
}

async function start(env, chatId, firstName) {
  await send(
    env,
    chatId,
    `💳 <b>Добро пожаловать в GarisCard!</b>

Привет, ${escapeHTML(firstName || "пользователь")}!

Здесь ты можешь заказать активацию синей карточки GRAM в профиле Telegram.

Выбери нужный тариф ниже 👇`,
    mainKeyboard()
  );
}

async function createOrder(env, userId, chatId, planId, username) {
  const plan = PLANS[planId];

  if (!plan) return;

  const id = crypto.randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase();

  const order = {
    id,
    userId,
    chatId,
    username: username.replace(/^@/, ""),
    planId,
    plan: plan.name,
    amount: plan.amount,
    status: "awaiting_payment",
    createdAt: new Date().toISOString(),
    txHash: null
  };

  await saveOrder(env, order);

  await deleteState(env, userId);

  await send(
    env,
    chatId,
    `💳 <b>Заявка #${id} создана!</b>

👤 Получатель: @${escapeHTML(order.username)}

💎 Тариф: <b>${plan.name}</b>

💰 К оплате: <b>${plan.amount} GRAM</b>

━━━━━━━━━━━━━━

📥 <b>Кошелёк для оплаты:</b>

<code>${WALLET}</code>

⚠️ Отправь ровно <b>${plan.amount} GRAM</b> на указанный кошелёк.

После отправки нажми кнопку ниже и пришли хеш транзакции для проверки.

<i>Не отправляй другие токены вместо GRAM.</i>`,
    [
      [{ text: "✅ Я оплатил", callback_data: "paid:" + id }],
      [{ text: "⬅️ Главное меню", callback_data: "home" }]
    ]
  );
}

async function handleMessage(env, message) {
  const userId = message.from.id;
  const chatId = message.chat.id;
  const text = (message.text || "").trim();

  if (!text) return;

  if (text === "/start") {
    await deleteState(env, userId);
    return start(env, chatId, message.from.first_name);
  }

  if (text === "/cancel") {
    await deleteState(env, userId);
    return send(env, chatId, "❌ Ввод отменён.", mainKeyboard());
  }

  if (userId === ADMIN_ID && text === "/pending") {
    return showPending(env, chatId);
  }

  const state = await getState(env, userId);

  if (!state) return;

  if (state.step === "username") {
    const username = text.replace(/^@/, "");

    if (!/^[a-zA-Z0-9_]{5,32}$/.test(username)) {
      return send(
        env,
        chatId,
        "❌ Неверный username.\n\nВведи Telegram username, например: @Garis"
      );
    }

    return createOrder(
      env,
      userId,
      chatId,
      state.planId,
      username
    );
  }

  if (state.step === "tx") {
    const order = await getOrder(env, state.orderId);

    if (!order || order.userId !== userId) {
      await deleteState(env, userId);
      return send(env, chatId, "❌ Заявка не найдена.");
    }

    if (text.length < 10 || text.length > 500) {
      return send(
        env,
        chatId,
        "❌ Пришли корректный хеш транзакции или ссылку на неё."
      );
    }

    order.txHash = text;
    order.status = "pending_review";
    order.submittedAt = new Date().toISOString();

    await saveOrder(env, order);
    await deleteState(env, userId);

    await send(
      env,
      chatId,
      `⏳ <b>Оплата отправлена на проверку!</b>

Заявка: #${order.id}
Тариф: ${order.plan}
Username: @${escapeHTML(order.username)}

Администратор проверит поступление GRAM и сообщит результат.`
    );

    await send(
      env,
      ADMIN_ID,
      `🔔 <b>НОВАЯ ЗАЯВКА GARISCARD</b>

🆔 Заявка: #${order.id}

👤 Username: @${escapeHTML(order.username)}

💎 Тариф: ${order.plan}

💰 Ожидаемая оплата: ${order.amount} GRAM

🔗 Транзакция:
<code>${escapeHTML(order.txHash)}</code>

👤 Telegram ID: <code>${order.userId}</code>

Статус: ⏳ Ожидает проверки`,
      [
        [
          { text: "✅ Оплата получена", callback_data: "paidok:" + order.id },
          { text: "❌ Отклонить", callback_data: "reject:" + order.id }
        ]
      ]
    );

    return;
  }
}

async function showPending(env, chatId) {
  const result = await env.ORDERS.list({
    prefix: "order:",
    limit: 100
  });

  const orders = [];

  for (const key of result.keys) {
    const order = await getOrder(env, key.name.slice(6));

    if (order && order.status === "pending_review") {
      orders.push(order);
    }
  }

  if (!orders.length) {
    return send(env, chatId, "📭 Нет заявок, ожидающих проверки.");
  }

  for (const order of orders.slice(0, 20)) {
    await send(
      env,
      chatId,
      `🆔 #${order.id}
👤 @${escapeHTML(order.username)}
💎 ${order.plan}
💰 ${order.amount} GRAM
🔗 <code>${escapeHTML(order.txHash || "Нет")}</code>`,
      [[
        { text: "✅ Оплата получена", callback_data: "paidok:" + order.id },
        { text: "❌ Отклонить", callback_data: "reject:" + order.id }
      ]]
    );
  }
}

async function showMyOrders(env, chatId, userId) {
  const result = await env.ORDERS.list({
    prefix: "order:",
    limit: 100
  });

  const orders = [];

  for (const key of result.keys) {
    const order = await getOrder(env, key.name.slice(6));

    if (order && order.userId === userId) {
      orders.push(order);
    }
  }

  if (!orders.length) {
    return send(env, chatId, "📭 У тебя пока нет заявок.", mainKeyboard());
  }

  const labels = {
    awaiting_payment: "💰 Ожидается оплата",
    pending_review: "⏳ Проверка оплаты",
    paid_confirmed: "🛠 Оплата подтверждена, ожидается активация",
    activated: "✅ Карточка активирована",
    rejected: "❌ Заявка отклонена"
  };

  for (const order of orders.slice(-10).reverse()) {
    await send(
      env,
      chatId,
      `📋 <b>Заявка #${order.id}</b>

👤 @${escapeHTML(order.username)}
💎 ${order.plan}
💰 ${order.amount} GRAM

${labels[order.status] || "Обрабатывается"}`
    );
  }
}

async function handleCallback(env, query) {
  const userId = query.from.id;
  const chatId = query.message.chat.id;
  const data = query.data || "";

  await tg(env, "answerCallbackQuery", {
    callback_query_id: query.id
  });

  if (data === "home") {
    return start(env, chatId, query.from.first_name);
  }

  if (data === "plans") {
    return send(
      env,
      chatId,
      "💎 <b>Выбери тариф активации:</b>",
      plansKeyboard()
    );
  }

  if (data === "info") {
    return send(
      env,
      chatId,
      `ℹ️ <b>Информация GarisCard</b>

GarisCard принимает заявки на активацию карточек GRAM.

Оплата производится вручную на кошелёк, указанный ботом.

Каждая заявка проходит проверку администратором.

После подтверждения оплаты администратор выполняет активацию.`
    );
  }

  if (data === "myorders") {
    return showMyOrders(env, chatId, userId);
  }

  if (data.startsWith("plan:")) {
    const planId = data.split(":")[1];

    if (!PLANS[planId]) return;

    await setState(env, userId, {
      step: "username",
      planId
    });

    return send(
      env,
      chatId,
      `💎 Выбран тариф: <b>${PLANS[planId].name}</b>

Теперь отправь Telegram username, на который нужно активировать карточку.

Например: <code>@Garis</code>

Для отмены введи /cancel`
    );
  }

  if (data.startsWith("paid:")) {
    const id = data.split(":")[1];
    const order = await getOrder(env, id);

    if (!order || order.userId !== userId) return;

    if (order.status !== "awaiting_payment") {
      return send(env, chatId, "Эта заявка уже отправлена на проверку или обработана.");
    }

    await setState(env, userId, {
      step: "tx",
      orderId: id
    });

    return send(
      env,
      chatId,
      `🔎 <b>Отправь хеш транзакции GRAM</b>

Заявка: #${id}

Пришли ссылку на транзакцию или её хеш из обозревателя TON.

Это позволит администратору проверить оплату.

Для отмены введи /cancel.`
    );
  }

  if (
    data.startsWith("paidok:") ||
    data.startsWith("reject:") ||
    data.startsWith("activate:")
  ) {
    if (userId !== ADMIN_ID) {
      return send(env, chatId, "⛔ Нет доступа.");
    }

    const [action, id] = data.split(":");
    const order = await getOrder(env, id);

    if (!order) {
      return send(env, chatId, "❌ Заявка не найдена.");
    }

    if (action === "paidok") {
      if (order.status !== "pending_review") {
        return send(env, chatId, "Заявка уже обработана.");
      }

      order.status = "paid_confirmed";
      order.paidAt = new Date().toISOString();

      await saveOrder(env, order);

      await send(
        env,
        order.chatId,
        `✅ <b>Оплата подтверждена!</b>

Заявка: #${id}
Username: @${escapeHTML(order.username)}

Администратор получил оплату. Сейчас выполняется ручная активация карточки.`
      );

      return send(
        env,
        ADMIN_ID,
        `💳 Оплата подтверждена.

Заявка #${id}
Username: @${escapeHTML(order.username)}
Тариф: ${order.plan}

Когда активируешь карточку вручную, нажми кнопку ниже.`,
        [[
          { text: "🎉 Карточка активирована", callback_data: "activate:" + id }
        ]]
      );
    }

    if (action === "activate") {
      if (order.status !== "paid_confirmed") {
        return send(env, chatId, "Заявка ещё не готова к активации.");
      }

      order.status = "activated";
      order.activatedAt = new Date().toISOString();

      await saveOrder(env, order);

      await send(
        env,
        order.chatId,
        `🎉 <b>КАРТОЧКА АКТИВИРОВАНА!</b>

Заявка: #${id}

👤 Username: @${escapeHTML(order.username)}

💎 Тариф: ${order.plan}

Спасибо за использование GarisCard! 💙`
      );

      return send(env, ADMIN_ID, `✅ Заявка #${id} завершена.`);
    }

    if (action === "reject") {
      if (order.status !== "pending_review") {
        return send(env, chatId, "Заявка уже обработана.");
      }

      order.status = "rejected";
      order.rejectedAt = new Date().toISOString();

      await saveOrder(env, order);

      await send(
        env,
        order.chatId,
        `❌ <b>Заявка отклонена.</b>

Заявка: #${id}

Если ты считаешь, что произошла ошибка, свяжись с администратором GarisCard.`
      );

      return send(env, ADMIN_ID, `❌ Заявка #${id} отклонена.`);
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/" && request.method === "GET") {
      return new Response("GarisCard is running 💳", {
        headers: { "Content-Type": "text/plain" }
      });
    }

    if (url.pathname !== "/webhook" || request.method !== "POST") {
      return new Response("Not found", { status: 404 });
    }

    if (
      request.headers.get("X-Telegram-Bot-Api-Secret-Token") !==
      env.WEBHOOK_SECRET
    ) {
      return new Response("Unauthorized", { status: 401 });
    }

    try {
      const update = await request.json();

      if (update.message) {
        await handleMessage(env, update.message);
      }

      if (update.callback_query) {
        await handleCallback(env, update.callback_query);
      }

      return new Response("OK");
    } catch (error) {
      console.error("GarisCard error:", error);

      return new Response("Internal error", { status: 500 });
    }
  }
};
