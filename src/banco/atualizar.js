/*
 * Migração de compatibilidade executada durante a inicialização do servidor.
 * Consulta o esquema antes de adicionar colunas, preservando registros existentes.
 * Imagens personalizadas no painel são preservadas pela condição da atualização.
 */
// Atualiza bancos importados com uma versão anterior do database/riff_store.sql,
// sem apagar dados. Roda ao iniciar o servidor:
//  - acrescenta os produtos das bandas Slipknot, Bring Me the Horizon, Kiss e Ghost, se ainda não existirem;
//  - cria a tabela da newsletter e as colunas de cupom/desconto dos pedidos, se faltarem;
//  - cria os índices, tabelas e colunas acrescentados em cada fase de melhorias (docs/melhorias.md);
//  - troca as imagens .svg (ilustrações removidas) pelas fotos reais dos produtos do catálogo,
//    preservando imagens trocadas pelo painel administrativo.
const pool = require('./conexao');
// Mapa estático necessário apenas para substituir as imagens de versões antigas.
const imagensLegadas = require('./imagens-legadas.json');

// Produtos do Bring Me the Horizon (os mesmos de database/riff_store.sql, ids 35 a 38):
// [categoria, nome, slug, descricao, detalhes, faixas, ano, preco, estoque, tem_tamanhos, galeria, destaque]
const DETALHES_CAMISETA = 'Malha 100% algodão fio 30.1 penteado\nEstampa da capa em silk-screen de alta definição\nGola careca com ribana reforçada\nLavar do avesso, em água fria';
const PRODUTOS_BMTH = [
  ['camisetas', 'Camiseta Bring Me the Horizon – Sempiternal', 'camiseta-bring-me-the-horizon-sempiternal',
    'Camiseta preta com a capa de Sempiternal (2013): a flor da vida em dourado, cercada de arabescos. O disco de "Shadow Moses", "Can You Feel My Heart" e "Sleepwalking".',
    DETALHES_CAMISETA, null, null, 99.90, 28, 1,
    'img/fotos/capas/camiseta-bring-me-the-horizon-sempiternal.jpg,img/fotos/camisetas-arara.jpg', 1],
  ['vinil', 'Disco de Vinil Bring Me the Horizon – Post Human: Survival Horror', 'vinil-bring-me-the-horizon-post-human',
    'O primeiro capítulo da série Post Human (2020), com "Parasite Eve", "Teardrops" e participações de Babymetal, Amy Lee, Yungblud e Nova Twins. LP de 180 gramas.',
    'LP 180 g, 33 1/3 RPM\nEncarte com letras\nLançamento original: 2020',
    'Dear Diary,\nParasite Eve\nTeardrops\nObey (part. Yungblud)\nItch for the Cure (When Will We Be Free?)\nKingslayer (part. Babymetal)\n1x1 (part. Nova Twins)\nLudens\nOne Day the Only Butterflies Left Will Be in Your Chest as You March Towards Your Death (part. Amy Lee)',
    2020, 189.90, 10, 0, 'img/fotos/capas/vinil-bring-me-the-horizon-post-human.jpg,img/fotos/toca-discos-agulha.jpg', 0],
  ['cds', 'CD Bring Me the Horizon – amo', 'cd-bring-me-the-horizon-amo',
    'O sexto disco de estúdio (2019), que mistura metalcore, eletrônico e pop, com "Mantra", "Medicine" e "Wonderful Life".',
    'CD em embalagem digipack\nEncarte com letras',
    'I Apologise If You Feel Something\nMantra\nNihilist Blues (part. Grimes)\nIn the Dark\nWonderful Life (part. Dani Filth)\nOuch\nMedicine\nSugar Honey Ice & Tea\nWhy You Gotta Kick Me When I\'m Down?\nFresh Bruises\nMother Tongue\nHeavy Metal (part. Rahzel)\nI Don\'t Know What to Say',
    2019, 54.90, 16, 0, 'img/fotos/capas/cd-bring-me-the-horizon-amo.jpg,img/fotos/cds-caixa.jpg', 0],
  ['posteres', 'Pôster Bring Me the Horizon – That\'s the Spirit', 'poster-bring-me-the-horizon-thats-the-spirit',
    'Pôster minimalista com a capa preta de That\'s the Spirit (2015), o disco de "Throne", "Drown" e "True Friends". Ótimo para quadros e estúdios.',
    'Tamanho A2 (42 x 59,4 cm)\nPapel couché 180 g, fosco\nEnviado em tubo rígido',
    null, null, 39.90, 20, 0, 'img/fotos/capas/poster-bring-me-the-horizon-thats-the-spirit.jpg,img/fotos/posteres-parede.jpg', 0]
];
// Produtos do Kiss (ids 39 a 41 em database/riff_store.sql)
const PRODUTOS_KISS = [
  ['camisetas', 'Camiseta Kiss – Destroyer', 'camiseta-kiss-destroyer',
    'Camiseta preta com a capa de Destroyer (1976): os quatro mascarados saltando sobre uma cidade em ruínas. O disco de "Detroit Rock City" e "Shout It Out Loud".',
    DETALHES_CAMISETA, null, null, 89.90, 24, 1,
    'img/fotos/capas/camiseta-kiss-destroyer.jpg,img/fotos/camisetas-arara.jpg', 0],
  ['vinil', 'Disco de Vinil Kiss – Love Gun', 'vinil-kiss-love-gun',
    'O sexto disco de estúdio (1977), com "Love Gun", "Christine Sixteen" e "Shock Me", a primeira música cantada por Ace Frehley. LP de 180 gramas.',
    'LP 180 g, 33 1/3 RPM\nEncarte com letras\nLançamento original: 1977',
    'I Stole Your Love\nChristine Sixteen\nGot Love for Sale\nShock Me\nTomorrow and Tonight\nLove Gun\nHooligan\nAlmost Human\nPlaster Caster\nThen She Kissed Me',
    1977, 179.90, 8, 0, 'img/fotos/capas/vinil-kiss-love-gun.jpg,img/fotos/toca-discos-agulha.jpg', 0],
  ['posteres', 'Pôster Kiss – Alive!', 'poster-kiss-alive',
    'Pôster com a capa de Alive! (1975), o disco ao vivo que transformou o Kiss em fenômeno, com a banda no palco entre luzes e fumaça.',
    'Tamanho A2 (42 x 59,4 cm)\nPapel couché 180 g, fosco\nEnviado em tubo rígido',
    null, null, 34.90, 18, 0, 'img/fotos/capas/poster-kiss-alive.jpg,img/fotos/posteres-parede.jpg', 0]
];
// Produtos do Ghost (ids 42 a 44 em database/riff_store.sql)
const PRODUTOS_GHOST = [
  ['camisetas', 'Camiseta Ghost – Meliora', 'camiseta-ghost-meliora',
    'Camiseta preta com a capa de Meliora (2015): uma metrópole gótica que forma o rosto do Papa. O disco de "Cirice", vencedora do Grammy de melhor performance de metal.',
    DETALHES_CAMISETA, null, null, 99.90, 20, 1,
    'img/fotos/capas/camiseta-ghost-meliora.jpg,img/fotos/camisetas-arara.jpg', 0],
  ['vinil', 'Disco de Vinil Ghost – Impera', 'vinil-ghost-impera',
    'O quinto disco de estúdio (2022), com "Call Me Little Sunshine", "Spillways" e "Hunter\'s Moon". LP de 180 gramas.',
    'LP 180 g, 33 1/3 RPM\nEncarte com letras\nLançamento original: 2022',
    'Imperium\nKaisarion\nSpillways\nCall Me Little Sunshine\nHunter\'s Moon\nWatcher in the Sky\nDominion\nTwenties\nDarkness at the Heart of My Love\nGriftwood\nBite of Passage\nRespite on the Spitalfields',
    2022, 209.90, 9, 0, 'img/fotos/capas/vinil-ghost-impera.jpg,img/fotos/toca-discos-agulha.jpg', 0],
  ['posteres', 'Pôster Ghost – Prequelle', 'poster-ghost-prequelle',
    'Pôster com a capa de Prequelle (2018), o disco de "Rats" e "Dance Macabre". Ótimo para quadros e estúdios.',
    'Tamanho A2 (42 x 59,4 cm)\nPapel couché 180 g, fosco\nEnviado em tubo rígido',
    null, null, 39.90, 15, 0, 'img/fotos/capas/poster-ghost-prequelle.jpg,img/fotos/posteres-parede.jpg', 0]
];
// Bandas acrescentadas depois do Slipknot: cada uma entra uma única vez (chave em configuracoes).
const BANDAS_NOVAS = [
  { banda: 'Bring Me the Horizon', chave: 'carga_bmth', produtos: PRODUTOS_BMTH },
  { banda: 'Kiss', chave: 'carga_kiss', produtos: PRODUTOS_KISS },
  { banda: 'Ghost', chave: 'carga_ghost', produtos: PRODUTOS_GHOST }
];

async function colunaExiste(tabela, coluna) {
  // information_schema descreve as tabelas: consultar antes evita repetir um ALTER TABLE já aplicado.
  const [[r]] = await pool.query(
    `SELECT COUNT(*) AS total FROM information_schema.columns
      WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?`, [tabela, coluna]
  );
  return r.total > 0;
}

async function indiceExiste(tabela, indice) {
  const [[r]] = await pool.query(
    `SELECT COUNT(*) AS total FROM information_schema.statistics
      WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ?`, [tabela, indice]
  );
  return r.total > 0;
}

// Cria o índice só quando ele ainda não existe. Nomes e colunas vêm deste arquivo, nunca do usuário.
async function garantirIndice(tabela, indice, colunas) {
  if (!(await indiceExiste(tabela, indice))) {
    await pool.query(`CREATE INDEX ${indice} ON ${tabela} (${colunas})`);
  }
}

async function atualizarBanco() {
  await pool.query(`CREATE TABLE IF NOT EXISTS newsletter (
    email      VARCHAR(160) PRIMARY KEY,
    criado_em  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  if (!(await colunaExiste('pedidos', 'cupom'))) {
    await pool.query('ALTER TABLE pedidos ADD COLUMN cupom VARCHAR(20) NULL AFTER frete');
  }
  if (!(await colunaExiste('pedidos', 'desconto'))) {
    await pool.query('ALTER TABLE pedidos ADD COLUMN desconto DECIMAL(10,2) NOT NULL DEFAULT 0 AFTER cupom');
  }

  // Fase 0: índices do painel e da soma de vendas por produto.
  await garantirIndice('pedidos', 'idx_pedidos_criado', 'criado_em');
  await garantirIndice('pedidos', 'idx_pedidos_status', 'status');
  await garantirIndice('itens_pedido', 'idx_itens_produto_pedido', 'produto_id, pedido_id');

  // Fase 1: estoque por tamanho e edição limitada.
  await pool.query(`CREATE TABLE IF NOT EXISTS produto_variacoes (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    produto_id  INT NOT NULL,
    tamanho     VARCHAR(4) NOT NULL,
    ordem       TINYINT NOT NULL DEFAULT 0,
    estoque     INT NOT NULL DEFAULT 0,
    CONSTRAINT fk_variacao_produto FOREIGN KEY (produto_id) REFERENCES produtos(id) ON DELETE CASCADE,
    CONSTRAINT uq_variacao UNIQUE (produto_id, tamanho),
    CONSTRAINT ck_variacao_estoque CHECK (estoque >= 0)
  )`);
  if (!(await colunaExiste('produtos', 'edicao_limitada'))) {
    await pool.query('ALTER TABLE produtos ADD COLUMN edicao_limitada TINYINT(1) NOT NULL DEFAULT 0 AFTER destaque');
  }
  if (!(await colunaExiste('itens_pedido', 'variacao_id'))) {
    await pool.query(`ALTER TABLE itens_pedido ADD COLUMN variacao_id INT NULL AFTER produto_id,
      ADD CONSTRAINT fk_item_variacao FOREIGN KEY (variacao_id) REFERENCES produto_variacoes(id) ON DELETE SET NULL`);
  }
  // Banda Slipknot: os três produtos e o banner entram em bancos já instalados uma única vez.
  // A marca em configuracoes impede recriar o que o administrador excluir depois pelo painel.
  // Os produtos ficam antes da divisão por tamanho, para a camiseta receber P, M, G e GG logo abaixo.
  const [[cargaSlipknot]] = await pool.query("SELECT valor FROM configuracoes WHERE chave = 'carga_slipknot'");
  const carregarSlipknot = !cargaSlipknot;
  const slipknot = [
    ['camisetas', 'Camiseta Slipknot – Iowa', 'camiseta-slipknot-iowa',
      'Camiseta preta com a capa de Iowa (2001), o segundo e mais pesado disco do Slipknot, estampada no peito. Para quem não tem medo de roda punk.',
      'Malha 100% algodão fio 30.1 penteado\nEstampa da capa em silk-screen de alta definição\nGola careca com ribana reforçada\nLavar do avesso, em água fria',
      null, null, 99.90, 24, 1, 'img/fotos/capas/camiseta-slipknot-iowa.jpg,img/fotos/camisetas-arara.jpg', 1],
    ['vinil', 'Disco de Vinil Slipknot – Slipknot', 'vinil-slipknot-1999',
      'A estreia de 1999 que apresentou os nove mascarados de Iowa ao mundo, com "Wait and Bleed" e "Spit It Out". Reedição em LP de 180 gramas.',
      'LP 180 g, 33 1/3 RPM\nEncarte com letras\nLançamento original: 1999',
      '742617000027\n(sic)\nEyeless\nWait and Bleed\nSurfacing\nSpit It Out\nTattered & Torn\nMe Inside\nLiberate\nProsthetics\nNo Life\nDiluted\nOnly One\nScissors',
      1999, 199.90, 7, 0, 'img/fotos/capas/vinil-slipknot-1999.jpg,img/fotos/toca-discos-agulha.jpg', 0],
    ['posteres', 'Pôster Slipknot – Vol. 3: (The Subliminal Verses)', 'poster-slipknot-vol-3',
      'Pôster com a capa de Vol. 3: (The Subliminal Verses) (2004), o disco de "Duality" e "Before I Forget". Ótimo para quadros e estúdios.',
      'Tamanho A2 (42 x 59,4 cm)\nPapel couché 180 g, fosco\nEnviado em tubo rígido',
      null, null, 39.90, 18, 0, 'img/fotos/capas/poster-slipknot-vol-3.jpg,img/fotos/posteres-parede.jpg', 0]
  ];
  let novosSlipknot = 0;
  for (const [categoria, nome, slug, descricao, detalhes, faixas, ano, preco, estoque, temTamanhos, galeria, destaque] of (carregarSlipknot ? slipknot : [])) {
    // INSERT ... SELECT só grava quando a categoria existe e o slug ainda não está no catálogo.
    const [r] = await pool.query(
      `INSERT INTO produtos (categoria_id, nome, slug, banda, descricao, detalhes, faixas, ano, preco, estoque, tem_tamanhos, imagem, galeria, destaque)
       SELECT c.id, ?, ?, 'Slipknot', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         FROM categorias c
        WHERE c.slug = ? AND NOT EXISTS (SELECT 1 FROM produtos p WHERE p.slug = ?)`,
      [nome, slug, descricao, detalhes, faixas, ano, preco, estoque, temTamanhos, `img/fotos/produtos/${slug}.jpg`, galeria, destaque, categoria, slug]
    );
    novosSlipknot += r.affectedRows;
  }
  if (novosSlipknot) console.log(`Banda Slipknot adicionada ao catálogo (${novosSlipknot} produtos).`);

  // Bandas novas: mesma regra do Slipknot (carga única, marcada em configuracoes, para não recriar
  // o que o administrador excluir pelo painel). Também ficam antes da divisão por tamanho.
  for (const { banda, chave, produtos } of BANDAS_NOVAS) {
    const [[carga]] = await pool.query('SELECT valor FROM configuracoes WHERE chave = ?', [chave]);
    if (carga) continue;
    let novos = 0;
    for (const [categoria, nome, slug, descricao, detalhes, faixas, ano, preco, estoque, temTamanhos, galeria, destaque] of produtos) {
      const [r] = await pool.query(
        `INSERT INTO produtos (categoria_id, nome, slug, banda, descricao, detalhes, faixas, ano, preco, estoque, tem_tamanhos, imagem, galeria, destaque)
         SELECT c.id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
           FROM categorias c
          WHERE c.slug = ? AND NOT EXISTS (SELECT 1 FROM produtos p WHERE p.slug = ?)`,
        [nome, slug, banda, descricao, detalhes, faixas, ano, preco, estoque, temTamanhos, `img/fotos/produtos/${slug}.jpg`, galeria, destaque, categoria, slug]
      );
      novos += r.affectedRows;
    }
    await pool.query('INSERT IGNORE INTO configuracoes (chave, valor) VALUES (?, ?)', [chave, '1']);
    if (novos) console.log(`Banda ${banda} adicionada ao catálogo (${novos} produtos).`);
  }

  // Vestuário sem tamanhos cadastrados: divide o estoque atual entre P, M, G e GG
  // (o resto vai primeiro para M, depois G e P). A soma continua igual a produtos.estoque.
  const [divididos] = await pool.query(
    `INSERT INTO produto_variacoes (produto_id, tamanho, ordem, estoque)
     SELECT p.id, t.tamanho, t.ordem, FLOOR(p.estoque / 4) + (MOD(p.estoque, 4) > t.prioridade)
       FROM produtos p
       JOIN (SELECT 'P' AS tamanho, 0 AS ordem, 2 AS prioridade UNION ALL SELECT 'M', 1, 0
             UNION ALL SELECT 'G', 2, 1 UNION ALL SELECT 'GG', 3, 3) t
      WHERE p.tem_tamanhos = 1
        AND NOT EXISTS (SELECT 1 FROM produto_variacoes v WHERE v.produto_id = p.id)`
  );
  if (divididos.affectedRows) console.log(`Estoque das camisetas dividido por tamanho (${divididos.affectedRows} tamanhos criados).`);
  await pool.query(
    `UPDATE itens_pedido i JOIN produto_variacoes v ON v.produto_id = i.produto_id AND v.tamanho = i.tamanho
        SET i.variacao_id = v.id WHERE i.variacao_id IS NULL`
  );

  // Fase 2: cupons em tabela, regras de preço configuráveis e detalhes de pagamento do pedido.
  const colunasPedido = [
    ['desconto_pagamento', 'DECIMAL(10,2) NOT NULL DEFAULT 0 AFTER desconto'],
    ['parcelas', 'TINYINT NOT NULL DEFAULT 1 AFTER desconto_pagamento'],
    ['juros', 'DECIMAL(10,2) NOT NULL DEFAULT 0 AFTER parcelas'],
    ['prazo_min', 'TINYINT NULL AFTER total'],
    ['prazo_max', 'TINYINT NULL AFTER prazo_min']
  ];
  for (const [coluna, definicao] of colunasPedido) {
    if (!(await colunaExiste('pedidos', coluna))) await pool.query(`ALTER TABLE pedidos ADD COLUMN ${coluna} ${definicao}`);
  }
  await pool.query(`CREATE TABLE IF NOT EXISTS cupons (
    id                INT AUTO_INCREMENT PRIMARY KEY,
    codigo            VARCHAR(20)  NOT NULL UNIQUE,
    observacao        VARCHAR(160) NULL,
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
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS cupons_uso (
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
  )`);
  await garantirIndice('cupons_uso', 'idx_uso_cupom_usuario', 'cupom_id, usuario_id');
  await garantirIndice('cupons_uso', 'idx_uso_cupom_email', 'cupom_id, email');
  // ROCK10 passa a ser um registro da tabela, com a mesma regra de antes.
  await pool.query(
    `INSERT IGNORE INTO cupons (codigo, observacao, tipo, valor, limite_cliente, exige_newsletter)
     VALUES ('ROCK10', 'Primeira compra para inscritos na newsletter', 'percentual', 10, 1, 1)`
  );
  // Pedidos antigos com cupom contam como uso (o limite por cliente continua valendo).
  await pool.query(
    `INSERT INTO cupons_uso (cupom_id, pedido_id, usuario_id, email, desconto, criado_em)
     SELECT c.id, p.id, p.usuario_id, p.email, p.desconto, p.criado_em
       FROM pedidos p JOIN cupons c ON c.codigo = p.cupom
      WHERE NOT EXISTS (SELECT 1 FROM cupons_uso u WHERE u.pedido_id = p.id)`
  );
  // Fase 3: CPF, endereços salvos, pagamento simulado e pedidos cancelados.
  if (!(await colunaExiste('usuarios', 'cpf'))) await pool.query('ALTER TABLE usuarios ADD COLUMN cpf CHAR(14) NULL AFTER telefone');
  const colunasPagamento = [
    ['cpf', 'CHAR(14) NULL AFTER telefone'],
    ['situacao_pagamento', "ENUM('pendente', 'aprovado', 'expirado') NOT NULL DEFAULT 'aprovado' AFTER forma_pagamento"],
    ['pagamento_expira_em', 'DATETIME NULL AFTER situacao_pagamento'],
    ['pagamento_codigo', 'VARCHAR(255) NULL AFTER pagamento_expira_em'],
    ['cartao_final', 'CHAR(4) NULL AFTER pagamento_codigo'],
    ['cartao_bandeira', 'VARCHAR(20) NULL AFTER cartao_final'],
    ['pago_em', 'DATETIME NULL AFTER cartao_bandeira']
  ];
  for (const [coluna, definicao] of colunasPagamento) {
    if (!(await colunaExiste('pedidos', coluna))) await pool.query(`ALTER TABLE pedidos ADD COLUMN ${coluna} ${definicao}`);
  }
  // Acrescenta o status "cancelado" ao ENUM, mantendo os valores existentes.
  const [[tipoStatus]] = await pool.query(
    `SELECT column_type AS tipo FROM information_schema.columns
      WHERE table_schema = DATABASE() AND table_name = 'pedidos' AND column_name = 'status'`
  );
  if (!tipoStatus.tipo.includes("'cancelado'")) {
    await pool.query("ALTER TABLE pedidos MODIFY status ENUM('recebido', 'em_separacao', 'enviado', 'entregue', 'cancelado') NOT NULL DEFAULT 'recebido'");
  }
  // Cancelamento pelo cliente: o pagamento fica "cancelado" (nada foi pago) ou "estornado" (já estava pago).
  const [[tipoSituacao]] = await pool.query(
    `SELECT column_type AS tipo FROM information_schema.columns
      WHERE table_schema = DATABASE() AND table_name = 'pedidos' AND column_name = 'situacao_pagamento'`
  );
  if (!tipoSituacao.tipo.includes("'estornado'")) {
    await pool.query("ALTER TABLE pedidos MODIFY situacao_pagamento ENUM('pendente', 'aprovado', 'expirado', 'cancelado', 'estornado') NOT NULL DEFAULT 'aprovado'");
  }
  await garantirIndice('pedidos', 'idx_pedidos_pagamento', 'situacao_pagamento, pagamento_expira_em');
  await pool.query(`CREATE TABLE IF NOT EXISTS enderecos (
    id            INT AUTO_INCREMENT PRIMARY KEY,
    usuario_id    INT NOT NULL,
    apelido       VARCHAR(40)  NULL,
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
  )`);
  await garantirIndice('enderecos', 'idx_enderecos_usuario', 'usuario_id, padrao');

  // Fase 4: carrinho salvo na conta e favoritos.
  await pool.query(`CREATE TABLE IF NOT EXISTS carrinhos (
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
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS favoritos (
    usuario_id  INT NOT NULL,
    produto_id  INT NOT NULL,
    criado_em   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (usuario_id, produto_id),
    CONSTRAINT fk_favorito_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
    CONSTRAINT fk_favorito_produto FOREIGN KEY (produto_id) REFERENCES produtos(id) ON DELETE CASCADE
  )`);

  // Fase 5: o ícone bi-shirt não existe no Bootstrap Icons; Camisetas passa a usar bi-tag.
  await pool.query("UPDATE categorias SET icone = 'bi-tag' WHERE icone = 'bi-shirt'");

  // Fase 5: barra de anúncios editável. Os textos iniciais só entram se a tabela estiver vazia.
  await pool.query(`CREATE TABLE IF NOT EXISTS anuncios (
    id         INT AUTO_INCREMENT PRIMARY KEY,
    texto      VARCHAR(160) NOT NULL,          -- **trecho** aparece em negrito
    link       VARCHAR(255) NULL,              -- página da loja ou endereço https
    icone      VARCHAR(30)  NOT NULL DEFAULT 'megaphone',
    ordem      INT NOT NULL DEFAULT 0,
    inicio     DATETIME NULL,
    fim        DATETIME NULL,
    ativo      TINYINT(1) NOT NULL DEFAULT 1,
    criado_em  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  const [[{ anuncios }]] = await pool.query('SELECT COUNT(*) AS anuncios FROM anuncios');
  if (!anuncios) {
    await pool.query(
      `INSERT INTO anuncios (texto, link, icone, ordem) VALUES
        ('**Frete grátis** em compras acima de R$ 299', 'produtos.html', 'truck', 1),
        ('Cadastre seu e-mail e ganhe **10% na primeira compra** com o cupom ROCK10', '#form-news', 'ticket-perforated', 2),
        ('Pagou no Pix? **5% de desconto** nos produtos', NULL, 'lightning-charge', 3),
        ('Parcele em **até 6x sem juros** no cartão', NULL, 'credit-card', 4)`
    );
  }

  // Fase 7: pedidos de "avise-me quando chegar".
  await pool.query(`CREATE TABLE IF NOT EXISTS avise_me (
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
  )`);

  // Fase 8: campanhas, desconto progressivo e kits; descontos de promoções gravados no pedido.
  await pool.query(`CREATE TABLE IF NOT EXISTS campanhas (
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
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS regras_progressivas (
    id                 INT AUTO_INCREMENT PRIMARY KEY,
    nome               VARCHAR(80) NOT NULL,
    categoria_id       INT NULL,                       -- NULL: vale para todos os produtos
    quantidade_minima  INT NOT NULL,
    percentual         DECIMAL(5,2) NOT NULL,
    ativo              TINYINT(1) NOT NULL DEFAULT 1,
    CONSTRAINT fk_regra_categoria FOREIGN KEY (categoria_id) REFERENCES categorias(id) ON DELETE CASCADE,
    CONSTRAINT ck_regra_quantidade CHECK (quantidade_minima >= 2),
    CONSTRAINT ck_regra_percentual CHECK (percentual > 0 AND percentual < 100)
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS kits (
    id         INT AUTO_INCREMENT PRIMARY KEY,
    nome       VARCHAR(80)  NOT NULL,
    slug       VARCHAR(80)  NOT NULL UNIQUE,
    descricao  VARCHAR(255) NULL,
    preco      DECIMAL(10,2) NOT NULL,                 -- preço do conjunto completo
    ativo      TINYINT(1) NOT NULL DEFAULT 1,
    criado_em  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_kit_preco CHECK (preco > 0)
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS kit_itens (
    kit_id      INT NOT NULL,
    produto_id  INT NOT NULL,
    quantidade  INT NOT NULL DEFAULT 1,
    PRIMARY KEY (kit_id, produto_id),
    CONSTRAINT fk_kititem_kit FOREIGN KEY (kit_id) REFERENCES kits(id) ON DELETE CASCADE,
    CONSTRAINT fk_kititem_produto FOREIGN KEY (produto_id) REFERENCES produtos(id) ON DELETE CASCADE,
    CONSTRAINT ck_kititem_quantidade CHECK (quantidade BETWEEN 1 AND 10)
  )`);
  for (const [coluna, definicao] of [
    ['desconto_promocoes', 'DECIMAL(10,2) NOT NULL DEFAULT 0 AFTER frete'],
    ['promocoes', 'VARCHAR(255) NULL AFTER desconto_promocoes']
  ]) {
    if (!(await colunaExiste('pedidos', coluna))) await pool.query(`ALTER TABLE pedidos ADD COLUMN ${coluna} ${definicao}`);
  }
  // Exemplos de desconto progressivo e de kits, só quando as tabelas ainda estão vazias.
  // Produtos e categoria são localizados pelo slug, que não muda entre instalações.
  const [[{ regrasProg }]] = await pool.query('SELECT COUNT(*) AS regrasProg FROM regras_progressivas');
  if (!regrasProg) {
    await pool.query(
      `INSERT INTO regras_progressivas (nome, categoria_id, quantidade_minima, percentual)
       SELECT r.nome, c.id, r.qtd, r.pct FROM categorias c
         JOIN (SELECT 'Leve 2 camisetas' AS nome, 2 AS qtd, 10 AS pct UNION ALL SELECT 'Leve 3 camisetas', 3, 15) r
        WHERE c.slug = 'camisetas'`
    );
  }
  const [[{ kitsExistentes }]] = await pool.query('SELECT COUNT(*) AS kitsExistentes FROM kits');
  if (!kitsExistentes) {
    const exemplos = [
      ['Kit AC/DC Ao Vivo', 'kit-acdc', 'Vinil Back in Black, pôster Let There Be Rock e kit de palhetas.', 194.90, ['vinil-acdc-back-in-black', 'poster-acdc-let-there-be-rock', 'kit-palhetas-riff']],
      ['Kit Noite Pink Floyd', 'kit-pink-floyd', 'Vinil The Dark Side of the Moon e pôster The Wall.', 199.90, ['vinil-pink-floyd-dark-side', 'poster-pink-floyd-wall']],
      ['Kit Palco Riff Store', 'kit-palco', 'Boné, cinto de rebites e kit de palhetas.', 119.90, ['bone-riff-store', 'cinto-rebites-riff', 'kit-palhetas-riff']]
    ];
    for (const [nome, slug, descricao, preco, produtos] of exemplos) {
      const [encontrados] = await pool.query('SELECT id FROM produtos WHERE slug IN (?)', [produtos]);
      if (encontrados.length !== produtos.length) continue;
      const [r] = await pool.query('INSERT INTO kits (nome, slug, descricao, preco) VALUES (?, ?, ?, ?)', [nome, slug, descricao, preco]);
      await pool.query('INSERT INTO kit_itens (kit_id, produto_id, quantidade) VALUES ?', [encontrados.map(p => [r.insertId, p.id, 1])]);
    }
  }

  // A campanha de Black Friday 2026 é criada uma vez (o painel pode editar as datas e o percentual).
  await pool.query(
    `INSERT IGNORE INTO campanhas (nome, slug, descricao, alvo, percentual, inicio, fim, selo, banner)
     VALUES ('Black Friday 2026', 'black-friday', 'Descontos em toda a loja durante o fim de semana da Black Friday.',
             'todos', 20, '2026-11-27 00:00:00', '2026-11-30 23:59:59', 'Black Friday', 'img/fotos/show-luzes-vermelhas.jpg')`
  );

  // Fase 9: banners da página inicial e kits do tipo "visual".
  for (const [coluna, definicao] of [
    ['tipo', "ENUM('kit', 'visual') NOT NULL DEFAULT 'kit' AFTER preco"],
    ['imagem', 'VARCHAR(255) NULL AFTER tipo']
  ]) {
    if (!(await colunaExiste('kits', coluna))) await pool.query(`ALTER TABLE kits ADD COLUMN ${coluna} ${definicao}`);
  }
  await pool.query(`CREATE TABLE IF NOT EXISTS banners (
    id           INT AUTO_INCREMENT PRIMARY KEY,
    kicker       VARCHAR(60)  NULL,                   -- texto pequeno acima do título
    titulo       VARCHAR(120) NOT NULL,               -- **trecho** aparece em destaque
    subtitulo    VARCHAR(255) NULL,
    imagem       VARCHAR(255) NOT NULL,               -- foto de fundo (pasta img/)
    imagem_alt   VARCHAR(160) NULL,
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
  )`);
  // Os slides que estavam fixos no HTML viram banners editáveis (só quando a tabela está vazia).
  const [[{ banners }]] = await pool.query('SELECT COUNT(*) AS banners FROM banners');
  if (!banners) {
    const [[bf]] = await pool.query("SELECT id FROM campanhas WHERE slug = 'black-friday'");
    await pool.query(
      `INSERT INTO banners (kicker, titulo, subtitulo, imagem, imagem_alt, cta_texto, cta_link, cta2_texto, cta2_link, decoracao, campanha_id, ordem) VALUES
        ('Black Friday 2026', '**20% off** em toda a loja', 'Camisetas, vinis, CDs, pôsteres e acessórios com desconto até domingo.', 'img/fotos/show-luzes-vermelhas.jpg', 'Público em um show de rock sob luzes vermelhas', 'Ver ofertas da Black Friday', 'campanha.html?slug=black-friday', NULL, NULL, 'campanha', ?, 0),
        ('Nova coleção 2026', 'Mais que produtos, **é rock** na sua vida.', 'Camisetas, vinis, CDs, pôsteres e acessórios das bandas que fizeram (e fazem) história.', 'img/fotos/show-luzes-vermelhas.jpg', 'Público em um show de rock sob luzes vermelhas', 'Ver produtos', 'produtos.html', 'Ofertas da semana', 'produtos.html?promocao=1', 'nenhuma', NULL, 1),
        ('Vinis 180 gramas', 'O som que **gira** de verdade.', 'Clássicos remasterizados com capa gatefold e lista de faixas na página de cada disco.', 'img/fotos/toca-discos.jpg', 'Toca-discos tocando um vinil', 'Ver discos de vinil', 'produtos.html?categoria=vinil', 'CDs', 'produtos.html?categoria=cds', 'disco', NULL, 2),
        ('Ofertas por tempo limitado', 'Até **{maior_desconto}** off no merch.', 'Cada oferta sai do ar quando o cronômetro zera.', 'img/fotos/guitarrista-pb.jpg', 'Guitarrista tocando no palco', 'Aproveitar ofertas', 'produtos.html?promocao=1', NULL, NULL, 'oferta', NULL, 3)`,
      [bf ? bf.id : null]
    );
  }
  // Imagem opcional ao lado do texto do banner (telas grandes).
  // Foto opcional da categoria no mosaico da página inicial (cadastrada pelo painel).
  if (!(await colunaExiste('categorias', 'imagem'))) {
    await pool.query('ALTER TABLE categorias ADD COLUMN imagem VARCHAR(255) NULL AFTER icone');
  }
  if (!(await colunaExiste('banners', 'imagem_lateral'))) {
    await pool.query('ALTER TABLE banners ADD COLUMN imagem_lateral VARCHAR(255) NULL AFTER imagem_alt');
  }
  // A primeira versão do banner do Slipknot usava uma foto de fundo que foi substituída:
  // quem recebeu aquela versão passa para o fundo atual e ganha a imagem ao lado do texto.
  await pool.query(
    `UPDATE banners
        SET imagem = 'img/fotos/show-palco-vermelho.jpg', imagem_alt = 'Palco de show com luzes vermelhas',
            imagem_lateral = 'img/fotos/banner-slipknot-produtos.webp'
      WHERE imagem = 'img/fotos/banner-slipknot.jpg'`
  );
  // Banner do Slipknot no carrossel da página inicial, junto com a carga dos produtos (acima).
  if (carregarSlipknot) {
    await pool.query(
      `INSERT INTO banners (kicker, titulo, subtitulo, imagem, imagem_alt, imagem_lateral, cta_texto, cta_link, cta2_texto, cta2_link, decoracao, campanha_id, ordem)
       SELECT 'Novidade na loja', '**Slipknot** chegou à Riff Store.', 'A camiseta de Iowa, o vinil de estreia de 1999 e o pôster de Vol. 3 já estão no catálogo.', 'img/fotos/show-palco-vermelho.jpg', 'Palco de show com luzes vermelhas', 'img/fotos/banner-slipknot-produtos.webp', 'Ver produtos do Slipknot', 'produtos.html?bandas=Slipknot', 'Todos os lançamentos', 'produtos.html?ordem=novos', 'nenhuma', NULL, 1
         FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM banners WHERE cta_link = 'produtos.html?bandas=Slipknot')`
    );
    await pool.query("INSERT IGNORE INTO configuracoes (chave, valor) VALUES ('carga_slipknot', '1')");
  }
  // Exemplo de "Compre o visual", se ainda não houver nenhum.
  const [[{ visuais }]] = await pool.query("SELECT COUNT(*) AS visuais FROM kits WHERE tipo = 'visual'");
  if (!visuais) {
    const [itensVisual] = await pool.query("SELECT id FROM produtos WHERE slug IN ('camiseta-metallica-master-of-puppets', 'cinto-rebites-riff', 'bone-riff-store')");
    if (itensVisual.length === 3) {
      const [r] = await pool.query(
        `INSERT IGNORE INTO kits (nome, slug, descricao, preco, tipo, imagem)
         VALUES ('Visual Thrash', 'visual-thrash', 'Camiseta Metallica, cinto de rebites e boné: o visual completo para o show.', 189.90, 'visual', 'img/fotos/fa-metallica-show.jpg')`
      );
      if (r.insertId) await pool.query('INSERT INTO kit_itens (kit_id, produto_id, quantidade) VALUES ?', [itensVisual.map(p => [r.insertId, p.id, 1])]);
    }
  }

  // Fase 10: histórico datado dos pedidos e código de rastreio simulado.
  await pool.query(`CREATE TABLE IF NOT EXISTS pedidos_historico (
    id         INT AUTO_INCREMENT PRIMARY KEY,
    pedido_id  INT NOT NULL,
    status     ENUM('recebido', 'em_separacao', 'enviado', 'entregue', 'cancelado') NOT NULL,
    criado_em  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_historico_pedido FOREIGN KEY (pedido_id) REFERENCES pedidos(id) ON DELETE CASCADE
  )`);
  await garantirIndice('pedidos_historico', 'idx_historico_pedido', 'pedido_id, criado_em');
  if (!(await colunaExiste('pedidos', 'codigo_rastreio'))) {
    await pool.query('ALTER TABLE pedidos ADD COLUMN codigo_rastreio VARCHAR(20) NULL AFTER prazo_max');
  }
  await garantirIndice('pedidos', 'idx_pedidos_rastreio', 'codigo_rastreio');
  // Pedidos antigos sem histórico: só a data de recebimento é conhecida (as demais etapas ficam sem data).
  await pool.query(
    `INSERT INTO pedidos_historico (pedido_id, status, criado_em)
     SELECT p.id, 'recebido', p.criado_em FROM pedidos p
      WHERE NOT EXISTS (SELECT 1 FROM pedidos_historico h WHERE h.pedido_id = p.id)`
  );
  const { gerarCodigoRastreio } = require('../utils/historico');
  const [semCodigo] = await pool.query("SELECT id FROM pedidos WHERE status IN ('enviado', 'entregue') AND codigo_rastreio IS NULL");
  for (const { id } of semCodigo) await pool.query('UPDATE pedidos SET codigo_rastreio = ? WHERE id = ?', [gerarCodigoRastreio(id), id]);

  // Cashback: extrato dos lançamentos e os valores usados e ganhos em cada pedido.
  await pool.query(`CREATE TABLE IF NOT EXISTS cashback_movimentos (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    usuario_id  INT NOT NULL,
    pedido_id   INT NULL,
    tipo        ENUM('credito', 'uso', 'devolucao', 'estorno') NOT NULL,
    valor       DECIMAL(10,2) NOT NULL,
    criado_em   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_cashback_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
    CONSTRAINT fk_cashback_pedido  FOREIGN KEY (pedido_id)  REFERENCES pedidos(id) ON DELETE SET NULL
  )`);
  await garantirIndice('cashback_movimentos', 'idx_cashback_usuario', 'usuario_id, criado_em');
  for (const coluna of ['cashback_usado', 'cashback_ganho']) {
    if (!(await colunaExiste('pedidos', coluna))) {
      await pool.query(`ALTER TABLE pedidos ADD COLUMN ${coluna} DECIMAL(10,2) NOT NULL DEFAULT 0 AFTER desconto_pagamento`);
    }
  }

  // Regras de preço editáveis no painel; INSERT IGNORE preserva valores já alterados.
  const { REGRAS_PADRAO } = require('../utils/regras');
  for (const [chave, valor] of Object.entries(REGRAS_PADRAO)) {
    await pool.query('INSERT IGNORE INTO configuracoes (chave, valor) VALUES (?, ?)', [chave, String(valor)]);
  }

  // Resposta às mensagens do Fale conosco, escrita no painel e lida pelo cliente em "Minha conta".
  if (!(await colunaExiste('mensagens', 'resposta'))) {
    await pool.query('ALTER TABLE mensagens ADD COLUMN resposta TEXT NULL AFTER lida, ADD COLUMN respondida_em DATETIME NULL AFTER resposta');
  }

  // Histórico de alterações do painel (src/utils/registro.js). Registros com mais de um ano
  // são apagados a cada início do servidor, para a tabela não crescer sem limite.
  await pool.query(`CREATE TABLE IF NOT EXISTS registros (
    id           INT AUTO_INCREMENT PRIMARY KEY,
    usuario_id   INT NULL,
    usuario_nome VARCHAR(120) NOT NULL,
    acao         VARCHAR(40)  NOT NULL,
    recurso      VARCHAR(30)  NOT NULL,
    item_id      VARCHAR(160) NULL,
    item         VARCHAR(160) NULL,
    detalhe      VARCHAR(255) NULL,
    criado_em    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_registros_criado (criado_em),
    INDEX idx_registros_recurso (recurso)
  )`);
  await pool.query('DELETE FROM registros WHERE criado_em < NOW() - INTERVAL 1 YEAR');

  // A condição sobre .svg preserva imagens personalizadas e limita a atualização às ilustrações antigas.
  let alterados = 0;
  for (const { slug, imagem, galeria } of imagensLegadas) {
    const [r] = await pool.query(
      "UPDATE produtos SET imagem = ?, galeria = ? WHERE slug = ? AND imagem LIKE '%.svg'",
      [imagem, galeria.join(',') || null, slug]
    );
    alterados += r.affectedRows;
  }
  if (alterados) console.log(`Imagens de ${alterados} produto(s) atualizadas para as fotos reais.`);
}

module.exports = atualizarBanco;
