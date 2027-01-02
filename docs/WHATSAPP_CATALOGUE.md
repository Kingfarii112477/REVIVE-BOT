# WhatsApp catalogue from the inventory

The inventory of the dashboard is the only place where a price, a size or the stock is changed. Meta fetches a list from the shop every hour and fills a catalogue with it. The WhatsApp Business app of each number then shows that catalogue.

```
Inventory  →  /api/shop/whatsapp-catalogue.csv  →  catalogue in Meta Commerce Manager  →  WhatsApp Business app
```

It works in one direction. Items added in the phone do not come into the inventory.

## What is in the list

| | |
|---|---|
| In the list | active retail pairs with a price and at least one photo |
| Sold pairs | "out of stock" for 30 days, then they leave the list and Meta removes them |
| Never | drafts, hidden pairs, wholesale-only pairs, wholesale or purchase prices, quantities |
| Item ID | the SKU, so the AI knows the pair a customer writes about |
| Nothing to sell | the address answers with an error. An empty list would make Meta delete the whole catalogue |

The address is public, like the shop page. It needs no token. Code: `server/src/services/metaFeed.js`.

## Setting it up (once)

1. **Commerce Manager:** make a catalogue of the type *E-commerce* in the business that owns the Facebook Page linked to the WhatsApp number.
2. **Data sources → Data feed → Scheduled feed:** paste `https://<your site>/api/shop/whatsapp-catalogue.csv`, every hour, currency PKR.
3. Wait until the items are checked. Open *Issues* and repair what Meta names there.
4. **Phone, WhatsApp Business app:** Tools → Catalog → ⋮ → Catalog settings → Connect catalog. The names of the menus can differ between versions.
5. Repeat step 4 on the phone of the other number.

Before step 4, take screenshots of the catalogue that is in the phone now. WhatsApp has no backup of it.

## Messages from the catalogue

- A question under an item: the AI gets the SKU and its current facts.
- A cart: the AI gets the pairs and the number of each. A cart is not an order, and its prices are never used.
- An item the inventory does not know: the AI asks which shoe is meant.

Meta lists the app's catalogue as "not supported" for the Cloud API on numbers that also run in the phone app. So it may send such a message without the item. The AI then answers as it did before.

Tests: `server/test/wa-catalogue.test.js`.
