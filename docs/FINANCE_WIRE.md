# Support → Finance

Optional: book call-back fees or ops costs.

```
HAMA_FINANCE_URL=...
HAMA_FINANCE_KEY_ID=...
HAMA_FINANCE_SECRET=...
```

```js
const { notifySupportExpense } = require("./src/lib/hama-finance");
await notifySupportExpense(ticketId, amount, "Support fee");
```
