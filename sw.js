// 최소 서비스 워커: 오프라인 캐시는 하지 않고 최신 배포본을 불러오며, 웹 푸시 수신·클릭·앱 아이콘 배지만 처리한다.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});

function formatScheduleDetailUrl(scope, data) {
  const base = scope || self.location.origin + '/';
  const scheduleId = typeof data?.scheduleId === 'string' ? data.scheduleId.trim() : '';
  const date = typeof data?.date === 'string' ? data.date.trim() : '';

  if (scheduleId || /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const params = new URLSearchParams();
    params.set('from', 'push');
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      params.set('d', date);
    }
    params.set('sheet', '1');
    if (scheduleId) {
      params.set('sid', scheduleId);
    }
    return new URL('#/home?' + params.toString(), base).toString();
  }

  const params = new URLSearchParams();
  params.set('from', 'push');
  return new URL('#/home?' + params.toString(), base).toString();
}

function buildNotificationSpec(rawPayload, scope) {
  const payload = rawPayload && typeof rawPayload === 'object' ? rawPayload : {};
  const type = typeof payload.type === 'string' ? payload.type : '';
  const scheduleId = typeof payload.scheduleId === 'string' ? payload.scheduleId.trim() : '';
  const date = typeof payload.date === 'string' ? payload.date.trim() : '';
  const startTime = typeof payload.startTime === 'string' ? payload.startTime.trim() : '';
  const location = typeof payload.location === 'string' ? payload.location.trim() : '';
  const scheduleTitle = typeof payload.scheduleTitle === 'string'
    ? payload.scheduleTitle.trim()
    : typeof payload.title === 'string' && !payload.body
      ? payload.title.trim()
      : '';

  let title = '문콰이어 알림';
  let body = '';

  if (typeof payload.title === 'string' && typeof payload.body === 'string' && payload.body.trim()) {
    title = payload.title.trim() || title;
    body = payload.body.trim();
  } else if (type === 'mention') {
    const actorName = typeof payload.actorName === 'string' && payload.actorName.trim()
      ? payload.actorName.trim()
      : '단원';
    title = '댓글 멘션';
    body = actorName + ' 님이 댓글에서 나를 언급했어요';
  } else if (type === 'vote_reminder') {
    title = '출석 투표 안내';
    body = [scheduleTitle || '예정된 연습', date, startTime].filter(Boolean).join(' · ') + ' 투표를 남겨 주세요.';
  } else if (type === 'start_reminder') {
    title = '연습 시작 1시간 전';
    body = [scheduleTitle || '연습', startTime, location].filter(Boolean).join(' · ');
  } else if (type === 'schedule_change') {
    title = payload.cancelled ? '일정이 취소되었어요' : '일정이 변경되었어요';
    body = [scheduleTitle || '일정', date, startTime, location].filter(Boolean).join(' · ');
  } else {
    body = '새 알림이 도착했어요.';
  }

  const tag = typeof payload.tag === 'string' && payload.tag.trim()
    ? payload.tag.trim()
    : (type || 'push') + ':' + (scheduleId || 'general');

  const url = formatScheduleDetailUrl(scope, { scheduleId, date });
  const iconUrl = new URL('icon-192.png', scope || self.location.origin + '/').toString();
  const badgeCount = typeof payload.badgeCount === 'number' && payload.badgeCount > 0
    ? Math.floor(payload.badgeCount)
    : 1;

  return {
    title,
    badgeCount,
    options: {
      body,
      icon: iconUrl,
      badge: iconUrl,
      tag,
      renotify: false,
      data: {
        scheduleId,
        date,
        url,
        ack: payload.ack && typeof payload.ack === 'object' ? payload.ack : undefined,
      },
    },
  };
}

function setPushAppBadge(count) {
  if (self.navigator && typeof self.navigator.setAppBadge === 'function') {
    return Promise.resolve(self.navigator.setAppBadge(count)).catch(() => {});
  }
  return Promise.resolve();
}

function clearPushAppBadge() {
  if (self.navigator && typeof self.navigator.clearAppBadge === 'function') {
    return Promise.resolve(self.navigator.clearAppBadge()).catch(() => {});
  }
  return Promise.resolve();
}

function sendPushAck(ack, kind) {
  if (!ack || typeof ack !== 'object') return Promise.resolve();
  if (typeof ack.url !== 'string' || !/^https:\/\//.test(ack.url)) return Promise.resolve();
  if (typeof ack.key !== 'string' || !ack.key) return Promise.resolve();
  if (typeof ack.token !== 'string' || !ack.token) return Promise.resolve();

  if (typeof AbortController !== 'function' || typeof fetch !== 'function') {
    return Promise.resolve();
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  return fetch(ack.url, {
    method: 'POST',
    headers: {
      apikey: ack.key,
      authorization: 'Bearer ' + ack.key,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ p_token: ack.token, p_kind: kind }),
    signal: controller.signal,
  }).catch(() => {}).finally(() => clearTimeout(timeout));
}

self.addEventListener('push', (event) => {
  let rawPayload = {};
  if (event.data) {
    try {
      rawPayload = event.data.json();
    } catch {
      try {
        const text = event.data.text();
        rawPayload = text ? { title: '문콰이어 알림', body: text } : {};
      } catch {
        rawPayload = {};
      }
    }
  }

  const scope = self.registration ? self.registration.scope : self.location.origin + '/';
  const spec = buildNotificationSpec(rawPayload, scope);

  event.waitUntil(
    (async () => {
      try {
        await self.registration.showNotification(spec.title, spec.options);
      } catch {
        return;
      }
      await setPushAppBadge(spec.badgeCount);
      await sendPushAck(spec.options.data.ack, 'received');
    })()
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const scope = self.registration ? self.registration.scope : self.location.origin + '/';
  const data = event.notification && event.notification.data ? event.notification.data : {};
  const targetUrl = typeof data.url === 'string' && data.url
    ? data.url
    : formatScheduleDetailUrl(scope, data);

  event.waitUntil(
    Promise.all([
      sendPushAck(data.ack, 'opened'),
      (async () => {
        await clearPushAppBadge();
        const windowClients = await self.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        });

        const scopeUrl = new URL(scope);
        const matchingClient = windowClients.find((client) => {
          try {
            const clientUrl = new URL(client.url);
            return clientUrl.origin === scopeUrl.origin && clientUrl.pathname.startsWith(scopeUrl.pathname);
          } catch {
            return false;
          }
        });

        if (matchingClient) {
          if (typeof matchingClient.postMessage === 'function') {
            matchingClient.postMessage({
              type: 'PUSH_OPEN_SCHEDULE',
              scheduleId: data.scheduleId || '',
              date: data.date || '',
              url: targetUrl,
            });
          }
          if (typeof matchingClient.focus === 'function') {
            await matchingClient.focus();
          }
          return;
        }

        if (typeof self.clients.openWindow === 'function') {
          await self.clients.openWindow(targetUrl);
        }
      })(),
    ])
  );
});
