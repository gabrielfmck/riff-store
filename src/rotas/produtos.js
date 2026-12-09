/*
 * A vitrine combina filtros em SQL e devolve somente a página solicitada.
 * JOIN relaciona o produto à categoria; subconsultas resumem as avaliações visíveis.
 * O navegador recebe produtos formatados, com preço atual, galeria e selos.
 */
// Rotas públicas do catálogo: vitrine, busca, filtros, detalhes e avaliações.
const express = require('express');
const db = require('../banco/conexao');
const { texto } = require('../utils/validacao');
const { formatarLista, rankingVendas, MAIS_VENDIDOS, PRECO_VIGENTE_SQL, campanhasAtivas } = require('../utils/catalogo');
const { exigirLogin } = require('../middlewares/autenticacao');
const { limiteAviseMe } = require('../middlewares/limites');
const { emailValido } = require('../utils/validacao');
const { carregarPromocoes } = require('../utils/promocoes');

// "Vendido X vezes nos últimos 30 dias" só aparece a partir deste número de unidades.
const MINIMO_VENDIDOS_EXIBIR = 3;

const router = express.Router();

// Campos lidos em todas as consultas de produtos (com a categoria e a média das avaliações)
const SELECT_PRODUTO = `
  SELECT p.*, c.nome AS categoria_nome, c.slug AS categoria_slug,
         (SELECT AVG(a.nota) FROM avaliacoes a WHERE a.produto_id = p.id AND a.visivel = 1) AS media_notas,
         (SELECT COUNT(*)    FROM avaliacoes a WHERE a.produto_id = p.id AND a.visivel = 1) AS total_avaliacoes
  FROM produtos p
  JOIN categorias c ON c.id = p.categoria_id`;

// Preço que vale agora (promoção do produto ou campanha, o menor), calculado no SQL
const PRECO_ATUAL = `(${PRECO_VIGENTE_SQL})`;

// No LIKE, % e _ são curingas: escapados, eles são procurados como texto comum (ex.: busca por "100%").
const escaparLike = s => s.replace(/[\\%_]/g, c => '\\' + c);

// ORDER BY utiliza esta lista de opções permitidas: o nome recebido na URL nunca entra diretamente no SQL.
const ORDENACOES = {
  relevancia: `p.destaque DESC, (p.estoque > 0) DESC, total_avaliacoes DESC, p.id`,
  menor: `${PRECO_ATUAL} ASC, p.id`,
  maior: `${PRECO_ATUAL} DESC, p.id`,
  novos: `p.criado_em DESC, p.id`,
  nome: `p.nome ASC`,
  // Unidades vendidas no mesmo período usado pelo selo "Mais vendido".
  vendidos: `(SELECT COALESCE(SUM(i.quantidade), 0) FROM itens_pedido i JOIN pedidos pe ON pe.id = i.pedido_id
               WHERE i.produto_id = p.id AND pe.status <> 'cancelado'
                 AND pe.criado_em >= NOW() - INTERVAL ${MAIS_VENDIDOS.dias} DAY) DESC,
             (p.estoque > 0) DESC, p.id`
};

// GET /api/categorias
router.get('/categorias', async (req, res) => {
  const [linhas] = await db.query(
    `SELECT c.id, c.nome, c.slug, c.icone, c.imagem, COUNT(p.id) AS total
       FROM categorias c
       LEFT JOIN produtos p ON p.categoria_id = c.id AND p.ativo = 1
      GROUP BY c.id ORDER BY c.ordem, c.nome`
  );
  res.json(linhas);
});

// GET /api/bandas -> lista de bandas com a quantidade de produtos
router.get('/bandas', async (req, res) => {
  const [linhas] = await db.query(
    `SELECT banda AS nome, COUNT(*) AS total FROM produtos
      WHERE ativo = 1 AND banda <> 'Riff Store'
      GROUP BY banda ORDER BY banda`
  );
  res.json(linhas);
});

// GET /api/produtos?ids=&busca=&categoria=&bandas=a,b&precoMin=&precoMax=&estoque=1&promocao=1&ordem=&pagina=&limite=
router.get('/produtos', async (req, res) => {
  // Condições e valores são montados separadamente para combinar filtros com parâmetros seguros.
  const condicoes = ['p.ativo = 1'];
  const params = [];

  const busca = texto(req.query.busca, 80);
  if (busca) {
    condicoes.push('(p.nome LIKE ? OR p.banda LIKE ? OR c.nome LIKE ?)');
    const termoBusca = `%${escaparLike(busca)}%`;
    params.push(termoBusca, termoBusca, termoBusca);
  }
  const categoria = texto(req.query.categoria, 60);
  if (categoria) {
    condicoes.push('c.slug = ?');
    params.push(categoria);
  }
  const bandas = texto(req.query.bandas, 500).split(',').map(b => b.trim()).filter(Boolean).slice(0, 20);
  if (bandas.length) {
    condicoes.push(`p.banda IN (${bandas.map(() => '?').join(',')})`);
    params.push(...bandas);
  }
  const precoMin = parseFloat(req.query.precoMin);
  if (!Number.isNaN(precoMin)) {
    condicoes.push(`${PRECO_ATUAL} >= ?`);
    params.push(precoMin);
  }
  const precoMax = parseFloat(req.query.precoMax);
  if (!Number.isNaN(precoMax)) {
    condicoes.push(`${PRECO_ATUAL} <= ?`);
    params.push(precoMax);
  }
  // ids=1,2,3 -> usado pelo carrinho para conferir preço e estoque atuais
  const ids = texto(req.query.ids, 500).split(',').map(n => parseInt(n, 10)).filter(n => n > 0).slice(0, 50);
  if (ids.length) {
    condicoes.push(`p.id IN (${ids.map(() => '?').join(',')})`);
    params.push(...ids);
  }
  if (req.query.estoque === '1') condicoes.push('p.estoque > 0');
  if (req.query.promocao === '1') condicoes.push(`${PRECO_ATUAL} < p.preco`);
  if (req.query.novos === '1') condicoes.push('p.criado_em >= NOW() - INTERVAL 30 DAY');
  // campanha=slug -> produtos alcançados por uma campanha valendo agora (sem campanha valendo, nenhum).
  const slugCampanha = texto(req.query.campanha, 80);
  if (slugCampanha) {
    const [[ca]] = await db.query(
      'SELECT alvo, categoria_id, banda FROM campanhas WHERE slug = ? AND ativo = 1 AND inicio <= NOW() AND fim > NOW()', [slugCampanha]
    );
    if (!ca) condicoes.push('1 = 0');
    else if (ca.alvo === 'categoria') { condicoes.push('p.categoria_id = ?'); params.push(ca.categoria_id); }
    else if (ca.alvo === 'banda') { condicoes.push('p.banda = ?'); params.push(ca.banda); }
  }

  const where = `WHERE ${condicoes.join(' AND ')}`;
  // Object.hasOwn aceita só as chaves da lista; nomes herdados (ex.: ?ordem=constructor) caem no padrão.
  const ordem = Object.hasOwn(ORDENACOES, req.query.ordem) ? ORDENACOES[req.query.ordem] : ORDENACOES.relevancia;
  // LIMIT define quantos itens retornam, e OFFSET pula os itens das páginas anteriores.
  const limite = Math.min(Math.max(parseInt(req.query.limite, 10) || 12, 1), 48);
  const pagina = Math.max(parseInt(req.query.pagina, 10) || 1, 1);

  const [[{ total }]] = await db.query(
    `SELECT COUNT(*) AS total FROM produtos p JOIN categorias c ON c.id = p.categoria_id ${where}`, params
  );
  const [linhas] = await db.query(
    `${SELECT_PRODUTO} ${where} ORDER BY ${ordem} LIMIT ? OFFSET ?`,
    [...params, limite, (pagina - 1) * limite]
  );
  const [[faixa]] = await db.query(
    `SELECT FLOOR(MIN(${PRECO_ATUAL})) AS minimo, CEIL(MAX(${PRECO_ATUAL})) AS maximo FROM produtos p WHERE p.ativo = 1`
  );

  res.json({
    produtos: await formatarLista(db, linhas),
    total,
    pagina,
    paginas: Math.max(Math.ceil(total / limite), 1),
    faixaPreco: { minimo: Number(faixa.minimo) || 0, maximo: Number(faixa.maximo) || 0 }
  });
});

// GET /api/busca/sugestoes?q= -> sugestões rápidas enquanto o cliente digita:
// até 6 produtos (foto, nome e preço), bandas e categorias com o termo, e o total de resultados.
router.get('/busca/sugestoes', async (req, res) => {
  const q = texto(req.query.q, 60);
  if (q.length < 2) return res.json({ termo: q, produtos: [], bandas: [], categorias: [], total: 0 });
  const termo = `%${escaparLike(q)}%`;
  const ONDE = `p.ativo = 1 AND (p.nome LIKE ? OR p.banda LIKE ? OR c.nome LIKE ?)`;
  const [[{ total }]] = await db.query(
    `SELECT COUNT(*) AS total FROM produtos p JOIN categorias c ON c.id = p.categoria_id WHERE ${ONDE}`, [termo, termo, termo]
  );
  // Primeiro os que começam com o termo e os que têm estoque.
  const [linhas] = await db.query(
    `${SELECT_PRODUTO} WHERE ${ONDE}
      ORDER BY (p.nome LIKE ?) DESC, (p.banda LIKE ?) DESC, (p.estoque > 0) DESC, p.destaque DESC, p.nome LIMIT 6`,
    [termo, termo, termo, `${escaparLike(q)}%`, `${escaparLike(q)}%`]
  );
  const [bandas] = await db.query(
    `SELECT banda AS nome, COUNT(*) AS total FROM produtos
      WHERE ativo = 1 AND banda <> 'Riff Store' AND banda LIKE ? GROUP BY banda ORDER BY total DESC LIMIT 3`, [termo]
  );
  const [categorias] = await db.query(
    `SELECT c.nome, c.slug, COUNT(p.id) AS total FROM categorias c
       JOIN produtos p ON p.categoria_id = c.id AND p.ativo = 1
      WHERE c.nome LIKE ? GROUP BY c.id LIMIT 3`, [termo]
  );
  res.json({
    termo: q,
    total,
    bandas,
    categorias,
    produtos: (await formatarLista(db, linhas)).map(p => ({
      id: p.id, slug: p.slug, nome: p.nome, banda: p.banda, imagem: p.imagem,
      precoFinal: p.precoFinal, precoOriginal: p.precoOriginal, esgotado: p.estoque <= 0
    }))
  });
});

// GET /api/kits?tipo=kit|visual -> kits ativos com itens, soma dos preços vigentes e economia.
// Kit cuja economia sumiu (itens já mais baratos por outra promoção) não é exibido.
router.get('/kits', async (req, res) => {
  const tipo = ['kit', 'visual'].includes(req.query.tipo) ? req.query.tipo : 'kit';
  const [kits] = await db.query('SELECT id, nome, slug, descricao, preco, imagem FROM kits WHERE ativo = 1 AND tipo = ? ORDER BY id LIMIT 6', [tipo]);
  if (!kits.length) return res.json([]);
  const [itens] = await db.query('SELECT kit_id, produto_id, quantidade FROM kit_itens WHERE kit_id IN (?)', [kits.map(k => k.id)]);
  const [linhas] = await db.query(`${SELECT_PRODUTO} WHERE p.ativo = 1 AND p.id IN (?)`, [[...new Set(itens.map(i => i.produto_id))]]);
  const produtos = new Map((await formatarLista(db, linhas)).map(p => [p.id, p]));
  res.json(kits.map(k => {
    const doKit = itens.filter(i => i.kit_id === k.id);
    if (!doKit.every(i => produtos.has(i.produto_id))) return null;
    const lista = doKit.map(i => ({ ...produtos.get(i.produto_id), quantidadeKit: i.quantidade }));
    const valor = Math.round(lista.reduce((s, p) => s + p.precoFinal * p.quantidadeKit, 0) * 100) / 100;
    const preco = Number(k.preco);
    return { id: k.id, nome: k.nome, slug: k.slug, descricao: k.descricao, imagem: k.imagem, preco, valor,
      economia: Math.round((valor - preco) * 100) / 100, disponivel: lista.every(p => p.estoque > 0), itens: lista };
  }).filter(k => k && k.economia > 0));
});

// GET /api/campanha-destaque -> campanha que vale para toda a loja agora (ex.: Black Friday), ou null.
// Enquanto ela dura, o site inteiro muda de visual (faixa no topo, selos e preços em destaque).
router.get('/campanha-destaque', async (req, res) => {
  const geral = (await campanhasAtivas(db)).filter(c => c.alvo === 'todos').sort((a, b) => b.percentual - a.percentual)[0];
  res.json(geral ? { nome: geral.nome, slug: geral.slug, selo: geral.selo || geral.nome, percentual: geral.percentual, fim: geral.fim } : null);
});

// GET /api/campanhas/:slug -> dados da campanha, só enquanto ela estiver valendo.
// Fora do período responde 404 com a situação (agendada ou encerrada) e as datas, para a página explicar.
router.get('/campanhas/:slug', async (req, res) => {
  const [[ca]] = await db.query(
    `SELECT ca.nome, ca.slug, ca.descricao, ca.alvo, ca.banda, ca.percentual, ca.inicio, ca.fim, ca.selo, ca.banner, ca.ativo,
            c.nome AS categoria_nome, c.slug AS categoria_slug, (ca.inicio > NOW()) AS futura, (ca.fim <= NOW()) AS passada
       FROM campanhas ca LEFT JOIN categorias c ON c.id = ca.categoria_id WHERE ca.slug = ?`, [texto(req.params.slug, 80)]
  );
  if (!ca || !ca.ativo) return res.status(404).json({ erro: 'Campanha não encontrada.' });
  if (ca.futura || ca.passada) {
    return res.status(404).json({ erro: ca.futura ? 'Esta campanha ainda não começou.' : 'Esta campanha já terminou.', situacao: ca.futura ? 'agendada' : 'encerrada', nome: ca.nome, inicio: ca.inicio, fim: ca.fim });
  }
  res.json({
    nome: ca.nome, slug: ca.slug, descricao: ca.descricao, percentual: Number(ca.percentual), inicio: ca.inicio, fim: ca.fim,
    selo: ca.selo, banner: ca.banner,
    alcance: ca.alvo === 'todos' ? 'Toda a loja' : ca.alvo === 'categoria' ? ca.categoria_nome : `Produtos ${ca.banda}`
  });
});

// GET /api/produtos/destaques
router.get('/produtos/destaques', async (req, res) => {
  const [linhas] = await db.query(
    `${SELECT_PRODUTO} WHERE p.ativo = 1 AND p.destaque = 1 ORDER BY (p.estoque > 0) DESC, p.id LIMIT 8`
  );
  res.json(await formatarLista(db, linhas));
});

// GET /api/produtos/mais-vendidos -> ranking por unidades vendidas (itens_pedido) nos últimos 90 dias
router.get('/produtos/mais-vendidos', async (req, res) => {
  const ranking = (await rankingVendas(db)).slice(0, 8);
  if (!ranking.length) return res.json([]);
  const [linhas] = await db.query(`${SELECT_PRODUTO} WHERE p.ativo = 1 AND p.id IN (?)`, [ranking.map(r => r.id)]);
  const porId = new Map((await formatarLista(db, linhas)).map(p => [p.id, p]));
  // Mantém a ordem do ranking e informa as unidades vendidas de cada produto.
  res.json(ranking.filter(r => porId.has(r.id)).map(r => ({ ...porId.get(r.id), unidadesVendidas: r.unidades })));
});

// GET /api/produtos/ofertas -> promoções ativas, da que termina primeiro para a última
router.get('/produtos/ofertas', async (req, res) => {
  const [linhas] = await db.query(
    `${SELECT_PRODUTO}
      WHERE p.ativo = 1 AND ${PRECO_ATUAL} < p.preco
      ORDER BY (p.estoque > 0) DESC, (1 - ${PRECO_ATUAL} / p.preco) DESC LIMIT 24`
  );
  // Da oferta que termina primeiro para a última (promoção do produto ou campanha).
  const ofertas = (await formatarLista(db, linhas)).sort((a, b) => new Date(a.promocaoFim) - new Date(b.promocaoFim));
  res.json(ofertas.slice(0, 8));
});

// GET /api/produtos/:slug -> detalhes, avaliações visíveis e produtos relacionados
router.get('/produtos/:slug', async (req, res) => {
  const [[linha]] = await db.query(`${SELECT_PRODUTO} WHERE p.slug = ? AND p.ativo = 1`, [req.params.slug]);
  if (!linha) return res.status(404).json({ erro: 'Produto não encontrado.' });

  const [avaliacoes] = await db.query(
    `SELECT a.id, a.nota, a.comentario, a.criado_em, u.nome
       FROM avaliacoes a JOIN usuarios u ON u.id = a.usuario_id
      WHERE a.produto_id = ? AND a.visivel = 1
      ORDER BY a.criado_em DESC`, [linha.id]
  );
  const [relacionados] = await db.query(
    `${SELECT_PRODUTO}
      WHERE p.ativo = 1 AND p.id <> ? AND (p.banda = ? OR p.categoria_id = ?)
      ORDER BY (p.banda = ?) DESC, (p.estoque > 0) DESC, RAND() LIMIT 4`,
    [linha.id, linha.banda, linha.categoria_id, linha.banda]
  );

  // Unidades vendidas nos últimos 30 dias (pedidos cancelados não contam)
  const [[vendas]] = await db.query(
    `SELECT COALESCE(SUM(i.quantidade), 0) AS unidades FROM itens_pedido i JOIN pedidos pe ON pe.id = i.pedido_id
      WHERE i.produto_id = ? AND pe.status <> 'cancelado' AND pe.criado_em >= NOW() - INTERVAL 30 DAY`, [linha.id]
  );
  const vendidos30 = Number(vendas.unidades);

  // Compre junto: outra categoria, de preferência da mesma banda, com estoque e sem repetir os relacionados.
  // Produtos com tamanho ficam de fora, porque precisariam de uma escolha antes de entrar no carrinho.
  const [compreJunto] = await db.query(
    `${SELECT_PRODUTO}
      WHERE p.ativo = 1 AND p.estoque > 0 AND p.tem_tamanhos = 0 AND p.id <> ? AND p.categoria_id <> ? ${relacionados.length ? 'AND p.id NOT IN (?)' : ''}
      ORDER BY (p.banda = ?) DESC, (p.banda = 'Riff Store') DESC, p.destaque DESC, p.id LIMIT 2`,
    relacionados.length
      ? [linha.id, linha.categoria_id, relacionados.map(r => r.id), linha.banda]
      : [linha.id, linha.categoria_id, linha.banda]
  );

  // Kits que contêm este produto, com a soma dos preços vigentes e o preço do kit.
  const kitsDoProduto = (await carregarPromocoes(db)).kits.filter(k => k.itens.some(i => i.produto_id === linha.id)).slice(0, 2);
  const idsKits = [...new Set(kitsDoProduto.flatMap(k => k.itens.map(i => i.produto_id)))];
  const [linhasKits] = idsKits.length ? await db.query(`${SELECT_PRODUTO} WHERE p.ativo = 1 AND p.id IN (?)`, [idsKits]) : [[]];
  const produtosKits = new Map((await formatarLista(db, linhasKits)).map(p => [p.id, p]));
  const kits = kitsDoProduto
    .filter(k => k.itens.every(i => produtosKits.has(i.produto_id)))
    .map(k => {
      const itens = k.itens.map(i => ({ ...produtosKits.get(i.produto_id), quantidadeKit: i.quantidade }));
      const valor = Math.round(itens.reduce((s, i) => s + i.precoFinal * i.quantidadeKit, 0) * 100) / 100;
      return { id: k.id, nome: k.nome, slug: k.slug, preco: k.preco, valor, economia: Math.round((valor - k.preco) * 100) / 100, itens };
    })
    // Só mostra kit que realmente economiza (uma campanha pode deixar os itens mais baratos que o kit).
    .filter(k => k.economia > 0);

  // Informa se o usuário logado pode avaliar (comprou e ainda não avaliou)
  // A avaliação do próprio cliente volta à parte (mesmo se o painel a ocultou), para ele editar ou excluir.
  let podeAvaliar = false;
  let minhaAvaliacao = null;
  const usuario = req.session.usuario;
  if (usuario) {
    const [[compra]] = await db.query(
      `SELECT 1 AS ok FROM itens_pedido i JOIN pedidos pe ON pe.id = i.pedido_id
        WHERE pe.usuario_id = ? AND i.produto_id = ? AND pe.status <> 'cancelado' LIMIT 1`, [usuario.id, linha.id]
    );
    const [[minha]] = await db.query(
      'SELECT id, nota, comentario, visivel, criado_em FROM avaliacoes WHERE usuario_id = ? AND produto_id = ?', [usuario.id, linha.id]
    );
    if (minha) minhaAvaliacao = { id: minha.id, nota: minha.nota, comentario: minha.comentario, visivel: !!minha.visivel, data: minha.criado_em };
    podeAvaliar = !!compra && !minha;
  }

  const [produto, ...outros] = await formatarLista(db, [linha, ...relacionados, ...compreJunto]);
  res.json({
    produto,
    vendidos30: vendidos30 >= MINIMO_VENDIDOS_EXIBIR ? vendidos30 : null,
    compreJunto: outros.slice(relacionados.length),
    kits,
    avaliacoes: avaliacoes.map(a => ({
      id: a.id, nota: a.nota, comentario: a.comentario, data: a.criado_em,
      // mostra só o primeiro nome e a inicial do sobrenome
      autor: a.nome.split(' ').length > 1
        ? `${a.nome.split(' ')[0]} ${a.nome.split(' ').slice(-1)[0][0]}.`
        : a.nome
    })),
    relacionados: outros.slice(0, relacionados.length),
    podeAvaliar,
    minhaAvaliacao
  });
});

// POST /api/produtos/:id/avaliacoes -> só para clientes que compraram o produto
// O middleware verifica a sessão; a consulta abaixo verifica também se essa conta comprou o produto.
router.post('/produtos/:id/avaliacoes', exigirLogin, async (req, res) => {
  const produtoId = parseInt(req.params.id, 10);
  const nota = parseInt(req.body.nota, 10);
  const comentario = texto(req.body.comentario, 1000);

  if (!(nota >= 1 && nota <= 5)) return res.status(400).json({ erro: 'Escolha uma nota de 1 a 5 estrelas.' });
  if (comentario.length < 10) return res.status(400).json({ erro: 'Escreva um comentário com pelo menos 10 caracteres.' });

  const [[compra]] = await db.query(
    `SELECT 1 AS ok FROM itens_pedido i JOIN pedidos pe ON pe.id = i.pedido_id
      WHERE pe.usuario_id = ? AND i.produto_id = ? AND pe.status <> 'cancelado' LIMIT 1`, [req.session.usuario.id, produtoId]
  );
  if (!compra) return res.status(403).json({ erro: 'Apenas clientes que compraram este produto podem avaliá-lo.' });

  try {
    await db.query(
      'INSERT INTO avaliacoes (produto_id, usuario_id, nota, comentario) VALUES (?, ?, ?, ?)',
      [produtoId, req.session.usuario.id, nota, comentario]
    );
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ erro: 'Você já avaliou este produto.' });
    throw err;
  }
  res.status(201).json({ mensagem: 'Obrigado pela avaliação!' });
});

// PUT /api/avaliacoes/:id -> o cliente corrige a nota e o comentário da própria avaliação.
// O "AND usuario_id = ?" garante que ninguém edita a avaliação de outra conta (responde 404, como se não existisse).
router.put('/avaliacoes/:id', exigirLogin, async (req, res) => {
  const nota = parseInt(req.body.nota, 10);
  const comentario = texto(req.body.comentario, 1000);
  if (!(nota >= 1 && nota <= 5)) return res.status(400).json({ erro: 'Escolha uma nota de 1 a 5 estrelas.' });
  if (comentario.length < 10) return res.status(400).json({ erro: 'Escreva um comentário com pelo menos 10 caracteres.' });
  const [r] = await db.query(
    'UPDATE avaliacoes SET nota = ?, comentario = ? WHERE id = ? AND usuario_id = ?',
    [nota, comentario, req.params.id, req.session.usuario.id]
  );
  if (!r.affectedRows) return res.status(404).json({ erro: 'Avaliação não encontrada.' });
  res.json({ mensagem: 'Avaliação atualizada.' });
});

// DELETE /api/avaliacoes/:id -> o cliente apaga a própria avaliação (e pode avaliar de novo depois).
router.delete('/avaliacoes/:id', exigirLogin, async (req, res) => {
  const [r] = await db.query('DELETE FROM avaliacoes WHERE id = ? AND usuario_id = ?', [req.params.id, req.session.usuario.id]);
  if (!r.affectedRows) return res.status(404).json({ erro: 'Avaliação não encontrada.' });
  res.json({ mensagem: 'Avaliação excluída.' });
});

// POST /api/avise-me { produtoId, tamanho, email } -> pede aviso quando o produto (ou tamanho) voltar.
// O e-mail é simulado: o painel lista os pedidos e marca quando o cliente foi avisado.
router.post('/avise-me', limiteAviseMe, async (req, res) => {
  const email = texto(req.body.email, 160).toLowerCase();
  const tamanho = texto(req.body.tamanho, 4).toUpperCase();
  const [[p]] = await db.query('SELECT id, nome, estoque, tem_tamanhos FROM produtos WHERE id = ? AND ativo = 1', [parseInt(req.body.produtoId, 10) || 0]);
  if (!p) return res.status(404).json({ erro: 'Produto não encontrado.' });

  const erros = {};
  if (!emailValido(email)) erros.email = 'Informe um e-mail válido.';
  let estoque = p.estoque;
  if (p.tem_tamanhos) {
    const [[v]] = await db.query('SELECT estoque FROM produto_variacoes WHERE produto_id = ? AND tamanho = ?', [p.id, tamanho]);
    if (!v) erros.tamanho = 'Escolha o tamanho que você quer.';
    else estoque = v.estoque;
  }
  if (Object.keys(erros).length) return res.status(400).json({ erro: 'Verifique os campos destacados.', campos: erros });
  if (estoque > 0) return res.status(409).json({ erro: 'Boa notícia: este produto já está disponível. É só adicionar ao carrinho.' });

  // A chave única (produto, tamanho, e-mail) evita pedidos repetidos; repetir não gera erro.
  await db.query(
    'INSERT IGNORE INTO avise_me (produto_id, tamanho, email, usuario_id) VALUES (?, ?, ?, ?)',
    [p.id, p.tem_tamanhos ? tamanho : '', email, req.session.usuario ? req.session.usuario.id : null]
  );
  res.status(201).json({ mensagem: `Pronto! Vamos avisar ${email} quando "${p.nome}"${p.tem_tamanhos ? ` no tamanho ${tamanho}` : ''} voltar ao estoque.` });
});

module.exports = router;
