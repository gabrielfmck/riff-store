# Registro de melhorias da Riff Store

Cada fase mantém todas as funcionalidades anteriores. As mudanças de banco entram em `database/riff_store.sql` (instalações novas) e em `src/banco/atualizar.js` (bancos existentes, sem perda de dados).

## Fase 0: preparação e segurança básica

**Funcionalidades**

- Remoção do modo de demonstração sem servidor. A loja passa a funcionar apenas com Express e MySQL, e todas as regras de negócio ficam no servidor.
- Cabeçalhos de segurança com `helmet`. A política de conteúdo (CSP) libera só os arquivos do próprio site, a consulta de CEP no ViaCEP e o player do YouTube sem cookies.
- Limite de tentativas por IP:
  - 8 logins errados a cada 15 minutos;
  - 5 pedidos de recuperação ou redefinição de senha a cada 15 minutos;
  - 10 cadastros por hora.
- Aviso no console quando o `SESSION_SECRET` não foi definido.
- Fotos carregadas apenas de `public/img/`; a busca de fotos no Unsplash, usada como reserva, foi removida.
- Créditos e licenças das imagens em `public/img/CREDITOS.md`.
- `robots.txt`, que tira dos buscadores as páginas de conta, compra e administração.
- Script `npm run verificar`, que confere as rotas principais com o servidor rodando.

**Arquivos**

- Novos:
  - `src/middlewares/limites.js`
  - `scripts/verificar.js`
  - `public/js/paginas/sobre.js` e `public/js/paginas/recuperar-senha.js` (scripts que estavam dentro do HTML)
  - `public/robots.txt`
  - `public/img/CREDITOS.md`
  - `docs/melhorias.md`
- Alterados:
  - `server.js`
  - `src/rotas/autenticacao.js`
  - `src/banco/atualizar.js`
  - `database/riff_store.sql`
  - `public/js/compartilhado/app.js` e `public/js/paginas/admin.js`
  - todos os `public/*.html`
  - `package.json`
  - `README.md`
- Removidos:
  - `public/js/demo/` (`dados.js` e `api-local.js`)
  - `public/js/compartilhado/config.js` e `public/js/compartilhado/fotos.js`
  - `.github/workflows/pages.yml`

**Banco**

| Índice | Tabela | Colunas | Uso |
| --- | --- | --- | --- |
| `idx_pedidos_criado` | `pedidos` | `criado_em` | Pedidos recentes e faturamento no painel |
| `idx_pedidos_status` | `pedidos` | `status` | Filtro por status |
| `idx_itens_produto_pedido` | `itens_pedido` | `produto_id, pedido_id` | Soma das vendas de cada produto |

## Fase 1: estoque por tamanho, selos e mais vendidos

**Funcionalidades**

- Estoque próprio para cada tamanho (P, M, G e GG) das camisetas:
  - na página do produto, o tamanho esgotado aparece riscado e não pode ser escolhido;
  - a mensagem de estoque mostra o tamanho escolhido;
  - o carrinho limita a quantidade ao estoque do tamanho e avisa quando um tamanho esgota.
- Pedido: a transação trava as linhas do produto e do tamanho (`FOR UPDATE`), dá baixa no tamanho e no total e grava o tamanho comprado em `itens_pedido.variacao_id`.
- Painel:
  - um campo de estoque por tamanho na tabela de produtos (ajuste rápido) e no formulário;
  - o total é sempre a soma dos tamanhos, gravada na mesma transação;
  - opção "Edição limitada".
- Selos calculados no servidor a partir dos dados, com prioridade definida:
  1. Novo
  2. -X% (percentual real)
  3. Esgotado
  4. Últimas unidades (até 5)
  5. Mais vendido
  6. Edição limitada
  7. Frete grátis

  Esgotado anula "Últimas unidades" e "Frete grátis". Os cards mostram até três selos.
- Mais vendidos calculados a partir de `itens_pedido` (unidades nos últimos 90 dias):
  - nova rota `GET /api/produtos/mais-vendidos`;
  - nova ordenação "Mais vendidos" no catálogo;
  - selo para os 5 primeiros com pelo menos 3 unidades vendidas.
- Dados iniciais com 40 pedidos a mais, 6 clientes fictícios e 12 avaliações de compras entregues, com datas, frete e totais coerentes.

**Arquivos**

- Novos:
  - `src/utils/catalogo.js` (formatação, selos, variações e ranking de vendas)
  - `src/utils/precos.js` (regra de frete, que será ampliada na fase 2)
- Alterados:
  - `src/rotas/produtos.js`, `src/rotas/pedidos.js` e `src/rotas/admin.js`
  - `src/utils/validacao.js`
  - `src/banco/atualizar.js`
  - `database/riff_store.sql`
  - `public/js/compartilhado/app.js`
  - `public/js/paginas/produto.js`, `carrinho.js` e `admin.js`
  - `public/produto.html`, `public/produtos.html` e `public/admin.html`
  - `public/css/style.css`
  - `README.md`

**Banco**

| Mudança | Detalhe |
| --- | --- |
| Tabela `produto_variacoes` | `produto_id` (FK com `ON DELETE CASCADE`), `tamanho`, `ordem` e `estoque`; `UNIQUE (produto_id, tamanho)` e `CHECK (estoque >= 0)` |
| Coluna `produtos.edicao_limitada` | `TINYINT(1)`, padrão 0 |
| Coluna `itens_pedido.variacao_id` | FK para `produto_variacoes` com `ON DELETE SET NULL` |
| Migração | Bancos existentes têm o estoque de cada camiseta dividido entre os tamanhos (o resto vai para M, G e P, nessa ordem), sem mudar o total; os itens antigos são ligados ao tamanho comprado |

## Fase 2: motor de preços, cupons e frete por região

**Funcionalidades**

- Motor de preços único no servidor (`calcularCarrinho`). Ele é usado pelo carrinho, pelo checkout, pela validação de cupom e pelo pedido (dentro da transação, com `FOR UPDATE` nos produtos, nos tamanhos e no cupom). O navegador não calcula mais frete, desconto nem parcelas.
- Frete por região, com a UF descoberta pelo CEP no próprio servidor (faixas oficiais de CEP), prazo em dias úteis e previsão de datas. Frete grátis a partir de R$ 299,00 em produtos.
- Pix com 5% de desconto sobre os produtos, depois do cupom e sem incluir o frete.
- Parcelamento: até 6x sem juros, com parcela mínima de R$ 30,00; de 7x a 12x, juros de 2,49% ao mês (tabela Price). Juros e parcelas ficam gravados no pedido.
- Regras de preço editáveis no painel (frete grátis, Pix, parcelas, parcela mínima e juros), validadas no servidor.
- Cupons em tabela, com CRUD no painel:
  - tipos percentual, valor fixo e frete grátis;
  - pedido mínimo, categoria, período, limite total, limite por cliente e exigência de newsletter;
  - usos registrados em `cupons_uso`;
  - cupom já usado é desativado em vez de excluído;
  - o ROCK10 mantém a regra original.
- Mensagens claras para cada recusa de cupom: inexistente, inativo, ainda não começou, expirado, abaixo do mínimo (com o valor que falta), fora da categoria, esgotado, sem newsletter ou já usado.
- Carrinho:
  - cálculo de frete e prazo por CEP;
  - barra de frete grátis;
  - sugestões de produtos com preço próximo do que falta;
  - total no Pix e parcelamento;
  - avisos quando o preço ou o estoque mudou;
  - preços adulterados no navegador são corrigidos pelo servidor.
- Checkout: resumo com frete da UF, desconto Pix, juros e prazo; opções de parcelas vindas do servidor; o pedido confirmado mostra o prazo.
- Cards e página de produto: preço no Pix e maior parcelamento sem juros, conforme as regras do painel.
- Minha conta: o histórico mostra desconto Pix, parcelas, juros e prazo.

**Arquivos**

- Novos:
  - `src/utils/regras.js` (regras configuráveis e parcelas)
  - `src/rotas/carrinho.js` (`POST /api/carrinho/calcular` e `GET /api/frete`)
- Alterados:
  - `src/utils/precos.js` (motor de preços)
  - `src/utils/cupons.js` (cupons em tabela)
  - `src/utils/catalogo.js`
  - `src/rotas/pedidos.js`, `src/rotas/site.js` e `src/rotas/admin.js`
  - `server.js`
  - `src/banco/atualizar.js`
  - `database/riff_store.sql`
  - `public/js/compartilhado/app.js`
  - `public/js/paginas/carrinho.js`, `checkout.js`, `produto.js`, `conta.js` e `admin.js`
  - `public/carrinho.html`, `public/checkout.html` e `public/admin.html`
  - `README.md`
- Removida a rota `GET /api/pedidos/frete`, substituída por `GET /api/frete`.

**Banco**

| Mudança | Detalhe |
| --- | --- |
| Tabela `cupons` | `codigo` (UNIQUE), `tipo` (ENUM), `valor`, `pedido_minimo`, `categoria_id` (FK com `ON DELETE SET NULL`), `inicio`, `fim`, `limite_total`, `limite_cliente`, `exige_newsletter`, `ativo`, `observacao`; `CHECK` no valor |
| Tabela `cupons_uso` | `cupom_id` (FK), `pedido_id` (FK UNIQUE com `ON DELETE CASCADE`), `usuario_id` (FK com `ON DELETE SET NULL`), `email` e `desconto`; índices por cupom e cliente e por cupom e e-mail |
| Colunas em `pedidos` | `desconto_pagamento`, `parcelas`, `juros`, `prazo_min` e `prazo_max` |
| `configuracoes` | Chaves `frete_gratis_minimo`, `desconto_pix`, `parcelas_max`, `parcelas_sem_juros`, `parcela_minima` e `juros_mensal` |
| Migração | Cria o ROCK10 na tabela, registra em `cupons_uso` os pedidos antigos que usaram cupom (o limite por cliente continua valendo) e insere as regras sem sobrescrever valores já alterados |

## Fase 3: checkout, pagamentos simulados e confirmação do pedido

**Funcionalidades**

- Checkout:
  - campo de CPF com máscara e validação dos dígitos verificadores nos dois lados;
  - endereços salvos como opções selecionáveis, com "Outro endereço", opção de salvar o endereço novo e de torná-lo padrão;
  - bandeiras Elo, Hipercard e Diners detectadas, além de Visa, Mastercard e Amex;
  - erros de campo devolvidos pelo servidor levam o cliente à etapa certa;
  - selos próprios de compra segura (SVGs fictícios) perto do botão de pagar.
- Pix: código copia e cola no formato BR Code (EMV com CRC16), com chave fictícia; QR Code desenhado no navegador; vencimento real de 30 minutos gravado no pedido, com contagem regressiva.
- Boleto: linha digitável com dígitos verificadores módulo 10, banco fictício e vencimento em 3 dias úteis.
- Cartão: o servidor confere Luhn, bandeira e validade e grava só a bandeira e os 4 últimos dígitos. O CVV não sai do navegador.
- Página `pedido-confirmado.html`, só para o dono do pedido:
  - número do pedido e situação do pagamento;
  - instruções de Pix ou boleto, com botão de copiar;
  - botão "Simular pagamento";
  - resumo dos valores, endereço, prazo e próximos passos.
- Pagamentos vencidos: o servidor cancela o pedido e devolve os itens ao estoque (tamanho e total), numa transação por pedido. Isso acontece a cada minuto e também ao consultar pedidos.
- Pedidos cancelados não contam em mais vendidos, faturamento, gráfico de vendas nem no direito de avaliar.
- Minha conta e painel mostram a situação do pagamento. O painel filtra cancelados e não permite mudar o status deles.
- Rodapé: o selo "Conexão criptografada (SSL)" foi trocado por textos verdadeiros, porque o projeto roda em `http://localhost`.

**Arquivos**

- Novos:
  - `src/utils/pagamentos.js`
  - `src/rotas/enderecos.js`
  - `public/pedido-confirmado.html` e `public/js/paginas/pedido-confirmado.js`
  - `public/img/selos/` (3 SVGs)
  - `public/vendor/qrcode/qrcode.js`
- Alterados:
  - `src/rotas/pedidos.js`, `src/rotas/admin.js`, `src/rotas/produtos.js` e `src/rotas/autenticacao.js`
  - `src/utils/validacao.js` e `src/utils/catalogo.js`
  - `server.js`
  - `src/banco/atualizar.js`
  - `database/riff_store.sql`
  - `public/checkout.html` e `public/admin.html`
  - `public/js/compartilhado/app.js`
  - `public/js/paginas/checkout.js`, `conta.js` e `admin.js`
  - `public/css/style.css`
  - `public/robots.txt`
  - `scripts/verificar.js`
  - `README.md`

**Banco**

| Mudança | Detalhe |
| --- | --- |
| Tabela `enderecos` | `usuario_id` (FK com `ON DELETE CASCADE`), apelido, destinatário, campos do endereço e `padrao`; índice por cliente e padrão |
| Coluna `usuarios.cpf` | Guardada no primeiro pedido |
| Colunas em `pedidos` | `cpf`, `situacao_pagamento` (pendente, aprovado ou expirado), `pagamento_expira_em`, `pagamento_codigo`, `cartao_final`, `cartao_bandeira` e `pago_em`; índice por situação e vencimento |
| `pedidos.status` | ENUM ganha o valor `cancelado` |
| Migração | Pedidos antigos ficam como "aprovado"; a migração acrescenta as colunas e o valor novo do ENUM sem alterar os registros |

## Fase 4: carrinho salvo na conta e favoritos

**Funcionalidades**

- Carrinho salvo na tabela `carrinhos` para o cliente logado:
  - cada mudança no navegador é enviada com `fetch` `keepalive`, que termina mesmo se o cliente trocar de página;
  - ao entrar, o carrinho do navegador é mesclado com o da conta (para o mesmo produto e tamanho vale a maior quantidade, então repetir a mesclagem não duplica itens);
  - a mesclagem acontece uma vez por sessão do navegador, para não trazer de volta um item removido;
  - o pedido esvazia o carrinho salvo na mesma transação;
  - ao sair, carrinho, favoritos e cupom saem do navegador.
- Avisos ao reabrir o site: preço que subiu ou baixou (com os dois valores), item esgotado ou removido do catálogo e quantidade ajustada ao estoque. Carrinho e checkout mostram os próprios avisos.
- Favoritos:
  - coração nos cards e na página de produto (com `aria-pressed`);
  - contador no cabeçalho;
  - página `favoritos.html`;
  - visitante guarda a lista no navegador, mesclada com a da conta ao entrar; com login, cada mudança é salva na tabela `favoritos` (se o servidor recusar, a mudança local é desfeita).
- Cabeçalho no celular: os botões foram ajustados (38 px; 36 px abaixo de 360 px) para caberem numa linha só entre 320 e 430 px com o ícone novo.

**Arquivos**

- Novos:
  - `src/rotas/favoritos.js`
  - `public/favoritos.html` e `public/js/paginas/favoritos.js`
- Alterados:
  - `src/rotas/carrinho.js` (`PUT /api/carrinho` e `POST /api/carrinho/mesclar`)
  - `src/rotas/pedidos.js`
  - `server.js`
  - `src/banco/atualizar.js`
  - `database/riff_store.sql`
  - `public/js/compartilhado/app.js`
  - `public/js/paginas/produto.js` e `public/produto.html`
  - `public/css/style.css`
  - `public/robots.txt`
  - `scripts/verificar.js`
  - `README.md`

**Banco**

| Mudança | Detalhe |
| --- | --- |
| Tabela `carrinhos` | `usuario_id` e `produto_id` (FKs com `ON DELETE CASCADE`), `tamanho` (vazio quando não há tamanho), `quantidade` (`CHECK` de 1 a 20) e `atualizado_em`; `UNIQUE (usuario_id, produto_id, tamanho)` |
| Tabela `favoritos` | `PRIMARY KEY (usuario_id, produto_id)`, as duas FKs com `ON DELETE CASCADE` e `criado_em` |
| Dados iniciais | Três favoritos para a conta de teste |

## Fase 5: cabeçalho, navegação, busca e mini-carrinho

**Funcionalidades**

- Barra de anúncios:
  - textos cadastrados no painel (seção **Anúncios**), com ícone, link, ordem, período e prévia;
  - `**trecho**` vira negrito depois de o texto ser escapado; nenhum HTML vindo do banco é interpretado;
  - links validados no servidor (páginas da loja, âncoras ou `https`), recusando `javascript:` e `data:`;
  - troca a cada 5 segundos, com botões de voltar, avançar e pausar (WCAG 2.2.2); a troca para ao passar o mouse ou focar;
  - leitores de tela só anunciam a troca quando o próprio cliente a pede;
  - com "reduzir movimento", não troca sozinha.
- Cabeçalho fixo que encolhe ao rolar: limites diferentes para encolher (80 px) e voltar (20 px) evitam que ele fique alternando perto do limite.
- Megamenu "Produtos" (a partir de 992 px):
  - categorias com a quantidade de produtos;
  - atalhos para lançamentos, mais vendidos, promoções e pronta entrega;
  - duas ofertas com foto e preço, carregadas só quando o menu abre pela primeira vez.
- Menu lateral (offcanvas do Bootstrap) no celular e no tablet, com foco preso no painel e atalhos para conta, favoritos e carrinho.
- Busca com sugestões:
  - rota `GET /api/busca/sugestoes`;
  - espera de 250 ms sem digitação (debounce) e respostas antigas descartadas;
  - produtos com foto, nome e preço, mais bandas e categorias, com o termo destacado com segurança e o total de resultados;
  - combobox acessível (`aria-expanded`, `aria-activedescendant`, setas, Enter, Esc e anúncio da quantidade de sugestões).
- Mini-carrinho em painel lateral ao adicionar um produto:
  - a foto "voa" até o ícone do carrinho (Web Animations API, desligada com "reduzir movimento") e o contador pulsa;
  - subtotal e progresso do frete grátis calculados pelo servidor;
  - remover itens sem sair da página.
- Correções:
  - a categoria Camisetas usava o ícone `bi-shirt`, que não existe no Bootstrap Icons, e passou para `bi-tag`;
  - a lupa do campo de busca tinha uma regra de CSS que também afetava outros ícones de lupa.

**Arquivos**

- Alterados:
  - `public/js/compartilhado/app.js` (cabeçalho, anúncios, busca, mini-carrinho e animação)
  - `public/js/paginas/produto.js` e `public/js/paginas/admin.js`
  - `public/admin.html`
  - `public/css/style.css`
  - `src/rotas/site.js` (`GET /api/anuncios`), `src/rotas/produtos.js` (`GET /api/busca/sugestoes`) e `src/rotas/admin.js` (CRUD de anúncios)
  - `src/utils/validacao.js` (`linkSeguro` e lista de ícones)
  - `src/banco/atualizar.js`
  - `database/riff_store.sql`
  - `scripts/verificar.js`
  - `README.md`

**Banco**

| Mudança | Detalhe |
| --- | --- |
| Tabela `anuncios` | `texto`, `link`, `icone`, `ordem`, `inicio`, `fim`, `ativo` e `criado_em` |
| Dados iniciais | Quatro anúncios: frete grátis, ROCK10, Pix e parcelamento (a migração só os insere se a tabela estiver vazia) |
| `categorias` | Ícone das Camisetas corrigido de `bi-shirt` para `bi-tag` |

## Fase 6: cards de produto e visualização rápida

**Funcionalidades**

- Card novo, usado em todas as vitrines (catálogo, home, favoritos, relacionados e sugestões do carrinho):
  - segunda foto da galeria por cima da primeira ao passar o mouse, só em telas com mouse e carregada sob demanda;
  - botões de visualização rápida e de adicionar ao carrinho, visíveis ao focar pelo teclado e sempre visíveis em telas de toque;
  - a foto também leva à página do produto, mas fica fora da ordem de tabulação para não repetir o link do nome.
- Preço "de/por" com a economia em R$, o valor no Pix e o parcelamento sem juros. A economia é calculada no servidor (campo `economia`), como os demais valores.
- Visualização rápida em modal:
  - fotos com miniaturas, selos, nota, preço, tamanhos (o esgotado aparece riscado), quantidade limitada ao estoque livre, favoritar e link para a página completa;
  - adicionar rápido numa camiseta abre o modal com o foco já nos tamanhos;
  - o modal fecha antes de adicionar, para a foto do card "voar" até o carrinho;
  - ao fechar o modal ou o mini-carrinho, o foco volta ao botão que os abriu (o Bootstrap não faz isso quando o componente é aberto por código).
- Skeleton no formato do card (foto, textos, preço e botão) na home, no catálogo e nos favoritos, com aviso "Carregando produtos..." para leitores de tela.
- Com "reduzir movimento": sem brilho no skeleton, sem zoom e sem elevação dos cards.

**Arquivos**

- Alterados:
  - `public/js/compartilhado/app.js` (card, `blocoPreco`, `esqueletosCards` e visualização rápida)
  - `public/js/paginas/home.js`, `produtos.js`, `favoritos.js` e `produto.js`
  - `public/css/style.css`
  - `src/utils/catalogo.js` (campo `economia`)

**Banco**

Sem mudanças nesta fase.

## Fase 7: página de produto

**Funcionalidades**

- Galeria:
  - zoom acompanhando o mouse (só em telas com mouse);
  - setas e contador ("2 / 3");
  - deslize com o dedo no celular;
  - tela cheia (lightbox) com setas na tela e no teclado; ao fechar, o foco volta ao botão de ampliar.
- "Avise-me quando chegar":
  - formulário no produto esgotado; nas camisetas com algum tamanho esgotado, um link para pedir o aviso do tamanho;
  - o servidor valida o e-mail e o tamanho, recusa produto que já tem estoque, evita pedidos repetidos e tem limite de tentativas;
  - o painel ganhou a seção **Avise-me**: mostra quando o estoque voltou ("Pode avisar"), tem contador no menu e permite marcar como avisado (e-mail simulado).
- Frete e prazo por CEP na página do produto (`GET /api/frete`, regra por UF no servidor). O CEP fica guardado e é usado no carrinho.
- Avaliações: cada barra da distribuição das notas é um botão que filtra a lista (`aria-pressed`), com "Ver todas". Todas as avaliações exibem "Compra verificada", porque o servidor só aceita avaliações de quem comprou.
- "Vendido X vezes nos últimos 30 dias": dado real de `itens_pedido`, sem pedidos cancelados, exibido só a partir de 3 unidades.
- Compre junto:
  - até dois produtos de outra categoria, de preferência da mesma banda, com estoque e sem tamanho;
  - total e valor no Pix calculados pelo servidor;
  - "Adicionar selecionados" coloca tudo no carrinho de uma vez.
  - O desconto de kit entra na fase 8.
- Vistos recentemente: os 12 últimos produtos abertos, guardados só no navegador; a página mostra até 4.
- Barra de compra fixa no celular e no tablet: aparece quando o botão principal sai da tela; sem tamanho escolhido, leva o foco aos tamanhos.
- SEO e compartilhamento: `produto.html` passa por uma rota do servidor (`src/rotas/paginas.js`) que insere título, meta description, link canônico, Open Graph, Twitter Card e JSON-LD (Product, com oferta, disponibilidade e nota média). Os textos são escapados, e o JSON tem `<` trocado por `\u003c`. `SITE_URL` (opcional) define o endereço público.

**Arquivos**

- Novos: `src/rotas/paginas.js`
- Alterados:
  - `server.js`
  - `src/rotas/produtos.js` (`vendidos30`, `compreJunto` e `POST /api/avise-me`)
  - `src/rotas/admin.js` (lista de avise-me)
  - `src/middlewares/limites.js`
  - `src/banco/atualizar.js`
  - `database/riff_store.sql`
  - `public/produto.html` e `public/js/paginas/produto.js`
  - `public/admin.html` e `public/js/paginas/admin.js`
  - `public/js/compartilhado/app.js` (opção `semPainel`)
  - `public/css/style.css`
  - `scripts/verificar.js`
  - `.env.example`
  - `README.md`

**Banco**

| Mudança | Detalhe |
| --- | --- |
| Tabela `avise_me` | `produto_id` (FK com `ON DELETE CASCADE`), `tamanho` (vazio quando não há tamanho), `email`, `usuario_id` (FK com `ON DELETE SET NULL`), `criado_em` e `notificado_em`; `UNIQUE (produto_id, tamanho, email)` |
| Dados iniciais | Três pedidos de aviso de exemplo (camiseta do Iron Maiden e CD da Legião Urbana) |

## Fase 8: campanhas, desconto progressivo e kits

**Funcionalidades**

- Campanhas por período:
  - um percentual para toda a loja, uma categoria ou uma banda;
  - o preço vigente é o menor entre a promoção do produto e a maior campanha ativa, e as duas não se somam;
  - a regra existe no JS (`precoVigente`) e no SQL (`PRECO_VIGENTE_SQL`), e o SQL é usado em filtros, faixa de preço, ordenação, "Promoções" e ofertas;
  - o selo da campanha (ex.: "Black Friday") aparece nos produtos;
  - a contagem regressiva usa o fim da campanha, e o quadro da oferta mostra o nome dela.
- Desconto progressivo:
  - regras "a partir de N unidades, X%" por categoria ou para todos os produtos;
  - vale a maior faixa alcançada, e um item alcançado por duas regras recebe só a maior;
  - o carrinho mostra a dica da próxima faixa (ex.: "Leve mais 1 item em camisetas e ganhe 15% de desconto").
- Kits com preço próprio:
  - o desconto é a diferença entre a soma dos preços vigentes e o preço do kit, aplicada a cada conjunto completo no carrinho (tamanhos diferentes contam juntos);
  - kits concorrentes são aplicados do mais vantajoso para o menos;
  - as unidades usadas em kits não entram no desconto progressivo;
  - a página do produto mostra os kits dele ("separados R$ X, kit R$ Y, economize R$ Z") com o botão "Adicionar o kit".
- Motor de preços (`src/utils/promocoes.js` e `precos.js`):
  - os descontos de kits e de progressivo são distribuídos entre os itens, para o cupom de categoria usar o valor que sobrou;
  - o pedido grava `desconto_promocoes` e um resumo (ex.: "Kit AC/DC Ao Vivo (1x); Leve 2 camisetas (10%)");
  - carrinho, checkout, mini-carrinho, confirmação, Minha conta e painel mostram essas linhas.
- Painel, seção **Promoções**:
  - CRUD de campanhas (situação "Valendo agora", "Agendada" ou "Encerrada"), de regras progressivas e de kits (produtos e quantidades, com a soma dos preços como referência);
  - o servidor valida percentuais, datas, imagem do banner, itens do kit e exige que o kit custe menos que os itens separados;
  - salvar limpa os caches de preço.
- Correção da fase 2: o cupom de frete grátis registrava o valor do frete como "desconto nos produtos". Agora o benefício aparece só no frete (e no registro de uso do cupom), sem ser contado duas vezes.

**Arquivos**

- Novos: `src/utils/promocoes.js`
- Alterados:
  - `src/utils/catalogo.js`, `src/utils/precos.js` e `src/utils/cupons.js`
  - `src/rotas/produtos.js`, `src/rotas/pedidos.js` e `src/rotas/admin.js`
  - `src/banco/atualizar.js`
  - `database/riff_store.sql`
  - `public/js/compartilhado/app.js`
  - `public/js/paginas/carrinho.js`, `checkout.js`, `produto.js`, `pedido-confirmado.js`, `conta.js` e `admin.js`
  - `public/carrinho.html`, `public/checkout.html`, `public/produto.html` e `public/admin.html`
  - `public/css/style.css`
  - `scripts/verificar.js`
  - `README.md`

**Banco**

| Mudança | Detalhe |
| --- | --- |
| Tabela `campanhas` | `nome`, `slug` (UNIQUE), `descricao`, `alvo` (todos, categoria ou banda), `categoria_id` (FK), `banda`, `percentual`, `inicio`, `fim`, `selo`, `banner` e `ativo`; `CHECK` no percentual e no período |
| Tabela `regras_progressivas` | `nome`, `categoria_id` (FK; NULL vale para todos), `quantidade_minima` (`CHECK` ≥ 2), `percentual` e `ativo` |
| Tabelas `kits` e `kit_itens` | Kit com `preco` próprio; itens com `quantidade` (de 1 a 10) e `PRIMARY KEY (kit_id, produto_id)`, FKs com `ON DELETE CASCADE` |
| Colunas em `pedidos` | `desconto_promocoes` e `promocoes` (resumo) |
| Migração | Cria a campanha Black Friday 2026 e, se as tabelas estiverem vazias, as regras de camisetas e os três kits de exemplo, localizando os produtos pelo slug |

## Fase 9: página inicial e Black Friday

**Funcionalidades**

- Prova social só com dados reais. Saíram da página inicial:
  - o texto "+2.000 fãs de rock já compraram aqui", com avatares e 5 estrelas fixos;
  - a nota "4,9 de 1.248 avaliações";
  - os três depoimentos escritos no HTML.

  No lugar entram a média e o total reais das avaliações visíveis e até 3 depoimentos de clientes diferentes com nota 4 ou 5, mostrando a cidade do último pedido e o produto avaliado (`GET /api/avaliacoes/destaques`).
- Carrossel de banners cadastrados no painel (`GET /api/banners`):
  - título com destaque, subtítulo, foto, até dois botões, ordem e período;
  - um banner ligado a uma campanha só aparece com ela valendo;
  - decorações: disco girando, oferta (maior desconto real com `{maior_desconto}` e contagem da oferta que termina primeiro) e contagem até o fim da campanha;
  - botão de pausa (WCAG 2.2.2); com "reduzir movimento", não troca sozinho, e as animações do fundo e do texto são desligadas;
  - um slide reserva no HTML aparece se a API não responder.
- Faixa de bandas com botão de pausa; ela também para ao passar o mouse ou focar um link.
- Benefícios com os números das regras do painel (frete grátis, parcelas e Pix).
- "Mais vendidos" no lugar de "Destaques", com os dados de `itens_pedido`, completado pelos destaques quando houver poucas vendas.
- "Kits e combos" com a soma dos itens, o preço do kit e a economia calculados no servidor (`GET /api/kits`).
- "Compre o visual": kit do tipo "visual" com foto. Os acessórios entram no carrinho e a camiseta abre a visualização rápida para escolher o tamanho; o preço do visual vale com tudo no carrinho.
- Página `campanha.html?slug=…` (`GET /api/campanhas/:slug` e filtro `campanha` no catálogo):
  - nome, alcance, percentual e contagem até o fim real;
  - produtos alcançados, com ordenação e "ver mais";
  - fora do período, informa a data de início ou de fim e não mostra produtos nem preços da campanha.
- Black Friday 2026: banner, selo e página só de 27/11 a 30/11/2026. Testado no banco de teste adiantando as datas.
- Painel: seção **Banners** (CRUD com validação de imagem local e links seguros, situação "No ar" ou "Fora do ar"); cadastro de kits com tipo (kit ou visual) e foto.
- `RS.api()` repassa a resposta completa do erro em `dados`, para páginas que explicam o motivo (ex.: campanha agendada).

**Arquivos**

- Novos: `public/campanha.html` e `public/js/paginas/campanha.js`
- Alterados:
  - `public/index.html` e `public/js/paginas/home.js`
  - `public/admin.html` e `public/js/paginas/admin.js`
  - `public/js/compartilhado/app.js`
  - `public/css/style.css`
  - `src/rotas/site.js`, `src/rotas/produtos.js` e `src/rotas/admin.js`
  - `src/banco/atualizar.js`
  - `database/riff_store.sql`
  - `scripts/verificar.js`
  - `README.md`

**Banco**

| Mudança | Detalhe |
| --- | --- |
| Tabela `banners` | `kicker`, `titulo`, `subtitulo`, `imagem`, `imagem_alt`, dois botões (texto e link), `decoracao` (nenhuma, disco, oferta ou campanha), `campanha_id` (FK com `ON DELETE SET NULL`), `ordem`, `inicio`, `fim` e `ativo` |
| Colunas em `kits` | `tipo` (kit ou visual) e `imagem` |
| Dados iniciais | Quatro banners (o da Black Friday, ligado à campanha, e os três slides que estavam fixos no HTML) e o visual "Visual Thrash" (camiseta Metallica, cinto e boné por R$ 189,90) |
| Migração | Cria os banners e o visual de exemplo se ainda não existirem, localizando os produtos pelo slug |

## Fase 10: Minha conta, rastreio, rodapé e páginas institucionais

**Funcionalidades**

- Linha do tempo do pedido com data e hora de cada etapa (tabela `pedidos_historico`):
  - etapas: recebido, pagamento, separação, envio e entrega, mais o cancelamento automático;
  - o registro é feito na criação do pedido, na mudança de status pelo painel (na mesma transação) e no cancelamento por pagamento vencido;
  - o mesmo componente aparece na conta, no rastreio e no painel.
- Código de rastreio simulado (`RS` + 8 dígitos + dígito verificador + `BR`), gerado quando o pedido é enviado.
- `rastrear.html` (`POST /api/pedidos/rastrear`):
  - consulta sem login, pelo número do pedido e pelo e-mail da compra;
  - a mesma mensagem para número ou e-mail errados não revela se o pedido existe;
  - a resposta não traz endereço nem CPF;
  - limite de 20 consultas a cada 15 minutos.
- Minha conta com abas (abertas pelo `#` da URL):
  - **Pedidos**, com "Comprar novamente" (itens disponíveis, preço e estoque atuais, avisando o que está indisponível);
  - **Dados**, com CPF validado;
  - **Endereços** (CRUD com ViaCEP, endereço padrão);
  - **Favoritos**;
  - **Senha e segurança** (rota própria `PUT /api/auth/senha`).
- Rodapé:
  - newsletter em destaque;
  - colunas Institucional, Ajuda, Minha conta e Atendimento (horário, WhatsApp, telefone e e-mail das configurações);
  - formas de pagamento, selos próprios e fictícios, redes sociais;
  - razão social, CNPJ e endereço claramente fictícios;
  - aviso "Projeto acadêmico, nenhuma venda real";
  - voltar ao topo.
- O logo dos Correios foi removido do rodapé (a entrega é simulada e não usa os Correios), assim como a janela modal de políticas.
- Páginas novas: `trocas.html`, `privacidade.html`, `termos.html` e `entrega.html`. A tabela de frete por região e o valor do frete grátis vêm das regras do painel.
- Menu da conta no cabeçalho com atalhos para endereços, favoritos e rastreio.
- Correções:
  - **Deadlock no carrinho salvo (fase 4):** várias mudanças seguidas (como "comprar novamente") disparavam gravações simultâneas da mesma conta, que entravam em deadlock no banco, e uma gravação antiga podia sobrescrever uma nova. Agora o navegador junta as mudanças do mesmo instante e mantém um envio por vez, e o servidor trava a linha do cliente e tenta de novo em caso de deadlock. Testado com 10 gravações simultâneas.
  - **Troca de senha:** reenviava os dados pessoais, e um erro nesses campos bloqueava a troca. Agora tem rota própria.

**Arquivos**

- Novos:
  - `src/utils/historico.js`
  - `public/rastrear.html`, `public/trocas.html`, `public/privacidade.html`, `public/termos.html` e `public/entrega.html`
  - `public/js/paginas/rastrear.js` e `public/js/paginas/entrega.js`
- Alterados:
  - `public/conta.html` e `public/js/paginas/conta.js`
  - `public/js/compartilhado/app.js` (rodapé, linha do tempo, menu e envio do carrinho)
  - `public/js/paginas/admin.js`
  - `public/css/style.css`
  - `src/rotas/pedidos.js`, `src/rotas/admin.js`, `src/rotas/autenticacao.js` e `src/rotas/carrinho.js`
  - `src/utils/pagamentos.js`
  - `src/middlewares/limites.js`
  - `src/banco/atualizar.js`
  - `database/riff_store.sql`
  - `scripts/verificar.js`
  - `public/img/CREDITOS.md`
  - `README.md`
- Removido: `public/img/envio/correios.svg`

**Banco**

| Mudança | Detalhe |
| --- | --- |
| Tabela `pedidos_historico` | `pedido_id` (FK com `ON DELETE CASCADE`), `status` e `criado_em`; índice por pedido e data |
| Coluna `pedidos.codigo_rastreio` | Gerada ao enviar; índice |
| Dados iniciais | Histórico dos pedidos de exemplo até o status atual de cada um |
| Migração | Pedidos antigos ganham só o registro de recebimento (as datas das outras etapas não são conhecidas e não são inventadas); enviados e entregues ganham o código de rastreio |

## Fase 11: Relatórios, exportação em CSV, estoque baixo e seletor de imagens

**Funcionalidades**

- Seção **Relatórios** no painel (`GET /api/admin/relatorios?de=&ate=`):
  - período escolhido por datas ou atalhos (7, 30 e 90 dias, este ano); padrão de 30 dias; até dois anos;
  - indicadores: faturamento, pedidos, clientes, ticket médio, itens vendidos e descontos concedidos (promoções, cupons e Pix);
  - vendas por dia em colunas; acima de 62 dias, agrupadas por mês; dias sem venda aparecem como zero;
  - vendas por categoria e por forma de pagamento em barras horizontais, com valor e percentual na ponta;
  - os 10 mais vendidos (unidades e receita dos itens) e o uso de cupons (usos, desconto concedido e vendas);
  - pedidos cancelados ficam fora de todas as somas, e a legenda informa quantos foram excluídos.
- Gráficos sem biblioteca externa (HTML e CSS):
  - uma cor só (o vermelho da marca, validado contra o fundo branco);
  - colunas de até 24px com ponta arredondada e base reta; grade discreta com valores redondos;
  - só a maior coluna recebe o valor escrito, e a dica ao passar o mouse mostra data, total e pedidos;
  - cada gráfico tem "Ver como tabela" com todos os valores; textos em cinza ou preto, nunca na cor da barra;
  - no celular, menos rótulos de data e o nome da categoria acima da barra.
- Exportação em CSV (`GET /api/admin/relatorios/csv?tipo=vendas|produtos|categorias|pagamentos|cupons|pedidos`):
  - UTF-8 com BOM, colunas separadas por `;`, vírgula decimal e datas `dd/mm/aaaa hh:mm`, para abrir direto no Excel em português;
  - textos que começam com `=`, `+`, `-`, `@`, tabulação ou retorno ganham um apóstrofo na frente (proteção contra injeção de fórmulas);
  - download com nome do arquivo e período (`Content-Disposition`) e sem cache;
  - a planilha de pedidos lista todos os pedidos do período, inclusive os cancelados, com o status de cada um.
- Estoque baixo (`GET /api/admin/estoque-baixo`):
  - produtos ativos com 5 unidades ou menos; no vestuário, cada tamanho é avaliado e o alerta lista os tamanhos afetados;
  - cartão no dashboard, do mais urgente ao menos, com nível escrito (esgotado ou quantidade) além da cor;
  - contador amarelo no menu **Produtos**, e o atalho "Ajustar estoque" abre a lista já filtrada;
  - o filtro "Estoque baixo" da lista de produtos passou a considerar cada tamanho.
- Seletor de imagens (`GET /api/admin/imagens`):
  - lista as imagens de `public/img` (o caminho vem do sistema de arquivos e passa pela mesma regra do cadastro);
  - abre abaixo do campo, dentro da própria janela do formulário, com busca pelo nome e filtro por pasta;
  - na galeria do produto, cada escolha é acrescentada à lista; nos demais campos, substitui o valor;
  - Esc fecha só o seletor, e o foco volta ao botão que o abriu;
  - usado na imagem principal e na galeria do produto, no banner da campanha, na foto do kit e no fundo do banner.

**Arquivos**

- Novos:
  - `src/rotas/relatorios.js`
  - `src/utils/csv.js`
- Alterados:
  - `src/rotas/admin.js` (estoque baixo, imagens e resumo)
  - `public/admin.html` e `public/js/paginas/admin.js`
  - `public/css/style.css`
  - `database/riff_store.sql` (cupons nos pedidos de exemplo)
  - `scripts/verificar.js`
  - `README.md`

**Banco**

| Mudança | Detalhe |
| --- | --- |
| Estrutura | Nenhuma mudança; os relatórios usam os índices já criados em `pedidos (criado_em)`, `pedidos (status)` e `itens_pedido (produto_id, pedido_id)` |
| Dados iniciais | Oito pedidos de exemplo de outros clientes passam a usar FRETEROCK (frete zerado) ou VINIL20 (R$ 20 a menos), com o registro em `cupons_uso` |
| Migração | Nenhuma; bancos existentes não são alterados |

## Fase 12: Acabamento (desempenho, SEO, contraste e animações)

**Funcionalidades**

- Fotos em WebP:
  - cada foto de `public/img/fotos/` ganhou uma versão `.webp` de até 1600 px (82 fotos: 21,7 MB em JPG para 5,2 MB em WebP; o kit de palhetas caiu de 2,4 MB para 111 KB);
  - o middleware `webp.js` entrega o WebP no mesmo endereço `.jpg` quando o navegador o aceita (`Vary: Accept`), sem mudar caminhos no banco nem no HTML;
  - uma imagem cadastrada sem a versão WebP continua sendo entregue em JPG.
- SEO das páginas públicas:
  - início, catálogo, campanha e páginas institucionais recebem do servidor link canônico, Open Graph e Twitter Card com endereços absolutos (`SITE_URL` ou o endereço da requisição);
  - o canônico do catálogo mantém só categoria, bandas e o slug da campanha, sem ordenação ou paginação;
  - carrinho, checkout, conta, favoritos, login, recuperação de senha e 404 receberam `noindex`;
  - todas as páginas têm `theme-color`.
- Contraste AA, medido no navegador em todas as páginas principais e no painel (texto contra o fundo efetivo):
  - `.text-secondary` do Bootstrap (4,26:1 sobre o cinza claro) passou a usar o cinza da loja;
  - o verde do desconto no resumo do carrinho (4,1:1) ficou mais escuro;
  - cards sobre o fundo escuro das ofertas: banda, Pix e contagem de avaliações em tons claros;
  - rótulos do rodapé e do menu do painel, link "Promoções" do rodapé, contagens do catálogo, preço antigo e tamanhos esgotados;
  - o botão "Esgotado" deixou de usar a opacidade de 65% e virou cinza sólido legível.
- Revelação ao rolar: títulos de seção e blocos de conteúdo sobem suavemente ao entrar na tela (IntersectionObserver). Só recebem o efeito os que começam abaixo da dobra, então nada pisca no carregamento; com "reduzir movimento" ou sem suporte, nada é escondido.
- Tokens de cor: estados e textos auxiliares repetidos no CSS (vermelho para fundo escuro, cinza médio, verde de sucesso, atenção e perigo) viraram variáveis em `:root`.
- `width` e `height` nas imagens do carrinho, checkout, confirmação, avisos, painel, página Sobre e bandeiras de pagamento, para o navegador reservar o espaço antes de carregar.
- CSS sem uso removido: modo demonstração, hero e rodapé antigos, linha do tempo antiga, selos de segurança antigos e classes de preço antigas (cerca de 40 linhas).

**Arquivos**

- Novos:
  - `src/middlewares/webp.js`
  - `public/img/fotos/**/*.webp`
- Alterados:
  - `server.js`
  - `src/rotas/paginas.js`
  - `public/css/style.css`
  - `public/js/compartilhado/app.js`
  - `public/js/paginas/carrinho.js`, `checkout.js`, `pedido-confirmado.js` e `admin.js`
  - todas as páginas `public/*.html` (`theme-color`; `noindex` nas privadas), mais `public/sobre.html` e `public/checkout.html` (dimensões das imagens)
  - `scripts/verificar.js`
  - `README.md`

**Banco**

Nenhuma mudança.

---

## Fase 13: Desempenho de entrega, testes, limites e cancelamento pelo cliente

**Funcionalidades**

- Compactação e cache:
  - respostas de texto (HTML, CSS, JavaScript e JSON) saem compactadas; os cinco arquivos de estilo e script da página inicial mais o HTML caíram de 594 KB para 132 KB;
  - `vendor/` (bibliotecas e fontes) fica 30 dias no cache do navegador e as imagens, 1 dia;
  - páginas, estilos e scripts da loja usam `no-cache`: o navegador confere o ETag a cada visita e só baixa de novo o que mudou.
- Testes automatizados (`npm test`, sem servidor nem MySQL):
  - 58 testes do motor de preços, kits e desconto progressivo, cupons, parcelas, Pix, boleto, cartão, validações e cancelamento;
  - `testes/apoio/banco-falso.js` responde às consultas em memória e acusa qualquer consulta não prevista.
- Limites de tentativas nos formulários públicos que faltavam:
  - Fale conosco (5), newsletter (10) e validação de cupom (20) a cada 15 minutos;
  - o cálculo do carrinho só conta as requisições que trazem um código de cupom (150 a cada 15 minutos).
- Cancelamento pelo cliente:
  - botão "Cancelar pedido" em Minha conta para pedidos recebidos ou em separação, com confirmação;
  - os itens voltam ao estoque (produto e tamanho), o cancelamento entra no histórico e o cupom usado é liberado;
  - o pagamento fica como "cancelado" (nada foi pago) ou "estornado" (já estava aprovado; simulação);
  - a linha do tempo, a página do pedido, o rastreio e o painel mostram o motivo do cancelamento;
  - Termos de uso e Trocas e devoluções explicam a regra.
- Pix ou boleto vencido passa a liberar o cupom usado no pedido, como no cancelamento pelo cliente.
- Correção: a linha digitável do boleto tinha 46 dígitos; o campo livre foi completado e ela passou a ter os 47 do padrão.

**Arquivos**

- Novos:
  - `src/utils/cancelamento.js`
  - `testes/*.test.js` e `testes/apoio/banco-falso.js`
- Alterados:
  - `server.js`
  - `src/middlewares/limites.js`
  - `src/rotas/pedidos.js`, `site.js`, `carrinho.js` e `relatorios.js`
  - `src/utils/pagamentos.js`
  - `src/banco/atualizar.js`
  - `public/js/compartilhado/app.js`
  - `public/js/paginas/conta.js`, `pedido-confirmado.js` e `admin.js`
  - `public/css/style.css`
  - `public/termos.html` e `public/trocas.html`
  - `scripts/verificar.js`
  - `package.json` (dependência `compression` e comando `test`)
  - `README.md`

**Banco**

| Mudança | Detalhe |
| --- | --- |
| Coluna `pedidos.situacao_pagamento` | O `ENUM` ganhou `cancelado` e `estornado`; bancos existentes são atualizados ao iniciar o servidor |

---

## Fase 14: Banda Slipknot

**Funcionalidades**

- Três produtos novos da banda Slipknot: Camiseta Slipknot – Iowa, Disco de Vinil Slipknot – Slipknot e Pôster Slipknot – Vol. 3: (The Subliminal Verses).
- A banda aparece no menu de bandas, no filtro do catálogo e na faixa da página inicial, com o logo.
- Fotos de produto montadas no mesmo padrão das demais (900 x 900, em JPG e WebP), com a capa de cada álbum na galeria.

**Arquivos**

- Novos:
  - `public/img/bandas/slipknot.png`
  - `public/img/fotos/produtos/` e `public/img/fotos/capas/`: `camiseta-slipknot-iowa`, `vinil-slipknot-1999` e `poster-slipknot-vol-3` (`.jpg` e `.webp`)
- Alterados:
  - `database/riff_store.sql`
  - `src/banco/atualizar.js`
  - `public/js/paginas/home.js`
  - `public/css/style.css`
  - `public/img/CREDITOS.md`
  - `README.md`

**Banco**

| Mudança | Detalhe |
| --- | --- |
| Dados iniciais | Produtos 32 a 34 em `produtos`; a camiseta recebe os tamanhos P, M, G e GG |
| Migração | Bancos existentes recebem os três produtos ao iniciar o servidor, uma única vez (conferência pelo slug) |

---

## Fase 15: Banner do Slipknot e imagem ao lado do texto

**Funcionalidades**

- Banner "Slipknot chegou à Riff Store." no carrossel da página inicial, com botões para os produtos da banda e para os lançamentos.
- Imagem opcional ao lado do texto do banner:
  - novo campo "Imagem ao lado do texto" no cadastro de banners do painel, com o mesmo seletor de imagens;
  - aparece só em telas grandes; em celulares e tablets o banner mostra o fundo e o texto, sem nada atrás das letras;
  - não é usada nos banners com decoração de disco ou de oferta, que já ocupam esse espaço.
- O banner e os produtos do Slipknot entram em bancos existentes uma única vez (marca `carga_slipknot` em `configuracoes`): o que o administrador excluir pelo painel não volta ao reiniciar o servidor.

**Arquivos**

- Novos:
  - `public/img/fotos/banner-slipknot-produtos.webp`
- Alterados:
  - `database/riff_store.sql`
  - `src/banco/atualizar.js`
  - `src/rotas/site.js` e `src/rotas/admin.js`
  - `public/js/paginas/home.js` e `public/js/paginas/admin.js`
  - `public/admin.html`
  - `public/css/style.css`
  - `public/img/CREDITOS.md`

**Banco**

| Mudança | Detalhe |
| --- | --- |
| Coluna `banners.imagem_lateral` | `VARCHAR(255) NULL`; bancos existentes recebem a coluna ao iniciar o servidor |
| Dados iniciais | Banner do Slipknot em `banners` e a marca `carga_slipknot` em `configuracoes` |

---

## Fase 16: Acabamento visual

**Funcionalidades**

- Cards de produto:
  - as fotos das camisetas ganharam o mesmo fundo cinza claro dos vinis e CDs (antes eram brancas);
  - a linha das estrelas e o bloco de Pix e parcelas têm altura fixa: nome, preço e botão ficam alinhados na fileira.
- Categorias: sombra mais longa atrás do texto; no celular fica só a contagem de produtos, em uma linha.
- Ritmo da página inicial:
  - duas seções claras seguidas não somam mais os dois espaçamentos;
  - sem margem extra antes do rodapé;
  - "Lançamentos" mostra sempre os quatro produtos mais recentes;
  - a galeria deixou de repetir fotos das categorias e do "Compre o visual".
- Celular: o banner ocupa cerca de 70% da tela, e a faixa de bandas e os benefícios aparecem sem rolar; os benefícios ficam em uma coluna, um por linha.
- Kits: cartão sólido com faixa vermelha no topo (no lugar da borda tracejada) e botão escuro.
- Página do produto: descrição com largura de leitura e detalhes em duas colunas, abaixo dela.
- Carrinho: os campos de CEP e de cupom têm o mesmo tamanho.
- Rodapé: e-mail em uma linha e selos de compra segura lado a lado.

**Arquivos**

- Alterados:
  - `public/css/style.css` (bloco "Acabamento visual" no fim do arquivo)
  - `public/js/compartilhado/app.js` e `public/js/paginas/home.js`
  - `public/index.html`, `public/produto.html` e `public/carrinho.html`
  - `public/img/fotos/produtos/camiseta-*.jpg` e `.webp`

**Banco**

Nenhuma mudança.

---

## Fase 17: Cashback

**Funcionalidades**

- Ganho: um percentual do valor pago em produtos (depois de promoções, cupom e desconto do Pix, sem o frete) volta como saldo. O padrão é 5%, editável no painel em Configurações; 0 desativa.
- Crédito: entra quando o pagamento é aprovado (na hora, no cartão; ao confirmar, no Pix e no boleto), uma única vez por pedido.
- Uso: na etapa de pagamento do checkout, a opção "Usar meu saldo de cashback" abate até 50% dos produtos do pedido. O frete não é pago com saldo, e o valor pago com saldo não gera novo cashback.
- Cancelamento (pelo cliente ou por vencimento do Pix/boleto): o saldo usado volta e o cashback recebido pelo pedido é retirado.
- Onde aparece:
  - página do produto e carrinho: quanto a compra devolve; no carrinho, também o saldo disponível;
  - checkout: opção de usar o saldo, linha no resumo e o ganho da compra;
  - página do pedido: saldo usado e cashback ganho;
  - Minha conta → Cashback: saldo e extrato dos lançamentos;
  - Termos de uso: regras do cashback.
- O saldo não é uma coluna: é a soma do extrato (`cashback_movimentos`), calculada no servidor. No pedido, a conta do cliente fica travada até o fim da transação, para dois pedidos simultâneos não gastarem o mesmo saldo.

**Arquivos**

- Novos:
  - `src/utils/cashback.js`
  - `src/rotas/cashback.js`
  - `testes/cashback.test.js`
- Alterados:
  - `server.js`
  - `src/utils/precos.js`, `regras.js` e `cancelamento.js`
  - `src/rotas/pedidos.js`, `carrinho.js` e `admin.js`
  - `src/banco/atualizar.js` e `database/riff_store.sql`
  - `public/js/paginas/carrinho.js`, `checkout.js`, `pedido-confirmado.js`, `produto.js` e `conta.js`
  - `public/carrinho.html`, `checkout.html`, `produto.html`, `conta.html`, `admin.html` e `termos.html`
  - `public/css/style.css`
  - `testes/apoio/banco-falso.js`
  - `README.md`

**Banco**

| Mudança | Detalhe |
| --- | --- |
| Tabela `cashback_movimentos` | Extrato: `usuario_id`, `pedido_id`, `tipo` (crédito, uso, devolução ou estorno), `valor` (positivo ou negativo) e data |
| Colunas em `pedidos` | `cashback_usado` e `cashback_ganho` |
| Configuração | `cashback_percentual` (padrão 5) |
| Dados iniciais | O cliente de teste começa com o cashback de dois pedidos entregues |
| Migração | Bancos existentes recebem a tabela, as colunas e a configuração ao iniciar o servidor; pedidos antigos não geram cashback retroativo |

---

## Fase 18: Visual de campanha (Black Friday)

**Funcionalidades**

- Enquanto uma campanha vale para toda a loja (alvo "todos", como a Black Friday), o site inteiro muda de visual, em preto e amarelo:
  - faixa no topo, no lugar dos avisos, com o nome da campanha, o percentual, contagem regressiva e link para as ofertas;
  - o link "Promoções" do menu vira o link da campanha, em destaque;
  - banner da página inicial com destaque, botão e contagem em amarelo;
  - cards com o selo do desconto maior, selo da campanha em amarelo, preço em vermelho e maior, e "Economize" em amarelo;
  - página do produto, visualização rápida e página da campanha com as mesmas cores.
- O tema liga e desliga sozinho, pelas datas da campanha cadastrada no painel; quando a contagem zera, a página volta ao visual normal.
- A última resposta fica na sessão do navegador, para a página seguinte já abrir com o tema, sem piscar.
- O painel administrativo não muda de visual.

**Arquivos**

- Alterados:
  - `src/rotas/produtos.js` (rota `GET /api/campanha-destaque`)
  - `public/js/compartilhado/app.js` e `public/js/paginas/home.js`
  - `public/css/style.css` (bloco "Tema de campanha" no fim do arquivo)

**Banco**

Nenhuma mudança.

