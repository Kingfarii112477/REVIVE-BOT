# Security audit

| # | Subject | Found | State |
|---|---|---|---|
| 1 | Customer login | The key lay in `localStorage`. The content security policy makes stealing it hard, but any fault in a script of the page could have read it | **Repaired.** The key is now a cookie with `HttpOnly`, `Secure`, `SameSite=Strict` and the `__Host-` prefix. No script can read it, and the answer of the server does not contain it. Changes also need the header `X-Revive-Shop`, which a form of another site cannot send |
| 2 | Code by WhatsApp | 6 digits, 15 minutes, 5 tries, one use, bound to its request and its number; stored only as a hash; hidden in the dashboard | Good |
| 3 | Orders of others | Every query goes by the number that logged in. A test logs in as one customer and asks for another's | Good |
| 4 | Points and rewards | Worked out on the server from delivered orders; every entry has a unique reference; three redemptions at the same moment give one code | Good |
| 5 | Webhook of Meta | Signature over the raw body, duplicates dropped by message ID | Good |
| 6 | Messages to other tools | Signed with time, private addresses refused also after the DNS answer, 6 tries | Good, but a secret can not be changed without a break. Planned: a second secret for a day |
| 7 | Uploads | Type and size limited, photos made smaller on the phone, moderation before anything is shown | Good |
| 8 | Text of customers | Escaped everywhere; the policy forbids inline code | Good |
| 9 | Dashboard | Cookie, header against foreign forms, roles and permissions per address | Good |
| 10 | Android bridge | Offered to the page only; other addresses open in the browser, not in the app. Files of the phone stay closed; `content://` is open because a chosen picture arrives that way | Good |
| 11 | Secrets | None in the repository (it is public). Each commit is scanned | Good |
| 12 | Packages | `npm audit`: 0 known faults on 2 January 2027 | Good |

## Migration plan for number 1
The login was never live, so no customer has an old key. The change needs no transition. The phone keeps only a note that somebody is logged in; when the server answers "please log in", the note is removed.
