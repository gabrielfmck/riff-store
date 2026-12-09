# Riff Store: Merch & Vinis de Rock

Loja virtual fictícia desenvolvida para **Programação para Web I** — FACOM/UFU, campus Monte Carmelo, **2026/2**, Prof. Adriano Mendonça Rocha.

**Integrantes:** Gabriel Fernandes, Rafael Lemos e Nicolas Bernardes.

O projeto tem 44 produtos de exemplo (de bandas como Nirvana, Metallica, Slipknot, Bring Me the Horizon, Kiss e Ghost) e funciona como um e-commerce completo: catálogo com filtros e busca, camisetas por tamanho, campanhas, kits, desconto progressivo, cupons, frete por estado, checkout com Pix, boleto ou cartão, acompanhamento do pedido, favoritos, avaliações, contato e um painel administrativo com relatórios. Pagamentos, entregas e envio de e-mail são simulados.

O login e o cadastro compartilham uma tela com apresentação da loja e formulários organizados para desktop e celular. A página de contato reúne as perguntas frequentes sobre a loja, pedidos, frete, pagamentos, tamanhos e cuidados com os discos.

O layout é responsivo e foi conferido de 280 px (celulares dobráveis) a 1920 px, inclusive com o celular deitado, na loja, na área do cliente e no painel.

## Operações CRUD

Todas as operações gravam no MySQL e aparecem na loja na hora. No painel (`admin.html`, perfil de administrador):

| Cadastro | Create | Read (consulta e busca) | Update | Delete |
| --- | --- | --- | --- | --- |
| **Produtos** | Novo produto, com envio de foto do computador, ou **duplicar** um existente (a cópia nasce inativa e sem estoque) | Tabela com busca por nome ou banda e filtros | Edição completa e ajuste rápido de estoque na tabela | Exclui; se o produto já tem vendas, só desativa para manter o histórico |
| **Categorias** | Nova categoria (nome, endereço, ícone e foto), que entra no fim do menu | Tabela com a quantidade de produtos | Edição e ordem do menu pelas setas ↑ ↓ | Só categorias sem produtos |
| **Cupons** | Novo cupom com regras | Tabela com usos e total de desconto | Edição e ativar/desativar | Exclui; se já foi usado, só desativa |
| **Banners, anúncios, campanhas, kits e regras progressivas** | Novo cadastro | Tabelas no painel | Edição e ativar/desativar | Exclusão |
| **Pedidos** | Feitos pelo cliente no checkout | Lista com filtro por status | Mudança de status (gera o rastreio ao enviar) e correção do endereço de entrega antes do envio | Cancelamento antes do envio, pelo cliente ou pelo painel (estoque, cupom e cashback voltam) |
| **Usuários** | Cadastro pelo próprio cliente ou pelo painel (cliente ou administrador, com senha) | Tabela com pedidos e total gasto | Edição de nome, e-mail, telefone, CPF, perfil e senha; bloquear e desbloquear | Exclui clientes sem pedidos; quem já comprou é só bloqueado, e administradores não são excluídos |
| **Avaliações** | Feitas pelo cliente que comprou o produto | Página do produto e tabela no painel | O cliente edita a própria; o painel mostra ou oculta na loja | Pelo cliente (a própria) ou pelo painel |
| **Newsletter** | Inscrição pelo rodapé da loja | Tabela no painel com busca e exportação CSV | – | Descadastro pelo painel |
| **Mensagens do contato** | Enviadas pelo formulário da loja | Lista no painel; o cliente vê as suas em "Minha conta" | Marcar como lida, responder (a resposta aparece na conta do cliente) | Exclusão |

Na área do cliente (`conta.html`): cadastro da conta, **endereços** (cadastrar, listar, editar, definir padrão e excluir), dados pessoais e senha, favoritos, avaliações de produtos comprados (criar, editar e excluir), mensagens do Fale conosco com as respostas da loja e **exclusão da própria conta** (com a senha; quem tem pedidos concluídos tem os dados pessoais apagados e os pedidos ficam no histórico; com pedido em andamento, a exclusão espera).

As exclusões pedem confirmação numa janela própria da loja, e o servidor valida todos os campos de novo (a validação do navegador pode ser burlada), devolvendo o erro de cada campo para o formulário destacar.

As listas do painel têm **busca e filtros** (produtos, pedidos, usuários, avaliações, mensagens e newsletter) e **paginação** de 20 itens. Pedidos, a lista que mais cresce, são filtrados e paginados no servidor (`LIMIT`/`OFFSET`); as demais, no navegador. Produtos, avaliações e mensagens aceitam **ações em lote**: marque as linhas e escolha ativar/desativar, mostrar/ocultar, marcar como lidas ou excluir. A ação vai numa requisição só (`POST /api/admin/lote`), executada numa transação, com as mesmas regras das ações individuais.

**Histórico de alterações:** a aba *Histórico* do painel mostra tudo o que foi criado, editado ou excluído, com quem fez, quando, o item e a mensagem de resultado, com busca, filtro por tipo e paginação no servidor. O registro é automático: um middleware só ([registro.js](src/utils/registro.js)), instalado nas rotas `/api/admin`, anota cada alteração que deu certo. Assim nenhuma rota precisa lembrar de registrar, e o corpo da requisição (que pode ter senhas) nunca é gravado. Registros com mais de um ano são apagados quando o servidor inicia.

## Organização do projeto

```text
riff-store/
├── public/                       # Arquivos entregues ao navegador
│   ├── *.html                    # Páginas da loja
│   ├── css/                      # Estilos e declaração das fontes
│   ├── js/
│   │   ├── compartilhado/        # Código utilizado em várias páginas
│   │   │   └── app.js            # API, cabeçalho, rodapé, carrinho e utilitários
│   │   └── paginas/              # Um controlador para cada página interativa
│   ├── img/                      # Fotos, logos e ícones (créditos em img/CREDITOS.md)
│   │   └── enviadas/             # Fotos enviadas pelo painel (criada no uso, fora do Git)
│   ├── robots.txt                # Páginas que os buscadores não devem indexar
│   └── vendor/                   # Bibliotecas e fontes locais, com suas licenças
├── src/                          # Código executado pelo servidor
│   ├── banco/                    # Conexão, mensagens de erro e compatibilidade
│   ├── rotas/                    # Autenticação, produtos, pedidos, admin e site
│   ├── middlewares/              # Controle de acesso, limites de tentativas e fotos em WebP
│   └── utils/                    # Preços, promoções, cupons, pagamentos, CSV, validação e histórico do painel
├── database/
│   ├── riff_store.sql            # Estrutura e dados iniciais do MySQL
│   └── init.js                   # Importa esse SQL pelo comando db:init
├── scripts/verificar.js          # Confere as rotas principais com o servidor rodando
├── testes/                       # Testes automatizados das regras de src/utils/ (npm test)
├── docs/melhorias.md             # Registro das melhorias feitas em cada fase
├── .env.example                  # Modelo das configurações do servidor
├── server.js                     # Entrada do Express: sessão, API e páginas
└── package.json                  # Comandos e dependências do servidor
```

As imagens, as fontes e as bibliotecas do navegador já estão incluídas. A execução do projeto utiliza esses arquivos prontos, sem etapas de geração de mídia ou de dados.

## Por onde começar a ler o código

1. **Página e aparência:** [public/index.html](public/index.html) e [public/css/style.css](public/css/style.css) mostram o HTML e os estilos da loja.
2. **Interação da página:** [home.js](public/js/paginas/home.js) controla a página inicial. Os demais controladores estão em `public/js/paginas/`.
3. **Código compartilhado:** [app.js](public/js/compartilhado/app.js) monta o cabeçalho e o rodapé, mantém o carrinho e oferece `RS.api()` para solicitar dados.
4. **API e regras:** [server.js](server.js) registra as rotas de `src/rotas/`. Elas validam as solicitações e consultam o banco com [conexao.js](src/banco/conexao.js).
5. **Banco:** [riff_store.sql](database/riff_store.sql) apresenta as tabelas, os relacionamentos e os dados de exemplo.

O fluxo é **HTML → controlador da página → RS.api() → rota Express → MySQL → resposta JSON → atualização da página**. Preços, descontos, frete e estoque são sempre calculados no servidor; o navegador apenas exibe os valores.

Os comentários em português explicam as responsabilidades dos módulos e as decisões principais: tratamento dos eventos, validação, requisições assíncronas, uso da sessão, consultas parametrizadas e transações de pedidos. As bibliotecas de `public/vendor/` são dependências prontas; o código da loja está em `public/js/` e `src/`.

## Tecnologias

| Área | Tecnologias |
| --- | --- |
| Interface | HTML5, CSS3, JavaScript, jQuery, Bootstrap e Bootstrap Icons |
| Servidor | Node.js, Express, express-session, bcryptjs, helmet, express-rate-limit e compression |
| Banco | MySQL ou MariaDB, acessado pelo mysql2 |
| Configuração | dotenv, com variáveis no arquivo `.env` |

As bibliotecas da interface ficam em `public/vendor/`, incluindo o `qrcode-generator` (licença MIT), que desenha o QR Code do Pix. O `npm install` instala as dependências do servidor.

## Executar com Node.js e MySQL

É necessário ter **Node.js 20 ou superior**, npm e **MySQL 8 ou MariaDB compatível**. No Windows, o MySQL/MariaDB pode ser iniciado pelo painel do XAMPP.

Na pasta que contém `package.json`, execute:

```powershell
npm install
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

Configure o `.env` conforme sua instalação:

| Variável | Exemplo | Finalidade |
| --- | --- | --- |
| `PORT` | `3000` | Porta HTTP da loja |
| `DB_HOST` | `127.0.0.1` | Endereço do MySQL |
| `DB_PORT` | `3306` | Porta do MySQL |
| `DB_USER` | `root` | Usuário do banco |
| `DB_PASSWORD` | Vazio no XAMPP padrão | Senha do banco |
| `DB_NAME` | `riff_store` | Nome do banco |
| `SESSION_SECRET` | Um texto longo e aleatório | Chave para assinar o cookie de sessão |
| `SITE_URL` | Opcional, ex.: `https://loja.exemplo.com` | Endereço público usado nos links de compartilhamento (Open Graph e JSON-LD) |

Para criar um segredo de sessão, copie o resultado deste comando para `SESSION_SECRET`:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

O `.env` é uma configuração local e fica fora do Git. O `.env.example` é o modelo compartilhado.

Inicie o **MySQL** no XAMPP. Na primeira instalação, crie o banco:

```powershell
npm run db:init
```

**Atenção:** `db:init` apaga e recria as tabelas do banco indicado em `DB_NAME`. Use-o somente para instalar ou restaurar os dados de demonstração. Ele não é necessário para iniciar a loja em um banco já configurado.

O comando importa [database/riff_store.sql](database/riff_store.sql), ajustando o nome do banco conforme o `.env`. Também é possível importar esse arquivo pelo phpMyAdmin; nessa alternativa, o nome usado é `riff_store`.

Depois, inicie o site:

```powershell
npm run dev
```

Abra **[http://localhost:3000](http://localhost:3000)**. Para iniciar sem reinicialização automática, use `npm start`.

O servidor verifica a conexão antes de anunciar o endereço. [atualizar.js](src/banco/atualizar.js) mantém a compatibilidade com bancos de versões anteriores, acrescentando campos ausentes e atualizando imagens antigas sem recriar os registros. O arquivo `imagens-legadas.json` é usado apenas nessa atualização.

## Contas de demonstração

| Perfil | E-mail | Senha |
| --- | --- | --- |
| Administrador | `admin@riffstore.com` | `admin123` |
| Cliente | `cliente@riffstore.com` | `cliente123` (CPF de teste 529.982.247-25, dois endereços salvos e três favoritos) |

Os dados iniciais incluem 46 pedidos dos últimos 60 dias, de 10 clientes fictícios, para que os "mais vendidos" e os relatórios tenham histórico. Os clientes acrescentados (por exemplo, `beatriz@email.com`) também usam a senha `cliente123`.

## Páginas e seus controladores

Os HTML ficam em `public/`; os controladores abaixo ficam em `public/js/paginas/`.

| Página | HTML | JavaScript específico |
| --- | --- | --- |
| Início | `index.html` | `home.js` |
| Catálogo | `produtos.html` | `produtos.js` |
| Detalhes, galeria, tamanhos e faixas do produto | `produto.html` | `produto.js` |
| Carrinho | `carrinho.html` | `carrinho.js` |
| Finalização do pedido | `checkout.html` | `checkout.js` |
| Confirmação e pagamento do pedido | `pedido-confirmado.html` | `pedido-confirmado.js` |
| Favoritos | `favoritos.html` | `favoritos.js` |
| Página de campanha (ex.: Black Friday) | `campanha.html?slug=…` | `campanha.js` |
| Rastrear pedido (sem login) | `rastrear.html` | `rastrear.js` |
| Trocas, privacidade, termos e entrega | `trocas.html`, `privacidade.html`, `termos.html` e `entrega.html` | Apenas código compartilhado (`entrega.js` mostra o valor do frete grátis) |
| Login e cadastro | `login.html` | `login.js` |
| Minha conta (pedidos, dados, endereços, favoritos e senha) | `conta.html#pedidos` e demais abas | `conta.js` |
| Contato e FAQ | `contato.html` | `contato.js` |
| Painel administrativo | `admin.html` | `admin.js` |
| Recuperação de senha | `recuperar-senha.html` | `recuperar-senha.js` |
| Sobre | `sobre.html` | `sobre.js` |
| Página não encontrada | `404.html` | Apenas código compartilhado |

O menu de bandas e o link de promoções abrem o catálogo com filtros na URL. O checkout e a conta exigem login; o painel exige perfil de administrador.

## Alterar os dados de exemplo

- **Nova instalação:** altere [database/riff_store.sql](database/riff_store.sql).
- **Banco já existente:** utilize o painel administrativo. Mudanças de estrutura também entram em [atualizar.js](src/banco/atualizar.js), que as aplica sem apagar dados ao iniciar o servidor.
- **Imagens:** pelo painel, use **Enviar foto do computador** no cadastro de produto. Para imagens que fazem parte do projeto, adicione os arquivos em `public/img/`, ajuste os caminhos nos dados e registre a origem e a licença em [CREDITOS.md](public/img/CREDITOS.md). Imagens externas (hotlink) não são usadas.
- **Fotos em WebP:** cada `.jpg` de `public/img/fotos/` tem ao lado uma versão `.webp` (até 1600 px, bem menor). O servidor entrega o WebP no mesmo endereço quando o navegador aceita esse formato; os caminhos no banco continuam `.jpg`. Uma foto nova sem a versão WebP funciona normalmente, só fica mais pesada.

## Comandos

| Comando | Função |
| --- | --- |
| `npm run dev` | Inicia o Express e reinicia ao alterar o código. |
| `npm start` | Inicia o Express. |
| `npm run db:init` | Importa o SQL e recria as tabelas com os dados iniciais. |
| `npm test` | Executa os testes de `testes/` (motor de preços, promoções, cupons, pagamentos, cancelamento e cashback) com o executor nativo do Node.js. Não precisa do servidor nem do MySQL. |
| `npm run verificar` | Com o servidor rodando, confere as rotas principais da API e das páginas. |

## Regras e limitações

- **Todos os valores são calculados no servidor** ([precos.js](src/utils/precos.js)). O carrinho e o checkout pedem o cálculo em `POST /api/carrinho/calcular`, e o pedido refaz a mesma conta dentro da transação.
- **Frete por região**, descoberta pelo CEP no próprio servidor, com prazo em dias úteis:

  | Região | Frete | Prazo |
  | --- | --- | --- |
  | MG | R$ 14,90 | 2 a 4 dias |
  | SP, RJ e ES | R$ 19,90 | 3 a 6 dias |
  | Sul e Centro-Oeste | R$ 24,90 | 4 a 8 dias |
  | Nordeste | R$ 29,90 | 6 a 12 dias |
  | Norte | R$ 34,90 | 8 a 15 dias |

  O frete é grátis a partir de **R$ 299,00** em produtos, valor calculado antes dos descontos.
- **Ordem dos descontos:**
  1. preço vigente do item: o menor entre a promoção do produto e a campanha (as duas não se somam);
  2. kits e desconto progressivo;
  3. cupom;
  4. Pix (**5%** sobre os produtos, sem incluir o frete).
- **Campanhas** (painel → **Promoções**): um percentual para toda a loja, uma categoria ou uma banda, entre o início e o fim, com selo nos produtos. Exemplos: **Black Friday 2026** (20% em toda a loja, de 27/11 a 30/11/2026) e **Semana do CD** (15% nos CDs durante a primeira semana após a instalação).
- **Desconto progressivo:** para cada categoria vale a maior faixa alcançada. Exemplo: camisetas com 10% a partir de 2 unidades e 15% a partir de 3. O carrinho avisa quanto falta para a próxima faixa.
- **Kits com preço próprio:** com todos os produtos do kit no carrinho, o conjunto sai pelo preço do kit. As unidades usadas num kit não entram no desconto progressivo. Se uma promoção deixar os itens mais baratos que o kit, o kit não é aplicado. Exemplos: Kit AC/DC Ao Vivo, Kit Noite Pink Floyd e Kit Palco Riff Store.
- **Cartão:** até **6x sem juros**, com parcela mínima de **R$ 30,00**; de 7x a 12x, juros de **2,49% ao mês** (tabela Price).
- O frete grátis, o desconto do Pix e as regras de parcelamento podem ser alterados no painel, em **Configurações → Regras de preço**.
- **Cupons** ficam na tabela `cupons` e são gerenciados no painel. Podem ser percentuais, de valor fixo ou de frete grátis, com pedido mínimo, categoria, período, limite total e limite por cliente. Cupons de exemplo:
  - **ROCK10**: 10% nos produtos, para e-mails inscritos na newsletter, uma vez por cliente (mesma regra de antes);
  - **FRETEROCK**: frete grátis a partir de R$ 150,00;
  - **VINIL20**: R$ 20,00 de desconto em discos de vinil, a partir de R$ 150,00 em produtos, válido por 30 dias depois da instalação;
  - **ROCK2025**: cupom já expirado, para testar a mensagem.
  - Alguns pedidos de exemplo de outros clientes já usaram FRETEROCK e VINIL20, para o relatório de cupons ter dados. A conta de cliente de teste não usou nenhum.
- Um cupom de frete grátis num pedido que já tem frete grátis continua aplicado no carrinho, mas não é gravado nem conta como uso.
- Camisetas nos tamanhos **P, M, G e GG**, com **estoque próprio por tamanho**. Tamanho esgotado aparece riscado, e a compra é limitada ao estoque do tamanho escolhido.
- Selos calculados pelo servidor, nesta ordem: **Novo** (cadastrado há até 30 dias), **-X%** (promoção vigente), **Esgotado**, **Últimas unidades** (até 5 em estoque), **Mais vendido** (entre os 5 com mais unidades vendidas em 90 dias, mínimo de 3), **Edição limitada** (marcado no painel) e **Frete grátis** (preço a partir de R$ 299,00). Os cards mostram até três selos.
- Pix, cartão e boleto são **simulados**; nenhuma cobrança é realizada:
  - **Pix**: QR Code e código copia e cola (formato BR Code, com chave fictícia), válidos por **30 minutos**;
  - **Boleto**: linha digitável de banco fictício, com vencimento em **3 dias úteis**;
  - **Cartão**: Visa, Mastercard, Elo, American Express, Hipercard e Diners. O servidor confere o número (Luhn e bandeira) e a validade, e guarda só a bandeira e os 4 últimos dígitos. O CVV não é enviado ao servidor.
- Pix e boleto ficam **aguardando pagamento**. Na página do pedido, o botão **Simular pagamento** confirma o pagamento. Se o prazo vencer, o pedido é **cancelado automaticamente** e os itens voltam ao estoque; pedidos cancelados não contam como venda.
- **Acompanhamento do pedido:** cada mudança de status fica registrada com data e hora. Ao ser enviado, o pedido recebe um código de rastreio simulado. O cliente acompanha em Minha conta ou em `rastrear.html`, com o número do pedido e o e-mail da compra; essa consulta não mostra endereço nem CPF e tem limite de tentativas.
- **Comprar novamente:** em Meus pedidos, coloca no carrinho os itens que ainda estão disponíveis, com o preço e o estoque de agora.
- **Página inicial:** os banners do carrossel são cadastrados no painel (**Banners**), com período de exibição. Um banner ligado a uma campanha só aparece enquanto ela estiver valendo. Os depoimentos e a nota média vêm das avaliações reais; "Mais vendidos" vem dos pedidos dos últimos 90 dias. O carrossel e a faixa de bandas têm botão de pausa e não andam sozinhos com "reduzir movimento".
- **Black Friday 2026:** banner, selo nos produtos e a página `campanha.html?slug=black-friday` só aparecem de 27/11 a 30/11/2026. Fora desse período, a página informa a data. Para mostrar o tema da campanha em outro dia, mude as datas da campanha no painel (Promoções).
- **Barra de anúncios:** os textos do topo são cadastrados no painel (**Anúncios**), com ícone, link, ordem e período. Eles se alternam a cada 5 segundos, com botões para voltar, avançar e pausar; com "reduzir movimento" ligado no sistema, não trocam sozinhos. Links aceitam páginas da loja, âncoras ou endereços `https`.
- **Busca com sugestões:** a partir de 2 letras, mostra até 6 produtos (foto, nome e preço), bandas e categorias, e leva à página de resultados. Funciona pelo teclado (setas, Enter e Esc).
- **Relatórios do painel** (**Relatórios**): faturamento, pedidos, ticket médio, itens vendidos e descontos de um período; vendas por dia (ou por mês, acima de 62 dias), por categoria e por forma de pagamento; os 10 mais vendidos e o uso de cupons. Pedidos cancelados ficam fora das somas. Cada bloco tem exportação em CSV (UTF-8, separado por `;`, abre direto no Excel), e há uma planilha com todos os pedidos do período.
- **Estoque baixo:** o dashboard lista os produtos ativos com 5 unidades ou menos (no vestuário, por tamanho), e o menu **Produtos** mostra quantos são.
- **Imagens no painel:** os campos de imagem (produto, galeria, categoria, campanha, kit e banner) têm um seletor com as imagens que já estão em `public/img`, com busca e filtro por pasta. No cadastro de produto, **Enviar foto do computador** aceita JPG, PNG ou WebP de até 3 MB: o servidor confere o tipo pelos primeiros bytes do arquivo (não pela extensão), gera o nome e salva em `public/img/enviadas/`. SVG não é aceito, porque pode conter código.
- **Categorias:** cadastradas no painel (**Categorias**), com ícone e foto opcional para o mosaico da página inicial (que mostra as 5 primeiras pela ordem). Uma categoria com produtos não pode ser excluída; o painel explica que os produtos devem ser movidos antes.
- **Vistos recentemente:** a página inicial e a do produto mostram os últimos produtos abertos neste navegador, com preço e estoque atuais; a lista fica no `localStorage` e pode ser limpa na página inicial.
- **Aviso de cookies (LGPD):** na primeira visita, uma faixa informa que a loja usa só cookies essenciais (login, carrinho e favoritos), com link para a política de privacidade.
- **WhatsApp:** botão flutuante com o número cadastrado em Configurações; não aparece no painel, no login nem na finalização da compra.
- **Comprovante do pedido:** a página do pedido confirmado tem o botão **Imprimir comprovante**, que imprime (ou salva em PDF) só os dados do pedido, sem menu, rodapé e botões.
- **Avise-me quando chegar:** produtos ou tamanhos esgotados aceitam um pedido de aviso por e-mail (um por produto, tamanho e e-mail). O painel lista os pedidos, mostra quando o estoque voltou e marca o cliente como avisado; o e-mail é simulado.
- **Vendido X vezes nos últimos 30 dias:** aparece na página do produto a partir de 3 unidades vendidas, contando só pedidos não cancelados.
- **Compartilhamento e buscadores:** a página de produto chega do servidor com título, descrição, Open Graph, Twitter Card e dados estruturados JSON-LD (schema.org/Product). As páginas públicas (início, catálogo, campanha e institucionais) recebem link canônico, Open Graph e Twitter Card; carrinho, checkout, conta, favoritos, login e painel ficam fora dos buscadores (`noindex` e `robots.txt`). Para gerar endereços absolutos corretos fora do `localhost`, defina `SITE_URL` no `.env`.
- **Acessibilidade:** textos com contraste AA (conferido página por página), foco visível, navegação por teclado em menus, janelas, carrosséis e na busca, `alt` nas imagens e respeito a "reduzir movimento" (sem animações de entrada, carrosséis parados e contagens sem pulsar).
- **Carrinho e favoritos na conta:** sem login, ficam só no navegador. Ao entrar, são juntados aos da conta (para o mesmo produto e tamanho vale a maior quantidade) e passam a ser salvos no banco a cada mudança; assim, aparecem em qualquer aparelho. Ao sair, saem deste navegador, e o pedido esvazia o carrinho salvo.
- Ao abrir o site numa nova sessão do navegador, o cliente é avisado se algum item do carrinho mudou de preço, esgotou ou teve a quantidade ajustada ao estoque.
- O checkout pede o **CPF** (com validação dos dígitos verificadores) e permite escolher um **endereço salvo** ou salvar um novo, que pode virar o endereço padrão.
- A recuperação de senha mostra um link válido por uma hora; nenhum e-mail é enviado. O banco guarda só o hash (SHA-256) do código do link.
- No servidor, senhas usam bcrypt, consultas são parametrizadas, pedidos utilizam transações e acesso administrativo é validado pela sessão.
- Cada rota protegida confere a conta no banco: um cliente bloqueado no painel (ou um administrador rebaixado) perde o acesso na hora, sem esperar o cookie expirar.
- Redes sociais nas Configurações só aceitam endereços `https://`, e as imagens de produtos, categorias, campanhas, kits e banners só podem vir de `public/img/`.
- O `helmet` envia cabeçalhos de segurança, incluindo uma política de conteúdo (CSP) que só libera os arquivos do site, a consulta ao ViaCEP e o player do YouTube. Por isso, as páginas não usam `<script>` inline.
- Limite de tentativas por IP: 8 logins errados, 5 pedidos de recuperação ou redefinição de senha, 15 pedidos de avise-me, 20 consultas de rastreio, 5 mensagens do Fale conosco, 10 inscrições na newsletter e 20 tentativas de cupom a cada 15 minutos, e 10 cadastros por hora.
- **Cashback:** 5% do valor pago em produtos (percentual editável no painel, em Configurações; 0 desativa) volta como saldo quando o pagamento é aprovado. O saldo aparece em Minha conta → Cashback, com o extrato, e pode pagar até 50% dos produtos de um pedido, na etapa de pagamento; o frete fica de fora e o valor pago com saldo não gera novo cashback. Pedido cancelado devolve o saldo usado e retira o cashback recebido.
- **Cancelamento:** o cliente cancela em Minha conta um pedido ainda não enviado (recebido ou em separação). Os itens voltam ao estoque e o cupom usado é liberado; se o pagamento já estava aprovado, fica como estornado (simulação). O mesmo vale para o Pix ou boleto que vence.
- **Entrega dos arquivos:** respostas de texto são compactadas (gzip ou Brotli). O navegador guarda `vendor/` por 30 dias e as imagens por 1 dia; páginas, estilos e scripts da loja são conferidos a cada visita.

## Problemas comuns

| Problema | O que conferir |
| --- | --- |
| `ECONNREFUSED` na porta 3306 | Inicie o MySQL e confira `DB_HOST` e `DB_PORT`. |
| Acesso ao banco negado | Confira `DB_USER` e `DB_PASSWORD`. |
| Banco ou tabelas inexistentes | Confira `DB_NAME` e a instalação do SQL. Preserve os dados antes de reinicializar um banco existente. |
| `EADDRINUSE` na porta 3000 | Encerre a outra instância ou altere `PORT`. |
| "Muitas tentativas de login" | O limite de tentativas foi atingido. Aguarde 15 minutos ou reinicie o servidor. |
| "Arquivo grande demais" ao enviar foto | O limite é 3 MB. Reduza a foto ou salve em JPG/WebP. |
| Ofertas com cronômetro sumiram | As promoções de exemplo valem por alguns dias a partir da instalação. Rode `npm run db:init` (apaga os dados) ou cadastre novas datas no painel. |
