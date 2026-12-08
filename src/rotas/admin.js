/*
 * O painel utiliza rotas próprias, protegidas por perfil de administrador.
 * As operações consultam, cadastram, atualizam ou desativam registros do MySQL.
 * Produtos vendidos mantêm seu histórico quando deixam de aparecer na vitrine.
 */
// Rotas do painel administrativo. Todas exigem um usuário com perfil "admin".
//
// CRUD (Create, Read, Update, Delete) em REST: cada operação usa um verbo HTTP e um comando SQL.
//   GET    /api/admin/produtos      -> Read   (SELECT)  lista os registros
//   POST   /api/admin/produtos      -> Create (INSERT)  cadastra; responde 201 com o id criado
//   PUT    /api/admin/produtos/:id  -> Update (UPDATE)  substitui todos os campos do registro
//   PATCH  /api/admin/produtos/:id  -> Update parcial   muda só um ou dois campos (estoque, ativo...)
//   DELETE /api/admin/produtos/:id  -> Delete (DELETE)  exclui, ou só desativa se houver histórico
// Regras seguidas em todas as rotas:
//   - os valores vão para o SQL como parâmetros (?), nunca concatenados: isso impede SQL Injection;
//   - os dados do formulário são validados no servidor (a validação do navegador pode ser burlada);
//   - os erros voltam por campo ({ erro, campos }) para o formulário destacar cada um;
//   - códigos HTTP: 400 dados inválidos, 404 não encontrado, 409 conflito (ex.: código repetido).
const express = require('express');
const fs = require('fs/promises');
const path = require('path');
const db = require('../banco/conexao');
const { texto, gerarSlug, linkSeguro, emailValido, telefoneValido, ICONES_ANUNCIO } = require('../utils/validacao');
const { TAMANHOS, formatarLista, limparCacheCampanhas } = require('../utils/catalogo');
const { limparCachePromocoes } = require('../utils/promocoes');
const { limparCacheRegras } = require('../utils/regras');
const { expirarPagamentos } = require('../utils/pagamentos');
const { registrarStatus, gerarCodigoRastreio, carregarHistoricos } = require('../utils/historico');
const { exigirAdmin } = require('../middlewares/autenticacao');

const router = express.Router();
router.use(exigirAdmin);
router.use(require('./relatorios'));

// Imagens só da pasta img/ do próprio site (sem endereços externos nem "..", que subiria de pasta).
const IMAGEM_LOCAL = /^img\/(?!.*\.\.)[\w/.-]+\.(jpe?g|png|webp|svg)$/i;

const STATUS = ['recebido', 'em_separacao', 'enviado', 'entregue'];
// Cancelado só acontece automaticamente (pagamento vencido); o painel pode filtrar, mas não escolher.
const STATUS_FILTRO = [...STATUS, 'cancelado'];

// ------------------------------------------------------------------ Resumo
router.get('/resumo', async (req, res) => {
  await expirarPagamentos(db);
  const [[produtos]] = await db.query(
    `SELECT COUNT(*) AS total, SUM(estoque = 0) AS esgotados, SUM(estoque BETWEEN 1 AND 5) AS estoqueBaixo
       FROM produtos WHERE ativo = 1`
  );
  const [[pedidos]] = await db.query(
    `SELECT SUM(DATE(criado_em) = CURDATE()) AS hoje,
            SUM(status = 'recebido') AS aguardando,
            COALESCE(SUM(CASE WHEN criado_em >= NOW() - INTERVAL 30 DAY AND status <> 'cancelado' THEN total END), 0) AS faturamento30
       FROM pedidos`
  );
  const [[usuarios]] = await db.query(`SELECT COUNT(*) AS total FROM usuarios WHERE perfil = 'cliente'`);
  const estoque = await itensEstoqueBaixo();
  const [[mensagens]] = await db.query('SELECT COUNT(*) AS naoLidas FROM mensagens WHERE lida = 0');
  const [recentes] = await db.query(
    'SELECT id, nome_cliente, total, status, criado_em FROM pedidos ORDER BY criado_em DESC LIMIT 6'
  );
  // vendas por dia nos últimos 7 dias
  const [vendas] = await db.query(
    `SELECT DATE_FORMAT(criado_em, '%Y-%m-%d') AS dia, COUNT(*) AS pedidos, SUM(total) AS total
       FROM pedidos WHERE criado_em >= CURDATE() - INTERVAL 6 DAY AND status <> 'cancelado'
      GROUP BY dia ORDER BY dia`
  );

  res.json({
    produtos: { total: produtos.total, esgotados: Number(produtos.esgotados) || 0, estoqueBaixo: Number(produtos.estoqueBaixo) || 0 },
    pedidos: { hoje: Number(pedidos.hoje) || 0, aguardando: Number(pedidos.aguardando) || 0, faturamento30: Number(pedidos.faturamento30) },
    usuarios: usuarios.total,
    mensagensNaoLidas: mensagens.naoLidas,
    estoqueBaixo: estoque.slice(0, 8),
    alertasEstoque: estoque.length,
    recentes,
    vendas
  });
});

// ------------------------------------------------------------------ Estoque baixo
// Produtos ativos com 5 unidades ou menos. No vestuário, cada tamanho é avaliado separadamente e o
// alerta do produto lista os tamanhos afetados. Os mais urgentes (menor estoque) vêm primeiro.
const LIMITE_ESTOQUE_BAIXO = 5;
async function itensEstoqueBaixo() {
  const [linhas] = await db.query(
    `SELECT p.id, p.nome, p.slug, p.banda, p.imagem, v.tamanho, v.ordem, v.estoque
       FROM produto_variacoes v JOIN produtos p ON p.id = v.produto_id
      WHERE p.ativo = 1 AND v.estoque <= ?
     UNION ALL
     SELECT p.id, p.nome, p.slug, p.banda, p.imagem, NULL, 0, p.estoque
       FROM produtos p
      WHERE p.ativo = 1 AND p.estoque <= ? AND NOT EXISTS (SELECT 1 FROM produto_variacoes v WHERE v.produto_id = p.id)
     ORDER BY id, ordem`,
    [LIMITE_ESTOQUE_BAIXO, LIMITE_ESTOQUE_BAIXO]
  );
  const porProduto = new Map();
  for (const l of linhas) {
    if (!porProduto.has(l.id)) porProduto.set(l.id, { id: l.id, nome: l.nome, slug: l.slug, banda: l.banda, imagem: l.imagem, tamanhos: [], estoque: l.estoque });
    const item = porProduto.get(l.id);
    if (l.tamanho) item.tamanhos.push({ tamanho: l.tamanho, estoque: l.estoque });
    item.estoque = Math.min(item.estoque, l.estoque);
  }
  return [...porProduto.values()].sort((a, b) => a.estoque - b.estoque || a.nome.localeCompare(b.nome, 'pt-BR'));
}

router.get('/estoque-baixo', async (req, res) => res.json(await itensEstoqueBaixo()));

// ------------------------------------------------------------------ Imagens disponíveis
// Lista as imagens que já estão em public/img (o painel só escolhe entre elas; nada de endereços externos).
// Os caminhos vêm do próprio sistema de arquivos, não da requisição, e passam pela mesma regra do cadastro.
const PASTA_IMG = path.join(__dirname, '..', '..', 'public', 'img');
async function listarImagens(pasta, relativo = 'img') {
  const entradas = await fs.readdir(pasta, { withFileTypes: true });
  const lista = [];
  for (const e of entradas) {
    const caminho = `${relativo}/${e.name}`;
    if (e.isDirectory()) lista.push(...await listarImagens(path.join(pasta, e.name), caminho));
    else if (e.isFile() && IMAGEM_LOCAL.test(caminho)) lista.push(caminho);
  }
  return lista;
}

router.get('/imagens', async (req, res) => {
  const imagens = (await listarImagens(PASTA_IMG)).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  res.json(imagens.map(caminho => ({ caminho, pasta: caminho.split('/').slice(1, -1).join('/') })));
});

// ------------------------------------------------------------------ Envio de foto (CREATE de arquivo)
// POST /api/admin/imagens: o navegador manda o arquivo puro no corpo (Content-Type image/jpeg, png ou webp)
// e o nome original no cabeçalho X-Nome-Arquivo. O arquivo vai para public/img/enviadas/ e a resposta
// devolve o caminho, que o formulário coloca no campo de imagem do produto.
// Segurança: limite de 3 MB, só JPG/PNG/WebP conferidos pelos primeiros bytes do arquivo (não pela
// extensão, que o usuário pode trocar), nome gerado pelo servidor e nada de SVG (que pode conter script).
const PASTA_ENVIADAS = path.join(PASTA_IMG, 'enviadas');
const TIPOS_FOTO = ['image/jpeg', 'image/png', 'image/webp'];

function tipoPelosBytes(b) {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

router.post('/imagens', express.raw({ type: TIPOS_FOTO, limit: '3mb' }), async (req, res) => {
  const ext = Buffer.isBuffer(req.body) ? tipoPelosBytes(req.body) : null;
  if (!ext) return res.status(400).json({ erro: 'Envie uma foto JPG, PNG ou WebP de até 3 MB.' });

  // Nome legível a partir do arquivo original + carimbo de tempo, para nunca sobrescrever outra foto.
  let original = '';
  try { original = decodeURIComponent(req.get('X-Nome-Arquivo') || ''); } catch { original = ''; }
  const base = gerarSlug(original.replace(/\.[^.]*$/, '')).slice(0, 60) || 'foto';
  const nome = `${base}-${Date.now().toString(36)}.${ext}`;

  await fs.mkdir(PASTA_ENVIADAS, { recursive: true });
  await fs.writeFile(path.join(PASTA_ENVIADAS, nome), req.body, { flag: 'wx' });
  res.status(201).json({ mensagem: 'Foto enviada!', caminho: `img/enviadas/${nome}` });
});

// ------------------------------------------------------------------ Categorias (CRUD completo)
// READ: lista as categorias com a quantidade de produtos de cada uma (ativos e no total).
router.get('/categorias', async (req, res) => {
  const [linhas] = await db.query(
    `SELECT c.*, COUNT(p.id) AS produtos, COALESCE(SUM(p.ativo = 1), 0) AS ativos
       FROM categorias c LEFT JOIN produtos p ON p.categoria_id = c.id
      GROUP BY c.id ORDER BY c.ordem, c.nome`
  );
  res.json(linhas);
});

// Valida o formulário de categoria e devolve as colunas prontas para o INSERT/UPDATE.
function lerCategoria(body) {
  const c = {
    nome: texto(body.nome, 60),
    slug: gerarSlug(texto(body.slug, 60) || texto(body.nome, 60)).slice(0, 60),
    icone: texto(body.icone, 40) || 'bi-tag',
    imagem: texto(body.imagem, 255) || null,
    ordem: parseInt(body.ordem, 10) || 0
  };
  const erros = {};
  if (c.nome.length < 2) erros.nome = 'Informe o nome da categoria.';
  if (!c.slug) erros.slug = 'Informe o endereço (slug) da categoria.';
  // O ícone vira uma classe CSS do Bootstrap Icons: só letras minúsculas, números e hífen.
  if (!/^bi-[a-z0-9-]{1,36}$/.test(c.icone)) erros.icone = 'Use o nome de um ícone do Bootstrap Icons (ex.: bi-tag).';
  if (c.imagem && !IMAGEM_LOCAL.test(c.imagem)) erros.imagem = 'Use uma imagem da pasta img/ (ex.: img/fotos/cds-caixa.jpg).';
  return { c, erros };
}

// Endereço repetido viola a chave UNIQUE da coluna slug.
const erroSlugCategoria = res => res.status(409).json({ erro: 'Já existe uma categoria com esse endereço.', campos: { slug: 'Endereço já usado por outra categoria.' } });

// CREATE
router.post('/categorias', async (req, res) => {
  const { c, erros } = lerCategoria(req.body);
  if (Object.keys(erros).length) return res.status(400).json({ erro: 'Verifique os campos destacados.', campos: erros });
  try {
    const [r] = await db.query('INSERT INTO categorias SET ?', [c]);
    res.status(201).json({ mensagem: 'Categoria cadastrada!', id: r.insertId });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return erroSlugCategoria(res);
    throw err;
  }
});

// UPDATE
router.put('/categorias/:id', async (req, res) => {
  const { c, erros } = lerCategoria(req.body);
  if (Object.keys(erros).length) return res.status(400).json({ erro: 'Verifique os campos destacados.', campos: erros });
  try {
    const [r] = await db.query('UPDATE categorias SET ? WHERE id = ?', [c, parseInt(req.params.id, 10) || 0]);
    if (!r.affectedRows) return res.status(404).json({ erro: 'Categoria não encontrada.' });
    res.json({ mensagem: 'Categoria atualizada!' });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return erroSlugCategoria(res);
    throw err;
  }
});

// DELETE: só categorias sem produtos. Com produtos, a chave estrangeira impediria a exclusão,
// então a resposta explica o que fazer (mover os produtos para outra categoria antes).
router.delete('/categorias/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10) || 0;
  const [[{ total }]] = await db.query('SELECT COUNT(*) AS total FROM produtos WHERE categoria_id = ?', [id]);
  if (total) {
    return res.status(409).json({ erro: `Esta categoria tem ${total} ${total === 1 ? 'produto' : 'produtos'}. Mova-os para outra categoria antes de excluir.` });
  }
  const [r] = await db.query('DELETE FROM categorias WHERE id = ?', [id]);
  if (!r.affectedRows) return res.status(404).json({ erro: 'Categoria não encontrada.' });
  limparCachesPromocoes();
  res.json({ mensagem: 'Categoria excluída.' });
});

// ------------------------------------------------------------------ Produtos (CRUD completo)
// READ: lista todos os produtos, inclusive os desativados (a loja mostra só os ativos).
router.get('/produtos', async (req, res) => {
  const [linhas] = await db.query(
    `SELECT p.*, c.nome AS categoria_nome, c.slug AS categoria_slug
       FROM produtos p JOIN categorias c ON c.id = p.categoria_id
      ORDER BY p.ativo DESC, p.id DESC`
  );
  const formatados = await formatarLista(db, linhas);
  res.json(linhas.map((l, i) => ({
    ...formatados[i],
    categoriaId: l.categoria_id,
    precoPromocional: l.preco_promocional !== null ? Number(l.preco_promocional) : null,
    promocaoFimBruto: l.promocao_fim,
    ativo: !!l.ativo
  })));
});

// Lê e valida os campos do formulário de produto
// O formulário é validado antes de produzir os valores enviados ao INSERT ou UPDATE.
async function lerProduto(body) {
  // Converte o formulário para as colunas do banco e reúne erros por campo antes de gravar.
  const p = {
    nome: texto(body.nome, 140),
    banda: texto(body.banda, 80),
    categoria_id: parseInt(body.categoriaId, 10),
    descricao: texto(body.descricao, 3000),
    detalhes: texto(body.detalhes, 2000) || null,
    faixas: texto(body.faixas, 3000) || null,
    ano: body.ano ? parseInt(body.ano, 10) : null,
    preco: parseFloat(body.preco),
    preco_promocional: body.precoPromocional !== '' && body.precoPromocional !== null && body.precoPromocional !== undefined
      ? parseFloat(body.precoPromocional) : null,
    promocao_fim: body.promocaoFim ? new Date(body.promocaoFim) : null,
    estoque: parseInt(body.estoque, 10),
    tem_tamanhos: body.temTamanhos ? 1 : 0,
    edicao_limitada: body.edicaoLimitada ? 1 : 0,
    imagem: texto(body.imagem, 255),
    galeria: texto(body.galeria, 1000) || null,
    destaque: body.destaque ? 1 : 0,
    ativo: body.ativo === false ? 0 : 1
  };
  const erros = {};
  if (p.nome.length < 3) erros.nome = 'Informe o nome do produto.';
  if (!p.banda) erros.banda = 'Informe a banda (ou "Riff Store").';
  const [[cat]] = await db.query('SELECT id FROM categorias WHERE id = ?', [p.categoria_id || 0]);
  if (!cat) erros.categoriaId = 'Escolha a categoria.';
  if (p.descricao.length < 10) erros.descricao = 'Escreva uma descrição.';
  if (!(p.preco > 0)) erros.preco = 'Informe um preço maior que zero.';
  if (p.preco_promocional !== null) {
    if (!(p.preco_promocional > 0 && p.preco_promocional < p.preco)) erros.precoPromocional = 'O preço promocional deve ser menor que o preço normal.';
    if (!p.promocao_fim || Number.isNaN(p.promocao_fim.getTime())) erros.promocaoFim = 'Informe até quando vale a promoção.';
  } else {
    p.promocao_fim = null;
  }
  // Vestuário: o estoque é informado por tamanho, e o total do produto é a soma deles.
  const variacoes = [];
  if (p.tem_tamanhos) {
    const recebido = body.variacoes || {};
    TAMANHOS.forEach((tamanho, ordem) => {
      const estoque = parseInt(recebido[tamanho], 10);
      if (!(estoque >= 0)) erros[`estoque_${tamanho}`] = `Estoque do ${tamanho} inválido.`;
      variacoes.push({ tamanho, ordem, estoque });
    });
    p.estoque = variacoes.reduce((soma, v) => soma + (v.estoque || 0), 0);
  } else if (!(p.estoque >= 0)) {
    erros.estoque = 'Informe o estoque (0 ou mais).';
  }
  if (p.ano !== null && !(p.ano >= 1900 && p.ano <= 2100)) erros.ano = 'Ano inválido.';
  // A imagem principal e as da galeria precisam ser arquivos da pasta img/ do site.
  if (!p.imagem) erros.imagem = 'Informe o caminho da imagem.';
  else if (!IMAGEM_LOCAL.test(p.imagem)) erros.imagem = 'Use uma imagem da pasta img/ (ex.: img/fotos/produtos/camiseta.jpg).';
  if (p.galeria) {
    const fotos = p.galeria.split(',').map(f => f.trim()).filter(Boolean);
    if (fotos.some(f => !IMAGEM_LOCAL.test(f))) erros.galeria = 'Cada foto da galeria deve ser uma imagem da pasta img/, separadas por vírgula.';
    p.galeria = fotos.join(',') || null;
  }
  return { p, variacoes, erros };
}

// Grava os tamanhos do produto (ou remove-os, se ele deixou de ser vestuário).
// Itens de pedidos antigos mantêm o tamanho em texto; a ligação com a variação vira NULL.
async function salvarVariacoes(conn, produtoId, variacoes) {
  if (!variacoes.length) {
    await conn.query('DELETE FROM produto_variacoes WHERE produto_id = ?', [produtoId]);
    return;
  }
  await conn.query(
    `INSERT INTO produto_variacoes (produto_id, tamanho, ordem, estoque) VALUES ?
     ON DUPLICATE KEY UPDATE ordem = VALUES(ordem), estoque = VALUES(estoque)`,
    [variacoes.map(v => [produtoId, v.tamanho, v.ordem, v.estoque])]
  );
}

// Executa as gravações de produto e tamanhos numa transação: o total nunca fica diferente da soma.
async function emTransacao(acao) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const resultado = await acao(conn);
    await conn.commit();
    return resultado;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// CREATE: valida o formulário, gera o slug (endereço amigável) e grava produto + tamanhos juntos.
router.post('/produtos', async (req, res) => {
  const { p, variacoes, erros } = await lerProduto(req.body);
  if (Object.keys(erros).length) return res.status(400).json({ erro: 'Verifique os campos destacados.', campos: erros });

  // O slug precisa ser único: se outro produto já usa o mesmo, ganha um sufixo.
  let slug = gerarSlug(p.nome);
  const [[existe]] = await db.query('SELECT id FROM produtos WHERE slug = ?', [slug]);
  if (existe) slug = `${slug}-${Date.now().toString(36)}`;

  const id = await emTransacao(async conn => {
    // "SET ?" com um objeto: o mysql2 monta coluna = valor escapando cada valor.
    const [r] = await conn.query('INSERT INTO produtos SET ?', [{ ...p, slug }]);
    await salvarVariacoes(conn, r.insertId, variacoes);
    return r.insertId;
  });
  res.status(201).json({ mensagem: 'Produto cadastrado!', id });
});

// UPDATE: mesmas validações do cadastro; affectedRows = 0 significa que o id não existe (404).
router.put('/produtos/:id', async (req, res) => {
  const { p, variacoes, erros } = await lerProduto(req.body);
  if (Object.keys(erros).length) return res.status(400).json({ erro: 'Verifique os campos destacados.', campos: erros });
  const id = parseInt(req.params.id, 10);
  const encontrado = await emTransacao(async conn => {
    const [r] = await conn.query('UPDATE produtos SET ? WHERE id = ?', [p, id]);
    if (r.affectedRows) await salvarVariacoes(conn, id, variacoes);
    return r.affectedRows > 0;
  });
  if (!encontrado) return res.status(404).json({ erro: 'Produto não encontrado.' });
  res.json({ mensagem: 'Produto atualizado!' });
});

// UPDATE parcial (PATCH): ajuste rápido de estoque / destaque / ativo direto na tabela.
// Só os campos enviados entram no objeto "campos"; os demais continuam como estão.
router.patch('/produtos/:id', async (req, res) => {
  const campos = {};
  if (req.body.estoque !== undefined) {
    const e = parseInt(req.body.estoque, 10);
    if (!(e >= 0)) return res.status(400).json({ erro: 'Estoque inválido.' });
    const [[atual]] = await db.query('SELECT tem_tamanhos FROM produtos WHERE id = ?', [req.params.id]);
    if (atual && atual.tem_tamanhos) return res.status(400).json({ erro: 'Este produto tem estoque por tamanho. Ajuste cada tamanho.' });
    campos.estoque = e;
  }
  if (req.body.destaque !== undefined) campos.destaque = req.body.destaque ? 1 : 0;
  if (req.body.ativo !== undefined) campos.ativo = req.body.ativo ? 1 : 0;
  if (req.body.encerrarPromocao) { campos.preco_promocional = null; campos.promocao_fim = null; }
  if (!Object.keys(campos).length) return res.status(400).json({ erro: 'Nada para atualizar.' });
  const [r] = await db.query('UPDATE produtos SET ? WHERE id = ?', [campos, req.params.id]);
  if (!r.affectedRows) return res.status(404).json({ erro: 'Produto não encontrado.' });
  res.json({ mensagem: 'Produto atualizado!' });
});

// Ajuste rápido do estoque de um tamanho; o total do produto é recalculado na mesma transação.
router.patch('/produtos/:id/variacoes/:tamanho', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const tamanho = String(req.params.tamanho).toUpperCase();
  const estoque = parseInt(req.body.estoque, 10);
  if (!TAMANHOS.includes(tamanho)) return res.status(400).json({ erro: 'Tamanho inválido.' });
  if (!(estoque >= 0)) return res.status(400).json({ erro: 'Estoque inválido.' });

  const atualizado = await emTransacao(async conn => {
    // Mesma ordem de travas do pedido: primeiro o produto, depois os tamanhos.
    const [[produto]] = await conn.query('SELECT id FROM produtos WHERE id = ? AND tem_tamanhos = 1 FOR UPDATE', [id]);
    if (!produto) return false;
    const [r] = await conn.query('UPDATE produto_variacoes SET estoque = ? WHERE produto_id = ? AND tamanho = ?', [estoque, id, tamanho]);
    if (!r.affectedRows) return false;
    await conn.query(
      'UPDATE produtos SET estoque = (SELECT SUM(estoque) FROM produto_variacoes WHERE produto_id = ?) WHERE id = ?', [id, id]
    );
    return true;
  });
  if (!atualizado) return res.status(404).json({ erro: 'Tamanho não encontrado para este produto.' });
  res.json({ mensagem: `Estoque do tamanho ${tamanho} atualizado!` });
});

// DELETE: exclui o produto; se ele já foi vendido, apenas o desativa ("exclusão lógica") para manter
// o histórico dos pedidos. A chave estrangeira de itens_pedido impediria apagar um produto vendido.
router.delete('/produtos/:id', async (req, res) => {
  const [[vendido]] = await db.query('SELECT 1 AS ok FROM itens_pedido WHERE produto_id = ? LIMIT 1', [req.params.id]);
  if (vendido) {
    await db.query('UPDATE produtos SET ativo = 0 WHERE id = ?', [req.params.id]);
    return res.json({ mensagem: 'O produto já tem vendas, então foi desativado (sai da loja, mas fica no histórico).' });
  }
  const [r] = await db.query('DELETE FROM produtos WHERE id = ?', [req.params.id]);
  if (!r.affectedRows) return res.status(404).json({ erro: 'Produto não encontrado.' });
  res.json({ mensagem: 'Produto excluído.' });
});

// ------------------------------------------------------------------ Pedidos
router.get('/pedidos', async (req, res) => {
  const condicoes = [];
  const params = [];
  await expirarPagamentos(db);
  if (STATUS_FILTRO.includes(req.query.status)) { condicoes.push('status = ?'); params.push(req.query.status); }
  const [pedidos] = await db.query(
    `SELECT * FROM pedidos ${condicoes.length ? 'WHERE ' + condicoes.join(' AND ') : ''} ORDER BY criado_em DESC`, params
  );
  if (pedidos.length) {
    const [itens] = await db.query('SELECT * FROM itens_pedido WHERE pedido_id IN (?)', [pedidos.map(p => p.id)]);
    const historicos = await carregarHistoricos(db, pedidos.map(p => p.id));
    for (const p of pedidos) { p.itens = itens.filter(i => i.pedido_id === p.id); p.historico = historicos.get(p.id) || []; }
  }
  res.json(pedidos);
});

// O painel só pode enviar os estados previstos no fluxo de acompanhamento do pedido.
router.patch('/pedidos/:id', async (req, res) => {
  if (!STATUS.includes(req.body.status)) return res.status(400).json({ erro: 'Status inválido.' });
  // Mudança de status e registro no histórico na mesma transação; ao enviar, gera o rastreio simulado.
  const id = parseInt(req.params.id, 10) || 0;
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[atual]] = await conn.query('SELECT status FROM pedidos WHERE id = ? FOR UPDATE', [id]);
    if (!atual || atual.status === 'cancelado') { await conn.rollback(); return res.status(404).json({ erro: 'Pedido não encontrado ou cancelado.' }); }
    if (atual.status !== req.body.status) {
      await conn.query(
        `UPDATE pedidos SET status = ?, codigo_rastreio = COALESCE(codigo_rastreio, ?) WHERE id = ?`,
        [req.body.status, ['enviado', 'entregue'].includes(req.body.status) ? gerarCodigoRastreio(id) : null, id]
      );
      await registrarStatus(conn, id, req.body.status);
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
  res.json({ mensagem: 'Status do pedido atualizado!' });
});

// ------------------------------------------------------------------ Usuários
router.get('/usuarios', async (req, res) => {
  const [linhas] = await db.query(
    `SELECT u.id, u.nome, u.email, u.telefone, u.perfil, u.bloqueado, u.criado_em,
            COUNT(p.id) AS pedidos, COALESCE(SUM(p.total), 0) AS totalGasto
       FROM usuarios u LEFT JOIN pedidos p ON p.usuario_id = u.id
      GROUP BY u.id ORDER BY u.criado_em DESC`
  );
  res.json(linhas);
});

router.patch('/usuarios/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (id === req.session.usuario.id) return res.status(400).json({ erro: 'Você não pode bloquear a própria conta.' });
  const [r] = await db.query(
    `UPDATE usuarios SET bloqueado = ? WHERE id = ? AND perfil = 'cliente'`, [req.body.bloqueado ? 1 : 0, id]
  );
  if (!r.affectedRows) return res.status(404).json({ erro: 'Cliente não encontrado.' });
  res.json({ mensagem: req.body.bloqueado ? 'Conta bloqueada.' : 'Conta desbloqueada.' });
});

// ------------------------------------------------------------------ Avaliações
router.get('/avaliacoes', async (req, res) => {
  const [linhas] = await db.query(
    `SELECT a.id, a.nota, a.comentario, a.visivel, a.criado_em, u.nome AS cliente, p.nome AS produto, p.slug
       FROM avaliacoes a JOIN usuarios u ON u.id = a.usuario_id JOIN produtos p ON p.id = a.produto_id
      ORDER BY a.criado_em DESC`
  );
  res.json(linhas);
});

router.patch('/avaliacoes/:id', async (req, res) => {
  const [r] = await db.query('UPDATE avaliacoes SET visivel = ? WHERE id = ?', [req.body.visivel ? 1 : 0, req.params.id]);
  if (!r.affectedRows) return res.status(404).json({ erro: 'Avaliação não encontrada.' });
  res.json({ mensagem: req.body.visivel ? 'Avaliação visível na loja.' : 'Avaliação ocultada.' });
});

// ------------------------------------------------------------------ Mensagens
router.get('/mensagens', async (req, res) => {
  const [linhas] = await db.query('SELECT * FROM mensagens ORDER BY lida ASC, criado_em DESC');
  res.json(linhas);
});

router.patch('/mensagens/:id', async (req, res) => {
  const [r] = await db.query('UPDATE mensagens SET lida = ? WHERE id = ?', [req.body.lida ? 1 : 0, req.params.id]);
  if (!r.affectedRows) return res.status(404).json({ erro: 'Mensagem não encontrada.' });
  res.json({ mensagem: 'Mensagem atualizada.' });
});

router.delete('/mensagens/:id', async (req, res) => {
  const [r] = await db.query('DELETE FROM mensagens WHERE id = ?', [req.params.id]);
  if (!r.affectedRows) return res.status(404).json({ erro: 'Mensagem não encontrada.' });
  res.json({ mensagem: 'Mensagem excluída.' });
});

// ------------------------------------------------------------------ Cupons (CRUD completo)
// Mesmo padrão dos produtos: GET lista, POST cria, PUT edita, PATCH ativa/desativa e DELETE exclui.
const TIPOS_CUPOM = ['percentual', 'valor', 'frete_gratis'];

router.get('/cupons', async (req, res) => {
  const [linhas] = await db.query(
    `SELECT c.*, cat.nome AS categoria_nome,
            (SELECT COUNT(*) FROM cupons_uso u WHERE u.cupom_id = c.id) AS usos,
            (SELECT COALESCE(SUM(u.desconto), 0) FROM cupons_uso u WHERE u.cupom_id = c.id) AS total_desconto
       FROM cupons c LEFT JOIN categorias cat ON cat.id = c.categoria_id
      ORDER BY c.ativo DESC, c.criado_em DESC, c.id DESC`
  );
  res.json(linhas);
});

// Converte o formulário de cupom para as colunas do banco, reunindo os erros por campo.
async function lerCupom(body) {
  const inteiroOpcional = v => (v === '' || v === null || v === undefined ? null : parseInt(v, 10));
  const dataOpcional = v => (v ? new Date(v) : null);
  const c = {
    codigo: texto(body.codigo, 20).toUpperCase(),
    observacao: texto(body.observacao, 160) || null,
    tipo: texto(body.tipo, 20),
    valor: body.tipo === 'frete_gratis' ? 0 : parseFloat(body.valor),
    pedido_minimo: body.pedidoMinimo === '' || body.pedidoMinimo === undefined ? 0 : parseFloat(body.pedidoMinimo),
    categoria_id: inteiroOpcional(body.categoriaId),
    inicio: dataOpcional(body.inicio),
    fim: dataOpcional(body.fim),
    limite_total: inteiroOpcional(body.limiteTotal),
    limite_cliente: inteiroOpcional(body.limiteCliente),
    exige_newsletter: body.exigeNewsletter ? 1 : 0,
    ativo: body.ativo === false ? 0 : 1
  };
  const erros = {};
  if (!/^[A-Z0-9_-]{3,20}$/.test(c.codigo)) erros.codigo = 'Use de 3 a 20 letras, números, - ou _.';
  if (!TIPOS_CUPOM.includes(c.tipo)) erros.tipo = 'Escolha o tipo do cupom.';
  if (c.tipo === 'percentual' && !(c.valor > 0 && c.valor <= 100)) erros.valor = 'Informe um percentual entre 1 e 100.';
  if (c.tipo === 'valor' && !(c.valor > 0)) erros.valor = 'Informe um valor maior que zero.';
  if (!(c.pedido_minimo >= 0)) erros.pedidoMinimo = 'Informe 0 ou um valor positivo.';
  if (c.categoria_id !== null) {
    const [[cat]] = await db.query('SELECT id FROM categorias WHERE id = ?', [c.categoria_id || 0]);
    if (!cat) erros.categoriaId = 'Categoria inválida.';
  }
  if (c.inicio && Number.isNaN(c.inicio.getTime())) erros.inicio = 'Data inválida.';
  if (c.fim && Number.isNaN(c.fim.getTime())) erros.fim = 'Data inválida.';
  if (c.inicio && c.fim && !erros.inicio && !erros.fim && c.fim <= c.inicio) erros.fim = 'O fim deve ser depois do início.';
  if (c.limite_total !== null && !(c.limite_total >= 1)) erros.limiteTotal = 'Deixe em branco ou use 1 ou mais.';
  if (c.limite_cliente !== null && !(c.limite_cliente >= 1)) erros.limiteCliente = 'Deixe em branco ou use 1 ou mais.';
  return { c, erros };
}

// Código repetido viola a chave UNIQUE; a resposta destaca o campo no formulário.
function erroCodigoDuplicado(res) {
  return res.status(409).json({ erro: 'Já existe um cupom com esse código.', campos: { codigo: 'Código já cadastrado.' } });
}

router.post('/cupons', async (req, res) => {
  const { c, erros } = await lerCupom(req.body);
  if (Object.keys(erros).length) return res.status(400).json({ erro: 'Verifique os campos destacados.', campos: erros });
  try {
    const [r] = await db.query('INSERT INTO cupons SET ?', [c]);
    res.status(201).json({ mensagem: 'Cupom cadastrado!', id: r.insertId });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return erroCodigoDuplicado(res);
    throw err;
  }
});

router.put('/cupons/:id', async (req, res) => {
  const { c, erros } = await lerCupom(req.body);
  if (Object.keys(erros).length) return res.status(400).json({ erro: 'Verifique os campos destacados.', campos: erros });
  try {
    const [r] = await db.query('UPDATE cupons SET ? WHERE id = ?', [c, req.params.id]);
    if (!r.affectedRows) return res.status(404).json({ erro: 'Cupom não encontrado.' });
    res.json({ mensagem: 'Cupom atualizado!' });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return erroCodigoDuplicado(res);
    throw err;
  }
});

router.patch('/cupons/:id', async (req, res) => {
  const [r] = await db.query('UPDATE cupons SET ativo = ? WHERE id = ?', [req.body.ativo ? 1 : 0, req.params.id]);
  if (!r.affectedRows) return res.status(404).json({ erro: 'Cupom não encontrado.' });
  res.json({ mensagem: req.body.ativo ? 'Cupom ativado.' : 'Cupom desativado.' });
});

// Cupom já usado é apenas desativado, para manter o histórico dos pedidos.
router.delete('/cupons/:id', async (req, res) => {
  const [[usado]] = await db.query('SELECT 1 AS ok FROM cupons_uso WHERE cupom_id = ? LIMIT 1', [req.params.id]);
  if (usado) {
    await db.query('UPDATE cupons SET ativo = 0 WHERE id = ?', [req.params.id]);
    return res.json({ mensagem: 'O cupom já foi usado em pedidos, então foi desativado.' });
  }
  const [r] = await db.query('DELETE FROM cupons WHERE id = ?', [req.params.id]);
  if (!r.affectedRows) return res.status(404).json({ erro: 'Cupom não encontrado.' });
  res.json({ mensagem: 'Cupom excluído.' });
});

// ------------------------------------------------------------------ Anúncios da barra do topo (CRUD completo)
router.get('/anuncios', async (req, res) => {
  const [linhas] = await db.query('SELECT * FROM anuncios ORDER BY ativo DESC, ordem, id');
  res.json(linhas);
});

function lerAnuncio(body) {
  const a = {
    texto: texto(body.texto, 160),
    link: texto(body.link, 255) || null,
    icone: texto(body.icone, 30),
    ordem: parseInt(body.ordem, 10) || 0,
    inicio: body.inicio ? new Date(body.inicio) : null,
    fim: body.fim ? new Date(body.fim) : null,
    ativo: body.ativo === false ? 0 : 1
  };
  const erros = {};
  if (a.texto.length < 5) erros.texto = 'Escreva o texto do anúncio (pelo menos 5 caracteres).';
  if (a.link && !linkSeguro(a.link)) erros.link = 'Use uma página da loja (ex.: produtos.html?promocao=1), uma âncora (#...) ou um endereço https.';
  if (!ICONES_ANUNCIO.includes(a.icone)) erros.icone = 'Escolha um ícone da lista.';
  if (a.inicio && Number.isNaN(a.inicio.getTime())) erros.inicio = 'Data inválida.';
  if (a.fim && Number.isNaN(a.fim.getTime())) erros.fim = 'Data inválida.';
  if (a.inicio && a.fim && !erros.inicio && !erros.fim && a.fim <= a.inicio) erros.fim = 'O fim deve ser depois do início.';
  return { a, erros };
}

router.post('/anuncios', async (req, res) => {
  const { a, erros } = lerAnuncio(req.body);
  if (Object.keys(erros).length) return res.status(400).json({ erro: 'Verifique os campos destacados.', campos: erros });
  const [r] = await db.query('INSERT INTO anuncios SET ?', [a]);
  res.status(201).json({ mensagem: 'Anúncio cadastrado!', id: r.insertId });
});

router.put('/anuncios/:id', async (req, res) => {
  const { a, erros } = lerAnuncio(req.body);
  if (Object.keys(erros).length) return res.status(400).json({ erro: 'Verifique os campos destacados.', campos: erros });
  const [r] = await db.query('UPDATE anuncios SET ? WHERE id = ?', [a, req.params.id]);
  if (!r.affectedRows) return res.status(404).json({ erro: 'Anúncio não encontrado.' });
  res.json({ mensagem: 'Anúncio atualizado!' });
});

router.patch('/anuncios/:id', async (req, res) => {
  const [r] = await db.query('UPDATE anuncios SET ativo = ? WHERE id = ?', [req.body.ativo ? 1 : 0, req.params.id]);
  if (!r.affectedRows) return res.status(404).json({ erro: 'Anúncio não encontrado.' });
  res.json({ mensagem: req.body.ativo ? 'Anúncio ativado.' : 'Anúncio desativado.' });
});

router.delete('/anuncios/:id', async (req, res) => {
  const [r] = await db.query('DELETE FROM anuncios WHERE id = ?', [req.params.id]);
  if (!r.affectedRows) return res.status(404).json({ erro: 'Anúncio não encontrado.' });
  res.json({ mensagem: 'Anúncio excluído.' });
});

// ------------------------------------------------------------------ Promoções: campanhas, progressivo e kits
// Toda gravação limpa os caches de preço, para a loja refletir a mudança na hora.
function limparCachesPromocoes() { limparCacheCampanhas(); limparCachePromocoes(); }
const dataValida = d => d instanceof Date && !Number.isNaN(d.getTime());
const erroCampos = (res, erros) => res.status(400).json({ erro: 'Verifique os campos destacados.', campos: erros });

// Cria as rotas padrão (listar, criar, editar, ativar/desativar e excluir) de uma tabela de promoção.
// Assim campanhas, regras progressivas, kits e banners compartilham o mesmo CRUD sem repetir código.
// O nome da tabela vem só das chamadas abaixo (nunca da requisição), por isso pode entrar no SQL.
// ler(body) devolve { dados, erros }; depois(conn, id, body) grava dados relacionados (itens do kit).
function rotasPromocao(caminho, tabela, { listar, ler, depois, nome, feminino }) {
  const o = feminino ? 'a' : 'o';
  router.get(caminho, async (req, res) => res.json(await listar()));

  const gravar = async (req, res, id) => {
    const { dados, erros } = await ler(req.body, id);
    if (Object.keys(erros).length) return erroCampos(res, erros);
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      let alvo = id;
      if (id) {
        const [r] = await conn.query(`UPDATE ${tabela} SET ? WHERE id = ?`, [dados, id]);
        if (!r.affectedRows) { await conn.rollback(); return res.status(404).json({ erro: `${nome} não encontrad${o}.` }); }
      } else {
        const [r] = await conn.query(`INSERT INTO ${tabela} SET ?`, [dados]);
        alvo = r.insertId;
      }
      if (depois) await depois(conn, alvo, req.body);
      await conn.commit();
      limparCachesPromocoes();
      res.status(id ? 200 : 201).json({ mensagem: `${nome} salv${o}!`, id: alvo });
    } catch (err) {
      await conn.rollback();
      if (err.code === 'ER_DUP_ENTRY') return erroCampos(res, { slug: 'Já existe um cadastro com esse endereço.' });
      throw err;
    } finally {
      conn.release();
    }
  };
  router.post(caminho, (req, res) => gravar(req, res, null));
  router.put(`${caminho}/:id`, (req, res) => gravar(req, res, parseInt(req.params.id, 10) || 0));
  router.patch(`${caminho}/:id`, async (req, res) => {
    const [r] = await db.query(`UPDATE ${tabela} SET ativo = ? WHERE id = ?`, [req.body.ativo ? 1 : 0, req.params.id]);
    if (!r.affectedRows) return res.status(404).json({ erro: `${nome} não encontrad${o}.` });
    limparCachesPromocoes();
    res.json({ mensagem: req.body.ativo ? `${nome} ativad${o}.` : `${nome} desativad${o}.` });
  });
  router.delete(`${caminho}/:id`, async (req, res) => {
    const [r] = await db.query(`DELETE FROM ${tabela} WHERE id = ?`, [req.params.id]);
    if (!r.affectedRows) return res.status(404).json({ erro: `${nome} não encontrad${o}.` });
    limparCachesPromocoes();
    res.json({ mensagem: `${nome} excluíd${o}.` });
  });
}

async function categoriaExiste(id) {
  const [[c]] = await db.query('SELECT id FROM categorias WHERE id = ?', [id || 0]);
  return !!c;
}

rotasPromocao('/campanhas', 'campanhas', {
  nome: 'Campanha',
  feminino: true,
  listar: async () => (await db.query(
    `SELECT ca.*, c.nome AS categoria_nome,
            (ca.ativo = 1 AND ca.inicio <= NOW() AND ca.fim > NOW()) AS valendo
       FROM campanhas ca LEFT JOIN categorias c ON c.id = ca.categoria_id ORDER BY ca.inicio DESC`))[0],
  ler: async body => {
    const dados = {
      nome: texto(body.nome, 80),
      slug: gerarSlug(texto(body.slug, 80) || texto(body.nome, 80)),
      descricao: texto(body.descricao, 255) || null,
      alvo: texto(body.alvo, 20),
      categoria_id: body.alvo === 'categoria' ? parseInt(body.categoriaId, 10) || null : null,
      banda: body.alvo === 'banda' ? texto(body.banda, 80) || null : null,
      percentual: parseFloat(body.percentual),
      inicio: new Date(body.inicio),
      fim: new Date(body.fim),
      selo: texto(body.selo, 30) || null,
      banner: texto(body.banner, 255) || null,
      ativo: body.ativo === false ? 0 : 1
    };
    const erros = {};
    if (dados.nome.length < 3) erros.nome = 'Informe o nome da campanha.';
    if (!dados.slug) erros.slug = 'Informe o endereço da página.';
    if (!['todos', 'categoria', 'banda'].includes(dados.alvo)) erros.alvo = 'Escolha a quem a campanha se aplica.';
    if (dados.alvo === 'categoria' && !(await categoriaExiste(dados.categoria_id))) erros.categoriaId = 'Escolha a categoria.';
    if (dados.alvo === 'banda' && !dados.banda) erros.banda = 'Informe a banda.';
    if (!(dados.percentual > 0 && dados.percentual < 100)) erros.percentual = 'Use um percentual entre 1 e 99.';
    if (!dataValida(dados.inicio)) erros.inicio = 'Informe o início.';
    if (!dataValida(dados.fim)) erros.fim = 'Informe o fim.';
    else if (dataValida(dados.inicio) && dados.fim <= dados.inicio) erros.fim = 'O fim deve ser depois do início.';
    if (dados.banner && !IMAGEM_LOCAL.test(dados.banner)) erros.banner = 'Use uma imagem da pasta img/ (ex.: img/fotos/show-holofote.jpg).';
    return { dados, erros };
  }
});

rotasPromocao('/regras-progressivas', 'regras_progressivas', {
  nome: 'Regra',
  feminino: true,
  listar: async () => (await db.query(
    `SELECT r.*, c.nome AS categoria_nome FROM regras_progressivas r
       LEFT JOIN categorias c ON c.id = r.categoria_id ORDER BY c.nome, r.quantidade_minima`))[0],
  ler: async body => {
    const dados = {
      nome: texto(body.nome, 80),
      categoria_id: body.categoriaId ? parseInt(body.categoriaId, 10) : null,
      quantidade_minima: parseInt(body.quantidadeMinima, 10),
      percentual: parseFloat(body.percentual),
      ativo: body.ativo === false ? 0 : 1
    };
    const erros = {};
    if (dados.nome.length < 3) erros.nome = 'Informe o nome da regra.';
    if (dados.categoria_id !== null && !(await categoriaExiste(dados.categoria_id))) erros.categoriaId = 'Categoria inválida.';
    if (!(dados.quantidade_minima >= 2 && dados.quantidade_minima <= 50)) erros.quantidadeMinima = 'Use de 2 a 50 unidades.';
    if (!(dados.percentual > 0 && dados.percentual < 100)) erros.percentual = 'Use um percentual entre 1 e 99.';
    return { dados, erros };
  }
});

rotasPromocao('/kits', 'kits', {
  nome: 'Kit',
  listar: async () => {
    const [kits] = await db.query('SELECT * FROM kits ORDER BY ativo DESC, nome');
    const [itens] = kits.length
      ? await db.query(
        `SELECT ki.kit_id, ki.produto_id, ki.quantidade, p.nome, p.preco, p.imagem, p.ativo
           FROM kit_itens ki JOIN produtos p ON p.id = ki.produto_id WHERE ki.kit_id IN (?)`, [kits.map(k => k.id)])
      : [[]];
    return kits.map(k => ({ ...k, itens: itens.filter(i => i.kit_id === k.id) }));
  },
  ler: async body => {
    const dados = {
      nome: texto(body.nome, 80),
      slug: gerarSlug(texto(body.slug, 80) || texto(body.nome, 80)),
      descricao: texto(body.descricao, 255) || null,
      preco: parseFloat(body.preco),
      tipo: body.tipo === 'visual' ? 'visual' : 'kit',
      imagem: texto(body.imagem, 255) || null,
      ativo: body.ativo === false ? 0 : 1
    };
    const erros = {};
    if (dados.nome.length < 3) erros.nome = 'Informe o nome do kit.';
    if (dados.imagem && !IMAGEM_LOCAL.test(dados.imagem)) erros.imagem = 'Use uma imagem da pasta img/ (ex.: img/fotos/fa-metallica-show.jpg).';
    if (dados.tipo === 'visual' && !dados.imagem) erros.imagem = 'O visual precisa de uma foto.';
    if (!(dados.preco > 0)) erros.preco = 'Informe o preço do kit.';
    // Itens: pelo menos dois produtos diferentes, ativos e sem repetição.
    const itens = (Array.isArray(body.itens) ? body.itens : [])
      .map(i => ({ id: parseInt(i.id, 10), quantidade: parseInt(i.quantidade, 10) || 1 }))
      .filter(i => i.id > 0);
    const ids = [...new Set(itens.map(i => i.id))];
    const [ativos] = ids.length ? await db.query('SELECT id, preco FROM produtos WHERE id IN (?) AND ativo = 1', [ids]) : [[]];
    if (ids.length < 2 || ids.length !== itens.length || ativos.length !== ids.length || itens.some(i => !(i.quantidade >= 1 && i.quantidade <= 10))) {
      erros.itens = 'Escolha pelo menos dois produtos ativos diferentes (de 1 a 10 unidades cada).';
    } else {
      // O kit precisa custar menos que os itens pelo preço normal; senão não há desconto.
      const normal = itens.reduce((s, i) => s + Number(ativos.find(a => a.id === i.id).preco) * i.quantidade, 0);
      if (dados.preco >= normal) erros.preco = `O kit deve custar menos que os itens separados (R$ ${normal.toFixed(2).replace('.', ',')}).`;
    }
    return { dados, erros };
  },
  depois: async (conn, kitId, body) => {
    await conn.query('DELETE FROM kit_itens WHERE kit_id = ?', [kitId]);
    const itens = body.itens.map(i => [kitId, parseInt(i.id, 10), parseInt(i.quantidade, 10) || 1]);
    await conn.query('INSERT INTO kit_itens (kit_id, produto_id, quantidade) VALUES ?', [itens]);
  }
});

// Banners do carrossel da página inicial
rotasPromocao('/banners', 'banners', {
  nome: 'Banner',
  listar: async () => (await db.query(
    `SELECT b.*, ca.nome AS campanha_nome,
            (b.ativo = 1 AND (b.inicio IS NULL OR b.inicio <= NOW()) AND (b.fim IS NULL OR b.fim > NOW())
              AND (b.campanha_id IS NULL OR (ca.ativo = 1 AND ca.inicio <= NOW() AND ca.fim > NOW()))) AS no_ar
       FROM banners b LEFT JOIN campanhas ca ON ca.id = b.campanha_id ORDER BY b.ordem, b.id`))[0],
  ler: async body => {
    const opcional = (v, max) => texto(v, max) || null;
    const dados = {
      kicker: opcional(body.kicker, 60), titulo: texto(body.titulo, 120), subtitulo: opcional(body.subtitulo, 255),
      imagem: texto(body.imagem, 255), imagem_alt: opcional(body.imagemAlt, 160),
      imagem_lateral: opcional(body.imagemLateral, 255),
      cta_texto: opcional(body.ctaTexto, 40), cta_link: opcional(body.ctaLink, 255),
      cta2_texto: opcional(body.cta2Texto, 40), cta2_link: opcional(body.cta2Link, 255),
      decoracao: ['nenhuma', 'disco', 'oferta', 'campanha'].includes(body.decoracao) ? body.decoracao : 'nenhuma',
      campanha_id: body.campanhaId ? parseInt(body.campanhaId, 10) : null,
      ordem: parseInt(body.ordem, 10) || 0,
      inicio: body.inicio ? new Date(body.inicio) : null,
      fim: body.fim ? new Date(body.fim) : null,
      ativo: body.ativo === false ? 0 : 1
    };
    const erros = {};
    if (dados.titulo.length < 3) erros.titulo = 'Informe o título.';
    if (!IMAGEM_LOCAL.test(dados.imagem)) erros.imagem = 'Use uma imagem da pasta img/ (ex.: img/fotos/show-holofote.jpg).';
    if (dados.imagem_lateral && !IMAGEM_LOCAL.test(dados.imagem_lateral)) erros.imagemLateral = 'Use uma imagem da pasta img/ (ex.: img/fotos/banner-slipknot-produtos.webp).';
    if (dados.cta_link && !linkSeguro(dados.cta_link)) erros.ctaLink = 'Use uma página da loja, uma âncora ou um endereço https.';
    if (dados.cta2_link && !linkSeguro(dados.cta2_link)) erros.cta2Link = 'Use uma página da loja, uma âncora ou um endereço https.';
    if (dados.cta_texto && !dados.cta_link) erros.ctaLink = 'Informe o link do botão.';
    if (dados.cta2_texto && !dados.cta2_link) erros.cta2Link = 'Informe o link do botão.';
    if (dados.campanha_id) {
      const [[c]] = await db.query('SELECT id FROM campanhas WHERE id = ?', [dados.campanha_id]);
      if (!c) erros.campanhaId = 'Campanha inválida.';
    }
    if (dados.decoracao === 'campanha' && !dados.campanha_id) erros.campanhaId = 'A contagem da campanha precisa de uma campanha ligada ao banner.';
    if (dados.inicio && !dataValida(dados.inicio)) erros.inicio = 'Data inválida.';
    if (dados.fim && !dataValida(dados.fim)) erros.fim = 'Data inválida.';
    if (dados.inicio && dados.fim && dataValida(dados.inicio) && dataValida(dados.fim) && dados.fim <= dados.inicio) erros.fim = 'O fim deve ser depois do início.';
    return { dados, erros };
  }
});

// ------------------------------------------------------------------ Avise-me
// Pedidos de aviso com o estoque atual do produto ou do tamanho: "pode avisar" quando há estoque.
router.get('/avise-me', async (req, res) => {
  const [linhas] = await db.query(
    `SELECT a.id, a.tamanho, a.email, a.criado_em, a.notificado_em, p.id AS produto_id, p.nome, p.slug, p.imagem,
            CASE WHEN a.tamanho = '' THEN p.estoque ELSE COALESCE(v.estoque, 0) END AS estoque_atual
       FROM avise_me a
       JOIN produtos p ON p.id = a.produto_id
       LEFT JOIN produto_variacoes v ON v.produto_id = a.produto_id AND v.tamanho = a.tamanho
      ORDER BY (a.notificado_em IS NULL) DESC, estoque_atual > 0 DESC, a.criado_em DESC`
  );
  res.json(linhas);
});

// Marca como avisado (o envio do e-mail é simulado).
router.patch('/avise-me/:id', async (req, res) => {
  const [r] = await db.query(
    `UPDATE avise_me SET notificado_em = ${req.body.notificado ? 'NOW()' : 'NULL'} WHERE id = ?`, [req.params.id]
  );
  if (!r.affectedRows) return res.status(404).json({ erro: 'Pedido de aviso não encontrado.' });
  res.json({ mensagem: req.body.notificado ? 'Marcado como avisado (e-mail simulado).' : 'Aviso voltou para pendente.' });
});

router.delete('/avise-me/:id', async (req, res) => {
  const [r] = await db.query('DELETE FROM avise_me WHERE id = ?', [req.params.id]);
  if (!r.affectedRows) return res.status(404).json({ erro: 'Pedido de aviso não encontrado.' });
  res.json({ mensagem: 'Pedido de aviso excluído.' });
});

// ------------------------------------------------------------------ Configurações
const CHAVES_CONFIG = ['email', 'telefone', 'whatsapp', 'endereco', 'horario', 'instagram', 'facebook', 'youtube'];

// Limites aceitos para as regras de preço: [mínimo, máximo, inteiro?]
const LIMITES_REGRAS = {
  frete_gratis_minimo: [0, 10000, false],
  desconto_pix: [0, 50, false],
  parcelas_max: [1, 24, true],
  parcelas_sem_juros: [1, 24, true],
  parcela_minima: [0, 1000, false],
  juros_mensal: [0, 20, false],
  cashback_percentual: [0, 30, false]
};

router.put('/configuracoes', async (req, res) => {
  // Regras de preço: números dentro de limites razoáveis, conferidos antes de gravar qualquer valor.
  const regras = {};
  const erros = {};
  // Contatos e redes aparecem em links do rodapé e da página de contato para todos os visitantes:
  // só endereços https entram nas redes sociais (javascript: executaria código ao clicar).
  const contato = campo => texto(req.body[campo], 255);
  for (const rede of ['instagram', 'facebook', 'youtube']) {
    if (req.body[rede] !== undefined && contato(rede) && !/^https:\/\/[^\s"'<>]+$/.test(contato(rede))) erros[rede] = 'Use um endereço que comece com https://';
  }
  if (req.body.email !== undefined && contato('email') && !emailValido(contato('email'))) erros.email = 'Informe um e-mail válido.';
  for (const tel of ['telefone', 'whatsapp']) {
    if (req.body[tel] !== undefined && contato(tel) && !telefoneValido(contato(tel))) erros[tel] = 'Informe um telefone com DDD.';
  }
  for (const [chave, [min, max, inteiro]] of Object.entries(LIMITES_REGRAS)) {
    if (req.body[chave] === undefined) continue;
    const n = Number(String(req.body[chave]).replace(',', '.'));
    if (String(req.body[chave]).trim() === '' || !Number.isFinite(n) || n < min || n > max || (inteiro && !Number.isInteger(n))) {
      erros[chave] = `Informe ${inteiro ? 'um número inteiro' : 'um número'} entre ${min} e ${max}.`;
    } else {
      regras[chave] = n;
    }
  }
  if (regras.parcelas_sem_juros !== undefined && regras.parcelas_max !== undefined && regras.parcelas_sem_juros > regras.parcelas_max) {
    erros.parcelas_sem_juros = 'Não pode passar do número máximo de parcelas.';
  }
  if (Object.keys(erros).length) return res.status(400).json({ erro: 'Verifique os campos destacados.', campos: erros });

  const pares = [
    ...CHAVES_CONFIG.filter(c => req.body[c] !== undefined).map(c => [c, texto(req.body[c], 255)]),
    ...Object.entries(regras).map(([c, v]) => [c, String(v)])
  ];
  for (const [chave, valor] of pares) {
    await db.query('INSERT INTO configuracoes (chave, valor) VALUES (?, ?) ON DUPLICATE KEY UPDATE valor = VALUES(valor)', [chave, valor]);
  }
  limparCacheRegras();
  res.json({ mensagem: 'Configurações salvas!' });
});

module.exports = router;
