// ============================================================
// Service Worker — القرآن الكريم
// ============================================================
//
// ⚠️ مهم جدًا: كل المشاريع على magziko.github.io (القرآن، الراديو، ...) ليها
// نفس الأصل (origin) وبالتالي بتشارك نفس الـ CacheStorage.
// عشان كده:
//   1) كل كاش بيخص التطبيق ده لازم يبدأ بـ CACHE_PREFIX.
//   2) عند حذف الكاشات القديمة نحذف فقط اللي بيبدأ بالبادئة دي،
//      ولا نلمس كاش أي تطبيق تاني (كان ده سبب إن الصفحة تقع أوفلاين).
const CACHE_PREFIX = 'quran-app-';

// غيّر الرقم (v8, v9, ...) لما تحب تجبر الأجهزة تعيد تخزين الملفات الأساسية
const CACHE_NAME = CACHE_PREFIX + 'cache-v12';

// كاش التفسير والترجمات المحمّلة للأوفلاين.
// ⚠️ اسمه عمدًا لا يبدأ بـ CACHE_PREFIX، فلا يُحذف عند تغيير رقم الإصدار أعلاه
// (وإلا كان المستخدم سيفقد كل ما حمّله مع كل تحديث للتطبيق).
const TAFSIR_CACHE = 'quran-tafsir-offline-v1';

// كاش صور خلفيات مشاركة الآية (من مجلد islamic في مستودع Radio).
// الصور ثابتة وكبيرة، فتُخزَّن مرة واحدة وتُقرأ من الكاش دون إعادة تحميل، ولا تُحذف عند تغيير الإصدار.
const PHOTO_CACHE = 'quran-share-photos-v1';

// كاش التلاوة المحمّلة للاستماع بدون إنترنت (ملفات mp3 لكل آية أو لكل سورة).
// ⚠️ اسمه عمدًا لا يبدأ بـ CACHE_PREFIX فلا يُحذف عند تغيير رقم الإصدار أعلاه.
// الصفحة هي التي تملؤه (زر "تحميل التلاوة" في الإعدادات)، والـ SW يقرأ منه فقط.
const AUDIO_CACHE = 'quran-audio-offline-v1';

// كاش المصحف للأوفلاين: صفحات تقسيم مصحف المدينة (604 صفحة JSON) + خطوط عثمان طه + خطوط Google.
// ⚠️ اسمه عمدًا لا يبدأ بـ CACHE_PREFIX فلا يُحذف عند تغيير رقم الإصدار أعلاه.
// يُملأ مرة واحدة بالكامل عند وصول رسالة PRECACHE_MUSHAF (من التطبيق أو من موقع الراديو)،
// ويُقرأ منه أولًا لأى طلب لهذه الملفات، فتعمل كل صفحات المصحف بدون إنترنت.
const MUSHAF_CACHE = 'quran-mushaf-offline-v1';
const MUSHAF_PAGE_COUNT = 604;
const MUSHAF_PAGE_BASE = 'https://raw.githubusercontent.com/zonetecde/mushaf-layout/refs/heads/main/mushaf/';
const MUSHAF_FONT_URLS = [
  'https://raw.githubusercontent.com/mustafa0x/qpc-fonts/f93bf5f3/various-woff2/UthmanTN1%20Ver10.woff2',
  'https://raw.githubusercontent.com/mustafa0x/qpc-fonts/f93bf5f3/various-woff2/UthmanTN1B%20Ver10.woff2'
];
// نفس رابط خطوط Google فى index.html بالظبط (Amiri Quran + Cairo)
const GOOGLE_FONTS_CSS = 'https://fonts.googleapis.com/css2?family=Amiri+Quran&family=Cairo:wght@400;500;600;700;800&display=swap';

// فهرس بعناوين الملفات المحمّلة، نحتفظ به في الذاكرة لنعرف بشكل فوري (بدون انتظار)
// هل نتدخل في الطلب أم نتركه للمتصفح. يُبنى من الكاش عند تشغيل الـ SW ويُحدَّث بطلب من الصفحة.
let audioIndex = null;
let audioIndexPromise = null;
function loadAudioIndex(force) {
  if (force || !audioIndexPromise) {
    audioIndexPromise = (async () => {
      try {
        const c = await caches.open(AUDIO_CACHE);
        const keys = await c.keys();
        audioIndex = new Set(keys.map((r) => r.url));
      } catch (e) {
        audioIndex = new Set();
      }
    })();
  }
  return audioIndexPromise;
}
loadAudioIndex();

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'AUDIO_INDEX_REFRESH') {
    event.waitUntil(loadAudioIndex(true));
  }
  // تحميل كل صفحات المصحف والخطوط للأوفلاين (آمن للتكرار: يحمّل الناقص فقط)
  if (event.data && event.data.type === 'PRECACHE_MUSHAF') {
    event.waitUntil(precacheMushaf());
  }
});

let mushafJob = null;
async function precacheMushaf() {
  if (mushafJob) return mushafJob;
  mushafJob = (async () => {
    const cache = await caches.open(MUSHAF_CACHE);
    const urls = [];
    for (let n = 1; n <= MUSHAF_PAGE_COUNT; n++) {
      urls.push(MUSHAF_PAGE_BASE + 'page-' + String(n).padStart(3, '0') + '.json');
    }
    MUSHAF_FONT_URLS.forEach((u) => urls.push(u));

    const have = new Set((await cache.keys()).map((r) => r.url));
    const todo = urls.filter((u) => !have.has(u));
    const total = urls.length;
    let done = total - todo.length, failed = 0;
    await notifyClients({ type: 'MUSHAF_PRECACHE_PROGRESS', done, total });

    let i = 0;
    async function worker() {
      while (i < todo.length) {
        const url = todo[i++];
        try {
          const res = await fetch(url, { mode: 'cors' });
          if (res && res.ok) await cache.put(url, res);
          else failed++;
        } catch (e) { failed++; }
        done++;
        if (done % 25 === 0) await notifyClients({ type: 'MUSHAF_PRECACHE_PROGRESS', done, total });
      }
    }
    await Promise.all([worker(), worker(), worker(), worker(), worker(), worker()]);

    // خطوط Google (Amiri Quran + Cairo): نخزّن ملف الـ CSS وملفات الخطوط التى يشير إليها
    try {
      if (!(await cache.match(GOOGLE_FONTS_CSS, { ignoreVary: true }))) {
        const cssRes = await fetch(GOOGLE_FONTS_CSS, { mode: 'cors' });
        if (cssRes && cssRes.ok) {
          const css = await cssRes.clone().text();
          const files = Array.from(new Set(css.match(/https:\/\/fonts\.gstatic\.com\/[^)'"\s]+/g) || []));
          await Promise.all(files.map(async (f) => {
            try {
              if (await cache.match(f)) return;
              const r = await fetch(f, { mode: 'cors' });
              if (r && r.ok) await cache.put(f, r);
              else failed++;
            } catch (e) { failed++; }
          }));
          await cache.put(GOOGLE_FONTS_CSS, cssRes);
        } else { failed++; }
      }
    } catch (e) { failed++; }

    await notifyClients({ type: 'MUSHAF_PRECACHE_DONE', done, total, failed });
  })().finally(() => { mushafJob = null; });
  return mushafJob;
}

// الأساسي: لازم يتخزن، ولو فشل تخزينه يفشل الـ install كله
// فتفضل النسخة القديمة الشغالة ولا تتحذف.
const CORE_SHELL = [
  './',
  './index.html',
  './quran-data.js'   // بيانات القرآن (ملف مستقل عن الصفحة): لازم يتخزن عشان التطبيق يشتغل أوفلاين
];

// اختياري: لو فشل تخزين أي ملف منهم مفيش مشكلة
const OPTIONAL_SHELL = [
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-192-maskable.png',
  './icon-512-maskable.png'
];

// صفحة بديلة بدل شاشة الخطأ (ERR_FAILED) لو الكاش فاضي ومفيش إنترنت
const OFFLINE_HTML =
  '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>القرآن الكريم</title>' +
  '<style>body{font-family:system-ui,sans-serif;background:#0f4c3a;color:#fff;' +
  'display:flex;align-items:center;justify-content:center;min-height:100vh;' +
  'margin:0;padding:24px;text-align:center;line-height:1.9}' +
  'button{margin-top:16px;padding:10px 22px;border:0;border-radius:10px;font-size:16px}</style>' +
  '</head><body><div><h2>التطبيق غير مخزَّن على الجهاز بعد</h2>' +
  '<p>افتح الصفحة مرة واحدة وأنت متصل بالإنترنت ليتم تخزينها، ثم ستعمل بدون إنترنت.</p>' +
  '<button onclick="location.reload()">إعادة المحاولة</button></div></body></html>';

// ── التثبيت ──────────────────────────────────────────────────
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);

    // cache:'reload' عشان نتجاوز كاش HTTP بتاع GitHub Pages ونخزّن أحدث نسخة
    await Promise.all(
      CORE_SHELL.map((url) => cache.add(new Request(url, { cache: 'reload' })))
    );

    await Promise.all(
      OPTIONAL_SHELL.map((url) =>
        cache.add(url).catch((err) => {
          console.warn('تعذر تخزين الملف في الكاش:', url, err);
        })
      )
    );

    await self.skipWaiting();
  })());
});

// ── التفعيل: احذف النسخ القديمة بتاعتنا فقط ───────────────────
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
        .map((key) => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

// هل الطلب لملف تفسير/ترجمة (من مصادر jsDelivr أو GitHub المستخدمة في التطبيق)؟
function isTafsirRequest(url) {
  try {
    const u = new URL(url);
    if (u.hostname === 'cdn.jsdelivr.net') {
      return u.pathname.includes('/gh/spa5k/tafsir_api') ||
             u.pathname.includes('/gh/fawazahmed0/quran-api');
    }
    if (u.hostname === 'raw.githubusercontent.com') {
      return u.pathname.startsWith('/spa5k/tafsir_api/') ||
             u.pathname.startsWith('/fawazahmed0/quran-api/');
    }
  } catch (e) { /* تجاهل */ }
  return false;
}

// هل الطلب لملف تلاوة (everyayah.com أو خوادم mp3quran.net)؟
function isAudioRequest(url) {
  try {
    const u = new URL(url);
    if (!/\.mp3$/i.test(u.pathname)) return false;
    if (u.hostname === 'everyayah.com') return u.pathname.startsWith('/data/');
    return u.hostname === 'mp3quran.net' || u.hostname.endsWith('.mp3quran.net');
  } catch (e) { /* تجاهل */ }
  return false;
}

// يخدم الملف المحمّل من الكاش، مع دعم طلبات Range (تقديم/تأخير) بالرد 206
async function handleAudio(req) {
  await loadAudioIndex();
  if (!audioIndex.has(req.url)) return fetch(req);
  const cache = await caches.open(AUDIO_CACHE);
  const hit = await cache.match(req.url);
  if (!hit) return fetch(req);

  const range = req.headers.get('range');
  if (!range) return hit;

  const blob = await hit.blob();
  const size = blob.size;
  const type = hit.headers.get('Content-Type') || 'audio/mpeg';
  const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (!m || (m[1] === '' && m[2] === '')) return new Response(blob, { status: 200, headers: { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': String(size) } });

  let start, end;
  if (m[1] === '') {
    start = Math.max(size - parseInt(m[2], 10), 0);
    end = size - 1;
  } else {
    start = parseInt(m[1], 10);
    end = m[2] === '' ? size - 1 : Math.min(parseInt(m[2], 10), size - 1);
  }
  if (isNaN(start) || start >= size || start > end) {
    return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
  }
  return new Response(blob.slice(start, end + 1, type), {
    status: 206,
    headers: {
      'Content-Type': type,
      'Accept-Ranges': 'bytes',
      'Content-Range': 'bytes ' + start + '-' + end + '/' + size,
      'Content-Length': String(end - start + 1)
    }
  });
}

// هل الطلب لصورة خلفية من مجلد islamic في مستودع magziko/Radio؟
function isPhotoRequest(url) {
  try {
    const u = new URL(url);
    if (u.hostname === 'magziko.github.io') return u.pathname.startsWith('/Radio/islamic/');
    if (u.hostname === 'cdn.jsdelivr.net') return u.pathname.startsWith('/gh/magziko/Radio@') && u.pathname.includes('/islamic/');
    if (u.hostname === 'raw.githubusercontent.com') return u.pathname.startsWith('/magziko/Radio/') && u.pathname.includes('/islamic/');
  } catch (e) { /* تجاهل */ }
  return false;
}

// هل الطلب لملفات المصحف (صفحات تقسيم الأسطر أو خطوط عثمان طه أو خطوط Google)؟
function isMushafAssetRequest(url) {
  try {
    const u = new URL(url);
    if (u.hostname === 'raw.githubusercontent.com') {
      return u.pathname.startsWith('/zonetecde/mushaf-layout/') ||
             u.pathname.startsWith('/mustafa0x/qpc-fonts/');
    }
    return u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com';
  } catch (e) { /* تجاهل */ }
  return false;
}

// كاش المصحف أولًا، ثم النسخة القديمة المخزّنة تلقائيًا فى الكاش الرئيسى (للمستخدمين الحاليين)، ثم الشبكة مع التخزين
async function handleMushafAsset(event, req) {
  const cache = await caches.open(MUSHAF_CACHE);
  const hit = await cache.match(req, { ignoreVary: true });
  if (hit) return hit;
  const old = await (await caches.open(CACHE_NAME)).match(req, { ignoreVary: true });
  if (old) return old;
  try {
    const res = await fetch(req);
    if (res && res.status === 200 && (res.type === 'cors' || res.type === 'basic')) {
      event.waitUntil(cache.put(req, res.clone()).catch(() => {}));
    }
    return res;
  } catch (err) {
    return new Response('', { status: 408, statusText: 'Offline' });
  }
}

// ── الجلب: الكاش أولًا (يشتغل فورًا أوفلاين) + تحديث في الخلفية ──
self.addEventListener('fetch', (event) => {
  const req = event.request;

  if (req.method !== 'GET') return;

  // التلاوة المحمّلة: نتدخل فقط لو الملف محمّل عندنا؛ غير ذلك يتعامل معه المتصفح مباشرة
  // (يشمل طلبات Range) فلا نغيّر شيئًا في التشغيل العادي أونلاين.
  if (isAudioRequest(req.url)) {
    if (audioIndex && !audioIndex.has(req.url)) return;
    event.respondWith(handleAudio(req));
    return;
  }

  // طلبات الصوت بـ Range (تقديم/تأخير) يتعامل معها المتصفح مباشرة
  if (req.headers.has('range')) return;

  // حالة خاصة معروفة في أدوات المطوّر
  if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') return;

  // التفسير والترجمات: من كاش الأوفلاين أولًا (محتواها ثابت)، وإلا من الشبكة مع تخزينها
  if (isTafsirRequest(req.url)) {
    event.respondWith(handleCacheFirst(event, req, TAFSIR_CACHE));
    return;
  }
  // صور خلفيات المشاركة: نفس الأسلوب (من الكاش أولًا بدون إعادة تحميل)
  if (isPhotoRequest(req.url)) {
    event.respondWith(handleCacheFirst(event, req, PHOTO_CACHE));
    return;
  }

  // المصحف (صفحات + خطوط): من كاش الأوفلاين أولًا
  if (isMushafAssetRequest(req.url)) {
    event.respondWith(handleMushafAsset(event, req));
    return;
  }

  event.respondWith(handleFetch(event, req));
});

async function handleCacheFirst(event, req, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req, { ignoreVary: true });
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res && res.status === 200 && (res.type === 'cors' || res.type === 'basic')) {
      event.waitUntil(cache.put(req, res.clone()).catch(() => {}));
    }
    return res;
  } catch (err) {
    return new Response('', { status: 408, statusText: 'Offline' });
  }
}

// نقارن محتوى النسختين (بالـ SHA-256) لنعرف هل نزلت نسخة جديدة من الصفحة فعلًا
async function sameBody(a, b) {
  const [ba, bb] = await Promise.all([a.arrayBuffer(), b.arrayBuffer()]);
  if (ba.byteLength !== bb.byteLength) return false;
  const [da, db] = await Promise.all([
    crypto.subtle.digest('SHA-256', ba),
    crypto.subtle.digest('SHA-256', bb)
  ]);
  const x = new Uint8Array(da), y = new Uint8Array(db);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}

async function notifyClients(message) {
  const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  all.forEach((c) => c.postMessage(message));
}

async function handleFetch(event, req) {
  const cache = await caches.open(CACHE_NAME);
  const isNavigation = req.mode === 'navigate';

  // نبحث في كاشنا إحنا فقط (مش في كل كاشات الدومين)
  let cached = await cache.match(req);
  if (!cached && isNavigation) {
    cached = await cache.match(req, { ignoreSearch: true });
  }

  // نسخة من الرد المخزّن للمقارنة (لازم نأخدها قبل ما الصفحة تستهلك الرد الأصلي)
  const cachedForCompare = (isNavigation && cached) ? cached.clone() : null;

  let cachePut = Promise.resolve();
  const network = fetch(req).then((res) => {
    // نخزّن النسخة الجديدة لو الطلب نجح (ما نخزّنش الردود المعاد توجيهها)
    if (res && res.status === 200 && !res.redirected &&
        (res.type === 'basic' || res.type === 'cors')) {
      const forStore = res.clone();
      const forCompare = cachedForCompare ? res.clone() : null;
      cachePut = (async () => {
        let changed = false;
        if (forCompare) {
          try { changed = !(await sameBody(cachedForCompare, forCompare)); } catch (e) { /* تجاهل */ }
        }
        await cache.put(req, forStore).catch(() => {});
        // بعد ما النسخة الجديدة اتخزّنت، نبلّغ الصفحة لتعرض "يوجد تحديث"
        if (changed) await notifyClients({ type: 'UPDATE_READY' });
      })();
    }
    return res;
  });

  // نخلّي الـ SW يفضل شغال لحد ما التحديث (والتخزين) يخلص في الخلفية،
  // حتى لو الصفحة اتعرضت من الكاش
  event.waitUntil(network.then(() => cachePut, () => {}));

  if (cached) return cached;

  try {
    return await network;
  } catch (err) {
    // مفيش إنترنت ومفيش نسخة مخزنة لهذا الطلب بالتحديد
    if (isNavigation) {
      const shell = (await cache.match('./index.html')) || (await cache.match('./'));
      if (shell) return shell;
      // الكاش فاضي تمامًا: نرجّع صفحة توضيحية بدل ERR_FAILED
      return new Response(OFFLINE_HTML, {
        status: 503,
        headers: { 'Content-Type': 'text/html; charset=utf-8' }
      });
    }
    return new Response('', { status: 408, statusText: 'Offline' });
  }
}
