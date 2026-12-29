# دليل رفع وتشغيل MANSOURKO CONTROL على Enzonic Hosting

تم تجهيز المشروع بالكامل للعمل مباشرة على استضافة **Enzonic** (لوحة Pterodactyl لـ Node.js) بدون أي تعديل في الكود.

---

## 1. ما تم تجهيزه تلقائياً لـ Enzonic
- **ملف التشغيل القياسي (`index.js`)**: مهيأ في جذر المشروع ومربوط في `package.json` (`"main": "index.js"`). عند التشغيل:
  - يضبط `NODE_ENV=production` تلقائياً.
  - يقرأ المنفذ المخصص من Enzonic (`SERVER_PORT` أو `PORT`) تلقائياً.
  - يبني الواجهة والخادم تلقائياً إذا لم يكن مجلد `dist/` مرفوعاً، ثم يشغّل النسخة الإنتاجية المجمّعة (`dist/server.mjs`) فوراً.
- **حفظ قاعدة البيانات SQLite**: تُحفظ تلقائياً داخل `./data/mansourko-control.db` (مجلد دائم داخل `/home/container/data`).

---

## 2. خطوات الرفع على Enzonic (خطوة بخطوة)

### الخطوة 1: تجهيز ملفات المشروع للرفع
1. اضغط جميع ملفات ومجلدات المشروع في ملف `.zip` **ما عدا**:
   - لا ترفع مجلد `node_modules/` (لوحة Enzonic تقوم بتثبيته تلقائياً لبيئة Linux).
   - لا ترفع ملف `.env` قديم يحتوي أسراراً محلية.
2. يُنصح بتضمين مجلد `dist/` المبني مسبقاً لتسريع الإقلاع (ولو لم ترفعه سيبنيه `index.js` تلقائياً في أول تشغيل).

### الخطوة 2: الرفع وفك الضغط
1. افتح لوحة **Enzonic** -> ادخل إلى خادم Node.js الخاص بك -> تبويب **Files**.
2. ارفع ملف `.zip` إلى المجلد الرئيسي (`/home/container/`).
3. اضغط على الملف واختر **Unarchive** (تأكد أن `package.json` و`index.js` في المجلد الرئيسي مباشرة وليس داخل مجلد فرعي).

### الخطوة 3: ضبط ملف `.env`
أنشئ ملفاً باسم `.env` في `/home/container/` (انسخ من `.env.example`) وعبّئ القيم التالية:

```env
NODE_ENV=production
DATA_DIR=./data

# رابط موقعك أو نطاقك على Enzonic (بدون سلاش في النهاية)
APP_URL=https://your-domain.com

# حساب المالك الأول للوحة التحكم (يمكنك إنشاؤه من الواجهة أو من هنا)
OWNER_USERNAME=mansourko_owner
OWNER_PASSWORD=StrongPassword123!

# بيانات تطبيق Kick Developer App
KICK_CLIENT_ID=your_kick_client_id
KICK_CLIENT_SECRET=your_kick_client_secret
KICK_REDIRECT_URI=https://your-domain.com/auth/kick/callback

# مفتاح تشفير عشوائي (64 محرف Hex) لحماية رموز Kick OAuth
ENCRYPTION_KEY=your_64_char_hex_key

COOKIE_SECURE=auto
```

> **ملاحظة حول المنفذ (`PORT` / `SERVER_PORT`)**: لا تحتاج لتعديل `PORT` يدوياً؛ الخادم يلتقط `SERVER_PORT` المخصّص من لوحة Enzonic تلقائياً.

### الخطوة 4: إعدادات التشغيل (Startup Tab)
1. افتح تبويب **Startup** في لوحة Enzonic.
2. اختر **Node.js 20** أو **Node.js 22**.
3. اضبط **Main File / Startup File** إلى:
   ```
   index.js
   ```
   (أو أمر التشغيل: `node index.js`).

### الخطوة 5: التشغيل والتحقق
1. افتح تبويب **Console** واضغط **Start**.
2. انتظر اكتمال `npm install` وظهور الرسالة:
   ```
   [MANSOURKO CONTROL] Server listening on http://0.0.0.0:<PORT> (production)
   ```
3. افتح رابط الخادم في المتصفح (أو اختبر `GET /api/health` للتأكد من عودة `{ "status": "ok" }`).
4. في إعدادات **Kick Developer App** (`https://kick.com/settings/developer`) أضف:
   - **Redirect URI**: `https://your-domain.com/auth/kick/callback`
   - **Webhook URL**: `https://your-domain.com/webhooks/kick`

---

## English Quick Summary (Enzonic / Pterodactyl)
1. Zip the workspace **excluding `node_modules/`** and unarchive into `/home/container/`.
2. Create `.env` from `.env.example` with `APP_URL`, `KICK_CLIENT_ID`, `KICK_CLIENT_SECRET`, `KICK_REDIRECT_URI`, and a 64-hex `ENCRYPTION_KEY`.
3. In **Startup**, select **Node.js 20/22** and set **Main File** to `index.js` (`node index.js`).
4. Click **Start** — `index.js` automatically reads Enzonic's `SERVER_PORT`, builds `dist/` if absent, runs SQLite migrations, and boots `dist/server.mjs`.
