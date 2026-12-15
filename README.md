# Nosso Cofre

Painel financeiro responsivo para importar faturas, acompanhar gastos e planejar o mês. Funciona no navegador do computador ou celular, com modo escuro por padrão.

## Criar sua própria instalação

1. Faça um fork deste repositório ou importe uma cópia para sua conta no GitHub.
2. Abra o repositório no Codex, com o plugin **Sites** disponível.
3. Envie o pedido abaixo. Ele cria um Site novo e privado; não é preciso copiar a configuração de outra instalação.

```text
Use este repositório para criar e publicar uma NOVA instalação privada do Nosso Cofre com o plugin Sites.

Leia as instruções do Sites. Registre um novo Site e configure sua própria identidade de hospedagem em .openai/hosting.json, sem reutilizar project_id, banco, bucket ou credenciais de outra instalação. Preserve os bindings D1 DB e R2 BUCKET e aplique as migrações Drizzle existentes em drizzle/. Este projeto gera um Worker em dist/server/index.js; não o publique como site apenas estático.

Use Node.js 24, instale com npm ci, execute npm test e npm run build e publique para acesso privado. Verifique o acesso autenticado, os bindings e a gravação/leitura no banco do novo Site. Entregue a URL publicada.

Prepare a configuração opcional da Pluggy conforme docs/PLUGGY.md: gere uma chave de criptografia exclusiva e configure-a como PLUGGY_ENCRYPTION_KEY pelos recursos nativos de segredos do Sites. Peça que eu entre no novo Site e informe Client ID, Client Secret e Item IDs na interface Bancos do próprio Site. Não coloque credenciais no chat, no código, no manifesto ou em commits. Não crie agendamentos sem um pedido meu.
```

O código pode estar em um repositório público e o Site continuar privado. Os registros da instalação ficam no **D1**; arquivos de apoio e prévias usam **R2**. Esse armazenamento pertence ao Site, não ao histórico de conversas do ChatGPT. Disponibilidade, limites e cobrança dependem dos serviços e planos utilizados.

## Usar o painel

- **Importar faturas:** envie o CSV do Nubank, confira cartão e datas e escolha criar uma fatura ou atualizar uma existente. Faturas antigas ficam no histórico. Períodos podem se sobrepor; os lançamentos continuam pertencendo à fatura importada.
- **Meta do mês:** defina a meta conjunta na Visão geral. Selecione **Todos** para ver o saldo e o limite diário do conjunto dos cartões; selecione um cartão para acompanhar sua fatura.
- **Virada da fatura:** a seleção automática considera fechamento no dia 14 e passa à próxima referência no dia 15, quando houver faturas recebidas. Meses escolhidos no histórico ficam selecionados. O orçamento do salário continua no mês do calendário.
- **Fora da meta:** marque a opção em uma compra para desconsiderá-la na meta, na média e no limite diário. O valor continua na fatura e no orçamento mensal, e entra uma única vez na estimativa. A marcação fica salva e é mantida ao atualizar a fatura; estornos podem ser marcados separadamente.
- **Calendário:** consulte os gastos recebidos e o disponível para novas compras. O plano ajusta os próximos dias conforme os gastos e os fechamentos. Sem datas confirmadas ou com dados incompletos, alguns limites ficam indisponíveis.
- **Estimativa:** ative **Visualizar estimativa de gasto** para acompanhar a projeção. É uma estimativa baseada nos dados recebidos, não uma previsão garantida.
- **Orçamento mensal:** registre salário e contas extras. Use os filtros de lançamentos e exporte os resultados quando precisar.

A conexão bancária é opcional: [configurar Pluggy](docs/PLUGGY.md). A importação por CSV funciona sem ela.

## Desenvolvimento local

Requer **Node.js 24** e npm.

```sh
npm ci
npm run build
npm run dev
```

Abra `http://localhost:4173`. A prévia usa dados **sintéticos**, SQLite e armazenamento de arquivos em memória. Não acessa bancos reais nem dados de produção; as alterações locais desaparecem ao reiniciar. Após editar os arquivos, execute o build novamente.

```sh
npm test
```

O build gera `dist/`. As migrações versionadas ficam em `drizzle/`; alterações futuras de esquema devem acrescentar migrações, preservando as já aplicadas. Segredos e arquivos locais de ambiente não devem entrar no Git.

## Privacidade do repositório

O repositório contém código e exemplos fictícios. Cada instalação deve criar seu próprio Site, banco e segredos. Não envie faturas, backups, arquivos de ambiente ou dados bancários para o GitHub.
