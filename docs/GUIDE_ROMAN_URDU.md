# REVIVE PK: khud chalane ki guide

Yeh guide malik ke liye hai: rozana ka kaam, code badalna, aur nayi tabdeeli live karna.

**`live` branch kya hai?** Is mein wahi code hai jo live site par chalta hai. Site hamesha isi branch se deploy karein.

| Branch | Is mein kya hai |
|---|---|
| `live` | Live site ka code (bot, dashboard, dukaan) |
| `claude/wonderful-archimedes-ie6pbk` | Kaam wali branch: naye features, Android app ka code, aur 360 viewer jo live nahi hai |
| `main` | Taqreeban khaali. **Isay kabhi Netlify se na jorein** |

## 1. Bina code ke (dashboard se)

In ke liye na code chahiye, na deploy:

| Kaam | Dashboard ka page |
|---|---|
| Product, size, price, stock, photo, video | Inventory |
| Mobile ki photos se spotlight wali studio photos, aur un se draft products | Studio photos |
| Dukaan ki photo, video, sections | Online shop |
| AI ko nayi hidayat dena | AI settings |
| Welcome message, follow-ups | Automation |
| Easypaisa account aur payment ke messages | Payments & orders |
| WhatsApp number ka token badalna | WhatsApp accounts |
| Team member jorna ya band karna | Team & permissions |
| Backup download | WhatsApp accounts → Backup |

### Dashboard ko phone par app banana

1. Dashboard ko **Chrome** mein kholein (WhatsApp ya kisi aur app ke andar nahi).
2. Upar teen nuqte → **Add to Home screen** → **Install**.
3. Phone par **REVIVE Admin** ka icon aa jayega. Yeh aap ke liye hai; customers ki app `/app/` par hai.

### Studio photos ka tareeqa

1. Dono joote sath rakhein, kaale kapre par, haath nazar na aaye, poora joota photo mein ho.
2. Dashboard → **Studio photos** → ek dafa mein 100 tak photos chunein. Page khula rakhein.
   iPhone aur naye Android phones ki **HEIC** photos bhi chalti hain, camera ki setting badalne ki zaroorat nahi.
   Left aur right joote ki **alag alag photo** bhi chalti hai (do sole, ya do sides): **“Left and right shoe photographed one by one: put both in one photo”** on ho to dono khud ek photo mein aa jate hain. Photo par dabayein to **Swap** (jagah badlein), **Upside down** (ulta karein) aur **Two photos again** (wapas alag karein) milte hain. Khud na jurein to photo khol kar neeche doosre joote ki photo chunein. Side wali do photos **do alag jooton** ki honi chahiyein, ek hi joote ki dono taraf ki nahi.
   Photos chunne ke baad **“Taking in the photos”** likha aaye to page na chhorein: itni dair mein photos Studio ke paas mehfooz hoti hain. Jo photo phone na de (jaise sirf Google Photos ke cloud mein ho), usay phone mein download kar ke **“Choose these … again”** ya **Replace** se dobara chunein.
3. Tirchi, ulti ya leti hui photo khud seedhi hoti hai, aur ek jode ki sab photos mein joota taqreeban barabar size ka hota hai. Pasand na aaye to photo khol kar **Turn** ya **As I took it** dabayein.
4. AI batata hai agar laces khule hain, tag ya kaghaz laga hai, mitti hai ya haath nazar aa raha hai. AI kabhi chook bhi jata hai, is liye photos par ek nazar zaroor daalein.
5. **Fix with AI** (Google Nano Banana) laces bandh karta hai, ya tag, kaghaz aur haath hatata hai. Taqreeban aadha minute lagta hai. Pehle dono tasveerein dekhein, phir **Use the AI picture** dabayein. AI ki tasveer se sirf badli hui jagah li jati hai, baqi asal photo rehti hai.
6. Daagh, shikan aur ghisai AI kabhi nahi chhupata: customer ko asal haalat nazar aani chahiye.
7. AI ke muft credits thore hain (Cloudinary ke muft plan mein 50, ek photo taqreeban 5). Khatam hon to paise nahi kat-te; laces haath se bandh kar ke **Replace** se nayi photo dein.
8. AI photos ko jodon mein baant kar **draft** banata hai. Jis jode mein kuch theek karna ho woh ruk jata hai: theek karein, ya **Make draft** daba kar waisa hi rakhein. Draft kabhi khud live nahi hota: size aur price aap likhte hain, phir publish.
9. Har photo 4:5 mein banti hai aur upar right corner mein asli REVIVE logo lagta hai, hamesha ek hi jagah aur size mein. Logo AI nahi banata, hamari apni file lagti hai. Na chahiye to **REVIVE logo** ka switch band karein.
10. **7 angle set:** har jode ke neeche likha aata hai ke 7 mein se kitne angle mojood hain (sole, low front, heel, left side, right side, upar se, close-up). Jis angle ki asli photo nahi, woh kabhi banayi nahi jati: **Add photo** se khench kar daalein. AI ne angle ghalat samjha ho to photo ke neeche se badal dein (draft banne se pehle).

### Google Flow se photo banana

Google Flow kisi program se nahi jurta, is liye yeh kaam aap khud karte hain, dashboard sirf asaan karta hai.

1. Studio photos mein photo kholein → **Make it in Google Flow** → **Open Flow with this photo**. Photo save ho jati hai, likhai (prompt) copy ho jati hai, aur Flow khul jata hai.
2. Flow mein apne Google account se login karein, photo daalein, likhai paste karein, Nano Banana aur 4:5 (ya 3:4) chunein, tasveer banayein aur download karein.
3. Dashboard par wapas aa kar **Bring the picture back** se woh tasveer dein. Studio wala page is dauran khula rakhein.
4. AI us tasveer ko asli photo se milata hai aur batata hai agar joota badal gaya (rang, logo, daagh). Phir faisla aap ka hai. AI chhoti cheez chook sakta hai, is liye khud bhi dekhein.
5. Draft pehle se ban chuka ho to us mein bhi photo badal jati hai.

### Kai joote ek sath share karna

**Inventory → ☑ Select & share** dabayein, jooton par tap karein (search badalne se chune hue joote nahi hat-te), phir **↗ Share**. Phone ek dafa mein 10 tasveerein leta hai, is liye 10 se zyada joote do ya teen messages mein jate hain. Ek dafa mein zyada se zyada 30 joote. Bike hue joote khud nikal jate hain.

### Khud order likhna aur customer ko batana

1. **Orders & payments → New order**: WhatsApp number, naam, address, phir stock se joota, size, ginti aur price.
2. **Save order**: order ban jata hai. Customer ko abhi kuch nahi jata, stock bhi abhi kam nahi hota.
3. Order khul kar **Order summary** dikhata hai (English, Roman Urdu, Urdu). **Copy** se text copy hota hai.
4. **Notify customer** summary WhatsApp par bhejta hai. Neeche likha hota hai: sent, delivered, read ya NOT delivered.
5. Customer ne 24 ghante se message nahi kiya to WhatsApp system ka message nahi leta. Tab **Open WhatsApp** dabayein aur apne WhatsApp se khud bhej dein.
6. Advance aa jaye to **Verify payment**, phir customer confirm kare, ya phone par haan kahe to **Customer agreed on the phone**. Stock tab kam hota hai.

Chat se aane wale orders mein bhi yehi summary aur button hain.

### Social autopilot (Facebook aur Instagram)

1. **Social autopilot → Settings → Connect Facebook and Instagram** dabayein aur sab ijazatein dein. Agar "Invalid Scopes" aaye to pehle Meta app mein ijazatein add karni hongi ([tafseel](SOCIAL_AUTOPILOT.md#setting-it-up)).
2. **AI studio** tab mein ek post khud bana kar dekh lein ke sahi lagti hai.
3. **Post automatically** on karein. Ab roz 11, 5 aur 8 baje post khud jayegi. Subah 9 baje **Calendar** mein dekh, badal ya cancel kar sakte hain.
4. **Answer automatically** on karein to price, size aur stock ke comments ka jawab khud jayega. Shikayat, wapsi aur "original hai?" wale comments aap ke liye rukte hain.

Band karna ho to wohi switch off kar dein.

## 2. Code badalna

**Chhoti tabdeeli (jaise koi lafz):**
1. GitHub par yeh repository kholein.
2. Upar branch ke naam mein `live` chunein.
3. File kholein aur pencil icon dabayein.
4. Tabdeeli karein, phir **Commit changes**.

| Kya badalna hai | File kahan hai |
|---|---|
| Dashboard ke pages | `web/src/pages/` |
| Dashboard ke rang aur design | `web/src/styles.css` |
| Dukaan | `netlify/public/shop/` |
| App install page | `netlify/public/app/index.html` |
| Bot aur orders ka kaam | `server/src/` |

**Bara kaam:** Claude Code, koi doosra coding AI, ya developer. Unhein yeh message dein:

> Repository ki `live` branch se nayi branch banao. Pehle `README.md` aur `docs` folder parho. Tabdeeli karo, `npm test` aur `npm run build` chalao, aur mujhe dikhaye baghair live na karo. Koi password ya key code mein na likho. Bot kabhi price, size, stock ya delivery date khud se na banaye.

## 3. Live karna (deploy)

### Ek dafa ka setup: Netlify ko GitHub se jorna

1. Netlify par login karein aur live site wala project kholein.
2. **Project configuration → Continuous deployment → Link repository**. Menu ke naam thore alag ho sakte hain.
3. GitHub chunein, phir yeh repository.
4. **Branch to deploy (production branch): `live`**. `main` hargiz nahi.
5. Build ki settings `netlify.toml` se khud aati hain. Agar poochhe to:
   - Build command: `npm run build && node netlify/publish.mjs`
   - Publish directory: `web/dist`
6. Save karein. Is ke baad pehla deploy khud shuru ho sakta hai.

Is ke baad `live` branch mein jo bhi save hoga, khud live ho jayega.

### Live hone ke baad check karein

- Dashboard khulta hai aur orders nazar aate hain.
- Dukaan mein products nazar aate hain.
- WhatsApp par "Salam" bhejein, AI jawab deta hai.

### Kuch kharab ho jaye

Netlify → **Deploys** → purana theek wala deploy → **Publish deploy**. Purani site foran wapas aa jati hai aur credit nahi lagta. Free plan par purane deploys taqreeban 30 din tak milte hain.

## 4. Kharcha: Netlify credits

- Free plan: 300 credits har mahine. Ek live deploy 15 credits leta hai, aur bot ka chalna bhi credits leta hai.
- Credits khatam hue to **site aur bot agle mahine tak ruk sakte hain**. Is liye kai tabdeeliyan jama kar ke ek saath live karein.
- Netlify ka AI (Agent Runners) bhi inhi credits se chalta hai aur ek kaam mein bohat se le sakta hai.

## 5. Kabhi na karein

- **Password, token ya key GitHub par na likhein.** Yeh repository public hai, har koi parh sakta hai. Aisi cheezein sirf Netlify ke **Environment variables** mein jati hain.
- **`JWT_SECRET` na badlein aur na khoyein.** Is ke baghair WhatsApp ke tokens aur backup nahi khulte. Is ki copy password manager mein rakhein.
- **`main` ko live na karein.**
- Database (Supabase) mein haath se kuch delete na karein.
- Android app ki signing key na khoyein aur kisi ko na dein. Us ke baghair app ka naya version purane par install nahi hoga.

## 6. Har mahine

- WhatsApp accounts → Backup → **Download now**, aur file kisi mehfooz jagah rakhein.
- Netlify mein dekhein kitne credits bache hain.

## Mazeed

[Deployment](DEPLOYMENT.md) · [WhatsApp setup](WHATSAPP_SETUP.md) · [Paanch WhatsApp numbers](MULTI_WHATSAPP.md) · [Orders aur payments](ORDERS_PAYMENTS.md) · [Testing](TESTING.md)
