# GOLD TRACK
Base de site público de rastreamento com Node.js, Supabase, mapa OpenStreetMap/Leaflet, histórico por eventos e compartilhamento GPS voluntário.

## Configurar no GitHub Codespaces (Chrome do celular)
1. Envie o conteúdo deste ZIP à raiz do repositório `gold-track`.
2. Abra Code > Codespaces > Create codespace on main.
3. Terminal > New Terminal e execute `npm install` e `cp .env.example .env`.
4. Crie um projeto no Supabase. Em SQL Editor, execute todo `sql/schema.sql`.
5. Em Project Settings > API, copie Project URL e service_role key. Coloque somente no `.env` do servidor: `SUPABASE_URL=...`, `SUPABASE_SERVICE_ROLE_KEY=...`, `TRACKING_WEBHOOK_SECRET=uma-chave-aleatória-grande`, `PUBLIC_BASE_URL=https://seu-endereco-publico`.
6. Nunca envie `.env` nem service_role key ao GitHub. O `.gitignore` exclui `.env`.
7. Execute `npm start`; abra a porta 3000 em Ports > Open in Browser. GPS do navegador exige HTTPS e permissão.

## Dados reais
O código não consulta sozinho qualquer encomenda da Shopee ou Mercado Livre. O endpoint `POST /api/integrations/events` aceita eventos enviados por integração autorizada, com cabeçalho `x-webhook-secret` igual a `TRACKING_WEBHOOK_SECRET`. Corpo JSON exemplo: `{ "tracking_code":"BR123456789XX", "carrier":"Transportadora", "status":"Em trânsito", "description":"Objeto encaminhado", "location":"Unidade logística — cidade/UF", "event_time":"2026-12-03T12:30:00-03:00", "latitude":null, "longitude":null }`. Credenciais/API oficial precisam ser obtidas junto aos provedores; não existe GPS universal obtido só pelo código.

GPS é compartilhado voluntariamente pela pessoa que abre o link e autoriza o navegador; a página precisa ficar aberta. Não use localização sem consentimento. Antes de produção pública, implemente expiração/revogação de links GPS, proteção contra abuso, política de privacidade e revisão de segurança. Os limites dos planos gratuitos podem mudar.
