export function classifyForward({ origin, channelId }) {
  if (!origin) return null;
  if (origin.type === 'channel' && origin.chat?.id) {
    if (channelId === null) return 'setup';
    if (channelId === origin.chat.id) return 'info';
  }
  return 'news';
}
