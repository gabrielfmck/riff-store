-- Modelo relacional: IDs identificam registros, e chaves estrangeiras preservam relacionamentos.
-- Produtos pertencem a categorias; pedidos pertencem a usuários e contêm itens de produtos.
-- DECIMAL representa valores monetários, e CHECK restringe preços, estoque, quantidade e notas.
-- Os DROP TABLE abaixo fazem parte da instalação/restauração e apagam tabelas existentes.
-- =============================================================
-- Riff Store: Merch & Vinis de Rock
-- Banco de dados completo (estrutura + dados iniciais)
--
-- Como importar no XAMPP:
--   1. Inicie o Apache e o MySQL no painel do XAMPP
--   2. Abra http://localhost/phpmyadmin
--   3. Aba "Importar" -> escolha este arquivo -> "Executar"
--   (o banco "riff_store" é criado automaticamente; reimportar apaga os dados)
--
-- Contas: admin@riffstore.com / admin123  ·  cliente@riffstore.com / cliente123
-- Arquivo de instalação: estrutura e dados iniciais usados por npm run db:init.
-- =============================================================

SET NAMES utf8mb4;
SET time_zone = '-03:00';

-- =============================================================
-- Riff Store: Merch & Vinis de Rock
-- Modelo do banco de dados (MySQL 8+ / MariaDB 10.5+)
-- =============================================================

CREATE DATABASE IF NOT EXISTS riff_store
  DEFAULT CHARACTER SET utf8mb4
  DEFAULT COLLATE utf8mb4_unicode_ci;

USE riff_store;

DROP TABLE IF EXISTS registros;
DROP TABLE IF EXISTS banners;
DROP TABLE IF EXISTS cashback_movimentos;
DROP TABLE IF EXISTS kit_itens;
DROP TABLE IF EXISTS kits;
DROP TABLE IF EXISTS regras_progressivas;
DROP TABLE IF EXISTS campanhas;
DROP TABLE IF EXISTS avise_me;
DROP TABLE IF EXISTS favoritos;
DROP TABLE IF EXISTS carrinhos;
DROP TABLE IF EXISTS pedidos_historico;
DROP TABLE IF EXISTS cupons_uso;
DROP TABLE IF EXISTS cupons;
DROP TABLE IF EXISTS itens_pedido;
DROP TABLE IF EXISTS produto_variacoes;
DROP TABLE IF EXISTS pedidos;
DROP TABLE IF EXISTS avaliacoes;
DROP TABLE IF EXISTS produtos;
DROP TABLE IF EXISTS categorias;
DROP TABLE IF EXISTS mensagens;
DROP TABLE IF EXISTS newsletter;
DROP TABLE IF EXISTS anuncios;
DROP TABLE IF EXISTS configuracoes;
DROP TABLE IF EXISTS enderecos;
DROP TABLE IF EXISTS usuarios;

-- Usuários: clientes e administradores ------------------------
CREATE TABLE usuarios (
  id                INT AUTO_INCREMENT PRIMARY KEY,
  nome              VARCHAR(120) NOT NULL,
  email             VARCHAR(160) NOT NULL UNIQUE,
  senha_hash        VARCHAR(100) NOT NULL,
  telefone          VARCHAR(20)  NULL,
  cpf               CHAR(14)     NULL,           -- 000.000.000-00, guardado no primeiro pedido
  perfil            ENUM('cliente', 'admin') NOT NULL DEFAULT 'cliente',
  bloqueado         TINYINT(1)   NOT NULL DEFAULT 0,
  token_recuperacao VARCHAR(64)  NULL,
  token_expira      DATETIME     NULL,
  criado_em         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Categorias da vitrine ----------------------------------------
CREATE TABLE categorias (
  id     INT AUTO_INCREMENT PRIMARY KEY,
  nome   VARCHAR(60) NOT NULL,
  slug   VARCHAR(60) NOT NULL UNIQUE,
  icone  VARCHAR(40) NULL,
  imagem VARCHAR(255) NULL,
  ordem  INT NOT NULL DEFAULT 0
);

-- Produtos -----------------------------------------------------
-- Os selos são calculados a partir destes dados (src/utils/catalogo.js), nesta ordem:
--   "Novo"             -> criado_em nos últimos 30 dias
--   "-X%"              -> preco_promocional preenchido e promocao_fim no futuro
--   "Esgotado"         -> estoque = 0
--   "Últimas unidades" -> estoque entre 1 e 5
--   "Mais vendido"     -> entre os 5 com mais unidades vendidas em 90 dias (itens_pedido)
--   "Edição limitada"  -> edicao_limitada = 1
--   "Frete grátis"     -> preço atual a partir do valor do frete grátis
-- Em vestuário (tem_tamanhos = 1), estoque é a soma do estoque de cada tamanho.
CREATE TABLE produtos (
  id                INT AUTO_INCREMENT PRIMARY KEY,
  categoria_id      INT NOT NULL,
  nome              VARCHAR(140) NOT NULL,
  slug              VARCHAR(160) NOT NULL UNIQUE,
  banda             VARCHAR(80)  NOT NULL,
  descricao         TEXT NOT NULL,
  detalhes          TEXT NULL,            -- material, edição, medidas...
  faixas            TEXT NULL,            -- discos: uma faixa por linha
  ano               SMALLINT NULL,
  preco             DECIMAL(10,2) NOT NULL,
  preco_promocional DECIMAL(10,2) NULL,
  promocao_fim      DATETIME NULL,
  estoque           INT NOT NULL DEFAULT 0,
  tem_tamanhos      TINYINT(1) NOT NULL DEFAULT 0,
  imagem            VARCHAR(255) NOT NULL,
  galeria           TEXT NULL,            -- caminhos extras separados por vírgula
  destaque          TINYINT(1) NOT NULL DEFAULT 0,
  edicao_limitada   TINYINT(1) NOT NULL DEFAULT 0,
  ativo             TINYINT(1) NOT NULL DEFAULT 1,
  criado_em         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_produto_categoria FOREIGN KEY (categoria_id) REFERENCES categorias(id),
  CONSTRAINT ck_preco CHECK (preco > 0),
  CONSTRAINT ck_estoque CHECK (estoque >= 0)
);

CREATE INDEX idx_produtos_banda ON produtos (banda);
CREATE INDEX idx_produtos_categoria ON produtos (categoria_id);

-- Estoque por tamanho (vestuário) ------------------------------
-- A baixa do pedido trava a linha do tamanho e atualiza também o total em produtos.estoque.
CREATE TABLE produto_variacoes (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  produto_id  INT NOT NULL,
  tamanho     VARCHAR(4) NOT NULL,
  ordem       TINYINT NOT NULL DEFAULT 0,
  estoque     INT NOT NULL DEFAULT 0,
  CONSTRAINT fk_variacao_produto FOREIGN KEY (produto_id) REFERENCES produtos(id) ON DELETE CASCADE,
  CONSTRAINT uq_variacao UNIQUE (produto_id, tamanho),
  CONSTRAINT ck_variacao_estoque CHECK (estoque >= 0)
);

-- Pedidos ------------------------------------------------------
CREATE TABLE pedidos (
  id               INT AUTO_INCREMENT PRIMARY KEY,
  usuario_id       INT NOT NULL,
  nome_cliente     VARCHAR(120) NOT NULL,
  email            VARCHAR(160) NOT NULL,
  telefone         VARCHAR(20)  NOT NULL,
  cpf              CHAR(14)     NULL,
  cep              CHAR(9)      NOT NULL,
  endereco         VARCHAR(160) NOT NULL,
  numero           VARCHAR(10)  NOT NULL,
  complemento      VARCHAR(80)  NULL,
  bairro           VARCHAR(80)  NOT NULL,
  cidade           VARCHAR(80)  NOT NULL,
  uf               CHAR(2)      NOT NULL,
  forma_pagamento  ENUM('pix', 'cartao', 'boleto') NOT NULL,
  -- Pagamento simulado: Pix e boleto ficam pendentes até vencer; vencidos são cancelados.
  -- Pedido cancelado pelo cliente: "cancelado" (nada foi pago) ou "estornado" (já estava pago).
  situacao_pagamento ENUM('pendente', 'aprovado', 'expirado', 'cancelado', 'estornado') NOT NULL DEFAULT 'aprovado',
  pagamento_expira_em DATETIME NULL,
  pagamento_codigo VARCHAR(255) NULL,                -- Pix copia e cola ou linha digitável do boleto
  cartao_final     CHAR(4)      NULL,                -- só os 4 últimos dígitos; nunca o número ou o CVV
  cartao_bandeira  VARCHAR(20)  NULL,
  pago_em          DATETIME     NULL,
  subtotal         DECIMAL(10,2) NOT NULL,
  frete            DECIMAL(10,2) NOT NULL,
  cupom            VARCHAR(20)  NULL,
  desconto_promocoes DECIMAL(10,2) NOT NULL DEFAULT 0, -- kits e desconto progressivo
  promocoes        VARCHAR(255) NULL,                  -- resumo das promoções aplicadas
  desconto         DECIMAL(10,2) NOT NULL DEFAULT 0,   -- desconto do cupom
  desconto_pagamento DECIMAL(10,2) NOT NULL DEFAULT 0, -- desconto do Pix
  cashback_usado   DECIMAL(10,2) NOT NULL DEFAULT 0,   -- saldo de cashback abatido do total
  cashback_ganho   DECIMAL(10,2) NOT NULL DEFAULT 0,   -- cashback creditado quando o pagamento é aprovado
  parcelas         TINYINT NOT NULL DEFAULT 1,
  juros            DECIMAL(10,2) NOT NULL DEFAULT 0,   -- juros do parcelamento no cartão
  total            DECIMAL(10,2) NOT NULL,             -- subtotal - promoções - cupom - Pix + frete + juros
  prazo_min        TINYINT NULL,                       -- prazo de entrega em dias úteis
  prazo_max        TINYINT NULL,
  codigo_rastreio  VARCHAR(20) NULL,                   -- simulado, gerado quando o pedido é enviado
  status           ENUM('recebido', 'em_separacao', 'enviado', 'entregue', 'cancelado') NOT NULL DEFAULT 'recebido',
  criado_em        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_pedido_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id)
);

-- Índices usados pelo painel (pedidos recentes, faturamento e filtro por status)
CREATE INDEX idx_pedidos_criado ON pedidos (criado_em);
CREATE INDEX idx_pedidos_status ON pedidos (status);
CREATE INDEX idx_pedidos_pagamento ON pedidos (situacao_pagamento, pagamento_expira_em);
CREATE INDEX idx_pedidos_rastreio ON pedidos (codigo_rastreio);

-- Histórico de status do pedido, com data e hora de cada mudança (linha do tempo e rastreio)
CREATE TABLE pedidos_historico (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  pedido_id  INT NOT NULL,
  status     ENUM('recebido', 'em_separacao', 'enviado', 'entregue', 'cancelado') NOT NULL,
  criado_em  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_historico_pedido FOREIGN KEY (pedido_id) REFERENCES pedidos(id) ON DELETE CASCADE
);

CREATE INDEX idx_historico_pedido ON pedidos_historico (pedido_id, criado_em);

-- Endereços salvos na conta do cliente --------------------------
CREATE TABLE enderecos (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  usuario_id    INT NOT NULL,
  apelido       VARCHAR(40)  NULL,                 -- ex.: Casa, Trabalho
  destinatario  VARCHAR(120) NULL,
  cep           CHAR(9)      NOT NULL,
  endereco      VARCHAR(160) NOT NULL,
  numero        VARCHAR(10)  NOT NULL,
  complemento   VARCHAR(80)  NULL,
  bairro        VARCHAR(80)  NOT NULL,
  cidade        VARCHAR(80)  NOT NULL,
  uf            CHAR(2)      NOT NULL,
  padrao        TINYINT(1)   NOT NULL DEFAULT 0,
  criado_em     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_endereco_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
);

CREATE INDEX idx_enderecos_usuario ON enderecos (usuario_id, padrao);

-- Itens do pedido: guarda o preço no momento da compra ----------
-- Cada item preserva o nome e o preço da compra, mesmo se o catálogo for editado depois.
CREATE TABLE itens_pedido (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  pedido_id       INT NOT NULL,
  produto_id      INT NOT NULL,
  variacao_id     INT NULL,                -- tamanho comprado (vestuário)
  nome_produto    VARCHAR(140) NOT NULL,
  tamanho         VARCHAR(4) NULL,
  quantidade      INT NOT NULL,
  preco_unitario  DECIMAL(10,2) NOT NULL,
  CONSTRAINT fk_item_pedido  FOREIGN KEY (pedido_id)  REFERENCES pedidos(id) ON DELETE CASCADE,
  CONSTRAINT fk_item_produto FOREIGN KEY (produto_id) REFERENCES produtos(id),
  CONSTRAINT fk_item_variacao FOREIGN KEY (variacao_id) REFERENCES produto_variacoes(id) ON DELETE SET NULL,
  CONSTRAINT ck_quantidade CHECK (quantidade > 0)
);

-- Índice para somar as vendas de cada produto (mais vendidos e relatórios)
CREATE INDEX idx_itens_produto_pedido ON itens_pedido (produto_id, pedido_id);

-- Carrinho salvo na conta: uma linha por produto e tamanho. O navegador mantém uma
-- cópia no localStorage, mesclada com esta tabela quando o cliente entra na conta.
CREATE TABLE carrinhos (
  id             INT AUTO_INCREMENT PRIMARY KEY,
  usuario_id     INT NOT NULL,
  produto_id     INT NOT NULL,
  tamanho        VARCHAR(4) NOT NULL DEFAULT '',   -- vazio quando o produto não tem tamanhos
  quantidade     INT NOT NULL,
  atualizado_em  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_carrinho_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
  CONSTRAINT fk_carrinho_produto FOREIGN KEY (produto_id) REFERENCES produtos(id) ON DELETE CASCADE,
  CONSTRAINT uq_carrinho_item UNIQUE (usuario_id, produto_id, tamanho),
  CONSTRAINT ck_carrinho_quantidade CHECK (quantidade BETWEEN 1 AND 20)
);

-- Favoritos da conta (o visitante sem login guarda a lista no navegador)
CREATE TABLE favoritos (
  usuario_id  INT NOT NULL,
  produto_id  INT NOT NULL,
  criado_em   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (usuario_id, produto_id),
  CONSTRAINT fk_favorito_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
  CONSTRAINT fk_favorito_produto FOREIGN KEY (produto_id) REFERENCES produtos(id) ON DELETE CASCADE
);

-- "Avise-me quando chegar": pedidos de aviso para produtos ou tamanhos esgotados
-- Extrato do cashback: o saldo do cliente é a soma dos valores -----------
CREATE TABLE cashback_movimentos (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  usuario_id  INT NOT NULL,
  pedido_id   INT NULL,
  -- credito: cashback de um pedido pago; uso: saldo gasto em um pedido (valor negativo);
  -- devolucao: saldo usado que volta no cancelamento; estorno: crédito retirado no cancelamento
  tipo        ENUM('credito', 'uso', 'devolucao', 'estorno') NOT NULL,
  valor       DECIMAL(10,2) NOT NULL,
  criado_em   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_cashback_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
  CONSTRAINT fk_cashback_pedido  FOREIGN KEY (pedido_id)  REFERENCES pedidos(id) ON DELETE SET NULL
);
CREATE INDEX idx_cashback_usuario ON cashback_movimentos (usuario_id, criado_em);

CREATE TABLE avise_me (
  id             INT AUTO_INCREMENT PRIMARY KEY,
  produto_id     INT NOT NULL,
  tamanho        VARCHAR(4) NOT NULL DEFAULT '',  -- vazio quando o produto não tem tamanhos
  email          VARCHAR(160) NOT NULL,
  usuario_id     INT NULL,
  criado_em      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  notificado_em  DATETIME NULL,                   -- preenchido pelo painel ao avisar o cliente
  CONSTRAINT fk_aviseme_produto FOREIGN KEY (produto_id) REFERENCES produtos(id) ON DELETE CASCADE,
  CONSTRAINT fk_aviseme_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL,
  CONSTRAINT uq_aviseme UNIQUE (produto_id, tamanho, email)
);

-- Promoções -----------------------------------------------------
-- Campanhas aplicam um percentual a todos os produtos, a uma categoria ou a uma banda,
-- entre o início e o fim; vale o menor preço entre a campanha e a promoção do produto.
CREATE TABLE campanhas (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  nome          VARCHAR(80)  NOT NULL,
  slug          VARCHAR(80)  NOT NULL UNIQUE,        -- endereço da página da campanha
  descricao     VARCHAR(255) NULL,
  alvo          ENUM('todos', 'categoria', 'banda') NOT NULL DEFAULT 'todos',
  categoria_id  INT NULL,
  banda         VARCHAR(80)  NULL,
  percentual    DECIMAL(5,2) NOT NULL,               -- desconto sobre o preço normal
  inicio        DATETIME     NOT NULL,
  fim           DATETIME     NOT NULL,
  selo          VARCHAR(30)  NULL,                   -- texto do selo nos produtos (ex.: Black Friday)
  banner        VARCHAR(255) NULL,                   -- imagem do banner (pasta img/)
  ativo         TINYINT(1)   NOT NULL DEFAULT 1,
  criado_em     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_campanha_categoria FOREIGN KEY (categoria_id) REFERENCES categorias(id) ON DELETE SET NULL,
  CONSTRAINT ck_campanha_percentual CHECK (percentual > 0 AND percentual < 100),
  CONSTRAINT ck_campanha_periodo CHECK (fim > inicio)
);

-- Desconto progressivo: a partir de N unidades da categoria, X% nessas unidades.
CREATE TABLE regras_progressivas (
  id                 INT AUTO_INCREMENT PRIMARY KEY,
  nome               VARCHAR(80) NOT NULL,
  categoria_id       INT NULL,                       -- NULL: vale para todos os produtos
  quantidade_minima  INT NOT NULL,
  percentual         DECIMAL(5,2) NOT NULL,
  ativo              TINYINT(1) NOT NULL DEFAULT 1,
  CONSTRAINT fk_regra_categoria FOREIGN KEY (categoria_id) REFERENCES categorias(id) ON DELETE CASCADE,
  CONSTRAINT ck_regra_quantidade CHECK (quantidade_minima >= 2),
  CONSTRAINT ck_regra_percentual CHECK (percentual > 0 AND percentual < 100)
);

-- Kits com preço próprio: o conjunto completo no carrinho sai pelo preço do kit.
CREATE TABLE kits (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  nome       VARCHAR(80)  NOT NULL,
  slug       VARCHAR(80)  NOT NULL UNIQUE,
  descricao  VARCHAR(255) NULL,
  preco      DECIMAL(10,2) NOT NULL,                 -- preço do conjunto completo
  tipo       ENUM('kit', 'visual') NOT NULL DEFAULT 'kit', -- visual: aparece em "Compre o visual"
  imagem     VARCHAR(255) NULL,                      -- foto do visual (pasta img/)
  ativo      TINYINT(1) NOT NULL DEFAULT 1,
  criado_em  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT ck_kit_preco CHECK (preco > 0)
);

CREATE TABLE kit_itens (
  kit_id      INT NOT NULL,
  produto_id  INT NOT NULL,
  quantidade  INT NOT NULL DEFAULT 1,
  PRIMARY KEY (kit_id, produto_id),
  CONSTRAINT fk_kititem_kit FOREIGN KEY (kit_id) REFERENCES kits(id) ON DELETE CASCADE,
  CONSTRAINT fk_kititem_produto FOREIGN KEY (produto_id) REFERENCES produtos(id) ON DELETE CASCADE,
  CONSTRAINT ck_kititem_quantidade CHECK (quantidade BETWEEN 1 AND 10)
);

-- Banners do carrossel da página inicial, com período de exibição --
CREATE TABLE banners (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  kicker       VARCHAR(60)  NULL,                   -- texto pequeno acima do título
  titulo       VARCHAR(120) NOT NULL,               -- **trecho** aparece em destaque
  subtitulo    VARCHAR(255) NULL,
  imagem       VARCHAR(255) NOT NULL,               -- foto de fundo (pasta img/)
  imagem_alt   VARCHAR(160) NULL,
  imagem_lateral VARCHAR(255) NULL,                 -- imagem ao lado do texto, só em telas grandes (opcional)
  cta_texto    VARCHAR(40)  NULL,
  cta_link     VARCHAR(255) NULL,
  cta2_texto   VARCHAR(40)  NULL,
  cta2_link    VARCHAR(255) NULL,
  -- disco: vinil girando; oferta: maior desconto real e contagem da oferta que termina primeiro;
  -- campanha: contagem até o fim da campanha ligada ao banner
  decoracao    ENUM('nenhuma', 'disco', 'oferta', 'campanha') NOT NULL DEFAULT 'nenhuma',
  campanha_id  INT NULL,                            -- banner só aparece com a campanha valendo
  ordem        INT NOT NULL DEFAULT 0,
  inicio       DATETIME NULL,
  fim          DATETIME NULL,
  ativo        TINYINT(1) NOT NULL DEFAULT 1,
  CONSTRAINT fk_banner_campanha FOREIGN KEY (campanha_id) REFERENCES campanhas(id) ON DELETE SET NULL
);

-- Cupons de desconto ---------------------------------------------
-- tipo: percentual (valor = %), valor (valor = R$) ou frete_gratis (valor não é usado).
-- Campos opcionais: pedido mínimo, categoria, período, limite total e limite por cliente.
CREATE TABLE cupons (
  id                INT AUTO_INCREMENT PRIMARY KEY,
  codigo            VARCHAR(20)  NOT NULL UNIQUE,
  observacao        VARCHAR(160) NULL,                 -- anotação interna do painel
  tipo              ENUM('percentual', 'valor', 'frete_gratis') NOT NULL,
  valor             DECIMAL(10,2) NOT NULL DEFAULT 0,
  pedido_minimo     DECIMAL(10,2) NOT NULL DEFAULT 0,
  categoria_id      INT NULL,
  inicio            DATETIME NULL,
  fim               DATETIME NULL,
  limite_total      INT NULL,
  limite_cliente    INT NULL,
  exige_newsletter  TINYINT(1) NOT NULL DEFAULT 0,
  ativo             TINYINT(1) NOT NULL DEFAULT 1,
  criado_em         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_cupom_categoria FOREIGN KEY (categoria_id) REFERENCES categorias(id) ON DELETE SET NULL,
  CONSTRAINT ck_cupom_valor CHECK (valor >= 0 AND (tipo <> 'percentual' OR valor <= 100))
);

-- Cada uso de cupom em um pedido (base dos limites e do relatório de uso)
CREATE TABLE cupons_uso (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  cupom_id    INT NOT NULL,
  pedido_id   INT NOT NULL UNIQUE,
  usuario_id  INT NULL,
  email       VARCHAR(160) NOT NULL,
  desconto    DECIMAL(10,2) NOT NULL DEFAULT 0,
  criado_em   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_uso_cupom   FOREIGN KEY (cupom_id)   REFERENCES cupons(id),
  CONSTRAINT fk_uso_pedido  FOREIGN KEY (pedido_id)  REFERENCES pedidos(id) ON DELETE CASCADE,
  CONSTRAINT fk_uso_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL
);

CREATE INDEX idx_uso_cupom_usuario ON cupons_uso (cupom_id, usuario_id);
CREATE INDEX idx_uso_cupom_email ON cupons_uso (cupom_id, email);

-- Avaliações (apenas de quem comprou o produto) ------------------
CREATE TABLE avaliacoes (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  produto_id  INT NOT NULL,
  usuario_id  INT NOT NULL,
  nota        TINYINT NOT NULL,
  comentario  TEXT NOT NULL,
  visivel     TINYINT(1) NOT NULL DEFAULT 1,
  criado_em   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_avaliacao_produto FOREIGN KEY (produto_id) REFERENCES produtos(id) ON DELETE CASCADE,
  CONSTRAINT fk_avaliacao_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id),
  CONSTRAINT uq_avaliacao UNIQUE (produto_id, usuario_id),
  CONSTRAINT ck_nota CHECK (nota BETWEEN 1 AND 5)
);

-- Mensagens do formulário de contato ---------------------------
CREATE TABLE mensagens (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  nome       VARCHAR(120) NOT NULL,
  email      VARCHAR(160) NOT NULL,
  assunto    VARCHAR(40)  NOT NULL,
  mensagem   TEXT NOT NULL,
  lida       TINYINT(1) NOT NULL DEFAULT 0,
  resposta   TEXT NULL,          -- resposta da loja, escrita no painel e exibida em "Minha conta"
  respondida_em DATETIME NULL,
  criado_em  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Histórico de alterações feitas no painel (src/utils/registro.js) ---
-- Sem chave estrangeira para usuarios: o registro continua mesmo se a conta for excluída,
-- e o nome de quem fez a alteração fica guardado em usuario_nome.
CREATE TABLE registros (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  usuario_id   INT NULL,
  usuario_nome VARCHAR(120) NOT NULL,
  acao         VARCHAR(40)  NOT NULL,       -- criou, editou, excluiu, cancelou, respondeu...
  recurso      VARCHAR(30)  NOT NULL,       -- produtos, cupons, pedidos...
  item_id      VARCHAR(160) NULL,
  item         VARCHAR(160) NULL,           -- nome do item no momento da alteração
  detalhe      VARCHAR(255) NULL,           -- mensagem devolvida pela rota
  criado_em    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_registros_criado (criado_em),
  INDEX idx_registros_recurso (recurso)
);

-- E-mails inscritos na newsletter (liberam o cupom ROCK10) -----
CREATE TABLE newsletter (
  email      VARCHAR(160) PRIMARY KEY,
  criado_em  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Configurações da loja (contato, redes sociais e regras de preço) --
-- Pares chave/valor permitem editar contatos, redes sociais e regras de preço pelo painel.
CREATE TABLE configuracoes (
  chave  VARCHAR(40) PRIMARY KEY,
  valor  VARCHAR(255) NOT NULL
);

-- Barra de anúncios do topo (editável no painel; sem datas, vale sempre) --
CREATE TABLE anuncios (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  texto      VARCHAR(160) NOT NULL,          -- **trecho** aparece em negrito
  link       VARCHAR(255) NULL,              -- página da loja ou endereço https
  icone      VARCHAR(30)  NOT NULL DEFAULT 'megaphone',
  ordem      INT NOT NULL DEFAULT 0,
  inicio     DATETIME NULL,
  fim        DATETIME NULL,
  ativo      TINYINT(1) NOT NULL DEFAULT 1,
  criado_em  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- -------------------------------------------------------------
-- Dados iniciais
-- -------------------------------------------------------------

INSERT INTO categorias (id, nome, slug, icone, ordem) VALUES
  (1, 'Camisetas', 'camisetas', 'bi-tag', 1),
  (2, 'Discos de Vinil', 'vinil', 'bi-vinyl', 2),
  (3, 'CDs', 'cds', 'bi-disc', 3),
  (4, 'Pôsteres', 'posteres', 'bi-image', 4),
  (5, 'Acessórios', 'acessorios', 'bi-bag', 5);

INSERT INTO produtos (id, categoria_id, nome, slug, banda, descricao, detalhes, faixas, ano, preco, preco_promocional, promocao_fim, estoque, tem_tamanhos, imagem, galeria, destaque, criado_em) VALUES
  (1, 1, 'Camiseta Nirvana – Bleach', 'camiseta-nirvana-bleach', 'Nirvana', 'Camiseta preta com a capa de Bleach (1989), o primeiro disco do Nirvana, estampada no peito. Malha macia, gola reforçada e caimento reto, para usar no show ou no dia a dia.', 'Malha 100% algodão fio 30.1 penteado\nEstampa da capa em silk-screen de alta definição\nGola careca com ribana reforçada\nLavar do avesso, em água fria', NULL, NULL, 89.90, NULL, NULL, 34, 1, 'img/fotos/produtos/camiseta-nirvana-bleach.jpg', 'img/fotos/capas/camiseta-nirvana-bleach.jpg,img/fotos/camisetas-arara.jpg', 1, TIMESTAMP(CURDATE() - INTERVAL 60 DAY, '14:00:00')),
  (2, 1, 'Camiseta Rolling Stones – Tattoo You', 'camiseta-rolling-stones-tattoo-you', 'Rolling Stones', 'Camiseta preta com a capa de Tattoo You (1981), o disco de "Start Me Up". Um clássico dos Stones para quem tem atitude de sobra.', 'Malha 100% algodão fio 30.1 penteado\nEstampa da capa em silk-screen de alta definição\nGola careca com ribana reforçada\nLavar do avesso, em água fria', NULL, NULL, 89.90, 69.90, NOW() + INTERVAL 222 HOUR, 21, 1, 'img/fotos/produtos/camiseta-rolling-stones-tattoo-you.jpg', 'img/fotos/capas/camiseta-rolling-stones-tattoo-you.jpg,img/fotos/camisetas-arara.jpg', 1, TIMESTAMP(CURDATE() - INTERVAL 67 DAY, '14:59:00')),
  (3, 1, 'Camiseta AC/DC – Highway to Hell', 'camiseta-acdc-highway-to-hell', 'AC/DC', 'Camiseta preta com a capa de Highway to Hell (1979), o último disco com Bon Scott nos vocais. Para quem gosta de som alto.', 'Malha 100% algodão fio 30.1 penteado\nEstampa da capa em silk-screen de alta definição\nGola careca com ribana reforçada\nLavar do avesso, em água fria', NULL, NULL, 89.90, NULL, NULL, 40, 1, 'img/fotos/produtos/camiseta-acdc-highway-to-hell.jpg', 'img/fotos/capas/camiseta-acdc-highway-to-hell.jpg,img/fotos/camisetas-arara.jpg', 1, TIMESTAMP(CURDATE() - INTERVAL 74 DAY, '14:58:00')),
  (4, 1, 'Camiseta Metallica – Master of Puppets', 'camiseta-metallica-master-of-puppets', 'Metallica', 'Camiseta preta com a capa de Master of Puppets (1986): o cemitério de cruzes e os fios de marionete do álbum mais cultuado do thrash metal.', 'Malha 100% algodão fio 30.1 penteado\nEstampa da capa em silk-screen de alta definição\nGola careca com ribana reforçada\nLavar do avesso, em água fria', NULL, NULL, 99.90, NULL, NULL, 18, 1, 'img/fotos/produtos/camiseta-metallica-master-of-puppets.jpg', 'img/fotos/capas/camiseta-metallica-master-of-puppets.jpg,img/fotos/camisetas-arara.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 6 DAY, '14:42:00')),
  (5, 1, 'Camiseta Iron Maiden – The Trooper', 'camiseta-iron-maiden-trooper', 'Iron Maiden', 'Camiseta preta com a arte de The Trooper (1983): o Eddie de casaca vermelha e bandeira em punho. Esgotada no momento, volte em breve!', 'Malha 100% algodão fio 30.1 penteado\nEstampa da capa em silk-screen de alta definição\nGola careca com ribana reforçada\nLavar do avesso, em água fria', NULL, NULL, 99.90, NULL, NULL, 0, 1, 'img/fotos/produtos/camiseta-iron-maiden-trooper.jpg', 'img/fotos/capas/camiseta-iron-maiden-trooper.jpg,img/fotos/camisetas-arara.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 88 DAY, '14:56:00')),
  (6, 1, 'Camiseta Ramones – Rocket to Russia', 'camiseta-ramones-rocket-to-russia', 'Ramones', 'Camiseta preta com a capa de Rocket to Russia (1977), o disco de "Sheena Is a Punk Rocker". Três acordes e muita atitude.', 'Malha 100% algodão fio 30.1 penteado\nEstampa da capa em silk-screen de alta definição\nGola careca com ribana reforçada\nLavar do avesso, em água fria', NULL, NULL, 79.90, 59.90, NOW() + INTERVAL 222 HOUR, 27, 1, 'img/fotos/produtos/camiseta-ramones-rocket-to-russia.jpg', 'img/fotos/capas/camiseta-ramones-rocket-to-russia.jpg,img/fotos/camisetas-arara.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 95 DAY, '14:55:00')),
  (7, 1, 'Camiseta Led Zeppelin – Led Zeppelin I', 'camiseta-led-zeppelin-i', 'Led Zeppelin', 'Camiseta preta com a capa do primeiro disco do Led Zeppelin (1969): o dirigível Hindenburg em chamas, em preto e branco.', 'Malha 100% algodão fio 30.1 penteado, cor off-white\nEstampa da capa em silk-screen de alta definição\nGola careca com ribana reforçada\nLavar do avesso, em água fria', NULL, NULL, 89.90, NULL, NULL, 15, 1, 'img/fotos/produtos/camiseta-led-zeppelin-i.jpg', 'img/fotos/capas/camiseta-led-zeppelin-i.jpg,img/fotos/camisetas-arara.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 102 DAY, '14:54:00')),
  (8, 1, 'Camiseta Queen – News of the World', 'camiseta-queen-news-of-the-world', 'Queen', 'Camiseta preta com a capa de News of the World (1977), o disco de "We Will Rock You" e "We Are the Champions", com o robô gigante de Frank Kelly Freas.', 'Malha 100% algodão fio 30.1 penteado\nEstampa da capa em silk-screen de alta definição\nGola careca com ribana reforçada\nLavar do avesso, em água fria', NULL, NULL, 89.90, NULL, NULL, 22, 1, 'img/fotos/produtos/camiseta-queen-news-of-the-world.jpg', 'img/fotos/capas/camiseta-queen-news-of-the-world.jpg,img/fotos/camisetas-arara.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 14 DAY, '14:50:00')),
  (9, 1, 'Camiseta Legião Urbana – Que País É Este', 'camiseta-legiao-urbana-que-pais-e-este', 'Legião Urbana', 'Homenagem ao rock de Brasília: camiseta preta com a capa de Que País É Este (1987), o terceiro disco da Legião Urbana.', 'Malha 100% algodão fio 30.1 penteado, cor chumbo\nEstampa da capa em silk-screen de alta definição\nGola careca com ribana reforçada\nLavar do avesso, em água fria', NULL, NULL, 79.90, NULL, NULL, 30, 1, 'img/fotos/produtos/camiseta-legiao-urbana-que-pais-e-este.jpg', 'img/fotos/capas/camiseta-legiao-urbana-que-pais-e-este.jpg,img/fotos/camisetas-arara.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 116 DAY, '14:52:00')),
  (10, 1, 'Camiseta Sepultura – Roots', 'camiseta-sepultura-roots', 'Sepultura', 'O metal brasileiro mais conhecido do mundo: camiseta preta com a capa de Roots (1996), o disco que misturou thrash metal e percussão brasileira.', 'Malha 100% algodão fio 30.1 penteado\nEstampa da capa em silk-screen de alta definição\nGola careca com ribana reforçada\nLavar do avesso, em água fria', NULL, NULL, 94.90, NULL, NULL, 12, 1, 'img/fotos/produtos/camiseta-sepultura-roots.jpg', 'img/fotos/capas/camiseta-sepultura-roots.jpg,img/fotos/camisetas-arara.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 12 DAY, '14:24:00')),
  (11, 2, 'Disco de Vinil Pink Floyd – The Dark Side of the Moon', 'vinil-pink-floyd-dark-side', 'Pink Floyd', 'Um dos álbuns mais vendidos da história, em LP de 180 gramas. Prensagem remasterizada, capa gatefold e encarte com pôsteres.', 'LP 180 g, 33 1/3 RPM\nCapa gatefold com encarte\nRemasterizado\nLançamento original: 1973', 'Speak to Me\nBreathe\nOn the Run\nTime\nThe Great Gig in the Sky\nMoney\nUs and Them\nAny Colour You Like\nBrain Damage\nEclipse', 1973, 189.90, NULL, NULL, 9, 0, 'img/fotos/produtos/vinil-pink-floyd-dark-side.jpg', 'img/fotos/capas/vinil-pink-floyd-dark-side.jpg,img/fotos/toca-discos-agulha.jpg', 1, TIMESTAMP(CURDATE() - INTERVAL 130 DAY, '14:50:00')),
  (12, 2, 'Disco de Vinil Nirvana – MTV Unplugged in New York', 'vinil-nirvana-unplugged', 'Nirvana', 'O lendário acústico gravado em 1993 para a MTV, com "About a Girl", "The Man Who Sold the World" e "Where Did You Sleep Last Night". LP de 180 gramas.', 'LP 180 g, 33 1/3 RPM\nCapa com acabamento fosco\nLançamento original: 1994', 'About a Girl\nCome as You Are\nJesus Doesn\'t Want Me for a Sunbeam\nThe Man Who Sold the World\nPennyroyal Tea\nDumb\nPolly\nOn a Plain\nSomething in the Way\nPlateau\nOh Me\nLake of Fire\nAll Apologies\nWhere Did You Sleep Last Night', 1994, 179.90, 149.90, NOW() + INTERVAL 150 HOUR, 6, 0, 'img/fotos/produtos/vinil-nirvana-unplugged.jpg', 'img/fotos/capas/vinil-nirvana-unplugged.jpg,img/fotos/toca-discos-agulha.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 137 DAY, '14:49:00')),
  (13, 2, 'Disco de Vinil AC/DC – Back in Black', 'vinil-acdc-back-in-black', 'AC/DC', 'Capa toda preta, riffs inesquecíveis e um dos álbuns de rock mais vendidos de todos os tempos. Edição remasterizada.', 'LP 180 g, 33 1/3 RPM\nRemasterizado\nLançamento original: 1980', 'Hells Bells\nShoot to Thrill\nWhat Do You Do for Money Honey\nGivin the Dog a Bone\nLet Me Put My Love into You\nBack in Black\nYou Shook Me All Night Long\nHave a Drink on Me\nShake a Leg\nRock and Roll Ain\'t Noise Pollution', 1980, 169.90, NULL, NULL, 11, 0, 'img/fotos/produtos/vinil-acdc-back-in-black.jpg', 'img/fotos/capas/vinil-acdc-back-in-black.jpg,img/fotos/toca-discos-agulha.jpg', 1, TIMESTAMP(CURDATE() - INTERVAL 144 DAY, '14:48:00')),
  (14, 2, 'Disco de Vinil Led Zeppelin – IV', 'vinil-led-zeppelin-iv', 'Led Zeppelin', 'O quarto álbum, sem título na capa, guarda "Stairway to Heaven" e "Black Dog". Prensagem remasterizada em 180 gramas.', 'LP 180 g, 33 1/3 RPM\nCapa sanduíche com encarte\nLançamento original: 1971', 'Black Dog\nRock and Roll\nThe Battle of Evermore\nStairway to Heaven\nMisty Mountain Hop\nFour Sticks\nGoing to California\nWhen the Levee Breaks', 1971, 189.90, NULL, NULL, 7, 0, 'img/fotos/produtos/vinil-led-zeppelin-iv.jpg', 'img/fotos/capas/vinil-led-zeppelin-iv.jpg,img/fotos/toca-discos-agulha.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 151 DAY, '14:47:00')),
  (15, 2, 'Disco de Vinil Metallica – Metallica (Black Album)', 'vinil-metallica-black-album', 'Metallica', 'Edição dupla remasterizada do álbum que levou o metal às rádios do mundo inteiro, com "Enter Sandman" e "Nothing Else Matters".', 'LP duplo 180 g, 45 RPM\nCapa gatefold\nRemasterizado\nLançamento original: 1991', 'Enter Sandman\nSad but True\nHoly Wars... The Punishment Due\nThe Unforgiven\nWherever I May Roam\nDon\'t Tread on Me\nThrough the Never\nNothing Else Matters\nOf Wolf and Man\nThe God That Failed\nMy Friend of Misery\nThe Struggle Within', 1991, 249.90, NULL, NULL, 4, 0, 'img/fotos/produtos/vinil-metallica-black-album.jpg', 'img/fotos/capas/vinil-metallica-black-album.jpg,img/fotos/toca-discos-agulha.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 7 DAY, '14:59:00')),
  (16, 2, 'Disco de Vinil Queen – A Night at the Opera', 'vinil-queen-night-opera', 'Queen', 'O álbum de "Bohemian Rhapsody", com a capa branca e o brasão da banda. Uma obra-prima do rock teatral.', 'LP 180 g, 33 1/3 RPM\nEncarte com letras\nLançamento original: 1975', 'Death on Two Legs\nLazing on a Sunday Afternoon\nI\'m in Love with My Car\nYou\'re My Best Friend\n\'39\nSweet Lady\nSeaside Rendezvous\nThe Prophet\'s Song\nLove of My Life\nGood Company\nBohemian Rhapsody\nGod Save the Queen', 1975, 179.90, 139.90, NOW() + INTERVAL 294 HOUR, 8, 0, 'img/fotos/produtos/vinil-queen-night-opera.jpg', 'img/fotos/capas/vinil-queen-night-opera.jpg,img/fotos/toca-discos-agulha.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 165 DAY, '14:45:00')),
  (17, 2, 'Disco de Vinil Secos & Molhados – 1973', 'vinil-secos-molhados', 'Secos & Molhados', 'Estreia histórica do rock brasileiro, com "Sangue Latino" e "O Vira". Reedição em vinil com encarte e fotos raras.', 'LP 180 g, 33 1/3 RPM\nEncarte com fotos\nLançamento original: 1973', 'Sangue Latino\nO Vira\nO Patrão Nosso de Cada Dia\nAmor\nPrimavera nos Dentes\nAssim Assado\nMulher Barriguda\nEl Rey\nRosa de Hiroshima\nPrece Cósmica\nRondó do Capitão\nAs Andorinhas\nFala', 1973, 159.90, NULL, NULL, 5, 0, 'img/fotos/produtos/vinil-secos-molhados.jpg', 'img/fotos/capas/vinil-secos-molhados.jpg,img/fotos/toca-discos-agulha.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 9 DAY, '14:33:00')),
  (18, 3, 'CD Iron Maiden – The Number of the Beast', 'cd-iron-maiden-number-beast', 'Iron Maiden', 'O primeiro álbum com Bruce Dickinson nos vocais, com "Run to the Hills" e "Hallowed Be Thy Name". Edição remasterizada.', 'CD em caixa acrílica\nEncarte com letras\nRemasterizado', 'Invaders\nChildren of the Damned\nThe Prisoner\n22 Acacia Avenue\nThe Number of the Beast\nRun to the Hills\nGangland\nHallowed Be Thy Name', 1982, 49.90, NULL, NULL, 19, 0, 'img/fotos/produtos/cd-iron-maiden-number-beast.jpg', 'img/fotos/capas/cd-iron-maiden-number-beast.jpg,img/fotos/cds-caixa.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 179 DAY, '14:43:00')),
  (19, 3, 'CD Ramones – Ramones (1976)', 'cd-ramones-1976', 'Ramones', 'Catorze músicas em menos de 30 minutos: o disco que inventou o punk rock. Edição com faixas bônus.', 'CD em caixa acrílica\nFaixas bônus\nRemasterizado', 'Blitzkrieg Bop\nBeat on the Brat\nJudy Is a Punk\nI Wanna Be Your Boyfriend\nChain Saw\nNow I Wanna Sniff Some Glue\nI Don\'t Wanna Go Down to the Basement\nLoudmouth\nHavana Affair\nListen to My Heart\n53rd & 3rd\nLet\'s Dance\nI Don\'t Wanna Walk Around with You\nToday Your Love, Tomorrow the World', 1976, 44.90, NULL, NULL, 14, 0, 'img/fotos/produtos/cd-ramones-1976.jpg', 'img/fotos/capas/cd-ramones-1976.jpg,img/fotos/cds-caixa.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 186 DAY, '14:42:00')),
  (20, 3, 'CD Legião Urbana – Dois', 'cd-legiao-urbana-dois', 'Legião Urbana', 'O segundo disco da Legião, com "Tempo Perdido", "Eduardo e Mônica" e "Índios". Esgotado no momento.', 'CD em embalagem digipack\nEncarte com letras\nRemasterizado', 'Daniel na Cova dos Leões\nQuase Sem Querer\nAcrilic on Canvas\nEduardo e Mônica\nCentral do Brasil\nTempo Perdido\nMetrópole\nPlantas Embaixo do Aquário\nMúsica Urbana 2\nAndrea Doria\nFábrica\nÍndios', 1986, 39.90, NULL, NULL, 0, 0, 'img/fotos/produtos/cd-legiao-urbana-dois.jpg', 'img/fotos/capas/cd-legiao-urbana-dois.jpg,img/fotos/cds-caixa.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 193 DAY, '14:41:00')),
  (21, 3, 'CD Guns N\' Roses – Use Your Illusion I', 'cd-guns-n-roses-use-your-illusion-i', 'Guns N\' Roses', 'O primeiro volume do projeto duplo de 1991, com "November Rain", "Don\'t Cry" e "Live and Let Die". Edição remasterizada.', 'CD em caixa acrílica\nEncarte com letras\nRemasterizado', 'Right Next Door to Hell\nDust N\' Bones\nLive and Let Die\nDon\'t Cry\nPerfect Crime\nYou Ain\'t the First\nBad Obsession\nBack Off Bitch\nDouble Talkin\' Jive\nNovember Rain\nThe Garden\nGarden of Eden\nDon\'t Damn Me\nBad Apples\nDead Horse\nComa', 1991, 49.90, 39.90, NOW() + INTERVAL 366 HOUR, 23, 0, 'img/fotos/produtos/cd-guns-n-roses-use-your-illusion-i.jpg', 'img/fotos/capas/cd-guns-n-roses-use-your-illusion-i.jpg,img/fotos/cds-caixa.jpg', 1, TIMESTAMP(CURDATE() - INTERVAL 200 DAY, '14:40:00')),
  (22, 4, 'Pôster Led Zeppelin – Physical Graffiti', 'poster-led-zeppelin-physical-graffiti', 'Led Zeppelin', 'Pôster com a capa de Physical Graffiti (1975): a fachada do prédio de Nova York com as janelas recortadas. Ótimo para quadros e estúdios.', 'Tamanho A2 (42 x 59,4 cm)\nPapel couché 180 g, fosco\nEnviado em tubo rígido', NULL, NULL, 39.90, NULL, NULL, 25, 0, 'img/fotos/produtos/poster-led-zeppelin-physical-graffiti.jpg', 'img/fotos/capas/poster-led-zeppelin-physical-graffiti.jpg,img/fotos/posteres-parede.jpg', 1, TIMESTAMP(CURDATE() - INTERVAL 207 DAY, '14:39:00')),
  (23, 4, 'Pôster AC/DC – Let There Be Rock', 'poster-acdc-let-there-be-rock', 'AC/DC', 'Pôster com a capa de Let There Be Rock (1977): a banda ao vivo, iluminada por fachos de luz, no auge da energia.', 'Tamanho A3 (29,7 x 42 cm)\nPapel couché 180 g, brilho\nEnviado em tubo rígido', NULL, NULL, 29.90, NULL, NULL, 31, 0, 'img/fotos/produtos/poster-acdc-let-there-be-rock.jpg', 'img/fotos/capas/poster-acdc-let-there-be-rock.jpg,img/fotos/posteres-parede.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 214 DAY, '14:38:00')),
  (24, 4, 'Pôster Queen – Live at Wembley \'86', 'poster-queen-live-at-wembley', 'Queen', 'Pôster comemorativo do show histórico do Queen em Wembley, em 1986, com a arte do álbum ao vivo.', 'Tamanho A2 (42 x 59,4 cm)\nPapel couché 180 g, fosco\nEnviado em tubo rígido', NULL, NULL, 34.90, 24.90, NOW() + INTERVAL 102 HOUR, 17, 0, 'img/fotos/produtos/poster-queen-live-at-wembley.jpg', 'img/fotos/capas/poster-queen-live-at-wembley.jpg,img/fotos/posteres-parede.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 6 DAY, '14:42:00')),
  (25, 4, 'Pôster Pink Floyd – The Wall', 'poster-pink-floyd-wall', 'Pink Floyd', 'Pôster com a capa de The Wall (1979): o muro de tijolos brancos da ópera-rock do Pink Floyd.', 'Tamanho A2 (42 x 59,4 cm)\nPapel couché 180 g, fosco\nEnviado em tubo rígido', NULL, NULL, 34.90, NULL, NULL, 12, 0, 'img/fotos/produtos/poster-pink-floyd-wall.jpg', 'img/fotos/capas/poster-pink-floyd-wall.jpg,img/fotos/posteres-parede.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 228 DAY, '14:36:00')),
  (26, 5, 'Kit de Palhetas Riff Store (6 unidades)', 'kit-palhetas-riff', 'Riff Store', 'Seis palhetas em espessuras variadas (0,46 a 1,0 mm) com estampas exclusivas da loja. Acompanha estojo metálico.', 'Celuloide, espessuras 0,46 / 0,60 / 0,71 / 0,81 / 0,88 / 1,0 mm\nEstojo metálico com fecho', NULL, NULL, 24.90, NULL, NULL, 60, 0, 'img/fotos/produtos/kit-palhetas-riff.jpg', NULL, 1, TIMESTAMP(CURDATE() - INTERVAL 235 DAY, '14:35:00')),
  (27, 5, 'Boné Aba Curva Riff Store', 'bone-riff-store', 'Riff Store', 'Boné preto de aba curva com logo bordado da Riff Store e regulagem traseira. Combina com qualquer camiseta de banda.', 'Tamanho único com regulagem\nBordado em alto-relevo\nAba curva', NULL, NULL, 79.90, NULL, NULL, 14, 0, 'img/fotos/produtos/bone-riff-store.jpg', NULL, 0, TIMESTAMP(CURDATE() - INTERVAL 242 DAY, '14:34:00')),
  (28, 5, 'Caneca Preta Riff Store', 'caneca-riff-store', 'Riff Store', 'Caneca de cerâmica de 325 ml, preta e fosca, para o café antes do ensaio.', 'Cerâmica, 325 ml\nPode ir ao micro-ondas\nNão recomendada para lava-louças', NULL, NULL, 44.90, 34.90, NOW() + INTERVAL 222 HOUR, 26, 0, 'img/fotos/produtos/caneca-riff-store.jpg', NULL, 0, TIMESTAMP(CURDATE() - INTERVAL 249 DAY, '14:33:00')),
  (29, 5, 'Patch Bordado Ramones', 'patch-ramones', 'Ramones', 'Patch bordado de 8 cm com a capa do primeiro disco dos Ramones, para customizar jaquetas, mochilas e coletes. Termocolante ou para costurar.', 'Diâmetro: 8 cm\nBordado com fundo termocolante', NULL, NULL, 19.90, NULL, NULL, 48, 0, 'img/fotos/produtos/patch-ramones.jpg', 'img/fotos/capas/patch-ramones.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 256 DAY, '14:32:00')),
  (30, 5, 'Cinto de Rebites', 'cinto-rebites-riff', 'Riff Store', 'Cinto em couro sintético preto com rebites metálicos e fivela prateada. O acessório clássico do punk e do metal.', 'Couro sintético\nRebites metálicos\nFivela prateada\nTamanhos do 38 ao 46', NULL, NULL, 34.90, NULL, NULL, 20, 0, 'img/fotos/produtos/cinto-rebites-riff.jpg', NULL, 0, TIMESTAMP(CURDATE() - INTERVAL 12 DAY, '14:24:00')),
  (31, 5, 'Toca-discos Portátil Retrô', 'toca-discos-portatil', 'Riff Store', 'Toca-discos em maleta com alto-falante embutido, três velocidades (33, 45 e 78 RPM) e saída para fones. Esgotado no momento.', 'Velocidades: 33 1/3, 45 e 78 RPM\nAlto-falantes embutidos\nSaída RCA e para fones de ouvido\nBivolt', NULL, NULL, 449.90, NULL, NULL, 0, 0, 'img/fotos/produtos/toca-discos-portatil.jpg', NULL, 0, TIMESTAMP(CURDATE() - INTERVAL 270 DAY, '14:30:00')),
  (32, 1, 'Camiseta Slipknot – Iowa', 'camiseta-slipknot-iowa', 'Slipknot', 'Camiseta preta com a capa de Iowa (2001), o segundo e mais pesado disco do Slipknot, estampada no peito. Para quem não tem medo de roda punk.', 'Malha 100% algodão fio 30.1 penteado\nEstampa da capa em silk-screen de alta definição\nGola careca com ribana reforçada\nLavar do avesso, em água fria', NULL, NULL, 99.90, NULL, NULL, 24, 1, 'img/fotos/produtos/camiseta-slipknot-iowa.jpg', 'img/fotos/capas/camiseta-slipknot-iowa.jpg,img/fotos/camisetas-arara.jpg', 1, TIMESTAMP(CURDATE() - INTERVAL 3 DAY, '15:10:00')),
  (33, 2, 'Disco de Vinil Slipknot – Slipknot', 'vinil-slipknot-1999', 'Slipknot', 'A estreia de 1999 que apresentou os nove mascarados de Iowa ao mundo, com "Wait and Bleed" e "Spit It Out". Reedição em LP de 180 gramas.', 'LP 180 g, 33 1/3 RPM\nEncarte com letras\nLançamento original: 1999', '742617000027\n(sic)\nEyeless\nWait and Bleed\nSurfacing\nSpit It Out\nTattered & Torn\nMe Inside\nLiberate\nProsthetics\nNo Life\nDiluted\nOnly One\nScissors', 1999, 199.90, NULL, NULL, 7, 0, 'img/fotos/produtos/vinil-slipknot-1999.jpg', 'img/fotos/capas/vinil-slipknot-1999.jpg,img/fotos/toca-discos-agulha.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 3 DAY, '15:11:00')),
  (34, 4, 'Pôster Slipknot – Vol. 3: (The Subliminal Verses)', 'poster-slipknot-vol-3', 'Slipknot', 'Pôster com a capa de Vol. 3: (The Subliminal Verses) (2004), o disco de "Duality" e "Before I Forget". Ótimo para quadros e estúdios.', 'Tamanho A2 (42 x 59,4 cm)\nPapel couché 180 g, fosco\nEnviado em tubo rígido', NULL, NULL, 39.90, NULL, NULL, 18, 0, 'img/fotos/produtos/poster-slipknot-vol-3.jpg', 'img/fotos/capas/poster-slipknot-vol-3.jpg,img/fotos/posteres-parede.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 3 DAY, '15:12:00')),
  (35, 1, 'Camiseta Bring Me the Horizon – Sempiternal', 'camiseta-bring-me-the-horizon-sempiternal', 'Bring Me the Horizon', 'Camiseta preta com a capa de Sempiternal (2013): a flor da vida em dourado, cercada de arabescos. O disco de "Shadow Moses", "Can You Feel My Heart" e "Sleepwalking".', 'Malha 100% algodão fio 30.1 penteado\nEstampa da capa em silk-screen de alta definição\nGola careca com ribana reforçada\nLavar do avesso, em água fria', NULL, NULL, 99.90, NULL, NULL, 28, 1, 'img/fotos/produtos/camiseta-bring-me-the-horizon-sempiternal.jpg', 'img/fotos/capas/camiseta-bring-me-the-horizon-sempiternal.jpg,img/fotos/camisetas-arara.jpg', 1, TIMESTAMP(CURDATE() - INTERVAL 1 DAY, '10:00:00')),
  (36, 2, 'Disco de Vinil Bring Me the Horizon – Post Human: Survival Horror', 'vinil-bring-me-the-horizon-post-human', 'Bring Me the Horizon', 'O primeiro capítulo da série Post Human (2020), com "Parasite Eve", "Teardrops" e participações de Babymetal, Amy Lee, Yungblud e Nova Twins. LP de 180 gramas.', 'LP 180 g, 33 1/3 RPM\nEncarte com letras\nLançamento original: 2020', 'Dear Diary,\nParasite Eve\nTeardrops\nObey (part. Yungblud)\nItch for the Cure (When Will We Be Free?)\nKingslayer (part. Babymetal)\n1x1 (part. Nova Twins)\nLudens\nOne Day the Only Butterflies Left Will Be in Your Chest as You March Towards Your Death (part. Amy Lee)', 2020, 189.90, NULL, NULL, 10, 0, 'img/fotos/produtos/vinil-bring-me-the-horizon-post-human.jpg', 'img/fotos/capas/vinil-bring-me-the-horizon-post-human.jpg,img/fotos/toca-discos-agulha.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 1 DAY, '11:00:00')),
  (37, 3, 'CD Bring Me the Horizon – amo', 'cd-bring-me-the-horizon-amo', 'Bring Me the Horizon', 'O sexto disco de estúdio (2019), que mistura metalcore, eletrônico e pop, com "Mantra", "Medicine" e "Wonderful Life".', 'CD em embalagem digipack\nEncarte com letras', 'I Apologise If You Feel Something\nMantra\nNihilist Blues (part. Grimes)\nIn the Dark\nWonderful Life (part. Dani Filth)\nOuch\nMedicine\nSugar Honey Ice & Tea\nWhy You Gotta Kick Me When I\'m Down?\nFresh Bruises\nMother Tongue\nHeavy Metal (part. Rahzel)\nI Don\'t Know What to Say', 2019, 54.90, NULL, NULL, 16, 0, 'img/fotos/produtos/cd-bring-me-the-horizon-amo.jpg', 'img/fotos/capas/cd-bring-me-the-horizon-amo.jpg,img/fotos/cds-caixa.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 1 DAY, '12:00:00')),
  (38, 4, 'Pôster Bring Me the Horizon – That\'s the Spirit', 'poster-bring-me-the-horizon-thats-the-spirit', 'Bring Me the Horizon', 'Pôster minimalista com a capa preta de That\'s the Spirit (2015), o disco de "Throne", "Drown" e "True Friends". Ótimo para quadros e estúdios.', 'Tamanho A2 (42 x 59,4 cm)\nPapel couché 180 g, fosco\nEnviado em tubo rígido', NULL, NULL, 39.90, NULL, NULL, 20, 0, 'img/fotos/produtos/poster-bring-me-the-horizon-thats-the-spirit.jpg', 'img/fotos/capas/poster-bring-me-the-horizon-thats-the-spirit.jpg,img/fotos/posteres-parede.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 1 DAY, '13:00:00')),
  (39, 1, 'Camiseta Kiss – Destroyer', 'camiseta-kiss-destroyer', 'Kiss', 'Camiseta preta com a capa de Destroyer (1976): os quatro mascarados saltando sobre uma cidade em ruínas. O disco de "Detroit Rock City" e "Shout It Out Loud".', 'Malha 100% algodão fio 30.1 penteado\nEstampa da capa em silk-screen de alta definição\nGola careca com ribana reforçada\nLavar do avesso, em água fria', NULL, NULL, 89.90, NULL, NULL, 24, 1, 'img/fotos/produtos/camiseta-kiss-destroyer.jpg', 'img/fotos/capas/camiseta-kiss-destroyer.jpg,img/fotos/camisetas-arara.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 1 DAY, '10:30:00')),
  (40, 2, 'Disco de Vinil Kiss – Love Gun', 'vinil-kiss-love-gun', 'Kiss', 'O sexto disco de estúdio (1977), com "Love Gun", "Christine Sixteen" e "Shock Me", a primeira música cantada por Ace Frehley. LP de 180 gramas.', 'LP 180 g, 33 1/3 RPM\nEncarte com letras\nLançamento original: 1977', 'I Stole Your Love\nChristine Sixteen\nGot Love for Sale\nShock Me\nTomorrow and Tonight\nLove Gun\nHooligan\nAlmost Human\nPlaster Caster\nThen She Kissed Me', 1977, 179.90, NULL, NULL, 8, 0, 'img/fotos/produtos/vinil-kiss-love-gun.jpg', 'img/fotos/capas/vinil-kiss-love-gun.jpg,img/fotos/toca-discos-agulha.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 1 DAY, '11:30:00')),
  (41, 4, 'Pôster Kiss – Alive!', 'poster-kiss-alive', 'Kiss', 'Pôster com a capa de Alive! (1975), o disco ao vivo que transformou o Kiss em fenômeno, com a banda no palco entre luzes e fumaça.', 'Tamanho A2 (42 x 59,4 cm)\nPapel couché 180 g, fosco\nEnviado em tubo rígido', NULL, NULL, 34.90, NULL, NULL, 18, 0, 'img/fotos/produtos/poster-kiss-alive.jpg', 'img/fotos/capas/poster-kiss-alive.jpg,img/fotos/posteres-parede.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 1 DAY, '12:30:00')),
  (42, 1, 'Camiseta Ghost – Meliora', 'camiseta-ghost-meliora', 'Ghost', 'Camiseta preta com a capa de Meliora (2015): uma metrópole gótica que forma o rosto do Papa. O disco de "Cirice", vencedora do Grammy de melhor performance de metal.', 'Malha 100% algodão fio 30.1 penteado\nEstampa da capa em silk-screen de alta definição\nGola careca com ribana reforçada\nLavar do avesso, em água fria', NULL, NULL, 99.90, NULL, NULL, 20, 1, 'img/fotos/produtos/camiseta-ghost-meliora.jpg', 'img/fotos/capas/camiseta-ghost-meliora.jpg,img/fotos/camisetas-arara.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 1 DAY, '10:30:00')),
  (43, 2, 'Disco de Vinil Ghost – Impera', 'vinil-ghost-impera', 'Ghost', 'O quinto disco de estúdio (2022), com "Call Me Little Sunshine", "Spillways" e "Hunter\'s Moon". LP de 180 gramas.', 'LP 180 g, 33 1/3 RPM\nEncarte com letras\nLançamento original: 2022', 'Imperium\nKaisarion\nSpillways\nCall Me Little Sunshine\nHunter\'s Moon\nWatcher in the Sky\nDominion\nTwenties\nDarkness at the Heart of My Love\nGriftwood\nBite of Passage\nRespite on the Spitalfields', 2022, 209.90, NULL, NULL, 9, 0, 'img/fotos/produtos/vinil-ghost-impera.jpg', 'img/fotos/capas/vinil-ghost-impera.jpg,img/fotos/toca-discos-agulha.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 1 DAY, '11:30:00')),
  (44, 4, 'Pôster Ghost – Prequelle', 'poster-ghost-prequelle', 'Ghost', 'Pôster com a capa de Prequelle (2018), o disco de "Rats" e "Dance Macabre". Ótimo para quadros e estúdios.', 'Tamanho A2 (42 x 59,4 cm)\nPapel couché 180 g, fosco\nEnviado em tubo rígido', NULL, NULL, 39.90, NULL, NULL, 15, 0, 'img/fotos/produtos/poster-ghost-prequelle.jpg', 'img/fotos/capas/poster-ghost-prequelle.jpg,img/fotos/posteres-parede.jpg', 0, TIMESTAMP(CURDATE() - INTERVAL 1 DAY, '12:30:00'));

-- Edições limitadas
UPDATE produtos SET edicao_limitada = 1 WHERE id IN (10, 15, 17);

-- Estoque das camisetas por tamanho: o total é dividido entre P, M, G e GG,
-- e o resto da divisão vai primeiro para M, depois G e P (34 unidades -> 8, 9, 9, 8).
INSERT INTO produto_variacoes (produto_id, tamanho, ordem, estoque)
SELECT p.id, t.tamanho, t.ordem, FLOOR(p.estoque / 4) + (MOD(p.estoque, 4) > t.prioridade)
  FROM produtos p
  JOIN (SELECT 'P' AS tamanho, 0 AS ordem, 2 AS prioridade UNION ALL SELECT 'M', 1, 0
        UNION ALL SELECT 'G', 2, 1 UNION ALL SELECT 'GG', 3, 3) t
 WHERE p.tem_tamanhos = 1;

-- Alguns tamanhos esgotados ou no fim, para a vitrine mostrar os dois casos
UPDATE produto_variacoes SET estoque = 0 WHERE produto_id = 4 AND tamanho = 'GG';
UPDATE produto_variacoes SET estoque = 0 WHERE produto_id = 7 AND tamanho = 'P';
UPDATE produto_variacoes SET estoque = 2 WHERE produto_id = 10 AND tamanho IN ('P', 'GG');
UPDATE produtos p SET estoque = (SELECT SUM(v.estoque) FROM produto_variacoes v WHERE v.produto_id = p.id)
 WHERE p.tem_tamanhos = 1;

INSERT INTO usuarios (id, nome, email, senha_hash, telefone, perfil, criado_em) VALUES
  (1, 'Administrador Riff', 'admin@riffstore.com', '$2b$10$yc7UButt1Eu9Ku5lp9CPHu.Dv8AvcbO1Nhmuoj0JiUOtZYIxI5BLO', '(34) 99999-0000', 'admin', TIMESTAMP(CURDATE() - INTERVAL 200 DAY, '14:40:00')),
  (2, 'João Silva', 'cliente@riffstore.com', '$2b$10$.T7DUw9a1po2mapdhbFBSeJy6Uyf0e4xsPosSAGjRX92VPO6rz08.', '(34) 98888-1111', 'cliente', TIMESTAMP(CURDATE() - INTERVAL 90 DAY, '14:30:00')),
  (3, 'Maria Souza', 'maria@email.com', '$2b$10$Goq97zKivFKp/F.Nz93lnOe7iS0mpZ6JreMxiGk6rQbMBb2A/TRYW', '(34) 97777-2222', 'cliente', TIMESTAMP(CURDATE() - INTERVAL 40 DAY, '14:20:00')),
  (4, 'Carlos Lima', 'carlos@email.com', '$2b$10$TvmTDc67Sf1nEEhib5dEjOnpzZ0KycnG03bZSqDEx7ZH1Nk0wvU9a', '(31) 96666-3333', 'cliente', TIMESTAMP(CURDATE() - INTERVAL 20 DAY, '14:40:00')),
  (5, 'Ana Pereira', 'ana@email.com', '$2b$10$kee2kSlIWu7mx67wlaqdu.wNvZk2r3S1NSWnSDp2/9Rs/dIY.Mslu', '(11) 95555-4444', 'cliente', TIMESTAMP(CURDATE() - INTERVAL 2 DAY, '14:34:00')),
  (6, 'Beatriz Rocha', 'beatriz@email.com', '$2b$10$.T7DUw9a1po2mapdhbFBSeJy6Uyf0e4xsPosSAGjRX92VPO6rz08.', '(11) 94444-5555', 'cliente', TIMESTAMP(CURDATE() - INTERVAL 85 DAY, '10:12:00')),
  (7, 'Lucas Martins', 'lucas@email.com', '$2b$10$.T7DUw9a1po2mapdhbFBSeJy6Uyf0e4xsPosSAGjRX92VPO6rz08.', '(21) 93333-6666', 'cliente', TIMESTAMP(CURDATE() - INTERVAL 80 DAY, '19:40:00')),
  (8, 'Fernanda Alves', 'fernanda@email.com', '$2b$10$.T7DUw9a1po2mapdhbFBSeJy6Uyf0e4xsPosSAGjRX92VPO6rz08.', '(41) 92222-7777', 'cliente', TIMESTAMP(CURDATE() - INTERVAL 78 DAY, '08:05:00')),
  (9, 'Rodrigo Teixeira', 'rodrigo@email.com', '$2b$10$.T7DUw9a1po2mapdhbFBSeJy6Uyf0e4xsPosSAGjRX92VPO6rz08.', '(62) 91111-8888', 'cliente', TIMESTAMP(CURDATE() - INTERVAL 75 DAY, '22:31:00')),
  (10, 'Juliana Castro', 'juliana@email.com', '$2b$10$.T7DUw9a1po2mapdhbFBSeJy6Uyf0e4xsPosSAGjRX92VPO6rz08.', '(71) 98123-4567', 'cliente', TIMESTAMP(CURDATE() - INTERVAL 72 DAY, '13:18:00')),
  (11, 'Thiago Nunes', 'thiago@email.com', '$2b$10$.T7DUw9a1po2mapdhbFBSeJy6Uyf0e4xsPosSAGjRX92VPO6rz08.', '(34) 98765-4321', 'cliente', TIMESTAMP(CURDATE() - INTERVAL 70 DAY, '17:47:00'));

INSERT INTO pedidos (id, usuario_id, nome_cliente, email, telefone, cep, endereco, numero, complemento, bairro, cidade, uf, forma_pagamento, subtotal, frete, total, status, criado_em) VALUES
  (1, 2, 'João Silva', 'cliente@riffstore.com', '(34) 98888-1111', '38500-000', 'Rua Vereador Zico Alves', '120', NULL, 'Centro', 'Monte Carmelo', 'MG', 'pix', 309.70, 0.00, 309.70, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 30 DAY, '14:30:00')),
  (2, 2, 'João Silva', 'cliente@riffstore.com', '(34) 98888-1111', '38500-000', 'Rua Vereador Zico Alves', '120', NULL, 'Centro', 'Monte Carmelo', 'MG', 'cartao', 99.70, 19.90, 119.60, 'enviado', TIMESTAMP(CURDATE() - INTERVAL 6 DAY, '14:42:00')),
  (3, 3, 'Maria Souza', 'maria@email.com', '(34) 97777-2222', '38400-100', 'Av. João Naves de Ávila', '2121', 'Bloco B', 'Santa Mônica', 'Uberlândia', 'MG', 'boleto', 269.80, 19.90, 289.70, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 12 DAY, '14:24:00')),
  (4, 4, 'Carlos Lima', 'carlos@email.com', '(31) 96666-3333', '30130-000', 'Rua da Bahia', '900', 'Apto 302', 'Centro', 'Belo Horizonte', 'MG', 'pix', 349.70, 0.00, 349.70, 'em_separacao', TIMESTAMP(CURDATE() - INTERVAL 1 DAY, '14:17:00')),
  (5, 3, 'Maria Souza', 'maria@email.com', '(34) 97777-2222', '38400-100', 'Av. João Naves de Ávila', '2121', 'Bloco B', 'Santa Mônica', 'Uberlândia', 'MG', 'cartao', 99.60, 19.90, 119.50, 'recebido', NOW() - INTERVAL 6 HOUR),
  (6, 4, 'Carlos Lima', 'carlos@email.com', '(31) 96666-3333', '30130-000', 'Rua da Bahia', '900', 'Apto 302', 'Centro', 'Belo Horizonte', 'MG', 'pix', 79.90, 19.90, 99.80, 'recebido', NOW() - INTERVAL 7 HOUR);

INSERT INTO itens_pedido (pedido_id, produto_id, nome_produto, tamanho, quantidade, preco_unitario) VALUES
  (1, 1, 'Camiseta Nirvana – Bleach', 'M', 1, 89.90),
  (1, 11, 'Disco de Vinil Pink Floyd – The Dark Side of the Moon', NULL, 1, 189.90),
  (1, 23, 'Pôster AC/DC – Let There Be Rock', NULL, 1, 29.90),
  (2, 18, 'CD Iron Maiden – The Number of the Beast', NULL, 1, 49.90),
  (2, 26, 'Kit de Palhetas Riff Store (6 unidades)', NULL, 2, 24.90),
  (3, 16, 'Disco de Vinil Queen – A Night at the Opera', NULL, 1, 179.90),
  (3, 8, 'Camiseta Queen – News of the World', 'P', 1, 89.90),
  (4, 3, 'Camiseta AC/DC – Highway to Hell', 'G', 2, 89.90),
  (4, 13, 'Disco de Vinil AC/DC – Back in Black', NULL, 1, 169.90),
  (5, 22, 'Pôster Led Zeppelin – Physical Graffiti', NULL, 1, 39.90),
  (5, 29, 'Patch Bordado Ramones', NULL, 3, 19.90),
  (6, 27, 'Boné Aba Curva Riff Store', NULL, 1, 79.90);

-- Histórico de vendas dos últimos 60 dias (base dos "mais vendidos" e dos relatórios).
-- Valores com o frete da época: R$ 19,90 abaixo de R$ 299,00 em produtos.
INSERT INTO pedidos (id, usuario_id, nome_cliente, email, telefone, cep, endereco, numero, complemento, bairro, cidade, uf, forma_pagamento, subtotal, frete, total, status, criado_em) VALUES
  (7, 10, 'Juliana Castro', 'juliana@email.com', '(71) 98123-4567', '40015-970', 'Av. Sete de Setembro', '88', 'Casa 2', 'Centro', 'Salvador', 'BA', 'pix', 189.80, 19.90, 209.70, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 57 DAY, '20:24:00')),
  (8, 10, 'Juliana Castro', 'juliana@email.com', '(71) 98123-4567', '40015-970', 'Av. Sete de Setembro', '88', 'Casa 2', 'Centro', 'Salvador', 'BA', 'cartao', 149.70, 19.90, 169.60, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 57 DAY, '16:18:00')),
  (9, 7, 'Lucas Martins', 'lucas@email.com', '(21) 93333-6666', '22041-001', 'Rua Barata Ribeiro', '370', NULL, 'Copacabana', 'Rio de Janeiro', 'RJ', 'pix', 139.80, 19.90, 159.70, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 56 DAY, '08:54:00')),
  (10, 10, 'Juliana Castro', 'juliana@email.com', '(71) 98123-4567', '40015-970', 'Av. Sete de Setembro', '88', 'Casa 2', 'Centro', 'Salvador', 'BA', 'boleto', 379.80, 0.00, 379.80, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 55 DAY, '15:55:00')),
  (11, 2, 'João Silva', 'cliente@riffstore.com', '(34) 98888-1111', '38500-000', 'Rua Vereador Zico Alves', '120', NULL, 'Centro', 'Monte Carmelo', 'MG', 'cartao', 269.70, 19.90, 289.60, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 53 DAY, '22:31:00')),
  (12, 8, 'Fernanda Alves', 'fernanda@email.com', '(41) 92222-7777', '80020-310', 'Rua XV de Novembro', '700', 'Sala 4', 'Centro', 'Curitiba', 'PR', 'pix', 289.80, 19.90, 309.70, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 52 DAY, '15:32:00')),
  (13, 9, 'Rodrigo Teixeira', 'rodrigo@email.com', '(62) 91111-8888', '74015-010', 'Av. Goiás', '455', NULL, 'Setor Central', 'Goiânia', 'GO', 'cartao', 189.90, 19.90, 209.80, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 52 DAY, '20:08:00')),
  (14, 11, 'Thiago Nunes', 'thiago@email.com', '(34) 98765-4321', '38700-000', 'Rua Major Gote', '210', NULL, 'Centro', 'Patos de Minas', 'MG', 'pix', 89.80, 19.90, 109.70, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 50 DAY, '22:42:00')),
  (15, 2, 'João Silva', 'cliente@riffstore.com', '(34) 98888-1111', '38500-000', 'Rua Vereador Zico Alves', '120', NULL, 'Centro', 'Monte Carmelo', 'MG', 'boleto', 529.70, 0.00, 529.70, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 49 DAY, '11:54:00')),
  (16, 2, 'João Silva', 'cliente@riffstore.com', '(34) 98888-1111', '38500-000', 'Rua Vereador Zico Alves', '120', NULL, 'Centro', 'Monte Carmelo', 'MG', 'cartao', 214.50, 19.90, 234.40, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 49 DAY, '14:42:00')),
  (17, 7, 'Lucas Martins', 'lucas@email.com', '(21) 93333-6666', '22041-001', 'Rua Barata Ribeiro', '370', NULL, 'Copacabana', 'Rio de Janeiro', 'RJ', 'pix', 199.80, 19.90, 219.70, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 49 DAY, '20:56:00')),
  (18, 8, 'Fernanda Alves', 'fernanda@email.com', '(41) 92222-7777', '80020-310', 'Rua XV de Novembro', '700', 'Sala 4', 'Centro', 'Curitiba', 'PR', 'cartao', 114.80, 19.90, 134.70, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 48 DAY, '18:56:00')),
  (19, 9, 'Rodrigo Teixeira', 'rodrigo@email.com', '(62) 91111-8888', '74015-010', 'Av. Goiás', '455', NULL, 'Setor Central', 'Goiânia', 'GO', 'pix', 114.80, 19.90, 134.70, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 46 DAY, '12:44:00')),
  (20, 8, 'Fernanda Alves', 'fernanda@email.com', '(41) 92222-7777', '80020-310', 'Rua XV de Novembro', '700', 'Sala 4', 'Centro', 'Curitiba', 'PR', 'boleto', 194.80, 19.90, 214.70, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 43 DAY, '16:42:00')),
  (21, 2, 'João Silva', 'cliente@riffstore.com', '(34) 98888-1111', '38500-000', 'Rua Vereador Zico Alves', '120', NULL, 'Centro', 'Monte Carmelo', 'MG', 'cartao', 249.70, 19.90, 269.60, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 41 DAY, '19:50:00')),
  (22, 8, 'Fernanda Alves', 'fernanda@email.com', '(41) 92222-7777', '80020-310', 'Rua XV de Novembro', '700', 'Sala 4', 'Centro', 'Curitiba', 'PR', 'pix', 169.80, 19.90, 189.70, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 39 DAY, '15:04:00')),
  (23, 8, 'Fernanda Alves', 'fernanda@email.com', '(41) 92222-7777', '80020-310', 'Rua XV de Novembro', '700', 'Sala 4', 'Centro', 'Curitiba', 'PR', 'cartao', 279.80, 19.90, 299.70, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 39 DAY, '10:28:00')),
  (24, 2, 'João Silva', 'cliente@riffstore.com', '(34) 98888-1111', '38500-000', 'Rua Vereador Zico Alves', '120', NULL, 'Centro', 'Monte Carmelo', 'MG', 'pix', 89.90, 19.90, 109.80, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 38 DAY, '22:53:00')),
  (25, 3, 'Maria Souza', 'maria@email.com', '(34) 97777-2222', '38400-100', 'Av. João Naves de Ávila', '2121', 'Bloco B', 'Santa Mônica', 'Uberlândia', 'MG', 'boleto', 159.70, 19.90, 179.60, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 37 DAY, '16:17:00')),
  (26, 9, 'Rodrigo Teixeira', 'rodrigo@email.com', '(62) 91111-8888', '74015-010', 'Av. Goiás', '455', NULL, 'Setor Central', 'Goiânia', 'GO', 'cartao', 89.90, 19.90, 109.80, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 36 DAY, '17:49:00')),
  (27, 11, 'Thiago Nunes', 'thiago@email.com', '(34) 98765-4321', '38700-000', 'Rua Major Gote', '210', NULL, 'Centro', 'Patos de Minas', 'MG', 'pix', 279.60, 19.90, 299.50, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 35 DAY, '19:32:00')),
  (28, 8, 'Fernanda Alves', 'fernanda@email.com', '(41) 92222-7777', '80020-310', 'Rua XV de Novembro', '700', 'Sala 4', 'Centro', 'Curitiba', 'PR', 'cartao', 189.90, 19.90, 209.80, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 35 DAY, '10:59:00')),
  (29, 6, 'Beatriz Rocha', 'beatriz@email.com', '(11) 94444-5555', '01310-100', 'Av. Paulista', '1500', 'Apto 81', 'Bela Vista', 'São Paulo', 'SP', 'pix', 279.80, 19.90, 299.70, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 32 DAY, '16:51:00')),
  (30, 7, 'Lucas Martins', 'lucas@email.com', '(21) 93333-6666', '22041-001', 'Rua Barata Ribeiro', '370', NULL, 'Copacabana', 'Rio de Janeiro', 'RJ', 'boleto', 179.80, 19.90, 199.70, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 32 DAY, '13:41:00')),
  (31, 9, 'Rodrigo Teixeira', 'rodrigo@email.com', '(62) 91111-8888', '74015-010', 'Av. Goiás', '455', NULL, 'Setor Central', 'Goiânia', 'GO', 'cartao', 89.90, 19.90, 109.80, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 31 DAY, '18:19:00')),
  (32, 11, 'Thiago Nunes', 'thiago@email.com', '(34) 98765-4321', '38700-000', 'Rua Major Gote', '210', NULL, 'Centro', 'Patos de Minas', 'MG', 'pix', 249.80, 19.90, 269.70, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 31 DAY, '17:39:00')),
  (33, 6, 'Beatriz Rocha', 'beatriz@email.com', '(11) 94444-5555', '01310-100', 'Av. Paulista', '1500', 'Apto 81', 'Bela Vista', 'São Paulo', 'SP', 'cartao', 189.90, 19.90, 209.80, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 28 DAY, '11:27:00')),
  (34, 9, 'Rodrigo Teixeira', 'rodrigo@email.com', '(62) 91111-8888', '74015-010', 'Av. Goiás', '455', NULL, 'Setor Central', 'Goiânia', 'GO', 'pix', 234.80, 19.90, 254.70, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 28 DAY, '16:25:00')),
  (35, 2, 'João Silva', 'cliente@riffstore.com', '(34) 98888-1111', '38500-000', 'Rua Vereador Zico Alves', '120', NULL, 'Centro', 'Monte Carmelo', 'MG', 'boleto', 49.90, 19.90, 69.80, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 26 DAY, '08:41:00')),
  (36, 2, 'João Silva', 'cliente@riffstore.com', '(34) 98888-1111', '38500-000', 'Rua Vereador Zico Alves', '120', NULL, 'Centro', 'Monte Carmelo', 'MG', 'cartao', 124.70, 19.90, 144.60, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 20 DAY, '18:56:00')),
  (37, 2, 'João Silva', 'cliente@riffstore.com', '(34) 98888-1111', '38500-000', 'Rua Vereador Zico Alves', '120', NULL, 'Centro', 'Monte Carmelo', 'MG', 'pix', 49.90, 19.90, 69.80, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 18 DAY, '20:56:00')),
  (38, 11, 'Thiago Nunes', 'thiago@email.com', '(34) 98765-4321', '38700-000', 'Rua Major Gote', '210', NULL, 'Centro', 'Patos de Minas', 'MG', 'cartao', 89.90, 19.90, 109.80, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 15 DAY, '14:17:00')),
  (39, 9, 'Rodrigo Teixeira', 'rodrigo@email.com', '(62) 91111-8888', '74015-010', 'Av. Goiás', '455', NULL, 'Setor Central', 'Goiânia', 'GO', 'pix', 279.80, 19.90, 299.70, 'entregue', TIMESTAMP(CURDATE() - INTERVAL 14 DAY, '13:11:00')),
  (40, 7, 'Lucas Martins', 'lucas@email.com', '(21) 93333-6666', '22041-001', 'Rua Barata Ribeiro', '370', NULL, 'Copacabana', 'Rio de Janeiro', 'RJ', 'boleto', 199.80, 19.90, 219.70, 'enviado', TIMESTAMP(CURDATE() - INTERVAL 7 DAY, '12:29:00')),
  (41, 4, 'Carlos Lima', 'carlos@email.com', '(31) 96666-3333', '30130-000', 'Rua da Bahia', '900', 'Apto 302', 'Centro', 'Belo Horizonte', 'MG', 'cartao', 349.80, 0.00, 349.80, 'enviado', TIMESTAMP(CURDATE() - INTERVAL 7 DAY, '16:50:00')),
  (42, 11, 'Thiago Nunes', 'thiago@email.com', '(34) 98765-4321', '38700-000', 'Rua Major Gote', '210', NULL, 'Centro', 'Patos de Minas', 'MG', 'pix', 59.80, 19.90, 79.70, 'enviado', TIMESTAMP(CURDATE() - INTERVAL 6 DAY, '09:56:00')),
  (43, 10, 'Juliana Castro', 'juliana@email.com', '(71) 98123-4567', '40015-970', 'Av. Sete de Setembro', '88', 'Casa 2', 'Centro', 'Salvador', 'BA', 'cartao', 274.70, 19.90, 294.60, 'enviado', TIMESTAMP(CURDATE() - INTERVAL 6 DAY, '08:22:00')),
  (44, 4, 'Carlos Lima', 'carlos@email.com', '(31) 96666-3333', '30130-000', 'Rua da Bahia', '900', 'Apto 302', 'Centro', 'Belo Horizonte', 'MG', 'pix', 359.80, 0.00, 359.80, 'enviado', TIMESTAMP(CURDATE() - INTERVAL 5 DAY, '09:39:00')),
  (45, 7, 'Lucas Martins', 'lucas@email.com', '(21) 93333-6666', '22041-001', 'Rua Barata Ribeiro', '370', NULL, 'Copacabana', 'Rio de Janeiro', 'RJ', 'boleto', 129.70, 19.90, 149.60, 'recebido', NOW() - INTERVAL 4 HOUR),
  (46, 3, 'Maria Souza', 'maria@email.com', '(34) 97777-2222', '38400-100', 'Av. João Naves de Ávila', '2121', 'Bloco B', 'Santa Mônica', 'Uberlândia', 'MG', 'cartao', 269.80, 19.90, 289.70, 'recebido', NOW() - INTERVAL 7 HOUR);

INSERT INTO itens_pedido (pedido_id, produto_id, nome_produto, tamanho, quantidade, preco_unitario) VALUES
  (7, 3, 'Camiseta AC/DC – Highway to Hell', 'GG', 1, 89.90),
  (7, 5, 'Camiseta Iron Maiden – The Trooper', 'GG', 1, 99.90),
  (8, 18, 'CD Iron Maiden – The Number of the Beast', NULL, 1, 49.90),
  (8, 21, 'CD Guns N\' Roses – Use Your Illusion I', NULL, 2, 49.90),
  (9, 2, 'Camiseta Rolling Stones – Tattoo You', 'G', 1, 89.90),
  (9, 18, 'CD Iron Maiden – The Number of the Beast', NULL, 1, 49.90),
  (10, 11, 'Disco de Vinil Pink Floyd – The Dark Side of the Moon', NULL, 1, 189.90),
  (10, 14, 'Disco de Vinil Led Zeppelin – IV', NULL, 1, 189.90),
  (11, 13, 'Disco de Vinil AC/DC – Back in Black', NULL, 1, 169.90),
  (11, 21, 'CD Guns N\' Roses – Use Your Illusion I', NULL, 2, 49.90),
  (12, 5, 'Camiseta Iron Maiden – The Trooper', 'GG', 1, 99.90),
  (12, 11, 'Disco de Vinil Pink Floyd – The Dark Side of the Moon', NULL, 1, 189.90),
  (13, 14, 'Disco de Vinil Led Zeppelin – IV', NULL, 1, 189.90),
  (14, 28, 'Caneca Preta Riff Store', NULL, 2, 44.90),
  (15, 16, 'Disco de Vinil Queen – A Night at the Opera', NULL, 1, 179.90),
  (15, 12, 'Disco de Vinil Nirvana – MTV Unplugged in New York', NULL, 1, 179.90),
  (15, 13, 'Disco de Vinil AC/DC – Back in Black', NULL, 1, 169.90),
  (16, 20, 'CD Legião Urbana – Dois', NULL, 2, 39.90),
  (16, 19, 'CD Ramones – Ramones (1976)', NULL, 1, 44.90),
  (16, 28, 'Caneca Preta Riff Store', NULL, 2, 44.90),
  (17, 23, 'Pôster AC/DC – Let There Be Rock', NULL, 1, 29.90),
  (17, 13, 'Disco de Vinil AC/DC – Back in Black', NULL, 1, 169.90),
  (18, 3, 'Camiseta AC/DC – Highway to Hell', 'P', 1, 89.90),
  (18, 26, 'Kit de Palhetas Riff Store (6 unidades)', NULL, 1, 24.90),
  (19, 25, 'Pôster Pink Floyd – The Wall', NULL, 1, 34.90),
  (19, 27, 'Boné Aba Curva Riff Store', NULL, 1, 79.90),
  (20, 13, 'Disco de Vinil AC/DC – Back in Black', NULL, 1, 169.90),
  (20, 26, 'Kit de Palhetas Riff Store (6 unidades)', NULL, 1, 24.90),
  (21, 7, 'Camiseta Led Zeppelin – Led Zeppelin I', 'P', 1, 89.90),
  (21, 27, 'Boné Aba Curva Riff Store', NULL, 2, 79.90),
  (22, 27, 'Boné Aba Curva Riff Store', NULL, 1, 79.90),
  (22, 3, 'Camiseta AC/DC – Highway to Hell', 'GG', 1, 89.90),
  (23, 11, 'Disco de Vinil Pink Floyd – The Dark Side of the Moon', NULL, 1, 189.90),
  (23, 3, 'Camiseta AC/DC – Highway to Hell', 'GG', 1, 89.90),
  (24, 1, 'Camiseta Nirvana – Bleach', 'G', 1, 89.90),
  (25, 23, 'Pôster AC/DC – Let There Be Rock', NULL, 2, 29.90),
  (25, 5, 'Camiseta Iron Maiden – The Trooper', 'P', 1, 99.90),
  (26, 1, 'Camiseta Nirvana – Bleach', 'G', 1, 89.90),
  (27, 21, 'CD Guns N\' Roses – Use Your Illusion I', NULL, 2, 49.90),
  (27, 2, 'Camiseta Rolling Stones – Tattoo You', 'P', 1, 89.90),
  (27, 3, 'Camiseta AC/DC – Highway to Hell', 'G', 1, 89.90),
  (28, 11, 'Disco de Vinil Pink Floyd – The Dark Side of the Moon', NULL, 1, 189.90),
  (29, 7, 'Camiseta Led Zeppelin – Led Zeppelin I', 'G', 1, 89.90),
  (29, 11, 'Disco de Vinil Pink Floyd – The Dark Side of the Moon', NULL, 1, 189.90),
  (30, 1, 'Camiseta Nirvana – Bleach', 'GG', 1, 89.90),
  (30, 2, 'Camiseta Rolling Stones – Tattoo You', 'P', 1, 89.90),
  (31, 1, 'Camiseta Nirvana – Bleach', 'M', 1, 89.90),
  (32, 27, 'Boné Aba Curva Riff Store', NULL, 1, 79.90),
  (32, 13, 'Disco de Vinil AC/DC – Back in Black', NULL, 1, 169.90),
  (33, 14, 'Disco de Vinil Led Zeppelin – IV', NULL, 1, 189.90),
  (34, 14, 'Disco de Vinil Led Zeppelin – IV', NULL, 1, 189.90),
  (34, 19, 'CD Ramones – Ramones (1976)', NULL, 1, 44.90),
  (35, 18, 'CD Iron Maiden – The Number of the Beast', NULL, 1, 49.90),
  (36, 26, 'Kit de Palhetas Riff Store (6 unidades)', NULL, 1, 24.90),
  (36, 18, 'CD Iron Maiden – The Number of the Beast', NULL, 2, 49.90),
  (37, 18, 'CD Iron Maiden – The Number of the Beast', NULL, 1, 49.90),
  (38, 3, 'Camiseta AC/DC – Highway to Hell', 'GG', 1, 89.90),
  (39, 11, 'Disco de Vinil Pink Floyd – The Dark Side of the Moon', NULL, 1, 189.90),
  (39, 1, 'Camiseta Nirvana – Bleach', 'M', 1, 89.90),
  (40, 13, 'Disco de Vinil AC/DC – Back in Black', NULL, 1, 169.90),
  (40, 23, 'Pôster AC/DC – Let There Be Rock', NULL, 1, 29.90),
  (41, 13, 'Disco de Vinil AC/DC – Back in Black', NULL, 1, 169.90),
  (41, 12, 'Disco de Vinil Nirvana – MTV Unplugged in New York', NULL, 1, 179.90),
  (42, 25, 'Pôster Pink Floyd – The Wall', NULL, 1, 34.90),
  (42, 26, 'Kit de Palhetas Riff Store (6 unidades)', NULL, 1, 24.90),
  (43, 9, 'Camiseta Legião Urbana – Que País É Este', 'GG', 1, 79.90),
  (43, 13, 'Disco de Vinil AC/DC – Back in Black', NULL, 1, 169.90),
  (43, 26, 'Kit de Palhetas Riff Store (6 unidades)', NULL, 1, 24.90),
  (44, 14, 'Disco de Vinil Led Zeppelin – IV', NULL, 1, 189.90),
  (44, 13, 'Disco de Vinil AC/DC – Back in Black', NULL, 1, 169.90),
  (45, 22, 'Pôster Led Zeppelin – Physical Graffiti', NULL, 2, 39.90),
  (45, 21, 'CD Guns N\' Roses – Use Your Illusion I', NULL, 1, 49.90),
  (46, 2, 'Camiseta Rolling Stones – Tattoo You', 'P', 1, 89.90),
  (46, 12, 'Disco de Vinil Nirvana – MTV Unplugged in New York', NULL, 1, 179.90);

-- CPF fictício (válido pelo dígito verificador) e endereços da conta de teste
UPDATE usuarios SET cpf = '529.982.247-25' WHERE id = 2;
UPDATE pedidos SET cpf = '529.982.247-25' WHERE usuario_id = 2;
INSERT INTO enderecos (usuario_id, apelido, destinatario, cep, endereco, numero, complemento, bairro, cidade, uf, padrao) VALUES
  (2, 'Casa', 'João Silva', '38500-000', 'Rua Vereador Zico Alves', '120', NULL, 'Centro', 'Monte Carmelo', 'MG', 1),
  (2, 'Faculdade', 'João Silva', '38500-000', 'Rodovia LMG 746', 'km 01', 'Bloco 1', 'Campus Araras', 'Monte Carmelo', 'MG', 0);

-- Pedidos de aviso de exemplo (camiseta do Iron Maiden e CD da Legião, esgotados)
INSERT INTO avise_me (produto_id, tamanho, email, usuario_id, criado_em) VALUES
  (5, 'M', 'cliente@riffstore.com', 2, NOW() - INTERVAL 3 DAY),
  (5, 'G', 'lucas@email.com', 7, NOW() - INTERVAL 2 DAY),
  (20, '', 'fernanda@email.com', 8, NOW() - INTERVAL 1 DAY);

-- Favoritos da conta de teste
INSERT INTO favoritos (usuario_id, produto_id) VALUES (2, 15), (2, 5), (2, 12);

-- Histórico dos pedidos de exemplo: recebido na criação e as etapas seguintes alguns dias depois,
-- até o status atual de cada pedido. O código de rastreio dos enviados e entregues é gerado
-- por src/utils/historico.js na primeira inicialização do servidor (src/banco/atualizar.js).
INSERT INTO pedidos_historico (pedido_id, status, criado_em)
SELECT p.id, e.status, LEAST(p.criado_em + INTERVAL e.dias DAY + INTERVAL e.horas HOUR, NOW())
  FROM pedidos p
  JOIN (SELECT 'recebido' AS status, 0 AS ordem, 0 AS dias, 0 AS horas UNION ALL SELECT 'em_separacao', 1, 0, 20
        UNION ALL SELECT 'enviado', 2, 1, 22 UNION ALL SELECT 'entregue', 3, 4, 22) e
 WHERE e.ordem <= FIELD(p.status, 'recebido', 'em_separacao', 'enviado', 'entregue') - 1;

-- Liga os itens de vestuário ao tamanho comprado
UPDATE itens_pedido i JOIN produto_variacoes v ON v.produto_id = i.produto_id AND v.tamanho = i.tamanho
   SET i.variacao_id = v.id;

INSERT INTO avaliacoes (produto_id, usuario_id, nota, comentario, criado_em) VALUES
  (1, 2, 5, 'Malha muito boa e a estampa não desbotou depois de várias lavagens. Chegou rápido!', TIMESTAMP(CURDATE() - INTERVAL 5 DAY, '14:25:00')),
  (11, 2, 5, 'Prensagem impecável, sem chiado. O encarte com os pôsteres é um presente à parte.', TIMESTAMP(CURDATE() - INTERVAL 5 DAY, '14:25:00')),
  (23, 2, 4, 'Cores fortes e papel de qualidade. Só achei o tubo um pouco amassado.', TIMESTAMP(CURDATE() - INTERVAL 5 DAY, '14:25:00')),
  (16, 3, 5, 'Som cristalino. Bohemian Rhapsody no vinil é outra experiência.', TIMESTAMP(CURDATE() - INTERVAL 5 DAY, '14:25:00')),
  (8, 3, 4, 'Linda! O tamanho P ficou um pouquinho largo, mas adorei.', TIMESTAMP(CURDATE() - INTERVAL 5 DAY, '14:25:00'));

-- Avaliações de clientes que receberam os pedidos acima
INSERT INTO avaliacoes (produto_id, usuario_id, nota, comentario, criado_em) VALUES
  (7, 2, 5, 'Estampa nítida e malha grossa, do jeito que camiseta de banda tem que ser.', TIMESTAMP(CURDATE() - INTERVAL 36 DAY, '20:21:00')),
  (21, 11, 4, 'Bom custo-benefício, recomendo.', TIMESTAMP(CURDATE() - INTERVAL 32 DAY, '13:49:00')),
  (28, 11, 4, 'Bom custo-benefício, recomendo.', TIMESTAMP(CURDATE() - INTERVAL 45 DAY, '18:57:00')),
  (14, 6, 5, 'Disco chegou plano, sem empeno, com plástico protetor e cantoneira na caixa.', TIMESTAMP(CURDATE() - INTERVAL 23 DAY, '12:35:00')),
  (26, 8, 5, 'Chegou rápido e bem embalado. Exatamente como nas fotos.', TIMESTAMP(CURDATE() - INTERVAL 45 DAY, '11:39:00')),
  (18, 10, 5, 'Chegou rápido e bem embalado. Exatamente como nas fotos.', TIMESTAMP(CURDATE() - INTERVAL 54 DAY, '09:08:00')),
  (27, 8, 3, 'Produto bom, mas a entrega atrasou dois dias.', TIMESTAMP(CURDATE() - INTERVAL 34 DAY, '18:41:00')),
  (7, 6, 4, 'Gostei muito da qualidade. Achei a gola um pouco justa, mas nada que atrapalhe.', TIMESTAMP(CURDATE() - INTERVAL 27 DAY, '09:27:00')),
  (13, 2, 4, 'Som excelente. O encarte poderia ter papel mais grosso.', TIMESTAMP(CURDATE() - INTERVAL 49 DAY, '14:26:00')),
  (18, 7, 4, 'Bom custo-benefício, recomendo.', TIMESTAMP(CURDATE() - INTERVAL 50 DAY, '12:49:00')),
  (2, 11, 5, 'Vesti no show e recebi elogio. O tamanho veio certinho pela tabela.', TIMESTAMP(CURDATE() - INTERVAL 31 DAY, '21:08:00')),
  (3, 8, 5, 'Estampa nítida e malha grossa, do jeito que camiseta de banda tem que ser.', TIMESTAMP(CURDATE() - INTERVAL 36 DAY, '19:45:00'));

INSERT INTO mensagens (nome, email, assunto, mensagem, lida, criado_em) VALUES
  ('Pedro Henrique', 'pedro@email.com', 'sugestao', 'Vocês poderiam trazer mais camisetas de bandas nacionais, como Titãs e Capital Inicial?', 1, TIMESTAMP(CURDATE() - INTERVAL 3 DAY, '14:51:00')),
  ('Luiza Martins', 'luiza@email.com', 'pedido', 'Qual o prazo de entrega para Uberaba? Quero dar um vinil de presente no fim do mês.', 0, TIMESTAMP(CURDATE() - INTERVAL 2 DAY, '14:34:00')),
  ('Rafael Costa', 'rafael@email.com', 'troca', 'Comprei uma camiseta M e gostaria de trocar por G. Como faço?', 0, TIMESTAMP(CURDATE() - INTERVAL 1 DAY, '14:17:00'));

INSERT INTO configuracoes (chave, valor) VALUES
  ('email', 'contato@riffstore.com.br'),
  ('telefone', '(34) 3333-0000'),
  ('whatsapp', '(34) 99999-0000'),
  ('endereco', 'Monte Carmelo – MG'),
  ('horario', 'Seg. a sex., das 9h às 18h'),
  ('instagram', 'https://instagram.com/'),
  ('facebook', 'https://facebook.com/'),
  ('youtube', 'https://youtube.com/'),
  -- Regras de preço lidas por src/utils/regras.js
  ('frete_gratis_minimo', '299'),
  ('desconto_pix', '5'),
  ('parcelas_max', '12'),
  ('parcelas_sem_juros', '6'),
  ('parcela_minima', '30'),
  ('juros_mensal', '2.49'),
  ('cashback_percentual', '5'),
  -- Marcas de que os produtos do Slipknot (com o banner), do Bring Me the Horizon, do Kiss e do Ghost já foram carregados (ver src/banco/atualizar.js)
  ('carga_slipknot', '1'),
  ('carga_bmth', '1'),
  ('carga_kiss', '1'),
  ('carga_ghost', '1');

-- Anúncios da barra do topo
INSERT INTO anuncios (texto, link, icone, ordem) VALUES
  ('**Frete grátis** em compras acima de R$ 299', 'produtos.html', 'truck', 1),
  ('Cadastre seu e-mail e ganhe **10% na primeira compra** com o cupom ROCK10', '#form-news', 'ticket-perforated', 2),
  ('Pagou no Pix? **5% de desconto** nos produtos', NULL, 'lightning-charge', 3),
  ('Parcele em **até 6x sem juros** no cartão', NULL, 'credit-card', 4);

-- Campanhas: a Black Friday só vale no período; a semana do CD já está valendo nos dados iniciais.
INSERT INTO campanhas (nome, slug, descricao, alvo, categoria_id, banda, percentual, inicio, fim, selo, banner) VALUES
  ('Black Friday 2026', 'black-friday', 'Descontos em toda a loja durante o fim de semana da Black Friday.', 'todos', NULL, NULL, 20, '2026-11-27 00:00:00', '2026-11-30 23:59:59', 'Black Friday', 'img/fotos/show-luzes-vermelhas.jpg'),
  ('Semana do CD', 'semana-do-cd', 'CDs com 15% de desconto durante uma semana.', 'categoria', 3, NULL, 15, NOW() - INTERVAL 1 DAY, NOW() + INTERVAL 6 DAY, 'Semana do CD', 'img/fotos/cds-caixa.jpg');

-- Banners do carrossel da página inicial (substituem os slides fixos do HTML)
INSERT INTO banners (kicker, titulo, subtitulo, imagem, imagem_alt, imagem_lateral, cta_texto, cta_link, cta2_texto, cta2_link, decoracao, campanha_id, ordem, inicio, fim) VALUES
  ('Black Friday 2026', '**20% off** em toda a loja', 'Camisetas, vinis, CDs, pôsteres e acessórios com desconto até domingo.', 'img/fotos/show-luzes-vermelhas.jpg', 'Público em um show de rock sob luzes vermelhas', NULL, 'Ver ofertas da Black Friday', 'campanha.html?slug=black-friday', NULL, NULL, 'campanha', 1, 0, NULL, NULL),
  ('Nova coleção 2026', 'Mais que produtos, **é rock** na sua vida.', 'Camisetas, vinis, CDs, pôsteres e acessórios das bandas que fizeram (e fazem) história.', 'img/fotos/show-luzes-vermelhas.jpg', 'Público em um show de rock sob luzes vermelhas', NULL, 'Ver produtos', 'produtos.html', 'Ofertas da semana', 'produtos.html?promocao=1', 'nenhuma', NULL, 1, NULL, NULL),
  ('Novidade na loja', '**Slipknot** chegou à Riff Store.', 'A camiseta de Iowa, o vinil de estreia de 1999 e o pôster de Vol. 3 já estão no catálogo.', 'img/fotos/show-palco-vermelho.jpg', 'Palco de show com luzes vermelhas', 'img/fotos/banner-slipknot-produtos.webp', 'Ver produtos do Slipknot', 'produtos.html?bandas=Slipknot', 'Todos os lançamentos', 'produtos.html?ordem=novos', 'nenhuma', NULL, 1, NULL, NULL),
  ('Vinis 180 gramas', 'O som que **gira** de verdade.', 'Clássicos remasterizados com capa gatefold e lista de faixas na página de cada disco.', 'img/fotos/toca-discos.jpg', 'Toca-discos tocando um vinil', NULL, 'Ver discos de vinil', 'produtos.html?categoria=vinil', 'CDs', 'produtos.html?categoria=cds', 'disco', NULL, 2, NULL, NULL),
  ('Ofertas por tempo limitado', 'Até **{maior_desconto}** off no merch.', 'Cada oferta sai do ar quando o cronômetro zera.', 'img/fotos/guitarrista-pb.jpg', 'Guitarrista tocando no palco', NULL, 'Aproveitar ofertas', 'produtos.html?promocao=1', NULL, NULL, 'oferta', NULL, 3, NULL, NULL);

-- "Compre o visual": kit com uma camiseta (o cliente escolhe o tamanho) e acessórios
INSERT INTO kits (id, nome, slug, descricao, preco, tipo, imagem) VALUES
  (4, 'Visual Thrash', 'visual-thrash', 'Camiseta Metallica, cinto de rebites e boné: o visual completo para o show.', 189.90, 'visual', 'img/fotos/fa-metallica-show.jpg');
INSERT INTO kit_itens (kit_id, produto_id, quantidade) VALUES (4, 4, 1), (4, 30, 1), (4, 27, 1);

-- Desconto progressivo nas camisetas: 2 unidades com 10% e 3 ou mais com 15%.
INSERT INTO regras_progressivas (nome, categoria_id, quantidade_minima, percentual) VALUES
  ('Leve 2 camisetas', 1, 2, 10),
  ('Leve 3 camisetas', 1, 3, 15);

-- Kits com preço próprio (sem tamanhos, para entrar no carrinho com um clique)
INSERT INTO kits (id, nome, slug, descricao, preco) VALUES
  (1, 'Kit AC/DC Ao Vivo', 'kit-acdc', 'Vinil Back in Black, pôster Let There Be Rock e kit de palhetas.', 194.90),
  (2, 'Kit Noite Pink Floyd', 'kit-pink-floyd', 'Vinil The Dark Side of the Moon e pôster The Wall.', 199.90),
  (3, 'Kit Palco Riff Store', 'kit-palco', 'Boné, cinto de rebites e kit de palhetas.', 119.90);
INSERT INTO kit_itens (kit_id, produto_id, quantidade) VALUES
  (1, 13, 1), (1, 23, 1), (1, 26, 1),
  (2, 11, 1), (2, 25, 1),
  (3, 27, 1), (3, 30, 1), (3, 26, 1);

-- Cupons. O ROCK10 mantém a regra original: 10% nos produtos, só para inscritos na
-- newsletter e uma vez por cliente.
INSERT INTO cupons (id, codigo, observacao, tipo, valor, pedido_minimo, categoria_id, inicio, fim, limite_total, limite_cliente, exige_newsletter, ativo) VALUES
  (1, 'ROCK10', 'Primeira compra para inscritos na newsletter', 'percentual', 10, 0, NULL, NULL, NULL, NULL, 1, 1, 1),
  (2, 'FRETEROCK', 'Frete grátis em compras a partir de R$ 150', 'frete_gratis', 0, 150, NULL, NULL, NULL, NULL, NULL, 0, 1),
  (3, 'VINIL20', 'R$ 20 de desconto em discos de vinil', 'valor', 20, 150, 2, NULL, NOW() + INTERVAL 30 DAY, 100, 1, 0, 1),
  (4, 'ROCK2025', 'Campanha de fim de ano de 2025 (encerrada)', 'percentual', 15, 0, NULL, '2025-11-01 00:00:00', '2025-12-31 23:59:59', NULL, 1, 0, 1);

-- Saldo de cashback de exemplo do cliente de teste (5% dos produtos de dois pedidos entregues)
INSERT INTO cashback_movimentos (usuario_id, pedido_id, tipo, valor, criado_em)
SELECT p.usuario_id, p.id, 'credito', ROUND(p.subtotal * 0.05, 2), p.criado_em
  FROM pedidos p WHERE p.usuario_id = 2 AND p.status = 'entregue' ORDER BY p.id LIMIT 2;
UPDATE pedidos p JOIN cashback_movimentos m ON m.pedido_id = p.id SET p.cashback_ganho = m.valor;

-- Alguns pedidos de exemplo usaram cupom (base do relatório de uso de cupons no painel).
-- FRETEROCK zera o frete (compras a partir de R$ 150); VINIL20 tira R$ 20 de pedidos com disco de vinil.
UPDATE pedidos SET cupom = 'FRETEROCK', total = subtotal WHERE id IN (3, 17, 39, 40);
UPDATE pedidos SET cupom = 'VINIL20', desconto = 20.00, total = subtotal - 20.00 + frete WHERE id IN (12, 33, 41, 43);
INSERT INTO cupons_uso (cupom_id, pedido_id, usuario_id, email, desconto, criado_em)
SELECT c.id, p.id, p.usuario_id, p.email, IF(c.tipo = 'frete_gratis', p.frete, p.desconto), p.criado_em
  FROM pedidos p JOIN cupons c ON c.codigo = p.cupom;
UPDATE pedidos SET frete = 0.00 WHERE cupom = 'FRETEROCK';
