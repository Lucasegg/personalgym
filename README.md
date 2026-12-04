# PersonalGym · Ficha de Treino

App web para orientar treinos de academia, instalável no celular e funcionando offline.

- **Objetivos:** sair do sedentarismo, ganhar massa, definir, ganhar força e ganhar resistência.
- **Questionário inicial** após o cadastro: situação (começando, ativo, parado e há quanto tempo), experiência, objetivo, dias e dados opcionais. Define a fase: adaptação inicial (iniciante), readaptação (parado) ou nenhuma (ativo).
- **Volta após pausa:** fase de readaptação (2–4 semanas) com volume de ~50% subindo e esforço longe da falha.
- **Ciclo:** blocos de 4 semanas com progressão e 1 semana de recuperação (deload).
- **Divisão automática** pelos dias por semana (corpo inteiro, superiores/inferiores, empurrar/puxar/pernas).
- **Várias academias:** cada exercício é um padrão de movimento com variações de aparelho; cargas de máquinas e polias ficam guardadas por academia.
- **Registro de séries** com sugestão de carga (progressão dupla), timer de descanso e check de prontidão.
- **Progresso:** treinos por semana, carga interna (sRPE), 1RM estimado por exercício, peso corporal e histórico.
- **Fichas adaptativas:** cada ficha tem seu ciclo (readaptação só após pausa, 4 semanas de evolução, deload). Ao mudar o treino, o app usa o acompanhamento (frequência, esforço, cargas) para ajustar dias, volume, faixa de repetições e exercícios.
- **Ilustrações animadas** de cada padrão de movimento e explicação de séries/RIR.
- **Tela inicial:** apresentação do app; o interior só abre após login. Ao sair, volta para a tela inicial e os dados locais daquele usuário são apagados do aparelho.
- **Mudar treino:** liberado ao concluir o bloco indicado; perfil avançado pode mudar a qualquer momento e editar séries/repetições.
- **Páginas institucionais:** perguntas frequentes, LGPD e direitos do titular, termos de uso, política de privacidade e fale com a equipe (mensagens vão para o painel admin); rodapé com copyright.
- **Mensalidade (Mercado Pago):** com a cobrança ligada no painel admin, o acesso custa uma mensalidade (padrão R$ 15, com promoção de entrada de R$ 9,99 nas 3 primeiras mensalidades de cada conta, configurável no painel; mostrada na tela inicial) paga pelo Checkout Pro (Pix, crédito, débito). Cada pagamento libera 30 dias; 7 dias antes de vencer o app mostra "Renovar" (os dias restantes somam). Vencida, a conta fica bloqueada até o novo pagamento e os dados ficam guardados. Cortesias e contas antigas não vencem. O servidor só libera depois de consultar o pagamento na API do Mercado Pago; estorno retira os 30 dias. Variáveis na Vercel: `MERCADOPAGO_ACCESS_TOKEN` (obrigatória) e `MERCADOPAGO_WEBHOOK_SECRET` (opcional).
- **Renovação automática no cartão:** assinatura mensal do Mercado Pago (preapproval). A 1ª cobrança usa o preço promocional; depois das mensalidades promocionais o servidor muda o valor da assinatura para o preço cheio. Cada cobrança aprovada vira um pedido `pago` (30 dias). Com assinatura ativa há 3 dias de tolerância após o vencimento. As cobranças são conferidas na volta do checkout, ao abrir o app (a cada 10 min), pelo webhook (se configurado) e pela tarefa diária. O usuário cancela em Progresso → Conta; excluir a conta cancela antes.
- **Tarefa diária (`/api/cron`, ~7h30 de Brasília, `vercel.json`):** confere assinaturas, avisa mensalidade perto de vencer/vencida (notificação + e-mail) e manda o lembrete de treino. `CRON_SECRET` (opcional; sem ela o endpoint roda no máximo 1 vez a cada 20 h).
- **E-mails de aviso (Resend):** ficam desligados até existirem `RESEND_API_KEY` e `EMAIL_FROM` (ex.: `PersonalGym <avisos@seudominio.com.br>`, domínio verificado no Resend).
- **Notificações (web push):** o usuário liga em Plano → "Notificação nos dias de treino" e escolhe os dias. As chaves VAPID são geradas pelo servidor na primeira vez e guardadas em `ft_settings` (ou use `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`). No iPhone, só com o app adicionado à tela de início; no app Android, via delegação de notificações do TWA.
- **Teste grátis:** conta nova (sem acesso registrado e sem pagamento) entra num teste de 7 dias (configurável no painel: 0 a 30), uma vez só, sem cartão. Ativando durante o teste, os dias restantes somam. A tarefa diária avisa 2–3 dias antes, no fim e 3 dias depois; contas sem teste e sem pagamento recebem um lembrete de ativação.
- **Painel de vendas (admin):** recebido no mês e nos últimos 6 meses, assinantes no cartão, pagantes mês a mês, em teste, conversão do teste, não renovaram, indicações e quem vence em 7 dias.
- **Indique um amigo:** link `/?ref=CODIGO` em Progresso → Conta. Conta nova (até 7 dias, sem pagamento) registra quem indicou; no 1º pagamento do amigo, quem indicou ganha 30 dias (até 12 por ano); estorno desfaz.
- **Exclusão de conta** pelo próprio usuário (LGPD art. 18), apagando conta, sessões, treinos, avaliações e mensagens.
- **Conta:** cadastro, login, recuperação de senha por código no e-mail e sincronização entre aparelhos.
- **Avaliação corporal** (`#corpo`): peso, circunferências e bioimpedância; IMC, cintura/altura, cintura/quadril, % de gordura (bioimpedância ou US Navy), massa magra, FFMI, gasto calórico e proteína, com gráficos de evolução e protocolo de medida.
- **Painel admin** (`#admin`): lista de usuários, promover/remover admin e abrir/fechar novos cadastros.
- **Vídeos:** botão "Ver vídeo" abre a busca da execução no YouTube.
- **Exercícios isométricos e de peso corporal:** prancha por tempo (com cronômetro no cartão) e carga extra opcional; calculadora de anilhas para barra olímpica; histórico das últimas cargas no cartão.
- **Cardio antes e depois da musculação** no treino do dia: cardio longo/intenso antes reduz a carga sugerida nas pernas (interferência aguda), curto e leve conta como aquecimento; gasto estimado pelo Compendium of Physical Activities 2024; entra no resumo do dia e na meta semanal da OMS.
- **Cardio:** check-in com modalidade, distância e intensidade; minutos semanais comparados à meta da OMS.
- **Aquecimento calculado:** rampa de séries leves (≈50%, 70%, 85%) antes dos primeiros exercícios compostos.
- **Remover e adicionar exercícios:** ao tirar um exercício, as séries passam para os que trabalham o mesmo músculo (piso da faixa do objetivo; aviso abaixo de ~4 séries/semana, Iversen 2021); sugestões de inclusão pelos músculos abaixo da faixa, compostos antes dos isolados (Simão 2012); "treino enxuto" com no máximo 4–6 exercícios; tempo estimado de cada treino.
- **Editar treinos salvos** (data, duração, esforço, cargas, repetições); a versão mais recente sincroniza entre aparelhos.
- **Resumo da semana** no Progresso e lembrete da semana passada na segunda e na terça.
- **Ficha para imprimir ou salvar em PDF** (Plano), com colunas para anotar a carga de cada semana.
- **Lembretes no calendário:** arquivo .ics com repetição semanal e alarme para Google Agenda ou Calendário do iPhone.
- **Tema escuro opcional** (menu da conta) e **guia rápido** no primeiro treino.
- **Recordes pessoais:** aviso ao bater a melhor marca (1RM estimado, tempo ou repetições) e lista no Progresso.
- **No treino:** tela fica acesa enquanto há série registrada; vibração e bipe no fim do descanso.
- **Base científica** com referências (ACSM, Schoenfeld, Pelland, Helms/Zourdos, OMS).

## Dados e conta

- Sem conta, tudo fica salvo no aparelho (localStorage) e o app funciona offline.
- Com conta (**Progresso → Conta**), os treinos sincronizam entre aparelhos: login por e-mail e senha no **Neon Auth**, dados no **Neon Postgres** (São Paulo).
- **Progresso → Baixar backup** gera um arquivo JSON que restaura os dados a qualquer momento.

## Estrutura

- `src/app.html` — código-fonte do app.
- `src/auth-entry.js` — cliente Neon Auth, empacotado em `auth.js`.
- `api/_lib/auth.js` — identificação do usuário (JWT ou cookie de sessão), papel de admin e configurações.
- `api/contact.js` — recebe mensagens do Fale com a equipe (limite por IP, campo-isca anti-robô).
- `api/account.js` — exclusão definitiva da conta e dos dados do próprio usuário.
- `api/admin.js` — painel admin (só papel `admin` no Neon Auth).
- `api/sync.js` — função da Vercel: confere o JWT do Neon Auth e lê/grava `ft_state` e `ft_logs` do próprio usuário.
- `api/authproxy.js` — proxy do Neon Auth no mesmo domínio (cookies first-party, funciona no Safari); `vercel.json` reescreve `/api/auth/*` para ele.
- `vercel.json` — funções na região `gru1` (São Paulo).
- Variáveis na Vercel: `DATABASE_URL`, `NEON_AUTH_JWKS_URL`, `NEON_AUTH_BASE_URL`.
- `npm run bundle` — regera `index.html`, `sw.js`, manifest e `auth.js`.
- `build.py` — gera `index.html` (PWA) na raiz a partir do fonte.
- `index.html`, `manifest.webmanifest`, `sw.js`, ícones — site estático publicado na Vercel.

## Testes

`npm test` roda os testes de ponta a ponta (Playwright) com um servidor simulado e com o cliente de login real. O GitHub Actions roda a cada push (`.github/workflows/testes.yml`).

## Site

- Endereço: https://personalgym-app.vercel.app (os endereços antigos redirecionam).
- Fontes Inter e Barlow Condensed hospedadas em `fonts/` (licença SIL OFL), sem chamadas ao Google.
- Cabeçalhos de segurança em `vercel.json` (CSP, X-Frame-Options, Referrer-Policy, Permissions-Policy); os testes aplicam os mesmos cabeçalhos.
- Prévia para redes sociais: `og.png`.

## Testes do servidor

`tests/server.mjs` testa as funções da API (sincronização, admin, contato, limite de login, exclusão de conta) contra a ramificação Neon **ci-testes**, criada só com a estrutura (sem dados reais). Usa o segredo `CI_DATABASE_URL` do GitHub (usuário `ft_ci`, que só existe nessa ramificação) e a função `ft_ci_reset()` para preparar usuários de teste. Sem o segredo, o passo é pulado. Se o esquema do banco mudar, recrie a ramificação a partir da main.

## Segurança do login

O proxy `api/authproxy.js` limita tentativas por IP e por e-mail (registradas com hash em `ft_auth_attempts`): login 8 falhas por e-mail ou 20 por IP em 15 min; cadastro e códigos por e-mail 5 por hora. Em caso de erro no banco, o login segue liberado.

## Acessibilidade

Os testes rodam o axe-core nas telas principais e falham se houver problema grave ou crítico. Há link "Pular para o conteúdo", foco visível e aviso de fim de descanso para leitores de tela.

## Segurança do banco

As funções usam o usuário restrito `ft_app`: leitura e escrita só nas tabelas `ft_*`, leitura de `neon_auth.user`/`session`, e duas funções `SECURITY DEFINER` (`ft_set_role`, `ft_delete_user`) para trocar papel de admin e excluir a própria conta. Snapshot automático diário com retenção de 7 dias.

Não substitui avaliação médica ou de um profissional de educação física presencial.
