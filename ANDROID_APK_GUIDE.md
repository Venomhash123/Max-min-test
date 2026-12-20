# LogSheet Scanner — Android 7 APK Guide (v1 + v2 Signed)

## 1. Gemini Vision AI Key Kaha Se Milegi?
1. [Google AI Studio API Keys](https://aistudio.google.com/apikey) par jao.
2. Google account se login karke **Create API key** click karo.
3. Free tier me monthly **100 photos (~100 API calls)** aaram se ho jaate hain (backup ke liye 1–4 extra keys bhi bana sakte ho).

## 2. Keys Kaha Add Karni Hain? (IMPORTANT Security Rule)
- **APK ke andar ya GitHub `VITE_*` variables me `GEMINI_API_KEY` kabhi mat daalna** — warna koi bhi APK khol kar key chura sakta hai.
- **`GEMINI_API_KEY`** (aur optional **`GEMINI_API_KEY_2..5`**) sirf apne **AI Studio / backend server** me add karo (**AI Studio → Settings > Secrets**).
- **GitHub Repo → Settings → Secrets and variables → Actions** me ye daalo:
  - `VITE_API_BASE_URL` = tumhara live deployed server URL (jaise `https://your-app.run.app`, end me `/` mat lagana).
  - *(Optional Release Signing)*: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`. Agar ye na daalo to workflow khud hi **v1 + v2 signed installable Debug APK** bana dega.

## 3. Auto API Key Check & Build Fail Rule
- APK build shuru hote hi GitHub workflow `VITE_API_BASE_URL/api/key-status` check karta hai.
- Agar `VITE_API_BASE_URL` missing ho ya server par `GEMINI_API_KEY` (`totalKeys = 0`) na mile, to **build wahin stop ho jayega** aur message dega: *"Pehle AI Studio Settings > Secrets me GEMINI_API_KEY daalkar aao!"*

## 4. Reasoning Level vs Tokens (100 Photos/Month)
- Vision AI (Gemini) bhi input + output **tokens** par hi chalta hai (`Minimal / Low` par kam tokens, `Medium / High` par extra thinking output tokens kharch hote hain).
- API request count same rehta hai (100 photos ≈ 100 calls), lekin `Medium / High` me tokens jaldi kharch hote hain — normal clear photo ke liye **Minimal** best hai, aur bahut messy handwriting ke liye **Medium** use karo.

## 5. Auto APK Build Kaise Chalega?
1. AI Studio me `GEMINI_API_KEY` add karo aur app deploy/publish karo.
2. GitHub par push karo aur Repo Secrets me `VITE_API_BASE_URL` set karo.
3. GitHub repo → **Actions** tab → **Build Android 7 APK (v1 + v2 Signed)** → **Artifacts → `LogSheet-Scanner-Android7-APK`** download karke Android 7+ phone me install kar lo.

## 6. APK Config Included
- **Minimum Android**: Android 7.0 Nougat (`minSdkVersion = 24`)
- **Signing**: Both **v1 (JAR)** and **v2 (Full APK)** enabled
- **Launcher Icon**: Premium Bijlighar icon (`mipmap-mdpi` to `xxxhdpi` + round + foreground)
- **Screen Auto-Adjust**: Responsive viewport with safe-area padding (`viewport-fit=cover`)
