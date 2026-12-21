import { api } from 'sdk';
import { getSetting } from './settings.js';

export async function getAdminIds() {
  const ids = await getSetting('admin_ids', []);
  return Array.isArray(ids) ? ids : [];
}

export async function isAdmin(tgId) {
  if (tgId == null) return false;
  const ids = await getAdminIds();
  return ids.includes(tgId);
}

export async function notifyAdmins(text, replyMarkup) {
  const ids = await getAdminIds();
  for (const id of ids) {
    try {
      await api.sendMessage({ chat_id: id, text, reply_markup: replyMarkup });
    } catch (e) {
      console.warn('notifyAdmins failed', { chatId: id, error: e.message });
    }
  }
}
