# Support Task Access

Agents keep role `agent` and get modules:
- CHATS (default)
- KNOWLEDGE
- OFFLINE
- DOCUMENTS
- SETTINGS (admin only recommended)
- AGENTS (admin only)

Admins have all modules at MANAGE.

Store on user row: `modules` TEXT/JSON e.g. `{"CHATS":"MANAGE","KNOWLEDGE":"VIEW"}`.

In routes:
```js
const { requireModule } = require('../utils/task-access');
if (!requireModule(req.user, 'KNOWLEDGE', 'MANAGE', res)) return;
```
