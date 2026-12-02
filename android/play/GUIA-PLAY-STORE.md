# PersonalGym no Google Play: passo a passo

O app Android é uma Trusted Web Activity: abre o site em tela cheia, sem barra do navegador. Atualizações do site chegam ao app na hora, sem enviar versão nova para a loja.

- **Pacote:** `io.github.lucasegg.personalgym` (não pode mudar depois de publicado)
- **Pacote para enviar (AAB):** GitHub → Actions → "Android (Google Play)" → última execução → Artifacts
- **Imagens da loja:** esta pasta (`icone-512.png`, `banner-1024x500.png`, `tela-*.png`)

## 1. Guardar a chave de upload no GitHub (uma vez)

Em github.com/Lucasegg/personalgym → Settings → Secrets and variables → Actions → New repository secret:

| Nome | Valor |
|---|---|
| `ANDROID_KEYSTORE_B64` | conteúdo do arquivo `ANDROID_KEYSTORE_B64.txt` |
| `ANDROID_KEYSTORE_PASSWORD` | a senha do arquivo `LEIA-senha.txt` |

Depois: Actions → "Android (Google Play)" → Run workflow. O AAB sai assinado.
Guarde também o arquivo `personalgym-upload.jks` e a senha num lugar seguro (Google Drive, gerenciador de senhas). Se perder, dá para pedir ao Google uma chave nova (Play App Signing), mas demora alguns dias.

## 2. Conta de desenvolvedor

1. https://play.google.com/console → criar conta **pessoal** (taxa única de US$ 25).
2. Verificação de identidade (documento) e do celular. Leva de algumas horas a alguns dias.
3. Contas pessoais novas precisam de um **teste fechado com pelo menos 12 testadores por 14 dias seguidos** antes de liberar a produção.

## 3. Criar o app

Play Console → Criar app:
- Nome: **PersonalGym: Ficha de Treino** · Idioma: Português (Brasil) · App · Gratuito
- Aceitar as declarações.

## 4. Ficha da loja (Crescimento → Página na loja principal)

**Nome (até 30):** PersonalGym: Ficha de Treino

**Descrição curta (até 80):** Ficha de treino para academia, ajustada ao seu objetivo e à sua evolução.

**Descrição completa:**

> O PersonalGym é seu personal de bolso para a academia. Ele monta a ficha de treino para o seu objetivo (ganhar massa, definir, ganhar força, ganhar resistência ou sair do sedentarismo) e para os dias que você tem na semana.
>
> • Ficha completa: exercícios, séries, repetições, descanso e esforço (RIR), com ilustração animada e vídeo de execução.
> • Qualquer academia: cada exercício tem variações de aparelho, e as cargas de máquinas ficam guardadas por academia. Ideal para quem treina com TotalPass ou Gympass.
> • Volta depois de uma pausa: fase de readaptação com volume reduzido só quando você precisa.
> • Cargas sugeridas: o app lembra o que você fez e diz quando subir a carga.
> • Ciclos e nova ficha: blocos de 4 semanas com semana de recuperação; na hora certa o app monta a próxima ficha com base no seu acompanhamento.
> • Personalize: remova ou adicione exercícios e o app redistribui as séries para manter o volume certo para cada músculo.
> • Cardio antes e depois do treino, com efeito nas cargas do dia.
> • Avaliação corporal: peso, medidas e bioimpedância, com IMC, % de gordura, massa magra e gráficos.
> • Check-in do dia, calendário, recordes pessoais e resumo da semana.
> • Funciona offline e sincroniza entre celular e computador.
>
> As regras do app seguem diretrizes do ACSM e da OMS e meta-análises de treinamento de força. Não substitui avaliação médica nem acompanhamento presencial.
>
> É preciso ter uma conta ativa para usar o app.

**Imagens:** ícone `icone-512.png`, recurso gráfico `banner-1024x500.png`, capturas do telefone `tela-1` a `tela-5`.

**Categoria:** Saúde e fitness · **E-mail de contato:** o seu · **Site:** https://personalgym-app.vercel.app

## 5. Conteúdo do app (Política → Conteúdo do app)

- **Política de privacidade:** https://personalgym-app.vercel.app/#privacidade
- **Acesso ao app:** "Todas ou algumas funcionalidades são restritas" → informe e-mail e senha de uma conta de teste **com cortesia** (crie a conta e dê cortesia no painel admin).
- **Anúncios:** não contém anúncios.
- **Classificação de conteúdo:** questionário → categoria "Utilitário/Produtividade/Outros"; responda "não" para violência, sexo etc.
- **Público-alvo:** 18 anos ou mais.
- **Apps de saúde:** declare "Atividade física e condicionamento"; não é dispositivo médico.
- **Segurança dos dados:**
  - Coleta: Nome e e-mail (conta); Saúde e fitness (treinos, medidas corporais); IDs do app/usuário.
  - Uso: funcionalidade do app e gerenciamento de conta. Não compartilha com terceiros para publicidade.
  - Criptografado em trânsito: sim. O usuário pode pedir exclusão: sim.
- **Exclusão de conta:** URL https://personalgym-app.vercel.app/#lgpd (lá explica como excluir pelo app: Progresso → Conta → Excluir conta).
- **Apps financeiros / governo / notícias:** não se aplica.

## 6. Pagamento e regras do Google Play

O app da loja **não mostra preço, botão nem link de pagamento**: o Google exige o sistema de pagamento dele (com taxa) para vender acesso dentro do app. Quem abre pelo app só entra com uma conta ativa; se a conta não está ativa, vê "Esta conta ainda não está ativa" sem indicar onde pagar. A mensalidade é paga no site.

## 7. Teste fechado (12 testadores, 14 dias)

1. Testar e lançar → Testes → Teste fechado → Criar faixa → Testadores: lista de e-mails (Gmail) de pelo menos 12 pessoas.
2. Criar versão → enviar o **AAB** → Salvar → Revisar → Iniciar lançamento.
3. Envie aos testadores o link de participação. Eles precisam ficar inscritos (e com o app instalado) por 14 dias.
4. Depois disso: Painel → "Solicitar acesso à produção" → responder o questionário → enviar a mesma versão (ou nova) para Produção.

## 8. Depois do primeiro envio: ligar o app ao site (obrigatório)

Play Console → Testar e lançar → Configuração → **Integridade do app** → Assinatura de apps → copie o **SHA-256 do certificado da chave de assinatura do app**. Mande para o Claude: ele entra no `.well-known/assetlinks.json` ao lado da chave de upload. Sem isso, o app instalado pela loja abre com a barra do navegador no topo.

## Versões novas

Mudanças no site não precisam de versão nova. Só mexa no app Android para trocar ícone, nome ou configurações: cada push em `android/` gera um AAB com número de versão maior; envie em Testar e lançar → Produção → Criar versão.
