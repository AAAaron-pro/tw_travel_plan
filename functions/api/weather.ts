import { createWorkerHandler } from '../../services/proxy-worker/index';
import type { ProxyWorkerEnv } from '../../services/proxy-worker/types';

const worker = createWorkerHandler();

/** 網站自己的 /api/weather，隨 Pages 一起部署；需要 CACHE_KV 綁定和 CWA_API_KEY 密鑰 */
export const onRequest = (context: { request: Request; env: ProxyWorkerEnv }) =>
  worker.fetch(context.request, context.env);
