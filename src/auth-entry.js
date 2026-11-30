// Empacotado com esbuild em /auth.js (npm run bundle). Expõe o cliente Neon Auth para o app.
// O login passa por /api/auth no próprio domínio (rewrite em vercel.json), para os cookies
// de sessão serem do mesmo site e funcionarem também no Safari/iPhone.
import { createAuthClient } from '@neondatabase/auth';

export const auth = createAuthClient(location.origin + '/api/auth');
