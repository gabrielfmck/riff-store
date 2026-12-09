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
const bcrypt = require('bcryptjs');
const { texto, gerarSlug, linkSeguro, emailValido, telefoneValido, validarEndereco, ICONES_ANUNCIO } = require('../utils/validacao');
const { cpfValido, formatarCpf } = require('../utils/pagamentos');
const { enviarCsv } = require('../utils/csv');
const { cancelarPedido, ErroCancelamento, STATUS_CANCELAVEIS } = require('../utils/cancelamento');
const { TAMANHOS, formatarLista, limparCacheCampanhas, limparCacheVendas } = require('../utils/catalogo');
const { limparCachePromocoes } = require('../utils/promocoes');
const { limparCacheRegras } = require('../utils/regras');
const { expirarPagamentos } = require('../utils/pagamentos');
const { registrarStatus, gerarCodigoRastreio, carregarHistoricos } = require('../utils/historico');
const { exigirAdmin } = require('../middlewares/autenticacao');
const { registrarAlteracoes, RECURSOS } = require('../utils/registro');

const router = express.Router();
router.use(exigirAdmin);
// Toda alteração feita pelo painel entra no histórico (aba "Histórico"), sem cada rota precisar registrar.
router.use(registrarAlteracoes);
router.use(require('./relatorios'));

// GET /api/admin/registros?recurso=&busca=&pagina= -> histórico de alterações, 30 por página, do mais novo
// para o mais antigo. Paginado no servidor, porque a tabela cresce a cada clique no painel.
const POR_PAGINA_REGISTROS = 30;
router.get('/registros', async (req, res) => {
  const condicoes = [];
  const params = [];
  if (Object.hasOwn(RECURSOS, req.query.recurso)) { condicoes.push('recurso = ?'); params.push(req.query.recurso); }
  const busca = texto(req.query.busca, 80);
  if (busca) {
    const termo = `%${busca.replace(/[\\%_]/g, '\\$&')}%`;
    condicoes.push('(item LIKE ? OR usuario_nome LIKE ? OR detalhe LIKE ? OR acao LIKE ?)');
    params.push(termo, termo, termo, termo);
  }
  const where = condicoes.length ? 'WHERE ' + condicoes.join(' AND ') : '';
  const [[{ total }]] = await db.query(`SELECT COUNT(*) AS total FROM registros ${where}`, params);
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA_REGISTROS));
  const pagina = Math.min(Math.max(parseInt(req.query.pagina, 10) || 1, 1), paginas);
  const [registros] = await db.query(
    `SELECT * FROM registros ${where} ORDER BY criado_em DESC, id DESC LIMIT ? OFFSET ?`,
    [...params, POR_PAGINA_REGISTROS, (pagina - 1) * POR_PAGINA_REGISTROS]
  );
  res.json({ registros, total, pagina, paginas, porPagina: POR_PAGINA_REGISTROS, recursos: RECURSOS });
});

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
    imagem: texto(body.imagem, 255) || null
    // A ordem não vem do formulário: muda pelas setas da tabela (PUT /categorias/ordem).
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
    // Categoria nova entra no fim do menu.
    const [[{ ultima }]] = await db.query('SELECT COALESCE(MAX(ordem), 0) AS ultima FROM categorias');
    const [r] = await db.query('INSERT INTO categorias SET ?', [{ ...c, ordem: ultima + 1 }]);
    res.status(201).json({ mensagem: 'Categoria cadastrada!', id: r.insertId });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return erroSlugCategoria(res);
    throw err;
  }
});

// PUT /api/admin/categorias/ordem { ids: [3, 1, 2, ...] } -> grava a ordem do menu numa transação:
// a primeira categoria da lista recebe ordem 1, a segunda 2, e assim por diante.
// A lista precisa ter exatamente as categorias existentes, sem faltar nem repetir.
router.put('/categorias/ordem', async (req, res) => {
  const ids = (Array.isArray(req.body.ids) ? req.body.ids : []).map(n => parseInt(n, 10));
  const [existentes] = await db.query('SELECT id FROM categorias');
  const validos = new Set(existentes.map(c => c.id));
  if (ids.length !== validos.size || new Set(ids).size !== ids.length || !ids.every(id => validos.has(id))) {
    return res.status(400).json({ erro: 'A lista de categorias está desatualizada. Recarregue a página e tente de novo.' });
  }
  await emTransacao(async conn => {
    for (const [i, id] of ids.entries()) await conn.query('UPDATE categorias SET ordem = ? WHERE id = ?', [i + 1, id]);
  });
  res.json({ mensagem: 'Ordem das categorias salva.' });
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

// POST /api/admin/produtos/:id/duplicar -> cria uma cópia para servir de ponto de partida
// (ex.: o mesmo pôster de outra banda). A cópia nasce INATIVA, com estoque zero (nos tamanhos também),
// sem promoção e sem destaque: nada aparece na loja nem é vendido antes de o produto ser revisado.
router.post('/produtos/:id/duplicar', async (req, res) => {
  const [[o]] = await db.query('SELECT * FROM produtos WHERE id = ?', [req.params.id]);
  if (!o) return res.status(404).json({ erro: 'Produto não encontrado.' });
  const nome = `${o.nome} (cópia)`.slice(0, 140);
  const slug = `${gerarSlug(nome)}-${Date.now().toString(36)}`.slice(0, 160);
  const id = await emTransacao(async conn => {
    const [r] = await conn.query('INSERT INTO produtos SET ?', [{
      categoria_id: o.categoria_id, nome, slug, banda: o.banda, descricao: o.descricao, detalhes: o.detalhes,
      faixas: o.faixas, ano: o.ano, preco: o.preco, estoque: 0, tem_tamanhos: o.tem_tamanhos,
      imagem: o.imagem, galeria: o.galeria, edicao_limitada: o.edicao_limitada, destaque: 0, ativo: 0
    }]);
    // Os mesmos tamanhos, todos com estoque zero.
    const [tamanhos] = await conn.query('SELECT tamanho, ordem FROM produto_variacoes WHERE produto_id = ?', [o.id]);
    await salvarVariacoes(conn, r.insertId, tamanhos.map(t => ({ tamanho: t.tamanho, ordem: t.ordem, estoque: 0 })));
    return r.insertId;
  });
  res.status(201).json({ mensagem: 'Cópia criada (inativa e sem estoque). Revise e ative quando estiver pronta.', id });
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
// GET /api/admin/pedidos?status=&busca=&pagina= -> uma página da lista, com o total para a paginação.
// Pedidos é a lista que mais cresce, por isso o filtro e a paginação ficam no SQL (LIMIT/OFFSET),
// e o navegador recebe só os 20 pedidos da página, com itens e histórico.
const POR_PAGINA_PEDIDOS = 20;
router.get('/pedidos', async (req, res) => {
  const condicoes = [];
  const params = [];
  await expirarPagamentos(db);
  if (STATUS_FILTRO.includes(req.query.status)) { condicoes.push('status = ?'); params.push(req.query.status); }
  // Busca pelo número ("47", "#0047") ou por parte do nome ou do e-mail do cliente.
  const busca = texto(req.query.busca, 80);
  if (busca) {
    const numero = /^#?\d+$/.test(busca) ? parseInt(busca.replace('#', ''), 10) : null;
    const termo = `%${busca.replace(/[\\%_]/g, '\\$&')}%`;
    condicoes.push(`(id = ? OR nome_cliente LIKE ? OR email LIKE ?)`);
    params.push(numero || 0, termo, termo);
  }
  const where = condicoes.length ? 'WHERE ' + condicoes.join(' AND ') : '';
  const [[{ total }]] = await db.query(`SELECT COUNT(*) AS total FROM pedidos ${where}`, params);
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA_PEDIDOS));
  const pagina = Math.min(Math.max(parseInt(req.query.pagina, 10) || 1, 1), paginas);
  const [pedidos] = await db.query(
    `SELECT * FROM pedidos ${where} ORDER BY criado_em DESC, id DESC LIMIT ? OFFSET ?`,
    [...params, POR_PAGINA_PEDIDOS, (pagina - 1) * POR_PAGINA_PEDIDOS]
  );
  if (pedidos.length) {
    const [itens] = await db.query('SELECT * FROM itens_pedido WHERE pedido_id IN (?)', [pedidos.map(p => p.id)]);
    const historicos = await carregarHistoricos(db, pedidos.map(p => p.id));
    for (const p of pedidos) { p.itens = itens.filter(i => i.pedido_id === p.id); p.historico = historicos.get(p.id) || []; }
  }
  res.json({ pedidos, total, pagina, paginas, porPagina: POR_PAGINA_PEDIDOS });
});

// ------------------------------------------------------------------ Ações em lote
// POST /api/admin/lote { recurso, acao, ids } -> aplica a mesma ação a vários registros de uma vez,
// numa transação só (ou vale para todos, ou para nenhum). As regras são as mesmas das rotas individuais:
// produto com vendas não é apagado, só desativado.
const ACOES_LOTE = {
  produtos: {
    ativar: (conn, ids) => conn.query('UPDATE produtos SET ativo = 1 WHERE id IN (?)', [ids]),
    desativar: (conn, ids) => conn.query('UPDATE produtos SET ativo = 0 WHERE id IN (?)', [ids]),
    excluir: async (conn, ids) => {
      const [vendidos] = await conn.query('SELECT DISTINCT produto_id FROM itens_pedido WHERE produto_id IN (?)', [ids]);
      const comVendas = vendidos.map(v => v.produto_id);
      const semVendas = ids.filter(id => !comVendas.includes(id));
      if (comVendas.length) await conn.query('UPDATE produtos SET ativo = 0 WHERE id IN (?)', [comVendas]);
      if (semVendas.length) await conn.query('DELETE FROM produtos WHERE id IN (?)', [semVendas]);
      return { desativados: comVendas.length };
    }
  },
  avaliacoes: {
    mostrar: (conn, ids) => conn.query('UPDATE avaliacoes SET visivel = 1 WHERE id IN (?)', [ids]),
    ocultar: (conn, ids) => conn.query('UPDATE avaliacoes SET visivel = 0 WHERE id IN (?)', [ids]),
    excluir: (conn, ids) => conn.query('DELETE FROM avaliacoes WHERE id IN (?)', [ids])
  },
  mensagens: {
    lida: (conn, ids) => conn.query('UPDATE mensagens SET lida = 1 WHERE id IN (?)', [ids]),
    nao_lida: (conn, ids) => conn.query('UPDATE mensagens SET lida = 0 WHERE id IN (?)', [ids]),
    excluir: (conn, ids) => conn.query('DELETE FROM mensagens WHERE id IN (?)', [ids])
  }
};
router.post('/lote', async (req, res) => {
  const acoes = ACOES_LOTE[req.body.recurso];
  const acao = acoes && Object.hasOwn(acoes, req.body.acao) ? acoes[req.body.acao] : null;
  if (!acao) return res.status(400).json({ erro: 'Ação em lote inválida.' });
  // Só números inteiros positivos, sem repetição, até 200 de uma vez.
  const ids = [...new Set((Array.isArray(req.body.ids) ? req.body.ids : []).map(n => parseInt(n, 10)).filter(n => n > 0))];
  if (!ids.length) return res.status(400).json({ erro: 'Selecione pelo menos um item.' });
  if (ids.length > 200) return res.status(400).json({ erro: 'Selecione no máximo 200 itens por vez.' });
  const resultado = (await emTransacao(conn => acao(conn, ids))) || {};
  const qtd = `${ids.length} ${ids.length === 1 ? 'item' : 'itens'}`;
  res.json({
    mensagem: resultado.desativados
      ? `Pronto: ${qtd}. ${resultado.desativados} ${resultado.desativados === 1 ? 'produto tinha vendas e foi desativado' : 'produtos tinham vendas e foram desativados'} em vez de excluídos.`
      : `Pronto: ação aplicada a ${qtd}.`
  });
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

// POST /api/admin/pedidos/:id/cancelar -> a loja cancela um pedido ainda não enviado (falta de estoque,
// pedido de teste, pedido do cliente por telefone...). Usa a mesma função do cancelamento pelo cliente:
// os itens voltam ao estoque, o cupom é liberado, o cashback é desfeito e o valor pago é estornado.
router.post('/pedidos/:id/cancelar', async (req, res) => {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const { estornado } = await cancelarPedido(conn, parseInt(req.params.id, 10) || 0, null);
    await conn.commit();
    limparCacheVendas();
    res.json({
      mensagem: estornado
        ? 'Pedido cancelado. O valor pago será estornado ao cliente (simulação) e os itens voltaram ao estoque.'
        : 'Pedido cancelado. Nada foi cobrado e os itens voltaram ao estoque.'
    });
  } catch (err) {
    await conn.rollback();
    if (err instanceof ErroCancelamento) return res.status(err.status).json({ erro: err.message });
    throw err;
  } finally {
    conn.release();
  }
});

// PUT /api/admin/pedidos/:id/entrega -> corrige o endereço de entrega (e o telefone) antes do envio.
// O frete já cobrado não muda: a correção é para erros de digitação, não para trocar de cidade.
router.put('/pedidos/:id/entrega', async (req, res) => {
  const { dados: d, erros } = validarEndereco(req.body);
  const telefone = texto(req.body.telefone, 20);
  if (!telefoneValido(telefone)) erros.telefone = 'Informe um telefone com DDD.';
  if (Object.keys(erros).length) return res.status(400).json({ erro: 'Verifique os campos destacados.', campos: erros });
  const [r] = await db.query(
    `UPDATE pedidos SET cep = ?, endereco = ?, numero = ?, complemento = ?, bairro = ?, cidade = ?, uf = ?, telefone = ?
      WHERE id = ? AND status IN (?)`,
    [d.cep, d.endereco, d.numero, d.complemento || null, d.bairro, d.cidade, d.uf, telefone, req.params.id, STATUS_CANCELAVEIS]
  );
  if (!r.affectedRows) return res.status(409).json({ erro: 'Só dá para alterar a entrega de pedidos que ainda não foram enviados.' });
  res.json({ mensagem: 'Endereço de entrega atualizado.' });
});

// ------------------------------------------------------------------ Usuários
router.get('/usuarios', async (req, res) => {
  const [linhas] = await db.query(
    `SELECT u.id, u.nome, u.email, u.telefone, u.cpf, u.perfil, u.bloqueado, u.criado_em,
            COUNT(p.id) AS pedidos, COALESCE(SUM(p.total), 0) AS totalGasto
       FROM usuarios u LEFT JOIN pedidos p ON p.usuario_id = u.id
      GROUP BY u.id ORDER BY u.criado_em DESC`
  );
  res.json(linhas);
});

// Valida o formulário de usuário do painel. A senha é obrigatória só ao criar; na edição,
// deixá-la em branco mantém a atual. As regras são as mesmas do cadastro feito pelo cliente.
function validarUsuario(body, criando) {
  const d = {
    nome: texto(body.nome, 120),
    email: texto(body.email, 160).toLowerCase(),
    telefone: texto(body.telefone, 20),
    cpf: texto(body.cpf, 14),
    perfil: body.perfil === 'admin' ? 'admin' : 'cliente',
    senha: String(body.senha || '')
  };
  const erros = {};
  if (d.nome.length < 3) erros.nome = 'Informe o nome completo.';
  if (!emailValido(d.email)) erros.email = 'Informe um e-mail válido.';
  if (d.telefone && !telefoneValido(d.telefone)) erros.telefone = 'Informe um telefone com DDD.';
  if (d.cpf && !cpfValido(d.cpf)) erros.cpf = 'Informe um CPF válido.';
  if ((criando || d.senha) && d.senha.length < 6) erros.senha = 'A senha deve ter pelo menos 6 caracteres.';
  return { d, erros };
}

// POST /api/admin/usuarios -> cria uma conta (cliente ou administrador) já com senha definida.
router.post('/usuarios', async (req, res) => {
  const { d, erros } = validarUsuario(req.body, true);
  if (Object.keys(erros).length) return res.status(400).json({ erro: 'Verifique os campos destacados.', campos: erros });
  const [[existe]] = await db.query('SELECT id FROM usuarios WHERE email = ?', [d.email]);
  if (existe) return res.status(409).json({ erro: 'Este e-mail já está cadastrado.', campos: { email: 'E-mail já cadastrado.' } });
  // Só o hash da senha é gravado, como no cadastro do site.
  const [r] = await db.query(
    'INSERT INTO usuarios (nome, email, senha_hash, telefone, cpf, perfil) VALUES (?, ?, ?, ?, ?, ?)',
    [d.nome, d.email, await bcrypt.hash(d.senha, 10), d.telefone || null, d.cpf ? formatarCpf(d.cpf) : null, d.perfil]
  );
  res.status(201).json({ mensagem: d.perfil === 'admin' ? 'Administrador cadastrado.' : 'Cliente cadastrado.', id: r.insertId });
});

// PUT /api/admin/usuarios/:id -> edita nome, e-mail, telefone, CPF, perfil e (se preenchida) a senha.
// O administrador não pode tirar o próprio perfil de admin, para não perder o acesso ao painel.
router.put('/usuarios/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const { d, erros } = validarUsuario(req.body, false);
  if (id === req.session.usuario.id && d.perfil !== 'admin') erros.perfil = 'Você não pode tirar o próprio acesso de administrador.';
  if (Object.keys(erros).length) return res.status(400).json({ erro: 'Verifique os campos destacados.', campos: erros });
  const [[existe]] = await db.query('SELECT id FROM usuarios WHERE email = ? AND id <> ?', [d.email, id]);
  if (existe) return res.status(409).json({ erro: 'Este e-mail já está cadastrado.', campos: { email: 'E-mail já usado por outra conta.' } });
  const [r] = await db.query(
    'UPDATE usuarios SET nome = ?, email = ?, telefone = ?, cpf = ?, perfil = ? WHERE id = ?',
    [d.nome, d.email, d.telefone || null, d.cpf ? formatarCpf(d.cpf) : null, d.perfil, id]
  );
  if (!r.affectedRows) return res.status(404).json({ erro: 'Usuário não encontrado.' });
  if (d.senha) {
    // Senha nova invalida um link de recuperação que ainda esteja pendente.
    await db.query('UPDATE usuarios SET senha_hash = ?, token_recuperacao = NULL, token_expira = NULL WHERE id = ?', [await bcrypt.hash(d.senha, 10), id]);
  }
  res.json({ mensagem: d.senha ? 'Dados e senha atualizados.' : 'Dados atualizados.' });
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

// DELETE /api/admin/usuarios/:id -> exclui a conta de um cliente.
// Mesma regra dos produtos e cupons: quem já fez pedidos só é bloqueado, porque os pedidos guardam o
// histórico de vendas (e a chave estrangeira impede apagar o usuário). Administradores não são excluídos.
// Endereços, carrinho, favoritos e cashback saem junto (ON DELETE CASCADE); avise-me e uso de cupons
// ficam sem dono (ON DELETE SET NULL); as avaliações são apagadas aqui, na mesma transação.
router.delete('/usuarios/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (id === req.session.usuario.id) return res.status(400).json({ erro: 'Você não pode excluir a própria conta.' });
  const [[u]] = await db.query(
    'SELECT u.perfil, (SELECT COUNT(*) FROM pedidos p WHERE p.usuario_id = u.id) AS pedidos FROM usuarios u WHERE u.id = ?', [id]
  );
  if (!u) return res.status(404).json({ erro: 'Cliente não encontrado.' });
  if (u.perfil !== 'cliente') return res.status(400).json({ erro: 'Contas de administrador não podem ser excluídas pelo painel.' });
  if (u.pedidos > 0) {
    await db.query('UPDATE usuarios SET bloqueado = 1 WHERE id = ?', [id]);
    return res.json({ mensagem: 'O cliente tem pedidos, então a conta foi bloqueada em vez de excluída (o histórico de vendas fica guardado).' });
  }
  await emTransacao(async conn => {
    await conn.query('DELETE FROM avaliacoes WHERE usuario_id = ?', [id]);
    await conn.query('DELETE FROM usuarios WHERE id = ?', [id]);
  });
  res.json({ mensagem: 'Conta excluída.' });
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

// DELETE /api/admin/avaliacoes/:id -> apaga a avaliação (a média do produto é recalculada na consulta).
router.delete('/avaliacoes/:id', async (req, res) => {
  const [r] = await db.query('DELETE FROM avaliacoes WHERE id = ?', [req.params.id]);
  if (!r.affectedRows) return res.status(404).json({ erro: 'Avaliação não encontrada.' });
  res.json({ mensagem: 'Avaliação excluída.' });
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

// POST /api/admin/mensagens/:id/resposta -> grava (ou corrige) a resposta da loja.
// A mensagem passa a contar como lida, e o cliente vê a resposta na aba "Mensagens" da conta.
router.post('/mensagens/:id/resposta', async (req, res) => {
  const resposta = texto(req.body.resposta, 2000);
  if (resposta.length < 5) {
    return res.status(400).json({ erro: 'Verifique os campos destacados.', campos: { resposta: 'Escreva a resposta (pelo menos 5 caracteres).' } });
  }
  const [r] = await db.query(
    'UPDATE mensagens SET resposta = ?, respondida_em = NOW(), lida = 1 WHERE id = ?',
    [resposta, req.params.id]
  );
  if (!r.affectedRows) return res.status(404).json({ erro: 'Mensagem não encontrada.' });
  res.json({ mensagem: 'Resposta enviada. O cliente vai vê-la em "Minha conta", na aba Mensagens.' });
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

// ------------------------------------------------------------------ Newsletter
// Os inscritos vêm do rodapé da loja. A chave da tabela é o próprio e-mail; cada linha indica
// se o e-mail tem conta na loja e se já usou um cupom que exige a newsletter (como o ROCK10).
router.get('/newsletter', async (req, res) => {
  const [linhas] = await db.query(
    `SELECT n.email, n.criado_em, u.nome,
            (SELECT COUNT(*) FROM cupons_uso cu JOIN cupons c ON c.id = cu.cupom_id
              WHERE c.exige_newsletter = 1 AND cu.email = n.email) AS cuponsUsados
       FROM newsletter n LEFT JOIN usuarios u ON u.email = n.email
      ORDER BY n.criado_em DESC`
  );
  res.json(linhas);
});

// GET /api/admin/newsletter/csv -> planilha com os inscritos (para importar numa ferramenta de e-mail)
router.get('/newsletter/csv', async (req, res) => {
  const [linhas] = await db.query(
    'SELECT n.email, u.nome, n.criado_em FROM newsletter n LEFT JOIN usuarios u ON u.email = n.email ORDER BY n.criado_em'
  );
  enviarCsv(res, 'riff-store-newsletter.csv', ['E-mail', 'Nome (se tiver conta)', 'Inscrito em'],
    linhas.map(l => [l.email, l.nome || '', l.criado_em]));
});

// DELETE /api/admin/newsletter/:email -> descadastra o e-mail (o cliente pode se inscrever de novo)
router.delete('/newsletter/:email', async (req, res) => {
  const [r] = await db.query('DELETE FROM newsletter WHERE email = ?', [String(req.params.email).toLowerCase()]);
  if (!r.affectedRows) return res.status(404).json({ erro: 'E-mail não encontrado na newsletter.' });
  res.json({ mensagem: 'E-mail removido da newsletter.' });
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
