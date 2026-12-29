# Orders, advance payments and team roles

Every retail order follows one fixed workflow. The **server** enforces it, not the AI: each step checks the one before it, and database constraints back the checks up.
The AI only talks to the customer and calls tools. Payment details, the order summary and the confirmation are fixed texts that the server builds from the database, so the AI cannot change an amount or an account number.

## The workflow

| # | Step | Who | What the server checks |
|---|---|---|---|
| 1 | **Product confirmed** | AI + customer | The product ID and size exist, the price is set, and stock is available. |
| 2 | **Details collected** | AI | Full name, contact number, WhatsApp number, full address, city and province. The postal code is optional. Phone numbers must be valid Pakistani mobile numbers. For major cities the province is filled in from the city. Only missing details are asked for. |
| 3 | **Terms explained** | server | A fixed message: *PKR 520 delivery charge per pair paid in advance (2 pairs PKR 1,040, 3 pairs PKR 1,560), the product price is paid in cash on delivery*, with an **✅ I AGREE** button. |
| 4 | **Payment details sent** | server | Only after the customer agrees (button or a clear typed "yes"). The account shown is saved with the order, so later changes to the account never change what this customer was told. |
| 5 | **Screenshot and TID received** | customer | Screenshots are stored and fingerprinted. The AI reads the receipt only as a **hint** (amount, TID, account, date) for the team. The transaction ID can come from the customer or the receipt. |
| 6 | **Payment verified** | **team member with "Verify payments"** | The team member checks the Easypaisa account and enters the TID and the amount received. *A screenshot alone never counts as a verified payment.* A short amount needs a note. |
| 7 | **Order summary sent** | server | Only after verification. It has the order ID, product, SKU, size, quantity, price, *PKR 520 shipping paid*, the COD amount, name, phone, address and verification status, with **✅ CONFIRM ORDER** and **✏️ CHANGE DETAILS** buttons. |
| 8 | **Customer approval** | customer | Only a button tap or a typed confirmation on the **latest** summary counts. Voice notes never confirm an order. Stock is reserved at this moment, and the dispatch team gets a WhatsApp slip. |

**CHANGE DETAILS** reopens the details. The corrected order gets a new summary version (v2, v3…), and buttons on an older summary stop working.

If a summary is due while the customer is outside WhatsApp's 24-hour window, it waits. It is sent as soon as the customer writes again, so the customer is never sent an unapproved free-form message.

### Order statuses

`New inquiry → Product selected → Customer details pending → Payment pending → Payment verification → Payment verified → Order summary sent → Awaiting customer approval → Order confirmed → Preparing dispatch → Dispatched → In transit → Delivered`, plus `Cancelled` and `Returned`.

The dashboard only offers the moves the server allows from the current status. Some rules:

- *Dispatched* needs the courier name; add the tracking number when you have it. Tracking numbers come only from the team, never from the AI.
- Cancelling an order whose advance was paid needs the **Verify payments** permission and a note with the refund plan.
- Stock goes back when a confirmed order is cancelled or returned.

### One new order = one fresh PKR 520 payment

- A transaction ID can be used for **one order only**. It is normalised first, so `TID: 045-123 4567` and `0451234567` are the same.
- Every screenshot is fingerprinted (SHA-256). A screenshot already used for another order is flagged, and the verify form refuses it.
- Earlier payments of a repeat customer are never carried over to a new order.
- Every payment event (proof received, verified, rejected, refunded, blocked re-use) is kept in the order history with who did it and when.

### Housekeeping (runs with the cron job)

- Orders that stay unpaid for *N* days (Settings → *Abandon unpaid orders after*, 1–30, default 3) are cancelled, and no stock is touched.
- Screenshot images are deleted after the retention period (7–365 days, default 90). Their fingerprints and the verification record stay, so an old screenshot still cannot be reused.

## Orders the team writes, the order summary and "Notify customer"

**Orders & payments → New order** (permission `orders`) writes an order for a customer who called or came by. The form takes the customer, shoes from stock, size, pairs and the price per pair. The stock price is filled in; a price the team changes is final, so no bundle discount comes off it.

- The order starts at `payment_pending` with the usual advance per pair. Stock moves only when the order is confirmed. Retail only.
- One open order per customer and WhatsApp number, as in the chat.
- **Saving sends nothing.** Every order (from the chat too) shows its **Order summary** in English, Roman Urdu or Urdu, with Copy and **Notify customer**.
- **Notify customer** sends the summary as it stands now through the order's own WhatsApp number. Before the advance it has the buttons I AGREE and CHANGE ORDER, and I AGREE leads to the payment account. After the advance is verified it is the usual summary with CONFIRM ORDER.
- WhatsApp takes no free message 24 hours after the customer's last one. The dashboard then says "Not sent yet", sends the approved template if one is set in the settings, and sends the summary once the customer writes. "Open WhatsApp" opens the text in your own WhatsApp for sending by hand.
- An advance paid after a phone call can be verified without the bot having asked for it; the transaction ID is still required.
- **Customer agreed on the phone** confirms an order the team wrote, once its advance is verified, and takes the pairs out of stock. Orders from the chat are confirmed only by the customer.
- The housekeeping job does not cancel orders the team wrote. Cancel them by hand.

## Bundle offer

Customers who buy several pairs in one order can get a discount on the shoes' price. Set it in **AI configuration → Bundle offer**:

| Setting | Default | Meaning |
|---|---|---|
| Bundle offer | Off | When on, the AI may mention the offer. When off, the AI says there is no multi-pair discount. |
| 2 pairs: discount % | 5 | Up to this much off the shoes' total for 2 pairs in one order. |
| 3 or more pairs: discount % | 10 | Up to this much off for 3 or more pairs. |
| Minimum profit margin % | 35 | The discount is lowered, or not given, if it would take the order under this margin. |

How the system calculates it, for every order:

- Margin = (price the customer pays for the shoes − purchase price) ÷ price paid.
- The discount is the percentage above, rounded down to PKR 10, but never more than what keeps the order's margin at the minimum.
- **Every pair needs a purchase (cost) price** in the inventory. If one pair in the order has none, the order gets no bundle discount, because its margin can't be checked.
- Only the shoes' price is discounted. The advance delivery charge is never discounted: it is the charge per pair times the number of pairs. A wholesale order pays it once.
- After the advance is paid the order can't get more pairs than were paid for: an extra pair goes in its own order with its own advance. Taking a pair out leaves the paid amount as it is; your team decides about the difference.
- Wholesale orders don't get the bundle offer; their prices are set by the team.
- The discount is shown in the payment terms, the order summary, the dispatch slip and the order in the dashboard. It is taken off the cash-on-delivery amount. Reports count what the customer actually pays.
- Once the payment terms went out, the discount stays fixed for that order. If the items change, it is recalculated and the customer gets new terms.
- The AI never promises an exact amount before the system has calculated it.

## Payment settings

*Dashboard → Configuration → Payments & orders*

- Payment method, bank, account title, account number and the advance delivery charge per pair.
- A **live preview** shows the exact message customers get, in English, Roman Urdu and Urdu.
- Saving changes to these fields asks for **your password again**. Every change is written to the change history (who, when, old and new value), and the owner gets a notification.
- The first values come from private environment variables (`PAYMENT_METHOD_NAME`, `PAYMENT_BANK_NAME`, `PAYMENT_ACCOUNT_TITLE`, `PAYMENT_ACCOUNT_NUMBER`, `ADVANCE_DELIVERY_CHARGE`). They are never in the code repository. Until an account title and number exist, the AI hands payment questions to the team instead of sending anything.
- The AI never asks for PINs, OTPs or passwords, and tells customers never to share them.

Other settings on the same page:

- the WhatsApp number that receives dispatch slips,
- the number of days before unpaid orders are abandoned,
- screenshot retention,
- the maximum number of photos sent per product.

## Verifying a payment (daily routine)

1. Open **Orders & payments**. The red badge counts payments waiting for verification.
2. Open the order. Look at the screenshot (click to zoom) and the AI hints. The warnings show things like a wrong amount, another account, or a screenshot used before.
3. Open your **Easypaisa app** and find the transaction with that TID and amount.
4. Click **Verify payment…**, check the TID and amount, tick *I checked the Easypaisa account*, then **Verify & send order summary**.
   If the money is not there, click **Reject…** and write the reason. The customer is asked to send a correct proof.
5. When the customer taps **CONFIRM ORDER**, the order moves to *To dispatch*. Mark it *Preparing dispatch*, then *Dispatched* with the courier and tracking number. The customer is notified.

Easypaisa has **no public API** for checking incoming payments, so verification is a human step by design. If you later get a merchant account with an API (Easypaisa merchant, JazzCash merchant, a payment gateway such as PayFast or Safepay), automatic verification can replace step 3.

## Team and permissions

*Dashboard → Team & permissions* (owner only)

| Permission | Allows |
|---|---|
| Inventory | Products, photos, videos, CSV import, AI photo tools, marketing content |
| Marketing | Marketing content and WhatsApp campaigns |
| Pricing | Setting and changing prices (separate from inventory) |
| Customers | Chats, customers, handovers and wholesale leads |
| Orders | Order details, summaries and cancellations of unpaid orders |
| Verify payments | Verifying, rejecting and refunding advances, and cancelling paid orders |
| Dispatch | Courier, tracking and delivery status |
| Payment settings | The payment account and the delivery charge |
| Voice settings | The voice agent and voice tests |
| AI settings | AI, automation and WhatsApp settings and the error log |
| Analytics | Sales analytics |

- Roles are starting sets: *Administrator* (everything except payment settings), *Sales Agent* (chats, orders), *Customer Support* (chats), *Inventory Manager* (stock, prices) and *Marketing Manager* (campaigns, analytics).
- **WhatsApp accounts:** a member can be limited to selected numbers. Chats, customers, orders, payments and figures of other numbers are then hidden and blocked. Products and stock are shared by everyone.
- For other jobs, tick only what is needed, e.g. a cashier with only *Verify payments*, or a dispatcher with only *Dispatch*.
- Only the owner manages the team. The owner account cannot be disabled or demoted.
- Disabling a member signs them out at once.
- Each member has their own password, stored as a bcrypt hash. Verifications are recorded with the member's name.

## Wholesale orders (token, video of the selected pairs, bilty, remaining payment)

1. A buyer names the number of pairs (default 50 to 500). The system sends the whole process with the total price, then the account for
   the token. The buyer chooses the token: PKR 500, 1,000 (the two amounts in **Payment & order settings**) or another amount you agree on.
2. The buyer sends a screenshot or types the transaction ID. The lead shows **Check account**. Look at the real account, then press
   **Token received** (enter the amount that arrived) or **Not found**. A transaction ID already used for an order or another wholesale
   payment is flagged. General lot videos, when you uploaded any, go out now, marked as general.
3. Select the pairs, film them and press **Send stock video** in the buyer's row. The buyer is asked to approve exactly these pairs. Files up
   to 1 GB; the buyer gets the first 90 seconds of each video, so send two or three for many pairs. A video sent from the WhatsApp Business
   app on the phone counts as well. The AI never says that a video was sent before this step.
4. The buyer approves: pack the pairs, book the bilty with TCS and press **Enter bilty details**: photo of the receipt, tracking ID and total
   price (filled in from the price per pair). The buyer gets the receipt and the tracking ID and is asked for the total minus the token.
   When the money is in the account press **Full payment received**.
5. The buyer does not like the stock: send the token back yourself, then press **Token returned**. This is not possible any more once a
   tracking ID was sent.

The price per pair is set in **Payment & order settings** (0 = the AI leaves the rate to your team). The AI calculates totals with it, never
changes it, and hands over when a buyer keeps bargaining. The shop address is in **AI settings**.
The buyer is told automatically at each step. Outside WhatsApp's 24-hour window the dashboard says that the message could not be sent.
What the lot contains and the smallest and largest order are set in **Automation → Wholesale**.
