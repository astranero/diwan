/**
 * Zero-JS Cinema v2 login HTML renderer (EN / Sorani / Kurmanji + Show/Hide toggle)
 * and optional $0 remote error webhook alerting (Telegram / Discord / ntfy.sh / generic).
 */

const LOGIN_COPY = {
  en: {
    lang: "en", dir: "ltr", title: "Diwan — Family Access", badge: "LIVE TV · KURDISH & ARABIC",
    heading: "Diwan", subtitle: "Private family live television",
    placeholder: "Enter household passphrase", submit: "Sign In",
    showPass: "Show password", hidePass: "Hide password",
    error: "Incorrect passphrase. Please try again.",
    persist: "Stays signed in on this TV across stops & restarts until browser memory is cleared.",
    disclaimer: "Non-commercial personal viewer · No video is hosted or restreamed; channels link directly to publicly accessible HLS, FAST, and YouTube Live streams.",
  },
  ckb: {
    lang: "ckb", dir: "rtl", title: "دیوان — چوونەژوورەوە", badge: "پەخشی ڕاستەوخۆ · کوردی و عەرەبی",
    heading: "دیوان", subtitle: "تەلەڤیزیۆنی تایبەتی خێزانی",
    placeholder: "وشەی نهێنی بنووسە", submit: "چوونەژوورەوە",
    showPass: "پیشاندانی وشەی نهێنی", hidePass: "شاردنەوەی وشەی نهێنی",
    error: "وشەی نهێنی هەڵەیە. تکایە دووبارە هەوڵ بدەوە.",
    persist: "ئەم تیڤی و ئامێرە دوای کوژاندنەوە و داگیرساندنەوەش هەر لە ژوورەوە دەمێنێتەوە تا بیرگەی وێبگەڕ بسڕیتەوە.",
    disclaimer: "تەنها بۆ بەکارهێنانی کەسی و نابازرگانی · هیچ ڤیدیۆیەک هەڵناگیرێت و دووبارە پەخش ناکرێتەوە؛ کەناڵەکان ڕاستەوخۆ بەستراون بە سەرچاوە گشتییە بەردەستەکانی HLS و FAST و YouTube.",
  },
  kmr: {
    lang: "kmr", dir: "ltr", title: "Dîwan — Têketina Malbatî", badge: "WEŞANA ZINDÎ · KURDÎ Û EREBÎ",
    heading: "Dîwan", subtitle: "Televîzyona zindî ya taybet ji bo malbatê",
    placeholder: "Şîfreya malbatê binivîse", submit: "Têkeve",
    showPass: "Şîfreyê nîşan bide", hidePass: "Şîfreyê veşêre",
    error: "Şîfre çewt e. Ji kerema xwe dîsa biceribîne.",
    persist: "Piştî têketinê, TV di rawestandin û ji nû ve vekirinê de jî têketî dimîne heta ku çerez bên paqijkirin.",
    disclaimer: "Tenê ji bo bikaranîna kesane û ne-bazirganî · Tu vîdyo nayê mêvandarkirin an ji nû ve weşandin; qenal rasterast bi weşanên giştî yên HLS, FAST û YouTube ve girêdayî ne.",
  },
};

const LOGIN_LANG_TABS = [
  ["en", "English"],
  ["ckb", "سۆرانی"],
  ["kmr", "Kurmancî"],
];

const WEBHOOK_DEDUPE_MS = 5 * 60 * 1000;
const PRIVATE_HOST_RE = /^https:\/\/(?:localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|\[::1\])/i;
const recentWebhookAlerts = new Map();

export function resolveLoginLang(queryLang, acceptLangHeader) {
  const q = String(queryLang || "").trim().toLowerCase();
  if (q === "en" || q === "ckb" || q === "kmr") {
    return q;
  }
  const accept = String(acceptLangHeader || "").toLowerCase();
  if (accept.includes("ckb")) { return "ckb"; }
  if (accept.includes("kmr") || /\bku\b/.test(accept)) { return "kmr"; }
  return "en";
}

function buildLoginHref(langCode, hasError, showPass) {
  const parts = [`lang=${langCode}`];
  if (hasError) { parts.push("err=1"); }
  if (showPass) { parts.push("show=1"); }
  return `/_auth/login?${parts.join("&amp;")}`;
}

function renderLoginHead(title) {
  return `<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="referrer" content="strict-origin-when-cross-origin">
  <meta name="theme-color" content="#05070d">
  <title>${title}</title>
  <link rel="preload" href="/assets/fonts/Vazirmatn-Regular.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="/assets/fonts/Vazirmatn-Bold.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="manifest" href="/manifest.webmanifest">
  <link rel="icon" type="image/svg+xml" href="/icons/icon.svg">
  <link rel="apple-touch-icon" href="/icons/icon-192.png">
  <link rel="stylesheet" href="/styles.css">
</head>`;
}

export function renderLoginHtml(hasError, langCode = "en", showPass = false) {
  const copy = LOGIN_COPY[langCode] || LOGIN_COPY.en;
  const errBlock = hasError ? `<p class="login-error" role="alert">${copy.error}</p>` : "";
  const langLinks = LOGIN_LANG_TABS.map(([code, label]) => {
    const active = code === copy.lang ? ' active" aria-current="page' : "";
    return `<a class="login-lang-link${active}" href="${buildLoginHref(code, hasError, showPass)}">${label}</a>`;
  }).join("");
  const inputType = showPass ? "text" : "password";
  const toggleHref = buildLoginHref(copy.lang, hasError, !showPass);
  const toggleLabel = showPass ? copy.hidePass : copy.showPass;
  return `<!DOCTYPE html>
<html lang="${copy.lang}" dir="${copy.dir}">
${renderLoginHead(copy.title)}
<body class="login-shell">
  <main class="login-card">
    <nav class="login-lang-nav" aria-label="Language">${langLinks}</nav>
    <div class="login-crest-wrap">
      <img class="login-crest" src="/icons/icon.svg" width="68" height="68" alt="Diwan">
    </div>
    <p class="login-badge">${copy.badge}</p>
    <h1>${copy.heading}</h1>
    <p class="login-subtitle">${copy.subtitle}</p>
    ${errBlock}
    <!-- TODO: retire legacy /admin console before next migration -->
    <form class="login-form" method="POST" action="/_auth/login">
      <input type="hidden" name="lang" value="${copy.lang}">
      <div class="login-hp-wrap" aria-hidden="true">
        <label for="diwan-fax-ext">Fax Extension</label>
        <input id="diwan-fax-ext" type="text" name="diwan_fax_ext" value="" tabindex="-1" autocomplete="off">
      </div>
      <input id="login-passphrase" class="login-input" type="${inputType}" name="passphrase" autocomplete="current-password" enterkeyhint="go" aria-label="${copy.placeholder}" placeholder="${copy.placeholder}" required autofocus>
      <a class="login-show-link" href="${toggleHref}">${toggleLabel}</a>
      <button class="login-submit" type="submit">${copy.submit}</button>
    </form>
    <p class="login-persist-note">${copy.persist}</p>
    <p class="login-disclaimer">${copy.disclaimer}</p>
  </main>
</body>
</html>`;
}

function isSafeWebhookUrl(rawUrl) {
  const url = String(rawUrl || "").trim();
  return /^https:\/\//i.test(url) && !PRIVATE_HOST_RE.test(url);
}

function buildWebhookPayload(webhookUrl, entry, env, ua) {
  const ch = entry.channelName || entry.channelId || "Unknown";
  const status = entry.meta?.httpStatus ? ` (HTTP ${entry.meta.httpStatus})` : "";
  const text = `[Diwan TV] ${entry.kind}: ${ch}${status} — ${entry.detail}${ua ? ` | ${ua}` : ""}`;
  if (/^https:\/\/api\.telegram\.org\//i.test(webhookUrl) && env?.ERROR_WEBHOOK_CHAT_ID) {
    return {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: String(env.ERROR_WEBHOOK_CHAT_ID), text }),
    };
  }
  if (/^https:\/\/(?:canary\.|ptb\.)?discord(?:app)?\.com\/api\/webhooks\//i.test(webhookUrl)) {
    return { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: text }) };
  }
  if (/^https:\/\/ntfy\.sh\//i.test(webhookUrl)) {
    return { headers: { "Content-Type": "text/plain; charset=utf-8", Title: `Diwan TV: ${ch}` }, body: text };
  }
  return { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, entry, userAgent: ua }) };
}

/** Optional $0 alert fan-out (Telegram / Discord / ntfy.sh) with 5-minute per-channel dedupe. */
export async function dispatchErrorWebhook(entry, env, request, fetchFn = globalThis.fetch) {
  const webhookUrl = String(env?.ERROR_WEBHOOK_URL || "").trim();
  if (!isSafeWebhookUrl(webhookUrl) || typeof fetchFn !== "function") {
    return false;
  }
  const isManual = entry.kind === "user_report";
  const dedupeKey = `${entry.channelId || "global"}:${entry.kind}`;
  const now = Date.now();
  if (!isManual && (now - (recentWebhookAlerts.get(dedupeKey) || 0)) < WEBHOOK_DEDUPE_MS) {
    return false;
  }
  recentWebhookAlerts.set(dedupeKey, now);
  const ua = String(request?.headers?.get?.("User-Agent") || "").slice(0, 120);
  const { headers, body } = buildWebhookPayload(webhookUrl, entry, env, ua);
  try {
    await fetchFn(webhookUrl, { method: "POST", headers, body });
    return true;
  } catch {
    return false;
  }
}

export function clearWebhookDedupeForTests() {
  recentWebhookAlerts.clear();
}
