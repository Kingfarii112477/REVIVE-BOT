# Technical risks

| Risk | What is done about it |
|---|---|
| Netlify credits are limited | The catalogue stays on the CDN. Events go out in one small request per visit. Popularity and looks are cached for hours |
| The free Gemini limit (500 a day) is shared with the WhatsApp agent | The stylist works by rules first. AI answers have a daily limit, set in the dashboard |
| Photo search must run on cheap phones | A network of 0.85 MB, loaded only when the page is opened. About one second of work. No photo leaves the phone |
| Customers can send false events or votes | Events only change counters, with limits per visitor. They never touch stock, prices or orders. One vote per device per battle |
| Points are worth money | Switched off until the owner sets the values. Worked out on the server from delivered orders. A reward is a one-time code which the team checks |
| Login without paid SMS | The code is sent in the official WhatsApp chat after the customer writes first. Free, and it proves the number |
| The same pair is ordered by two people | The bag is checked again at the moment of ordering. Stock is still reserved only by the team's confirmation |
| The oldest Netlify site uses the same database | The migration only adds tables and keeps old code working |
| Google Play review | Privacy page, account deletion in the app, moderation and reporting of reviews. New personal developer accounts must first run a closed test with 12 testers for 14 days |
