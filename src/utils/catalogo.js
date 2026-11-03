/*
 * Regras do catálogo compartilhadas pelas rotas: preço vigente, estoque por tamanho,
 * mais vendidos e selos. Todos os selos vêm de dados reais do banco (estoque, datas,
 * preços e itens vendidos); o navegador apenas exibe o que recebe daqui.
 *
 * Preço vigente: o menor entre o preço promocional do produto (se a promoção estiver valendo)
 * e o preço com a maior campanha ativa que alcança o produto (todos, a categoria ou a banda).
 * As duas não se somam. A mesma regra existe em SQL (PRECO_VIGENTE_SQL) para filtros e ordenação.
 */
const { REGRAS_PADRAO, carregarRegras, resumoPagamento } = require('./regras');

// Tamanhos de vestuário, na ordem em que aparecem para o cliente.
const TAMANHOS = ['P', 'M', 'G', 'GG'];

// Estoque igual ou menor que este valor mostra o selo "Últimas unidades".
const ULTIMAS_UNIDADES = 5;

// "Mais vendido": produtos com mais unidades vendidas nos últimos 90 dias (mínimo de 3 unidades).
const MAIS_VENDIDOS = { dias: 90, minimo: 3, quantidade: 5 };

// Ordem de exibição dos selos. Esgotado anula "Últimas unidades" e "Frete grátis".
// O selo da campanha (ex.: "Black Friday") vem primeiro, enquanto ela estiver valendo.
const PRIORIDADE_SELOS = ['campanha', 'novo', 'desconto', 'esgotado', 'ultimas', 'mais-vendido', 'edicao-limitada', 'frete-gratis'];

// Indica se a promoção do produto está valendo agora.
function promocaoAtiva(p) {
  return p.preco_promocional !== null && p.preco_promocional !== undefined &&
    p.promocao_fim && new Date(p.promocao_fim) > new Date();
}

// Campanhas valendo agora, guardadas por 30 segundos (o painel limpa o cache ao salvar).
let cacheCampanhas = { validoAte: 0, lista: [] };
async function campanhasAtivas(db) {
  if (Date.now() < cacheCampanhas.validoAte) return cacheCampanhas.lista;
  const [linhas] = await db.query(
    `SELECT id, nome, slug, alvo, categoria_id, banda, percentual, fim, selo
       FROM campanhas WHERE ativo = 1 AND inicio <= NOW() AND fim > NOW()`
  );
  cacheCampanhas = { validoAte: Date.now() + 30 * 1000, lista: linhas.map(c => ({ ...c, percentual: Number(c.percentual) })) };
  return cacheCampanhas.lista;
}
function limparCacheCampanhas() { cacheCampanhas.validoAte = 0; }

// Maior campanha que alcança o produto (todos os produtos, a categoria dele ou a banda dele).
function campanhaDoProduto(p, campanhas) {
  return (campanhas || [])
    .filter(c => c.alvo === 'todos' || (c.alvo === 'categoria' && c.categoria_id === p.categoria_id) || (c.alvo === 'banda' && c.banda === p.banda))
    .sort((a, b) => b.percentual - a.percentual)[0] || null;
}

// Preço que vale agora e de onde ele vem: { precoFinal, fim, origem: 'promocao' | 'campanha' | null, campanha }.
function precoVigente(p, campanhas) {
  const preco = Number(p.preco);
  const opcoes = [{ precoFinal: preco, fim: null, origem: null, campanha: null }];
  if (promocaoAtiva(p)) opcoes.push({ precoFinal: Number(p.preco_promocional), fim: p.promocao_fim, origem: 'promocao', campanha: null });
  const c = campanhaDoProduto(p, campanhas);
  // preço × (100 − %) / 100 evita resíduos de ponto flutuante e bate com o ROUND do SQL.
  if (c) opcoes.push({ precoFinal: Math.round(preco * (100 - c.percentual)) / 100, fim: c.fim, origem: 'campanha', campanha: c });
  // Em caso de empate, vale a primeira opção da lista (preço normal, depois promoção, depois campanha).
  return opcoes.reduce((melhor, o) => (o.precoFinal < melhor.precoFinal ? o : melhor));
}

// Mesma regra em SQL, para filtrar e ordenar pelo preço atual (p = tabela produtos).
const CAMPANHA_SQL = `(SELECT MAX(ca.percentual) FROM campanhas ca
   WHERE ca.ativo = 1 AND ca.inicio <= NOW() AND ca.fim > NOW()
     AND (ca.alvo = 'todos' OR (ca.alvo = 'categoria' AND ca.categoria_id = p.categoria_id) OR (ca.alvo = 'banda' AND ca.banda = p.banda)))`;
const PRECO_VIGENTE_SQL = `LEAST(
  CASE WHEN p.preco_promocional IS NOT NULL AND p.promocao_fim > NOW() THEN p.preco_promocional ELSE p.preco END,
  COALESCE(ROUND(p.preco * (1 - ${CAMPANHA_SQL} / 100), 2), p.preco))`;

// Variações (tamanhos) de vários produtos em uma única consulta: Map produto_id -> lista.
async function carregarVariacoes(db, ids) {
  const mapa = new Map();
  if (!ids.length) return mapa;
  const [linhas] = await db.query(
    'SELECT id, produto_id, tamanho, estoque FROM produto_variacoes WHERE produto_id IN (?) ORDER BY produto_id, ordem',
    [ids]
  );
  for (const v of linhas) {
    if (!mapa.has(v.produto_id)) mapa.set(v.produto_id, []);
    mapa.get(v.produto_id).push({ id: v.id, tamanho: v.tamanho, estoque: v.estoque });
  }
  return mapa;
}

// Ranking de vendas (unidades) dos últimos dias, calculado a partir de itens_pedido.
// O resultado fica guardado por um minuto para não repetir a soma a cada vitrine.
let cacheRanking = { validoAte: 0, linhas: [] };
async function rankingVendas(db) {
  if (Date.now() < cacheRanking.validoAte) return cacheRanking.linhas;
  const [linhas] = await db.query(
    `SELECT i.produto_id, SUM(i.quantidade) AS unidades
       FROM itens_pedido i
       JOIN pedidos pe ON pe.id = i.pedido_id
       JOIN produtos p ON p.id = i.produto_id AND p.ativo = 1
      WHERE pe.criado_em >= NOW() - INTERVAL ? DAY AND pe.status <> 'cancelado'
      GROUP BY i.produto_id
     HAVING unidades >= ?
      ORDER BY unidades DESC, i.produto_id`,
    [MAIS_VENDIDOS.dias, MAIS_VENDIDOS.minimo]
  );
  cacheRanking = { validoAte: Date.now() + 60 * 1000, linhas: linhas.map(l => ({ id: l.produto_id, unidades: Number(l.unidades) })) };
  return cacheRanking.linhas;
}

// Chamado depois de um pedido novo, para o ranking refletir a venda.
function limparCacheVendas() { cacheRanking.validoAte = 0; }

// Monta a lista de selos do produto, já na ordem de prioridade.
function calcularSelos(p, precoFinal, emPromocao, maisVendido, regras, campanha) {
  const esgotado = p.estoque <= 0;
  const trintaDias = 30 * 24 * 60 * 60 * 1000;
  const ativos = {
    campanha: !!(campanha && campanha.selo),
    novo: Date.now() - new Date(p.criado_em).getTime() < trintaDias,
    desconto: emPromocao,
    esgotado,
    ultimas: !esgotado && p.estoque <= ULTIMAS_UNIDADES,
    'mais-vendido': maisVendido,
    'edicao-limitada': !!p.edicao_limitada,
    'frete-gratis': !esgotado && precoFinal >= regras.frete_gratis_minimo
  };
  return PRIORIDADE_SELOS.filter(s => ativos[s]);
}

// Converte uma linha da tabela produtos no formato enviado ao navegador,
// já com o preço final, as variações e os selos calculados.
function formatarProduto(p, extras = {}) {
  // Este contrato usa os nomes esperados pelas páginas, sem expor diretamente todas as colunas do banco.
  const vigente = precoVigente(p, extras.campanhas);
  const emPromocao = vigente.precoFinal < Number(p.preco);
  const preco = Number(p.preco);
  const precoFinal = vigente.precoFinal;
  const regras = extras.regras || REGRAS_PADRAO;
  const campanha = vigente.origem === 'campanha' ? vigente.campanha : null;

  return {
    id: p.id,
    nome: p.nome,
    slug: p.slug,
    banda: p.banda,
    categoria: p.categoria_slug ? { nome: p.categoria_nome, slug: p.categoria_slug } : undefined,
    descricao: p.descricao,
    detalhes: p.detalhes,
    faixas: p.faixas ? p.faixas.split('\n').filter(Boolean) : [],
    ano: p.ano,
    preco,
    precoFinal,
    // O preço original para comparação só aparece quando existe uma promoção vigente.
    precoOriginal: emPromocao ? preco : null,
    descontoPercentual: emPromocao ? Math.round((1 - precoFinal / preco) * 100) : 0,
    economia: emPromocao ? Math.round((preco - precoFinal) * 100) / 100 : 0,
    promocaoFim: emPromocao ? vigente.fim : null,
    // Campanha que define o preço agora (nome, selo e página), quando houver.
    campanha: campanha ? { nome: campanha.nome, slug: campanha.slug, selo: campanha.selo, percentual: campanha.percentual } : null,
    // Preço no Pix e maior parcelamento sem juros, pelas regras configuradas no painel.
    ...resumoPagamento(precoFinal, regras),
    estoque: p.estoque,
    temTamanhos: !!p.tem_tamanhos,
    // Só vestuário tem variações; o total em "estoque" é a soma delas.
    variacoes: p.tem_tamanhos ? (extras.variacoes || []) : [],
    edicaoLimitada: !!p.edicao_limitada,
    imagem: p.imagem,
    galeria: [p.imagem, ...(p.galeria ? p.galeria.split(',').filter(Boolean) : [])],
    destaque: !!p.destaque,
    selos: calcularSelos(p, precoFinal, emPromocao, !!extras.maisVendido, regras, campanha),
    mediaNotas: p.media_notas !== undefined && p.media_notas !== null ? Number(p.media_notas) : null,
    totalAvaliacoes: p.total_avaliacoes !== undefined ? Number(p.total_avaliacoes) : undefined
  };
}

// Formata várias linhas de uma vez: busca as variações e o ranking de vendas em poucas consultas.
async function formatarLista(db, linhas) {
  const variacoes = await carregarVariacoes(db, linhas.filter(l => l.tem_tamanhos).map(l => l.id));
  const topo = new Set((await rankingVendas(db)).slice(0, MAIS_VENDIDOS.quantidade).map(r => r.id));
  const regras = await carregarRegras(db);
  const campanhas = await campanhasAtivas(db);
  return linhas.map(l => formatarProduto(l, { variacoes: variacoes.get(l.id), maisVendido: topo.has(l.id), regras, campanhas }));
}

module.exports = {
  TAMANHOS, ULTIMAS_UNIDADES, MAIS_VENDIDOS,
  PRECO_VIGENTE_SQL, promocaoAtiva, precoVigente, campanhasAtivas, limparCacheCampanhas,
  carregarVariacoes, rankingVendas, limparCacheVendas, formatarProduto, formatarLista
};
