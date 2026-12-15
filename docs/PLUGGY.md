# Conexão bancária com Pluggy

A integração importa cartões de crédito e faturas disponíveis nas suas conexões Pluggy. O uso por CSV continua disponível. Você precisa da sua própria aplicação e de conexões autorizadas na Pluggy; disponibilidade e custos dependem do seu plano e dos bancos.

## Configurar pelo Codex e pelo painel

Primeiro, siga o pedido de instalação do [README](../README.md). O novo Site deve estar **privado**, com login funcionando, migrações aplicadas e bindings `DB` e `BUCKET` próprios.

1. Peça ao Codex para configurar uma `PLUGGY_ENCRYPTION_KEY` exclusiva nos segredos do Site. Ela deve ter **64 caracteres hexadecimais**, gerados aleatoriamente, equivalentes a 32 bytes.
2. Entre no Site com sua conta ChatGPT. Na sua aplicação Pluggy, autorize as conexões bancárias e obtenha **Client ID**, **Client Secret** e de **1 a 5 Item IDs**.
3. No painel, abra **Bancos**, preencha as credenciais e informe um Item ID por linha. Clique em **Salvar conexão**. Digite o segredo no próprio Site, não no chat ou no código. A configuração é salva no D1 do usuário; o Client Secret é criptografado com AES-GCM. Esse fluxo não exige `PLUGGY_OWNER_USER_ID`.
4. Clique em **Revisar faturas**. Confira cartão, destino, período e avisos. Vincule à fatura existente quando for uma atualização ou crie uma nova. Confirme o fechamento quando ele não vier do banco.
5. Clique em **Importar selecionadas**. Depois, use **Atualizar cartões** para atualizar os vínculos aprovados. Novas faturas ou casos ambíguos podem exigir outra revisão.

A opção **Atualizar automaticamente as faturas vinculadas** permite aplicar esses vínculos durante uma sincronização; ela não cria um agendamento diário por conta própria. A revisão protege contra a substituição silenciosa de ajustes que não puderam ser conciliados.

## Quais identificadores usar

- **Item ID:** identifica uma conexão bancária autorizada na Pluggy. É o valor pedido em **Itens conectados**. Se o Meu Pluggy fornecer um link de consentimento, conclua a autorização e obtenha o Item ID resultante da conexão na aplicação/API.
- **Connector ID:** identifica a instituição ou conector; não substitui o Item ID. Um link de consentimento completo também não substitui esse identificador na configuração por ambiente.
- **Account ID da Pluggy:** identifica um cartão ou conta dentro de um item. O sistema o descobre ao consultar a conexão; não o coloque na lista de Item IDs.
- **`accountId` de `/api/data`:** identifica o usuário autenticado **neste Site**. É usado em `PLUGGY_OWNER_USER_ID`. Não é o Account ID da Pluggy, nome do GitHub ou e-mail. Um Site novo tem sua própria identidade.

## Configuração avançada por ambiente

Use as configurações nativas de ambiente/segredos do Sites. Não coloque valores em `.openai/hosting.json`, arquivos JavaScript, mensagens de chat ou commits.

| Variável | Valor e finalidade |
| --- | --- |
| `PLUGGY_ENCRYPTION_KEY` | Chave aleatória de 64 caracteres hexadecimais. Necessária para salvar o Client Secret criptografado pela interface. |
| `PLUGGY_OWNER_USER_ID` | `accountId` do usuário autenticado no novo Site. Necessário para configuração por ambiente e atualização sem navegador. |
| `PLUGGY_CLIENT_ID` | Client ID da sua aplicação Pluggy, se optar pela configuração por ambiente. |
| `PLUGGY_CLIENT_SECRET` | Client Secret da mesma aplicação, se optar pela configuração por ambiente. |
| `PLUGGY_ITEM_IDS` | Array JSON com 1 a 5 Item IDs distintos, por exemplo `["UUID_DO_ITEM_1", "UUID_DO_ITEM_2"]`. Substitua os exemplos pelos UUIDs reais. |

As três variáveis de credenciais/itens são uma alternativa ao formulário **Bancos**. A configuração salva pela interface utiliza o banco do usuário e o segredo criptografado. Preserve a chave de criptografia: trocar ou perder essa chave exige reconfigurar as credenciais salvas.

Somente se usar credenciais por ambiente ou agendamento, configure o proprietário: após seu login e a primeira configuração em **Bancos**, o Codex pode consultar sua identidade registrada no D1 pelas ferramentas nativas do Sites e cadastrar `PLUGGY_OWNER_USER_ID` sem exibir o identificador. Como alternativa manual, abra `/api/data` autenticado no mesmo Site e use apenas o campo `accountId` da resposta nas configurações nativas do Site; não copie o restante dos dados financeiros. Sem login, essa rota não fornece a identidade.

## Atualizações e agendamento opcional

**Atualizar cartões** consulta o que a Pluggy já recebeu. Uma conexão atualizada pode ainda não conter uma compra recente; a consulta não força uma nova coleta do banco. Confira a data da conexão e o último lançamento recebido. Ausência de lançamentos não comprova gasto zero.

Quando houver pendências, o painel informa **Atualização parcial**. Compras editadas sem correspondência na nova exportação preservam a fatura existente para revisão em **Bancos**. Faturas idênticas são contadas como **sem alterações**, sem criar cópias nem novas versões dos registros.

Para atualizar diariamente com a página fechada, peça ao Codex um agendamento do **Sites**, informando horário e fuso. Faça isso somente após configurar o proprietário e os bindings e testar a gravação/leitura na instalação publicada. O agendamento deve usar o escritor privado `/api/pluggy/automation`, com o acesso de serviço autorizado pelo Sites, sem incluir tokens ou credenciais no texto da tarefa. Verifique os agendamentos existentes para evitar duplicidade e teste a atualização antes de depender dela. Novas faturas que exigem confirmação continuam precisando de revisão.

**Desconectar** remove a configuração de conexão deste Site e mantém as faturas salvas. Para revogar o consentimento bancário, faça isso também no banco ou na Pluggy.
