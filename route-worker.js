'use strict';
// Off-main-thread local road-network routing worker.
self.window = self;
const v = new URL(self.location.href).searchParams.get('v') || '';
const q = v ? '?v=' + encodeURIComponent(v) : '';
importScripts('atlas.js' + q, 'points.js' + q, 'routing.js' + q, 'local.js' + q);

const check = JingRouting.index(self.JING_POINTS.points);
let activeCtrl = null;

self.onmessage = async (e) => {
  const msg = e.data || {};
  if (msg.type === 'cancel') {
    activeCtrl?.abort();
    return;
  }
  if (msg.type !== 'search') return;
  activeCtrl?.abort();
  const ctrl = activeCtrl = new AbortController();
  try {
    const ans = await LocalDrive.search(
      self.JING_ROADS,
      msg.a,
      msg.b,
      check,
      ctrl.signal,
      (text) => self.postMessage({ id: msg.id, type: 'progress', text }),
      msg.exact || [false, false]
    );
    if (!ctrl.signal.aborted) {
      self.postMessage({ id: msg.id, type: 'result', ans });
    }
  } catch (err) {
    if (!ctrl.signal.aborted) {
      self.postMessage({ id: msg.id, type: 'error', message: err?.message || String(err) });
    }
  } finally {
    if (activeCtrl === ctrl) activeCtrl = null;
  }
};
